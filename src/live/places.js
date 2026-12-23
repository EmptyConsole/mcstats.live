// Admin → Liveview: the locations a server's admins can jump to in Liveview (its Locations button), and, for the one server the
// home page shows (HOME_SERVER), which of them its visitors have and what those visitors may do.
//
//   GET  /api/admin/liveview   { places, max, home, copies?, watching? }
//        places    [{ id, name, dimension, x, y, z, yaw?, pitch?, backend?, public? }]
//        home      null, or on the home page's server { live, radius, min, most, may: { inventories, chests, follow, coordinates }, can }
//        copies    { <place id>: { radius, done, old } } (src/live/democopy.js); watching: visitors on the real server now
//   POST /api/admin/liveview   { action, … }, answered with the same
//        save      { place }: a new one without an id, else that one
//        remove    { id }
//        order     { ids }: all of them, as they're to be; the home page's visitors start at the first public one
//        home      { live, radius, may }: any of them
//        again     { id }: the copy of it is made afresh
//
// Each server's are its LIVE_PLACES setting. The home page's server has them in the DIRECTORY's home_demo setting instead, the
// one its public Liveview goes by (src/live/democonfig.js), so there's only ever one list. They're coordinates: only an admin
// who may also use Liveview, which shows coordinates anyway, gets this page; and on the home page's server only those who run
// it, since what's here is for anyone on the internet.
//
// What a visitor may do is held to by the relay (src/live/demoseats.js) and the mod (mod/…/hub/Demo.java), which never takes a command or an
// item move from one, or lets one further than RADIUS, whatever is set here. Following a player is only the page's to refuse.
import { canManage, loadPerms } from '../accounts/roles.js';
import { limit, tooMany } from '../core/limiter.js';
import { json } from '../core/util.js';
import { cleanBackend } from '../stats/backends.js';
import { forgetDemo, MAX_PLACES, MAY, mayOf, MIN_REACH, OVERWORLD, PLACE_ID, RADIUS, reachOf } from './democonfig.js';

const DIMENSION = /^[a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,128}$/;
const isHome = (env) => !!env.RAW?.HOME_SERVER && env.TENANT?.slug === env.RAW.HOME_SERVER;
const homeText = (env) => env.RAW.DIRECTORY.prepare("SELECT value FROM site_settings WHERE key = 'home_demo'").first('value');
const parsed = (text) => { try { return JSON.parse(text) || null; } catch { return null; } };

// The home page's setting, if it's this server's: { text, value }
async function homeSetting(env) {
  const text = await homeText(env), value = parsed(text);
  return { text, value: value?.server === env.TENANT.slug ? value : { server: env.TENANT.slug, live: true, rev: 1, places: [] } };
}

// What Liveview's own page gets: this backend's, on a network.
export async function placesOf(env) {
  try {
    const all = isHome(env) ? (await homeSetting(env)).value.places : parsed(env.LIVE_PLACES);
    return (all || []).filter((p) => (p.backend || '') === (env.BACKEND || ''))
      .map(({ id, name, dimension, x, y, z, yaw, pitch }) => ({ id, name, dimension: dimension || OVERWORLD, x, y, z, yaw, pitch }));
  } catch (err) {
    console.error('liveview places:', err.message);
    return [];
  }
}

// A place as it was typed, checked: { place }, or { error }.
function cleanPlace(p) {
  const name = typeof p?.name === 'string' ? p.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 32) return { error: 'Give the location a name, 32 letters at most.' };
  const dimension = p.dimension || OVERWORLD;
  if (typeof dimension !== 'string' || !DIMENSION.test(dimension)) return { error: 'That isn’t a dimension.' };
  const { x, y, z } = p;
  if (![x, y, z].every(Number.isFinite) || Math.abs(x) > 3e7 || Math.abs(z) > 3e7 || Math.abs(y) > 2048) return { error: 'X, Y and Z have to be numbers inside the world.' };
  const to2 = (n) => Math.round(n * 100) / 100;
  const place = { name, dimension, x: to2(x), y: to2(y), z: to2(z) };
  if (Number.isFinite(p.yaw)) place.yaw = to2((((p.yaw + 180) % 360) + 360) % 360 - 180);
  if (Number.isFinite(p.pitch)) place.pitch = to2(Math.max(-90, Math.min(90, p.pitch)));
  const backend = p.backend ? cleanBackend(p.backend) : '';
  if (backend == null) return { error: 'That isn’t one of the network’s servers.' };
  if (backend) place.backend = backend;
  return { place };
}

// An id for the page's address and the copy: the name, and some letters so that one that's moved is another place.
function newId(name, taken) {
  const word = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 16).replace(/-+$/, '') || 'place';
  for (;;) {
    const id = `${word}-${crypto.randomUUID().slice(0, 5)}`;
    if (PLACE_ID.test(id) && !taken.has(id)) return id;
  }
}

const moved = (a, b) => ['x', 'y', 'z'].some((k) => a[k] !== b[k]) || (a.dimension || OVERWORLD) !== b.dimension || (a.backend || '') !== (b.backend || '');

