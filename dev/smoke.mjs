// Smoke test for boards (cards in the channel, full boards in threads, archives), /char (with recipes), /lookup
// (with ✅ marks and notes) and the /mats link-up (📦 Request this too), with fake Discord objects and no network. /lookup uses a small made-up crafting file,
// not gamedata/crafting.json. Run from the project root with an empty store folder:
//   rm -rf "$TEMP/mnd-test" && BOT_DATA_DIR="$TEMP/mnd-test" node dev/smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

assert.ok(process.env.BOT_DATA_DIR, 'set BOT_DATA_DIR to an empty temp folder, so the real store is never touched');
const ROOT = path.join(import.meta.dirname, '..');

// A few real recipes, trimmed, in the Forever-only format: a bag whose bolts break down into cloth, leather that must
// not break down through Leatherworking's leather upgrade, a transmute (cooldown) that must not be broken down either,
// smelting, an item two recipes make, and an enchant that makes no item. Every item but Test Helm has an icon.
const FIXTURE = {
  version: { forever: '1.60.1.71139', faction: 'Alliance', built: '2026-12-04' },
  items: {
    14046: { name: 'Runecloth Bag', q: 1, icon: 133652 }, 14048: { name: 'Bolt of Runecloth', q: 1, kind: 'cloth', icon: 132903 },
    14047: { name: 'Runecloth', q: 1, kind: 'cloth', icon: 132905 }, 8170: { name: 'Rugged Leather', q: 1, kind: 'leather', icon: 134256 },
    4304: { name: 'Thick Leather', q: 1, kind: 'leather', icon: 134257 }, 14341: { name: 'Rune Thread', q: 1, kind: 'cloth', icon: 132912 },
    14468: { name: 'Pattern: Runecloth Bag', q: 1, icon: 134939 }, 12360: { name: 'Arcanite Bar', q: 2, kind: 'metal', icon: 133228 },
    12359: { name: 'Thorium Bar', q: 1, kind: 'metal', icon: 133221 }, 10620: { name: 'Thorium Ore', q: 1, kind: 'metal', icon: 134579 },
    3575: { name: 'Iron Bar', q: 1, kind: 'metal', icon: 133220 }, 12363: { name: 'Arcane Crystal', q: 2, kind: 'metal', icon: 134133 },
    99002: { name: 'Test Helm', q: 4 }, 11176: { name: 'Large Brilliant Shard', q: 3, kind: 'enchanting', icon: 132883 },
  },
  recipes: {
    18405: { name: 'Runecloth Bag', prof: 'Tailoring', makes: 14046, count: 1, reagents: [[14048, 5], [8170, 2], [14341, 1]], tools: [], station: 'Loom', cooldown: 0, learn: { how: 'item', items: [14468], skill: 215 } },
    18401: { name: 'Bolt of Runecloth', prof: 'Tailoring', makes: 14048, count: 1, reagents: [[14047, 4]], tools: [], station: null, cooldown: 0, learn: { how: 'other' } },
    22331: { name: 'Rugged Leather', prof: 'Leatherworking', makes: 8170, count: 1, reagents: [[4304, 6]], tools: [], station: null, cooldown: 0, learn: { how: 'other' } },
    16153: { name: 'Smelt Thorium', prof: 'Mining', makes: 12359, count: 1, reagents: [[10620, 1]], tools: [], station: 'Forge', cooldown: 0, learn: { how: 'other' } },
    17999: { name: 'Transmute: Iron to Thorium', prof: 'Alchemy', makes: 12359, count: 1, reagents: [[3575, 1]], tools: [], station: null, cooldown: 86400, learn: { how: 'other' } },
    17187: { name: 'Transmute: Arcanite', prof: 'Alchemy', makes: 12360, count: 1, reagents: [[12359, 1], [12363, 1]], tools: ["Philosopher's Stone"], station: null, cooldown: 172800, learn: { how: 'other' } },
    99001: { name: 'Test Helm', prof: 'Blacksmithing', makes: 99002, count: 1, reagents: [[12360, 2], [12359, 5]], tools: ['Blacksmith Hammer'], station: 'Anvil', cooldown: 0, learn: { how: 'other' } },
    20010: { name: 'Enchant Bracer - Superior Strength', prof: 'Enchanting', makes: null, count: 0, reagents: [[11176, 2]], tools: [], station: null, cooldown: 0, learn: { how: 'other' } },
  },
  recipeItems: { 14468: { teaches: 18405, skill: 215, spec: null, rep: null } },
  professionIcons: { Tailoring: 136249, Enchanting: 136244 },
  icons: Object.fromEntries(
    [133652, 132903, 132905, 134256, 134257, 132912, 134939, 133228, 133221, 134579, 133220, 134133, 132883, 136249, 136244].map((fileId) => [
      fileId,
      `https://render.worldofwarcraft.com/us/icons/56/icon${fileId}.jpg`,
    ]),
  ),
};
fs.mkdirSync(process.env.BOT_DATA_DIR, { recursive: true });
process.env.GAMEDATA_FILE = path.join(process.env.BOT_DATA_DIR, 'crafting.json');
fs.writeFileSync(process.env.GAMEDATA_FILE, JSON.stringify(FIXTURE));
const load = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
const { ChannelType, Collection, MessageType } = await load('node_modules/discord.js/src/index.js');
const { table } = await load('src/store.js');
const util = await load('src/util.js');
const runs = await load('src/features/runs.js');
const mats = await load('src/features/mats.js');
const chars = await load('src/features/chars.js');
const { reopenClickedThread, expireBoards, migrateRecords, fitField } = util;

let nextId = 1000;
const id = () => String(nextId++);
const BOT = 'bot';
const log = [];
const DAY = 86_400_000;
const gone = (what, code) => Object.assign(new Error(`Unknown ${what}`), { code });

// ---------- Fake Discord ----------

const channels = new Map();
const guild = { channels: { cache: new Collection() }, roles: { cache: new Collection() } };

function makeMessage(channel, payload, { authorId = BOT, type = MessageType.Default, system = false, extra = {} } = {}) {
  const m = {
    id: id(),
    channelId: channel.id,
    channel,
    payload,
    content: payload?.content,
    type,
    system,
    author: { id: authorId },
    createdTimestamp: Date.now(),
    pinned: false,
    url: `https://discord/${channel.id}`,
    async pin() {
      m.pinned = true;
      log.push(['pin', channel.id, m.id]);
      channel.messages.list.push(makeMessage(channel, {}, { type: MessageType.ChannelPinnedMessage, system: true }));
      return m;
    },
    async delete() {
      await channel.messages.delete(m.id);
    },
    ...extra,
  };
  return m;
}

function makeMessages(channel) {
  return {
    list: [],
    async edit(messageId, payload) {
      if (!channels.has(channel.id)) throw gone('Channel', 10003);
      if (channel.archived) throw Object.assign(new Error('Thread is archived'), { code: 50083 });
      const m = this.list.find((x) => x.id === messageId);
      if (!m) throw gone('Message', 10008);
      m.payload = { ...m.payload, ...payload };
      if ('content' in payload) m.content = payload.content;
      log.push(['edit', channel.id, messageId]);
      return m;
    },
    async delete(messageId) {
      const i = this.list.findIndex((x) => x.id === messageId);
      if (i === -1) throw gone('Message', 10008);
      this.list.splice(i, 1);
      log.push(['delete', channel.id, messageId]);
    },
    async fetch(arg) {
      if (!channels.has(channel.id)) throw gone('Channel', 10003);
      if (typeof arg === 'string') {
        const m = this.list.find((x) => x.id === arg);
        if (!m) throw gone('Message', 10008);
        return m;
      }
      const c = new Collection();
      for (const m of [...this.list].reverse().slice(0, arg.limit)) c.set(m.id, m);
      return c;
    },
  };
}

function addSend(c) {
  c.send = async (payload) => {
    if (c.locked && c.archived) throw new Error('Thread is locked');
    const m = makeMessage(c, payload);
    c.messages.list.push(m);
    log.push(['send', c.id, m.id, payload]);
    return m;
  };
}

function makeTextChannel(name) {
  const c = { id: id(), name, type: ChannelType.GuildText, guild, client: null, isThread: () => false, threadsWork: true };
  c.messages = makeMessages(c);
  addSend(c);
  c.threads = {
    async create({ name: threadName, type }) {
      if (!c.threadsWork) throw new Error('Missing Permissions');
      assert.equal(type, ChannelType.PublicThread);
      const t = makeThread(threadName, c);
      // Discord's "started a thread" notice in the parent channel.
      c.messages.list.push(
        makeMessage(c, { content: threadName }, { type: MessageType.ThreadCreated, system: true, extra: { reference: { channelId: t.id } } }),
      );
      return t;
    },
  };
  channels.set(c.id, c);
  guild.channels.cache.set(c.id, c);
  return c;
}

