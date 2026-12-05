// /run: posts a dungeon sign-up board. People click Tank / Healer / DPS to join; extras go on standby
// and move in automatically when a spot opens. #dungeon-runs only gets a short card per run; the full board,
// with every button, is pinned in the run's own thread, where people also chat. When the run is done or
// cancelled, the board goes to #run-archive, the card leaves the channel and the thread is closed.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  InteractionContextType,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { BOARD_CHANNELS, DUNGEONS, EXPIRY, GROUP_ROLES } from '../../config.mjs';
import { save, table } from '../store.js';
import { formatEditable, formatPlain, formatWhen, hasDiscordTimestamp, parseWhen, relative } from '../time.js';
import {
  COLORS,
  DAY,
  HOUR,
  addToThread,
  boardChannel,
  boardIdOf,
  canManage,
  ephemeral,
  finishBoard,
  fitField,
  mention,
  migrateRecords,
  postBoard,
  postInThread,
  redrawBoard,
  redrawBoards,
  renameThread,
  roleByName,
  showBoard,
  tidyBoards,
  touch,
} from '../util.js';
import { charMenu, charsOf, mainOf, onCharsChange, withChar } from './chars.js';
import { zoneNote, zoneOf } from './timezone.js';

export const prefix = 'run';
// Only open runs are stored, keyed by their card's id. A finished run is deleted; #run-archive keeps its board.
const runs = table('runs');
migrateRecords(runs);

// A run nobody closes closes itself some hours after its start, or after idle days if its time couldn't be read.
// A start time in the past (a mistyped @time) counts from when the run was posted, so it isn't closed at once.
const expiresAt = (run) =>
  run.at
    ? Math.max(run.at, run.createdAt) + EXPIRY.runHoursAfterStart * HOUR
    : (run.updatedAt ?? run.createdAt) + EXPIRY.idleDays * DAY;

export const onReady = (client) =>
  tidyBoards(client, kind, {
    expiresAt,
    idle: (run) => !run.at,
    notice: () => ({ content: '⌛ Nobody marked this run done, so it closed itself.', userIds: [] }),
  });

/** What the host is told about the run closing itself. */
const expiryNote = (run) =>
  run.at
    ? `If you don't click ✅ Done, the run closes itself ${EXPIRY.runHoursAfterStart} hours after its start time.`
    : `If you don't click ✅ Done, the run closes itself after ${EXPIRY.idleDays} days with no sign-ups, edits or messages in its thread.`;

const emojiOf = (name, fallback) => GROUP_ROLES.find((r) => r.name === name)?.emoji ?? fallback;
// label must match the Discord role name, which is what gets pinged.
const SLOTS = [
  { key: 'tank', label: 'Tank', option: 'tanks', size: 1, emoji: emojiOf('Tank', '🛡️') },
  { key: 'healer', label: 'Healer', option: 'healers', size: 1, emoji: emojiOf('Healer', '💚') },
  { key: 'dps', label: 'DPS', option: 'dps', size: 3, emoji: emojiOf('DPS', '💥') },
];
const slot = (key) => SLOTS.find((s) => s.key === key);

export const command = new SlashCommandBuilder()
  .setName('run')
  .setDescription('Post a dungeon run people can sign up for')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((o) =>
    o.setName('dungeon').setDescription('Pick one or type any name').setRequired(true).setAutocomplete(true).setMaxLength(80),
  )
  .addStringOption((o) =>
    o
      .setName('when')
      .setDescription('Use @time on desktop, or type: sat 20:00, tomorrow 8pm, 21/11 19:30, in 30m, now')
      .setRequired(true)
      .setMaxLength(100),
  )
  .addStringOption((o) =>
    o
      .setName('my_role')
      .setDescription('Sign yourself up right away')
      .addChoices(...SLOTS.map((s) => ({ name: s.label, value: s.key }))),
  )
  .addStringOption((o) => o.setName('note').setDescription('Details: quests to grab, key needed, loot rules...').setMaxLength(300))
  .addIntegerOption((o) => o.setName('tanks').setDescription('Tank spots (default 1)').setMinValue(0).setMaxValue(10))
  .addIntegerOption((o) => o.setName('healers').setDescription('Healer spots (default 1)').setMinValue(0).setMaxValue(10))
  .addIntegerOption((o) => o.setName('dps').setDescription('DPS spots (default 3)').setMinValue(0).setMaxValue(30))
  .addBooleanOption((o) => o.setName('ping').setDescription('Ping the roles you still need (default: yes)'));

