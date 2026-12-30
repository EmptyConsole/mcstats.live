// Liveview: the dashboard's admins watching the Minecraft world live, in the Liveview tab.
//
// The server mod (2.0.0) does the work: it samples players, mobs and terrain and builds the messages the
// page draws from. Nothing about the world is stored here. This file is the door and the pipe:
//
//   The door. The account's "liveview" permission, and "liveview_op" for controls, set on Admin → Roles
//   (src/accounts/roles.js). With a mod from 2.22.0 (it says "roles" when it connects) that's all of it, so taking
//   a permission away also has to end what's already open: the relay looks again while someone watches (recheck).
//
//   A mod before that has a lock of its own as well, and it takes both:
//   it keeps its own list of accounts it lets in, and tells this side what's on it. An account gets
//   on by entering the viewer key (an operator makes it in game with /liveview key viewer; the mod checks
//   it), or the control key for controls, or by an operator naming it (/liveview access viewer <email>).
//   Only the server can change that list: /liveview access remove <email> takes an account off, and a new
//   key empties it. The mod checks the list again itself when a page connects.
//
//   With any mod, controls are off each time the page opens, until they're switched on.
//
//   The pipe. The mod can't be reached from the internet (no open port, no certificate), so, as with
//   web chat, it dials out: one WebSocket to /api/ingest/liveview, opened only while someone watches
//   (this side asks for it over the web chat connection, which mods from 2.8.0 open for Liveview even with
//   web_chat=false). It lands in a Durable Object, LiveRelay,
//   together with the pages' WebSockets (/api/liveview/ws), and the object passes frames between them.
//   The game's textures and models (a few megabytes, named by their hash) are fetched through the same
//   socket the first time and kept in Cloudflare's cache after that.
//
//   GET  /api/liveview               what the page needs to decide what to show (see liveviewState)
//   POST /api/liveview/unlock        { level: 'viewer' | 'control', key }
//   GET  /api/liveview/ws            the page's WebSocket
//   GET  /api/liveview/assets/<name> a texture atlas, model file or skin
//   GET  /api/ingest/liveview        the mod's WebSocket (its token, not a login)
//   (the home page's visitors come in by /api/site/demo: src/live/demo.js)
//
// Cost on the free plan: the relay is only awake while someone watches. The mod gathers everything for
// every viewer into one frame every 50 ms, because a Durable Object is billed per frame it receives
// (20 frames count as one request): about 3,600 requests an hour of watching, however many watch.

import { DurableObject } from 'cloudflare:workers';
import { siblingEnv, tenantStub } from '../core/tenantenv.js';
import { forgetPerms, loadPerms } from '../accounts/roles.js';
import { assetHeaders, json, ingestDenied } from '../core/util.js';
import { webChatOff } from './link.js';
import { compareVersions } from '../mod/modupdate.js';
import { backendParam, linkName, liveName } from '../stats/backends.js';
import { CAPTURE_V, FIRST_V, forgetDemo, KEEP_V, SEATS } from './democonfig.js';
import { DemoCapture } from './democopy.js';
import { DemoKeeper } from './demokeep.js';
import { DemoSeats } from './demoseats.js';
import { maySave, placesOf } from './places.js';

const MAX_VIEWERS = 8;
const MAX_PAGE_MESSAGE = 8 * 1024; // what the mod accepts from a page
const MAX_KEPT_MESSAGE = 64 * 1024; // what a page says it has kept of the world (public/js/dashboard/livecache.js having)
const MAX_VISITOR_MESSAGE = 512; // the home page's: where the camera is, or whose inventory to look at
const WAIT_FOR_MOD_MS = 15_000;
const ASSET_WAIT_MS = 30_000;
const MAX_ASSET_BYTES = 32 * 1024 * 1024;
const ASSET_NAME = /^[0-9a-f]{64}\.(png|json)$/;
const KEY_LEVELS = ['viewer', 'control'];
const COUNT_MS = 5 * 60_000; // how often the time the mod is connected is added to what the server has used (src/usage/meter.js)
const RECHECK_MS = 15_000; // how often the relay looks at its viewers' permissions again

// On a network each backend has its own world, so its own connection and relay (src/stats/backends.js): the one the
// request is for (the page says with ?backend=, the mod with its backend), '' on a single server.
const link = (env) => env.LINK.get(env.LINK.idFromName(linkName(env.BACKEND || '')));
const relay = (env) => env.LIVEVIEW.get(env.LIVEVIEW.idFromName(liveName(env.BACKEND || '')));
const mayWatch = new Map(); // email -> when it was last found allowed to watch (for the asset burst only)
const MAY_WATCH_MS = 20_000;

