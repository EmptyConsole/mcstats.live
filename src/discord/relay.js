// DiscordRelay: one per server (named by its id, like ServerLink and Presence). Everything the bot posts on its
// own (as opposed to answering a command) goes through here: game chat, events, the status message and the
// daily summary. It keeps an outbox in its own SQLite and posts from it on an alarm, so a slow or unreachable
// Discord never holds up the mod's uploads, and one server's posts never wait behind another's.
//
//   enqueue(items, about)   from the uploads (tellRelay, below): chat lines and events, already checked against what
//                    the server shares and where its feeds go
//   deleted(ids)     chat lines an admin deleted on the dashboard (or deaths left out of Combat): their posts go
//   changed()        the feeds or what's shared changed: the status message is redrawn, queued posts re-checked
//   welcome(channel) a channel was set up: the welcome message there, and its status message
//   leave(channel, keep)   a channel no longer gets some feeds (all but keep): its status message and queued posts go
//   forget()         unlinked: the status message is deleted and everything here dropped
//   state()          for Admin → Discord and /mcstats status: queue, last posts, errors
//   sendTest()       posts a test message to each channel
//
// A feed can go to several channels (src/discord/store.js), and everything here is kept for each channel: a line of
// chat waits in the outbox once for every channel it goes to.
//
// Sending: each webhook (or channel, when a feed has no webhook and posts as the bot) is its own rate-limit
// bucket, read from Discord's headers. A 429 waits retry_after; a 5xx backs off (2 s, 4 s, … at most 6 tries);
// a 401/403/404 stops that feed and says why on the admin page. Chat older than 10 minutes and events older
// than an hour are dropped rather than posted late, and the outbox never holds more than 2,000 rows.
import { DurableObject } from 'cloudflare:workers';
import { scoped, siblingEnv } from '../core/tenantenv.js';
import { serverById } from '../core/directory.js';
import { describeDeath } from '../stats/combat.js';
import { discord, problem } from './api.js';
import { loadEmojis } from './emoji.js';
import { FEEDS, getConfig, getFeeds, getLink, noteFeed, setBroken } from './store.js';
import { openServer } from './server.js';
import { daySummary, lastHours, onlineNow, teamsOf } from './data.js';
import { digestEmbeds, eventLine, faceUrl, NO_PINGS, onlineEmbed } from './render.js';
import { shownBackends } from '../stats/backends.js';
import { clip, dayStart, esc, hourIn } from './text.js';

const SECOND = 1000;
const CHAT_MAX_AGE = 10 * 60 * SECOND;
const EVENT_MAX_AGE = 60 * 60 * SECOND;
const MAX_ROWS = 2000;
const MAX_TRIES = 6;
const STATUS_GAP = 30 * SECOND; // the status message is redrawn at most this often
const STATUS_EVERY = 10 * 60 * SECOND; // and at least this often, so "Updated" stays true
const BATCH_AFTER = 5; // more chat lines than this waiting: posted together in one message

const CHAT_KINDS = new Set(['chat', 'emote', 'say']);
const STATUS_KINDS = new Set(['join', 'leave', 'server']); // these redraw the status message
const EVENT_OF = { join: 'joins', leave: 'joins', death: 'deaths', advancement: 'advancements', server: 'server', season: 'season' };

export const relayOf = (env, serverId) => {
  const ns = env.DISCORD_RELAY?.idFromName ? env.DISCORD_RELAY : null;
  if (!ns) return nullRelay;
  const s = scoped(ns, serverId);
  return s.get(s.idFromName('server'));
};
const nullRelay = new Proxy({}, { get: () => async () => null });

