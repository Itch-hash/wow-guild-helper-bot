// /mats: posts a mat (or craft) request. Helpers pledge an amount, then mark it sent once it's in the mail,
// so the board always shows who is covering what. #mat-requests only gets a short card per request; the full
// board, with the buttons, is pinned in the request's own thread. When the requester closes it (or it expires),
// the board goes to #mat-archive, the card leaves the channel and the thread is closed.
//
// Link-up with the crafting data (docs/lookup-design.md, stage 3). `item` autocompletes from what /lookup knows, but
// any text is accepted. When the name matches exactly (ignoring case):
//   - the request uses the game's spelling, and the profession fills itself in (one the requester picks wins)
//   - the card pings the people who marked ✅ that they can make it, else the profession's role (a raw mat: the
//     gathering role)
//   - for a crafted item or an enchant, the /lookup answer scaled to the amount goes under the board in the thread
//     ("how it's made"), so the card and the board keep their size
// 📦 Request this on a /lookup answer (mats:ask:<value>, form mats:asked:<value>) posts a request the same way.
// A known item also gets its icon in the corner of the card and the board (and so of the archived board), the same
// picture as its /lookup answer. It's looked up by the request's name every time, so older requests get it too.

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
import { BOARD_CHANNELS, EXPIRY, PRIMARY_PROFESSIONS, SECONDARY_PROFESSIONS } from '../../config.mjs';
import * as game from '../gamedata.js';
import { save, table } from '../store.js';
import { relative } from '../time.js';
import {
  COLORS,
  DAY,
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
  postThreadExtra,
  redrawBoards,
  roleByName,
  showBoard,
  tidyBoards,
  touch,
} from '../util.js';
import { charMenu, charsOf, cleanName, craftersOf, mainOf, onCharsChange, withChar } from './chars.js';
import { render as lookupAnswer } from './lookup.js';

export const prefix = 'mats';
// Only open requests are stored, keyed by their card's id. A finished one is deleted; #mat-archive keeps its board.
const requests = table('mats');
migrateRecords(requests);

// A request nobody closes closes itself after some days without a pledge, send or message in its thread.
const expiresAt = (req) => (req.updatedAt ?? req.createdAt) + EXPIRY.idleDays * DAY;

export const onReady = (client) =>
  tidyBoards(client, kind, {
    expiresAt,
    idle: () => true,
    notice: (req) => ({
      content: `⌛ ${mention(req.requesterId)} this request had no activity for ${EXPIRY.idleDays} days, so it closed itself. Post a new \`/mats\` if you still need it.`,
      userIds: [req.requesterId],
    }),
  });
const PROFESSIONS = [...PRIMARY_PROFESSIONS, ...SECONDARY_PROFESSIONS];
const MAX_AMOUNT = 10_000;

// Characters: the requester's "Mail to" is the one they gave in mail_to, else their main. A helper sends from the
// one they picked when pledging, else their main.
const mailToOf = (req) => req.mailTo ?? mainOf(req.requesterId);
const senderOf = (pledge) => pledge.from ?? mainOf(pledge.userId);
const fromText = (name) => (name ? ` from **${name}**` : '');
/** The item's icon, for the card and the board: null for a name the crafting data doesn't know. */
const iconOf = (req) => (game.ready ? game.iconOf(requestable(game.resolve(req.item))) : null);

export const command = new SlashCommandBuilder()
  .setName('mats')
  .setDescription('Ask the group for mats or a craft')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((o) =>
    o
      .setName('item')
      .setDescription('What you need, e.g. Thorium Bar. Pick it from the list so the right people get pinged.')
      .setRequired(true)
      .setAutocomplete(true)
      .setMaxLength(100),
  )
  .addIntegerOption((o) => o.setName('amount').setDescription('How many').setRequired(true).setMinValue(1).setMaxValue(MAX_AMOUNT))
  .addStringOption((o) =>
    o
      .setName('profession')
      .setDescription('Who to ask. Filled in for items picked from the list; pick one to change it.')
      .addChoices(...PROFESSIONS.map((p) => ({ name: p.name, value: p.name }))),
  )
  .addStringOption((o) =>
    o.setName('mail_to').setDescription('Which of your characters to mail it to (default: your main from /char)').setAutocomplete(true).setMaxLength(40),
  )
  .addStringOption((o) => o.setName('for').setDescription('What it is for, e.g. Imperial Plate Chest').setMaxLength(100))
  .addStringOption((o) => o.setName('offering').setDescription('What you give back, e.g. gold, Runecloth, free').setMaxLength(100))
  .addBooleanOption((o) => o.setName('ping').setDescription('Ping the people who can help (default: yes)'));

