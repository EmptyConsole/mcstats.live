// Where a server's Liveview for visitors goes, what they may do there, and the numbers its parts agree on (demo.js, demoseats.js,
// democopy.js, demokeep.js).
//
// Visitors come in two ways: by the home page, which shows one server (HOME_SERVER), and by a server's own pages, whose Liveview
// tab is there for everyone who may see them once its admins switch that on. Both are the same thing underneath: a few locations
// with a box around each, eight places on the real server at a time, and a copy of the ground kept in Cloudflare.
//
// Where the places are is private, unless its admins say otherwise: they go only to that server's own mod. A server's are in its
// own settings, both changed on Admin → Liveview (src/live/places.js):
//   LIVE_PLACES     [{ "id", "name", "dimension", "x", "y", "z", "yaw", "pitch", "public", "by", "backend", "area" }]
//   LIVE_VISITORS   { "on": true, "radius": 300, "may": { … }, "cache": { … }, "rev": 1 }
// The home page's server has them in the DIRECTORY's site_settings (key home_demo) instead, never in this repository:
//   { "server": "<slug>", "on": true, "live": true, "rev": 1, "radius": 1000, "may": { "inventories", "chests", "follow", "coordinates", "through" },
//     "cache": { "looked", "fill", "area" }, "places": [ … ] }
// on      the master switch: no visitors at all without it, here or on the home page. On for the home page's server unless it's
//         switched off, off for every other unless it's switched on
// live    false: nobody's let onto the real server, and everyone gets the copy
// cache   looked: the ground visitors look at is kept, so the next one has it from Cloudflare; fill: 'auto' fills in the ground
//         around each location by itself while the server isn't busy, 'manual' only when an admin says to; area: how far out, in blocks,
//         for each location that has no "area" of its own (0: that one isn't filled in unless an admin says to)
// by      the account (its email) whose location it is, until it's made public; none on those saved before they were each
//         account's own
// yaw and pitch are which way a visitor first looks, as F3 shows them, and may be left out. "public" is whether visitors have the
// location: on the home page's server unless it's false, on any other only if it's true, since its admins may have saved it before
// there were any visitors. Raising "rev" makes every copy afresh. "coordinates", off unless they switch it on, shows visitors
// where they are. "through", on unless they switch it off, lets them fly through blocks; it's only the page that stops them
// (public/js/dashboard/solid.js), so it hides nothing.
// Without the home_demo setting (a test or dev server, say) there's no real Liveview on the home page, only its made-up example.
import { serverBySlug } from '../core/directory.js';
import { tenantStub } from '../core/tenantenv.js';

export const SEATS = 8; // visitors on the real server at a time, beside the admins' own eight
export const FIRST_V = 1000; // their numbers on the mod's socket begin here; admins' are below
export const RADIUS = 1000; // how far from a place anyone can go, in blocks: the most the mod takes, and what it is unless it's set
export const MIN_REACH = 50; // the least it can be set to
export const MAX_PLACES = 16; // public ones, and as many of each account's own
export const OVERWORLD = 'minecraft:overworld';
// What visitors may do, unless its server's admins say otherwise
export const MAY = { inventories: true, chests: true, follow: true, coordinates: false, through: true };
export const mayOf = (set) => Object.fromEntries(Object.entries(MAY).map(([k, usual]) => [k, typeof set?.[k] === 'boolean' ? set[k] : usual]));
export const reachOf = (n, usual = RADIUS) => (Number.isFinite(n) ? Math.round(Math.max(MIN_REACH, Math.min(RADIUS, n))) : usual);
export const USUAL_REACH = 300; // for a server that isn't the home page's, unless its admins say
export const FILLS = ['auto', 'manual'];
// How a server's copies are made (cache, above). The home page's are filled in all the way unless its admins say otherwise.
export function cacheOf(set, radius, home) {
  return {
    looked: set?.looked !== false,
    fill: FILLS.includes(set?.fill) ? set.fill : home ? 'auto' : 'manual',
    area: Math.min(radius, reachOf(set?.area, radius)),
  };
}
// How far out one location's copy is filled in: its own distance if it has one, else the server's. 0: not at all.
export const areaOf = (cfg, place) => (Number.isFinite(place.area) ? Math.min(cfg.radius, place.area) : cfg.cache.area);
export const PLACE_ID = /^[a-z0-9-]{1,24}$/;
const CONFIG_MS = 15_000;

let config = { at: 0, value: null };
export const forgetDemo = () => { config = { at: 0, value: null }; };

