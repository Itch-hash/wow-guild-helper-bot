// Entry point: `npm start`. Keeps the bot online and routes slash commands and button clicks to features.
//
// Adding a feature: create src/features/<name>.js exporting
//   command         a SlashCommandBuilder
//   execute(i)      runs the slash command
//   autocomplete(i) optional, for options with setAutocomplete(true)
//   prefix + handleComponent(i)  optional, for buttons/modals/select menus whose customId starts with "<prefix>:"
//   onReady(client) optional, runs once the bot is online (e.g. cleaning up stored data)
// then add it to FEATURES below and restart. Slash commands are re-registered on every start.

import path from 'node:path';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { GUILD_ID } from '../config.mjs';
import * as chars from './features/chars.js';
import * as lookup from './features/lookup.js';
import * as mats from './features/mats.js';
import * as runs from './features/runs.js';
import * as timezone from './features/timezone.js';
import { claimLock } from './lock.js';
import { ephemeral, reopenClickedThread } from './util.js';

const FEATURES = [runs, mats, lookup, chars, timezone];

try {
  process.loadEnvFile(path.join(import.meta.dirname, '..', '.env'));
} catch {
  // A missing .env is reported below.
}
const TOKEN = (process.env.discord_token ?? process.env.bot_token ?? process.env.DISCORD_TOKEN ?? '').trim();
if (!TOKEN) {
  console.error('No bot token found. Add this line to .env:  discord_token=YOUR_TOKEN');
  process.exit(1);
}

// Only one copy may run: two copies race for every click and overwrite each other's store.json.
try {
  const other = await claimLock(`miners-n-diggers-bot-${(process.env.application_id ?? 'bot').trim()}`);
  if (other) {
    const since = other.since ? `, started ${new Date(other.since).toLocaleString()}` : '';
    const stop = !other.pid ? '' : process.platform === 'win32' ? `Stop-Process -Id ${other.pid}` : `kill ${other.pid}`;
    console.error(
      `The bot is already running on this computer${other.pid ? ` (process ${other.pid}${since})` : ''}. ` +
        `Use that one, or stop it first${stop ? ` with:  ${stop}` : ''}`,
    );
    process.exit(1);
  }
} catch (e) {
  console.warn(`Could not check for another running copy of the bot (${e.message}). Starting anyway.`);
}

const byCommand = new Map(FEATURES.map((f) => [f.command.name, f]));
const byPrefix = new Map(FEATURES.filter((f) => f.prefix).map((f) => [f.prefix, f]));
const inviteUrl = (appId) =>
  `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot+applications.commands&permissions=8&guild_id=${GUILD_ID}&disable_guild_select=true`;
const log = (...args) => console.log(new Date().toLocaleString(), ...args);

// GuildMembers (Server Members Intent, switched on in the Developer Portal on 2026-12-03) keeps the member list
// current, so /lookup can name who has a profession role.
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

client.once(Events.ClientReady, async (c) => {
  log(`Logged in as ${c.user.tag}`);
  const guild = c.guilds.cache.get(GUILD_ID);
  if (!guild) {
    console.error(`The bot is not in server ${GUILD_ID}. Invite it with:\n  ${inviteUrl(c.user.id)}`);
    return;
  }
  try {
    await guild.commands.set(FEATURES.map((f) => f.command.toJSON()));
    log(`Ready in "${guild.name}" with ${[...byCommand.keys()].map((n) => `/${n}`).join(', ')}. Press Ctrl+C to stop.`);
  } catch (e) {
    console.error(`Could not register slash commands: ${e.message}\nRe-invite the bot with:\n  ${inviteUrl(c.user.id)}`);
  }
  await guild.members.fetch().catch((e) => console.warn(`Could not load the member list, so /lookup names roles instead of people: ${e.message}`));
  for (const feature of FEATURES) {
    await feature.onReady?.(c).catch((e) => console.error(`Startup task for /${feature.command.name} failed:`, e));
  }
});

const describe = (i) =>
  i.isCommand() || i.isAutocomplete() ? `/${i.commandName}` : 'customId' in i ? `"${i.customId}"` : `interaction ${i.type}`;

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.guildId !== GUILD_ID) return;
  try {
    if (interaction.isAutocomplete()) {
      await byCommand.get(interaction.commandName)?.autocomplete?.(interaction);
    } else if (interaction.isChatInputCommand()) {
      const feature = byCommand.get(interaction.commandName);
      if (!feature) return await ephemeral(interaction, 'That command is out of date. Give Discord a minute to refresh it.');
      log(`${interaction.user.tag} used /${interaction.commandName}`);
      await feature.execute(interaction);
    } else if (interaction.isButton() || interaction.isModalSubmit() || interaction.isStringSelectMenu()) {
      const feature = byPrefix.get(interaction.customId.split(':')[0]);
      if (!feature) return;
      await reopenClickedThread(interaction);
      await feature.handleComponent(interaction);
    }
  } catch (e) {
    // 10062: no answer within 3 seconds. 40060: something else answered first. Both usually mean a second copy is running.
    if (e.code === 10062 || e.code === 40060) {
      return console.warn(
        `${new Date().toLocaleString()} Discord dropped ${describe(interaction)} from ${interaction.user?.tag}: ` +
          `${e.code === 10062 ? 'no reply within 3 seconds' : 'it was already answered'}. ` +
          'If this keeps happening, check that only one copy of the bot is running.',
      );
    }
    console.error(`Error handling ${describe(interaction)} from ${interaction.user?.tag}:`, e);
    if (interaction.isAutocomplete()) return;
    await ephemeral(interaction, 'Something went wrong on my side. Try again, and tell an admin if it keeps happening.').catch(() => {});
  }
});

process.on('unhandledRejection', (e) => console.error('Unhandled promise rejection:', e));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    log('Shutting down.');
    await client.destroy();
    process.exit(0);
  });
}

client.login(TOKEN).catch((e) => {
  const intent = /disallowed intents/i.test(e.message)
    ? '\nTurn on "Server Members Intent" in the Developer Portal (your app -> Bot -> Privileged Gateway Intents).'
    : '';
  console.error(`Login failed: ${e.message}${intent}`);
  process.exit(1);
});