// ---------- Rendering ----------

const sum = (req, field) => req.pledges.reduce((n, p) => n + p[field], 0);

function progressBar(sent, pledged, amount) {
  const cells = 10;
  const sentCells = Math.round((Math.min(sent, amount) / amount) * cells);
  const pledgedCells = Math.max(0, Math.round((Math.min(pledged, amount) / amount) * cells) - sentCells);
  return '🟩'.repeat(sentCells) + '🟨'.repeat(pledgedCells) + '⬜'.repeat(cells - sentCells - pledgedCells);
}

function pledgeLine(p) {
  const state = p.sent >= p.amount ? '📬 sent' : p.sent > 0 ? `📬 ${p.sent} sent, ${p.amount - p.sent} to go` : 'pledged';
  return `${withChar(p.userId, senderOf(p))}: **${p.amount}** · ${state}`;
}

function render(req) {
  const pledged = sum(req, 'amount');
  const sent = sum(req, 'sent');
  const prof = PROFESSIONS.find((p) => p.name === req.profession);
  const suffix = { open: '', closed: ' · ✅ Received', cancelled: ' · ❌ Cancelled', expired: ' · ⌛ Expired' }[req.status];
  const color = req.status === 'open' ? (sent >= req.amount ? COLORS.full : COLORS.open) : COLORS[req.status];
  const mailTo = mailToOf(req);

  const embed = new EmbedBuilder()
    .setTitle(`🔨 ${req.amount}x ${req.item}${suffix}`.slice(0, 256))
    .setColor(color)
    .setThumbnail(iconOf(req))
    .setDescription(
      [
        `👤 Requested by ${mention(req.requesterId)}`,
        mailTo && `📮 Mail to: **${mailTo}**`,
        req.forWhat && `🎯 For: ${req.forWhat}`,
        req.offering && `💰 Offering: ${req.offering}`,
        prof && `${prof.emoji} ${prof.name}`,
        '',
        progressBar(sent, pledged, req.amount),
        `📦 Pledged **${pledged}/${req.amount}** · 📬 Sent **${sent}/${req.amount}**`,
        req.status === 'open' && `⌛ Closes itself ${relative(expiresAt(req))} unless someone pledges, sends or posts in its thread`,
      ]
        .filter((line) => typeof line === 'string')
        .join('\n'),
    )
    .addFields({
      name: 'Helpers',
      value: req.pledges.length ? fitField(req.pledges.map(pledgeLine)) : 'Nobody yet. Click **I can help**!',
    });

  const footer = {
    open: 'I can help: pledge an amount (0 withdraws). Mark sent: once it is in the mail. ✅ ❌ are for the requester.',
    closed: 'All done, thanks everyone!',
    cancelled: 'This request was cancelled.',
    expired: `No activity for ${EXPIRY.idleDays} days, so this request closed itself.`,
  }[req.status];
  return embed.setFooter({ text: footer });
}

function buttons(req) {
  if (req.status !== 'open') return [];
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('mats:pledge').setLabel('I can help').setEmoji('🙋').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('mats:sent').setLabel('Mark sent').setEmoji('📬').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('mats:done').setLabel('Received').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('mats:cancel').setLabel('Cancel').setEmoji('❌').setStyle(ButtonStyle.Danger),
    ),
  ];
}

const refresh = (req) => ({ embeds: [render(req)], components: buttons(req) });

/** The short card in #mat-requests: what, for whom, how far along, and a link to the thread. No buttons. */
function card(req) {
  const pledged = sum(req, 'amount');
  const sent = sum(req, 'sent');
  const mailTo = mailToOf(req);
  const embed = new EmbedBuilder()
    .setTitle(`🔨 ${req.amount}x ${req.item}`.slice(0, 256))
    .setColor(sent >= req.amount ? COLORS.full : COLORS.open)
    .setThumbnail(iconOf(req))
    .setDescription(
      [
        `👤 ${mention(req.requesterId)}${mailTo ? ` · 📮 Mail to **${mailTo}**` : ''}`,
        `📦 Pledged **${pledged}/${req.amount}** · 📬 Sent **${sent}/${req.amount}**`,
        `💬 Help out in <#${req.threadId}>`,
      ].join('\n'),
    );
  return { embeds: [embed], components: [] };
}

