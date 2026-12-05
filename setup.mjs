// One-time setup for the WoW Forever Discord server. No npm install needed (Node 22+).
//   node setup.mjs           dry run: shows the server as it is now and what would change; changes nothing
//   node setup.mjs --apply   makes the changes
// Safe to re-run: roles and channels are matched by name and reused, never duplicated.
// This script never deletes anything.

import path from 'node:path';
import { GUILD_ID, ROLES, LAYOUT, ONBOARDING_PROMPTS, PINNED_MESSAGES } from './config.mjs';

const APPLY = process.argv.includes('--apply');
const API = 'https://discord.com/api/v10';

try {
  process.loadEnvFile(path.join(import.meta.dirname, '.env'));
} catch {
  // A missing .env is reported below.
}
const TOKEN = (process.env.discord_token ?? process.env.bot_token ?? process.env.DISCORD_TOKEN ?? '').trim();
const inviteUrl = (appId) =>
  `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot&permissions=8&guild_id=${GUILD_ID}&disable_guild_select=true`;

if (!TOKEN) {
  console.error(
    [
      'No bot token found. Add this line to the .env next to this script:',
      '  discord_token=YOUR_TOKEN',
      '(Developer Portal -> your app -> Bot -> Reset Token)',
      '',
      'If the bot is not in your server yet, invite it with:',
      `  ${inviteUrl(process.env.application_id?.trim() || '<application_id>')}`,
    ].join('\n'),
  );
  process.exit(1);
}