function makeThread(name, parent) {
  const t = {
    id: id(),
    name,
    parent,
    guild,
    archived: false,
    locked: false,
    type: ChannelType.PublicThread,
    isThread: () => true,
    members: { added: [], async add(u) { t.members.added.push(u); } },
  };
  t.messages = makeMessages(t);
  addSend(t);
  t.setArchived = async (v) => { t.archived = v; log.push(['archived', t.id, v]); };
  t.setName = async (n) => { t.name = n; };
  t.edit = async (o) => { Object.assign(t, o); log.push(['threadEdit', t.id, o]); };
  channels.set(t.id, t);
  return t;
}

const client = {
  user: { id: BOT },
  channels: {
    cache: channels,
    async fetch(cid) {
      const c = channels.get(cid);
      if (!c) throw gone('Channel', 10003);
      return c;
    },
  },
};

const runChannel = makeTextChannel('dungeon-runs');
const matsChannel = makeTextChannel('mat-requests');
const runArchive = makeTextChannel('run-archive');
const matArchive = makeTextChannel('mat-archive');
for (const c of channels.values()) c.client = client;
for (const n of ['Tank', 'Healer', 'DPS', 'Mining']) guild.roles.cache.set(n, { id: `role-${n}`, name: n, toString: () => `<@&role-${n}>` });

function base(userId, { manage = false } = {}) {
  const i = {
    client,
    guild,
    user: { id: userId, tag: userId },
    memberPermissions: { has: () => manage },
    replies: [],
    deferred: false,
    replied: false,
    async deferReply() { i.deferred = true; },
    async editReply(p) { i.replied = true; i.replies.push(p); },
    async reply(p) { i.replied = true; i.replies.push(p); },
    async followUp(p) { i.replies.push(p); },
    async showModal(m) { i.modal = m; },
    isModalSubmit: () => false,
    isButton: () => true,
    isStringSelectMenu: () => false,
    isFromMessage: () => true,
  };
  return i;
}
function slash(userId, opts, channel = runChannel) {
  const i = base(userId);
  i.channelId = channel.id;
  i.channel = channel;
  i.options = {
    getString: (n) => opts[n] ?? null,
    getInteger: (n) => opts[n] ?? null,
    getBoolean: (n) => opts[n] ?? null,
    getUser: (n) => (opts[n] ? { id: opts[n] } : null),
  };
  return i;
}
function click(userId, message, customId, o) {
  const i = base(userId, o);
  i.customId = customId;
  i.message = message;
  i.channelId = message.channelId;
  Object.defineProperty(i, 'channel', { get: () => channels.get(i.channelId) ?? null });
  i.updated = null;
  i.update = async (p) => { i.replied = true; message.payload = p; i.updated = p; };
  i.showModal = async (m) => { i.modal = m; };
  return i;
}
function submit(userId, message, customId, fields, o) {
  const i = click(userId, message, customId, o);
  i.isModalSubmit = () => true;
  i.isButton = () => false;
  i.fields = { fields: new Map(), getTextInputValue: (k) => fields[k] };
  return i;
}
function pick(userId, message, customId, value) {
  const i = click(userId, message, customId);
  i.isButton = () => false;
  i.isStringSelectMenu = () => true;
  i.values = [value];
  return i;
}

const embedOf = (m) => m.payload.embeds[0].toJSON?.() ?? m.payload.embeds[0];
const text = (m) => JSON.stringify(embedOf(m));
const buttonsOf = (m) => (m.payload.components ?? []).flatMap((r) => r.toJSON().components.map((c) => c.custom_id));
const lastSend = (cid) => [...log].reverse().find((e) => e[0] === 'send' && e[1] === cid);
const find = (channel, messageId) => channel.messages.list.find((m) => m.id === messageId);
const userMessages = (channel) => channel.messages.list.filter((m) => !m.system);
const newest = (records) => Object.keys(records).at(-1);

// ---------- /run ----------
const runTable = table('runs');
await runs.execute(slash('host', { dungeon: 'Deadmines', when: 'in 2h', my_role: 'tank' }));
const runId = newest(runTable);
const run = runTable[runId];
const card = find(runChannel, runId);
const thread = channels.get(run.threadId);
const tBoard = find(thread, run.threadBoardId);
assert.equal(thread.parent, runChannel, 'the thread is in #dungeon-runs');
assert.equal(thread.name.startsWith('Deadmines · '), true);
assert.deepEqual(runChannel.messages.list.map((m) => m.id), [runId], 'the channel holds only the card: no "started a thread" notice');
assert.match(card.content, /role-Healer.*role-DPS.*Sign up in its thread/);
assert.deepEqual(card.payload.components, [], 'the card has no buttons');
assert.equal(embedOf(card).title, '⚔️ Deadmines');
assert.match(embedOf(card).description, new RegExp(`👑 <@host>\\n🛡️ 1/1 · 💚 0/1 · 💥 0/3\\n💬 Sign up in <#${thread.id}>`));
assert.ok(tBoard.pinned, 'the thread board is pinned');
assert.deepEqual(buttonsOf(tBoard), ['run:join:tank', 'run:join:healer', 'run:join:dps', 'run:leave', 'run:ping', 'run:edit', 'run:done', 'run:cancel']);
assert.deepEqual(tBoard.payload.allowedMentions, { parse: [] });
assert.deepEqual(run.pingIds, []);
assert.ok(thread.members.added.includes('host'));
console.log('✓ /run posts a short card (no buttons, no thread notice) and the full board pinned in a standalone thread');

let c = click('alice', tBoard, 'run:join:healer');
await runs.handleComponent(c);
assert.ok(c.updated, 'the clicked thread board updates through the interaction');
assert.match(text(tBoard), /<@alice>/);
assert.match(embedOf(card).description, /🛡️ 1\/1 · 💚 1\/1 · 💥 0\/3/);
assert.ok(thread.members.added.includes('alice'));
c = click('bob', tBoard, 'run:join:healer');
await runs.handleComponent(c);
assert.match(embedOf(card).description, /⏳ 1 on standby/);
await runs.handleComponent(click('bob', tBoard, 'run:join:dps'));
assert.doesNotMatch(embedOf(card).description, /standby/);
console.log('✓ joining from the thread board updates the record, the board and the card counts');

c = click('bob', tBoard, 'run:done');
await runs.handleComponent(c);
assert.match(c.replies[0].content, /Only the host/);
assert.equal(c.updated, null);
console.log('✓ host buttons are still host-only');

c = click('host', tBoard, 'run:edit');
await runs.handleComponent(c);
assert.equal(c.modal.toJSON().custom_id, `run:edited:${runId}`);
c = submit('host', tBoard, `run:edited:${runId}`, { when: 'in 3h', note: 'bring pots' });
await runs.handleComponent(c);
assert.match(text(tBoard), /bring pots/);
assert.equal(embedOf(card).description.match(/<t:(\d+):F>/)[1], String(Math.floor(run.at / 1000)), 'the card shows the new time');
console.log('✓ editing from the thread board uses the card id and updates both');

c = click('host', tBoard, 'run:ping');
await runs.handleComponent(c);
const ping = lastSend(runChannel.id);
assert.equal(ping[3].reply.messageReference, runId, 'the ping replies to the card');
assert.match(ping[3].content, new RegExp(`role-DPS.*still needs 2x DPS. Sign up in <#${thread.id}>`));
assert.deepEqual(run.pingIds, [ping[2]]);
assert.match(c.replies[0].content, /Pinged in/);
console.log('✓ 📣 Ping missing posts in the channel as a reply to the card and is remembered');

const sendsInThread = thread.messages.list.length;
c = click('host', tBoard, 'run:done');
await runs.handleComponent(c);
assert.equal(runTable[runId], undefined);
assert.match(embedOf(tBoard).title, /Done/);
assert.deepEqual(tBoard.payload.components, []);
assert.match(thread.messages.list.at(-1).content, /Run marked done/);
assert.equal(thread.messages.list.length, sendsInThread + 1);
const archived = runArchive.messages.list.at(-1);
assert.equal(archived.content, `💬 Thread: <#${thread.id}>`);
assert.match(JSON.stringify(archived.payload.embeds[0]), /Deadmines · ✅ Done/);
assert.deepEqual(archived.payload.allowedMentions, { parse: [] });
assert.equal(runChannel.messages.list.length, 0, 'card and ping are gone from the channel');
assert.equal(thread.locked, true);
assert.equal(thread.archived, true);
c = click('alice', tBoard, 'run:join:dps');
await runs.handleComponent(c);
assert.match(c.replies[0].content, /already over/);
console.log('✓ ✅ Done: final board in the thread, notice, archive post with the thread link, card and ping deleted, thread closed');