// What the shared board helpers in util.js need to know about mat requests.
export const kind = {
  label: 'mat request',
  records: requests,
  view: { board: refresh, card },
  archive: BOARD_CHANNELS.matArchive,
  threadName: (req) => `${req.amount}x ${req.item}`,
  people: (req) => [...new Set([req.requesterId, ...req.pledges.map((p) => p.userId)])],
};

/** Shows the request's new state on the message that was clicked, then on its other message. */
const show = (interaction, req, boardId) => showBoard(interaction, kind, req, boardId);

// Redraw the requests someone made or helps with when they change their characters.
onCharsChange((client, userId) =>
  redrawBoards(client, kind, (req) => req.requesterId === userId || req.pledges.some((p) => p.userId === userId)),
);

// ---------- Slash command ----------

/**
 * item suggests what /lookup knows, plus the text as typed. mail_to suggests your own characters. Both take any text:
 * another name you type is used as it is.
 */
export async function autocomplete(interaction) {
  const { name: option, value } = interaction.options.getFocused(true);
  const typed = value.trim();
  if (option === 'item') return interaction.respond(itemChoices(typed));
  const mine = charsOf(interaction.user.id);
  const choices = mine
    .filter((c) => c.toLowerCase().includes(typed.toLowerCase()))
    .map((c) => ({ name: c === mine[0] ? `${c} (main)` : c, value: c }));
  const name = cleanName(typed);
  if (name && !mine.some((c) => c.toLowerCase() === name.toLowerCase())) choices.push({ name, value: name });
  await interaction.respond(choices.slice(0, 25));
}

/**
 * Names the crafting data knows, each under the item a request would be for ("Smelt Thorium" suggests Thorium Bar),
 * then the typed text as it is, unless it already is one of them.
 */
function itemChoices(typed) {
  if (!typed) return [];
  const choices = [];
  const seen = new Set();
  for (const e of game.ready ? game.search(typed, 50) : []) {
    const name = game.nameOf(requestable(game.resolve(e.value)));
    if (seen.has(name.toLowerCase()) || name.length > 100) continue;
    seen.add(name.toLowerCase());
    choices.push({ name: `${name} · ${e.hint}`.slice(0, 100), value: name });
    if (choices.length === 24) break;
  }
  if (!seen.has(typed.toLowerCase())) choices.push({ name: `${typed} · as typed`.slice(0, 100), value: typed.slice(0, 100) });
  return choices;
}

