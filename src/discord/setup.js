// Setting a linked server up on Discord: its channels, the setting each one has, the webhooks its feeds post
// through, and unlinking. Used by Admin → Discord (src/discord/admin.js) and by /mcstats setup's wizard in Discord.
import { channelPermissions, discord, isSnowflake, missingFor, P, problem } from './api.js';
import { CHANNEL_NAMES, clearLink, dropChannel, getChannels, getFeeds, MAX_CHANNELS, PRESETS, putChannel, setBroken, setLink } from './store.js';
import { unlinkGuild } from './server.js';
import { relayOf } from './relay.js';

const TEXT_TYPES = new Set([0, 5]); // text and announcement channels

// The guild as the bot sees it: { guild: { id, name, icon }, channels: [{ id, name, parent, perms, missing,
// missing_webhook }] } (text channels the bot can see, in Discord's order), or { error }.
export async function guildInfo(env, guildId) {
  const [g, m, c] = await Promise.all([
    discord(env, 'GET', `/guilds/${guildId}`),
    discord(env, 'GET', `/guilds/${guildId}/members/${env.DISCORD_APP_ID}`),
    discord(env, 'GET', `/guilds/${guildId}/channels`),
  ]);
  if (!g.ok || !m.ok || !c.ok) {
    const bad = [g, m, c].find((r) => !r.ok);
    return { error: bad.kind === 'gone' ? 'The bot isn’t in that Discord server (any more).' : problem(bad), gone: bad.kind === 'gone' };
  }
  const roles = g.data.roles || [];
  const all = c.data || [];
  const categories = new Map(all.filter((x) => x.type === 4).map((x) => [x.id, x]));
  const channels = all
    .filter((x) => TEXT_TYPES.has(x.type))
    .map((x) => {
      const perms = channelPermissions({ guildId, roles, member: { ...m.data, user: { id: env.DISCORD_APP_ID } }, channel: x });
      return {
        id: x.id, name: x.name, parent: categories.get(x.parent_id)?.name ?? null,
        order: [categories.get(x.parent_id)?.position ?? -1, x.position ?? 0],
        visible: !!(perms & P.VIEW_CHANNEL), missing: missingFor(perms), missing_webhook: missingFor(perms, { webhook: true }),
      };
    })
    .filter((x) => x.visible)
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1])
    .map(({ order, visible, ...x }) => x);
  const guildPerms = channelPermissions({ guildId, roles, member: { ...m.data, user: { id: env.DISCORD_APP_ID } }, channel: {} });
  return {
    guild: { id: g.data.id, name: g.data.name, icon: g.data.icon ?? null, system_channel_id: g.data.system_channel_id ?? null },
    channels, can_make_channels: !!(guildPerms & (P.MANAGE_CHANNELS | P.ADMINISTRATOR)),
  };
}

// Makes a channel for a setting (needs Manage Channels), in a "Minecraft" category, which is made too if there isn't one.
// -> { channel_id } or { error }.
export async function makeChannel(env, guildId, setting) {
  const name = CHANNEL_NAMES[setting];
  if (!name) return { error: 'Pick a setting for the channel.' };
  const denied = (r) => (r.status === 403 ? 'The bot needs Manage Channels to make a channel.' : problem(r));
  const all = await discord(env, 'GET', `/guilds/${guildId}/channels`);
  if (!all.ok) return { error: problem(all) };
  let category = (all.data || []).find((c) => c.type === 4 && c.name?.toLowerCase() === 'minecraft')?.id;
  if (!category) {
    const cat = await discord(env, 'POST', `/guilds/${guildId}/channels`, { name: 'Minecraft', type: 4 }, { reason: 'mcstats setup' });
    if (!cat.ok) return { error: denied(cat) };
    category = cat.data.id;
  }
  const topic = {
    commands: 'Ask about the Minecraft server: /online, /player, /top (mcstats)', status: 'Who’s on the Minecraft server (mcstats)',
    community: 'Who’s on, joins, deaths and advancements (mcstats)', bridge: 'Minecraft chat, and what’s happening on the server (mcstats)',
  }[setting];
  const r = await discord(env, 'POST', `/guilds/${guildId}/channels`, { name, type: 0, parent_id: category, topic }, { reason: 'mcstats setup' });
  return r.ok ? { channel_id: r.data.id } : { error: denied(r) };
}

async function makeWebhook(env, channelId, serverName) {
  const r = await discord(env, 'POST', `/channels/${channelId}/webhooks`, { name: `mcstats · ${serverName}`.slice(0, 80) }, { reason: 'mcstats feeds' });
  return r.ok ? { id: r.data.id, token: r.data.token } : { error: problem(r) };
}

