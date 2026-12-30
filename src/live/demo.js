// Liveview for visitors: what its page asks for. The real server near a few chosen places, or a copy of it. Who gets which is
// src/live/demoseats.js; the copy is src/live/democopy.js; both run in that server's LiveRelay (src/live/liveview.js).
//
// There are two doors to the same room. The home page shows one server (HOME_SERVER, src/site/home.js) to anyone:
//
//   GET  /api/site/demo                       { live, places: [{ id, name, copy: { v, atlas, radius, x, y, z } | null }], may, of }
//                                             may: what visitors may do (src/live/democonfig.js MAY); a copy's atlas: the textures it's drawn with
//   GET  /api/site/demo/ws?place=&token=      the page's WebSocket (demoseats.js says what goes over it)
//   GET  /api/site/demo/assets/<name>         a texture, model file or skin
//   GET  /api/site/demo/copy/<place>/<v>/<x>.<z>[.<n>]   a tile of the copy: 4 by 4 columns; n: as it was changed for the nth time
//
// and a server's own pages have theirs, for whoever may see the server at all, once its admins switched visitors on (Admin → Liveview):
//
//   GET  /<server>/api/visit[/…]              the same four; ?backend= says which of a network's worlds (its first, if it's left out)
//
// Which places, and where they are, is a private setting: src/live/democonfig.js.
import { ipKey, limit, tooMany } from '../core/limiter.js';
import { assetHeaders, json } from '../core/util.js';
import { backendParam, liveName } from '../stats/backends.js';
import { homeDemo, OVERWORLD, SEATS, visitedBackends, visitorsFrom } from './democonfig.js';
import { copyStub, inCopy, TILE, whole } from './democopy.js';

const ASSET_NAME = /^[0-9a-f]{64}\.(png|json)$/;
const SEEN_BLOCKS = 160; // from the edge of where they may go, the 8 chunks a page shows and a little over
const YEAR = 'public, max-age=31536000, immutable';

// env: the Worker's own. A network's backend has its own relay, named as scoped() and liveName() would (src/core/tenantenv.js).
const relayName = (cfg) => (cfg.backend ? `${cfg.server}:${liveName(cfg.backend)}` : cfg.server);
const relay = (env, cfg) => env.LIVEVIEW.get(env.LIVEVIEW.idFromName(relayName(cfg)));

const states = new Map(); // relayName -> { at, value }
const asked = new Map(); // relayName -> the answer on its way
export const demoStateFresh = () => states.clear();

async function demoState(env, cfg, ms = 10_000) {
  const name = relayName(cfg), had = states.get(name);
  if (had && Date.now() - had.at < ms) return had.value;
  if (!asked.has(name)) asked.set(name, relay(env, cfg).fetch('https://relay/demo/state').then((r) => r.json()).finally(() => asked.delete(name)));
  const value = await asked.get(name);
  states.delete(name);
  states.set(name, { at: Date.now(), value });
  if (states.size > 50) states.delete(states.keys().next().value);
  return value;
}

// Every hour (src/index.js scheduled): goes on making the home page's copy, if there's any left to make. (A relay sees to its own
// after that: src/live/liveview.js fillOn.)
export async function continueCopy(env) {
  const cfg = await homeDemo(env);
  if (cfg) await relay(env, cfg).fetch('https://relay/demo/state');
}

export async function handleDemo(request, env, url, ctx) {
  return serve(request, env, url, ctx, await homeDemo(env), url.pathname.slice('/api/site/demo'.length));
}

// Which of a server's worlds its visitors can look at, for its page and for what that asks: backends' ids, '' for a single server's.
export async function visitedWorlds(raw, tenant, settings) {
  if (settings.LIVEVIEW_OFF === '1') return [];
  return (await homeDemo(raw))?.server === tenant.id ? [''] : visitedBackends(settings);
}

// env: the server's own (src/core/tenantenv.js). Whoever gets here may see its pages.
export async function handleVisit(request, env, url, ctx) {
  const home = await homeDemo(env.RAW), ours = home?.server === env.TENANT.id;
  const backends = await visitedWorlds(env.RAW, env.TENANT, env), asked = backendParam(url);
  const b = asked == null ? backends[0] : asked;
  const cfg = backends.includes(b) ? (ours ? home : visitorsFrom(env, env.TENANT.id, b)) : null;
  return serve(request, env.RAW, url, ctx, cfg, url.pathname.slice('/api/visit'.length), { backends });
}