// ---------- Board state helpers ----------

const isFull = (run) => SLOTS.every((s) => run.signups[s.key].length >= run.sizes[s.key]);
const missingSlots = (run) => SLOTS.filter((s) => run.signups[s.key].length < run.sizes[s.key]);
const signedUp = (run) => SLOTS.flatMap((s) => run.signups[s.key]);
const everyoneOnBoard = (run) => [...signedUp(run), ...run.standby.map((e) => e.userId)];
const currentRole = (run, userId) =>
  SLOTS.find((s) => run.signups[s.key].includes(userId))?.key ?? run.standby.find((e) => e.userId === userId)?.role ?? null;
const threadName = (run, tz) => `${run.dungeon} · ${run.at ? formatPlain(run.at, tz) : run.whenText}`;
// The character someone brings: the one they picked for this run, else their main. run.chars holds the picks.
const charOf = (run, userId) => run.chars?.[userId] ?? mainOf(userId);
const who = (run, userId) => withChar(userId, charOf(run, userId));

/** The private menu to pick which character to bring, as a message row, or null if there's nothing to pick. */
function charPicker(run, boardId, userId) {
  const menu = charMenu(`run:as:${boardId}`, userId, charOf(run, userId));
  return menu && new ActionRowBuilder().addComponents(menu);
}

/** Takes someone off the board. Returns the role whose spot they freed, if they had one. */
function removeUser(run, userId) {
  run.standby = run.standby.filter((e) => e.userId !== userId);
  for (const s of SLOTS) {
    const i = run.signups[s.key].indexOf(userId);
    if (i !== -1) {
      run.signups[s.key].splice(i, 1);
      return s.key;
    }
  }
  return null;
}

/** Moves the first person on standby for a role into its free spot. Returns who moved. */
function promote(run, key) {
  if (!key || run.signups[key].length >= run.sizes[key]) return null;
  const i = run.standby.findIndex((e) => e.role === key);
  if (i === -1) return null;
  const [entry] = run.standby.splice(i, 1);
  run.signups[key].push(entry.userId);
  return entry.userId;
}

// ---------- Rendering ----------

function render(run) {
  const full = isFull(run);
  const suffix = { open: '', closed: ' · ✅ Done', cancelled: ' · ❌ Cancelled', expired: ' · ⌛ Expired' }[run.status];
  const autoClose =
    run.status === 'open' &&
    `⌛ Closes itself ${relative(expiresAt(run))} ${run.at ? "if the host doesn't click ✅ Done" : 'unless someone signs up, edits it or posts in its thread'}`;
  const embed = new EmbedBuilder()
    .setTitle(`⚔️ ${run.dungeon}${suffix}`.slice(0, 256))
    .setColor(run.status === 'open' ? (full ? COLORS.full : COLORS.open) : COLORS[run.status])
    .setDescription(
      [`🗓️ ${formatWhen(run.at, run.whenText)}`, `👑 Host: ${mention(run.hostId)}`, run.note && `📝 ${run.note}`, autoClose]
        .filter(Boolean)
        .join('\n'),
    );

  for (const s of SLOTS) {
    const size = run.sizes[s.key];
    if (!size) continue;
    const names = run.signups[s.key].map((id) => who(run, id));
    const empty = Array(Math.max(0, size - names.length)).fill('—');
    embed.addFields({ name: `${s.emoji} ${s.label} (${names.length}/${size})`, value: fitField([...names, ...empty]), inline: true });
  }
  if (run.standby.length) {
    embed.addFields({
      name: '⏳ Standby',
      value: fitField(run.standby.map((e) => `${slot(e.role).emoji} ${who(run, e.userId)}`)),
    });
  }

  const footer = {
    open: full
      ? 'Group is full! Clicking a role now puts you on standby.'
      : 'Click a role to join. Click it again, or Leave, to drop out. 📣 🕒 ✅ ❌ are for the host.',
    closed: 'This run is done.',
    cancelled: 'This run was cancelled.',
    expired: run.at
      ? `Nobody clicked Done, so this run closed itself ${EXPIRY.runHoursAfterStart} hours after its start time.`
      : `No activity for ${EXPIRY.idleDays} days, so this run closed itself.`,
  }[run.status];
  return embed.setFooter({ text: footer });
}

