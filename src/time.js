// Turns what people type into an exact moment.
//  1. A Discord timestamp, e.g. from typing @time on desktop: <t:1763755200:F>. Exact, no guessing.
//  2. Plain text read in the person's timezone (set with /timezone, else the bot's):
//     "sat 20:00", "tomorrow 8pm", "21/11 19:30", "2026-11-21 20:00", "in 45m", "now".
// Returns a Date, or null if the text can't be read, in which case boards show the text as typed.
// Nothing here depends on the timezone of the machine the bot runs on, except the default zone.

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const FILLER = new Set(['at', 'on', 'this', 'st', 'server', 'time', '@']);
const DISCORD_TIMESTAMP = /<t:(-?\d{1,13})(?::[a-zA-Z])?>/;

/** The bot's timezone: TZ from .env, else the machine's. */
export const defaultZone = () => process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;

export function isValidZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const partsFormatters = new Map();
/** Wall-clock reading of an instant in a timezone. mo is 1-12, wd is 0 (Sunday) to 6. */
function wallClock(ms, tz) {
  let f = partsFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      weekday: 'long',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    partsFormatters.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, wd: WEEKDAYS.indexOf(p.weekday.toLowerCase()) };
}

/** How far a timezone is ahead of UTC at a given instant, in ms. */
function offsetAt(ms, tz) {
  const w = wallClock(ms, tz);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

/** The instant when a timezone's clock shows this date and time. */
function zonedToInstant({ y, mo, d }, h, mi, tz) {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  let ms = asUtc - offsetAt(asUtc, tz);
  const corrected = asUtc - offsetAt(ms, tz); // second pass handles days when clocks change
  if (corrected !== ms) ms = corrected;
  return ms;
}

// Calendar dates as { y, mo, d }; arithmetic goes through UTC so it never touches local time.
const dateOf = (w) => ({ y: w.y, mo: w.mo, d: w.d });
function addDays({ y, mo, d }, n) {
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
const dayNumber = ({ y, mo, d }) => Date.UTC(y, mo - 1, d);
function realDate(y, mo, d) {
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { y, mo, d } : null;
}

export function parseWhen(input, { now = new Date(), tz = defaultZone() } = {}) {
  const stamp = input.match(DISCORD_TIMESTAMP);
  if (stamp) return new Date(Number(stamp[1]) * 1000);

  const s = input.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!s) return null;
  if (s === 'now') return new Date(now);

  const rel = s.match(/^in (?:(\d+) ?(?:h|hr|hrs|hour|hours))? ?(?:(\d+) ?(?:m|min|mins|minute|minutes))?$/);
  if (rel && (rel[1] || rel[2])) {
    return new Date(now.getTime() + ((Number(rel[1]) || 0) * 60 + (Number(rel[2]) || 0)) * 60_000);
  }

  const current = wallClock(now.getTime(), tz);
  const today = dateOf(current);
  let day = null;
  let weekday = false;
  let explicitDate = false;
  let hour = null;
  let minute = 0;
  let meridiem = null;

  for (const tok of s.split(' ')) {
    let m;
    if (FILLER.has(tok)) continue;
    if (tok === 'today' || tok === 'tonight') {
      day = today;
      explicitDate = true;
    } else if (tok === 'tomorrow' || tok === 'tmrw' || tok === 'tmr') {
      day = addDays(today, 1);
      explicitDate = true;
    } else if (tok.length >= 3 && WEEKDAYS.some((d) => d.startsWith(tok))) {
      const target = WEEKDAYS.findIndex((d) => d.startsWith(tok));
      day = addDays(today, (target - current.wd + 7) % 7);
      weekday = true;
    } else if ((m = tok.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
      day = realDate(Number(m[1]), Number(m[2]), Number(m[3]));
      if (!day) return null;
      explicitDate = true;
    } else if ((m = tok.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/))) {
      // Day first: 21/11 is 21 November. Without a year, a date that already passed means next year.
      const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : today.y;
      day = realDate(year, Number(m[2]), Number(m[1]));
      if (day && !m[3] && dayNumber(day) < dayNumber(today)) day = realDate(year + 1, Number(m[2]), Number(m[1]));
      if (!day) return null;
      explicitDate = true;
    } else if ((m = tok.match(/^(\d{1,2})(?:[:.](\d{2}))?(am|pm)?$/))) {
      if (hour !== null) return null;
      hour = Number(m[1]);
      minute = m[2] ? Number(m[2]) : 0;
      meridiem = m[3] ?? null;
    } else if ((tok === 'am' || tok === 'pm') && hour !== null && !meridiem) {
      meridiem = tok;
    } else {
      return null;
    }
  }

  if (hour === null) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;

  const base = day ?? today;
  let at = zonedToInstant(base, hour, minute, tz);
  // "20:00" or "sat 20:00" that already passed means the next one.
  if (!explicitDate && at < now.getTime()) at = zonedToInstant(addDays(base, weekday ? 7 : 1), hour, minute, tz);
  return new Date(at);
}

export const hasDiscordTimestamp = (text) => DISCORD_TIMESTAMP.test(text);

/** "in 3 hours" / "2 days ago" as Discord timestamp markup; Discord keeps it counting live. */
export const relative = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

/** Discord timestamp markup, shown in each viewer's own timezone. */
export function formatWhen(ms, fallbackText) {
  if (!ms) return fallbackText;
  const unix = Math.floor(ms / 1000);
  return `<t:${unix}:F> (<t:${unix}:R>)`;
}

/** Plain text for places Discord doesn't render timestamps, like thread names: "Sat 21 Nov, 20:00 GMT+1". */
export function formatPlain(ms, tz) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).format(ms);
}

/** Text the edit form can be prefilled with that parseWhen reads back exactly: "21/11/2026 20:00". */
export function formatEditable(ms, tz) {
  const w = wallClock(ms, tz);
  const pad = (n) => String(n).padStart(2, '0');
  return `${w.d}/${w.mo}/${w.y} ${pad(w.h)}:${pad(w.mi)}`;
}

/** "20:45" right now in a timezone, to help people pick the right one. */
export const clockIn = (tz, now = Date.now()) => {
  const w = wallClock(now, tz);
  return `${String(w.h).padStart(2, '0')}:${String(w.mi).padStart(2, '0')}`;
};
