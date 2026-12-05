// Everything the setup script creates. Edit names, colors or emojis here, then re-run.
// Re-running is safe: anything that already exists (matched by name) is reused, not duplicated.

export const GUILD_ID = '1570805406115299550';

// Official WoW class colors.
export const CLASSES = [
  { name: 'Warrior', color: 0xc69b6d, emoji: '🪓' },
  { name: 'Paladin', color: 0xf48cba, emoji: '🔨' },
  { name: 'Hunter', color: 0xaad372, emoji: '🏹' },
  { name: 'Rogue', color: 0xfff468, emoji: '🥷' },
  { name: 'Priest', color: 0xffffff, emoji: '✨' },
  { name: 'Shaman', color: 0x0070dd, emoji: '⚡' },
  { name: 'Mage', color: 0x3fc7eb, emoji: '🧙' },
  { name: 'Warlock', color: 0x8788ee, emoji: '💀' },
  { name: 'Druid', color: 0xff7c0a, emoji: '🐾' },
];

// The bot's /run board uses these names and emojis for its sign-up slots.
export const GROUP_ROLES = [
  { name: 'Tank', emoji: '🛡️' },
  { name: 'Healer', emoji: '💚' },
  { name: 'DPS', emoji: '💥' },
];

export const PRIMARY_PROFESSIONS = [
  { name: 'Alchemy', emoji: '⚗️' },
  { name: 'Blacksmithing', emoji: '⚒️' },
  { name: 'Enchanting', emoji: '🔮' },
  { name: 'Engineering', emoji: '⚙️' },
  { name: 'Herbalism', emoji: '🌿' },
  { name: 'Leatherworking', emoji: '👢' },
  { name: 'Mining', emoji: '⛏️' },
  { name: 'Skinning', emoji: '🔪' },
  { name: 'Tailoring', emoji: '🧵' },
];

export const SECONDARY_PROFESSIONS = [
  { name: 'Cooking', emoji: '🍳' },
  { name: 'Fishing', emoji: '🎣' },
  { name: 'First Aid', emoji: '🩹' },
];

// All self-assignable roles. They get no extra permissions and are mentionable,
// so people can ping @Tank or @Mining. Only class roles are colored.
export const ROLES = [...CLASSES, ...GROUP_ROLES, ...PRIMARY_PROFESSIONS, ...SECONDARY_PROFESSIONS];

// Questions in Discord's built-in "Channels & Roles" picker. All allow multiple picks (alts).
export const ONBOARDING_PROMPTS = [
  { title: 'Which classes do you play? Pick your alts too.', roles: CLASSES },
  { title: 'Which dungeon roles can you fill?', roles: GROUP_ROLES },
  { title: 'Primary professions (all your characters)', roles: PRIMARY_PROFESSIONS },
  { title: 'Secondary professions', roles: SECONDARY_PROFESSIONS },
];

// setup.mjs only sets a topic on a channel that has none, so after changing one of these, set it on the
// existing channel by hand (or with a one-off script, like dev/declutter.mjs did).
export const RUNS_TOPIC =
  'Use /run to post a run. Each run gets a short card here; sign up and chat in its thread. Finished runs move to #run-archive.';
export const MATS_TOPIC =
  'Use /mats to ask for mats or a craft. Each request gets a short card here; help out in its thread. Finished ones move to #mat-archive.';
export const LOOKUP_TOPIC =
  'Use /lookup to see how to craft something, what it needs and where its mats come from. Answers stay here, so search first.';

// Where /lookup answers in public. Everyone can post there, but nobody can start threads (noThreads in LAYOUT).
export const LOOKUP_CHANNEL = 'crafting-lookup';

// Categories and channels, in display order.
// readOnly: everyone can read and react, only admins post. private: hidden from everyone but admins.
// noThreads: everyone can post, but nobody can start threads. (Denying Send Messages would also block slash commands:
// Discord locks the whole message box. #crafting-lookup was set up that way on 2026-12-03 and nobody could use /lookup.)
export const LAYOUT = [
  // Channels that already exist on the server (our-vision, general, clips-and-highlights, meme-cave, music,
  // Lobby, Gaming, afk) are matched by name and moved into these categories as they are.
  {
    category: '📜 Info',
    channels: [
      { name: 'rules', topic: 'Start here: how the server works and how to pick your roles.', readOnly: true },
      { name: 'announcements', topic: 'Group news.', readOnly: true },
      { name: 'our-vision' },
    ],
  },
  {
    category: '💬 Hangout',
    channels: [
      { name: 'general', topic: 'Anything WoW.' },
      { name: 'clips-and-highlights', topic: 'Drops, dings and funny moments.' },
      { name: 'meme-cave' },
      { name: 'music' },
    ],
  },
  {
    category: '⚔️ Dungeons',
    channels: [
      { name: 'dungeon-runs', topic: RUNS_TOPIC },
      { name: 'run-archive', topic: 'Finished runs. Each one links its thread.', readOnly: true },
    ],
  },
  {
    category: '🔨 Crafting',
    channels: [
      { name: 'mat-requests', topic: MATS_TOPIC },
      { name: LOOKUP_CHANNEL, topic: LOOKUP_TOPIC, noThreads: true },
      { name: 'mat-archive', topic: 'Finished mat requests. Each one links its thread.', readOnly: true },
    ],
  },
  {
    category: '🔊 Voice',
    channels: [
      { name: 'Lobby', type: 'voice' },
      { name: 'Gaming', type: 'voice' },
      { name: 'Dungeon Group', type: 'voice', userLimit: 5 },
      { name: 'afk', type: 'voice' },
    ],
  },
  {
    category: '🔒 Admin',
    private: true,
    channels: [
      // Discord requires a channel for its Community notices; this keeps them out of everyone's way.
      { name: 'discord-updates', topic: 'Discord posts Community notices here. Only admins can see this.', private: true },
    ],
  },
];

