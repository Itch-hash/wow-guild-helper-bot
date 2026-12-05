// Keeps a second copy of the bot from starting on the same computer. Two copies both get every click:
// one answers, the other logs "Unknown interaction", and each saves store.json from its own memory.
// The lock is a named pipe (Windows) or an abstract socket (Linux). The OS frees it when the process
// ends, even if it's killed or the PC crashes, so there's never a stale lock to clean up.

import net from 'node:net';

const startedAt = Date.now();

const addressOf = (name) => (process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : `\0${name}`);

/**
 * Takes the lock called `name`. Resolves to null once this process holds it, or, when another
 * copy holds it, to what that copy says about itself: { pid, since } (empty if it doesn't answer).
 */
export async function claimLock(name) {
  const address = addressOf(name);
  const candidate = net.createServer((socket) => socket.end(JSON.stringify({ pid: process.pid, since: startedAt })));
  try {
    await new Promise((resolve, reject) => {
      candidate.once('error', reject);
      candidate.listen(address, resolve);
    });
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    return (await askHolder(address)) ?? {};
  }
  candidate.unref(); // The lock alone never keeps the process running.
  return null;
}

function askHolder(address) {
  return new Promise((resolve) => {
    let text = '';
    const socket = net.connect(address);
    socket.setEncoding('utf8');
    socket.setTimeout(2000, () => socket.destroy());
    socket.on('data', (chunk) => (text += chunk));
    socket.on('close', () => {
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(null);
      }
    });
    socket.on('error', () => {});
  });
}
