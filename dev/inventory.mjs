// Read-only: lists every message in the board channels and classifies it. Never prints the token.
import fs from 'node:fs';
process.loadEnvFile('.env');
const token = process.env.discord_token.trim();
const { GUILD_ID, BOARD_CHANNELS } = await import('file:///F:/Hesham%20barmaga/Miners-n-diggers-bot/config.mjs');
const api = async (p) => {
  const r = await fetch(`https://discord.com/api/v10${p}`, { headers: { Authorization: `Bot ${token}` } });
  if (!r.ok) throw new Error(`${p} -> ${r.status}`);
  return r.json();
};
const store = JSON.parse(fs.readFileSync('data/store.json', 'utf8'));
const open = new Set([...Object.keys(store.runs), ...Object.keys(store.mats)]);
const me = (await api('/users/@me')).id;
const channels = await api(`/guilds/${GUILD_ID}/channels`);
for (const name of Object.values(BOARD_CHANNELS)) {
  const ch = channels.find((c) => c.name === name);
  let all = [], before = '';
  for (;;) {
    const page = await api(`/channels/${ch.id}/messages?limit=100${before}`);
    all.push(...page);
    if (page.length < 100) break;
    before = `&before=${page.at(-1).id}`;
  }
  const pins = new Set((await api(`/channels/${ch.id}/messages/pins`)).items.map((p) => p.message.id));
  const kinds = {};
  const add = (k, m) => (kinds[k] ??= []).push(m);
  for (const m of all.reverse()) {
    const bot = m.author.id === me;
    const title = m.embeds?.[0]?.title ?? '';
    if (pins.has(m.id)) add('pinned guide/other pinned', m);
    else if (m.type !== 0 && m.type !== 19) add(`system type ${m.type}`, m);
    else if (bot && open.has(m.id)) add('open board', m);
    else if (bot && /· (✅|❌|⌛)/.test(title)) add('finished board', m);
    else if (bot && m.embeds?.length) add('other bot embed', m);
    else if (bot) add('bot text (pings etc.)', m);
    else add('member message', m);
  }
  console.log(`\n#${name} (${all.length} messages)`);
  for (const [k, list] of Object.entries(kinds)) {
    console.log(`  ${k}: ${list.length}`);
    for (const m of list) {
      const t = (m.embeds?.[0]?.title ?? m.content ?? '').replace(/\n/g, ' ').slice(0, 70);
      console.log(`    ${m.id} ${m.timestamp.slice(0, 16)} thread=${m.thread ? (m.thread.thread_metadata?.locked ? 'locked' : 'open') : '-'} ${t}`);
    }
  }
}