// Boards nobody closes expire on their own: the board is marked expired, its thread is closed,
// and the bot deletes its record. Expiry is worked out from saved dates, so time the bot is switched off
// counts too: it checks on every start, then once an hour. The pinned guides below quote these numbers,
// so re-run the setup after changing them.
export const EXPIRY = {
  runHoursAfterStart: 12,
  // Mat requests, and runs whose time the bot couldn't read, with no activity for this long. Activity is
  // a pledge, send, sign-up or edit, or any message in the board's thread.
  idleDays: 14,
};

// Messages the bot posts and pins once.
// {#channel} becomes a channel link, {@Role} a role mention (shown, but nobody gets pinged), {server} the server name.
export const PINNED_MESSAGES = {
  rules: [
    '**Welcome to {server}!** 👋 Our WoW Forever home base.',
    '',
    '**1. Pick your roles**',
    'Open **Channels & Roles** at the top of the channel list, then tick your classes (alts too), what you can tank, heal or DPS, and your professions. You can change them any time.',
    "This is how people find you when they ping {@Tank} or {@Mining}.",
    'Then type `/timezone` once and pick your city, so times you type to the bot mean *your* time.',
    "Save your character names with `/char` too (main first), so boards show who to mail and who's coming. `/char` on its own shows your list.",
    '',
    '**2. Where things go**',
    '• {#announcements}: group news',
    '• {#dungeon-runs}: post a run with `/run` or sign up for one',
    '• {#mat-requests}: ask for mats or a craft with `/mats`, or help fill someone else\'s',
    '• {#crafting-lookup}: see how to craft something and who can make it with `/lookup`',
    '• {#run-archive}, {#mat-archive}: finished runs and requests, each with a link to its thread',
    '• {#general}, {#clips-and-highlights}, {#meme-cave}, {#music}: everything else',
    '',
    '**3. House rules**',
    '• Be decent to each other.',
    "• If you sign up for a run, show up or click Leave so someone else can take the spot.",
    "• Need on loot you'll actually use, greed otherwise.",
  ].join('\n'),

  'dungeon-runs': [
    '📌 **How dungeon runs work**',
    '**Hosting:** type `/run`, pick the dungeon and fill in **when**:',
    "• On desktop, type `@time` in the box and pick a time. Everyone sees it in their own timezone.",
    '• Or type it: `sat 20:00`, `tomorrow 8pm`, `21/11 19:30`, `in 30m` or `now`. This uses your `/timezone`, so set it once.',
    'Optional: `my_role` signs you up straight away, `note` adds details, and `tanks` / `healers` / `dps` change the group size (default 1 / 1 / 3).',
    'The bot posts a short card here and pings {@Tank}, {@Healer} and {@DPS} for the open spots.',
    "Each run gets its own thread, linked from the card. The run's board is pinned there with all the buttons, and that's where you chat.",
    '',
    "**Joining:** open the run's thread from its card and click 🛡️ Tank, 💚 Healer or 💥 DPS on the board. Click the same role again (or **Leave**) to drop out.",
    "If a role is full you go on standby and get moved in automatically when a spot opens.",
    "The board shows your main from `/char` next to your name. If you've saved several characters, the bot lets you pick which one you're bringing.",
    'The bot posts in the thread when the group fills up or the time changes.',
    'When the run ends, its board moves to {#run-archive} with a link to the thread, the card leaves this channel and the thread closes.',
    `If the host forgets ✅ Done, the run closes itself ${EXPIRY.runHoursAfterStart} hours after its start time.`,
    '',
    '**Host buttons:** 📣 Ping missing, 🕒 Edit (time or note), ✅ Done and ❌ Cancel.',
  ].join('\n'),

  'mat-requests': [
    '📌 **How mat requests work**',
    '**Asking:** type `/mats`, start typing the item and pick it from the list, then the amount, e.g. `item: Thorium Bar  amount: 20`. A name that isn\'t on the list works too.',
    "The bot posts a short card here and opens a thread for the request, linked from the card. The request's board is pinned there with all the buttons.",
    'Picked from the list, the bot knows who to ask: it pings the people who marked ✅ on `/lookup` that they can make it, or else the profession ({@Mining}, {@Tailoring}, ...). ' +
      'It also posts how to make your amount under the board: reagents, raw mats and who can craft it.',
    'Optional: `profession` changes who gets pinged, `ping: False` pings nobody, and `for` and `offering` add details.',
    'The board shows **Mail to:** your main from `/char`. To get it on another of your characters, fill in `mail_to`.',
    'Shortcut: 📦 **Request this** on a `/lookup` answer posts a request for that item.',
    '',
    "**Helping:** open the request's thread from its card, click 🙋 **I can help** and enter how many you can send. Click 📬 **Mark sent** once it's in the mail.",
    "If you've saved several characters with `/char`, you also pick which one is sending it.",
    'The board shows who is covering what, so nobody doubles up. You can change your amount any time, and 0 withdraws.',
    '',
    '**When it arrives,** the requester clicks ✅ **Received** to close it. Its board moves to {#mat-archive} with a link to the thread, the card leaves this channel and the thread closes.',
    `A request that goes ${EXPIRY.idleDays} days without a pledge, send or message in its thread closes itself.`,
  ].join('\n'),

  [LOOKUP_CHANNEL]: [
    '📌 **How /lookup works**',
    'Type `/lookup` and start typing a name, then pick it from the list: a crafted item (`Runecloth Bag`), a mat (`Thorium Ore`), ' +
      'a recipe (`Pattern: Runecloth Bag`, `Smelt Thorium`) or an enchant (`Enchant Bracer - Superior Strength`).',
    '',
    '**The answer shows**',
    '• how to learn the recipe, and what it needs: skill, specialization, reputation, a station like an Anvil or a Loom, tools and cooldown',
    '• the reagents, plus every raw mat in total once crafted parts are broken down (a Runecloth Bag needs 25 Runecloth)',
    '• who here might have the mats: our herbalists, miners, skinners and enchanters',
    '• who can make it: ✅ the characters people marked first, then everyone with the profession role',
    '',
    '**Who can make what**',
    '• Click ✅ **I can make this** on an answer if one of your characters knows the recipe. With several characters, you pick which ones. Click it again to undo.',
    '• Marking lots of recipes? `/char` with **recipe** is quicker (add **character** to say which one). `/char` on its own lists what each of your characters can make.',
    '• Click ✏️ **Add a note** to leave a tip on an item: a price, where you found it, a trick. One note each; empty it to delete it.',
    '• Click 📦 **Request this** to ask the group for it: you fill in how many, and the bot posts a `/mats` request in {#mat-requests} that pings whoever marked ✅.',
    '',
    'Answers posted here stay, so search this channel first. Anywhere else, `/lookup` answers only you.',
    'Lookups themselves never ping anyone.',
    '',
    "⚠️ Everything comes from WoW Forever's own game files. Where things drop or sell isn't in them: the item links and the **Wowhead** button have that.",
  ].join('\n'),
};

