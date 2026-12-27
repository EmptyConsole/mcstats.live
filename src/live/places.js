// Admin → Liveview: the locations an admin can jump to in Liveview (its Locations button), which of them the server's visitors have
// too, what those visitors may do, and how the ground they see is kept in Cloudflare.
//
// A location is its account's own (`by`, never sent to a page): no other admin sees it or can change it. Made public it's the
// server's, for all its admins and visitors, and whoever takes it back from the public has it as their own. Those saved before
// locations had an account are the owners', since nothing says who saved them. An account's go with it when it's off the server.
//
//   GET  /api/admin/liveview   { places, max, home, visitors, copies?, watching?, can?, room? }
//        places    [{ id, name, dimension, x, y, z, yaw?, pitch?, backend?, public, mine, area? }]: the public ones and this account's own
//                  (mine; neither: one of the owners'). area: how far out its copy is filled in, when
//                  that isn't the server's own cache.area; 0: it isn't, unless someone says to
//        home      whether this is the server on the site's home page (HOME_SERVER), whose visitors come from there as well
//        visitors  { on, live, radius, min, most, may: { inventories, chests, follow, coordinates, through }, cache: { looked, fill, area } }, or
//                  null for an admin who doesn't run the server (canManage): they have the locations only
//        copies    { <place id>: { radius, area, done, old, bytes, looked, filling, asked } } (src/live/democopy.js); watching: visitors on the
//                  real server now; can: 'ok', or why none can be; room: { used, of } in bytes, of the server's limit
//                  (src/usage/limits.js). spent: Liveview's hours for the week are used up. Only while visitors are on
//   POST /api/admin/liveview   { action, … }, answered with the same
//        save      { place }: a new one without an id, else that one
//        remove    { id }
//        order     { ids }: all of those it was given, as they're to be; visitors start at the first public one
//        visitors  { on, live, radius, may, cache }: any of them (src/live/democonfig.js says what each is)
//        fill      { id?, area?, stop? }: the ground around it, or around all of them, is copied now: area blocks out this once (with an
//                  id), or as far as it's set to go
//        again     { id, area? }: the copy of it is made afresh
//        unload    { id, keep }: its copy is let go of past `keep` blocks, or all of it (0), for the room it takes. That's its own
//                  area from then on, or it would only be filled in again
//
// Each server's are its LIVE_PLACES and LIVE_VISITORS settings. The home page's server has them in the DIRECTORY's home_demo setting
// instead (src/live/democonfig.js), so there's only ever one list. They're coordinates: only an admin who may also use Liveview,
// which shows coordinates anyway, gets this page. What visitors get, and which locations, is only for those who run the server,
// since with a public one it's for anyone on the internet; on the home page's server that's all of it.
//
// What a visitor may do is held to by the relay (src/live/demoseats.js) and the mod (mod/…/hub/Demo.java), which never takes a command or an
// item move from one, or lets one further than RADIUS, whatever is set here. Following a player and flying through blocks are only the page's to refuse.
import { canManage, isSuper, loadPerms } from '../accounts/roles.js';
import { limit, tooMany } from '../core/limiter.js';
import { json } from '../core/util.js';
import { MB } from '../usage/limits.js';
import { cleanBackend, liveName } from '../stats/backends.js';
import { cacheOf, FILLS, forgetDemo, MAX_PLACES, MAY, mayOf, MIN_REACH, OVERWORLD, PLACE_ID, RADIUS, reachOf, USUAL_REACH, visitedBackends } from './democonfig.js';

const DIMENSION = /^[a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,128}$/;
const far = (n) => Number.isFinite(n) && n >= MIN_REACH && n <= RADIUS; // a distance there can be
const isHome = (env) => !!env.RAW?.HOME_SERVER && env.TENANT?.slug === env.RAW.HOME_SERVER;
const homeText = (env) => env.RAW.DIRECTORY.prepare("SELECT value FROM site_settings WHERE key = 'home_demo'").first('value');
const parsed = (text) => { try { return JSON.parse(text) || null; } catch { return null; } };

// The home page's setting, if it's this server's: { text, value }
async function homeSetting(env) {
  const text = await homeText(env), value = parsed(text);
  return { text, value: value?.server === env.TENANT.slug ? value : { server: env.TENANT.slug, live: true, rev: 1, places: [] } };
}

