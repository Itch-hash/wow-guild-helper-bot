// Read-only live check of every open board: its card in the channel (no buttons) and its full board pinned in its
// thread (with buttons), plus any "started a thread" notices left in the board channels. Never prints the token.
// Run from the project root: node dev/check-boards.mjs
import fs from 'node:fs';
process.loadEnvFile('.env');
const token = process.env.discord_token.trim();
const api = async (p) => {
  const r = await fetch(`https://discord.com/api/v10${p}`, { headers: { Authorization: `Bot ${token}` } });
  return r.ok ? r.json() : { error: r.status };
};
const store = JSON.parse(fs.readFileSync('data/store.json', 'utf8'));
const buttons = (m) => (m.components ?? []).flatMap((r) => r.components.map((c) => c.custom_id));
const channelIds = new Set();
for (const t of ['runs', 'mats']) {
  for (const [cardId, r] of Object.entries(store[t] ?? {})) {
    channelIds.add(r.channelId);
    const card = await api(`/channels/${r.channelId}/messages/${cardId}`);
    const board = r.threadBoardId ? await api(`/channels/${r.threadId}/messages/${r.threadBoardId}`) : null;
    const pins = r.threadBoardId ? await api(`/channels/${r.threadId}/messages/pins`) : null;
    const problems = [];
    if (card.error) problems.push(`card missing (${card.error})`);
    if (!r.threadBoardId) problems.push(card.error || buttons(card).length ? 'no thread board (fallback)' : 'no thread board and no buttons on the channel message');
    else {
      if (board.error) problems.push(`thread board missing (${board.error})`);
      else if (!buttons(board).length) problems.push('thread board has no buttons');
      if (!pins?.items?.some((p) => p.message.id === r.threadBoardId)) problems.push('thread board not pinned');
      if (!card.error && buttons(card).length) problems.push('card has buttons (old-style board)');
      if (!card.error && !board.error && card.embeds?.[0]?.title !== board.embeds?.[0]?.title) problems.push('card and board titles differ');
      if (!card.error && !card.embeds?.[0]?.description?.includes(`<#${r.threadId}>`)) problems.push("card doesn't link the thread");
    }
    console.log(`${t} ${cardId} "${card.embeds?.[0]?.title ?? '?'}" pings=${r.pingIds?.length ?? 0} ${problems.length ? '✗ ' + problems.join('; ') : '✓'}`);
  }
}
for (const id of channelIds) {
  const recent = await api(`/channels/${id}/messages?limit=50`);
  const notices = Array.isArray(recent) ? recent.filter((m) => m.type === 18) : [];
  console.log(`channel ${id}: ${notices.length ? `✗ ${notices.length} "started a thread" notice(s) left` : '✓ no "started a thread" notices'}`);
}