// Cancel pings the people on it and archives too.
await runs.execute(slash('host', { dungeon: 'Stockades', when: 'in 1h', ping: false }));
const cId = newest(runTable);
const cRun = runTable[cId];
assert.equal(find(runChannel, cId).content, undefined, 'ping: false posts no role pings');
const cBoard = find(channels.get(cRun.threadId), cRun.threadBoardId);
await runs.handleComponent(click('alice', cBoard, 'run:join:dps'));
await runs.handleComponent(click('host', cBoard, 'run:cancel'));
assert.match(lastSend(cRun.threadId)[3].content, /cancelled this run. <@alice>/);
assert.match(JSON.stringify(runArchive.messages.list.at(-1).payload.embeds[0]), /Cancelled/);
assert.equal(runChannel.messages.list.length, 0);
console.log('✓ ❌ Cancel archives the run the same way');

// ---------- /mats ----------
const matTable = table('mats');
await mats.execute(slash('req', { item: 'Thorium Bar', amount: 20, profession: 'Mining' }, matsChannel));
const mId = newest(matTable);
const req = matTable[mId];
const mCard = find(matsChannel, mId);
const mThread = channels.get(req.threadId);
const mBoard = find(mThread, req.threadBoardId);
assert.deepEqual(matsChannel.messages.list.map((m) => m.id), [mId]);
assert.match(mCard.content, /role-Mining/);
assert.equal(mThread.name, '20x Thorium Bar');
assert.deepEqual(buttonsOf(mBoard), ['mats:pledge', 'mats:sent', 'mats:done', 'mats:cancel']);
assert.match(embedOf(mCard).description, new RegExp(`^👤 <@req>\\n📦 Pledged \\*\\*0/20\\*\\* · 📬 Sent \\*\\*0/20\\*\\*\\n💬 Help out in <#${mThread.id}>$`));

c = click('helper', mBoard, 'mats:pledge');
await mats.handleComponent(c);
assert.equal(c.modal.toJSON().custom_id, `mats:pledged:${mId}`);
await mats.handleComponent(submit('helper', mBoard, `mats:pledged:${mId}`, { amount: '20' }));
assert.match(text(mBoard), /Pledged \*\*20\/20/);
assert.match(embedOf(mCard).description, /Pledged \*\*20\/20/);
await mats.handleComponent(click('helper', mBoard, 'mats:sent'));
assert.match(embedOf(mCard).description, /Sent \*\*20\/20/);
assert.equal(embedOf(mCard).color, 0x22c55e, 'the card turns green once everything is sent');
c = click('helper', mBoard, 'mats:done');
await mats.handleComponent(c);
assert.match(c.replies[0].content, /Only the requester/);
await mats.handleComponent(click('req', mBoard, 'mats:done'));
assert.equal(matTable[mId], undefined);
assert.match(embedOf(mBoard).title, /Received/);
assert.match(lastSend(mThread.id)[3].content, /got everything. Thanks <@helper>/);
assert.equal(matArchive.messages.list.at(-1).content, `💬 Thread: <#${mThread.id}>`);
assert.equal(matsChannel.messages.list.length, 0);
assert.equal(mThread.locked, true);
console.log('✓ /mats: card in the channel; pledge, mark sent and received from the thread board; archived to #mat-archive');

// ---------- Archived threads ----------
await mats.execute(slash('req', { item: 'Copper Ore', amount: 10 }, matsChannel));
const aId = newest(matTable);
const aReq = matTable[aId];
const aThread = channels.get(aReq.threadId);
const aBoard = find(aThread, aReq.threadBoardId);
aThread.archived = true;
c = click('helper', aBoard, 'mats:pledge');
await reopenClickedThread(c);
assert.equal(aThread.archived, false, 'clicking in an archived thread unarchives it');
// A change from elsewhere (here: the helper's /char) reaches the board in an archived thread.
await mats.handleComponent(submit('helper', aBoard, `mats:pledged:${aId}`, { amount: '5' }));
aThread.archived = true;
await chars.execute(slash('helper', { add: 'Brann' }));
assert.equal(aThread.archived, false);
assert.match(text(aBoard), /<@helper> \(Brann\)/);
console.log('✓ archived threads are reopened so their board can be updated');

// ---------- Expiry ----------
const opts = {
  expiresAt: (r) => (r.updatedAt ?? r.createdAt) + 14 * DAY,
  idle: () => true,
  notice: (r) => ({ content: `⌛ <@${r.requesterId}> expired`, userIds: [r.requesterId] }),
};
aReq.updatedAt = Date.now() - 15 * DAY;
// A person's message 1 day ago keeps it open...
const chat = makeMessage(aThread, { content: 'sending tomorrow' }, { authorId: 'someone' });
chat.createdTimestamp = Date.now() - DAY;
aThread.messages.list.splice(1, 0, chat); // older than the bot's own posts
await expireBoards(client, mats.kind, opts);
assert.ok(matTable[aId], 'kept open by a message in the thread');
assert.equal(aReq.updatedAt, chat.createdTimestamp);
// ...but the bot's own posts don't.
aThread.messages.list.splice(aThread.messages.list.indexOf(chat), 1);
aReq.updatedAt = Date.now() - 15 * DAY;
await expireBoards(client, mats.kind, opts);
assert.equal(matTable[aId], undefined, 'expired despite the bot posts');
assert.match(embedOf(aBoard).title, /Expired/);
assert.match(lastSend(aThread.id)[3].content, /expired/);
assert.match(JSON.stringify(matArchive.messages.list.at(-1).payload.embeds[0]), /Copper Ore · ⌛ Expired/);
assert.equal(find(matsChannel, aId), undefined, 'the card is deleted');
assert.equal(aThread.locked, true);
console.log("✓ expiry ignores the bot's own thread posts, then archives the board like a normal close");

// ---------- No archive channel ----------
guild.channels.cache.delete(matArchive.id);
await mats.execute(slash('req', { item: 'Silk Cloth', amount: 40 }, matsChannel));
const nId = newest(matTable);
const nReq = matTable[nId];
const nBoard = find(channels.get(nReq.threadId), nReq.threadBoardId);
const archivedBefore = matArchive.messages.list.length;
await mats.handleComponent(click('req', nBoard, 'mats:cancel'));
const nCard = find(matsChannel, nId);
assert.ok(nCard, 'without an archive channel the card stays...');
assert.match(embedOf(nCard).title, /Silk Cloth · ❌ Cancelled/, '...as the final board');
assert.equal(nCard.content, `💬 Thread: <#${nReq.threadId}>`);
assert.equal(matArchive.messages.list.length, archivedBefore);
guild.channels.cache.set(matArchive.id, matArchive);
await matsChannel.messages.delete(nId);
console.log('✓ with no archive channel, the card becomes the final board');

// ---------- No thread ----------
runChannel.threadsWork = false;
await runs.execute(slash('host', { dungeon: 'Gnomeregan', when: 'in 4h' }));
runChannel.threadsWork = true;
const fId = newest(runTable);
const fRun = runTable[fId];
const fBoard = find(runChannel, fId);
assert.equal(fRun.threadId, null);
assert.equal(fRun.threadBoardId, null);
assert.ok(buttonsOf(fBoard).includes('run:join:tank'), 'without a thread, the channel gets the full board');
c = click('alice', fBoard, 'run:join:tank');
await runs.handleComponent(c);
assert.match(text(fBoard), /<@alice>/);
c = click('host', fBoard, 'run:ping');
await runs.handleComponent(c);
assert.match(lastSend(runChannel.id)[3].content, /Sign up on the board above/);
await runs.handleComponent(click('host', fBoard, 'run:done'));
assert.equal(runChannel.messages.list.length, 0, 'board and ping leave the channel');
assert.equal(runArchive.messages.list.at(-1).content, undefined, 'no thread, no link');
console.log('✓ without a thread the channel gets the full board, and it is archived the same way');

// ---------- Deleted thread ----------
await runs.execute(slash('host', { dungeon: 'Uldaman', when: 'in 5h', my_role: 'healer' }));
const dId = newest(runTable);
const dRun = runTable[dId];
channels.delete(dRun.threadId); // someone deleted the thread
await runs.onReady(client);
assert.equal(dRun.threadBoardId, null);
assert.equal(dRun.threadId, null);
const dBoard = find(runChannel, dId);
assert.ok(buttonsOf(dBoard).includes('run:join:tank'), 'the card became the full board again');
assert.match(text(dBoard), /<@host>/, 'sign-ups kept');
// A deleted thread board (thread still there) is noticed when the board is redrawn.
await runs.execute(slash('host', { dungeon: 'Maraudon', when: 'in 6h', my_role: 'dps' }));
const eId = newest(runTable);
const eRun = runTable[eId];
const eThread = channels.get(eRun.threadId);
await eThread.messages.delete(eRun.threadBoardId);
await chars.execute(slash('host', { add: 'Rexxar' }));
assert.equal(eRun.threadBoardId, null);
assert.equal(eRun.threadId, eThread.id, 'the thread itself is kept for notices');
assert.ok(buttonsOf(find(runChannel, eId)).includes('run:done'));
console.log('✓ a deleted thread or thread board turns the card back into the full board');