// What the mod last said about Liveview on the server: { linked, version, edition, live: { enabled, control,
// roles, viewer_key, control_key } | null, chat_off, lv_off }. live is null when the mod is older than 2.0.0 or not connected.
// Both of the others mean it isn't connected while its uploads say web chat is off (src/live/link.js webChatOff):
//   chat_off  and its mod is older than 2.8.0, which doesn't open the connection Liveview's handshake goes over
//             without web chat;
//   lv_off    and its mod is 2.8.0 or newer, which opens that connection whenever liveview=true, web chat or not:
//             so Liveview is switched off in its config (liveview=false), or it couldn't connect.
async function serverState(env) {
  const off = webChatOff(env);
  const split = (version) => {
    const newer = (compareVersions(version, '2.8.0') ?? -1) >= 0;
    return { chat_off: off && !newer, lv_off: off && newer };
  };
  if (!env.LINK) return { linked: false, version: null, edition: null, live: null, ...split(null) };
  try {
    const s = await (await link(env).fetch('https://link/status')).json();
    if (s.linked) return { linked: true, version: s.version ?? null, edition: s.edition ?? null, live: s.liveview ?? null, chat_off: false, lv_off: false };
    return { linked: false, version: s.last_version ?? null, edition: s.edition ?? null, live: null, ...split(s.last_version) };
  } catch (err) {
    console.error('liveview state:', err.message);
    return { linked: false, version: null, edition: null, live: null, ...split(null) };
  }
}

// What this account may do right now: { view, control }:
//   the dashboard's   the account's "liveview" and "liveview_op" permissions (src/accounts/roles.js), set on Admin → Roles.
//                     A mod from 2.22.0 (live.roles) goes by these alone, as long as Liveview and controls are on there;
//   the server's      an older mod also has to have the account on its own list of accounts it lets in (live.access), which an account gets onto by entering
//                     a key or by an operator naming it in game, and which only the server can change.
// Neither holds while the server isn't connected.
function grants(perms, email, live) {
  if (!email || !live?.enabled || !perms?.liveview) return { view: false, control: false };
  if (live.roles) return { view: true, control: !!live.control && !!perms.liveview_op };
  const level = live.access?.[email.toLowerCase()];
  const view = level === 'viewer' || level === 'control';
  return { view, control: view && level === 'control' && !!live.control && !!perms.liveview_op };
}

// For the roles page: { linked, chat_off, lv_off, access: { email: 'viewer' | 'control' } } as the server has it, and
// roles: null, or { enabled, control } (what's on there) for a mod that goes by the permissions alone and has no say per account.
export async function serverAccess(env) {
  const s = await serverState(env);
  return { linked: s.linked, chat_off: s.chat_off, lv_off: s.lv_off, access: s.live?.access || {},
    roles: s.live?.roles ? { enabled: !!s.live.enabled, control: !!s.live.control } : null };
}

// GET /api/liveview: { places, may_save, server: { linked, chat_off, lv_off, version, edition, liveview, control, keys: { viewer, control } }, may_control, view, control }
//   places           the public locations and this account's own, from Admin → Liveview (src/live/places.js); may_save: they may add some
//   server.chat_off  not connected because the server's admin turned web chat off on a mod older than 2.8.0
//   server.lv_off    not connected, web chat off, on a mod from 2.8.0: Liveview is off in its config (serverState)
//   server.version   the mod's version, connected now or last heard from; edition 'fabric', 'paper', 'forge' or null
//   server.liveview  whether the server has Liveview at all (false: mod too old, or turned off)
//   server.control   whether the server lets the dashboard run commands
//   server.roles     whether its mod goes by the dashboard's permissions alone (2.22.0): no keys to enter
//   server.keys      which keys have been made in game
//   may_control      whether the dashboard allows this account controls (its "liveview_op" permission)
//   view, control    whether the server lets this account watch, and use controls
async function liveviewState(env, who) {
  const s = await serverState(env);
  return json({
    places: await placesOf(env, who),
    may_save: maySave(env, who.perms),
    server: {
      linked: s.linked,
      chat_off: s.chat_off,
      lv_off: s.lv_off,
      version: s.version,
      edition: s.edition,
      liveview: !!s.live?.enabled,
      old: s.linked && !s.live, // connected, but the mod doesn't know about Liveview (older than 2.0.0)
      control: !!s.live?.control,
      roles: !!s.live?.roles,
      keys: { viewer: !!s.live?.viewer_key, control: !!s.live?.control_key },
    },
    may_control: !!who.perms.liveview_op,
    ...grants(who.perms, who.email, s.live),
  });
}