const P = {
  ADMINISTRATOR: 1n << 3n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  CREATE_PUBLIC_THREADS: 1n << 35n,
  CREATE_PRIVATE_THREADS: 1n << 36n,
  SEND_MESSAGES_IN_THREADS: 1n << 38n,
};
const READ_ONLY = P.SEND_MESSAGES | P.CREATE_PUBLIC_THREADS | P.CREATE_PRIVATE_THREADS | P.SEND_MESSAGES_IN_THREADS;
const NO_THREADS = P.CREATE_PUBLIC_THREADS | P.CREATE_PRIVATE_THREADS;
const TYPE = { TEXT: 0, VOICE: 2, CATEGORY: 4 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, route, body) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(API + route, {
      method,
      headers: {
        Authorization: `Bot ${TOKEN}`,
        'Content-Type': 'application/json',
        'User-Agent': 'DiscordBot (https://github.com/discord/discord-api-docs, 1.0)',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Non-JSON error page; the raw text goes into the error below.
    }
    if (res.status === 429) {
      await sleep(Math.ceil((data?.retry_after ?? 1) * 1000) + 250);
      continue;
    }
    if (!res.ok) {
      const err = new Error(`${method} ${route} failed (${res.status}): ${text}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  throw new Error(`${method} ${route}: still rate-limited after several retries`);
}

// Discord expects an id on new onboarding questions and options, then assigns its own.
let seq = 0n;
const newSnowflake = () => (((BigInt(Date.now()) - 1420070400000n) << 22n) | (seq++ & 0xfffn)).toString();

const planned = [];
const add = (msg) => {
  planned.push(msg);
  console.log(`  + ${msg}`);
};
const keep = (msg) => console.log(`  = ${msg}`);
const warn = (msg) => console.log(`  ! ${msg}`);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

function printChannels(channels) {
  const order = (a, b) => a.type - b.type || a.position - b.position;
  const label = (c) => (c.type === TYPE.VOICE ? `🔊 ${c.name}` : `#${c.name}`);
  for (const c of channels.filter((c) => !c.parent_id && c.type !== TYPE.CATEGORY).sort(order)) console.log(`  ${label(c)}`);
  for (const cat of channels.filter((c) => c.type === TYPE.CATEGORY).sort(order)) {
    console.log(`  [${cat.name}]`);
    for (const c of channels.filter((c) => c.parent_id === cat.id).sort(order)) console.log(`     ${label(c)}`);
  }
}

// ---------- Connect and look at the server as it is ----------

let me;
try {
  me = await api('GET', '/users/@me');
} catch (e) {
  if (e.status === 401) {
    console.error('Discord rejected the bot token. Copy it again from Developer Portal -> Bot -> Reset Token.');
    process.exit(1);
  }
  throw e;
}

let guild;
try {
  guild = await api('GET', `/guilds/${GUILD_ID}?with_counts=true`);
} catch (e) {
  if (e.status === 403 || e.status === 404) {
    console.error(`The bot "${me.username}" is not in server ${GUILD_ID} yet. Invite it with:\n  ${inviteUrl(me.id)}`);
    process.exit(1);
  }
  throw e;
}

const roles = await api('GET', `/guilds/${GUILD_ID}/roles`);
const channels = await api('GET', `/guilds/${GUILD_ID}/channels`);
const botMember = await api('GET', `/guilds/${GUILD_ID}/members/${me.id}`);
const botPerms = botMember.roles
  .map((id) => roles.find((r) => r.id === id))
  .filter(Boolean)
  .reduce((acc, r) => acc | BigInt(r.permissions), BigInt(roles.find((r) => r.id === GUILD_ID).permissions));
const botIsAdmin = (botPerms & P.ADMINISTRATOR) !== 0n;

console.log(`Server: ${guild.name} (${guild.approximate_member_count} members)`);
console.log(`Bot:    ${me.username}, ${botIsAdmin ? 'has Administrator' : 'does NOT have Administrator'}`);
console.log(`Community mode: ${guild.features.includes('COMMUNITY') ? 'on' : 'off'}`);
console.log('\nChannels right now:');
printChannels(channels);
const existingRoleNames = roles.filter((r) => r.id !== GUILD_ID && !r.managed).map((r) => r.name);
console.log(`\nRoles right now: ${existingRoleNames.join(', ') || '(none)'}`);

if (!botIsAdmin) {
  console.error(
    `\nThe bot needs Administrator for this one-time setup. Re-invite it with:\n  ${inviteUrl(me.id)}\n` +
      'or give its role Administrator in Server Settings -> Roles.',
  );
  process.exit(1);
}

console.log(`\n${APPLY ? 'APPLYING CHANGES' : 'DRY RUN, nothing will change'}  (+ create/change, = already fine, ! note)\n`);

// ---------- Roles ----------

console.log('Roles');
const roleId = {};
for (const spec of ROLES) {
  const found = roles.find((r) => same(r.name, spec.name));
  if (found) {
    roleId[spec.name] = found.id;
    keep(spec.name);
    continue;
  }
  add(`role ${spec.name}`);
  if (APPLY) {
    const created = await api('POST', `/guilds/${GUILD_ID}/roles`, {
      name: spec.name,
      color: spec.color ?? 0,
      permissions: '0',
      mentionable: true,
      hoist: false,
    });
    roleId[spec.name] = created.id;
  }
}

// ---------- Categories and channels ----------

const channelId = {};
const matchedIds = new Set();
const positions = [];
const findChannel = (name, type) => channels.find((c) => c.type === type && same(c.name, name));
const everyoneOverwrite = (deny) => [{ id: GUILD_ID, type: 0, allow: '0', deny: deny.toString() }];

// Adds deny bits to the @everyone overwrite of an existing channel, keeping whatever else it has.
/**
 * Makes sure @everyone is denied `deny` in a channel, and no longer denied `lift` (e.g. Send Messages in a channel
 * that used to be read-only). Other permissions are left as they are.
 */
async function ensureEveryoneDeny(channel, deny, label, lift = 0n) {
  const cur = channel.permission_overwrites?.find((o) => o.id === GUILD_ID);
  const curAllow = BigInt(cur?.allow ?? 0);
  const curDeny = BigInt(cur?.deny ?? 0);
  const needsDeny = deny !== 0n && ((curDeny & deny) !== deny || (curAllow & deny) !== 0n);
  const needsLift = (curDeny & lift) !== 0n;
  if (!needsDeny && !needsLift) return;
  const what = deny === P.VIEW_CHANNEL ? 'admins only' : deny === READ_ONLY ? 'read-only' : 'thread-free';
  add(needsLift ? `let everyone post in ${label}` : `make ${label} ${what}`);
  if (APPLY) {
    await api('PUT', `/channels/${channel.id}/permissions/${GUILD_ID}`, {
      type: 0,
      allow: (curAllow & ~deny).toString(),
      deny: ((curDeny | deny) & ~lift).toString(),
    });
  }
}

for (const [catIndex, cat] of LAYOUT.entries()) {
  console.log(`\n${cat.category}`);
  const catDeny = cat.private ? P.VIEW_CHANNEL : 0n;
  const existingCat = findChannel(cat.category, TYPE.CATEGORY);
  let catId = existingCat?.id;
  if (existingCat) {
    matchedIds.add(catId);
    keep(`category ${cat.category}`);
    await ensureEveryoneDeny(existingCat, catDeny, `category ${cat.category}`);
  } else {
    add(`category ${cat.category}${cat.private ? ' (admins only)' : ''}`);
    if (APPLY) {
      const created = await api('POST', `/guilds/${GUILD_ID}/channels`, {
        name: cat.category,
        type: TYPE.CATEGORY,
        permission_overwrites: catDeny ? everyoneOverwrite(catDeny) : [],
      });
      catId = created.id;
    }
  }
  if (catId) positions.push({ id: catId, position: catIndex });

  for (const [chIndex, spec] of cat.channels.entries()) {
    const type = spec.type === 'voice' ? TYPE.VOICE : TYPE.TEXT;
    // A thread-free channel lets everyone post (and so use slash commands: Discord locks the message box, commands
    // included, for anyone who can't send messages), but nobody can start threads there.
    const deny = spec.private ? P.VIEW_CHANNEL : spec.readOnly ? READ_ONLY : spec.noThreads ? NO_THREADS : 0n;
    const lift = spec.noThreads ? P.SEND_MESSAGES : 0n;
    const label = type === TYPE.VOICE ? `🔊 ${spec.name}` : `#${spec.name}`;
    const note = spec.private ? ' (admins only)' : spec.noThreads ? ' (no threads)' : spec.readOnly ? ' (read-only)' : '';
    const existing = findChannel(spec.name, type);

    if (existing) {
      matchedIds.add(existing.id);
      channelId[spec.name] = existing.id;
      const patch = {};
      if (existing.parent_id !== catId) {
        patch.parent_id = catId ?? null;
        add(`move existing ${label} into ${cat.category}`);
      } else {
        keep(label);
      }
      if (spec.topic && !existing.topic) patch.topic = spec.topic;
      if (spec.userLimit && !existing.user_limit) patch.user_limit = spec.userLimit;
      if (APPLY && Object.keys(patch).length) await api('PATCH', `/channels/${existing.id}`, patch);
      await ensureEveryoneDeny(existing, deny, label, lift);
    } else {
      add(`${label}${note}`);
      if (APPLY) {
        const body = {
          name: spec.name,
          type,
          parent_id: catId,
          permission_overwrites: deny ? everyoneOverwrite(deny) : [],
        };
        if (spec.topic) body.topic = spec.topic;
        if (spec.userLimit) body.user_limit = spec.userLimit;
        channelId[spec.name] = (await api('POST', `/guilds/${GUILD_ID}/channels`, body)).id;
      }
    }
    if (channelId[spec.name]) positions.push({ id: channelId[spec.name], position: chIndex });
  }
}

// Anything that was already there and isn't part of the plan stays as it is, below our categories.
console.log('');
const leftoverCats = channels.filter((c) => c.type === TYPE.CATEGORY && !matchedIds.has(c.id));
leftoverCats.forEach((c, i) => positions.push({ id: c.id, position: LAYOUT.length + i }));
for (const cat of leftoverCats) {
  const remaining = channels.filter((c) => c.parent_id === cat.id && !matchedIds.has(c.id));
  if (remaining.length) warn(`category "${cat.name}" is not in the plan and is left alone (keeps: ${remaining.map((c) => c.name).join(', ')})`);
  else warn(`category "${cat.name}" will be empty; delete it in Discord if you don't need it`);
}
for (const c of channels.filter((c) => !c.parent_id && c.type !== TYPE.CATEGORY && !matchedIds.has(c.id))) {
  warn(`channel "${c.name}" is not in the plan and is left alone`);
}
if (APPLY) await api('PATCH', `/guilds/${GUILD_ID}/channels`, positions);

// ---------- Community mode + built-in role picker ----------

console.log('\nRole picker (Channels & Roles)');
if (guild.features.includes('COMMUNITY')) {
  keep('Community mode already on');
} else {
  add(
    'turn on Community mode, which the role picker needs. This also requires members to have a verified email ' +
      'and scans media from all members. The server stays invite-only.',
  );
  if (APPLY) {
    await api('PATCH', `/guilds/${GUILD_ID}`, {
      features: [...new Set([...guild.features, 'COMMUNITY'])],
      verification_level: Math.max(guild.verification_level, 1),
      explicit_content_filter: 2,
      rules_channel_id: channelId.rules,
      public_updates_channel_id: channelId['discord-updates'],
    });
  }
}

let currentOnboarding = null;
try {
  currentOnboarding = await api('GET', `/guilds/${GUILD_ID}/onboarding`);
} catch {
  // Not set up yet.
}
const defaultChannels = LAYOUT.flatMap((c) => c.channels)
  .filter((s) => s.type !== 'voice' && !s.private)
  .map((s) => s.name);

// Rewriting the picker gives every question and option a new id, so only do it when something changed.
const promptShape = (prompts) => JSON.stringify(prompts.map((p) => [p.title, p.options.map((o) => [o.title, o.roles])]));
const wantedPrompts = ONBOARDING_PROMPTS.map((p) => ({ title: p.title, options: p.roles.map((r) => ({ title: r.name, roles: [roleId[r.name]] })) }));
const currentPrompts = (currentOnboarding?.prompts ?? []).map((p) => ({
  title: p.title,
  options: p.options.map((o) => ({ title: o.title, roles: o.role_ids })),
}));
const wantedDefaults = defaultChannels.map((n) => channelId[n]);
const currentDefaults = currentOnboarding?.default_channel_ids ?? [];
const onboardingUpToDate =
  currentOnboarding?.enabled === true &&
  promptShape(currentPrompts) === promptShape(wantedPrompts) &&
  wantedDefaults.length === currentDefaults.length &&
  wantedDefaults.every((id) => currentDefaults.includes(id));

// When the questions are already right and only the default channels or the on switch differ, the questions
// are sent back with the ids they have, so members' existing answers stay attached to them.
const questionsUpToDate = currentOnboarding?.prompts?.length > 0 && promptShape(currentPrompts) === promptShape(wantedPrompts);

if (onboardingUpToDate) {
  keep('role picker already set up');
} else if (questionsUpToDate) {
  keep('role picker questions already set up');
  add(`switch the picker on; new members start with ${defaultChannels.map((n) => '#' + n).join(', ')}`);
} else {
  if (currentOnboarding?.prompts?.length) {
    warn(`replacing ${currentOnboarding.prompts.length} existing question(s): ${currentOnboarding.prompts.map((p) => p.title).join(' | ')}`);
  }
  for (const p of ONBOARDING_PROMPTS) add(`question "${p.title}": ${p.roles.map((r) => r.name).join(', ')}`);
  add(`switch the picker on; new members start with ${defaultChannels.map((n) => '#' + n).join(', ')}`);
}

// An existing question as Discord takes it back: option emojis go in emoji_id / emoji_name / emoji_animated.
const existingPrompt = (p) => ({
  id: p.id,
  type: p.type,
  title: p.title,
  single_select: p.single_select,
  required: p.required,
  in_onboarding: p.in_onboarding,
  options: p.options.map((o) => ({
    id: o.id,
    title: o.title,
    ...(o.description ? { description: o.description } : {}),
    role_ids: o.role_ids,
    channel_ids: o.channel_ids,
    ...(o.emoji?.id ? { emoji_id: o.emoji.id } : {}),
    ...(o.emoji?.name ? { emoji_name: o.emoji.name } : {}),
    ...(o.emoji?.animated ? { emoji_animated: true } : {}),
  })),
});

let onboardingDone = onboardingUpToDate;
if (APPLY && !onboardingDone && questionsUpToDate) {
  try {
    await api('PUT', `/guilds/${GUILD_ID}/onboarding`, {
      enabled: true,
      mode: currentOnboarding.mode ?? 0,
      default_channel_ids: wantedDefaults,
      prompts: currentOnboarding.prompts.map(existingPrompt),
    });
    onboardingDone = true;
  } catch (e) {
    if (e.status !== 400) throw e;
    warn(`Discord didn't take the questions back as they are (${e.message}); setting them up fresh instead`);
  }
}

if (APPLY && !onboardingDone) {
  const build = (withEmoji) => ({
    enabled: true,
    mode: 0,
    default_channel_ids: defaultChannels.map((n) => channelId[n]),
    prompts: ONBOARDING_PROMPTS.map((p) => ({
      id: newSnowflake(),
      type: 0,
      title: p.title,
      single_select: false,
      required: false,
      in_onboarding: true,
      options: p.roles.map((r) => ({
        id: newSnowflake(),
        title: r.name,
        role_ids: [roleId[r.name]],
        channel_ids: [],
        ...(withEmoji && r.emoji ? { emoji_name: r.emoji } : {}),
      })),
    })),
  });
  try {
    await api('PUT', `/guilds/${GUILD_ID}/onboarding`, build(true));
  } catch (e) {
    if (e.status !== 400 || !/emoji/i.test(e.message)) throw e;
    warn('Discord rejected one of the emojis; setting up the picker without emojis instead');
    await api('PUT', `/guilds/${GUILD_ID}/onboarding`, build(false));
  }
}

// ---------- Pinned how-to messages ----------

console.log('\nPinned guides');
const fill = (text) =>
  text
    .replace(/\{#([\w-]+)\}/g, (_, n) => (channelId[n] ? `<#${channelId[n]}>` : `#${n}`))
    .replace(/\{@([^}]+)\}/g, (_, n) => (roleId[n] ? `<@&${roleId[n]}>` : `@${n}`))
    .replaceAll('{server}', guild.name);

// The bot also posts run and mat boards in these channels, so only a pinned bot message counts as the guide.
async function pinnedMessages(id) {
  try {
    const page = await api('GET', `/channels/${id}/messages/pins?limit=50`);
    return page.items.map((p) => p.message);
  } catch (e) {
    if (e.status !== 404) throw e;
    return api('GET', `/channels/${id}/pins`);
  }
}

for (const [name, template] of Object.entries(PINNED_MESSAGES)) {
  const id = channelId[name];
  const content = fill(template);
  if (id) {
    const guide = (await pinnedMessages(id)).find((m) => m.author.id === me.id);
    if (guide) {
      if (guide.content === content) {
        keep(`guide in #${name} up to date`);
      } else {
        add(`update the guide in #${name} to the text in config.mjs`);
        if (APPLY) await api('PATCH', `/channels/${id}/messages/${guide.id}`, { content, allowed_mentions: { parse: [] } });
      }
      continue;
    }
  }
  add(`post and pin the guide in #${name}`);
  if (APPLY) {
    // allowed_mentions: role names show as mentions but nobody gets pinged.
    const msg = await api('POST', `/channels/${id}/messages`, { content, allowed_mentions: { parse: [] } });
    try {
      await api('PUT', `/channels/${id}/messages/pins/${msg.id}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      await api('PUT', `/channels/${id}/pins/${msg.id}`);
    }
  }
}

console.log(
  APPLY
    ? `\nDone: ${planned.length} change(s) made.`
    : `\n${planned.length} change(s) planned, nothing changed. Run "node setup.mjs --apply" to make them.`,
);