// The setting with one thing changed, or { error, status }.
function change(value, b, home) {
  const places = value.places || [];
  const at = places.findIndex((p) => p.id === b.id);
  switch (b.action) {
    case 'save': {
      const { place, error } = cleanPlace(b.place);
      if (error) return { error };
      const i = b.place.id == null ? -1 : places.findIndex((p) => p.id === b.place.id);
      if (b.place.id != null && i < 0) return { error: 'That location is gone. Reload the page.', status: 404 };
      if (i < 0 && places.length >= MAX_PLACES) return { error: `There can be ${MAX_PLACES} locations. Remove one first.` };
      if (home) place.public = b.place.public === true;
      const taken = new Set(places.map((p) => p.id));
      // one that's been moved is a new place to the home page: its copy is of somewhere else
      place.id = i >= 0 && !moved(places[i], place) ? places[i].id : newId(place.name, taken);
      return { value: { ...value, places: i < 0 ? [...places, place] : places.with(i, place) } };
    }
    case 'remove':
      return at < 0 ? { value } : { value: { ...value, places: places.toSpliced(at, 1) } };
    case 'order': {
      const next = Array.isArray(b.ids) ? b.ids.map((id) => places.find((p) => p.id === id)) : [];
      if (next.length !== places.length || next.includes(undefined) || new Set(next).size !== next.length) return { error: 'The locations have changed since. Try again.', status: 409 };
      return { value: { ...value, places: next } };
    }
    case 'home': {
      if (!home) return { error: 'Only the server on the home page has visitors.', status: 404 };
      const next = { ...value };
      if (b.live !== undefined) { if (typeof b.live !== 'boolean') return { error: 'bad live' }; next.live = b.live; }
      if (b.radius !== undefined) {
        if (!Number.isFinite(b.radius) || b.radius < MIN_REACH || b.radius > RADIUS) return { error: `The distance has to be ${MIN_REACH} to ${RADIUS} blocks.` };
        next.radius = Math.round(b.radius);
      }
      if (b.may !== undefined) {
        if (!b.may || typeof b.may !== 'object' || !Object.entries(b.may).every(([k, v]) => k in MAY && typeof v === 'boolean')) return { error: 'bad permission' };
        next.may = { ...mayOf(value.may), ...b.may };
      }
      return { value: next };
    }
    default:
      return { error: 'bad action' };
  }
}

export const maySave = (env, perms) => !!(perms?.admin && perms.liveview && (!isHome(env) || canManage(perms)));

// t: the Tenant (src/core/tenant.js)
export async function handlePlaces(t, request, url, who) {
  const env = t.serverEnv(), home = isHome(env);
  if (!maySave(env, await loadPerms(env, who))) return json({ error: 'forbidden' }, 403);
  const relay = async (path, method = 'GET') => {
    try {
      const res = await env.LIVEVIEW.get(env.LIVEVIEW.idFromName('server')).fetch(`https://relay${path}`, { method });
      return res.ok ? await res.json() : {};
    } catch (err) {
      console.error('liveview places:', err.message);
      return {};
    }
  };
  const answer = (value, more = {}) => json({
    places: (value?.places || []).map((p) => ({ ...p, dimension: p.dimension || OVERWORLD, ...(home && { public: p.public !== false }) })),
    max: MAX_PLACES,
    home: home ? { live: value.live !== false, radius: reachOf(value.radius), min: MIN_REACH, most: RADIUS, may: mayOf(value.may) } : null,
    ...more,
  });

  if (request.method === 'GET') {
    if (!home) return answer({ places: parsed(env.LIVE_PLACES) });
    return answer((await homeSetting(env)).value, await relay('/demo/copies'));
  }
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  let b;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return json({ error: 'too large' }, 413);
    b = JSON.parse(raw);
  } catch {
    b = null;
  }
  if (!b || typeof b !== 'object') return json({ error: 'bad json' }, 400);
  const few = await limit(env.RAW, [[`live-places:${env.TENANT.id}`, 120, 600]]);
  if (!few.ok) return tooMany(few.retry);

  if (!home) {
    const r = change({ places: parsed(env.LIVE_PLACES) || [] }, b, false);
    if (r.error) return json({ error: r.error }, r.status || 400);
    t.put('LIVE_PLACES', r.value.places.length ? JSON.stringify(r.value.places) : null);
    t.load();
    return answer(r.value);
  }

  const { text, value } = await homeSetting(env);
  if (b.action === 'again') {
    if (!value.places?.some((p) => p.id === b.id)) return json({ error: 'That location is gone. Reload the page.' }, 404);
    console.log(`liveview: ${who.email} had the copy of ${b.id} made again`);
    return answer(value, await relay(`/demo/again?place=${encodeURIComponent(b.id)}`, 'POST'));
  }
  const r = change(value, b, true);
  if (r.error) return json({ error: r.error }, r.status || 400);
  // only over what was read: two admins at once don't undo each other
  const next = JSON.stringify(r.value), now = Math.floor(Date.now() / 1000);
  const done = text == null
    ? await env.RAW.DIRECTORY.prepare("INSERT OR IGNORE INTO site_settings (key, value, set_by, set_at) VALUES ('home_demo', ?1, ?2, ?3)").bind(next, who.email, now).run()
    : await env.RAW.DIRECTORY.prepare("UPDATE site_settings SET value = ?1, set_by = ?2, set_at = ?3 WHERE key = 'home_demo' AND value = ?4").bind(next, who.email, now, text).run();
  if (!done.meta.changes) return json({ error: 'Someone else changed this at the same moment. Try again.' }, 409);
  forgetDemo();
  console.log(`liveview: ${who.email} changed the home page’s Liveview (${b.action}${b.action === 'home' ? ` ${JSON.stringify({ live: b.live, radius: b.radius, may: b.may })}` : ''})`);
  // Telling everyone who's watching can take seconds. The order and the permissions are saved already, so those are answered at once
  // and told behind, one after another so that the last change is the last heard.
  const told = t.liveTold = (t.liveTold || Promise.resolve()).then(() => relay('/demo/changed', 'POST'));
  if (b.action === 'home' || b.action === 'order') { t.ctx.waitUntil(told); return answer(r.value); }
  return answer(r.value, await told);
}
