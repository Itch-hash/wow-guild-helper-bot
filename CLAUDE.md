# Miners n Diggers bot: brief for Claude

Discord bot + one-time server setup for **Miners n Diggers**, a closed group of ~9 friends playing
**WoW Forever** (Blizzard's vanilla-based game, launched Nov 2026: 9 classes, 9 primary + 3 secondary
professions, the original dungeons plus ~9 new ones). Goal: a self-sustaining group that organizes
dungeon runs and supplies each other mats. The bot account is **Certified Digger**; the server ID is in `config.mjs`.

## How to run

- `npm start`: runs the bot (`src/index.js`). Ctrl+C shuts down cleanly. Slash commands are re-registered on every start.
- `npm run setup` / `node setup.mjs`: **dry run** of the server layout in `config.mjs`. It shows what would change and changes nothing.
- `npm run setup:apply`: applies the layout. It is idempotent (matches by name) and **never deletes** anything.
- `npm run gamedata`: rebuilds `gamedata/crafting.json` (the `/lookup` data) from the latest WoW Forever build. Run it after a Forever patch, then restart the bot. Downloads are cached in `gamedata/.cache/` (gitignored).
- Node 22.12, discord.js **14.28.1** (pinned). There's no build step: plain ESM JavaScript.
- `.env` holds `discord_token`, `application_id` and `public_key`. **Never print the token.** Optional `TZ=Area/City` sets the bot's default timezone.
- Hosting: an **Oracle Cloud server** (the user's VCN; the user mentioned it on 2026-12-06, it used to be their Windows PC). Going live means getting the code and `gamedata/crafting.json` onto that server and restarting the bot there.
  - `setup.mjs` and the `dev/` live checks only use Discord's REST API, so they can run from the user's PC while the bot is online on Oracle.
  - **Never `npm start` on the PC while the Oracle copy runs**: `src/lock.js` only stops a second copy on the same machine.

## Files

| Path | What |
|---|---|
| `config.mjs` | Everything editable: roles (classes, Tank/Healer/DPS, professions), channel `LAYOUT`, onboarding questions, `EXPIRY` times, pinned guide texts (they quote `EXPIRY`, so re-run setup after changing it), `BOARD_CHANNELS`, `DUNGEONS` autocomplete list |
| `setup.mjs` | One-shot server setup over the raw REST API (no discord.js) |
| `src/index.js` | Client, command registration, interaction routing, error handling. Adding a feature is documented at the top |
| `src/features/runs.js` | `/run` dungeon sign-up board |
| `src/features/mats.js` | `/mats` mat/craft request board, linked up with the crafting data (`linkUp`, `whoToPing`, "how it's made"), and the 📦 Request this form (`mats:ask:<value>` / `mats:asked:<value>`) |
| `src/features/chars.js` | `/char` per-user WoW character list (main first) and the recipes each character knows (`/char recipe`, prefix `char` for its form); exports `charsOf`, `mainOf`, `withChar`, `cleanName`, `charMenu`, `onCharsChange`, and for ✅ `craftersOf`, `toggleKnown`, `knowsForm`, `readKnowsForm` |
| `src/features/timezone.js` | `/timezone` per-user timezone; exports `zoneOf`, `zoneNote` |
| `src/features/lookup.js` | `/lookup` answers with ✅, ✏️ and 📦 buttons (prefix `look`; 📦 goes to mats), the notes, the item's icon in the corner and mat emojis; exports `render(guild, subject, { amount })` (with `amount`: scaled for a request, ids end `:<amount>`, no 📦). Its `onReady` loads the emojis |
| `src/emojis.js` | The bot's own emojis for the mat icons (`i<iconFileId>`): `loadEmojis` on start (uploads the missing ones in the background, never deletes, warns near 2,000), `emojiOf(itemId)` |
| `src/gamedata.js` | Loads `gamedata/crafting.json` once (`GAMEDATA_FILE` overrides it): `search` (with typo matching), `resolve`, `recipesOf`/`findRecipes`/`searchRecipes`, `rawMats` (breaks crafted reagents down, never through cooldown recipes or leather/herb/enchanting upgrades), `kindOf`, `gatheredWith`, and icons: `iconOf(subject)` (the corner picture), `itemIcon`, `iconUrl`, `reagentIcons` |
| `gamedata/build.mjs` | Builds `gamedata/crafting.json` from WoW Forever's own client tables on wago.tools, nothing else (no vanilla, no Classic). Alliance only. Also each item's and profession's icon, with a link to its picture on Blizzard's icon server, else Wowhead's (checked once per icon, remembered in `gamedata/.cache/icon-hosts.json`) |
| `docs/lookup-design.md` | The agreed `/lookup` design and its 3 stages. Read it before touching lookup, `/char recipe` or the `/mats` link-up |
| `src/lock.js` | Single-instance lock (named pipe on Windows, abstract socket on Linux, freed by the OS even on a hard kill). `index.js` takes it before logging in; a second copy exits and names the holder's process id |
| `src/time.js` | Time parsing/formatting. Timezone-aware via `Intl`, never uses the machine's local `Date` methods |
| `src/store.js` | JSON persistence in `data/store.json` (tables `runs`, `mats` keyed by card message id; `timezones`, `chars`, `known` keyed by user id; `notes` keyed by item/recipe). Holds **only active data** (see below). `BOT_DATA_DIR` overrides the folder |
| `src/util.js` | Board channel lookup, role lookup, `canManage`, `ephemeral`, thread helpers (start/post/add/rename/close, `reopenClickedThread`), the board lifecycle shared by runs and mats (`postBoard`, `postThreadExtra`, `boardIdOf`, `showBoard`, `redrawBoard(s)`, `finishBoard`, `migrateRecords`), `fitField` (keeps embed fields under 1024 chars, cutting at whole lines or list entries), `touch`, and `tidyBoards` (startup `pruneBoards`, then `rescueBoards` + `expireBoards` now and hourly) |
| `dev/` | Smoke test, read-only live checks and the one-time declutter script. See `dev/README.md` |

## Feature pattern

A feature module exports `command` (SlashCommandBuilder), `execute(i)`, and optionally `autocomplete(i)`,
`prefix` + `handleComponent(i)` for buttons/modals/string select menus whose `customId` starts with `<prefix>:`, and
`onReady(client)` for startup work (runs/mats use it to prune the store).
Add it to `FEATURES` in `src/index.js`. Custom ids are static (`run:join:tank`, `mats:pledge`; modals carry
the board id, which is the card's message id: `run:edited:<cardId>`, `mats:pledged:<cardId>`), so boards keep working after restarts.
Buttons sit on the board in the thread: `boardIdOf(records, message.id)` maps a click there to its record.
The private "which character" menu on runs carries the board id too: `run:as:<cardId>`.
Runs and mats each export a `kind` (`label`, `records`, `view: { board, card }`, `archive`, `threadName`, `people`)
that the shared helpers in `util.js` take.

**Concurrency rule:** read the record, mutate it and `save()` with **no `await` in between**, then
`interaction.update(...)`. That's what stops two clicks from overwriting each other.

## What the features do

- **/run** `dungeon` (autocomplete, free text allowed), `when`, optional `my_role`, `note`, `tanks/healers/dps` (default 1/1/3), `ping`.
  - A card posts in #dungeon-runs and pings the missing role(s); the board is in the run's thread (see Boards below).
  - Join buttons toggle; a full role puts you on standby, with auto-promotion when a spot frees.
  - Host-only (or Manage Messages): 📣 Ping missing, 🕒 Edit (modal for time + note; time changes ping everyone and rename the thread), ✅ Done, ❌ Cancel.
- **/mats** `item` (autocomplete from the crafting data, free text allowed), `amount`, optional `profession`, `for`, `offering`, `ping`.
  - Helpers pledge an amount via a modal (0 withdraws, can't go below what was already sent), then 📬 Mark sent.
  - The requester (or Manage Messages) clicks ✅ Received or ❌ Cancel.
  - **Link-up** (lookup stage 3, live 2026-12-04, decisions in `docs/lookup-design.md`): an exact item name (ignoring case) gets the game's spelling, fills in the profession (the requester's pick wins), and pings the ✅ crafters (never the requester), else the profession role (raw mats: the gathering role). A crafted item or enchant also gets "how it's made" (the `/lookup` answer scaled to the amount) posted under the board in the thread; its id is in `record.extraIds`, and `finishBoard` strips its buttons. Unknown names work as before.
  - 📦 **Request this** on a `/lookup` answer opens a form (amount, for, offering, Mail to with 2+ chars) and posts a request through the same `postRequest`.
- **/char** (user requirement, 2026-11-18: mat requests need character names; runs show them too) `add`, `main`, `remove` (autocomplete own list), `member` (view someone else's).
  - `/char` alone shows your list, and every change replies with the updated list. Stored as `chars[userId] = [main, ...alts]` (max 10, names ≤ 40 chars: letters with single spaces, `'` or `-`). An empty list deletes the entry.
  - Bots can't read Discord's linked Battle.net account (needs the member's own OAuth `connections` grant, and it only gives the BattleTag). Blizzard's WoW Forever profile API (`profile-forever-{region}`) was undocumented and only community-reported in Nov 2026, so names are typed by hand. Forever characters have no realm (first name + surname).
  - Boards render characters live: a board's own pick if there is one, else the person's main. After a `/char` change, `onCharsChange` listeners redraw that person's open boards.
  - /mats: `mail_to` (autocomplete own chars, any valid name accepted) is stored as `req.mailTo`; the board and card show `📮 Mail to` (`mailTo` or the requester's main). The pledge form adds a "Sending from" select when the helper has 2+ chars, stored as `pledge.from`; thread posts say "from **Name**".
  - /run: sign-ups and standby show `@user (Name)`. Joining (or `/run` with `my_role`) with 2+ chars sends a private menu `run:as:<boardId>`; the pick is `run.chars[userId]`, dropped when they leave.
  - `recipe` (autocomplete of recipes, showing which of your chars know each) + optional `character` marks or unmarks a recipe, stored as `known[userId][char] = [recipeIds]`. Which char: `character`, else the one `add`/`main` named in the same command, else the only one, else the ✅ form (`char:knew:<recipeId>`). `/char` lists each char's recipes; removing a char drops them. Recipe-only changes don't redraw boards.
- **Boards: a card in the channel, the full board in a thread** (user requirement 2026-11-18, "declutter": the channels were cluttered by big boards duplicated in threads):
  - #dungeon-runs / #mat-requests get one **short card per open board, with no buttons** (user's choice): run = title, `🗓️ time · 👑 @host`, `🛡️ 1/1 · 💚 0/1 · 💥 2/3` (+ standby count), `💬 Sign up in <#thread>`; mats = title, `👤 @requester · 📮 Mail to`, pledged/sent counts, `💬 Help out in <#thread>`. Role pings go in the card's content at creation only. The card's id is the record's key.
  - Each board gets its own thread, made **standalone** (`channel.threads.create`, not from the card), and the bot deletes the "started a thread" notice (type 18) Discord puts in the channel. So deleting the card later leaves no "Original message was deleted" line. The **only** full board, with every button, is posted and pinned there: `record.threadBoardId` (was `copyId` before the declutter; `migrateRecords` renames it at load). The bot adds participants and posts updates in the thread.
  - A click updates the clicked board through the interaction (`showBoard`), then `redrawBoard` edits the card. Threads auto-archive after a week without messages; `reopenClickedThread` (called in `index.js` before any button or form) and every edit unarchive one first.
  - 📣 Ping missing posts in the channel as a reply to the card. Its id goes in `record.pingIds`.
  - **Finished** (done/cancel/received/expired, `finishBoard`): the thread board shows the final state, a notice goes in the thread, the final board is posted in **#run-archive** / **#mat-archive** (read-only, user chose two archives) with `💬 Thread: <#thread>`, the card and its pings are deleted from the channel, and the thread is **locked and archived** (user requirement). With no archive channel, the card is edited into the final board instead.
  - **Fallbacks:** if the thread can't be made, or the thread or its board gets deleted (`rescueBoards` on start and hourly, or noticed when a redraw fails), `threadBoardId` is null and the channel message is the full board with buttons. Sign-ups are kept.
- **Store holds only active data** (user requirement, 2026-11-17). On done/cancel/received the record is deleted from `store.json` in the same step that marks it finished; the archive post and the closed thread stay on Discord as the history. On startup, `pruneBoards` also removes leftover finished records and boards whose card or channel was deleted (Discord codes 10008/10003 only; anything it can't check is kept). Clicks on a deleted record get "already over/closed".
- **Auto-expiry** (user requirement, 2026-11-17; numbers in `config.mjs` `EXPIRY`):
  - A run closes itself 12h after its start. A past start time (mistyped @time) counts from posting. A run with an unreadable time, and every mats request, closes after 14 days of no activity.
  - Activity means a sign-up, edit, pledge or send (`touch()` sets `updatedAt`), **or any message a person posts in the board's thread**. The bot gets no message events, so it fetches the thread's latest 50 messages and takes the newest one that isn't a system message or the bot's own, and only for boards already due. The bot's posts (thread board, pin notice, updates) don't count, so they can't keep a board open.
  - **Works from saved dates, never in-memory timers.** The user turns the bot off sometimes, so `tidyBoards` checks on every start (catching up on downtime), then hourly.
  - When a board expires: the record is deleted first, then `finishBoard` runs like a normal close: "⌛ Expired" board, notice in the thread (mats pings the requester), archive post, card deleted, thread closed.
  - Users are told on the open board (a `⌛ Closes itself <t:…:R>` line), in the /run and /mats confirmation, and in the pinned guides.
- **Time input** (`src/time.js`):
  - A Discord timestamp `<t:unix[:style]>` is used as-is. **Discord's desktop `@time` works inside the /run `when` box** (confirmed by the user 2026-11-17).
  - Otherwise typed text (`sat 20:00`, `tomorrow 8pm`, `21/11 19:30`, `2026-12-01 20:00`, `in 1h 30m`, `now`) is read in the typer's `/timezone`, falling back to the bot's zone.
  - Dates are day-first. Boards render `<t:..:F> (<t:..:R>)`, so everyone sees their own local time.

- **/lookup** (all 3 stages built 2026-12-03/04, design and decisions in `docs/lookup-design.md`) `item` (autocomplete; values `i:<itemId>` / `r:<recipeId>`).
  - Answers how to learn a recipe, what it requires, its reagents (Wowhead links), raw mats in total, who might have the mats, who can make it, and notes. It covers crafted items, mats, recipe items, enchants, and recipes by their own name (Smelt Thorium).
  - **WoW Forever data only** (user's decision 2026-12-04: "the recipes should only reflect wow forever not classic/vanilla"). No vendors, drops, trainers or gathering spots, and no skill for recipes no recipe item teaches. Don't bring vanilla data (VMaNGOS, Classic Era tables) back without asking.
  - "Who can make it": ✅ marked characters first (`@user (Char, Alt)`), then "might be able to" for others with the profession role. "Who might have the mats" uses the gathering role for each mat's Forever trade goods category. That needs the **Server Members Intent**: the user switched it on in the Developer Portal on 2026-12-03, and `index.js` requests `GuildMembers` and loads the member list on start. If the list can't load, answers mention the role instead. If the intent is ever switched off, login fails with "disallowed intents" and the log says how to fix it.
  - Buttons (custom ids carry the subject value, `look:can:i:14046`): ✅ **I can make this** (one char + one recipe toggles; otherwise a form `look:knew:<value>` with one multi-select per recipe), ✏️ **Add a note** (form `look:noted:<value>`; one note per person, 200 chars; Manage Messages also gets a menu to remove others' notes), 📦 **Request this** (`mats:ask:<value>`, see /mats), Wowhead. Any click redraws the answer (a snapshot, "as of" in the footer).
  - Notes are stored in `notes[key][userId]`; a recipe item and the item its recipe makes share a key.
  - **Icons** (user's decisions 2026-12-06, details in `docs/lookup-design.md`): the item's icon in the top-right corner (a recipe or recipe item shows what it makes, an enchant its profession's icon), and in 🧪 Reagents and 📦 Raw mats each mat's icon as one of the bot's own emojis. `/mats` cards, boards and archived boards show the same corner icon. Pictures are links to Blizzard's icon server, or Wowhead's for the 46 it lacks (mostly Forever's new armour sets).
  - Public in #crafting-lookup, private elsewhere. Never pings (a request made with 📦 does, like `/mats`).

## Decisions the user made (don't re-ask)

- discord.js, plain JS. Hosted on an Oracle Cloud server (it was the user's PC until 2026-12).
- Role self-assignment uses **Discord's built-in Channels & Roles picker** (Community mode ON), managed by `setup.mjs`, not a bot role picker.
- Boards must be interactive for everyone; only the host/requester closes them.
- `store.json` keeps only live data; finished boards are deleted from it, not archived. Don't add history to it without asking.
- Members live in **different timezones**, so every time feature must be timezone-aware.
- Before changing the live server, confirm with the user. Small edits to the bot's own pinned guides were fine.
- `/lookup` and its data are **WoW Forever only**, no vanilla or Classic data (2026-12-04).
- #crafting-lookup: everyone can post, no threads (2026-12-04; commands-only blocked `/lookup` itself).

## Server state (2026-11-18)

- Categories: 📜 Info (#rules, #announcements, read-only; #our-vision), 💬 Hangout (#general, #clips-and-highlights, #meme-cave, #music), ⚔️ Dungeons (#dungeon-runs, #run-archive read-only), 🔨 Crafting (#mat-requests, #mat-archive read-only), 🔊 Voice (Lobby, Gaming, Dungeon Group, afk), 🔒 Admin (#discord-updates, admins only).
- The user added **#server-hub** by hand (top level, channel type 20, not a default channel). `setup.mjs` leaves it alone.
- 24 self-assignable roles exist (plus the user's own "Kazekage" role). Community mode and onboarding are on.
- Bot guides are pinned in #rules, #dungeon-runs and #mat-requests.
- A dry run showed **0 pending changes**.

## Gotchas learned

- **The user also edits the server by hand.** For example, they merged two dungeon voice channels into one "Dungeon Group". Always dry-run `setup.mjs` and sync `config.mjs` to the live server before `--apply`, or it recreates what they removed.
- `setup.mjs` updates a pinned guide in place when its text differs, and only re-PUTs onboarding when something changed. A fresh PUT gives every question and option new ids; when only the default channels change, it sends the existing questions back with their ids. It only sets a channel topic when the channel has none (`RUNS_TOPIC` / `MATS_TOPIC` in `config.mjs` were set by `dev/declutter.mjs`).
- On Windows, `process.env` is case-insensitive, which hid a token-name mismatch. The code now reads `discord_token` explicitly.
- Modals use `LabelBuilder` + `addLabelComponents` (action rows in modals are deprecated). Use `MessageFlags.Ephemeral`, not `ephemeral: true`.
- **Killing the shell that ran `npm start` / `node src/index.js` can leave `node.exe` running**, and the bot stays online. Check with `Get-CimInstance Win32_Process -Filter "Name='node.exe'"` and look for `node src/index.js`. A killed process (no clean close) can also show online in Discord for a minute or two.
  - This happened on 2026-11-18: an orphaned 9:46 PM copy and a 10:13 PM copy ran together. Every interaction went to both, so the slower one logged `DiscordAPIError[10062]: Unknown interaction`, and both saved `store.json` from their own memory. `src/lock.js` now blocks a second copy, and `index.js` logs 10062/40060 as one "Discord dropped …" line. A copy started before the lock existed doesn't hold it, so check for one of those by hand.
- `Board thread … is unavailable: Unknown Channel` in the log means someone deleted a board's thread. The board falls back to a full board in the channel (see Fallbacks).
- Logs go to stdout only, so they're lost when the terminal closes.
- **Denying @everyone Send Messages also blocks slash commands there:** Discord locks the whole message box. #crafting-lookup was set up that way on 2026-12-03 and nobody could use `/lookup` in it. Use `noThreads` (posting allowed, no threads) in `LAYOUT` for a channel where commands must work; `setup.mjs` lifts the old Send Messages deny.
- Tests: `dev/smoke.mjs` (fake Discord, no network, 28 checks; `/lookup` uses a small fixture written into `BOT_DATA_DIR`). Run it after any board, `/char` or `/lookup` change: `rm -rf "$TEMP/mnd-test" && BOT_DATA_DIR="$TEMP/mnd-test" node dev/smoke.mjs`.
- Pre-launch guide names for WoW Forever's new dungeons are in `DUNGEONS`. Only 8 of 9 were found; the user may need to correct them.

## Deployed 2026-11-18 ~21:45: `/char` and the declutter

- `npm run setup:apply` created #run-archive and #mat-archive and updated the 3 guides; the onboarding PUT kept
  the question ids and emojis. A dry run afterwards showed 0 changes.
- `node dev/declutter.mjs --apply --keep-chat` archived the 6 finished boards still in the channels and reposted the
  6 open ones (1 run + 5 mats) as card + standalone thread, and set both topics. Old threads: the user first chose
  "delete them", then, shown that 5 finished threads held 32 member messages, chose to **keep threads with chat**
  (closed, linked from their archive post). The other old threads were deleted.
- Deleting the "started a thread" notice works live (6 of 6, checked with `dev/check-boards.mjs`).
- Left in the board channels and never touched: the pinned guides with their "pinned a message" notices, and members'
  own messages (2 in #dungeon-runs, 6 in #mat-requests, from 2026-11-17).
- Not yet seen live: a member using a thread board (join, pledge, done, archive). Watch the first ones.

## Deployed 2026-12-03: `/lookup` stage 1

- `npm run setup:apply` made 4 changes:
  - created #crafting-lookup in 🔨 Crafting, commands only (@everyone is denied Send Messages and threads)
  - added #crafting-lookup to onboarding's default channels (the questions kept their ids)
  - added a #crafting-lookup line to the #rules guide
  - pinned the #crafting-lookup guide
- A dry run afterwards showed 0 changes.
- Seen live on 2026-12-04: members couldn't type anything in #crafting-lookup, `/lookup` included (see Gotchas).

## Built 2026-12-04: `/lookup` stage 2 and Forever-only data

- `gamedata/crafting.json` rebuilt from Forever build 1.60.1.71139 only (2,164 recipes, 1,641 recipe items). Smoke test: 23 checks pass.
- The user ran `npm run setup:apply` (3 changes): everyone can post in #crafting-lookup, and the #rules and #crafting-lookup guides were updated. A dry run afterwards showed 0 changes.
- The user restarted the bot, and confirmed the ✅ form works live (a multi-select with nothing required, inside a modal).
- Not yet seen live: the ✏️ note form (and its moderator remove menu), and members typing `/lookup` in #crafting-lookup.
- The old VMaNGOS snapshot and Classic Era table were deleted from `gamedata/.cache/` (user's OK, 2026-12-04). Only the Forever tables remain.

## Deployed 2026-12-04: `/lookup` stage 3, the `/mats` link-up

- `/mats` item autocomplete, crafter pings, "how it's made" under the board, 📦 Request this, and new #mat-requests and #crafting-lookup guide texts.
- Smoke test: 26 checks pass. Every real answer (4,191) renders scaled at amounts 1, 20 and 9,999, the largest at 2,973 characters.
- The user restarted the bot (one copy, started 2:06 AM) and applied the two guide updates. A dry run afterwards showed 0 changes.
- Not yet seen live: any of it. Watch the first linked-up request (the crafter ping, the "how it's made" message, its buttons going on Received).

## Built 2026-12-06: item icons (not live yet)

- Grilled with the user the same day (`/grill-me`). Every decision is in `docs/lookup-design.md` under "Item icons".
- `gamedata/crafting.json` rebuilt from Forever build **1.60.1.71309** (was 71139). Same items, recipes and recipe items; 4 recipes changed their reagents (SAF-T Tabs and SAF-T Copper Bomb take Linen Cloth instead of a Linen Cloak; Skywall Souffle and Pincer Bites take Mild Spices instead of Simple Flour, and the souffle 1 Small Egg instead of 2).
  - Icons: 1,296 (1,250 on Blizzard's server, 46 on Wowhead's). Two items have no picture (Cloudy and Azure Stormsewn Vest: their icon's file name has a space).
  - 531 reagents use 435 icons, so the bot needs 435 emojis.
- Smoke test: 28 checks pass. Every answer (24,580: each item and recipe at no amount, 1, 20 and 9,999) was measured with every emoji, 9 members on every role, 9 people marking everything and 9 full notes: the largest is 4,607 characters (4,111 without emojis), under Discord's 6,000. Above 6,000 an answer is drawn without emojis.
- To go live: get the code and `crafting.json` onto the Oracle server and restart the bot. No `setup:apply`. On its first start it uploads the 435 emojis in the background (the log says when it's done). Watch the first answers and cards for the pictures.

## Ideas offered, not built yet

- Start the bot automatically on Windows login.
- Write logs to `logs/` (one file per day).
- Run reminders ~15 min before start.
- A small append-only `data/history.jsonl` (one line per finished board) if the group ever wants stats. The user chose deletion instead, so ask first.
- `/who <role>` lookup.
- "Log in with Battle.net" to import characters into `chars`, once Blizzard documents the WoW Forever profile API. Needs a Blizzard dev client and a public HTTPS callback (the Oracle server could host it).
- `git init` (`.gitignore` already excludes `.env`, `node_modules/`, `data/`).
- Wire `dev/smoke.mjs` up as `npm test`.