// Called by the uploads, inside the server's Tenant: rows the chat ingest just stored (src/stats/chat.js), already
// cleaned. Never throws: a Discord problem mustn't fail an upload. Costs one local read when the server isn't
// linked to Discord.
export async function tellRelay(env, rows) {
  try {
    if (!rows?.length || !env.TENANT?.id || !env.RAW?.DISCORD_RELAY) return;
    const link = await getLink(env.DB).catch(() => null);
    if (!link || link.broken) return;
    const items = [];
    for (const r of rows) {
      if (r.hidden) continue; // hidden by Admin → Chat rules
      if (r.via === 'discord') continue; // it came from Discord: no echo
      if (r.kind === 'death' && r.name) {
        // the same deaths Combat counts: not a border death nobody caused (src/stats/combat.js)
        const d = describeDeath({ name: r.name, text: r.text, rich: r.rich ? safeJson(r.rich) : null, death: r.death });
        if (d.cause === 'border' && !d.killer) continue;
      }
      if (CHAT_KINDS.has(r.kind) || EVENT_OF[r.kind]) items.push({ event_id: r.event_id, ts: r.ts, kind: r.kind, name: r.name, uuid: r.uuid, text: r.text, via: r.via, backend: r.backend });
    }
    if (!items.length) return;
    // What the relay goes by is read here, where the database is: each read from there would be a request of its own. Nothing
    // is sent over when no channel gets any of these.
    const about = await aboutOf(env.DB);
    if (items.some((e) => feedsFor(e, about).length || (STATUS_KINDS.has(e.kind) && about.feeds.some((f) => f.feed === 'status')))) {
      await relayOf(env.RAW, env.TENANT.id).enqueue(items, about);
    }
  } catch (err) {
    console.error('discord relay:', err.message);
  }
}

// What enqueue() needs to know of the server: its link and feeds, what it shares, hidden players and other accounts (as the
// dashboard shows them: src/stats/hidden.js, src/stats/aliases.js), and a network's servers by name (src/stats/backends.js).
async function aboutOf(db) {
  const [link, feeds, config, hidden, aliases, backends] = await Promise.all([
    getLink(db), getFeeds(db), getConfig(db).catch(() => null),
    db.prepare('SELECT name FROM hidden_players').all(), db.prepare('SELECT alias, name FROM player_aliases').all(),
    shownBackends(db).catch(() => []),
  ]);
  return {
    linked: !!link && !link.broken, feeds, share: config?.share || {}, hidden: hidden.results.map((r) => r.name.toLowerCase()),
    aliases: aliases.results.map((r) => [r.alias.toLowerCase(), r.name]), where: backends.map((b) => [b.id, b.name]),
  };
}

// The feeds that get a line of this kind.
function feedsFor(e, { feeds, share }) {
  if (CHAT_KINDS.has(e.kind)) return share.chat ? feeds.filter((f) => f.feed === 'chat') : [];
  const kind = EVENT_OF[e.kind];
  if (!kind) return [];
  const shared = kind === 'deaths' ? share.deaths : kind === 'advancements' ? share.advancements : true;
  return shared ? feeds.filter((f) => f.feed === 'events' && f.options[kind] !== false) : [];
}

// A season started (src/admin/seasonadmin.js).
export async function tellSeason(env, n) {
  try {
    if (!env.TENANT?.id || !env.RAW?.DISCORD_RELAY) return;
    await relayOf(env.RAW, env.TENANT.id).enqueue([{ event_id: `season-${n}-${Date.now()}`, ts: Date.now(), kind: 'season', n }]);
  } catch (err) {
    console.error('discord relay:', err.message);
  }
}

// Chat lines deleted on the dashboard (src/admin/admin.js).
export async function tellDeleted(env, eventIds) {
  try {
    if (!eventIds?.length || !env.TENANT?.id || !env.RAW?.DISCORD_RELAY) return;
    await relayOf(env.RAW, env.TENANT.id).deleted(eventIds);
  } catch (err) {
    console.error('discord relay:', err.message);
  }
}

const safeJson = (s) => { try { return JSON.parse(s); } catch { return null; } };

