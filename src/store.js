// Tiny JSON-file store so boards keep working after the bot restarts.
// Everything lives in data/store.json as { tableName: { id: record } }. It only holds live data:
// finished boards are deleted (their Discord message stays as the record).
// Handlers should read, change and save() with no `await` in between, so two clicks can't overwrite each other.

import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.BOT_DATA_DIR ?? path.join(import.meta.dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'store.json');

function load() {
  let text;
  try {
    text = fs.readFileSync(FILE, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw e;
  }
  try {
    return JSON.parse(text);
  } catch {
    // Refuse to start rather than silently wiping every board.
    throw new Error(`${FILE} is not valid JSON. Fix it or move it aside, then restart the bot.`);
  }
}

const state = load();

/** Returns the live object for a table; mutate it, then call save(). */
export function table(name) {
  state[name] ??= {};
  return state[name];
}

export function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, FILE);
}
