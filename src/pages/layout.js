// How a server's pages are laid out: which sections each page shows, in what order, how wide, and under
// what title; and which number tiles show, in what order. Changed on Admin → Layout, kept in the server's
// LAYOUT setting (JSON), and put on the page with the rest of window.MCS (src/index.js), where
// public/js/dashboard/app.js arranges the page by it before anything is drawn.
//
//   { home:   [{ id, w, hide?, title?, c?, t?, admin? }],   in their order; w is 'full' | 'wide' | 'half' | 'narrow'; c is
//                                             the color of its bars, one of ACCENTS (the MMOCore extension's boards); t
//                                             is what it shows or leaves out, { key: true|false } (an extension's
//                                             `toggles`, like the profession boards' highest and lowest); admin is
//                                             whether only the server's admins see it, on the sections that can be
//                                             (ADMIN_ONLY), and always there on those; v is how it
//                                             shows something, one of VIEWS (absent: the first, the default); one is
//                                             the same for when a single server is on show, one of VIEWS_ONE
//     player: [...], combat: [...],
//     tiles:  { home: [{ id, hide? }], player: [...] },
//     tabs?:  ['activity', 'combat', 'rpg', 'chat', 'live'] }   the top bar's tabs in order (Admin stays last); ones
//                                                               not named keep their place after these
//     pins?:  ['discord', 'analytics'] }   admin pages (ADMIN_PAGES) with a tab of their own there, for admins
//
// The ids are the sections' data-sec and the tiles' data-tile in public/stats.html; public/js/dashboard/app.js has the
// same lists (LAYOUT_PAGES) with their names. A section or tile this list doesn't know is dropped, and one
// it knows that's missing is added (a section right after the one it follows by default; a tile at the end),
// so a layout saved before it existed still shows it.
//
// Extensions (src/pages/extensions.js `layout`) can add sections to the site's own pages and bring a page of their own (the
// MMOCore extension's Profiles page): they're listed here for every server, whether or not it has the extension,
// so a layout keeps them while it's switched off. A section or tile can start hidden ([id, w, true]), for ones an
// admin may choose to show.
import { EXTENSIONS } from './extensions.js';