export class DiscordRelay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.raw = env;
    this.id = ctx.id.name;
    this.env = siblingEnv(env, ctx);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, feed TEXT NOT NULL, kind TEXT NOT NULL,
      at INTEGER NOT NULL, due INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL)`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const has = (table, column) => this.sql.exec(`PRAGMA table_info(${table})`).toArray().some((c) => c.name === column);
    // From when each feed had one channel: rows without a channel are given their feed's first one (alarm, deleted). The old
    // table of posts is copied, so chat deleted on the dashboard still comes off Discord.
    if (!has('outbox', 'channel')) this.sql.exec('ALTER TABLE outbox ADD COLUMN channel TEXT');
    const old = has('posts', 'event_id') && !has('posts', 'channel');
    if (old) this.sql.exec('ALTER TABLE posts RENAME TO posts_old');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS posts (event_id TEXT NOT NULL, channel TEXT NOT NULL, feed TEXT NOT NULL,
      message_id TEXT NOT NULL, line TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (event_id, channel))`);
    if (old) {
      this.sql.exec("INSERT INTO posts (event_id, channel, feed, message_id, line, at) SELECT event_id, '', feed, message_id, line, at FROM posts_old");
      this.sql.exec('DROP TABLE posts_old');
    }
    this.sql.exec('CREATE INDEX IF NOT EXISTS posts_message ON posts (message_id)');
    const msg = this.get('status_msg');
    if (msg?.channel) this.set(`status_msg:${msg.channel}`, { id: msg.id });
    if (msg) this.set('status_msg', null);
    this.buckets = new Map(); // webhook or channel id -> don't send before (ms)
  }

  get(key) {
    const r = this.sql.exec('SELECT value FROM state WHERE key = ?', key).toArray()[0];
    return r ? JSON.parse(r.value) : null;
  }

  set(key, value) {
    if (value == null) this.sql.exec('DELETE FROM state WHERE key = ?', key);
    else this.sql.exec('INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
  }

  // The server as the commands see it (src/discord/server.js), with its feeds and what it shares.
  async server() {
    const row = await serverById(this.raw, this.id);
    if (!row) return null;
    const srv = await openServer(this.raw, row, this.raw.SITE_ORIGIN || 'https://mcstats.live');
    if (!srv.link || srv.link.broken) return null;
    srv.feeds = await getFeeds(srv.db, { secrets: true });
    return srv;
  }

  async wake(at = Date.now() + SECOND) {
    const now = await this.ctx.storage.getAlarm();
    if (now == null || now > at) await this.ctx.storage.setAlarm(Math.max(at, Date.now()));
  }

  // ---------- RPC ----------

  // about: aboutOf(), from whoever has the database at hand
  async enqueue(items, about = null) {
    about ??= await aboutOf(this.env.DB);
    if (!about.linked) return { queued: 0 };
    const { feeds } = about, hidden = new Set(about.hidden), aliases = new Map(about.aliases);
    const now = Date.now();
    // on a network, each line says which of its servers it came from (src/stats/backends.js)
    const where = new Map(about.where);
    let queued = 0, status = false;
    for (const e of items) {
      if (e.name && hidden.has(String(e.name).toLowerCase())) continue;
      const item = { ...e, name: e.name ? aliases.get(e.name.toLowerCase()) || e.name : e.name, ...(where.size && { where: where.get(e.backend ?? '') || null }) };
      if (STATUS_KINDS.has(e.kind)) status = true;
      for (const f of feedsFor(e, about)) {
        this.sql.exec('INSERT INTO outbox (feed, channel, kind, at, due, body) VALUES (?, ?, ?, ?, ?, ?)', f.feed, f.channel_id, e.kind, e.ts || now, now, JSON.stringify(item));
        queued++;
      }
    }
    // the outbox never grows past MAX_ROWS: the oldest chat goes first
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM outbox').one().n;
    if (n > MAX_ROWS) {
      const drop = n - MAX_ROWS;
      this.sql.exec("DELETE FROM outbox WHERE seq IN (SELECT seq FROM outbox ORDER BY feed = 'chat' DESC, seq LIMIT ?)", drop);
      this.set('dropped', (this.get('dropped') || 0) + drop);
    }
    if (status && feeds.some((f) => f.feed === 'status')) this.set('status_due', Math.max(now, (this.get('status_at') || 0) + STATUS_GAP));
    if (queued || status) await this.wake();
    return { queued };
  }

  async changed() {
    this.set('status_due', Date.now());
    await this.wake();
    return { ok: true };
  }

  async welcome(channel) {
    this.set('welcome', [...new Set([...(this.get('welcome') || []), channel])]);
    this.set('status_due', Date.now());
    await this.wake();
    return { ok: true };
  }

  async leave(channel, keep = []) {
    if (!keep.includes('status')) await this.dropStatus(channel, await getFeeds(this.env.DB, { secrets: true }));
    for (const feed of FEEDS) if (!keep.includes(feed)) this.sql.exec('DELETE FROM outbox WHERE channel = ? AND feed = ?', channel, feed);
    if (!keep.includes('digest')) this.set(`digest_day:${channel}`, null);
    if (!keep.length) this.set('welcome', (this.get('welcome') || []).filter((c) => c !== channel));
    return { ok: true };
  }

  // Deletes a channel's status message, through the webhook it was posted with.
  async dropStatus(channel, feeds) {
    const msg = this.get(`status_msg:${channel}`);
    if (!msg) return;
    const f = feeds.find((x) => x.feed === 'status' && x.channel_id === channel);
    await this.deleteMessage({ id: msg.id, channel, webhook_id: f?.webhook_id, webhook_token: f?.webhook_token }).catch(() => {});
    this.set(`status_msg:${channel}`, null);
  }

  async forget() {
    const feeds = await getFeeds(this.env.DB, { secrets: true }).catch(() => []);
    for (const f of feeds) if (f.feed === 'status') await this.dropStatus(f.channel_id, feeds);
    this.sql.exec('DELETE FROM outbox');
    this.sql.exec('DELETE FROM posts');
    this.sql.exec('DELETE FROM state');
    await this.ctx.storage.deleteAlarm();
    return { ok: true };
  }

  async deleted(eventIds) {
    const srv = await this.server();
    if (!srv) return { ok: false };
    let n = 0;
    for (const id of eventIds.slice(0, 100)) {
      // still waiting to be posted: it simply isn't
      this.sql.exec("DELETE FROM outbox WHERE json_extract(body, '$.event_id') = ?", id);
      const posts = this.sql.exec('SELECT feed, channel, message_id FROM posts WHERE event_id = ?', id).toArray();
      this.sql.exec('DELETE FROM posts WHERE event_id = ?', id);
      for (const post of posts) {
        const f = srv.feeds.find((x) => x.feed === post.feed && (!post.channel || x.channel_id === post.channel));
        if (!f) continue;
        const rest = this.sql.exec('SELECT line FROM posts WHERE message_id = ? ORDER BY at', post.message_id).toArray().map((r) => r.line);
        const target = { id: post.message_id, channel: f.channel_id, webhook_id: f.webhook_id, webhook_token: f.webhook_token };
        if (rest.length) await this.editMessage(target, { content: clip(rest.join('\n'), 2000), allowed_mentions: NO_PINGS });
        else await this.deleteMessage(target);
        n++;
      }
    }
    return { ok: true, removed: n };
  }

  async state() {
    const queued = this.sql.exec('SELECT channel, COUNT(*) AS n FROM outbox WHERE channel IS NOT NULL GROUP BY channel').toArray();
    return {
      queued: Object.fromEntries(queued.map((r) => [r.channel, r.n])),
      dropped: this.get('dropped') || 0,
      status_at: this.get('status_at'),
      alarm: await this.ctx.storage.getAlarm(),
    };
  }

  // (Not called test(): the Workers runtime keeps that name for itself, and refuses calls to it.)
  // One post in each channel, whatever it gets: { ok, results: [{ channel_id, result: 'ok' or what went wrong }] }.
  async sendTest() {
    const srv = await this.server();
    if (!srv) return { ok: false, results: [] };
    const results = [];
    for (const [channel, feeds] of byChannel(srv.feeds)) {
      const f = feeds[0];
      const r = await this.post(srv, f.feed, f, {
        content: `✅ mcstats.live test: **${esc(srv.name)}** posts here. This channel gets ${gets(feeds)}.`,
        ...(f.webhook_id ? { username: 'mcstats' } : {}),
      });
      results.push({ channel_id: channel, result: r.ok ? 'ok' : problem(r) });
    }
    return { ok: true, results };
  }

  // ---------- the alarm: posting ----------

  async alarm() {
    const srv = await this.server().catch((err) => { console.error('discord relay:', err.message); return null; });
    if (!srv) {
      // unlinked, or broken: nothing to post
      this.sql.exec('DELETE FROM outbox');
      return;
    }
    const now = Date.now();
    // stale posts go rather than turning up late
    this.sql.exec("DELETE FROM outbox WHERE (feed = 'chat' AND at < ?) OR at < ?", now - CHAT_MAX_AGE, now - EVENT_MAX_AGE);
    const em = await loadEmojis(this.raw);
    for (const feed of ['chat', 'events']) {
      const to = srv.feeds.filter((f) => f.feed === feed);
      if (to.length) this.sql.exec('UPDATE outbox SET channel = ? WHERE feed = ? AND channel IS NULL', to[0].channel_id, feed);
      // queued for a channel that doesn't get it any more
      this.sql.exec(`DELETE FROM outbox WHERE feed = ? AND (channel IS NULL OR channel NOT IN (${to.map(() => '?').join(',')}))`, feed, ...to.map((f) => f.channel_id));
      for (const f of to) await this.flush(srv, feed, f, now, em);
    }
    await this.sendWelcome(srv, em);
    await this.statusMessage(srv, now, em);
    await this.digest(srv, now, em);
    await this.schedule(srv);
  }

  async schedule(srv) {
    const next = [];
    const due = this.sql.exec('SELECT MIN(due) AS due FROM outbox').one().due;
    if (due != null) next.push(due);
    for (const until of this.buckets.values()) if (until > Date.now()) next.push(until);
    if (srv.feeds.some((f) => f.feed === 'status')) next.push(this.get('status_due') ?? (this.get('status_at') || 0) + STATUS_EVERY);
    if (srv.feeds.some((f) => f.feed === 'digest')) next.push(Math.ceil((Date.now() + 1) / 3_600_000) * 3_600_000 + 60 * SECOND); // just past each hour
    const at = Math.max(Date.now() + SECOND, Math.min(...next.filter((t) => t != null && Number.isFinite(t))));
    if (Number.isFinite(at)) await this.ctx.storage.setAlarm(at);
  }

  bucketOf(f) {
    return f.webhook_id || f.channel_id;
  }

  async flush(srv, feed, f, now, em) {
    const bucket = this.bucketOf(f);
    if ((this.buckets.get(bucket) || 0) > now) return;
    const rows = this.sql.exec('SELECT seq, kind, at, tries, body FROM outbox WHERE feed = ? AND channel = ? AND due <= ? ORDER BY seq LIMIT 60', feed, f.channel_id, now).toArray();
    if (!rows.length) return;
    const items = rows.map((r) => ({ ...JSON.parse(r.body), seq: r.seq, tries: r.tries }));
    // what goes in each message: events always as one list; chat one line each (as the player), unless it's
    // fallen behind, when it goes in one message like the events
    const groups = [];
    if (feed === 'events' || items.length > BATCH_AFTER || !f.webhook_id) {
      let cur = [];
      let len = 0;
      for (const it of items) {
        const line = feed === 'events' ? eventLine(it, em) : chatLine(it, !f.webhook_id || items.length > BATCH_AFTER);
        if (cur.length && len + line.length + 1 > 1900) { groups.push(cur); cur = []; len = 0; }
        cur.push({ it, line });
        len += line.length + 1;
      }
      if (cur.length) groups.push(cur);
    } else {
      for (const it of items) groups.push([{ it, line: it.kind === 'emote' ? `_${esc(it.text)}_` : esc(it.text), single: true }]);
    }
    for (const g of groups) {
      const first = g[0];
      const body = first.single
        ? { content: clip(first.line, 2000), username: chatUsername(first.it), ...(faceUrl(srv, first.it.uuid, first.it.name) ? { avatar_url: faceUrl(srv, first.it.uuid, first.it.name) } : {}) }
        : { content: clip(g.map((x) => x.line).join('\n'), 2000), ...(f.webhook_id ? { username: feed === 'events' ? srv.name.slice(0, 80) : 'Minecraft chat' } : {}) };
      const r = await this.post(srv, feed, f, body);
      const seqs = g.map((x) => x.it.seq);
      if (r.ok) {
        const stmt = 'INSERT OR REPLACE INTO posts (event_id, channel, feed, message_id, line, at) VALUES (?, ?, ?, ?, ?, ?)';
        for (const x of g) if (x.it.event_id && r.data?.id) this.sql.exec(stmt, x.it.event_id, f.channel_id, feed, r.data.id, x.line, Date.now());
        this.sql.exec(`DELETE FROM outbox WHERE seq IN (${seqs.map(() => '?').join(',')})`, ...seqs);
        continue;
      }
      if (r.kind === 'rate') return; // the bucket waits; everything stays queued
      if (r.kind === 'gone' || r.kind === 'bad') {
        // this feed's posts are dropped (sending them again would only fail again)
        this.sql.exec('DELETE FROM outbox WHERE feed = ? AND channel = ?', feed, f.channel_id);
        return;
      }
      // retry later, backing off; after MAX_TRIES it's dropped
      const tries = first.it.tries + 1;
      if (tries >= MAX_TRIES) this.sql.exec(`DELETE FROM outbox WHERE seq IN (${seqs.map(() => '?').join(',')})`, ...seqs);
      else this.sql.exec(`UPDATE outbox SET tries = ?, due = ? WHERE seq IN (${seqs.map(() => '?').join(',')})`, tries, Date.now() + Math.min(60, 2 ** tries) * SECOND, ...seqs);
      return;
    }
  }

  // Posts one message for a feed: through its webhook, or as the bot when it has none. Keeps to the bucket's
  // limits and notes how it went (on the admin page).
  async post(srv, feed, f, body) {
    const msg = { allowed_mentions: NO_PINGS, ...body };
    const r = f.webhook_id && f.webhook_token
      ? await discord(this.raw, 'POST', `/webhooks/${f.webhook_id}/${f.webhook_token}?wait=true`, msg, { auth: 'none' })
      : await discord(this.raw, 'POST', `/channels/${f.channel_id}/messages`, strip(msg));
    await this.after(srv, feed, f, r);
    return r;
  }

  async after(srv, feed, f, r) {
    const bucket = this.bucketOf(f);
    if (r.kind === 'rate') this.buckets.set(bucket, Date.now() + r.retryAfter * SECOND);
    else if (r.remaining === 0 && r.resetAfter) this.buckets.set(bucket, Date.now() + r.resetAfter * SECOND);
    else this.buckets.delete(bucket);
    if (r.ok) await noteFeed(srv.db, feed, f.channel_id, null).catch(() => {});
    else if (r.kind !== 'rate') await noteFeed(srv.db, feed, f.channel_id, problem(r)).catch(() => {});
    // the bot itself was refused or removed: the whole link is marked broken until it's set up again
    if (r.data?.code === 10004 || r.status === 401) await setBroken(srv.db, problem(r)).catch(() => {});
  }

  async editMessage(t, body) {
    const msg = { allowed_mentions: NO_PINGS, ...body };
    return t.webhook_id && t.webhook_token
      ? discord(this.raw, 'PATCH', `/webhooks/${t.webhook_id}/${t.webhook_token}/messages/${t.id}`, msg, { auth: 'none' })
      : discord(this.raw, 'PATCH', `/channels/${t.channel}/messages/${t.id}`, strip(msg));
  }

  async deleteMessage(t) {
    return t.webhook_id && t.webhook_token
      ? discord(this.raw, 'DELETE', `/webhooks/${t.webhook_id}/${t.webhook_token}/messages/${t.id}`, null, { auth: 'none' })
      : discord(this.raw, 'DELETE', `/channels/${t.channel}/messages/${t.id}`);
  }

  // The first message in each channel that was just set up.
  async sendWelcome(srv, em) {
    const channels = this.get('welcome');
    if (!channels) return;
    this.set('welcome', null);
    const all = byChannel(srv.feeds);
    for (const channel of channels) {
      const feeds = all.get(channel);
      if (!feeds) continue;
      await this.post(srv, feeds[0].feed, feeds[0], {
        content: `${em.mcstats} mcstats.live is connected to **${esc(srv.name)}**. This channel gets ${gets(feeds)}. Try \`/online\`, \`/player\` or \`/top\`.`,
        ...(feeds[0].webhook_id ? { username: 'mcstats' } : {}),
      });
    }
  }

  // The status message: one in each channel that has it, edited in place.
  async statusMessage(srv, now, em) {
    const feeds = srv.feeds.filter((f) => f.feed === 'status');
    if (!feeds.length) return;
    const due = this.get('status_due') ?? (this.get('status_at') || 0) + STATUS_EVERY;
    if (due > now) return;
    const [online, today, teams] = await Promise.all([onlineNow(srv), lastHours(srv, 24).catch(() => null), teamsOf(srv)]);
    const embeds = [onlineEmbed(srv, online, { today, teams, live: true, em })];
    this.set('status_at', now);
    this.set('status_due', null);
    for (const f of feeds) {
      const until = this.buckets.get(this.bucketOf(f)) || 0;
      if (until > now) this.set('status_due', until); // rate limited there: all of them are redrawn once it's over
      else await this.statusIn(srv, f, embeds);
    }
  }

  async statusIn(srv, f, embeds) {
    const key = `status_msg:${f.channel_id}`;
    const msg = this.get(key);
    if (msg) {
      const target = { id: msg.id, channel: f.channel_id, webhook_id: f.webhook_id, webhook_token: f.webhook_token };
      const r = await this.editMessage(target, { embeds });
      await this.after(srv, 'status', f, r);
      if (r.ok || r.kind === 'rate' || r.kind === 'retry') return;
      // deleted (or its webhook changed): a new one below
      await this.deleteMessage(target).catch(() => {});
    }
    const r = await this.post(srv, 'status', f, { embeds, ...(f.webhook_id ? { username: srv.name.slice(0, 80) } : {}) });
    this.set(key, r.ok ? { id: r.data.id } : null);
  }

  // The daily summary, once a day in each channel that has it, at its hour in the server's time zone, for the day before.
  async digest(srv, now, em) {
    const secs = Math.floor(now / 1000);
    const day = dayStart(srv.tz, secs);
    const hour = hourIn(srv.tz, secs);
    // (digest_day: from when there was only one channel for it)
    const due = srv.feeds.filter((f) => f.feed === 'digest' && hour >= (f.options?.hour ?? 9)
      && (this.get(`digest_day:${f.channel_id}`) ?? this.get('digest_day')) !== day);
    if (!due.length) return;
    for (const f of due) this.set(`digest_day:${f.channel_id}`, day);
    const d = await daySummary(srv, secs).catch((err) => { console.error('discord digest:', err.message); return null; });
    if (!d) return; // nobody played: no post
    for (const f of due) await this.post(srv, 'digest', f, { embeds: digestEmbeds(srv, d, em), ...(f.webhook_id ? { username: srv.name.slice(0, 80) } : {}) });
  }
}

