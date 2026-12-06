// /lookup: how to craft something, what it needs and who in the group can make it, from WoW Forever's own game data
// only (see gamedata/build.mjs and docs/lookup-design.md). Where things drop or sell isn't in the game files, so recipe
// items and reagents link to Wowhead. In #crafting-lookup the answer is public, so the channel becomes a searchable
// list; anywhere else only the asker sees it. Lookups never ping anyone.
//
// An answer is a snapshot: any click on its buttons redraws it with current data.
//   ✅ I can make this   which of your characters know the recipe (stored with the characters, in chars.js)
//   ✏️ Add a note        your own note on the item, one per person. Manage Messages can also remove other people's.
//   📦 Request this      a form that posts a /mats request (mats.js handles it: mats:ask:<value>)
// Its picture (2026-12-06): the item's icon in the top-right corner (see game.iconOf), and each mat in the 🧪 Reagents
// and 📦 Raw mats lists gets its icon as one of the bot's own emojis (emojis.js). If those emojis ever pushed an answer
// over Discord's 6,000-character limit, it's drawn without them.
// Custom ids carry what the answer is about, as its autocomplete value: look:can:i:14046, look:note:r:20010,
// and their forms look:knew:<value>, look:noted:<value>. So the buttons keep working after a restart.
// /mats posts the same answer under a request's board, scaled to the amount asked for ("how it's made"). Its custom
// ids end with the amount (look:can:i:14046:20), so a click redraws it scaled. It has no 📦.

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
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  embedLength,
} from 'discord.js';
import { LOOKUP_CHANNEL, PRIMARY_PROFESSIONS, SECONDARY_PROFESSIONS } from '../../config.mjs';
import { emojiOf, loadEmojis } from '../emojis.js';
import * as game from '../gamedata.js';
import { save, table } from '../store.js';
import { relative } from '../time.js';
import { canManage, ephemeral, fitField, mention, roleByName } from '../util.js';
import { charsOf, craftersOf, knowsForm, readKnowsForm, toggleKnown, withChar } from './chars.js';

export const prefix = 'look';
// Notes: what an answer is about (noteKey) -> userId -> { text, at }. Empty entries are deleted.
const notes = table('notes');
const MAX_NOTE = 200;
const NOTES_SHOWN = 3;

const PROFESSIONS = [...PRIMARY_PROFESSIONS, ...SECONDARY_PROFESSIONS];
const profEmoji = (name) => PROFESSIONS.find((p) => p.name === name)?.emoji ?? '🔨';
const EMBED_LIMIT = 6000;
const QUALITY_COLORS = [0x9d9d9d, 0xffffff, 0x1eff00, 0x0070dd, 0xa335ee, 0xff8000];
const REP_NOTE = "Reputation and Merchant's Favor costs aren't in the game files: check Wowhead.";
// Forever's own trade goods categories, as shown on a mat's answer.
const KIND_NAMES = {
  herb: 'Herb',
  metal: 'Metal & stone',
  leather: 'Leather',
  enchanting: 'Enchanting material',
  cloth: 'Cloth',
  cooking: 'Cooking ingredient',
  elemental: 'Elemental',
  parts: 'Part',
};

export const command = new SlashCommandBuilder()
  .setName('lookup')
  .setDescription('How to craft something, what it needs and who can make it')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((o) =>
    o.setName('item').setDescription('A crafted item, a mat or a recipe, e.g. Runecloth Bag').setRequired(true).setAutocomplete(true).setMaxLength(100),
  );

export async function autocomplete(interaction) {
  const typed = interaction.options.getFocused();
  if (!game.ready) return interaction.respond([]);
  const choices = game.search(typed).map((e) => {
    const label = `${e.name} · ${e.hint}`;
    return { name: label.length > 100 ? e.name.slice(0, 100) : label, value: e.value };
  });
  await interaction.respond(choices);
}

// The mat icons: the bot's own emojis, loaded (and the missing ones uploaded in the background) on start-up.
export async function onReady(client) {
  await loadEmojis(client);
}

