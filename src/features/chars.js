// /char: each person saves their WoW Forever character names once. Boards show them next to the person:
// who to mail on a /mats request, which character each helper sends from, and who is coming on a /run.
// The first character is the main. Boards show it unless the person picks another one for that board.
// Each character also has the recipes it can make (`/char recipe`, or ✅ on a /lookup answer), so /lookup can say
// who to ask. Removing a character drops its recipes.
// `/char` on its own shows your list; every change replies with the updated list.

import { InteractionContextType, LabelBuilder, ModalBuilder, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { PRIMARY_PROFESSIONS, SECONDARY_PROFESSIONS } from '../../config.mjs';
import * as game from '../gamedata.js';
import { save, table } from '../store.js';
import { ephemeral, mention } from '../util.js';

export const prefix = 'char';
// userId -> character names, main first. Someone with no characters has no entry.
const chars = table('chars');
// userId -> { character name -> recipe ids it can make }. Only characters on the person's list, and no empty lists.
const known = table('known');
const MAX_CHARS = 10;
const MAX_NAME = 40;
const PROFESSIONS = [...PRIMARY_PROFESSIONS, ...SECONDARY_PROFESSIONS];
const profEmoji = (name) => PROFESSIONS.find((p) => p.name === name)?.emoji ?? '🔨';

/** Someone's saved characters, main first. */
export const charsOf = (userId) => chars[userId] ?? [];
export const mainOf = (userId) => charsOf(userId)[0] ?? null;

/** "@someone (Thrall)", or just the mention when no character is known. */
export const withChar = (userId, name) => (name ? `${mention(userId)} (${name})` : mention(userId));

/** Tidies a typed character name, or returns null if it isn't one: letters, with single spaces, ' or - between words. */
export function cleanName(text) {
  const name = text.trim().replace(/\s+/g, ' ').replace(/’/g, "'");
  if (name.length < 2 || name.length > MAX_NAME) return null;
  return /^[\p{L}\p{M}]+(?:['\- ][\p{L}\p{M}]+)*$/u.test(name) ? name : null;
}

const indexIn = (list, name) => list.findIndex((c) => c.toLowerCase() === name.trim().toLowerCase());

/**
 * A menu to pick one of someone's characters, or null if they have fewer than two (nothing to pick).
 * `current` is preselected if it's on their list, otherwise their main.
 */
export function charMenu(customId, userId, current = null) {
  const list = charsOf(userId);
  if (list.length < 2) return null;
  const selected = current && list.includes(current) ? current : list[0];
  return new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder('Pick a character')
    .addOptions(list.map((name, i) => ({ label: name, value: name, description: i === 0 ? 'Main' : undefined, default: name === selected })));
}

// Features redraw their open boards when someone's characters change, so the new names show right away.
const listeners = [];
export const onCharsChange = (listener) => listeners.push(listener);

// ---------- Recipes each character can make ----------

const knownBy = (userId, name) => known[userId]?.[name] ?? [];
const knows = (userId, name, recipeId) => knownBy(userId, name).includes(String(recipeId));

/** Who can make a recipe: [{ userId, names }], with each person's characters that know it, in list order. */
export function craftersOf(recipeId) {
  const out = [];
  for (const userId of Object.keys(known)) {
    const names = charsOf(userId).filter((c) => knows(userId, c, recipeId));
    if (names.length) out.push({ userId, names });
  }
  return out;
}

/** Sets exactly which of someone's characters know a recipe. Returns { added, removed }; the caller saves. */
function setKnown(userId, recipeId, names) {
  const id = String(recipeId);
  const added = [];
  const removed = [];
  for (const c of charsOf(userId)) {
    const wanted = names.includes(c);
    if (knows(userId, c, id) === wanted) continue;
    const mine = (known[userId] ??= {});
    if (wanted) {
      mine[c] = [...(mine[c] ?? []), id];
      added.push(c);
    } else {
      mine[c] = mine[c].filter((x) => x !== id);
      if (!mine[c].length) delete mine[c];
      removed.push(c);
    }
  }
  if (known[userId] && !Object.keys(known[userId]).length) delete known[userId];
  return { added, removed };
}

/** Forgets the recipes of characters that are no longer on someone's list. The caller saves. */
function dropRecipesOfGone(userId) {
  const mine = known[userId];
  if (!mine) return;
  for (const name of Object.keys(mine)) if (!charsOf(userId).includes(name)) delete mine[name];
  if (!Object.keys(mine).length) delete known[userId];
}

/** "**A**", "**A** and **B**", "**A**, **B** and **C**". */
function names(list) {
  const bold = list.map((n) => `**${n}**`);
  return bold.length > 1 ? `${bold.slice(0, -1).join(', ')} and ${bold.at(-1)}` : bold[0];
}

const changeLines = (r, { added, removed }) => [
  ...(added.length ? [`✅ ${names(added)} can make **${r.name}** (${r.prof}).`] : []),
  ...(removed.length ? [`Unmarked **${r.name}** on ${names(removed)}.`] : []),
];

/** Marks a recipe on one character, or unmarks it if it's already marked. Returns what changed, as text; the caller saves. */
export function toggleKnown(userId, name, r) {
  const marked = charsOf(userId).filter((c) => knows(userId, c, r.id));
  const next = marked.includes(name) ? marked.filter((c) => c !== name) : [...marked, name];
  return changeLines(r, setKnown(userId, r.id, next)).join('\n');
}

/**
 * A form asking which of someone's characters can make each recipe (at most 5; no item has more than 2), with
 * today's marks preselected. Null if they have no characters.
 */
export function knowsForm(customId, userId, recipes, title) {
  const list = charsOf(userId);
  if (!list.length) return null;
  const modal = new ModalBuilder().setCustomId(customId).setTitle(title.slice(0, 45));
  for (const r of recipes.slice(0, 5)) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`k${r.id}`)
      .setRequired(false)
      .setMinValues(0)
      .setMaxValues(list.length)
      .setPlaceholder('None of them')
      .addOptions(list.map((c, i) => ({ label: c, value: c, description: i === 0 ? 'Main' : undefined, default: knows(userId, c, r.id) })));
    const label = recipes.length > 1 ? `${r.name} (${r.prof})` : 'Which of your characters can make it?';
    modal.addLabelComponents(new LabelBuilder().setLabel(label.slice(0, 45)).setDescription('Pick none to unmark it.').setStringSelectMenuComponent(menu));
  }
  return modal;
}

/** Saves a knowsForm: each recipe's characters become the ones picked. Returns what changed, as text; the caller saves. */
export function readKnowsForm(interaction, recipes) {
  const lines = [];
  for (const r of recipes.slice(0, 5)) {
    const key = `k${r.id}`;
    // A menu left empty may not come back at all, which also means none.
    const picked = interaction.fields.fields.has(key) ? interaction.fields.getStringSelectValues(key) : [];
    lines.push(...changeLines(r, setKnown(interaction.user.id, r.id, picked)));
  }
  return lines.length ? lines.join('\n') : 'Nothing changed.';
}

/** One character's recipes for the /char list, grouped by profession: at most `max` names, then "+N more". */
function recipesLine(userId, name, max) {
  const list = knownBy(userId, name)
    .map((id) => game.recipe(id))
    .filter(Boolean)
    .sort((a, b) => a.prof.localeCompare(b.prof) || a.name.localeCompare(b.name));
  if (!list.length) return null;
  const byProf = new Map();
  for (const r of list) (byProf.get(r.prof) ?? byProf.set(r.prof, []).get(r.prof)).push(r.name);
  if (max === 0) {
    return `-# ${[...byProf].map(([p, n]) => `${profEmoji(p)} ${n.length} recipe${n.length === 1 ? '' : 's'}`).join(' · ')}`;
  }
  let shown = 0;
  const parts = [];
  for (const [p, n] of byProf) {
    const some = n.slice(0, max - shown);
    shown += some.length;
    if (some.length) parts.push(`${profEmoji(p)} ${some.join(', ')}`);
  }
  return `-# ${parts.join(' · ')}${list.length > shown ? ` +${list.length - shown} more` : ''}`;
}

// ---------- The command ----------

export const command = new SlashCommandBuilder()
  .setName('char')
  .setDescription('Show or change your WoW characters. Boards show them next to your name.')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((o) => o.setName('add').setDescription('Add a character, e.g. Thrall').setMaxLength(MAX_NAME))
  .addStringOption((o) =>
    o.setName('main').setDescription('Make this character your main (boards show it by default)').setAutocomplete(true).setMaxLength(MAX_NAME),
  )
  .addStringOption((o) => o.setName('remove').setDescription('Remove one of your characters').setAutocomplete(true).setMaxLength(MAX_NAME))
  .addStringOption((o) =>
    o.setName('recipe').setDescription('Mark a recipe your character can make, or unmark it, e.g. Runecloth Bag').setAutocomplete(true).setMaxLength(100),
  )
  .addStringOption((o) =>
    o
      .setName('character')
      .setDescription('Which of your characters knows that recipe (leave it out and the bot asks)')
      .setAutocomplete(true)
      .setMaxLength(MAX_NAME),
  )
  .addUserOption((o) => o.setName('member').setDescription("See someone else's characters"));

export async function autocomplete(interaction) {
  const { name, value } = interaction.options.getFocused(true);
  const userId = interaction.user.id;
  if (name === 'recipe') return interaction.respond(recipeChoices(userId, value));
  const typed = value.trim();
  const mine = charsOf(userId);
  const choices = mine
    .filter((c) => c.toLowerCase().includes(typed.toLowerCase()))
    .map((c) => ({ name: c === mine[0] ? `${c} (main)` : c, value: c }));
  // `main` can also name a new character, which gets added.
  const fresh = name === 'main' && cleanName(typed);
  if (fresh && indexIn(mine, fresh) === -1) choices.push({ name: `${fresh} (add as new)`, value: fresh });
  await interaction.respond(choices.slice(0, 25));
}

/** Recipes matching what was typed, each showing which of your characters already know it. Typed nothing: yours. */
function recipeChoices(userId, typed) {
  if (!game.ready) return [];
  const list = typed.trim()
    ? game.searchRecipes(typed)
    : [...new Set(Object.values(known[userId] ?? {}).flat())].map((id) => game.recipe(id)).filter(Boolean).slice(0, 25);
  return list.map((r) => {
    const who = charsOf(userId).filter((c) => knows(userId, c, r.id));
    const label = `${r.name} · ${r.prof}${who.length ? ` · ✅ ${who.join(', ')}` : ''}`;
    return { name: label.slice(0, 100), value: `r:${r.id}` };
  });
}

/** The list of someone's characters, as shown in every /char reply. */
function listText(userId, viewerId) {
  const list = charsOf(userId);
  const own = userId === viewerId;
  if (!list.length) {
    return own
      ? "You haven't saved any characters yet. Use `/char` with the **add** option and your character's name."
      : `${mention(userId)} hasn't saved any characters.`;
  }
  const title = own ? '**Your characters**' : `**${mention(userId)}'s characters**`;
  const help = own
    ? '\nBoards show your main. On `/mats` you can mail to another one with `mail_to`, ' +
      "and you can pick which one you're sending from or bringing when you help or join a run.\n" +
      'Mark what each one can craft with `recipe` (or ✅ on a `/lookup` answer), so `/lookup` shows who to ask.'
    : '';
  // Long recipe lists are cut short to stay under Discord's 2000-character message limit.
  let text = '';
  for (const max of [Infinity, 12, 6, 3, 0]) {
    const lines = list.flatMap((c, i) => [i === 0 ? `⭐ **${c}** (main)` : `• ${c}`, recipesLine(userId, c, max)]).filter(Boolean);
    text = [title, ...lines].join('\n') + help;
    if (text.length <= 1700) break;
  }
  return text;
}

export async function execute(interaction) {
  const add = interaction.options.getString('add');
  const main = interaction.options.getString('main');
  const remove = interaction.options.getString('remove');
  const recipeText = interaction.options.getString('recipe');
  const character = interaction.options.getString('character');
  const member = interaction.options.getUser('member');
  const userId = interaction.user.id;

  if (member) {
    if (add || main || remove || recipeText || character) {
      return ephemeral(interaction, 'You can only change your own characters. Leave out **member** to do that.');
    }
    return ephemeral(interaction, listText(member.id, userId));
  }
  if (character && !recipeText) return ephemeral(interaction, '**character** says which of your characters knows the **recipe**. Fill in both.');
  if (!add && !main && !remove && !recipeText) return ephemeral(interaction, listText(userId, userId));

  // Changes go to a copy, saved only if every step works, so a mistake changes nothing.
  const list = [...charsOf(userId)];
  const done = [];
  let named = null; // the character `add` or `main` named: a recipe goes on it unless `character` says otherwise
  const notAName = (text) => `"${text}" doesn't look like a character name. Use letters, with spaces, ' or - between words.`;
  const full = `You can save up to ${MAX_CHARS} characters. Remove one first.`;

  if (add) {
    const name = cleanName(add);
    if (!name) return ephemeral(interaction, notAName(add));
    const i = indexIn(list, name);
    if (i !== -1) {
      done.push(`**${list[i]}** is already on your list.`);
      named = list[i];
    } else if (list.length >= MAX_CHARS) return ephemeral(interaction, full);
    else {
      list.push(name);
      done.push(`Added **${name}**.`);
      named = name;
    }
  }
  if (remove) {
    const i = indexIn(list, remove);
    if (i === -1) return ephemeral(interaction, `You don't have a character called "${remove.trim()}".\n\n${listText(userId, userId)}`);
    const [gone] = list.splice(i, 1);
    const n = knownBy(userId, gone).length;
    done.push(`Removed **${gone}**${n ? ` and the ${n} recipe${n === 1 ? '' : 's'} marked on it` : ''}.`);
    if (i === 0 && list.length && !main) done.push(`**${list[0]}** is your main now.`);
  }
  if (main) {
    const name = cleanName(main);
    if (!name) return ephemeral(interaction, notAName(main));
    let i = indexIn(list, name);
    if (i === -1) {
      if (list.length >= MAX_CHARS) return ephemeral(interaction, full);
      list.push(name);
      done.push(`Added **${name}**.`);
      i = list.length - 1;
    }
    const [picked] = list.splice(i, 1);
    list.unshift(picked);
    done.push(`**${picked}** is your main.`);
    named = picked;
  }

  let recipe = null;
  let target = null;
  if (recipeText) {
    if (!game.ready) return ephemeral(interaction, "The crafting data isn't built yet. An admin needs to run `npm run gamedata` and restart the bot.");
    const found = game.findRecipes(recipeText);
    if (found.length !== 1) {
      const why = found.length ? `${found.length} recipes make that.` : `I don't know a recipe called "${recipeText.trim()}".`;
      return ephemeral(interaction, `${why} Pick one from the list as you type.`);
    }
    [recipe] = found;
    if (character) {
      const i = indexIn(list, character);
      if (i === -1) return ephemeral(interaction, `You don't have a character called "${character.trim()}". Add it with **add** first.`);
      target = list[i];
    } else {
      target = named ?? (list.length === 1 ? list[0] : null);
    }
    if (!target) {
      if (!list.length) return ephemeral(interaction, "Save your character first: `/char` with **add** (your character's name) and **recipe**.");
      if (done.length) return ephemeral(interaction, 'Which of your characters can make it? Fill in **character** too.');
      // Several characters and nothing else to change: ask which of them know it.
      return interaction.showModal(knowsForm(`char:knew:${recipe.id}`, userId, [recipe], `Can you make ${recipe.name}?`));
    }
  }

  if (list.length) chars[userId] = list;
  else delete chars[userId];
  dropRecipesOfGone(userId);
  if (recipe) done.push(toggleKnown(userId, target, recipe));
  save();
  await ephemeral(interaction, `${done.join(' ')}\n\n${listText(userId, userId)}`);

  // Boards only show names, so a recipe change alone doesn't redraw them.
  if (!add && !main && !remove) return;
  for (const listener of listeners) {
    await listener(interaction.client, userId).catch((e) => console.warn(`Could not redraw boards for ${userId}: ${e.message}`));
  }
}

/** The form `/char recipe` shows someone with several characters. */
export async function handleComponent(interaction) {
  const [, action, recipeId] = interaction.customId.split(':');
  if (action !== 'knew') return;
  const r = game.recipe(recipeId);
  if (!r) return ephemeral(interaction, "That recipe isn't in the crafting data anymore. Try `/char recipe` again.");
  const text = readKnowsForm(interaction, [r]);
  save();
  await ephemeral(interaction, `${text}\n\n${listText(interaction.user.id, interaction.user.id)}`);
}
