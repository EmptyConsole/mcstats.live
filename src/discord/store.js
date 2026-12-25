// What a server keeps about Discord, in its own database (src/core/schema.js v7). Everything takes a
// D1-shaped `db`, so it runs inside the server's Tenant (localDb) and from the Worker or the relay (remoteDb).
//
//   discord_link     the Discord server ("guild") this server is linked to: one at most
//   discord_codes    link codes made on Admin → Discord, for /mcstats setup (hashed, used once)
//   discord_config   share (what may go to Discord at all), commands, bridge: JSON each
//   discord_feeds    what each channel gets: a row for each feed in each channel, with its webhook, options and how it's doing
//   discord_players  Discord users linked to players here
import { sha256Hex } from '../accounts/session.js';
import { isSnowflake } from './api.js';

export const FEEDS = ['status', 'events', 'chat', 'digest'];
export const EVENT_KINDS = ['joins', 'deaths', 'advancements', 'server', 'season'];
export const SHARE_KEYS = ['online', 'stats', 'deaths', 'advancements', 'chat', 'joinlink'];
const now = () => Math.floor(Date.now() / 1000);

// What a server shares until its owner says otherwise: everything, chat included, but a private server's join link
// (which would let anyone in the Discord in without the password), whether the server is public or private.
export function defaultShare() {
  return { online: true, stats: true, deaths: true, advancements: true, chat: true, joinlink: false };
}
const DEFAULT_COMMANDS = { on: true, ephemeral: false };
const DEFAULT_BRIDGE = { say: 'linked' }; // off | linked | anyone: on for Discord users who've linked their player

export const DEFAULT_OPTIONS = {
  status: {},
  events: Object.fromEntries(EVENT_KINDS.map((k) => [k, true])),
  chat: { teams: true },
  digest: { hour: 9 },
};

// The four settings a channel can have, on Admin → Discord and in /mcstats setup (DISCORD.md, "Channels and their
// settings"): which feeds go to the channel, and what each setting needs shared.
export const PRESETS = {
  commands: { label: 'Just commands', feeds: [], needs: [] },
  status: { label: 'Status board', feeds: ['status', 'digest'], needs: ['online'] },
  community: { label: 'Community', feeds: ['status', 'events', 'digest'], needs: ['online'] },
  bridge: { label: 'Full bridge', feeds: ['status', 'events', 'chat', 'digest'], needs: ['online', 'chat'] },
};
// What a channel the bot makes is called, by its setting.
export const CHANNEL_NAMES = { commands: 'minecraft', status: 'server-status', community: 'mc-events', bridge: 'mc-chat' };
export const MAX_CHANNELS = 10; // each one is posted to on its own
const COMMANDS_ONLY = 'commands'; // the row of a channel that gets no feeds

// The setting whose feeds are exactly these, or null: servers set up before each channel had a setting could send,
// say, only events to a channel, and that stays as it is until someone picks a setting for it.
export function settingOf(feeds) {
  const have = [...feeds].sort().join();
  return Object.keys(PRESETS).find((k) => [...PRESETS[k].feeds].sort().join() === have) ?? null;
}

const parse = (s, fallback) => { try { return { ...fallback, ...JSON.parse(s) }; } catch { return { ...fallback }; } };

export async function getLink(db) {
  return (await db.prepare('SELECT guild_id, guild_name, guild_icon, linked_at, linked_by, broken FROM discord_link WHERE id = 1').first()) ?? null;
}

export async function setLink(db, { guild_id, guild_name = null, guild_icon = null, by }) {
  await db.prepare(
    `INSERT INTO discord_link (id, guild_id, guild_name, guild_icon, linked_at, linked_by, broken) VALUES (1, ?1, ?2, ?3, ?4, ?5, NULL)
     ON CONFLICT(id) DO UPDATE SET guild_id = excluded.guild_id, guild_name = excluded.guild_name, guild_icon = excluded.guild_icon,
       linked_at = CASE WHEN discord_link.guild_id = excluded.guild_id THEN discord_link.linked_at ELSE excluded.linked_at END,
       linked_by = excluded.linked_by, broken = NULL`
  ).bind(guild_id, guild_name, guild_icon, now(), by).run();
}