// Whether a location is public: on the home page's server unless it says it isn't (src/live/democonfig.js).
const isPublic = (home, p) => (home ? p.public !== false : p.public === true);
const emailOf = (who) => who?.email?.toLowerCase() || '';
// Whether this account has a location: a public one, its own, or for an owner one from before they had an account.
const has = (home, who, perms) => (p) => isPublic(home, p) || (p.by ? p.by === emailOf(who) : !!perms?.owner);

// What Liveview's own page gets: those this account has, of this backend on a network.
export async function placesOf(env, who) {
  try {
    const all = isHome(env) ? (await homeSetting(env)).value.places : parsed(env.LIVE_PLACES);
    return (all || []).filter(has(isHome(env), who, who.perms)).filter((p) => (p.backend || '') === (env.BACKEND || ''))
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
  if (p.area != null) {
    if (p.area !== 0 && !far(p.area)) return { error: `The distance has to be ${MIN_REACH} to ${RADIUS} blocks, or 0.` };
    place.area = Math.round(p.area);
  }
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

// The setting with one thing changed, or { error, status }. value: { places, …what visitors get }; runs: this admin runs the server; me: their
// account; open(place): whether it's public; mine(place): whether they have it. What they don't have isn't there, as far as they're told.
function change(value, b, { runs, me, open, mine }) {
  const places = value.places || [];
  const find = (id) => places.findIndex((p) => p.id === id && mine(p));
  const at = find(b.id);
  switch (b.action) {
    case 'save': {
      const { place, error } = cleanPlace(b.place);
      if (error) return { error };
      const i = b.place.id == null ? -1 : find(b.place.id);
      if (b.place.id != null && i < 0) return { error: 'That location is gone. Reload the page.', status: 404 };
      const was = places[i];
      place.public = runs ? b.place.public === true : !!was && open(was);
      if (!was || open(was) !== place.public) {
        const n = places.filter((p) => mine(p) && open(p) === place.public).length;
        if (n >= MAX_PLACES) return { error: place.public ? `There can be ${MAX_PLACES} public locations. Remove one first.` : `You can have ${MAX_PLACES} locations of your own. Remove one first.` };
      }
      if (!place.public && (!was || open(was) || was.by)) place.by = me;
      if (!runs) { delete place.area; if (places[i]?.area != null) place.area = places[i].area; }
      const taken = new Set(places.map((p) => p.id));
      // one that's been moved is a new place to the home page: its copy is of somewhere else
      place.id = i >= 0 && !moved(places[i], place) ? places[i].id : newId(place.name, taken);
      return { value: { ...value, places: i < 0 ? [...places, place] : places.with(i, place) } };
    }
    case 'unload':
      if (at < 0) return { error: 'That location is gone. Reload the page.', status: 404 };
      if (b.keep !== 0 && !far(b.keep)) return { error: `The distance has to be ${MIN_REACH} to ${RADIUS} blocks, or 0.` };
      return { value: { ...value, places: places.with(at, { ...places[at], area: Math.round(b.keep) }) } };
    case 'remove':
      return at < 0 ? { value } : { value: { ...value, places: places.toSpliced(at, 1) } };
    case 'order': {
      const next = Array.isArray(b.ids) ? b.ids.map((id) => places[find(id)]) : [];
      if (next.length !== places.filter(mine).length || next.includes(undefined) || new Set(next).size !== next.length) return { error: 'The locations have changed since. Try again.', status: 409 };
      // (other accounts' stay where they are among them)
      return { value: { ...value, places: places.map((p) => (mine(p) ? next.shift() : p)) } };
    }
    case 'visitors': {
      const next = { ...value };
      for (const k of ['on', 'live']) if (b[k] !== undefined) { if (typeof b[k] !== 'boolean') return { error: `bad ${k}` }; next[k] = b[k]; }
      if (b.radius !== undefined) {
        if (!far(b.radius)) return { error: `The distance has to be ${MIN_REACH} to ${RADIUS} blocks.` };
        next.radius = Math.round(b.radius);
      }
      if (b.may !== undefined) {
        if (!b.may || typeof b.may !== 'object' || !Object.entries(b.may).every(([k, v]) => k in MAY && typeof v === 'boolean')) return { error: 'bad permission' };
        next.may = { ...mayOf(value.may), ...b.may };
      }
      if (b.cache !== undefined) {
        const { looked, fill, area, ...rest } = b.cache || {};
        if (!b.cache || Object.keys(rest).length || (looked !== undefined && typeof looked !== 'boolean') || (fill !== undefined && !FILLS.includes(fill))) return { error: 'bad cache' };
        if (area !== undefined && !far(area)) return { error: `The distance has to be ${MIN_REACH} to ${RADIUS} blocks.` };
        next.cache = { ...value.cache, ...b.cache, ...(area !== undefined && { area: Math.round(area) }) };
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
  const env = t.serverEnv(), home = isHome(env), perms = await loadPerms(env, who), runs = canManage(perms);
  if (!maySave(env, perms)) return json({ error: 'forbidden' }, 403);
  const me = emailOf(who), open = (p) => isPublic(home, p), mine = has(home, who, perms);
  // asks the relay of one of its worlds (on a network each backend has its own)
  const relay = async (backend, path, method = 'GET') => {
    try {
      const res = await env.LIVEVIEW.get(env.LIVEVIEW.idFromName(liveName(backend))).fetch(`https://relay${path}`, { method });
      return res.ok ? await res.json() : {};
    } catch (err) {
      console.error('liveview places:', err.message);
      return {};
    }
  };
  // every world visitors can look at, or could before: settings as LIVE_PLACES and LIVE_VISITORS are
  const worlds = (value) => (home ? [''] : visitedBackends({ LIVE_PLACES: JSON.stringify(value.places || []), LIVE_VISITORS: JSON.stringify(value) }));
  // what they all said, as one
  const ask = async (which, path, method) => (await Promise.all(which.map((b) => relay(b, path, method)))).reduce((all, one) => ({
    copies: { ...all.copies, ...one.copies }, watching: (all.watching || 0) + (one.watching || 0),
    can: all.can === 'ok' || one.can === 'ok' ? 'ok' : one.can ?? all.can,
    // (what one relay may keep is the server's limit less what the others have: src/usage/meter.js forRelay)
    room: one.room ? { used: (all.room?.used || 0) + one.room.used, of: t.meter.limits().cache * MB } : all.room,
  }), {});
  const isOn = (value) => (home ? value.on !== false : value.on === true);
  const answer = (value, more = {}) => {
    const radius = reachOf(value.radius, home ? RADIUS : USUAL_REACH);
    return json({
      places: (value.places || []).filter(mine).map(({ by, ...p }) => ({ ...p, dimension: p.dimension || OVERWORLD, public: open(p), mine: !open(p) && by === me })),
      max: MAX_PLACES, home,
      visitors: runs ? { on: isOn(value), live: value.live !== false, radius, min: MIN_REACH, most: RADIUS, may: mayOf(value.may), cache: cacheOf(value.cache, radius, home) } : null,
      ...(runs && more), ...(runs && t.meter.over('liveview') && { spent: true }),
    });
  };
  const own = () => ({ ...parsed(t.settings.LIVE_VISITORS), places: parsed(t.settings.LIVE_PLACES) || [] });
  let { text, value } = home ? await homeSetting(env) : { text: null, value: own() };

  if (request.method === 'GET') return answer(value, runs && isOn(value) ? await ask(worlds(value), '/demo/copies') : {});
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
  if (['visitors', 'fill', 'again', 'unload'].includes(b.action) && !runs) return json({ error: 'Only those who run this server can change what its visitors see.' }, 403);
  const few = await limit(env.RAW, [[`live-places:${env.TENANT.id}`, 120, 600]]);
  if (!few.ok) return tooMany(few.retry);

  if (b.action === 'again' || b.action === 'fill') {
    const place = value.places?.find((p) => p.id === b.id && mine(p));
    if (!place && (b.action === 'again' || b.id != null)) return json({ error: 'That location is gone. Reload the page.' }, 404);
    if (!isOn(value)) return json({ error: 'Visitors are switched off, so there’s nothing to cache for.' }, 409);
    if (b.area != null && (!place || !far(b.area))) return json({ error: `The distance has to be ${MIN_REACH} to ${RADIUS} blocks.` }, 400);
    const area = b.area != null ? { area: Math.round(b.area) } : {};
    console.log(`liveview: ${who.email} had ${place ? `the copy of ${b.id}` : 'every copy'} ${b.action === 'again' ? 'made again' : b.stop === true ? 'stopped' : 'filled in'}`);
    const path = b.action === 'again' ? `/demo/again?${new URLSearchParams({ place: b.id, ...area })}` : `/demo/fill?${new URLSearchParams({ ...(place && { place: b.id }), ...area, ...(b.stop === true && { stop: 1 }) })}`;
    const which = worlds(value), at = place ? place.backend || '' : null;
    await ask(which.filter((x) => at == null || home || x === at), path, 'POST');
    return answer(value, await ask(which, '/demo/copies'));
  }
  if (b.action === 'unload' && !isOn(value)) return json({ error: 'Visitors are switched off. Switch them on to change what’s cached.' }, 409);
  const { results: members } = await env.DB.prepare('SELECT email FROM user_perms').all();
  // (read again with nothing to wait for before it's saved, so that two accounts saving at once both keep theirs)
  if (!home) value = own();
  const c = change(value, b, { runs, me, open, mine });
  if (c.error) return json({ error: c.error }, c.status || 400);
  // those of accounts that are no longer on this server go (but a super admin's from when they could be on any: they're kept)
  const here = new Set([me, ...members.map((m) => m.email)]);
  c.value.places = (c.value.places || []).filter((p) => open(p) || !p.by || here.has(p.by) || isSuper(env, { email: p.by }));

  if (home) {
    // only over what was read: two admins at once don't undo each other
    const next = JSON.stringify(c.value), now = Math.floor(Date.now() / 1000);
    const done = text == null
      ? await env.RAW.DIRECTORY.prepare("INSERT OR IGNORE INTO site_settings (key, value, set_by, set_at) VALUES ('home_demo', ?1, ?2, ?3)").bind(next, who.email, now).run()
      : await env.RAW.DIRECTORY.prepare("UPDATE site_settings SET value = ?1, set_by = ?2, set_at = ?3 WHERE key = 'home_demo' AND value = ?4").bind(next, who.email, now, text).run();
    if (!done.meta.changes) return json({ error: 'Someone else changed this at the same moment. Try again.' }, 409);
    forgetDemo();
  } else {
    const { places, ...visitors } = c.value;
    t.put('LIVE_PLACES', places.length ? JSON.stringify(places) : null);
    t.put('LIVE_VISITORS', Object.keys(visitors).length ? JSON.stringify(visitors) : null);
    t.load();
  }
  if (b.action === 'visitors') console.log(`liveview: ${who.email} changed what visitors get: ${JSON.stringify({ on: b.on, live: b.live, radius: b.radius, may: b.may, cache: b.cache })}`);
  const which = [...new Set([...worlds(value), ...worlds(c.value)])];
  if (!which.length) return answer(c.value); // there are no visitors to tell
  if (b.action === 'unload') {
    // (the setting is saved first, so that nothing fills it in again meanwhile)
    const { backend = '' } = value.places.find((p) => p.id === b.id), at = home ? '' : backend;
    console.log(`liveview: ${who.email} let go of the copy of ${b.id}${b.keep ? ` past ${Math.round(b.keep)} blocks` : ''}`);
    const gone = await relay(at, `/demo/unload?${new URLSearchParams({ place: b.id, keep: Math.round(b.keep) })}`, 'POST');
    if (!gone.copies) return json({ error: 'That didn’t work. Try again in a moment.' }, 502);
    return answer(c.value, await ask(worlds(c.value), '/demo/copies'));
  }
  // Telling everyone who's watching can take seconds. The order and the permissions are saved already, so those are answered at once
  // and told behind, one after another so that the last change is the last heard.
  const told = t.liveTold = (t.liveTold || Promise.resolve()).then(() => ask(which, '/demo/changed', 'POST'));
  if (b.action === 'visitors' || b.action === 'order') { t.ctx.waitUntil(told); return answer(c.value); }
  return answer(c.value, await told);
}