export async function deleteWebhook(env, id) {
  if (id) await discord(env, 'DELETE', `/webhooks/${id}`, null, { reason: 'mcstats unlinked' }).catch(() => {});
}

// Gives a channel one of the four settings (store.js PRESETS): its feeds are switched on there and any others off. Other
// channels are left as they are. All of a channel's feeds share one webhook. -> { ok, notes: [why a webhook couldn't be
// made] }, or { error } with nothing changed.
//
// The bot is in many Discord servers and can post in all of them, so a channel is only taken when it's in the one this
// server is linked to: what the dashboard's request says is just a number.
export async function setChannel(env, srv, channelId, setting) {
  const p = Object.hasOwn(PRESETS, setting ?? '') ? PRESETS[setting] : null;
  if (!p) return { error: 'Pick a setting for the channel.' };
  if (!isSnowflake(channelId)) return { error: 'Pick a channel.' };
  if (!srv.link?.guild_id) return { error: 'Link a Discord server first.' };
  const unshared = p.needs.filter((k) => !srv.config.share[k]);
  if (unshared.length) return { error: `${srv.name} doesn’t share ${unshared.join(' or ')} with Discord. An owner can change that on Admin → Discord.` };
  const r = await discord(env, 'GET', `/guilds/${srv.link.guild_id}/channels`);
  if (!r.ok) return { error: problem(r) };
  if (!(r.data || []).some((c) => TEXT_TYPES.has(c.type) && c.id === channelId)) {
    return { error: `That channel isn’t in the Discord server ${srv.name} is linked to. Reload the page and pick another.` };
  }
  const channels = await getChannels(srv.db);
  const isNew = !channels.some((c) => c.channel_id === channelId);
  if (isNew && channels.length >= MAX_CHANNELS) return { error: `The bot can be set up in ${MAX_CHANNELS} channels at most. Remove one first.` };

  const notes = [];
  const old = (await getFeeds(srv.db, { secrets: true })).find((f) => f.channel_id === channelId && f.webhook_id && f.webhook_token);
  // (saving a channel whose posts fail gets it a new webhook: the old one may have been deleted in Discord)
  let hook = old && !old.last_error ? { id: old.webhook_id, token: old.webhook_token } : null;
  if (p.feeds.length && !hook) {
    const made = await makeWebhook(env, channelId, srv.name);
    if (made.error) notes.push(made.error);
    else hook = made;
  }
  // what it no longer gets is cleared up while the relay can still reach it through the old webhook
  if (!isNew) await relayOf(env, srv.row.id).leave(channelId, p.feeds);
  await putChannel(srv.db, channelId, p.feeds, p.feeds.length ? hook : null);
  if (old && (!p.feeds.length || old.webhook_id !== hook?.id)) await deleteWebhook(env, old.webhook_id);
  await setBroken(srv.db, null);
  if (isNew && p.feeds.length) await relayOf(env, srv.row.id).welcome(channelId);
  else await relayOf(env, srv.row.id).changed();
  return { ok: true, notes };
}

// The bot stops posting in a channel: its status message and webhook there go.
export async function removeChannel(env, srv, channelId) {
  const hooks = new Set((await getFeeds(srv.db)).filter((f) => f.channel_id === channelId).map((f) => f.webhook_id).filter(Boolean));
  await relayOf(env, srv.row.id).leave(channelId, []);
  await dropChannel(srv.db, channelId);
  for (const id of hooks) await deleteWebhook(env, id);
  return { ok: true };
}
export const FEED_WORDS = { status: 'the status message', events: 'events', chat: 'the chat relay', digest: 'the daily summary' };

// The bot is done in the guild the server is linked to: its webhooks and status messages there go, and what the server kept
// of the link and its channels.
export async function leaveGuild(env, srv) {
  const feeds = await getFeeds(srv.db);
  await relayOf(env, srv.row.id).forget().catch((err) => console.error('discord relay forget:', err.message));
  for (const id of new Set(feeds.map((f) => f.webhook_id).filter(Boolean))) await deleteWebhook(env, id);
  await clearLink(srv.db);
}

// Unlinks the server from its guild, in its own record and the directory's.
export async function unlink(env, srv) {
  await leaveGuild(env, srv);
  await unlinkGuild(env, srv.row.id);
}

// Notes the guild a server is linked to now (server.js linkGuild has checked that it may be). When it was linked to another
// before, the bot stops posting there: those channels are in a Discord the server isn't linked to any more.
export async function moveTo(env, srv, link) {
  if (srv.link?.guild_id && srv.link.guild_id !== link.guild_id) await leaveGuild(env, srv);
  await setLink(srv.db, link);
}
