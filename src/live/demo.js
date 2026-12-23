// The home page's Liveview: what its page asks for. The real server (HOME_SERVER, src/site/home.js) near a few chosen
// places, or a copy of it. Who gets which is src/live/demoseats.js; the copy is src/live/democopy.js; both run in that server's
// LiveRelay (src/live/liveview.js).
//
//   GET  /api/site/demo                       { live, places: [{ id, name, copy: { v, atlas, radius, x, y, z } | null }], may, of }
//                                             may: what visitors may do (src/live/democonfig.js MAY); a copy's atlas: the textures it's drawn with
//   GET  /api/site/demo/ws?place=&token=      the page's WebSocket (demoseats.js says what goes over it)
//   GET  /api/site/demo/assets/<name>         a texture, model file or skin
//   GET  /api/site/demo/copy/<place>/<v>/<x>.<z>[.<n>]   a tile of the copy: 4 by 4 columns; n: as it was changed for the nth time
//
// Which places, and where they are, is a private setting: src/live/democonfig.js.
import { ipKey, limit, tooMany } from '../core/limiter.js';
import { json } from '../core/util.js';
import { homeDemo, OVERWORLD, SEATS } from './democonfig.js';
import { copyStub, TILE, whole } from './democopy.js';

const ASSET_NAME = /^[0-9a-f]{64}\.(png|json)$/;
const SEEN_BLOCKS = 160; // from the edge of where they may go, the 8 chunks a page shows and a little over
const YEAR = 'public, max-age=31536000, immutable';

const relay = (env, cfg) => env.LIVEVIEW.get(env.LIVEVIEW.idFromName(cfg.server));

let state = { at: 0, for: '', value: null };
export const demoStateFresh = () => { state = { at: 0, for: '', value: null }; }; // for the tests

async function demoState(env, cfg, ms = 10_000) {
  if (state.for !== cfg.server || Date.now() - state.at > ms) {
    const res = await relay(env, cfg).fetch('https://relay/demo/state');
    state = { at: Date.now(), for: cfg.server, value: await res.json() };
  }
  return state.value;
}

// Every hour (src/index.js scheduled): goes on making the copy, if there's any left to make.
export async function continueCopy(env) {
  const cfg = await homeDemo(env);
  if (cfg) await relay(env, cfg).fetch('https://relay/demo/state');
}

export async function handleDemo(request, env, url, ctx) {
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  const p = url.pathname.slice('/api/site/demo'.length);
  const cfg = await homeDemo(env);
  if (p === '') {
    const s = cfg ? await demoState(env, cfg).catch(() => null) : null;
    // nothing to show at all until the server's mod can (2.23.0) or some of the copy is there
    if (!s || (!s.live && !s.places.some((x) => x.copy))) return json({ live: false, places: [] });
    return json({ live: s.live, of: SEATS, may: s.may, places: s.places, atlas: s.atlas });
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
    if (url.searchParams.get('tiles') === '1') to.searchParams.set('tiles', '1');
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
  const hit = await cache.match(key);
  if (hit) return hit;
  let body = null, type = 'application/octet-stream', keep = YEAR;

  if (p.startsWith('/assets/')) {
    const name = p.slice('/assets/'.length);
    if (!ASSET_NAME.test(name)) return json({ error: 'not found' }, 404);
    const kept = await copyStub(env, cfg.server, 'textures').asset(name);
    if (kept) ({ type, bytes: body } = kept);
    else {
      const res = await relay(env, cfg).fetch(`https://relay/asset?name=${name}`);
      if (!res.ok) return json({ error: res.status === 404 ? 'not found' : 'The server isn’t connected.' }, res.status === 404 ? 404 : 503);
      type = res.headers.get('Content-Type') || type;
      body = await res.arrayBuffer();
    }
  } else {
    const m = tile;
    if (!m) return json({ error: 'not found' }, 404);
    const find = async (ms) => (await demoState(env, cfg, ms)).places.find((x) => x.id === m[1]);
    // A number that hasn't been reached is refused: what's there now would be kept under it, and shown when it has.
    const early = (at) => Number(m[5] || 0) > (at?.copy?.edits?.[`${m[3]}.${m[4]}`] || 0);
    let place = await find();
    const other = (at) => at?.copy?.v !== Number(m[2]);
    if (other(place) || early(place)) place = await find(1_000); // it may be newer than what's remembered here
    if (other(place) || early(place)) return json({ error: 'not found' }, 404);
    body = await copyStub(env, cfg.server, `${place.id}:${place.copy.v}`).tile(Number(m[3]), Number(m[4]));
    // at the edge of a copy still being made, a tile may be missing some of its columns yet
    if (!whole(place.copy, Number(m[3]), Number(m[4]))) keep = 'public, max-age=60';
  }
  const res = new Response(body, { headers: { 'Content-Type': type, 'Cache-Control': keep, 'X-Content-Type-Options': 'nosniff' } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