// The feeds of each channel: Map(channel id -> [feed rows]).
function byChannel(feeds) {
  const out = new Map();
  for (const f of feeds) out.set(f.channel_id, [...(out.get(f.channel_id) || []), f]);
  return out;
}

// What a channel gets, in words.
const FEED_GETS = { status: 'the status message', events: 'joins, deaths and advancements', chat: 'the game’s chat', digest: 'a daily summary' };
const gets = (feeds) => FEEDS.filter((k) => feeds.some((f) => f.feed === k)).map((k) => FEED_GETS[k]).join(', ');

// What a chat line looks like when it can't be posted as the player (no webhook, or several in one message).
function chatLine(it, named) {
  const who = it.via === 'admin' ? '**[Admin]**' : it.name ? `**${it.name.replace(/_/g, '\\_')}**` : '**Server**';
  const tag = `${it.where && named ? `[${esc(it.where)}] ` : ''}${it.via === 'web' ? '[Web] ' : ''}`;
  if (it.kind === 'emote') return `* ${tag}${who} ${esc(it.text)}`;
  return named ? `${tag}${who}: ${esc(it.text)}` : esc(it.text);
}

// The name a chat line is posted under (a webhook's username: 1-80 characters, and Discord refuses some words).
function chatUsername(it) {
  const base = it.via === 'admin' ? '[Admin]' : it.name || 'Server';
  const name = `${it.where ? `[${it.where}] ` : ''}${it.via === 'web' ? '[Web] ' : ''}${base}`;
  return clip(name.replace(/discord|clyde/gi, (w) => `${w[0]}​${w.slice(1)}`), 80);
}

// A message posted as the bot can't set a username or avatar.
function strip({ username, avatar_url, ...rest }) {
  return rest;
}
