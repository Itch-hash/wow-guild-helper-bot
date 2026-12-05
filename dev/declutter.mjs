// One-time cleanup for the declutter (2026-11-18): moves #dungeon-runs and #mat-requests to the card + thread design.
//   node dev/declutter.mjs           dry run: lists what it would do and changes nothing on Discord. (Loading the
//                                    features renames copyId to threadBoardId in the store, as the bot does on start.)
//   node dev/declutter.mjs --apply   does it
//   add --keep-chat to keep finished boards' threads that members posted in (closed, linked from the archive post)
// Stop the bot first: this rewrites data/store.json. Run `npm run setup:apply` first, so the archive channels exist.
// Run from the project root. Never prints the token.
//
// What it does, per board channel:
//   1. Finished boards still in the channel (oldest first): posts the final board in the archive, then deletes
//      the channel message and its thread.
//   2. Open boards (oldest first): posts each again the new way (card + standalone thread + pinned board), keeping
//      sign-ups, pledges and characters, and adds the people on it to the new thread. Then deletes the old message
//      and its old thread.
//   3. Deletes the bot's leftover texts (old 📣 pings).
//   4. Sets the channel topics from config.mjs.
// Pinned guides, members' messages and system messages are never touched, only listed.

import path from 'node:path';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { BOARD_CHANNELS, GUILD_ID, MATS_TOPIC, RUNS_TOPIC } from '../config.mjs';
import { kind as runKind } from '../src/features/runs.js';
import { kind as matKind } from '../src/features/mats.js';
import { save } from '../src/store.js';
import { addToThread, postBoard } from '../src/util.js';

const APPLY = process.argv.includes('--apply');
const KEEP_CHAT = process.argv.includes('--keep-chat');
process.loadEnvFile(path.join(import.meta.dirname, '..', '.env'));
const TOKEN = process.env.discord_token.trim();

const PLAN = [
  { name: BOARD_CHANNELS.runs, archive: BOARD_CHANNELS.runArchive, kind: runKind, topic: RUNS_TOPIC },
  { name: BOARD_CHANNELS.mats, archive: BOARD_CHANNELS.matArchive, kind: matKind, topic: MATS_TOPIC },
];
const FINISHED = /· (✅|❌|⌛)/;
const GONE = new Set([10003, 10008]);

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
await client.login(TOKEN);
await new Promise((resolve) => (client.isReady() ? resolve() : client.once(Events.ClientReady, resolve)));
const guild = await client.guilds.fetch(GUILD_ID);
await guild.channels.fetch();
const byName = (name) => guild.channels.cache.find((c) => c.isTextBased() && !c.isThread() && c.name === name);
const say = (line) => console.log(line);
const short = (m) => (m.embeds[0]?.title ?? m.content ?? '').replace(/\n/g, ' ').slice(0, 60);
const when = (m) => m.createdAt.toISOString().slice(0, 16).replace('T', ' ');

async function allMessages(channel) {
  const all = [];
  let before;
  for (;;) {
    const page = await channel.messages.fetch({ limit: 100, before, cache: false });
    all.push(...page.values());
    if (page.size < 100) break;
    before = page.lastKey();
  }
  return all.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)); // oldest first
}

/** A board message's old thread (started from the message, so it has the message's id), or null. */
async function oldThreadOf(message) {
  if (!message.hasThread) return null;
  try {
    return await client.channels.fetch(message.id);
  } catch (e) {
    if (GONE.has(e.code)) return null;
    throw e;
  }
}

/** How many messages people (not the bot, not the system) posted in a thread. */
async function memberPosts(thread) {
  if (!thread) return 0;
  const all = await allMessages(thread);
  return all.filter((m) => !m.system && m.author.id !== client.user.id).length;
}

async function remove(message, thread) {
  if (thread) await thread.delete('Declutter: old board thread').catch((e) => !GONE.has(e.code) && say(`    ! could not delete thread ${thread.id}: ${e.message}`));
  await message.delete().catch((e) => !GONE.has(e.code) && say(`    ! could not delete message ${message.id}: ${e.message}`));
}

