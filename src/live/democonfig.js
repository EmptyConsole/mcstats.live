// Where the home page's Liveview goes, and the numbers its parts agree on (demo.js, demoseats.js, democopy.js).
//
// Where the places are is private: at the server owner's request nobody may learn their coordinates. They're only in the
// DIRECTORY's site_settings (key home_demo), never in this repository, and go only to that server's own mod. That setting is
//   { "server": "<slug>", "live": true, "rev": 1, "places": [{ "id", "name", "x", "y", "z", "yaw", "pitch" }] }
// all in the overworld; yaw and pitch are which way a visitor first looks, as F3 shows them, and may be left out. "live": false is the off switch: everyone gets the copy. Raising "rev" makes the copy afresh.
// Without the setting (a test or dev server, say) there's no real Liveview on the home page, only its made-up example.
import { serverBySlug } from '../core/directory.js';

export const SEATS = 8; // visitors on the real server at a time, beside the admins' own eight
export const FIRST_V = 1000; // their numbers on the mod's socket begin here; admins' are below
export const RADIUS = 1000; // how far from a place anyone can go, in blocks

const PLACE_ID = /^[a-z0-9-]{1,24}$/;
const CONFIG_MS = 15_000;

let config = { at: 0, value: null };
export const forgetDemo = () => { config = { at: 0, value: null }; }; // for the tests

// { server (its id), live, rev, places } or null. For the Worker and the relay only: it has the coordinates in it.
export async function homeDemo(raw) {
  if (Date.now() - config.at < CONFIG_MS) return config.value;
  let value = null;
  try {
    const text = raw.HOME_SERVER ? await raw.DIRECTORY.prepare("SELECT value FROM site_settings WHERE key = 'home_demo'").first('value') : null;
    const c = text ? JSON.parse(text) : null;
    const row = c && c.server === raw.HOME_SERVER ? await serverBySlug(raw, c.server) : null;
    const places = (Array.isArray(c?.places) ? c.places : []).filter((p) => PLACE_ID.test(p.id) && p.name && [p.x, p.y, p.z].every(Number.isFinite)).slice(0, 16);
    if (row && places.length) value = { server: row.id, live: c.live !== false, rev: Number.isInteger(c.rev) ? c.rev : 1, places };
  } catch (err) {
    console.error('home demo setting:', err.message);
    value = config.value; // what it last was, rather than nothing
  }
  config = { at: Date.now(), value };
  return value;
}

// The numbers of the relay's own viewers on the mod's socket: one making the copy, and one for each place keeping it up to date.
export const CAPTURE_V = FIRST_V + 1000;
export const KEEP_V = FIRST_V + 2000;

// What the mod is told to show one viewer (mod/…/relay/RelayLink.java): a place, and how far from it. how: 'copy' to make the
// copy, for which the mod leaves out the faces no light reaches; 'keep' to keep it up to date; 'copied' for a visitor whose
// terrain comes from it (both from mod 2.25.0); nothing for one who's sent it all by the mod.
export const openMessage = (v, place, how) => ({
  v, who: 'mcstats.live home page', control: false,
  demo: { dimension: 'minecraft:overworld', x: place.x, y: place.y, z: place.z, radius: RADIUS, ...(how === 'copy' ? { copy: true } : how && { terrain: how }) },
});