const parsed = (text) => { try { return JSON.parse(text) || null; } catch { return null; } };
const usable = (places) => (Array.isArray(places) ? places : []).filter((p) => p && PLACE_ID.test(p.id) && p.name && [p.x, p.y, p.z].every(Number.isFinite))
  .map((p) => ({ ...p, dimension: p.dimension || OVERWORLD }));

// { server (its id), home, backend, live, rev, radius, may, cache, places (those visitors have), ids (of every place) } or null. For
// the Worker and the relay only: it has the coordinates in it. The relay's (relayVisitors) also has room, the bytes its copies may
// take together, and spent, whether the server has used up Liveview's hours for the week (src/usage/limits.js).
function shape(c, places, shown, { server, home = false, backend = '' }) {
  if (!shown.length) return null;
  const radius = reachOf(c.radius, home ? RADIUS : USUAL_REACH);
  return {
    server, home, backend, live: c.live !== false, rev: Number.isInteger(c.rev) ? c.rev : 1, radius, may: mayOf(c.may), cache: cacheOf(c.cache, radius, home),
    places: shown.slice(0, MAX_PLACES), ids: places.map((p) => p.id),
  };
}

export async function homeDemo(raw) {
  if (Date.now() - config.at < CONFIG_MS) return config.value;
  let value = null;
  try {
    const text = raw.HOME_SERVER ? await raw.DIRECTORY.prepare("SELECT value FROM site_settings WHERE key = 'home_demo'").first('value') : null;
    const c = text ? JSON.parse(text) : null;
    const row = c && c.on !== false && c.server === raw.HOME_SERVER ? await serverBySlug(raw, c.server) : null;
    const places = usable(c?.places);
    if (row) value = shape(c, places, places.filter((p) => p.public !== false), { server: row.id, home: true });
  } catch (err) {
    console.error('home demo setting:', err.message);
    value = config.value; // what it last was, rather than nothing
  }
  config = { at: Date.now(), value };
  return value;
}

// The same for any other server, from its settings. On a network each backend is a world of its own, with its own relay: '' the
// server itself. Its locations that name no backend are the unnamed one's.
export function visitorsFrom(settings, server, backend = '') {
  const c = parsed(settings?.LIVE_VISITORS);
  if (c?.on !== true || settings.LIVEVIEW_OFF === '1') return null;
  const places = usable(parsed(settings.LIVE_PLACES)).filter((p) => (p.backend || '') === backend);
  return shape(c, places, places.filter((p) => p.public === true), { server, backend });
}

// Which of a server's worlds visitors can look at: backends' ids, '' for a single server's own. [] while they can't at all.
export function visitedBackends(settings) {
  if (parsed(settings?.LIVE_VISITORS)?.on !== true || settings.LIVEVIEW_OFF === '1') return [];
  return [...new Set(usable(parsed(settings.LIVE_PLACES)).filter((p) => p.public === true).map((p) => p.backend || ''))];
}

// The one for a relay (src/live/liveview.js), which has only its server's id: the home page's setting, or its server's own settings.
export async function relayVisitors(env) {
  const { RAW, TENANT, BACKEND = '' } = env;
  if (!TENANT?.id) return null;
  if (!RAW.TENANT) return null;
  const home = await homeDemo(RAW), settings = await tenantStub(RAW, TENANT.id).visitorSettings(BACKEND);
  if (settings.LIVEVIEW_OFF === '1') return null; // the page is switched off, for the home page's visitors too
  const cfg = home?.server === TENANT.id ? (BACKEND ? null : home) : visitorsFrom(settings, TENANT.id, BACKEND);
  return cfg && { ...cfg, room: settings.room, spent: settings.spent };
}

// The numbers of the relay's own viewers on the mod's socket: one making the copy, and one for each place keeping it up to date.
export const CAPTURE_V = FIRST_V + 1000;
export const KEEP_V = FIRST_V + 2000;

// What the mod is told to show one viewer (mod/…/relay/RelayLink.java): a place, and how far from it. how: 'copy' to make the
// copy, for which the mod leaves out the faces no light reaches; 'keep' to keep it up to date; 'copied' for a visitor whose
// terrain comes from it (both from mod 2.25.0); nothing for one who's sent it all by the mod.
export const openMessage = (v, place, radius, how) => ({
  v, who: 'mcstats.live visitor', control: false,
  demo: { dimension: place.dimension, x: place.x, y: place.y, z: place.z, radius, ...(how === 'copy' ? { copy: true } : how && { terrain: how }) },
});