// ---------- Records from before the declutter ----------
const legacy = { a: { status: 'open', copyId: 'x1' }, b: { status: 'open', copyId: null }, c: { status: 'open', threadBoardId: 'y' } };
migrateRecords(legacy);
assert.deepEqual(legacy, { a: { status: 'open', threadBoardId: 'x1' }, b: { status: 'open', threadBoardId: null }, c: { status: 'open', threadBoardId: 'y' } });
// An old-style board (full board in the channel, copy in the thread) turns into a card on its first click.
const oldBoard = makeMessage(matsChannel, { embeds: [], components: [] });
matsChannel.messages.list.push(oldBoard);
const oldThread = makeThread('old', matsChannel);
const oldCopy = makeMessage(oldThread, { embeds: [], components: [] });
oldThread.messages.list.push(oldCopy);
matTable[oldBoard.id] = {
  requesterId: 'req', item: 'Wool Cloth', amount: 10, profession: null, forWhat: null, offering: null, mailTo: null,
  pledges: [], status: 'open', channelId: matsChannel.id, threadId: oldThread.id, threadBoardId: oldCopy.id, createdAt: Date.now(),
};
await mats.handleComponent(submit('helper', oldBoard, `mats:pledged:${oldBoard.id}`, { amount: '3' }));
assert.deepEqual(oldBoard.payload.components, [], 'the old channel board became a card');
assert.match(embedOf(oldBoard).description, /Help out in/);
assert.deepEqual(buttonsOf(oldCopy), ['mats:pledge', 'mats:sent', 'mats:done', 'mats:cancel']);
console.log('✓ records from before the declutter migrate (copyId → threadBoardId) and old boards become cards');