export async function execute(interaction) {
  const mailToText = interaction.options.getString('mail_to');
  const mailTo = mailToText ? cleanName(mailToText) : null;
  if (mailToText && !mailTo) {
    return ephemeral(interaction, `"${mailToText}" doesn't look like a character name. Use letters, with spaces, ' or - between words.`);
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await postRequest(interaction, {
    item: interaction.options.getString('item', true).trim(),
    amount: interaction.options.getInteger('amount', true),
    profession: interaction.options.getString('profession'),
    forWhat: interaction.options.getString('for')?.trim() || null,
    offering: interaction.options.getString('offering')?.trim() || null,
    mailTo,
    ping: interaction.options.getBoolean('ping') ?? true,
  });
}

/**
 * Posts a new request, from /mats or from 📦 Request this, and answers the requester (whose reply is deferred):
 * the card (with its pings), the thread with the board, then "how it's made" under the board.
 */
async function postRequest(interaction, { item, amount, profession, forWhat, offering, mailTo, ping }) {
  const link = linkUp(item, profession);
  const req = {
    requesterId: interaction.user.id,
    item: link?.name ?? item,
    amount,
    profession: profession ?? link?.profession ?? null,
    forWhat,
    offering,
    mailTo,
    pledges: [],
    status: 'open',
    createdAt: Date.now(),
  };
  const call = ping ? whoToPing(interaction.guild, req, link) : null;

  const channel = await boardChannel(interaction, BOARD_CHANNELS.mats);
  const message = await postBoard(interaction.client, channel, kind, req, {
    content: call?.content,
    allowedMentions: call?.allowedMentions,
  });
  requests[message.id] = req;
  save();
  await addToThread(interaction.client, req.threadId, req.requesterId);
  const how = link?.subject ? await postThreadExtra(interaction.client, req, lookupAnswer(interaction.guild, link.subject, { amount })) : null;
  if (how) save();

  const where = req.threadBoardId ? `Posted! Your request's board is in <#${req.threadId}>.` : `Posted: ${message.url}`;
  const charNote = mailToOf(req)
    ? `Helpers will mail it to **${mailToOf(req)}**.`
    : "Tip: save your character's name with `/char`, so helpers know who to mail it to.";
  const lines = [
    where,
    call?.told,
    how && `How to make ${amount}, from the game data, is under the board.`,
    charNote,
    "You'll get a ping in its thread when someone pledges or sends. Click **Received** there once you have everything.",
    `If it goes ${EXPIRY.idleDays} days without a pledge, send or message in its thread, it closes itself.`,
  ];
  await interaction.editReply({ content: lines.filter(Boolean).join('\n'), allowedMentions: { parse: [] } });
}

// ---------- Link-up with the crafting data ----------

/** What a request is for: a recipe that makes an item stands for the item (Smelt Thorium asks for Thorium Bars). */
function requestable(subject) {
  const r = subject?.type === 'recipe' ? game.recipe(subject.id) : null;
  return r?.makes ? { type: 'item', id: String(r.makes) } : subject;
}

/**
 * What the crafting data says about a requested item whose name it knows (ignoring case), or null:
 *   name        the game's spelling
 *   profession  who to ask: the gathering profession for a raw mat, else the profession of the usual recipe
 *               (a transmute or another recipe with a cooldown only when nothing else makes it)
 *   recipes     whose ✅ crafters get pinged: the usual recipes, or every one of the profession the requester picked
 *   subject     what "how it's made" is about. Null for a mat, and for a recipe item: nobody crafts a pattern.
 */
function linkUp(text, picked) {
  const subject = game.ready ? requestable(game.resolve(text)) : null;
  if (!subject) return null;
  const name = game.nameOf(subject);
  const gatherer = subject.type === 'item' ? game.gatheredWith(subject.id) : null;
  const making = subject.type === 'item' && game.recipeItem(subject.id) ? [] : game.recipesOf(subject);
  if (gatherer || !making.length) return { name, profession: gatherer, recipes: [], subject: null };
  const usual = making.filter((r) => !r.cooldown);
  const candidates = usual.length ? usual : making;
  return { name, profession: candidates[0].prof, recipes: picked ? making.filter((r) => r.prof === picked) : candidates, subject };
}

/**
 * Who a new request pings: the people who marked ✅ that they can make it (not the requester), else the profession's
 * role. Returns { content, allowedMentions, told } (told: what the requester's reply says about it), or null.
 */
function whoToPing(guild, req, link) {
  const crafters = [...new Set((link?.recipes ?? []).flatMap((r) => craftersOf(r.id).map((c) => c.userId)))].filter(
    (id) => id !== req.requesterId,
  );
  if (crafters.length) {
    return {
      content: `${crafters.map(mention).join(' ')} you marked that you can make this. Can you help?`,
      allowedMentions: { users: crafters },
      told: `Pinged ${crafters.length === 1 ? 'the 1 person' : `the ${crafters.length} people`} who marked that they can make it.`,
    };
  }
  const role = req.profession ? roleByName(guild, req.profession) : null;
  if (!role) return null;
  return { content: `${role} can anyone help with this?`, allowedMentions: { roles: [role.id] }, told: `Pinged ${role}.` };
}

// ---------- 📦 Request this, on a /lookup answer ----------

/** Text from a form, or '' for a box that didn't come back. */
function formText(interaction, id) {
  try {
    return (interaction.fields.getTextInputValue(id) ?? '').trim();
  } catch {
    return '';
  }
}

/** The form: how many, what it's for, what you give back, and (with 2+ characters) which one to mail it to. */
function showRequestForm(interaction, value) {
  const subject = game.ready ? requestable(game.resolve(value)) : null;
  if (!subject) return ephemeral(interaction, 'This answer is out of date. Use `/lookup` again.');
  const box = (id, max, placeholder) =>
    new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setMaxLength(max).setPlaceholder(placeholder);
  const modal = new ModalBuilder()
    .setCustomId(`mats:asked:${game.valueOf(subject)}`)
    .setTitle(`Request ${game.nameOf(subject)}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel('How many?').setTextInputComponent(box('amount', 5, 'e.g. 20').setRequired(true)),
      new LabelBuilder()
        .setLabel('What is it for?')
        .setDescription('Optional')
        .setTextInputComponent(box('for', 100, 'e.g. Imperial Plate Chest').setRequired(false)),
      new LabelBuilder()
        .setLabel('What do you give back?')
        .setDescription('Optional')
        .setTextInputComponent(box('offering', 100, 'e.g. gold, Runecloth, free').setRequired(false)),
    );
  const mailTo = charMenu('mailTo', interaction.user.id);
  if (mailTo) {
    modal.addLabelComponents(new LabelBuilder().setLabel('Mail to').setDescription('Which of your characters gets it').setStringSelectMenuComponent(mailTo));
  }
  return interaction.showModal(modal);
}

async function saveRequestForm(interaction, value) {
  const subject = game.ready ? requestable(game.resolve(value)) : null;
  if (!subject) return ephemeral(interaction, 'This answer is out of date. Use `/lookup` again.');
  const raw = formText(interaction, 'amount');
  const amount = Number(raw);
  if (!/^\d+$/.test(raw) || amount < 1 || amount > MAX_AMOUNT) {
    return ephemeral(interaction, `"${raw}" isn't a whole number between 1 and ${MAX_AMOUNT}. Click 📦 **Request this** to try again.`);
  }
  const picked = interaction.fields.fields.has('mailTo') ? (interaction.fields.getStringSelectValues('mailTo')[0] ?? null) : null;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await postRequest(interaction, {
    item: game.valueOf(subject),
    amount,
    profession: null,
    forWhat: formText(interaction, 'for') || null,
    offering: formText(interaction, 'offering') || null,
    // Keeping the main unsaved lets the board follow a later `/char main`, like /mats without mail_to.
    mailTo: picked && picked !== mainOf(interaction.user.id) ? picked : null,
    ping: true,
  });
}

// ---------- Buttons and the pledge form ----------

export async function handleComponent(interaction) {
  const [, action, ...rest] = interaction.customId.split(':');
  if (action === 'ask') return showRequestForm(interaction, rest.join(':'));
  if (action === 'asked') return saveRequestForm(interaction, rest.join(':'));
  const formBoardId = rest[0];
  // Forms carry the board's id. Buttons are on the board in the thread (or in the channel).
  const boardId = interaction.isModalSubmit() ? formBoardId : boardIdOf(requests, interaction.message.id);
  const req = requests[boardId];
  if (req?.status !== 'open') return ephemeral(interaction, 'This request is already closed.');

  if (action === 'pledge') return showPledgeForm(interaction, req, boardId);
  if (action === 'pledged') return savePledge(interaction, req, boardId);
  if (action === 'sent') return markSent(interaction, req, boardId);
  if (action === 'done' || action === 'cancel') return finish(interaction, req, boardId, action);
}

function showPledgeForm(interaction, req, boardId) {
  const userId = interaction.user.id;
  if (userId === req.requesterId) return ephemeral(interaction, "That's your own request. Others click this to help you.");

  const mine = req.pledges.find((p) => p.userId === userId);
  const stillNeeded = Math.max(0, req.amount - sum(req, 'amount') + (mine?.amount ?? 0));
  const hint = mine
    ? `You pledged ${mine.amount}${mine.sent ? ` and sent ${mine.sent}, so the minimum is ${mine.sent}` : '. Enter 0 to withdraw'}.`
    : `Still needed: ${stillNeeded}.`;

  const input = new TextInputBuilder()
    .setCustomId('amount')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(5)
    .setValue(String(mine?.amount ?? Math.max(1, stillNeeded)));
  const modal = new ModalBuilder()
    .setCustomId(`mats:pledged:${boardId}`)
    .setTitle(`Help with ${req.item}`.slice(0, 45))
    .addLabelComponents(new LabelBuilder().setLabel('How many can you send?').setDescription(hint).setTextInputComponent(input));
  // Someone with several characters picks which one sends it; with one or none there's nothing to ask.
  const from = charMenu('from', userId, mine?.from);
  if (from) modal.addLabelComponents(new LabelBuilder().setLabel('Sending from').setStringSelectMenuComponent(from));
  return interaction.showModal(modal);
}

async function savePledge(interaction, req, boardId) {
  const raw = interaction.fields.getTextInputValue('amount').trim();
  if (!/^\d+$/.test(raw) || Number(raw) > MAX_AMOUNT) {
    return ephemeral(interaction, `"${raw}" isn't a whole number between 0 and ${MAX_AMOUNT}.`);
  }
  const amount = Number(raw);
  const userId = interaction.user.id;
  const from = interaction.fields.fields.has('from') ? (interaction.fields.getStringSelectValues('from')[0] ?? null) : null;
  const index = req.pledges.findIndex((p) => p.userId === userId);
  const mine = req.pledges[index];
  const fromChanged = Boolean(mine && from && from !== senderOf(mine));

  if (mine && amount < mine.sent) return ephemeral(interaction, `You've already sent ${mine.sent}, so you can't pledge less than that.`);
  if (!mine && amount === 0) return ephemeral(interaction, 'Nothing pledged, nothing changed.');
  if (mine && amount === mine.amount && !fromChanged) return ephemeral(interaction, `You're already down for ${amount}.`);

  let news;
  if (amount === 0) {
    req.pledges.splice(index, 1);
    news = `${mention(userId)} withdrew their pledge.`;
  } else if (mine) {
    news =
      amount === mine.amount
        ? `${mention(userId)} will send from **${from}** instead.`
        : `${mention(userId)} changed their pledge from ${mine.amount} to ${amount}x ${req.item}.`;
    mine.amount = amount;
    if (from) mine.from = from;
  } else {
    req.pledges.push({ userId, amount, sent: 0, from });
    news = `🙋 ${mention(userId)} will send ${amount}x ${req.item}${fromText(from ?? mainOf(userId))}.`;
  }
  touch(req);
  save();

  if (!interaction.isFromMessage()) return ephemeral(interaction, 'Saved. The board will catch up on its next change.');
  await show(interaction, req, boardId);
  if (amount > 0) {
    await ephemeral(interaction, `Thanks! Click **Mark sent** on the board once the ${req.item} is in the mail.`);
    await addToThread(interaction.client, req.threadId, userId);
  }
  await postInThread(interaction.client, req.threadId, `${mention(req.requesterId)} ${news}`, [req.requesterId]);
}

async function markSent(interaction, req, boardId) {
  const userId = interaction.user.id;
  const mine = req.pledges.find((p) => p.userId === userId);
  if (!mine) return ephemeral(interaction, 'Click **I can help** first to say how many you are sending.');
  if (mine.sent >= mine.amount) return ephemeral(interaction, `You've already marked all ${mine.amount} as sent.`);

  const justSent = mine.amount - mine.sent;
  mine.sent = mine.amount;
  touch(req);
  save();

  await show(interaction, req, boardId);
  const covered = sum(req, 'sent') >= req.amount ? ' That covers the whole request. Click **Received** on the board once it arrives.' : '';
  await postInThread(
    interaction.client,
    req.threadId,
    `📬 ${mention(req.requesterId)}, ${mention(userId)} mailed you ${justSent}x ${req.item}${fromText(senderOf(mine))}.${covered}`,
    [req.requesterId],
  );
}

async function finish(interaction, req, boardId, action) {
  if (!canManage(interaction, req.requesterId)) {
    return ephemeral(interaction, `Only the requester (${mention(req.requesterId)}) can do that.`);
  }
  req.status = action === 'done' ? 'closed' : 'cancelled';
  delete requests[boardId];
  save();

  await interaction.update(refresh(req));
  let notice;
  if (action === 'done') {
    const helpers = req.pledges.filter((p) => p.sent > 0).map((p) => p.userId);
    const thanks = helpers.length ? ` Thanks ${helpers.map(mention).join(' ')}!` : '';
    notice = { content: `✅ ${mention(req.requesterId)} got everything.${thanks}`, userIds: helpers };
  } else {
    // Only people who still have something unsent need to hear about it.
    const pending = req.pledges.filter((p) => p.sent < p.amount).map((p) => p.userId);
    const unsent = pending.length ? ` ${pending.map(mention).join(' ')} no need to send anything.` : '';
    notice = { content: `❌ This request was cancelled.${unsent}`, userIds: pending };
  }
  await finishBoard(interaction.client, kind, req, boardId, { notice, skip: interaction.message.id });
}