// POST /api/liveview/unlock { level, key }: the mod checks the key and, if it's right, puts this account on
// the server's list.
async function unlock(request, env, url, who) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 2048) return json({ error: 'too large' }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  const level = body?.level;
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  if (!KEY_LEVELS.includes(level)) return json({ error: 'bad level' }, 400);
  if (!key || key.length > 256) return json({ error: 'wrong', reason: 'wrong' }, 403);
  // the dashboard's own lock first: the control key is no use to an account that isn't allowed controls here
  if (level === 'control' && !who.perms.liveview_op) return json({ error: 'not allowed', reason: 'not_allowed' }, 403);

  const s = await serverState(env);
  if (!s.linked && s.chat_off) return json({ error: 'The server’s admin has turned web chat off, and its mod needs 2.8.0 or newer for Liveview to work without it.', reason: 'off' }, 409);
  if (!s.linked && s.lv_off) return json({ error: 'Liveview is switched off in the mod’s config on the server (liveview=false).', reason: 'off' }, 409);
  if (!s.linked) return json({ error: "The server isn't connected right now.", reason: 'offline' }, 503);
  if (!s.live?.enabled) return json({ error: 'Liveview is off on the server.', reason: 'off' }, 409);
  // the control key is a second step: watching comes first
  if (level === 'control' && !grants(who.perms, who.email, s.live).view) return json({ error: 'Enter the viewer key first.', reason: 'locked' }, 403);

  const res = await link(env).fetch('https://link/liveview/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level, key, who: who.email }),
  });
  const r = await res.json().catch(() => ({}));
  if (!r.ok) {
    const reason = r.reason || 'offline';
    const status = { wrong: 403, limited: 429, not_set: 409, off: 409 }[reason] ?? 503;
    console.log(`liveview: ${who.email} was refused the ${level} key (${reason})`);
    return json({ error: reason, reason }, status);
  }
  console.log(`liveview: ${who.email} entered the ${level} key`);
  // the mod has put the account on its list and said so before answering
  return json({ ok: true, ...grants(who.perms, who.email, (await serverState(env)).live) });
}

// GET /api/liveview/assets/<sha256>.<png|json>: the game's textures and models, and players' skins, as the
// mod packed them. Named by their hash, so one that's been fetched once never needs the mod again.
async function asset(request, env, url, ctx) {
  const name = url.pathname.slice('/api/liveview/assets/'.length);
  if (!ASSET_NAME.test(name)) return json({ error: 'not found' }, 404);
  // kept per server: an asset came from that server's mod, and is only for those allowed to watch it
  const cacheKey = new Request(`${url.origin}/_server/${env.TENANT?.id ?? 'none'}/api/liveview/assets/${name}`);
  const cache = caches.default;
  let res = await cache.match(cacheKey);
  if (!res) {
    res = await relay(env).fetch(`https://relay/asset?name=${name}`);
    if (!res.ok) return json({ error: res.status === 404 ? 'not found' : 'The server isn’t connected.' }, res.status === 404 ? 404 : 503);
    res = new Response(res.body, {
      headers: { ...assetHeaders(name), 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
    const put = cache.put(cacheKey, res.clone());
    if (ctx) ctx.waitUntil(put); else await put;
  }
  // the edge keeps it for everyone who's allowed in; the browser keeps its own copy
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'private, max-age=31536000, immutable');
  for (const [k, v] of Object.entries(assetHeaders(name))) out.headers.set(k, v); // (one kept from before may say something else)
  return out;
}

// Everything under /api/liveview, for a signed-in user with the "liveview" permission.
export async function handleLiveview(request, env, url, who, ctx) {
  if (!who.perms?.liveview) return json({ error: 'forbidden' }, 403);
  if (env.LIVEVIEW_OFF === '1') return json({ error: 'This server’s admins have turned Liveview off.', reason: 'off' }, 403);
  // which backend's world, on a network (?backend=; public/js/dashboard/liveview.js asks for the one picked)
  const b = backendParam(url);
  env = { ...env, BACKEND: b ?? '' };
  if (!env.LIVEVIEW) return json({ error: 'not set up' }, 503);
  const path = url.pathname;

  if (path === '/api/liveview') {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    return liveviewState(env, who);
  }
  if (path === '/api/liveview/unlock') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return unlock(request, env, url, who);
  }
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);

  // Assets arrive in a burst (a few dozen files the first time a page opens), so that an account may
  // watch is remembered for a few seconds rather than looked up again for each file.
  const isAsset = path.startsWith('/api/liveview/assets/');
  if (isAsset && Date.now() - (mayWatch.get(who.email) || 0) < MAY_WATCH_MS) return asset(request, env, url, ctx);

  // the view itself: only for an account that may watch (grants)
  const s = await serverState(env);
  const g = grants(who.perms, who.email, s.live);
  if (!g.view) return json({ error: 'locked', reason: s.linked ? 'locked' : 'offline' }, s.linked ? 403 : 503);

  if (isAsset) {
    mayWatch.set(who.email, Date.now());
    if (mayWatch.size > 200) mayWatch.delete(mayWatch.keys().next().value);
    return asset(request, env, url, ctx);
  }
  if (path === '/api/liveview/ws') {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'expected a WebSocket' }, 426);
    // a page on another site could open a WebSocket here with the browser's login; only this page may
    const origin = request.headers.get('Origin');
    if (origin !== url.origin) return json({ error: 'wrong origin' }, 403);
    const watch = new Request('https://relay/watch', request);
    watch.headers.set('X-Viewer', JSON.stringify({ email: who.email }));
    return relay(env).fetch(watch);
  }
  return json({ error: 'not found' }, 404);
}