// Where the bot posts its boards. If a channel doesn't exist yet, it posts where the command was used.
// Finished boards go to the archive channels. Without one, a finished board's card is turned into the final board.
export const BOARD_CHANNELS = {
  runs: 'dungeon-runs',
  mats: 'mat-requests',
  runArchive: 'run-archive',
  matArchive: 'mat-archive',
};

// Suggestions for /run's dungeon box, roughly by level. You can also type any name.
// Each entry: [name, ...shortcuts people might type].
// Entries marked "new" are WoW Forever's own dungeons, taken from pre-launch guides,
// so fix names or add missing ones as you meet them in game.
export const DUNGEONS = [
  ['Ragefire Chasm', 'rfc'],
  ['Hall of Thanes'], // new
  ['Ruins of Lordaeron'], // new
  ['Wailing Caverns', 'wc'],
  ['The Deadmines', 'deadmines', 'vc'],
  ['Shadowfang Keep', 'sfk'],
  ['Blackfathom Deeps', 'bfd'],
  ['The Stockade', 'stocks', 'stockades'],
  ['Excavation Site'], // new
  ['Gnomeregan', 'gnomer'],
  ['Razorfen Kraul', 'rfk'],
  ['City of Dalaran'], // new
  ['Scarlet Monastery: Graveyard', 'sm gy', 'smgy'],
  ['Scarlet Monastery: Library', 'sm lib'],
  ['Scarlet Monastery: Armory', 'sm arm'],
  ['Scarlet Monastery: Cathedral', 'sm cath'],
  ['Razorfen Downs', 'rfd'],
  ['The Drowned City'], // new
  ['Uldaman', 'ulda'],
  ["Krol'dok Stronghold"], // new
  ["Zul'Farrak", 'zf'],
  ['Maraudon', 'mara'],
  ['Alcaz Prison'], // new
  ['Sunken Temple', 'st', 'atal'],
  ['Blackrock Depths', 'brd'],
  ['Lower Blackrock Spire', 'lbrs'],
  ['Upper Blackrock Spire', 'ubrs'],
  ['Dire Maul: East', 'dme', 'dm east'],
  ['Dire Maul: West', 'dmw', 'dm west'],
  ['Dire Maul: North', 'dmn', 'dm north', 'tribute'],
  ['Scholomance', 'scholo'],
  ['Stratholme: Live', 'strat live'],
  ['Stratholme: Undead', 'strat ud'],
  ['Shapers Terrace'], // new
];
