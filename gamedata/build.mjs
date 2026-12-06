// Builds gamedata/crafting.json, the data behind /lookup. Run it after a WoW Forever patch, then restart the bot:
//   npm run gamedata                          the latest Forever build on wago.tools
//   npm run gamedata -- --build 1.60.1.71139  a given Forever build
// Downloads are kept in gamedata/.cache, so rebuilding the same build downloads nothing.
//
// Everything comes from WoW Forever's own client tables on wago.tools (see docs/lookup-design.md): recipes, reagents,
// tools, stations, cooldowns, recipe items, item names and trade goods categories. Nothing comes from vanilla or
// Classic (the user's decision, 2026-12-04). Where things drop or sell isn't in the client, so answers link to Wowhead.
// Recipe items that only the other faction can use are left out, because the whole group plays Alliance.
// Never scrape Wowhead for this: they don't allow it. The bot only links to it.
//
// Icons (2026-12-06): each item's icon, and each profession's (shown for enchants), also come from Forever's tables.
// Discord can't show the game's own image files, so the bot links each icon's picture on Blizzard's icon server, or on
// Wowhead's image server for the few Blizzard lacks. This script checks once which server has each icon (one HEAD
// request each, remembered in gamedata/.cache/icon-hosts.json) and stores the link. An icon neither has gets none.

import fs from 'node:fs';
import path from 'node:path';

const FACTION = 'Alliance';
const DIR = import.meta.dirname;
const CACHE = path.join(DIR, '.cache');
const OUT = path.join(DIR, 'crafting.json');
const WAGO = 'https://wago.tools';
const PROFESSIONS = [
  'Alchemy', 'Blacksmithing', 'Enchanting', 'Engineering', 'Herbalism', 'Leatherworking', 'Mining', 'Skinning',
  'Tailoring', 'Cooking', 'Fishing', 'First Aid',
];
const REP_LEVELS = ['Hated', 'Hostile', 'Unfriendly', 'Neutral', 'Friendly', 'Honored', 'Revered', 'Exalted'];
const JUNK = /\[DNT\]|\(OLD\)|^zz|\bTEST\b|\[PH\]|deprecated|unused|\bQA\b/i;
// Forever's trade goods categories (Item.ClassID 7, by SubclassID). The bot tells from them who might gather a mat.
const TRADE_GOODS = { 1: 'parts', 5: 'cloth', 6: 'leather', 7: 'metal', 8: 'cooking', 9: 'herb', 10: 'elemental', 11: 'other', 12: 'enchanting' };

const log = (...args) => console.log(...args);
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? null : process.argv[i + 1];
};

// ---------- Downloads ----------

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'miners-n-diggers-gamedata' } });
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
  return res.json();
}

/** Downloads a file into the cache. Skips files already downloaded. */
async function download(url, file) {
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const res = await fetch(url, { headers: { 'User-Agent': 'miners-n-diggers-gamedata' } });
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
  fs.writeFileSync(`${file}.tmp`, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(`${file}.tmp`, file);
  return file;
}

/** Parses a CSV file (quoted fields may hold commas, quotes and line breaks) into objects keyed by the header. */
function readCsv(file) {
  const text = fs.readFileSync(file, 'utf8');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  const header = rows.shift();
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(header.map((k, i) => [k, r[i]])));
}

async function wagoTables(product, build, names) {
  const dir = path.join(CACHE, `${product}-${build}`);
  const tables = {};
  for (const name of names) {
    const file = await download(`${WAGO}/db2/${name}/csv?build=${build}`, path.join(dir, `${name}.csv`));
    tables[name] = readCsv(file);
  }
  return tables;
}

async function latestBuild(product) {
  const builds = await getJson(`${WAGO}/api/builds`);
  const version = builds[product]?.[0]?.version;
  if (!version) throw new Error(`wago.tools lists no ${product} build`);
  return version;
}

// ---------- Recipes ----------

const byId = (rows, key = 'ID') => new Map(rows.map((r) => [r[key], r]));
const groupBy = (rows, key) => {
  const map = new Map();
  for (const r of rows) (map.get(r[key]) ?? map.set(r[key], []).get(r[key])).push(r);
  return map;
};