const isLookupChannel = (channel) => channel?.name?.toLowerCase() === LOOKUP_CHANNEL;

export async function execute(interaction) {
  if (!game.ready) {
    return ephemeral(interaction, "The crafting data isn't built yet. An admin needs to run `npm run gamedata` and restart the bot.");
  }
  const typed = interaction.options.getString('item', true);
  const subject = game.resolve(typed);
  if (!subject) {
    const close = game.search(typed, 5);
    const hint = close.length ? `Did you mean: ${close.map((e) => `**${e.name}**`).join(', ')}?` : 'Pick a name from the list as you type.';
    return ephemeral(interaction, `I don't know "${typed.trim()}". ${hint}`);
  }

  const answer = render(interaction.guild, subject);
  const inChannel = isLookupChannel(interaction.channel);
  if (inChannel) return interaction.reply({ ...answer, allowedMentions: { parse: [] } });

  const channel = interaction.guild.channels.cache.find((c) => isLookupChannel(c));
  const tip = channel ? `Use \`/lookup\` in <#${channel.id}> to share an answer with everyone.` : undefined;
  return interaction.reply({ ...answer, content: tip, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

// ---------- Rendering ----------

/**
 * An answer: an embed for a crafted item, a mat, a recipe item or a recipe that makes no item, with its buttons.
 * Mentions in it never ping: embeds don't notify anyone.
 */
export function render(guild, subject, { amount = null, emojis = true } = {}) {
  const ctx = { guild, amount, emojis };
  let embed;
  let link;
  if (subject.type === 'recipe') {
    const r = game.recipe(subject.id);
    embed = recipeEmbed(ctx, r, r.name, null);
    link = r.makes ? game.wowheadItem(r.makes) : game.wowheadSpell(r.id);
  } else {
    const id = subject.id;
    const taught = game.recipeItem(id);
    const made = game.recipesMaking(id);
    if (taught) embed = recipeEmbed(ctx, game.recipe(taught.teaches), game.itemName(id), id);
    else if (made.length) embed = craftedEmbed(ctx, id, made);
    else embed = matEmbed(ctx, id);
    link = game.wowheadItem(id);
  }
  if (amount) embed.setDescription([`🛠️ **How it's made**, for ${amount}`, embed.data.description].filter(Boolean).join('\n'));
  addNotes(embed, noteKey(subject));
  embed.setFooter({ text: footerText() }).setTimestamp().setThumbnail(game.iconOf(subject));
  if (emojis && embedLength(embed.toJSON()) > EMBED_LIMIT) return render(guild, subject, { amount, emojis: false });

  const row = new ActionRowBuilder();
  if (game.recipesOf(subject).length) {
    row.addComponents(
      new ButtonBuilder().setCustomId(idFor('can', subject, amount)).setLabel('I can make this').setEmoji('✅').setStyle(ButtonStyle.Success),
    );
  }
  row.addComponents(new ButtonBuilder().setCustomId(idFor('note', subject, amount)).setLabel('Add a note').setEmoji('✏️').setStyle(ButtonStyle.Secondary));
  if (!amount) {
    row.addComponents(
      new ButtonBuilder().setCustomId(`mats:ask:${game.valueOf(subject)}`).setLabel('Request this').setEmoji('📦').setStyle(ButtonStyle.Secondary),
    );
  }
  row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Wowhead').setURL(link));
  return { embeds: [embed], components: [row] };
}

/** A button's or form's custom id: what the answer is about, then the amount when it's scaled to a request. */
const idFor = (action, subject, amount) => `look:${action}:${game.valueOf(subject)}${amount ? `:${amount}` : ''}`;

function footerText() {
  const forever = game.version.forever.split('.').slice(0, 3).join('.');
  return `WoW Forever ${forever} game data · as of`;
}

const qualityColor = (itemId) => QUALITY_COLORS[game.item(itemId)?.q ?? 1] ?? QUALITY_COLORS[1];
const title = (text) => text.slice(0, 256);
const linked = (itemId) => `[${game.itemName(itemId)}](${game.wowheadItem(itemId)})`;
/** A mat's icon, as an emoji and a space, in the mat lists. */
const iconText = (ctx, itemId) => (ctx.emojis ? emojiOf(itemId) : '');

/** A crafted item: each recipe that makes it. */
function craftedEmbed(ctx, itemId, made) {
  const embed = new EmbedBuilder()
    .setTitle(title(`${profEmoji(made[0].prof)} ${game.itemName(itemId)}`))
    .setURL(game.wowheadItem(itemId))
    .setColor(qualityColor(itemId));
  if (made.length > 1) embed.setDescription(`${made.length} recipes make this. Each one is below.`);
  for (const r of made.slice(0, 2)) addRecipeFields(ctx, embed, r, made.length > 1);
  if (made.length > 2) embed.addFields({ name: 'More recipes', value: made.slice(2).map((r) => `• ${r.name} (${r.prof})`).join('\n').slice(0, 1024) });
  if (!ctx.amount) addUsedIn(embed, itemId);
  return embed;
}

/** A recipe, looked up by its own name (enchants, Smelt Thorium) or by the recipe item that teaches it. */
function recipeEmbed(ctx, r, name, recipeItemId) {
  const embed = new EmbedBuilder()
    .setTitle(title(`${profEmoji(r.prof)} ${name}`))
    .setURL(recipeItemId ? game.wowheadItem(recipeItemId) : r.makes ? game.wowheadItem(r.makes) : game.wowheadSpell(r.id))
    .setColor(r.makes ? qualityColor(r.makes) : QUALITY_COLORS[1]);
  if (recipeItemId && r.makes) embed.setDescription(`Teaches **${game.itemName(r.makes)}** (${r.prof}).`);
  else if (recipeItemId) embed.setDescription(`Teaches **${r.name}** (${r.prof}).`);
  else if (r.makes && r.name !== game.itemName(r.makes)) embed.setDescription(`Makes **${game.itemName(r.makes)}**.`);
  addRecipeFields(ctx, embed, r, false);
  return embed;
}

/** A mat nobody crafts: what kind of mat it is, who might gather it and what it's used in. */
function matEmbed(ctx, itemId) {
  const kind = KIND_NAMES[game.kindOf(itemId)];
  const embed = new EmbedBuilder()
    .setTitle(title(`📦 ${game.itemName(itemId)}`))
    .setURL(game.wowheadItem(itemId))
    .setColor(qualityColor(itemId))
    .setDescription(`${kind ? `${kind}. ` : ''}Where it drops or sells isn't in the game files: the **Wowhead** button has it.`);
  const prof = game.gatheredWith(itemId);
  if (prof) {
    const role = roleByName(ctx.guild, prof);
    embed.addFields({ name: '👥 Who might have it', value: `${profEmoji(prof)} ${prof}${role ? `: ${peopleText(ctx, prof)}` : ''}` });
  }
  if (!ctx.amount) addUsedIn(embed, itemId);
  return embed;
}

/**
 * How to learn, prerequisites, reagents, raw mats, who might have the mats, and who can make it. With ctx.amount, the
 * reagents and raw mats are for that many: a recipe that makes 5 per craft needs 4 crafts for 20.
 */
function addRecipeFields(ctx, embed, r, labelled) {
  const head = (text) => (labelled ? `${text} · ${r.name}`.slice(0, 256) : text);
  const crafts = ctx.amount ? Math.ceil(ctx.amount / (r.count || 1)) : 1;
  const forAmount = ctx.amount ? ` for ${ctx.amount}${crafts !== ctx.amount ? ` (${crafts} craft${crafts === 1 ? '' : 's'})` : ''}` : '';
  const makes = r.count > 1 ? ` Makes ${r.count} per craft.` : '';
  embed.addFields({ name: head('📖 How to learn'), value: (learnText(r) + makes).slice(0, 1024) });
  embed.addFields({ name: head('✅ Requires'), value: requiresText(r).slice(0, 1024) });

  const reagents = r.reagents.map(([id, n]) => {
    const crafted = game.isBrokenDown(id, r) ? ` 🔨 ${game.recipesMaking(id)[0].prof}` : '';
    return `${iconText(ctx, id)}${n * crafts}× ${linked(id)}${crafted}`;
  });
  embed.addFields({ name: head(`🧪 Reagents${forAmount}`), value: reagents.length ? fitField(reagents) : 'None' });

  const raw = game.rawMats(r, crafts);
  const brokeDown =
    raw.length !== r.reagents.length || raw.some(([id, n], i) => String(r.reagents[i]?.[0]) !== id || r.reagents[i][1] * crafts !== n);
  if (brokeDown) {
    const list = fitField(raw.map(([id, n]) => `${iconText(ctx, id)}${n}× ${game.itemName(id)}`), ', ');
    embed.addFields({ name: head(`📦 Raw mats in total${forAmount}`), value: list });
  }

  const gatherers = gatherersText(ctx, raw);
  if (gatherers.length) embed.addFields({ name: head('👥 Who might have the mats'), value: fitField(gatherers) });
  embed.addFields({ name: head('👥 Who can make it'), value: whoText(ctx, r) });
}

function learnText(r) {
  const learn = r.learn ?? {};
  if (learn.how === 'auto') return `Learned with ${r.prof}, no recipe needed.`;
  if (learn.items?.length) {
    return `${learn.items.map((id) => `📜 ${linked(id)}`).join('\n')}\n-# Where it drops or sells isn't in the game files: follow the link.`;
  }
  return `No recipe item teaches it, so most likely a ${r.prof} trainer. The game files don't say: check Wowhead.`;
}

function requiresText(r) {
  const learn = r.learn ?? {};
  const parts = [`${profEmoji(r.prof)} ${r.prof}${learn.skill ? ` ${learn.skill}` : ''}`];
  if (learn.spec) parts.push(`🎓 ${learn.spec}`);
  if (learn.rep) parts.push(`🤝 ${learn.rep.faction}: ${learn.rep.level}`);
  if (r.station) parts.push(`🏠 Station: ${r.station}`);
  if (r.tools?.length) parts.push(`🔧 ${r.tools.join(', ')}`);
  if (r.cooldown) parts.push(`⏳ Cooldown ${duration(r.cooldown)}`);
  return `${parts.join(' · ')}\n-# ${REP_NOTE}`;
}

const duration = (seconds) => {
  const days = seconds / 86_400;
  if (days >= 1) return `${+days.toFixed(1)} day${days === 1 ? '' : 's'}`;
  const hours = seconds / 3600;
  return hours >= 1 ? `${+hours.toFixed(1)} h` : `${Math.round(seconds / 60)} min`;
};

// ---------- People ----------

/** The gathered raw mats, by gathering profession: "🌿 Rosecap, Frilled Lichen: @a @b". */
function gatherersText(ctx, raw) {
  const byProf = new Map();
  for (const [id] of raw) {
    const prof = game.gatheredWith(id);
    if (prof) (byProf.get(prof) ?? byProf.set(prof, []).get(prof)).push(game.itemName(id));
  }
  return [...byProf].map(([prof, mats]) => `${profEmoji(prof)} ${mats.join(', ')}: ${peopleText(ctx, prof)}`);
}

/** The members with a role (bots left out), or null when the member list isn't loaded or the role doesn't exist. */
const membersWith = (ctx, prof) => {
  const role = roleByName(ctx.guild, prof);
  return role?.members ? [...role.members.values()].filter((m) => !m.user?.bot) : null;
};

/**
 * The members who have a profession's role, as mentions (shown, never pinged), leaving out `skip`. Falls back to the
 * role itself when nobody is listed, and to the profession's name when the role doesn't exist.
 */
function peopleText(ctx, prof, skip = new Set()) {
  const role = roleByName(ctx.guild, prof);
  if (!role) return prof;
  const people = (membersWith(ctx, prof) ?? []).filter((m) => !skip.has(m.id));
  if (!people.length) return `<@&${role.id}>`;
  return people.slice(0, 10).map((m) => `<@${m.id}>`).join(' ') + (people.length > 10 ? ` +${people.length - 10}` : '');
}

/** ✅ the characters marked as knowing the recipe, then the others with the profession role who might. */
function whoText(ctx, r) {
  const crafters = craftersOf(r.id);
  const marked = new Set(crafters.map((c) => c.userId));
  const lines = [];
  if (crafters.length) lines.push(`✅ ${crafters.map((c) => withChar(c.userId, c.names.join(', '))).join(' · ')}`);
  const maybe = (membersWith(ctx, r.prof) ?? []).filter((m) => !marked.has(m.id));
  if (maybe.length) lines.push(`Might be able to: ${peopleText(ctx, r.prof, marked)} (they have the ${r.prof} role)`);
  else if (!crafters.length) lines.push(`Ask ${peopleText(ctx, r.prof)}.`);
  if (!crafters.length) lines.push('-# Can you make it? Click ✅ **I can make this**.');
  return fitField(lines);
}

function addUsedIn(embed, itemId) {
  const used = game.recipesUsing(itemId);
  if (!used.length) return;
  const names = [...new Set(used.map((r) => r.name))];
  const shown = names.slice(0, 5).join(', ');
  embed.addFields({ name: `🧩 Used in ${names.length} recipe${names.length === 1 ? '' : 's'}`, value: `${shown}${names.length > 5 ? ` + ${names.length - 5} more` : ''}`.slice(0, 1024) });
}

// ---------- Notes ----------

/**
 * What notes are kept under. A recipe item and a recipe share the notes of the item they make, so "Pattern: Runecloth
 * Bag" and "Runecloth Bag" show the same ones. A recipe that makes no item (an enchant) and a mat have their own.
 */
function noteKey(subject) {
  const teaches = subject.type === 'recipe' || game.recipeItem(subject.id);
  const r = teaches ? game.recipesOf(subject)[0] : null;
  if (r) return r.makes ? `i:${r.makes}` : `r:${r.id}`;
  return game.valueOf(subject);
}

/** The newest notes, then how many more there are. */
function addNotes(embed, key) {
  const list = Object.entries(notes[key] ?? {}).sort(([, a], [, b]) => b.at - a.at);
  if (!list.length) return;
  const lines = list.slice(0, NOTES_SHOWN).map(([userId, n]) => `${mention(userId)}: ${n.text} · ${relative(n.at)}`);
  if (list.length > NOTES_SHOWN) lines.push(`+${list.length - NOTES_SHOWN} more`);
  embed.addFields({ name: '📝 Notes', value: fitField(lines) });
}

// ---------- Buttons and forms ----------

export async function handleComponent(interaction) {
  // look:<action>:<i|r>:<id>, then the amount on an answer scaled to a /mats request.
  const [, action, type, id, amountText] = interaction.customId.split(':');
  const subject = game.ready ? game.resolve(`${type}:${id}`) : null;
  if (!subject) return ephemeral(interaction, 'This answer is out of date. Use `/lookup` again.');
  const amount = Number(amountText) || null;
  if (action === 'can') return canMake(interaction, subject, amount);
  if (action === 'knew') return savedKnows(interaction, subject, amount);
  if (action === 'note') return showNoteForm(interaction, subject, amount);
  if (action === 'noted') return saveNote(interaction, subject, amount);
}

/** Redraws the answer that was clicked (a form's answer too), with current data. */
const redraw = (interaction, subject, amount) =>
  interaction.update({ ...render(interaction.guild, subject, { amount }), allowedMentions: { parse: [] } });

/**
 * ✅ I can make this. Someone with one character and one recipe to mark toggles it straight away; anyone else gets
 * a form to pick which characters know which recipe.
 */
async function canMake(interaction, subject, amount) {
  const recipes = game.recipesOf(subject);
  const userId = interaction.user.id;
  const list = charsOf(userId);
  if (!recipes.length) return ephemeral(interaction, "Nobody crafts this, so there's nothing to mark.");
  if (!list.length) {
    return ephemeral(
      interaction,
      "First save your character's name: `/char` with the **add** option. Then click ✅ again.\n" +
        'Marking lots of recipes? `/char` with **recipe** is quicker.',
    );
  }
  if (list.length === 1 && recipes.length === 1) {
    const text = toggleKnown(userId, list[0], recipes[0]);
    save();
    await redraw(interaction, subject, amount);
    return ephemeral(interaction, `${text}\nClick ✅ again to undo. Marking lots of recipes? \`/char\` with **recipe** is quicker.`);
  }
  const name = recipes.length === 1 ? recipes[0].name : game.nameOf(subject);
  return interaction.showModal(knowsForm(idFor('knew', subject, amount), userId, recipes, `Can you make ${name}?`));
}

async function savedKnows(interaction, subject, amount) {
  const text = readKnowsForm(interaction, game.recipesOf(subject));
  save();
  if (interaction.isFromMessage()) await redraw(interaction, subject, amount);
  return ephemeral(interaction, text);
}

/** ✏️ Add a note: your own note, prefilled. Someone with Manage Messages can also remove other people's. */
function showNoteForm(interaction, subject, amount) {
  const key = noteKey(subject);
  const userId = interaction.user.id;
  const mine = notes[key]?.[userId];
  const input = new TextInputBuilder()
    .setCustomId('text')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(MAX_NOTE)
    .setPlaceholder('A tip, a price, where you found it…');
  if (mine) input.setValue(mine.text);
  const modal = new ModalBuilder()
    .setCustomId(idFor('noted', subject, amount))
    .setTitle(`Note on ${game.nameOf(subject)}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Your note')
        .setDescription('Everyone sees it on this answer. Leave it empty to delete yours.')
        .setTextInputComponent(input),
    );
  const others = canManage(interaction, null) ? Object.entries(notes[key] ?? {}).filter(([id]) => id !== userId).slice(0, 25) : [];
  if (others.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId('remove')
      .setRequired(false)
      .setMinValues(0)
      .setMaxValues(others.length)
      .setPlaceholder('Keep them all')
      .addOptions(
        others.map(([id, n]) => ({
          label: (interaction.guild.members?.cache?.get(id)?.displayName ?? `Member ${id}`).slice(0, 100),
          value: id,
          description: n.text.slice(0, 100),
        })),
      );
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Remove other people's notes")
        .setDescription('Only people who can manage messages see this.')
        .setStringSelectMenuComponent(menu),
    );
  }
  return interaction.showModal(modal);
}

async function saveNote(interaction, subject, amount) {
  const key = noteKey(subject);
  const userId = interaction.user.id;
  const text = interaction.fields.getTextInputValue('text').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);
  const removing = canManage(interaction, null) && interaction.fields.fields.has('remove') ? interaction.fields.getStringSelectValues('remove') : [];

  const list = { ...notes[key] };
  const done = [];
  if (text && text !== list[userId]?.text) {
    done.push(list[userId] ? 'Your note is updated.' : 'Your note is added.');
    list[userId] = { text, at: Date.now() };
  } else if (!text && list[userId]) {
    delete list[userId];
    done.push('Your note is deleted.');
  }
  for (const id of removing) {
    if (id === userId || !list[id]) continue;
    delete list[id];
    done.push(`Removed ${mention(id)}'s note.`);
  }
  if (!done.length) return ephemeral(interaction, 'Nothing changed.');
  if (Object.keys(list).length) notes[key] = list;
  else delete notes[key];
  save();

  if (interaction.isFromMessage()) await redraw(interaction, subject, amount);
  return ephemeral(interaction, done.join(' '));
}