// GET /api/ingest/liveview (WebSocket) from the server mod.
export async function connectLiveview(request, env) {
  // the mod's key for this server was checked before the request got here (src/core/tenant.js)
  const denied = ingestDenied(env);
  if (denied) return denied;
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'expected a WebSocket' }, 426);
  if (!env.LIVEVIEW) return json({ error: 'not set up' }, 503);
  return relay(env).fetch(new Request('https://relay/mod', request));
}

// Close codes the page understands (4000-4999 are ours to define).
const CLOSE = {
  REPLACED: 4000, // a newer connection took this one's place
  BAD: 4400, // the page sent something the mod wouldn't take
  DENIED: 4403, // this account may not watch (any more): its permission here, or an older mod's list
  FULL: 4429, // too many pages watching
  SPENT: 4430, // the server has used up its Liveview hours for the week (src/usage/)
  SERVER_GONE: 4502, // the mod's connection ended (server stopped, key replaced, Liveview turned off)
  NO_SERVER: 4503, // the server isn't connected to the dashboard at all
  NO_ANSWER: 4504, // asked the server to connect and it didn't
};

// Passes frames between the mod's socket and the pages' sockets. Holds nothing about the world.
//
// The home page's server also has visitors here, apart from its admins (tag 'demo', attachment { demo: true, … }):
// demoseats.js looks after them, democopy.js after the copy for those who don't fit, and demokeep.js keeps that up to date.
//
// Sockets are told apart by their attachment: { mod: true } for the mod's, { v, email, armed } for a page's
// (v: its number on the mod's socket; armed: this page has controls switched on). Attachments survive the
// object going to sleep, so nothing else is kept.
//
// To the mod, as text (mod/…/relay/RelayLink.java has the other side):
//   o{"v":3,"who":"a@b.c","control":false}   g3   c{"v":3,"on":true}   m3 <the page's message>   a{"id":7,"name":"…"}
// and as bytes, what the copy has (3, src/live/demokeep.js) or a page has kept (4, passed on with its number put in).
// From the mod: "ping"; x{"v":3,"code":"…"} to drop a page; and binary frames, 0x01 (frames for pages:
// per page u16 v, u32 length, bytes, passed on as they are) and 0x02 (a piece of an asset).
export class LiveRelay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // one per server, named by its id; this.env is that server's (its database, its other objects)
    this.env = siblingEnv(env, ctx);
    this.pages = null; // v -> socket, rebuilt from the sockets themselves after a sleep
    this.assets = new Map(); // request id -> { chunks, size, resolve }
    this.nextAsset = 1;
    this.checked = Date.now(); // when its viewers' permissions were last looked at (recheck)
    this.seats = new DemoSeats(this);
    this.capture = new DemoCapture(this, this.seats);
    this.keep = new DemoKeeper(this, this.seats, this.capture);
  }

  // Someone whose Liveview permission was taken away stops watching, and someone who lost Liveview controls goes back
  // to watching only, within RECHECK_MS. Run by whatever comes through (fromMod, fromPage), so it costs nothing asleep.
  async recheck() {
    if (Date.now() - this.checked < RECHECK_MS) return;
    this.checked = Date.now();
    // or everyone does, when its admins switched the page off
    const off = this.env.TENANT && this.pageSockets().size ? await tenantStub(this.env.RAW, this.env.TENANT.id).liveviewSwitchedOff() : false;
    for (const [v, ws] of [...this.pageSockets()]) {
      const { email } = ws.deserializeAttachment();
      forgetPerms(this.env, email); // this isolate's copy may be from before the change
      const perms = await loadPerms(this.env, { email });
      const a = ws.deserializeAttachment(); // as it is now: it may have changed meanwhile
      if (off || !perms.liveview) {
        this.pageSockets().delete(v);
        try { this.mod()?.send(`g${v}`); } catch {}
        try { ws.close(CLOSE.DENIED, 'not allowed any more'); } catch {}
      } else if (a.armed && !perms.liveview_op) {
        ws.serializeAttachment({ ...a, armed: false });
        try { this.mod()?.send(`c${JSON.stringify({ v, on: false })}`); } catch {}
        this.tell(ws, { type: 'armed', on: false, reason: 'not_allowed' });
      }
    }
  }

  // The time the mod's connection has been open since it was last counted, added to what the server has used this week. Once that's
  // all there is, Liveview stops: admins are told, visitors go to the copy. A deploy or a crash loses the last few minutes, no more.
  async count(ws) {
    const a = ws.deserializeAttachment(), now = Date.now();
    this.counted = now;
    ws.serializeAttachment({ ...a, counted: now });
    if (!this.env.TENANT || !(await tenantStub(this.env.RAW, this.env.TENANT.id).noteLiveview((now - (a.counted ?? a.at)) / 1000))) return;
    this.seats.forget();
    this.capture.stop();
    this.keep.closeAll();
    for (const v of this.pageSockets().keys()) this.toMod(`g${v}`);
    this.closeAll(CLOSE.SPENT, 'this week’s Liveview hours are used up');
    await this.seats.turn(() => this.seats.settle());
  }

  mod() {
    let live = null;
    for (const ws of this.ctx.getWebSockets('mod')) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (!live || (ws.deserializeAttachment()?.at || 0) >= (live.deserializeAttachment()?.at || 0)) live = ws;
    }
    return live;
  }

  pageSockets() {
    if (!this.pages) {
      this.pages = new Map();
      for (const ws of this.ctx.getWebSockets('page')) {
        const a = ws.deserializeAttachment();
        if (a && ws.readyState === WebSocket.OPEN) this.pages.set(a.v, ws);
      }
    }
    return this.pages;
  }

  // Which of the mod's connections this is, by when it came in.
  modAt() {
    return this.mod()?.deserializeAttachment()?.at ?? 0;
  }

  toMod(text) {
    const mod = this.mod();
    if (mod) try { mod.send(text); } catch {}
  }

  // Asks the server to connect, over the web chat connection; false when it can't be asked.
  async askMod() {
    try {
      if (!(await (await link(this.env).fetch('https://link/liveview/open', { method: 'POST' })).json()).ok) return false;
    } catch (err) {
      console.error('liveview relay: asking the server to connect:', err.message);
      return false;
    }
    await this.ctx.storage.put('mod_due', Date.now() + WAIT_FOR_MOD_MS);
    await this.wake(Date.now() + WAIT_FOR_MOD_MS);
    return true;
  }

  // The one alarm there is, no later than `at`.
  async wake(at) {
    const set = await this.ctx.storage.getAlarm();
    if (!set || set > at) await this.ctx.storage.setAlarm(at);
  }

  // Whether the server's mod can show the home page's visitors round without giving anything away (mod 2.23.0). Never
  // assumed: an older mod would send them all an admin sees.
  async demoAble() {
    return !!(await this.demoLive());
  }

  // What such a mod said about itself, or null.
  async demoLive() {
    const { live } = await serverState(this.env);
    return live?.enabled && live.demo ? live : null;
  }

  // { type, bytes }, or { missing: true }, or {} when the server isn't connected or didn't answer.
  async getAsset(name) {
    const mod = this.mod();
    if (!mod) return {};
    const id = this.nextAsset++;
    const got = await new Promise((resolve) => {
      this.assets.set(id, { chunks: [], size: 0, resolve });
      setTimeout(() => resolve(null), ASSET_WAIT_MS);
      try { mod.send(`a${JSON.stringify({ id, name })}`); } catch { resolve(null); }
    });
    this.assets.delete(id);
    if (!got) return {};
    if (got.missing) return { missing: true };
    return { type: assetHeaders(name)['Content-Type'], bytes: new Uint8Array(await new Blob(got.chunks).arrayBuffer()) };
  }

  tell(ws, message) {
    try { ws.send(JSON.stringify(message)); } catch {}
  }

  closeAll(code, reason) {
    for (const ws of this.pageSockets().values()) {
      try { ws.close(code, reason); } catch {}
    }
    this.pages = new Map();
  }

  async fetch(request) {
    const url = new URL(request.url);

    // the server closed (src/accounts/closing.js): every connection ends, the mod's and the pages'
    if (url.pathname === '/drop' && request.method === 'POST') {
      for (const ws of this.ctx.getWebSockets()) {
        try { ws.close(CLOSE.SERVER_GONE, 'the server was closed'); } catch {}
      }
      this.pages = null;
      this.keep.closeAll();
      await Promise.all(this.keep.closing.values());
      await this.capture.forget();
      return new Response(null, { status: 204 });
    }

    if (url.pathname === '/mod') {
      for (const old of this.ctx.getWebSockets('mod')) {
        try { old.close(CLOSE.REPLACED, 'replaced by a newer connection'); } catch {}
      }
      const [client, server] = Object.values(new WebSocketPair());
      server.serializeAttachment({ mod: true, at: Date.now(), counted: Date.now() });
      this.counted = Date.now();
      this.ctx.acceptWebSocket(server, ['mod']);
      // everyone already waiting; each starts with controls off (its page switches them on again if they were)
      for (const [v, ws] of this.pageSockets()) {
        const a = ws.deserializeAttachment();
        if (a.armed) ws.serializeAttachment({ ...a, armed: false });
        try { server.send(`o${JSON.stringify({ v, who: a.email, control: false })}`); } catch {}
        this.tell(ws, { type: 'relay', state: 'up' });
      }
      console.log(`liveview relay: the server connected (${this.pageSockets().size} page(s) waiting)`);
      await this.ctx.storage.delete('mod_due');
      this.capture.stop();
      this.keep.closeAll();
      this.ctx.waitUntil(this.seats.modUp().then(() => this.capture.begin()));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/watch') {
      let viewer;
      try { viewer = JSON.parse(request.headers.get('X-Viewer') || ''); } catch { viewer = null; }
      if (!viewer?.email) return json({ error: 'forbidden' }, 403);
      const spent = this.env.TENANT ? await tenantStub(this.env.RAW, this.env.TENANT.id).noteLiveview().catch(() => false) : false;
      const [client, server] = Object.values(new WebSocketPair());
      if (spent) {
        this.ctx.acceptWebSocket(server, ['refused']);
        server.close(CLOSE.SPENT, 'this week’s Liveview hours are used up');
        return new Response(null, { status: 101, webSocket: client });
      }
      const pages = this.pageSockets();
      if (pages.size >= MAX_VIEWERS) {
        this.ctx.acceptWebSocket(server, ['refused']);
        server.close(CLOSE.FULL, 'too many pages are watching');
        return new Response(null, { status: 101, webSocket: client });
      }
      let v = 1;
      while (pages.has(v)) v++;
      server.serializeAttachment({ v, email: String(viewer.email).slice(0, 120), armed: false, at: Date.now() });
      this.ctx.acceptWebSocket(server, ['page']);
      pages.set(v, server);

      const mod = this.mod();
      if (mod) {
        try { mod.send(`o${JSON.stringify({ v, who: viewer.email, control: false })}`); } catch {}
        this.tell(server, { type: 'relay', state: 'up' });
      } else {
        const linked = await this.askMod();
        if (!linked) {
          pages.delete(v);
          server.close(CLOSE.NO_SERVER, 'the server is not connected');
        } else {
          this.tell(server, { type: 'relay', state: 'waiting' });
        }
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    // an asset, fetched from the mod in pieces
    if (url.pathname === '/asset') {
      const name = url.searchParams.get('name') || '';
      if (!this.mod() || !ASSET_NAME.test(name)) return json({ error: this.mod() ? 'not found' : 'not connected' }, this.mod() ? 404 : 503);
      const got = await this.getAsset(name);
      if (got.missing) return json({ error: 'not found' }, 404);
      if (!got.bytes) return json({ error: 'the server did not answer' }, 504);
      return new Response(got.bytes, { headers: assetHeaders(name) });
    }

    // the home page's visitors (src/live/demo.js, which only ever asks its own server's relay)
    if (url.pathname === '/demo/watch') {
      const res = await this.seats.watch(request, url);
      const next = await this.seats.next();
      if (next) await this.wake(next);
      return res;
    }
    if (url.pathname === '/demo/state') {
      const can = await this.seats.can();
      this.ctx.waitUntil(this.capture.nudge().catch((err) => console.error('liveview copy:', err.message)));
      return json({ live: can.ok, ...(await this.capture.state()) });
    }
    // and what its admins do with them (src/live/places.js): how far the copies are, one to be made again or let go of, or something changed
    if (url.pathname === '/demo/copies') return json(await this.forAdmins());
    // the ground around one, or (no place) all of them, is to be filled in now, `area` blocks out or as far as each is set to; stop: it isn't after all
    if (url.pathname === '/demo/fill' && request.method === 'POST') {
      this.seats.forget();
      const cfg = await this.seats.config(), one = url.searchParams.get('place'), stop = url.searchParams.get('stop') === '1';
      const area = Number(url.searchParams.get('area')) || null;
      for (const p of cfg?.places || []) if (!one || p.id === one) await (stop ? this.capture.fill(p.id, false) : this.capture.ask(cfg, p, area));
      if (stop && this.capture.run?.by === 'asked' && (!one || this.capture.run.place.id === one)) this.capture.stop();
      this.ctx.waitUntil(this.fillOn());
      return json(await this.forAdmins());
    }
    if (['/demo/changed', '/demo/again', '/demo/unload'].includes(url.pathname) && request.method === 'POST') {
      const id = url.searchParams.get('place') || '';
      forgetDemo(); // this isolate's copy of the setting is from before
      this.seats.forget();
      this.keep.closeAll(); // with what they had to put in the copies, before any of those goes
      await Promise.all(this.keep.closing.values());
      if (url.pathname === '/demo/again') {
        await this.capture.again(id);
        const cfg = await this.seats.config(), place = cfg?.places.find((p) => p.id === id);
        if (place) await this.capture.ask(cfg, place, Number(url.searchParams.get('area')) || null);
      }
      // all of one's copy goes, or what's past `keep` blocks
      if (url.pathname === '/demo/unload') await this.capture.unload(id, Number(url.searchParams.get('keep')) || 0);
      await this.capture.changed();
      const { ok } = await this.seats.can();
      await this.seats.changed({ live: ok, of: SEATS, ...(await this.capture.state()) });
      this.ctx.waitUntil(this.fillOn());
      return json(await this.forAdmins());
    }

    // what the copies here take, for the server's usage (src/usage/meter.js)
    if (url.pathname === '/bytes') return json({ bytes: await this.capture.bytes() });

    if (url.pathname === '/state') {
      return json({ server: !!this.mod(), pages: [...this.pageSockets().values()].map((ws) => { const a = ws.deserializeAttachment(); return { email: a.email, armed: !!a.armed }; }) });
    }
    return json({ error: 'not found' }, 404);
  }

  // What Admin → Liveview shows: how far the copies are and what they take, who's watching, and what's in the way of anyone doing so.
  async forAdmins() {
    const cfg = await this.seats.config(), can = await this.seats.can();
    const used = await this.capture.bytes();
    return { copies: await this.capture.progress(), watching: this.seats.liveSockets().size, can: can.copy ? 'ok' : can.why === 'busy' ? 'busy' : 'offline', eyes: !!can.eyes, room: cfg ? { used, of: cfg.room } : null };
  }

  // Goes on filling in the copies if there's any left to, and sees to it that it's looked at again.
  async fillOn() {
    try {
      await this.capture.nudge();
      const next = await this.capture.next();
      if (next) await this.wake(next);
    } catch (err) { console.error('liveview copy:', err.message); }
  }

  // Pages that have waited too long for the server to connect are told so; and the home page's line is looked at.
  async alarm() {
    const due = await this.ctx.storage.get('mod_due');
    if (due && Date.now() >= due - 100) {
      await this.ctx.storage.delete('mod_due');
      if (!this.mod()) {
        if (this.pageSockets().size) console.log('liveview relay: the server did not connect in time');
        this.closeAll(CLOSE.NO_ANSWER, 'the server did not answer');
        await this.seats.modGone();
      }
    } else if (due) await this.wake(due);
    await this.seats.tick();
    await this.fillOn();
    const next = await this.seats.next();
    if (next) await this.wake(next);
  }

  async webSocketMessage(ws, message) {
    const a = ws.deserializeAttachment() || {};
    this.ctx.waitUntil(this.recheck().catch((err) => console.error('liveview recheck:', err.message)));
    if (a.mod) return this.fromMod(ws, message);
    if (a.demo) return this.fromVisitor(ws, a, message);
    if (a.v == null) return;
    return this.fromPage(ws, a, message);
  }

  async fromVisitor(ws, a, message) {
    if (typeof message !== 'string' || message.length > MAX_VISITOR_MESSAGE) {
      try { ws.close(CLOSE.BAD, 'bad message'); } catch {}
      return;
    }
    await this.seats.fromPage(ws, a, message);
  }

  fromMod(ws, message) {
    this.counted ??= ws.deserializeAttachment().counted ?? Date.now(); // (it slept)
    if (Date.now() - this.counted > COUNT_MS) this.ctx.waitUntil(this.count(ws).catch((err) => console.error('liveview usage:', err.message)));
    if (typeof message === 'string') {
      if (message === 'ping') {
        try { ws.send('pong'); } catch {}
      } else if (message[0] === 'x') {
        // the mod won't take what this page sent, or isn't letting anyone watch
        let m;
        try { m = JSON.parse(message.slice(1)); } catch { return; }
        if (m?.v === CAPTURE_V) return this.capture.stop();
        if (m?.v >= KEEP_V) return this.keep.refused(m.v);
        if (m?.v >= FIRST_V) return this.seats.refused(m.v, m.code);
        const page = this.pageSockets().get(m?.v);
        if (page) {
          this.pageSockets().delete(m.v);
          const code = m.code === 'off' ? CLOSE.SERVER_GONE : m.code === 'denied' ? CLOSE.DENIED : CLOSE.BAD;
          try { page.close(code, String(m.code || 'refused').slice(0, 60)); } catch {}
        }
      }
      return;
    }
    const bytes = new Uint8Array(message);
    if (bytes.length < 1) return;
    if (bytes[0] === 1) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const pages = this.pageSockets();
      const visitors = this.seats.liveSockets();
      let at = 1;
      while (at + 6 <= bytes.length) {
        const v = view.getUint16(at);
        const length = view.getUint32(at + 2);
        at += 6;
        if (at + length > bytes.length) break;
        const from = v < FIRST_V ? pages : visitors;
        const page = from.get(v);
        if (page) {
          try { page.send(bytes.subarray(at, at + length)); } catch { from.delete(v); }
        } else if (v === CAPTURE_V) this.capture.frames(bytes.subarray(at, at + length));
        else if (v >= KEEP_V) this.keep.frames(v, bytes.subarray(at, at + length));
        at += length;
      }
    } else if (bytes[0] === 2 && bytes.length >= 8) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const job = this.assets.get(view.getUint32(1));
      if (!job) return;
      const flags = bytes[5];
      const typeLength = view.getUint16(6);
      if (8 + typeLength > bytes.length) return;
      if (flags & 2) return job.resolve({ missing: true });
      // (the type it gives is passed over: src/core/util.js assetHeaders)
      const chunk = bytes.slice(8 + typeLength);
      job.size += chunk.length;
      if (job.size > MAX_ASSET_BYTES) return job.resolve(null);
      job.chunks.push(chunk);
      if (flags & 1) job.resolve(job);
    }
  }

  async fromPage(ws, a, message) {
    // which sections it has kept from before, for the mod to leave out: 4, u16 viewer, … The number is this side's to give.
    if (typeof message !== 'string' && message.byteLength >= 12 && message.byteLength <= MAX_KEPT_MESSAGE && new Uint8Array(message)[0] === 4) {
      new DataView(message).setUint16(1, a.v);
      const mod = this.mod();
      if (mod) try { mod.send(message); } catch {}
      return;
    }
    if (typeof message !== 'string' || message.length > MAX_PAGE_MESSAGE) {
      try { ws.close(CLOSE.BAD, 'bad message'); } catch {}
      return;
    }
    // switching controls on or off is decided here (it's about the account); the mod is told the result
    if (message.includes('"arm"')) {
      let m;
      try { m = JSON.parse(message); } catch { m = null; }
      if (m?.type === 'arm') {
        let on = m.on === true;
        let reason = null;
        if (on) {
          // Looked up every time, never remembered: the account may have been allowed controls since this
          // page connected, or lost them (in its permissions here, or on an older mod's list).
          const [s, perms] = await Promise.all([serverState(this.env), loadPerms(this.env, { email: a.email })]);
          if (!grants(perms, a.email, s.live).control) { on = false; reason = perms.liveview_op ? 'locked' : 'not_allowed'; }
        }
        a.armed = on;
        ws.serializeAttachment(a);
        const mod = this.mod();
        if (mod) try { mod.send(`c${JSON.stringify({ v: a.v, on })}`); } catch {}
        this.tell(ws, { type: 'armed', on, ...(reason ? { reason } : {}) });
        return;
      }
    }
    const mod = this.mod();
    if (mod) try { mod.send(`m${a.v} ${message}`); } catch {}
  }

  async gone(ws, code, reason) {
    const a = ws.deserializeAttachment() || {};
    if (a.mod) {
      this.ctx.waitUntil(this.count(ws).catch((err) => console.error('liveview usage:', err.message)));
      if (this.mod()) return; // a newer connection already replaced it
      console.log(`liveview relay: the server's connection ended (${code}${reason ? `: ${reason}` : ''})`);
      for (const job of this.assets.values()) job.resolve(null);
      this.closeAll(CLOSE.SERVER_GONE, String(reason || 'the server disconnected').slice(0, 100));
      this.capture.stop();
      this.keep.closeAll();
      await this.seats.modGone();
      return;
    }
    if (a.demo) {
      await this.seats.closed(ws, code);
      const next = await this.seats.next();
      if (next) await this.wake(next);
      return;
    }
    if (a.v == null) return;
    const pages = this.pageSockets();
    const now = pages.get(a.v);
    if (now && now !== ws) return; // its number is already another page's: the mod was told when this one was put out
    pages.delete(a.v);
    const mod = this.mod();
    if (mod) try { mod.send(`g${a.v}`); } catch {}
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closed'); } catch {}
    await this.gone(ws, code, reason);
  }

  async webSocketError(ws) {
    try { ws.close(1011, 'error'); } catch {}
    await this.gone(ws, 1011, 'error');
  }
}
