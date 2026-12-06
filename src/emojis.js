// Small item icons in /lookup's mat lists (🧪 Reagents, 📦 Raw mats in total). Discord only shows a picture inside
// text as a custom emoji, so the bot owns one emoji per reagent icon: application emojis, up to 2,000, which are in no
// server's emoji list and use none of its slots. Each is named after the icon's game file id (i133221).
//
// On start-up the bot loads its emojis, then uploads the missing ones in the background (after a patch: only the new
// icons). An answer shows an icon once its emoji exists. The bot never deletes an emoji, and it warns in the log near
// the limit (the user's decisions, 2026-12-06).

import * as game from './gamedata.js';

const LIMIT = 2000;
const WARN_AT = 1900;
const shown = new Map(); // icon file id -> "<:i133221:emoji id>"
const nameFor = (fileId) => `i${fileId}`;
const log = (...args) => console.log(new Date().toLocaleString(), ...args);

/** The emoji for an item's icon followed by a space, or '' when it has none (yet). */
export function emojiOf(itemId) {
  const emoji = shown.get(String(game.itemIcon(itemId)));
  return emoji ? `${emoji} ` : '';
}

/** Downloads an icon's picture. Throws when it isn't there. */
async function download(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'miners-n-diggers-bot' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error(`${res.status} ${res.statusText}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Loads the bot's emojis, then starts uploading the missing reagent icons and returns without waiting for them.
 * Returns that upload's promise in `uploading`, for the smoke test. `fetchImage` is swapped out by the smoke test.
 */
export async function loadEmojis(client, { fetchImage = download } = {}) {
  if (!game.ready) return { uploading: Promise.resolve() };
  const manager = client.application.emojis;
  const own = await manager.fetch();
  for (const e of own.values()) {
    const fileId = /^i(\d+)$/.exec(e.name)?.[1];
    if (fileId) shown.set(fileId, `<:${e.name}:${e.id}>`);
  }
  const missing = game.reagentIcons().filter(([fileId]) => !shown.has(String(fileId)));
  if (!missing.length) return { uploading: Promise.resolve() };
  log(`Uploading ${missing.length} item icon${missing.length === 1 ? '' : 's'} as the bot's emojis, in the background. Answers show each icon once it's up.`);
  return { uploading: upload(manager, missing, own.size, fetchImage).catch((e) => console.error('Uploading the item icons failed:', e)) };
}

async function upload(manager, missing, count, fetchImage) {
  let made = 0;
  const failed = [];
  for (const [fileId, url] of missing) {
    if (count >= LIMIT) {
      console.warn(`The bot has ${LIMIT} emojis, Discord's limit, so ${missing.length - made - failed.length} item icons are left out.`);
      break;
    }
    try {
      const emoji = await manager.create({ attachment: await fetchImage(url), name: nameFor(fileId) });
      shown.set(String(fileId), `<:${emoji.name}:${emoji.id}>`);
      count++;
      made++;
      if (made % 100 === 0) log(`Uploaded ${made} of ${missing.length} item icons.`);
    } catch (e) {
      failed.push(`${url.split('/').pop()} (${e.message})`);
    }
  }
  log(`Uploaded ${made} item icon${made === 1 ? '' : 's'} as the bot's emojis.${failed.length ? ` ${failed.length} failed: ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? '…' : ''}. They're tried again on the next start.` : ''}`);
  if (count >= WARN_AT) console.warn(`The bot has ${count} of its ${LIMIT} emojis. Old item icons could be deleted in the Developer Portal (Emojis).`);
}