function buttons(run) {
  if (run.status !== 'open') return [];
  const join = SLOTS.filter((s) => run.sizes[s.key] > 0).map((s) =>
    new ButtonBuilder()
      .setCustomId(`run:join:${s.key}`)
      .setLabel(s.label)
      .setEmoji(s.emoji)
      .setStyle(run.signups[s.key].length < run.sizes[s.key] ? ButtonStyle.Primary : ButtonStyle.Secondary),
  );
  const leave = new ButtonBuilder().setCustomId('run:leave').setLabel('Leave').setStyle(ButtonStyle.Secondary);
  const host = [
    new ButtonBuilder().setCustomId('run:ping').setLabel('Ping missing').setEmoji('📣').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('run:edit').setLabel('Edit').setEmoji('🕒').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('run:done').setLabel('Done').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('run:cancel').setLabel('Cancel').setEmoji('❌').setStyle(ButtonStyle.Danger),
  ];
  return [new ActionRowBuilder().addComponents(...join, leave), new ActionRowBuilder().addComponents(...host)];
}

const board = (run) => ({ embeds: [render(run)], components: buttons(run) });

/** The short card in #dungeon-runs: what, when, who hosts, open spots, and a link to the thread. No buttons. */
function card(run) {
  const spots = SLOTS.filter((s) => run.sizes[s.key]).map((s) => `${s.emoji} ${run.signups[s.key].length}/${run.sizes[s.key]}`);
  if (run.standby.length) spots.push(`⏳ ${run.standby.length} on standby`);
  const embed = new EmbedBuilder()
    .setTitle(`⚔️ ${run.dungeon}`.slice(0, 256))
    .setColor(isFull(run) ? COLORS.full : COLORS.open)
    .setDescription(
      [`🗓️ ${formatWhen(run.at, run.whenText)} · 👑 ${mention(run.hostId)}`, spots.join(' · '), `💬 Sign up in <#${run.threadId}>`].join('\n'),
    );
  return { embeds: [embed], components: [] };
}

// What the shared board helpers in util.js need to know about runs.
export const kind = {
  label: 'run',
  records: runs,
  view: { board, card },
  archive: BOARD_CHANNELS.runArchive,
  threadName: (run) => threadName(run, zoneOf(run.hostId).tz),
  people: (run) => [...new Set([run.hostId, ...everyoneOnBoard(run)])],
};

/** Shows the run's new state on the message that was clicked, then on its other message. */
const show = (interaction, run, boardId) => showBoard(interaction, kind, run, boardId);

// Redraw the runs someone is on when they change their characters.
onCharsChange((client, userId) => redrawBoards(client, kind, (run) => everyoneOnBoard(run).includes(userId)));

/** Reads a time someone typed, in their timezone, and logs anything that looks like markup we don't understand. */
function readTime(text, userId) {
  const at = parseWhen(text, { tz: zoneOf(userId).tz });
  if (!at && text.includes('<')) console.warn(`Unrecognized time markup from ${userId}: ${JSON.stringify(text)}`);
  return at;
}

/** What the host is told about how their time was understood. */
function timeFeedback(text, at, userId) {
  if (!at) {
    return `I couldn't read "${text}" as a time, so the board shows it as you typed it. Use @time or something like \`sat 20:00\`, then fix it with 🕒 Edit.`;
  }
  if (hasDiscordTimestamp(text)) return `Time: ${formatWhen(at.getTime())}, taken from your Discord timestamp.`;
  return `Time: ${formatWhen(at.getTime())}. ${zoneNote(userId)} If that's wrong, click 🕒 Edit on the board.`;
}

