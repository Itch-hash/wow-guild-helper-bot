import { ChannelType, MessageFlags, MessageType, PermissionFlagsBits, ThreadAutoArchiveDuration } from 'discord.js';
import { save } from './store.js';

export const COLORS = {
  open: 0x3b82f6,
  full: 0x22c55e,
  closed: 0x6b7280,
  cancelled: 0xef4444,
  expired: 0x6b7280,
};

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** Marks a board as recently used, for the "no activity for N days" expiry. Call before save(). */
export const touch = (record) => {
  record.updatedAt = Date.now();
};

/** A text channel of the server by name, or null. */
const textChannel = (guild, name) =>
  (name && guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name.toLowerCase() === name.toLowerCase())) ||
  null;

/** The channel a board should go to: the configured one if it exists, else where the command was used. */
export async function boardChannel(interaction, name) {
  return (
    textChannel(interaction.guild, name) ?? interaction.channel ?? (await interaction.client.channels.fetch(interaction.channelId))
  );
}

export function roleByName(guild, name) {
  return guild.roles.cache.find((r) => r.name.toLowerCase() === name.toLowerCase()) ?? null;
}

/** The owner of a board, or anyone allowed to manage messages, can use its owner buttons. */
export function canManage(interaction, ownerId) {
  return interaction.user.id === ownerId || interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) === true;
}

/** A message only the person who clicked or typed can see. Works whatever state the interaction is in. */
export function ephemeral(interaction, content) {
  const allowedMentions = { parse: [] };
  if (interaction.deferred && !interaction.replied) return interaction.editReply({ content, allowedMentions });
  const payload = { content, flags: MessageFlags.Ephemeral, allowedMentions };
  return interaction.replied ? interaction.followUp(payload) : interaction.reply(payload);
}