export const WIDTHS = ['full', 'wide', 'half', 'narrow'];
// the colors a section's bars can be given (public/js/dashboard/app.js LAYOUT_ACCENTS has them with their names and colors)
export const ACCENTS = ['accent', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink'];

// A section's ways of showing something, chosen in Admin → Layout & UI (the row's v); the first is the default. Busiest
// times' switch between the groups (or teams): 'auto' as 'each' with a few of them and as 'pick' with more, 'each' a button
// for every one (and All and Mix), 'mix' only All and Mix, 'pick' All, one menu of them, and Mix, 'all' no switch at all
// (everyone together). Combat's Kills and deaths over time:
// what its kills are split by while it shows all of a network's servers.
export const VIEWS = { home: { busiest: ['auto', 'each', 'mix', 'pick', 'all'] }, combat: { chart: ['servers', 'teams', 'none'] } };
// The same while one server is on show (the row's one): one picked on a network, or a server that isn't a network.
export const VIEWS_ONE = { combat: { chart: ['teams', 'none'] } };

// The admin pages that can be pinned to the top bar, in the order they show there (public/js/dashboard/app.js PIN_NAMES has
// the same list, with what each is called on the top bar).
export const ADMIN_PAGES = ['players', 'groups', 'teams', 'layout', 'server', 'extensions', 'liveview', 'discord', 'network', 'roles', 'rewinds', 'chatlog', 'mod', 'data',
  'analytics', 'performance', 'usage', 'import', 'export'];

// [id, default width, hidden by default?]
const BASE_SECTIONS = {
  home: [['about', 'full'], ['now', 'full'], ['timeline', 'full'], ['daily', 'full'], ['weekly', 'full'], ['leaderboard', 'wide'], ['busiest', 'narrow'], ['blocks', 'full', true],
    ['growth', 'full'], ['calendar', 'full'], ['retention', 'wide'], ['regulars', 'narrow'], ['joins', 'full'], ['commands', 'full']],
  player: [['extension', 'narrow'], ['combat', 'wide'], ['extensionwide', 'full'], ['activity', 'full'], ['when', 'narrow'], ['recent', 'wide'], ['advancements', 'full']],
  combat: [['score', 'full'], ['chart', 'full'], ['trend', 'full'], ['weapons', 'full'], ['leaderboard', 'full']],
};
// The sections that can be shown to the server's admins only, and whether they are until an admin says otherwise: what
// the playerbase is doing over time is the server's own business unless its admins choose to show it. Join addresses
// are always admins' only (ALWAYS_ADMIN), so they have no choice here. src/core/api.js leaves what an admin-only
// section shows out of /api/insights for everyone else (adminOnlySections).
export const ADMIN_ONLY = { home: { growth: true, retention: true, regulars: true } };
export const ALWAYS_ADMIN = { home: ['joins'] };

// [id, hidden by default?]
const BASE_TILES = {
  home: [['online'], ['peak'], ['played'], ['seen']],
  player: [['total'], ['sessions'], ['longest'], ['chat'], ['mined'], ['placed']],
};

// The site's pages with every extension's sections put in where it says (after one of the page's own), and every
// extension's own pages.
function withExtensions() {
  const sections = Object.fromEntries(Object.entries(BASE_SECTIONS).map(([p, l]) => [p, [...l]]));
  const tiles = Object.fromEntries(Object.entries(BASE_TILES).map(([p, l]) => [p, [...l]]));
  for (const a of Object.values(EXTENSIONS)) {
    for (const [key, spec] of Object.entries(a.layout || {})) {
      const page = spec.page || key; // an extension with two places on one page names the page
      if (sections[page] && !spec.own) {
        const at = sections[page].findIndex(([id]) => id === spec.after);
        sections[page].splice(at < 0 ? sections[page].length : at + 1, 0, ...spec.sections);
      } else if (spec.own) {
        sections[page] = [...spec.sections];
        if (spec.tiles) tiles[page] = [...spec.tiles];
      }
    }
  }
  return { sections, tiles };
}
const { sections: SECTIONS_ALL, tiles: TILES_ALL } = withExtensions();
export const SECTIONS = SECTIONS_ALL;
export const TILES = Object.fromEntries(Object.entries(TILES_ALL).map(([p, l]) => [p, l.map(([id]) => id)]));
const MAX_TITLE = 40;
// Section ids a layout saved before extensions were renamed from add-ons may still use, and what they're now.
export const OLD_IDS = { addon: 'extension', addonwide: 'extensionwide' };
const MAX_JSON = 16000;

const adminDefault = (page, id) => ADMIN_ONLY[page]?.[id];
const sectionRow = (page) => ([id, w, hide]) => ({ id, w, ...(hide && { hide: true }), ...(adminDefault(page, id) != null && { admin: adminDefault(page, id) }) });
const tileRow = ([id, hide]) => ({ id, ...(hide && { hide: true }) });

export function defaultLayout() {
  const out = {};
  for (const [page, list] of Object.entries(SECTIONS)) out[page] = list.map(sectionRow(page));
  out.tiles = Object.fromEntries(Object.entries(TILES_ALL).map(([page, list]) => [page, list.map(tileRow)]));
  return out;
}

// a section's switches as given -> { key: true|false } (short lower-case keys, a few at most), or null for none
const cleanToggles = (v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = Object.fromEntries(Object.entries(v).filter(([k, b]) => /^[a-z]{1,16}$/.test(k) && typeof b === 'boolean').slice(0, 8));
  return Object.keys(out).length ? out : null;
};

const cleanTitle = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '');