// ---------- Slash command ----------

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export async function autocomplete(interaction) {
  const typed = interaction.options.getFocused().trim();
  const q = norm(typed);
  const hits = DUNGEONS.filter(([name, ...aliases]) => !q || norm(name).includes(q) || aliases.some((a) => norm(a).startsWith(q)));
  const choices = hits.slice(0, 25).map(([name]) => ({ name, value: name }));
  if (!choices.length && typed) choices.push({ name: typed.slice(0, 100), value: typed.slice(0, 80) });
  await interaction.respond(choices);
}

export async function execute(interaction) {
  const dungeon = interaction.options.getString('dungeon', true).trim();
  const whenText = interaction.options.getString('when', true).trim();
  const note = interaction.options.getString('note')?.trim() || null;
  const myRole = interaction.options.getString('my_role');
  const ping = interaction.options.getBoolean('ping') ?? true;
  const sizes = Object.fromEntries(SLOTS.map((s) => [s.key, interaction.options.getInteger(s.option) ?? s.size]));

  if (!Object.values(sizes).some((n) => n > 0)) return ephemeral(interaction, 'A run needs at least one spot.');
  if (myRole && !sizes[myRole]) {
    return ephemeral(interaction, `You picked ${slot(myRole).label} for yourself, but the run has no ${slot(myRole).label} spots.`);
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const hostId = interaction.user.id;
  const at = readTime(whenText, hostId);
  const run = {
    hostId,
    dungeon,
    whenText,
    at: at?.getTime() ?? null,
    note,
    sizes,
    signups: Object.fromEntries(SLOTS.map((s) => [s.key, []])),
    standby: [],
    chars: {},
    status: 'open',
    createdAt: Date.now(),
  };
  if (myRole) run.signups[myRole].push(hostId);

  const channel = await boardChannel(interaction, BOARD_CHANNELS.runs);
  const pingRoles = ping ? missingSlots(run).map((s) => roleByName(interaction.guild, s.label)).filter(Boolean) : [];
  const message = await postBoard(interaction.client, channel, kind, run, {
    content: pingRoles.length ? `${pingRoles.join(' ')} new run! Sign up in its thread.` : undefined,
    allowedMentions: { roles: pingRoles.map((r) => r.id) },
  });
  runs[message.id] = run;
  save();
  await addToThread(interaction.client, run.threadId, hostId);

  const where = run.threadBoardId
    ? `Posted! Your run's board is in <#${run.threadId}>: sign-ups, chat and your host buttons are there.`
    : `Posted: ${message.url}`;
  const lines = [where, timeFeedback(whenText, at, hostId), expiryNote(run)];
  const picker = myRole ? charPicker(run, message.id, hostId) : null;
  if (picker) lines.push(`You're down as **${charOf(run, hostId)}**. Bringing another character? Pick it below.`);
  else if (!charsOf(hostId).length) lines.push('Tip: save your character names with `/char`, so boards show them next to yours.');
  await interaction.editReply({ content: lines.join('\n'), components: picker ? [picker] : [] });
}

// ---------- Buttons and the edit form ----------

export async function handleComponent(interaction) {
  const [, action, arg] = interaction.customId.split(':');
  // Forms and the character menu carry the board's id. Buttons are on the board in the thread (or in the channel).
  const boardId = interaction.isButton() ? boardIdOf(runs, interaction.message.id) : arg;
  const run = runs[boardId];
  if (run?.status !== 'open') return ephemeral(interaction, 'This run is already over.');

  if (action === 'as') return pickChar(interaction, run, boardId);
  if (action === 'join') return signup(interaction, run, boardId, arg);
  if (action === 'leave') return signup(interaction, run, boardId, null);
  if (action === 'ping') return pingMissing(interaction, run, boardId);
  if (action === 'edit') return showEditForm(interaction, run, boardId);
  if (action === 'edited') return saveEdit(interaction, run, boardId);
  if (action === 'done' || action === 'cancel') return finish(interaction, run, boardId, action);
}

/** Joins a role, switches to it, or (same role again, or key = null for Leave) drops out. */
async function signup(interaction, run, boardId, key) {
  if (key && !run.sizes[key]) return ephemeral(interaction, 'That role is not part of this run.');
  const userId = interaction.user.id;
  const current = currentRole(run, userId);
  if (!key && !current) return ephemeral(interaction, "You're not signed up for this run.");

  const wasFull = isFull(run);
  const freed = removeUser(run, userId);
  let outcome = 'left';
  if (key && key !== current) {
    if (run.signups[key].length < run.sizes[key]) {
      run.signups[key].push(userId);
      outcome = 'joined';
    } else {
      run.standby.push({ userId, role: key });
      outcome = 'standby';
    }
  }
  const promoted = promote(run, freed);
  if (outcome === 'left' && run.chars) delete run.chars[userId];
  touch(run);
  save();

  await show(interaction, run, boardId);

  const { client } = interaction;
  const notes = [];
  if (outcome === 'standby') {
    notes.push(`${slot(key).label} is full, so you're on standby. You'll be moved in automatically if a spot opens.`);
  }
  const picker = outcome !== 'left' ? charPicker(run, boardId, userId) : null;
  if (picker) notes.push(`You're down as **${charOf(run, userId)}**. Bringing another character? Pick it below.`);
  if (notes.length) {
    await interaction.followUp({ content: notes.join('\n'), components: picker ? [picker] : [], flags: MessageFlags.Ephemeral });
  }
  if (outcome !== 'left') await addToThread(client, run.threadId, userId);
  if (promoted) {
    await postInThread(client, run.threadId, `${mention(promoted)} a ${slot(freed).label} spot opened up, so you're in!`, [promoted]);
  }
  if (!wasFull && isFull(run)) {
    const group = signedUp(run);
    await postInThread(
      client,
      run.threadId,
      `🎉 Group is full! ${group.map(mention).join(' ')} see you ${formatWhen(run.at, run.whenText)}.`,
      group,
    );
  }
}

/** Someone picked which character they're bringing, from the private menu they got when joining. */
async function pickChar(interaction, run, boardId) {
  const userId = interaction.user.id;
  const [name] = interaction.values;
  if (!currentRole(run, userId)) return ephemeral(interaction, "You're not signed up for this run anymore.");
  if (!charsOf(userId).includes(name)) return ephemeral(interaction, `${name} isn't on your \`/char\` list anymore.`);

  run.chars ??= {};
  run.chars[userId] = name;
  touch(run);
  save();

  // The menu is on a private message, so both board messages get edited.
  const picker = charPicker(run, boardId, userId);
  await interaction.update({ content: `You're bringing **${name}**. Changed your mind? Pick again.`, components: picker ? [picker] : [] });
  await redrawBoard(interaction.client, kind, run, boardId);
}

async function pingMissing(interaction, run, boardId) {
  if (!canManage(interaction, run.hostId)) return ephemeral(interaction, `Only the host (${mention(run.hostId)}) can do that.`);
  const missing = missingSlots(run);
  if (!missing.length) return ephemeral(interaction, 'The group is already full.');

  const roles = missing.map((s) => roleByName(interaction.guild, s.label)).filter(Boolean);
  const need = missing.map((s) => `${run.sizes[s.key] - run.signups[s.key].length}x ${s.label}`).join(', ');
  const where = run.threadBoardId ? `Sign up in <#${run.threadId}>.` : 'Sign up on the board above.';

  // The ping goes in the channel as a reply to the card, where people who aren't in the run see it.
  // It's deleted when the run ends, along with the card.
  const channel = await interaction.client.channels.fetch(run.channelId);
  const message = await channel.send({
    content: `${roles.join(' ')} **${run.dungeon}** (${formatWhen(run.at, run.whenText)}) still needs ${need}. ${where}`,
    allowedMentions: { roles: roles.map((r) => r.id) },
    reply: { messageReference: boardId, failIfNotExists: false },
  });
  if (runs[boardId] !== run) return message.delete().catch(() => {}); // the run ended meanwhile
  (run.pingIds ??= []).push(message.id);
  save();
  await ephemeral(interaction, `Pinged in <#${run.channelId}>.`);
}

function showEditForm(interaction, run, boardId) {
  if (!canManage(interaction, run.hostId)) return ephemeral(interaction, `Only the host (${mention(run.hostId)}) can do that.`);
  const { tz } = zoneOf(interaction.user.id);

  // Prefilled as "21/11/2026 20:00" in the editor's timezone, which reads back to exactly the same moment.
  const when = new TextInputBuilder()
    .setCustomId('when')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100)
    .setValue(run.at ? formatEditable(run.at, tz) : run.whenText.slice(0, 100));
  const note = new TextInputBuilder().setCustomId('note').setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300);
  if (run.note) note.setValue(run.note);

  const modal = new ModalBuilder()
    .setCustomId(`run:edited:${boardId}`)
    .setTitle(`Edit ${run.dungeon}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('When')
        .setDescription(`Your timezone: ${tz}. E.g. sat 20:00, tomorrow 8pm, 21/11 19:30`.slice(0, 100))
        .setTextInputComponent(when),
      new LabelBuilder().setLabel('Note').setDescription('Leave empty to remove the note.').setTextInputComponent(note),
    );
  return interaction.showModal(modal);
}

async function saveEdit(interaction, run, boardId) {
  if (!canManage(interaction, run.hostId)) return ephemeral(interaction, `Only the host (${mention(run.hostId)}) can do that.`);
  const userId = interaction.user.id;
  const whenText = interaction.fields.getTextInputValue('when').trim();
  const note = interaction.fields.getTextInputValue('note').trim() || null;
  const at = readTime(whenText, userId);
  const newAt = at?.getTime() ?? null;

  const timeChanged = newAt !== run.at || (!newAt && whenText !== run.whenText);
  const noteChanged = note !== run.note;
  if (!timeChanged && !noteChanged) return ephemeral(interaction, 'Nothing changed.');
  if (timeChanged) {
    run.at = newAt;
    run.whenText = whenText;
  }
  run.note = note;
  touch(run);
  save();

  if (!interaction.isFromMessage()) return ephemeral(interaction, 'Saved. The board will catch up on its next change.');
  await show(interaction, run, boardId);

  const { client } = interaction;
  if (timeChanged) {
    const people = everyoneOnBoard(run).filter((id) => id !== userId);
    await postInThread(
      client,
      run.threadId,
      `🕒 ${mention(userId)} moved the run to ${formatWhen(run.at, run.whenText)}. ${people.map(mention).join(' ')}`.trim(),
      people,
    );
    await renameThread(client, run.threadId, threadName(run, zoneOf(userId).tz));
    await ephemeral(interaction, `Updated. ${timeFeedback(whenText, at, userId)}`);
  } else {
    await postInThread(client, run.threadId, `📝 ${mention(userId)} updated the note: ${note ?? '(removed)'}`);
    await ephemeral(interaction, 'Note updated.');
  }
}

async function finish(interaction, run, boardId, action) {
  if (!canManage(interaction, run.hostId)) return ephemeral(interaction, `Only the host (${mention(run.hostId)}) can do that.`);
  run.status = action === 'done' ? 'closed' : 'cancelled';
  delete runs[boardId];
  save();

  await interaction.update(board(run));
  const people = everyoneOnBoard(run).filter((id) => id !== interaction.user.id);
  const notice =
    action === 'cancel'
      ? { content: `❌ ${mention(interaction.user.id)} cancelled this run. ${people.map(mention).join(' ')}`.trim(), userIds: people }
      : { content: '✅ Run marked done. GG!', userIds: [] };
  await finishBoard(interaction.client, kind, run, boardId, { notice, skip: interaction.message.id });
}