// Discord's "it no longer exists" errors: Unknown Channel, Unknown Message.
const CHANNEL_GONE = 10003;
const MESSAGE_GONE = 10008;
const GONE = new Set([CHANNEL_GONE, MESSAGE_GONE]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Boards: a card in the channel, the full board in its thread ----------
// Every board has:
//   - a short card in its channel (#dungeon-runs or #mat-requests), with no buttons. Its id is the record's key.
//   - its own thread, made on its own (not from the card), with the full board pinned at the top
//     (record.threadBoardId). Every button is there, and so is the chat.
//   - optionally, more bot messages with buttons in the thread under the board (record.extraIds), like the
//     "how it's made" answer under a mat request. They lose their buttons when the board finishes.
// When the thread can't be made (or someone deletes it), the channel message is the full board instead.
// A finished board goes to the archive channel, and its card and pings leave the channel.
//
// Features describe their boards with a `kind`:
//   label        'run' or 'mat request', for logs
//   records      the store table, keyed by channel message id
//   view         { board(record), card(record) }: message payloads drawn from the record
//   archive      the archive channel's name
//   threadName(record), people(record): the thread's name, and who belongs in it

/** What the channel shows: the card while the board is open and has its thread board, else the full board. */
const channelView = (kind, record) =>
  record.threadBoardId && record.status === 'open' ? kind.view.card(record) : kind.view.board(record);

/**
 * Makes a board's thread on its own, then deletes the "started a thread" notice Discord puts in the channel,
 * so the channel only holds cards. Returns the thread's id, or null if it couldn't be made.
 */
export async function startBoardThread(channel, name) {
  if (channel.type !== ChannelType.GuildText) return null;
  let thread;
  try {
    thread = await channel.threads.create({
      name: name.slice(0, 100),
      type: ChannelType.PublicThread,
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    });
  } catch (e) {
    console.warn(`Could not make a thread in #${channel.name}: ${e.message}`);
    return null;
  }
  await deleteThreadNotice(channel, thread).catch((e) => console.warn(`Could not delete the new-thread notice: ${e.message}`));
  return thread.id;
}

async function deleteThreadNotice(channel, thread) {
  // The bot gets no message events, so it looks for the notice among the channel's latest messages.
  for (let attempt = 0; attempt < 3; attempt++) {
    const recent = await channel.messages.fetch({ limit: 10, cache: false });
    const notice = recent.find(
      (m) =>
        m.type === MessageType.ThreadCreated &&
        (m.reference?.channelId === thread.id || (m.author.id === channel.client.user.id && m.content === thread.name)),
    );
    if (notice) return notice.delete();
    await sleep(500);
  }
  console.warn(`Could not find the new-thread notice for thread ${thread.id} in #${channel.name}.`);
}

/** Posts the full board in its thread and pins it. Returns its message id, or null if it couldn't be posted. */
export async function postThreadBoard(client, threadId, payload) {
  const thread = await openThread(client, threadId);
  if (!thread) return null;
  try {
    const message = await thread.send({ ...payload, allowedMentions: { parse: [] } });
    await message.pin().catch((e) => console.warn(`Could not pin the board in thread ${threadId}: ${e.message}`));
    return message.id;
  } catch (e) {
    console.warn(`Could not post the board in thread ${threadId}: ${e.message}`);
    return null;
  }
}

/**
 * Posts a new board: its thread, the full board pinned in it, then the card in the channel (with `content`,
 * e.g. role pings). Fills in the record's channelId, threadId and threadBoardId. Without a thread, the channel
 * gets the full board. Returns the channel message; the caller stores the record under its id.
 */
export async function postBoard(client, channel, kind, record, { content, allowedMentions } = {}) {
  record.channelId = channel.id;
  record.threadId = await startBoardThread(channel, kind.threadName(record));
  record.threadBoardId = record.threadId ? await postThreadBoard(client, record.threadId, kind.view.board(record)) : null;
  record.pingIds = [];
  return channel.send({ content, ...channelView(kind, record), allowedMentions: allowedMentions ?? { parse: [] } });
}

/**
 * Posts a message under a board in its thread (never pinging anyone) and remembers it in record.extraIds, so
 * finishBoard takes its buttons off. Returns its id, or null without a thread or if posting failed. The caller saves.
 */
export async function postThreadExtra(client, record, payload) {
  const thread = await openThread(client, record.threadId);
  if (!thread) return null;
  try {
    const message = await thread.send({ ...payload, allowedMentions: { parse: [] } });
    (record.extraIds ??= []).push(message.id);
    return message.id;
  } catch (e) {
    console.warn(`Could not post in thread ${record.threadId}: ${e.message}`);
    return null;
  }
}

/** The board a clicked message belongs to: the channel message itself, or the full board in a thread. Returns the board's id. */
export const boardIdOf = (records, messageId) =>
  records[messageId]
    ? messageId
    : (Object.keys(records).find((id) => records[id].threadBoardId === messageId) ?? messageId);

/**
 * Edits a message. Returns Discord's error code when it (or its channel) no longer exists, else null.
 * A thread is unarchived first (threads archive after a week without messages).
 */
async function editMessage(client, channelId, messageId, payload) {
  try {
    const channel = await client.channels.fetch(channelId);
    if (channel.isThread() && channel.archived) await channel.setArchived(false);
    await channel.messages.edit(messageId, payload);
    return null;
  } catch (e) {
    if (GONE.has(e.code)) return e.code;
    console.warn(`Could not update board message ${messageId}: ${e.message}`);
    return null;
  }
}

/**
 * The thread board was deleted on Discord (or its whole thread): the channel goes back to the full board,
 * so the board stays usable.
 */
async function loseThreadBoard(client, kind, record, boardId, code) {
  record.threadBoardId = null;
  if (code === CHANNEL_GONE) record.threadId = null;
  save();
  console.log(`The thread board of ${kind.label} ${boardId} was deleted, so its channel message is the full board again.`);
  await editMessage(client, record.channelId, boardId, channelView(kind, record));
}

/**
 * Redraws a board's two messages from the record (the card and the thread board), except `skip`:
 * the message a click already updated through the interaction.
 */
export async function redrawBoard(client, kind, record, boardId, skip = null) {
  if (record.threadBoardId && record.threadBoardId !== skip) {
    const gone = await editMessage(client, record.threadId, record.threadBoardId, kind.view.board(record));
    if (gone && record.threadBoardId) return loseThreadBoard(client, kind, record, boardId, gone);
  }
  if (boardId !== skip) await editMessage(client, record.channelId, boardId, channelView(kind, record));
}

/** Shows a board's new state on the message that was clicked, then on its other message. */
export async function showBoard(interaction, kind, record, boardId) {
  const clicked = interaction.message.id;
  await interaction.update(clicked === boardId ? channelView(kind, record) : kind.view.board(record));
  await redrawBoard(interaction.client, kind, record, boardId, clicked);
}

/** Redraws the open boards `involves(record)` picks, e.g. after someone changed their characters. */
export async function redrawBoards(client, kind, involves) {
  for (const [boardId, record] of Object.entries(kind.records)) {
    if (record.status === 'open' && involves(record)) await redrawBoard(client, kind, record, boardId);
  }
}

/**
 * The end of a board (done, cancelled, received or expired). Call it after deleting the record, with its final status set.
 *   1. the thread board shows the final state (skip: the message a click already updated), and the other bot
 *      messages in the thread (record.extraIds) lose their buttons: a click there would reopen the closed thread
 *   2. `notice` ({ content, userIds }) is posted in the thread
 *   3. the final board is posted in the archive channel, with a link to the thread
 *   4. the card and its pings are deleted from the channel. With no archive channel, the card becomes the final board.
 *   5. the thread is locked and archived. It stays readable from the archive link.
 */
export async function finishBoard(client, kind, record, boardId, { notice, skip = null }) {
  const final = kind.view.board(record);
  if (record.threadBoardId && record.threadBoardId !== skip) await editMessage(client, record.threadId, record.threadBoardId, final);
  if (record.threadId) for (const extraId of record.extraIds ?? []) await editMessage(client, record.threadId, extraId, { components: [] });
  if (notice?.content) await postInThread(client, record.threadId, notice.content, notice.userIds);

  const channel = await client.channels.fetch(record.channelId).catch(() => null);
  if (channel) {
    const link = record.threadId ? `💬 Thread: <#${record.threadId}>` : '';
    const archived = await postToArchive(channel, kind.archive, { content: link || undefined, embeds: final.embeds });
    const leftovers = [...(record.pingIds ?? [])];
    if (archived) leftovers.push(boardId);
    else if (boardId !== skip) await editMessage(client, record.channelId, boardId, { ...final, content: link });
    await deleteMessages(channel, leftovers);
  }
  await closeThread(client, record.threadId);
}

/** Posts in the archive channel. Returns false if there's no such channel or posting failed. */
async function postToArchive(channel, name, payload) {
  const archive = textChannel(channel.guild, name);
  if (!archive) return false;
  try {
    await archive.send({ ...payload, allowedMentions: { parse: [] } });
    return true;
  } catch (e) {
    console.warn(`Could not post in #${name}: ${e.message}`);
    return false;
  }
}

async function deleteMessages(channel, ids) {
  for (const id of ids) {
    await channel.messages.delete(id).catch((e) => {
      if (!GONE.has(e.code)) console.warn(`Could not delete message ${id} in #${channel.name}: ${e.message}`);
    });
  }
}

/**
 * Joins lines (or a list's entries, with `separator`) for an embed field, dropping the last ones if they'd go over
 * Discord's 1024-character limit. Whole entries only, so an emoji or a link is never cut in half.
 */
export function fitField(lines, separator = '\n') {
  const all = lines.join(separator);
  if (all.length <= 1024) return all;
  const kept = [];
  for (const line of lines) {
    const more = `…and ${lines.length - kept.length - 1} more`;
    if ([...kept, line, more].join(separator).length > 1024) break;
    kept.push(line);
  }
  return [...kept, `…and ${lines.length - kept.length} more`].join(separator);
}

// ---------- Threads ----------

async function openThread(client, threadId) {
  if (!threadId) return null;
  try {
    const thread = await client.channels.fetch(threadId);
    if (thread?.archived) await thread.setArchived(false);
    return thread;
  } catch (e) {
    console.warn(`Board thread ${threadId} is unavailable: ${e.message}`);
    return null;
  }
}

/**
 * A click on a board in an archived thread (threads archive after a week without messages) unarchives it
 * first, so the click's reply can edit the message. Runs before the feature reads its record.
 */
export async function reopenClickedThread(interaction) {
  const { client, channelId } = interaction;
  const channel = interaction.channel ?? (await client.channels.fetch(channelId).catch(() => null));
  if (!channel?.isThread() || !channel.archived) return;
  await channel.setArchived(false).catch((e) => console.warn(`Could not unarchive thread ${channelId}: ${e.message}`));
}

/** Posts in a board's thread. Thread problems are logged, never shown to the person who clicked. */
export async function postInThread(client, threadId, content, userIds = []) {
  const thread = await openThread(client, threadId);
  if (!thread) return;
  try {
    await thread.send({ content, allowedMentions: { users: [...new Set(userIds)] } });
  } catch (e) {
    console.warn(`Could not post in thread ${threadId}: ${e.message}`);
  }
}

/** Adds someone to a board's thread so they get its notifications. */
export async function addToThread(client, threadId, userId) {
  const thread = await openThread(client, threadId);
  if (!thread) return;
  try {
    await thread.members.add(userId);
  } catch (e) {
    console.warn(`Could not add ${userId} to thread ${threadId}: ${e.message}`);
  }
}

export async function renameThread(client, threadId, name) {
  const thread = await openThread(client, threadId);
  if (!thread) return;
  try {
    await thread.setName(name.slice(0, 100));
  } catch (e) {
    // Discord allows only 2 renames per 10 minutes; the board itself always shows the right time.
    console.warn(`Could not rename thread ${threadId}: ${e.message}`);
  }
}

/** Locks and archives a board's thread: nobody but moderators can post in it or reopen it. */
export async function closeThread(client, threadId) {
  const thread = await openThread(client, threadId);
  if (!thread) return;
  try {
    await thread.edit({ locked: true, archived: true });
  } catch (e) {
    console.warn(`Could not close thread ${threadId}: ${e.message}`);
  }
}

// ---------- Startup and hourly upkeep ----------

/** Boards saved before 2026-11-19 call their thread board `copyId`. Call once when a feature loads its table. */
export function migrateRecords(records) {
  let changed = false;
  for (const record of Object.values(records)) {
    if (!('copyId' in record)) continue;
    record.threadBoardId ??= record.copyId;
    delete record.copyId;
    changed = true;
  }
  if (changed) save();
}

/**
 * Removes board records that aren't active: finished ones left from before they were deleted on close,
 * and boards whose channel message someone deleted on Discord. Anything it can't check is kept.
 */
export async function pruneBoards(client, kind) {
  const { records } = kind;
  let removed = 0;
  for (const [messageId, record] of Object.entries(records)) {
    if (record.status === 'open' && (await lookUp(client, record.channelId, messageId)) !== 'gone') continue;
    delete records[messageId];
    removed++;
  }
  if (removed) {
    save();
    console.log(`Removed ${removed} finished or deleted ${kind.label} board(s) from the store.`);
  }
}

/** Open boards whose thread board was deleted on Discord get the full board back in their channel. */
async function rescueBoards(client, kind) {
  for (const [boardId, record] of Object.entries(kind.records)) {
    if (record.status !== 'open' || !record.threadBoardId) continue;
    const found = await lookUp(client, record.threadId, record.threadBoardId);
    // Re-read after the await: the board may have been closed or changed in the meantime.
    if (found !== 'gone' || kind.records[boardId] !== record || !record.threadBoardId) continue;
    const threadGone = (await lookUp(client, record.threadId)) === 'gone';
    await loseThreadBoard(client, kind, record, boardId, threadGone ? CHANNEL_GONE : MESSAGE_GONE);
  }
}

/**
 * Expires open boards nobody closed in time. It works from dates, not timers: every check compares the dates
 * saved in the store with the current time, so time the bot spent switched off counts too, and anything that
 * went overdue meanwhile is closed on the next start.
 * Before closing a board that expires from inactivity, it asks Discord when the last message in the board's
 * thread was posted, so chat in the thread (even while the bot was off) keeps it open.
 *   expiresAt(record)  when the board expires, from record.updatedAt / createdAt / its own dates
 *   idle(record)       whether it expires from inactivity (so thread messages count as activity)
 *   notice(record)     { content, userIds } posted in the thread before it closes
 * Like a normal close, an expired record is deleted first (so no click can bring it back), then the board
 * is finished with finishBoard.
 */
export async function expireBoards(client, kind, { expiresAt, idle, notice }) {
  const { records } = kind;
  const due = Object.entries(records).filter(([, record]) => record.status === 'open' && Date.now() >= expiresAt(record));
  for (const [messageId, record] of due) {
    const chattedAt = idle(record) ? await lastThreadMessageAt(client, record.threadId) : null;
    // Re-read after the await: the board may have been closed or used in the meantime.
    if (records[messageId] !== record || record.status !== 'open') continue;
    const extended = chattedAt !== null && chattedAt > (record.updatedAt ?? record.createdAt);
    if (extended) record.updatedAt = chattedAt;

    if (Date.now() < expiresAt(record)) {
      if (extended) {
        save();
        await redrawBoard(client, kind, record, messageId); // refresh its countdown
      }
      continue;
    }
    record.status = 'expired';
    delete records[messageId];
    save();
    console.log(`${new Date().toLocaleString()} Expired ${kind.label} board ${messageId}: nobody closed it in time.`);
    await finishBoard(client, kind, record, messageId, { notice: notice(record) });
  }
}

/** Startup cleanup, then upkeep: right away (catching up on any downtime), then every hour. */
export async function tidyBoards(client, kind, expiry) {
  await pruneBoards(client, kind);
  const upkeep = async () => {
    await rescueBoards(client, kind).catch((e) => console.error(`Checking ${kind.label} thread boards failed:`, e));
    await expireBoards(client, kind, expiry).catch((e) => console.error(`Expiring ${kind.label} boards failed:`, e));
  };
  await upkeep();
  setInterval(upkeep, HOUR).unref();
}

/**
 * When someone last posted in a thread, or null if unknown. The bot's own posts (the board, its pin notice,
 * updates) and system messages don't count: they only follow a click, which already counted.
 */
async function lastThreadMessageAt(client, threadId) {
  if (!threadId) return null;
  try {
    const thread = await client.channels.fetch(threadId);
    // Newest first. The bot doesn't receive message events, so it asks Discord.
    const recent = await thread.messages.fetch({ limit: 50, cache: false });
    return recent.find((m) => !m.system && m.author.id !== client.user.id)?.createdTimestamp ?? null;
  } catch (e) {
    if (!GONE.has(e.code)) console.warn(`Could not read thread ${threadId}: ${e.message}`);
    return null;
  }
}

/** Whether a channel (or a message in it) still exists: 'ok', 'gone', or null when Discord couldn't be asked. */
async function lookUp(client, channelId, messageId = null) {
  if (!channelId) return 'gone';
  try {
    const channel = await client.channels.fetch(channelId);
    if (messageId) await channel.messages.fetch(messageId);
    return 'ok';
  } catch (e) {
    if (GONE.has(e.code)) return 'gone';
    console.warn(`Could not check ${messageId ?? channelId}, keeping it: ${e.message}`);
    return null;
  }
}

export const mention = (id) => `<@${id}>`;