// env: the Worker's own; cfg: which server and places, or null for none. own: it's asked from the server's pages: { backends }.
async function serve(request, env, url, ctx, cfg, p, own = null) {
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  if (p === '') {
    const s = cfg ? await demoState(env, cfg).catch(() => null) : null;
    const more = own && { backends: own.backends, backend: cfg?.backend ?? '' };
    // nothing to show at all until the server's mod can (2.23.0) or some of the copy is there
    if (!s || (!s.live && !s.places.some((x) => x.copy))) return json({ live: false, places: [], ...more });
    return json({ live: s.live, of: SEATS, may: s.may, places: s.places, atlas: s.atlas, ...more });
  }
  if (!cfg) return json({ error: 'not found' }, 404);

  if (p === '/ws') {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'expected a WebSocket' }, 426);
    if (request.headers.get('Origin') !== url.origin) return json({ error: 'wrong origin' }, 403);
    const ip = await ipKey(env, request);
    const few = await limit(env, [[`home-demo:${ip}`, 60, 300]]);
    if (!few.ok) return tooMany(few.retry);
    const to = new URL('https://relay/demo/watch');
    to.searchParams.set('place', url.searchParams.get('place') || '');
    to.searchParams.set('token', (url.searchParams.get('token') || '').slice(0, 64));
    if (url.searchParams.get('tiles') === '2') to.searchParams.set('tiles', '2');
    const watch = new Request(to, request);
    watch.headers.delete('Cookie'); // who they are makes no difference here
    watch.headers.set('X-Demo', JSON.stringify({ ip }));
    return relay(env, cfg).fetch(watch);
  }

  // A tile is only for as far as visitors may see from where they may go, at a location they have.
  const tile = /^\/copy\/([a-z0-9-]{1,24})\/(\d{1,9})\/(-?\d{1,3})\.(-?\d{1,3})(?:\.([1-9]\d{0,8}))?$/.exec(p);
  if (p.startsWith('/copy/')) {
    const far = tile && Math.max(...[tile[3], tile[4]].map(Number).map((t) => Math.max(t, -t - 1) * TILE * 16));
    if (!tile || far > cfg.radius + SEEN_BLOCKS || !cfg.places.some((x) => x.id === tile[1] && x.dimension === OVERWORLD)) return json({ error: 'not found' }, 404);
  }

  // The rest never changes once it's there (a texture is named by its hash, a tile by the copy it's of), so Cloudflare's
  // cache answers nearly all of it.
  const cache = caches.default;
  const key = new Request(`${url.origin}/_server/${cfg.server}/api/site/demo${p}`);
  const asset = p.startsWith('/assets/') ? p.slice('/assets/'.length) : null;
  if (asset != null && !ASSET_NAME.test(asset)) return json({ error: 'not found' }, 404);
  // Cloudflare keeps it for everyone; what's sent for a server's own page, which not everyone may see, is for that browser only
  const out = (res) => {
    if (!own && !asset) return res;
    const mine = new Response(res.body, res);
    if (asset) for (const [k, v] of Object.entries(assetHeaders(asset))) mine.headers.set(k, v); // (one kept from before may say something else)
    if (own) mine.headers.set('Cache-Control', res.headers.get('Cache-Control').replace('public', 'private'));
    return mine;
  };
  const hit = await cache.match(key);
  if (hit) return out(hit);
  let body = null, keep = YEAR;

  if (asset) {
    const kept = await copyStub(env, cfg.server, cfg.backend ? `textures:${cfg.backend}` : 'textures').asset(asset);
    if (kept) body = kept.bytes;
    else {
      const res = await relay(env, cfg).fetch(`https://relay/asset?name=${asset}`);
      if (!res.ok) return json({ error: res.status === 404 ? 'not found' : 'The server isn’t connected.' }, res.status === 404 ? 404 : 503);
      body = await res.arrayBuffer();
    }
  } else {
    const m = tile;
    if (!m) return json({ error: 'not found' }, 404);
    const find = async (ms) => (await demoState(env, cfg, ms)).copies[m[1]];
    const tx = Number(m[3]), tz = Number(m[4]), n = Number(m[5] || 0);
    // A number that hasn't been reached is refused: what's there now would be kept under it, and shown when it has.
    const early = (at) => n > (at?.edits[`${m[3]}.${m[4]}`] || 0);
    let copy = await find();
    const other = (at) => at?.v !== Number(m[2]);
    if (other(copy) || early(copy)) copy = await find(0); // it may be newer than what's remembered here
    if (other(copy) || early(copy)) return json({ error: 'not found' }, 404);
    body = await copyStub(env, cfg.server, `${m[1]}:${copy.at ?? copy.v}`).tile(tx, tz);
    // One that's been given a number gets another each time anything in it changes. Without one, at the edge of a copy still
    // being filled in, a tile may be missing some of its columns yet.
    if (!whole(copy, tx, tz) && !(n && inCopy(copy, tx, tz))) keep = 'public, max-age=60';
  }
  const res = new Response(body, { headers: { ...(asset ? assetHeaders(asset) : { 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' }), 'Cache-Control': keep } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return out(res);
}
