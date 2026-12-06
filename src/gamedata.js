// WoW Forever crafting data for /lookup, /mats and /char recipe: recipes, reagents, recipe items, trade goods
// categories and icons.
// All of it is WoW Forever's own game data: nothing from vanilla or Classic.
// It lives in gamedata/crafting.json, built by `npm run gamedata` (gamedata/build.mjs), and is loaded once at startup.
// Without that file the bot still runs; /lookup says the data isn't built yet.

import fs from 'node:fs';
import path from 'node:path';

const FILE = process.env.GAMEDATA_FILE ?? path.join(import.meta.dirname, '..', 'gamedata', 'crafting.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    console.warn(`No crafting data (${e.code === 'ENOENT' ? `${FILE} is missing` : e.message}). Run "npm run gamedata" to build it.`);
    return null;
  }
}

const data = load();
export const ready = data !== null;
export const version = data?.version ?? null;

const items = data?.items ?? {};
const recipes = data?.recipes ?? {};
const recipeItems = data?.recipeItems ?? {};
const professionIcons = data?.professionIcons ?? {};
const icons = data?.icons ?? {}; // icon file id -> link to its picture (Blizzard's icon server, else Wowhead's)

// Indexes, built once.
const making = new Map(); // item id -> recipe ids that create it
const using = new Map(); // item id -> recipe ids that use it as a reagent
const teachers = new Map(); // recipe id -> recipe item ids that teach it
const push = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);
for (const [id, r] of Object.entries(recipes)) {
  r.id = id;
  if (r.makes) push(making, String(r.makes), id);
  for (const [itemId] of r.reagents) push(using, String(itemId), id);
}
for (const [itemId, ri] of Object.entries(recipeItems)) push(teachers, String(ri.teaches), itemId);

export const item = (id) => items[id] ?? null;
export const itemName = (id) => items[id]?.name ?? `item ${id}`;
export const recipe = (id) => recipes[id] ?? null;
export const recipeItem = (id) => recipeItems[id] ?? null;
export const recipesMaking = (itemId) => (making.get(String(itemId)) ?? []).map((id) => recipes[id]);
export const recipesUsing = (itemId) => (using.get(String(itemId)) ?? []).map((id) => recipes[id]);
export const recipeItemsTeaching = (recipeId) => teachers.get(String(recipeId)) ?? [];
/** Forever's trade goods category of an item: herb, metal, leather, enchanting, cloth, cooking, elemental, parts, other, or null. */
export const kindOf = (itemId) => items[itemId]?.kind ?? null;

export const wowheadItem = (id) => `https://www.wowhead.com/forever/item=${id}`;
export const wowheadSpell = (id) => `https://www.wowhead.com/forever/spell=${id}`;

// ---------- Icons ----------

/** An item's icon file id, or null when no image server has its picture. */
export const itemIcon = (itemId) => items[itemId]?.icon ?? null;
/** The link to an icon's picture (56x56), by its file id, or null. */
export const iconUrl = (fileId) => icons[fileId] ?? null;

/**
 * The picture for an answer about `subject` (user's decisions, 2026-12-06): an item's own icon; for a recipe or a
 * recipe item, the icon of the item it makes (recipe scrolls share a few generic icons); for a recipe that makes no item
 * (an enchant), its profession's icon, because the game gives every enchant one generic icon. Null when there's none.
 */
export function iconOf(subject) {
  if (!subject) return null;
  const taught = subject.type === 'item' ? recipeItems[subject.id] : null;
  if (subject.type === 'item' && !taught) return iconUrl(itemIcon(subject.id));
  const r = recipes[taught ? taught.teaches : subject.id];
  if (!r) return null;
  return iconUrl(r.makes ? itemIcon(r.makes) : professionIcons[r.prof]);
}