say(APPLY ? 'APPLYING the declutter cleanup' : 'DRY RUN, nothing will change');
for (const { name, archive: archiveName, kind, topic } of PLAN) {
  const channel = byName(name);
  const archive = byName(archiveName);
  say(`\n#${name}`);
  if (!channel) {
    say('  ! channel not found, skipped');
    continue;
  }
  if (!archive) say(`  ! #${archiveName} doesn't exist yet. Run \`npm run setup:apply\` first.${APPLY ? ' Skipped.' : ''}`);
  if (APPLY && !archive) continue;

  const messages = await allMessages(channel);
  const pinned = new Set((await channel.messages.fetchPins()).items.map((p) => p.message.id));
  const groups = { finished: [], open: [], pings: [], keep: [] };
  for (const m of messages) {
    const bot = m.author.id === client.user.id;
    if (pinned.has(m.id)) groups.keep.push([m, 'pinned']);
    else if (m.system) groups.keep.push([m, `system message (type ${m.type})`]);
    else if (!bot) groups.keep.push([m, `member message by ${m.author.username}`]);
    else if (kind.records[m.id]) groups.open.push(m);
    else if (FINISHED.test(m.embeds[0]?.title ?? '')) groups.finished.push(m);
    else if (m.embeds.length) groups.keep.push([m, 'bot embed that is neither an open nor a finished board']);
    else groups.pings.push(m);
  }

  say(`  Finished boards to archive in #${archiveName}, then delete with their threads: ${groups.finished.length}`);
  for (const m of groups.finished) {
    const thread = await oldThreadOf(m);
    const chat = await memberPosts(thread);
    // --keep-chat: a thread members posted in stays (closed), linked from the archive post, instead of being deleted.
    const keep = KEEP_CHAT && thread && chat > 0;
    say(`    ${when(m)} ${short(m)}  (thread: ${thread ? `${chat} message(s) by members${keep ? ', kept' : ''}` : 'none'})`);
    if (!APPLY) continue;
    const posted = `🗓️ Posted <t:${Math.floor(m.createdTimestamp / 1000)}:f>`;
    await archive.send({ content: keep ? `${posted} · 💬 Thread: <#${thread.id}>` : posted, embeds: m.embeds, allowedMentions: { parse: [] } });
    if (keep && !(thread.locked && thread.archived)) await thread.edit({ locked: true, archived: true });
    await remove(m, keep ? null : thread);
  }

  say(`  Open boards to post again as card + thread, then delete with their old threads: ${groups.open.length}`);
  for (const m of groups.open) {
    const record = kind.records[m.id];
    const thread = await oldThreadOf(m);
    const chat = await memberPosts(thread);
    say(`    ${when(m)} ${short(m)}  (old thread: ${thread ? `${chat} message(s) by members` : 'none'}; people: ${kind.people(record).length})`);
    if (!APPLY) continue;
    const card = await postBoard(client, channel, kind, record);
    kind.records[card.id] = record;
    delete kind.records[m.id];
    save();
    for (const userId of kind.people(record)) await addToThread(client, record.threadId, userId);
    say(`      → card ${card.id}, thread ${record.threadId}${record.threadBoardId ? '' : ' (no thread board!)'}`);
    await remove(m, thread);
  }

  say(`  Leftover bot texts to delete: ${groups.pings.length}`);
  for (const m of groups.pings) {
    say(`    ${when(m)} ${short(m)}`);
    if (APPLY) await remove(m, null);
  }

  say(`  Left alone: ${groups.keep.length}`);
  for (const [m, why] of groups.keep) say(`    ${when(m)} ${why}: ${short(m)}`);

  if (channel.topic === topic) say('  Topic already up to date');
  else {
    say(`  Topic: "${channel.topic ?? ''}"\n      → "${topic}"`);
    if (APPLY) await channel.setTopic(topic);
  }
}

say(APPLY ? '\nDone.' : '\nDry run finished. Stop the bot, then run with --apply.');
await client.destroy();
process.exit(0);