function readRecipes(t) {
  const names = byId(t.SpellName);
  const itemNames = byId(t.ItemSparse);
  const professions = new Map(
    t.SkillLine.filter((s) => s.ParentSkillLineID === '0' && PROFESSIONS.includes(s.DisplayName_lang)).map((s) => [s.ID, s.DisplayName_lang]),
  );
  const effects = groupBy(t.SpellEffect, 'SpellID');
  const reagents = byId(t.SpellReagents, 'SpellID');
  const totems = byId(t.SpellTotems, 'SpellID');
  const totemNames = byId(t.TotemCategory);
  const focus = byId(t.SpellCastingRequirements, 'SpellID');
  const focusNames = byId(t.SpellFocusObject);
  const cooldowns = byId(t.SpellCooldowns.filter((c) => c.DifficultyID === '0'), 'SpellID');

  const recipes = {};
  for (const a of t.SkillLineAbility) {
    const prof = professions.get(a.SkillLine);
    const name = names.get(a.Spell)?.Name_lang;
    if (!prof || !name || JUNK.test(name)) continue;
    const spellEffects = effects.get(a.Spell) ?? [];
    const create = spellEffects.find((e) => e.Effect === '24' && itemNames.has(e.EffectItemType));
    const enchant = spellEffects.some((e) => e.Effect === '53');
    if (!create && !enchant) continue;

    const r = reagents.get(a.Spell);
    const list = [];
    for (let i = 0; i < 8; i++) {
      const id = Number(r?.[`Reagent_${i}`] ?? 0);
      if (id > 0 && itemNames.has(String(id))) list.push([id, Number(r[`ReagentCount_${i}`]) || 1]);
    }
    const tools = [];
    const tot = totems.get(a.Spell);
    for (const i of [0, 1]) {
      const category = totemNames.get(tot?.[`RequiredTotemCategoryID_${i}`])?.Name_lang;
      if (category) tools.push(category);
      const toolItem = itemNames.get(tot?.[`Totem_${i}`])?.Display_lang;
      if (toolItem) tools.push(toolItem);
    }
    const station = focusNames.get(focus.get(a.Spell)?.RequiresSpellFocus)?.Name_lang ?? null;
    const cd = cooldowns.get(a.Spell);
    const cooldownMs = Math.max(Number(cd?.RecoveryTime ?? 0), Number(cd?.CategoryRecoveryTime ?? 0));

    recipes[a.Spell] = {
      name,
      prof,
      makes: create ? Number(create.EffectItemType) : null,
      count: create ? Math.max(1, Math.round(Number(create.EffectBasePointsF) || 1)) : 0,
      reagents: list,
      tools: [...new Set(tools)],
      station,
      cooldown: cooldownMs >= 60_000 ? Math.round(cooldownMs / 1000) : 0,
      // auto: learned with the profession. Recipes a recipe item teaches become 'item' below. The client doesn't say
      // how the rest ('other') are learned: most likely from a trainer.
      learn: { how: a.AcquireMethod === '1' ? 'auto' : 'other' },
    };
  }
  return recipes;
}

/** Which race bits play `FACTION`, for the 64-bit race masks on items. */
function factionRaceMask(t) {
  let mask = 0n;
  const wanted = FACTION === 'Alliance' ? '0' : '1';
  for (const r of t.ChrRaces) if (r.Alliance === wanted && Number(r.PlayableRaceBit) >= 0) mask |= 1n << BigInt(r.PlayableRaceBit);
  return mask;
}

const raceMaskOf = (lo, hi) => (BigInt.asUintN(32, BigInt(lo || 0)) | (BigInt.asUintN(32, BigInt(hi || 0)) << 32n));

/** Recipe items (patterns, plans, formulas...): which recipe each teaches and what learning it requires. */
function readRecipeItems(t, recipes, raceMask) {
  const items = byId(t.Item);
  const sparse = byId(t.ItemSparse);
  const effects = byId(t.ItemEffect);
  const spellNames = byId(t.SpellName);
  const factions = byId(t.Faction);
  const recipeItems = {};
  for (const link of t.ItemXItemEffect) {
    const effect = effects.get(link.ItemEffectID);
    if (effect?.TriggerType !== '6' || !recipes[effect.SpellID] || items.get(link.ItemID)?.ClassID !== '9') continue;
    const s = sparse.get(link.ItemID);
    if (!s || JUNK.test(s.Display_lang)) continue;
    const races = raceMaskOf(s.AllowableRace_0, s.AllowableRace_1);
    const anyone = BigInt.asIntN(64, races) === -1n || races === 0n || races === 0xffffffffn;
    if (!anyone && (races & raceMask) === 0n) continue; // the other faction's version
    const rep = Number(s.MinFactionID) ? { faction: factions.get(s.MinFactionID)?.Name_lang, level: REP_LEVELS[Number(s.MinReputation)] } : null;
    recipeItems[link.ItemID] = {
      teaches: Number(effect.SpellID),
      skill: Number(s.RequiredSkillRank) || null,
      spec: spellNames.get(s.RequiredAbility)?.Name_lang ?? null,
      rep: rep?.faction ? rep : null,
    };
  }
  return recipeItems;
}

