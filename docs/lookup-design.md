# Recipe and mats lookup: design

Agreed with the user in a `/grill-me` session on 2026-12-03. Every point below is a decision the user made, so don't re-ask it.

## Problem

Members don't know who in the group can craft an item, how to learn a recipe, what it requires, or where its mats come from.

## Data

- `npm run gamedata` builds one bundled file in `gamedata/`. This folder is committed and kept apart from `data/`, which holds the live store. The bot loads the file at startup.
- **Everything comes from the Forever client tables** on wago.tools (`https://wago.tools/db2/<Table>/csv?build=<build>`, product `wowf`): recipes, reagents, recipe items and their skill, specialization and reputation, tools, stations, cooldowns, and each mat's trade goods category (herb, metal & stone, leather, enchanting…).
- **No vanilla or Classic data** (the user's decision, 2026-12-04, overriding the first design: "the recipes should only reflect wow forever not classic/vanilla"). Stage 1 shipped with VMaNGOS sources (vendors, drops, trainers, gathering spots) and trainer skills estimated from vanilla. All of that was removed.
  - So answers don't say where things drop or sell. Recipe items and reagents link to Wowhead instead.
  - A recipe that no recipe item teaches shows "most likely a trainer", because the client doesn't say. It shows no skill level.
- Recipe items only the other faction can use are left out: the whole group plays Alliance.
- Every answer links to `https://www.wowhead.com/forever/item=<id>`. **Never scrape Wowhead**: they don't allow it.
- Every answer's footer shows the data version (for example "Forever 1.60.1").
- After a Forever patch, someone re-runs the script by hand. Nothing updates automatically.
- Blizzard's Forever API is not used: it's undocumented, out of date, and about half of its item lookups return 404.

## `/lookup <item>`

- It autocompletes from the data file.
- It covers crafting only: crafted items, reagents, and recipe items. Looking up "Pattern: X" shows the recipe it teaches.
- A crafted item's answer shows:
  - how to learn the recipe
  - prerequisites: skill, specialization, tool or station, cooldown length. Reputation and Merchant's Favor come only from notes or the Wowhead link.
  - the direct reagents (Wowhead links), with crafted ones marked 🔨 and their profession, plus a "Raw mats in total" line
  - who might have the raw mats: members with the gathering role that matches each mat's Forever category (herb → Herbalism, metal & stone → Mining, leather → Skinning, enchanting → Enchanting)
  - **who can make it**: characters marked ✅ first ("@Ali (Thornbrand, Ashvale)"), then "might be able to" (members with the profession role who haven't marked it)
  - notes: one per person per item, newest 3 shown, then "+N more"
- A raw mat's answer shows its category, who might have it, and "Used in" (the first 5 recipes plus a count).
- If two recipes make the same item, both are shown.
- **Where the answer appears:** in **#crafting-lookup** it's public. Anywhere else it's private, with a pointer to the channel.
- **Lookups never ping anyone.** Mentions are shown but don't notify.
- An answer is a **snapshot** with an "as of <time>" line. Any button click redraws that message with current data. Nothing about lookup messages is stored.
- Buttons:
  - **✅ I can make this**: a toggle. If you have 2+ characters, a private menu asks which one.
  - **✏️ Add a note**: opens your own note. Only the author or Manage Messages can edit or delete it.
  - **📦 Request this**: opens a form (amount, offering, note, and "Mail to" if you have 2+ characters), then posts a normal `/mats` request.

## Who can craft what

- Known recipes are stored **per character**.
- `/char recipe <name>` (autocomplete) adds or removes one, for marking many quickly.
- `/char` shows each character's known recipes. Removing a character drops them.
- No skill levels: they go stale.
- Cooldowns: only their length is shown. No tracking.

## `/mats` link-up

- `item` gets the same autocomplete, but free text is still accepted.
- An exact name match (ignoring case) does three things:
  - **The profession fills itself in.** One the requester picks wins.
  - **The ping goes to members who marked ✅.** If nobody has, it goes to the profession role. For a raw mat, it goes to the gathering role. `ping:false` still turns pings off.
  - **A separate "how it's made" message** goes in the thread under the board: reagents, sources, prerequisites, crafters and the ✅ button, scaled to the request's amount. The card and the board keep their size.

## Channel and guides

- **#crafting-lookup** in 🔨 Crafting:
  - everyone can post, but nobody can start threads (`noThreads` in `config.mjs`). It was first made commands-only, with Send Messages denied. Discord then locks the whole message box, slash commands included, so nobody could use `/lookup` there (reported by the user 2026-12-04).
  - it's a default channel in onboarding
  - it's added through `config.mjs` and `setup.mjs`
- A new pinned guide in #crafting-lookup, and an updated #mat-requests guide (both updated again for stage 3).
- Show the user the dry run before any `--apply`.

## What building stage 1 taught us (2026-12-03)

- **No trainer skill levels in the Forever client.** `SkillLineAbility.MinSkillLineRank` is 1 for almost every recipe. A recipe item's `RequiredSkillRank` is Forever's own number. Other recipes show no skill (the vanilla estimate was dropped on 2026-12-04).
- **Forever adds a new Alliance race** (High Order Skyborne) and a Horde one (Windshaper Skyborne). The Alliance filter reads race bits from `ChrRaces`.
- **Raw-mat breakdown never goes through a recipe with a cooldown.** Transmutes would otherwise turn Essence of Air into Essence of Water.
- **Built data:** 2,164 recipes and 1,641 recipe items. 862 of the recipes aren't in Classic Era's client. Checked on 2026-12-04, they're genuine Forever additions (Sandpaper, Mote of Magic, Stormsewn gear, the dyes in Runecloth Bag…).

## What dropping vanilla data needed (2026-12-04)

- **Who might gather a mat** now comes from Forever's trade goods category (`Item.ClassID` 7 by `SubclassID`, stored as `items[id].kind`). It also covers Forever's new mats, which vanilla data never had. Leather that drops from mobs, and Salt, still say Skinning: the category can't tell them apart.
- **Where breakdown stops:** a leather, herb or enchanting mat whose only recipes turn one mat of the same kind into it (6 Thick Leather → 1 Rugged Leather) counts as raw. Without that rule, Rugged Leather broke down into thousands of Ruined Leather Scraps. Bars, cloth bolts, dyes, potions and engineering parts still break down.
- Recipe names that differ from their item's (Smelt Thorium, Transmute: Arcanite) became searchable. That makes 4,191 answers. The largest is 2,890 characters, or 4,496 with every recipe marked by 9 people and 9 full notes, well under Discord's 6,000.

## What building stage 2 decided (2026-12-04)

These gaps in the design were filled with defaults. Tell the user if one turns out wrong.
- **Storage:** `known[userId][character] = [recipeIds]` (in `chars.js`) and `notes[key][userId] = { text, at }` (in `lookup.js`). Both drop empty entries.
- **✅ with one character and one recipe** toggles straight away. **Otherwise a pop-up form** (not a private menu) asks which characters know it. It has one multi-select per recipe (at most 2 recipes make the same item), with today's marks preselected. The answer redraws as soon as the form is sent. A private menu couldn't have edited someone's private answer.
- **✅ with no characters** says to `/char add` first.
- **`/char recipe`** marks the recipe on `character` if given. If not, it uses the character that `add` or `main` named in the same command, or the only character. Otherwise it shows the same form. Combined with `remove` and several characters, it asks for `character` and changes nothing.
- **Notes and marks are shared** between a recipe item and the item its recipe makes ("Pattern: Runecloth Bag" and "Runecloth Bag"). Mats and enchants have their own notes. Mats get ✏️ but no ✅.
- **Manage Messages can remove other people's notes** (a menu in the note form), but not reword them, like Discord itself.
- Notes are one line, at most 200 characters.

## What building stage 3 decided (2026-12-04)

These gaps in the design were filled with defaults. Tell the user if one turns out wrong.
- **The 📦 form asks "What is it for?" instead of "note".** `/mats` has `for` and `offering` but no note, so the form matches `/mats`: amount, what it's for, what you give back, and Mail to (only with 2+ characters, the main preselected). Picking the main saves nothing, so the board follows a later `/char main`.
- **The autocomplete suggests items, not recipe names.** "Smelt Thorium" is suggested as Thorium Bar, since a request is for an item. Enchants stay enchants. The typed text is always the last suggestion ("· as typed") unless it already is one.
- **Which recipes count when several make the item:** the ones without a cooldown (Smelt Thorium, not Transmute: Iron to Thorium), unless nothing else makes it. The profession is the first such recipe's. If the requester picks a profession, the ✅ crafters of every recipe of that profession are pinged; if none of its recipes is in that profession, the picked role is pinged.
- **A raw mat** is anything the gathering roles cover (Forever's herb, metal & stone, leather, enchanting categories, as in `/lookup`). Rugged Leather counts, even though Leatherworking can upgrade Thick Leather into it. Raw mats get no "how it's made".
- **A recipe item** ("Pattern: Runecloth Bag") is requested as it is: no profession, no pings, no "how it's made". Nobody crafts a pattern.
- **The requester is never pinged**, even if one of their characters marked ✅.
- **"How it's made" is the `/lookup` answer, scaled:** reagents and raw mats for the amount, with the number of crafts when a recipe makes several per craft. It has no "Used in" and no 📦. Its ✅ and ✏️ work like `/lookup`'s and keep it scaled (custom ids end with the amount: `look:can:i:14046:20`). Its id is kept in `record.extraIds`. When the request closes or expires, its buttons are removed, because a click would reopen the locked thread.
- Without a thread (the fallback), there's no "how it's made": it would clutter the channel.

## Item icons (2026-12-06)

Agreed with the user in a `/grill-me` session on 2026-12-06 ("sometimes the items in the look-up page lack the visual context"). Every point is a decision the user made.

- **The answer gets the item's inventory icon**, small, in the top-right corner. The autocomplete stays as it is: Discord's autocomplete can only show text.
  - A recipe item ("Pattern: Runecloth Bag") or a recipe looked up by its own name (Smelt Thorium) shows **the item it makes**. Recipe scrolls share a few generic icons.
  - A recipe that makes no item (the 180 enchants and 3 Engineering tinkers) shows **its profession's icon** (Enchanting, Engineering). In the game data every enchant has the same healing-hand icon.
  - The side colour already showed the item's quality before this.
- **The 🧪 Reagents and 📦 Raw mats in total lists** show each mat's icon in front of it. Discord only puts pictures in text as custom emojis, so these are the bot's own (application) emojis: up to 2,000, not in the server's emoji list. Not on "Used in", "Who might have the mats", "How to learn" or the `/char` lists.
  - The bot uploads the missing ones on start-up, in the background. An answer shows an icon once its emoji is up.
  - **It never deletes one**, and warns in the log near 2,000. All 1,296 icons would fit.
- **`/mats` shows the same corner icon** on the card in #mat-requests, the board in the thread, "how it's made" and the archived board, for items the crafting data knows. A request stores only the item's name, so the icon is looked up from the name every time. Requests typed as free text get none. Open boards get it at their next change: no forced redraw.
- **Where the icons come from:** Forever's own tables only.
  - `Item.IconFileDataID`. When that's 0 (armour and weapons), the item's first appearance: `ItemModifiedAppearance` with the lowest `OrderIndex`, then `ItemAppearance.DefaultIconFileDataID`.
  - A profession's icon is `SkillLine.SpellIconFileID`.
  - The file name comes from `ManifestInterfaceData`, lowercased, without `.blp`.
- **Where the pictures come from:** a link to Blizzard's icon server (`render.worldofwarcraft.com/us/icons/56/<name>.jpg`), or to Wowhead's image server (`wow.zamimg.com/images/wow/icons/large/<name>.jpg`) for the ones Blizzard lacks.
  - Discord fetches the picture itself; the bot only downloads each mat icon once, to upload it as an emoji. That isn't scraping Wowhead's pages.
  - `npm run gamedata` checks once which server has each icon and stores the link. An icon neither has gets no picture, never a broken one.
  - On build 1.60.1.71309: 1,250 on Blizzard's server, 46 on Wowhead's (mostly Forever's new Skyborne and Hyjal armour), and 2 items with none.
- No guide text changed, and no `setup:apply` was needed.

## Stages

Each stage gets smoke-test checks and a working deploy.

1. **The data file and `/lookup`:** the build script, `gamedata/`, `/lookup` with autocomplete and its answer, #crafting-lookup and its guide.
2. **Who can craft what:** ✅ marking, `/char recipe`, ✏️ notes. Built 2026-12-04.
3. **The `/mats` link-up:** autocomplete, crafter pings, the "how it's made" message, 📦 Request this, the updated #mat-requests guide. Built and live 2026-12-04.