// A layout as given (an object, or its JSON) -> the whole layout, every page and tile in it; or null if it
// isn't one at all. Never throws.
export function cleanLayout(raw) {
  let v = raw;
  if (typeof v === 'string') {
    if (!v.trim()) return defaultLayout();
    if (v.length > MAX_JSON) return null;
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  for (const [page, list] of Object.entries(SECTIONS)) {
    const known = new Map(list);
    const seen = new Set();
    const rows = [];
    for (const given of Array.isArray(v[page]) ? v[page] : []) {
      // (sections from when extensions were add-ons go by their new ids)
      const s = given && OLD_IDS[given.id] ? { ...given, id: OLD_IDS[given.id] } : given;
      if (!s || typeof s !== 'object' || !known.has(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      const row = { id: s.id, w: WIDTHS.includes(s.w) ? s.w : known.get(s.id) };
      if (s.hide === true) row.hide = true;
      const title = cleanTitle(s.title);
      if (title) row.title = title;
      if (ACCENTS.includes(s.c)) row.c = s.c;
      const t = cleanToggles(s.t);
      if (t) row.t = t;
      for (const [key, all] of [['v', VIEWS], ['one', VIEWS_ONE]]) {
        const views = all[page]?.[s.id];
        if (views && views.includes(s[key]) && s[key] !== views[0]) row[key] = s[key];
      }
      // (a layout saved before a section could be admin-only takes its default)
      if (adminDefault(page, s.id) != null) row.admin = typeof s.admin === 'boolean' ? s.admin : adminDefault(page, s.id);
      rows.push(row);
    }
    // a section that's new since the layout was saved goes between the two it sits between by default, when
    // the layout has both in that order; otherwise at the end
    // (the nearest ones it has on each side, so two new sections in a row both find their place)
    const at = (id) => rows.findIndex((r) => r.id === id);
    list.forEach((def, i) => {
      const id = def[0];
      if (seen.has(id)) return;
      let before = -1, after = -1;
      for (let k = i - 1; k >= 0 && before < 0; k--) before = at(list[k][0]);
      for (let k = i + 1; k < list.length && after < 0; k++) after = at(list[k][0]);
      rows.splice(before >= 0 && after > before ? before + 1 : rows.length, 0, sectionRow(page)(def));
      seen.add(id);
    });
    out[page] = rows;
  }
  // the top bar's tabs, by id (the site's own and extensions' pages), when they've been put in an order
  const tabs = (Array.isArray(v.tabs) ? v.tabs : []).filter((id, i, a) => typeof id === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(id) && a.indexOf(id) === i).slice(0, 16);
  if (tabs.length) out.tabs = tabs;
  const pins = Array.isArray(v.pins) ? ADMIN_PAGES.filter((id) => v.pins.includes(id)) : [];
  if (pins.length) out.pins = pins;
  out.tiles = {};
  for (const [page, defs] of Object.entries(TILES_ALL)) {
    const ids = defs.map(([id]) => id);
    const given = Array.isArray(v.tiles?.[page]) ? v.tiles[page] : [];
    const seen = new Set();
    const rows = [];
    for (const t of given) {
      if (!t || typeof t !== 'object' || !ids.includes(t.id) || seen.has(t.id)) continue;
      seen.add(t.id);
      rows.push(t.hide === true ? { id: t.id, hide: true } : { id: t.id });
    }
    for (const def of defs) if (!seen.has(def[0])) rows.push(tileRow(def));
    // a row of tiles with none in it would leave an empty frame: the first one stays
    if (rows.every((t) => t.hide)) delete rows[0].hide;
    out.tiles[page] = rows;
  }
  return out;
}

// What to keep in the LAYOUT setting: '' when it's the default (so nothing is stored), else its JSON.
export function layoutSetting(layout) {
  const s = JSON.stringify(layout);
  return s === JSON.stringify(defaultLayout()) ? '' : s;
}

// The layout the settings give, filled in.
export const layoutOf = (settings) => cleanLayout(settings?.LAYOUT || '') || defaultLayout();

// The sections of a page only the server's admins see, as the settings have them: a Set of ids. (A hidden one too: it's
// left out for everyone, and an admin may show it again.)
export function adminOnlySections(settings, page) {
  const out = new Set(ALWAYS_ADMIN[page] || []);
  for (const s of layoutOf(settings)[page] || []) if (s.admin) out.add(s.id);
  return out;
}

// The server's description: plain text on its Activity page, one paragraph.
export const MAX_ABOUT = 280;
// The short one phones show beside the icon instead (ABOUT_SHORT), on one line. Left empty, the page makes it from the
// description's first sentence (shortAbout in public/js/dashboard/app.js, which has the same limit).
export const MAX_ABOUT_SHORT = 100;
// What can be behind the Activity page's header (BANNER_BG) besides the plain card: 'art' the server's icon blown up
// across it with its pixels kept square, like the home page's partner banners; 'accent' the server's accent color; 'night'
// a deep purple. All three keep the words light.
export const BANNER_BGS = ['art', 'accent', 'night'];
export const cleanAbout = (v) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
export const cleanAboutShort = (v) => cleanAbout(v).replace(/\n/g, ' ');

// ---- the server's icon: a square PNG, made from what was uploaded by the admin page ----
export const MAX_ICON_BYTES = 64 * 1024;

// A data: URL (data:image/png;base64,…) -> its bytes, if they're a square PNG 16 to 256 pixels wide; else an error.
export function iconFromDataUrl(v) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(typeof v === 'string' ? v : '');
  if (!m) return { error: 'The icon is a PNG image.' };
  if (m[1].length > Math.ceil(MAX_ICON_BYTES / 3) * 4 + 4) return { error: 'The icon is too large (at most 64 KB).' };
  let bin;
  try { bin = atob(m[1]); } catch { return { error: 'The icon couldn’t be read.' }; }
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (bytes.length > MAX_ICON_BYTES) return { error: 'The icon is too large (at most 64 KB).' };
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || sig.some((b, i) => bytes[i] !== b) || String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') {
    return { error: 'The icon is a PNG image.' };
  }
  const dv = new DataView(bytes.buffer);
  const w = dv.getUint32(16), h = dv.getUint32(20);
  if (w !== h || w < 16 || w > 256) return { error: 'The icon is square, 16 to 256 pixels wide.' };
  return { bytes, size: w };
}