// ---------- Icons ----------

// Where an icon's picture is, by its name (inv_ingot_07). Both serve 56x56 JPGs, and need the name in lowercase.
const ICON_HOSTS = [
  ['Blizzard', (name) => `https://render.worldofwarcraft.com/us/icons/56/${name}.jpg`],
  ['Wowhead', (name) => `https://wow.zamimg.com/images/wow/icons/large/${name}.jpg`],
];
const HOSTS_FILE = path.join(CACHE, 'icon-hosts.json');

/**
 * Each item's icon file id: Item.IconFileDataID, or for the armour and weapons that have none there, the default icon
 * of the item's first appearance (ItemModifiedAppearance with the lowest OrderIndex, then ItemAppearance).
 */
function itemIconIds(t) {
  const items = byId(t.Item);
  const appearances = byId(t.ItemAppearance);
  const firstLook = new Map();
  for (const m of t.ItemModifiedAppearance) {
    const seen = firstLook.get(m.ItemID);
    if (!seen || Number(m.OrderIndex) < Number(seen.OrderIndex)) firstLook.set(m.ItemID, m);
  }
  return (itemId) =>
    Number(items.get(String(itemId))?.IconFileDataID) ||
    Number(appearances.get(firstLook.get(String(itemId))?.ItemAppearanceID)?.DefaultIconFileDataID) ||
    null;
}

/** An icon's name from its file id (Interface\ICONS\INV_Ingot_07.blp is inv_ingot_07), or null. */
function iconNames(t) {
  const files = byId(t.ManifestInterfaceData);
  return (fileId) => files.get(String(fileId))?.FileName?.toLowerCase().replace(/\.blp$/, '') || null;
}

/**
 * Whether a picture is there: true, false, or null when the server couldn't be reached (so it's checked again next time).
 */
async function online(url) {
  try {
    const res = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': 'miners-n-diggers-gamedata' }, signal: AbortSignal.timeout(15_000) });
    if (res.status >= 500) return null;
    return res.ok && Boolean(res.headers.get('content-type')?.startsWith('image/'));
  } catch {
    return null;
  }
}

/**
 * The picture's link for each icon name, on the first server that has it. Found links are remembered between runs;
 * icons no server has are checked again next run, in case a server adds them after a patch.
 */
async function hostIcons(names) {
  const found = fs.existsSync(HOSTS_FILE) ? JSON.parse(fs.readFileSync(HOSTS_FILE, 'utf8')) : {};
  // Names with other characters (one Forever icon has a space) aren't served anywhere.
  const todo = [...names].filter((name) => !found[name] && /^[a-z0-9_-]+$/.test(name));
  const unchecked = [];
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const name = todo[next++];
      for (const [, link] of ICON_HOSTS) {
        const there = await online(link(name));
        if (there === null) unchecked.push(name);
        if (there !== false) {
          if (there) found[name] = link(name);
          break;
        }
      }
    }
  };
  if (todo.length) log(`Checking ${todo.length} icons on the image servers...`);
  await Promise.all(Array.from({ length: 5 }, worker));
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(HOSTS_FILE, JSON.stringify(found, null, 1));
  return { found, unchecked };
}

// ---------- Putting it together ----------

const FOREVER_TABLES = [
  'SkillLine', 'SkillLineAbility', 'SpellName', 'SpellEffect', 'SpellReagents', 'SpellTotems', 'TotemCategory',
  'SpellCastingRequirements', 'SpellFocusObject', 'SpellCooldowns', 'Item', 'ItemSparse', 'ItemEffect', 'ItemXItemEffect',
  'Faction', 'ChrRaces', 'ItemModifiedAppearance', 'ItemAppearance', 'ManifestInterfaceData',
];

const build = arg('build') ?? (await latestBuild('wowf'));
log(`WoW Forever build ${build}`);
const t = await wagoTables('wowf', build, FOREVER_TABLES);