/** Every icon a reagent uses, once each: [[fileId, link], ...]. Those are the icons in /lookup's mat lists. */
export function reagentIcons() {
  const ids = new Set([...using.keys()].map(itemIcon).filter((fileId) => fileId && icons[fileId]));
  return [...ids].map((fileId) => [fileId, icons[fileId]]);
}

// ---------- Names and search ----------

// Everything /lookup can show: crafted items, reagents, recipe items, recipes that make no item (enchants), and
// recipes whose name isn't the item's (Smelt Thorium, Transmute: Arcanite).
// value: "i:<item id>" or "r:<recipe id>", so a pick from the autocomplete list is exact.
const entries = [];
{
  const seen = new Set();
  const add = (name, value, hint) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ name, key, words: key.split(/[^\p{L}\p{N}']+/u).filter(Boolean), value, hint });
  };
  // Crafted items first, so a name shared by two items resolves to the one people craft.
  for (const id of making.keys()) add(itemName(id), `i:${id}`, recipes[making.get(id)[0]].prof);
  for (const r of Object.values(recipes)) if (!r.makes) add(r.name, `r:${r.id}`, r.prof);
  for (const id of using.keys()) add(itemName(id), `i:${id}`, 'mat');
  for (const id of Object.keys(recipeItems)) add(itemName(id), `i:${id}`, 'recipe');
  for (const r of Object.values(recipes)) if (r.makes) add(r.name, `r:${r.id}`, r.prof);
}

/** What a typed name or an autocomplete value points at: { type: 'item' | 'recipe', id }, or null. */
export function resolve(text) {
  const value = text?.trim();
  if (!value) return null;
  const picked = /^([ir]):(\d+)$/.exec(value);
  if (picked) {
    const [, type, id] = picked;
    if (type === 'i' && items[id]) return { type: 'item', id };
    if (type === 'r' && recipes[id]) return { type: 'recipe', id };
    return null;
  }
  const exact = entries.find((e) => e.key === value.toLowerCase());
  return exact ? resolve(exact.value) : null;
}

/** The name of what resolve() found. */
export const nameOf = (subject) => (subject.type === 'item' ? itemName(subject.id) : recipes[subject.id].name);

/** The autocomplete value that resolves back to a subject: "i:<item id>" or "r:<recipe id>". */
export const valueOf = (subject) => `${subject.type === 'item' ? 'i' : 'r'}:${subject.id}`;

/**
 * The recipes an answer is about: the recipe itself, the one a recipe item teaches, or every recipe that makes an
 * item. A mat nobody crafts has none.
 */
export function recipesOf(subject) {
  if (subject.type === 'recipe') return recipes[subject.id] ? [recipes[subject.id]] : [];
  const taught = recipeItems[subject.id];
  if (taught) return recipes[taught.teaches] ? [recipes[taught.teaches]] : [];
  return recipesMaking(subject.id);
}

/** The recipes a typed name or autocomplete value points at (see recipesOf). */
export function findRecipes(text) {
  const subject = resolve(text);
  return subject ? recipesOf(subject) : [];
}

/** Recipes matching what someone typed, best first, each once: for /char recipe's autocomplete. */
export function searchRecipes(text, limit = 25) {
  const found = new Map();
  for (const e of search(text, 100)) {
    for (const r of recipesOf(resolve(e.value))) if (!found.has(r.id)) found.set(r.id, r);
    if (found.size >= limit) break;
  }
  return [...found.values()].slice(0, limit);
}

/**
 * Names matching what someone typed, best first: the exact name, then names starting with it, then names
 * where every typed word starts a word ("bracer str" finds "Enchant Bracer - Superior Strength"), then names containing it.
 */
export function search(text, limit = 25) {
  const typed = text.trim().toLowerCase();
  if (!typed) return [];
  const words = typed.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const rank = (e) => {
    if (e.key === typed) return 0;
    if (e.key.startsWith(typed)) return 1;
    if (words.length && words.every((w) => e.words.some((x) => x.startsWith(w)))) return 2;
    if (e.key.includes(typed)) return 3;
    return -1;
  };
  const found = entries
    .map((e) => ({ e, r: rank(e) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.e.name.length - b.e.name.length || a.e.name.localeCompare(b.e.name))
    .slice(0, limit)
    .map((x) => x.e);
  return found.length || typed.length < 4 ? found : typos(typed, limit);
}

/** Names close to a misspelling ("runeclth" finds Runecloth): at most 1 typo per 4 letters, against a name or its start. */
function typos(typed, limit) {
  const most = Math.floor(typed.length / 4);
  return entries
    .map((e) => ({ e, d: Math.min(distance(typed, e.key), distance(typed, e.key.slice(0, typed.length + 1))) }))
    .filter((x) => x.d <= most)
    .sort((a, b) => a.d - b.d || a.e.name.length - b.e.name.length)
    .slice(0, limit)
    .map((x) => x.e);
}

/** Edit distance: how many letters to add, remove or change to turn a into b. */
function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

// ---------- Raw mats ----------

// Leather, herbs and enchanting mats are gathered (skinned, picked, disenchanted). A recipe that only turns one of the
// same kind into another (4 Light Leather into 1 Medium Leather) isn't how anyone gets them, so they count as raw mats.
// Without this, Rugged Leather would break down into thousands of Ruined Leather Scraps.
const GATHERED = new Set(['leather', 'herb', 'enchanting']);
const isUpgrade = (r) => r.reagents.length === 1 && kindOf(r.reagents[0][0]) === kindOf(r.makes);
const isBasic = (itemId) => GATHERED.has(kindOf(itemId)) && recipesMaking(itemId).every((r) => r.cooldown || isUpgrade(r));

// Who gathers each trade goods category: enchanters get their mats by disenchanting.
const GATHERING = { herb: 'Herbalism', metal: 'Mining', leather: 'Skinning', enchanting: 'Enchanting' };

/**
 * The profession that gathers a raw mat, from Forever's item categories, or null. Items people craft (bars, or an
 * Arcanite Bar from a transmute) have none. A leather or metal mat that drops from mobs still counts.
 */
export function gatheredWith(itemId) {
  const prof = GATHERING[kindOf(itemId)];
  return prof && (isBasic(itemId) || !recipesMaking(itemId).length) ? prof : null;
}

/**
 * The recipe to break a crafted reagent down with, or null to count it as a raw mat. Skips gathered mats (see above),
 * loops, and recipes with a cooldown: transmutes turn one essence or bar into another, which isn't how people get them.
 */
function breakdownRecipe(itemId, seen) {
  if (isBasic(itemId)) return null;
  const options = recipesMaking(itemId).filter((r) => !r.cooldown && !r.reagents.some(([id]) => seen.has(String(id))));
  options.sort((a, b) => a.reagents.length - b.reagents.length);
  return options[0] ?? null;
}

/**
 * Every raw mat needed for `crafts` crafts of a recipe, with crafted reagents broken down
 * (Runecloth Bag: 5 Bolt of Runecloth becomes 20 Runecloth). Returns [[itemId, count], ...] in recipe order.
 */
export function rawMats(r, crafts = 1) {
  const total = new Map();
  const expand = (rec, times, seen, depth) => {
    for (const [id, n] of rec.reagents) {
      const need = n * times;
      const sub = depth < 6 ? breakdownRecipe(id, seen) : null;
      if (sub) expand(sub, Math.ceil(need / (sub.count || 1)), new Set([...seen, String(id)]), depth + 1);
      else total.set(String(id), (total.get(String(id)) ?? 0) + need);
    }
  };
  expand(r, crafts, new Set(r.makes ? [String(r.makes)] : []), 0);
  return [...total];
}

/** Whether a reagent is broken down by rawMats(), for marking it as crafted. */
export const isBrokenDown = (itemId, r) => breakdownRecipe(itemId, new Set(r.makes ? [String(r.makes)] : [])) !== null;
