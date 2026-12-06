# Dev scripts

Not part of the bot. Nothing here runs on `npm start`. Run them from the project root.

## Smoke test (fake Discord objects, no network)

Needs an empty store folder, so delete it first:

```sh
rm -rf "$TEMP/mnd-test" && BOT_DATA_DIR="$TEMP/mnd-test" node dev/smoke.mjs
```

`smoke.mjs` (28 checks): cards in the channel and full boards in standalone threads, clicks, 📣 pings, done / cancel /
received / expiry going to the archive channels, no-archive and no-thread fallbacks, deleted threads, migrating
old records (`copyId`), `/char` with characters on runs and mats, `/char recipe`, `/lookup` (search, raw mats,
public/private answers, Forever data only, ✅ I can make this, ✏️ notes) and the `/mats` link-up (item autocomplete,
crafter and gathering-role pings, "how it's made" under the board, 📦 Request this), item icons (the corner picture on
answers, cards, boards and archives) and the mat emojis (uploaded once, never deleted, the 2,000 limit) against a small
made-up crafting file.

## Live checks (read-only, use the bot token from `.env`)

- `node dev/inventory.mjs`: lists every message in #dungeon-runs and #mat-requests: open boards, finished boards,
  ping texts, pinned guides, member messages.
- `node dev/check-boards.mjs`: checks each open board: card without buttons that links its thread, full board
  pinned in the thread, and no "started a thread" notices left in the channels.

## One-time cleanup

- `node dev/declutter.mjs [--apply] [--keep-chat]`: moved the board channels to the card + thread design
  (2026-11-18, run once with `--apply --keep-chat`). Dry run without `--apply`. Stop the bot first. See the comment
  at the top of the file.