const recipes = readRecipes(t);
const recipeItems = readRecipeItems(t, recipes, factionRaceMask(t));
for (const [itemId, ri] of Object.entries(recipeItems)) {
  const r = recipes[ri.teaches];
  r.learn.items = [...(r.learn.items ?? []), Number(itemId)];
  if (r.learn.how === 'other') r.learn.how = 'item';
}
// What a recipe item asks for. The client has no skill level for recipes learned any other way.
for (const r of Object.values(recipes)) {
  const skills = (r.learn.items ?? []).map((id) => recipeItems[id].skill).filter(Boolean);
  if (skills.length) r.learn.skill = Math.min(...skills);
  const withSpec = (r.learn.items ?? []).map((id) => recipeItems[id]).find((ri) => ri.spec || ri.rep);
  if (withSpec?.spec) r.learn.spec = withSpec.spec;
  if (withSpec?.rep) r.learn.rep = withSpec.rep;
}

// Every item a recipe makes or uses, and every recipe item: its name, quality and trade goods category.
const wanted = new Set();
for (const r of Object.values(recipes)) {
  if (r.makes) wanted.add(r.makes);
  for (const [id] of r.reagents) wanted.add(id);
}
for (const id of Object.keys(recipeItems)) wanted.add(Number(id));
const sparse = byId(t.ItemSparse);
const itemRows = byId(t.Item);
const iconIdOf = itemIconIds(t);
const items = {};
for (const id of [...wanted].sort((a, b) => a - b)) {
  const s = sparse.get(String(id));
  if (!s) continue;
  const row = itemRows.get(String(id));
  const kind = row?.ClassID === '7' ? TRADE_GOODS[row.SubclassID] : undefined;
  const icon = iconIdOf(id);
  items[id] = { name: s.Display_lang, q: Number(s.OverallQualityID), ...(kind && { kind }), ...(icon && { icon }) };
}
// A profession's icon, for recipes that make no item: the game gives every enchant the same generic icon.
const professionIcons = {};
for (const s of t.SkillLine) {
  if (s.ParentSkillLineID === '0' && PROFESSIONS.includes(s.DisplayName_lang) && Number(s.SpellIconFileID)) {
    professionIcons[s.DisplayName_lang] = Number(s.SpellIconFileID);
  }
}

// Each icon's picture. An item or profession whose icon no server has gets none.
const nameOfIcon = iconNames(t);
const iconIds = new Set([...Object.values(items).map((i) => i.icon), ...Object.values(professionIcons)].filter(Boolean));
const { found, unchecked } = await hostIcons(new Set([...iconIds].map(nameOfIcon).filter(Boolean)));
const icons = {};
for (const fileId of [...iconIds].sort((a, b) => a - b)) {
  const link = found[nameOfIcon(fileId)];
  if (link) icons[fileId] = link;
}
for (const i of Object.values(items)) if (i.icon && !icons[i.icon]) delete i.icon;
for (const [prof, fileId] of Object.entries(professionIcons)) if (!icons[fileId]) delete professionIcons[prof];

// One entry per line, so a rebuild's changes are easy to read in a diff.
const section = (obj) => `{\n${Object.entries(obj).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n  }`;
const version = { forever: build, faction: FACTION, built: new Date().toISOString().slice(0, 10) };
fs.writeFileSync(
  OUT,
  `{\n  "version": ${JSON.stringify(version)},\n  "items": ${section(items)},\n  "recipes": ${section(recipes)},\n` +
    `  "recipeItems": ${section(recipeItems)},\n  "professionIcons": ${section(professionIcons)},\n  "icons": ${section(icons)}\n}\n`,
);

const list = Object.values(recipes);
const count = (how) => list.filter((r) => r.learn.how === how).length;
const links = Object.values(icons);
const on = (host) => links.filter((l) => new URL(l).hostname === new URL(ICON_HOSTS.find(([h]) => h === host)[1]('x')).hostname).length;
const missing = Object.entries(items).filter(([, i]) => !i.icon);
log(
  `Wrote ${path.relative(process.cwd(), OUT)}: ${list.length} recipes, ${Object.keys(recipeItems).length} recipe items, ` +
    `${Object.keys(items).length} items.\n` +
    `  Learned: ${count('auto')} with the profession, ${count('item')} from recipe items, ${count('other')} some other way (most likely a trainer).\n` +
    `  Icons: ${links.length} (${on('Blizzard')} on Blizzard's server, ${on('Wowhead')} on Wowhead's). ` +
    `${missing.length} item${missing.length === 1 ? ' has' : 's have'} no picture` +
    `${missing.length ? `: ${missing.slice(0, 5).map(([, i]) => i.name).join(', ')}${missing.length > 5 ? '…' : ''}` : ''}.` +
    `${unchecked.length ? `\n  ${unchecked.length} icons couldn't be checked (server unreachable): run it again later.` : ''}`,
);