// ---------- /char ----------
const charTable = table('chars');
const say = async (userId, opts) => {
  const i = slash(userId, opts);
  await chars.execute(i);
  return i.replies.at(-1).content;
};
function complete(userId, focused, value, mod = chars) {
  const i = base(userId);
  i.options = { getFocused: (full) => (full ? { name: focused, value } : value) };
  i.respond = async (choices) => { i.choices = choices; };
  return mod.autocomplete(i).then(() => i.choices);
}
await say('host', { remove: 'Rexxar' });
assert.match(await say('host', {}), /haven't saved any characters/);
assert.match(await say('host', { add: 'Thrall' }), /Added \*\*Thrall\*\*[\s\S]*⭐ \*\*Thrall\*\* \(main\)/);
assert.match(await say('host', { add: 'thr4ll' }), /doesn't look like a character name/);
assert.deepEqual(charTable.host, ['Thrall'], 'a bad name changes nothing');
assert.match(await say('host', { add: '  Jaina   Proudmoore ' }), /Added \*\*Jaina Proudmoore\*\*/);
assert.match(await say('host', { add: 'thrall' }), /already on your list/);
assert.match(await say('host', { main: 'jaina proudmoore' }), /\*\*Jaina Proudmoore\*\* is your main/);
assert.match(await say('host', { remove: 'JAINA PROUDMOORE' }), /Removed \*\*Jaina Proudmoore\*\*\. \*\*Thrall\*\* is your main now/);
assert.match(await say('host', { remove: 'Nobody' }), /don't have a character called "Nobody"/);
assert.match(await say('host', { main: 'Zul’jin' }), /Added \*\*Zul'jin\*\*\. \*\*Zul'jin\*\* is your main/);
assert.deepEqual(charTable.host, ["Zul'jin", 'Thrall']);
assert.match(await say('alice', { member: 'host' }), /<@host>'s characters[\s\S]*Zul'jin/);
assert.match(await say('alice', { member: 'host', add: 'X' }), /only change your own/);
assert.deepEqual(await complete('host', 'remove', 'thr'), [{ name: 'Thrall', value: 'Thrall' }]);
assert.deepEqual((await complete('host', 'main', 'Rexxar')).at(-1), { name: 'Rexxar (add as new)', value: 'Rexxar' });
await say('carl', { add: 'Solo' });
await say('carl', { remove: 'Solo' });
assert.equal(charTable.carl, undefined, 'an empty list is deleted from the store');
console.log('✓ /char add, main, remove, member, list and autocomplete');

// Characters on runs.
const create = slash('host', { dungeon: 'Scholomance', when: 'in 2h', my_role: 'tank' });
await runs.execute(create);
const sId = newest(runTable);
const sRun = runTable[sId];
const sBoard = find(channels.get(sRun.threadId), sRun.threadBoardId);
const reply = create.replies.at(-1);
assert.match(reply.content, new RegExp(`board is in <#${sRun.threadId}>[\\s\\S]*You're down as \\*\\*Zul'jin\\*\\*`));
const menu = reply.components[0].toJSON().components[0];
assert.equal(menu.custom_id, `run:as:${sId}`);
assert.deepEqual(menu.options.map((o) => [o.label, o.default]), [["Zul'jin", true], ['Thrall', false]]);
assert.match(text(sBoard), /<@host> \(Zul'jin\)/);
const ephemeralMsg = { id: 'eph1', channelId: runChannel.id };
let p = pick('host', ephemeralMsg, `run:as:${sId}`, 'Thrall');
await runs.handleComponent(p);
assert.equal(sRun.chars.host, 'Thrall');
assert.match(p.updated.content, /bringing \*\*Thrall\*\*/);
assert.match(text(sBoard), /<@host> \(Thrall\)/);
c = click('alice', sBoard, 'run:join:dps');
await runs.handleComponent(c);
assert.equal(c.replies.length, 0, 'no private message without characters');
await say('alice', { add: 'Valeera' });
assert.match(text(sBoard), /<@alice> \(Valeera\)/, 'saving a character redraws the boards you are on');
await say('bob', { add: 'Anduin' });
await say('bob', { add: 'Garrosh' });
c = click('bob', sBoard, 'run:join:tank');
await runs.handleComponent(c);
assert.match(c.replies[0].content, /on standby[\s\S]*down as \*\*Anduin\*\*/);
p = pick('bob', ephemeralMsg, `run:as:${sId}`, 'Garrosh');
await runs.handleComponent(p);
assert.match(text(sBoard), /🛡️ <@bob> \(Garrosh\)/);
await runs.handleComponent(click('bob', sBoard, 'run:leave'));
assert.equal(sRun.chars.bob, undefined);
p = pick('bob', ephemeralMsg, `run:as:${sId}`, 'Garrosh');
await runs.handleComponent(p);
assert.match(p.replies[0].content, /not signed up/);
console.log('✓ /run: character menu, picks, redraw on /char changes, standby, leaving clears the pick');

// Characters on mats.
let m = slash('host', { item: 'Iron Ore', amount: 10, mail_to: 'b4d' }, matsChannel);
const before = Object.keys(matTable).length;
await mats.execute(m);
assert.match(m.replies[0].content, /doesn't look like a character name/);
assert.equal(Object.keys(matTable).length, before, 'no board for a bad mail_to');
m = slash('host', { item: 'Iron Ore', amount: 10 }, matsChannel);
await mats.execute(m);
const iId = newest(matTable);
const iReq = matTable[iId];
const iCard = find(matsChannel, iId);
const iBoard = find(channels.get(iReq.threadId), iReq.threadBoardId);
assert.match(embedOf(iCard).description, /👤 <@host> · 📮 Mail to \*\*Zul'jin\*\*/);
assert.match(embedOf(iBoard).description, /📮 Mail to: \*\*Zul'jin\*\*/);
assert.match(m.replies.at(-1).content, /Helpers will mail it to \*\*Zul'jin\*\*/);
m = slash('host', { item: 'Gold Bar', amount: 2, mail_to: 'thrall' }, matsChannel);
await mats.execute(m);
assert.equal(Object.values(matTable).find((x) => x.item === 'Gold Bar').mailTo, 'thrall');
assert.deepEqual(await complete('host', 'mail_to', 'z', mats), [{ name: "Zul'jin (main)", value: "Zul'jin" }]);
c = click('bob', iBoard, 'mats:pledge');
await mats.handleComponent(c);
assert.ok(c.modal.toJSON().components.find((x) => x.component?.custom_id === 'from'), 'the form has a Sending from menu');
const sub = submit('bob', iBoard, `mats:pledged:${iId}`, { amount: '4' });
sub.fields.fields.set('from', {});
sub.fields.getStringSelectValues = () => ['Garrosh'];
await mats.handleComponent(sub);
assert.equal(iReq.pledges[0].from, 'Garrosh');
assert.match(text(iBoard), /<@bob> \(Garrosh\): \*\*4\*\*/);
assert.match(lastSend(iReq.threadId)[3].content, /will send 4x Iron Ore from \*\*Garrosh\*\*/);
await mats.handleComponent(click('bob', iBoard, 'mats:sent'));
assert.match(lastSend(iReq.threadId)[3].content, /mailed you 4x Iron Ore from \*\*Garrosh\*\*/);
await say('host', { main: 'Thrall' });
assert.match(embedOf(iCard).description, /Mail to \*\*Thrall\*\*/, 'the card follows /char changes');
console.log('✓ /mats: Mail to on the card and board, sending character, redraw on /char changes');

// ---------- Field limit ----------
const many = Array.from({ length: 30 }, (_, i) => `<@1234567890123456${String(i).padStart(2, '0')}> (Some Very Long Name ${i})`);
const fitted = fitField(many);
assert.ok(fitted.length <= 1024, `fits: ${fitted.length}`);
assert.match(fitted, /…and \d+ more$/);
assert.equal(fitField(['a', 'b']), 'a\nb');
console.log('✓ long sign-up lists stay within the embed field limit');

// ---------- /lookup ----------
const game = await load('src/gamedata.js');
const lookup = await load('src/features/lookup.js');
const lookupChannel = makeTextChannel('crafting-lookup');
lookupChannel.client = client;
// With the member list loaded, answers name the people who have the role (bots left out).
const tailors = new Collection([
  ['t1', { id: 't1', user: { bot: false } }],
  ['t2', { id: 't2', user: { bot: false } }],
  ['b1', { id: 'b1', user: { bot: true } }],
]);
guild.roles.cache.set('Tailoring', { id: 'role-Tailoring', name: 'Tailoring', members: tailors, toString: () => '<@&role-Tailoring>' });

assert.ok(game.ready);
assert.deepEqual(game.resolve('runecloth bag'), { type: 'item', id: '14046' });
assert.deepEqual(game.resolve('r:20010'), { type: 'recipe', id: '20010' });
assert.deepEqual(game.resolve('smelt thorium'), { type: 'recipe', id: '16153' }, 'a recipe named apart from its item is found by its name');
assert.equal(game.resolve('Runecloth Ba'), null, 'only exact names resolve');
assert.equal(game.search('runeclth')[0]?.name, 'Runecloth', 'a typo still finds it');
assert.equal(game.search('bracer str')[0]?.name, 'Enchant Bracer - Superior Strength', 'words in any position');
const names = (list) => list.map(([id, n]) => `${n} ${game.itemName(id)}`);
assert.deepEqual(names(game.rawMats(game.recipe('18405'))), ['20 Runecloth', '2 Rugged Leather', '1 Rune Thread'], 'leather is not broken down through the leather upgrade');
assert.deepEqual(names(game.rawMats(game.recipe('18405'), 3)), ['60 Runecloth', '6 Rugged Leather', '3 Rune Thread']);
assert.deepEqual(names(game.rawMats(game.recipe('99001'))), ['2 Arcanite Bar', '5 Thorium Ore'], 'transmutes (cooldown) are not broken down');
assert.equal(game.gatheredWith('8170'), 'Skinning');
assert.equal(game.gatheredWith('12360'), null, 'a transmuted bar is not gathered');
console.log('✓ /lookup data: exact names, recipe names, typos, any word order, raw mats broken down (not leather upgrades or transmutes)');

const choices = [];
await lookup.autocomplete({ options: { getFocused: () => 'rune' }, respond: async (c) => choices.push(...c) });
assert.ok(choices.some((c) => c.value === 'i:14046' && c.name === 'Runecloth Bag · Tailoring'));
assert.ok(choices.some((c) => c.value === 'i:14468' && c.name.endsWith('· recipe')));

const pub = slash('asker', { item: 'i:14046' }, lookupChannel);
await lookup.execute(pub);
const answer = pub.replies[0];
assert.ok(!answer.flags, 'public in #crafting-lookup');
assert.deepEqual(answer.allowedMentions, { parse: [] }, 'never pings');
const shown = JSON.stringify(answer.embeds[0].toJSON());
for (const bit of [
  '[Pattern: Runecloth Bag](https://www.wowhead.com/forever/item=14468)', 'Tailoring 215', 'Station: Loom',
  '5× [Bolt of Runecloth](https://www.wowhead.com/forever/item=14048) 🔨 Tailoring', '20× Runecloth, 2× Rugged Leather',
  '🔪 Rugged Leather: Skinning', 'Might be able to: <@t1> <@t2>', 'Click ✅',
]) {
  assert.ok(shown.includes(bit), `answer shows ${bit}`);
}
assert.ok(!shown.includes('<@b1>'), 'bots are left out');
// Mining's fake role has no member list: the answer mentions the role instead.
const ore = slash('asker', { item: 'Thorium Ore' }, lookupChannel);
await lookup.execute(ore);
assert.match(JSON.stringify(ore.replies[0].embeds[0].toJSON()), /Metal & stone[\s\S]*⛏️ Mining: <@&role-Mining>/);
assert.equal(answer.components[0].toJSON().components.at(-1).url, 'https://www.wowhead.com/forever/item=14046');

const priv = slash('asker', { item: 'Pattern: Runecloth Bag' }, matsChannel);
await lookup.execute(priv);
assert.equal(priv.replies[0].flags, 64, 'private outside #crafting-lookup');
assert.match(priv.replies[0].content, new RegExp(`<#${lookupChannel.id}>`));
assert.match(JSON.stringify(priv.replies[0].embeds[0].toJSON()), /Teaches \*\*Runecloth Bag\*\*/);

const helm = slash('asker', { item: 'Test Helm' }, lookupChannel);
await lookup.execute(helm);
const helmText = JSON.stringify(helm.replies[0].embeds[0].toJSON());
assert.match(helmText, /No recipe item teaches it, so most likely a Blacksmithing trainer/);
assert.match(helmText, /Thorium Ore/);

const unknown = slash('asker', { item: 'runeclth bga' }, lookupChannel);
await lookup.execute(unknown);
assert.equal(unknown.replies[0].flags, 64);
assert.match(unknown.replies[0].content, /I don't know/);
for (const v of ['i:14046', 'i:14468', 'i:12359', 'i:10620', 'i:8170', 'r:20010', 'r:16153', 'i:99002']) {
  assert.doesNotMatch(JSON.stringify(lookup.render(guild, game.resolve(v)).embeds[0].toJSON()), /vanilla/i, `${v} has no vanilla data`);
}
console.log('✓ /lookup: autocomplete, public in its channel, private elsewhere, recipe items, unknown names, Forever data only');

// ---------- ✅ I can make this ----------
const knownTable = table('known');
const answerMessage = (payload) => ({ id: id(), channelId: lookupChannel.id, payload });
const customIds = (m) => m.payload.components[0].toJSON().components.map((x) => x.custom_id).filter(Boolean);
const field = (m, name) => embedOf(m).fields?.find((f) => f.name === name)?.value;
function form(userId, message, customId, { text: typed = {}, picks = {} } = {}, o) {
  const i = submit(userId, message, customId, typed, o);
  for (const k of Object.keys(picks)) i.fields.fields.set(k, {});
  i.fields.getStringSelectValues = (k) => picks[k];
  return i;
}
const bag = answerMessage(answer);
assert.deepEqual(customIds(bag), ['look:can:i:14046', 'look:note:i:14046', 'mats:ask:i:14046']);
assert.deepEqual(customIds(answerMessage(ore.replies[0])), ['look:note:i:10620', 'mats:ask:i:10620'], 'a mat has no ✅');

c = click('carl', bag, 'look:can:i:14046');
await lookup.handleComponent(c);
assert.match(c.replies[0].content, /First save your character/);
assert.equal(c.updated, null);

// One character and one recipe: a straight toggle that redraws the answer.
c = click('alice', bag, 'look:can:i:14046');
await lookup.handleComponent(c);
assert.ok(c.updated);
assert.match(field(bag, '👥 Who can make it'), /^✅ <@alice> \(Valeera\)\nMight be able to: <@t1> <@t2>/);
assert.match(c.replies.at(-1).content, /✅ \*\*Valeera\*\* can make \*\*Runecloth Bag\*\* \(Tailoring\)/);
assert.deepEqual(knownTable.alice, { Valeera: ['18405'] });
await say('t1', { add: 'Stitchy' });
await lookup.handleComponent(click('t1', bag, 'look:can:i:14046'));
assert.match(field(bag, '👥 Who can make it'), /^✅ <@alice> \(Valeera\) · <@t1> \(Stitchy\)\nMight be able to: <@t2> \(they/, 'marked people leave "might be able to"');
await lookup.handleComponent(click('alice', bag, 'look:can:i:14046'));
assert.doesNotMatch(field(bag, '👥 Who can make it'), /Valeera/);
assert.equal(knownTable.alice, undefined, 'an empty list is deleted from the store');

// Several characters: a form with today's marks preselected.
c = click('host', bag, 'look:can:i:14046');
await lookup.handleComponent(c);
let knowForm = c.modal.toJSON();
assert.equal(knowForm.custom_id, 'look:knew:i:14046');
assert.equal(knowForm.components[0].component.custom_id, 'k18405');
assert.deepEqual(knowForm.components[0].component.options.map((o) => [o.label, o.default]), [['Thrall', false], ["Zul'jin", false]]);
c = form('host', bag, 'look:knew:i:14046', { picks: { k18405: ["Zul'jin"] } });
await lookup.handleComponent(c);
assert.match(field(bag, '👥 Who can make it'), /<@host> \(Zul'jin\)/);
assert.match(c.replies.at(-1).content, /✅ \*\*Zul'jin\*\* can make/);
c = click('host', bag, 'look:can:i:14046');
await lookup.handleComponent(c);
assert.deepEqual(c.modal.toJSON().components[0].component.options.map((o) => o.default), [false, true]);
await lookup.handleComponent(form('host', bag, 'look:knew:i:14046', { picks: { k18405: ['Thrall', "Zul'jin"] } }));
assert.match(field(bag, '👥 Who can make it'), /<@host> \(Thrall, Zul'jin\)/);
await lookup.handleComponent(form('host', bag, 'look:knew:i:14046', { picks: { k18405: ['Thrall'] } }));
assert.match(field(bag, '👥 Who can make it'), /<@host> \(Thrall\)/);
c = form('host', bag, 'look:knew:i:14046'); // a menu left empty may not come back: that means none
await lookup.handleComponent(c);
assert.match(c.replies.at(-1).content, /Unmarked \*\*Runecloth Bag\*\* on \*\*Thrall\*\*/);
assert.doesNotMatch(field(bag, '👥 Who can make it'), /<@host>/);
// The recipe item's answer shows the same marks.
assert.match(JSON.stringify(lookup.render(guild, game.resolve('Pattern: Runecloth Bag')).embeds[0].toJSON()), /<@t1> \(Stitchy\)/);

// Two recipes make Thorium Bar: one menu each.
const bar = answerMessage(lookup.render(guild, game.resolve('Thorium Bar')));
c = click('bob', bar, 'look:can:i:12359');
await lookup.handleComponent(c);
knowForm = c.modal.toJSON();
assert.deepEqual(knowForm.components.map((x) => [x.label, x.component.custom_id]), [['Smelt Thorium (Mining)', 'k16153'], ['Transmute: Iron to Thorium (Alchemy)', 'k17999']]);
await lookup.handleComponent(form('bob', bar, 'look:knew:i:12359', { picks: { k16153: ['Garrosh'], k17999: ['Anduin', 'Garrosh'] } }));
assert.match(field(bar, '👥 Who can make it · Smelt Thorium'), /^✅ <@bob> \(Garrosh\)/);
assert.match(field(bar, '👥 Who can make it · Transmute: Iron to Thorium'), /^✅ <@bob> \(Anduin, Garrosh\)/);
c = click('bob', bag, 'look:can:i:1');
await lookup.handleComponent(c);
assert.match(c.replies[0].content, /out of date/);
console.log('✓ ✅ I can make this: straight toggle with one character, a form with several, two recipes, marks shared with the recipe item');

// ---------- /char recipe ----------
assert.ok((await complete('alice', 'recipe', 'rune')).some((x) => x.value === 'r:18405' && x.name === 'Runecloth Bag · Tailoring'));
assert.match(await say('alice', { recipe: 'r:18405' }), /^✅ \*\*Valeera\*\* can make \*\*Runecloth Bag\*\* \(Tailoring\)\.[\s\S]*⭐ \*\*Valeera\*\* \(main\)\n-# 🧵 Runecloth Bag\n/);
assert.deepEqual(await complete('alice', 'recipe', 'rune bag'), [{ name: 'Runecloth Bag · Tailoring · ✅ Valeera', value: 'r:18405' }]);
assert.deepEqual(await complete('alice', 'recipe', ''), [{ name: 'Runecloth Bag · Tailoring · ✅ Valeera', value: 'r:18405' }], 'typed nothing: your own recipes');
assert.match(await say('alice', { recipe: 'Smelt Thorium' }), /\*\*Valeera\*\* can make \*\*Smelt Thorium\*\*/);
assert.match(await say('alice', { recipe: 'Thorium Bar' }), /2 recipes make that/);
assert.match(await say('alice', { recipe: 'Nonsense' }), /don't know a recipe called "Nonsense"/);
assert.match(await say('alice', { character: 'Valeera' }), /Fill in both/);
assert.match(await say('carl', { recipe: 'r:18405' }), /Save your character first/);
// Several characters: a form, unless `character` (or the `add`/`main` in the same command) says which.
const asked = slash('host', { recipe: 'r:18405' });
await chars.execute(asked);
assert.equal(asked.modal.toJSON().custom_id, 'char:knew:18405');
const charForm = base('host');
Object.assign(charForm, { customId: 'char:knew:18405', isModalSubmit: () => true, isButton: () => false, isFromMessage: () => false });
charForm.fields = { fields: new Map([['k18405', {}]]), getStringSelectValues: () => ['Thrall'] };
await chars.handleComponent(charForm);
assert.match(charForm.replies[0].content, /^✅ \*\*Thrall\*\* can make \*\*Runecloth Bag\*\*[\s\S]*⭐ \*\*Thrall\*\* \(main\)\n-# 🧵 Runecloth Bag/);
assert.match(await say('host', { recipe: 'r:18405', character: "zul'jin" }), /✅ \*\*Zul'jin\*\* can make/);
assert.match(await say('host', { recipe: 'r:18405', character: 'Thrall' }), /^Unmarked \*\*Runecloth Bag\*\* on \*\*Thrall\*\*/);
assert.match(await say('host', { recipe: 'r:18405', character: 'Nobody' }), /don't have a character called "Nobody"/);
assert.match(await say('host', { add: 'Rexxar', recipe: 'Smelt Thorium' }), /^Added \*\*Rexxar\*\*\. ✅ \*\*Rexxar\*\* can make \*\*Smelt Thorium\*\*/);
assert.match(await say('host', { remove: 'Rexxar', recipe: 'r:18405' }), /Fill in \*\*character\*\* too/);
assert.deepEqual(charTable.host, ['Thrall', "Zul'jin", 'Rexxar'], 'nothing changed');
assert.match(await say('host', { remove: 'Rexxar' }), /^Removed \*\*Rexxar\*\* and the 1 recipe marked on it\./);
assert.deepEqual(knownTable.host, { "Zul'jin": ['18405'] }, 'removing a character drops its recipes');
assert.match(await say('alice', { member: 'host' }), /• Zul'jin\n-# 🧵 Runecloth Bag/);
assert.match(field(answerMessage(lookup.render(guild, game.resolve('i:14046'))), '👥 Who can make it'), /<@t1> \(Stitchy\) · <@alice> \(Valeera\) · <@host> \(Zul'jin\)/);
console.log('✓ /char recipe: autocomplete, toggle, form for several characters, character/add targets, removing drops recipes');

// ---------- ✏️ Notes ----------
const notesTable = table('notes');
c = click('alice', bag, 'look:note:i:14046');
await lookup.handleComponent(c);
const noteForm = c.modal.toJSON();
assert.equal(noteForm.custom_id, 'look:noted:i:14046');
assert.equal(noteForm.components.length, 1, 'no remove menu without Manage Messages');
c = form('alice', bag, 'look:noted:i:14046', { text: { text: '  Qia restocks\n every 30 min ' } });
await lookup.handleComponent(c);
assert.match(c.replies.at(-1).content, /Your note is added/);
assert.match(field(bag, '📝 Notes'), /^<@alice>: Qia restocks every 30 min · <t:\d+:R>$/);
c = click('alice', bag, 'look:note:i:14046');
await lookup.handleComponent(c);
assert.equal(c.modal.toJSON().components[0].component.value, 'Qia restocks every 30 min', 'your note is prefilled');
assert.match(JSON.stringify(lookup.render(guild, game.resolve('Pattern: Runecloth Bag')).embeds[0].toJSON()), /Qia restocks/, 'the recipe item shares the notes');
assert.doesNotMatch(JSON.stringify(lookup.render(guild, game.resolve('r:20010')).embeds[0].toJSON()), /Qia restocks/);
for (const who of ['bob', 't1', 't2']) await lookup.handleComponent(form(who, bag, 'look:noted:i:14046', { text: { text: `note by ${who}` } }));
['alice', 'bob', 't1', 't2'].forEach((who, i) => {
  notesTable['i:14046'][who].at = Date.now() - (4 - i) * 60_000;
});
const four = answerMessage(lookup.render(guild, game.resolve('i:14046')));
assert.match(field(four, '📝 Notes'), /^<@t2>: note by t2 .*\n<@t1>: .*\n<@bob>: .*\n\+1 more$/, 'newest 3, then how many more');
// Manage Messages can remove other people's notes, not reword them.
c = click('mod', bag, 'look:note:i:14046', { manage: true });
await lookup.handleComponent(c);
assert.deepEqual(c.modal.toJSON().components[1].component.options.map((o) => o.value), ['alice', 'bob', 't1', 't2']);
c = form('mod', bag, 'look:noted:i:14046', { text: { text: '' }, picks: { remove: ['alice', 'bob'] } }, { manage: true });
await lookup.handleComponent(c);
assert.match(c.replies.at(-1).content, /Removed <@alice>'s note\. Removed <@bob>'s note\./);
assert.deepEqual(Object.keys(notesTable['i:14046']), ['t1', 't2']);
c = form('t1', bag, 'look:noted:i:14046', { text: { text: 'note by t1' }, picks: { remove: ['t2'] } });
await lookup.handleComponent(c);
assert.match(c.replies.at(-1).content, /Nothing changed/, 'without Manage Messages a remove pick is ignored');
await lookup.handleComponent(form('t1', bag, 'look:noted:i:14046', { text: { text: '' } }));
c = form('t2', bag, 'look:noted:i:14046', { text: { text: '' } });
await lookup.handleComponent(c);
assert.match(c.replies.at(-1).content, /Your note is deleted/);
assert.equal(notesTable['i:14046'], undefined, 'the last note going deletes the entry');
assert.equal(field(bag, '📝 Notes'), undefined);
console.log('✓ ✏️ notes: add, prefill, shared with the recipe item, newest 3, Manage Messages removes, empty deletes');

// ---------- /mats link-up ----------
// item suggests what /lookup knows, under the item a request is for, then the text as typed.
assert.deepEqual(await complete('req', 'item', 'smelt', mats), [
  { name: 'Thorium Bar · Mining', value: 'Thorium Bar' },
  { name: 'smelt · as typed', value: 'smelt' },
]);
let items = await complete('req', 'item', 'runecloth bag', mats);
assert.deepEqual(items[0], { name: 'Runecloth Bag · Tailoring', value: 'Runecloth Bag' });
assert.ok(!items.some((x) => x.name.endsWith('as typed')), 'an exact name is not offered again as typed');
assert.deepEqual(await complete('req', 'mail_to', 'x', mats), [], 'mail_to still suggests characters');

// An exact name: the game's spelling, the profession, pings for the ✅ crafters, how it's made under the board.
const sorted = (list) => [...list].sort();
let mk = slash('req', { item: 'runecloth BAG', amount: 3 }, matsChannel);
await mats.execute(mk);
const lId = newest(matTable);
const lReq = matTable[lId];
const lCard = find(matsChannel, lId);
const lThread = channels.get(lReq.threadId);
const lBoard = find(lThread, lReq.threadBoardId);
assert.equal(lReq.item, 'Runecloth Bag', "the game's spelling");
assert.equal(lReq.profession, 'Tailoring', 'the profession fills itself in');
assert.match(lCard.content, /^(<@\w+> ){3}you marked that you can make this\. Can you help\?$/);
assert.deepEqual(sorted(lCard.payload.allowedMentions.users), ['alice', 'host', 't1']);
assert.match(mk.replies.at(-1).content, /Pinged the 3 people who marked that they can make it\.\nHow to make 3, from the game data, is under the board\./);
const howMsg = find(lThread, lReq.extraIds[0]);
assert.ok(lThread.messages.list.indexOf(howMsg) > lThread.messages.list.indexOf(lBoard), 'under the board, in the thread');
assert.deepEqual(howMsg.payload.allowedMentions, { parse: [] });
const howText = JSON.stringify(embedOf(howMsg));
for (const bit of ["🛠️ **How it's made**, for 3", '15× [Bolt of Runecloth]', '6× [Rugged Leather]', 'Raw mats in total for 3', '60× Runecloth, 6× Rugged Leather, 3× Rune Thread']) {
  assert.ok(howText.includes(bit), `how it's made shows ${bit}`);
}
assert.ok(!howText.includes('Used in'));
assert.deepEqual(customIds(howMsg), ['look:can:i:14046:3', 'look:note:i:14046:3'], 'the amount is in its ids, and it has no 📦');
assert.deepEqual(embedOf(lBoard).fields.map((f) => f.name), ['Helpers'], 'the board keeps its size');
// Its buttons work like /lookup's and keep it scaled.
c = click('alice', howMsg, 'look:can:i:14046:3');
await lookup.handleComponent(c);
assert.doesNotMatch(field(howMsg, '👥 Who can make it'), /Valeera/);
assert.match(JSON.stringify(embedOf(howMsg)), /60× Runecloth/, 'a click redraws it scaled');
await lookup.handleComponent(click('alice', howMsg, 'look:can:i:14046:3'));
c = click('host', howMsg, 'look:can:i:14046:3');
await lookup.handleComponent(c);
assert.equal(c.modal.toJSON().custom_id, 'look:knew:i:14046:3');
await mats.handleComponent(click('req', lBoard, 'mats:done'));
assert.deepEqual(howMsg.payload.components, [], 'its buttons go when the request closes');
assert.match(embedOf(howMsg).title, /Runecloth Bag/, 'the answer itself stays');
console.log("✓ /mats link-up: item autocomplete, game spelling, profession, ✅ crafter pings, how it's made scaled under the board");

// A raw mat pings the gathering role. Thorium Bar asks the smelters, not the transmuters, unless Alchemy is picked.
const latest = () => [matTable[newest(matTable)], find(matsChannel, newest(matTable))];
mk = slash('req', { item: 'thorium ore', amount: 40 }, matsChannel);
await mats.execute(mk);
let [r, rCard] = latest();
assert.deepEqual([r.item, r.profession, r.extraIds], ['Thorium Ore', 'Mining', undefined], "a raw mat: no how it's made");
assert.match(rCard.content, /^<@&role-Mining> can anyone help/);
assert.match(mk.replies.at(-1).content, /Pinged <@&role-Mining>\./);
await mats.execute(slash('req', { item: 'Thorium Bar', amount: 10 }, matsChannel));
[r, rCard] = latest();
assert.equal(r.profession, 'Mining', 'the usual recipe, not the transmute');
assert.deepEqual(sorted(rCard.payload.allowedMentions.users), ['alice', 'bob']);
await mats.execute(slash('req', { item: 'Thorium Bar', amount: 10, profession: 'Alchemy' }, matsChannel));
[r, rCard] = latest();
assert.equal(r.profession, 'Alchemy', "the requester's pick wins");
assert.deepEqual(rCard.payload.allowedMentions, { users: ['bob'] });
await mats.execute(slash('req', { item: 'Runecloth Bag', amount: 1, ping: false }, matsChannel));
[r, rCard] = latest();
assert.equal(rCard.content, undefined, 'ping: false pings nobody');
assert.ok(r.extraIds.length, "but how it's made is still posted");
await mats.execute(slash('host', { item: 'Runecloth Bag', amount: 1 }, matsChannel));
assert.deepEqual(sorted(latest()[1].payload.allowedMentions.users), ['alice', 't1'], 'the requester is not pinged');
await mats.execute(slash('req', { item: 'Enchant Bracer - Superior Strength', amount: 2 }, matsChannel));
[r, rCard] = latest();
assert.equal(r.profession, 'Enchanting');
assert.equal(rCard.content, undefined, 'no crafters and no Enchanting role: no ping');
assert.match(JSON.stringify(embedOf(find(channels.get(r.threadId), r.extraIds[0]))), /4× \[Large Brilliant Shard\]/);
for (const item of ['Mystery Goo', 'Pattern: Runecloth Bag']) {
  await mats.execute(slash('req', { item, amount: 1 }, matsChannel));
  [r, rCard] = latest();
  assert.deepEqual([r.item, r.profession, r.extraIds, rCard.content], [item, null, undefined, undefined], `${item}: as before`);
}
console.log('✓ /mats link-up: raw mats ping the gathering role, cooldown recipes and picked professions, ping: false, enchants, unknown items');

// ---------- 📦 Request this ----------
c = click('host', bag, 'mats:ask:i:14046');
await mats.handleComponent(c);
const askForm = c.modal.toJSON();
assert.equal(askForm.custom_id, 'mats:asked:i:14046');
assert.equal(askForm.title, 'Request Runecloth Bag');
assert.deepEqual(askForm.components.map((x) => x.component.custom_id), ['amount', 'for', 'offering', 'mailTo']);
c = click('asker', bag, 'mats:ask:r:16153');
await mats.handleComponent(c);
assert.equal(c.modal.toJSON().custom_id, 'mats:asked:i:12359', 'a recipe named apart from its item requests the item');
assert.equal(c.modal.toJSON().components.length, 3, 'no Mail to without 2 characters');
const open = Object.keys(matTable).length;
c = form('host', bag, 'mats:asked:i:14046', { text: { amount: 'lots' } });
await mats.handleComponent(c);
assert.match(c.replies[0].content, /"lots" isn't a whole number/);
c = form('host', bag, 'mats:asked:i:14046', { text: { amount: '2', for: 'my alt', offering: '' }, picks: { mailTo: ["Zul'jin"] } });
await mats.handleComponent(c);
[r, rCard] = latest();
assert.equal(Object.keys(matTable).length, open + 1);
assert.deepEqual([r.item, r.amount, r.forWhat, r.offering, r.mailTo, r.profession], ['Runecloth Bag', 2, 'my alt', null, "Zul'jin", 'Tailoring']);
assert.deepEqual(sorted(rCard.payload.allowedMentions.users), ['alice', 't1']);
assert.ok(r.extraIds.length);
assert.match(c.replies.at(-1).content, /^Posted! Your request's board is in/);
await mats.handleComponent(form('host', bag, 'mats:asked:i:14046', { text: { amount: '1' }, picks: { mailTo: ['Thrall'] } }));
assert.equal(latest()[0].mailTo, null, 'picking the main saves nothing, so the board follows /char main');
c = click('asker', bag, 'mats:ask:i:1');
await mats.handleComponent(c);
assert.match(c.replies[0].content, /out of date/);
console.log('✓ 📦 Request this: form with Mail to for 2+ characters, posts a linked-up /mats request');

// ---------- Icons ----------
const icon = (fileId) => FIXTURE.icons[fileId];
const thumb = (payload) => (payload.embeds[0].toJSON?.() ?? payload.embeds[0]).thumbnail?.url;
const answerFor = (value) => lookup.render(guild, game.resolve(value));
assert.equal(thumb(answerFor('i:14046')), icon(133652), "an item's own icon");
assert.equal(thumb(answerFor('Pattern: Runecloth Bag')), icon(133652), 'a recipe item shows the item it makes');
assert.equal(thumb(answerFor('Smelt Thorium')), icon(133221), 'a recipe shows the item it makes');
assert.equal(thumb(answerFor('r:20010')), icon(136244), "an enchant shows its profession's icon");
assert.equal(thumb(answerFor('Thorium Ore')), icon(134579), 'a mat shows its own');
assert.equal(thumb(answerFor('Test Helm')), undefined, 'no picture, no thumbnail');
assert.equal(thumb(lookup.render(guild, game.resolve('i:14046'), { amount: 3 })), icon(133652), "how it's made has it too");
await mats.execute(slash('req', { item: 'thorium bar', amount: 5 }, matsChannel));
[r, rCard] = latest();
const iconBoard = find(channels.get(r.threadId), r.threadBoardId);
assert.equal(thumb(rCard.payload), icon(133221), 'on the card');
assert.equal(thumb(iconBoard.payload), icon(133221), 'on the board');
assert.equal(thumb(find(channels.get(r.threadId), r.extraIds[0]).payload), icon(133221), "on how it's made");
await mats.handleComponent(click('req', iconBoard, 'mats:pledge'));
await mats.handleComponent(submit('helper', iconBoard, `mats:pledged:${newest(matTable)}`, { amount: '2' }));
assert.equal(thumb(rCard.payload), icon(133221), 'still there after a redraw');
await mats.handleComponent(click('req', iconBoard, 'mats:cancel'));
assert.equal(thumb(matArchive.messages.list.at(-1).payload), icon(133221), 'the archived board keeps it');
await mats.execute(slash('req', { item: 'Enchant Bracer - Superior Strength', amount: 1 }, matsChannel));
assert.equal(thumb(latest()[1].payload), icon(136244), "an enchant request: its profession's icon");
await mats.execute(slash('req', { item: 'Mystery Goo', amount: 1 }, matsChannel));
assert.equal(thumb(latest()[1].payload), undefined, 'an unknown item has none');
console.log("✓ icons: an item's own, what a recipe makes, an enchant's profession, none without one; on /mats cards, boards and archives");

// ---------- Mat icons as the bot's emojis ----------
const emojis = await load('src/emojis.js');
function appEmojis(list, { failOn = null } = {}) {
  const created = [];
  return {
    created,
    manager: {
      async fetch() { return new Collection(list.map((e) => [e.id, e])); },
      async create({ attachment, name }) {
        if (attachment === failOn) throw new Error('Invalid image');
        const e = { id: String(9_000 + list.length), name };
        list.push(e);
        created.push([name, attachment]);
        return e;
      },
      async delete() { throw new Error('the bot never deletes an emoji'); },
    },
  };
}
const fetchImage = async (url) => `picture of ${url}`;
const owned = [{ id: '111', name: 'party' }, ...Array.from({ length: 1998 }, (_, i) => ({ id: `x${i}`, name: `other${i}` }))];
let app = appEmojis(owned);
const warnings = [];
const warn = console.warn;
console.warn = (...args) => warnings.push(args.join(' '));
let loaded = await emojis.loadEmojis({ application: { emojis: app.manager } }, { fetchImage });
await loaded.uploading;
console.warn = warn;
assert.equal(app.created.length, 1, 'stops at the 2,000 limit');
assert.ok(warnings.some((w) => /limit/.test(w)), 'and says so');
// After that (or after a patch), the next start uploads only what's missing, and never deletes anything.
owned.splice(1, 1998);
owned.push({ id: '222', name: 'i132905' }); // Runecloth's was uploaded before
app = appEmojis(owned, { failOn: `picture of ${icon(134133)}` });
loaded = await emojis.loadEmojis({ application: { emojis: app.manager } }, { fetchImage });
await loaded.uploading;
const reagentIconIds = [132903, 132905, 134256, 132912, 134257, 134579, 133220, 133221, 134133, 133228, 132883];
assert.equal(app.created.length, reagentIconIds.length - 3, 'every reagent icon but the one already up, the one up before and the one that failed');
assert.ok(!app.created.some(([name]) => name === 'i132905'));
assert.ok(app.created.every(([name, picture]) => picture === `picture of ${icon(Number(name.slice(1)))}`), "each one is its icon's picture");
assert.ok(!app.created.some(([name]) => ['i133652', 'i134939', 'i136244'].includes(name)), 'only reagent icons');
const emojiFor = (fileId) => owned.find((e) => e.name === `i${fileId}`);
const withEmojis = JSON.stringify(answerFor('i:14046').embeds[0].toJSON());
const boltEmoji = emojiFor(132903);
for (const bit of [
  `<:i132903:${boltEmoji.id}> 5× [Bolt of Runecloth]`,
  `<:i134256:${emojiFor(134256).id}> 2× [Rugged Leather]`,
  `<:i132905:222> 20× Runecloth, <:i134256:${emojiFor(134256).id}> 2× Rugged Leather, <:i132912:${emojiFor(132912).id}> 1× Rune Thread`,
]) {
  assert.ok(withEmojis.includes(bit), `the mat lists show ${bit}`);
}
assert.match(JSON.stringify(answerFor('i:12360').embeds[0].toJSON()), /\\n1× \[Arcane Crystal\]/, 'a failed upload: no emoji, the line stays');
assert.ok(!/<:i\d+:\d+>/.test(JSON.stringify(answerFor('i:14046').embeds[0].toJSON().fields.filter((f) => !/Reagents|Raw mats/.test(f.name)))), 'only the mat lists get emojis');
app = appEmojis(owned);
await (await emojis.loadEmojis({ application: { emojis: app.manager } }, { fetchImage })).uploading;
assert.deepEqual(app.created.map(([name]) => name), ['i134133'], 'the failed one is tried again on the next start');
// Raw mats that don't fit are cut at a whole entry, never in the middle of an emoji.
const longList = fitField(Array.from({ length: 60 }, (_, i) => `<:i132905:123456789012345678${i}> ${i}× Runecloth`), ', ');
assert.ok(longList.length <= 1024);
assert.match(longList, /\d× Runecloth, …and \d+ more$/);
console.log("✓ mat icons: the bot's own emojis, uploaded once each, only reagents, never deleted, stops at the limit, retried after a failure");

console.log('\nAll smoke checks passed.');
process.exit(0);
