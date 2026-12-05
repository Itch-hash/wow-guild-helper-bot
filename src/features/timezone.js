// /timezone: each person picks their timezone once, so times they type ("tomorrow 8pm") are read in it.
// Discord timestamps (e.g. from @time) don't need this; they are exact already.

import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { save, table } from '../store.js';
import { clockIn, defaultZone, isValidZone } from '../time.js';
import { ephemeral } from '../util.js';

const zones = table('timezones');

/** The timezone to read someone's typed times in, and whether they chose it themselves. */
export function zoneOf(userId) {
  const own = zones[userId];
  return own && isValidZone(own) ? { tz: own, own: true } : { tz: defaultZone(), own: false };
}

/** One line telling someone which timezone their typed time was read in. */
export function zoneNote(userId) {
  const { tz, own } = zoneOf(userId);
  return own
    ? `Typed times are read in your timezone, ${tz}.`
    : `You haven't set a timezone, so typed times use the bot's (${tz}). Set yours with \`/timezone\`.`;
}

const ALL_ZONES = [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC'])];
const COMMON = [
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Istanbul',
  'Africa/Cairo',
  'Asia/Riyadh',
  'Asia/Dubai',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];
const searchable = (tz) => tz.toLowerCase().replace(/_/g, ' ');

export const command = new SlashCommandBuilder()
  .setName('timezone')
  .setDescription('Set your timezone so times you type (like "tomorrow 8pm") mean your time')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((o) =>
    o.setName('zone').setDescription('Start typing your city, e.g. Cairo, London, New York').setAutocomplete(true).setMaxLength(64),
  );

export async function autocomplete(interaction) {
  const q = searchable(interaction.options.getFocused().trim());
  const now = Date.now();
  let list;
  if (q) {
    // Best first: cities starting with what was typed, and among those the well-known zones,
    // so "lon" gives Europe/London before Arctic/Longyearbyen.
    const city = (tz) => searchable(tz.split('/').at(-1));
    const rank = (tz) => (city(tz).startsWith(q) ? 0 : 2) + (COMMON.includes(tz) ? 0 : 1);
    list = ALL_ZONES.filter((tz) => searchable(tz).includes(q)).sort((a, b) => rank(a) - rank(b));
  } else {
    const mine = zones[interaction.user.id];
    list = [...new Set([mine, defaultZone(), ...COMMON].filter(Boolean))];
  }
  await interaction.respond(list.slice(0, 25).map((tz) => ({ name: `${tz} (now ${clockIn(tz, now)})`, value: tz })));
}

export async function execute(interaction) {
  const zone = interaction.options.getString('zone')?.trim();
  if (!zone) {
    const { tz, own } = zoneOf(interaction.user.id);
    return ephemeral(
      interaction,
      own
        ? `Your timezone is **${tz}** (your time now: ${clockIn(tz)}). Change it with \`/timezone zone:\`.`
        : `You haven't set a timezone, so typed times use the bot's: **${tz}** (now ${clockIn(tz)}). Set yours with \`/timezone zone:\` and start typing your city.`,
    );
  }

  const match = ALL_ZONES.find((tz) => tz.toLowerCase() === zone.toLowerCase());
  if (!match) {
    return ephemeral(interaction, `I don't know the timezone "${zone}". Start typing your city and pick it from the list.`);
  }
  zones[interaction.user.id] = match;
  save();
  return ephemeral(
    interaction,
    `Saved: **${match}** (your time now: ${clockIn(match)}). When you type \`tomorrow 8pm\` in \`/run\`, it now means 8pm tomorrow your time, and everyone sees it in their own time.`,
  );
}