export async function setBroken(db, why) {
  await db.prepare('UPDATE discord_link SET broken = ? WHERE id = 1').bind(why ? String(why).slice(0, 200) : null).run();
}

// Unlinking forgets the feeds (their webhooks are deleted on Discord's side by the caller) but keeps what's
// shared and the linked players, so linking again carries on.
export async function clearLink(db) {
  await db.batch([db.prepare('DELETE FROM discord_link'), db.prepare('DELETE FROM discord_feeds')]);
}

export async function getConfig(db) {
  const { results } = await db.prepare('SELECT key, value FROM discord_config').all();
  const raw = Object.fromEntries(results.map((r) => [r.key, r.value]));
  return {
    share: parse(raw.share, defaultShare()),
    commands: parse(raw.commands, DEFAULT_COMMANDS),
    bridge: parse(raw.bridge, DEFAULT_BRIDGE),
  };
}

// patch: { share?, commands?, bridge? }, each merged over what's there. Unknown keys are dropped.
export async function setConfig(db, patch) {
  const have = await getConfig(db);
  const out = [];
  if (patch.share) {
    const share = { ...have.share };
    for (const k of SHARE_KEYS) if (typeof patch.share[k] === 'boolean') share[k] = patch.share[k];
    share.online = true; // the least a linked server shares: who's online (otherwise there's nothing to link)
    out.push(['share', share]);
  }
  if (patch.commands) {
    const c = { ...have.commands };
    if (typeof patch.commands.on === 'boolean') c.on = patch.commands.on;
    if (typeof patch.commands.ephemeral === 'boolean') c.ephemeral = patch.commands.ephemeral;
    out.push(['commands', c]);
  }
  if (patch.bridge) {
    const b = { ...have.bridge };
    if (['off', 'linked', 'anyone'].includes(patch.bridge.say)) b.say = patch.bridge.say;
    out.push(['bridge', b]);
  }
  if (out.length) {
    const stmt = db.prepare('INSERT INTO discord_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    await db.batch(out.map(([k, v]) => stmt.bind(k, JSON.stringify(v))));
  }
  return getConfig(db);
}

// Every feed in every channel: [{ feed, channel_id, webhook_id, webhook_token, options, last_ok, last_error, last_error_at }],
// in the order they were set up. secrets: false leaves the webhook token out (for anything that goes to a page).
export async function getFeeds(db, { secrets = false } = {}) {
  return (await feedRows(db)).filter((r) => FEEDS.includes(r.feed)).map((r) => ({
    feed: r.feed, channel_id: r.channel_id, webhook_id: r.webhook_id, options: parse(r.options, DEFAULT_OPTIONS[r.feed]),
    last_ok: r.last_ok, last_error: r.last_error, last_error_at: r.last_error_at,
    ...(secrets ? { webhook_token: r.webhook_token } : {}),
  }));
}
const feedRows = async (db) => (await db.prepare('SELECT * FROM discord_feeds ORDER BY rowid').all()).results;

// The channels that have been set up: [{ channel_id, setting, feeds: { feed: { options, last_ok, … } } }]. setting is
// null when its feeds aren't any setting's (settingOf).
export async function getChannels(db) {
  const out = new Map();
  for (const r of await feedRows(db)) {
    if (!out.has(r.channel_id)) out.set(r.channel_id, { channel_id: r.channel_id, setting: null, feeds: {} });
    if (!FEEDS.includes(r.feed)) continue;
    out.get(r.channel_id).feeds[r.feed] = {
      webhook: !!r.webhook_id, options: parse(r.options, DEFAULT_OPTIONS[r.feed]), last_ok: r.last_ok, last_error: r.last_error, last_error_at: r.last_error_at,
    };
  }
  // oldest channel first (Discord's ids count up), so a channel keeps its place when its setting changes
  return [...out.values()].map((c) => ({ ...c, setting: settingOf(Object.keys(c.feeds)) }))
    .sort((a, b) => a.channel_id.length - b.channel_id.length || (a.channel_id < b.channel_id ? -1 : 1));
}

// Options for one feed, with only the keys it has.
export function cleanOptions(feed, o = {}) {
  const base = DEFAULT_OPTIONS[feed];
  const out = { ...base };
  for (const [k, v] of Object.entries(o || {})) {
    if (!(k in base)) continue;
    if (k === 'hour') {
      const h = Number(v);
      if (Number.isInteger(h) && h >= 0 && h <= 23) out.hour = h;
    } else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

// What a channel gets, all at once: a row for each feed, through one webhook, and none for the feeds it no longer has.
// Feeds it had already keep their options.
export async function putChannel(db, channelId, feeds, hook = null) {
  if (!isSnowflake(channelId) || feeds.some((f) => !FEEDS.includes(f))) throw new Error('bad feed');
  const rows = feeds.length ? feeds : [COMMANDS_ONLY];
  const put = db.prepare(
    `INSERT INTO discord_feeds (feed, channel_id, webhook_id, webhook_token, options) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(feed, channel_id) DO UPDATE SET webhook_id = excluded.webhook_id, webhook_token = excluded.webhook_token,
       last_error = NULL, last_error_at = NULL`
  );
  await db.batch([
    db.prepare(`DELETE FROM discord_feeds WHERE channel_id = ? AND feed NOT IN (${rows.map(() => '?').join(',')})`).bind(channelId, ...rows),
    ...rows.map((f) => put.bind(f, channelId, hook?.id ?? null, hook?.token ?? null, JSON.stringify(DEFAULT_OPTIONS[f] || {}))),
  ]);
}

export async function dropChannel(db, channelId) {
  await db.prepare('DELETE FROM discord_feeds WHERE channel_id = ?').bind(channelId).run();
}

export async function setFeedOptions(db, feed, channelId, options) {
  await db.prepare('UPDATE discord_feeds SET options = ? WHERE feed = ? AND channel_id = ?').bind(JSON.stringify(cleanOptions(feed, options)), feed, channelId).run();
}

// How a feed's last post in a channel went.
export async function noteFeed(db, feed, channelId, error = null) {
  if (error) await db.prepare('UPDATE discord_feeds SET last_error = ?, last_error_at = ? WHERE feed = ? AND channel_id = ?').bind(String(error).slice(0, 200), now(), feed, channelId).run();
  else await db.prepare('UPDATE discord_feeds SET last_ok = ?, last_error = NULL, last_error_at = NULL WHERE feed = ? AND channel_id = ?').bind(now(), feed, channelId).run();
}

// ---- link codes (Way 2: /mcstats setup server: code:) ----

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
export const CODE_MINUTES = 15;
const codeHash = (code) => sha256Hex(`discord-link\u0000${code}`);
export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// A new code like K7QM-2XPA; any earlier one stops working.
export async function newCode(db, by) {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const raw = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  await db.batch([
    db.prepare('DELETE FROM discord_codes'),
    db.prepare('INSERT INTO discord_codes (hash, made_by, expires_at) VALUES (?, ?, ?)').bind(await codeHash(raw), by, now() + CODE_MINUTES * 60),
  ]);
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

// Uses the code up if it's this server's and still good: the email of whoever made it, or null.
export async function useCode(db, code) {
  const c = cleanCode(code);
  if (c.length !== 8) return null;
  const row = await db.prepare('SELECT made_by, expires_at FROM discord_codes WHERE hash = ?').bind(await codeHash(c)).first();
  if (!row || row.expires_at < now()) return null;
  await db.prepare('DELETE FROM discord_codes').run();
  return row.made_by;
}

// ---- players ----

export async function playerOf(db, discordId) {
  return (await db.prepare('SELECT uuid, name, how, at FROM discord_players WHERE discord_id = ?').bind(discordId).first()) ?? null;
}

export async function linkPlayer(db, discordId, { uuid, name, how }) {
  await db.prepare(
    `INSERT INTO discord_players (discord_id, uuid, name, how, at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(discord_id) DO UPDATE SET uuid = excluded.uuid, name = excluded.name, how = excluded.how, at = excluded.at`
  ).bind(discordId, uuid, name, how, now()).run();
}

export async function unlinkPlayer(db, discordId) {
  const r = await db.prepare('DELETE FROM discord_players WHERE discord_id = ?').bind(discordId).run();
  return (r.meta?.changes ?? 0) > 0;
}

export async function playersLinked(db) {
  return (await db.prepare('SELECT discord_id, uuid, name, how, at FROM discord_players ORDER BY name COLLATE NOCASE').all()).results;
}
