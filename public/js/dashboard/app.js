'use strict';

/* ---------- small DOM helpers ---------- */

const $ = (sel) => document.querySelector(sel);
const SVGNS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) n.append(kid);
  return n;
}

function sv(tag, attrs = {}) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

// Looked up by name: servers in offline mode (or query-only player lists) report
// made-up v3 UUIDs that skin services don't know, which renders everyone as Steve.
// minotar renders current skins reliably (incl. slim/newer skins mc-heads shows as Steve).
const head = (name, size) => `https://minotar.net/helm/${encodeURIComponent(name)}/${size}`;
const headFallback = (name, size) => `https://mc-heads.net/avatar/${encodeURIComponent(name)}/${size}`;

// One-shot fallback to a second skin service if the first fails to load.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.dataset.name || img.dataset.fellBack) return;
  img.dataset.fellBack = '1';
  img.src = headFallback(img.dataset.name, img.dataset.size);
}, true);

function headImg(name, size, attrs = {}) {
  // src last: set before loading=lazy it's fetched at once, which was every head of a list of thousands
  const img = el('img', { alt: '', loading: 'lazy', ...attrs, src: head(name, size) });
  img.dataset.name = name;
  img.dataset.size = size;
  return img;
}

/* ---------- language ---------- */

// The language the page is in (src/pages/lang.js): as its server's admins set it on Admin → Server, or each viewer's own.
// The pages are written in English; for another language the Worker puts its dictionary (public/i18n/<code>.js) on
// the page ahead of this script, as window.MCS_I18N = { lang, strings }. The dictionary is keyed by the English
// text itself, so whatever it doesn't have yet stays in English rather than going blank.
//   L('Online now')                          text, from the dictionary
//   L('Season {n}', { n: 3 })                with values put in where it says {name}
//   Ln(n, '{n} death', '{n} deaths')         a count: the dictionary's entry for the English plural has the
//                                            language's own forms by its plural rules ({ one, few, many, other })
// The admin pages say theirs through LA() and LAn(), which work the same but look in the admin pages' own dictionary
// first (public/i18n/admin/<code>.js, window.MCS_ADMIN_I18N), which the Worker puts on the page only for the server's
// admins; what it doesn't have comes from the dashboard's. Liveview and extensions aren't translated yet.
const I18N = window.MCS_I18N?.strings ? window.MCS_I18N : null;
const ADMIN_I18N = I18N && window.MCS_ADMIN_I18N?.strings ? window.MCS_ADMIN_I18N.strings : null;
// (a dictionary may name a locale of its own for numbers and dates: Arabic keeps 0-9, which the counters roll)
const LOCALE = I18N?.locale || I18N?.lang || 'en-US';
const pluralRules = new Intl.PluralRules(LOCALE);
const fillIn = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);
function L(s, vars) {
  const to = I18N?.strings[s];
  return fillIn(typeof to === 'string' ? to : to?.other ?? s, vars); // (a count's entry, said without one: its general form)
}
// a number as this language writes it (1,234 or 1.234 or 1 234)
const num = (n) => Number(n).toLocaleString(LOCALE);
function Ln(n, one, other, vars) {
  const to = I18N?.strings[other];
  const s = typeof to === 'string' ? to : to ? (to[pluralRules.select(n)] ?? to.other) : n === 1 ? one : other;
  return fillIn(s, { n: num(n), ...vars });
}
// the admin pages' words: their own dictionary, then the dashboard's
const adminWord = (s) => ADMIN_I18N?.[s] ?? I18N?.strings[s];
function LA(s, vars) {
  const to = adminWord(s);
  return fillIn(typeof to === 'string' ? to : to?.other ?? s, vars);
}
function LAn(n, one, other, vars) {
  const to = adminWord(other);
  const s = typeof to === 'string' ? to : to ? (to[pluralRules.select(n)] ?? to.other) : n === 1 ? one : other;
  return fillIn(s, { n: num(n), ...vars });
}
// LA() with elements in some of its {placeholders} (a command as code): [text, node, text, …], to append
function LAparts(s, vars) {
  const to = adminWord(s);
  const t = typeof to === 'string' ? to : to?.other ?? s;
  return t.split(/(\{\w+\})/).map((part) => { const k = /^\{(\w+)\}$/.exec(part)?.[1]; return k && k in vars ? vars[k] : part; }).filter((x) => x !== '');
}
// L() with elements in some of its {placeholders} (a player's name in bold): [text, node, text, …], to append
function Lparts(s, vars) {
  const to = I18N?.strings[s];
  const t = typeof to === 'string' ? to : to?.other ?? s;
  return t.split(/(\{\w+\})/).map((part) => { const k = /^\{(\w+)\}$/.exec(part)?.[1]; return k && k in vars ? vars[k] : part; }).filter((x) => x !== '');
}

// The page's own HTML (stats.html) is in English: at the start, each piece of text in it, and each title, label and
// placeholder, that the dictionary has is put in its place. It runs before anything is drawn, so only the page's
// own words are there to be changed, never a player's name or a chat message; whatever is drawn later uses L().
function translateStatic(root) {
  if (!I18N) return;
  const swap = (s) => {
    const key = s.trim().replace(/\s+/g, ' ');
    const to = key && (I18N.strings[key] ?? ADMIN_I18N?.[key]);
    return typeof to === 'string' ? s.replace(/^(\s*)[\s\S]*?(\s*)$/, (_m, a, b) => `${a}${to}${b}`) : null;
  };
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeName === 'SCRIPT' || n.nodeName === 'STYLE' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const to = swap(n.nodeValue);
      if (to != null) n.nodeValue = to;
      continue;
    }
    for (const a of ['title', 'aria-label', 'placeholder', 'alt']) {
      const to = n.hasAttribute(a) ? swap(n.getAttribute(a)) : null;
      if (to != null) n.setAttribute(a, to);
    }
    if (n.nodeName === 'TEMPLATE') translateStatic(n.content);
  }
}
translateStatic(document.body);

/* ---------- seasons ---------- */

// Every server has its own pages under /<server> (BASE): the main page shows the server's current
// season, and BASE/s1 (and later /s2, …) show past ones. The Worker tells the page which server it's on and
// its current season (window.MCS, from src/index.js). A season that's over is shown as of its end: the
// page's clock stops there.
const MCS = window.MCS || { base: '', name: 'mcstats.live', season: 1 };
const BASE = MCS.base || '';
const CURRENT_SEASON = Number(MCS.season) || 1;
const SEASON = Number(location.pathname.slice(BASE.length).match(/^\/s(\d+)\/?$/)?.[1]) || CURRENT_SEASON;
const SITE = SEASON < CURRENT_SEASON ? `${L('Season {n}', { n: SEASON })} · ${MCS.name || 'mcstats.live'}` : (MCS.name || 'mcstats.live');
// A season's page: BASE for the current one, BASE/sN for an earlier one.
const seasonHref = (n) => (n === CURRENT_SEASON ? BASE : `${BASE}/s${n}`);
// ?dummydata on the main page fills it with made-up activity (public/js/dashboard/dummy.js). The chat log stays empty.
const DUMMY = SEASON === CURRENT_SEASON && new URLSearchParams(location.search).has('dummydata');
let clockStop = Infinity; // the last moment of a finished season (unix seconds)
const archived = () => clockStop !== Infinity;

/* ---------- time helpers (everything shown in the server's configured zone) ---------- */

let TZ = 'America/Los_Angeles';
let POLL = 60;
const DOWS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// the same days as the page's language shortens them, to show (DOWS is for reading dates in English)
const DOW_SHOW = I18N ? DOWS.map((_, d) => new Intl.DateTimeFormat(LOCALE, { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + d))) : DOWS;
const fmtCache = new Map();
const hourCache = new Map();

function setTz(tz) {
  if (tz === TZ && fmtCache.size) return;
  TZ = tz;
  fmtCache.clear();
  hourCache.clear();
}

// Whose clock the page reads in. The server's zone (TZ_NAME) unless its admins show every viewer their own
// (TZ_VIEWER) and, unless they've switched it off (TZ_PICK), whatever this viewer picked in the footer. The pick is
// kept in this browser for every server: 'server' the server's zone, 'auto' this browser's own, or a zone by place
// ("Europe/London"); nothing picked means as the server says.
const TZ_KEY = 'mcs-tz';
let serverTz = 'UTC';
const canPickTz = () => MCS.tz_pick !== false && !DUMMY;
function tzPick() {
  if (!canPickTz()) return '';
  try { return localStorage.getItem(TZ_KEY) || ''; } catch { return ''; }
}
const knownTz = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
const ownTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };
function viewTz(server) {
  serverTz = server || 'UTC';
  const pick = tzPick(), mine = ownTz();
  if (pick === 'server') return serverTz;
  if (pick === 'auto') return mine || serverTz;
  if (pick && knownTz(pick)) return pick;
  return MCS.tz_viewer && mine ? mine : serverTz;
}
// "Vancouver (PDT)": the zone's place and what its clocks are called right now (they change with daylight time,
// and some places, like British Columbia since 2026, keep daylight time all year).
function tzName(tz) {
  const place = tz === 'UTC' ? 'UTC' : tz.slice(tz.lastIndexOf('/') + 1).replace(/_/g, ' ');
  let abbr = '';
  try { abbr = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName')?.value || ''; } catch { /* unknown */ }
  return abbr && abbr !== place ? `${place} (${abbr})` : place;
}

// Dates and times as the page's language writes them; hourInfo reads the parts of one in English (en), to work with.
function formatter(opts, locale = LOCALE) {
  const key = `${locale} ${JSON.stringify(opts)}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { timeZone: TZ, ...opts });
    fmtCache.set(key, f);
  }
  return f;
}

const fmt = (ts, opts) => formatter(opts).format(ts * 1000);

// Local date/hour/weekday for an hour. Most zones are a whole number of hours from UTC, so a UTC hour is
// also exactly one local hour; in the few that aren't (India, Nepal, …) hours and days sit up to 45 minutes off.
function hourInfo(ts) {
  const h = Math.floor(ts / 3600) * 3600;
  let v = hourCache.get(h);
  if (!v) {
    const p = {};
    const f = formatter({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' }, 'en-US');
    for (const { type, value } of f.formatToParts(h * 1000)) p[type] = value;
    v = { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, dow: DOWS.indexOf(p.weekday) };
    hourCache.set(h, v);
  }
  return v;
}

const nowSec = () => Math.floor(Math.min(Date.now() / 1000, clockStop));
const todayStr = () => hourInfo(nowSec()).date;

function addDays(d, n) {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
const dowOf = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const fmtDay = (d, opts = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString(LOCALE, { timeZone: 'UTC', ...opts });

// When today began. Asked of the clock itself, since midnight isn't always as many hours ago as the hour says: the
// clocks may have changed since, and some zones' days start at half past a UTC hour.
function startOfTodayTs() {
  return zonedTs(todayStr());
}

const hourFmt = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', timeZone: 'UTC' });
// "3 PM" (short "3p") in English; elsewhere the hour as that language says it ("15 Uhr", short "15").
function hourName(h, short) {
  if (I18N) return short ? String(h) : hourFmt.format(Date.UTC(2000, 0, 1, h));
  const ap = h < 12 ? (short ? 'a' : ' AM') : (short ? 'p' : ' PM');
  return `${h % 12 || 12}${ap}`;
}

function dur(secs) {
  const m = Math.round(secs / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h >= 100) return `${num(h)}h`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

function ago(ts) {
  if (archived()) return fmt(ts, { month: 'short', day: 'numeric', year: 'numeric' }); // "3h ago" means little once it's over
  const s = nowSec() - ts;
  if (s < 150) return L('just now');
  if (I18N) { // "vor 3 Std.", "il y a 3 h", as the language says it
    const [n, unit] = s < 3600 ? [s / 60, 'minute'] : s < 86400 ? [s / 3600, 'hour'] : [s / 86400, 'day'];
    if (s < 86400 * 30) return relTime.format(-Math.round(n), unit);
  }
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  return fmt(ts, { month: 'short', day: 'numeric', year: 'numeric' });
}

const relTime = new Intl.RelativeTimeFormat(LOCALE, { style: 'narrow' });

const fmtHours = (h) => (h >= 100 ? num(Math.round(h)) : h >= 10 ? h.toFixed(0) : num(Number(h.toFixed(1))));

// Split [start, end) into pieces that each fall inside one hour.
function eachHourChunk(start, end, fn) {
  let t = start;
  while (t < end) {
    const h = Math.floor(t / 3600) * 3600;
    const e = Math.min(end, h + 3600);
    fn(h, e - t);
    t = e;
  }
}

/* ---------- API ---------- */

class AuthError extends Error {}
// The database's free plan ran out of reads for the day; nothing loads until it resets.
class DbLimitError extends Error {}
function dbLimitMessage(resetsAt) {
  const at = new Date((resetsAt || Math.ceil(Date.now() / 86_400_000) * 86_400) * 1000)
    .toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  return L('The site hit its database’s free-plan daily limit, so nothing can load until about {at} today, when the limit resets. No data is lost; please check back then.', { at });
}

/* ---------- networks: several Minecraft servers on one page (src/stats/backends.js) ---------- */

// A network's servers ("backends"), as the Worker put them on the page: [{ id, name, color }], [] for a single
// server, which then shows nothing of this. A visitor can pick one (the menu in the top bar): the numbers, the charts, the
// leaderboard, the chat log and the deaths then show only that server, until they pick All servers again.
// The Chat log has a tab for each (renderServerTabs), and changes in place. Players on different servers don't see each other's chat,
// so it opens on the busiest one when none is picked (auto): that's for the Chat log alone, and the other pages go back to All servers.
//   drawn  the server the other pages were drawn for, when the page was loaded: with another one picked since, they start again (route)
const BK = { list: MCS.backends || [], on: null, drawn: null, auto: false };
const BK_KEY = `mcs-backend:${MCS.slug || ''}`;
const BK_ALL_KEY = `mcs-chat-all:${MCS.slug || ''}`; // All servers was picked on the Chat log, kept until the tab is closed
try {
  const v = localStorage.getItem(BK_KEY);
  if (v != null && BK.list.some((b) => b.id === v)) BK.on = BK.drawn = v;
} catch { /* private browsing: All servers */ }
const isNetwork = () => BK.list.length > 1 && !DUMMY;
const bkOf = (id) => BK.list.find((b) => b.id === (id ?? ''));
// what's read per backend: these answer ?backend= with one server's figures
const BK_PATHS = /^\/api\/(status|insights|leaderboard|snapshots|hourly|sessions|mobkills|combat|combat\/log|chat|chat\/search)(\?|$)/;
// a small coloured tag saying which server something happened on, on a network (null otherwise, or for one
// server's own page when that's the one picked)
// ('*': on all of them at once, src/stats/backends.js EVERYWHERE)
function bkTag(id, { always = false } = {}) {
  const b = id === '*' && BK.list.length > 1 ? { name: L('All'), color: 'var(--series-1)' } : bkOf(id);
  if (!b || (BK.on != null && !always)) return null;
  return el('span', { class: 'bk-tag', style: `--bk:${b.color}`, text: b.name });
}
// The menu in the top bar, beside the network's name: All servers, or one, with how many are on it in place of the
// status a single server has there. Picking reloads the page, so every chart starts again from that server's own data; the
// Chat log changes in place.
function setupBackendPick() {
  const pick = $('#bk-pick');
  if (!pick || BK.list.length < 2) return;
  // (each with its colour in the list, the accent standing for the whole network: ui.js data-color)
  pick.replaceChildren(el('option', { value: '*', text: L('All servers'), 'data-color': 'var(--series-1)' }),
    ...BK.list.map((b) => el('option', { value: b.id, text: b.name, 'data-color': b.color })));
  pick.value = BK.on ?? '*';
  pick.hidden = false;
  $('.top').classList.add('net');
  syncServerTint();
  pick.addEventListener('change', () => pickServer(pick.value === '*' ? null : pick.value));
}
// A server picked (null: all of them), in the top bar's menu or the Chat log's tabs.
function pickServer(id) {
  const onChat = !$('#view-chat').hidden;
  try {
    if (id == null) localStorage.removeItem(BK_KEY); else localStorage.setItem(BK_KEY, id);
    if (id == null && onChat) sessionStorage.setItem(BK_ALL_KEY, '1'); else sessionStorage.removeItem(BK_ALL_KEY);
  } catch { /* this page only */ }
  const same = id === BK.on;
  setServer(id);
  if (!onChat) location.reload();
  else if (!same) switchChat().catch((e) => showError(e.message));
}
// The page is on this server from now on: the menu, the top bar's color and who's online say so.
function setServer(id, { auto = false } = {}) {
  BK.on = id;
  BK.auto = auto;
  $('#bk-pick').value = id ?? '*';
  syncServerTint();
  if (state.status) renderLive();
}
// The server the Chat log opens on when none is picked: the one with the most players now (the first, when nobody's on).
function busiestServer() {
  const { of } = serverCounts();
  return BK.list.reduce((best, b) => (of(b.id).n > of(best.id).n ? b : best), BK.list[0]).id;
}
// With one server picked, the menu is in its colour and the whole bar has a tint of it, so it's plain that the page shows
// only that server. The tint can be switched off (Admin → Network → Top bar; NETWORK_TINT).
function syncServerTint() {
  const top = $('.top'), color = bkOf(BK.on)?.color;
  top.classList.toggle('net-one', BK.on != null);
  top.classList.toggle('net-tint', BK.on != null && MCS.network_tint !== false);
  if (color) top.style.setProperty('--bk', color); else top.style.removeProperty('--bk');
}
// How many are on each of the network's servers now: of(id) -> { n, text } (text: the number, Offline, or nothing when it
// isn't known); of(null), on all of them.
function serverCounts() {
  const all = onlineAll();
  const fresh = !archived() && all.last && nowSec() - all.last.ts <= 300;
  const on = new Map();
  for (const p of fresh ? all.online : []) on.set(p.backend ?? '', (on.get(p.backend ?? '') || 0) + 1);
  return {
    of(id) {
      const known = id != null && state.status?.backends?.find((b) => b.id === id);
      const n = id != null ? on.get(id) || 0 : fresh ? all.last.online || 0 : 0;
      const up = fresh && all.last.up && (!known || known.up || n > 0);
      return { n, text: !fresh ? '' : up ? num(n) : L('Offline') };
    },
  };
}
// That, beside each server in the menu and on its button, and on the Chat log's tabs. status, title: what the single
// server's status would say (renderLive).
function syncServerPick(status, title) {
  if (BK.list.length < 2) return;
  const pick = $('#bk-pick');
  const { of } = serverCounts();
  for (const o of pick.options) {
    const { text } = of(o.value === '*' ? null : o.value);
    if (o.dataset.count !== text) o.dataset.count = text;
  }
  pick.parentElement.dataset.state = status;
  if (pick.title !== title) pick.title = title;
  renderServerTabs();
}

// Every request is for this page's season (and, on a network with one server picked, that server).
// backend: another server's than that (null: all of them).
async function api(path, { backend = BK.on } = {}) {
  if (DUMMY && !path.startsWith('/api/roster')) return (await dummyApi())(path);
  const url = `${path}${path.includes('?') ? '&' : '?'}season=${SEASON}${backend != null && BK_PATHS.test(path) ? `&backend=${encodeURIComponent(backend)}` : ''}`;
  const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (res.status === 401) {
    // not let in on this server (any more): its join page
    if (MCS.slug) location.assign(`/join?server=${encodeURIComponent(MCS.slug)}`);
    throw new AuthError('unauthorized');
  }
  if (res.status === 503) {
    const body = await res.json().catch(() => null);
    if (body?.error === 'db_limit') {
      const msg = dbLimitMessage(body.resets_at);
      showError(msg);
      throw new DbLimitError(msg);
    }
  }
  if (!res.ok) throw new Error(`${path} → ${res.status}`);
  return res.json();
}

// The sample data's generator, loaded only when it's asked for. It answers the same requests the server would.
let dummy = null;
function dummyApi() {
  dummy ??= new Promise((resolve, reject) => {
    const script = el('script', { src: '/js/dashboard/dummy.js' });
    script.onload = () => rosterLoad.then((players) => resolve(window.createDummyApi({ roster: players, tz: TZ, ...Object.assign({}, ...extensions('sampleData')) })));
    script.onerror = () => reject(new Error('couldn’t load the sample data'));
    document.head.append(script);
  });
  return dummy;
}

/* ---------- teams and real names ---------- */

// The season's teams, from the server (its roster table, so real names stay out of the repository).
const roster = new Map(); // lowercased IGN -> { ign, name, team }
const rosterAliases = new Map(); // another account's lowercased name -> its player's lowercased IGN
let nameMode = recall('nameMode') === 'real' ? 'real' : 'ign'; // what the IGN / Name switch shows

// The season's teams, in their order: [{ id, name, short, color, color_dark, bar, middle, chart,
// activity, activity_with }] (the admin page edits them). bar and chart say how much of the Combat
// page a team is part of (middle: in the scoreboard bar, but between its two sides rather than as a
// side of its own), activity whether the Activity page's by-team charts show it as a series, and
// activity_with the team whose series its playtime counts in instead. Everything colored by team gets
// its color from a stylesheet written here (the page's own carries red and blue until this loads).
let teams = [];
const teamById = new Map();
// What the server's teams are used for (Admin → Teams → Use teams for; src/stats/teamsync.js teamUseOf): names in their
// team's colour, the Activity page's by-team views, and the Combat page's scoreboard and kills chart. Each is
// switched off apart, so a server can, say, colour names by LuckPerms group without splitting its charts by them.
const teamUse = { names: true, activity: true, combat: true, ...(MCS.team_use || {}) };
// What the pages call them (Admin → Teams → Call them; src/stats/teamsync.js teamWordOf): groups when they're LuckPerms
// groups, unless the admins say otherwise. groupWords() says which; the words that name them come in both forms.
const groupWords = () => MCS.team_word === 'groups';
// stats.html's own words for the teams, as groups
if (groupWords()) {
  const set = (sel, attr, text) => { const n = $(sel); if (n) { if (attr) n.setAttribute(attr, text); else n.textContent = text; } };
  set('#tl-team [data-v="teams"]', null, L('By group'));
  set('#tl-team [data-v="share"]', 'title', L('Each group\'s share of who\'s on, out of 100%'));
  set('#heat-team', 'aria-label', L('Which group'));
  set('#daily-split [data-v="teams"]', null, L('By group'));
  set('#cb-score-card h2', null, L('Groups'));
  set('#cb-score-card .card-sub', null, L('each group\'s kills and deaths'));
}
const teamInfo = (id) => teamById.get(id) || null;
const teamLabel = (id) => teamInfo(id)?.name || id;
const teamShort = (id) => teamInfo(id)?.short || id;
const teamVar = (id) => `var(--team-${id})`;
// The teams with a series of their own in the Activity page's charts, and the one a team's playtime
// counts in there: itself, the team it's grouped with, or none (left out of those charts).
const activityTeams = () => teams.filter((t) => t.activity && !t.activity_with);
// Splitting the activity charts by team only says something with two teams or more: with one, "by team"
// and "share" would just repeat everyone (or that one team) in its color, so the charts stay whole.
const teamViews = () => roster.size > 0 && activityTeams().length > 1;
function activityTeam(id) {
  const t = teamById.get(id);
  if (!t) return null;
  if (!t.activity_with) return t.activity ? t.id : null;
  const w = teamById.get(t.activity_with);
  return w && w.activity && !w.activity_with ? w.id : null;
}
const TEAM_DEFAULTS = {
  red: { name: 'Red Faction', short: 'Red', color: '#d93a33', color_dark: '#f27a72' },
  blue: { name: 'Blue Faction', short: 'Blue', color: '#2a6fe3', color_dark: '#6ea8f5' },
};
const TEAM_ID = /^[a-z0-9][a-z0-9-]{0,23}$/; // (src/admin/admin.js TEAM_RE)
const HEX = /^#[0-9a-f]{6}$/i;

function setTeams(list, players) {
  const out = (list || []).filter((t) => t && TEAM_ID.test(t.id) && HEX.test(t.color || ''));
  // a team the roster names that isn't listed (an older dashboard, or one not set up yet) still shows
  for (const p of players || []) {
    if (!TEAM_ID.test(p.team || '') || out.some((t) => t.id === p.team)) continue;
    const d = TEAM_DEFAULTS[p.team];
    const name = p.team[0].toUpperCase() + p.team.slice(1);
    out.push({ id: p.team, name: d?.name || name, short: d?.short || name, color: d?.color || '#7a7f87', color_dark: d?.color_dark || null, bar: true, middle: false, chart: true, activity: true, activity_with: null });
  }
  // a use switched off leaves every team out of it, as if each team's own switch for it were off
  for (const t of out) {
    if (!teamUse.activity) { t.activity = false; t.activity_with = null; }
    if (!teamUse.combat) { t.bar = false; t.chart = false; }
  }
  teams = out;
  teamById.clear();
  for (const t of teams) teamById.set(t.id, t);
  writeTeamStyles();
}

// On a light page a color too pale to read there (the game's white, gray, yellow and aqua, which LuckPerms groups often
// have) is darkened, keeping its hue, until it stands out from the cards about as well as the site's own red and blue.
function lightOf(t) {
  if (!HEX.test(t.color || '')) return t.color;
  let rgb = [1, 3, 5].map((i) => parseInt(t.color.slice(i, i + 2), 16));
  const lum = (c) => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  while ((0.9 + 0.05) / (lum(rgb) + 0.05) < 4) rgb = rgb.map((v) => v * 0.96);
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}
// On a dark page a team's color is its own dark one, or the light one lifted toward white.
const darkOf = (t) => (HEX.test(t.color_dark || '') ? t.color_dark : `color-mix(in oklab, ${t.color} 62%, white)`);
function writeTeamStyles() {
  let sheet = document.getElementById('team-styles');
  if (!sheet) {
    sheet = document.createElement('style');
    sheet.id = 'team-styles';
    document.head.append(sheet);
  }
  const vars = (pick) => teams.map((t) => `--team-${t.id}:${pick(t)};`).join('');
  const rules = teams.map(({ id }) => {
    const c = `var(--team-${id})`;
    return `.team-${id}{color:${c}}.team-dot.team-${id},.bar.team-${id},.fb-kills.fb-${id},.fb-key.fb-kills.fb-${id}{background:${c}}`
      + `.dbar.team-${id}{fill:${c}}.line-${id}{fill:none;stroke:${c};stroke-width:1.25;stroke-linejoin:round;stroke-linecap:round}`
      + `.area-${id}{fill:${c};opacity:.3}.fb-own.fb-${id},.fb-other.fb-${id},.fb-all.fb-${id}{--c:${c}}.fb-count.fb-${id} strong,.fb-end.fb-${id} strong{color:${c}}`
      + `.adm-team-${id} .adm-ign{color:${c}}`
      + `.heat-${id}{--lv1:color-mix(in oklab,${c} 30%,var(--lv0));--lv2:color-mix(in oklab,${c} 55%,var(--lv0));--lv3:color-mix(in oklab,${c} 78%,var(--lv0));--lv4:${c}}`;
  }).join('\n');
  sheet.textContent = `:root{${vars(lightOf)}}\n`
    + `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${vars(darkOf)}}}\n`
    + `:root[data-theme="dark"]{${vars(darkOf)}}\n${rules}`;
}

const rosterLoad = api('/api/roster').then((r) => {
  for (const a of r.aliases || []) rosterAliases.set(a.alias.toLowerCase(), a.name.toLowerCase());
  setTeams(r.teams, r.players);
  setTeamHistory(r.history);
  return r.players;
}, () => []).then((players) => {
  for (const p of players) roster.set(p.ign.toLowerCase(), p);
  syncNameToggle();
  syncHeatToggle();
  return players;
});

// A player's earlier teams, when a team change was made to count only from then on (the admin page):
// lowercased IGN -> [{ until (unix seconds), team }], oldest first. Before `until` they were on `team`.
const teamHistory = new Map();
function setTeamHistory(list) {
  teamHistory.clear();
  for (const h of list || []) {
    const key = h.ign.toLowerCase();
    if (!teamHistory.has(key)) teamHistory.set(key, []);
    teamHistory.get(key).push({ until: h.until, team: h.team });
  }
  for (const entries of teamHistory.values()) entries.sort((a, b) => a.until - b.until);
}
const historyOf = (ign) => (ign ? teamHistory.get(ign.toLowerCase()) ?? teamHistory.get(rosterAliases.get(ign.toLowerCase())) : null);
// The team a player was on at a time (unix seconds): what the by-team charts and Combat count by.
// Names show the team they're on now.
function teamAt(ign, ts) {
  const h = historyOf(ign);
  if (h) for (const e of h) if (ts < e.until) return e.team;
  return rosterOf(ign)?.team ?? null;
}
// A stretch of a player's time, cut where they changed teams: [[team, from, to], …].
function teamSpans(ign, from, to) {
  const now = rosterOf(ign)?.team ?? null;
  const h = historyOf(ign);
  if (!h) return [[now, from, to]];
  const out = [];
  let t = from;
  for (const e of h) {
    if (t >= to) break;
    if (t < e.until) {
      out.push([e.team, t, Math.min(to, e.until)]);
      t = Math.min(to, e.until);
    }
  }
  if (t < to) out.push([now, t, to]);
  return out;
}

const rosterOf = (ign) => (ign ? roster.get(ign.toLowerCase()) ?? roster.get(rosterAliases.get(ign.toLowerCase())) : null);
const realName = (ign) => rosterOf(ign)?.name ?? null;
const shownName = (ign) => (nameMode === 'real' && realName(ign)) || ign;
// the name that isn't shown, for hovering
const otherName = (ign) => (realName(ign) ? (nameMode === 'real' ? ign : realName(ign)) : null);

// A styled name ([{ t, c }] pieces, as chat shows it) with the IGN swapped for the real name when that's shown.
// The game puts a team tag ([RED], [BLUE], …) before each name; the name's color already says it.
const noTag = (t) => t.replace(/\[([A-Z0-9_-]{2,20})\]\s*/g, (tag, word) => (word === 'RED' || word === 'BLUE'
  || teams.some((x) => x.id.toUpperCase() === word || x.short.toUpperCase() === word) ? '' : tag));
function swapParts(parts, ign) {
  const real = nameMode === 'real' && ign && realName(ign);
  return parts
    .map((p) => ({ ...p, t: real && p.t.includes(ign) ? noTag(p.t).replace(ign, real) : noTag(p.t) }))
    .filter((p) => p.t);
}

// Colors a name by team, with the other name on hover.
function teamName(node, ign) {
  const r = rosterOf(ign);
  if (r && teamUse.names) node.classList.add('team', `team-${r.team}`);
  const other = otherName(ign);
  if (other) node.title = other;
  // a tag an extension puts after the name (the MMOCore extension: their guild's, a badge in its color), but not in
  // the chat log, where the game's own prefixes show (chatNameTag has what the admins switched on there)
  const tag = node.classList.contains('msg-name') ? null : extensions('nameTag', ign).find(Boolean);
  if (tag?.text && !node.querySelector('.name-tag')) node.append(nameTagNode(tag));
  return node;
}
const nameTagNode = (tag) => el('span', { class: `name-tag${tag.color ? ' name-badge' : ''}`, text: tag.text, title: tag.title || null, style: tag.color ? `--c:${tag.color}` : null });

// A name in the chat log, as an extension marks it there when the admins asked (the MMOCore extension: the guild's
// badge before it, in place of the [TAG] the game puts there, and/or the name in the guild's color).
function chatNameTag(node, ign) {
  const tag = ign && extensions('nameTag', ign, 'chat').find(Boolean);
  if (!tag) return node;
  if (tag.tint && tag.color) { node.classList.add('name-tint'); node.style.setProperty('--tint', tag.color); }
  if (tag.text) {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const game = `[${tag.text}]`;
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!t.data.includes(game)) continue;
      t.data = t.data.replace(game, '').replace(/^\s+/, '');
      break;
    }
    node.prepend(nameTagNode(tag));
  }
  return node;
}

function syncNameToggle() {
  const t = $('#name-toggle');
  // only with real names to switch to (players put on teams by their LuckPerms group or guild have none)
  t.hidden = ![...roster.values()].some((r) => r.name);
  for (const b of t.children) b.setAttribute('aria-pressed', String(b.dataset.v === nameMode));
}
$('#name-toggle').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.v === nameMode) return;
  nameMode = b.dataset.v;
  remember('nameMode', nameMode);
  syncNameToggle();
  rerenderNames();
});

/* ---------- extensions ---------- */

// Features only some servers have live apart from this file, in public/extensions/<id>/ (src/pages/extensions.js): the
// Worker puts a server's extensions on its page ahead of this script, and each adds itself to
// window.MCS_EXTENSIONS as { id, setup(api), …hooks }. setup gets the helpers below once. The hooks, all
// optional, are asked at the places they name:
//   playerTags(name, gear) -> [nodes]    after the team on a player's page
//   playerBadges(name, gear) -> [nodes]  a line under the player's name (and team), whether or not they're on the roster
//   modelLines(name, gear) -> [nodes]    lines under the player's 3D model
//   modelSpec(name, gear)  -> { offhand?, aura? }  what the model holds in its off hand, and its particles
//   playerCard(name, gear) -> node|null  a card beside Combat on the player's page
//   playerDetails(name, gear) -> node|null  a full-width section after it (Admin → Layout: "Extension details")
//   playerSection(id, name, gear) -> node|null  one of the sections the extension adds to the player page (its
//                             `layout.player`, below), or null to leave it hidden
//   combatLoad({ refresh })  -> promise  what the Combat page needs from the extension, fetched before it's drawn
//                             (and again each minute while it's open, with refresh: true)
//   combatSection(id, view) -> node|null  one of the sections the extension adds to the Combat page (`layout.combat`);
//                             view is what the page shows ({ from, to, rows, all })
//   combatSeries()         -> [{ key, label, color, is(death) }]  parts of their own in the Combat chart's bars, ahead
//                             of the site's (a death counts in the first part it fits)
//   combatBoard()          -> { label, note, title?, players: [{ name, kills, deaths, kd, active?, …more }], cols: [{ key,
//                             label, hint, first (1 or -1), text(p), title?(p), bar? }], first?: true } | null
//                             a count of its own the Combat leaderboard can show instead of the death log's (a switch
//                             in its heading; first: it opens on this one unless the visitor picked otherwise)
//   layoutNames            (not a hook: a property) { extension?: [name, note], extensionwide?: [name, note] }: what
//                             its playerCard and playerDetails are called in Admin → Layout & UI, and what they show
//   layout                 (not a hook: a property) the extension's places in the layout: { player: { after, sections },
//                             <its page id>: { own: true, name, sections, tiles } } (see "layout" below; src/pages/extensions.js
//                             has the same for the Worker)
//   nameTag(name, where)   -> { text, title?, color?, tint? }|null  a small tag after a player's name wherever it's drawn
//                             (a badge on `color` when it has one): the MMOCore extension's guild tags. In the chat log
//                             where is 'chat': text (or none) is a badge before the name, tint colors the name in
//                             `color`. Call rerenderNames() once they've loaded
//   weaponRank(item)       -> number|null  where an item ranks as the weapon their 3D model holds (lower first;
//                             the game's own run from 0 up); null leaves it to the page
//   rosterColumn()         -> { key, title, plural, none, options: [[value, label]], label(value) }
//                             a column on Admin → Teams' roster and in Players, kept in the roster row's `key`
//   sampleData()           -> options for the sample data's generator (public/js/dashboard/dummy.js)
//   page()                 -> { id, title, show(root, { refresh }), names?(root) }  a page of its own, at
//                             #/<id>, with a tab after Chat log. show draws it into root (a promise; called
//                             again with refresh: true each minute while it's open), names redraws it when
//                             the IGN / Name switch is used
// With no extensions, every one of those places is simply empty.
// (window.MCS_ADDONS: where an extension's script went when they were called add-ons)
const EXTENSIONS = [window.MCS_EXTENSIONS, window.MCS_ADDONS].flatMap((list) => (Array.isArray(list) ? list : []));
let extensionsSetUp = false;
function extensions(hook, ...args) {
  if (!extensionsSetUp) {
    extensionsSetUp = true;
    for (const a of EXTENSIONS) a.setup?.({
      el, $, icon, recall, remember, ago, rosterOf, BASE,
      // for an extension's page: the server's data, players as the rest of the site shows them, teams, tooltips
      api, fmt, headImg, shownName, teamName, playerLink, showTip, hideTip, setItemIcon, itemGlint, advTexture,
      rosterLoad, activityTeams, activityTeam, archived,
      // items as the rest of the page shows them: name in its colors, the game's tooltip
      gearItemLook, itemTip, itemTipNode, mcRuns, dur, sv, nowSec,
      // a player's page opened at one of its cards ('combat'), and its data fetched ahead on hover
      playerAt, prefetchPlayer,
      // for an extension's own page: arrange its sections and tiles by Admin → Layout & UI
      arrangeLayout,
      // names drawn again (after an extension's name tags have loaded)
      rerenderNames: () => rerenderNames(),
    });
  }
  const out = [];
  for (const a of EXTENSIONS) {
    try {
      const r = a[hook]?.(...args);
      if (r != null) out.push(r);
    } catch (err) {
      console.error(`extension ${a.id}, ${hook}:`, err);
    }
  }
  return out;
}

// The extensions' own pages: [{ id, title, show, names?, root }]. The first time this is asked, each gets its
// tab (after Chat log) and an empty view to draw in.
let extensionPageList = null;
function extensionPages() {
  if (extensionPageList) return extensionPageList;
  extensionPageList = [];
  for (const p of extensions('page')) {
    if (!p || !/^[a-z][a-z0-9-]{0,23}$/.test(p.id || '') || typeof p.show !== 'function' || document.getElementById(`view-${p.id}`)) continue;
    $('#tab-live').before(el('a', { href: `#/${p.id}`, id: `tab-${p.id}`, text: p.title || p.id }), '\n        ');
    const root = el('section', { id: `view-${p.id}`, class: 'extension-view', hidden: '' });
    $('#view-chat').after(root);
    extensionPageList.push({ ...p, root });
  }
  // (in the saved order, or the one Layout & UI is trying; this can run before either is set up)
  let order = null;
  try { order = (srv.draft ? srv.draft.layout : layoutSaved)?.tabs; } catch { /* not yet */ }
  applyTabOrder(order);
  return extensionPageList;
}
const extensionPageAt = (hash = location.hash) => extensionPages().find((p) => hash === `#/${p.id}`) || null;
async function showExtensionPage(page, opts = {}) {
  showView(page.id);
  document.title = `${page.title} · ${SITE}`;
  await page.show(page.root, opts);
}

/* ---------- layout: how each page's sections and number tiles are arranged (Admin → Layout) ---------- */

// The same pages, sections and tiles as src/pages/layout.js, as the admin page names them.
//   section: [id, name, glyph (the little drawing Admin → Layout shows), renamable, note?]
const LAYOUT_PAGES = {
  home: {
    name: LA('Activity'), href: '#/',
    sections: [
      ['about', LA('About the server'), 'about', false, LA('Icon, name and description from Server. Shown when Server → Header is on (on by default once there’s an icon).')],
      ['now', LA('Right now'), 'tiles', false, LA('The number tiles and who’s online')],
      ['timeline', LA('Players online'), 'line', true],
      ['daily', LA('Daily activity'), 'bars', true],
      ['weekly', LA('This week vs last week'), 'tiles', true],
      ['leaderboard', LA('Leaderboard'), 'rows', true],
      ['busiest', LA('Busiest times'), 'grid', true],
      ['growth', LA('New and returning players'), 'bars', true],
      ['calendar', LA('Calendar'), 'grid', true],
      ['retention', LA('Retention'), 'line', true],
      ['regulars', LA('Regulars who stopped'), 'rows', true],
      ['joins', LA('Join addresses'), 'rows', true, LA('Only admins see it. Needs mod 2.19.0.')],
      ['commands', LA('In-game commands'), 'commands', true],
    ],
    tiles: [['online', LA('Online now')], ['peak', LA('Peak today')], ['played', LA('Total played')], ['seen', LA('Players seen')]],
    // who's online as name chips, or (names off) just their heads, with the name and time on hover; and, section by
    // section, whether AFK time is told apart from time played (src/stats/afk.js; only offered on a server that has it).
    // [key, name, shown at first, the name mid-sentence (else it's lower-cased)]
    toggles: {
      // (afkcount: the amber "1 AFK" under the Online now number, which servers switch on if they want it)
      now: [['names', LA('Names'), true], ['afk', LA('AFK time'), true, LA('AFK time')], ['afkcount', LA('AFK count'), false, LA('AFK count')]],
      timeline: [['afk', LA('AFK time'), true, LA('AFK time')]],
      daily: [['afk', LA('AFK time'), true, LA('AFK time')]],
      leaderboard: [['afk', LA('AFK time'), true, LA('AFK time')]],
    },
  },
  player: {
    name: LA('Player'), href: null,
    sections: [
      ['extension', LA('Extension card'), 'card', false, LA('What the server’s extensions show beside Combat. Only there with an extension.')],
      ['combat', LA('Combat'), 'score', true],
      ['extensionwide', LA('Extension details'), 'card', false, LA('More from the server’s extensions (the MMOCore extension: professions, attributes, stats and level over time). Only there with an extension that has some.')],
      ['activity', LA('Activity'), 'bars', true],
      ['when', LA('When they play'), 'grid', true],
      ['recent', LA('Recent sessions'), 'rows', true],
      ['advancements', LA('Advancements'), 'tree', true, LA('Shows once the mod has sent their advancements.')],
    ],
    tiles: [['total', LA('Total played')], ['sessions', LA('Sessions')], ['longest', LA('Longest session')], ['chat', LA('Chat messages')],
      ['mined', LA('Blocks mined')], ['placed', LA('Blocks placed')]],
  },
  combat: {
    name: LA('Combat'), href: '#/combat',
    sections: [['score', LA('Teams'), 'score', true], ['chart', LA('Kills and deaths over time'), 'bars', true],
      ['trend', LA('Over time'), 'line', true, LA('Player kills, mob kills and deaths each day. Mob kills need mod 2.19.0.')],
      ['weapons', LA('Top PvP weapons'), 'rows', true], ['leaderboard', LA('Leaderboard'), 'rows', true]],
    tiles: null,
    // whether Over time's mob kills line is on until whoever's looking clicks its key (trendIsOff)
    toggles: { trend: [['mobs', LA('Mob kills by default'), true, LA('Mob kills')]] },
  },
};
const LAYOUT_DEFAULT_W = {
  home: {
    about: 'full', now: 'full', timeline: 'full', daily: 'full', weekly: 'full', leaderboard: 'wide', busiest: 'narrow',
    growth: 'full', calendar: 'full', retention: 'wide', regulars: 'narrow', joins: 'full', commands: 'full',
  },
  player: { extension: 'narrow', combat: 'wide', extensionwide: 'full', activity: 'full', when: 'narrow', recent: 'wide', advancements: 'full' },
  combat: { score: 'full', chart: 'full', trend: 'full', weapons: 'full', leaderboard: 'full' },
};
const LAYOUT_SPAN = { full: 6, wide: 4, half: 3, narrow: 2 };
// A section's ways of showing something (src/pages/layout.js VIEWS; the row's v), as Admin → Layout & UI names them; the
// first is the default. Busiest times' switch between the teams (syncHeatToggle). Functions, for the word the server
// calls its teams by.
const LAYOUT_VIEWS = {
  home: {
    busiest: () => ({
      label: groupWords() ? LA('Groups') : LA('Teams'),
      list: [
        ['each', LA('A button for each')],
        ['mix', LA('Only All and Mix')],
        ['pick', LA('All, a menu, Mix')],
        ['all', LA('Everyone together')],
      ],
    }),
  },
};
const viewsOf = (page, id) => LAYOUT_VIEWS[page]?.[id]?.() || null;
const viewOf = (page, s) => { const v = viewsOf(page, s.id); return v ? (v.list.some(([k]) => k === s.v) ? s.v : v.list[0][0]) : null; };
// The sections only the server's admins see (src/pages/layout.js ADMIN_ONLY): ones Admin → Layout & UI can make
// admin-only, and whether they are until it does; and Join addresses, which always are. The API leaves out what they
// show for anyone else, so hiding them here is only so nobody sees an empty card.
const LAYOUT_ADMIN = { home: { growth: true, retention: true, regulars: true } };
const LAYOUT_ALWAYS_ADMIN = { home: ['joins'] };
const adminDefaultOf = (page, id) => LAYOUT_ADMIN[page]?.[id];
const adminOnlyOf = (page, s) => !!LAYOUT_ALWAYS_ADMIN[page]?.includes(s.id) || (adminDefaultOf(page, s.id) != null && (typeof s.admin === 'boolean' ? s.admin : adminDefaultOf(page, s.id)));
// Whether whoever's looking sees the admin-only sections: an admin of this server (as the page was given, until
// /api/me answers: setMe), or anyone on the sample data, which shows everything the page can.
const layoutWho = { known: false, admin: false };
const seesAdminOnly = () => DUMMY || (layoutWho.known ? layoutWho.admin : !!MCS.admin);
// The pages that are off here, for everyone, admins too: switched off on Admin → Chat and deaths or Admin → Liveview ('site'), or in the
// mod's config with record_chat=false or liveview=false ('mod'). Those have no tab, no links to them, and their address lands on
// Activity (src/core/tenant.js pagesOff). what: 'chat_log', 'combat' or 'liveview'.
const pageOff = (what, why = null) => { const off = (!DUMMY && MCS.pages_off?.[what]) || []; return why ? off.includes(why) : off.length > 0; };
const chatLogShown = () => !pageOff('chat_log');

// Extensions' places in the layout (each one's `layout`, as src/pages/extensions.js has it for src/pages/layout.js): sections they
// add to the site's pages, put in after one of the page's own, and pages of their own (the MMOCore extension's
// Profiles page). Sections: [id, name, glyph, renamable, note, width, hidden by default?]; tiles: [id, name, hidden?].
// A section an extension adds to a page here gets an empty card in it, for the extension to fill (playerSection).
const LAYOUT_DEFAULT_HIDE = {}; // page (or 'tiles:' + page) -> ids that start hidden
for (const a of EXTENSIONS) {
  for (const [key, spec] of Object.entries(a.layout || {})) {
    const page = spec.page || key; // an extension with two places on one page names the page
    const rows = spec.sections || [];
    if (spec.own) {
      LAYOUT_PAGES[page] = {
        name: (typeof spec.name === 'function' ? spec.name() : spec.name) || page, href: spec.href || `#/${page}`, ext: a.id,
        sections: rows.map(([id, name, glyph, ren, note]) => [id, name, glyph, ren, note]),
        tiles: spec.tiles ? spec.tiles.map(([id, name]) => [id, name]) : null,
        // board id -> what its bars are on Auto (as a background), for the swatch
        accents: spec.accents ? new Map(Object.entries(spec.accents)) : null,
        // board id -> [[key, name, shown at first]]: what it can show or leave out (the layout's `t`)
        toggles: spec.toggles || null,
      };
      LAYOUT_DEFAULT_W[page] = {};
    } else if (LAYOUT_PAGES[page]) {
      const list = LAYOUT_PAGES[page].sections;
      const at = list.findIndex(([id]) => id === spec.after);
      list.splice(at < 0 ? list.length : at + 1, 0, ...rows.map(([id, name, glyph, ren, note]) => [id, name, glyph, ren, note, a.id]));
      const box = document.querySelector(`.lay[data-page="${page}"]`);
      const after = box?.querySelector(`:scope > [data-sec="${spec.after}"]`);
      for (const [id] of [...rows].reverse()) {
        const node = el('section', { class: 'card extension-card extension-sec', id: `p-ext-${id}`, 'data-sec': id, hidden: '' }, el('div', { class: 'extension-sec-body' }));
        if (after) after.after(node); else box?.append(node);
      }
    } else continue;
    for (const [id, , , , , w, hide] of rows) {
      LAYOUT_DEFAULT_W[page][id] = w;
      if (hide) (LAYOUT_DEFAULT_HIDE[page] ??= new Set()).add(id);
    }
    for (const [id, , hide] of spec.tiles || []) if (hide) (LAYOUT_DEFAULT_HIDE[`tiles:${page}`] ??= new Set()).add(id);
  }
}
const hiddenAtFirst = (page, id) => !!LAYOUT_DEFAULT_HIDE[page]?.has(id);
// The colors a board's bars can be given in Admin → Layout & UI (the pages that list `accents`: the MMOCore
// extension's boards), as src/pages/layout.js ACCENTS; none is the board's own colors (a class's, a currency's, …).
const LAYOUT_ACCENTS = [
  ['accent', LA('The site’s accent'), 'var(--series-1)'], ['red', LA('Red'), 'var(--rpg-red, var(--critical))'], ['orange', LA('Orange'), 'var(--series-2)'],
  ['amber', LA('Gold'), 'var(--series-3)'], ['green', LA('Green'), 'var(--good)'], ['teal', LA('Teal'), 'var(--rpg-teal, #14918c)'],
  ['blue', LA('Blue'), 'var(--accent-blue)'], ['purple', LA('Purple'), 'var(--rpg-purple, #8a55d6)'], ['pink', LA('Pink'), 'var(--rpg-pink, #cf4689)'],
];
const accentOf = (c) => LAYOUT_ACCENTS.find(([k]) => k === c);
// A board's switches (its page's `toggles`): the ones set, kept as given (or null), and whether one is on now.
function togglesOf(page, id, t) {
  const keys = LAYOUT_PAGES[page]?.toggles?.[id];
  if (!keys || !t || typeof t !== 'object') return null;
  const out = Object.fromEntries(keys.filter(([k]) => typeof t[k] === 'boolean').map(([k]) => [k, t[k]]));
  return Object.keys(out).length ? out : null;
}
const toggleOn = (page, s, [k, , first]) => (typeof s.t?.[k] === 'boolean' ? s.t[k] : first);

// The player page's two places for extensions are called what this server's extensions put there (their
// `layoutNames`: the MMOCore extension's Character card and RPG profile), with what they show; Admin → Layout & UI
// keeps the place's own name ("Extension card") in grey under it. (Another server's extensions never load here.)
const LAYOUT_KIND = {}; // 'page:id' -> the place's own name, where an extension's name stands in for it
for (const [id, kind] of [['extension', LA('Extension card')], ['extensionwide', LA('Extension details')]]) {
  const named = EXTENSIONS.map((a) => a.layoutNames?.[id]).filter((x) => Array.isArray(x) && x[0]);
  const row = LAYOUT_PAGES.player.sections.find(([x]) => x === id);
  if (!named.length || !row) continue;
  row[1] = named.map(([n]) => n).join(' + ');
  row[4] = named.map(([, note]) => note).filter(Boolean).join(' ');
  LAYOUT_KIND[`player:${id}`] = kind;
}

// Every page and tile, in a layout's order, filled in where it says nothing (as src/pages/layout.js cleanLayout).
function fullLayout(l) {
  const out = { tiles: {}, ...(Array.isArray(l?.tabs) && l.tabs.length && { tabs: [...l.tabs] }), ...(Array.isArray(l?.pins) && l.pins.length && { pins: [...l.pins] }) };
  for (const [page, info] of Object.entries(LAYOUT_PAGES)) {
    const ids = info.sections.map(([id]) => id);
    const given = (Array.isArray(l?.[page]) ? l[page] : []).filter((s) => ids.includes(s?.id));
    // (admin: always there on a section that can be admin-only, as src/pages/layout.js)
    const adminOf = (s) => (adminDefaultOf(page, s.id) != null ? { admin: typeof s.admin === 'boolean' ? s.admin : adminDefaultOf(page, s.id) } : {});
    const rows = given.map((s) => ({ id: s.id, w: LAYOUT_SPAN[s.w] ? s.w : LAYOUT_DEFAULT_W[page][s.id], ...(s.hide && { hide: true }), ...(s.title && { title: s.title }), ...(accentOf(s.c) && { c: s.c }), ...(togglesOf(page, s.id, s.t) && { t: togglesOf(page, s.id, s.t) }), ...(viewsOf(page, s.id) && s.v && viewOf(page, s) === s.v && s.v !== viewsOf(page, s.id).list[0][0] && { v: s.v }), ...adminOf(s) }));
    // a section that's new since the layout was saved goes between the two it sits between by default, when
    // the layout has both in that order; otherwise at the end (as src/pages/layout.js)
    // (the nearest ones it has on each side, so two new sections in a row both find their place)
    ids.forEach((id, i) => {
      if (rows.some((r) => r.id === id)) return;
      let before = -1, after = -1;
      for (let k = i - 1; k >= 0 && before < 0; k--) before = rows.findIndex((r) => r.id === ids[k]);
      for (let k = i + 1; k < ids.length && after < 0; k++) after = rows.findIndex((r) => r.id === ids[k]);
      rows.splice(before >= 0 && after > before ? before + 1 : rows.length, 0, { id, w: LAYOUT_DEFAULT_W[page][id], ...(hiddenAtFirst(page, id) && { hide: true }), ...adminOf({ id }) });
    });
    out[page] = rows;
    if (info.tiles) {
      const tids = info.tiles.map(([id]) => id);
      const t = (Array.isArray(l?.tiles?.[page]) ? l.tiles[page] : []).filter((x) => tids.includes(x?.id)).map((x) => ({ id: x.id, ...(x.hide && { hide: true }) }));
      for (const id of tids) if (!t.some((x) => x.id === id)) t.push({ id, ...(hiddenAtFirst(`tiles:${page}`, id) && { hide: true }) });
      out.tiles[page] = t;
    }
  }
  return out;
}
const defaultLayout = () => fullLayout({});

// The top bar's tabs in the layout's order (Admin → Layout & UI): the site's own and extensions' pages; Admin stays
// last. A tab the order doesn't name keeps its place after the ones it does.
function applyTabOrder(order) {
  const admin = document.getElementById('tab-admin');
  if (!admin) return;
  const ids = order?.length ? order : TAB_DEFAULT_ORDER();
  for (const id of ids) {
    const a = document.getElementById(`tab-${id}`);
    if (a && a !== admin) admin.before(a, '\n        ');
  }
  try { applyPins(); } catch { /* the page is still starting: syncLiveTab does it */ }
}
// Admin pages pinned to the top bar (Admin → Layout & UI → Tabs), just before Admin and only for admins. The same list
// as src/pages/layout.js ADMIN_PAGES. Away from the Admin menu a name has to say which page it is: Liveview is a tab already.
const PIN_NAMES = {
  players: LA('Manage players'), teams: LA('Manage teams'), layout: LA('Layout & UI'), server: LA('Server settings'), extensions: LA('Extensions'),
  liveview: LA('Liveview settings'), discord: LA('Discord bot'), network: LA('Network settings'), roles: LA('Roles'), rewinds: LA('Moderation'),
  chatlog: LA('Chat settings'), mod: LA('Mod and commands'), data: LA('Connection and data'), analytics: LA('Analytics'), performance: LA('Server performance'),
  usage: LA('Usage limits'), import: LA('Import data'), export: LA('Export data'),
};
function applyPins(given) {
  const nav = $('#tab-admin').parentElement;
  // (nothing to do for anyone else, or before /api/me has said who this is: srv and admin aren't there yet)
  if (!site.admin && !nav.querySelector('.tab-pin')) return;
  const pins = given ?? (srv.draft ? srv.draft.layout : layoutSaved)?.pins;
  for (const a of nav.querySelectorAll('.tab-pin')) a.remove();
  const shown = site.admin ? Object.keys(PIN_NAMES).filter((id) => pins?.includes(id) && (id !== 'roles' || site.super)) : [];
  for (const id of shown) $('#tab-admin').before(el('a', { href: `#/admin/${id}`, class: 'tab-pin', 'data-pin': id, text: PIN_NAMES[id] }));
  nav.classList.toggle('has-pins', shown.length > 0);
  markPins();
}
// On a pinned admin page its own tab is the current one, rather than Admin.
function markPins() {
  const open = $('#view-admin').hidden ? null : admin.tab;
  let pinned = false;
  for (const a of document.querySelectorAll('.tab-pin')) {
    const here = a.dataset.pin === open;
    if (here) { a.setAttribute('aria-current', 'page'); pinned = true; } else a.removeAttribute('aria-current');
  }
  if (open && !pinned) $('#tab-admin').setAttribute('aria-current', 'page');
  else $('#tab-admin').removeAttribute('aria-current');
  // more tabs than fit: the current one is scrolled to
  const nav = $('#tab-admin').parentElement, here = nav.querySelector('[aria-current]');
  if (here && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = here.offsetLeft - nav.offsetLeft - (nav.clientWidth - here.offsetWidth) / 2;
}
// the tabs as they come: Activity, Combat, Chat log, extensions' pages, Liveview
const TAB_DEFAULT_ORDER = () => ['activity', 'combat', 'chat', ...extensionPages().map((p) => p.id), 'live'];
let layoutSaved = fullLayout(MCS.layout); // as everyone sees it

// A section's heading, where it can be renamed.
const layoutHeading = (node) => node.querySelector(':scope > .card-head h2');

// Rows of sections in a 6-column grid: each takes its width, and the last one in a row grows to fill it,
// so a section that's switched off (or has nothing to show yet, like Advancements) leaves no hole.
function packLayout(box) {
  const items = [...box.children].filter((n) => n.dataset.sec && !n.hidden && !n.classList.contains('lay-off'));
  let row = [], used = 0;
  const close = () => {
    if (!row.length) return;
    row.at(-1)[1] += 6 - used;
    for (const [n, span] of row) {
      n.style.setProperty('--span', span);
      n.classList.toggle('lay-solo', row.length === 1);
    }
    row = [];
    used = 0;
  };
  for (const n of items) {
    const span = LAYOUT_SPAN[n.dataset.w] || 6;
    if (used + span > 6) close();
    row.push([n, span]);
    used += span;
  }
  close();
}

// Puts a layout on the page: the saved one, or Admin → Layout's while it's being changed.
function applyLayout(layout, { redraw = true } = {}) {
  if (extensionPageList) { applyTabOrder(layout.tabs); applyPins(layout.pins || []); }
  for (const page of Object.keys(LAYOUT_PAGES)) {
    const box = document.querySelector(`.lay[data-page="${page}"]`);
    if (box) placeSections(box, layout[page]);
  }
  for (const [page, tiles] of Object.entries(layout.tiles)) {
    const box = document.querySelector(`[data-tiles="${page}"]`);
    if (box) placeTiles(box, tiles);
  }
  if (redraw) redrawCharts();
  // Busiest times' switch, when how it shows the teams changed (LAYOUT_VIEWS)
  const view = $('[data-sec="busiest"]')?.dataset.view || 'each';
  if (redraw && view !== heatViewShown && state.status) renderServerWeekGrid().catch(() => {});
  heatViewShown = view;
}
let heatViewShown = null;
// An extension's page (one of its own, drawn when it's opened): its sections and tiles arranged by the layout as
// everyone sees it, or as Admin → Layout & UI has it while it's being changed. box: its .lay[data-page].
function arrangeLayout(box) {
  const page = box?.dataset.page;
  if (!LAYOUT_PAGES[page]) return;
  const layout = srv.draft ? fullLayout(srv.draft.layout) : layoutSaved;
  placeSections(box, layout[page]);
  const tiles = box.parentElement?.querySelector(`[data-tiles="${page}"]`);
  if (tiles && layout.tiles[page]) placeTiles(tiles, layout.tiles[page]);
}
function placeSections(box, list) {
  {
    for (const s of list) {
      const node = box.querySelector(`:scope > [data-sec="${s.id}"]`);
      if (!node) continue;
      box.append(node);
      node.dataset.w = s.w;
      // an admin-only section is left off for everyone else, and says so to the admins who see it
      const adminOnly = adminOnlyOf(box.dataset.page, s);
      node.classList.toggle('lay-off', !!s.hide || (adminOnly && !seesAdminOnly()));
      adminOnlyTag(node, adminOnly);
      // what it leaves out (its `toggles` that are off), for its page's CSS
      const off = (LAYOUT_PAGES[box.dataset.page]?.toggles?.[s.id] || []).filter((tg) => !toggleOn(box.dataset.page, s, tg)).map(([k]) => k);
      if (off.length) node.dataset.hide = off.join(' '); else delete node.dataset.hide;
      // how it shows what it shows, where it has a choice (LAYOUT_VIEWS)
      const view = viewOf(box.dataset.page, s);
      if (view) node.dataset.view = view; else delete node.dataset.view;
      // a color of its own for its bars (style.css: .lay > [data-accent])
      const accent = accentOf(s.c);
      if (accent) { node.dataset.accent = s.c; node.style.setProperty('--lay-c', accent[2]); } else { delete node.dataset.accent; node.style.removeProperty('--lay-c'); }
      const h = layoutHeading(node);
      if (h) {
        h.dataset.title0 ??= h.textContent;
        h.textContent = s.title || h.dataset.title0;
      }
    }
    packLayout(box);
  }
}
// "Only admins see this" beside an admin-only section's heading (Join addresses has its own in stats.html). Under a
// heading with its words beneath it, the heading and the tag share a row.
function adminOnlyTag(node, on) {
  const h = layoutHeading(node);
  if (!h || node.querySelector(':scope > .card-head .adm-only-tag:not([data-lay])')) return;
  let tag = node.querySelector(':scope > .card-head .adm-only-tag[data-lay]');
  if (!on) { tag?.remove(); return; }
  if (tag) return;
  tag = el('span', { class: 'adm-only-tag', 'data-lay': '', text: L('Only admins see this') });
  if (h.parentElement.classList.contains('card-title-stacked')) {
    const row = el('span', { class: 'card-title-row' });
    h.before(row);
    row.append(h);
  }
  h.after(tag);
}
function placeTiles(box, tiles) {
  {
    for (const t of tiles) {
      const node = box.querySelector(`:scope > [data-tile="${t.id}"]`);
      if (node) { box.append(node); node.classList.toggle('lay-off', !!t.hide); }
    }
    const shown = [...box.children].filter((n) => !n.classList.contains('lay-off'));
    box.dataset.n = String(shown.length);
    // in a row of two, an odd one out takes the whole row
    for (const n of box.children) n.classList.toggle('tile-wide', shown.length % 2 === 1 && n === shown.at(-1));
  }
}
// a section that shows or hides itself (no extension card, no advancements yet) is packed again
for (const box of document.querySelectorAll('.lay')) {
  const mo = new MutationObserver(() => packLayout(box));
  for (const n of box.children) mo.observe(n, { attributes: true, attributeFilter: ['hidden'] });
}
applyLayout(layoutSaved, { redraw: false });

// The top of the Activity page: the server's icon, name and description (Admin → Server), as saved, or as
// they're being changed there.
// Shown only when the owner switches it on; until they choose, it's on once there's an icon.
// What can be behind it (BANNER_BGS in src/pages/layout.js, and '' the plain card): [value, name, what it is].
const BANNER_BGS = [
  ['', LA('Plain'), LA('The card as every other card on the page.')],
  ['art', LA('Icon art'), LA('The icon blown up behind it, pixels kept square, fading to dark under the words.')],
  ['accent', LA('Accent'), LA('The accent color, darkened under the words.')],
  ['night', LA('Night'), LA('A deep purple, with the words in white.')],
];
// What phones show under the name, where there's room beside the icon for a line or three: the short description from
// Admin → Server, or without one the description's first sentence, cut at a word when that's too long.
const MAX_ABOUT_SHORT = 100; // (as in src/pages/layout.js)
function shortAbout(about, short = '') {
  if (short.trim()) return short.trim();
  const line = about.trim().split('\n')[0].trim();
  // a sentence ends at . ! or ? with a space after it (so not in "1.21" or "play.example.net"), or at 。！？
  const first = /^.*?(?:[.!?]+(?=\s)|[。！？]+)/.exec(line)?.[0] || line;
  if (first.length <= MAX_ABOUT_SHORT) return first;
  const cut = first.slice(0, MAX_ABOUT_SHORT); // (its last word goes, whole or not: the … needs the room)
  const at = cut.search(/\s\S*$/);
  // a language without spaces, or one very long word, is cut where it is
  return `${(at > MAX_ABOUT_SHORT / 2 ? cut.slice(0, at) : [...cut].slice(0, -1).join('')).replace(/[\s,;:.–—-]+$/, '')}…`;
}
const bannerOn = (setting, iconUrl) => (setting === '1' ? true : setting === '0' ? false : !!iconUrl);
function renderAbout() {
  const f = srv.draft;
  const about = f ? f.about.trim() : MCS.about || '';
  const short = shortAbout(about, (f ? f.about_short : MCS.about_short) || '');
  const iconUrl = f && f.icon !== undefined ? f.icon || null : MCS.icon || null;
  const img = $('#about-icon');
  $('#about-card').hidden = !bannerOn(f ? f.banner : MCS.banner || '', iconUrl) || (!about && !short && !iconUrl);
  $('#about-name').textContent = (f?.name.trim() || MCS.name || '');
  $('#about-desc').textContent = about;
  $('#about-desc').hidden = !about;
  $('#about-short').textContent = short;
  $('#about-short').hidden = !short;
  img.hidden = !iconUrl;
  if (iconUrl && img.getAttribute('src') !== iconUrl) img.src = iconUrl;
  // the backdrop: 'art' needs an icon to blow up, so without one it's the plain card
  const bg = f ? f.banner_bg : MCS.banner_bg || '';
  const card = $('#about-card');
  card.dataset.bg = bg === 'art' && !iconUrl ? '' : bg;
  $('#about-art').style.setProperty('--art', iconUrl ? `url("${iconUrl}")` : 'none');
}

// What players can type in game: the mod's /mcstats commands (mod McstatsCommands.HELP). Keep them in step with the mod.
//   [command, what it does, id]: the id is what Admin → Mod and commands switches it off by (src/mod/commands.js);
//   help has none, and can't be switched off.
const MC_COMMANDS = [
  ['/mcstats', 'Open the mcstats menu', 'view'],
  ['/mcstats profile', 'Choose what you hold and your particles on the website', 'profile'],
  ['/mcstats stats', 'Every player’s stats', 'stats'],
  ['/mcstats stats <player>', 'One player’s stats', 'stats'],
  ['/mcstats top', 'Leaderboards', 'top'],
  ['/mcstats page', 'A link to your page on the website', 'link'], // ('/mcstats link' before mod 2.32.0)
  ['/mcstats connect', 'Connect your mcstats account, to chat as yourself here', 'connect'],
  ['/mcstats disconnect', 'Disconnect your mcstats account', 'disconnect'],
  ['/mcstats particle <name>', 'Set your particles (or none)', 'particle'],
  ['/mcstats reset', 'Go back to the automatic look', 'reset'],
  ['/mcstats flag <player>', 'Report a player you think is cheating; the moment is recorded for the mods', 'flag'],
  ['/mcstats record <player> <minutes>', 'Record a player for a while (mods and admins)', 'record'],
  ['/mcstats help', 'This list, in game', null],
];
// The ones the server's mod has, as that version calls them (src/mod/commands.js works out which from its version).
const modCommands = () => MC_COMMANDS.filter(([, , id]) => !MCS.commands?.gone?.includes(id))
  .map(([cmd, what, id]) => [id === 'link' && MCS.commands?.page === false ? '/mcstats link' : cmd, what, id]);
// The mod's /liveview commands (LiveviewCommands.java), for Admin → Mod and commands. op: operators only.
const LIVEVIEW_COMMANDS = [
  ['/liveview help', LA('List these commands in game'), false],
  ['/liveview who', LA('Who is watching right now'), true],
  ['/liveview access', LA('Which dashboard accounts may use Liveview'), true],
  ['/liveview access viewer <account>', LA('Let an account watch'), true],
  ['/liveview access control <account>', LA('Let an account watch and use controls'), true],
  ['/liveview access remove <account>', LA('Take an account off the list'), true],
  ['/liveview key viewer', LA('Make a new viewer key (the old one stops working)'), true],
  ['/liveview key control', LA('Make a new control key (the old one stops working)'), true],
];
// The In-game commands box on the Activity page: the commands that are on (MCS.commands.off are the ones the
// server's admins switched off), each a button that copies it. Unless the admins chose otherwise the box
// starts closed, and its heading opens it. open: what this visitor did with it since the page loaded.
let commandsOpen = null;
function renderCommands() {
  const list = $('#cmd-list');
  if (!list) return;
  const off = MCS.commands?.off || [];
  const fold = MCS.commands ? MCS.commands.fold !== false : true;
  const rows = modCommands().filter(([, , id]) => !id || !off.includes(id));
  list.replaceChildren(...rows.map(([cmd, what]) => {
    // up to the first "<": the part that can be typed as it is, as the mod's own help does
    const typed = cmd.includes('<') ? cmd.slice(0, cmd.indexOf('<')) : cmd;
    const btn = el('button', { type: 'button', class: 'cmd-code', title: L('Copy {command}', { command: typed.trim() }), text: cmd });
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(typed);
        toast(L('Copied {command}', { command: typed.trim() }));
      } catch {
        toast(L('Couldn’t copy. Type it in Minecraft chat.'), { error: true });
      }
    });
    return el('li', { class: 'cmd-row' }, btn, el('span', { class: 'cmd-what', text: L(what) }));
  }));
  const card = list.closest('.card'), head = card?.querySelector('.card-head');
  if (!head) return;
  const open = !fold || commandsOpen === true;
  card.classList.toggle('cmd-fold', fold);
  card.classList.toggle('cmd-closed', !open);
  list.hidden = !open;
  const sub = head.querySelector('.card-sub');
  if (sub) sub.textContent = open ? L('type these in Minecraft chat · click one to copy it') : L('what players can type in Minecraft chat · click to show');
  if (fold) {
    head.setAttribute('role', 'button');
    head.setAttribute('tabindex', '0');
    head.setAttribute('aria-expanded', String(open));
    head.setAttribute('aria-controls', 'cmd-list');
  } else for (const a of ['role', 'tabindex', 'aria-expanded', 'aria-controls']) head.removeAttribute(a);
  if (!head.dataset.fold) {
    head.dataset.fold = '1';
    const flip = () => {
      if (!card.classList.contains('cmd-fold')) return;
      commandsOpen = card.classList.contains('cmd-closed');
      renderCommands();
    };
    head.addEventListener('click', flip);
    head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
  }
}

/* ---------- gear ---------- */

// The best weapon they carry: mace, then trident, sword, spear, axe, pickaxe, shovel; better material first.
const WEAPON_KINDS = ['mace', 'trident', 'sword', 'spear', 'axe', 'pickaxe', 'shovel'];
const TOOL_MATERIALS = ['netherite', 'diamond', 'iron', 'copper', 'stone', 'golden', 'wooden'];
// Bows, crossbows and hoes count after the rest. An extension can rank an item itself (the MMOCore extension puts an
// MMOItems weapon first, whatever it's made from).
function weaponRank(it) {
  if (!it || it.egg) return null; // an item the server mod marks as an egg (Egg SMP) is never the weapon
  const own = extensions('weaponRank', it).filter(Number.isFinite);
  if (own.length) return Math.min(...own);
  const kind = [...WEAPON_KINDS, 'bow', 'crossbow', 'hoe'].indexOf(it.id === 'mace' || it.id === 'trident' ? it.id : it.id.split('_').pop());
  if (kind < 0) return null;
  const mat = TOOL_MATERIALS.indexOf(it.id.split('_')[0]);
  return kind * 100 + (mat < 0 ? 50 : mat * 2) + (it.glint ? 0 : 1);
}
function bestWeapon(gear) {
  let best = null, bestRank = Infinity;
  for (const it of [gear?.mainhand, gear?.offhand, ...(gear?.items || [])]) {
    const r = weaponRank(it);
    if (r != null && r < bestRank) [best, bestRank] = [it, r];
  }
  return best;
}
const itemKind = (it) => it.id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const itemName = (it) => it.name || itemKind(it);

// Every weapon and tool they carry, best first; the same item twice is one entry with a count.
// (The held item is also in the inventory list, unless that list was cut short.)
const gearKey = (it) => JSON.stringify([it.id, it.name || '', !!it.glint, it.model || '', it.mmo?.id || '']);
function carriedWeapons(gear) {
  const seen = new Map();
  for (const it of [gear?.offhand, ...(gear?.items || [])]) {
    if (weaponRank(it) == null) continue;
    const k = gearKey(it);
    if (seen.has(k)) seen.get(k).count++;
    else seen.set(k, { item: it, key: k, count: 1 });
  }
  const held = gear?.mainhand;
  if (weaponRank(held) != null && !seen.has(gearKey(held))) seen.set(gearKey(held), { item: held, key: gearKey(held), count: 1 });
  return [...seen.values()].sort((a, b) => weaponRank(a.item) - weaponRank(b.item));
}

// An item's name in the game's colors, and its tooltip: as the server mod sent it with the gear (1.9.0
// and newer); else as a death message in the chat log showed it (gear.styles); else in the color the
// game gives its rarity (aqua when it's enchanted).
const RARITY = { common: '#ffffff', uncommon: '#ffff55', rare: '#55ffff', epic: '#ff55ff' };
function itemRarity(it) {
  const base = it.id === 'mace' ? 'epic' : it.id === 'trident' ? 'rare' : 'common';
  if (!it.glint) return base;
  return base === 'epic' || base === 'rare' ? 'epic' : 'rare';
}
function gearItemLook(it, styles) {
  // the tooltip the server mod sent with the gear (1.9.0 and newer): its first line is the name in its colors
  if (it.tip?.[0]?.length) return { name: it.tip[0].map(({ t, c }) => ({ t, ...(c ? { c } : {}) })), tip: it.tip, note: null };
  const known = it.name && styles?.[it.name];
  const color = RARITY[itemRarity(it)];
  if (known) {
    return {
      name: known.name,
      tip: known.tip,
      note: known.tip ? L('As a death message showed it, {date}', { date: fmt(known.ts / 1000, { month: 'short', day: 'numeric' }) }) : null,
    };
  }
  return {
    name: [{ t: itemName(it), c: color }],
    // a custom name is slanted in the game's tooltips
    tip: [[{ t: itemName(it), c: color, ...(it.name ? { i: 1 } : {}) }]],
    note: it.name
      ? L('Its enchantments show here once a death message in the chat log names it.')
      : it.glint ? L('Enchanted. Which enchantments shows here once the server runs mcstats-chat 1.9.0.') : null,
  };
}

/* ---------- tooltip ---------- */

const tip = $('#tooltip');
// Clicking what a tooltip is for freezes it where it is (tipPinned), so it can be read, scrolled and
// selected; it stays until a click anywhere outside it (or Escape). While it's frozen nothing else
// shows or hides a tooltip.
let tipPinned = false;
let tipSkipPin = false; // the click that closed a frozen tooltip doesn't freeze another

// rows: [{ value, label, color }], or { who: { uuid, name } } for a player's name, in their color as in any list
function showTip(x, y, rows) {
  if (tipPinned) return;
  tip.replaceChildren(
    ...rows.map((r) => {
      if (r.players) return playerList(r.players);
      if (r.node) return r.node;
      if (r.who) return el('div', { class: 'row' }, colorName(el('span', { class: 'tip-who', text: shownName(r.who.name) }), r.who.uuid, r.who.name));
      const row = el('div', { class: 'row' });
      if (r.color) row.append(el('span', { class: 'key', style: `background:${r.color}` }));
      if (r.value != null) row.append(el('span', { class: 'tv', text: r.value }));
      if (r.label) row.append(el('span', { class: 'tl', text: r.label }));
      return row;
    })
  );
  tip.classList.toggle('tip-item', rows.some((r) => r.node && !r.adv)); // an item's tooltip looks like the game's
  tip.classList.toggle('tip-adv', rows.some((r) => r.adv)); // and an advancement's like the advancements screen's
  tip.hidden = false;
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  let left = x + 14;
  if (left + w > window.innerWidth - 8) left = x - w - 14;
  let top = y - h - 10;
  if (top < 8) top = y + 18;
  // one too tall to fit below the pointer either keeps as much of itself on screen as it can
  if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${top}px`;
}
const hideTip = () => { if (!tipPinned) tip.hidden = true; };
// Hides it even when it's frozen (the page under it changed).
function closeTip() {
  tipPinned = false;
  tip.classList.remove('pinned');
  tip.hidden = true;
}
document.addEventListener('click', (e) => {
  const skip = tipSkipPin;
  tipSkipPin = false;
  // (a click whose own handler hid the tooltip, or one on a link, isn't a click to keep it)
  if (skip || tipPinned || tip.hidden || tip.contains(e.target) || e.target.closest?.('a[href]')) return;
  tipPinned = true;
  tip.classList.add('pinned');
  const r = tip.getBoundingClientRect();
  if (r.bottom > window.innerHeight - 8) tip.style.top = `${Math.max(8, window.innerHeight - r.height - 8)}px`;
});
document.addEventListener('pointerdown', (e) => {
  if (!tipPinned || tip.contains(e.target)) return;
  closeTip();
  tipSkipPin = true;
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tipPinned) closeTip(); });
// scrolling anything else moves what it was for out from under it
document.addEventListener('wheel', (e) => { if (tipPinned && !tip.contains(e.target)) closeTip(); }, { passive: true, capture: true });

const TIP_PLAYERS = 10, TIP_AFK = 6;
const tipHeads = new Map(); // reused across tooltip redraws so heads don't blink while moving
// who: the names, or { on: [names], afk: [names] } where the chart tells the AFK ones apart: they come last, under
// a line of their own, greyer.
function playerList(who) {
  const list = el('div', { class: 'tip-players' });
  // red team first, then blue, then anyone on neither; each in the order given
  const rank = (name) => { const i = teams.findIndex((t) => t.id === rosterOf(name)?.team); return i < 0 ? teams.length : i; };
  const rows = (names, most, cls) => {
    names = names.map((name, i) => [rank(name), i, name]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    for (const name of names.slice(0, most)) {
      if (!tipHeads.has(name)) tipHeads.set(name, headImg(name, 14, { width: 14, height: 14, loading: 'eager' }));
      list.append(el('div', { class: `tip-player${cls}` }, tipHeads.get(name), teamName(el('span', { text: shownName(name) }), name)));
    }
    if (names.length > most) list.append(el('div', { class: 'tip-more', text: L('+{n} more', { n: num(names.length - most) }) }));
  };
  rows(Array.isArray(who) ? who : who.on, TIP_PLAYERS, '');
  if (who.afk?.length) {
    list.append(el('div', { class: 'tip-afk-head', text: L('AFK') }));
    rows(who.afk, TIP_AFK, ' tip-player-afk');
  }
  return list;
}

function attachCellTips(root, selector, getRows) {
  const handler = (e) => {
    const t = e.target.closest(selector);
    if (!t || !root.contains(t)) return hideTip();
    showTip(e.clientX, e.clientY, getRows(t));
  };
  root.addEventListener('pointermove', handler);
  root.addEventListener('pointerdown', handler);
  root.addEventListener('pointerleave', hideTip);
}

/* ---------- color levels ---------- */

function quantileLevels(values) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!nz.length) return () => 0;
  const q = (p) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))];
  const t1 = q(0.25), t2 = q(0.5), t3 = q(0.75);
  return (v) => (v <= 0 ? 0 : v <= t1 ? 1 : v <= t2 ? 2 : v <= t3 ? 3 : 4);
}

function scaleLegend(lowLabel = L('Less'), highLabel = L('More')) {
  const s = el('div', { class: 'scale' }, el('span', { class: 'lbl', text: lowLabel }));
  for (let i = 0; i < 5; i++) s.append(el('span', { class: `sw lv${i}` }));
  s.append(el('span', { class: 'lbl', text: highLabel }));
  return s;
}

/* ---------- GitHub-style calendar heatmap ---------- */

// days: Map<'YYYY-MM-DD', number>, describe(date, value) -> tooltip rows. The squares grow to fill the width they're
// given (up to 16px), and the days before `before` (when the data starts) are hatched rather than counted as empty.
// before: the first day there's anything for; blank(date): a day after it with nothing recorded. Both are hatched, as on
// the charts.
function renderHeatmap(root, days, describe, { before = null, blank = () => false } = {}) {
  root.replaceChildren();
  const end = todayStr();
  let start = addDays(end, -364);
  start = addDays(start, -dowOf(start));

  const dates = [];
  for (let d = start; d <= end; d = addDays(d, 1)) dates.push(d);
  const cols = Math.ceil(dates.length / 7);

  const left = 30, top = 18, gap = 3;
  const cell = Math.max(9, Math.min(16, Math.floor((Math.max(0, root.clientWidth) - left) / cols) - gap));
  const W = left + cols * (cell + gap);
  const H = top + 7 * (cell + gap);
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': L('Activity per day for the past year') });

  const level = quantileLevels(dates.map((d) => days.get(d) || 0));
  const missing = new Set(dates.filter((d) => (before && d < before) || blank(d)));
  if (missing.size) {
    const pattern = sv('pattern', { id: `${root.id}-hatch`, width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
    pattern.append(sv('line', { x1: 0, y1: 0, x2: 0, y2: 5, class: 'nodata-line' }));
    svg.append(pattern);
  }
  let lastMonth = '';
  dates.forEach((d, i) => {
    const col = Math.floor(i / 7);
    const row = i % 7;
    if (row === 0) {
      const month = d.slice(5, 7);
      if (month !== lastMonth && Number(d.slice(8)) <= 7 && col < cols - 1) {
        const t = sv('text', { x: left + col * (cell + gap), y: 11, class: 'axis-text' });
        t.textContent = fmtDay(d, { month: 'short' });
        svg.append(t);
        lastMonth = month;
      }
    }
    const v = days.get(d) || 0;
    const none = missing.has(d);
    const r = sv('rect', {
      x: left + col * (cell + gap), y: top + row * (cell + gap), width: cell, height: cell,
      class: none ? 'cell nodata-fill' : `cell lv${level(v)}`,
      ...(none && { fill: `url(#${root.id}-hatch)` }),
    });
    r.dataset.d = d;
    svg.append(r);
  });

  [[DOW_SHOW[1], 1], [DOW_SHOW[3], 3], [DOW_SHOW[5], 5]].forEach(([name, row]) => {
    const t = sv('text', { x: 0, y: top + row * (cell + gap) + cell - 2, class: 'axis-text' });
    t.textContent = name;
    svg.append(t);
  });

  const wrap = el('div', { class: 'heatmap-wrap' }, svg);
  root.append(wrap, scaleLegend());
  attachCellTips(wrap, 'rect.cell', (r) => describe(r.dataset.d, days.get(r.dataset.d) || 0));
  wrap.scrollLeft = wrap.scrollWidth; // most recent weeks visible on narrow screens
}

/* ---------- update effects ---------- */

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const FX = {
  green: ['#0ca30c', '#3ddc84', '#9af0b0', '#e3ffe9'],
  red: ['#d03b3b', '#ff6b6b', '#ffb0b0', '#ffe3e3'],
  blue: ['#2a78d6', '#5598e7', '#9ec5f4', '#e3f0ff'],
};

// The square "pixel" particles (public/js/shared/particles.js): fx.spark for one, fx.burst for a few over a box.
const { fx } = window.mcsPixels;

const burstUp = (node) => fx.burst(node.getBoundingClientRect(), {
  colors: FX.green, count: 18, vx: [-60, 60], vy: [-120, -30], g: 40, life: [600, 1100], size: [2, 4],
});
// What color the pixels are that a click on the page's empty background gives off, and a drag leaves behind it. With one server of a
// network picked, that server's, everywhere. Otherwise it's what's there: on who's online, every server's color, or off a network
// the names' own; on a card with a key, the key's; on a player's page, their name's; reds on the Combat page; else the accent.
const PIXEL_REDS = ['#dc4343', '#dc4343', '#e5534b', '#ea6a33', '#b32d2d'];
mcsPixels.start((target, x, y) => {
  const { vivid, boxes } = mcsPixels;
  const one = bkOf(BK.on)?.color;
  if (BK.on != null && one) return [one];
  const who = (list) => (BK.list.length > 1 ? BK.list.map((b) => b.color) : vivid(`${list} .chip:not(.leaving) .chip-name`));
  // (the page's empty sides go by height: they're the colors of the box beside them)
  const there = boxes(target, x, y, 'main .card, #now-online, #view-home [data-tile="online"], #chat-online', (box) => {
    if (box.matches('#now-online, [data-tile="online"]')) return who('#now-online');
    if (box.id === 'chat-online') return who('#chat-online');
    if (box.id === 'cb-score-card' && teamUse.combat && teams.length > 1) return teams.map((t) => cssVar(`--team-${t.id}`));
    return vivid([...box.querySelectorAll('.legend .key')].filter((n) => n.offsetParent), 'backgroundColor');
  });
  if (there.length) return there;
  if (target.closest('.top, footer')) return [];
  if (!$('#view-player').hidden) {
    const team = teamUse.names && rosterOf(state.playerData?.name)?.team;
    return team && teamInfo(team) ? [cssVar(`--team-${team}`)] : vivid('#p-name, #p-name *');
  }
  return !$('#view-combat').hidden ? PIXEL_REDS : [];
});
const burstDown = (node) => fx.burst(node.getBoundingClientRect(), {
  colors: FX.red, count: 18, vx: [-60, 60], vy: [-30, 30], g: 160, life: [600, 1100], size: [2, 4],
});

// A grid of square tiles on a canvas over `target` (inside `host`, which must be position: relative).
// mode 'clear': starts filled with `color`, tiles vanish one by one (a tint dissolving away).
// mode 'cover': tiles fill in with `color` one by one (the element disintegrating into the page).
function pixelTiles({ host, target, mode, color, tile = 4, pad = 0, hold = 0, duration = 800, sweep = 0.4, spark, onDone }) {
  if (reducedMotion()) { onDone?.(); return; }
  const hr = host.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  const w = Math.ceil(r.width + 2 * pad), h = Math.ceil(r.height + 2 * pad);
  const dpr = window.devicePixelRatio || 1;
  const cv = el('canvas', { class: 'fx-local', 'aria-hidden': 'true' });
  cv.width = Math.ceil(w * dpr);
  cv.height = Math.ceil(h * dpr);
  Object.assign(cv.style, {
    left: `${r.left - hr.left + host.scrollLeft - pad}px`,
    top: `${r.top - hr.top + host.scrollTop - pad}px`,
    width: `${w}px`, height: `${h}px`,
  });
  host.append(cv);
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = color;
  if (mode === 'clear') ctx.fillRect(0, 0, w, h);

  const cols = Math.ceil(w / tile), rows = Math.ceil(h / tile);
  const tiles = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      tiles.push({ x: x * tile, y: y * tile, at: hold + duration * ((x / cols) * sweep + Math.random() * (1 - sweep)) });
    }
  }
  tiles.sort((a, b) => a.at - b.at);

  let i = 0;
  const t0 = performance.now();
  const step = (now) => {
    const t = now - t0;
    const cr = cv.getBoundingClientRect();
    while (i < tiles.length && tiles[i].at <= t) {
      const tl = tiles[i++];
      if (mode === 'clear') ctx.clearRect(tl.x, tl.y, tile, tile);
      else ctx.fillRect(tl.x, tl.y, tile, tile);
      if (spark && Math.random() < spark.chance) fx.spark(cr.left + tl.x, cr.top + tl.y, spark);
    }
    if (i < tiles.length && cv.isConnected) requestAnimationFrame(step);
    else { cv.remove(); onDone?.(); }
  };
  requestAnimationFrame(step);
}

/* ---------- rolling counters ---------- */

const ROLL_MS = 650;

// Renders `text` with each digit in a vertical strip (0-9 twice) that can roll to a new digit.
function buildOdometer(node, text, fromText) {
  const fromDigits = fromText ? fromText.replace(/\D/g, '') : '';
  const digitCount = text.replace(/\D/g, '').length;
  let di = 0;
  const odo = el('span', { class: 'odo', 'aria-hidden': 'true' });
  for (const c of text) {
    if (/\d/.test(c)) {
      // right-align old digits against new ones; brand-new leading digits start at 0
      const oi = fromDigits.length - (digitCount - di);
      const start = fromText == null ? Number(c) : oi >= 0 ? Number(fromDigits[oi]) : 0;
      const strip = el('span', { class: 'odo-strip' });
      for (let k = 0; k < 20; k++) strip.append(el('span', { text: String(k % 10) }));
      strip.style.transform = `translateY(${-start * 1.2}em)`;
      strip.dataset.pos = start;
      odo.append(el('span', { class: 'odo-col' }, strip));
      di++;
    } else {
      odo.append(el('span', { class: 'odo-static', text: c }));
    }
  }
  node.replaceChildren(odo, el('span', { class: 'sr-only', text }));
}

function rollOdometer(node, text, up) {
  const targets = text.replace(/\D/g, '');
  const strips = node.querySelectorAll('.odo-strip');
  strips.forEach((strip, i) => {
    const t = Number(targets[i]);
    const cur = Number(strip.dataset.pos);
    if (t === cur) return;
    let to = t;
    if (up && t < cur) to = t + 10; // keep rolling forward through 9 -> 0
    if (!up && t > cur) {
      // jump to the identical digit in the second half, then roll backward
      strip.style.transition = 'none';
      strip.style.transform = `translateY(${-(cur + 10) * 1.2}em)`;
      void strip.offsetHeight;
    }
    const delay = (strips.length - 1 - i) * 60; // ones column moves first, like a clicker
    strip.style.transition = `transform ${ROLL_MS}ms cubic-bezier(.2,.8,.25,1) ${delay}ms`;
    strip.style.transform = `translateY(${-to * 1.2}em)`;
    strip.dataset.pos = t;
    if (to !== t) {
      strip.addEventListener('transitionend', () => {
        strip.style.transition = 'none';
        strip.style.transform = `translateY(${-t * 1.2}em)`;
      }, { once: true });
    }
  });
}

// Sets a tile's value. On live updates digits roll and particles burst green (up) or red (down).
function setCounter(node, text, value, animate) {
  const prevText = node.dataset.text;
  const prevValue = node.dataset.value === undefined || node.dataset.value === '' ? null : Number(node.dataset.value);
  node.dataset.text = text;
  node.dataset.value = value ?? '';
  if (prevText === text && node.querySelector('.odo')) return;

  const changed = animate && prevValue != null && value != null && value !== prevValue;
  if (!changed || reducedMotion()) {
    buildOdometer(node, text, null);
    return;
  }
  const up = value > prevValue;
  const shape = (s) => s.replace(/\d/g, '0');
  if (!node.querySelector('.odo') || shape(prevText) !== shape(text)) buildOdometer(node, text, prevText);
  requestAnimationFrame(() => rollOdometer(node, text, up));
  (up ? burstUp : burstDown)(node);
}

/* ---------- chart tweening ---------- */

const TWEEN_MS = 650;
// Lines and scale changing apart (renderLineChart's scaleApart): how long in all, and the part of it the one ahead takes
const APART_MS = 550, APART_LEAD = 0.7;
const chartPrev = new Map(); // root -> what was last drawn, to tween from
const tweens = new Map();
const lerp = (a, b, e) => a + (b - a) * e;
const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

function stopTween(root) {
  cancelAnimationFrame(tweens.get(root));
  tweens.delete(root);
}

// draw is given how far along it is, eased, and the plain fraction of the time that's passed.
function tween(root, draw, ms = TWEEN_MS) {
  stopTween(root);
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, Math.max(0, now - t0) / ms);
    draw(easeInOut(k), k);
    if (k < 1) tweens.set(root, requestAnimationFrame(step));
    else tweens.delete(root);
  };
  draw(0, 0);
  tweens.set(root, requestAnimationFrame(step));
}

// Paging with ‹ ›: the old drawing scrolls out as the new one scrolls in from the side it came from.
const SLIDE_MS = 450;
const sliding = new Map(); // root -> slides in progress
let slideClips = 0;
// shift: how far the content moves, in widths of the plot (-1 = a whole width earlier).
// Charts that keep their y-axis still (a .slide group inside a .slide-clip one) scroll like one long
// strip behind the plot's edges, by exactly the time the range moved: where the old and new drawings
// cover the same time only the new one shows, so a part-way step is a plain scroll too. Other
// charts slide whole, and cross-fade on a part-way step since the two drawings overlap.
function slideIn(root, old, shift) {
  const cur = root.firstElementChild;
  if (!old || !cur || !shift || reducedMotion()) return;
  const W = root.clientWidth;
  Object.assign(old.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' });
  root.style.overflow = 'hidden';
  sliding.set(root, (sliding.get(root) || 0) + 1);
  root.append(old);
  const opts = { duration: SLIDE_MS, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' };
  morphAxis(old, cur, opts);
  // Earlier (negative shift) moves content right, like scrolling back along a timeline.
  const oldBody = old.querySelector('.slide-clip > .slide'), curBody = cur.querySelector('.slide-clip > .slide');
  const box = root.plotBox;
  const strip = !!(oldBody && curBody && box);
  const dist = strip ? Math.max(1, Math.max(280, W) - box.l - box.r) : W;
  const fade = !strip && Math.abs(shift) < 0.999;
  const clips = [];
  if (strip) {
    const clip = (svg, node, x0, x1) => {
      const id = `slide-clip-${++slideClips}`;
      const c = sv('clipPath', { id });
      c.append(sv('rect', { x: x0, y: -50, width: Math.max(0, x1 - x0), height: 5000 }));
      svg.append(c);
      node.setAttribute('clip-path', `url(#${id})`);
      clips.push([c, node]);
    };
    // both drawings stay inside the plot, and the old one shows only the time the new one doesn't cover
    for (const [svg, body] of [[old, oldBody], [cur, curBody]]) clip(svg, body.parentNode, box.l - 1, box.l + dist + 1);
    if (shift < 0) clip(old, oldBody, box.l + dist * (1 + shift), box.l + dist + 1);
    else clip(old, oldBody, box.l - 1, box.l + dist * shift);
  }
  (oldBody && strip ? oldBody : old).animate([
    { transform: 'translateX(0)', opacity: 1 },
    { transform: `translateX(${-shift * dist}px)`, opacity: fade ? 0 : 1 },
  ], opts);
  (curBody && strip ? curBody : cur).animate([
    { transform: `translateX(${shift * dist}px)`, opacity: fade ? 0 : 1 },
    { transform: 'translateX(0)', opacity: 1 },
  ], opts).finished
    .catch(() => {})
    .finally(() => {
      old.remove();
      for (const [c, node] of clips) { c.remove(); node.removeAttribute('clip-path'); }
      const n = sliding.get(root) - 1;
      if (n) sliding.set(root, n);
      else { sliding.delete(root); root.style.overflow = ''; }
    });
}

// When a slide changes the y scale, the gridlines glide from where their values sat on the old
// scale to the new one (a 10 line moves from the top to the middle when the peak doubles).
// Lines only on the old scale fade out; lines only on the new one fade in. A line chart's own lines
// (.series) stretch with them, the old drawing's to the new scale and the new one's from the old, so
// where the two drawings meet mid-slide their lines join up instead of stepping.
function morphAxis(old, cur, opts) {
  const a = old.querySelector(':scope > .yaxis'), b = cur.querySelector(':scope > .yaxis');
  if (!a || !b) return;
  const top = Number(cur.dataset.top), ph = Number(cur.dataset.ph);
  const oldMax = Number(old.dataset.ymax), newMax = Number(cur.dataset.ymax);
  if (oldMax === newMax || Number(old.dataset.ph) !== ph) return;
  const yOld = (v) => top + ph - (v / oldMax) * ph;
  const yNew = (v) => top + ph - (v / newMax) * ph;
  const stretch = (svg, from, to) => {
    const g = svg.querySelector('.slide .series');
    if (!g) return;
    g.style.transformOrigin = `0 ${top + ph}px`; // the baseline stays put
    g.style.transformBox = 'view-box';
    g.animate([{ transform: `scaleY(${from})` }, { transform: `scaleY(${to})` }], opts);
  };
  stretch(old, 1, oldMax / newMax);
  stretch(cur, newMax / oldMax, 1);
  const ticks = (g) => [...g.querySelectorAll('.ytick')];
  const newVals = new Set(ticks(b).map((t) => t.dataset.v));
  const oldVals = new Set(ticks(a).map((t) => t.dataset.v));
  for (const t of ticks(a)) {
    const v = Number(t.dataset.v);
    if (newVals.has(t.dataset.v)) { t.style.visibility = 'hidden'; continue; } // the new one covers it
    t.animate([
      { transform: 'translateY(0)', opacity: 1 },
      { transform: `translateY(${yNew(v) - yOld(v)}px)`, opacity: 0 },
    ], opts);
  }
  for (const t of ticks(b)) {
    const v = Number(t.dataset.v);
    t.animate([
      { transform: `translateY(${yOld(v) - yNew(v)}px)`, opacity: oldVals.has(t.dataset.v) ? 1 : 0 },
      { transform: 'translateY(0)', opacity: 1 },
    ], opts);
  }
}

/* ---------- hour × weekday grid ---------- */

const weekPrev = new Map();

// grid[dow][hour] = number, laid out like a week calendar: days across, hours running down.
// cellColor(d, h), when given, colors each cell itself (instead of the five levels), with its own legend.
// describe(value, label, d, h) -> tooltip rows
function renderWeekGrid(root, grid, describe, { animate = false, cellColor = null, legend = null } = {}) {
  root.replaceChildren();
  const max = Math.max(0, ...grid.flat());
  const level = (v) => (v <= 0 || max <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  const g = el('div', { class: 'weekgrid', role: 'img', 'aria-label': L('Activity by weekday and hour') });

  g.append(el('span'));
  for (let d = 0; d < 7; d++) g.append(el('span', { class: 'dlabel', text: DOW_SHOW[d] }));
  const cells = [];
  for (let h = 0; h < 24; h++) {
    g.append(el('span', { class: 'hlabel', text: h % 3 ? '' : hourName(h, true) }));
    for (let d = 0; d < 7; d++) {
      const c = el('span', { class: cellColor ? 'wcell' : `wcell lv${level(grid[d][h])}` });
      if (cellColor) c.style.background = cellColor(d, h);
      c.dataset.d = d;
      c.dataset.h = h;
      g.append(c);
      cells.push(c);
    }
  }
  root.append(g, legend || scaleLegend());
  attachCellTips(root, '.wcell', (c) => {
    const d = Number(c.dataset.d), h = Number(c.dataset.h);
    return describe(grid[d][h], `${DOW_SHOW[d]} ${hourName(h)}–${hourName((h + 1) % 24)}`, d, h);
  });

  const prev = weekPrev.get(root);
  weekPrev.set(root, grid.map((row) => row.slice()));
  if (!animate || !prev) return;
  cells.forEach((c) => {
    const d = Number(c.dataset.d), h = Number(c.dataset.h);
    if (Math.abs(prev[d][h] - grid[d][h]) < 1e-9) return;
    const r = c.getBoundingClientRect();
    fx.burst({ left: r.left - 6, top: r.top - 6, width: r.width + 12, height: r.height + 12 }, {
      colors: FX.blue, count: 12, vx: [-35, 35], vy: [-50, -10], life: [600, 1100], size: [2, 3],
    });
  });
}

/* ---------- "no data yet" block ---------- */

// Where charts mark the season as beginning. Normally that's the first recorded check; when the
// season has an official start later than that (recording began early, to test), it's the official
// start: what was recorded before it still shows, drawn over the hatching.
const seasonOpens = () => state.status?.season?.opens ?? null;
const chartStart = () => Math.max(state.dataStart ?? 0, seasonOpens() ?? 0) || null;
function hatchText() {
  const opens = seasonOpens();
  if (!opens || opens <= (state.dataStart ?? 0)) return L('No data yet');
  return nowSec() < opens ? L('Season starts {when}', { when: fmt(opens, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) }) : L('Before the season');
}

// A quiet grey rectangle with sparse diagonal lines, covering x0..x1 of a plot.
function noDataBlock(svg, parent, id, x0, x1, top, height, { label = true, text = hatchText() } = {}) {
  const w = x1 - x0;
  if (w < 1) return;
  if (!svg.querySelector(`#${CSS.escape(id)}`)) {
    const pattern = sv('pattern', { id, width: 7, height: 7, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
    pattern.append(sv('line', { x1: 0, y1: 0, x2: 0, y2: 7, class: 'nodata-line' }));
    svg.append(pattern);
  }
  parent.append(
    sv('rect', { x: x0, y: top, width: w, height, class: 'nodata-fill' }),
    sv('rect', { x: x0, y: top, width: w, height, fill: `url(#${id})` })
  );
  if (label && w >= 70) {
    const t = sv('text', { x: x0 + w / 2, y: top + 16, 'text-anchor': 'middle', class: 'axis-text nodata-text' });
    t.textContent = w >= 150 ? text : text.replace(/^Season starts /, 'Starts ');
    parent.append(t);
  }
}

// Stretches nothing was recorded (src/stats/silences.js: no check from mcstats or an import, and no word of the server
// stopping), hatched the same way with their own words, so a chart doesn't show them as an empty or offline server.
// x: the chart's time -> x; only the part within [from, to) and [minX, maxX] is drawn.
function hatchUnrecorded(svg, parent, id, x, from, to, top, height, { minX = -Infinity, maxX = Infinity, label = true } = {}) {
  for (const [a, b] of state.status?.unrecorded || []) {
    if (b <= from || a >= to) continue;
    const x0 = Math.max(minX, x(Math.max(a, from))), x1 = Math.min(maxX, x(Math.min(b, to)));
    noDataBlock(svg, parent, id, x0, x1, top, height, { label, text: L('Nothing recorded') });
  }
}
// Whether nothing was recorded at time t (for a chart's tooltip).
const unrecordedAt = (t) => (state.status?.unrecorded || []).some(([a, b]) => t >= a && t < b);
// Whether nothing was recorded for at least half of a stretch (a day; today, as much of it as there's been), so that
// a day with nobody in it says so instead of claiming nobody played.
function unrecordedOver(from, to) {
  const end = Math.min(to, nowSec());
  const lost = (state.status?.unrecorded || []).reduce((n, [a, b]) => n + Math.max(0, Math.min(b, end) - Math.max(a, from)), 0);
  return end > from && lost * 2 >= end - from;
}
// What a day with this many players says of them, on the charts and the calendar.
const playersOn = (n, from, to = from + 86400) => (n ? Ln(n, '{n} player', '{n} players') : unrecordedOver(from, to) ? L('Nothing recorded') : L('Nobody played'));

/* ---------- line chart with crosshair ---------- */

// The players-online scale: the smallest of 0-10, 0-15, 0-20, 0-30, 0-40, 0-60, 0-80, 0-100, 0-150 …
// (gridlines every 5, 5, 5, 10, 10, 20, 20, 25, 50 …) that the most online fits, allowing it to
// reach 10% past the top gridline. The plot always has that 10% of headroom above the top line, so a
// peak of 21 keeps 0-20 rather than doubling the scale to 0-40, and the chart looks the same either way.
const SCALE_HEADROOM = 1.1;
function onlineScale(vmax) {
  for (let decade = 10; ; decade *= 10) {
    for (const [m, per] of [[1, decade >= 100 ? 4 : 2], [1.5, 3], [2, 4], [3, 3], [4, 4], [6, 3], [8, 4]]) {
      const ymax = m * decade;
      if (vmax <= ymax * SCALE_HEADROOM) return { ymax, ystep: ymax / per, ytop: ymax * SCALE_HEADROOM };
    }
  }
}

// The chat tab's smaller graph: the same idea with at most four labels (0 and three more), so
// 0-2-4, 0-2-4-6, 0-4-8, 0-5-10, 0-5-10-15, 0-10-20, 0-10-20-30, 0-20-40, 0-20-40-60, 0-40-80 …
function chatScale(vmax) {
  const fit = (ymax, per) => vmax <= ymax * SCALE_HEADROOM && { ymax, ystep: ymax / per, ytop: ymax * SCALE_HEADROOM };
  for (const [ymax, per] of [[4, 2], [6, 3], [8, 2]]) { const s = fit(ymax, per); if (s) return s; }
  for (let decade = 10; ; decade *= 10) {
    for (const [m, per] of [[1, 2], [1.5, 3], [2, 2], [3, 3], [4, 2], [6, 3], [8, 2]]) { const s = fit(m * decade, per); if (s) return s; }
  }
}

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

// How many days apart the days under a chart's bars are named, when each bar has `slot` pixels: whole weeks once
// they're narrow, as many as it takes for one name to end before the next begins.
const dayLabelEvery = (slot) => (slot >= 44 ? 1 : slot >= 22 ? 2 : slot >= 14 ? 3 : 7 * Math.max(1, Math.ceil(50 / (slot * 7))));
// The room figures need at the left (or right) of a chart, at least `least`: the longest of them, and a gap.
const axisRoom = (texts, least) => Math.max(least, Math.ceil(Math.max(...texts.map((t) => t.length)) * 6.5) + 10);

// A name under a chart `W` wide, centered on x, that would stick out at either end starts or ends there instead.
function keepInside(tx, x, W) {
  const half = tx.textContent.length * 3.3;
  if (x + half > W - 1) { tx.setAttribute('text-anchor', 'end'); tx.setAttribute('x', W - 1); }
  else if (x - half < 1) { tx.setAttribute('text-anchor', 'start'); tx.setAttribute('x', 1); }
}

// Charts sized to their container re-render on resize.
const redraws = new Map();

// A figure on a line chart's scale
const tickText = (opts, v) => String(opts.fmtTick ? opts.fmtTick(v) : Number.isInteger(v) ? num(v) : v.toFixed(1));
function lineTarget(opts) {
  let vmax = opts.yMin || 0;
  // (points past the edges, drawn for scrolling into view, don't set the scale)
  const lo = opts.from - opts.step, hi = opts.to + opts.step;
  for (const s of opts.series) for (const p of s.pts) if (p.v > vmax && p.t >= lo && p.t <= hi) vmax = p.v;
  let ystep = niceStep(Math.max(1, Math.max(vmax, 4) / (opts.ticks || 4)));
  let ymax = Math.max(4, Math.ceil(vmax / ystep) * ystep);
  let ytop = ymax;
  if (opts.yScale) ({ ymax, ystep, ytop = ymax } = opts.yScale(vmax));
  // the room its figures need at the left, worked out once so it holds still while the scale changes
  const figures = [];
  for (let v = 0; v <= ymax + 1e-9; v += ystep) figures.push(tickText(opts, v));
  return { from: opts.from, to: opts.to, ymax, ystep, ytop, left: axisRoom(figures, opts.fmtTick ? 40 : 30), vals: opts.series.map((s) => s.pts.map((p) => p.v)) };
}

// opts: { key, from, to, step, series: [{ name, cls, color, area, pts: [{t, v, down}] }], fmtValue, fmtTime,
//         ticks?, yMin? (the y-axis reaches at least this), whoAt?(t) (names, or { on, afk }), onPick?(t) when the plot is clicked,
//         onDraw?(geometry) after every frame }
// With animate, morphs from the previous drawing of the same range (domain, scale and values). With scaleApart as well,
// the lines and the scale move together but not in step, so it's plain to see that the scale isn't the same any more:
// lines that get lower are a little ahead of the scale zooming in on them, and for higher ones the scale is a little
// ahead, zooming out to make room (else they'd run off the top).
function renderLineChart(root, opts, { animate = false, slide = 0, scaleApart = false } = {}) {
  const prev = chartPrev.get(root);
  const old = slide ? root.firstElementChild : null;
  const target = lineTarget(opts);
  chartPrev.set(root, { key: opts.key, opts, frame: target });
  redraws.set(root, () => drawLineChart(root, opts, target));

  const canTween = animate && prev && prev.key === opts.key
    && opts.series[0].pts.length && prev.opts.series[0].pts.length;
  if (!canTween) {
    stopTween(root);
    drawLineChart(root, opts, target);
    slideIn(root, old, slide);
    return;
  }

  const start = {
    ...prev.frame,
    vals: opts.series.map((s, k) => {
      const oldPts = prev.opts.series[k]?.pts || [];
      const oldVals = prev.frame.vals[k] || [];
      const byT = new Map(oldPts.map((p, i) => [p.t, oldVals[i]]));
      const tail = oldVals.length ? oldVals[oldVals.length - 1] : 0; // new points grow out of the last one
      return s.pts.map((p) => (byT.has(p.t) ? byT.get(p.t) : tail));
    }),
  };
  // (each frame is kept as what was last drawn, so a change part-way through carries on from there)
  const draw = (f) => {
    chartPrev.set(root, { key: opts.key, opts, frame: f });
    drawLineChart(root, opts, f);
  };
  const topOf = (f) => f.ytop ?? f.ymax;
  const scaleAt = (e) => ({
    ymax: lerp(start.ymax, target.ymax, e),
    ytop: lerp(topOf(start), topOf(target), e),
    ystep: e < 0.5 ? start.ystep : target.ystep,
  });
  const linesAt = (e) => ({
    from: lerp(start.from, target.from, e),
    to: lerp(start.to, target.to, e),
    left: target.left,
    vals: target.vals.map((vs, k) => vs.map((v, i) => lerp(start.vals[k][i], v, e))),
  });
  if (!scaleApart || topOf(start) === topOf(target)) {
    tween(root, (e) => draw(e < 1 ? { ...linesAt(e), ...scaleAt(e) } : target));
    return;
  }
  const zoomIn = topOf(target) < topOf(start);
  tween(root, (late, k) => {
    if (k === 1) return draw(target);
    const early = easeInOut(Math.min(1, k / APART_LEAD));
    const e = zoomIn ? late : early; // the scale's
    draw({ ...linesAt(zoomIn ? early : late), ...scaleAt(e), ticks: glidingTicks(start, target, e) });
  }, APART_MS);
}

// The gridlines part-way (e) from one scale to another, as [value, opacity]: the ones only on the old scale fade out
// and the ones only on the new one fade in, as morphAxis does while paging.
function glidingTicks(a, b, e) {
  const on = (f) => {
    const vs = [];
    for (let v = 0; v <= f.ymax + 1e-9; v += f.ystep) vs.push(v);
    return vs;
  };
  const old = on(a), cur = on(b);
  return [...old.filter((v) => !cur.includes(v)).map((v) => [v, 1 - e]), ...cur.map((v) => [v, old.includes(v) ? 1 : e])];
}

// f.ymax is the top gridline; f.ytop, when given, is the top of the plot, a little above it, so a
// line can peak a bit past the top gridline without the scale jumping (see onlineScale).
// f.ticks, while the scale is changing, is the gridlines to draw and how faint each is (see glidingTicks).
function drawLineChart(root, opts, f) {
  root.replaceChildren();
  const { step, series } = opts;
  const { from, to, ymax, ystep } = f;
  const ytop = f.ytop ?? ymax;
  const pts0 = series[0].pts;
  if (!pts0.some((p) => p.t >= from - step && p.t <= to + step)) {
    root.append(el('div', { class: 'empty-chart', text: L('No data in this range yet') }));
    opts.onDraw?.(null);
    return;
  }

  const W = Math.max(opts.minW ?? 280, root.clientWidth);
  const H = root.clientHeight || 240;
  const m = { l: f.left, r: 10, t: 10, b: 24 };
  root.plotBox = { l: m.l, r: m.r }; // for pinch zoom
  const pw = W - m.l - m.r, ph = H - m.t - m.b;

  const x = (t) => m.l + ((t - from) / (to - from)) * pw;
  const y = (v) => m.t + ph - (v / ytop) * ph;

  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': L('Players online over time') });

  // The y-axis stays put while paging slides the rest (.slide) sideways; see slideIn.
  const yaxis = sv('g', { class: 'yaxis' });
  const body = sv('g', { class: 'slide' });
  const bodyClip = sv('g', { class: 'slide-clip' }); // clipped to the plot while a slide is under way
  bodyClip.append(body);
  svg.append(yaxis, bodyClip);
  svg.dataset.top = m.t;
  svg.dataset.ph = ph;
  svg.dataset.ymax = ytop; // what morphAxis places the gridlines by
  const ticks = f.ticks || [];
  if (!f.ticks) for (let v = 0; v <= ymax + 1e-9; v += ystep) ticks.push([v, 1]);
  for (const [v, opacity] of ticks) {
    const tick = sv('g', { class: 'ytick', ...(opacity < 1 ? { opacity } : {}) });
    tick.dataset.v = v;
    if (v > 0) tick.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'gridline' }));
    const t = sv('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' });
    t.textContent = tickText(opts, v);
    tick.append(t);
    yaxis.append(tick);
  }
  yaxis.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));

  // x ticks: local hours for short ranges, local midnights for long ones
  // Which ones get a label depends on the clock, not on where the range starts, so they stay the
  // same ones as the chart is scrolled along. Half a width past each edge is labelled as well
  // (.overscan, hidden until a scroll brings it into view; see pinchZoom).
  const days = (to - from) / 86400;
  const apart = days <= 0.6 ? 3600 : days <= 1.5 ? 3 * 3600 : 86400; // seconds between the hours that can have one
  const maxTicks = Math.max(2, Math.floor(pw / 80));
  const every = Math.max(1, Math.ceil((to - from) / apart / maxTicks));
  const beyond = sv('g', { class: 'overscan', visibility: 'hidden' });
  for (let h = Math.ceil((from - (to - from) / 2) / 3600) * 3600; h < to + (to - from) / 2; h += 3600) {
    const info = hourInfo(h);
    if (!(days <= 0.6 || (days <= 1.5 ? info.hour % 3 === 0 : info.hour === 0))) continue;
    if (Math.round(h / apart) % every) continue;
    const t = sv('text', { x: x(h), y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
    t.textContent = days <= 1.5 ? hourName(info.hour, false)
      : days <= 8 ? fmt(h, { weekday: 'short' })
      : fmt(h, { month: 'short', day: 'numeric' });
    (h >= from && h < to ? body : beyond).append(t); // the end itself would hang off the edge
  }
  body.append(beyond);

  // lines, broken wherever there is missing data; clipped to the plot while the domain slides
  const clipId = `${root.id}-clip`;
  const clip = sv('clipPath', { id: clipId, class: 'plot-clip' });
  clip.append(sv('rect', { x: m.l, y: 0, width: pw, height: m.t + ph + 1 }));
  body.append(clip);
  const plot = sv('g', { 'clip-path': `url(#${clipId})` });
  body.append(plot);

  // hatched block for the time before tracking started
  if (opts.dataStart && opts.dataStart > from) {
    noDataBlock(svg, plot, `${root.id}-hatch`, m.l, Math.min(m.l + pw, x(opts.dataStart)), m.t, ph);
  }
  // (and past the left edge, for scrolling into view)
  if (opts.dataStart && x(opts.dataStart) > m.l - pw) {
    noDataBlock(svg, plot, `${root.id}-hatch`, m.l - pw, Math.min(m.l, x(opts.dataStart)), m.t, ph, { label: false });
  }
  // and where nothing was recorded later on (also half a width either side, for scrolling into view)
  if (!opts.noGaps) hatchUnrecorded(svg, plot, `${root.id}-hatch`, x, from - (to - from) / 2, to + (to - from) / 2, m.t, ph);

  // the shading between a stacked line and the one under it (the same points), broken at gaps as the lines are
  const bandPath = (pts, upper, lower) => {
    let d = '';
    let seg = [];
    const flush = () => {
      if (seg.length > 1) {
        d += seg.map((i, j) => `${j ? 'L' : 'M'}${x(pts[i].t)},${y(upper[i])}`).join('');
        d += seg.slice().reverse().map((i) => `L${x(pts[i].t)},${y(lower[i])}`).join('') + 'Z';
      }
      seg = [];
    };
    pts.forEach((p, i) => {
      if (i && p.t - pts[i - 1].t > step * 2.5) flush();
      seg.push(i);
    });
    flush();
    return d;
  };

  // the lines and their shading, in a group of their own that morphAxis can stretch while paging
  const lines = sv('g', { class: 'series' });
  plot.append(lines);
  series.forEach((s, k) => {
    const vals = f.vals[k];
    let line = '', area = '', segStart = null, prev = null;
    const closeArea = () => {
      if (s.area && segStart !== null) area += `L${x(prev.t)},${y(0)}L${x(segStart.t)},${y(0)}Z`;
    };
    s.pts.forEach((p, i) => {
      const py = y(vals[i]);
      const gap = !prev || p.t - prev.t > step * 2.5;
      if (gap) {
        closeArea();
        line += `M${x(p.t)},${py}`;
        if (s.area) area += `M${x(p.t)},${py}`;
        segStart = p;
      } else {
        line += `L${x(p.t)},${py}`;
        if (s.area) area += `L${x(p.t)},${py}`;
      }
      prev = p;
    });
    closeArea();
    if (s.area) lines.append(sv('path', { d: area, class: `area-${s.areaCls || s.cls}` }));
    if (s.band != null) lines.append(sv('path', { d: bandPath(s.pts, vals, f.vals[s.band]), class: `area-${s.areaCls || s.cls}` }));
    lines.append(sv('path', { d: line, class: `line-${s.cls}` }));
  });

  // crosshair + tooltip
  const cross = sv('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' });
  const markers = series.map((s) => sv('circle', { r: s.noMarker ? 0 : 4, style: `fill:${s.color}`, class: 'marker', visibility: 'hidden' }));
  body.append(cross, ...markers);
  const hit = sv('rect', { x: m.l, y: 0, width: pw, height: H, fill: 'transparent' });
  body.append(hit);

  const nearest = (t) => {
    let lo = 0, hi = pts0.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts0[mid].t < t) lo = mid + 1; else hi = mid;
    }
    if (lo > 0 && t - pts0[lo - 1].t < pts0[lo].t - t) lo--;
    return lo;
  };
  const move = (e) => {
    const rect = svg.getBoundingClientRect();
    const t = from + ((e.clientX - rect.left - m.l) / pw) * (to - from);
    const i = nearest(t);
    const p = pts0[i];
    // in a stretch nothing was recorded, the tooltip says so rather than showing the nearest reading
    if (!opts.noGaps && unrecordedAt(t) && Math.abs(p.t - t) > step) {
      cross.setAttribute('x1', x(t));
      cross.setAttribute('x2', x(t));
      cross.setAttribute('visibility', 'visible');
      markers.forEach((mk) => mk.setAttribute('visibility', 'hidden'));
      showTip(e.clientX, e.clientY, [{ value: L('Nothing recorded') }, { label: opts.fmtTime(Math.round(t / 60) * 60) }]);
      return;
    }
    const px = x(p.t);
    cross.setAttribute('x1', px);
    cross.setAttribute('x2', px);
    cross.setAttribute('visibility', 'visible');
    series.forEach((s, k) => {
      markers[k].setAttribute('cx', px);
      markers[k].setAttribute('cy', y(f.vals[k][i]));
      markers[k].setAttribute('visibility', 'visible');
    });
    // a stacked line's own amount (s.raw), not its height on the stack
    const rows = series.filter((s) => !s.pts[i].down || s === series[0]).map((s) => ({
      value: s.pts[i].down ? L('Server offline') : ((s.own && opts.fmtOwn) || opts.fmtValue)(s.raw ? s.raw[i] : s.pts[i].v),
      label: s.pts[i].down ? null : s.own ? s.name : L(s.name), // (own: a team's or server's name, as it is)
      color: series.length > 1 ? s.color : null,
    }));
    rows.push({ label: opts.fmtTime(p.t) });
    const who = opts.whoAt?.(p.t);
    if (who?.length || who?.on?.length || who?.afk?.length) rows.push({ players: who });
    showTip(e.clientX, e.clientY, rows);
  };
  const leave = () => {
    cross.setAttribute('visibility', 'hidden');
    markers.forEach((mk) => mk.setAttribute('visibility', 'hidden'));
    hideTip();
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
  if (opts.onPick) {
    hit.style.cursor = 'pointer';
    hit.addEventListener('click', (e) => {
      const t = from + ((e.clientX - svg.getBoundingClientRect().left - m.l) / pw) * (to - from);
      hideTip(); // this click goes somewhere; it isn't one to keep the tooltip
      opts.onPick(Math.max(from, Math.min(to, t)));
    });
  }

  root.append(svg);
  opts.onDraw?.({
    from, to, top: m.t, height: ph, x,
    // the line's height at t (nearest point), or null where there's no data
    yAt: (t) => {
      if (t < pts0[0].t - step || t > pts0.at(-1).t + step) return null;
      const i = nearest(t);
      return Math.abs(pts0[i].t - t) > step * 2.5 ? null : y(f.vals[0][i]);
    },
  });
}

/* ---------- bar chart over time buckets ---------- */

function barScale(vals) {
  const vmax = Math.max(0, ...vals);
  const ystep = vmax > 0 ? niceStep(vmax / 4) : 1;
  const ymax = vmax > 0 ? Math.ceil(vmax / ystep) * ystep : 4;
  return { ymax, ystep };
}

// spec: {
//   buckets: [{ key, start, end, date }]   contiguous time slots, one bar each
//   vals, fmtTick, describe(i) -> tooltip rows, labels: 'hour' | 'day',
//   windowKey   tween only between drawings of the same window
//   dataStart   hatch everything before it
//   strip?      { intervals: [[start, end]], away?: [[start, end]] (the AFK parts, paler), describe(t, interval) } — a when-online bar under the plot
//   scale?      { ymax, ystep } — fixed y-axis instead of fitting the values
//   split?      [[[class, share], …]] — each bar's stack from the bottom: a team's class and its share (0 to 1);
//               'afk' in the class makes that part paler (time away from the keyboard); a bar may have none (null)
// }
// grow: bars rise from zero (first drawing for a newly opened page).
function renderBars(root, spec, { animate = false, slide = 0, grow = false } = {}) {
  const old = slide ? root.firstElementChild : null;
  const scale = (vals) => spec.scale || barScale(vals);
  const target = { vals: spec.vals, ...scale(spec.vals) };
  const prev = chartPrev.get(root);
  chartPrev.set(root, { windowKey: spec.windowKey, byKey: new Map(spec.buckets.map((b, i) => [b.key, spec.vals[i]])) });
  redraws.set(root, () => drawBars(root, spec, target));

  if (grow && reducedMotion()) grow = false;
  const startVals = grow ? spec.buckets.map(() => 0)
    : prev && prev.windowKey === spec.windowKey ? spec.buckets.map((b) => prev.byKey.get(b.key) ?? 0) : null;
  const same = startVals && startVals.every((v, i) => Math.abs(v - spec.vals[i]) < 1e-9);
  if (!(animate || grow) || !startVals || same) {
    stopTween(root);
    drawBars(root, spec, target);
    slideIn(root, old, slide);
    return;
  }
  const start = grow ? target : scale(startVals);
  tween(root, (e) => drawBars(root, spec, {
    vals: spec.vals.map((v, i) => lerp(startVals[i], v, e)),
    ymax: lerp(start.ymax, target.ymax, e),
    ystep: e < 0.5 ? start.ystep : target.ystep,
  }));
}

function drawBars(root, spec, f) {
  root.replaceChildren();
  const { buckets, fmtTick, strip, chatStrip } = spec;
  const n = buckets.length;
  const W = Math.max(280, root.clientWidth);
  const H = root.clientHeight || 200;
  const m = { l: chatStrip ? 46 : 34, r: 4, t: 10, b: strip ? (chatStrip ? 80 : 48) : 24 };
  root.plotBox = { l: m.l, r: m.r }; // for pinch zoom
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const { ymax, ystep } = f;
  const y = (v) => m.t + ph - (v / ymax) * ph;
  const slot = pw / n;
  const from = buckets[0].start, to = buckets[n - 1].end;

  // time <-> x, linear within each slot so bars, hatching and the strip line up exactly
  const xAt = (t) => {
    if (t <= from) return m.l;
    if (t >= to) return m.l + pw;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (buckets[mid].start <= t) lo = mid; else hi = mid - 1;
    }
    const b = buckets[lo];
    return m.l + slot * (lo + (t - b.start) / (b.end - b.start));
  };
  const tAt = (px) => {
    const u = Math.min(n - 1e-9, Math.max(0, (px - m.l) / slot));
    const i = Math.floor(u);
    const b = buckets[i];
    return b.start + (u - i) * (b.end - b.start);
  };

  const root_svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': L('Activity over time') });

  // The y-axis (and the strips' names) stays put while paging slides the rest (.slide) sideways; see slideIn.
  const yaxis = sv('g', { class: 'yaxis' });
  const svg = sv('g', { class: 'slide' });
  const bodyClip = sv('g', { class: 'slide-clip' });
  bodyClip.append(svg);
  root_svg.append(yaxis, bodyClip);
  root_svg.dataset.top = m.t;
  root_svg.dataset.ph = ph;
  root_svg.dataset.ymax = ymax;
  for (let v = 0; v <= ymax + 1e-9; v += ystep) {
    const tick = sv('g', { class: 'ytick' });
    tick.dataset.v = Math.round(v * 1000) / 1000;
    if (v > 0) tick.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'gridline' }));
    const t = sv('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' });
    t.textContent = fmtTick(Math.round(v * 100) / 100);
    tick.append(t);
    yaxis.append(tick);
  }
  yaxis.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));

  const hatchId = `${root.id}-hatch`;
  // a bar stands for its whole bucket, so the hatch stops at the start of the one the data (or season) begins in
  const firstBar = spec.dataStart && (buckets.find((bk) => spec.dataStart < bk.end)?.start ?? spec.dataStart);
  if (spec.dataStart && firstBar > from) noDataBlock(root_svg, svg, hatchId, m.l, xAt(firstBar), m.t, ph);
  hatchUnrecorded(root_svg, svg, hatchId, xAt, from, to, m.t, ph);

  const gap = slot >= 8 ? 2 * Math.max(2, slot * 0.15) : slot * 0.3;
  const bw = Math.min(40, slot - gap);
  const hourly = spec.labels === 'hour';
  const labelEvery = hourly
    ? (slot >= 36 ? 1 : slot >= 18 ? 2 : slot >= 12 ? 3 : 6)
    : dayLabelEvery(slot);
  const bars = [];

  buckets.forEach((b, i) => {
    const cx = m.l + slot * (i + 0.5);
    const top = Math.max(m.t, y(f.vals[i])), base = y(0);
    const h = base - top;
    if (h > 0.5) {
      // rounded top, square base; with spec.split the bar is stacked: the teams from the bottom in their order, then the rest
      const x0 = cx - bw / 2, x1 = cx + bw / 2;
      const sp = spec.split?.[i];
      const segs = (sp ? [...sp, ['', Math.max(0, 1 - sp.reduce((n, [, share]) => n + share, 0))]] : [['', 1]])
        .filter(([, share]) => share * h > 0.5);
      const bar = sv('g', { class: 'dbar-stack' });
      let from = base;
      segs.forEach(([cls, share], k) => {
        const last = k === segs.length - 1;
        const to = last ? top : from - share * h;
        const r = last ? Math.min(4, from - to, bw / 2) : 0;
        bar.append(sv('path', {
          d: `M${x0},${from}V${to + r}Q${x0},${to} ${x0 + r},${to}H${x1 - r}Q${x1},${to} ${x1},${to + r}V${from}Z`,
          class: `dbar ${cls}`,
        }));
        from = to;
      });
      svg.append(bar);
      bars[i] = bar;
    }

    // Labels are counted back from the newest slot so the latest one is always labelled.
    if ((n - 1 - i) % labelEvery === 0) {
      const t = sv('text', { x: cx, y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
      if (hourly) {
        t.textContent = hourName(hourInfo(b.start).hour, true);
      } else {
        const day = Number(b.date.slice(8));
        t.textContent = b.date === todayStr() && !archived() ? L('Today')
          : day === 1 || slot >= 44 || i < labelEvery || labelEvery >= 7 ? fmtDay(b.date, { month: 'short', day: 'numeric' })
          : String(day);
      }
      // the newest label sits under a narrow bar at the right edge: keep it inside the chart
      if (cx + t.textContent.length * 3.3 > W - 1) { t.setAttribute('text-anchor', 'end'); t.setAttribute('x', W - 1); }
      svg.append(t);
    }

    const hit = sv('rect', { x: m.l + slot * i, y: m.t, width: slot, height: ph, fill: 'transparent', class: 'dbar-hit' });
    hit.dataset.i = i;
    svg.append(hit);
  });

  // when-online strip, sharing the bars' time scale
  let stripCross = null, chatCross = null, chatMarks = [];
  if (strip) {
    const sy = m.t + ph + 8, sh = 14;
    svg.append(sv('rect', { x: m.l, y: sy, width: pw, height: sh, rx: 3, class: 'strip-bg' }));
    if (spec.dataStart && spec.dataStart > from) noDataBlock(root_svg, svg, hatchId, m.l, xAt(spec.dataStart), sy, sh, { label: false });
    hatchUnrecorded(root_svg, svg, hatchId, xAt, from, to, sy, sh, { label: false });
    for (const [a, e] of strip.intervals) {
      const x0 = xAt(Math.max(a, from));
      svg.append(sv('rect', { x: x0, y: sy, width: Math.max(1.5, xAt(Math.min(e, to)) - x0), height: sh, class: 'strip-on' }));
    }
    // the stretches of it spent AFK, paler (strip.away)
    for (const [a, e] of strip.away || []) {
      const x0 = xAt(Math.max(a, from));
      svg.append(sv('rect', { x: x0, y: sy, width: Math.max(1, xAt(Math.min(e, to)) - x0), height: sh, class: 'strip-afk' }));
    }
    let bottom = sy + sh;
    stripCross = sv('line', { y1: sy - 3, y2: sy + sh + 3, class: 'crosshair strip-cross', visibility: 'hidden' });
    const stripHit = sv('rect', { x: m.l, y: sy - 4, width: pw, height: sh + 7, fill: 'transparent', class: 'strip-hit' });

    // chat strip: a line per message, a red diamond per death, a yellow star per advancement
    if (chatStrip) {
      const cy = sy + sh + 6, ch = 24, mid = cy + ch / 2;
      bottom = cy + ch;
      for (const [label, y0, cls] of [['Online', sy, 'strip-label-on'], ['Chat', cy, 'strip-label-chat']]) {
        const t = sv('text', { x: m.l - 6, y: y0 + (y0 === sy ? sh : ch) / 2 + 3.5, 'text-anchor': 'end', class: `axis-text strip-label ${cls}` });
        t.textContent = L(label);
        yaxis.append(t);
      }
      svg.append(sv('rect', { x: m.l, y: cy, width: pw, height: ch, rx: 3, class: 'strip-bg' }));
      if (chatStrip.dataStart && chatStrip.dataStart > from) noDataBlock(root_svg, svg, hatchId, m.l, xAt(chatStrip.dataStart), cy, ch, { label: false });
      hatchUnrecorded(root_svg, svg, hatchId, xAt, from, to, cy, ch, { label: false });
      const talk = [], marks = [];
      for (const ev of chatStrip.events) {
        const x = xAt(ev[1] / 1000);
        chatMarks.push({ ev, x });
        if (ev[2] === 'death') marks.push(sv('rect', { x: x - 3.5, y: mid - 3.5, width: 7, height: 7, transform: `rotate(45 ${x} ${mid})`, class: 'chat-death' }));
        else if (ev[2] === 'advancement') marks.push(sv('path', { d: starPath(x, mid, 7.5), class: 'chat-adv' }));
        else talk.push(`M${x},${cy + 3}V${cy + ch - 3}`);
      }
      if (talk.length) svg.append(sv('path', { d: talk.join(''), class: 'chat-tick' }));
      svg.append(...marks); // symbols on top of the lines
      chatCross = sv('line', { y1: cy - 3, y2: cy + ch + 3, class: 'crosshair strip-cross', visibility: 'hidden' });
      svg.append(chatCross, sv('rect', { x: m.l, y: cy - 3, width: pw, height: ch + 6, fill: 'transparent', class: 'chat-hit' }));
    }
    if (slot >= 4) {
      for (let i = 0; i <= n; i++) {
        const tx = m.l + slot * i;
        svg.append(sv('line', { x1: tx, x2: tx, y1: bottom + 1, y2: bottom + 5, class: 'strip-tick' }));
      }
    }
    svg.append(stripCross, stripHit);
  }

  // the chat mark nearest the pointer (symbols win when close, since they're bigger targets)
  const chatAt = (px) => {
    let best = null, bestD = 9;
    for (const c of chatMarks) {
      const d = Math.abs(c.x - px) - (c.ev[2] === 'death' || c.ev[2] === 'advancement' ? 3 : 0);
      if (d < bestD) { best = c; bestD = d; }
    }
    return best;
  };

  let hovered = null;
  const clearHover = () => {
    hovered?.classList.remove('hover');
    hovered = null;
    stripCross?.setAttribute('visibility', 'hidden');
    chatCross?.setAttribute('visibility', 'hidden');
  };
  const move = (e) => {
    if (e.target.classList.contains('chat-hit')) {
      clearHover();
      const c = chatAt(e.clientX - root_svg.getBoundingClientRect().left);
      if (!c) return hideTip();
      chatCross.setAttribute('x1', c.x);
      chatCross.setAttribute('x2', c.x);
      chatCross.setAttribute('visibility', 'visible');
      const [, ts, kind, text] = c.ev;
      const what = CHAT_KINDS[kind] || CHAT_KINDS.chat;
      showTip(e.clientX, e.clientY, [
        { value: L(what.label), color: what.color },
        { label: fmt(ts / 1000, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) },
        { label: text.length > 70 ? `${text.slice(0, 70)}…` : text },
        { label: L('Click to preview') },
      ]);
      return;
    }
    if (e.target.classList.contains('strip-hit')) {
      clearHover();
      const px = e.clientX - root_svg.getBoundingClientRect().left;
      const t = Math.floor(tAt(px) / 60) * 60;
      const iv = strip.intervals.find(([a, b]) => t >= a && t < b) || null;
      stripCross.setAttribute('x1', xAt(t));
      stripCross.setAttribute('x2', xAt(t));
      stripCross.setAttribute('visibility', 'visible');
      showTip(e.clientX, e.clientY, strip.describe(t, iv));
      return;
    }
    const hit = e.target.closest('.dbar-hit');
    if (!hit) {
      clearHover();
      hideTip();
      return;
    }
    const i = Number(hit.dataset.i);
    if (hovered !== bars[i]) {
      clearHover();
      hovered = bars[i] || null;
      hovered?.classList.add('hover');
    }
    showTip(e.clientX, e.clientY, spec.describe(i));
  };
  root_svg.addEventListener('pointermove', move);
  root_svg.addEventListener('pointerdown', move);
  root_svg.addEventListener('pointerleave', () => { clearHover(); hideTip(); });
  if (chatStrip) {
    root_svg.addEventListener('click', (e) => {
      if (!e.target.classList.contains('chat-hit')) return;
      const c = chatAt(e.clientX - root_svg.getBoundingClientRect().left);
      if (!c) return;
      hideTip();
      const box = root_svg.getBoundingClientRect();
      chatStrip.onPick(c.ev, box.left + c.x, Number(chatCross.getAttribute('y2')) + box.top);
    });
  }

  root.append(root_svg);
}

const CHAT_KINDS = {
  chat: { label: 'Chat message', color: 'var(--series-2)' },
  say: { label: '/say', color: 'var(--series-2)' },
  emote: { label: '/me', color: 'var(--series-2)' },
  death: { label: 'Died', color: 'var(--critical)' },
  advancement: { label: 'Advancement', color: 'var(--warning)' },
};

function starPath(cx, cy, r) {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    d += `${i ? 'L' : 'M'}${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`;
  }
  return `${d}Z`;
}

// Every chart drawn again at the size it has now (after Admin → Layout changed how wide its section is).
function redrawCharts() {
  for (const [root, redraw] of redraws) {
    if (!root.isConnected) redraws.delete(root);
    else if (root.offsetParent && !tweens.has(root)) redraw();
  }
}

let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    for (const [root, redraw] of redraws) {
      if (!root.isConnected) redraws.delete(root);
      else if (root.offsetParent && !tweens.has(root)) redraw();
    }
  }, 120);
}).observe(document.body);

// Wide mode (js/dashboard/wide.js) moves the page's edges out or in over a moment: the charts are drawn again on the way and once it's there.
{
  let moving = false;
  const step = () => { if (moving) { redrawCharts(); setTimeout(() => requestAnimationFrame(step), 50); } };
  window.addEventListener('mcs-wide', () => { if (!moving) { moving = true; requestAnimationFrame(step); } });
  window.addEventListener('mcs-wide-done', () => { moving = false; redrawCharts(); fitTopBar(); });
}

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function withAlpha(hex, a) {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/* ---------- time windows ---------- */

// A chart's window is `count` units ending at `end`, where end = null follows "now" (live).
//   unit 'sec'  — end is a timestamp
//   unit 'hour' — end is an hour boundary (exclusive); one bucket per hour
//   unit 'day'  — end is the last date shown (YYYY-MM-DD); one bucket per local day
// preset is the matching preset key, or 'custom'.

function zonedParts(ts) {
  const p = {};
  const f = formatter({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'en-US');
  for (const { type, value } of f.formatToParts(ts * 1000)) p[type] = value;
  return p;
}

// Timestamp of a wall-clock time in the dashboard's time zone.
function zonedTs(date, hour = 0, minute = 0) {
  const [y, mo, d] = date.split('-').map(Number);
  const want = Date.UTC(y, mo - 1, d, hour, minute) / 1000;
  let t = want, was = t;
  for (let i = 0; i < 4; i++) {
    const p = zonedParts(t);
    const got = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) / 1000;
    if (got === want) return t;
    was = t;
    t += want - got;
  }
  return Math.max(t, was); // a time the clocks skipped (midnight itself, in Egypt or Chile): the moment they went forward
}

// 'YYYY-MM-DDTHH:MM' for <input type="datetime-local">, in the dashboard's time zone.
function localInput(ts) {
  const p = zonedParts(ts);
  return `${p.year}-${p.month}-${p.day}T${String(+p.hour % 24).padStart(2, '0')}:${p.minute}`;
}

const currentHourEnd = () => (Math.floor(nowSec() / 3600) + 1) * 3600;

function resolveWindow(w) {
  if (w.unit === 'all') return { from: state.dataStart ?? 0, to: nowSec(), live: true };
  if (w.unit === 'day') {
    const last = w.end ?? todayStr();
    const buckets = [];
    for (let d = addDays(last, -(w.count - 1)); d <= last; d = addDays(d, 1)) {
      buckets.push({ key: d, date: d, start: zonedTs(d), end: zonedTs(addDays(d, 1)) });
    }
    return { from: buckets[0].start, to: buckets.at(-1).end, live: w.end == null, buckets };
  }
  if (w.unit === 'hour') {
    const to = w.end ?? currentHourEnd();
    const buckets = [];
    for (let i = w.count; i > 0; i--) {
      const start = to - i * 3600;
      buckets.push({ key: start, start, end: start + 3600, date: hourInfo(start).date });
    }
    return { from: buckets[0].start, to, live: w.end == null, buckets };
  }
  const to = w.end ?? nowSec();
  return { from: to - w.count, to, live: w.end == null };
}

function shiftWindow(w, dir) {
  if (w.unit === 'all') return w;
  if (w.byDay) {
    // live 24h -> yesterday -> the day before ...; stepping forward past yesterday returns to live 24h
    const last = w.unit === 'day' ? addDays(w.end, dir) : dir < 0 ? addDays(todayStr(), -1) : null;
    if (last == null || last >= todayStr()) return { unit: 'sec', count: 86400, end: null, preset: w.preset, byDay: true };
    return { unit: 'day', count: 1, end: last, preset: w.preset, byDay: true };
  }
  if (w.unit === 'day') {
    const last = addDays(w.end ?? todayStr(), dir * w.count);
    return { ...w, end: last >= todayStr() ? null : last };
  }
  const size = w.unit === 'hour' ? w.count * 3600 : w.count;
  const end = resolveWindow(w).to + dir * size;
  // the clock moves between clicks, so "within a couple of minutes of now" counts as now
  const liveEnd = w.unit === 'hour' ? currentHourEnd() : nowSec() - 120;
  return { ...w, end: end >= liveEnd ? null : end };
}

const presetWindow = (p) => ({ unit: p.unit, count: p.count, end: null, preset: p.v, ...(p.byDay && { byDay: true }) });
const windowKey = (w) => `${w.unit}:${w.count}:${w.end ?? 'live'}`;
const matchPreset = (presets, unit, count) => presets.find((p) => p.unit === unit && p.count === count)?.v ?? 'custom';

function windowLabel(w, r, presets) {
  const p = presets.find((x) => x.v === w.preset);
  if (r.live && p) return longLabel(p.long);
  const md = { month: 'short', day: 'numeric' };
  if (w.unit === 'day') {
    const first = r.buckets[0].date, last = r.buckets.at(-1).date;
    return first === last ? fmtDay(first, md) : `${fmtDay(first, md)} – ${fmtDay(last, md)}`;
  }
  const full = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  const start = fmt(r.from, full);
  if (r.live) return `${start} – ${archived() ? L('end') : L('now')}`;
  const sameDay = hourInfo(r.from).date === hourInfo(r.to - 1).date;
  return `${start} – ${fmt(r.to, sameDay ? { hour: 'numeric', minute: '2-digit' } : full)}`;
}

// In a finished season, "Last 7 days" are its final 7 days.
// (Presets are named in English, as keys: longLabel says them in the page's language.)
const finalLabel = (s) => (s === 'Today' ? 'Final day' : s.replace(/^Last /, 'Final '));
function longLabel(s) {
  const m = /^Last (\d+) (hours|days)$/.exec(s);
  if (m) return L(`${archived() ? 'Final' : 'Last'} {n} ${m[2]}`, { n: m[1] });
  return L(archived() ? finalLabel(s) : s);
}

const TL_PRESETS = [
  { v: '6h', label: '6h', unit: 'sec', count: 6 * 3600, long: 'Last 6 hours' },
  // Live it's the last 24 hours; stepping back pages through whole days (midnight to midnight).
  { v: '24h', label: '24h', unit: 'sec', count: 86400, long: 'Last 24 hours', byDay: true },
  { v: '7d', label: '7d', unit: 'sec', count: 7 * 86400, long: 'Last 7 days' },
  { v: '30d', label: '30d', unit: 'sec', count: 30 * 86400, long: 'Last 30 days' },
  { v: '90d', label: '90d', unit: 'sec', count: 90 * 86400, long: 'Last 90 days' },
];
const dayPreset = (n) => ({ v: `${n}d`, label: `${n}d`, unit: 'day', count: n, long: `Last ${n} days` });
const DAILY_PRESETS = [7, 14, 30, 90].map(dayPreset);
const PLAYER_PRESETS = [
  { v: '6h', label: '6h', unit: 'hour', count: 6, long: 'Last 6 hours' },
  { v: '24h', label: '24h', unit: 'hour', count: 24, long: 'Last 24 hours' },
  ...[7, 14, 30].map(dayPreset),
];

// Custom ranges from the date picker. Each returns a window, or an error message.
function pickSeconds(presets) {
  return (from, to) => {
    if (to - from < 600) return L('Pick a range of at least 10 minutes.');
    const count = to - from;
    return { unit: 'sec', count, end: to >= nowSec() - 90 ? null : to, preset: matchPreset(presets, 'sec', count) };
  };
}

function pickDays(presets) {
  return (fromDate, toDate) => {
    const today = todayStr();
    const last = toDate > today ? today : toDate;
    if (fromDate > last) return L('The start date must be on or before the end date.');
    let count = 0;
    for (let d = fromDate; d <= last; d = addDays(d, 1)) count++;
    if (count > 366) return L('Pick a range of a year or less.');
    return { unit: 'day', count, end: last >= today ? null : last, preset: matchPreset(presets, 'day', count) };
  };
}

// Player chart: up to two days shows hourly bars, longer ranges daily bars.
function pickPlayerRange(from, to) {
  if (to <= from) return L('The end must be after the start.');
  if (to - from <= 48 * 3600) {
    const start = Math.floor(from / 3600) * 3600;
    const end = Math.ceil(to / 3600) * 3600;
    const count = (end - start) / 3600;
    return { unit: 'hour', count, end: end >= currentHourEnd() ? null : end, preset: matchPreset(PLAYER_PRESETS, 'hour', count) };
  }
  return pickDays(PLAYER_PRESETS)(hourInfo(from).date, hourInfo(to - 1).date);
}

/* ---------- range control: [calendar] [presets | Custom] [‹] [›] ---------- */

function icon(paths, size = 16) {
  const s = sv('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  for (const d of paths) s.append(sv('path', { d }));
  return s;
}
const calendarIcon = () => icon(['M2.5 4.5h11v9h-11z', 'M2.5 7.5h11', 'M5.5 2.5v3', 'M10.5 2.5v3']);
const chevronIcon = (dir) => icon([dir < 0 ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5']);

// picker: 'datetime' | 'date'. fromPicker(a, b) turns picked values into a window (or an error string).
function rangeControl(host, { presets, picker, fromPicker, onChange }) {
  let w = null;
  let pop = null;

  const cal = el('button', { type: 'button', class: 'icon-btn', 'aria-label': L('Choose a date range'), title: L('Choose a date range') }, calendarIcon());
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': L('Time range') });
  const presetBtns = presets.map((p) => {
    const b = el('button', { type: 'button', text: L(p.label) });
    b.addEventListener('click', () => set(presetWindow(p), true));
    seg.append(b);
    return [p.v, b];
  });
  const custom = el('button', { type: 'button', text: L('Custom'), hidden: '' });
  custom.addEventListener('click', () => toggle());
  seg.append(custom);
  const prev = el('button', { type: 'button', class: 'icon-btn', 'aria-label': L('Earlier'), title: L('Earlier') }, chevronIcon(-1));
  const next = el('button', { type: 'button', class: 'icon-btn', 'aria-label': L('Later'), title: L('Later') }, chevronIcon(1));
  prev.addEventListener('click', () => set(shiftWindow(w, -1), true, -1));
  next.addEventListener('click', () => set(shiftWindow(w, 1), true, 1));
  cal.addEventListener('click', () => toggle());
  host.replaceChildren(cal, seg, prev, next);

  // Re-check button states; time passing can change what's possible.
  function sync() {
    for (const [v, b] of presetBtns) b.setAttribute('aria-pressed', String(w?.preset === v));
    custom.hidden = w?.preset !== 'custom';
    custom.setAttribute('aria-pressed', String(w?.preset === 'custom'));
    if (!w) return;
    next.disabled = w.end == null;
    prev.disabled = state.dataStart != null && resolveWindow(w).from <= state.dataStart;
  }

  // dir: -1 / 1 when stepping with ‹ ›, so charts can scroll that way
  function set(nw, notify, dir = 0) {
    const prev = w;
    w = nw;
    close();
    sync();
    if (notify) onChange(w, dir, prev);
  }

  function close() {
    if (!pop) return;
    pop.remove();
    pop = null;
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey);
  }
  function onOutside(e) {
    if (!host.contains(e.target)) close();
  }
  function onKey(e) {
    if (e.key === 'Escape') close();
  }

  function toggle() {
    if (pop) return close();
    const r = resolveWindow(w);
    const dates = picker === 'date';
    const type = dates ? 'date' : 'datetime-local';
    const now = nowSec();
    const max = dates ? todayStr() : localInput(now);
    const min = state.dataStart ? (dates ? hourInfo(state.dataStart).date : localInput(state.dataStart)) : null;
    const fromIn = el('input', { type, max, min, value: dates ? r.buckets[0].date : localInput(r.from) });
    const toIn = el('input', { type, max, min, value: dates ? r.buckets.at(-1).date : localInput(Math.min(r.to, now)) });
    const error = el('div', { class: 'range-error', role: 'alert', hidden: '' });
    const apply = el('button', { type: 'submit', class: 'btn btn-primary', text: L('Apply') });
    const cancel = el('button', { type: 'button', class: 'btn', text: L('Cancel') });
    cancel.addEventListener('click', close);

    pop = el('form', { class: 'range-pop', 'aria-label': L('Choose a date range') },
      el('label', {}, el('span', { text: L('From') }), fromIn),
      el('label', {}, el('span', { text: L('To') }), toIn),
      error,
      el('div', { class: 'range-actions' }, cancel, apply)
    );
    pop.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!fromIn.value || !toIn.value) {
        error.textContent = L('Pick both a start and an end.');
        error.hidden = false;
        return;
      }
      const parse = (v) => {
        if (dates) return v;
        const [d, t] = v.split('T');
        const [h, mi] = t.split(':').map(Number);
        return zonedTs(d, h, mi);
      };
      const res = fromPicker(parse(fromIn.value), parse(toIn.value));
      if (typeof res === 'string') {
        error.textContent = res;
        error.hidden = false;
        return;
      }
      set(res, true);
    });
    host.append(pop);
    fromIn.focus();
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey);
  }

  return { get: () => w, set: (nw) => set(nw, false), sync };
}

/* ---------- app state ---------- */

const state = {
  status: null,
  hourly: [], // [hour_ts, samples, up_samples, online_sum, peak, afk_sum, active_peak]
  hourlyFrom: 0, // state.hourly covers hourlyFrom..now
  dataStart: null, // first recorded check (unix seconds)
  rangesChosen: false,
};

const HOURLY_DAYS = 92; // longest range anything on the page needs
const LB_PRESETS = [
  { v: '1d', label: '1d', unit: 'day', count: 1, long: 'Today' },
  { v: '24h', label: '24h', unit: 'sec', count: 86400, long: 'Last 24 hours' },
  { v: '7d', label: '7d', unit: 'sec', count: 7 * 86400, long: 'Last 7 days' },
  { v: 'all', label: 'All', unit: 'all', count: 0, long: 'All time' },
];

const dataSpan = () => (state.dataStart ? nowSec() - state.dataStart : 0);

// Default ranges: the smallest preset that shows all the data.
const presetByKey = (presets, v) => presets.find((p) => p.v === v);

function fittingTimelineWindow() {
  return presetWindow(presetByKey(TL_PRESETS, '24h'));
}

function daysCovered(since) {
  if (!since) return 1;
  let n = 0;
  for (let d = hourInfo(since).date, today = todayStr(); d <= today && n < 10_000; d = addDays(d, 1)) n++;
  return n;
}

function fittingDailyWindow() {
  const n = daysCovered(state.dataStart);
  return presetWindow(DAILY_PRESETS.find((p) => n <= p.count) || DAILY_PRESETS.at(-1));
}

const playerDefaultWindow = () => presetWindow(presetByKey(PLAYER_PRESETS, '24h'));

// Smallest leaderboard range that covers all the data.
// Smallest preset that covers all the data; wider ones get the red "Data starts on" note.
function fittingLeaderboardRange() {
  const span = dataSpan();
  return LB_PRESETS.find((p) => p.unit === 'all' || (p.unit === 'sec' && span <= p.count));
}

const defaultLeaderboardRange = () => presetByKey(LB_PRESETS, archived() ? 'all' : '1d');

function showError(msg) {
  const e = $('#error');
  e.textContent = msg;
  e.hidden = !msg;
}

/* ---------- AFK: time on the server but away from the keyboard (src/stats/afk.js) ---------- */

// Whether this server has AFK time to show at all: its mod reports it (2.17.0) and its admins haven't turned it
// off (Admin → Server). Everything AFK on the page asks this first, so a server without it looks as it always did.
const afkShown = () => !!state.status?.afk?.on;
// And whether one section of the Activity page tells it apart: its admins can leave it out section by section
// (Admin → Layout & UI → the section's "AFK time").
const afkIn = (sec) => afkShown() && !$(`#view-home [data-sec="${sec}"]`)?.dataset.hide?.split(' ').includes('afk');
// Each viewer's own two picks, kept in this browser: the leaderboard leaves AFK time out until they untick it
// ('lb'), and the Players online chart counts everyone until they tick it ('tl').
const AFK_PICKS = { lb: ['lbHideAfk', true], tl: ['tlHideAfk', false] };
const hideAfk = (k) => { const v = recall(AFK_PICKS[k][0]); return v === '1' || (v !== '0' && AFK_PICKS[k][1]); };
// What the two checkboxes say on hover: what counts as AFK here.
function afkHint() {
  const after = state.status?.afk?.after;
  return after
    ? L('AFK: on the server with no mouse or keyboard input for {time}', { time: Ln(Math.round(after / 60), '{n} minute', '{n} minutes') })
    : L('AFK: on the server but away from the keyboard');
}
// Sessions ([name, start, end], and anything after that kept as it is) with the stretches their player was AFK for ([name, start, end], in order of start)
// cut out: what's left is when each was really playing.
function withoutAfk(sessions, away) {
  if (!away.length) return sessions;
  const by = new Map();
  for (const [name, a, b] of away) (by.get(name) || by.set(name, []).get(name)).push([a, b]);
  const out = [];
  for (const s of sessions) {
    const cuts = by.get(s[0]);
    if (!cuts) { out.push(s); continue; }
    let from = s[1];
    for (const [a, b] of cuts) {
      if (b <= from || a >= s[2]) continue;
      if (a > from) out.push([s[0], from, a, ...s.slice(3)]);
      from = Math.max(from, b);
    }
    if (from < s[2]) out.push([s[0], from, s[2], ...s.slice(3)]);
  }
  return out;
}
// Hours to one decimal, for the two parts of a bar (fmtHours rounds past ten, and the parts should add up).
const fmtPart = (h) => (h >= 100 ? num(Math.round(h)) : num(Number(h.toFixed(1))));

/* ---------- live status ---------- */

// The server stops while nobody's on; the mod's last word before that is "Server stopped".
function pausedSince() {
  const st = state.status;
  const now = onlineNow();
  if (now.live) return now.stopping ? now.reportAt : null; // the live list knows at once
  const ev = st?.server_event;
  if (ev?.text !== 'Server stopped' || (st.last?.up && st.last.online > 0)) return null;
  return Math.floor(ev.ts / 1000);
}

function renderLive() {
  const st = state.status;
  const live = $('#live');
  const text = $('#live-text');
  const { last } = onlineNow();
  const paused = pausedSince();
  live.title = paused ? L('Server stopped {ago}', { ago: ago(paused) }) : '';
  if (archived()) {
    live.dataset.state = 'archived';
    text.textContent = L('Ended {date}', { date: fmt(clockStop, { month: 'short', day: 'numeric', year: 'numeric' }) });
    live.title = L('Season {n} is over. This is how it ended.', { n: SEASON });
  } else if (st.season && !st.season.started) {
    live.dataset.state = 'none';
    text.textContent = L('Not started');
  } else if (!last) {
    live.dataset.state = 'none';
    text.textContent = L('Waiting for first check');
  } else if (paused) {
    live.dataset.state = 'paused';
    text.textContent = L('Offline');
  } else if (nowSec() - last.ts > 300) {
    live.dataset.state = 'none';
    text.textContent = L('No data since {ago}', { ago: ago(last.ts) });
  } else if (!last.up) {
    live.dataset.state = 'down';
    text.textContent = L('Server offline');
  } else {
    live.dataset.state = 'up';
    text.textContent = L('{n} online', { n: num(last.online) });
  }
  // on a phone the status is cut short beside the server's name, so the whole of it is a hover away
  if (!live.title) live.title = text.textContent;
  syncServerPick(live.dataset.state, live.title);
  renderAuthTag();

  // The footer is drawn again every minute; the season picker beside it is made once and left alone, so it
  // doesn't close under someone who has it open.
  const foot = $('#foot');
  if (!foot.firstChild) {
    // mcstats.live's own mark at the start, and a line for anyone who'd like a page like this for their server
    // (the utm_source says which link brought them, in the site's analytics)
    const SITE_LINK = 'https://mcstats.live/?utm_source=serverfooter';
    foot.append(el('div', { class: 'foot-brand' },
      el('a', { class: 'foot-mark', href: SITE_LINK, 'aria-label': 'mcstats.live' }, el('span', { class: 'logo', 'aria-hidden': 'true' }), 'mcstats'),
      el('a', { class: 'foot-own', href: SITE_LINK, text: L('Track your own server at mcstats.live') })));
    // the time zone: a menu when viewers may pick their own (made once, like the season menu), else just its name
    // with the language menu before it, for everyone: each visitor picks their own (src/pages/lang.js)
    foot.append(el('span', { class: 'foot-info' }, langPicker(), canPickTz() ? tzPicker() : el('span', { id: 'foot-tz' }), el('span', { id: 'foot-info' })));
    const picker = seasonPicker();
    if (picker) foot.append(picker);
  }
  const tzNote = $('#foot-tz');
  if (tzNote) tzNote.textContent = L('Times in {zone}', { zone: tzName(TZ) });
  const footBits = [
    archived() ? L('Season {n} archive', { n: SEASON }) : last ? L('updated {time}', { time: fmt(last.ts, { hour: 'numeric', minute: '2-digit' }) }) : null,
    DUMMY ? L('sample data') : null,
    site.admin ? el('a', { href: '#/admin', text: L('Admin') }) : null,
    // for whoever runs a server and came looking: said plainly, so players know it isn't for them
    el('a', { href: '/mod', text: L('Server owners: get the mod') }),
  ].filter(Boolean);
  // (the first dot is after the time zone; on a phone these are a line of their own, without it)
  $('#foot-info').replaceChildren(el('span', { class: 'foot-dot', text: ' · ' }), ...footBits.flatMap((b, i) => (i ? [' · ', b] : [b])));
  renderSeasonNote();
}

/* ---------- cracked or premium ---------- */

// Beside the status: whether players need a paid Minecraft account to join, as /api/status says (src/stats/cracked.js
// works it out from the accounts players joined with). Its tag says it in a word; what that means is in a card under
// it, open while the pointer's on it or it has focus, and a tap opens or closes it (a phone has no hover).
const AUTH_TAGS = {
  cracked: () => [L('Cracked'), L('Anyone can join, with or without a paid Minecraft account. Names aren’t checked with Mojang, so a name alone doesn’t prove who a player is.')],
  premium: () => [L('Premium'), L('Only paid Minecraft: Java Edition accounts can join. Mojang checks every player, so each name belongs to its owner.')],
};
function renderAuthTag() {
  const box = $('#auth-tag');
  const kind = state.status?.accounts;
  const words = AUTH_TAGS[kind]?.();
  box.hidden = !words;
  if (!words || box.dataset.kind === kind) return;
  box.dataset.kind = kind;
  $('#auth-tag-text').textContent = words[0];
  $('#auth-tip').replaceChildren(
    el('strong', { text: kind === 'cracked' ? L('Cracked server') : L('Premium server') }),
    el('span', { text: words[1] }),
    el('span', { class: 'auth-tip-how', text: L('Told from the accounts its players joined with.') }));
}
$('#auth-tag-btn').addEventListener('click', () => $('#auth-tag').classList.toggle('open'));
$('#auth-tag-btn').addEventListener('blur', () => $('#auth-tag').classList.remove('open'));
$('#auth-tag-btn').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('#auth-tag').classList.remove('open'); e.currentTarget.blur(); } });

// The footer's time zone menu, for a server that lets viewers pick: the server's own zone, this browser's, and
// every other place by region. The pick is kept in this browser (tzPick) and the page loads again in it.
function tzPicker() {
  const mine = ownTz(), pick = tzPick();
  const select = el('select', { class: 'tile-select foot-tz-select', 'aria-label': L('Time zone') },
    el('option', { value: 'server', text: L('Server’s: {zone}', { zone: tzName(serverTz) }) }),
    // the list says it's this browser's zone; the button, once it's picked, just names it
    ...(mine ? [el('option', { value: 'auto', text: L('Mine: {zone}', { zone: tzName(mine) }), 'data-short': tzName(mine) })] : []));
  const regions = tzRegions(serverTz, ...(mine ? [mine] : []), ...(pick.includes('/') ? [pick] : []));
  for (const [region, zones] of Object.entries(regions)) {
    select.append(el('optgroup', { label: region }, ...zones.map((z) => el('option', { value: z, text: region === 'UTC' ? 'UTC' : tzLabel(z.slice(region.length + 1)) }))));
  }
  // what's shown now: a place picked by hand, else the server's or this browser's (as picked, or as the server says)
  select.value = pick && pick !== 'server' && pick !== 'auto' ? pick : pick || (TZ === serverTz ? 'server' : 'auto');
  if (!select.value) select.value = 'server';
  // a place picked by hand reads with its clock's name too, like the two at the top
  else if (select.value.includes('/') || select.value === 'UTC') select.selectedOptions[0].textContent = tzName(select.value);
  select.addEventListener('change', () => {
    try { localStorage.setItem(TZ_KEY, select.value); } catch { /* private browsing: just this once */ }
    // every day, hour and range on the page moves with it: load it again in the new zone
    location.reload();
  });
  return el('label', { class: 'foot-tz' }, el('span', { text: L('Time zone:') }), select);
}

// The footer's language menu, for every visitor: the server's own language for them (its admins' setting, Admin →
// Server), or one they pick. The pick is theirs for every page of the site, kept in a cookie the Worker reads when it
// serves a page (src/pages/lang.js; mcstatsUI.setLang in public/js/shared/ui.js), so the page loads again in it. Each language is
// named in its own words, so it can be found whatever the page is in now; its button shows a globe and the name.
function langPicker() {
  const menu = MCS.lang_menu;
  if (!menu?.all?.length || !window.mcstatsUI?.setLang) return null;
  const names = Object.fromEntries(menu.all);
  const select = el('select', { class: 'tile-select foot-lang-select lang-pick', 'aria-label': L('Language') },
    el('option', { value: '', text: L('Server’s: {lang}', { lang: names[menu.fallback] || 'English' }) }),
    ...menu.all.map(([code, name]) => el('option', { value: code, text: name })));
  select.value = menu.pick || '';
  select.addEventListener('change', () => {
    window.mcstatsUI.setLang(select.value || null);
    location.reload();
  });
  return el('label', { class: 'foot-lang' }, select);
}

// Switching seasons: a menu at the far end of the footer, away from its links, so it takes two deliberate
// steps and can't be hit by a stray click. Only there once the server has more than one season.
function seasonPicker() {
  if (CURRENT_SEASON < 2) return null;
  const select = el('select', { class: 'tile-select foot-season-select', id: 'season-pick', 'aria-label': L('Season') });
  for (let n = CURRENT_SEASON; n >= 1; n--) {
    const o = el('option', { value: String(n), text: n === CURRENT_SEASON ? L('Season {n} (current)', { n }) : L('Season {n}', { n }) });
    o.selected = n === SEASON;
    select.append(o);
  }
  select.addEventListener('change', () => {
    // the same page of the other season, where there is one (Admin belongs to the server, not a season)
    const hash = location.hash.startsWith('#/admin') ? '' : location.hash;
    location.href = seasonHref(Number(select.value)) + hash;
  });
  // coming back with the browser's Back button restores the page as it was left: show the season it is
  window.addEventListener('pageshow', () => { select.value = String(SEASON); });
  return el('label', { class: 'foot-season' }, el('span', { text: L('Season') }), select);
}

const seasonSpan = () => {
  const day = { month: 'short', day: 'numeric', year: 'numeric' };
  return state.dataStart ? `${fmt(state.dataStart, day)} – ${fmt(nowSec(), day)}` : '';
};

// The line at the top: sample data, no data yet this season, or which season's archive this is.
function renderSeasonNote() {
  const note = $('#season-note');
  const st = state.status;
  let kids = null;
  if (DUMMY) {
    kids = [el('strong', { text: L('Sample data.') }), ` ${L('This activity is made up, to show how the page looks. The chat log is left empty.')} `,
      el('a', { href: seasonHref(CURRENT_SEASON), text: L('Show real data') })];
  } else if (st && SEASON === CURRENT_SEASON && !st.data_start) {
    const s = st.season;
    const when = s?.start && !s.started
      ? ` ${L('It starts {when}.', { when: fmt(s.start, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}` : '';
    // a server's first season has no season before it to point to
    kids = SEASON > 1
      ? [el('strong', { text: L('No Season {n} data yet.', { n: SEASON }) }), `${when} `,
        el('a', { href: seasonHref(SEASON - 1), text: L('See Season {n}’s archived stats →', { n: SEASON - 1 }) })]
      : [el('strong', { text: L('No data yet.') }), ` ${L('Stats show up here once the server’s first upload or status check comes in.')}`];
  } else if (st && SEASON === CURRENT_SEASON && seasonOpens() && nowSec() < seasonOpens()) {
    kids = [el('strong', { text: L('Season {n} starts {when}.', { n: SEASON, when: fmt(seasonOpens(), { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }) })];
  } else if (st && SEASON < CURRENT_SEASON && !$('#view-home').hidden) {
    kids = [el('strong', { text: L('Season {n} archive', { n: SEASON }) }),
      archived() ? ` · ${seasonSpan()}. ` : ` · ${L('still recording until Season {n} starts.', { n: SEASON + 1 })} `,
      el('a', { href: seasonHref(SEASON + 1), text: L('Go to Season {n} →', { n: SEASON + 1 }) })];
  }
  // on a network, a season for one of its servers only (Admin → Server → Seasons)
  const only = bkOf(MCS.season_backends?.[SEASON]);
  if (!kids && only && BK.list.length > 1 && !$('#view-home').hidden) {
    kids = [el('strong', { text: L('Season {n} is for {server} only.', { n: SEASON, server: only.name }) }), ` ${L('The other servers carry on in the season before.')}`];
  }
  note.classList.toggle('dummy', DUMMY);
  note.hidden = !kids;
  if (kids) note.replaceChildren(...kids);
}

const chipTitle = (p) => (p.vanished ? L('Vanished in game: only this server’s admins see them here') : otherName(p.name));

function makeChip(p) {
  knownNames.set(p.uuid, p.name);
  const chip = playerLink(el('a', { class: 'chip', title: chipTitle(p) },
    headImg(p.name, 24),
    colorName(el('span', { class: 'chip-name', text: shownName(p.name) }), p.uuid, p.name),
    el('span', { class: 'since' })
  ), p.uuid, p.name);
  markChip(chip, p);
  chip.addEventListener('focus', () => prefetchPlayer(p.uuid));
  // shown as just the head (Heads above the list) it has its name and since-when on hover, read off the chip so
  // they're whatever it says now
  const headsOnly = () => !!chip.closest('.chips.heads');
  const tipRows = () => {
    const name = chip.querySelector('.chip-name');
    // (someone AFK: for how long, in the AFK color)
    const away = Number(chip.dataset.afk);
    return [{ node: el('div', { class: 'row' }, el('span', { class: 'tv', style: name.style.color ? `color:${name.style.color}` : null, text: name.textContent }),
      away ? el('span', { class: 'tl tip-afk', text: `${L('AFK')} · ${dur(Math.max(60, nowSec() - away))}` })
        : el('span', { class: 'tl', text: chip.querySelector('.since').textContent })) }];
  };
  const show = (e) => { if (headsOnly()) showTip(e.clientX, e.clientY, tipRows()); };
  chip.addEventListener('pointerenter', show);
  chip.addEventListener('pointermove', show);
  chip.addEventListener('pointerleave', hideTip);
  chip.addEventListener('focus', () => { if (headsOnly()) { const r = chip.getBoundingClientRect(); showTip(r.left, r.top, tipRows()); } });
  chip.addEventListener('blur', hideTip);
  chip.addEventListener('click', hideTip);
  return chip;
}

// What a chip says after the name: since when they've been on, or "AFK" for someone away from their keyboard
// (p.afk: since when), whose chip is also greyer: the name in chips, the head in Heads. Someone vanished in game (p.vanished),
// whom only this server's admins are sent, says that instead.
function markChip(chip, p) {
  chip.classList.toggle('vanished', !!p.vanished);
  const away = p.afk && afkShown() ? p.afk : 0;
  chip.classList.toggle('afk', !!away);
  if (away) chip.dataset.afk = away; else delete chip.dataset.afk;
  // shown as just the head, its shadow is in their team's (or group's) colour (style.css .chips.heads .chip.shade)
  const team = teamUse.names ? rosterOf(p.name)?.team : null;
  chip.classList.toggle('shade', !!team);
  if (team) chip.style.setProperty('--shade', teamVar(team)); else chip.style.removeProperty('--shade');
  const since = chip.querySelector('.since');
  since.textContent = p.vanished ? L('Vanished') : away ? L('AFK') : L('since {time}', { time: fmt(p.start_ts, { hour: 'numeric', minute: '2-digit' }) });
  // on a network, which of its servers they're on
  const where = bkTag(p.backend);
  chip.querySelector('.bk-tag')?.remove();
  if (where) since.before(where);
}

// The player disintegrates into the page in pixels, then the gap closes.
function removeChip(chip, bg) {
  chip.classList.add('leaving');
  const list = chip.parentNode;
  const muted = [cssVar('--ink-2'), cssVar('--muted'), cssVar('--axis')];
  pixelTiles({
    host: list, target: chip, mode: 'cover', color: cssVar(bg),
    tile: 3, pad: 2, duration: 700, sweep: 0.6,
    spark: { chance: 0.12, colors: muted, vx: [10, 50], vy: [-35, -5], life: [400, 800], size: [1, 2] },
    onDone: () => {
      chip.style.width = `${chip.offsetWidth}px`;
      chip.classList.add('collapsing');
      requestAnimationFrame(() => chip.classList.add('collapsed'));
      setTimeout(() => chip.remove(), 260);
    },
  });
}

// Keeps a row of chips in step with who's online; on live updates players pop in and pixel out.
// bg: the color behind the row, which leaving chips dissolve into. afkLast: AFK players go to the end of the row.
function syncChips(list, players, bg = '--surface', { afkLast = false } = {}) {
  const animate = live();
  const current = new Map([...list.querySelectorAll('.chip:not(.leaving)')].map((c) => [c.dataset.uuid, c]));
  const wanted = new Set(players.map((p) => p.uuid));

  for (const [uuid, chip] of current) {
    if (wanted.has(uuid)) continue;
    if (animate) removeChip(chip, bg);
    else chip.remove();
  }
  for (const p of players) {
    const existing = current.get(p.uuid);
    if (existing) {
      colorName(existing.querySelector('.chip-name'), p.uuid, p.name).textContent = shownName(p.name);
      markChip(existing, p);
      if (chipTitle(p)) existing.title = chipTitle(p);
      else existing.removeAttribute('title');
      continue;
    }
    const chip = makeChip(p);
    list.append(chip);
    if (animate) chip.classList.add('chip-enter');
  }
  if (afkLast) moveAfkLast(list, animate ? [...current.values()] : []);
}

// Puts the AFK chips after everyone else's, each group staying in the order it was in. glide: the chips that slide
// from where they were.
function moveAfkLast(list, glide) {
  const chips = [...list.querySelectorAll('.chip:not(.leaving)')];
  const away = chips.filter((c) => c.classList.contains('afk'));
  if (chips.slice(chips.length - away.length).every((c) => c.classList.contains('afk'))) return;
  const was = glide.filter((c) => chips.includes(c)).map((c) => [c, c.getBoundingClientRect()]);
  list.append(...away);
  for (const [chip, from] of was) {
    const to = chip.getBoundingClientRect();
    const dx = from.left - to.left, dy = from.top - to.top;
    if (Math.abs(dx) + Math.abs(dy) < 1) continue;
    chip.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: ROW_MOVE_MS, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
  }
}

// The chips of who's online now. As just heads, a network showing all its servers has a row of them for each server with anyone on,
// in the network's order, headed by its name: a tag beside every head would be mostly tags.
function syncOnlineList(players, opts) {
  const flat = $('#online-list'), box = $('#online-rows');
  if (!(headsOn() && BK.list.length > 1 && BK.on == null)) {
    box.replaceChildren();
    syncChips(flat, players, '--surface', opts);
    return;
  }
  flat.replaceChildren();
  const rows = new Map([...box.children].map((r) => [r.dataset.bk, r]));
  // (someone on a server the pages don't list is in a last row of their own)
  for (const b of [...BK.list, { id: '?', name: L('Other'), color: 'var(--muted)' }]) {
    const here = players.filter((p) => (bkOf(p.backend)?.id ?? '?') === b.id);
    let row = rows.get(b.id);
    if (!row && !here.length) continue;
    if (!row) {
      row = el('div', { class: 'head-row', role: 'group', 'aria-label': b.name, 'data-bk': b.id },
        el('span', { class: 'bk-tag', style: `--bk:${b.color}`, title: b.name, 'aria-hidden': 'true' }, el('span', { text: b.name })), el('div', { class: 'chips heads' }));
    }
    box.append(row);
    const list = row.lastElementChild;
    syncChips(list, here, '--surface', opts);
    // the last one there left: the row goes once their head has
    const drop = () => { if (!list.querySelector('.chip:not(.leaving)')) row.remove(); };
    if (!here.length) { if (list.querySelector('.leaving')) setTimeout(drop, 1000); else drop(); }
  }
}

// Who's online as name chips or just heads: each viewer's own pick (Heads, kept in this browser for every
// server), else heads on a phone, where names take up most of the screen, and elsewhere what the server's admins chose
// (Admin → Layout & UI → Right now → Names).
const HEADS_KEY = 'mcs-heads';
const phoneWidth = matchMedia('(max-width: 700px)');
function headsOn() {
  let v = null;
  try { v = localStorage.getItem(HEADS_KEY); } catch { /* private browsing */ }
  return v === '1' || (v !== '0' && (phoneWidth.matches || !!$('[data-sec="now"]')?.dataset.hide?.split(' ').includes('names')));
}
function applyHeads() {
  const on = headsOn();
  $('#online-list').classList.toggle('heads', on);
  $('#heads-pick').checked = on;
  syncLeaderboardFade($('#online-scroll'));
}
$('#heads-pick').addEventListener('change', (e) => {
  try { localStorage.setItem(HEADS_KEY, e.target.checked ? '1' : '0'); } catch { /* just this page, then */ }
  if (state.status) renderOnlineChips(); else applyHeads();
});
phoneWidth.addEventListener('change', () => { if (state.status) renderOnlineChips(); else applyHeads(); });
$('#online-scroll').addEventListener('scroll', (e) => syncLeaderboardFade(e.currentTarget), { passive: true });

function renderOnlineChips() {
  const now = onlineNow();
  const list = archived() ? [] : [...now.online, ...now.vanished];
  const afk = state.status?.afk; // (last: whether AFK players go at the end, Admin → Server)
  $('#now-online').hidden = !list.length;
  // (with AFK left out of this section in Admin → Layout & UI, everyone's chip is the same)
  syncOnlineList(afkIn('now') ? list : list.map(({ afk: _, ...p }) => p), { afkLast: afk?.last !== false });
  applyHeads();
  const warn = $('#sample-warning');
  const st = state.status;
  const last = st.last;
  // The mod sends who's online every 20 seconds (and keeps LAST_UPLOAD_AT within a minute), so a server that's up
  // with no live list and nothing from the mod for 3 minutes hasn't got it connected: without it, playtime counts
  // only the names a server ping happens to list.
  const modQuiet = st.mod_ago == null || st.mod_ago > 180;
  if (!archived() && !now.live && last && last.up && modQuiet) {
    warn.replaceChildren(
      `${L('The mcstats.live mod isn’t connected, so playtime and who’s online may be incomplete.')} `,
      el('a', { href: '/mod', text: L('Install it on the server') }), '.'
    );
    warn.hidden = false;
  } else {
    warn.hidden = true;
  }
}

/* ---------- home ---------- */

function renderTiles() {
  const st = state.status;
  if (archived()) return renderArchiveTiles();
  const { last, live: isLive } = onlineNow();
  const fresh = last && nowSec() - last.ts <= 300;
  const animate = live();
  setCounter($('#t-online'), fresh ? (last.up ? String(last.online) : L('Offline')) : '–', fresh && last.up ? last.online : null, animate);
  // "of 30 slots", and how many of them are AFK when someone is
  const counted = afkIn('now') && !$('#view-home [data-sec="now"]')?.dataset.hide?.split(' ').includes('afkcount');
  const away = fresh && last.up && counted ? Math.min(last.online, last.afk || 0) : 0;
  $('#t-online-sub').replaceChildren(...(!fresh ? [last ? L('no live data since {time}', { time: ago(last.ts) }) : L('no recent data')] : !last.up ? [] : [
    last.max ? L('of {n} slots', { n: num(last.max) }) : '',
    ...(away ? [last.max ? ' · ' : '', el('span', { class: 'afk-word', text: L('{n} AFK', { n: num(away) }) })] : []),
  ]));
  // on a network with all its servers shown: how many are on each
  if (fresh && last.up && BK.list.length > 1 && BK.on == null) {
    const on = new Map();
    for (const p of onlineNow().online) on.set(p.backend ?? '', (on.get(p.backend ?? '') || 0) + 1);
    const parts = BK.list.filter((b) => on.get(b.id)).map((b) => el('span', { class: 'bk-tag', style: `--bk:${b.color}`, text: `${b.name} ${num(on.get(b.id))}` }));
    if (parts.length) $('#t-online-sub').append(el('div', { class: 'bk-count' }, ...parts));
  }

  const today = todayStr();
  // the played tile's shorter periods, added up from the page's hours (it keeps HOURLY_DAYS of them)
  const mode = playedMode();
  const since = mode === 'all' ? null : nowSec() - PERIOD_DAYS[mode] * 86400;
  let peak = 0, periodMinutes = 0;
  for (const [ts, , , sum, pk] of state.hourly) {
    if (hourInfo(ts).date === today) peak = Math.max(peak, pk);
    if (since != null && ts >= since) periodMinutes += sum;
  }
  if (isLive && last.up) peak = Math.max(peak, last.online); // someone just joined: today's peak can't be less
  setCounter($('#t-peak'), String(peak), peak, animate);
  // everyone's time added up: the whole season (from /api/status), or the last 30 days, 7 days or 24 hours, as the
  // tile's menu says
  const minutes = since == null ? st.played_minutes ?? 0 : periodMinutes;
  $('#t-week-label').textContent = L('Total played');
  setCounter($('#t-week'), fmtHours(minutes / 60), minutes, animate);
  // players seen: the whole season (the default), or the last 30 days, 7 days or 24 hours, as the tile's menu says
  // (no menu, only the season's count, when the Worker sends no periods: right after a deploy, from the cache)
  const recent = st.players_recent;
  const seen = recent && seenMode() !== 'all' ? recent[seenMode()] ?? st.players_total : st.players_total;
  setCounter($('#t-players'), num(seen), seen, animate);
  // a server that was running before it was linked (Admin → Server → Before the data) counts players from when
  // mcstats started recording, not from the season's start: say so
  const whole = MCS.data_note !== false && state.dataStart
    ? L('since {time}', { time: fmt(state.dataStart, { month: 'short', day: 'numeric', ...(fmt(state.dataStart, { year: 'numeric' }) !== fmt(nowSec(), { year: 'numeric' }) && { year: 'numeric' }) }) })
    : L('this season');
  $('#t-players-mode').options[0].textContent = whole;
  $('#t-players-mode').hidden = !recent;
  $('#t-players-note').hidden = !!recent;
  $('#t-players-note').textContent = whole;
}

// The periods the Total played and Players seen tiles offer besides the whole season, in days. A finished season has
// no menus, only its totals.
const PERIOD_DAYS = { '30d': 30, '7d': 7, '1d': 1 };
const PERIODS = ['all', ...Object.keys(PERIOD_DAYS)];
const periodOf = (sel) => (PERIODS.includes(sel?.value) ? sel.value : 'all');

// The played tile's period: 'all' (the default), '30d', '7d' or '1d', remembered in the browser.
const playedMode = () => periodOf($('#t-week-mode'));
{
  const sel = $('#t-week-mode');
  if (CURRENT_SEASON > 1) sel.options[0].textContent = L('this season'); // each season is counted on its own
  const kept = recall('playedMode');
  sel.value = PERIODS.includes(kept) ? kept : 'all';
  sel.addEventListener('change', () => {
    remember('playedMode', sel.value);
    if (state.status) renderTiles();
  });
}

// The players-seen tile's period, the same choices, remembered on its own.
const seenMode = () => periodOf($('#t-players-mode'));
{
  const sel = $('#t-players-mode');
  const kept = recall('seenMode');
  sel.value = PERIODS.includes(kept) ? kept : 'all';
  sel.addEventListener('change', () => {
    remember('seenMode', sel.value);
    if (state.status) renderTiles();
  });
}

// A finished season: how long it ran, its busiest moment and its total.
function renderArchiveTiles() {
  const st = state.status;
  const days = state.dataStart ? daysCovered(state.dataStart) : 0;
  $('#t-online-label').textContent = L('Season length');
  setCounter($('#t-online'), Ln(days, '{n} day', '{n} days'), null, false);
  $('#t-online-sub').textContent = seasonSpan();
  $('#t-peak-label').textContent = L('Peak');
  setCounter($('#t-peak'), String(st.peak_ever), st.peak_ever, false);
  let minutes = 0;
  for (const [, , , sum] of state.hourly) minutes += sum;
  $('#t-week-label').textContent = L('Total played');
  setCounter($('#t-week'), fmtHours(minutes / 60), minutes, false);
  $('#t-week-sub').textContent = L('player-hours, whole season');
  setCounter($('#t-players'), num(st.players_total), st.players_total, false);
  // a season that's over has only its total: no menu
  $('#t-players-mode').hidden = true;
  $('#t-players-note').hidden = false;
  $('#t-players-note').textContent = L('this season');
}

// What Daily activity's bars are split by: one thing at a time, so a bar never has two shades of every color. By server on a
// network, by team where there are teams, or active and AFK time ('all': the accent and a paler one; plain bars where AFK
// time isn't known). The first of them this page has is where it starts; the viewer's own pick is kept for next time.
let dailySplit = recall('dailySplit');
const dailyModes = () => [...(netServers.length ? ['servers'] : []), ...(teamViews() ? ['teams'] : []), 'all'];
const dailyMode = () => (dailyModes().includes(dailySplit) ? dailySplit : dailyModes()[0]);
function syncDailySplit() {
  const t = $('#daily-split');
  const modes = dailyModes(), mode = dailyMode(), afk = afkIn('daily');
  t.hidden = modes.length < 2;
  for (const b of t.children) {
    b.hidden = !modes.includes(b.dataset.v);
    b.setAttribute('aria-pressed', String(b.dataset.v === mode));
    if (b.dataset.v !== 'all') continue;
    b.textContent = afk ? L('Active vs AFK') : L('All');
    b.title = afk ? L('Everyone together, active and AFK time in two shades') : L('Everyone together');
  }
}
// The key to the bars, whichever way they're split: only the colors that are in them. keys: [[name, color, class]]
function dailyLegend(keys) {
  const box = $('#daily-legend');
  box.replaceChildren(...keys.map(([name, color, cls]) => el('span', {}, el('span', { class: `key key-sq${cls ? ` ${cls}` : ''}`, style: color ? `background:${color}` : null }), name)));
  box.hidden = !keys.length;
  $('#daily-row').hidden = !keys.length && $('#daily-split').hidden;
}
$('#daily-split').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.v === dailyMode()) return;
  dailySplit = b.dataset.v;
  remember('dailySplit', dailySplit);
  renderServerDaily().catch((err) => showError(err.message));
});

async function renderServerDaily(animate = false, slide = 0) {
  const w = dailyCtl.get();
  const r = resolveWindow(w);
  dailyCtl.sync();
  $('#daily-label').textContent = `${L('player-hours per day')} · ${windowLabel(w, r, DAILY_PRESETS)}`;
  const rows = await getHourlyRange(r.from, r.to);
  if (dailyCtl.get() !== w) return; // another range was picked meanwhile
  const index = new Map(r.buckets.map((b, i) => [b.date, i]));
  const vals = r.buckets.map(() => 0);
  const peaks = r.buckets.map(() => 0);
  // AFK (src/stats/afk.js): how much of each day's time was spent away from the keyboard
  const afkOk = afkIn('daily');
  syncDailySplit();
  const mode = dailyMode();
  const away = r.buckets.map(() => 0);
  for (const [ts, , , sum, pk, afk] of rows) {
    const i = index.get(hourInfo(ts).date);
    if (i === undefined) continue;
    vals[i] += sum / 60;
    peaks[i] = Math.max(peaks[i], pk);
    if (afkOk) away[i] += (afk || 0) / 60;
  }
  // (one server of a network's own hours say nothing of AFK time: it's worked out from who was on it)
  if (afkOk && BK.on != null) (await awayShares(r.buckets).catch(() => null))?.forEach((part, i) => { away[i] = vals[i] * part; });
  const byServer = mode === 'servers';
  const hours = await (byServer ? serverHoursPerBucket(r.buckets) : mode === 'teams' ? teamHoursPerBucket(r.buckets) : Promise.resolve(null)).catch(() => null);
  if (dailyCtl.get() !== w || dailyMode() !== mode) return;
  const shown = !hours ? [] : byServer ? netServers : activityTeams();
  const cls = (t) => (byServer ? t.id : `team-${t.id}`);
  // each team's share of the bar. The bar's height is the server's player count, which can run a little past
  // the time of the players it names (it doesn't always list everyone), so the teams fill it in proportion.
  // A team with no time to speak of that day (what would read as 0.0 hours) isn't in the bar or its tooltip at all.
  const on = (i) => shown.filter((t) => hours[t.id][i] >= 0.05);
  const split = hours ? r.buckets.map((b, i) => {
    const whole = on(i).reduce((n, t) => n + hours[t.id][i], 0);
    if (!whole) return null; // nobody in any of them: a plain bar
    return on(i).map((t) => [cls(t), hours[t.id][i] / whole]);
  }) : mode === 'all' && afkOk ? r.buckets.map((b, i) => {
    const part = vals[i] > 0 ? Math.min(1, away[i] / vals[i]) : 0;
    return part > 0 ? [['', 1 - part], ['afk', part]] : null;
  }) : null;
  const nameOf = (t) => (byServer ? t.short : t.name), colorOf = (t) => (byServer ? t.color : teamVar(t.id));
  const teamRow = (t, i) => ({ value: fmtHours(hours[t.id][i]), label: nameOf(t), color: colorOf(t) });
  // (a day with time but nobody in any of them, like the days before a server became a network, is a plain bar)
  dailyLegend(hours ? [...shown.filter((t) => r.buckets.some((b, i) => vals[i] && on(i).includes(t))).map((t) => [nameOf(t), colorOf(t)]),
    ...(split.some((s, i) => !s && vals[i] >= 0.05) ? [[L('Other')]] : [])]
    : mode === 'all' && afkOk ? [[L('Active')], [L('AFK'), null, 'key-afk']] : []);
  // under a day's total, in the tooltip's greyer text: how much of it was active and how much AFK (a day with none says neither)
  const parts = (i) => (afkOk && away[i] >= 0.05 ? [
    { label: L('{n} active', { n: fmtPart(Math.max(0, vals[i] - away[i])) }) },
    { label: L('{n} AFK', { n: fmtPart(Math.min(vals[i], away[i])) }) },
  ] : []);
  renderBars($('#heatmap'), {
    buckets: r.buckets, vals, windowKey: windowKey(w), labels: 'day', split,
    fmtTick: (v) => `${v}h`, dataStart: chartStart(),
    describe: (i) => [
      // (to one decimal over its two parts, so they add up to it)
      { value: vals[i] ? L('{n} player-hours', { n: parts(i).length ? fmtPart(vals[i]) : fmtHours(vals[i]) }) : L('No activity') },
      ...(vals[i] && hours ? on(i).map((t) => teamRow(t, i)) : []),
      ...(vals[i] ? parts(i) : []),
      { label: `${fmtDay(r.buckets[i].date)}${peaks[i] ? ` · ${L('peak {n} online', { n: num(peaks[i]) })}` : ''}` },
    ],
  }, { animate, slide });
}

// Hours each team played in every bucket ({ start, end }, in order), from everyone's sessions.
// { team id: [hours] } for the teams the Activity page shows (a team grouped with another counts in
// that one's); null when there are none.
async function teamHoursPerBucket(buckets) {
  if (!teamViews() || !buckets.length) return null;
  const from = buckets[0].start, to = buckets[buckets.length - 1].end;
  // (kept between redraws, and as the chart is scrolled along; see timeCache)
  await dailySessions.ensure(from, to);
  const out = Object.fromEntries(activityTeams().map((t) => [t.id, buckets.map(() => 0)]));
  const stop = Math.min(to, nowSec());
  for (const [, name, a0, b0] of dailySessions.rows(from, to)) {
    // (cut where the player changed teams, if that change only counted from then on)
    for (const [id, a, b] of teamSpans(name, Math.max(from, a0), Math.min(stop, b0 + POLL))) {
      const team = out[activityTeam(id)];
      if (!team) continue;
      addHours(team, buckets, a, b);
    }
  }
  return out;
}
// Adds the stretch a..b to each bucket's hours, as much of it as is in that bucket.
function addHours(hours, buckets, a, b) {
  for (let i = 0; i < buckets.length && buckets[i].start < b; i++) {
    const over = Math.min(b, buckets[i].end) - Math.max(a, buckets[i].start);
    if (over > 0) hours[i] += over / 3600;
  }
}
// The same for a network's servers (netServers), from everyone's time on each: { id: [hours] }.
async function serverHoursPerBucket(buckets) {
  if (!buckets.length) return null;
  const from = buckets[0].start, to = buckets[buckets.length - 1].end;
  await netStints.ensure(from, to);
  const stop = Math.min(to, nowSec());
  const serverOf = new Map(netServers.map((s) => [s.backend, s.id]));
  const out = Object.fromEntries(netServers.map((s) => [s.id, buckets.map(() => 0)]));
  for (const [, , a, b, backend] of netStints.rows(from, to)) {
    const id = serverOf.get(backend);
    if (id) addHours(out[id], buckets, Math.max(from, a), Math.min(stop, b + POLL));
  }
  return out;
}
// How much of everyone's time in each bucket was AFK, 0 to 1, from who was on and who was AFK.
async function awayShares(buckets) {
  if (!buckets.length) return null;
  const from = buckets[0].start, to = buckets[buckets.length - 1].end;
  await Promise.all([dailySessions.ensure(from, to), dailyAfk.ensure(from, to)]);
  const stop = Math.min(to, nowSec());
  const sessions = dailySessions.rows(from, to).map(([, name, a, b]) => [name, Math.max(from, a), Math.min(stop, b + POLL)]);
  const add = (list) => {
    const out = buckets.map(() => 0);
    for (const [, a, b] of list) addHours(out, buckets, a, b);
    return out;
  };
  const whole = add(sessions), active = add(withoutAfk(sessions, dailyAfk.rows(from, to).map(([, name, a, b]) => [name, a, b + POLL])));
  return whole.map((h, i) => (h > 0 ? Math.max(0, 1 - active[i] / h) : 0));
}

// Busiest times for everyone, one team, or the teams blended (their colors mixed by their share).
let heatTeam = recall('heatTeam') || 'all';
let heatToken = 0;
const heatModes = () => {
  const shown = activityTeams();
  return ['all', ...shown.map((t) => t.id), ...(shown.length > 1 ? ['mix'] : [])];
};

// How the switch shows the teams is Admin → Layout & UI's (the section's data-view, LAYOUT_VIEWS): a button for each,
// only All and Mix, All and Mix with the teams in one menu between them, or no switch (everyone together).
function syncHeatToggle() {
  const t = $('#heat-team');
  const shown = activityTeams();
  const view = $('[data-sec="busiest"]')?.dataset.view || 'each';
  t.hidden = !teamViews() || view === 'all';
  const ok = view === 'mix' ? ['all', 'mix'] : heatModes();
  if (t.hidden || !heatModes().includes(heatTeam) || !ok.includes(heatTeam)) heatTeam = 'all';
  const button = (v, text, title) => el('button', { type: 'button', 'data-v': v, title, text, 'aria-pressed': String(v === heatTeam) });
  const mix = shown.length > 1 ? [button('mix', L('Mix'), groupWords() ? L('The groups, blended by their share') : L('The teams, blended by their share'))] : [];
  if (view === 'mix') return t.replaceChildren(button('all', L('All'), L('Everyone')), ...mix);
  if (view === 'pick') {
    // the teams in one menu: it names the one shown, or (on All or Mix) says what it's for
    const on = shown.some((x) => x.id === heatTeam);
    const menu = el('select', { class: `heat-pick${on ? ' on' : ''}`, 'aria-label': groupWords() ? L('Which group') : L('Which team') },
      ...(on ? [] : [el('option', { value: '', text: groupWords() ? L('Group') : L('Team') })]),
      ...shown.map((x) => el('option', { value: x.id, text: x.short, title: L('{team} only', { team: x.name }) })));
    menu.value = on ? heatTeam : '';
    return t.replaceChildren(button('all', L('All'), L('Everyone')), menu, ...mix);
  }
  t.replaceChildren(button('all', L('All'), L('Everyone')), ...shown.map((x) => button(x.id, x.short, L('{team} only', { team: x.name }))), ...mix);
}

// Seconds each team spent online in every weekday-hour of [from, to), from everyone's sessions.
async function teamSeconds(from, to) {
  const r = await memoApi(`/api/sessions?from=${from}&to=${to}`);
  const secs = Object.fromEntries(activityTeams().map((t) => [t.id, emptyWeek()]));
  for (const [, name, a0, b0] of r.rows) {
    for (const [id, a, b] of teamSpans(name, Math.max(from, a0), Math.min(to, b0 + r.poll_seconds))) {
      const team = secs[activityTeam(id)];
      if (!team) continue;
      for (let t = a; t < b;) {
        const end = Math.min(b, Math.floor(t / 3600) * 3600 + 3600);
        const { dow, hour } = hourInfo(t);
        team[dow][hour] += end - t;
        t = end;
      }
    }
  }
  return secs;
}
const emptyWeek = () => Array.from({ length: 7 }, () => Array(24).fill(0));
const fmtAvg = (v) => v.toFixed(v < 10 ? 1 : 0);

// Busiest times, folded into one day: average players online in each hour, over the same days as the grid above
// it, and always everyone (the team switch is for the grid). Bars like the player card's "usual activity".
function renderBusyHours(sum, cnt, span) {
  const root = $('#busy-hours');
  if (!root) return;
  const avg = Array.from({ length: 24 }, (_, h) => {
    let s = 0, c = 0;
    for (let d = 0; d < 7; d++) { s += sum[d][h]; c += cnt[d][h]; }
    return c ? s / c : 0;
  });
  const nowHour = hourInfo(nowSec()).hour;
  const peak = Math.max(...avg);
  // hourBars counts in minutes and greys out bars under half of one, so players are scaled up 60 times
  const bars = avg.map((v, h) => ({
    v: v * 60, now: !archived() && h === nowHour,
    tip: [{ value: Ln(v, '{n} player', '{n} players', { n: num(Number(fmtAvg(v))) }), label: L('avg') },
      { label: `${hourName(h)}–${hourName((h + 1) % 24)} · ${span}` }],
  }));
  $('#busy-hours-sub').textContent = peak > 0 ? L('busiest around {hour}', { hour: hourName(avg.indexOf(peak)) }) : '';
  root.replaceChildren(hourBars(bars, [0, 6, 12, 18].map((h) => [h / 24, hourName(h, true)]), L('Average players online by hour of day'), Math.max(peak * 60, 1), 58));
}

async function renderServerWeekGrid() {
  const token = ++heatToken;
  syncHeatToggle();
  const mode = roster.size ? heatTeam : 'all';
  const root = $('#weekgrid');
  // Hours are whole so the sessions request stays the same (and cached) until the next hour.
  const now = nowSec();
  const to = mode === 'all' ? Infinity : Math.floor(now / 3600) * 3600;
  let since = archived() ? 0 : now - 90 * 86400;
  if (mode !== 'all') since = Math.floor(Math.max(since, (archived() ? now : to) - 119 * 86400, state.dataStart || 0) / 3600) * 3600;
  const sum = emptyWeek();
  const cnt = emptyWeek();
  for (const [ts, samples, , s] of state.hourly) {
    if (ts < since || ts >= to) continue;
    const { dow, hour } = hourInfo(ts);
    sum[dow][hour] += s;
    cnt[dow][hour] += samples;
  }
  const per = (g) => g.map((row, d) => row.map((v, h) => (cnt[d][h] ? v / cnt[d][h] : 0)));
  const span = archived() ? L('whole season') : L('last 90 days');
  renderBusyHours(sum, cnt, span);
  root.className = mode !== 'all' && mode !== 'mix' ? `heat-${mode}` : '';

  if (mode === 'all') {
    renderWeekGrid(root, per(sum), (v, label) => [
      { value: Ln(v, '{n} player', '{n} players', { n: num(Number(fmtAvg(v))) }), label: L('avg') },
      { label: `${label} · ${span}` },
    ], { animate: live() });
    return;
  }

  const secs = await teamSeconds(since, to);
  if (token !== heatToken) return; // the mode changed or a newer render started meanwhile
  // a player online for a whole hour shows up in every check of it, so seconds / POLL = their samples
  const shown = activityTeams();
  const grids = Object.fromEntries(shown.map((t) => [t.id, per(secs[t.id].map((row) => row.map((v) => v / POLL)))]));
  const tip = (rows, label) => [...rows, { label: `${label} · ${span}` }];
  const teamRow = (t, v) => ({ color: teamVar(t.id), value: `${fmtAvg(v)} ${t.short}`, label: L('avg') });

  if (mode !== 'mix') {
    const t = teamInfo(mode);
    renderWeekGrid(root, grids[mode], (v, label) => tip([teamRow(t, v)], label), { animate: live() });
    return;
  }

  // Blended: the hue is the teams' shares, the strength is how many are on in all (in five steps, like the others).
  const both = grids[shown[0].id].map((row, d) => row.map((_, h) => shown.reduce((n, t) => n + grids[t.id][d][h], 0)));
  const max = Math.max(0, ...both.flat());
  const STRENGTH = [0, 30, 55, 78, 100];
  // the teams' colors mixed by weight, one more team at a time
  const mixColor = (weights, strength) => {
    let color = null, total = 0;
    shown.forEach((t, k) => {
      if (!(weights[k] > 0)) return;
      total += weights[k];
      color = color ? `color-mix(in oklch, ${color} ${Math.round((1 - weights[k] / total) * 100)}%, ${teamVar(t.id)})` : teamVar(t.id);
    });
    return color ? `color-mix(in oklab, ${color} ${strength}%, var(--lv0))` : 'var(--lv0)';
  };
  const legend = el('div', { class: 'scale' });
  if (shown.length === 2) {
    legend.append(el('span', { class: 'lbl', text: shown[0].short }));
    for (const p of [1, 0.75, 0.5, 0.25, 0]) legend.append(el('span', { class: 'sw', style: `background:${mixColor([p, 1 - p], 100)}` }));
    legend.append(el('span', { class: 'lbl', text: shown[1].short }));
  } else {
    for (const t of shown) legend.append(el('span', { class: 'sw', style: `background:${teamVar(t.id)}` }), el('span', { class: 'lbl', text: t.short }));
  }
  renderWeekGrid(root, both, (v, label, d, h) => tip(shown.map((t) => teamRow(t, grids[t.id][d][h])), label), {
    animate: live(),
    legend,
    cellColor: (d, h) => {
      const v = both[d][h];
      if (v <= 0 || max <= 0) return 'var(--lv0)';
      return mixColor(shown.map((t) => grids[t.id][d][h]), STRENGTH[Math.min(4, Math.ceil((v / max) * 4))]);
    },
  });
}

// Centered moving average over `window` seconds, at the same timestamps as pts.
function rollingAverage(pts, window) {
  const half = window / 2;
  const out = [];
  let lo = 0, hi = 0, sum = 0;
  for (const p of pts) {
    while (hi < pts.length && pts[hi].t <= p.t + half) sum += pts[hi++].v;
    while (pts[lo].t < p.t - half) sum -= pts[lo++].v;
    out.push({ t: p.t, v: sum / (hi - lo) });
  }
  return out;
}

// Players online, or the average line, as everyone together, split into Red and Blue stacked, or on a network split
// by the server each player was on.
const TL_MODES = ['all', 'teams', 'share', 'servers', 'servershare'];
const tlByServer = (mode) => mode === 'servers' || mode === 'servershare';
let tlTeams = TL_MODES.includes(recall('tlTeams')) ? recall('tlTeams') : 'all';
// A network's servers as this chart and Daily activity stack them, shaped as teams are; none while the page shows only one of them. An underscore
// keeps their ids apart from any team's (TEAM_ID).
// (chatServers: the same for the Chat log's graph, whichever is picked)
const chatServers = isNetwork() ? BK.list.map((b, i) => ({ id: `server_${i}`, backend: b.id, short: b.name, color: b.color })) : [];
const netServers = BK.on == null ? chatServers : [];
if (chatServers.length) {
  document.head.append(el('style', { text: chatServers.map(({ id, color }) => `.line-${id}{fill:none;stroke:${color};stroke-width:1.25;stroke-linejoin:round;stroke-linecap:round}`
    + `.area-${id}{fill:${color};opacity:.3}.dbar.${id}{fill:${color}}`).join('\n') }));
}
// (beside each server's share, the teams' says whose it is)
if (netServers.length) $('#tl-team [data-v="share"]').textContent = groupWords() ? L('Group share') : L('Team share');
// the view on show: the one picked, or everyone together where this page can't split that way
const tlMode = () => ((tlByServer(tlTeams) ? netServers.length > 0 : teamViews()) ? tlTeams : 'all');
function syncTlTeamToggle() {
  const t = $('#tl-team');
  const mode = tlMode();
  t.hidden = !teamViews() && !netServers.length;
  for (const b of t.children) {
    b.hidden = tlByServer(b.dataset.v) ? !netServers.length : b.dataset.v !== 'all' && !teamViews();
    b.setAttribute('aria-pressed', String(b.dataset.v === mode));
  }
}
$('#tl-team').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.v === tlMode()) return;
  tlTeams = b.dataset.v;
  remember('tlTeams', tlTeams);
  syncTlTeamToggle();
  loadTimeline().catch((err) => showError(err.message));
});
// Hide AFK, under the chart's key: this viewer's pick, kept for next time. The scale changes apart from the lines, so
// a zoomed-in chart of fewer players isn't mistaken for the same one (see renderLineChart).
$('#tl-afk').addEventListener('change', (e) => {
  remember(AFK_PICKS.tl[0], e.target.checked ? '1' : '0');
  loadTimeline(0, { scaleApart: true }).catch((err) => showError(err.message));
});
rosterLoad.then(() => {
  syncTlTeamToggle();
  if (teamViews() && tlTeams !== 'all' && !$('#view-home').hidden) loadTimeline().catch(() => {});
});

// How many of each team were on at each point (minute data), or on average through the hour starting
// at each point (hourly data), from everyone's sessions ([name, start, end]). With groups (netServers), how many
// of each of those instead, from time on each ([name, start, end, group's id]).
function teamCounts(pts, sessions, minuteData, groups = null) {
  const out = Object.fromEntries((groups || activityTeams()).map((t) => [t.id, pts.map(() => 0)]));
  if (!pts.length) return out;
  const firstAt = (t) => {
    let lo = 0, hi = pts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].t < t) lo = mid + 1; else hi = mid;
    }
    return lo;
  };
  const now = nowSec();
  for (const [name, a0, b0, group] of sessions) {
    for (const [id, a, b] of groups ? [[group, a0, b0]] : teamSpans(name, a0, b0)) { // their team at the time (or the one it's grouped with)
      const team = out[groups ? id : activityTeam(id)];
      if (!team) continue;
      if (minuteData) {
        for (let i = firstAt(a); i < pts.length && pts[i].t < b; i++) team[i] += 1;
      } else {
        for (let i = Math.max(0, firstAt(a - 3600 + 1)); i < pts.length && pts[i].t < b; i++) {
          const t = pts[i].t, end = Math.min(t + 3600, now);
          const over = Math.min(b, end) - Math.max(a, t);
          if (over > 0 && end > t) team[i] += over / (end - t);
        }
      }
    }
  }
  return out;
}

// The teams stacked in their order, the first at the bottom, each shaded down to the line below.
// first: where the first of them will sit among the chart's series. groups: netServers, to stack those instead.
function teamSeries(pts, counts, first, groups = null) {
  let sum = pts.map(() => 0);
  return (groups || activityTeams()).map((t, k) => {
    sum = sum.map((v, i) => v + counts[t.id][i]);
    const stacked = pts.map((p, i) => ({ t: p.t, v: sum[i] }));
    return { name: t.short, own: true, cls: t.id, color: groups ? t.color : teamVar(t.id), pts: stacked, raw: counts[t.id], ...(k ? { band: first + k - 1 } : { area: true }) };
  });
}

// Each team's share of all of them at each point, as percentages stacked to 100% (no point where
// none is on): a line between each two, shaded in the team's color on its side. The top team comes
// first, so the lines are drawn over the shading. groups: netServers, for each server's share instead.
function shareSeries(pts, counts, groups = null) {
  const shown = groups || activityTeams();
  const keep = [];
  pts.forEach((p, i) => {
    const whole = shown.reduce((n, t) => n + counts[t.id][i], 0);
    if (whole > 0.01) keep.push({ t: p.t, share: shown.map((t) => (counts[t.id][i] / whole) * 100) });
  });
  const n = shown.length;
  return shown.map((t, k) => {
    const top = k === n - 1;
    return {
      name: t.short, own: true, cls: top ? 'none' : 'share', areaCls: t.id, color: groups ? t.color : teamVar(t.id), noMarker: top,
      pts: keep.map((p) => ({ t: p.t, v: top ? 100 : p.share.slice(0, k + 1).reduce((a, b) => a + b, 0) })),
      raw: keep.map((p) => p.share[k]),
      ...(k ? { band: n - k } : { area: true }), // the series after it in the list is the team below it
    };
  }).reverse();
}

async function loadTimeline(slide = 0, { scaleApart = false } = {}) {
  const w = tlCtl.get();
  const r = resolveWindow(w);
  const { from, to } = r;
  tlCtl.sync();
  const c1 = 'var(--series-1)';
  const c2 = 'var(--series-2)';
  const c3 = 'var(--series-3)';
  const legend = $('#tl-legend');
  const key = (color, text) => el('span', {}, el('span', { class: 'key', style: `background:${color}` }), text);
  let opts;

  const minuteData = to - from <= 8 * 86400;
  // AFK (src/stats/afk.js): the chart can count only the players who aren't (Hide AFK under its key, each viewer's own
  // pick), and its tooltip lists the AFK ones apart either way
  const afkOk = afkIn('timeline');
  const hide = afkOk && hideAfk('tl');
  $('#tl-afk-pick').hidden = !afkOk;
  $('#tl-afk-pick').title = afkOk ? afkHint() : '';
  $('#tl-afk').checked = hide;
  const mode = tlMode();
  // a trend line (1-hour average) for ranges longer than 6h; past 8 days every point is its hour's average
  const trend = to - from > 6 * 3600 + 60;
  // split by team or by server, each one's figure is that average, which is said once, beside the range
  $('#tl-label').textContent = [windowLabel(w, r, TL_PRESETS), ...(trend && mode !== 'all' ? [L('1-hour average')] : [])].join(' · ');
  let servers = tlByServer(mode) ? netServers : null;
  await Promise.all([minuteData && tlSnaps.ensure(from, to), tlSessions.ensure(from, to), servers && netStints.ensure(from, to), afkOk && tlAfk.ensure(from, to)]);
  if (tlCtl.get() !== w || tlMode() !== mode) return; // another range or view was picked meanwhile
  // Whatever is already here past each edge is drawn too, out of sight, so scrolling the chart along
  // shows it at once (pinchZoom); lo..hi is that wider stretch.
  const pad = timelinePad(from, to);
  const local = !minuteData && state.hourly.length > 0 && from >= state.hourlyFrom; // the hours come from the page's own copy
  const got = [tlSessions.span(), ...(servers ? [netStints.span()] : []), ...(afkOk ? [tlAfk.span()] : []), minuteData ? tlSnaps.span() : local ? { from: state.hourlyFrom, to: Infinity } : { from, to }];
  const lo = Math.min(from, Math.max(from - pad, ...got.map((c) => c?.from ?? from)));
  const hi = Math.max(to, Math.min(to + pad, ...got.map((c) => c?.to ?? to)));
  const rows = minuteData ? tlSnaps.rows(lo, hi) : await getHourlyRange(local ? lo : from, local ? hi : to);
  if (tlCtl.get() !== w || tlMode() !== mode) return;
  const sessions = tlSessions.rows(lo, hi).map(([, name, a, b]) => [name, a, b + POLL]);
  // the same sessions with the AFK stretches cut out: when each player was really playing
  const away = afkOk ? tlAfk.rows(lo, hi).map(([, name, a, b]) => [name, a, b + POLL]) : [];
  const active = withoutAfk(sessions, away);
  // names online at t (minute data), or at any point in the hour starting at t (hourly data); on a server with AFK
  // time, the ones who were AFK then (for all of their part of the hour) are told apart
  const whoAt = (t) => {
    const end = minuteData ? t + 1 : t + 3600;
    const at = (list) => new Set(list.filter(([, a, b]) => a < end && b > t).map(([name]) => name));
    const all = [...at(sessions)];
    if (!away.length) return all;
    const playing = at(active);
    return { on: all.filter((n) => playing.has(n)), afk: all.filter((n) => !playing.has(n)) };
  };

  // (a server nobody has been on this season isn't in the key, nor stacked)
  if (servers) {
    const on = new Set([...netUsed, ...netStints.rows(from, to).map((r) => r[4])]);
    servers = servers.filter((s) => on.has(s.backend));
  }
  const shownTeams = servers || activityTeams();
  const share = mode === 'share' || mode === 'servershare';
  const teams = mode === 'teams' || mode === 'servers'; // stacked, by team or by server
  const colorOf = (t) => (servers ? t.color : teamVar(t.id));
  // what's counted for each: by server, everyone's time on each one (AFK time cut out of it the same way)
  const serverOf = new Map((servers || []).map((s) => [s.backend, s.id]));
  const stints = servers ? netStints.rows(lo, hi).map(([, name, a, b, backend]) => [name, a, b + POLL, serverOf.get(backend)]) : null;
  const counted = stints ? (hide ? withoutAfk(stints, away) : stints) : hide ? active : sessions;
  const cm = 'var(--muted)';
  const band = (color, text) => el('span', {}, el('span', { class: 'key key-band', style: `background:${color}` }), text);
  if (minuteData) {
    const pts = rows.map(([t, up, v, afk]) => ({ t, v: hide ? Math.max(0, v - (afk || 0)) : v, down: !up }));
    const word = hide ? 'active' : 'online';
    const series = [teams
      ? { name: word, cls: 'muted', color: cm, pts }
      : { name: word, cls: '1', color: c1, area: true, pts }];
    if (teams || share) {
      const counts = teamCounts(pts, counted, true, servers);
      if (trend) {
        const avg = (vs) => rollingAverage(pts.map((p, i) => ({ t: p.t, v: vs[i] })), 3600).map((p) => p.v);
        for (const id of Object.keys(counts)) counts[id] = avg(counts[id]);
      }
      if (share) series.splice(0, 1, ...shareSeries(pts, counts, servers));
      else series.push(...teamSeries(pts, counts, 1, servers));
    } else if (trend) series.push({ name: 'avg (1 hour)', cls: '2', color: c2, pts: rollingAverage(pts, 3600) });
    opts = {
      from, to, step: POLL, series, whoAt,
      fmtValue: (v) => (Number.isInteger(v) ? Ln(v, '{n} player', '{n} players') : num(Number(v.toFixed(1)))),
      fmtOwn: (v) => num(Number(v.toFixed(1))), // (a team's or server's: just the number, before its name)
      fmtTime: (t) => fmt(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    };
    const players = hide ? L('Active players') : L('Players online');
    // (with Hide AFK under it, the key is there even for a single line, to say which of the two it is)
    legend.replaceChildren(...(!pts.length ? []
      : share ? shownTeams.map((t) => band(colorOf(t), t.short))
      : teams ? [key(cm, players), ...shownTeams.map((t) => band(colorOf(t), t.short))]
        : trend ? [key(c1, players), key(c2, hide ? L('Average active (1 hour)') : L('Average online (1 hour)'))]
          : afkOk ? [key(c1, players)] : []));
  } else {
    // (hidden AFK: the hour's player-minutes less its AFK ones, and the most who were on and not AFK at once)
    const avgPts = rows.map(([t, n, , s, , afk]) => ({ t, v: n ? Math.max(0, s - (hide ? afk || 0 : 0)) / n : 0 }));
    const peak = { name: 'peak', cls: '3', color: c3, pts: rows.map(([t, , , , pk, , activePk]) => ({ t, v: hide ? activePk ?? pk : pk })) };
    const teamAt = () => teamCounts(avgPts, counted, false, servers);
    opts = {
      from, to, step: 3600,
      series: share ? shareSeries(avgPts, teamAt(), servers)
        : teams
        ? [{ name: 'average', cls: 'muted', color: cm, pts: avgPts }, ...teamSeries(avgPts, teamAt(), 1, servers), peak]
        : [{ name: 'average', cls: '1', color: c1, area: true, pts: avgPts }, peak],
      whoAt,
      fmtValue: (v) => (Number.isInteger(v) ? num(v) : num(Number(v.toFixed(1)))),
      fmtTime: (t) => `${fmt(t, { weekday: 'short', month: 'short', day: 'numeric' })}, ${hourName(hourInfo(t).hour)}`,
    };
    legend.replaceChildren(...(share
      ? shownTeams.map((t) => band(colorOf(t), t.short))
      : teams
      ? [key(cm, hide ? L('Average active') : L('Average online')), ...shownTeams.map((t) => band(colorOf(t), t.short)), key(c3, hide ? L('Peak active') : L('Peak online'))]
      : [key(c1, hide ? L('Average active') : L('Average online')), key(c3, hide ? L('Peak active') : L('Peak online'))]));
  }
  opts.key = `${windowKey(w)}|${mode}${servers ? `|${servers.map((s) => s.id).join()}` : ''}`;
  opts.dataStart = chartStart();
  if (share) {
    opts.yScale = () => ({ ymax: 100, ystep: 25 });
    opts.fmtTick = (v) => `${v}%`;
    opts.fmtValue = opts.fmtOwn = (v) => `${Math.round(v)}%`;
  } else {
    opts.yScale = onlineScale;
  }
  renderLineChart($('#timeline'), opts, { animate: live() || (scaleApart && !reducedMotion()), slide, scaleApart });
  if ($('#timeline').matches(':hover')) preloadTimeline(); // being read or scrolled: have the next stretch ready
}

const lbRowsBySize = new Map(); // range size -> most rows seen
const ROW_MOVE_MS = 380;

function reserveRows(root, n) {
  const row = root.querySelector('tbody tr');
  const head = root.querySelector('thead');
  const rowH = row ? row.getBoundingClientRect().height : 39;
  const headH = head ? head.getBoundingClientRect().height : 24;
  root.style.minHeight = `${Math.ceil(Math.min(headH + n * rowH, lbCap(root, headH, rowH)))}px`;
}

// How tall the leaderboard's rows may be before it scrolls in place. Beside the Busiest times card (the usual
// layout) it ends where that card's last chart ends, so the two cards finish level; anywhere else (stacked on a
// phone, or moved in Admin → Layout & UI) it shows about fifteen and a half rows. Either way the part row at the
// bottom fades into the card and a thin scroll bar says there are more; the fade goes once the end is reached.
const LB_SHOWN = 15.6;
function lbCap(root, headH, rowH) {
  const card = root.closest('.card');
  const busy = document.querySelector('.card[data-sec="busiest"]');
  if (card && busy?.offsetParent && busy.lastElementChild) {
    const a = card.getBoundingClientRect(), b = busy.getBoundingClientRect();
    const beside = Math.abs(a.top - b.top) < 4 && (b.left >= a.right - 1 || b.right <= a.left + 1);
    if (beside) {
      const pad = (x) => parseFloat(getComputedStyle(x).paddingBottom) || 0;
      // where Busiest times' own content ends (not its stretched height, which follows this card's)
      const cap = busy.lastElementChild.getBoundingClientRect().bottom + pad(busy) - pad(card) - root.getBoundingClientRect().top;
      if (cap >= headH + 6 * rowH) return cap;
    }
  }
  return headH + LB_SHOWN * rowH;
}
function fitLeaderboard(root, n) {
  const row = root.querySelector('tbody tr');
  const head = root.querySelector('thead');
  let cap = 0;
  if (row && head) {
    const rowH = row.getBoundingClientRect().height, headH = head.getBoundingClientRect().height;
    cap = lbCap(root, headH, rowH);
    if (headH + n * rowH <= cap + 1) cap = 0;
  }
  root.classList.toggle('lb-scroll', !!cap);
  root.style.maxHeight = cap ? `${Math.floor(cap)}px` : '';
  if (!root.dataset.fadeWatch) {
    root.dataset.fadeWatch = '1';
    root.addEventListener('scroll', () => { growLeaderboard(root); syncLeaderboardFade(root); }, { passive: true });
    // refitted when the window changes size or Busiest times redraws to a new height
    let t = null;
    const refit = () => { clearTimeout(t); t = setTimeout(() => root.isConnected && lb.rows.length && fitLeaderboard(root, lb.found.length), 100); };
    addEventListener('resize', refit);
    const busy = document.querySelector('.card[data-sec="busiest"]');
    if (busy && window.ResizeObserver) new ResizeObserver(refit).observe(busy.lastElementChild || busy);
  }
  syncLeaderboardFade(root);
}
// What the leaderboard is showing. A big server's All time has thousands of players, and making a row for each of them
// at once stops the page for seconds, so only the first LB_BATCH are drawn and more are added as you scroll down.
const LB_BATCH = 100;
const lb = {
  key: null,    // the range on show (windowKey)
  answer: null, // what the server said for it, with its window: { w, r }
  asked: 0,     // each load's number, so an older answer never replaces a newer one
  loads: new Map(), // those on their way: range -> { n, done, of, answer }
  drawn: 0,     // the number of the one on show
  rows: [],     // everyone in it: { p, rank }
  found: [],    // those the search matches (everyone, with nothing typed)
  row: null,    // makes one's <tr>
};
// Draws the next rows when the end of the ones already there is near.
function growLeaderboard(root) {
  const tbody = root.querySelector('tbody');
  if (!tbody || tbody.childElementCount >= lb.found.length) return;
  if (root.scrollTop + root.clientHeight < root.scrollHeight - 1500) return;
  const n = tbody.childElementCount;
  tbody.append(...lb.found.slice(n, n + LB_BATCH).map(lb.row));
}
// The search above the leaderboard: only the players whose IGN or real name has what was typed, keeping their ranks.
// count: how many of them to draw to begin with.
function filterLeaderboard(count = LB_BATCH) {
  const root = $('#leaderboard');
  const tbody = root.querySelector('tbody');
  if (!tbody) return;
  const q = $('#lb-q').value.trim().toLowerCase();
  lb.found = q ? lb.rows.filter(({ p }) => `${p.name} ${realName(p.name) || ''}`.toLowerCase().includes(q)) : lb.rows;
  tbody.replaceChildren(...lb.found.slice(0, count).map(lb.row));
  const none = root.querySelector('.lb-none');
  if (none) {
    none.hidden = lb.found.length > 0;
    none.textContent = L('Nobody on the leaderboard matches “{q}”.', { q: $('#lb-q').value.trim() });
  }
  fitLeaderboard(root, lb.found.length);
}
$('#lb-q').addEventListener('input', () => { $('#leaderboard').scrollTop = 0; filterLeaderboard(); });

// While another range is on its way: nothing at first, since most answers are quick and the rows just glide to their
// new places; past LB_WAIT_MS the old rows dim under a line saying what's going on and, when the range is loaded in
// pieces, a bar of how many are here. load: the one being waited for, or null when there's nothing to wait for.
const LB_WAIT_MS = 300;
let lbWait = null, lbWaitFor = null;
function leaderboardWaiting(load) {
  const same = lbWaitFor === load;
  lbWaitFor = load;
  if (load) {
    if (same) return;
    if ($('#lb-loading').firstChild) drawLeaderboardWait();
    else lbWait ??= setTimeout(drawLeaderboardWait, LB_WAIT_MS);
    return;
  }
  clearTimeout(lbWait);
  lbWait = null;
  $('#leaderboard').removeAttribute('aria-busy');
  $('#lb-loading').replaceChildren();
}
function drawLeaderboardWait() {
  $('#leaderboard').setAttribute('aria-busy', 'true');
  $('#lb-loading').replaceChildren(
    el('span', { class: 'lb-loading-text', text: L('Crunching the data…') }),
    lbWaitFor.of > 1 ? el('span', { class: 'lb-loading-bar', role: 'progressbar', 'aria-label': L('Crunching the data…'), 'aria-valuemin': '0', 'aria-valuemax': String(lbWaitFor.of) }, el('span')) : '');
  leaderboardProgress(lbWaitFor);
}
function leaderboardProgress(load) {
  const bar = $('#lb-loading .lb-loading-bar');
  if (!bar || load !== lbWaitFor) return;
  bar.setAttribute('aria-valuenow', String(load.done));
  bar.firstChild.style.transform = `scaleX(${load.done / load.of})`;
}

// How many pieces a range is loaded in (src/core/api.js boardPiece): one for a couple of days, which is quick anyway.
function boardPieces(from, to) {
  const days = (to - Math.max(from, state.dataStart || 0)) / 86400;
  return DUMMY || days <= 2 ? 1 : days <= 14 ? 4 : 10;
}
async function fetchLeaderboard(path, load) {
  if (load.of === 1) return api(path);
  // two at a time: asked for all at once, the server works on them together and they come back together too, so the bar
  // would sit empty and then jump to the end
  const parts = [];
  let next = 0;
  const worker = async () => {
    while (next < load.of) {
      const i = next++;
      parts[i] = await api(`${path}&piece=${i}&pieces=${load.of}`);
      load.done++;
      leaderboardProgress(load);
    }
  };
  await Promise.all([worker(), worker()]);
  return mergeBoard(parts);
}
// The pieces added up into the answer the whole range would have had.
function mergeBoard(parts) {
  const all = new Map(), away = new Map();
  for (const part of parts) {
    for (const [name, secs] of part.away || []) away.set(name, (away.get(name) || 0) + secs);
    for (const p of part.players) {
      const k = p.name.toLowerCase();
      const have = all.get(k);
      if (!have) { all.set(k, { ...p }); continue; }
      have.secs += p.secs;
      have.sessions += p.sessions;
      have.afk += p.afk;
      have.first_seen = Math.min(have.first_seen, p.first_seen);
      have.last_seen = Math.max(have.last_seen, p.last_seen);
    }
  }
  for (const [k, p] of all) p.afk = Math.min(p.secs, p.afk + (away.get(k) || 0));
  return { from: parts[0].from, to: parts[0].to, players: [...all.values()].sort((a, b) => b.secs - a.secs) };
}

function syncLeaderboardFade(root) {
  root.classList.toggle('lb-end', root.scrollTop + root.clientHeight >= root.scrollHeight - 2);
}

function rowTops(root) {
  const tops = new Map();
  for (const tr of root.querySelectorAll('tr[data-uuid]')) {
    const b = tr.querySelector('.bar');
    tops.set(tr.dataset.uuid, { top: tr.getBoundingClientRect().top, bar: b?.style.width });
  }
  return tops;
}

// Rows glide from where they were to their new rank; newcomers fade in; bars stretch to their new length.
function moveRows(root, oldTops) {
  if (reducedMotion() || !oldTops.size) return false;
  const ease = 'cubic-bezier(0.2, 0.8, 0.3, 1)';
  let moved = false;
  root.querySelectorAll('tr[data-uuid]').forEach((tr, i) => {
    const old = oldTops.get(tr.dataset.uuid);
    if (!old) {
      tr.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
        { duration: ROW_MOVE_MS, delay: Math.min(i, 10) * 15, easing: ease, fill: 'backwards' });
      return;
    }
    const dy = old.top - tr.getBoundingClientRect().top;
    if (Math.abs(dy) > 0.5) {
      moved = true;
      tr.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: ROW_MOVE_MS, easing: ease });
    }
    const bar = tr.querySelector('.bar');
    if (bar && old.bar && old.bar !== bar.style.width) {
      bar.animate([{ width: old.bar }, { width: bar.style.width }], { duration: ROW_MOVE_MS, easing: ease });
    }
  });
  return moved;
}

// The season beside the heading; red when a range reaches back before its data began. On a server that wasn't new
// when it was linked (the default: Admin → Server → Seasons, and /new's "This is a new server"), that range says
// "Data starts …" instead, since there was play before mcstats saw it.
function renderLeaderboardNote() {
  const note = $('#lb-note');
  if (!state.dataStart) {
    note.replaceChildren();
    return;
  }
  const w = lbCtl.get();
  const r = resolveWindow(w);
  const fit = fittingLeaderboardRange();
  // Red when the range is wider than the smallest preset that covers all the data and reaches back before it.
  const dataNote = MCS.data_note !== false;
  const warn = w.unit === 'all'
    ? dataNote && fit.unit !== 'all'
    : fit.unit !== 'all' && r.from < state.dataStart && r.to - r.from > fit.count;
  const since = fmt(state.dataStart, { month: 'short', day: 'numeric' });
  const start = el('span', { class: `data-note${warn ? ' warn' : ''}`, text: warn && dataNote ? L('Data starts {date}', { date: since }) : L('Season {n}', { n: SEASON }) });
  if (warn) start.title = dataNote
    ? L('mcstats started recording this server on {date}, so this range covers less time than it says: nothing from before then is counted.', { date: since })
    : L('This range reaches back before the season’s data began ({date}), so totals cover less time than it suggests.', { date: since });
  note.replaceChildren(`${windowLabel(w, r, LB_PRESETS)} · `, start);
}

async function loadLeaderboard() {
  const w = lbCtl.get();
  const win = resolveWindow(w);
  lbCtl.sync();
  renderLeaderboardNote();
  const from = w.unit === 'all' ? 1 : win.from;
  const path = `/api/leaderboard?from=${from}&to=${win.to}`;
  const key = windowKey(w);
  const fresh = lb.key !== key; // not the range on show (a refresh of that one happens quietly, in one go)
  let load = fresh && lb.loads.get(key); // picked again while it was still on its way: that one will do
  if (!load) {
    load = { n: ++lb.asked, done: 0, of: fresh ? boardPieces(from, win.to) : 1 };
    const get = () => fetchLeaderboard(path, load);
    load.answer = (win.live ? get() : memoApi(path, get)).finally(() => { if (lb.loads.get(key) === load) lb.loads.delete(key); });
    lb.loads.set(key, load);
  }
  leaderboardWaiting(fresh ? load : null);
  // another range was picked while this one was on its way, or this answer or a newer one is already on show
  const late = () => windowKey(lbCtl.get()) !== key || (lb.key === key && load.n <= lb.drawn);
  let r;
  try {
    r = await load.answer;
  } catch (err) {
    if (late()) return;
    leaderboardWaiting(null);
    throw err;
  }
  if (late()) return;
  leaderboardWaiting(null);
  Object.assign(lb, { key, answer: { w, r }, drawn: load.n });
  drawLeaderboard();
}

// The leaderboard from the answer it already has: when a new one arrives, and when only how it's shown changes (Hide
// AFK, the IGN / Name switch).
function drawLeaderboard() {
  const { w, r } = lb.answer;
  const root = $('#leaderboard');
  $('#lb-afk-pick').hidden = !afkIn('leaderboard');
  $('#lb-afk-pick').title = afkIn('leaderboard') ? afkHint() : '';
  $('#lb-afk').checked = hideAfk('lb');
  // Keep the card as tall as the most rows seen for this range size, so paging doesn't make the page jump.
  const sizeKey = `${w.unit}:${w.count}`;
  const rows = r.players.length;
  const reserve = Math.max(rows, lbRowsBySize.get(sizeKey) || 0);
  lbRowsBySize.set(sizeKey, reserve);
  const oldTops = rowTops(root);
  // as many rows as reach past where they've scrolled to, so a refresh leaves them where they were
  const rowH = root.querySelector('tbody tr')?.getBoundingClientRect().height || 39;
  const count = LB_BATCH + Math.ceil(root.scrollTop / rowH);
  if (!r.players.length) {
    lb.rows = lb.found = [];
    root.replaceChildren(el('div', { class: 'empty', text: L('Nobody seen in this range yet.') }));
    reserveRows(root, reserve);
    return;
  }
  // AFK (src/stats/afk.js): Hide AFK (each viewer's own pick, on at first) ranks everyone by the time they were really
  // playing; without it each bar's paler end is the part of their time they were AFK for
  const afkOk = afkIn('leaderboard');
  const hide = afkOk && hideAfk('lb');
  const afkOf = (p) => (afkOk ? Math.min(p.secs, p.afk || 0) : 0);
  const counted = (p) => (hide ? p.secs - afkOf(p) : p.secs);
  const players = hide ? [...r.players].sort((a, b) => counted(b) - counted(a)) : r.players;
  const top = counted(players[0]) || 1;
  const nowOn = archived() ? [] : onlineNow().online;
  const onNow = new Set(nowOn.map((p) => p.uuid));
  const afkNow = new Set(afkOk ? nowOn.filter((p) => p.afk).map((p) => p.uuid) : []);
  const prev = state.lbPrev?.range === windowKey(w) ? state.lbPrev.secs : null;
  state.lbPrev = { range: windowKey(w), secs: new Map(r.players.map((p) => [p.uuid, p.secs])) };
  for (const p of players) knownNames.set(p.uuid, p.name);
  lb.rows = players.map((p, i) => ({ p, rank: i + 1 }));
  lb.row = ({ p, rank }) => {
    const link = teamName(el('a', { href: `#/player/${p.uuid}`, text: shownName(p.name) }), p.name);
    const away = afkOf(p);
    const bar = el('div', { class: `bar${rosterOf(p.name) ? ` team-${rosterOf(p.name).team}` : ''}`, style: `width:${Math.max(1, (counted(p) / top) * 100)}%` });
    if (!hide && away >= 30) {
      // the bar in two: the time they were playing, then (paler) the time they were AFK, each saying which on hover
      bar.classList.add('bar-split');
      const part = (cls, secs, label) => {
        const seg = el('span', { class: cls, style: `flex:${secs} 0 0` });
        const show = (e) => showTip(e.clientX, e.clientY, [{ value: dur(secs), label }]);
        seg.addEventListener('pointerenter', show);
        seg.addEventListener('pointermove', show);
        seg.addEventListener('pointerleave', hideTip);
        return seg;
      };
      bar.append(part('bar-on', p.secs - away, L('active')), part('bar-afk', away, L('AFK')));
    }
    const tr = el('tr', { class: 'link', 'data-uuid': p.uuid },
      el('td', { class: 'rank', text: String(rank) }),
      el('td', {}, el('div', { class: 'pname' }, headImg(p.name, 22), link), bar),
      el('td', { class: 'num', text: dur(counted(p)) }),
      afkNow.has(p.uuid) ? el('td', { class: 'num hide-sm lb-afk', text: L('AFK') })
        : onNow.has(p.uuid) ? el('td', { class: 'num hide-sm lb-on', text: L('online') }) : el('td', { class: 'num muted hide-sm', text: ago(p.last_seen) })
    );
    tr.addEventListener('click', (e) => { if (e.target !== link) location.hash = `#/player/${p.uuid}`; });
    tr.addEventListener('pointerenter', () => prefetchPlayer(p.uuid));
    link.addEventListener('focus', () => prefetchPlayer(p.uuid));
    return tr;
  };
  root.replaceChildren(el('table', {},
    el('thead', {}, el('tr', {},
      el('th', {}), el('th', { text: L('Player') }), el('th', { class: 'num', text: hide ? L('Played (active)') : L('Played') }), el('th', { class: 'num hide-sm', text: L('Last seen') })
    )),
    el('tbody')
  ), el('div', { class: 'lb-none', hidden: '' }), el('div', { class: 'lb-fade', 'aria-hidden': 'true' }));
  filterLeaderboard(count);
  reserveRows(root, reserve);
  const moved = moveRows(root, oldTops);

  // Updated rows get a blue tint that dissolves away in sparkly pixels (after any reordering settles).
  if (!live() || !prev) return;
  const blue = cssVar('--series-1');
  const secs = state.lbPrev.secs;
  const changed = [...root.querySelectorAll('tbody tr')].filter((tr) => prev.get(tr.dataset.uuid) !== secs.get(tr.dataset.uuid));
  for (const tr of changed) setTimeout(() => tr.isConnected && pixelTiles({
      host: root, target: tr, mode: 'clear', color: withAlpha(blue, 0.07),
      tile: 4, hold: 0, duration: 750, sweep: 0.3,
      spark: { chance: 0.04, colors: FX.blue, vx: [-15, 15], vy: [-45, -10], life: [400, 800], size: [1, 2] },
    }), moved ? ROW_MOVE_MS : 0);
}

// Hide AFK, beside the leaderboard's search: this viewer's pick, kept for next time. The rows glide to their new ranks.
$('#lb-afk').addEventListener('change', (e) => {
  remember(AFK_PICKS.lb[0], e.target.checked ? '1' : '0');
  if (lb.answer) drawLeaderboard();
});

async function loadStatus() {
  [state.status] = await Promise.all([api('/api/status'), rosterLoad]);
  const season = state.status.season;
  if (season?.ended && season.end) {
    clockStop = season.end - 1; // its end is the next season's first moment
    document.body.classList.add('archived');
  }
  setTz(viewTz(state.status.tz));
  if (site.usage) renderUsageNote(); // (its box says when the week is over, in that zone)
  POLL = state.status.poll_seconds;
  state.dataStart = state.status.data_start;
  if (!state.rangesChosen) {
    state.rangesChosen = true;
    tlCtl.set(fittingTimelineWindow());
    dailyCtl.set(fittingDailyWindow());
    lbCtl.set(presetWindow(defaultLeaderboardRange()));
  }
  renderLive();
}

// After the first load, only rows from the latest (still-filling) hour onward are re-fetched.
async function loadHourly() {
  // a finished season keeps all of its hours, for its totals
  const since = archived() ? Math.min(state.dataStart ?? nowSec(), nowSec() - HOURLY_DAYS * 86400) : nowSec() - HOURLY_DAYS * 86400;
  state.hourlyFrom = since;
  if (!state.hourly.length) {
    state.hourly = (await api(`/api/hourly?from=${since}`)).rows;
    return;
  }
  // (the hours just before it too, on a server with AFK time: a player found to be AFK is counted AFK from when
  // they stopped, which can be in an hour that's already over)
  const from = state.hourly.at(-1)[0] - (afkShown() ? 2 * 3600 : 0);
  const fresh = (await api(`/api/hourly?from=${from}`)).rows;
  state.hourly = state.hourly.filter((r) => r[0] >= since && r[0] < from).concat(fresh);
}

// Responses for windows in the past don't change, so keep a few around.
const memo = new Map();
async function memoApi(path, get = () => api(path)) {
  if (!memo.has(path)) {
    if (memo.size >= 8) memo.delete(memo.keys().next().value);
    memo.set(path, await get());
  }
  return memo.get(path);
}

// Rows over time kept as one unbroken stretch, so moving a chart along (or back to where it was)
// mostly finds its data already here: a request reaching past either end asks only for the missing
// part, and one nowhere near what's kept starts over.
//   load(a, b) -> the rows for a..b    key(row): one fetched twice is kept once, as the newer copy
//   start(row), end(row): its time     tail: seconds before the kept end that are asked for again (rows there can still
//                                      change), or a function giving them
//   slack: how far behind now the kept end may be    chunk: the longest stretch one request may ask for
//   keep: past this length, only what was asked for and as much again either side stays
function timeCache({ load, key, start, end = start, tail = 180, slack = 30, chunk = 100 * 86400, keep = 400 * 86400 }) {
  let have = null; // { from, to, rows: Map }
  let sorted = [];
  let queue = Promise.resolve();
  const fetchAll = async (a, b) => {
    const parts = [];
    for (let x = a; x < b; x += chunk) parts.push(load(x, Math.min(b, x + chunk)));
    return (await Promise.all(parts)).flat();
  };
  const ensure = async (a, b) => {
    b = Math.min(b, nowSec());
    if (b <= a || (have && a >= have.from && b <= have.to + slack)) return;
    const fresh = !have || a > have.to || b < have.from;
    const parts = fresh ? [[a, b]] : [
      ...(a < have.from ? [[a, have.from]] : []),
      ...(b > have.to + slack ? [[Math.max(a, have.to - (typeof tail === 'function' ? tail() : tail)), b]] : []),
    ];
    const rows = (await Promise.all(parts.map(([x, y]) => fetchAll(x, y)))).flat();
    const map = fresh ? new Map() : have.rows;
    for (const r of rows) map.set(key(r), r);
    have = fresh ? { from: a, to: b, rows: map } : { from: Math.min(a, have.from), to: Math.max(b, have.to), rows: map };
    if (have.to - have.from > keep) {
      const lo = a - (b - a), hi = b + (b - a);
      for (const [k, r] of map) if (end(r) < lo || start(r) > hi) map.delete(k);
      have.from = Math.max(have.from, lo);
      have.to = Math.min(have.to, hi);
    }
    sorted = [...map.values()].sort((p, q) => start(p) - start(q));
  };
  return {
    // one request at a time, so each builds on what the last one left
    ensure: (a, b) => (queue = queue.then(() => ensure(a, b), () => ensure(a, b))),
    span: () => have && { from: have.from, to: have.to },
    rows: (a, b) => sorted.filter((r) => end(r) >= a && start(r) <= b),
  };
}
// (a player found to be AFK is counted AFK from when they stopped, so the checks since then change: as far back as
// the server's mod waits before calling someone AFK, and a little more)
const afkTail = () => (afkShown() ? (state.status.afk.after || 300) + 420 : 180);
// (backend: one of a network's servers, null for all of them; left out, the one the page is on)
const snapshotCache = (backend) => timeCache({
  load: (a, b) => api(`/api/snapshots?from=${a}&to=${b}`, { backend }).then((x) => x.rows),
  key: (r) => r[0], start: (r) => r[0], chunk: 7 * 86400, keep: 24 * 86400, slack: 5, tail: afkTail,
});
// everyone's AFK stretches, as sessions are kept: [uuid, name, start, end]
const afkCache = (opts) => timeCache({
  load: (a, b) => api(`/api/afk?from=${a}&to=${b}`).then((x) => x.rows),
  key: (r) => `${r[0]}|${r[2]}`, start: (r) => r[2], end: (r) => r[3] + POLL, tail: 300, ...opts,
});
// (a session counts until the check after its last one)
const sessionCache = (opts, backend) => timeCache({
  load: (a, b) => api(`/api/sessions?from=${a}&to=${b}`, { backend }).then((x) => x.rows),
  key: (r) => `${r[0]}|${r[2]}`, start: (r) => r[2], end: (r) => r[3] + POLL, tail: 300, ...opts,
});
const tlSnaps = snapshotCache(); // the Players online chart's minute rows
const tlSessions = sessionCache({ slack: 5 }); // and who was on
// time on each of a network's servers, for By server on the Players online chart and Daily activity: [uuid, name, start, end, backend]
let netUsed = []; // the servers anyone has been on this season
const netStints = timeCache({
  load: (a, b) => api(`/api/stints?from=${a}&to=${b}`).then((x) => { netUsed = x.backends || []; return x.rows; }),
  key: (r) => `${r[0]}|${r[4]}|${r[2]}`, start: (r) => r[2], end: (r) => r[3] + POLL, tail: 300, slack: 5,
});
const dailySessions = sessionCache({ slack: 600 }); // Daily activity's (today's bar keeps up in ten-minute steps)
const tlAfk = afkCache({ slack: 5 }); // who was AFK, for the Players online chart
const dailyAfk = afkCache({ slack: 600 }); // and for one server of a network's AFK time in Daily activity

// How far past each edge the Players online chart is drawn, when the data is already here.
const timelinePad = (from, to) => Math.round((to - from) * (to - from > 2 * 86400 && to - from <= 8 * 86400 ? 0.25 : 0.5));
// Fetches what's either side of a chart's range (see pinchZoom).
function preloadAround(r, caches) {
  const pad = timelinePad(r.from, r.to);
  const a = Math.min(r.from, Math.max(state.dataStart ?? 0, r.from - pad));
  for (const c of caches) c.ensure(a, r.to + pad).catch(() => {});
}
const preloadTimeline = () => {
  const r = resolveWindow(tlCtl.get());
  preloadAround(r, [...(r.to - r.from <= 8 * 86400 ? [tlSnaps] : []), tlSessions, ...(tlByServer(tlMode()) ? [netStints] : []), ...(afkIn('timeline') ? [tlAfk] : [])]);
};
const preloadDaily = () => {
  const mode = dailyMode();
  const oneAfk = BK.on != null && afkIn('daily');
  preloadAround(resolveWindow(dailyCtl.get()), [...(mode === 'servers' ? [netStints] : mode === 'teams' || oneAfk ? [dailySessions] : []), ...(oneAfk ? [dailyAfk] : [])]);
};

// Hourly rows in [from, to): from the cache when it covers them, otherwise fetched.
async function getHourlyRange(from, to) {
  if (state.hourly.length && from >= state.hourlyFrom) return state.hourly.filter((r) => r[0] >= from && r[0] < to);
  return (await memoApi(`/api/hourly?from=${from}&to=${to - 1}`)).rows;
}

/* ---------- need something custom ---------- */

// The card at the foot of every page and every section of Admin: what we could make for that page, and how to reach us. There's
// one of it, moved to the foot of whatever is open (showView, adminTab). The ways to reach us are the home page's
// (public/index.html), as the same chips, which copy the name or address on a click; the email one opens the mail app too.
// A new page or section adds its question here; one without has the extensions' own. The chat log has none: it's one line
// there, only for the server's admins, who can close it for a while (reachClosed).
const REACH = {
  home: L('Want your own numbers, charts or sections on this page?'),
  player: L('Want player pages to show something more, like ranks, levels or money?'),
  chat: '',
  combat: L('Want your own fight stats, bounties or leaderboards here?'),
  live: L('Want Liveview to show something from your own mods or plugins?'),
  extension: L('Want a page like this for your own plugin or game mode?'),
};
const REACH_ADMIN = {
  players: LA('Need to keep something more about your players?'),
  teams: LA('Do your teams come from a plugin we don’t read yet?'),
  layout: LA('Want a look or a section that isn’t here?'),
  server: LA('Need a setting for your server that isn’t here?'),
  extensions: LA('Want an extension made for your own plugin or game mode?'),
  discord: LA('Want the bot to post or answer something it doesn’t yet?'),
  network: LA('Is your network set up in a way this page doesn’t cover?'),
  roles: LA('Need a role or permission that isn’t here?'),
  rewinds: LA('Is your anticheat not covered, or do you flag cheaters with a system of your own?'),
  chatlog: LA('Want other rules for what the chat log and deaths show?'),
  mod: LA('Want a command of your own in game, or something more from the mod?'),
  data: LA('Want to connect something else to your stats?'),
  analytics: LA('Want to measure something that isn’t here?'),
  import: LA('Do you have history from a plugin we can’t import yet?'),
  export: LA('Need your data in another format, or sent somewhere by itself?'),
  performance: LA('Want to track something else about how your server runs?'),
};
// On Admin → Usage the card is about the limits instead, by the server's tier: [heading, words].
const USAGE_ASK = {
  basic: [LA('Need more than this?'), LA('Partner servers have much higher limits. Message us on Discord or send us an email to become one.')],
  partner: [LA('Need a higher limit?'), LA('Message us on Discord or send us an email, and tell us which limit and how much you need.')],
};
const DISCORD_MARK = 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z';
// Closed on the chat log, the card is back the next day; closed again after that, a week later each time. Which day it's
// due and how often it's been closed are kept on the mcstats account (/api/account/reach, src/accounts/account.js), so each
// of a server's admins closes it only for themselves, on every device. Until that's known the card isn't shown.
let reachClosed = null; // { n: times closed, due: when it's back, in ms }
let reachAsked = false;
const accountReach = async (body) => {
  const r = await fetch('/api/account/reach', { credentials: 'same-origin', headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
};
async function loadReachClosed() {
  if (reachAsked) return;
  reachAsked = true;
  const r = await accountReach().catch(() => null); // no answer: shown, and closing it lasts as long as the page
  reachClosed = r?.closed ?? { n: 0, due: 0 };
  if (!$('#view-chat').hidden) paintReach('chat');
}
function closeReach() {
  const n = reachClosed.n + 1;
  const due = new Date();
  due.setHours(0, 0, 0, 0);
  due.setDate(due.getDate() + (n > 1 ? 7 : 1));
  reachClosed = { n, due: due.getTime() };
  reach.card.hidden = true;
  accountReach({ closed: reachClosed }).catch(() => {});
}
// The ways to reach us, as buttons: each copies its address, and the email one opens a message too.
function reachChips() {
  const chip = (tag, attrs, path, via, text) => {
    const pic = sv('svg', { viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': 'true' });
    pic.append(sv('path', path));
    const b = el(tag, { class: 'home-partner-chip', title: `${via}: ${text}`, 'aria-label': `${via}: ${text}`, ...attrs }, pic, el('span', { class: 'home-partner-via', text: via }), el('code', { text }));
    b.addEventListener('click', () => { navigator.clipboard?.writeText(text).then(() => toast(L('Copied')), () => {}); });
    return el('li', {}, b);
  };
  return el('ul', { class: 'home-partner-reach' },
    chip('button', { type: 'button' }, { fill: 'currentColor', d: DISCORD_MARK }, 'Discord', 'emptyconsolegamedev'),
    chip('a', { href: 'mailto:consoleempty@gmail.com' }, { fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'square', d: 'M3 5h18v14H3zM3 6l9 7 9-7' }, L('Email'), 'consoleempty@gmail.com'));
}
let reach = null; // { card, ask, close }
function paintReach(page, section = null) {
  if (!reach) {
    const ask = el('span', {});
    const x = sv('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' });
    x.append(sv('path', { d: 'M4 4l8 8M12 4l-8 8' }));
    const close = el('button', { type: 'button', class: 'reach-close', 'aria-label': L('Hide'), title: L('Hide') }, x);
    close.addEventListener('click', closeReach);
    const title = el('h2', {}), say = el('p', {});
    reach = { ask, close, title, say, card: el('aside', { class: 'card reach' },
      el('div', { class: 'reach-say' }, title, say),
      reachChips(), close) };
  }
  const plan = section === 'usage' ? USAGE_ASK[usage.data?.tier === 'partner' ? 'partner' : 'basic'] : null;
  reach.card.dataset.where = section ? `contact_admin_${section}` : `contact_${REACH[page] === undefined ? 'extension' : page}`; // (for analytics: public/js/analytics/track.js)
  reach.title.textContent = plan ? plan[0] : L('Need something custom?');
  if (plan) reach.say.textContent = plan[1];
  else reach.say.replaceChildren(reach.ask, ' ', L('The mcstats team can build it for your server. Message us on Discord or send us an email.'));
  reach.ask.textContent = section ? REACH_ADMIN[section] ?? REACH_ADMIN.extensions : REACH[page] ?? REACH.extension;
  const onChat = page === 'chat';
  reach.close.hidden = !onChat;
  const admin = layoutWho.known ? layoutWho.admin : MCS.admin;
  if (onChat && admin) loadReachClosed();
  reach.card.hidden = onChat && (!admin || !reachClosed || Date.now() < reachClosed.due);
  if (page === 'admin') { if (reach.card.nextElementSibling?.id !== 'adm-bar') $('#adm-bar').before(reach.card); } // over the Save bar
  else { const main = document.querySelector('main'); if (main.lastElementChild !== reach.card) main.append(reach.card); } // (after an extension's page too)
}

// Shows one of the views ('home', 'player', 'chat', 'combat', 'admin', 'live', or an extension's page) and marks its tab.
function showView(name) {
  const extra = extensionPages().map((p) => p.id);
  for (const v of ['home', 'player', 'chat', 'combat', 'admin', 'live', ...extra]) $(`#view-${v}`).hidden = v !== name;
  if (name !== 'player') clearPlayerModel();
  if (name !== 'admin') rewindsMod?.leave(); // a rewind stops playing
  if (name !== 'live') liveMod?.hide(); // Liveview stops drawing, and lets go of its connection after a while
  document.body.classList.toggle('chat-mode', name === 'chat');
  document.body.classList.toggle('live-mode', name === 'live'); // Liveview shows in-game names only: no IGN / Name switch
  if (name !== 'chat') closeSearch({ redraw: false });
  if (state.status) renderSeasonNote();
  renderLayoutNote(name);
  if (name !== 'admin') paintReach(name); // (Admin's says which section: adminTab)
  const tab = name === 'chat' || name === 'combat' || name === 'live' || name === 'admin' || extra.includes(name) ? name : 'activity';
  for (const t of ['activity', 'chat', 'combat', 'live', 'admin', ...extra]) {
    if (t === tab) $(`#tab-${t}`).setAttribute('aria-current', 'page');
    else $(`#tab-${t}`).removeAttribute('aria-current');
  }
  markPins();
}

async function showHome() {
  showView('home');
  // a server search engines may list keeps the title the Worker gave it (src/index.js, seo_title); not on an old season
  document.title = (SEASON === CURRENT_SEASON && MCS.seo_title) || SITE;
  await loadStatus();
  await loadHourly();
  renderAbout();
  renderCommands();
  renderTiles();
  renderOnlineChips();
  renderServerWeekGrid().catch((e) => showError(e.message));
  // the playerbase's sections (src/stats/insights.js), and the join addresses for admins; neither holds up the rest
  renderInsights(live()).catch((e) => console.error('insights:', e));
  renderJoins().catch((e) => console.error('join addresses:', e));
  await Promise.all([loadTimeline(), renderServerDaily(live()), loadLeaderboard()]);
}

/* ---------- the playerbase: this week against last, new and returning players, the calendar, retention, regulars (src/stats/insights.js) ---------- */

// GET /api/insights, for the page's time zone: kept two minutes (the Worker keeps it five), and asked for again when the
// zone changes. Every section below draws from the one answer.
const ins = {
  data: null, at: 0, tz: null, pending: null,
  grDays: [30, 90, 365].includes(Number(recall('growthDays'))) ? Number(recall('growthDays')) : 90,
  // "This week vs last week" or "Today vs yesterday" (kept in this browser)
  wkSpan: recall('compareSpan') === 'day' ? 'day' : 'week',
  jnDays: [7, 30, 90].includes(Number(recall('joinDays'))) ? Number(recall('joinDays')) : 30,
  joins: null, joinsKey: null,
};
function loadInsights() {
  if (ins.data && ins.tz === TZ && Date.now() - ins.at < 120_000) return Promise.resolve(ins.data);
  if (ins.pending) return ins.pending;
  ins.pending = api(`/api/insights?tz=${encodeURIComponent(TZ)}`).then((d) => {
    ins.data = d;
    ins.at = Date.now();
    ins.tz = TZ;
    return d;
  }).finally(() => { ins.pending = null; });
  return ins.pending;
}
async function renderInsights(animate = false) {
  const d = await loadInsights();
  renderWeekly(d, animate);
  renderGrowth(d, animate);
  renderCalendar(d);
  renderRetention(d);
  renderRegulars(d);
}

// "▲ 12%": how much a figure moved from the week (or day) before, and which way. tone: whether up is good news
// (players, time played) or just a change (kills, deaths).
function weekDelta(now, before, tone, span) {
  const dir = now > before ? 'up' : now < before ? 'down' : 'flat';
  const pct = before > 0 ? Math.round((Math.abs(now - before) / before) * 100) : null;
  const text = dir === 'flat' ? L('no change') : pct == null ? (span === 'day' ? L('new today') : L('new this week')) : `${dir === 'up' ? '▲' : '▼'} ${num(pct)}%`;
  return el('span', { class: `wk-delta wk-${dir}${tone ? ' wk-tone' : ''}`, text });
}

// The last 7 days next to the 7 before, or (Day) the last 24 hours next to the 24 before.
function renderWeekly(d, animate) {
  const root = $('#wk-grid');
  const span = ins.wkSpan;
  for (const b of $('#wk-range').children) b.setAttribute('aria-pressed', String(b.dataset.v === span));
  $('#wk-title').textContent = span === 'day' ? L('Today vs yesterday') : L('This week vs last week');
  $('#wk-label').textContent = span === 'day' ? L('the last 24 hours next to the 24 before') : L('the last 7 days next to the 7 before');
  const w = d?.[span];
  if (!w) {
    delete root.dataset.keys;
    return root.replaceChildren(el('div', { class: 'empty', text: L('No data yet') }));
  }
  const cells = [
    ['players', L('Players'), num, true],
    ['new', L('New players'), num, true],
    ['sessions', L('Sessions'), num, true],
    ['secs', L('Time played'), dur, true],
    ['kills', L('PvP kills'), num, false],
    ['deaths', L('Deaths'), num, false],
    // (only once the mod sends the game's counts)
    ...(w.now.mob_kills != null || w.before.mob_kills != null ? [['mob_kills', L('Mob kills'), num, false]] : []),
  ];
  // the cells stay, so their numbers can roll from one minute to the next
  if (root.dataset.keys !== cells.map((c) => c[0]).join()) {
    root.dataset.keys = cells.map((c) => c[0]).join();
    root.replaceChildren(...cells.map(([key, label]) => el('div', { class: 'wk-cell', 'data-k': key },
      el('div', { class: 'wk-label', text: label }), el('div', { class: 'wk-value' }), el('div', { class: 'wk-sub' }))));
  }
  for (const [key, , show, tone] of cells) {
    const cell = root.querySelector(`[data-k="${key}"]`);
    const now = w.now[key] ?? 0, before = w.before[key] ?? 0;
    setCounter(cell.querySelector('.wk-value'), show(now), now, animate);
    const was = span === 'day' ? L('{n} the day before', { n: show(before) }) : L('{n} the week before', { n: show(before) });
    cell.querySelector('.wk-sub').replaceChildren(weekDelta(now, before, tone, span), el('span', { class: 'wk-was', text: was }));
  }
}
$('#wk-range').addEventListener('click', (e) => {
  const v = e.target.closest('button')?.dataset.v;
  if (!v || v === ins.wkSpan) return;
  ins.wkSpan = v;
  remember('compareSpan', v);
  if (ins.data) renderWeekly(ins.data, true);
});

// The days as bars: the ones who'd played before at the bottom, in the accent, and the new ones on top.
function renderGrowth(d, animate) {
  const root = $('#gr-chart');
  for (const b of $('#gr-range').children) b.setAttribute('aria-pressed', String(Number(b.dataset.v) === ins.grDays));
  const days = (d?.days || []).slice(-ins.grDays);
  if (!days.length) {
    redraws.delete(root);
    root.replaceChildren(el('div', { class: 'empty-chart', text: L('No data in this range yet') }));
    $('#gr-side').replaceChildren();
    return;
  }
  const buckets = days.map((x, i) => ({ key: x.date, date: x.date, start: x.start, end: days[i + 1]?.start ?? x.start + 86400 }));
  const vals = days.map((x) => x.players);
  const fresh = days.reduce((n, x) => n + x.new, 0);
  const range = ins.grDays === 365 ? L('Last year') : longLabel(`Last ${ins.grDays} days`);
  $('#gr-label').textContent = `${Ln(fresh, '{n} new player', '{n} new players')} · ${range}`;
  renderBars(root, {
    buckets, vals, windowKey: `growth:${ins.grDays}`, labels: 'day', dataStart: chartStart(), fmtTick: (v) => num(v),
    split: days.map((x) => (x.players ? [['', (x.players - x.new) / x.players], ['dnew', x.new / x.players]] : null)),
    describe: (i) => [
      { value: playersOn(days[i].players, buckets[i].start, buckets[i].end) },
      ...(days[i].players ? [
        { value: num(days[i].players - days[i].new), label: L('returning'), color: 'var(--series-1)' },
        { value: num(days[i].new), label: L('new'), color: 'var(--series-2)' },
      ] : []),
      { label: fmtDay(days[i].date) },
    ],
  }, { animate });

  // beside the chart: how many of the newcomers came back another day
  const r = d.retention;
  const stat = (x, label) => {
    const pct = x?.n ? Math.round((x.back / x.n) * 100) : null;
    return el('div', { class: 'gr-stat' },
      el('div', { class: 'gr-stat-value', text: pct == null ? '–' : `${num(pct)}%` }),
      el('div', { class: 'gr-stat-label', text: label }),
      el('div', { class: 'gr-stat-sub', text: x?.n ? L('{back} of {n} came back another day', { back: num(x.back), n: num(x.n) }) : L('No new players yet') }),
      el('div', { class: 'gr-meter', role: 'presentation' }, el('i', { style: `width:${pct ?? 0}%` })));
  };
  $('#gr-side').replaceChildren(
    el('div', { class: 'gr-side-head', text: L('New-player retention') }),
    stat(r?.d7, L('of the last 7 days’ new players')),
    stat(r?.d30, L('of the last 30 days’ new players')));
}
$('#gr-range').addEventListener('click', (e) => {
  const v = Number(e.target.closest('button')?.dataset.v);
  if (!v || v === ins.grDays) return;
  ins.grDays = v;
  remember('growthDays', String(v));
  if (ins.data) renderGrowth(ins.data, false);
});

// A year of days as squares, a week to a column (renderHeatmap), each as busy as how many played that day.
function renderCalendar(d) {
  const root = $('#calendar');
  const days = d?.days || [];
  const by = new Map(days.map((x) => [x.date, x]));
  const counts = new Map(days.map((x) => [x.date, x.players]));
  const first = state.dataStart ? hourInfo(state.dataStart).date : null;
  const busiest = days.reduce((m, x) => (x.players > (m?.players ?? 0) ? x : m), null);
  const played = days.filter((x) => x.players).length;
  $('#cal-sub').textContent = busiest
    ? `${L('busiest: {n} on {date}', { n: num(busiest.players), date: fmtDay(busiest.date, { month: 'short', day: 'numeric' }) })} · ${Ln(played, 'players on {n} day', 'players on {n} days')}`
    : '';
  const draw = () => renderHeatmap(root, counts, (date, v) => {
    if (first && date < first) return [{ value: L('No data yet') }, { label: fmtDay(date) }];
    const x = by.get(date);
    return [
      { value: x ? playersOn(v, x.start) : L('Nobody played') },
      ...(x?.new ? [{ label: Ln(x.new, '{n} new', '{n} new') }] : []),
      { label: fmtDay(date) },
    ];
  }, { before: first, blank: (date) => !!by.get(date) && !by.get(date).players && unrecordedOver(by.get(date).start, by.get(date).start + 86400) });
  redraws.set(root, draw);
  draw();
}

// Each month's new players: the share still coming back one week, two weeks … twelve weeks after they joined. Drawn
// here rather than as a time chart: its x is weeks since joining. The newest month is the strongest line. Each point is
// a share of those who joined that long ago (src/stats/insights.js), and pointing at it says how many that is.
// (Admin → Analytics draws it too, in a box of its own.)
function renderRetention(d, root = $('#retention'), legend = $('#ret-legend')) {
  const list = (d?.cohorts || []).filter((c) => c.n > 0);
  // the newest month in the accent, older ones fading towards the background; pointing at a month's key picks its line out
  const shade = (i) => (i === list.length - 1 ? 'var(--series-1)' : `color-mix(in oklab, var(--series-1) ${Math.round(28 + (54 * i) / Math.max(1, list.length - 1))}%, var(--surface))`);
  const monthName = (m) => fmtDay(`${m}-15`, { month: 'short', year: 'numeric' });
  const pick = (i) => {
    root.classList.toggle('ret-picking', i != null);
    root.querySelectorAll('.ret-line').forEach((p) => p.classList.toggle('ret-picked', Number(p.dataset.i) === i));
  };
  legend.replaceChildren(...list.map((c, i) => {
    const k = el('span', { class: 'ret-key' }, el('span', { class: 'key key-sq', style: `background:${shade(i)}` }), `${monthName(c.month)} · ${num(c.n)}`);
    k.addEventListener('pointerenter', () => pick(i));
    k.addEventListener('pointerleave', () => pick(null));
    return k;
  }));
  if (!list.some((c) => c.weeks.length)) {
    redraws.delete(root);
    root.replaceChildren(el('div', { class: 'empty-chart', text: L('It takes at least a week after players join for this to show.') }));
    return;
  }
  const draw = () => {
    root.replaceChildren();
    const W = Math.max(260, root.clientWidth), H = root.clientHeight || 220;
    const m = { l: 38, r: 12, t: 10, b: 34 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const weeks = Math.max(4, ...list.map((c) => c.weeks.length));
    const x = (w) => m.l + (w / weeks) * pw;
    const y = (v) => m.t + ph - (v / 100) * ph;
    const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': L('Share of new players still playing, by weeks since they joined') });
    for (let v = 0; v <= 100; v += 25) {
      if (v) svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'gridline' }));
      const t = sv('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' });
      t.textContent = `${v}%`;
      svg.append(t);
    }
    svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));
    const every = weeks > 8 && pw < 420 ? 2 : 1;
    for (let w = 0; w <= weeks; w += every) {
      const t = sv('text', { x: x(w), y: H - 18, 'text-anchor': 'middle', class: 'axis-text' });
      t.textContent = String(w);
      svg.append(t);
    }
    const cap = sv('text', { x: m.l + pw, y: H - 3, 'text-anchor': 'end', class: 'axis-text' });
    cap.textContent = L('weeks since they joined');
    svg.append(cap);
    const pts = list.map((c) => [100, ...c.weeks]);
    list.forEach((c, i) => {
      const p = pts[i];
      if (p.length < 2) return;
      svg.append(sv('path', { d: p.map((v, w) => `${w ? 'L' : 'M'}${x(w)},${y(v)}`).join(''), class: `ret-line${i === list.length - 1 ? ' ret-newest' : ''}`, style: `stroke:${shade(i)}`, 'data-i': i }));
    });
    const cross = sv('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' });
    const dots = list.map((c, i) => sv('circle', { r: 3.5, class: 'marker', style: `fill:${shade(i)}`, visibility: 'hidden' }));
    svg.append(cross, ...dots);
    const hit = sv('rect', { x: m.l, y: 0, width: pw, height: H, fill: 'transparent' });
    svg.append(hit);
    const move = (e) => {
      const w = Math.max(0, Math.min(weeks, Math.round(((e.clientX - svg.getBoundingClientRect().left - m.l) / pw) * weeks)));
      cross.setAttribute('x1', x(w));
      cross.setAttribute('x2', x(w));
      cross.setAttribute('visibility', 'visible');
      const rows = [];
      list.forEach((c, i) => {
        const v = pts[i][w];
        dots[i].setAttribute('visibility', v == null ? 'hidden' : 'visible');
        if (v == null) return;
        dots[i].setAttribute('cx', x(w));
        dots[i].setAttribute('cy', y(v));
        // (how many it's a share of: only those who joined that long ago, so fewer than the month's own number at first)
        const of = w ? c.of?.[w - 1] : c.n;
        rows.unshift({ value: `${num(Math.round(v))}%`, label: monthName(c.month) + (of ? ` · ${Ln(of, '{n} player', '{n} players')}` : ''), color: shade(i) });
      });
      rows.push({ label: w ? Ln(w, '{n} week after joining', '{n} weeks after joining') : L('when they joined') });
      showTip(e.clientX, e.clientY, rows);
    };
    const leave = () => { cross.setAttribute('visibility', 'hidden'); for (const dt of dots) dt.setAttribute('visibility', 'hidden'); hideTip(); };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', leave);
    root.append(svg);
  };
  redraws.set(root, draw);
  draw();
}

// Regulars who stopped coming, the latest to stop first: their head and name, when they were last on, and how much they
// played in their last month on.
function renderRegulars(d) {
  const root = $('#regulars');
  const r = d?.regulars;
  if (!r) return root.replaceChildren();
  $('#reg-sub').textContent = `${Ln(r.now, '{n} regular now', '{n} regulars now')} · ${Ln(r.quiet, '{n} stopped in the last 30 days', '{n} stopped in the last 30 days')}`;
  const rows = r.list.map((p) => {
    knownNames.set(p.uuid, p.name);
    const a = el('a', { class: 'reg-row', href: `#/player/${p.uuid}` },
      headImg(p.name, 24, { width: 24, height: 24, class: 'reg-head' }),
      el('span', { class: 'reg-who' }, teamName(el('span', { class: 'reg-name', text: shownName(p.name) }), p.name),
        el('span', { class: 'reg-when', text: L('Last seen {ago}', { ago: ago(p.last_seen) }) })),
      el('span', { class: 'reg-time num', title: L('Time played in their last 30 days on') }, dur(p.secs)));
    a.addEventListener('pointerenter', () => prefetchPlayer(p.uuid));
    return a;
  });
  root.replaceChildren(...(rows.length ? rows : [el('div', { class: 'empty', text: L('No regulars have stopped playing.') })]),
    el('p', { class: 'reg-note', text: L('A regular played on {days} or more of their last 30 days on. These haven’t been on for {gone} days or more.', { days: r.min_days, gone: r.gone_days }) }));
}

// The fade at the bottom of the list is only for when there's more below: gone at its end, and when everything fits.
{
  const box = $('.reg-scroll'), fade = () => syncLeaderboardFade(box);
  box.addEventListener('scroll', fade, { passive: true });
  const seen = new ResizeObserver(fade); // names come, the window narrows, or the page is opened
  seen.observe(box);
  seen.observe($('#regulars'));
}

// Join addresses, for the server's admins: each address players connected with, how many came in through it (and how
// many of them were new), and the sessions begun there.
async function renderJoins() {
  const card = $('#joins-card');
  if (!site.admin || DUMMY) { card.hidden = true; return; }
  card.hidden = false;
  for (const b of $('#jn-range').children) b.setAttribute('aria-pressed', String(Number(b.dataset.v) === ins.jnDays));
  const root = $('#joins');
  const key = `${ins.jnDays}:${Math.floor(Date.now() / 120_000)}`;
  if (ins.joinsKey !== key) {
    if (!ins.joins) root.replaceChildren(el('div', { class: 'empty', text: L('Loading…') }));
    const from = nowSec() - ins.jnDays * 86400;
    ins.joins = await api(`/api/joins?from=${from}&to=${nowSec()}`);
    ins.joinsKey = key;
  }
  root.replaceChildren(...joinsTable(ins.joins));
}
// The join addresses' table (or what to say when there are none), for Activity and Admin → Analytics, which also says how
// many of the new players who came in by each one were back within a week (stayed: host -> { n, back }).
function joinsTable(d, stayed = null) {
  if (!d.hosts.length) return [el('div', { class: 'empty', text: d.since ? L('Nobody joined in this range.') : L('No addresses yet. The mod records them from version 2.19.0.') })];
  const top = Math.max(...d.hosts.map((h) => h.players));
  const body = d.hosts.map((h) => el('tr', {},
    el('td', { class: 'jn-host' }, el('span', { class: 'jn-name', text: h.host }),
      el('span', { class: 'jn-bar', role: 'presentation' }, el('i', { style: `width:${Math.max(2, (h.players / top) * 100)}%` }))),
    el('td', { class: 'num', text: num(h.players) }),
    el('td', { class: 'num', text: num(h.new_players) }),
    stayed ? joinsBack(stayed.get(h.host)) : null,
    el('td', { class: 'num muted', text: num(h.sessions) })));
  return [el('div', { class: 'an-scroll' }, el('table', { class: 'an-table jn-table' },
    el('thead', {}, el('tr', {}, el('th', { text: L('Address') }), el('th', { class: 'num', text: L('Players') }), el('th', { class: 'num', text: L('New') }),
      stayed ? el('th', { class: 'num', text: LA('Came back') }) : null, el('th', { class: 'num', text: L('Sessions') }))),
    el('tbody', {}, ...body))),
  ...(d.unknown ? [el('p', { class: 'reg-note', text: Ln(d.unknown, '{n} session from before the mod sent addresses isn’t counted.', '{n} sessions from before the mod sent addresses aren’t counted.') })] : [])];
}
const joinsBack = (x) => el('td', { class: 'num', title: x?.n ? LA('{back} of {n} new players', { back: num(x.back), n: num(x.n) }) : null, text: x?.n ? `${num(Math.round((x.back / x.n) * 100))}%` : '–' });
$('#jn-range').addEventListener('click', (e) => {
  const v = Number(e.target.closest('button')?.dataset.v);
  if (!v || v === ins.jnDays) return;
  ins.jnDays = v;
  remember('joinDays', String(v));
  renderJoins().catch((err) => showError(err.message));
});

/* ---------- player page ---------- */

const knownNames = new Map(); // uuid -> name, from the leaderboard and chips, for the loading header
const playerCache = new Map(); // uuid -> { at, promise }

// Player data is fetched on hover, so a click usually finds it ready.
function fetchPlayer(uuid, fresh = false) {
  const hit = playerCache.get(uuid);
  if (!fresh && hit && Date.now() - hit.at < 60_000) return hit.promise;
  // (today: when the viewer's day began, for the blocks tiles' counts since then)
  const promise = api(`/api/player/${encodeURIComponent(uuid)}?today=${startOfTodayTs()}`);
  playerCache.set(uuid, { at: Date.now(), promise });
  promise.catch(() => playerCache.delete(uuid));
  return promise;
}
const prefetchPlayer = (uuid) => fetchPlayer(uuid).catch(() => {});
// Opens a player's page at one of its cards (data-sec, e.g. 'combat'), as a row on the Combat page's smaller boards
// does: the address stays #/player/<uuid>, and the page scrolls to the card once it's drawn (playerJumpDone).
let playerJump = null;
function playerAt(uuid, sec) {
  if (!uuid) return;
  playerJump = { uuid: uuid.toLowerCase(), sec, at: Date.now() };
  location.hash = `#/player/${uuid}`;
}
function playerJumpDone(uuid) {
  const j = playerJump;
  if (!j || j.uuid !== String(uuid).toLowerCase()) return;
  playerJump = null;
  if (Date.now() - j.at > 15000) return; // the page took too long: they've likely scrolled themselves by now
  const card = $(`#view-player [data-sec="${j.sec}"]`);
  if (!card || card.hidden || !card.offsetParent) return;
  const bar = $('.top')?.getBoundingClientRect().height || 0;
  window.scrollTo({ top: card.getBoundingClientRect().top + window.scrollY - bar - 12, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

function setHead(img, name) {
  if (img.dataset.name === name) return;
  delete img.dataset.fellBack;
  img.dataset.name = name;
  img.dataset.size = 64;
  img.src = head(name, 64);
}

// Placeholders while a different player's data loads, so the last player never shows.
function showPlayerLoading(uuid) {
  const view = $('#view-player');
  view.classList.remove('reveal');
  view.classList.add('is-loading');
  const name = knownNames.get(uuid);
  $('#p-name').textContent = name ? shownName(name) : L('Loading…');
  $('#p-team').hidden = true;
  const ph = $('#p-head');
  if (name) setHead(ph, name);
  else { ph.removeAttribute('src'); delete ph.dataset.name; }
  $('#p-status').textContent = L('Loading…');
  for (const id of ['p-total', 'p-sessions', 'p-longest', 'p-chat', 'p-mined', 'p-placed']) {
    const n = $(`#${id}`);
    delete n.dataset.text;
    delete n.dataset.value;
    n.textContent = '–';
  }
  for (const id of ['p-total-sub', 'p-avg', 'p-longest-sub', 'p-chat-sub', 'p-mined-sub', 'p-placed-sub', 'pa-label']) $(`#${id}`).textContent = '';
  const chart = $('#p-heatmap');
  stopTween(chart);
  chartPrev.delete(chart);
  redraws.delete(chart);
  chart.replaceChildren(el('div', { class: 'empty-chart', text: L('Loading…') }));
  const empty = Array.from({ length: 7 }, () => Array(24).fill(0));
  renderWeekGrid($('#p-weekgrid'), empty, () => [{ value: L('Loading…') }]);
  weekPrev.delete($('#p-weekgrid'));
  $('#p-recent').replaceChildren(el('div', { class: 'empty', text: L('Loading…') }));
  $('#p-usual').replaceChildren();
  $('#p-usual-sub').textContent = '';
  $('#p-combat').replaceChildren(el('div', { class: 'empty', text: L('Loading…') }));
  $('#pcb-sub').textContent = '';
  $('#p-extension-card').hidden = true;
  $('#p-extensionwide-card').hidden = true;
  for (const n of document.querySelectorAll('#view-player .extension-sec')) n.hidden = true;
  $('#p-badges').replaceChildren();
  $('#p-badges').hidden = true;
  $('#p-adv-card').hidden = true;
  adv.key = null;
  adv.drawn = null;
}

let playerReq = 0;

// On a network, how long they've played on each of its servers this season, longest first, as bars.
function renderPlayerBackends(list) {
  const box = $('#p-backends');
  const rows = BK.list.length > 1 ? list.filter((x) => bkOf(x.id)) : [];
  box.hidden = !rows.length;
  if (!rows.length) return box.replaceChildren();
  const most = Math.max(...rows.map((x) => x.secs));
  box.replaceChildren(el('div', { class: 'tile-label', text: L('Time on each server') }), ...rows.map((x) => {
    const b = bkOf(x.id);
    return el('div', { class: 'bk-split-row', style: `--bk:${b.color}` },
      el('span', { class: 'bk-tag', text: b.name }),
      el('span', { class: 'bk-bar', role: 'presentation' }, el('i', { style: `width:${Math.max(2, Math.round((x.secs / most) * 100))}%` })),
      el('span', { class: 'num', text: dur(x.secs) }));
  }));
}

async function showPlayer(uuid, { refresh = false } = {}) {
  showView('player');
  if (!refresh) window.scrollTo(0, 0);
  const switching = !refresh && state.playerShown !== uuid;
  const req = ++playerReq;
  if (switching) {
    state.playerShown = null;
    state.playerData = null;
    showPlayerLoading(uuid);
  }
  const [r, chatInfo] = await Promise.all([
    fetchPlayer(uuid, refresh),
    // the page still works if chat can't be loaded
    fetchPlayerChat(`uuid=${uuid}`, { events: true, fresh: refresh }).catch(() => null),
    refresh || !state.status ? loadStatus() : null,
  ]);
  if (req !== playerReq) return; // another player was opened meanwhile
  const { player } = r;
  knownNames.set(player.uuid, player.name);
  renderPlayerBackends(r.backends || []);
  setHead($('#p-head'), player.name);

  const sessions = r.sessions.map(([s, e, source]) => (source ? [s, e + r.poll_seconds, source] : [s, e + r.poll_seconds]));
  const lastTs = state.status.last?.ts;
  const isOnline = !archived() && lastTs != null && r.sessions.length && r.sessions.at(-1)[1] === lastTs;
  // the stretches of those sessions they were AFK for (src/stats/afk.js), and whether they are right now: the live list
  // knows at once, the last check within the minute
  const away = afkShown() ? (r.afk || []).map(([s, e]) => [s, e + r.poll_seconds]) : [];
  const awayTotal = away.reduce((n, [s, e]) => n + e - s, 0);
  const onNow = isOnline ? onlineNow().online.find((o) => o.uuid === player.uuid) : null;
  const afkSince = !isOnline || !afkShown() ? 0 : onNow ? onNow.afk || 0 : r.afk?.length && r.afk.at(-1)[1] === lastTs ? r.afk.at(-1)[0] : 0;

  let total = 0, longest = [0, null];
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const [s, e] of sessions) {
    const len = e - s;
    total += len;
    if (len > longest[0]) longest = [len, s];
    eachHourChunk(s, e, (h, secs) => {
      const info = hourInfo(h);
      grid[info.dow][info.hour] += secs;
    });
  }

  const status = $('#p-status');
  status.replaceChildren();
  if (afkSince) status.append(el('span', { class: 'badge badge-afk', text: L('AFK') }), L('since {time}', { time: fmt(afkSince, { hour: 'numeric', minute: '2-digit' }) }));
  else if (isOnline) status.append(el('span', { class: 'badge', text: L('Online') }), L('since {time}', { time: fmt(r.sessions.at(-1)[0], { hour: 'numeric', minute: '2-digit' }) }));
  else if (!archived() && onlineNow().vanished.some((o) => o.uuid === player.uuid)) {
    status.append(el('span', { class: 'badge badge-afk', title: L('Vanished in game: only this server’s admins see them here'), text: L('Vanished') }));
  } else if (r.sessions.length) status.append(L('Last seen {ago}', { ago: ago(r.sessions.at(-1)[1]) }));
  else status.append(L('Not seen this season'));
  if (player.first_seen) status.append(` · ${L('first seen {date}', { date: fmt(player.first_seen, { month: 'short', day: 'numeric', year: 'numeric' }) })}`);
  // what of theirs came from an import (src/admin/imports/plan.js), said quietly so it isn't taken for mcstats's own
  const imp = player.imported;
  const more = el('div', { class: 'p-status-more' }); // on a line of its own, under when they were seen
  if (imp) {
    more.append(el('span', { class: 'imp-tag', title: L('Imported history: Plan recorded it before mcstats was keeping track.'),
      text: imp.only ? L('All from {source}', { source: importedName(imp.source) })
        : L('Playtime before {date} from {source}', { source: importedName(imp.source), date: fmt(imp.to, { month: 'short', day: 'numeric', year: 'numeric' }) }) }));
  }
  if (player.nicknames?.length) more.append(`${imp ? ' · ' : ''}${L('Nicknames (from {source}): {names}', { source: 'Plan', names: player.nicknames.slice(0, 5).join(', ') })}`);
  if (more.childNodes.length) status.append(more);

  const weekAgo = nowSec() - 7 * 86400;
  let week = 0;
  for (const [s, e] of sessions) if (e > weekAgo) week += e - Math.max(s, weekAgo);

  const animate = live() && state.playerShown === player.uuid;
  if (state.playerShown !== player.uuid) pCtl.set(playerDefaultWindow());
  state.playerShown = player.uuid;
  state.playerData = { name: player.name, sessions, away, liveSession: isOnline ? sessions.at(-1) : null, chat: chatInfo, gear: r.gear, blocks: r.blocks ?? null, imported: player.imported ?? null };
  renderPlayerName();
  renderPlayerModel(player.name, r.gear);
  renderPlayerExtensions(player.name, r.gear);
  renderPlayerCombat(player.name).catch((e) => console.error('combat card:', e)).finally(() => playerJumpDone(player.uuid));
  renderPlayerAdvancements(player.name).catch((e) => console.error('advancements card:', e));
  setCounter($('#p-total'), dur(total), total, animate);
  $('#p-total-sub').textContent = L(archived() ? '{time} in the final 7 days' : '{time} in the last 7 days', { time: dur(week) });
  // how much of the total was really played, once any of it was AFK
  $('#p-total-afk').hidden = awayTotal < 60;
  $('#p-total-afk').textContent = awayTotal < 60 ? '' : `${L('{n} active', { n: dur(Math.max(0, total - awayTotal)) })} · ${L('{n} AFK', { n: dur(awayTotal) })}`;
  setCounter($('#p-sessions'), num(sessions.length), sessions.length, animate);
  $('#p-avg').textContent = sessions.length ? `${L('avg')} ${dur(total / sessions.length)}` : '';
  setCounter($('#p-longest'), dur(longest[0]), longest[0], animate);
  $('#p-longest-sub').textContent = longest[1] ? fmt(longest[1], { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  renderPlayerChatTile(animate);
  renderPlayerBlockTiles(animate);

  // A newly opened player fades in, with the activity bars rising from zero.
  const view = $('#view-player');
  view.classList.remove('is-loading');
  if (switching && !reducedMotion()) {
    view.classList.remove('reveal');
    void view.offsetWidth; // restart the animations
    view.classList.add('reveal');
    clearTimeout(showPlayer.revealTimer);
    showPlayer.revealTimer = setTimeout(() => view.classList.remove('reveal'), 900);
  }

  renderPlayerActivity(animate, 0, switching);
  renderWeekGrid($('#p-weekgrid'), grid, (v, label) => [
    { value: v ? dur(v) : L('Never'), label: v ? L('total') : null },
    { label },
  ], { animate });

  const usual = usualActivity(sessions);
  $('#p-usual').replaceChildren(usual.graph);
  $('#p-usual-sub').textContent = usual.sub;

  const recent = sessions.slice(-100).reverse();
  const root = $('#p-recent');
  if (!recent.length) {
    root.replaceChildren(el('div', { class: 'empty', text: L('No sessions yet.') }));
    return;
  }
  const tbody = el('tbody');
  recent.forEach(([s, e, source], i) => {
    const live = i === 0 && isOnline;
    const timeOpts = { hour: 'numeric', minute: '2-digit' };
    // how much of the session they were AFK for, in grey before its length
    const idle = away.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, e) - Math.max(a, s)), 0);
    tbody.append(el('tr', {},
      el('td', {}, fmt(s, { weekday: 'short', month: 'short', day: 'numeric' }), source ? ' ' : null, source ? fromTag(source) : null),
      el('td', { class: 'muted' }, `${fmt(s, timeOpts)} – `, live ? el('span', { class: 'badge', text: L('now') }) : fmt(e, timeOpts)),
      el('td', { class: 'num' }, idle >= 60 ? el('span', { class: 'sess-afk', text: L('{n} AFK', { n: dur(idle) }) }) : null, dur(e - s))
    ));
  });
  root.replaceChildren(el('table', {},
    el('thead', {}, el('tr', {}, el('th', { text: L('Date') }), el('th', { text: L('Time') }), el('th', { class: 'num', text: L('Length') }))),
    tbody
  ));
}

// The name as chat shows it, in its colors (or their real name), and their team.
function renderPlayerName() {
  const d = state.playerData;
  if (!d) return;
  $('#p-name').replaceChildren(...nameParts(d.chat?.display, d.name));
  document.title = `${shownName(d.name)} · ${SITE}`;
  const r = rosterOf(d.name);
  const team = $('#p-team');
  team.hidden = !r;
  if (r) {
    // their other name (the IGN when real names are shown, else the real name), when the roster has one that differs
    const other = nameMode === 'real' ? r.ign : r.name;
    team.replaceChildren(el('span', { class: `team-dot team-${r.team}` }),
      el('span', { class: `team-${r.team}`, text: teamLabel(r.team) }),
      ...(other && other.toLowerCase() !== d.name.toLowerCase() ? [el('span', { class: 'muted', text: `· ${other}` })] : []),
      ...extensions('playerTags', d.name, d.gear).flat().filter(Boolean));
  }
}

/* ---------- a player's advancements, as the game's advancements screen ---------- */

// The tree comes from the server mod with the game's own layout: x is the column, y the row.
// Drawn at twice the game's size: a 26-pixel frame every 28 pixels across and 27 down, joined by
// the game's elbow lines, on the tab's background. Hidden advancements only show once earned.
const ADV = { scale: 2, dx: 28, dy: 27, box: 26, pad: 9 };
const adv = { key: null, tab: recall('advTab') || null, data: null };
const advTexture = (path) => `${BASE}/api/mc/textures/${path}.png`;
let mcIcons = null;
// icon: { id, model?, dye?, trim?: { pattern, palette }, skull?, skullName? }; resolves once the picture is in (true) or it couldn't be drawn and is gone (false).
function setItemIcon(img, icon) {
  mcIcons ??= import('/js/shared/mcicons.js');
  // a player head's skin: its own, or (a head that only names its player) that player's, as the game looks it up
  const skin = icon.skull ? `${BASE}/api/skull/${icon.skull}` : icon.skullName ? `${BASE}/api/skin/${icon.skullName}` : undefined;
  const opts = { dye: icon.dye, trim: icon.trim, skin };
  return mcIcons.then((m) => m.itemIcon(icon.model || icon.id, opts).then((url) => url || (icon.model ? m.itemIcon(icon.id, opts) : null)))
    .then((url) => { if (url) img.src = url; else img.remove(); return !!url; })
    .catch(() => { img.remove(); return false; });
}

// The game's enchantment shimmer on an item's picture in a slot, as its item renderer draws it: the glint texture
// (at the game's strength: mcicons.js itemGlint) at 8 times the item's size, turned 10°, drifting across at the
// default Glint Speed (one way every 27.5 s, the other every 7.5 s), only where the picture is (masked by it) and
// added to its colors. It shows once the picture is in, and goes if it never comes. Liveview and the home page's
// Liveview example draw theirs the same way.
let glintPic = null;
function glintPicture() {
  glintPic ??= (mcIcons ??= import('/js/shared/mcicons.js')).then((m) => m.itemGlint()).then((url) => (url ? `url("${url}")` : null)).catch(() => null);
  return glintPic;
}
function itemGlint(img) {
  const g = el('i', { class: 'item-glint', 'aria-hidden': 'true' });
  const pictureIn = new Promise((resolve) => {
    if (img.complete && img.naturalWidth) resolve(true);
    else {
      img.addEventListener('load', () => resolve(true), { once: true });
      img.addEventListener('error', () => resolve(false), { once: true });
    }
  });
  Promise.all([pictureIn, glintPicture()]).then(([ok, glint]) => {
    if (!ok || !glint) { g.remove(); return; }
    const mask = `url("${img.src}")`;
    g.style.webkitMaskImage = mask;
    g.style.maskImage = mask;
    g.style.setProperty('--glint', glint);
    g.classList.add('on');
  });
  return g;
}

async function renderPlayerAdvancements(name) {
  const card = $('#p-adv-card');
  const mine = (state.playerAdvReq = (state.playerAdvReq || 0) + 1);
  const data = await api(`/api/advancements?name=${encodeURIComponent(name)}`).catch(() => null);
  if (mine !== state.playerAdvReq || state.playerData?.name !== name) return;
  if (!data?.tree?.length) { card.hidden = true; adv.key = null; return; }
  const key = JSON.stringify([name, data.ts, data.tree.length, data.done, data.part]);
  const only = state.playerData?.imported?.only ? state.playerData.imported : null;
  $('#adv-sub').textContent = only && !Object.keys(data.done || {}).length
    ? L('Unknown: their history is from {source}, which doesn’t record advancements.', { source: importedName(only.source) }) : advSummary(data);
  if (key === adv.key) return; // nothing new: leave the tab and the scroll position alone
  adv.key = key;
  adv.data = data;
  card.hidden = false;
  drawAdvancements();
}

// Which advancements show: all of them, except hidden ones nobody has earned (or earned past) yet.
function advShown(data) {
  const kids = new Map();
  for (const a of data.tree) if (a.parent) kids.set(a.parent, [...(kids.get(a.parent) || []), a]);
  const earnedBelow = (a) => a.id in data.done || (kids.get(a.id) || []).some(earnedBelow);
  return data.tree.filter((a) => !a.hidden || earnedBelow(a));
}
function advSummary(data) {
  const shown = advShown(data);
  const got = shown.filter((a) => a.id in data.done).length;
  return `${L('{n} of {total}', { n: num(got), total: num(shown.length) })} · ${data.ts ? L('updated {time}', { time: ago(data.ts) }) : L('not reported yet')}`;
}

function drawAdvancements() {
  hideTip(); // the advancement it was for is about to be redrawn
  const data = adv.data;
  const shown = advShown(data);
  const byId = new Map(shown.map((a) => [a.id, a]));
  const rootOf = (a) => { let r = a; for (let i = 0; i < 64 && r.parent && byId.has(r.parent); i++) r = byId.get(r.parent); return r; };
  const tabs = new Map(); // root id -> its advancements
  for (const a of shown) {
    const r = rootOf(a);
    if (r.parent) continue; // its root isn't in the tree: nowhere to draw it
    if (!tabs.has(r.id)) tabs.set(r.id, []);
    tabs.get(r.id).push(a);
  }
  // the game's own tabs first, in the game's order; then any a data pack adds
  const ORDER = ['story/root', 'nether/root', 'end/root', 'adventure/root', 'husbandry/root'];
  const rank = (id) => (ORDER.indexOf(id) + 1 || ORDER.length + 1);
  const ordered = [...tabs].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  if (!tabs.has(adv.tab)) adv.tab = ordered[0]?.[0];
  const fresh = adv.drawn !== `${state.playerData?.name}/${adv.tab}`; // a tab not on screen yet starts on its root
  adv.drawn = `${state.playerData?.name}/${adv.tab}`;

  $('#adv-tabs').replaceChildren(...ordered.map(([id, list]) => {
    const root = byId.get(id);
    const icon = el('img', { class: 'adv-tab-icon', alt: '', width: 16, height: 16 });
    setItemIcon(icon, root.icon);
    const b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(id === adv.tab), title: root.desc || null },
      icon, el('span', { text: root.title }),
      el('span', { class: 'adv-tab-n', text: `${list.filter((a) => a.id in data.done).length}/${list.length}` }));
    b.addEventListener('click', () => {
      if (adv.tab === id) return;
      adv.tab = id;
      remember('advTab', id);
      drawAdvancements();
    });
    return b;
  }));

  const list = tabs.get(adv.tab) || [];
  const root = byId.get(adv.tab);
  const { scale: S, dx, dy, box, pad } = ADV;
  const minX = Math.min(...list.map((a) => a.x)), minY = Math.min(...list.map((a) => a.y));
  const at = (a) => [Math.floor((a.x - minX) * dx) + pad, Math.floor((a.y - minY) * dy) + pad]; // in game pixels
  const w = Math.max(...list.map((a) => at(a)[0])) + box + pad, h = Math.max(...list.map((a) => at(a)[1])) + box + pad;

  const tree = $('#adv-tree');
  tree.style.width = `${w * S}px`;
  tree.style.height = `${h * S}px`;
  const view = $('#adv-view');
  view.style.backgroundImage = root?.bg ? `url("${advTexture(root.bg)}")` : '';

  // the lines: from the parent's middle to just past its frame, up or down, then to the child's middle
  const lines = sv('svg', { class: 'adv-lines', width: w * S, height: h * S, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  const paths = { line: [], got: [] };
  for (const a of list) {
    const p = a.parent && byId.get(a.parent);
    if (!p) continue;
    const [px, py] = at(p), [cx, cy] = at(a);
    const mid = px + box + 4.5;
    paths.line.push(`M${px + 13} ${py + 13.5}H${mid}V${cy + 13.5}H${cx + 13}`);
  }
  lines.append(sv('path', { class: 'adv-line-edge', d: paths.line.join('') }), sv('path', { class: 'adv-line', d: paths.line.join('') }));

  const frames = { task: 'task', goal: 'goal', challenge: 'challenge' };
  const nodes = list.map((a) => {
    const [x, y] = at(a);
    const done = a.id in data.done;
    const part = data.part[a.id];
    const node = el('button', {
      type: 'button', class: `adv-node${done ? ' done' : ''}`, style: `left:${x * S}px;top:${y * S}px`,
      'aria-label': `${a.title}: ${a.desc}. ${done ? L('Earned') : part ? L('{n} of {total}', { n: part.n, total: part.of }) : L('Not earned')}`,
    },
      el('img', { class: 'adv-frame', alt: '', src: advTexture(`gui/sprites/advancements/${frames[a.frame] || 'task'}_frame_${done ? 'obtained' : 'unobtained'}`) }));
    const icon = el('img', { class: 'adv-icon', alt: '' });
    setItemIcon(icon, a.icon);
    node.append(icon);
    const tipNode = () => {
      const when = done && data.done[a.id]
        ? L('Earned {date}', { date: fmt(data.done[a.id], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })
        : done ? L('Earned') : part && part.of > 1 ? L('In progress: {n}/{total}', { n: part.n, total: part.of }) : L('Not earned yet');
      return el('div', { class: `adv-tip${done ? ' done' : ''} adv-${a.frame}` },
        el('div', { class: 'adv-tip-title', text: a.title }),
        el('div', { class: 'adv-tip-body' },
          el('div', { class: 'adv-tip-desc', text: a.desc }),
          el('div', { class: 'adv-tip-when', text: `${a.frame === 'task' ? '' : `${a.frame === 'goal' ? L('Goal') : L('Challenge')} · `}${when}` })));
    };
    const show = (e) => showTip(e.clientX, e.clientY, [{ node: tipNode(), adv: true }]);
    node.addEventListener('pointerenter', show);
    node.addEventListener('pointermove', show);
    node.addEventListener('pointerleave', hideTip);
    node.addEventListener('focus', () => {
      const r = node.getBoundingClientRect();
      showTip(r.right - 14, r.top + 6, [{ node: tipNode(), adv: true }]);
    });
    node.addEventListener('blur', hideTip);
    return node;
  });
  tree.replaceChildren(lines, ...nodes);
  // like the game, a tab opens with its root in view: at the left, halfway down
  if (fresh && root) view.scrollTo(0, Math.max(0, (at(root)[1] + box / 2) * S - view.clientHeight / 2));
}

// Dragging the tree with a mouse moves it around, like in the game (touch already scrolls it).
{
  const view = $('#adv-view');
  let drag = null;
  view.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button) return;
    drag = { x: e.clientX, y: e.clientY, left: view.scrollLeft, top: view.scrollTop, moved: false };
  });
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    drag.moved = true;
    view.classList.add('dragging');
    hideTip();
    view.scrollLeft = drag.left - dx;
    view.scrollTop = drag.top - dy;
  });
  addEventListener('pointerup', () => {
    drag = null;
    view.classList.remove('dragging');
  });
}

// What a server's extensions put on a player's page: beside Combat (the Egg SMP extension: their egg), in the section
// after it, and on the line under their name (the MMOCore extension: their level and class).
function renderPlayerExtensions(name, gear) {
  const parts = extensions('playerCard', name, gear);
  $('#p-extension-card').hidden = !parts.length;
  $('#p-extension-body').replaceChildren(...parts);
  const wide = extensions('playerDetails', name, gear);
  $('#p-extensionwide-card').hidden = !wide.length;
  $('#p-extensionwide-body').replaceChildren(...wide);
  const badges = extensions('playerBadges', name, gear).flat().filter(Boolean); // (one with nothing to say answers null)
  $('#p-badges').hidden = !badges.length;
  $('#p-badges').replaceChildren(...badges);
  // the sections extensions add to the player page (the MMOCore extension: Money)
  for (const [id, , , , , ext] of LAYOUT_PAGES.player.sections) {
    if (!ext) continue;
    const node = EXTENSIONS.find((a) => a.id === ext)?.playerSection?.(id, name, gear) || null;
    const card = $(`#p-ext-${id}`);
    if (!card) continue;
    card.hidden = !node;
    card.querySelector('.extension-sec-body').replaceChildren(...(node ? [node] : []));
  }
}

// The player in 3D, wearing their armor, with their best weapon (public/js/shared/player3d.js). An extension may put
// something in the off hand, with particles around them.
let playerModel = null; // { key, abort, handle }
function clearPlayerModel() {
  if (!playerModel) return;
  playerModel.abort.abort();
  playerModel.handle?.dispose();
  playerModel = null;
  $('#p-model').replaceChildren();
}
// The weapon or tool picked from the list under the model, for this player (kept across refreshes
// while they still carry it; another player's page starts from their best one again).
let modelPick = null; // { name, key }
// Without a pick here, what the player chose in game (/mcstats view → Your Profile, mod 2.2.0), else their best.
function modelWeapon(name, gear) {
  const pick = modelPick?.name === name && carriedWeapons(gear).find((w) => w.key === modelPick.key);
  return pick ? pick.item : gear?.display?.mainhand || bestWeapon(gear);
}

// The particle effects a player can pick in game (src/stats/gear.js PARTICLES), as the model's aura
// (public/js/shared/player3d.js): [r, g, b] for the dust around them, [r2, g2, b2] for the ring's other half, and
// the particle that bursts out of it.
const PARTICLE_AURAS = {
  flame: [1, 0.55, 0.1, 1, 0.85, 0.3, 'flame'],
  heart: [1, 0.3, 0.4, 1, 0.65, 0.75, 'heart'],
  end_rod: [0.95, 0.95, 1, 0.8, 0.85, 1, 'end_rod'],
  enchant: [0.6, 0.45, 1, 0.85, 0.8, 1, 'enchant'],
  portal: [0.6, 0.2, 0.9, 0.85, 0.5, 1, 'portal'],
  firework: [1, 0.85, 0.4, 0.6, 0.85, 1, 'firework'],
  happy_villager: [0.35, 0.9, 0.35, 0.7, 1, 0.5, 'happy_villager'],
  snowflake: [0.85, 0.95, 1, 0.6, 0.8, 1, 'snowflake'],
  crit: [0.9, 0.9, 0.85, 0.75, 0.7, 0.55, 'crit'],
  electric_spark: [1, 0.95, 0.5, 0.6, 0.9, 1, 'electric_spark'],
  sculk_soul: [0.1, 0.55, 0.6, 0.4, 0.9, 0.95, 'sculk_soul'],
  crimson_spore: [0.8, 0.15, 0.25, 0.95, 0.45, 0.5, 'crimson_spore'],
  small_gust: [0.85, 0.9, 0.95, 0.65, 0.75, 0.9, 'small_gust'],
  nautilus: [0.2, 0.55, 0.9, 0.45, 0.85, 0.95, 'nautilus'],
  smoke: [0.35, 0.35, 0.35, 0.6, 0.6, 0.6, 'smoke'],
  ash: [0.3, 0.3, 0.3, 0.55, 0.5, 0.45, 'ash'],
  composter: [0.45, 0.75, 0.2, 0.7, 0.6, 0.3, 'composter'],
};
function renderPlayerModel(name, gear) {
  const card = $('#p-model-card');
  const extra = Object.assign({}, ...extensions('modelSpec', name, gear));
  const spec = {
    name,
    uuid: gear?.uuid ? gear.uuid.replace(/-/g, '') : null,
    own: gear?.skin || null, // the skin the server gives them (mod 2.13.0), before Mojang's by name
    armor: gear?.armor || {},
    // what they chose in game (/mcstats, mod 2.2.0) comes before an extension's
    offhand: gear?.display?.offhand ?? extra.offhand ?? null,
    aura: PARTICLE_AURAS[gear?.display?.particle] ?? extra.aura ?? null, // particles around them: [r, g, b, r2, g2, b2, accent particle] (player3d.js)
    // a particle effect they picked plays whatever they hold; an extension's only while the off hand holds something
    auraAlways: !!PARTICLE_AURAS[gear?.display?.particle],
  };
  // the held item changes in place (setMainhand), so it isn't part of what rebuilds the model
  const key = JSON.stringify(spec);
  const mainhand = modelWeapon(name, gear);
  renderModelNote(name, gear, mainhand);
  if (playerModel?.key === key) {
    const changed = !playerModel.mainhand !== !mainhand || (mainhand && gearKey(mainhand) !== gearKey(playerModel.mainhand));
    playerModel.mainhand = mainhand;
    if (changed) playerModel.handle?.setMainhand(mainhand);
    return; // the same look: leave it turning
  }
  clearPlayerModel();
  card.hidden = false;
  const abort = new AbortController();
  const mine = { key, abort, handle: null, mainhand };
  playerModel = mine;
  const box = $('#p-model');
  box.classList.add('loading');
  import('/js/shared/player3d.js')
    .then((m) => m.mountPlayer(box, { ...spec, mainhand, signal: abort.signal }))
    .then((handle) => {
      if (playerModel !== mine) return handle.dispose();
      mine.handle = handle;
      // picked from the list while it was loading
      if (mine.mainhand !== mainhand) handle.setMainhand(mine.mainhand);
    })
    .catch((err) => {
      console.error('3D model:', err);
      if (playerModel === mine) card.hidden = true; // no WebGL, or the library couldn't load
    })
    .finally(() => box.classList.remove('loading'));
}

// Under the model: the weapon in their hand as the game styles it (hover for its tooltip), with a
// list of everything else they carry next to it; any extension's line below; when it was reported.
function renderModelNote(name, gear, mainhand) {
  const note = $('#p-model-note');
  closeGearMenu();
  const rows = [];
  const all = carriedWeapons(gear);
  if (mainhand) {
    const look = gearItemLook(mainhand, gear?.styles);
    const label = itemTip(el('span', { class: 'msg-item p-weapon' }, ...mcRuns(look.name)), look.tip, look.note);
    const line = el('div', { class: 'p-model-held' }, label);
    if (all.length > 1) {
      const toggle = el('button', { type: 'button', class: 'p-gear-toggle', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
        title: L('All {n} weapons and tools they carry', { n: all.length }), 'aria-label': L('All {n} weapons and tools they carry', { n: all.length }) },
      el('span', { class: 'p-gear-count', text: all.length }), icon(['M4 6l4 4 4-4'], 12));
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        if (gearMenu.hidden) openGearMenu(toggle, name, gear, mainhand, all);
        else closeGearMenu();
      });
      line.append(toggle);
    }
    rows.push(line);
  }
  rows.push(...extensions('modelLines', name, gear).flat());
  const only = state.playerData?.imported?.only ? state.playerData.imported : null;
  const when = gear?.ts ? L('Gear updated {ago}', { ago: ago(gear.ts) })
    : only ? L('Gear: Unknown. Their history is from {source}, which doesn’t record gear.', { source: importedName(only.source) }) : L('No gear reported yet');
  note.replaceChildren(...rows, el('div', { class: 'muted p-model-when', text: when }));
}

// The list of everything they carry: each in its game colors (hover for its tooltip); picking one
// puts it in the model's hand.
const gearMenu = el('div', { class: 'gear-menu', role: 'menu', hidden: '' });
document.body.append(gearMenu);
// scrolled to its end, it keeps the wheel to itself: the page scrolling on would close it (public/js/shared/ui.js)
window.mcstatsUI?.holdScroll(gearMenu);
// and so does the find-a-player list in the top bar
window.mcstatsUI?.holdScroll($('#pfind-list'));
function closeGearMenu() {
  if (gearMenu.hidden) return;
  gearMenu.hidden = true;
  document.querySelector('.p-gear-toggle[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
  hideTip();
}
function openGearMenu(toggle, name, gear, current, all) {
  const currentKey = gearKey(current);
  gearMenu.replaceChildren(el('div', { class: 'gear-menu-head', text: L('Weapons and tools they carry') }), ...all.map((w, i) => {
    const look = gearItemLook(w.item, gear?.styles);
    const picked = w.key === currentKey;
    const row = el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(picked), class: `gear-row${picked ? ' picked' : ''}` },
      el('span', { class: 'gear-check' }, picked ? icon(['M3.5 8.5l3 3 6-7'], 12) : null),
      el('span', { class: 'gear-name msg-item' }, ...mcRuns(look.name)),
      el('span', { class: 'gear-sub muted', text: [w.item.name ? itemKind(w.item) : '', w.count > 1 ? `×${w.count}` : '', i === 0 ? L('best') : ''].filter(Boolean).join(' · ') }));
    // its tooltip beside the list, as in the chat log
    const show = () => {
      const r = row.getBoundingClientRect();
      showTip(r.right + 4, r.top + 12, [{ node: itemTipNode(look.tip, look.note) }]);
    };
    row.addEventListener('pointerenter', show);
    row.addEventListener('focus', () => { if (row.matches(':focus-visible')) show(); else hideTip(); });
    row.addEventListener('pointerleave', hideTip);
    row.addEventListener('click', () => {
      modelPick = { name, key: w.key };
      closeGearMenu();
      renderPlayerModel(name, gear);
      $('#p-model-note .p-gear-toggle')?.focus({ preventScroll: true });
    });
    return row;
  }));
  gearMenu.hidden = false;
  toggle.setAttribute('aria-expanded', 'true');
  const r = toggle.getBoundingClientRect();
  const { width, height } = gearMenu.getBoundingClientRect();
  gearMenu.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - width / 2, innerWidth - width - 8))}px`;
  gearMenu.style.top = `${r.bottom + 6 + height > innerHeight - 8 ? Math.max(8, r.top - height - 6) : r.bottom + 6}px`;
  (gearMenu.querySelector('.gear-row.picked') || gearMenu.querySelector('.gear-row'))?.focus({ preventScroll: true });
}
document.addEventListener('pointerdown', (e) => {
  if (!gearMenu.hidden && !gearMenu.contains(e.target) && !e.target.closest('.p-gear-toggle')) closeGearMenu();
});
gearMenu.addEventListener('keydown', (e) => {
  const rows = [...gearMenu.querySelectorAll('.gear-row')];
  const i = rows.indexOf(document.activeElement);
  if (e.key === 'Escape') { closeGearMenu(); $('#p-model-note .p-gear-toggle')?.focus(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
  }
});
window.addEventListener('scroll', (e) => { if (!gearMenu.hidden && !gearMenu.contains(e.target)) closeGearMenu(); }, { passive: true, capture: true });
window.addEventListener('resize', closeGearMenu);

// Chat messages sent, all time or today (the choice is remembered). A finished season shows its total.
const chatDataStartLabel = (ms) => {
  const t = Math.floor(ms / 1000);
  return `${fmt(t, { month: 'numeric', day: 'numeric' })} ${I18N ? fmt(t, { hour: 'numeric' }) : fmt(t, { hour: 'numeric' }).replace(/\s/g, '').toLowerCase()}`;
};
function renderPlayerChatTile(animate = false) {
  const c = state.playerData?.chat;
  const mode = archived() ? 'total' : $('#p-chat-mode').value;
  $('#p-chat-mode').hidden = archived();
  const node = $('#p-chat');
  if (!c) {
    node.textContent = '–';
    $('#p-chat-sub').textContent = L('Chat log unavailable');
    return;
  }
  const n = mode === 'today' ? c.today : c.total;
  // someone known only from an import (Plan doesn't record chat) and never seen by mcstats: not 0, unknown
  const imp = state.playerData?.imported;
  if (imp?.only && mode !== 'today' && !n) {
    node.textContent = L('Unknown');
    $('#p-chat-sub').textContent = L('{source} doesn’t record chat', { source: importedName(imp.source) });
    return;
  }
  setCounter(node, num(n), n, animate);
  $('#p-chat-sub').textContent = c.data_start ? L('data starts {date}', { date: chatDataStartLabel(c.data_start) }) : L('no chat logged yet');
}
// Blocks mined and placed: the game's own counts (mod 2.19.0, src/stats/gamestats.js), all time or since the viewer's midnight,
// each switch remembered like Chat messages'. All time is the game's whole count, from before mcstats too; today counts
// from when mcstats first heard their numbers.
function renderPlayerBlockTiles(animate = false) {
  const b = state.playerData?.blocks;
  for (const kind of ['mined', 'placed']) {
    const pick = $(`#p-${kind}-mode`);
    pick.hidden = archived();
    const mode = archived() ? 'total' : pick.value;
    const node = $(`#p-${kind}`), sub = $(`#p-${kind}-sub`);
    // someone known only from an import (Plan doesn't count blocks): not "not counted here", unknown
    const imp = state.playerData?.imported;
    if (!b && imp?.only && mode !== 'today') {
      delete node.dataset.text;
      delete node.dataset.value;
      node.textContent = L('Unknown');
      sub.textContent = L('{source} doesn’t record blocks', { source: importedName(imp.source) });
      continue;
    }
    if (!b) {
      delete node.dataset.text;
      delete node.dataset.value;
      node.textContent = '–';
      sub.textContent = L('not counted on this server yet');
      continue;
    }
    const n = mode === 'today' ? b[`${kind}_today`] : b[kind];
    setCounter(node, num(n), n, animate);
    const counting = b.since && b.since > startOfTodayTs();
    sub.textContent = mode !== 'today' ? L('all time, as the game counts')
      : counting ? L('counted from {time}', { time: fmt(b.since, { hour: 'numeric', minute: '2-digit' }) }) : L('since midnight');
  }
}
for (const kind of ['mined', 'placed']) {
  const key = kind === 'mined' ? 'playerMinedMode' : 'playerPlacedMode';
  $(`#p-${kind}-mode`).value = recall(key) === 'today' ? 'today' : 'total';
  $(`#p-${kind}-mode`).addEventListener('change', (e) => {
    remember(key, e.target.value);
    renderPlayerBlockTiles(true);
  });
}

$('#p-chat-mode').value = recall('playerChatMode') === 'today' ? 'today' : 'total';
$('#p-chat-mode').addEventListener('change', (e) => {
  remember('playerChatMode', e.target.value);
  renderPlayerChatTile(true);
});

// Bars of time played per hour or day, with the when-online strip underneath.
function renderPlayerActivity(animate = false, slide = 0, grow = false) {
  const d = state.playerData;
  if (!d) return;
  const w = pCtl.get();
  const r = resolveWindow(w);
  pCtl.sync();
  $('#pa-label').textContent = windowLabel(w, r, PLAYER_PRESETS);

  const hourly = w.unit === 'hour';
  const inWindow = d.sessions.filter(([a, e]) => e > r.from && a < r.to);
  const within = (spans) => r.buckets.map((b) => {
    let total = 0;
    for (const [a, e] of spans) {
      const overlap = Math.min(e, b.end) - Math.max(a, b.start);
      if (overlap > 0) total += overlap;
    }
    return total;
  });
  const secs = within(inWindow);
  // the part of each bar they were AFK for (its paler top), and the same stretches paler on the strip underneath
  const awayIn = (d.away || []).filter(([a, e]) => e > r.from && a < r.to);
  const idle = within(awayIn).map((x, i) => Math.min(x, secs[i]));
  $('#pa-legend').hidden = !afkShown();
  const hm = { hour: 'numeric', minute: '2-digit' };

  renderBars($('#p-heatmap'), {
    buckets: r.buckets,
    vals: secs.map((x) => (hourly ? x / 60 : x / 3600)),
    windowKey: windowKey(w),
    labels: hourly ? 'hour' : 'day',
    fmtTick: (v) => (hourly ? `${v}m` : `${v}h`),
    scale: hourly ? { ymax: 60, ystep: 15 } : null, // minutes per hour: always the full hour, for fair comparison
    dataStart: chartStart(),
    split: awayIn.length ? idle.map((x, i) => (x >= 30 && secs[i] > 0 ? [['', 1 - x / secs[i]], ['afk', x / secs[i]]] : null)) : null,
    describe: (i) => {
      const b = r.buckets[i];
      const when = hourly
        ? `${fmt(b.start, { weekday: 'short', month: 'short', day: 'numeric' })}, ${hourName(hourInfo(b.start).hour)}–${hourName(hourInfo(b.end).hour)}`
        : fmtDay(b.date);
      return [{ value: secs[i] ? dur(secs[i]) : L('Offline') },
        ...(idle[i] >= 30 ? [{ label: L('{n} active', { n: dur(secs[i] - idle[i]) }) }, { label: L('{n} AFK', { n: dur(idle[i]) }) }] : []),
        { label: when }];
    },
    strip: {
      intervals: inWindow,
      away: awayIn,
      describe: (t, iv) => {
        const when = fmt(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        if (state.dataStart && t < state.dataStart) return [{ value: L('No data') }, { label: when }];
        if (!iv && unrecordedAt(t)) return [{ value: L('Nothing recorded') }, { label: when }];
        if (!iv) return [{ value: L('Offline') }, { label: when }];
        const end = iv === d.liveSession ? L('now') : fmt(iv[1], hm);
        const idleAt = awayIn.find(([a, b]) => t >= a && t < b);
        return [
          idleAt ? { value: L('AFK'), color: 'var(--afk)' } : { value: L('Online'), color: 'var(--series-1)' },
          { label: when },
          ...(idleAt ? [{ label: `${L('AFK')} ${fmt(idleAt[0], hm)} – ${idleAt[1] >= iv[1] && iv === d.liveSession ? L('now') : fmt(idleAt[1], hm)} · ${dur(idleAt[1] - idleAt[0])}` }] : []),
          { label: `${L('Session')} ${fmt(iv[0], hm)} – ${end} · ${dur(iv[1] - iv[0])}` },
        ];
      },
    },
    chatStrip: d.chat && {
      events: d.chat.events.filter(([, ts]) => ts >= r.from * 1000 && ts < r.to * 1000),
      dataStart: d.chat.data_start ? d.chat.data_start / 1000 : null,
      onPick: (ev, x, y) => openChatPeek(ev, x, y),
    },
  }, { animate, slide, grow });
}

/* ---------- chat log ---------- */

const CHAT_PAGE = 100; // messages per request
const CHAT_KEEP = 1200; // most messages kept on the page; past this the far end is dropped (and reloads on demand)
const CHAT_GROUP_MS = 5 * 60_000; // one player's lines within this of each other share a name header
const CHAT_POLL_MS = 10_000;
const CHAT_CHECK_MS = 60_000; // the same while new lines are pushed here (live online list, below): only to be sure none was missed

// The newest chat message this browser has seen is kept for each server: every server numbers its own messages, so one
// server's number says nothing about another's.
const CHAT_SEEN_KEY = `mcs-chat-seen:${MCS.slug || ''}`;
const chat = {
  messages: [], // in time order: { id, ts (ms), kind, uuid, name, text }
  lines: [], // one per message, in order: { el, ts, id } — for finding what's on screen
  moreBefore: false,
  moreAfter: false, // the newest messages aren't loaded (after jumping back in time)
  maxId: 0, // newest message id seen, for live updates
  loading: null, // 'older' | 'newer' | 'jump' | 'switch' while a request is out
  gen: 0, // counts up when another of a network's servers is picked: what was asked for before that isn't used
  loaded: false,
  pinned: null, // a time picked on the graph; it stays the chat's time until the reader scrolls
  quietUntil: 0, // scroll events before this come from the page moving things, not the reader
  followUntil: 0, // until then the log is on its way to the bottom after sending (performance.now())
  bottomGap: 0, // distance from the bottom, kept when the log's height changes
  countedTo: null, // the newest message id the unread count takes in
  askedAt: 0, // when the server was last asked for what's new
  missed: false, // new lines came at a moment they couldn't be added: ask for them
  unread: 0, // player messages newer than the last one seen at the bottom of the log, per the server
  seenId: (() => { try { const v = Number(localStorage.getItem(CHAT_SEEN_KEY)); return v > 0 ? v : null; } catch { return null; } })(),
  newFrom: null, // messages after this id get a "New" divider (unread when the page was opened)
  t: null, // the time the chat is scrolled to (seconds)
  win: null, // the graph's window: the live 24h, or one whole day
  sessions: [],
  geom: null, // the graph's geometry from its last drawing
  graphReq: 0,
  onlineKey: '',
  pendingJump: null, // { id, ts, backend } to open the chat at, from a player's page or Combat
  whispers: [], // yours, and everyone's for admins who see them all, in time order: { id, ts (ms), sender, target, text, via, admins } (src/stats/whisper.js)
};
const chatScroll = $('#chat-scroll');

const clock = (t) => fmt(t, { hour: 'numeric', minute: '2-digit' });

function relativeDay(date, opts) {
  if (archived()) return fmtDay(date, opts);
  const today = todayStr();
  if (date === today) return L('Today');
  if (date === addDays(today, -1)) return L('Yesterday');
  return fmtDay(date, opts);
}
const cursorLabel = (t) => `${relativeDay(hourInfo(t).date, { weekday: 'short', month: 'short', day: 'numeric' })} · ${clock(t)}`;

// Links in chat become clickable (http/https only).
const URL_RE = /\bhttps?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'}]/gi;
function linkify(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(el('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer nofollow', text: m[0] }));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// Names as chat shows them, in the game's colors: exact on the light page (pale ones get a shadow),
// lightened where needed on the dark page (the CSS picks). Red and blue are the teams' own colors.
const nameColors = new Map(); // uuid -> color of the name itself, for chips and lists elsewhere
const mcCache = new Map();

function luminance([r, g, b]) {
  const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const toHex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

function mcStyle(hex) {
  let v = mcCache.get(hex);
  if (!v) {
    const n = parseInt(hex.slice(1), 16);
    const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    let dark = rgb;
    // dark page: lighten away from near-black
    for (let k = 0; k <= 1 && contrast(luminance(dark), 0.01) < 4; k += 0.05) dark = rgb.map((c) => c + (255 - c) * k);
    // light page: the exact color; ones too pale to read on white (white, yellow, aqua) get
    // Minecraft's own text shadow, the same color at a quarter brightness
    const shadow = contrast(luminance(rgb), 0.96) < 2 ? `1px 1px 0 ${toHex(rgb.map((c) => c / 4))}` : 'none';
    // the game's red and blue are the two teams: those take the team's color, as the leaderboards
    // do, on either page (the game's own red and blue look off beside them)
    const team = { '#ff5555': 'red', '#5555ff': 'blue' }[hex.toLowerCase()];
    v = team ? `--cl:var(--team-${team});--cs:none;--cd:var(--team-${team})` : `--cl:${hex};--cs:${shadow};--cd:${toHex(dark)}`;
    mcCache.set(hex, v);
  }
  return v;
}

function colorName(node, uuid, ign) {
  if (ign && rosterOf(ign) && teamUse.names) { // on a team: the team's color, as everywhere else
    node.classList.remove('mc');
    node.removeAttribute('style');
    node.classList.add('team', `team-${rosterOf(ign).team}`);
    return node;
  }
  const c = nameColors.get(uuid);
  if (c) { node.classList.add('mc'); node.setAttribute('style', mcStyle(c)); }
  return node;
}

const displayText = (m) => (m.display ? m.display.map((p) => p.t).join('') : m.name || 'Server');

// Admins send chat from the dashboard without a player name; a yellow tag stands in for it.
const adminTag = () => el('span', { class: 'msg-name msg-admin', text: L('Admin'), title: L('Sent by an admin from this dashboard') });

function chatName(m) {
  if (m.via === 'admin') return adminTag();
  return chatNameTag(chatNameNode(m), m.name);
}
function chatNameNode(m) {
  const parts = m.display
    ? swapParts(m.display, m.name).map((p) => (p.c ? el('span', { class: 'mc', style: mcStyle(p.c), text: p.t }) : p.t))
    : [m.name ? shownName(m.name) : 'Server'];
  // without the game's own styling of the name (one still being sent, or logged without it): the team's color, as everywhere else
  if (m.uuid && !m.pending) knownNames.set(m.uuid, m.name);
  if (!m.display && m.name && rosterOf(m.name)) return teamName(m.uuid ? playerLink(el('a', { class: 'msg-name' }, ...parts), m.uuid, m.name) : el('span', { class: 'msg-name' }, ...parts), m.name);
  if (!m.uuid) return el('span', { class: 'msg-name' }, ...parts);
  const own = m.display?.find((p) => p.c && p.t.includes(m.name));
  if (own) nameColors.set(m.uuid, own.c);
  return playerLink(el('a', { class: 'msg-name' }, ...parts), m.uuid, m.name);
}

// A link to a player that opens their card (plain click) or their page (new tab, etc.).
// Without a uuid (a name only seen in a message), the card looks the name up.
function playerLink(a, uuid, name) {
  a.href = uuid ? `#/player/${uuid}` : '#';
  a.dataset.card = '';
  if (uuid) {
    a.dataset.uuid = uuid;
    a.addEventListener('pointerenter', () => prefetchPlayer(uuid));
  } else a.dataset.name = name;
  return a;
}

const uuidForName = (name) => {
  const lower = name.toLowerCase();
  for (const [uuid, n] of knownNames) if (n && n.toLowerCase() === lower) return uuid;
  return null;
};

// A whole message as the game styles it (deaths, advancements): every player named in it is a
// link in their own colors, and item or advancement names keep theirs.
function richText(m) {
  const out = [];
  const pieces = m.rich;
  const colored = (p, t = p.t) => (p.c ? el('span', { class: 'mc', style: mcStyle(p.c), text: t }) : t);
  // The weapon's name: marked by the server mod (w); in older messages, the [bracketed] part of a death.
  let itemFrom = -1, itemTo = -1;
  if (!pieces.some((p) => p.w) && (m.kind === 'death' || m.kind === 'advancement')) { // (or the advancement's name)
    itemFrom = pieces.findIndex((p) => !p.p && p.t.trimStart().startsWith('['));
    if (itemFrom >= 0) {
      itemTo = pieces.findIndex((p, k) => k >= itemFrom && p.t.trimEnd().endsWith(']'));
      if (itemTo < 0 || pieces.slice(itemFrom, itemTo + 1).some((p) => p.p)) itemFrom = itemTo = -1;
    }
  }
  const isItem = (k) => pieces[k].w || (k >= itemFrom && k <= itemTo);
  for (let i = 0; i < pieces.length;) {
    const who = pieces[i].p;
    if (who) {
      const run = [];
      while (i < pieces.length && pieces[i].p === who) run.push(pieces[i++]);
      const uuid = who === m.name ? m.uuid : uuidForName(who);
      const shown = (t) => (shownName(who) === who ? noTag(t) : noTag(t).replace(who, shownName(who)));
      out.push(playerLink(el('a', { class: 'msg-name' }, ...run.map((p) => colored(p, shown(p.t)))), uuid, who));
    } else if (isItem(i)) {
      const run = [];
      while (i < pieces.length && !pieces[i].p && isItem(i)) run.push(pieces[i++]);
      out.push(m.kind === 'advancement' ? advSpan(run, m) : itemSpan(run));
    } else out.push(colored(pieces[i++]));
  }
  return out;
}

// An advancement named in a message. Hovering (or focusing, or tapping) shows it as the advancements
// box on a player's page does: its name, what it's for, and when this player earned it (the message's
// time). The tree, the same for everyone, is fetched the first time one is pointed at.
let advTree = null;
function advSpan(run, m) {
  const node = el('span', { class: 'msg-item has-tip', tabindex: '0' }, ...mcRuns(run));
  const title = run.map((p) => p.t).join('').trim().replace(/^\[|\]$/g, '');
  const frame = /challenge/.test(m.text) ? 'challenge' : /goal/.test(m.text) ? 'goal' : 'task';
  let over = false;
  const show = async (x, y) => {
    over = true;
    advTree ??= api(`/api/advancements?name=${encodeURIComponent(m.name || '')}`).then((d) => d.tree || []).catch(() => { advTree = null; return []; });
    const tree = await advTree;
    if (!over) return;
    const a = tree.find((n) => n.title === title && n.frame === frame) || tree.find((n) => n.title === title) || { title, desc: '', frame };
    const when = L('Earned {date}', { date: fmt(m.ts / 1000, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) });
    showTip(x, y, [{ adv: true, node: el('div', { class: `adv-tip done adv-${a.frame}` },
      el('div', { class: 'adv-tip-title', text: a.title }),
      el('div', { class: 'adv-tip-body' },
        a.desc ? el('div', { class: 'adv-tip-desc', text: a.desc }) : null,
        el('div', { class: 'adv-tip-when', text: `${a.frame === 'task' ? '' : `${a.frame === 'goal' ? L('Goal') : L('Challenge')} · `}${when}` }))) }]);
  };
  const hide = () => { over = false; hideTip(); };
  node.addEventListener('pointerenter', (e) => show(e.clientX, e.clientY));
  node.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
  node.addEventListener('pointerleave', hide);
  node.addEventListener('focus', () => { const r = node.getBoundingClientRect(); show(r.left + 8, r.bottom); });
  node.addEventListener('blur', hide);
  return node;
}

// An item named in a message, a little bolder like the players' names. Hovering (or tapping) shows
// its tooltip as in game, when the server mod sent one.
function itemSpan(run) {
  const node = el('span', { class: 'msg-item' }, ...mcRuns(run));
  const lines = run.find((p) => p.i)?.i;
  if (lines) itemTip(node, lines);
  return node;
}
const mcRuns = (run) => run.map((p) => (p.c ? el('span', { class: 'mc', style: mcStyle(p.c), text: unkey(p.t) }) : unkey(p.t)));
// The server writes a name it has no translation for as its key: a datapack's or plugin's own enchantment comes
// through as "enchantment.minecraft.lifesteal". Shown the way the game would name it ("Lifesteal") instead, its
// last part in words; a level past the game's own (X) comes as "enchantment.level.12" and is shown as the number.
const KEY_RE = /\b(?:enchantment|effect|item|block|entity|attribute\.name|biome|trim_material|trim_pattern|instrument|painting|jukebox_song)\.[a-z0-9_-]+(?:\.[a-z0-9_-]+)*/g;
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const unkey = (t) => (typeof t === 'string' && t.includes('.') ? t.replace(/\benchantment\.level\.(\d+)\b/g, (_, n) => ROMAN[n] || n)
  .replace(KEY_RE, (k) => k.split('.').pop().split(/[_-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')) : t);
const unkeyLines = (lines) => lines.map((l) => l.map((p) => (p.t && p.t.includes('.') ? { ...p, t: unkey(p.t) } : p)));
// The game's own font (public/js/shared/mcfont.js), fetched the first time an item's tooltip may show. Until it's in, or if
// it can't be had, tooltips are text in the game's colors instead.
let mcFont = null;
let mcFontLoad = null;
function wantMcFont() {
  mcFontLoad ??= import('/js/shared/mcfont.js').then((m) => m.loadFont().then(() => { mcFont = m; })).catch(() => {});
}
// An item's tooltip as the game draws it (lines of { t, c?, i? } pieces), with an optional note under it: a
// picture of it in the game's font and box, with its words beside it for screen readers.
function itemTipNode(lines, note) {
  wantMcFont();
  lines = unkeyLines(lines);
  const pic = mcFont?.tooltipPicture(lines);
  if (!pic) return itemTipText(lines, note);
  return el('div', { class: 'item-tip mc-drawn' },
    el('img', { src: pic.url, width: pic.width, height: pic.height, alt: '' }),
    el('div', { class: 'sr-only', text: lines.map((l) => l.map((p) => p.t).join('')).join('\n') }),
    note ? el('div', { class: 'it-note', text: note }) : null);
}
const itemTipText = (lines, note) => el('div', { class: 'item-tip' },
  ...lines.map((line, k) => el('div', { class: `it-line${k ? '' : ' it-name'}` },
    ...(line.length ? line.map((p) => el('span', { style: `${p.c ? `color:${p.c};` : ''}${p.i ? 'font-style:italic' : ''}`, text: p.t })) : ['\u00a0']))),
  note ? el('div', { class: 'it-note', text: note }) : null);
// Hovering (or focusing, or tapping) the node shows it.
function itemTip(node, lines, note) {
  wantMcFont();
  node.classList.add('has-tip');
  node.tabIndex = 0;
  const tipNode = () => itemTipNode(lines, note);
  const show = (e) => showTip(e.clientX, e.clientY, [{ node: tipNode() }]);
  node.addEventListener('pointerenter', show);
  node.addEventListener('pointermove', show);
  node.addEventListener('pointerleave', hideTip);
  node.addEventListener('focus', () => {
    const r = node.getBoundingClientRect();
    showTip(r.left, r.top, [{ node: tipNode() }]);
  });
  node.addEventListener('blur', hideTip);
  return node;
}

const chatAvatar = (m, size) => (m.name && (m.uuid || m.kind !== 'say')
  ? headImg(m.name, size, { width: size, height: size, class: 'chat-head' })
  : el('span', { class: 'logo chat-logo', style: `width:${size}px;height:${size}px` }));

const SYS_ICONS = {
  join: ['M7 4.5 10.5 8 7 11.5', 'M2.5 8h8', 'M9.5 2.5h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3'],
  leave: ['M10.5 4.5 14 8l-3.5 3.5', 'M6 8h8', 'M6.5 2.5h-3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3'],
  death: ['M3 7.2a5 5 0 0 1 10 0v2.3l-1.5 1v2.5h-7v-2.5L3 9.5z', 'M6.2 7.8h.01', 'M9.8 7.8h.01', 'M7 13v-1.5M9 13v-1.5'],
  advancement: ['M8 2.2l1.75 3.6 3.95.55-2.87 2.78.69 3.92L8 11.2l-3.52 1.85.69-3.92L2.3 6.35l3.95-.55z'],
  server: ['M8 2.2v5.3', 'M4.6 4.4a5 5 0 1 0 6.8 0'],
  system: ['M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z', 'M8 7.4v3.6', 'M8 5.1h.01'],
};

// What such a line says, with who it's about leading to their page.
function lineParts(m) {
  // Join and leave lines are all yellow in game, which would tint the name; those use the name's own colors.
  if (m.rich && m.kind !== 'join' && m.kind !== 'leave') return richText(m);
  if (m.name && m.text.startsWith(displayText(m))) return [chatName(m), m.text.slice(displayText(m).length)];
  if (m.name && m.text.startsWith(m.name)) return [chatName({ ...m, display: null }), m.text.slice(m.name.length)];
  return [noTag(m.text)];
}

// Joins, leaves, deaths, advancements, /me and server messages: one line each.
function sysRow(m) {
  const lead = m.kind === 'emote' ? chatAvatar(m, 16) : icon(SYS_ICONS[m.kind] || SYS_ICONS.system, 14);
  const body = el('div', { class: 'sys-text' });
  if (m.kind === 'emote') body.append(chatName(m), ' ', el('i', {}, ...linkify(m.text)));
  else body.append(...lineParts(m));
  if (m.kind === 'death' && m.attr_note && m.killer) body.append(byNote(m.killer));
  const where = bkTag(m.backend);
  if (where) body.append(' ', where);
  return el('div', { class: `msg-sys sys-${m.kind}` },
    el('span', { class: 'msg-lead' }, lead), body, el('time', { class: 'msg-time', text: clock(m.ts / 1000) }));
}

// On a network, a player leaving one server and joining another a moment later moved between them (through the
// proxy): one line for the two. { to: leave id -> the join, skip: the joins folded in }
const MOVE_MS = 15_000;
function chatMoves() {
  const to = new Map(), skip = new Set();
  if (BK.list.length < 2 || BK.on != null) return { to, skip };
  if (search.shown) return { to, skip }; // (every line that was found is shown as it is)
  const ms = chat.messages;
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i];
    if (m.kind !== 'leave' || !m.name) continue;
    for (let j = i + 1; j < ms.length && ms[j].ts - m.ts <= MOVE_MS; j++) {
      const n = ms[j];
      if (n.kind === 'join' && n.name === m.name && (n.backend ?? '') !== (m.backend ?? '') && !skip.has(n.id)) {
        to.set(m.id, n);
        skip.add(n.id);
        break;
      }
    }
  }
  return { to, skip };
}
function movedRow(m, join) {
  const a = bkOf(m.backend), b = bkOf(join.backend);
  const body = el('div', { class: 'sys-text sys-moved' }, chatName({ ...m, display: null }), ' ',
    L('went from {from} to {to}', { from: a?.name || m.backend || '?', to: b?.name || join.backend || '?' }));
  return el('div', { class: 'msg-sys sys-join' },
    el('span', { class: 'msg-lead' }, icon(SYS_ICONS.join || SYS_ICONS.system, 14)), body, el('time', { class: 'msg-time', text: clock(join.ts / 1000) }));
}

// "(by name)" after a death an admin attributed, when they chose to show it
const byNote = (name) => el('em', { class: 'by-note', text: ` ${L('(by {name})', { name })}` });

// A run of messages from one player: head and name once, then their lines.
function msgGroup(m) {
  const head = chatAvatar(m, 24);
  const lead = m.uuid
    ? playerLink(el('a', { class: 'msg-lead', tabindex: '-1', 'aria-hidden': 'true' }, head), m.uuid, m.name)
    : el('span', { class: 'msg-lead' }, head);
  return el('div', { class: 'msg-group' }, lead, el('div', { class: 'msg-body' },
    el('div', { class: 'msg-meta' },
      chatName(m),
      m.kind === 'say' ? el('span', { class: 'msg-tag', text: '/say' }) : null,
      m.via === 'web' ? el('span', { class: 'msg-tag', text: 'web', title: L('Sent from this dashboard') })
        : m.via === 'discord' ? el('span', { class: 'msg-tag', text: 'discord', title: L('Sent from Discord') }) : null,
      bkTag(m.backend),
      el('time', { class: 'msg-time', text: clock(m.ts / 1000) }))));
}

const chatLine = (m) => el('div', { class: 'msg-line' },
  el('time', { class: 'msg-gutter', 'aria-hidden': 'true', text: clock(m.ts / 1000).replace(/\s?[AP]M$/, '') }),
  ...linkify(m.text));

// Your whispers that fall within the stretch of the log that's loaded.
function shownWhispers() {
  if (!chat.loaded || search.shown || !chat.whispers.length) return [];
  const first = chat.messages[0], last = chat.messages.at(-1);
  return chat.whispers.filter((w) => (!chat.moreBefore || !first || w.ts >= first.ts) && (!chat.moreAfter || !last || w.ts <= last.ts));
}

const isMe = (sender) => {
  const me = compose.me;
  return !!me && (sender === '@admin' ? !!me.admin : !!me.ign && sender.toLowerCase() === me.ign.toLowerCase());
};

// A name in a whisper: an admin's yellow tag, or the player in their team's color (opens their card).
const whisperName = (n) => (n === '@admin' ? adminTag() : playerLink(teamName(el('a', { class: 'msg-name', text: shownName(n) }), n), null, n));

// As the game shows them: "You whisper to Name: text" and "Name whispers to you: text"; for an admin who sees everyone's,
// "Name → Name: text".
function whisperRow(w) {
  const mine = isMe(w.sender);
  if (!mine && !isMe(w.target)) {
    return el('div', { class: 'msg-sys sys-whisper', title: LA('A whisper between these two. You see it because admins can see all whispers here.') },
      el('span', { class: 'msg-lead' }, icon(WHISPER_ICON, 14)),
      el('div', { class: 'sys-text' }, whisperName(w.sender), ' → ', whisperName(w.target), ': ', ...linkify(w.text)),
      el('time', { class: 'msg-time', text: clock(w.ts / 1000) }));
  }
  const other = mine ? w.target : w.sender;
  const body = el('div', { class: 'sys-text' },
    ...(mine ? [`${L('You whisper to')} `, whisperName(w.target)] : [whisperName(w.sender), ` ${L('whispers to you')}`]), ': ', ...linkify(w.text));
  const name = other === '@admin' ? L('the admin') : shownName(other);
  return el('div', { class: 'msg-sys sys-whisper', title: w.admins ? L('You, {name} and the server’s admins can see this', { name }) : L('Only you and {name} can see this', { name }) },
    el('span', { class: 'msg-lead' }, icon(WHISPER_ICON, 14)), body,
    el('time', { class: 'msg-time', text: clock(w.ts / 1000) }));
}
const WHISPER_ICON = ['M4.5 7V5.5a3.5 3.5 0 0 1 7 0V7', 'M3.5 7h9v6.5h-9z'];

// A date floating at the top of a scrolling log while what's at its top is from another day than
// today: the day of the last day line ([data-day]) that has scrolled up past the top.
function dayBadge(scroller) {
  const label = el('span', { class: 'day-badge' });
  const wrap = el('div', { class: 'day-badge-wrap', 'aria-hidden': 'true', hidden: '' }, label);
  scroller.prepend(wrap);
  let queued = false;
  const update = () => {
    queued = false;
    if (!scroller.isConnected || !scroller.offsetParent) return;
    const top = scroller.getBoundingClientRect().top + 6;
    let day = null;
    for (const sep of scroller.querySelectorAll('[data-day]')) {
      if (sep.getBoundingClientRect().bottom > top) break;
      day = sep.dataset.day;
    }
    wrap.hidden = !day || day === todayStr();
    if (!wrap.hidden) label.textContent = relativeDay(day, { weekday: 'short', month: 'short', day: 'numeric' });
  };
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  scroller.addEventListener('scroll', soon, { passive: true });
  return { update: soon };
}
const chatDayBadge = dayBadge(chatScroll);

function renderChat(fresh = new Set(), freshWhispers = new Set()) {
  const frag = document.createDocumentFragment();
  chat.lines = [];
  let prev = null, group = null, day = null;
  const dayBreak = (ts) => {
    const d = hourInfo(ts / 1000).date;
    if (d === day) return;
    frag.append(el('div', { class: 'chat-day', role: 'separator', 'data-day': d },
      el('span', { text: relativeDay(d, { weekday: 'long', month: 'long', day: 'numeric' }) })));
    day = d;
    group = null;
  };
  const whispers = shownWhispers();
  let wi = 0;
  const putWhispers = (until) => {
    while (wi < whispers.length && whispers[wi].ts <= until) {
      const w = whispers[wi++];
      dayBreak(w.ts);
      const row = whisperRow(w);
      row.dataset.w = w.id;
      if (freshWhispers.has(w.id)) row.classList.add('msg-new');
      frag.append(row);
      group = null;
    }
  };
  settlePending();
  const moves = chatMoves(), found = search.shown;
  for (const m of found ? search.results : [...chat.messages, ...pendingMessages()]) {
    if (moves.skip.has(m.id)) continue;
    putWhispers(m.ts);
    dayBreak(m.ts);
    if (m.kind === 'whisper') { // (among the ones found)
      const row = whisperRow(m);
      markFound(row, found);
      row.append(foundGo(m));
      frag.append(row);
      chat.lines.push({ el: row, ts: m.ts, id: m.id });
      continue;
    }
    // what was unread when the page opened starts under a "New" line
    if (!found && chat.newFrom != null && prev && prev.id <= chat.newFrom && m.id > chat.newFrom) {
      frag.append(el('div', { class: 'chat-new', role: 'separator' }, el('span', { text: L('New') })));
      group = null;
    }
    let node;
    if (m.kind === 'chat' || m.kind === 'say') {
      const opens = !group || prev.kind !== m.kind || prev.name !== m.name || prev.via !== m.via || (prev.backend ?? '') !== (m.backend ?? '') || m.ts - prev.ts > CHAT_GROUP_MS;
      if (opens) {
        group = msgGroup(m);
        if (found) markFound(group, found);
        frag.append(group);
      }
      node = chatLine(m);
      group.lastChild.append(node);
      if (m.pending) {
        // what you just sent, in its place in the log: grey and slanted until the server says it's shown in game
        const p = m.pending;
        if (!p.sent) {
          node.classList.add('msg-sending');
          node.append(el('span', { class: 'msg-status', text: L('sending…') }));
        }
        if (p.fresh) (opens ? group : node).classList.add('msg-new');
        p.fresh = false;
        prev = m;
        continue;
      }
    } else {
      group = null;
      node = moves.to.has(m.id) ? movedRow(m, moves.to.get(m.id)) : sysRow(m);
      frag.append(node);
    }
    if (found) { markFound(node, found); node.append(foundGo(m)); }
    if (fresh.has(m.id)) node.classList.add('msg-new');
    node.dataset.chatId = m.id;
    if (m.kind === 'death') node.dataset.death = '1';
    chat.lines.push({ el: node, ts: m.ts, id: m.id });
    prev = m;
  }
  putWhispers(Infinity);
  $('#chat-list').replaceChildren(frag);
  renderChatEdge();
  chatDayBadge.update();
}

function renderChatEdge() {
  const top = $('#chat-top');
  if (!chat.loaded) top.replaceChildren(el('div', { class: 'chat-note loading', text: L('Loading chat…') }));
  else if (search.shown) {
    top.replaceChildren(...(!search.results.length ? [el('div', { class: 'chat-empty' }, el('strong', { text: L('No messages found.') }))]
      : search.loading ? [el('div', { class: 'chat-note loading', text: L('Loading older messages…') })] : []));
  } else if (!chat.messages.length && !shownWhispers().length) {
    // (the chat log comes from the mcstats.live mod: a server that has never had it is told to install it)
    top.replaceChildren(el('div', { class: 'chat-empty' },
      el('strong', { text: L('No chat yet') }),
      ...(modNeverSeen()
        ? [el('div', { text: L('Install the mcstats.live mod on the Minecraft server for its chat to show up here.') }),
          el('a', { class: 'btn chat-empty-btn', href: '/mod', text: L('Get the mod') })]
        : [el('div', { text: L('Messages show up here as players chat in game.') })])));
  } else if (chat.loading === 'older') top.replaceChildren(el('div', { class: 'chat-note loading', text: L('Loading older messages…') }));
  else if (!chat.moreBefore) {
    // history imported from elsewhere (src/admin/imports/plan.js) reaches back further than the chat does: say the chat
    // from then wasn't recorded, rather than that nobody talked
    const imp = state.status?.imported;
    const first = chat.messages?.[0]?.ts ? chat.messages[0].ts / 1000 : state.dataStart;
    // when mcstats itself began: the end of the silence that follows the imported history, if there is one
    const began = imp ? Math.min(first ?? Infinity, (state.status?.unrecorded || []).find(([, b]) => b >= imp.to)?.[1] ?? imp.to) : null;
    top.replaceChildren(imp && imp.from < (first ?? Infinity)
      ? el('div', { class: 'chat-note chat-unrecorded' }, L('This is the start of the chat log.'), ' ',
        L('Chat before {date} wasn’t recorded (history imported from {source}).', { date: fmt(began, { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }), source: importedName(imp.source) }))
      : el('div', { class: 'chat-note', text: L('This is the start of the chat log.') }));
  }
  else top.replaceChildren();
}

const fromBottom = () => chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight;

// Scrolls made by the page itself don't count as the reader scrolling.
function setScroll(top) {
  chat.quietUntil = performance.now() + 250;
  chatScroll.scrollTop = top;
}

// The last message at least partly on screen: the time the chat is scrolled to.
function lastVisibleLine() {
  const lines = chat.lines;
  if (!lines.length) return null;
  const bottom = chatScroll.scrollTop + chatScroll.clientHeight - 6;
  let lo = 0, hi = lines.length - 1, found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].el.offsetTop < bottom) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return lines[found];
}

// Keeps the bottom line where it is while messages are added or removed around it.
function chatAnchor() {
  const line = lastVisibleLine();
  return line && { id: line.id, off: line.el.offsetTop - chatScroll.scrollTop };
}
function restoreAnchor(a) {
  const line = a && chat.lines.find((l) => l.id === a.id);
  if (line) setScroll(line.el.offsetTop - a.off);
}

async function loadChatLatest() {
  const gen = chat.gen;
  const res = await api(`/api/chat?limit=${CHAT_PAGE}`);
  if (gen !== chat.gen) return;
  Object.assign(chat, {
    messages: res.messages, moreBefore: res.more_before, moreAfter: false,
    maxId: res.max_id, loaded: true, pinned: null,
  });
  if (search.shown) { if (search.back) search.back.bottom = true; return; } // (the log is showing what was found: it's there when that closes)
  renderChat();
  setScroll(chatScroll.scrollHeight);
  chat.bottomGap = 0;
}

async function loadOlder() {
  if (search.shown) return findOlder();
  if (chat.loading || !chat.moreBefore || !chat.messages.length) return;
  chat.loading = 'older';
  renderChatEdge();
  const gen = chat.gen;
  try {
    const first = chat.messages[0];
    const res = await api(`/api/chat?before=${first.ts}:${first.id}&limit=${CHAT_PAGE}`);
    if (gen !== chat.gen) return;
    const anchor = chatAnchor();
    chat.messages = res.messages.concat(chat.messages);
    chat.moreBefore = res.more_before;
    whispersBetween(chat.messages[0].ts, first.ts);
    if (chat.messages.length > CHAT_KEEP) {
      chat.messages.length = CHAT_KEEP;
      chat.moreAfter = true;
    }
    chat.loading = null;
    renderChat();
    restoreAnchor(anchor);
  } finally {
    if (gen === chat.gen) { chat.loading = null; renderChatEdge(); }
  }
  fillChat();
}

async function loadNewer() {
  if (search.shown || chat.loading || !chat.moreAfter || !chat.messages.length) return;
  chat.loading = 'newer';
  const gen = chat.gen;
  try {
    const last = chat.messages.at(-1);
    const res = await api(`/api/chat?after=${last.ts}:${last.id}&limit=${CHAT_PAGE}`);
    if (gen !== chat.gen) return;
    const anchor = chatAnchor();
    chat.messages = chat.messages.concat(res.messages);
    chat.moreAfter = res.more_after;
    chat.maxId = Math.max(chat.maxId, res.max_id);
    whispersBetween(last.ts, chat.messages.at(-1).ts);
    if (chat.messages.length > CHAT_KEEP) {
      chat.messages.splice(0, chat.messages.length - CHAT_KEEP);
      chat.moreBefore = true;
    }
    renderChat();
    restoreAnchor(anchor);
  } finally {
    if (gen === chat.gen) chat.loading = null;
  }
  updateChatJump();
}

// Loads more while the log doesn't fill its box (or the reader is near an end).
function fillChat() {
  if (chatScroll.scrollTop < 600) loadOlder().catch((e) => showError(e.message));
  if (fromBottom() < 600) loadNewer().catch((e) => showError(e.message));
}

// The graph jumps the chat: messages up to that moment end at the bottom of the log.
// With an id (a search result, a message picked on a player's page), that message is the one shown.
// id: a message to land on; whisper: or a whisper, which has ids of its own.
async function jumpChatTo(t, id = null, whisper = null) {
  if (chat.loading === 'jump') return;
  // let a load that's already out finish first, so it doesn't land on top of the jump
  for (let i = 0; chat.loading && i < 100; i++) await new Promise((r) => setTimeout(r, 50));
  if (chat.loading) return;
  closeSearch({ redraw: false });
  chat.loading = 'jump';
  const gen = chat.gen;
  let line = null;
  try {
    const res = await api(`/api/chat?at=${Math.round(t * 1000)}&limit=${CHAT_PAGE}`);
    if (gen !== chat.gen) return;
    Object.assign(chat, {
      messages: res.messages, moreBefore: res.more_before, moreAfter: res.more_after,
      maxId: Math.max(chat.maxId, res.max_id), loaded: true,
    });
    if (res.messages.length) whispersBetween(res.messages[0].ts, res.messages.at(-1).ts);
    renderChat();
    const row = whisper != null && $(`#chat-list [data-w="${whisper}"]`);
    line = (row && { el: row }) || (id != null && chat.lines.find((l) => l.id === id)) || chat.lines.findLast((l) => l.ts <= t * 1000) || null;
    // a picked message sits mid-log, clear of the jump button; a picked time ends the log
    const below = id != null || row ? chatScroll.clientHeight / 2 - line?.el.offsetHeight / 2 : 10;
    setScroll(line ? line.el.offsetTop + line.el.offsetHeight - chatScroll.clientHeight + below : 0);
    chat.bottomGap = fromBottom();
    chat.pinned = t;
  } finally {
    if (gen === chat.gen) { chat.loading = null; renderChatEdge(); }
  }
  if (line && !reducedMotion()) {
    line.el.animate([{ background: withAlpha(cssVar('--series-2'), 0.22) }, { background: 'transparent' }], { duration: 1400, easing: 'ease-out' });
  }
  updateChatJump();
  syncChatTime();
  fillChat();
}

// New messages since the last look. They're added at the bottom when the newest are loaded,
// and followed if the reader is already at the bottom.

// Everything up to the newest message counts as seen once the reader is at the bottom of the log.
function markSeen() {
  if (DUMMY || archived() || $('#view-chat').hidden || document.hidden || !chat.loaded || search.shown || chat.moreAfter || fromBottom() > 60) return;
  if (chat.seenId == null || chat.maxId > chat.seenId) {
    chat.seenId = chat.maxId;
    remember(CHAT_SEEN_KEY, String(chat.maxId));
  }
  if (chat.unread) {
    chat.unread = 0;
    renderUnread();
  }
}

// Unread count in the Chat log tab, the page title and the jump button.
function renderUnread() {
  const n = chat.unread;
  const label = n > 99 ? '99+' : String(n);
  const badge = $('#tab-chat-badge');
  badge.hidden = !n;
  badge.textContent = label;
  $('#tab-chat').setAttribute('aria-label', n ? L('Chat log, {n} unread', { n: label }) : L('Chat log'));
  document.title = `${n ? `(${label}) ` : ''}${document.title.replace(/^\(\d+\+?\) /, '')}`;
  if (!$('#view-chat').hidden) updateChatJump();
}

// From the other pages: just the count, every 30 seconds, or every minute while new lines are pushed here.
async function checkUnread() {
  if (DUMMY || archived() || !chatLogShown()) return; // no new messages in sample data or a finished season
  chat.askedAt = Date.now();
  if (chat.seenId == null) {
    const res = await api(`/api/chat?since_id=${Number.MAX_SAFE_INTEGER}&limit=1`);
    chat.seenId = chat.countedTo = res.max_id;
    remember(CHAT_SEEN_KEY, String(res.max_id));
    return;
  }
  const res = await api(`/api/chat?since_id=${Number.MAX_SAFE_INTEGER}&limit=1&unread_since=${chat.seenId}`);
  chat.countedTo = Math.max(chat.countedTo ?? 0, res.max_id);
  if (res.unread !== chat.unread) {
    chat.unread = res.unread;
    renderUnread();
  }
}

async function pollChat() {
  if (DUMMY || archived() || !chat.loaded || chat.loading || document.hidden || $('#view-chat').hidden) return;
  chat.askedAt = Date.now();
  chat.missed = false;
  const gen = chat.gen;
  const res = await api(`/api/chat?since_id=${chat.maxId}&limit=200&unread_since=${chat.seenId ?? chat.maxId}`);
  if (gen === chat.gen) await takeChat(res);
}

// New lines, as the server answers pollChat or pushes them (chatPushed).
function takeChat(res) {
  if (res.more_after && !chat.moreAfter) return loadChatLatest().then(syncChatTime); // fell far behind
  // the chat log was reset while this page was open: start over with what came after
  if (res.start && chat.messages.length && chat.messages[0].ts < res.start) return loadChatLatest().then(syncChatTime);
  chat.maxId = Math.max(chat.maxId, res.max_id);
  chat.countedTo = Math.max(chat.countedTo ?? 0, chat.maxId);
  // At the bottom of the log (or on the way there, having just sent something) what arrives is seen as it
  // arrives, so it's never counted as unread: not even for the moment before the log has scrolled to it.
  const follow = !search.shown && ((fromBottom() < 60 && chat.pinned == null) || performance.now() < chat.followUntil);
  if (follow && !chat.moreAfter) {
    chat.unread = 0;
    if (chat.seenId == null || chat.maxId > chat.seenId) {
      chat.seenId = chat.maxId;
      remember(CHAT_SEEN_KEY, String(chat.maxId));
    }
  } else chat.unread = res.unread ?? 0;
  renderUnread();
  if (search.shown && res.messages.length) findNewer().catch(() => {});
  if (!res.messages.length || chat.moreAfter || chat.loading) return;
  const known = new Set(chat.messages.map((m) => m.id));
  const fresh = res.messages.filter((m) => !known.has(m.id));
  if (!fresh.length) return;
  const anchor = chatAnchor();
  chat.messages = chat.messages.concat(fresh).sort((a, b) => a.ts - b.ts || a.id - b.id);
  if (chat.messages.length > CHAT_KEEP) {
    chat.messages.splice(0, chat.messages.length - CHAT_KEEP);
    chat.moreBefore = true;
  }
  // (the logged copy of a message you sent takes the place of the one already showing, without a flourish)
  const mine = settlePending();
  if (search.shown) return;
  renderChat(new Set(fresh.filter((m) => !mine.has(m.id)).map((m) => m.id)));
  if (follow) {
    chat.quietUntil = performance.now() + 800;
    chatScroll.scrollTo({ top: chatScroll.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
  } else {
    restoreAnchor(anchor);
  }
  markSeen();
  updateChatJump();
  syncChatTime();
}

// Lines the server pushed as they were logged (src/live/tell.js): { season, from, messages, max_id, start? }, everything after the line
// `from`. They're taken as they are when this page has all there was up to then; otherwise it asks for what it's missing.
const UNREAD_KINDS = new Set(['chat', 'say', 'emote', 'death', 'advancement']); // what the server counts as unread (src/stats/chat.js)
function chatPushed(m) {
  if (!Array.isArray(m.messages) || m.season !== SEASON) return chatNudge();
  const here = (x) => BK.on == null || x.backend === '*' || (x.backend ?? '') === BK.on; // on the server that's picked, on a network
  const unreadAfter = (id) => m.messages.filter((x) => x.id > id && UNREAD_KINDS.has(x.kind) && here(x)).length;
  if ($('#view-chat').hidden) {
    if (DUMMY || archived() || !chatLogShown()) return;
    if (chat.seenId == null || chat.countedTo == null || chat.countedTo < m.from) return chatNudge();
    const more = unreadAfter(Math.max(chat.countedTo, chat.seenId));
    chat.countedTo = Math.max(chat.countedTo, m.max_id);
    if (!more) return;
    chat.unread += more;
    renderUnread();
    return;
  }
  if (!chat.loaded || document.hidden) return; // (asked for once it's loaded, or looked at again)
  if (chat.loading) { chat.missed = true; return; }
  if (chat.maxId < m.from) return chatNudge();
  if (m.max_id <= chat.maxId) return;
  const messages = m.messages.filter((x) => x.id > chat.maxId && here(x));
  takeChat({ ...m, messages, unread: chat.unread + unreadAfter(Math.max(chat.maxId, chat.seenId ?? 0)) })?.catch(() => {});
}

/* ---------- sending chat into the game ---------- */

// Accounts Roles lets chat send as the player Admin → Players links their email to (owners and admins
// with none send as Admin); the server mod shows it in game as
// "[Web] <name> message" and logs it, so it comes back into this log a few seconds later. Meanwhile
// it shows at the end of the log as one of your messages: grey and slanted with "sending…" until the
// server says it showed it, then like any other, and its logged copy takes its place unnoticed.
// linking: how to link a player is open.
const compose = { me: null, sending: false, pending: [], checked: 0, linking: false, linkTimer: 0, linkAsked: false };
const chatInput = $('#chat-input');

async function loadComposer() {
  const form = $('#chat-compose');
  if (DUMMY || archived() || SEASON !== CURRENT_SEASON) {
    form.hidden = true;
    return;
  }
  compose.checked = Date.now();
  try {
    compose.me = await api('/api/chat/me');
  } catch {
    compose.me = null;
  }
  if (compose.linkAsked && compose.me) { compose.linkAsked = false; linkOpen(true); } else renderComposer();
  if (!compose.whispersLoaded) loadWhispers().catch(() => {});
}

function renderComposer() {
  const me = compose.me;
  const form = $('#chat-compose');
  form.hidden = !me;
  syncWhisperKind();
  if (!me) return;
  // without the server, whispers can still reach people who have the dashboard open
  const can = !!(me.ign || me.admin);
  // on a network, a message goes to the server whose chat is on show; with all of them on show, only an admin's goes anywhere (to every one)
  const all = isNetwork() && BK.on == null, where = isNetwork() ? bkOf(BK.on)?.name : null;
  chatInput.disabled = !can || (all && !me.broadcast);
  const linked = BK.on != null && me.links ? !!me.links[BK.on] : me.linked;
  const as = me.admin ? L('Admin') : shownName(me.ign || '');
  const toWeb = !me.whispers || (me.whispers.send && me.whispers.receive);
  // why this account can't send, when something stops it (src/live/link.js, chatRefusal)
  const refused = me.refused ?? (me.blocked ? 'blocked' : null);
  chatInput.placeholder = refused === 'signed_out' ? L('Sign in to send messages')
    : refused === 'not_member' ? L('{account} isn’t a member of this server, so it can’t send messages', { account: me.account })
    : refused === 'group' ? L('Only some of the server’s groups can chat from here, and yours isn’t one of them')
    : refused ? L('This account isn’t allowed to send messages here · an admin can change that')
    : !me.ign && !me.admin
    ? (me.email ? L('An admin has to link your account to your Minecraft player before you can chat') : L('Sign in to send messages'))
    : all && !me.broadcast ? L('Select a server to send chat in')
    : !linked && me.off ? (toWeb ? L('The server’s admin turned web chat off · /w still reaches people on the website') : L('The server’s admin turned web chat off'))
    : !linked ? (toWeb ? L('The server isn’t connected · /w still reaches people on the website') : L('The server isn’t connected right now'))
    : all ? L('Broadcast to all servers')
    : me.whispers?.send === false ? (where ? L('Message {server} as {name}', { server: where, name: as }) : L('Message the server as {name}', { name: as }))
    : me.whispers?.admins ? (where ? L('Message {server} as {name} · /w to whisper (admins see whispers too)', { server: where, name: as })
      : L('Message the server as {name} · /w to whisper (admins see whispers too)', { name: as }))
    : where ? L('Message {server} as {name} · /w to whisper', { server: where, name: as })
    : L('Message the server as {name} · /w to whisper', { name: as });
  $('#chat-compose-me').replaceChildren(me.admin ? adminTag() : me.ign ? headImg(me.ign, 24) : '');
  renderConnectAsk();
  renderChatCta();
  renderHowto();
  $('#chat-cta').setAttribute('aria-expanded', String(!$('#chat-howto').hidden));
  updateComposeCount();
}

// What stands in for the message box when a click is what's next: signing in, or linking a player.
const signInToLink = () => `/account?${new URLSearchParams({ next: `${MCS.base || '/'}#/chat/link` })}`;
function renderChatCta() {
  const me = compose.me;
  const cta = $('#chat-cta');
  const none = !me.ign && !me.admin;
  // (not_member: signed in, but nobody here yet; linking a player makes them someone)
  const text = !me.linking || !none || (me.refused && !['signed_out', 'not_member'].includes(me.refused)) ? null
    : me.account ? L('Link your account to chat') : L('Sign in, then link your account to chat');
  cta.hidden = !text;
  if (text && me.connect) $('#chat-compose').hidden = true; // the Connect question above it is what's next
  chatInput.hidden = $('#chat-send').hidden = $('#chat-count').hidden = !!text;
  if (!text) return;
  cta.replaceChildren(el('span', { text }), chevronIcon(1));
  cta.setAttribute('aria-expanded', String(!$('#chat-howto').hidden));
}
$('#chat-cta').addEventListener('click', () => {
  if (!compose.me?.account) { location.assign(signInToLink()); return; }
  linkOpen(!compose.linking);
});
// Opens or puts away how to link a player. While it's open the page asks every few seconds whether they've typed it.
function linkOpen(open) {
  compose.linking = open;
  renderComposer();
  clearInterval(compose.linkTimer);
  if (open) compose.linkTimer = setInterval(() => {
    if ($('#view-chat').hidden || !compose.linking) { clearInterval(compose.linkTimer); return; }
    if (!document.hidden && !compose.me?.connect) loadComposer();
  }, 4000);
}

// How to link a player from in game (/mcstats connect <email>, mod 2.3.0), opened from the button in the message box.
// Once they've typed it, the Connect question below takes its place.
function renderHowto() {
  const box = $('#chat-howto');
  const me = compose.me;
  const show = !!compose.linking && !!me?.linking && !!me.account && !me.ign && !me.admin && !me.connect && !$('#chat-cta').hidden;
  box.hidden = !show;
  if (!show) { delete box.dataset.for; return box.replaceChildren(); } // (so opening it again draws it again)
  if (box.dataset.for === `${me.account} ${me.elsewhere}`) return; // as it is, so asking again doesn't take the focus away
  box.dataset.for = `${me.account} ${me.elsewhere}`;
  const cmd = `/mcstats connect ${me.account}`;
  const copy = el('button', { type: 'button', class: 'btn btn-quiet chat-howto-copy', text: L('Copy') });
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(cmd); copy.textContent = L('Copied'); } catch { copy.textContent = L('Select it to copy'); }
    setTimeout(() => { copy.textContent = L('Copy'); }, 2000);
  });
  const hide = el('button', { type: 'button', class: 'btn btn-quiet', text: L('Close') });
  hide.addEventListener('click', () => { linkOpen(false); $('#chat-cta').focus(); });
  const as = me.elsewhere ? el('button', { type: 'button', class: 'btn btn-primary', text: L('Chat as {name}', { name: me.elsewhere }) }) : null;
  as?.addEventListener('click', () => answerLink({ elsewhere: true }, me.elsewhere, box));
  const old = el('p', { class: 'chat-howto-text muted', text: L('No such command? The server’s mod may be older than 2.3.0: an admin can link your email on Admin → Players instead.') });
  const gone = MCS.commands?.gone; // the commands the server's mod is too old for (undefined: its version isn't known)
  const steps = gone?.includes('connect') ? [old] : (MCS.commands?.off || []).includes('connect')
    ? [el('p', { class: 'chat-howto-text', text: L('This server has /mcstats connect switched off, so an admin has to link {email} to your player, on Admin → Players.', { email: me.account }) })]
    : [el('ol', { class: 'chat-howto-steps' },
      el('li', {}, MCS.name ? L('Join {server} in Minecraft.', { server: MCS.name }) : L('Join the server in Minecraft.')),
      el('li', {}, `${L('Type this in chat:')} `, el('code', { text: cmd }), copy),
      el('li', {}, L('A Connect button shows up here (and we email you). Click it, and you chat as your player.'))),
    gone ? null : old];
  box.replaceChildren(...[
    el('div', { class: 'chat-howto-head' }, el('b', { text: L('Link your Minecraft account to chat from here') }), hide),
    as ? el('div', { class: 'chat-howto-as' }, headImg(me.elsewhere, 20), el('span', { text: L('You’re linked to {name} on another server.', { name: me.elsewhere }) }), as) : null,
    as ? el('p', { class: 'chat-howto-text', text: L('Or link a player on this server:') }) : null,
    ...steps,
    me.email ? null : el('p', { class: 'chat-howto-text muted', text: L('Linking makes you a member here, so the server’s owner will see your email.') })].filter(Boolean));
}

// Says yes (or no) to a player for this account. Someone who wasn't a member here is one now, which the whole page goes by.
async function answerLink(body, name, box) {
  for (const b of box.querySelectorAll('button')) b.disabled = true;
  try {
    const res = await fetch('/api/chat/connect', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || `failed (${res.status})`);
    if (r.connected && !compose.me.email) { location.reload(); return; }
    if (r.connected) linkOpen(false);
    toast(r.connected ? L('Connected: you chat as {name} now', { name: shownName(name) }) : L('Request turned down'));
    await loadComposer();
  } catch (err) {
    toast(err.message, { error: true });
    for (const b of box.querySelectorAll('button')) b.disabled = false;
  }
}

// A player asked in game (/mcstats connect) to connect this account: say yes or no here. Yes, and this
// account sends chat from the website as them (src/accounts/connect.js).
function renderConnectAsk() {
  const box = $('#chat-connect');
  const ask = compose.me?.connect;
  box.hidden = !ask;
  if (!ask) return box.replaceChildren();
  const yes = el('button', { type: 'button', class: 'btn btn-primary', text: L('Connect') });
  const no = el('button', { type: 'button', class: 'btn btn-quiet', text: L('Not me') });
  yes.addEventListener('click', () => answerLink({ accept: true }, ask.name, box));
  no.addEventListener('click', () => answerLink({ accept: false }, ask.name, box));
  const switching = compose.me.ign && compose.me.ign.toLowerCase() !== ask.name.toLowerCase();
  box.replaceChildren(
    el('span', { class: 'chat-connect-text' }, headImg(ask.name, 20),
      el('span', { text: `${L('{name} asked in game to connect this account ({email}).', { name: ask.name, email: compose.me.account })} `
        + (switching ? L('You’d chat as them instead of {name}.', { name: shownName(compose.me.ign) }) : L('You’ll chat from here as them.'))
        + (compose.me.email ? '' : ` ${L('Linking makes you a member here, so the server’s owner will see your email.')}`) })),
    el('span', { class: 'chat-connect-actions' }, yes, no));
}

function updateComposeCount() {
  const max = compose.me?.max || 256;
  const n = chatInput.value.length;
  const left = $('#chat-count');
  left.textContent = n > max - 40 ? String(max - n) : '';
  left.classList.toggle('over', n > max);
  $('#chat-send').disabled = chatInput.disabled || compose.sending || !chatInput.value.trim() || n > max;
}

let composeErrTimer = 0;
function composeError(msg) {
  const box = $('#chat-compose-err');
  box.textContent = msg || '';
  box.hidden = !msg;
  clearTimeout(composeErrTimer);
  if (msg) composeErrTimer = setTimeout(() => { box.hidden = true; }, 6000);
}

// What you've sent that isn't in the log yet, as messages at its end (only while the newest are loaded).
// Each looks like your last message there (the name as the game styles it), so nothing changes when
// its logged copy takes its place.
function pendingMessages() {
  if (!chat.loaded || chat.moreAfter) return [];
  return compose.pending.filter((p) => BK.on == null || p.backend === BK.on || p.backend === '*').map((p, i) => {
    const last = p.admin ? null : chat.messages.findLast((m) => m.kind === 'chat' && m.name && m.name.toLowerCase() === p.name.toLowerCase());
    return {
      id: `pending-${i}`, pending: p, kind: 'chat', ts: p.ts, text: p.text, via: p.admin ? 'admin' : 'web',
      name: last?.name ?? p.name, uuid: last?.uuid ?? (p.admin ? null : uuidForName(p.name)), display: last?.display ?? null, backend: p.backend,
    };
  });
}

// Redraws the log with what's being sent, keeping it where it is (or at the bottom).
function renderPending() {
  if ($('#view-chat').hidden || !chat.loaded) return;
  const stick = fromBottom() < 60;
  const anchor = chatAnchor();
  renderChat();
  if (stick) setScroll(chatScroll.scrollHeight);
  else restoreAnchor(anchor);
}

// A message that has come back in the log (logged after it was sent, same sender and text) is no longer
// pending. Gives the ids of the logged copies.
function settlePending() {
  const ids = new Set();
  if (!compose.pending.length) return ids;
  compose.pending = compose.pending.filter((p) => {
    const m = chat.messages.findLast((x) => x.id > p.after && !ids.has(x.id) && x.text === p.text
      && (p.admin ? x.via === 'admin' : x.via === 'web' && p.name.toLowerCase() === (x.name || '').toLowerCase()));
    if (m) ids.add(m.id);
    return !m;
  });
  return ids;
}

// Checks the log every second and a half until this message's logged copy has replaced it. If it
// hasn't after `ms`, it's taken down, and `missed` is called.
function watchPending(p, ms, missed) {
  const until = Date.now() + ms;
  const timer = setInterval(() => {
    if (!compose.pending.includes(p)) return clearInterval(timer);
    if (Date.now() < until) return void pollChat().catch(() => {});
    clearInterval(timer);
    compose.pending = compose.pending.filter((x) => x !== p);
    renderPending();
    missed?.();
  }, 1500);
}

// Whether the last message got through says whether the server it was for is connected (on a network, that one alone).
function sentTo(me, backend, up) {
  if (me.links && backend !== '*') me.links[backend] = up;
  me.linked = me.links ? Object.values(me.links).some(Boolean) : up;
}

// Whether an admin is asked before a message goes to every server of a network (src/live/broadcast.js): for this account, or for every
// admin of the server. The Chat log's question and Admin → Chat and deaths both set it.
async function saveBroadcastAsk(ask, all = false) {
  const res = await fetch('/api/chat/broadcast-ask', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ ask, all }),
  });
  const r = await res.json().catch(() => null);
  if (!res.ok || !r?.ok) throw new Error(r?.error || LA('The server answered {status}.', { status: res.status }));
  if (compose.me) compose.me.broadcast_ask = ask;
  if (admin.data?.broadcast) admin.data.broadcast.ask = ask;
}

// The question itself. Resolves to whether to send it.
function askBroadcast(text) {
  return new Promise((resolve) => {
    let go = false;
    const dialog = el('dialog', { class: 'lv-dialog sea-dialog bc-dialog' });
    const cancel = el('button', { class: 'btn', type: 'button', text: LA('Cancel') });
    const submit = el('button', { class: 'btn btn-primary', type: 'submit', text: LA('Send to all servers') });
    const never = el('input', { type: 'checkbox' });
    const form = el('form', {}, el('h2', { text: LA('Broadcast to all servers?') }),
      el('p', { text: LA('Everyone on {servers} will see this message:', { servers: new Intl.ListFormat(LOCALE, { type: 'conjunction' }).format(BK.list.map((b) => b.name)) }) }),
      el('blockquote', { class: 'bc-text', dir: 'auto', text }),
      el('label', { class: 'adm-check' }, never, el('span', { text: LA('Do not warn me again') })),
      el('div', { class: 'range-actions' }, cancel, submit));
    dialog.append(form);
    cancel.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { dialog.remove(); resolve(go); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      go = true;
      if (never.checked) saveBroadcastAsk(false).catch((err) => toast(LA('Not saved: {why}', { why: err.message }), { error: true, ms: 5000 }));
      dialog.close();
    });
    document.body.append(dialog);
    dialog.showModal();
    submit.focus();
  });
}

async function sendChat() {
  const text = chatInput.value.trim();
  const me = compose.me;
  if (!text || compose.sending || chatInput.disabled || !(me?.ign || me?.admin)) return;
  composeError('');
  closeSuggest();
  if (search.shown || searching()) closeSearch(); // to see it arrive
  if (text.startsWith('/')) return sendWhisper(text);
  if (isNetwork() && BK.on == null && me.broadcast_ask && !(await askBroadcast(text))) return chatInput.focus();
  // No check of me.linked here: it's from the last look (up to a minute old), and the mod may have reconnected
  // since (it does after every deploy). The server knows now; if it really isn't connected, the send says so.
  compose.sending = true;
  // (after: the newest message when it was sent; its logged copy comes after that)
  const backend = isNetwork() ? BK.on ?? '*' : ''; // the server it goes to, on a network ('*': all of them)
  const p = { name: me.admin ? null : me.ign, admin: !!me.admin, text, backend, ts: Date.now(), sent: false, fresh: true, after: chat.maxId };
  chatInput.value = '';
  updateComposeCount();
  if (chat.moreAfter) await loadChatLatest().catch(() => {});
  compose.pending.push(p);
  renderPending();
  chat.pinned = null;
  chat.followUntil = performance.now() + 1500; // on the way to the bottom
  chat.quietUntil = performance.now() + 800;
  chatScroll.scrollTo({ top: chatScroll.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
  try {
    const res = await fetch('/api/chat/send', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text, ...(isNetwork() && { backend }) }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error(L('Your login expired; reload the page to sign in again.'));
    if (!res.ok) {
      if (body.reason === 'offline' || body.reason === 'off') { sentTo(me, backend, false); me.off = body.reason === 'off'; }
      throw new Error(body.error || `Couldn't send it (HTTP ${res.status}).`);
    }
    sentTo(me, backend, true); me.off = false; // it got through, so the box stops saying otherwise
    if (body.unsure) {
      // the server didn't answer in time, which isn't a no: it stays "sending…" while the log is watched for it
      watchPending(p, 8_000, () => {
        if (!chatInput.value) chatInput.value = text;
        updateComposeCount();
        composeError(L('The server didn’t confirm that message and it hasn’t shown up in the log, so it probably didn’t arrive.'));
      });
    } else {
      p.sent = true;
      renderPending();
      // the mod logs it right away; its logged copy is usually back within a few seconds
      watchPending(p, 60_000);
    }
  } catch (err) {
    compose.pending = compose.pending.filter((x) => x !== p);
    renderPending();
    if (!chatInput.value) chatInput.value = text; // give it back to try again
    composeError(err.message);
  } finally {
    compose.sending = false;
    renderComposer();
    if (!chatInput.disabled) chatInput.focus();
  }
}

$('#chat-compose').addEventListener('submit', (e) => {
  e.preventDefault();
  sendChat();
});
chatInput.addEventListener('input', () => {
  updateComposeCount();
  composeMode();
  updateSuggest();
  if (!$('#chat-compose-err').hidden) composeError('');
});

/* ---------- whispers: /w, /msg and /tell ---------- */

// "/w Name message" whispers to a player: in game if they're on, otherwise on their page if they
// have the dashboard open (src/stats/whisper.js). Whispers to you, and the ones you send, show in the log
// as the game shows them, and only to the two of you. While typing one the box is in italics, and
// names are suggested the way the game does it, in their team colors.
const WHISPER_CMDS = ['w', 'msg', 'tell'];
const WHISPER_RE = /^\/(w|msg|tell)(\s|$)/i;
const suggest = { items: [], sel: 0, box: el('div', { class: 'chat-suggest', role: 'listbox', 'aria-label': L('Suggestions'), hidden: '' }) };
$('#chat-compose').append(suggest.box);
chatInput.setAttribute('aria-autocomplete', 'list');

function composeMode() {
  chatInput.classList.toggle('whisper', WHISPER_RE.test(chatInput.value));
}

// Who a whisper can go to: everyone in game, and roster players with the dashboard open. { name, web }
function whisperTargets() {
  const out = new Map();
  const may = compose.me?.whispers;
  for (const p of [...onlineAll().online, ...onlineAll().vanished]) out.set(p.name.toLowerCase(), { name: p.name, web: false });
  for (const n of may?.receive === false ? [] : presence.data?.web || []) if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), { name: n, web: true });
  const me = compose.me?.ign?.toLowerCase();
  if (me) out.delete(me);
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

// What to suggest for the text so far (with the cursor at its end): the command, then the name.
function suggestionsFor(v) {
  const cmd = v.match(/^\/(\S*)$/);
  if (cmd) {
    const typed = cmd[1].toLowerCase();
    // (on a network, /to sends to one of its servers: src/stats/whisper.js)
    return [...(compose.me?.whispers?.send === false ? [] : WHISPER_CMDS), ...(BK.list.length > 1 ? ['to'] : [])].filter((c) => c.startsWith(typed) && c !== typed).map((c) => ({ from: 0, text: `/${c} `, cmd: c }));
  }
  const to = BK.list.length > 1 && v.match(/^\/to\s+(\S*)$/i);
  if (to) {
    const typed = to[1].toLowerCase();
    return BK.list.filter((b) => b.id && b.id.startsWith(typed) && b.id !== typed).map((b) => ({ from: v.length - to[1].length, text: `${b.id} `, server: b }));
  }
  const who = v.match(/^\/(w|msg|tell)\s+(\S*)$/i);
  if (!who) return [];
  const typed = who[2].toLowerCase();
  const from = v.length - who[2].length;
  return whisperTargets()
    .filter((t) => t.name.toLowerCase().startsWith(typed) && t.name.toLowerCase() !== typed)
    .map((t) => ({ from, text: `${t.name} `, name: t.name, web: t.web }));
}

function updateSuggest() {
  const v = chatInput.value;
  const atEnd = chatInput.selectionStart === v.length && chatInput.selectionEnd === v.length;
  const items = document.activeElement === chatInput && atEnd ? suggestionsFor(v).slice(0, 8) : [];
  const same = items.length === suggest.items.length && items.every((it, i) => it.text === suggest.items[i].text);
  if (!same) suggest.sel = 0;
  suggest.items = items;
  renderSuggest();
}

function renderSuggest() {
  const box = suggest.box;
  box.hidden = !suggest.items.length;
  chatInput.setAttribute('aria-expanded', String(!box.hidden));
  box.replaceChildren(...suggest.items.map((it, i) => {
    const row = el('div', { class: `chat-suggest-item${i === suggest.sel ? ' sel' : ''}`, role: 'option', 'aria-selected': String(i === suggest.sel) },
      ...(it.cmd
        ? [el('span', { class: 'chat-suggest-cmd', text: `/${it.cmd}` }), el('span', { class: 'muted', text: it.cmd === 'to' ? L('send to one server only') : L('whisper to a player') })]
        : it.server ? [el('span', { class: 'bk-tag', style: `--bk:${it.server.color}`, text: it.server.id }), el('span', { class: 'muted', text: it.server.name })]
        : [headImg(it.name, 16, { width: 16, height: 16 }), teamName(el('span', { class: 'chat-suggest-name', text: it.name }), it.name),
          ...(it.web ? [el('span', { class: 'chat-suggest-where', text: L('on the website') })] : [])]));
    row.addEventListener('pointerdown', (e) => {
      e.preventDefault(); // keep the box focused
      acceptSuggest(i);
    });
    return row;
  }));
}

function acceptSuggest(i = suggest.sel) {
  const it = suggest.items[i];
  if (!it) return;
  chatInput.value = chatInput.value.slice(0, it.from) + it.text;
  chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
  composeMode();
  updateComposeCount();
  updateSuggest();
}

function closeSuggest() {
  suggest.items = [];
  renderSuggest();
}

chatInput.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  // Tab completes, as in game, even before the list is showing
  if (e.key === 'Tab' && !e.shiftKey && !suggest.items.length && suggestionsFor(chatInput.value).length) updateSuggest();
  if (!suggest.items.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = suggest.items.length;
    suggest.sel = (suggest.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    renderSuggest();
  } else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
    e.preventDefault();
    acceptSuggest();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeSuggest();
  }
});
chatInput.addEventListener('blur', closeSuggest);
chatInput.addEventListener('focus', updateSuggest);
chatInput.addEventListener('click', updateSuggest);

async function sendWhisper(text) {
  compose.sending = true;
  chatInput.value = '';
  composeMode();
  updateComposeCount();
  try {
    const res = await fetch('/api/chat/send', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error(L('Your login expired; reload the page to sign in again.'));
    if (!res.ok || !body.whisper) throw new Error(body.error || `Couldn't send it (HTTP ${res.status}).`);
    if (chat.moreAfter) await loadChatLatest().catch(() => {});
    chat.pinned = null;
    addWhispers([body.whisper], { fresh: true, follow: true });
  } catch (err) {
    if (!chatInput.value) chatInput.value = text; // give it back to try again
    composeMode();
    composeError(err.message);
  } finally {
    compose.sending = false;
    renderComposer();
    if (!chatInput.disabled) chatInput.focus();
  }
}

// Yours, from the server: all of them at first (the latest 200), then anything newer than you have.
async function loadWhispers() {
  const me = compose.me;
  if (DUMMY || archived() || SEASON !== CURRENT_SEASON || !(me?.ign || me?.admin || me?.whispers?.all)) return;
  const since = compose.whispersLoaded ? Math.max(0, ...chat.whispers.map((w) => w.id)) : 0;
  const res = await api(`/api/chat/whispers?since_id=${since}`);
  const first = !compose.whispersLoaded;
  compose.whispersLoaded = true;
  addWhispers(res.whispers, { fresh: since > 0 });
  if (first && chat.messages.length) whispersBetween(chat.messages[0].ts, chat.messages.at(-1).ts);
}

// For admins who see everyone's: the ones in a stretch of the log that was just loaded, which can be more than the latest.
async function whispersBetween(from, to) {
  if (!compose.me?.whispers?.all || !compose.whispersLoaded || !(to > from)) return;
  try {
    for (let i = 0; i < 5; i++) {
      const res = await api(`/api/chat/whispers?from=${from}&to=${to + 1}`);
      addWhispers(res.whispers);
      if (!res.more || !(res.whispers[0]?.ts > from)) return;
      to = res.whispers[0].ts;
    }
  } catch { /* they come with the next stretch */ }
}
// A new one between other people (over the live connection, which only says there is one).
let whispersSoon = 0;
function whispersNudge() {
  clearTimeout(whispersSoon);
  whispersSoon = setTimeout(async () => {
    if (!compose.whispersLoaded && !chat.loaded) return; // (the Chat log asks for them when it's opened)
    if (!compose.me?.whispers?.all) await loadComposer(); // just switched on
    loadWhispers().catch(() => {});
  }, 300);
}

function addWhispers(list, { fresh = false, follow = false } = {}) {
  const known = new Set(chat.whispers.map((w) => w.id));
  const add = (list || []).filter((w) => w && !known.has(w.id));
  if (!add.length) return;
  chat.whispers = chat.whispers.concat(add).sort((a, b) => a.ts - b.ts || a.id - b.id).slice(compose.me?.whispers?.all ? -5000 : -500);
  if (search.shown && search.kind === 'whisper' && fresh) findNewer().catch(() => {});
  if ($('#view-chat').hidden || !chat.loaded || search.shown) return;
  const stick = follow || (fromBottom() < 60 && chat.pinned == null);
  const anchor = chatAnchor();
  renderChat(new Set(), fresh ? new Set(add.map((w) => w.id)) : new Set());
  if (stick) {
    chat.quietUntil = performance.now() + 800;
    chatScroll.scrollTo({ top: chatScroll.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
  } else {
    restoreAnchor(anchor);
  }
}

// A whisper as it's sent (over the live connection): into the log, and a note on other pages.
async function onWhisper(w) {
  if (!w || chat.whispers.some((x) => x.id === w.id)) return;
  if (!compose.me) await loadComposer(); // to tell yours from ones to you
  addWhispers([w], { fresh: true });
  if (!isMe(w.sender) && ($('#view-chat').hidden || document.hidden)) {
    toast(`${w.sender === '@admin' ? L('Admin') : shownName(w.sender)} ${L('whispers to you')}: ${w.text}`, { ms: 6000 });
  }
}

function updateChatJump() {
  const btn = $('#chat-jump');
  const n = search.shown ? 0 : chat.unread; // (what's unread is in the whole log)
  btn.hidden = !n && (search.shown || !chat.moreAfter) && fromBottom() < 400;
  btn.classList.toggle('unread', n > 0);
  btn.textContent = n ? L('{n} unread ↓', { n: n > 99 ? '99+' : n }) : L('Jump to latest ↓');
}

$('#chat-jump').addEventListener('click', async () => {
  chat.pinned = null;
  if (chat.moreAfter && !search.shown) await loadChatLatest().catch((e) => showError(e.message));
  else chatScroll.scrollTo({ top: chatScroll.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
  updateChatJump();
  syncChatTime();
});

// Scroll events come at most once a frame, so everything that follows the scroll updates right here.
chatScroll.addEventListener('scroll', () => {
  if (performance.now() > chat.quietUntil) chat.pinned = null;
  chat.bottomGap = fromBottom();
  fillChat();
  markSeen();
  updateChatJump();
  syncChatTime();
}, { passive: true });

// When the log's box changes height (the graph folding, the window resizing), the bottom stays put.
new ResizeObserver(() => {
  if ($('#view-chat').hidden || !chat.loaded) return;
  setScroll(chatScroll.scrollHeight - chatScroll.clientHeight - chat.bottomGap);
  syncChatTime();
}).observe(chatScroll);

/* chat graph: players online, locked to the live 24h or one whole day, following the chat */

const liveDayWindow = () => presetWindow(presetByKey(TL_PRESETS, '24h'));

// The window showing t: the current one if t is on it, else the live 24h or t's whole day.
// The live window hands over to "yesterday" a little before t would slide off its left edge.
// A graph zoomed in or out (pinchZoom) keeps its span, and moves to put t in the middle.
function chatWindowFor(t, cur) {
  const r = resolveWindow(cur);
  const margin = Math.min(600, (r.to - r.from) / 10);
  if (cur.end == null ? t >= r.from + margin : t >= r.from && t < r.to) return cur;
  if (!cur.byDay) {
    const span = r.to - r.from;
    const to = Math.min(nowSec(), Math.round(t + span / 2));
    const w = chatZoomWindow(to - span, to);
    if (typeof w !== 'string') return w;
  }
  if (t >= nowSec() - 86400 + margin) return liveDayWindow();
  return { unit: 'day', count: 1, end: hourInfo(t).date, preset: '24h', byDay: true };
}
const chatZoomWindow = pickSeconds(TL_PRESETS);

// The graph's minute rows and who was on, kept as the Players online chart keeps its own (timeCache).
// On a network each server's are kept apart, and all of them together.
const chatCaches = new Map();
function chatCache() {
  const key = BK.on ?? '*';
  if (!chatCaches.has(key)) chatCaches.set(key, { snaps: snapshotCache(BK.on), sessions: sessionCache({ slack: 5 }, BK.on) });
  return chatCaches.get(key);
}
// With all of a network's servers on show, the graph is split by server, or everyone together: this viewer's pick, kept for next time.
const chatSplit = () => (BK.on != null || !chatServers.length ? 'one' : recall('chatSplit') === 'all' ? 'all' : 'servers');

function syncChatPager() {
  const r = resolveWindow(chat.win);
  $('#cg-next').disabled = chat.win.end == null;
  $('#cg-prev').disabled = state.dataStart != null && r.from <= state.dataStart;
  $('#cg-label').textContent = windowLabel(chat.win, r, TL_PRESETS);
}

function setChatWindow(w, dir) {
  const prev = chat.win;
  chat.win = w;
  syncChatPager();
  loadChatGraph(pageShift(prev, w, dir)).catch((e) => showError(e.message));
}

$('#cg-prev').append(chevronIcon(-1));
$('#cg-next').append(chevronIcon(1));
$('#cg-prev').addEventListener('click', () => setChatWindow(shiftWindow(chat.win, -1), -1));
$('#cg-next').addEventListener('click', () => setChatWindow(shiftWindow(chat.win, 1), 1));

async function loadChatGraph(slide = 0) {
  const w = chat.win;
  const r = resolveWindow(w);
  const { from, to } = r;
  const req = ++chat.graphReq;
  syncChatPager();
  syncGraphHead();
  const { snaps, sessions } = chatCache(), split = chatSplit() === 'servers';
  await Promise.all([snaps.ensure(from, to), sessions.ensure(from, to), split && netStints.ensure(from, to)]);
  if (req !== chat.graphReq) return; // the window moved on meanwhile, or another server or view was picked
  // Whatever is already here past each edge is drawn too, out of sight, so scrolling the graph along
  // shows it at once (pinchZoom); lo..hi is that wider stretch.
  const pad = timelinePad(from, to);
  const got = [snaps.span(), sessions.span(), ...(split ? [netStints.span()] : [])];
  const lo = Math.min(from, Math.max(from - pad, ...got.map((c) => c?.from ?? from)));
  const hi = Math.max(to, Math.min(to + pad, ...got.map((c) => c?.to ?? to)));
  const rows = snaps.rows(lo, hi);
  chat.sessions = sessions.rows(lo, hi).map(([uuid, name, a, b]) => ({ uuid, name, from: a, to: b + POLL }));
  const whoAt = (t) => [...new Set(chat.sessions.filter((s) => s.from < t + 1 && s.to > t).map((s) => s.name))];

  // While the graph pages, the cursor glides with it.
  const cursor = $('#cg-cursor');
  if (slide) {
    cursor.classList.add('sliding');
    clearTimeout(loadChatGraph.slideTimer);
    loadChatGraph.slideTimer = setTimeout(() => cursor.classList.remove('sliding'), SLIDE_MS);
  }
  const pts = rows.map(([t, up, v]) => ({ t, v, down: !up }));
  const one = chatServers.find((b) => b.backend === BK.on); // one server of a network is drawn in its own color
  let series = [{ name: 'online', cls: one?.id ?? '1', color: one?.color ?? 'var(--series-1)', area: true, pts }];
  if (split) {
    // as By server on Activity's Players online: a line for everyone, over each server's players stacked
    const stints = netStints.rows(lo, hi), serverOf = new Map(chatServers.map((b) => [b.backend, b.id]));
    const on = new Set([...netUsed, ...stints.map((x) => x[4])]);
    const shown = chatServers.filter((b) => on.has(b.backend));
    const counts = teamCounts(pts, stints.map(([, name, a, b, backend]) => [name, a, b + POLL, serverOf.get(backend)]), true, shown);
    series = [{ name: 'online', cls: 'muted', color: 'var(--muted)', pts }, ...teamSeries(pts, counts, 1, shown)];
  }
  renderLineChart($('#chat-chart'), {
    key: `${windowKey(w)}|${BK.on ?? '*'}|${series.map((x) => x.cls).join()}`, from, to, step: POLL, yScale: chatScale, dataStart: chartStart(), whoAt, series,
    fmtValue: (v) => Ln(v, '{n} player', '{n} players'),
    fmtOwn: (v) => num(v), // (a server's: just the number, before its name)
    fmtTime: (t) => `${fmt(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${L('click to read')}`,
    onPick: (t) => jumpChatTo(t).catch((e) => showError(e.message)),
    onDraw: (g) => { chat.geom = g; placeCursor(); },
  }, { animate: live(), slide });
  guessOnlineView(rows);
  syncOnlineMode();
  renderOnlineThen(true);
}

// The graph's title says whose players they are on a network, and with all its servers on show there's the switch for splitting it.
function syncGraphHead() {
  if (!chatServers.length) return;
  const b = bkOf(BK.on), mode = chatSplit();
  $('#cg-toggle h2').replaceChildren(...(b && BK.on != null ? Lparts('Players online: {server}', { server: el('span', { class: 'bk-name', style: `--bk:${b.color}`, text: b.name }) }) : [L('Players online')]));
  const seg = $('#cg-split');
  seg.hidden = mode === 'one';
  for (const x of seg.children) x.setAttribute('aria-pressed', String(x.dataset.v === mode));
}
$('#cg-split').addEventListener('click', (e) => {
  const v = e.target.closest('button')?.dataset.v;
  if (!v || v === chatSplit()) return;
  remember('chatSplit', v);
  loadChatGraph().catch((err) => showError(err.message));
});

/* a network's servers, as tabs between the graph and the log: whose chat is on show */

// Each with how many are on it now, and All servers at the end. The same pick as the menu in the top bar (pickServer).
function renderServerTabs() {
  const bar = $('#chat-servers');
  bar.hidden = !isNetwork();
  if (bar.hidden) return;
  if (!bar.children.length) {
    bar.append(...[...BK.list, { id: '*', name: L('All servers'), color: 'var(--series-1)' }].map((b) => el('button', { type: 'button', 'data-v': b.id, style: `--bk:${b.color}` },
      el('span', { class: 'srv-tab-sw', 'aria-hidden': 'true' }), el('span', { text: b.name }), el('span', { class: 'srv-tab-n' }))));
    bar.addEventListener('click', (e) => {
      const v = e.target.closest('button')?.dataset.v;
      if (v != null) pickServer(v === '*' ? null : v);
    });
    // (on a narrow screen they scroll sideways: the one picked is kept in view)
    new ResizeObserver(() => showServerTab('auto')).observe(bar);
  }
  const { of } = serverCounts();
  for (const x of bar.children) {
    const on = (BK.on ?? '*') === x.dataset.v;
    const { text } = of(x.dataset.v === '*' ? null : x.dataset.v);
    if (x.lastChild.textContent !== text) x.lastChild.textContent = text;
    if (x.getAttribute('aria-pressed') === String(on)) continue;
    x.setAttribute('aria-pressed', String(on));
    if (on) showServerTab();
  }
}
function showServerTab(behavior = reducedMotion() ? 'auto' : 'smooth') {
  const bar = $('#chat-servers'), x = bar.querySelector('[aria-pressed="true"]');
  if (x) bar.scrollTo({ left: x.offsetLeft - bar.offsetLeft - (bar.clientWidth - x.offsetWidth) / 2, behavior });
}

// Another server was picked while the Chat log is open: its chat and its players take the others' place. Someone reading
// further back stays at that time, on the other server.
async function switchChat() {
  const t = chat.loaded && !search.shown && (chat.pinned != null || chat.moreAfter || fromBottom() > 60) ? chat.t : null;
  const gen = ++chat.gen;
  chat.loading = 'switch'; // (nothing more of the last one's is asked for)
  chat.loaded = false;
  chat.newFrom = null;
  chat.unread = 0;
  chatScroll.classList.add('busy');
  renderComposer();
  renderChatOnline();
  renderServerTabs();
  loadChatGraph().catch((e) => showError(e.message));
  try {
    if (t != null) {
      chat.loading = null;
      await jumpChatTo(t);
    } else await loadChatLatest();
  } finally {
    if (gen === chat.gen) {
      chatScroll.classList.remove('busy');
      if (chat.loading === 'switch') chat.loading = null;
    }
  }
  if (gen !== chat.gen) return;
  if (searching()) await runSearch(); else markSeen();
  renderUnread();
  updateChatJump();
  syncChatTime();
  fillChat();
}

// The cursor: a bold line at the chat's time, with a dot where it meets the players line.
// While a pinch or a sideways scroll stretches (k) and moves (dx) the graph on screen, the cursor goes with it.
function placeCursor(k = 1, dx = 0) {
  const c = $('#cg-cursor');
  const g = chat.geom;
  // The live graph is redrawn once a minute, so anything newer than its last drawing is "now".
  const t = g && chat.win?.end == null && chat.t > g.to && chat.t <= nowSec() + 60 ? g.to : chat.t;
  const x = g && t != null ? dx + k * g.x(t) : null;
  if (x == null || x < g.x(g.from) - 0.5 || x > g.x(g.to) + 0.5) {
    c.classList.add('off');
    return;
  }
  c.classList.remove('off');
  c.style.transform = `translateX(${x}px)`;
  c.style.top = `${g.top}px`;
  c.style.height = `${g.height}px`;
  const y = g.yAt(t);
  const dot = c.firstElementChild;
  dot.hidden = y == null;
  if (y != null) dot.style.top = `${y - g.top}px`;
}

const onlineHeads = new Map(); // reused so heads don't blink while scrolling
function renderOnlineThen(force = false) {
  const t = chat.t;
  if (t == null) return;
  const before = state.dataStart && t < state.dataStart;
  const people = before ? [] : [...new Map(chat.sessions.filter((s) => s.from <= t && s.to > t).map((s) => [s.uuid, s])).values()];
  const key = `${before}|${people.map((p) => p.uuid).join()}`;
  if (!force && key === chat.onlineKey) return;
  chat.onlineKey = key;
  $('#cg-online-n').textContent = people.length ? `· ${people.length}` : '';
  $('#cg-count').textContent = before ? '' : L('{n} online', { n: num(people.length) });
  const list = $('#cg-online-list');
  if (!people.length) {
    list.replaceChildren(el('div', { class: 'cg-online-none', text: before ? L('No data yet') : unrecordedAt(t) ? L('Nothing recorded') : L('Nobody') }));
    return;
  }
  const heads = onlineView() === 'heads';
  list.classList.toggle('heads', heads);
  list.replaceChildren(...people.map((p) => {
    if (heads) {
      // a fresh image each time: the list mode's 16px ones are reused there and can't be in two places
      const a = playerLink(el('a', { class: 'cg-headcell', 'aria-label': shownName(p.name) },
        headImg(p.name, 22, { width: 22, height: 22, loading: 'eager' })), p.uuid, p.name);
      a.dataset.ign = p.name;
      return a;
    }
    if (!onlineHeads.has(p.name)) onlineHeads.set(p.name, headImg(p.name, 16, { width: 16, height: 16, loading: 'eager' }));
    return playerLink(el('a', { class: 'cg-person' }, onlineHeads.get(p.name), colorName(el('span', { text: shownName(p.name) }), p.uuid, p.name)), p.uuid, p.name);
  }));
}

// "Online then" as a grid of heads or a list of names. Heads on a phone; elsewhere, heads unless the server is rarely above five players
// (then a list fits anyway and names say more), worked out once from the first day the graph shows; a choice
// made with the button beside the title wins, and is remembered in the browser.
const ONLINE_VIEWS = { heads: 'Names', names: 'Heads' }; // the button names the other view
let onlineAuto = null;
function onlineView() {
  const picked = recall('cgOnlineView');
  return ONLINE_VIEWS[picked] ? picked : phoneWidth.matches ? 'heads' : onlineAuto || 'names';
}
function guessOnlineView(rows) {
  if (onlineAuto || !rows.length) return;
  const busy = rows.filter(([, up, v]) => up && v > 5).length;
  onlineAuto = busy / rows.length >= 0.15 ? 'heads' : 'names';
}
function syncOnlineMode() {
  const b = $('#cg-online-mode');
  const v = onlineView();
  b.hidden = false;
  b.textContent = L(ONLINE_VIEWS[v]);
  b.title = v === 'heads' ? L('Show everyone online then as a list of names') : L('Show everyone online then as a grid of heads');
}
$('#cg-online-mode').addEventListener('click', () => {
  remember('cgOnlineView', onlineView() === 'heads' ? 'names' : 'heads');
  syncOnlineMode();
  renderOnlineThen(true);
});
phoneWidth.addEventListener('change', () => { syncOnlineMode(); renderOnlineThen(true); });
// a head's name the moment the pointer is on it (the site's own tooltip, not the browser's slow one)
attachCellTips($('#cg-online-list'), '.cg-headcell', (a) => [{ who: { uuid: a.dataset.uuid, name: a.dataset.ign } }]);

// Works out the chat's time from the scroll position and moves everything that follows it.
function syncChatTime() {
  if ($('#view-chat').hidden || !chat.win) return;
  const line = lastVisibleLine();
  const t = chat.pinned ?? (line ? line.ts / 1000 : nowSec());
  chat.t = t;
  $('#cg-time').textContent = cursorLabel(t);
  const w = chatWindowFor(t, chat.win);
  if (windowKey(w) !== windowKey(chat.win)) setChatWindow(w, t < resolveWindow(chat.win).from ? -1 : 1);
  placeCursor();
  renderOnlineThen();
}

/* folding the graph and the who's-online bar (remembered in the browser) */

function remember(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}
function recall(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

$('#heat-team').addEventListener('change', (e) => {
  const v = e.target.closest('select')?.value;
  if (!v || v === heatTeam) return;
  heatTeam = v;
  remember('heatTeam', heatTeam);
  renderServerWeekGrid().catch((err) => showError(err.message));
});
$('#heat-team').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]'); // (not the teams' menu, which says through change)
  if (!b || b.dataset.v === heatTeam) return;
  heatTeam = b.dataset.v;
  remember('heatTeam', heatTeam);
  renderServerWeekGrid().catch((err) => showError(err.message));
});

function setGraphOpen(open) {
  $('#cg').classList.toggle('collapsed', !open);
  $('#cg-toggle').setAttribute('aria-expanded', String(open));
  remember('chatGraph', open ? 'open' : 'closed');
  if (open) requestAnimationFrame(() => redraws.get($('#chat-chart'))?.());
}
$('#cg-toggle').addEventListener('click', () => setGraphOpen($('#cg').classList.contains('collapsed')));
setGraphOpen(recall('chatGraph') !== 'closed');

// Who's online along the bottom: open until it's folded away, but on a phone, where it takes a good part of the log, only
// its count until that's tapped. Each remembers its own, and only what was picked.
const onlineBarKey = () => (phoneWidth.matches ? 'chatOnlinePhone' : 'chatOnline');
function setOnlineBarOpen(open) {
  $('#chat-online').classList.toggle('collapsed', !open);
  $('#chat-online-pill').hidden = open;
}
function pickOnlineBar(open) {
  setOnlineBarOpen(open);
  remember(onlineBarKey(), open ? 'open' : 'closed');
}
const syncOnlineBar = () => setOnlineBarOpen((recall(onlineBarKey()) ?? (phoneWidth.matches ? 'closed' : 'open')) === 'open');
$('#chat-online-close').addEventListener('click', () => pickOnlineBar(false));
$('#chat-online-pill').addEventListener('click', () => pickOnlineBar(true));
phoneWidth.addEventListener('change', syncOnlineBar);
syncOnlineBar();

function renderChatOnline() {
  const { last, online, vanished } = onlineNow();
  const fresh = last && nowSec() - last.ts <= 300;
  // with nothing new for a while, who was on last stays (as on the Activity page), saying how old it is
  const paused = pausedSince();
  // (AFK as Online now on Activity has it: marked unless the admins left it out there, and at the end unless they switched that off)
  const list = fresh || (!paused && last) ? [...online, ...vanished] : [];
  syncChips($('#chat-chips'), afkIn('now') ? list : list.map(({ afk: _, ...p }) => p), '--surface', { afkLast: state.status?.afk?.last !== false });
  const empty = $('#chat-online-empty');
  empty.hidden = fresh && list.length > 0;
  empty.textContent = paused ? L('Server offline since {time}', { time: clock(paused) })
    : !fresh ? (last ? L('No live data since {time}', { time: ago(last.ts) }) : L('No recent data')) : !last.up ? L('Server offline') : L('Nobody online right now');
  const n = fresh && last.up ? last.online : 0;
  $('#chat-online-pill-text').textContent = paused ? L('Offline') : !fresh ? L('No data') : !last.up ? L('Offline') : L('{n} online', { n: num(n) });
  $('#chat-online-pill').classList.toggle('none', !n);
}

// On a network with no server picked, the Chat log opens on the busiest one; with a message to show, on the server it was said on.
function openOnServer(jump) {
  if (!isNetwork()) return;
  let all = archived(); // (nobody's on a finished season)
  try { all ||= sessionStorage.getItem(BK_ALL_KEY) === '1'; } catch { /* the busiest */ }
  if (jump?.backend != null && BK.on !== jump.backend) setServer(bkOf(jump.backend) ? jump.backend : null, { auto: true });
  else if (BK.on == null && !all) setServer(busiestServer(), { auto: true });
  renderServerTabs();
  renderComposer();
}

async function showChat({ refresh = false } = {}) {
  showView('chat');
  document.title = `${L('Chat log')} · ${SITE}`;
  if (!refresh || Date.now() - compose.checked > 60_000) loadComposer();
  await loadStatus();
  const jump = chat.pendingJump; // "Show in chat log" from a player's page
  if (!refresh) openOnServer(jump);
  renderChatOnline();
  if (refresh && chat.loaded) {
    if (chat.win?.end == null) await loadChatGraph();
    syncChatTime();
    return;
  }
  chat.loaded = false;
  chat.messages = [];
  chat.newFrom = chat.unread ? chat.seenId : null;
  renderChat();
  chat.pendingJump = null;
  if (search.shown) search.back = null; // (the log is loaded again: closing the search goes to its end)
  if (jump) await jumpChatTo(jump.ts / 1000, jump.id);
  else {
    await loadChatLatest();
    markSeen();
  }
  const line = lastVisibleLine();
  chat.t = chat.pinned ?? (line ? line.ts / 1000 : nowSec());
  chat.win = chatWindowFor(chat.t, liveDayWindow());
  await loadChatGraph();
  syncChatTime();
  updateChatJump();
  fillChat();
  if (!jump && searching()) await runSearch(); // (another of a network's servers was picked while searching)
}

let chatTicks = 0;
setInterval(() => {
  if (document.hidden) return;
  // (the lines themselves come over the live connection while it's up)
  const due = chat.missed || !chatComes() || Date.now() - chat.askedAt >= CHAT_CHECK_MS;
  if (!$('#view-chat').hidden) {
    if (due) pollChat().catch(() => {});
    // whether the server is connected, now and then (and sooner while it isn't)
    if (Date.now() - compose.checked > (compose.me?.linked ? 60_000 : 20_000)) loadComposer();
  } else if (chatTicks++ % 3 === 0 && due) checkUnread().catch(() => {});
}, CHAT_POLL_MS);

/* ---------- player card: what a click on a name opens ---------- */

const pcard = el('div', { class: 'pcard', role: 'dialog', 'aria-label': L('Player'), hidden: '' });
document.body.append(pcard);
let pcardFor = null;
let pcardReq = 0;
const playerChatCache = new Map(); // query -> { at, promise }

// key: "uuid=…" or "name=…"; events adds their messages, deaths and advancements.
function fetchPlayerChat(key, { events = false, fresh = false } = {}) {
  const k = `${key}|${events}`;
  const hit = playerChatCache.get(k);
  if (!fresh && hit && Date.now() - hit.at < 60_000) return hit.promise;
  const promise = api(`/api/chat/player?${key}&today=${startOfTodayTs()}${events ? '&events=1' : ''}`);
  playerChatCache.set(k, { at: Date.now(), promise });
  promise.catch(() => playerChatCache.delete(k));
  return promise;
}

const nameParts = (display, name) => (display
  ? swapParts(display, name).map((p) => (p.c ? el('span', { class: 'mc', style: mcStyle(p.c), text: p.t }) : p.t))
  : [shownName(name)]);

function playedBetween(sessions, from, to) {
  let total = 0;
  for (const [s, e] of sessions) {
    const overlap = Math.min(e, to) - Math.max(s, from);
    if (overlap > 0) total += overlap;
  }
  return total;
}

// Little bars, one per hour: bars = [{ v (minutes), now?, tip: tooltip rows }], labels = [[fraction across, text]],
// scaled to fullAt minutes (or the biggest bar).
// The bars stretch to any width; the hour labels sit under them as text, so they never stretch.
function hourBars(bars, labels, aria, fullAt = null, H = 40) {
  const W = 240, slot = W / bars.length;
  const max = fullAt ?? Math.max(10, ...bars.map((b) => b.v));
  const svg = sv('svg', { width: '100%', height: H, viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'pc-graph', role: 'img', 'aria-label': aria });
  bars.forEach((b, i) => {
    const bh = Math.max(b.v > 0.5 ? 2 : 1, (b.v / max) * H);
    const bar = sv('rect', { x: i * slot + 1, y: H - bh, width: slot - 2, height: bh, rx: 1.5, class: `pc-bar${b.now ? ' now' : ''}${b.v <= 0.5 ? ' zero' : ''}` });
    bar.dataset.i = i;
    svg.append(bar);
  });
  svg.addEventListener('pointermove', (e) => {
    const i = e.target.dataset?.i;
    if (i == null) return hideTip();
    showTip(e.clientX, e.clientY, bars[i].tip);
  });
  svg.addEventListener('pointerleave', hideTip);
  const axis = el('div', { class: 'pc-axis' }, ...labels.map(([f, text]) => el('span', { style: `left:${f * 100}%`, text })));
  return el('div', { class: 'pc-hours' }, svg, axis);
}

// Minutes online in each of the last 24 hours, oldest first, ending with the hour now.
function last24Hours(sessions) {
  const now = nowSec();
  const hourNow = Math.floor(now / 3600) * 3600;
  const first = hourNow - 23 * 3600;
  const mins = Array(24).fill(0);
  for (const [s, e] of sessions) {
    if (e <= first) continue;
    eachHourChunk(Math.max(s, first), Math.min(e, now), (h, secs) => {
      const i = Math.round((h - first) / 3600);
      if (i >= 0 && i < 24) mins[i] += secs / 60;
    });
  }
  const bars = mins.map((v, i) => {
    const t = first + i * 3600;
    const h = hourInfo(t).hour;
    return {
      v, now: i === 23,
      tip: [{ value: v < 0.5 ? L('Not on') : `${Math.round(v)} min` },
        { label: `${i === 23 ? L('This hour') : fmt(t, { weekday: 'short' })}, ${hourName(h)}–${hourName((h + 1) % 24)}` }],
    };
  });
  const labels = [];
  for (let i = 0; i < 24; i++) {
    const h = hourInfo(first + i * 3600).hour;
    if (h % 6 === 0 && i < 20) labels.push([i / 24, hourName(h, true)]);
  }
  labels.push([1, L('now')]);
  return hourBars(bars, labels, L('Time online in each of the last 24 hours'), 60); // a full bar is the whole hour
}

// Average minutes online in each hour of the day since the season began. Each hour of the day is
// divided by how many times it has come round since then, so a new season isn't averaged over days
// that hadn't happened yet.
function usualActivity(sessions) {
  const now = archived() && state.status?.last?.ts ? state.status.last.ts : nowSec();
  const start = chartStart() ?? sessions[0]?.[0] ?? now;
  const mins = Array(24).fill(0);
  const seen = Array(24).fill(0); // hours of each hour of the day since the start
  if (start < now) eachHourChunk(start, now, (h, secs) => { seen[hourInfo(h).hour] += secs / 3600; });
  for (const [s, e] of sessions) {
    const a = Math.max(s, start), b = Math.min(e, now);
    if (b > a) eachHourChunk(a, b, (h, secs) => { mins[hourInfo(h).hour] += secs / 60; });
  }
  const avg = mins.map((m, h) => (seen[h] > 0 ? m / Math.max(1, seen[h]) : 0));
  const nowHour = hourInfo(nowSec()).hour;
  const days = Math.max(1, Math.round((now - start) / 86400));
  const bars = avg.map((v, h) => ({
    v, now: !archived() && h === nowHour,
    tip: [{ value: v < 1 ? L('Rarely on') : `${Math.round(v)} min`, label: v < 1 ? null : L('avg') },
      { label: `${hourName(h)}–${hourName((h + 1) % 24)}, ${archived() ? L('whole season') : L('since the season began')}` }],
  }));
  return {
    graph: hourBars(bars, [0, 6, 12, 18].map((h) => [h / 24, hourName(h, true)]), L('Usual activity by hour'), null, 58),
    sub: Ln(days, 'avg minutes, over {n} day', 'avg minutes, over {n} days'),
  };
}

function pcStat(value, label) {
  return el('div', { class: 'pc-stat' }, el('div', { class: 'pc-value', text: value }), el('div', { class: 'pc-label', text: label }));
}

function renderCard({ name, uuid, chatInfo, player, error }) {
  const display = chatInfo?.display;
  const headRow = el('div', { class: 'pc-head' },
    headImg(name || 'MHF_Steve', 48, { width: 48, height: 48, class: 'pc-avatar' }),
    el('div', { class: 'pc-who' },
      el('div', { class: 'pc-name' }, ...(rosterOf(name) ? [el('span', { class: `team-dot team-${rosterOf(name).team}`, title: teamLabel(rosterOf(name).team) })] : []),
        ...nameParts(display, name || '…')),
      el('div', { class: 'pc-status', id: 'pc-status' })));
  const kids = [headRow];
  // The line under the name, the same everywhere: "Online since 3:59 PM" while they're on (from the live list, as the
  // chips have it, so it's right even when their sessions were fetched a minute ago), else "Last seen 12m ago".
  const status = headRow.querySelector('.pc-status');
  const on = !archived() && uuid ? onlineNow().online.find((o) => o.uuid === uuid) : null;
  const vanished = !on && !archived() && uuid && onlineNow().vanished.some((o) => o.uuid === uuid);
  // (and, beside it in the AFK color, that they're away from their keyboard and for how long)
  if (on) status.append(el('span', {}, el('span', { class: 'pc-on', text: L('Online') }), ` ${L('since {time}', { time: clock(on.start_ts) })}`,
    ...(on.afk && afkShown() ? [' · ', el('span', { class: 'pc-afk', text: L('AFK') }), ` ${dur(Math.max(60, nowSec() - on.afk))}`] : [])));
  else if (vanished) status.textContent = L('Vanished');
  else if (player) status.textContent = player.sessions.length ? L('Last seen {ago}', { ago: ago(player.sessions.at(-1)[1]) }) : L('Not seen yet');
  if (error) {
    kids.push(el('div', { class: 'pc-note', text: error }));
  } else if (!player) {
    kids.push(el('div', { class: 'pc-note loading', text: L('Loading…') }));
  } else {
    const sessions = player.sessions.map(([s, e]) => [s, e + player.poll_seconds]);
    const now = nowSec();
    kids.push(
      archived()
        ? el('div', { class: 'pc-stats' },
          pcStat(num(chatInfo.total), Ln(chatInfo.total, 'message', 'messages')),
          pcStat(dur(playedBetween(sessions, 0, now)), L('played')),
          pcStat(num(sessions.length), Ln(sessions.length, 'session', 'sessions')))
        : el('div', { class: 'pc-stats' },
          pcStat(num(chatInfo.today), Ln(chatInfo.today, 'message today', 'messages today')),
          pcStat(dur(playedBetween(sessions, startOfTodayTs(), now)), L('played today')),
          pcStat(dur(playedBetween(sessions, now - 7 * 86400, now)), L('last 7 days'))),
      el('div', { class: 'pc-section', text: L('Past 24 hours') }),
      last24Hours(sessions),
      el('a', { class: 'pc-open', href: `#/player/${uuid}` }, L('View profile')),
    );
  }
  pcard.replaceChildren(...kids);
}

function placeCard() {
  if (!pcardFor || pcard.hidden) return;
  const r = pcardFor.getBoundingClientRect();
  const w = pcard.offsetWidth, h = pcard.offsetHeight;
  const x = Math.min(Math.max(8, r.left), innerWidth - w - 8);
  let y = r.bottom + 6;
  if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
  pcard.style.left = `${x}px`;
  pcard.style.top = `${y}px`;
}

async function openCard(a) {
  if (pcardFor === a && !pcard.hidden) return closeCard();
  hideTip();
  pcardFor = a;
  const req = ++pcardReq;
  let uuid = a.dataset.uuid || null;
  let name = a.dataset.name || knownNames.get(uuid) || '';
  renderCard({ name, uuid });
  pcard.hidden = false;
  if (!reducedMotion()) pcard.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 140, easing: 'ease-out' });
  placeCard();
  try {
    const chatInfo = await fetchPlayerChat(uuid ? `uuid=${uuid}` : `name=${encodeURIComponent(name)}`);
    uuid = chatInfo.uuid;
    name = chatInfo.name;
    knownNames.set(uuid, name);
    const player = await fetchPlayer(uuid);
    if (req !== pcardReq) return;
    renderCard({ name, uuid, chatInfo, player });
  } catch (err) {
    if (req !== pcardReq) return;
    renderCard({ name, uuid, error: /→ 404$/.test(err.message) ? L('Not seen on the server yet.') : L('Couldn’t load this player.') });
  }
  placeCard();
}

function closeCard() {
  pcard.hidden = true;
  pcardFor = null;
  pcardReq++;
  hideTip();
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-card]');
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  openCard(a);
});
document.addEventListener('pointerdown', (e) => {
  if (!pcard.hidden && !pcard.contains(e.target) && !e.target.closest('[data-card]')) closeCard();
});
for (const type of ['wheel', 'touchmove']) {
  document.addEventListener(type, (e) => { if (!pcard.hidden && !pcard.contains(e.target)) closeCard(); }, { passive: true });
}
window.addEventListener('resize', () => { if (!pcard.hidden) closeCard(); });
window.addEventListener('scroll', () => { if (!pcard.hidden) closeCard(); }, { passive: true }); // the page, not the chat log
window.addEventListener('hashchange', closeCard);

// A chat mark picked on a player's activity strip: a look at it, and a way to it in the chat log.
function openChatPeek([id, ts, kind, text, backend], x, y) {
  const anchor = { getBoundingClientRect: () => new DOMRect(x - 8, y, 0, 0) };
  if (pcardFor?.peek === id && !pcard.hidden) return closeCard();
  hideTip();
  pcardFor = anchor;
  anchor.peek = id;
  pcardReq++;
  const d = state.playerData;
  const name = knownNames.get(state.playerShown) || '';
  const what = CHAT_KINDS[kind] || CHAT_KINDS.chat;
  const talk = kind === 'chat' || kind === 'say' || kind === 'emote';
  const go = el('button', { type: 'button', class: 'pc-open', text: L('Show in chat log →') });
  go.addEventListener('click', () => {
    chat.pendingJump = { id, ts, backend };
    closeCard();
    location.hash = '#/chat';
  });
  pcard.replaceChildren(
    el('div', { class: 'peek-head' },
      el('span', { class: 'key', style: `background:${what.color}` }),
      el('span', { class: 'peek-kind', text: L(what.label) }),
      el('time', { text: fmt(ts / 1000, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })),
    el('div', { class: `peek-text peek-${kind}` },
      ...(talk ? [el('span', { class: 'msg-name' }, ...nameParts(d?.chat?.display, name)), kind === 'emote' ? ' ' : ': '] : []),
      text.length >= 200 ? `${text}…` : text),
    ...(chatLogShown() ? [go] : []));
  pcard.hidden = false;
  placeCard();
}

/* ---------- chat search (⌘F / Ctrl+F on the chat page) ---------- */

// Searching and filtering happen in the log itself: while there's something to find, the log shows only the lines that match,
// in time order with the newest at the bottom, loading older ones as it's scrolled up, exactly as it does otherwise. The whole
// log is kept meanwhile (chat.messages goes on getting what's new), so closing the search puts it back where it was.
const search = {
  q: '', in: 'all', from: '', kind: '',
  shown: null, // what the lines in the log were found by ({ q, in }) while it's showing found ones, else null
  results: [], // those lines, oldest first (messages, or whispers)
  more: false, loading: false, req: 0, players: null, timer: 0,
  back: null, // where the whole log was: { bottom: at its end, anchor }
};
const SEARCH_PAGE = 100;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
$('#sf-from').dataset.search = L('Find a player');
$('#search-kbd').textContent = isMac ? '⌘F' : 'Ctrl F';

const searching = () => !!(search.q.trim() || search.from || search.kind);
// Every message this page has, in the log or found: for changes to one of them (an admin's), which can be in both.
const loadedMessages = () => (search.shown ? [...chat.messages, ...search.results.filter((m) => m.kind !== 'whisper')] : chat.messages);
function dropMessages(test) {
  const n = loadedMessages().length;
  chat.messages = chat.messages.filter((m) => !test(m));
  search.results = search.results.filter((m) => m.kind === 'whisper' || !test(m));
  return loadedMessages().length !== n;
}

function openSearch() {
  closeCard();
  const q = $('#search-q');
  q.focus();
  q.select();
}

// Closing it takes the search and every filter off, and the log is all of its messages again. redraw: false when what comes
// next draws the log itself.
function closeSearch({ redraw = true } = {}) {
  clearTimeout(search.timer);
  search.req++;
  Object.assign(search, { q: '', in: 'all', from: '', kind: '', loading: false });
  $('#search-q').value = '';
  $('#sf-from').value = '';
  $('#sf-kind').value = '';
  toggleFilters(false);
  syncSearchFilters();
  showWholeLog(redraw);
}

// The log as it was before anything was searched for.
function showWholeLog(redraw = true) {
  chatScroll.classList.remove('busy');
  if (!search.shown) return syncSearchBar();
  const back = search.back;
  Object.assign(search, { shown: null, results: [], more: false, back: null });
  syncSearchBar();
  if (!redraw || !chat.loaded || $('#view-chat').hidden) return;
  renderChat();
  if (!back || back.bottom || !chat.lines.some((l) => l.id === back.anchor?.id)) setScroll(chatScroll.scrollHeight);
  else restoreAnchor(back.anchor);
  chat.bottomGap = fromBottom();
  markSeen();
  renderUnread();
  updateChatJump();
  syncChatTime();
  fillChat();
}

async function loadSearchPlayers() {
  if (search.players) return;
  const { players } = await api('/api/chat/players');
  if (search.players) return; // (asked for twice at once)
  search.players = players;
  for (const p of players) knownNames.set(p.uuid, p.name);
  $('#sf-from').append(...players.map((p) => el('option', { value: p.uuid, text: p.n ? `${p.name} (${p.n.toLocaleString()})` : p.name })));
}

// Whispers is one of the kinds for whoever can see some here: their own, or everyone's for admins who switched that on.
function syncWhisperKind() {
  const me = compose.me, sel = $('#sf-kind');
  const can = !!me?.whispers?.on && !!(me.ign || me.admin || me.whispers.all) && !archived() && SEASON === CURRENT_SEASON;
  const opt = sel.querySelector('option[value="whisper"]');
  if (can === !!opt) return;
  if (can) return sel.append(el('option', { value: 'whisper', text: L('Whispers') }));
  opt.remove();
  if (search.kind !== 'whisper') return;
  search.kind = sel.value = '';
  syncSearchFilters();
  searchSoon();
}

function syncSearchFilters() {
  for (const b of $('#sf-in').children) b.setAttribute('aria-pressed', String(b.dataset.v === search.in));
  const n = (search.in !== 'all') + !!search.from + !!search.kind;
  const badge = $('#search-filter-n');
  badge.hidden = !n;
  badge.textContent = n;
  syncSearchBar();
}

// The bar's own state: how many were found, and Close while there's anything to close.
function syncSearchBar() {
  const n = search.results.length;
  const count = $('#search-count');
  count.hidden = !search.shown;
  count.textContent = search.shown ? L('{n} found', { n: `${num(n)}${search.more ? '+' : ''}` }) : '';
  $('#search-close').hidden = !(searching() || search.in !== 'all' || search.shown || !$('#search-filters').hidden);
}

function searchParams(before) {
  const q = search.q.trim();
  const params = new URLSearchParams({ limit: SEARCH_PAGE });
  if (q) params.set('q', q);
  if (q && search.in !== 'all') params.set('in', search.in);
  if (search.from) params.set('from', search.from);
  if (search.kind) params.set('kind', search.kind);
  if (before) params.set('before', `${before.ts}:${before.id}`);
  return params;
}

// Finds the newest that match and shows them in the log, at the bottom of it.
async function runSearch() {
  clearTimeout(search.timer);
  const req = ++search.req;
  search.loading = false;
  if (!searching()) return showWholeLog();
  chatScroll.classList.add('busy');
  try {
    const res = await api(`/api/chat/search?${searchParams()}`);
    if (req !== search.req) return;
    if (!search.shown) search.back = { bottom: fromBottom() < 60 && chat.pinned == null, anchor: chatAnchor() };
    Object.assign(search, { shown: { q: search.q.trim(), in: search.in }, results: res.results.reverse(), more: res.more });
    chat.pinned = null;
    syncSearchBar();
    renderChat();
    setScroll(chatScroll.scrollHeight);
    chat.bottomGap = 0;
    updateChatJump();
    syncChatTime();
  } finally {
    if (req === search.req) chatScroll.classList.remove('busy');
  }
  fillChat();
}

// Older ones that match, as the log is scrolled up.
async function findOlder() {
  if (search.loading || !search.more || !search.results.length) return;
  search.loading = true;
  const req = search.req;
  renderChatEdge();
  try {
    const res = await api(`/api/chat/search?${searchParams(search.results[0])}`);
    if (req !== search.req) return;
    const anchor = chatAnchor();
    search.results = res.results.reverse().concat(search.results);
    search.more = res.more;
    search.loading = false;
    syncSearchBar();
    renderChat();
    restoreAnchor(anchor);
  } finally {
    if (req === search.req) { search.loading = false; renderChatEdge(); }
  }
  fillChat();
}

// Something new was said while the log shows what was found: whatever of it matches is added at the bottom.
async function findNewer() {
  if (!search.shown) return;
  const req = search.req;
  const res = await api(`/api/chat/search?${searchParams()}`);
  if (req !== search.req || !search.shown) return;
  const known = new Set(search.results.map((m) => m.id));
  const last = search.results.at(-1);
  const fresh = res.results.filter((m) => !known.has(m.id) && (!last || m.ts >= last.ts)).reverse();
  if (!fresh.length) return;
  const stick = fromBottom() < 60, anchor = chatAnchor();
  search.results = search.results.concat(fresh);
  syncSearchBar();
  renderChat(new Set(fresh.map((m) => m.id)));
  if (stick) setScroll(chatScroll.scrollHeight);
  else restoreAnchor(anchor);
  updateChatJump();
}

// Marks what was typed wherever it's in a line that was found: in names, in messages, or both, as it was looked for.
function markFound(node, { q, in: where }) {
  if (!q) return;
  const needle = q.toLowerCase();
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
    acceptNode: (t) => {
      if (t.parentElement.closest('time, .msg-tag, .bk-tag, .found-go')) return NodeFilter.FILTER_REJECT;
      if (where === 'name' && !t.parentElement.closest('.msg-name')) return NodeFilter.FILTER_REJECT;
      if (where === 'text' && t.parentElement.closest('.msg-meta')) return NodeFilter.FILTER_REJECT;
      return t.data.toLowerCase().includes(needle) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const hits = [];
  while (walk.nextNode()) hits.push(walk.currentNode);
  for (const t of hits) t.replaceWith(...highlighted(t.data, q));
}
// Where the words matched, marked. With nothing typed there's nothing to mark, and it has to stop there: an empty needle is
// found at every place, so the loop below would never end (it crashed the tab when the header's player search opened).
function highlighted(text, q) {
  if (!q) return [text];
  const out = [];
  const lower = text.toLowerCase(), needle = q.toLowerCase();
  let at = 0;
  for (let i = lower.indexOf(needle); i !== -1; i = lower.indexOf(needle, at)) {
    if (i > at) out.push(text.slice(at, i));
    out.push(el('mark', { text: text.slice(i, i + needle.length) }));
    at = i + needle.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

// On each line that was found: a button to read it where it was said, in the whole log.
function foundGo(m) {
  const b = el('button', { type: 'button', class: 'found-go', title: L('Close the search and go to this message'), 'aria-label': L('Show in chat') }, el('span', { text: L('Show in chat') }));
  b.addEventListener('click', () => {
    if (m.kind === 'whisper') {
      addWhispers([m]); // (put in the log if it wasn't loaded)
      jumpChatTo((m.ts + 0.5) / 1000, null, m.id).catch((e) => showError(e.message));
    } else jumpChatTo(m.ts / 1000, m.id).catch((e) => showError(e.message));
  });
  return b;
}

function toggleFilters(open = $('#search-filters').hidden) {
  $('#search-filters').hidden = !open;
  $('#search-filter-btn').setAttribute('aria-expanded', String(open));
  if (open) loadSearchPlayers().catch(() => {});
  syncSearchBar();
}

const searchSoon = () => {
  clearTimeout(search.timer);
  search.timer = setTimeout(() => runSearch().catch((e) => showError(e.message)), 220);
};
$('#search-close').addEventListener('click', () => { closeSearch(); $('#search-q').blur(); });
$('#search-filter-btn').addEventListener('click', () => toggleFilters());
$('#search-q').addEventListener('input', (e) => { search.q = e.target.value; syncSearchBar(); searchSoon(); });
$('#search-q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runSearch().catch((err) => showError(err.message));
});
$('#sf-in').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  search.in = b.dataset.v;
  syncSearchFilters();
  if (search.q.trim()) searchSoon();
});
$('#sf-from').addEventListener('change', (e) => { search.from = e.target.value; syncSearchFilters(); searchSoon(); });
$('#sf-kind').addEventListener('change', (e) => { search.kind = e.target.value; syncSearchFilters(); searchSoon(); });
syncSearchFilters();

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f' && !$('#view-chat').hidden) {
    e.preventDefault();
    openSearch();
  } else if (e.key === 'Escape' && !e.defaultPrevented) {
    if (!pcard.hidden) closeCard();
    else if (!$('#view-chat').hidden && !$('#search-close').hidden) { closeSearch(); $('#search-q').blur(); }
  }
});

/* ---------- combat: kills and deaths ---------- */

// Every death in the season comes from /api/combat once (then only what's new), and the Combat
// page and each player's combat card are worked out from it here, for whatever range is picked.

const CAUSE_LABELS = {
  melee: 'Slain', shot: 'Shot', explosion: 'Explosion', fall: 'Fall', fire: 'Fire', lava: 'Lava', drown: 'Drowning',
  void: 'The void', border: 'World border', magic: 'Magic', wither: 'Wither', sonic: 'Sonic boom', lightning: 'Lightning', crush: 'Crushed',
  suffocation: 'Suffocation', starve: 'Starvation', thorns: 'Thorns', freeze: 'Freezing', other: 'Other', unknown: 'Unknown',
};
const mobLabel = (mob) => mob.replace(/^.*:/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
// What ended a death no player caused: the creature if there was one, else how.
const naturalCause = (d) => (d.mob ? mobLabel(d.mob) : L(CAUSE_LABELS[d.cause] || 'Other'));
// a sword, point up and to the right: blade, crossguard, grip, pommel
const SWORD_ICON = ['M13.5 2.5 10.6 3 4.9 8.7', 'M13.5 2.5 13 5.4 7.3 11.1', 'M3.4 7.2l5.4 5.4', 'M6.1 9.9 3.4 12.6', 'M2.7 13.3h.01'];
const teamOf = (name) => rosterOf(name)?.team ?? null;

const combat = {
  rows: [], // every death this season, oldest first: { id, ts (seconds), victim, killer, cause, mob, backend, weapon, item }
  mob: null, // everyone's mob kills each hour for the range on show (loadMobKills)
  uuids: new Map(), // lowercased name -> uuid, for the players named in them
  maxId: 0,
  loaded: false,
  pending: null,
  sort: (() => {
    const [key, dir] = (recall('combatSort') || '').split(':');
    return /^[a-z_]{1,16}$/.test(key || '') ? { key, dir: dir === '1' ? 1 : -1 } : { key: 'kills', dir: -1 };
  })(),
  chartMode: recall('combatChart') === 'total' ? 'total' : 'each',
  // what the leaderboard counts: 'log' (the death log, for the range picked), or 'ext' (an extension's own count,
  // combatBoard); null until the visitor picks, when the extension says which it opens on
  source: ['log', 'ext'].includes(recall('combatSource')) ? recall('combatSource') : null,
  view: null, // what the page last drew: { from, to, rows, buckets, hourly }
};

// Loads the season's deaths; later calls fetch only what's been logged since.
function loadCombat() {
  if (combat.pending) return combat.pending;
  if (combat.loaded && archived()) return Promise.resolve();
  combat.pending = (async () => {
    // a big server's come in pages: `more` is where the next one starts
    const res = { rows: [], max_id: 0 };
    for (let more = ''; more !== null;) {
      const q = [combat.loaded && `after=${combat.maxId}`, more && `from=${more}`].filter(Boolean).join('&');
      const page = await api(`/api/combat${q && `?${q}`}`);
      for (const [name, uuid] of Object.entries(page.uuids || {})) combat.uuids.set(name, uuid);
      res.rows = res.rows.concat(page.rows);
      res.max_id = Math.max(res.max_id, page.max_id || 0);
      more = page.more ?? null;
    }
    const have = new Set(combat.rows.map((d) => d.id));
    // (imported: [source, span from, span to] for a death an import only knows the session of, src/admin/imports/plan.js)
    const fresh = res.rows.filter((r) => !have.has(r[0])).map(([id, ts, victim, killer, cause, mob, backend, weapon, item, imported]) => ({ id, ts, victim, killer, cause, mob, backend, weapon, item, imported }));
    for (const d of fresh) {
      for (const n of [d.victim, d.killer]) {
        const uuid = n && combat.uuids.get(n.toLowerCase());
        if (uuid && !knownNames.has(uuid)) knownNames.set(uuid, n);
      }
    }
    if (fresh.length) combat.rows = combat.rows.concat(fresh).sort((a, b) => a.ts - b.ts || a.id - b.id);
    combat.maxId = Math.max(combat.maxId, res.max_id || 0);
    combat.loaded = true;
    return fresh.length;
  })().finally(() => { combat.pending = null; });
  return combat.pending;
}

const combatUuid = (name) => combat.uuids.get(name.toLowerCase()) || uuidForName(name);

// Kills, deaths and K/D for everyone in these deaths (and everyone on the roster, even with none).
function combatPlayers(rows, { everyone = true } = {}) {
  const by = new Map();
  const get = (name) => {
    const key = name.toLowerCase();
    if (!by.has(key)) by.set(key, { key, name: rosterOf(name)?.ign || name, kills: 0, deaths: 0, pvpDeaths: 0 });
    return by.get(key);
  };
  if (everyone) for (const p of roster.values()) get(p.ign);
  for (const d of rows) {
    const v = get(d.victim);
    v.deaths++;
    if (d.killer) {
      v.pvpDeaths++;
      get(d.killer).kills++;
    }
  }
  for (const p of by.values()) p.kd = p.kills / Math.max(1, p.deaths);
  return [...by.values()];
}
const fmtKd = (p) => (p.kills + p.deaths === 0 ? '–' : p.kd.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/* the range the whole page shows */

const COMBAT_PRESETS = [
  { v: '24h', label: '24h', unit: 'hour', count: 24, long: 'Last 24 hours' },
  dayPreset(7), dayPreset(30),
  { v: 'all', label: 'All', unit: 'all', count: 0, long: 'All time' },
];

// The most days a chart gives a bar each: with more, "All" has one for each week.
const MAX_DAY_BARS = 400;

// Whole weeks from `first` (unix seconds) to today, counted back from today so that the newest is as full as the rest.
function weekBuckets(first) {
  const buckets = [];
  const since = hourInfo(first).date;
  for (let last = todayStr(); last >= since; last = addDays(last, -7)) {
    const date = addDays(last, -6);
    buckets.unshift({ key: date, date, last, start: zonedTs(date), end: zonedTs(addDays(last, 1)) });
  }
  return { from: buckets[0].start, to: buckets.at(-1).end, live: true, buckets };
}

// The picked range as { from, to, rows (the deaths in it), buckets, unit }: one bucket per hour for up to two days,
// else one per day, or per week for more than MAX_DAY_BARS of them.
function combatView() {
  const w = cbCtl.get();
  let r = resolveWindow(w);
  if (w.unit === 'all') {
    const first = Math.min(state.dataStart ?? nowSec(), combat.rows[0]?.ts ?? nowSec());
    const now = nowSec();
    r = now - first <= 48 * 3600
      ? resolveWindow({ unit: 'hour', count: Math.max(6, Math.ceil((currentHourEnd() - first) / 3600)), end: null })
      : daysCovered(first) > MAX_DAY_BARS ? weekBuckets(first)
        : resolveWindow({ unit: 'day', count: daysCovered(first), end: null });
    r = { ...r, all: true };
  }
  const rows = r.all ? combat.rows : combat.rows.filter((d) => d.ts >= r.from && d.ts < r.to);
  const hourly = r.buckets[0].end - r.buckets[0].start <= 3600;
  return { ...r, w, rows, hourly, unit: hourly ? 'hour' : r.buckets[0].last ? 'week' : 'day' };
}
const eachUnit = (unit) => (unit === 'hour' ? L('each hour') : unit === 'week' ? L('each week') : L('each day'));
// A week as its first and last day, "Mar 3 – Mar 9, 2025".
const weekName = (b) => `${fmtDay(b.date, { month: 'short', day: 'numeric' })} – ${fmtDay(b.last, { month: 'short', day: 'numeric', year: 'numeric' })}`;
// Under a chart of more than a year: "Mar 2025". At least five weeks apart, so none is there twice.
const monthName = (date) => fmtDay(date, { month: 'short', year: 'numeric' });
const monthEvery = (slot) => Math.max(5, Math.ceil(Math.max(80, monthName('2026-09-15').length * 7.5) / slot));

/* The teams against each other: each one's deaths, split by what caused them */

// For the teams in the scoreboard (the admin page picks them): { id: { kills, own, other, deaths,
// by: { killer's team: n } } }, and '#outside': deaths of anyone not on one of them. A kill by someone
// who isn't on one of these teams counts with the other deaths.
function factionTotals(rows, shown) {
  const t = { '#outside': 0 }; // (no team's id starts with #)
  for (const x of shown) t[x.id] = { kills: 0, own: 0, other: 0, deaths: 0, by: {} };
  for (const d of rows) {
    const vt = teamAt(d.victim, d.ts); // the teams they were on when it happened
    const kt = d.killer ? teamAt(d.killer, d.ts) : null;
    if (!vt || !t[vt]) { t['#outside']++; continue; }
    t[vt].deaths++;
    if (kt && kt !== vt && t[kt]) {
      t[kt].kills++;
      t[vt].by[kt] = (t[vt].by[kt] || 0) + 1;
    } else if (kt === vt) t[vt].own++;
    else t[vt].other++;
  }
  return t;
}

// On a network showing all its servers, a card's switch of its own: Total, or only what happened on one server. pick is where
// this viewer's choice is kept for next time ('*' is Total: the unnamed server's id is ''), redraw draws the card again.
//   mode() -> '*' or the server's id    rows(deaths) -> those that count    sync(having) -> brings the buttons up to date.
// having: the ids of the servers with something to show this season, whether or not it's in the range on show. Only those
// have a button, and with none of them there's no switch.
function serverSwitch(sel, pick, redraw) {
  const box = typeof sel === 'string' ? $(sel) : sel;
  const servers = BK.on == null && BK.list.length > 1 && !DUMMY ? BK.list : [];
  let on = recall(pick) ?? '*';
  let offered = [];
  const mode = () => (offered.includes(on) ? on : '*');
  if (servers.length) {
    box.append(...[{ id: '*', name: L('Total') }, ...servers].map((b) => el('button', { type: 'button', 'data-v': b.id, text: b.name })));
  }
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.dataset.v === mode()) return;
    on = b.dataset.v;
    remember(pick, on);
    redraw();
  });
  return {
    mode,
    rows: (list) => (mode() === '*' ? list : list.filter((d) => (d.backend ?? '') === mode())),
    picked: () => on,
    sync: (having) => {
      offered = servers.map((b) => b.id).filter((id) => having.has(id));
      box.hidden = !offered.length;
      for (const b of box.children) {
        b.hidden = b.dataset.v !== '*' && !offered.includes(b.dataset.v);
        b.setAttribute('aria-pressed', String(b.dataset.v === mode()));
      }
    },
  };
}
// the servers any of the season's deaths happened on (of those that count, given counts)
function deathServers(counts = null) {
  const out = new Set();
  for (const d of combat.rows) if (!out.has(d.backend ?? '') && (!counts || counts(d))) out.add(d.backend ?? '');
  return out;
}
const scoreServer = serverSwitch('#cb-score-server', 'scoreServer', () => renderFactionBar());
const chartServer = serverSwitch('#cb-chart-server', 'combatChartServer', () => renderCombatChart());
const boardServer = serverSwitch('#cb-lb-server', 'combatBoardServer', () => renderCombatLeaderboard());
const weaponServer = serverSwitch('#cb-wp-server', 'combatWeaponServer', () => renderWeapons());
// (Over time's keys are made with its chart, and this goes among them: trendKeys)
const trendServerBox = el('div', { class: 'seg seg-wrap cbt-server', role: 'group', 'aria-label': L('Which server'), hidden: '' });
const trendServer = serverSwitch(trendServerBox, 'combatTrendServer', () => renderCombatTrend());

// One long bar of every death. With two teams it's a tug of war: left of the divider is every death
// of the second team (the ones nobody on the other side caused, hatched; then its own team kills;
// then the first team's kills, ending at the divider), and right of it, mirrored, every death of the
// first. A team shown "in the middle" (the admin page) sits between those two sides, with no headline
// of its own: its deaths, with its kills of the first team to their left and of the second to their
// right. With any other number of sides, each team gets a block of its deaths in order, the kills
// against it in the color of the team that made them. A segment that would be empty isn't there at all.
function renderFactionBar() {
  const card = $('#cb-score-card');
  const shown = teams.filter((t) => t.bar);
  card.hidden = !roster.size || !shown.length;
  if (card.hidden || !combat.view) return;
  const sides = shown.filter((t) => !t.middle);
  const tug = sides.length === 2;
  const mids = tug ? shown.filter((t) => t.middle) : [];
  card.querySelector('h2').textContent = tug ? L('{a} vs {b}', { a: sides[0].short, b: sides[1].short }) : shown.length === 1 ? shown[0].name : groupWords() ? L('Groups') : L('Teams');
  const root = $('#cb-score');
  scoreServer.sync(deathServers((d) => shown.some((x) => x.id === teamAt(d.victim, d.ts)))); // (only their deaths are in the bar)
  const t = factionTotals(scoreServer.rows(combat.view.rows), shown);
  const total = shown.reduce((n, x) => n + t[x.id].deaths, 0);
  const seg = (cls, n, tipRows) => {
    if (!n) return null;
    const s = el('div', { class: `fb-seg ${cls}`, style: `flex-grow:${n}` }, n / total > 0.06 ? el('span', { text: String(n) }) : null);
    s.tipRows = tipRows;
    s.n = n;
    return s;
  };
  const tipRow = (n, what, id) => [{ value: num(n), label: what, color: teamVar(id) }];
  const other = (x) => seg(`fb-other fb-${x.id}`, t[x.id].other, tipRow(t[x.id].other, L('Other {team} deaths: mobs, falls, lava…', { team: x.short }), x.id));
  const own = (x) => seg(`fb-own fb-${x.id}`, t[x.id].own, tipRow(t[x.id].own, groupWords() ? L('{team} players killed by their own group', { team: x.short }) : L('{team} players killed by their own team', { team: x.short }), x.id));
  const killed = (v, k) => seg(`fb-kills fb-${k.id}`, t[v.id].by[k.id] || 0, tipRow(t[v.id].by[k.id] || 0, L('{team} players killed by {by}', { team: v.short, by: k.short }), k.id));
  const key = (cls, text) => el('span', {}, el('i', { class: `fb-key ${cls}` }), text);
  const anyOwn = shown.some((x) => !mids.includes(x) && t[x.id].own);
  const legend = el('div', { class: 'legend fb-legend' },
    ...shown.filter((x) => shown.length > 1 && !mids.includes(x)).map((x) => key(`fb-kills fb-${x.id}`, L('{team} kills', { team: x.short }))),
    ...mids.flatMap((x) => [key(`fb-kills fb-${x.id}`, L('{team} kills', { team: x.short })), key(`fb-all fb-${x.id}`, L('{team} deaths', { team: x.short }))]),
    ...(anyOwn ? [key('fb-own fb-mix', groupWords() ? L('Killed by their own group') : L('Killed by their own team'))] : []),
    key('fb-other fb-mix', L('Other deaths (mobs, falls, lava…)')),
    ...(t['#outside'] ? [el('span', { class: 'muted', text: shown.length === 1
      ? Ln(t['#outside'], '{n} death of players not on this team not shown', '{n} deaths of players not on this team not shown')
      : Ln(t['#outside'], '{n} death of players not on these teams not shown', '{n} deaths of players not on these teams not shown') })] : []));
  const none = el('span', { class: 'fb-none', text: L('No deaths in this range yet') });
  const ends = (segs) => { segs[0]?.classList.add('fb-first'); segs.at(-1)?.classList.add('fb-last'); return segs; };
  const count = (segs) => segs.reduce((n, s) => n + s.n, 0);

  if (tug) {
    const [a, b] = sides; // b's deaths on the left, a's on the right
    // a team in the middle: every death of its players as one segment, between its kills of a and its
    // kills of b. Those can be slivers beside the rest (one kill among hundreds of deaths), so all
    // three share one tooltip that lists everything the team did and had done to it.
    const midRows = (x) => {
      const d = t[x.id];
      const rows = [];
      for (const k of sides) if (t[k.id].by[x.id]) rows.push({ value: num(t[k.id].by[x.id]), label: L('{team} players killed by {by}', { team: k.short, by: x.short }), color: teamVar(x.id) });
      if (d.deaths) rows.push({ value: num(d.deaths), label: Ln(d.deaths, '{team} death', '{team} deaths', { team: x.short }), color: teamVar(x.id) });
      for (const k of shown) if (k !== x && d.by[k.id]) rows.push({ value: num(d.by[k.id]), label: L('killed by {by}', { by: k.short }), color: teamVar(k.id) });
      if (d.own) rows.push({ value: num(d.own), label: groupWords() ? L('killed by their own group') : L('killed by their own team') });
      if (d.other) rows.push({ value: num(d.other), label: L('other: mobs, falls, lava…') });
      return rows;
    };
    const midSegs = (x) => {
      const rows = midRows(x);
      const segs = [killed(a, x), seg(`fb-all fb-${x.id}`, t[x.id].deaths, rows), killed(b, x)].filter(Boolean);
      for (const sg of segs) sg.tipRows = rows;
      return segs;
    };
    const left = [other(b), own(b), ...sides.filter((k) => k !== b).map((k) => killed(b, k))].filter(Boolean);
    const mid = mids.flatMap(midSegs);
    const right = [killed(a, b), own(a), other(a)].filter(Boolean);
    const segs = ends([...left, ...mid, ...right]);
    // the dividers sit either side of the middle (one, where the left side's deaths end, when nothing's
    // in the middle); the kill counts hang off them, kept on screen
    const pct = (n) => (total ? (n / total) * 100 : 50);
    const splitL = pct(count(left)), splitR = pct(count(left) + count(mid));
    const room = Math.min(42, (118 / Math.max(280, root.clientWidth || 600)) * 100);
    const clamp = (v) => Math.min(100 - room, Math.max(room, v));
    const kills = (x, side, style) => el('div', { class: `fb-count fb-${side} fb-${x.id}`, style },
      el('strong', { text: num(t[x.id].kills) }), el('span', { text: Ln(t[x.id].kills, '{team} kill', '{team} kills', { team: x.short }) }));
    const end = (x) => el('div', { class: 'fb-end' },
      el('strong', { text: num(t[x.id].deaths) }), ` ${Ln(t[x.id].deaths, '{team} death', '{team} deaths', { team: x.short })}`);
    const divider = (at) => el('i', { class: 'fb-mid', style: `left:${at}%` });
    const bar = el('div', { class: `fb-bar${total ? '' : ' empty'}` }, ...segs,
      ...(total ? (mid.length ? [divider(splitL), divider(splitR)] : [divider(splitL)]) : [none]));
    root.replaceChildren(
      el('div', { class: 'fb-counts' }, kills(a, 'left', `right:${100 - clamp(splitL)}%`), kills(b, 'right', `left:${clamp(splitR)}%`)),
      bar, el('div', { class: 'fb-ends' }, end(b), end(a)), legend);
    attachCellTips(bar, '.fb-seg', (s) => s.tipRows);
  } else {
    // a block per team: who killed its players (each in the killer's color), its own team kills, the rest
    const blocks = shown.map((v) => {
      const segs = [...shown.filter((k) => k !== v).map((k) => killed(v, k)), own(v), other(v)].filter(Boolean);
      segs[0]?.classList.add('fb-block');
      return segs;
    });
    const bar = el('div', { class: `fb-bar${total ? '' : ' empty'}` }, ...ends(blocks.flat()), ...(total ? [] : [none]));
    root.replaceChildren(bar, legend);
    attachCellTips(bar, '.fb-seg', (s) => s.tipRows);
  }
  redraws.set(root, renderFactionBar);
}

/* kills and deaths over time */

// What a death can be, for the chart: a kill by one of the teams, or anything else. Without teams shown in the chart
// (none this season, or none the admin page gives a series), every kill by a player is one part, in the accent.
// Extensions' parts come first (the WysternCraft Combat extension: kills that claimed a bounty), so a death counts in
// the first part it fits.
function combatSeries() {
  const extra = extensions('combatSeries').flat().filter((s) => s && s.key && typeof s.is === 'function');
  const pvp = { key: 'pvp', label: L('Killed by a player'), color: 'var(--series-1)', is: (d) => !!d.killer };
  const other = { key: 'other', label: L('Other deaths'), color: 'var(--muted)', is: () => true };
  const shown = roster.size ? teams.filter((t) => t.chart) : [];
  if (!shown.length) return [...extra, pvp, other];
  // a kill by each team the admin page gives a series of its own, and everything else
  const by = (team) => (d) => d.killer && teamAt(d.killer, d.ts) === team && teamAt(d.victim, d.ts) !== team;
  return [...extra, ...shown.map((t) => ({ key: t.id, label: L('{team} kills', { team: t.short }), color: teamVar(t.id), is: by(t.id) })), other];
}

function renderCombatChart() {
  const v = combat.view;
  if (!v) return;
  const root = $('#cb-chart');
  chartServer.sync(deathServers());
  const rows = chartServer.rows(v.rows);
  const series = combatSeries().map((s) => ({ ...s, vals: v.buckets.map(() => 0) }));
  let i = 0;
  for (const d of rows) {
    while (i < v.buckets.length - 1 && d.ts >= v.buckets[i].end) i++;
    if (d.ts < v.buckets[i].start) continue;
    series.find((s) => s.is(d)).vals[i]++;
  }
  const total = combat.chartMode === 'total';
  $('#cb-mode-each').textContent = v.unit === 'hour' ? L('Per hour') : v.unit === 'week' ? L('Per week') : L('Per day');
  for (const b of $('#cb-chart-mode').children) b.setAttribute('aria-pressed', String(b.dataset.v === combat.chartMode));
  $('#cb-chart-label').textContent = total ? L('adding up · pinch to zoom')
    : eachUnit(v.unit);
  $('#cb-legend').replaceChildren(...series.map((s) => el('span', {},
    el('i', { class: `cb-key${total ? ' line' : ''}${s.key === 'other' ? ' other' : ''}`, style: `--c:${s.color}` }), s.label)));
  if (!rows.length) {
    redraws.delete(root);
    root.replaceChildren(el('div', { class: 'empty-chart', text: combat.rows.length ? L('No kills or deaths in this range.') : L('No kills or deaths yet this season.') }));
    return;
  }
  if (total) {
    // the running total has a point for every kill and death, and its own zoom (kept while the range and the server stay)
    const from = v.buckets[0].start, to = v.buckets.at(-1).end;
    const events = combatSeries().map((sr) => ({ ...sr, times: [] }));
    for (const d of rows) if (d.ts >= from && d.ts < to) events.find((sr) => sr.is(d)).times.push(d.ts);
    for (const sr of events) sr.times.sort((a, b) => a - b);
    const key = `${from}|${to}|${chartServer.mode()}`;
    if (combat.zoom?.key !== key) combat.zoom = { key, x0: from, x1: to, ymax: null };
    const tspec = { series: events, from, to, start: chartStart() };
    combat.totalSpec = tspec;
    redraws.set(root, () => drawCombatTotal(root, tspec));
    drawCombatTotal(root, tspec);
    return;
  }
  const spec = { buckets: v.buckets, hourly: v.hourly, unit: v.unit, series, total, start: chartStart() };
  redraws.set(root, () => drawCombatChart(root, spec));
  drawCombatChart(root, spec);
}

// The running total: one stepped line per series that rises at the moment of each kill or death.
// combat.zoom is what's in view: x0..x1 (unix seconds, inside the range) and ymax (null = fitted to
// what's in view). The scale on the left is redrawn in place, so it never moves with the lines.
function drawCombatTotal(root, spec) {
  root.replaceChildren();
  const { series, from, to } = spec;
  const z = combat.zoom;
  const W = Math.max(280, root.clientWidth);
  const H = root.clientHeight || 200;
  const { x0, x1 } = z;
  const end = Math.min(to, nowSec()); // the lines stop at now
  // how many of a series' moments are at or before t
  const countAt = (times, t) => {
    let lo = 0, hi = times.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid + 1; else hi = mid; }
    return lo;
  };
  const round = (vmax) => { const st = Math.max(1, niceStep(vmax / 4)); return Math.max(st * 2, Math.ceil(vmax / st) * st); };
  const full = round(Math.max(1, ...series.map((sr) => sr.times.length)));
  const fitted = round(Math.max(1, ...series.map((sr) => countAt(sr.times, x1))));
  const ymax = z.ymax ?? fitted;
  const ystep = Math.max(1, niceStep(ymax / 4));
  const m = { l: axisRoom([num(ymax)], 34), r: 10, t: 10, b: 24 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const x = (t) => m.l + ((t - x0) / (x1 - x0)) * pw;
  const y = (val) => m.t + ph - (val / ymax) * ph;
  root.totalGeom = { l: m.l, pw, full, ymax };

  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': L('Kills and deaths adding up over time') });
  for (let val = 0; val <= ymax + 1e-9; val += ystep) {
    if (val > 0) svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(val), y2: y(val), class: 'gridline' }));
    const tx = sv('text', { x: m.l - 6, y: y(val) + 4, 'text-anchor': 'end', class: 'axis-text' });
    tx.textContent = num(val);
    svg.append(tx);
  }
  const clipId = `${root.id}-total-clip`;
  const clip = sv('clipPath', { id: clipId });
  clip.append(sv('rect', { x: m.l, y: m.t - 2, width: pw, height: ph + 3 }));
  const plot = sv('g', { 'clip-path': `url(#${clipId})` });
  svg.append(clip, plot);
  if (spec.start && spec.start > x0) noDataBlock(svg, plot, `${root.id}-hatch`, m.l, Math.min(m.l + pw, x(spec.start)), m.t, ph);
  hatchUnrecorded(svg, plot, `${root.id}-hatch`, x, x0, x1, m.t, ph);

  // time labels: the widest-spaced round hours (or days) that still leave each about 80px
  const span = x1 - x0;
  const steps = [1, 2, 3, 6, 12, 24, 48, 168, 336, 720, 1440, 2160, 4320, 8640];
  const hours = steps.find((h) => (h * 3600 / span) * pw >= (h >= 24 && span > 400 * 86400 ? Math.max(80, monthName('2026-09-15').length * 7.5) : 80)) ?? steps.at(-1);
  const label = (t, text) => {
    const tx = sv('text', { x: x(t), y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
    tx.textContent = text;
    keepInside(tx, x(t), W);
    svg.append(tx);
  };
  if (hours >= 24) {
    for (let d = addDays(hourInfo(x0).date, 1), t = zonedTs(d); t < x1; d = addDays(d, 1), t += 86400) {
      if (Math.round(Date.parse(`${d}T00:00:00Z`) / 86400e3) % (hours / 24)) continue;
      t = zonedTs(d);
      label(t, span > 400 * 86400 ? monthName(d) : fmtDay(d, { month: 'short', day: 'numeric' }));
    }
  } else {
    for (let h = Math.ceil(x0 / 3600) * 3600; h < x1; h += 3600) {
      const info = hourInfo(h);
      if (info.hour % hours) continue;
      label(h, info.hour === 0 ? fmt(h, { month: 'short', day: 'numeric' }) : hourName(info.hour, true));
    }
  }
  svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));

  // "other" underneath, the teams on top; each line holds level until its next kill or death
  const dots = [];
  for (const k of series.map((_, idx) => idx).reverse()) {
    const sr = series[k];
    let n = countAt(sr.times, x0);
    let d = `M${x(Math.max(x0, from))},${y(n)}`;
    let drawn = -Infinity;
    for (; n < sr.times.length && sr.times[n] <= x1; n++) {
      // (moments within half a pixel of the last step drawn go into the next: a big server has a hundred thousand)
      if (n + 1 < sr.times.length && sr.times[n + 1] <= x1 && x(sr.times[n + 1]) - drawn < 0.5) continue;
      drawn = x(sr.times[n]);
      d += `H${drawn}V${y(n + 1)}`;
    }
    d += `H${x(Math.min(x1, end))}`;
    plot.append(sv('path', { d, class: `cb-line${sr.key === 'other' ? ' other' : ''}`, style: `stroke:${sr.color}` }));
    dots[k] = sv('circle', { r: 3.5, class: 'cb-dot', style: `fill:${sr.color}`, visibility: 'hidden' });
  }
  const cross = sv('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' });
  plot.append(cross, ...dots);

  const clear = () => {
    cross.setAttribute('visibility', 'hidden');
    for (const dot of dots) dot.setAttribute('visibility', 'hidden');
    hideTip();
  };
  const move = (e) => {
    const px = e.clientX - svg.getBoundingClientRect().left;
    if (px < m.l || px > m.l + pw) return clear();
    const t = Math.min(end, x0 + ((px - m.l) / pw) * span);
    cross.setAttribute('x1', x(t));
    cross.setAttribute('x2', x(t));
    cross.setAttribute('visibility', 'visible');
    series.forEach((sr, k) => {
      dots[k].setAttribute('cx', x(t));
      dots[k].setAttribute('cy', y(countAt(sr.times, t)));
      dots[k].setAttribute('visibility', 'visible');
    });
    showTip(e.clientX, e.clientY, [
      { label: L('By {when}', { when: fmt(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(span > 300 * 86400 && { year: 'numeric' }) }) }) },
      ...series.map((sr) => ({ value: num(countAt(sr.times, t)), label: sr.label, color: sr.color })),
    ]);
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', clear);
  root.append(svg);
  if (x0 > from || x1 < to || z.ymax != null) {
    const reset = el('button', { type: 'button', class: 'btn cb-reset', text: L('Reset zoom') });
    reset.addEventListener('click', () => { Object.assign(z, { x0: from, x1: to, ymax: null }); drawCombatTotal(root, spec); });
    root.append(reset);
  }
}

// Zooming and moving the running total: a pinch (Ctrl+wheel on a trackpad or mouse, gesture events in
// Safari, two fingers on a touch screen) zooms the time around the pointer; over the scale on the left,
// or with Shift held, it stretches the height instead (from zero, so the lower lines grow). Scrolling
// sideways moves along. Two fingers on a touch screen do both at once: spread sideways for time,
// up and down for height.
(() => {
  const root = $('#cb-chart');
  const on = () => combat.chartMode === 'total' && combat.zoom && combat.totalSpec && root.totalGeom && root.querySelector('svg');
  let frame = 0;
  const redraw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (on()) drawCombatTotal(root, combat.totalSpec); }); };
  const MIN = 10 * 60;
  const zoomX = (factor, clientX) => {
    const z = combat.zoom, { from, to } = combat.totalSpec, g = root.totalGeom;
    const f = Math.min(1, Math.max(0, (clientX - root.getBoundingClientRect().left - g.l) / g.pw));
    const span = Math.min(to - from, Math.max(MIN, (z.x1 - z.x0) * factor));
    let a = z.x0 + f * (z.x1 - z.x0) - f * span;
    a = Math.min(to - span, Math.max(from, a));
    z.x0 = a;
    z.x1 = a + span;
    redraw();
  };
  const zoomY = (factor) => {
    const z = combat.zoom, g = root.totalGeom;
    const next = Math.max(4, (z.ymax ?? g.ymax) * factor);
    z.ymax = next >= g.full ? null : next; // all the way out: fitted again
    g.ymax = z.ymax ?? g.ymax;
    redraw();
  };
  const pan = (px) => {
    const z = combat.zoom, { from, to } = combat.totalSpec, g = root.totalGeom;
    const span = z.x1 - z.x0;
    const a = Math.min(to - span, Math.max(from, z.x0 + (px / g.pw) * span));
    z.x0 = a;
    z.x1 = a + span;
    redraw();
  };
  const overScale = (e) => e.clientX - root.getBoundingClientRect().left < root.totalGeom.l;
  root.dataset.noSwipe = ''; // (see swipeGuard)
  const axisOf = wheelAxis();
  root.addEventListener('wheel', (e) => {
    if (!on()) return;
    const axis = axisOf(e);
    if (axis === 'y') return; // an ordinary scroll of the page
    e.preventDefault();
    if (!axis) return;
    hideTip();
    if (axis === 'x') return pan(sidewaysDelta(e));
    const factor = Math.exp(Math.max(-50, Math.min(50, e.deltaY)) * 0.01);
    if (e.shiftKey || overScale(e)) zoomY(factor); else zoomX(factor, e.clientX);
  }, { passive: false });
  let last = 1;
  root.addEventListener('gesturestart', (e) => { if (on()) { e.preventDefault(); last = 1; } });
  root.addEventListener('gesturechange', (e) => {
    if (!on()) return;
    e.preventDefault();
    const factor = last / e.scale;
    last = e.scale;
    if (e.shiftKey || overScale(e)) zoomY(factor); else zoomX(factor, e.clientX);
  });
  let touch = null;
  const spread = (t) => ({ dx: Math.abs(t[0].clientX - t[1].clientX), dy: Math.abs(t[0].clientY - t[1].clientY), cx: (t[0].clientX + t[1].clientX) / 2 });
  root.addEventListener('touchstart', (e) => { touch = e.touches.length === 2 && on() ? spread(e.touches) : null; }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    if (!touch || e.touches.length !== 2 || !on()) return;
    e.preventDefault();
    const now = spread(e.touches);
    // each direction counts once the fingers are far enough apart that way to mean it
    if (touch.dx > 40 && now.dx > 40) zoomX(touch.dx / now.dx, now.cx);
    if (touch.dy > 40 && now.dy > 40) zoomY(touch.dy / now.dy);
    pan(touch.cx - now.cx);
    touch = now;
  }, { passive: false });
  root.addEventListener('touchend', () => { touch = null; });
})();

// Stacked bars per hour or day, or (total) one rising line per series.
function drawCombatChart(root, spec) {
  root.replaceChildren();
  const { buckets, series, total, hourly, unit } = spec;
  const n = buckets.length;
  const W = Math.max(280, root.clientWidth);
  const H = root.clientHeight || 200;
  const from = buckets[0].start, to = buckets[n - 1].end;

  // running totals per series, or the height of each bucket's stack
  const sums = series.map((s) => { let acc = 0; return s.vals.map((x) => (acc += x)); });
  const vmax = total ? Math.max(1, ...sums.map((a) => a[n - 1])) : Math.max(1, ...buckets.map((_, i) => series.reduce((a, s) => a + s.vals[i], 0)));
  const ystep = Math.max(1, niceStep(vmax / 4));
  const ymax = Math.max(ystep * 2, Math.ceil(vmax / ystep) * ystep);
  const m = { l: axisRoom([num(ymax)], 30), r: total ? 10 : 4, t: 10, b: 24 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const slot = pw / n;
  const y = (val) => m.t + ph - (val / ymax) * ph;
  const xAt = (t) => {
    if (t <= from) return m.l;
    if (t >= to) return m.l + pw;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (buckets[mid].start <= t) lo = mid; else hi = mid - 1;
    }
    return m.l + slot * (lo + (t - buckets[lo].start) / (buckets[lo].end - buckets[lo].start));
  };

  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': L('Kills and deaths over time') });
  for (let val = 0; val <= ymax + 1e-9; val += ystep) {
    if (val > 0) svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(val), y2: y(val), class: 'gridline' }));
    const tx = sv('text', { x: m.l - 6, y: y(val) + 4, 'text-anchor': 'end', class: 'axis-text' });
    tx.textContent = num(val);
    svg.append(tx);
  }
  const firstBar = spec.start && (buckets.find((bk) => spec.start < bk.end)?.start ?? spec.start);
  if (spec.start && firstBar > from) noDataBlock(svg, svg, `${root.id}-hatch`, m.l, xAt(firstBar), m.t, ph);
  hatchUnrecorded(svg, svg, `${root.id}-hatch`, xAt, from, to, m.t, ph);

  const labelEvery = hourly
    ? (slot >= 36 ? 1 : slot >= 18 ? 2 : slot >= 12 ? 3 : 6)
    : unit === 'week' ? monthEvery(slot) : dayLabelEvery(slot);
  const gap = slot >= 8 ? 2 * Math.max(2, slot * 0.15) : slot * 0.3;
  const bw = Math.min(40, slot - gap);
  const stacks = [];
  buckets.forEach((b, i) => {
    const cx = m.l + slot * (i + 0.5);
    if (!total) {
      const g = sv('g', { class: 'cb-stack' });
      let acc = 0;
      const live = series.filter((s) => s.vals[i] > 0);
      live.forEach((s, k) => {
        const y1 = y(acc), y0 = y(acc + s.vals[i]);
        acc += s.vals[i];
        const x0 = cx - bw / 2, x1 = cx + bw / 2;
        const top = k === live.length - 1;
        const r = top ? Math.min(3, (y1 - y0) / 2, bw / 2) : 0;
        g.append(sv('path', {
          d: `M${x0},${y1 - (k ? 1 : 0)}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x1 - r}Q${x1},${y0} ${x1},${y0 + r}V${y1 - (k ? 1 : 0)}Z`,
          style: `fill:${s.color}`, class: s.key === 'other' ? 'cb-other' : '',
        }));
      });
      svg.append(g);
      stacks[i] = g;
    }
    if ((n - 1 - i) % labelEvery === 0) {
      const tx = sv('text', { x: cx, y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
      if (hourly) tx.textContent = hourName(hourInfo(b.start).hour, true);
      else if (unit === 'week') tx.textContent = monthName(b.date);
      else {
        const day = Number(b.date.slice(8));
        tx.textContent = b.date === todayStr() && !archived() ? L('Today')
          : day === 1 || slot >= 44 || i < labelEvery || labelEvery >= 7 ? fmtDay(b.date, { month: 'short', day: 'numeric' })
          : String(day);
      }
      keepInside(tx, cx, W);
      svg.append(tx);
    }
  });
  svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));

  let cross = null;
  const dots = [];
  if (total) {
    // "other" underneath, the factions on top
    for (const k of series.map((_, idx) => idx).reverse()) {
      const s = series[k];
      let d = `M${m.l},${y(0)}`;
      sums[k].forEach((val, i) => { d += `L${m.l + slot * (i + 1)},${y(val)}`; });
      svg.append(sv('path', { d, class: `cb-line${s.key === 'other' ? ' other' : ''}`, style: `stroke:${s.color}` }));
      const dot = sv('circle', { r: 3.5, class: 'cb-dot', style: `fill:${s.color}`, visibility: 'hidden' });
      dots[k] = dot;
    }
    cross = sv('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' });
    svg.append(cross, ...dots.filter(Boolean));
  }

  const when = (b) => (hourly
    ? `${fmt(b.start, { weekday: 'short', month: 'short', day: 'numeric' })}, ${hourName(hourInfo(b.start).hour)}–${hourName(hourInfo(b.end).hour)}`
    : unit === 'week' ? weekName(b) : fmtDay(b.date));
  let hovered = null;
  const clear = () => {
    hovered?.classList.remove('hover');
    hovered = null;
    cross?.setAttribute('visibility', 'hidden');
    for (const d of dots) d?.setAttribute('visibility', 'hidden');
    hideTip();
  };
  const move = (e) => {
    const px = e.clientX - svg.getBoundingClientRect().left;
    if (px < m.l || px > m.l + pw) return clear();
    const i = Math.min(n - 1, Math.max(0, Math.floor((px - m.l) / slot)));
    const b = buckets[i];
    if (total) {
      const x = m.l + slot * (i + 1);
      cross.setAttribute('x1', x);
      cross.setAttribute('x2', x);
      cross.setAttribute('visibility', 'visible');
      dots.forEach((d, k) => {
        d.setAttribute('cx', x);
        d.setAttribute('cy', y(sums[k][i]));
        d.setAttribute('visibility', 'visible');
      });
    } else if (hovered !== stacks[i]) {
      hovered?.classList.remove('hover');
      hovered = stacks[i] || null;
      hovered?.classList.add('hover');
    }
    showTip(e.clientX, e.clientY, [
      { label: total ? L('By the end of {when}', { when: hourly ? hourName(hourInfo(b.start).hour) : fmtDay(b.date, { weekday: 'short', month: 'short', day: 'numeric' }) }) : when(b) },
      ...series.map((s, k) => ({ value: num(total ? sums[k][i] : s.vals[i]), label: s.label, color: s.color })),
    ]);
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', clear);
  root.append(svg);
}

/* the leaderboard: click a column heading to sort by it */

const COMBAT_COLS = [
  { key: 'name', label: 'Player', first: 1, hint: 'Sort by name' },
  { key: 'kills', label: 'Kills', first: -1, hint: 'Players they killed' },
  { key: 'deaths', label: 'Deaths', first: -1, hint: 'Every time they died, to a player or not' },
  { key: 'kd', label: 'K/D', first: -1, hint: 'Kills for every death' },
];

// someone with something to show: a kill or a death (or, in an extension's count, whatever it says: a bounty)
const combatActive = (p) => !!(p.kills || p.deaths || p.active);

function sortCombat(players) {
  const { key, dir } = combat.sort;
  const byName = (a, b) => shownName(a.name).localeCompare(shownName(b.name), undefined, { sensitivity: 'base' });
  return players.sort((a, b) => {
    if (key === 'name') return dir * byName(a, b);
    // players with no kills or deaths go last whichever way it's sorted
    const quietA = !combatActive(a), quietB = !combatActive(b);
    if (quietA !== quietB) return quietA ? 1 : -1;
    return dir * ((a[key] ?? -1) - (b[key] ?? -1)) || b.kills - a.kills || a.deaths - b.deaths || byName(a, b);
  });
}

function sortArrow(dir) {
  const s = sv('svg', { width: 10, height: 12, viewBox: '0 0 10 12', 'aria-hidden': 'true', class: 'sort-arrow' });
  s.append(sv('path', { d: 'M2 4.5 5 1.5l3 3', class: dir > 0 ? 'on' : '' }), sv('path', { d: 'M2 7.5l3 3 3-3', class: dir < 0 ? 'on' : '' }));
  return s;
}

// The switch in the leaderboard's heading between the death log's count and an extension's (combatBoard), when one
// offers its own.
function combatSourceSwitch(board) {
  const head = $('#cb-leaderboard').closest('.card').querySelector('.card-head');
  let seg = head.querySelector('#cb-source');
  if (!board) { seg?.remove(); return 'log'; }
  const src = archived() ? 'log' : combat.source || (board.first ? 'ext' : 'log');
  if (!seg) {
    seg = el('div', { class: 'seg', id: 'cb-source', role: 'group', 'aria-label': L('Leaderboard counts') });
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.getAttribute('aria-pressed') === 'true') return;
      combat.source = b.dataset.v;
      remember('combatSource', combat.source);
      renderCombatLeaderboard();
    });
    head.append(seg);
  }
  const btn = (v, text, title) => el('button', { type: 'button', 'data-v': v, title, 'aria-pressed': String(src === v), text });
  seg.replaceChildren(btn('log', L('This range'), L('Kills and deaths from the death log, in the range picked at the top')), btn('ext', board.label, board.title || board.note));
  seg.hidden = archived();
  return src;
}

function renderCombatLeaderboard() {
  const v = combat.view;
  if (!v) return;
  const root = $('#cb-leaderboard');
  const board = archived() ? null : extensions('combatBoard')[0] || null;
  const ext = combatSourceSwitch(board) === 'ext';
  boardServer.sync(ext ? new Set() : deathServers()); // (an extension's count is the whole network's)
  const cols = ext ? [COMBAT_COLS[0], ...board.cols] : COMBAT_COLS;
  if (!cols.some((c) => c.key === combat.sort.key)) combat.sort = { key: cols[1].key, dir: -1 };
  const players = sortCombat(ext ? board.players.map((p) => ({ ...p, key: p.name.toLowerCase() })) : combatPlayers(boardServer.rows(v.rows)));
  const { key, dir } = combat.sort;
  const active = players.filter(combatActive).length;
  const sortedBy = (cols.find((c) => c.key === key) || cols[1]).label;
  // (an extension's own columns are named by it, in English; the site's own are said in the page's language)
  const sorted = L('sorted by {column}', { column: key === 'kd' ? 'K/D' : I18N ? L(sortedBy) : sortedBy.toLowerCase() });
  $('#cb-lb-note').textContent = !players.length ? ''
    : ext ? `${board.note} · ${Ln(players.length, '{n} player', '{n} players')} · ${sorted}`
      : `${Ln(players.length, '{active} of {n} player has a kill or death', '{active} of {n} players have a kill or death', { active: num(active) })} · ${sorted}`;
  if (!players.length) {
    root.replaceChildren(el('div', { class: 'empty', text: ext ? L('Nothing from {board} yet.', { board: board.label }) : L('No kills or deaths in this range yet.') }));
    return;
  }
  const oldTops = rowTops(root);
  // the bar under each name is the column it's sorted by
  const barKey = key === 'name' ? 'kills' : key;
  const top = Math.max(...players.map((p) => p[barKey] || 0), 0) || 1;

  const head = el('tr', {}, el('th', {}));
  for (const c of cols) {
    const on = c.key === key;
    const btn = el('button', { type: 'button', title: on ? `${L(c.hint)} ${L('(click to reverse)')}` : L(c.hint) }, el('span', { text: L(c.label) }), sortArrow(on ? dir : 0));
    btn.addEventListener('click', () => {
      combat.sort = on ? { key, dir: -dir } : { key: c.key, dir: c.first };
      remember('combatSort', `${combat.sort.key}:${combat.sort.dir}`);
      root.scrollTop = 0;
      renderCombatLeaderboard();
    });
    head.append(el('th', { class: `sortable${c.key === 'name' ? '' : ' num'}${on ? ' sorted' : ''}`, 'aria-sort': on ? (dir < 0 ? 'descending' : 'ascending') : 'none',
      // on a phone the number columns are as narrow as the English words; a longer one (Убийства, Éliminations) says how long it is
      style: c.key !== 'name' && btn.textContent.length > 6 ? `--len:${btn.textContent.length}` : null }, btn));
  }

  const tbody = el('tbody');
  const row = (p, i) => {
    const uuid = combatUuid(p.name);
    const team = teamOf(p.name);
    const quiet = !combatActive(p);
    const link = teamName(playerLink(el('a', { text: shownName(p.name) }), uuid, p.name), p.name);
    delete link.dataset.card; // a click goes straight to their page, like the activity leaderboard
    const cell = (k, text, title) => el('td', { class: `num${k === key ? ' sorted' : ''}${quiet || text === '0' || text === '–' ? ' zero' : ''}`, text, ...(title && { title }) });
    const barCls = cols.find((c) => c.key === barKey)?.bar || (barKey === 'deaths' ? 'bar-deaths' : team ? `team-${team}` : '');
    const cells = ext
      ? board.cols.map((c) => cell(c.key, c.text(p), c.title?.(p) || null))
      : [cell('kills', num(p.kills)),
        cell('deaths', num(p.deaths), p.deaths ? L('{pvp} by players · {other} other', { pvp: num(p.pvpDeaths), other: num(p.deaths - p.pvpDeaths) }) : null),
        cell('kd', fmtKd(p), quiet ? null : `${Ln(p.kills, '{n} kill', '{n} kills')} ÷ ${Ln(p.deaths, '{n} death', '{n} deaths')}`)];
    const tr = el('tr', { class: `${uuid ? 'link' : ''}${quiet ? ' quiet' : ''}`, 'data-uuid': p.key },
      el('td', { class: 'rank', text: String(i + 1) }),
      el('td', { class: key === 'name' ? 'sorted' : '' },
        el('div', { class: 'pname' }, headImg(p.name, 22), link),
        el('div', { class: `bar${barCls ? ` ${barCls}` : ''}`, style: `width:${quiet ? 0 : Math.max(1, ((p[barKey] || 0) / top) * 100)}%` })),
      ...cells);
    if (uuid) {
      tr.addEventListener('click', (e) => { if (e.target !== link) location.hash = `#/player/${uuid}`; });
      tr.addEventListener('pointerenter', () => prefetchPlayer(uuid));
    }
    return tr;
  };
  // A big server has thousands of players here, which made the page as long as all of them: like the Activity leaderboard,
  // it scrolls in place past CB_SCROLLS and its rows are drawn LB_BATCH at a time. Drawn again, it keeps as many as it had.
  const grow = (to) => { const from = tbody.childElementCount; tbody.append(...players.slice(from, to).map((p, k) => row(p, from + k))); };
  const scrolled = root.scrollTop;
  grow(Math.max(LB_BATCH, root.querySelector('tbody')?.childElementCount || 0));
  root.classList.toggle('lb-scroll', players.length > CB_SCROLLS);
  root.replaceChildren(el('table', { class: 'cb-table' }, el('thead', {}, head), tbody), el('div', { class: 'lb-fade', 'aria-hidden': 'true' }));
  root.scrollTop = scrolled;
  root.onscroll = () => {
    if (root.scrollTop + root.clientHeight > root.scrollHeight - 1500) grow(tbody.childElementCount + LB_BATCH);
    syncLeaderboardFade(root);
  };
  syncLeaderboardFade(root);
  moveRows(root, oldTops);
}
const CB_SCROLLS = 25;

/* the death log: every death message, oldest at the top and newest at the bottom, like the chat log */

const deathLog = {
  items: [], // newest first, as /api/combat/log gives them (drawn the other way up)
  more: false,
  busy: false,
  loaded: false,
  type: ['pvp', 'other'].includes(recall('deathLogType')) ? recall('deathLogType') : '',
  req: 0,
};
const DEATH_PAGE = 40;

// One death, as the game worded it: every name is a link in its own colors.
// An imported death (src/admin/imports/plan.js) has no message of its own: it's worded here, says where it came from, and
// where only the session it happened in is known, says that instead of a time.
const importedName = (source) => (source === 'plan' ? 'Plan' : source);
function spanText(a, b) {
  const t = (x) => fmt(x, { hour: 'numeric', minute: '2-digit' });
  const sameDay = hourInfo(a).date === hourInfo(b).date;
  return sameDay ? `${fmt(a, { month: 'short', day: 'numeric' })}, ${t(a)}–${t(b)}` : `${fmt(a, { month: 'short', day: 'numeric' })} ${t(a)} – ${fmt(b, { month: 'short', day: 'numeric' })} ${t(b)}`;
}
const fromTag = (source) => el('span', { class: 'imp-tag', text: L('from {source}', { source: importedName(source) }) });
function deathRow(m, { when = clock(m.ts / 1000) } = {}) {
  const team = m.killer ? teamAt(m.killer, m.ts / 1000) : null;
  const text = el('div', { class: 'dl-text' });
  if (m.imported) {
    const victim = el('b', { text: shownName(m.name || '') });
    if (m.killer) text.append(...Lparts('{victim} was killed by {killer}', { victim, killer: el('b', { text: shownName(m.killer) }) }),
      m.weapon_item ? ` · ${mobLabel(m.weapon_item)}` : '');
    else text.append(...Lparts('{victim} died (cause unknown)', { victim }));
    text.append(' ', fromTag(m.imported));
  } else if (m.rich) text.append(...richText(m));
  else text.append(noTag(m.text));
  if (m.attr_note && m.killer) text.append(byNote(m.killer));
  // whoever died was away from their keyboard at the time (src/stats/afk.js): an easy kill, or a farm gone wrong
  if (m.afk && afkShown()) text.append(' ', el('span', { class: 'dl-afk', text: L('AFK'), title: L('{name} was AFK at the time', { name: shownName(m.name || '') }) }));
  const where = bkTag(m.backend); // on a network, which server it happened on
  if (where) text.append(' ', where);
  let time;
  if (m.imported) {
    // nothing in the chat log to open; and for a death only counted per session, the session instead of a time
    const span = m.time_unknown ? L('Unknown time (during a session, {span})', { span: spanText(m.span_from / 1000, m.span_to / 1000) }) : null;
    time = el('span', { class: 'dl-time dl-time-unknown', text: m.time_unknown ? L('Unknown time') : when,
      title: span || fmt(m.ts / 1000, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) });
    if (span) text.append(el('span', { class: 'dl-span', text: L('During a session, {span}', { span: spanText(m.span_from / 1000, m.span_to / 1000) }) }));
  } else if (!chatLogShown()) {
    time = el('span', { class: 'dl-time', text: when,
      title: fmt(m.ts / 1000, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) });
  } else {
    time = el('button', { type: 'button', class: 'dl-time', text: when,
      title: `${fmt(m.ts / 1000, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${L('open the chat log here')}` });
    time.addEventListener('click', () => {
      chat.pendingJump = { id: m.id, ts: m.ts, backend: m.backend };
      location.hash = '#/chat';
    });
  }
  return el('div', { class: `dl-row${m.killer ? ' pvp' : ''}${team ? ` by-${team}` : ''}${m.imported ? ' dl-imported' : ''}`, 'data-chat-id': m.id, 'data-death': '1' },
    el('span', { class: 'dl-icon', title: m.killer ? L('Killed by a player') : naturalCause(m) }, icon(m.killer ? SWORD_ICON : SYS_ICONS.death, 14)),
    text, time);
}

const deathDay = (d) => el('div', { class: 'chat-day dl-day', role: 'separator', 'data-day': d },
  el('span', { text: relativeDay(d, { weekday: 'short', month: 'short', day: 'numeric' }) }));
const deathDayBadge = dayBadge($('#dl-scroll'));

function renderDeathLog(fresh = new Set()) {
  const frag = document.createDocumentFragment();
  let day = null;
  for (const m of deathLog.items.toReversed()) {
    const d = hourInfo(m.ts / 1000).date;
    if (d !== day) {
      frag.append(deathDay(d));
      day = d;
    }
    const row = deathRow(m);
    if (fresh.has(m.id)) row.classList.add('msg-new');
    frag.append(row);
  }
  $('#dl-list').replaceChildren(frag);
  const edge = $('#dl-edge');
  if (!deathLog.loaded) edge.replaceChildren(el('div', { class: 'chat-note loading', text: L('Loading deaths…') }));
  else if (!deathLog.items.length) {
    edge.replaceChildren(el('div', { class: 'chat-empty' },
      el('strong', { text: deathLog.type === 'pvp' ? L('No kills yet') : L('No deaths yet') }),
      el('div', { text: deathLog.type ? L('Nothing of this kind has been logged this season.') : L('Deaths show up here as the server logs them.') })));
  } else if (deathLog.busy) edge.replaceChildren(el('div', { class: 'chat-note loading', text: L('Loading older deaths…') }));
  else if (!deathLog.more) edge.replaceChildren(el('div', { class: 'chat-note', text: L('This is the first death of the season.') }));
  else edge.replaceChildren();
  for (const b of $('#dl-type').children) b.setAttribute('aria-pressed', String(b.dataset.v === deathLog.type));
  deathDayBadge.update();
}

const deathLogEnd = () => { const s = $('#dl-scroll'); s.scrollTop = s.scrollHeight; };
const deathLogPath = (extra) => `/api/combat/log?limit=${DEATH_PAGE}${deathLog.type ? `&type=${deathLog.type}` : ''}${extra}`;

// The latest page (or again after the filter changes), opened at the bottom, on the newest death.
async function loadDeathLog() {
  const req = ++deathLog.req;
  deathLog.busy = true;
  try {
    const res = await api(deathLogPath(''));
    if (req !== deathLog.req) return;
    deathLog.items = res.results;
    deathLog.more = res.more;
    deathLog.loaded = true;
  } finally {
    if (req === deathLog.req) {
      deathLog.busy = false;
      renderDeathLog();
      deathLogEnd();
    }
  }
}

// Scrolling up to the top loads older deaths above, without moving what's on screen.
async function loadOlderDeaths() {
  if (deathLog.busy || !deathLog.more || !deathLog.items.length) return;
  const req = deathLog.req;
  const last = deathLog.items.at(-1);
  deathLog.busy = true;
  renderDeathLog();
  try {
    const res = await api(deathLogPath(`&before=${last.ts}:${last.id}`));
    if (req !== deathLog.req) return;
    const have = new Set(deathLog.items.map((m) => m.id));
    deathLog.items = deathLog.items.concat(res.results.filter((m) => !have.has(m.id)));
    deathLog.more = res.more;
  } finally {
    if (req === deathLog.req) {
      const scroll = $('#dl-scroll');
      const fromEnd = scroll.scrollHeight - scroll.scrollTop;
      deathLog.busy = false;
      renderDeathLog();
      scroll.scrollTop = scroll.scrollHeight - fromEnd;
    }
  }
}

// New deaths since the latest one slide in under it; the log follows them if it was at the bottom.
async function refreshDeathLog() {
  if (!deathLog.loaded || deathLog.busy) return;
  if (!deathLog.items.length) return loadDeathLog();
  const req = deathLog.req;
  const first = deathLog.items[0];
  const res = await api(deathLogPath(`&after=${first.ts}:${first.id}`));
  if (req !== deathLog.req || !res.results.length) return;
  if (res.more) return loadDeathLog(); // more new ones than a page: start over from the latest
  const have = new Set(deathLog.items.map((m) => m.id));
  const fresh = res.results.filter((m) => !have.has(m.id));
  if (!fresh.length) return;
  const scroll = $('#dl-scroll');
  const atEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 60;
  deathLog.items = fresh.concat(deathLog.items);
  renderDeathLog(new Set(fresh.map((m) => m.id)));
  if (atEnd) deathLogEnd(); // reading further up: stay put
}

$('#dl-scroll').addEventListener('scroll', () => {
  const s = $('#dl-scroll');
  if (s.scrollTop < 300) loadOlderDeaths().catch((e) => showError(e.message));
}, { passive: true });
$('#dl-type').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.v === deathLog.type) return;
  deathLog.type = b.dataset.v;
  remember('deathLogType', deathLog.type);
  deathLog.items = [];
  deathLog.loaded = false;
  renderDeathLog();
  loadDeathLog().catch((err) => showError(err.message));
});

// The log can be folded away (remembered); the rest of the page then takes the full width.
function setDeathLogOpen(open) {
  $('#combat').classList.toggle('log-closed', !open);
  $('#dl-open').hidden = open;
  remember('deathLog', open ? 'open' : 'closed');
  fitDeathLog();
  if (open) deathLogEnd();
  // the charts were measured at the other width
  for (const [root, redraw] of redraws) if (root.isConnected && root.offsetParent) redraw();
}
$('#dl-close').addEventListener('click', () => setDeathLogOpen(false));
$('#dl-open').addEventListener('click', () => {
  setDeathLogOpen(true);
  if (matchMedia('(max-width: 900px)').matches) $('#death-log').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
});

// Beside the page, the log is as tall as the window allows and stays in view while the page scrolls.
function fitDeathLog() {
  const log = $('#death-log');
  if ($('#view-combat').hidden) return;
  if (matchMedia('(max-width: 900px)').matches) {
    log.style.height = '';
    return;
  }
  const top = Math.max(12, $('#combat').getBoundingClientRect().top);
  log.style.height = `${Math.max(320, window.innerHeight - top - 12)}px`;
}
let fitQueued = false;
const queueFit = () => {
  if (fitQueued || $('#view-combat').hidden) return;
  fitQueued = true;
  requestAnimationFrame(() => { fitQueued = false; fitDeathLog(); });
};
window.addEventListener('scroll', queueFit, { passive: true });
window.addEventListener('resize', queueFit);

// Kills and deaths come only from the mcstats.live mod (or history imported from elsewhere). A server that has never
// had it connected, with nothing recorded, gets one plain message saying so in place of the page's empty charts.
const modNeverSeen = () => !DUMMY && state.status && state.status.mod_ago == null;
function renderCombatNoMod() {
  const none = modNeverSeen() && combat.loaded && !combat.rows.length;
  $('#combat').hidden = none;
  $('#cb-nomod').hidden = !none;
  if (none && !$('#cb-nomod').children.length) {
    $('#cb-nomod').replaceChildren(el('div', { class: 'combat-bar' }, el('div', { class: 'card-title' }, el('h1', { class: 'page-title', text: L('Combat') }))),
      el('section', { class: 'card mod-needed' },
      el('h2', { text: L('Combat needs the mcstats.live mod') }),
      el('p', { text: L('Kills, deaths and the weapons used are recorded by the mcstats.live mod. Install it on the Minecraft server and they show up here.') }),
      el('a', { class: 'btn btn-primary', href: '/mod', text: L('Get the mod') })));
  }
  return none;
}

function renderCombat() {
  if (renderCombatNoMod()) return;
  const w = cbCtl.get();
  combat.view = combatView();
  cbCtl.sync();
  $('#cb-label').textContent = w.unit === 'all' ? (archived() ? L('The whole season') : L('All time')) : windowLabel(w, combat.view, COMBAT_PRESETS);
  renderFactionBar();
  renderCombatExtensions();
  renderCombatChart();
  renderCombatTrend();
  renderCombatLeaderboard();
  renderWeapons();
}

/* Over time: player kills, mob kills and deaths over the range's days (or hours), on one chart, each on a scale of its own */

// Everyone's mob kills each hour, from the game's own counts (mod 2.19.0, src/stats/gamestats.js), for the range on show:
// fetched again when the range or the server picked changes, or after two minutes.
const mobKey = (from, to) => `${from}|${to}|${trendServer.mode()}`;
async function loadMobKills(from, to) {
  const key = mobKey(from, to);
  const on = trendServer.mode();
  const m = combat.mob;
  if (m && m.key === key && Date.now() - m.at < 120_000) return m;
  const r = await api(`/api/mobkills?from=${from}&to=${Math.min(to, nowSec() + 3600)}${on === '*' ? '' : `&backend=${encodeURIComponent(on)}`}`);
  const mob = { key, at: Date.now(), rows: r.rows, since: r.since };
  combat.mobServers = r.backends || [];
  if (key === mobKey(from, to)) combat.mob = mob; // (unless another server was picked meanwhile)
  return mob;
}

// The lines, and which side each one's scale is on: both kinds of kills on the left, deaths on the right. Every line has a
// scale of its own, since mob kills are often a hundred times the player kills and would flatten them.
const TREND = [
  // (gold, not green: the accent the kills are in is often green)
  { id: 'mobs', label: () => L('Mob kills'), cls: 'mob', color: 'var(--series-3)', side: 'l' },
  { id: 'kills', label: () => L('Player kills'), cls: 'kills', color: 'var(--series-1)', side: 'l' },
  { id: 'deaths', label: () => L('Deaths'), cls: 'death', color: 'var(--critical)', side: 'r' },
];
// The lines switched on or off by clicking their keys, where that isn't how they come: id -> on (kept in this browser). The
// rest are on, but mob kills go by Admin → Layout & UI.
const trendPicked = new Map();
for (const id of (recall('combatTrendOff') || '').split(',')) if (TREND.some((t) => t.id === id)) trendPicked.set(id, false);
for (const id of (recall('combatTrendOn') || '').split(',')) if (TREND.some((t) => t.id === id)) trendPicked.set(id, true);
const trendDefault = (id) => id !== 'mobs' || !(document.querySelector('.lay[data-page="combat"] > [data-sec="trend"]')?.dataset.hide || '').split(' ').includes('mobs');
const trendIsOff = (id) => !(trendPicked.get(id) ?? trendDefault(id));
function trendPick(id, on) {
  if (on === trendDefault(id)) trendPicked.delete(id); else trendPicked.set(id, on);
  for (const [key, v] of [['combatTrendOff', false], ['combatTrendOn', true]]) remember(key, [...trendPicked].filter(([, x]) => x === v).map(([k]) => k).join(','));
}

// The keys over the chart: Mob kills and Player kills (the left scales') one under the other at the left, in the order
// their figures are in, and Deaths (the right scale's) at the right. Each is a small box in its line's color, filled while the line shows; clicking one
// switches its line on or off. Mob kills stays unticked, and says why when pointed at, until the server's mod counts them.
function trendKeys(root, redraw) {
  const key = (t) => {
    const b = el('button', { type: 'button', class: 'cbt-item', 'data-k': t.id, style: `--c:${t.color}` },
      el('span', { class: 'cbt-key', 'aria-hidden': 'true' }), el('span', { class: 'cbt-name', text: t.label() }), el('span', { class: 'cbt-total' }));
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      const off = trendIsOff(t.id);
      // (the last line showing stays: a chart of nothing would say nothing)
      if (!off && !TREND.some((o) => o.id !== t.id && !trendIsOff(o.id) && trendAvailable(o.id))) return;
      trendPick(t.id, off);
      redraw();
    });
    // a key that can't be used yet says why, briefly
    b.addEventListener('pointerenter', (e) => {
      if (b.getAttribute('aria-disabled') !== 'true') return;
      const r = b.getBoundingClientRect();
      showTip(r.left + 8, r.top + 4, [{ value: t.label(), color: t.color }, { label: trendServer.mode() === '*' && BK.on == null ? L('Counted once the server runs mod 2.19.0') : L('None counted on this server yet') }]);
    });
    b.addEventListener('pointerleave', () => { if (b.getAttribute('aria-disabled') === 'true') hideTip(); });
    return b;
  };
  root.replaceChildren(
    el('div', { class: 'cbt-keys' },
      el('div', { class: 'cbt-side' }, ...TREND.filter((t) => t.side === 'l').map(key)),
      el('div', { class: 'cbt-side cbt-side-r' }, ...TREND.filter((t) => t.side === 'r').map(key)),
      trendServerBox),
    el('div', { class: 'chart cbt-chart', id: 'cbt-chart' }));
}
// Whether a line has anything to show: mob kills only once the mod has counted some (null while that's being asked).
const trendAvailable = (id) => id !== 'mobs' || combat.trendMob !== false;

function renderCombatTrend() {
  const v = combat.view;
  if (!v || !v.buckets?.length) return;
  const root = $('#cb-trend');
  const redraw = () => renderCombatTrend();
  if (!root.querySelector('#cbt-chart')) trendKeys(root, redraw);
  // which servers have had mob kills comes with the first of them; until it's here, the one picked keeps its place
  const having = () => new Set([...deathServers(), ...(combat.mobServers || [trendServer.picked()])]);
  const offered = [...having()].sort().join();
  trendServer.sync(having());
  $('#cb-trend-label').textContent = eachUnit(v.unit);
  const n = v.buckets.length;
  const at = (ts) => {
    let lo = 0, hi = n - 1;
    if (ts < v.buckets[0].start || ts >= v.buckets[n - 1].end) return -1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (v.buckets[mid].start <= ts) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const kills = Array(n).fill(0), deaths = Array(n).fill(0);
  for (const d of trendServer.rows(v.rows)) {
    const i = at(d.ts);
    if (i < 0) continue;
    deaths[i]++;
    if (d.killer) kills[i]++;
  }
  const from = v.buckets[0].start;
  const end = v.buckets[n - 1].end;
  // mob kills: what's been fetched for this range (null until it has; then { vals, since }, or false when the mod doesn't count them)
  const mobFor = (mob) => {
    if (!mob) return null;
    if (!mob.since) return false;
    const vals = Array(n).fill(0);
    for (const [h, k] of mob.rows) { const i = at(h); if (i >= 0) vals[i] += k; }
    return { vals, since: mob.since };
  };
  const m = combat.mob?.key === mobKey(from, end) ? combat.mob : null;
  const draw = (mob) => {
    combat.trendMob = mob === false ? false : mob ? true : null;
    // (lines switched off before, with the one left on now unavailable: they all come back)
    if (TREND.every((t) => trendIsOff(t.id) || !trendAvailable(t.id))) trendPicked.clear();
    const series = { kills: { vals: kills }, deaths: { vals: deaths }, mobs: mob ? { vals: mob.vals, since: mob.since } : null };
    // the keys: their totals, whether their line shows, and whether they can be clicked at all
    for (const t of TREND) {
      const b = root.querySelector(`.cbt-item[data-k="${t.id}"]`);
      const vals = series[t.id]?.vals;
      const off = !trendAvailable(t.id);
      b.setAttribute('aria-pressed', String(!off && !trendIsOff(t.id)));
      b.setAttribute('aria-disabled', String(off));
      b.querySelector('.cbt-total').textContent = vals ? L('{n} total', { n: num(vals.reduce((a, x) => a + x, 0)) }) : '';
    }
    const chart = root.querySelector('#cbt-chart');
    const step = v.unit === 'hour' ? 3600 : v.unit === 'week' ? 7 * 86400 : 86400;
    const opts = { v, series, hourly: v.hourly, step, from, to: Math.max(v.buckets[n - 1].start, from + step) };
    redraws.set(chart, () => drawCombatTrend(chart, opts));
    drawCombatTrend(chart, opts);
  };
  draw(mobFor(m));
  // (fetched again once what's kept is two minutes old)
  const mine = (combat.trendReq = (combat.trendReq || 0) + 1);
  loadMobKills(from, end).then((mob) => {
    if (mine !== combat.trendReq || mob === m) return;
    // (it turns out other servers have something to show: the switch, and maybe what's picked, changes)
    if ([...having()].sort().join() !== offered) return renderCombatTrend();
    draw(mobFor(mob));
  }).catch((err) => {
    console.error('mob kills:', err);
    if (mine === combat.trendReq && !m) draw(false); // (none to show: the key says so rather than waiting for ever)
  });
}

// The chart itself: the lines that are on, each on its own scale: the kills' at the left, their figures one under another at
// each gridline, and deaths' at the right. They share the gridlines: each counts in steps of its own, as many of them. A line before its first figure (mob kills before
// the mod counted them) isn't drawn; the time before mcstats had any data, and stretches nothing was recorded, are hatched.
function drawCombatTrend(root, { v, series, hourly, step, from, to }) {
  root.replaceChildren();
  const weekly = v.unit === 'week';
  const now = nowSec();
  const lines = TREND.filter((t) => series[t.id] && !trendIsOff(t.id)).map((t) => ({
    ...t, vals: series[t.id].vals, since: series[t.id].since ?? null,
    // the buckets it has a figure for: not ahead of now, nor before it was counted
    has: (i) => v.buckets[i].start <= now && (series[t.id].since == null || v.buckets[i].end > series[t.id].since),
  }));
  if (!lines.length) {
    root.append(el('div', { class: 'empty-chart', text: L('No data in this range yet') }));
    return;
  }
  const W = Math.max(280, root.clientWidth), H = root.clientHeight || 240;
  const left = lines.filter((t) => t.side === 'l'), right = lines.filter((t) => t.side === 'r');
  const peak = (t) => Math.max(0, ...t.vals.filter((_, i) => t.has(i)));
  // a scale as the other combat charts have it: about three steps, at least 0-4
  const own = (vmax) => {
    const ystep = niceStep(Math.max(1, Math.max(vmax, 4) / 3));
    const ymax = Math.max(4, Math.ceil(vmax / ystep) * ystep);
    return { ymax, ystep, k: Math.round(ymax / ystep) };
  };
  // the other scales in as many steps as the first, so their gridlines are the same lines
  const matched = (vmax, k) => { const ystep = niceStep(Math.max(1, vmax / k)); return { ymax: ystep * k, ystep, k }; };
  const grid = own(peak(lines[0]));
  for (const t of lines) t.sc = t === lines[0] ? grid : matched(peak(t), grid.k);
  const room = (list) => (list.length ? axisRoom(list.map((t) => num(t.sc.ymax)), 36) : 12);
  const m = { l: room(left), r: room(right), t: left.length > 1 ? 16 : 10, b: 24 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const x = (t) => m.l + ((t - from) / (to - from)) * pw;
  const yOf = (sc) => (val) => m.t + ph - (val / sc.ymax) * ph;
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': L('Kills and deaths over time') });

  // gridlines, and each scale's figures on its own side in its line's color, one under another (but a single plain 0)
  const y = yOf(grid);
  const figures = (list, k, at) => {
    const rows = k || list.length === 1 ? list.map((t) => [num(k * t.sc.ystep), `fill:${t.color}`]) : list.length ? [['0', '']] : [];
    rows.forEach(([text, style], i) => {
      const t = sv('text', { ...at, y: y(k * grid.ystep) + 4 + (i - (rows.length - 1) / 2) * 13, class: 'axis-text', style });
      t.textContent = text;
      svg.append(t);
    });
  };
  for (let k = 0; k <= grid.k; k++) {
    if (k) svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(k * grid.ystep), y2: y(k * grid.ystep), class: 'gridline' }));
    figures(left, k, { x: m.l - 6, 'text-anchor': 'end' });
    figures(right, k, { x: W - m.r + 6, 'text-anchor': 'start' });
  }
  svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));

  // the days (or hours) along the bottom, as few as fit
  const maxTicks = Math.max(2, Math.floor(pw / 80));
  const span = (to - from) / 86400;
  const every = weekly ? monthEvery(pw / v.buckets.length) : Math.max(1, Math.ceil(v.buckets.length / maxTicks));
  v.buckets.forEach((b, i) => {
    if (i % every || b.start > to) return;
    const t = sv('text', { x: x(b.start), y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
    const info = hourInfo(b.start + (hourly ? 0 : 3600));
    t.textContent = weekly ? monthName(b.date) : hourly ? (span <= 1.5 ? hourName(info.hour, false) : fmt(b.start, { weekday: 'short', hour: 'numeric' })) : span <= 8 ? fmt(b.start + 3600, { weekday: 'short' }) : fmtDay(info.date, { month: 'short', day: 'numeric' });
    svg.append(t);
  });

  // before the data begins, and where nothing was recorded
  const plot = sv('g');
  svg.append(plot);
  const start = chartStart();
  if (start && start > from) noDataBlock(svg, plot, `${root.id}-hatch`, m.l, Math.min(m.l + pw, x(start)), m.t, ph);
  hatchUnrecorded(svg, plot, `${root.id}-hatch`, x, from, to + step, m.t, ph, { minX: m.l, maxX: m.l + pw });

  // the lines (player kills over the others), each broken where it has no figure. A figure on its own, with none either side
  // (mob kills on the first day they're counted), is a dot: a line of one point can't be seen
  const alone = [];
  for (const t of [...lines].sort((a, b) => (a.id === 'kills') - (b.id === 'kills'))) {
    const ly = yOf(t.sc);
    let line = '', area = '', run = [];
    const flush = () => {
      if (run.length === 1) alone.push(sv('circle', { cx: x(v.buckets[run[0]].start), cy: ly(t.vals[run[0]]), r: 4, style: `fill:${t.color}` }));
      else if (run.length) {
        line += run.map((i, j) => `${j ? 'L' : 'M'}${x(v.buckets[i].start)},${ly(t.vals[i])}`).join('');
        area += `M${x(v.buckets[run[0]].start)},${ly(0)}` + run.map((i) => `L${x(v.buckets[i].start)},${ly(t.vals[i])}`).join('') + `L${x(v.buckets[run.at(-1)].start)},${ly(0)}Z`;
      }
      run = [];
    };
    v.buckets.forEach((_, i) => { if (t.has(i)) run.push(i); else flush(); });
    flush();
    plot.append(sv('path', { d: area, class: `area-${t.cls}` }), sv('path', { d: line, class: `line-${t.cls}` }));
  }
  plot.append(...alone);

  // the crosshair, and each line's figure at the day pointed at
  const cross = sv('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' });
  const dots = lines.map((t) => sv('circle', { r: 4, style: `fill:${t.color}`, class: 'marker', visibility: 'hidden' }));
  const hit = sv('rect', { x: m.l, y: 0, width: pw, height: H, fill: 'transparent' });
  svg.append(cross, ...dots, hit);
  const move = (e) => {
    const t = from + ((e.clientX - svg.getBoundingClientRect().left - m.l) / pw) * (to - from);
    let i = 0;
    v.buckets.forEach((b, k) => { if (Math.abs(b.start - t) < Math.abs(v.buckets[i].start - t)) i = k; });
    const b = v.buckets[i];
    cross.setAttribute('x1', x(b.start));
    cross.setAttribute('x2', x(b.start));
    cross.setAttribute('visibility', 'visible');
    const rows = [];
    lines.forEach((ln, k) => {
      const on = ln.has(i);
      dots[k].setAttribute('visibility', on ? 'visible' : 'hidden');
      if (!on) return;
      dots[k].setAttribute('cx', x(b.start));
      dots[k].setAttribute('cy', yOf(ln.sc)(ln.vals[i]));
      rows.push({ value: num(ln.vals[i]), label: ln.label(), color: ln.color });
    });
    if (!rows.length && unrecordedAt(b.start)) rows.push({ value: L('Nothing recorded') });
    rows.push({ label: hourly ? fmt(b.start, { weekday: 'short', hour: 'numeric' }) : weekly ? weekName(b) : fmtDay(hourInfo(b.start + 3600).date) });
    showTip(e.clientX, e.clientY, rows);
  };
  const leave = () => { cross.setAttribute('visibility', 'hidden'); for (const d of dots) d.setAttribute('visibility', 'hidden'); hideTip(); };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
  root.append(svg);
}

/* Top PvP weapons: what players' kills of other players were made with */

// Kills by what the killer held (mod 2.19.0: the item, so a plain netherite sword counts too), and before that by the
// item's name when the death message gave one (only named items). The ones with neither are counted at the end.
function renderWeapons() {
  const v = combat.view;
  if (!v) return;
  const root = $('#cb-weapons');
  weaponServer.sync(deathServers((d) => !!d.killer));
  const kills = weaponServer.rows(v.rows).filter((d) => d.killer);
  const groups = new Map();
  let unknown = 0;
  for (const d of kills) {
    const key = d.item ? `i:${d.item}` : d.weapon ? `n:${d.weapon.toLowerCase()}` : null;
    if (!key) { unknown++; continue; }
    if (!groups.has(key)) groups.set(key, { item: d.item || null, name: d.weapon || null, n: 0, names: new Map() });
    const g = groups.get(key);
    g.n++;
    // a named item's own names, under the kind of item it is
    if (d.item && d.weapon && d.weapon.toLowerCase() !== mobLabel(d.item).toLowerCase()) g.names.set(d.weapon, (g.names.get(d.weapon) || 0) + 1);
  }
  const list = [...groups.values()].sort((a, b) => b.n - a.n).slice(0, 12);
  const known = kills.length - unknown;
  $('#cb-wp-sub').textContent = kills.length ? Ln(kills.length, '{n} player kill', '{n} player kills') : '';
  if (!list.length) {
    root.replaceChildren(el('div', { class: 'empty', text: kills.length ? L('These kills don’t say what they were made with. The mod records it from version 2.19.0.') : L('No PvP kills in this range.') }));
    return;
  }
  const top = list[0].n;
  root.replaceChildren(el('div', { class: 'wp-list' }, ...list.map((g, i) => {
    const slot = el('span', { class: 'wp-slot' });
    if (g.item && g.item !== 'air') {
      const img = el('img', { class: 'wp-icon', alt: '', width: 32, height: 32 });
      slot.append(img);
      setItemIcon(img, { id: g.item });
    } else if (g.item === 'air') slot.append(el('span', { class: 'wp-fist', 'aria-hidden': 'true' }));
    const name = g.item === 'air' ? L('Fists') : g.item ? mobLabel(g.item) : g.name;
    const also = [...g.names].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([x]) => x);
    return el('div', { class: 'wp-row' },
      el('span', { class: 'wp-rank num', text: String(i + 1) }), slot,
      el('span', { class: 'wp-what' },
        el('span', { class: 'wp-name', text: name }),
        also.length ? el('span', { class: 'wp-also', text: also.join(' · ') }) : null,
        el('span', { class: 'wp-bar', role: 'presentation' }, el('i', { style: `width:${Math.max(2, (g.n / top) * 100)}%` }))),
      el('span', { class: 'wp-n num' }, num(g.n), el('span', { class: 'wp-pct', text: ` ${num(Math.round((g.n / known) * 100))}%` })));
  })),
  ...(unknown ? [el('p', { class: 'reg-note', text: Ln(unknown, '{n} kill doesn’t say what it was made with.', '{n} kills don’t say what they were made with.') })] : []));
}

// The sections extensions add to the Combat page (the WysternCraft Combat extension: the bounty board and its
// company), each filled by its extension's combatSection, or hidden when it has nothing for it.
function renderCombatExtensions() {
  for (const [id, , , , , ext] of LAYOUT_PAGES.combat.sections) {
    if (!ext) continue;
    const card = $(`#p-ext-${id}`);
    if (!card) continue;
    let node = null;
    try { node = EXTENSIONS.find((a) => a.id === ext)?.combatSection?.(id, combat.view) || null; } catch (err) { console.error(`extension ${ext}, combatSection:`, err); }
    card.hidden = !node;
    card.querySelector('.extension-sec-body').replaceChildren(...(node ? [node] : []));
  }
}

async function showCombat({ refresh = false } = {}) {
  showView('combat');
  document.title = `${L('Combat')} · ${SITE}`;
  await loadStatus();
  fitDeathLog();
  const first = !deathLog.loaded;
  if (first) renderDeathLog();
  await Promise.all([
    // (what the extensions need for the page, alongside the deaths; one that fails just leaves its sections out)
    Promise.all([loadCombat(), ...extensions('combatLoad', { refresh }).map((p) => Promise.resolve(p).catch(() => null))]).then(renderCombat),
    (first ? loadDeathLog() : refresh ? refreshDeathLog() : null),
  ]);
  fitDeathLog();
  if (!refresh) deathLogEnd(); // opening the page always lands on the newest death
}

/* a player's combat card */

async function renderPlayerCombat(name) {
  const root = $('#p-combat');
  const mine = (state.playerCombatReq = (state.playerCombatReq || 0) + 1);
  if (!combat.loaded) root.replaceChildren(el('div', { class: 'empty', text: L('Loading…') }));
  const [, log] = await Promise.all([
    loadCombat(),
    api(`/api/combat/log?player=${encodeURIComponent(name)}&limit=30`).catch(() => null),
  ]);
  if (mine !== state.playerCombatReq || state.playerData?.name !== name) return;
  const is = (n) => n && n.toLowerCase() === name.toLowerCase();
  const kills = combat.rows.filter((d) => is(d.killer));
  const deaths = combat.rows.filter((d) => is(d.victim));
  const me = { kills: kills.length, deaths: deaths.length, kd: kills.length / Math.max(1, deaths.length) };
  $('#pcb-sub').textContent = archived() ? L('the whole season') : L('this season');

  // where they stand among everyone with a kill or a death
  const everyone = combatPlayers(combat.rows).filter((p) => p.kills + p.deaths > 0);
  const rank = (key) => {
    if (!me[key] || everyone.length < 2) return '';
    return L('#{rank} of {n}', { rank: 1 + everyone.filter((p) => p[key] > me[key]).length, n: num(everyone.length) });
  };
  const stat = (label, value, sub, cls = '') => el('div', { class: `pcb-stat ${cls}` },
    el('div', { class: 'pcb-label', text: label }), el('div', { class: 'pcb-value', text: value }), el('div', { class: 'pcb-sub', text: sub }));
  const pvpDeaths = deaths.filter((d) => d.killer).length;
  const stats = el('div', { class: 'pcb-stats' },
    stat(L('Kills'), num(me.kills), rank('kills'), 'kills'),
    stat(L('Deaths'), num(me.deaths), me.deaths ? L('{pvp} PvP · {other} other', { pvp: num(pvpDeaths), other: num(me.deaths - pvpDeaths) }) : '', 'deaths'),
    stat('K/D', fmtKd(me), rank('kd')));

  if (!me.kills && !me.deaths) {
    root.replaceChildren(stats, el('div', { class: 'empty', text: L('No kills or deaths logged for them this season.') }));
    return;
  }

  // who they kill, who kills them, and what else does
  const tally = (list, keyOf) => {
    const counts = new Map();
    for (const d of list) {
      const k = keyOf(d);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  };
  const person = ([who, n]) => {
    const a = teamName(playerLink(el('a', { class: 'pcb-who' }, headImg(who, 16, { width: 16, height: 16 }), el('span', { text: shownName(who) })), combatUuid(who), who), who);
    return el('li', {}, a, el('span', { class: 'pcb-n', text: `×${n}` }));
  };
  const thing = ([what, n]) => el('li', {}, el('span', { class: 'pcb-who', text: what }), el('span', { class: 'pcb-n', text: `×${n}` }));
  const list = (title, items, render, none) => el('div', { class: 'pcb-list' }, el('h3', { text: title }),
    items.length ? el('ul', { class: 'pcb-scroll', tabindex: '0' }, ...items.map(render)) : el('div', { class: 'muted pcb-none', text: none }));
  const lists = el('div', { class: 'pcb-lists' },
    list(L('Killed most'), tally(kills, (d) => d.victim), person, L('No kills yet')),
    list(L('Killed by most'), tally(deaths.filter((d) => d.killer), (d) => d.killer), person, L('Never killed by a player')),
    list(L('Other deaths'), tally(deaths.filter((d) => !d.killer), naturalCause), thing, L('None')));

  // Their latest kills and deaths, like the chat log: the newest at the bottom, the time of each, a
  // line where the day changes, and older ones loading above as the top comes into view.
  const recent = el('div', { class: 'pcb-recent' }, el('h3', { text: L('Latest kills and deaths') }));
  let box = null;
  if (log?.results.length) {
    box = el('div', { class: 'pcb-scroll pcb-log', tabindex: '0', role: 'log', 'aria-label': L('Their kills and deaths, newest at the bottom') });
    const list = el('div');
    box.append(list);
    const badge = dayBadge(box);
    let items = log.results, more = log.more, loading = false; // newest first, as they come
    const draw = () => {
      const frag = document.createDocumentFragment();
      if (!more) frag.append(el('div', { class: 'chat-note pcb-log-start', text: L('Their first kill or death of the season.') }));
      let day = null;
      for (const m of items.toReversed()) {
        const d = hourInfo(m.ts / 1000).date;
        if (d !== day) { frag.append(deathDay(d)); day = d; }
        const row = deathRow(m);
        row.classList.add(is(m.killer) ? 'is-kill' : 'is-death');
        row.querySelector('.dl-icon').title = is(m.killer) ? L('Their kill') : L('Their death');
        frag.append(row);
      }
      list.replaceChildren(frag);
      badge.update();
    };
    draw();
    box.addEventListener('scroll', async () => {
      if (!more || loading || box.scrollTop > 80) return;
      loading = true;
      try {
        const last = items.at(-1);
        const next = await api(`/api/combat/log?player=${encodeURIComponent(name)}&limit=50&before=${last.ts}:${last.id}`);
        const have = new Set(items.map((m) => m.id));
        items = items.concat(next.results.filter((m) => !have.has(m.id)));
        more = next.more;
        const fromEnd = box.scrollHeight - box.scrollTop; // what's on screen stays where it is
        draw();
        box.scrollTop = box.scrollHeight - fromEnd;
      } catch { /* try again on the next scroll */ } finally { loading = false; }
    }, { passive: true });
    recent.append(box);
  } else recent.append(el('div', { class: 'muted pcb-none', text: log ? L('None yet') : L('Couldn’t load the latest ones.') }));
  root.replaceChildren(stats, lists, recent);
  if (box) box.scrollTop = box.scrollHeight; // opened on the newest
}

/* ---------- the IGN / Name switch: redraw names where they're showing ---------- */

function rerenderNames() {
  closeTip();
  closeCard();
  if (!$('#view-home').hidden && state.status) {
    renderOnlineChips();
    if (lb.answer) drawLeaderboard();
  } else if (!$('#view-player').hidden) {
    renderPlayerName();
    if (state.playerData) renderPlayerCombat(state.playerData.name).catch(() => {});
  } else if (!$('#view-combat').hidden && combat.loaded) {
    renderCombat();
    renderDeathLog();
  } else if (!$('#view-chat').hidden && chat.loaded) {
    const anchor = chatAnchor();
    renderChat();
    restoreAnchor(anchor);
    renderOnlineThen(true);
    renderComposer();
    renderChatOnline();
  } else {
    const page = extensionPages().find((p) => !p.root.hidden);
    try { page?.names?.(page.root); } catch (err) { console.error(`extension page ${page.id}:`, err); }
  }
}

syncNameToggle();

/* ---------- admin: the admin page, and right-click on chat and deaths ---------- */

// Whether the signed-in email is an admin (the ADMIN_EMAIL secret). /api/me needs no database.
// What the signed-in email may do (src/accounts/roles.js): admin (the admin page), super (an owner or admin: it can also
// set everyone's permissions, on Admin → Roles), owner (it can make owners) and perms (view, chat, admin,
// liveview, liveview_op).
// /api/me needs no database.
const site = { admin: false, super: false, owner: false, perms: null, moderate: false };
function setMe(r) {
  const saw = seesAdminOnly();
  site.admin = !!r?.admin;
  layoutWho.known = true;
  layoutWho.admin = site.admin;
  if (!$('#view-chat').hidden) paintReach('chat'); // (only for admins there)
  site.super = !!r?.super;
  site.owner = !!r?.owner;
  site.perms = r?.perms ?? null;
  site.moderate = !!r?.moderate; // Admin → Moderation, which is all of Admin a mod has
  site.modUpdate = site.admin ? r?.mod_update ?? null : null;
  site.modQuiet = site.admin ? r?.mod_quiet ?? null : null;
  site.usage = site.admin ? r?.usage ?? null : null; // limits it's close to or past (src/usage/meter.js)
  syncLiveTab();
  renderModUpdate();
  renderUsageNote();
  $('#adm-tab-roles').hidden = !site.super;
  // the page was arranged before this said who they are: the admin-only sections come or go
  if (seesAdminOnly() !== saw) applyLayout(srv.draft ? fullLayout(srv.draft.layout) : layoutSaved);
  // someone an owner or admin has switched "view" off for: every other request is refused, so say why
  if (site.perms && !site.perms.view) showError(L('This account ({email}) doesn’t have access to the dashboard. Ask an admin to allow it.', { email: r.email }));
}

// The server mod's download, as on /mod: a Minecraft version and a mod version to pick (public/js/shared/ui.js).
function modPicker(downloads, { suggested = null, latest = null, edition = 'fabric' } = {}) {
  return window.mcstatsUI.modDownload(downloads, { suggested, latest, edition });
}

// The three editions of the mod, as the banner and Admin → Mod and commands name them: a jar for the wrong one
// doesn't load at all (a Fabric jar on a Paper server is just ignored), so the server goes untracked.
const MOD_EDS = {
  fabric: { name: 'Fabric', kind: LA('Fabric mod'), folder: 'mods', old: 'mcstats-fabric / mcstats-chat', hint: LA('a Fabric server') },
  paper: { name: 'Paper', kind: LA('Paper plugin'), folder: 'plugins', old: 'mcstats-paper', hint: LA('Paper, or a fork of it like Purpur or Spigot') },
  forge: { name: 'Forge', kind: LA('Forge mod'), folder: 'mods', old: 'mcstats-forge', hint: LA('a Forge server') },
};
// A download link for each edition's jar ("Paper · Fabric · Forge"), `first` first and in bold.
function editionLinks(jars, first = null) {
  const order = Object.keys(MOD_EDS).sort((a, b) => (b === first) - (a === first));
  const out = [];
  for (const e of order) {
    const j = jars?.[e];
    if (!j?.url) continue;
    if (out.length) out.push(' · ');
    const a = el('a', { href: j.url, download: j.file || '', title: LA('{file} — for {hint}; it goes in the {folder} folder', { file: j.file, hint: MOD_EDS[e].hint, folder: MOD_EDS[e].folder }) }, MOD_EDS[e].name);
    out.push(e === first ? el('strong', {}, a) : a);
  }
  return out;
}
// How the page knows which software the server runs, said plainly.
const editionWhy = (x) => (x.from === 'ping' && x.software ? LA(' (the server says it runs {software})', { software: x.software }) : '');
// The first mod that updates itself (its AutoUpdater): older ones must be updated by hand once more.
const MOD_AUTO_FROM = [2, 14, 0];
const modUpdatesItself = (v) => {
  const p = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? ''))?.slice(1).map(Number);
  if (!p) return false;
  for (let i = 0; i < 3; i++) if (p[i] !== MOD_AUTO_FROM[i]) return p[i] > MOD_AUTO_FROM[i];
  return true;
};

// A newer version of the server's mod (src/mod/modupdate.js), on every page for admins. An ordinary one can be
// put away with its × for this visit (sessionStorage: it's back in a new tab or browser session); an urgent one stays. The jar
// offered is the one for the server's software (src/admin/admin.js modEdition); when that isn't known, it asks.
// Before either: the mod has gone quiet while the server is up (src/admin/admin.js modQuiet), most often a jar for the
// wrong software, with the right one to download. That can be put away for the visit too.
const MOD_SEEN_KEY = 'mcstats:mod-update-seen';
const MOD_QUIET_KEY = 'mcstats:mod-quiet-seen';
function renderModUpdate() {
  const box = $('#mod-update');
  if (!box) return;
  const u = site.modUpdate, q = site.modQuiet;
  let seen = null, quietSeen = null;
  try { seen = sessionStorage.getItem(MOD_SEEN_KEY); quietSeen = sessionStorage.getItem(MOD_QUIET_KEY); } catch {}
  // phones have no room for the ordinary one (style.css): only an urgent update, or a mod that's stopped, shows there
  box.classList.remove('mod-update-plain');
  // the × on the right that puts it away: [key, value] to remember for this visit, or none (an urgent one stays)
  const show = (kids, dismiss) => {
    const parts = [el('div', { class: 'mod-update-text' }, ...kids)];
    if (dismiss) {
      const b = el('button', { type: 'button', class: 'icon-btn mod-update-close', 'aria-label': LA('Hide for now'), title: LA('Hide for now') },
        icon(['M4 4l8 8', 'M12 4l-8 8'], 13));
      b.addEventListener('click', () => {
        try { sessionStorage.setItem(dismiss[0], dismiss[1]); } catch {}
        box.hidden = true;
      });
      parts.push(b);
    }
    box.replaceChildren(...parts);
    box.hidden = false;
  };

  if (q && quietSeen !== String(q.since)) {
    const ed = MOD_EDS[q.edition];
    box.classList.add('mod-update-urgent');
    show([
      el('strong', { text: LA('The mcstats mod has stopped reporting.') + ' ' }),
      LA('Nothing has come from it for {time}, though the server is online, so nothing is being tracked.', { time: dur(Math.max(60, nowSec() - q.since)) }) + ' ',
      (ed ? LA('If it was just updated, make sure it’s the {kind}: this server runs {software}, and a jar for other software won’t load.', { kind: ed.kind, software: q.from === 'ping' && q.software ? q.software : ed.name })
        : LA('If it was just updated, make sure the jar is for the server’s software (Fabric, Paper or Forge): one for other software won’t load.')) + ' ',
      LA('Download {version} for', { version: q.latest }) + ' ', ...editionLinks(q.jars, q.edition), ' · ',
      el('a', { href: '#/admin/data', text: LA('Connection details') })], [MOD_QUIET_KEY, String(q.since)]);
    return;
  }
  // a mod from 2.15.0 that's left a few minutes to update itself (src/admin/admin.js updatingItself): nothing to ask yet
  if (!u || u.auto?.state === 'soon' || (!u.urgent && seen === u.latest)) {
    box.hidden = true;
    return;
  }
  box.classList.toggle('mod-update-urgent', !!u.urgent);
  box.classList.toggle('mod-update-plain', !u.urgent);
  // the mod has already put the new jar in place of itself (mod 2.14.0): nothing to download, only a restart to come
  if (u.auto?.state === 'staged' || u.auto?.state === 'live') {
    const live = u.auto.state === 'live', itself = u.auto.restart === 'when_empty';
    show([
      el('strong', { text: (live ? LA('Mod updating.') : u.urgent ? LA('Urgent mod update ready.') : LA('Mod update ready.')) + ' ' }),
      (live ? LA('mcstats {new} is starting in place of {old}, without a restart.', { new: u.latest, old: u.current })
        : itself ? LA('mcstats {new} is downloaded and in place of {old}; it starts the next time the server restarts, which the mod does once nobody is on.', { new: u.latest, old: u.current })
          : u.urgent ? LA('mcstats {new} is downloaded and in place of {old}; it starts the next time the server restarts. It fixes something serious, so restart soon.', { new: u.latest, old: u.current })
            : LA('mcstats {new} is downloaded and in place of {old}; it starts the next time the server restarts.', { new: u.latest, old: u.current })) + ' ',
      el('a', { href: '#/admin/mod', text: LA('See what changed') })], u.urgent ? null : [MOD_SEEN_KEY, u.latest]);
    return;
  }
  const ed = MOD_EDS[u.edition];
  // the server's own jar, with the others a click away in case it's wrong; or, not knowing, all three to pick from
  const get = ed && u.jar_url
    ? [el('a', { href: u.jar_url, download: u.jar || '', title: `${u.jar}${editionWhy(u)}` }, LA('Download {version} for {software}', { version: u.latest, software: ed.name })),
      el('span', { class: 'muted' }, ' (' + LA('not {software}?', { software: ed.name }) + ' ', ...editionLinks(Object.fromEntries(Object.entries(u.jars || {}).filter(([e]) => e !== u.edition))), ')')]
    : [LA('Download {version} for your server’s software:', { version: u.latest }) + ' ', ...editionLinks(u.jars)];
  const behind = u.behind > 1 ? ' ' + LAn(u.behind, '({n} release newer)', '({n} releases newer)') : '';
  show([
    el('strong', { text: (u.urgent ? LA('Urgent mod update.') : LA('Mod update available.')) + ' ' }),
    (u.urgent ? LA('The server runs mcstats {old}; {new} is out{behind} and fixes something serious, so update it soon.', { old: u.current, new: u.latest, behind })
      : LA('The server runs mcstats {old}; {new} is out{behind}.', { old: u.current, new: u.latest, behind })) + ' ',
    el('a', { href: '#/admin/mod', text: LA('See what changed') }),
    ' · ', ...get], u.urgent ? null : [MOD_SEEN_KEY, u.latest]);
}

if (!DUMMY) {
  api('/api/me').then((r) => {
    setMe(r);
    if (site.admin && state.status) renderLive();
    // (the Activity page may have drawn before this said they're an admin: their Join addresses)
    if (site.admin && !$('#view-home').hidden) renderJoins().catch(() => {});
  }).catch(() => {});
}

/* ---------- liveview: admins watching the world live ---------- */

// The Liveview tab is for whoever has the permission, and for visitors once the server's admins switched that on (Admin → Liveview).
// The page itself is public/js/dashboard/liveview.js (the 3D view, its connection and its keys), loaded the first time the tab is
// opened, like the 3D player model. Visitors have less of it, in public/js/dashboard/visit.js.
const liveVisits = () => !DUMMY && SEASON === CURRENT_SEASON && !!MCS.live_visitors?.length;
function syncLiveTab() {
  $('#tab-live').hidden = pageOff('liveview') || (!site.perms?.liveview && !liveVisits());
  $('#tab-chat').hidden = !chatLogShown();
  $('#tab-combat').hidden = pageOff('combat');
  $('#p-combat-card .card-link').hidden = pageOff('combat');
  $('#tab-admin').hidden = !(site.admin || site.moderate);
  // someone who only moderates has that one page of it, so the tab is called what the page is
  if (site.moderate && !site.admin) { $('#tab-admin').textContent = LA('Moderation'); $('#tab-admin').href = '#/admin/rewinds'; }
  $('#view-admin').classList.toggle('adm-mod', site.moderate && !site.admin);
  applyPins();
}
syncLiveTab();

// Tabs that don't fit scroll sideways, where one out of sight is easily missed. So when they wouldn't all fit, Find a player
// gives up its words for its icon, and then, if that's not enough, so does Save, and the light/dark switch is only the one it's
// on (style.css .top.tight and .tighter). A narrow window has some of it so already.
function fitTopBar() {
  const top = $('.top'), nav = $('#tab-admin').parentElement, at = nav.scrollLeft;
  top.classList.remove('tight', 'tighter');
  for (const step of ['tight', 'tighter']) if (nav.scrollWidth > nav.clientWidth + 1) top.classList.add(step);
  nav.scrollLeft = at;
}
{
  const ro = new ResizeObserver(fitTopBar);
  for (const n of [$('.top'), $('.top-id'), $('.top-right')]) ro.observe(n);
  new MutationObserver(fitTopBar).observe($('#tab-admin').parentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
}
const onLive = () => location.hash === '#/live' || location.hash.startsWith('#/live/');
let liveLoad = null;
let liveMod = null;
async function showLive() {
  showView('live');
  document.title = `Liveview · ${SITE}`;
  if (!site.perms) {
    // the check may still be on its way
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.perms?.liveview && liveVisits()) return showVisit();
  const say = (title, text) => { $('#lv-gate-title').textContent = title; $('#lv-gate-text').textContent = text; };
  if (!site.perms?.liveview) {
    say('This account can’t use Liveview', DUMMY ? 'It isn’t part of the sample data.' : 'An owner or admin of this server can allow it under Admin, then Roles.');
    return;
  }
  if (!state.status) loadStatus().catch(() => {}); // the pill at the top of every page
  liveLoad ??= import('/js/dashboard/liveview.js');
  try {
    liveMod = await liveLoad;
  } catch (err) {
    console.error(err);
    liveLoad = null;
    say('Liveview didn’t load', 'The page’s code couldn’t be fetched. Check the connection and open the tab again.');
    return;
  }
  if (onLive()) liveMod.show();
}

// Which of the two it is was settled by whoever opened it first: one page draws one of them.
let visit = null;
async function showVisit() {
  const host = $('#view-live');
  if (!state.status) await loadStatus().catch(() => {}); // the pill at the top of every page, and who's online
  visit ??= import('/js/dashboard/visit.js').then((m) => m.mountVisit(host, {
    api, el, L, Ln, headImg, playerLink, lineParts, dur, clock, online: () => (state.status ? onlineNow().online : []), shown: () => !host.hidden,
  }));
  try {
    if (!(await visit)) visit = null; // looked at again when the tab's opened again
  } catch (err) {
    console.error(err);
    visit = null;
    if ($('#lv-gate-title')) { $('#lv-gate-title').textContent = 'Liveview didn’t load'; $('#lv-gate-text').textContent = 'Check the connection and open the tab again.'; }
  }
}

async function adminPost(body) {
  const res = await fetch(`/api/admin?season=${SEASON}`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (res.status === 503 && out.error === 'db_limit') throw new DbLimitError(dbLimitMessage(out.resets_at));
  if (!res.ok) throw new Error(out.error || LA('failed ({status})', { status: res.status }));
  return out;
}

// A short note at the bottom of the window.
function toast(text, { error = false, ms = 3000 } = {}) {
  const t = el('div', { class: `toast${error ? ' toast-error' : ''}`, role: 'status', text });
  document.body.append(t);
  setTimeout(() => t.classList.add('toast-out'), ms - 400);
  setTimeout(() => t.remove(), ms);
}

// The season's settings (teams, the roster with each player's real name, their teams over time, the emails
// they chat from the website with, hidden players, merged accounts) are edited as a draft: nothing changes
// on the server until Save is pressed, and Reset puts the draft back to what's saved. The same goes for
// Admin → Layout and Server (srv below); one Save bar at the bottom of the admin page saves them all. The
// rest of the page (restoring a message, counting a death again, filling gaps, testing the link) acts at once.
const admin = {
  data: null, // as the server has it
  loadedAt: 0,
  draft: null, // { teams, roster, history, hidden, aliases, emails } as edited here
  busy: false,
  tab: 'players', // the admin section showing (ADMIN_SECTIONS)
  pick: null, // Players: the lowercased name being edited
  pf: { q: '', show: 'all', team: '' }, // Players: the list's search and filters (team: '' any, '-' none, or its id)
  stale: false, // the draft changed without the page being redrawn (typing in a field)
};

const admCopy = (v) => JSON.parse(JSON.stringify(v));
function adminDraftFrom(d) {
  return {
    teams: admCopy(d.teams || []),
    roster: admCopy(d.roster).map((r) => ({ ...r, name: r.name || '' })),
    history: admCopy(d.history || []),
    hidden: admCopy(d.hidden),
    aliases: admCopy(d.aliases),
    emails: admCopy(d.emails || []),
  };
}

// What Save would change, part by part: { teams: [text, …], roster, history, hidden, aliases, emails }.
// A part with nothing listed is left alone when saving.
function adminChanges() {
  const base = admin.data, draft = admin.draft;
  const out = { teams: [], roster: [], history: [], hidden: [], aliases: [], emails: [] };
  if (!base || !draft) return out;
  const lower = (v) => v.toLowerCase();
  const tName = (id) => draft.teams.find((t) => t.id === id)?.name || (base.teams || []).find((t) => t.id === id)?.name || id || LA('no team');

  // teams
  const baseTeams = base.teams || [];
  for (const t of draft.teams) {
    const was = baseTeams.find((x) => x.id === t.id);
    if (!was) { out.teams.push(LA('New team: {name}', { name: t.name })); continue; }
    const what = [];
    if (was.name !== t.name) what.push(LA('name'));
    if (was.short !== t.short) what.push(LA('short name'));
    if (was.color.toLowerCase() !== t.color.toLowerCase()) what.push(LA('color'));
    if (was.bar !== t.bar || was.middle !== t.middle) what.push(LA('scoreboard'));
    if (was.chart !== t.chart) what.push(LA('kills chart'));
    if (was.activity !== t.activity || (was.activity_with || null) !== (t.activity_with || null)) what.push(LA('activity charts'));
    // (Admin → Teams marks a team's row by this line starting with its name)
    if (what.length) out.teams.push(`${t.name}: ${what.join(', ')}`);
  }
  for (const t of baseTeams) if (!draft.teams.some((x) => x.id === t.id)) out.teams.push(LA('Remove the team {name}', { name: t.name }));
  const kept = (list, other) => list.filter((t) => other.some((x) => x.id === t.id)).map((t) => t.id).join(' ');
  if (kept(baseTeams, draft.teams) !== kept(draft.teams, baseTeams)) out.teams.push(LA('The order of the teams'));

  // roster
  for (const r of draft.roster) {
    const was = base.roster.find((x) => lower(x.ign) === lower(r.ign));
    if (!was) { out.roster.push(r.name ? LA('Add {name} ({team}), real name {real}', { name: r.ign, team: tName(r.team), real: r.name }) : LA('Add {name} ({team})', { name: r.ign, team: tName(r.team) })); continue; }
    if (was.team !== r.team) out.roster.push(`${r.ign}: ${tName(was.team)} → ${tName(r.team)}`);
    if ((was.name || '') !== (r.name || '')) out.roster.push(LA('{name}: real name → {real}', { name: r.ign, real: r.name || LA('none') }));
    for (const c of extensions('rosterColumn')) {
      if ((was[c.key] || null) !== (r[c.key] || null)) out.roster.push(`${r.ign}: ${c.title.toLowerCase()} → ${r[c.key] ? c.label(r[c.key]) : LA('none')}`);
    }
  }
  for (const r of base.roster) if (!draft.roster.some((x) => lower(x.ign) === lower(r.ign))) out.roster.push(LA('Remove {name} from the roster', { name: r.ign }));

  // each player's teams over time
  const periods = (list) => {
    const by = new Map();
    for (const h of list) {
      if (!by.has(lower(h.ign))) by.set(lower(h.ign), { ign: h.ign, rows: [] });
      by.get(lower(h.ign)).rows.push(`${h.until}:${h.team}`);
    }
    for (const p of by.values()) p.rows.sort();
    return by;
  };
  const was = periods(base.history || []), now = periods(draft.history);
  for (const key of new Set([...was.keys(), ...now.keys()])) {
    if ((was.get(key)?.rows.join('|') || '') !== (now.get(key)?.rows.join('|') || '')) {
      out.history.push(LA('{name}: teams over time', { name: (now.get(key) || was.get(key)).ign }));
    }
  }

  // hidden players, merged accounts, sign-in emails
  for (const h of draft.hidden) {
    const b = base.hidden.find((x) => lower(x.name) === lower(h.name));
    if (!b) out.hidden.push(LA('Hide {name}', { name: h.name }));
    else if ((b.note || '') !== (h.note || '')) out.hidden.push(LA('{name}: note', { name: h.name }));
  }
  for (const h of base.hidden) if (!draft.hidden.some((x) => lower(x.name) === lower(h.name))) out.hidden.push(LA('Show {name} again', { name: h.name }));
  for (const a of draft.aliases) {
    const b = base.aliases.find((x) => lower(x.alias) === lower(a.alias));
    if (!b || lower(b.name) !== lower(a.name)) out.aliases.push(LA('Count {alias} as {name}', { alias: a.alias, name: a.name }));
  }
  for (const a of base.aliases) if (!draft.aliases.some((x) => lower(x.alias) === lower(a.alias))) out.aliases.push(LA('Unmerge {name}', { name: a.alias }));
  const baseEmails = base.emails || [];
  for (const e of draft.emails) {
    const b = baseEmails.find((x) => x.email === e.email);
    if (!b || lower(b.ign) !== lower(e.ign)) out.emails.push(LA('{email} chats as {name}', { email: e.email, name: e.ign }));
  }
  for (const e of baseEmails) if (!draft.emails.some((x) => x.email === e.email)) out.emails.push(LA('{email} no longer chats as {name}', { email: e.email, name: e.ign }));
  return out;
}
const adminDirty = () => Object.values(adminChanges()).some((list) => list.length);

// Everything about one player, as a string: compared between what's saved and the draft, to mark the
// players with unsaved changes in Admin → Players.
function playerState(src, key) {
  const lower = (v) => v.toLowerCase();
  const r = src.roster.find((x) => lower(x.ign) === key);
  return JSON.stringify([
    r ? [r.team, r.name || '', ...extensions('rosterColumn').map((c) => r[c.key] || null)] : null,
    (src.history || []).filter((h) => lower(h.ign) === key).map((h) => `${h.until}:${h.team}`).sort(),
    src.hidden.filter((h) => lower(h.name) === key).map((h) => h.note || ''),
    src.aliases.filter((a) => lower(a.alias) === key || lower(a.name) === key).map((a) => `${lower(a.alias)}>${lower(a.name)}`).sort(),
    (src.emails || []).filter((e) => lower(e.ign) === key).map((e) => e.email).sort(),
  ]);
}
function changedPlayers() {
  const d = admin.data, f = admin.draft;
  if (!d || !f) return new Set();
  const keys = new Set();
  for (const src of [d, f]) {
    for (const r of src.roster) keys.add(r.ign.toLowerCase());
    for (const h of src.hidden) keys.add(h.name.toLowerCase());
    for (const a of src.aliases) { keys.add(a.alias.toLowerCase()); keys.add(a.name.toLowerCase()); }
    for (const e of src.emails || []) keys.add(e.ign.toLowerCase());
    for (const h of src.history || []) keys.add(h.ign.toLowerCase());
  }
  return new Set([...keys].filter((k) => playerState(d, k) !== playerState(f, k)));
}

window.addEventListener('beforeunload', (e) => {
  if ((admin.draft && adminDirty()) || (srv.draft && srvChanges().length)) e.preventDefault(); // "Leave site? Changes you made may not be saved."
});

// The admin page's sections, and the box each draws in (Players, Teams and the two at-once ones share #admin).
const ADMIN_SECTIONS = {
  players: ['admin', LA('Players')], teams: ['admin', LA('Teams')], layout: ['layout-admin', LA('Layout & UI')], server: ['server-admin', LA('Server')], extensions: ['extensions-admin', LA('Extensions')],
  roles: ['roles', LA('Roles')], chatlog: ['admin', LA('Chat and deaths')], mod: ['admin', LA('Mod and commands')], data: ['admin', LA('Connection and data')], analytics: ['analytics', LA('Analytics')],
  discord: ['discord-admin', 'Discord'], network: ['network-admin', LA('Network')], liveview: ['live-admin', 'Liveview'], performance: ['perf-admin', LA('Performance')],
  usage: ['usage-admin', LA('Usage')], import: ['import-admin', LA('Import data')], export: ['export-admin', LA('Export data')], rewinds: ['rewinds-admin', LA('Moderation')],
};
function adminTab(name) {
  admin.tab = name;
  if (name !== 'rewinds') rewindsMod?.leave();
  for (const box of new Set(Object.values(ADMIN_SECTIONS).map(([b]) => b))) $(`#${box}`).hidden = ADMIN_SECTIONS[name][0] !== box;
  $('#adm-tab-roles').hidden = !site.super;
  $('#adm-season-cap').textContent = L('Season {n}', { n: SEASON });
  for (const t of Object.keys(ADMIN_SECTIONS)) {
    const a = $(`#adm-tab-${t}`);
    if (t === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  markPins();
  // on a phone the sections are one row of tabs, more than fit: the current one is scrolled to
  const rail = $('.adm-rail-list'), here = rail?.querySelector('[aria-current="page"]');
  if (here && rail.scrollWidth > rail.clientWidth) rail.scrollLeft += here.getBoundingClientRect().left - rail.getBoundingClientRect().left - (rail.clientWidth - here.offsetWidth) / 2;
  document.title = `${ADMIN_SECTIONS[name][1]} · ${LA('Admin')} · ${SITE}`;
  renderAdminBar();
  paintReach('admin', name);
  admToc.refresh();
}

// The open admin tab's contents in the rail, under its name: a link to each card on it (its heading), opening
// smoothly as the tab is picked, with the card you're reading marked as you scroll. On Extensions, each
// extension's settings card is one, so they work as shortcuts, with its sections (RPG tab, Money, …) a step in
// under it. Built from whatever the tab has drawn (watched,
// since tabs draw as their data arrives and again on every change); hidden where the rail is a row of tabs.
const admToc = (() => {
  const lists = new Map(); // tab -> { wrap, list, cards: [node], key }
  let cur = null, queued = false;
  const box = () => document.getElementById(ADMIN_SECTIONS[admin.tab]?.[0]);
  const topGap = () => (document.querySelector('.top')?.getBoundingClientRect().height || 0) + 14;
  const smooth = () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // the cards on the tab: each top-level card with a heading, as it's showing
  const cardsOf = (root) => [...root.querySelectorAll('.card')].filter((c) => !c.parentElement.closest('.card') && c.offsetParent
    && c.querySelector(':scope > .card-head h2'));
  const titleOf = (c) => {
    const h = c.querySelector(':scope > .card-head h2');
    return [...h.childNodes].filter((n) => n.nodeType === 3 || !n.matches?.('select, button, input')).map((n) => n.textContent).join('').trim() || h.textContent.trim();
  };
  function listFor(tab) {
    if (lists.has(tab)) return lists.get(tab);
    const list = el('div', { class: 'adm-toc-list' });
    const wrap = el('div', { class: 'adm-toc', role: 'navigation', 'aria-label': LA('{section}: on this page', { section: ADMIN_SECTIONS[tab][1] }) }, list);
    document.getElementById(`adm-tab-${tab}`)?.after(wrap);
    const t = { wrap, list, cards: [], key: '' };
    lists.set(tab, t);
    return t;
  }
  function build() {
    queued = false;
    for (const [tab, t] of lists) if (tab !== admin.tab) t.wrap.classList.remove('open');
    const root = box();
    if (!root || document.getElementById('view-admin').hidden) return;
    const t = listFor(admin.tab);
    const top = cardsOf(root);
    // each card, then the sections inside it that have a heading of their own (an extension's settings)
    const items = top.flatMap((c) => [[c, titleOf(c), 0],
      ...[...c.querySelectorAll('.adm-extension-sec-h')].filter((h) => h.offsetParent).map((h) => [h.closest('.adm-extension-sec') || h, h.textContent.trim(), 1])]);
    const cards = items.map(([n]) => n);
    const key = items.map(([, title, lv]) => `${lv}${title}`).join('\n');
    t.cards = cards;
    if (key !== t.key) {
      t.key = key;
      t.list.replaceChildren(...items.map(([, title, lv], i) => {
        const b = el('button', { type: 'button', class: `adm-toc-link${lv ? ' adm-toc-sub' : ''}`, text: title });
        b.addEventListener('click', () => {
          const c = t.cards[i];
          if (!c?.isConnected) return;
          window.scrollTo({ top: window.scrollY + c.getBoundingClientRect().top - topGap(), behavior: smooth() ? 'smooth' : 'auto' });
          c.querySelector('a[href], button, input, select, textarea, [tabindex]')?.focus({ preventScroll: true });
        });
        return b;
      }));
    }
    // a tab of one card (and nothing in it) has nothing to jump between
    const open = cards.length > 1;
    if (open && !t.wrap.classList.contains('open')) requestAnimationFrame(() => t.wrap.classList.add('open'));
    else if (!open) t.wrap.classList.remove('open');
    cur = t;
    spy();
  }
  // the card being read: the last whose top has passed the top bar (the last one, at the bottom of the page)
  function spy() {
    if (!cur) return;
    const line = topGap() + 40;
    let at = 0;
    cur.cards.forEach((c, i) => { if (c.isConnected && c.getBoundingClientRect().top <= line) at = i; });
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) at = cur.cards.length - 1;
    [...cur.list.children].forEach((b, i) => b.toggleAttribute('aria-current', i === at));
  }
  const refresh = () => { if (!queued) { queued = true; requestAnimationFrame(build); } };
  let spying = false;
  window.addEventListener('scroll', () => {
    if (spying || document.getElementById('view-admin').hidden) return;
    spying = true;
    requestAnimationFrame(() => { spying = false; spy(); });
  }, { passive: true });
  window.addEventListener('resize', refresh, { passive: true });
  const main = document.querySelector('#view-admin .adm-main');
  if (main) new MutationObserver(refresh).observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  return { refresh };
})();

// Players, Teams, Chat and deaths, Mod and commands, Connection and data: all drawn from GET /api/admin. pick: a player to edit.
async function showAdmin(section = 'players', pick = null) {
  showView('admin');
  adminTab(section);
  admin.pick = pick ? pick.toLowerCase() : null;
  const root = $('#admin');
  if (!site.admin) {
    // the check may still be on its way
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  // a mod has one page here
  if (!site.admin && site.moderate) { location.replace('#/admin/rewinds'); return; }
  if (!site.admin) {
    root.replaceChildren(el('div', { class: 'card empty', text: L('This page is only for admins.') }));
    return;
  }
  // moving between players doesn't fetch everything again; coming back after a while does
  if (!admin.data || Date.now() - admin.loadedAt > 60_000) {
    if (!admin.data) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
    const keep = admin.draft && adminDirty(); // unsaved changes from an earlier visit stay
    [admin.data] = await Promise.all([api('/api/admin'), loadStatus()]);
    admin.loadedAt = Date.now();
    if (!keep) admin.draft = adminDraftFrom(admin.data);
  }
  renderAdmin();
  $('#adm-mod-dot').hidden = !admin.data.mod_update || admin.data.mod_update.auto?.state === 'soon';
  if (pick) root.querySelector('.adm-pedit')?.scrollIntoView?.({ block: 'nearest' });
}

// The one Save bar under every admin section, for everything that waits for Save: the season's settings
// (Players, Teams) and the server's (Layout, Server). It only shows while something is unsaved. The rail
// beside it counts what's unsaved in each section.
function renderAdminBar() {
  const box = $('#adm-bar');
  if (!box) return;
  const a = admin.draft ? adminChanges() : null;
  const s = srv.draft ? srvChanges() : [];
  const lay = srv.draft ? layoutChanges(srv.data.layout, srv.draft.layout) : [];
  const counts = {
    players: admin.draft ? changedPlayers().size : 0,
    teams: a ? a.teams.length : 0,
    layout: lay.length + (srv.draft ? srvLookChanges().length : 0),
    extensions: srv.draft ? srvExtensionChanges().length : 0,
    server: s.length - lay.length - (srv.draft ? srvLookChanges().length + srvExtensionChanges().length : 0),
  };
  for (const [t, n] of Object.entries(counts)) {
    const badge = $(`#adm-tab-${t} .adm-rail-n`);
    badge.hidden = !n;
    badge.textContent = n ? String(n) : '';
    badge.title = n ? LA('{n} unsaved', { n }) : '';
  }
  const all = [...(a ? Object.values(a).flat() : []), ...s];
  if (!all.length) { box.replaceChildren(); return; }
  const busy = admin.busy || srv.busy;
  const button = (text, cls, run) => {
    const b = el('button', { type: 'button', class: `btn ${cls}`, text, 'data-fk': `bar:${text}` });
    b.disabled = busy;
    b.addEventListener('click', run);
    return b;
  };
  const list = el('details', { class: 'adm-bar-list' },
    el('summary', { text: LA('What changes') }),
    el('ul', {}, ...all.slice(0, 60).map((c) => el('li', { text: c })), all.length > 60 ? el('li', { class: 'muted', text: LA('and {n} more', { n: all.length - 60 }) }) : null));
  if (admin.barOpen) list.open = true;
  list.addEventListener('toggle', () => { admin.barOpen = list.open; });
  box.replaceChildren(el('div', { class: 'adm-bar', role: 'region', 'aria-label': LA('Unsaved changes') },
    el('i', { class: 'adm-bar-mark', 'aria-hidden': 'true' }),
    el('div', { class: 'adm-bar-text' },
      el('strong', { text: LAn(all.length, '{n} unsaved change', '{n} unsaved changes') }),
      el('span', { class: 'muted', text: LA('Nobody else sees them until you save.') }), list),
    el('div', { class: 'adm-bar-actions' }, button(LA('Reset'), 'btn-quiet', adminResetAll), button(busy ? LA('Saving…') : LA('Save'), 'btn-primary', adminSaveAll))));
}

async function adminSaveAll() {
  if (admin.busy || srv.busy) return;
  if (admin.draft && adminDirty() && !(await adminSave())) return;
  if (srv.draft && srvChanges().length) await srvSave();
  renderAdminBar();
}
function adminResetAll() {
  if (admin.busy || srv.busy) return;
  if (admin.data) {
    admin.draft = adminDraftFrom(admin.data);
    if (ADMIN_SECTIONS[admin.tab][0] === 'admin') renderAdmin();
  }
  if (srv.data) {
    srv.draft = srvDraftFrom(srv.data);
    srv.errors = {};
    applyLook(srv.data.accent, srv.data.tab_style);
    applyLayout(layoutSaved);
    renderAbout();
    if (admin.tab === 'server') renderServerAdmin();
    if (admin.tab === 'extensions') renderExtensionsAdmin();
    if (admin.tab === 'layout') renderLayoutAdmin();
  }
  renderAdminBar();
  toast(LA('Back to what’s saved'));
}

/* ---------- admin: the server's own details (Admin → Server) ---------- */

// The server's name, its address, who can see it, its join password and how its pages look (accent
// color, tab style), saved together with the bar at the bottom (POST /api/admin/server,
// src/admin/serveradmin.js). The look is tried on the page as it's picked, and put back if it isn't saved.
const srv = { data: null, draft: null, busy: false, errors: {}, custom: '#b4552d', seasons: null, seasonEdits: {}, seasonErrors: {} };
const HEX6 = /^#[0-9a-f]{6}$/;
// Text on a custom accent: white, unless the color is too light for white to be read on it (as src/pages/look.js).
function inkOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? '#16181b' : '#ffffff';
}
// Puts a look on the page: accent 'green', 'blue' or '#rrggbb'; tabs 'line' or 'frame'.
function applyLook(accent, tabs) {
  const root = document.documentElement;
  const custom = HEX6.test(accent);
  root.dataset.accent = custom ? 'custom' : accent;
  root.dataset.tabs = tabs;
  for (const [k, v] of [['--accent-custom', accent], ['--accent-ink', custom ? inkOn(accent) : '']]) {
    if (custom) root.style.setProperty(k, v);
    else root.style.removeProperty(k);
  }
}
/* ---------- Admin → Server: the time zone, picked by place ---------- */

// "America/Argentina/Buenos_Aires" reads "America / Argentina / Buenos Aires".
const tzLabel = (tz) => tz.replace(/_/g, ' ').replace(/\//g, ' / ');
const tzRegion = (tz) => (tz.includes('/') ? tz.slice(0, tz.indexOf('/')) : 'UTC');
// Every zone the browser knows, by region: { America: ['America/Adak', …], …, UTC: ['UTC'] }. `also` (the
// server's own, and this browser's) are added in case the browser lists them under another name.
function tzRegions(...also) {
  let all = [];
  try { all = Intl.supportedValuesOf('timeZone'); } catch { /* an old browser: just the ones given */ }
  const out = {};
  for (const tz of [...new Set([...all, ...also])].sort()) {
    if (tz !== 'UTC' && !tz.includes('/')) continue;
    (out[tzRegion(tz)] ||= []).push(tz);
  }
  out.UTC = ['UTC'];
  return out;
}
// The time there now and how far it is from UTC: { time: 'Fri 4:19 PM', offset: 'UTC−8', odd } (odd: not a whole
// number of hours from UTC). null for a zone this browser doesn't know.
function tzNow(tz) {
  try {
    const now = new Date();
    const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(now);
    const gmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(now).find((x) => x.type === 'timeZoneName')?.value || 'GMT';
    return { time, offset: gmt.replace('GMT', 'UTC').replace('-', '−'), odd: gmt.includes(':') };
  } catch {
    return null;
  }
}
const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };

// Admin → Server → Little playtime: the minutes it's set to, or 0 while it's off (what /api/admin/server takes).
// What can't be read as minutes goes as it is, for the server to refuse with a message.
const minPlaytimeDraft = (f) => {
  if (!f.min_on) return 0;
  const n = Number(f.min_mins.trim());
  return f.min_mins.trim() && Number.isFinite(n) ? n : f.min_mins;
};

// icon: undefined while it isn't changed, '' to remove it, or the new one as a data: URL (makeIcon)
const srvDraftFrom = (d) => ({ name: d.name, slug: d.slug, public: d.public, indexable: !!d.indexable, password: '', confirm: '', accent: d.accent, tab_style: d.tab_style, extensions: [...d.extensions],
  tz: d.tz || 'UTC', tz_viewer: !!d.tz_viewer, tz_pick: d.tz_pick !== false, data_note: d.data_note !== false, lang: d.lang || '', afk: d.afk !== false, afk_last: d.afk_last !== false,
  min_on: d.min_playtime > 0, min_mins: String(d.min_playtime || 5),
  extension_opts: Object.fromEntries((d.extension_options || []).map((o) => [`${o.extension}.${o.key}`, o.value])),
  about: d.about || '', about_short: d.about_short || '', banner: d.banner || '', banner_bg: d.banner_bg || '', icon: undefined, layout: fullLayout(d.layout) });
// The extensions' settings (src/pages/extensions.js) that are set differently from what's saved, on extensions the server keeps.
// (Text is compared as it will be saved: spaces at the ends don't count.)
const optDraft = (o) => { const v = srv.draft.extension_opts[`${o.extension}.${o.key}`]; return typeof v === 'string' ? v.trim() : v; };
const srvOptChanges = () => (srv.data.extension_options || []).filter((o) => srv.draft.extensions.includes(o.extension) && optDraft(o) !== o.value);
// Admin → Extensions' share of what Save would change: extensions switched on or off, and their settings.
function srvExtensionChanges() {
  const d = srv.data, f = srv.draft;
  if (!d || !f) return [];
  const out = [];
  for (const a of d.known_extensions || []) {
    if (f.extensions.includes(a.id) !== d.extensions.includes(a.id)) out.push(f.extensions.includes(a.id) ? LA('Switch on the extension {name}', { name: a.name }) : LA('Switch off the extension {name}', { name: a.name }));
  }
  for (const o of srvOptChanges()) if (!o.tab_name) out.push(optLine(o));
  return out;
}
const optLine = (o) => {
  const v = optDraft(o);
  const shown = !o.type ? (v ? LA('on') : LA('off')) : o.type === 'choice' ? o.choices.find(([c]) => c === v)?.[1] : v ? `“${v}”` : (o.placeholder ? LA('as it comes ({example})', { example: o.placeholder }) : LA('empty'));
  return `${srv.data.known_extensions?.find((a) => a.id === o.extension)?.name || o.extension}, ${o.name}: ${shown}`;
};
// Admin → Layout & UI's share besides the layout itself: the accent, the tab style, the Activity page's header, and
// the names of extensions' tabs.
function srvLookChanges() {
  const d = srv.data, f = srv.draft;
  if (!d || !f) return [];
  const out = [];
  const accentName = (a) => (HEX6.test(a) ? a : LA(a[0].toUpperCase() + a.slice(1)));
  if (f.accent !== d.accent) out.push(LA('Accent: {old} → {new}', { old: accentName(d.accent), new: accentName(f.accent) }));
  if (f.tab_style !== d.tab_style) out.push(LA('Tab style: {style}', { style: f.tab_style === 'line' ? LA('Line') : LA('Frame') }));
  if (f.banner !== (d.banner || '')) out.push(f.banner === '1' ? LA('Show the header on the Activity page') : LA('Hide the header on the Activity page'));
  if (f.banner_bg !== (d.banner_bg || '')) out.push(LA('Header backdrop: {backdrop}', { backdrop: BANNER_BGS.find(([v]) => v === f.banner_bg)?.[1] || LA('Plain') }));
  for (const o of srvOptChanges()) if (o.tab_name) out.push(optDraft(o) ? LA('The {tab} tab called “{name}”', { tab: o.placeholder || o.tab_name, name: optDraft(o) }) : LA('The {tab} tab named back', { tab: o.placeholder || o.tab_name }));
  return out;
}
// What Save would change, one line each.
function srvChanges() {
  const d = srv.data, f = srv.draft;
  if (!d || !f) return [];
  const out = [];
  if (f.name.trim() !== d.name) out.push(LA('Name: {old} → {new}', { old: d.name, new: f.name.trim() || LA('(empty)') }));
  if (f.slug.trim().toLowerCase() !== d.slug) out.push(LA('Address: /{old} → /{new} (old links stop working, the join link included, and everyone joins again)', { old: d.slug, new: f.slug.trim().toLowerCase() }));
  if (f.public !== d.public) out.push(f.public ? LA('Public: anyone with the address can look') : LA('Private: looking needs the join password'));
  if (f.indexable !== !!d.indexable) out.push(f.indexable ? LA('Search engines: may list its pages in search results') : LA('Search engines: asked not to list its pages'));
  if (f.password) out.push(d.has_password ? LA('A new join password (everyone who joined with the old one joins again)') : LA('A join password'));
  if (f.tz !== (d.tz || 'UTC')) out.push(LA('Time zone: {old} → {new} (how times read; nothing recorded changes)', { old: tzLabel(d.tz || 'UTC'), new: tzLabel(f.tz) }));
  if (f.tz_viewer !== !!d.tz_viewer) out.push(f.tz_viewer ? LA('Times: in each viewer’s own time zone') : LA('Times: in the server’s time zone'));
  if (f.tz_pick !== (d.tz_pick !== false)) out.push(f.tz_pick ? LA('Viewers can pick their own time zone') : LA('Viewers can’t pick their own time zone'));
  if (f.lang !== (d.lang || '')) out.push(LA('Language: {old} → {new}', { old: langName(d, d.lang), new: langName(d, f.lang) }));
  if (f.afk !== (d.afk !== false)) out.push(f.afk ? LA('AFK time: recorded, and shown apart from time played') : LA('AFK time: not recorded or shown'));
  if (f.afk_last !== (d.afk_last !== false)) out.push(f.afk_last ? LA('AFK players: at the end of Online now') : LA('AFK players: mixed in with everyone in Online now'));
  if (minPlaytimeDraft(f) !== (d.min_playtime || 0)) out.push(minPlaytimeDraft(f)
    ? LA('Players with under {time} played: left out of the leaderboard and the player search', { time: LAn(minPlaytimeDraft(f), '{n} minute', '{n} minutes') })
    : LA('Players with little playtime: listed like everyone else'));
  if (f.data_note !== (d.data_note !== false)) out.push(f.data_note ? LA('Leaderboard: says where the data starts when a range reaches back before it') : LA('Leaderboard: names the season, as for a new server'));
  if (f.about.trim() !== (d.about || '')) out.push(f.about.trim() ? (d.about ? LA('A new description') : LA('A description')) : LA('No description'));
  if (f.about_short.trim() !== (d.about_short || '')) out.push(f.about_short.trim() ? LA('A new short description') : LA('Short description: the description’s first sentence'));
  if (f.icon !== undefined) out.push(f.icon ? (d.icon ? LA('A new icon') : LA('An icon')) : LA('Remove the icon'));
  out.push(...layoutChanges(d.layout, f.layout));
  out.push(...srvLookChanges());
  out.push(...srvExtensionChanges());
  return out;
}
// A language setting by name: '' English, 'auto' each viewer's own, or one of d.langs ([code, its own name]).
const langName = (d, v) => (!v ? 'English' : v === 'auto' ? LA('Each viewer’s own') : d.langs?.find(([c]) => c === v)?.[1] || v);

// Leaving the tab with a look that wasn't saved: the page goes back to the saved one.
function srvLeave() {
  if (srv.data) applyLook(srv.data.accent, srv.data.tab_style);
}

// Admin → Server and Admin → Extensions: both change the server's settings, from one draft and one Save bar.
async function showServerAdmin(tab = 'server') {
  showView('admin');
  const root = $(tab === 'extensions' ? '#extensions-admin' : '#server-admin');
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  adminTab(tab);
  if (!site.admin || DUMMY) {
    root.replaceChildren(el('div', { class: 'card empty', text: DUMMY ? L('The sample data has no server to change.') : L('This page is only for admins.') }));
    return;
  }
  if (!srv.data) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  const keep = srv.draft && srvChanges().length; // unsaved changes from an earlier visit stay
  [srv.data, srv.seasons] = await Promise.all([api('/api/admin/server'), api('/api/admin/seasons').catch(() => null)]);
  // season times are typed and shown in the server's time zone, which this tab may have opened before learning
  if (srv.seasons?.tz) setTz(srv.seasons.tz);
  if (!keep) {
    srv.draft = srvDraftFrom(srv.data);
    srv.errors = {};
  }
  if (HEX6.test(srv.draft.accent)) srv.custom = srv.draft.accent;
  if (tab === 'extensions') renderExtensionsAdmin(); else renderServerAdmin();
}

async function srvSave() {
  const d = srv.data, f = srv.draft;
  if (srv.busy || !d || !srvChanges().length) return;
  const body = {};
  if (f.name.trim() !== d.name) body.name = f.name.trim();
  if (f.slug.trim().toLowerCase() !== d.slug) body.slug = f.slug.trim().toLowerCase();
  if (f.public !== d.public) body.public = f.public;
  if (f.indexable !== !!d.indexable) body.indexable = f.indexable;
  if (f.password) Object.assign(body, { password: f.password, confirm: f.confirm });
  if (f.tz !== (d.tz || 'UTC')) body.tz = f.tz;
  if (f.tz_viewer !== !!d.tz_viewer) body.tz_viewer = f.tz_viewer;
  if (f.tz_pick !== (d.tz_pick !== false)) body.tz_pick = f.tz_pick;
  if (f.lang !== (d.lang || '')) body.lang = f.lang;
  if (f.data_note !== (d.data_note !== false)) body.data_note = f.data_note;
  if (f.afk !== (d.afk !== false)) body.afk = f.afk;
  if (f.afk_last !== (d.afk_last !== false)) body.afk_last = f.afk_last;
  if (minPlaytimeDraft(f) !== (d.min_playtime || 0)) body.min_playtime = minPlaytimeDraft(f);
  if (f.accent !== d.accent) body.accent = f.accent;
  if (f.tab_style !== d.tab_style) body.tab_style = f.tab_style;
  if (d.known_extensions && f.extensions.join() !== d.extensions.join()) body.extensions = f.extensions;
  for (const o of srvOptChanges()) ((body.extension_options ??= {})[o.extension] ??= {})[o.key] = optDraft(o);
  if (f.about.trim() !== (d.about || '')) body.about = f.about.trim();
  if (f.about_short.trim() !== (d.about_short || '')) body.about_short = f.about_short.trim();
  if (f.icon !== undefined) body.icon = f.icon;
  if (f.banner !== (d.banner || '')) body.banner = f.banner === '1';
  if (f.banner_bg !== (d.banner_bg || '')) body.banner_bg = f.banner_bg;
  if (layoutChanges(d.layout, f.layout).length) body.layout = f.layout;
  srv.busy = true;
  srv.errors = {};
  $('#server-admin').classList.add('adm-busy');
  renderAdminBar();
  try {
    const res = await fetch('/api/admin/server', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const r = await res.json().catch(() => null);
    if (!res.ok) {
      srv.errors = { [r?.field || 'form']: r?.error || LA('The server answered {status}.', { status: res.status }) };
      const where = r?.field === 'extension_options' ? LA('Extensions') : ['accent', 'tab_style', 'banner', 'banner_bg', 'layout'].includes(r?.field) ? LA('Layout & UI') : LA('Server');
      toast(r?.field ? LA('That wasn’t saved. See the note by the field, under {where}.', { where }) : LA('Not saved: {why}', { why: srv.errors.form }), { error: true, ms: 5000 });
      return;
    }
    // what every page shows from here on
    MCS.about = r.about;
    MCS.about_short = r.about_short || '';
    MCS.banner = r.banner || '';
    MCS.banner_bg = r.banner_bg || '';
    MCS.icon = r.icon ? `${BASE}${r.icon}` : null;
    MCS.data_note = r.data_note;
    layoutSaved = fullLayout(r.layout);
    // a new address is a new page; a new name is on every page's title; a new time zone moves every day and hour shown: load it afresh
    if (r.moved) { srv.draft = null; location.href = `${r.moved}#/admin/server`; return; }
    // extensions and their settings change what the page itself draws (a tab, its name): the same
    if (body.name || body.extensions || body.tz || 'tz_viewer' in body || 'tz_pick' in body || 'lang' in body || 'afk' in body || 'afk_last' in body || body.extension_options) { srv.draft = null; location.reload(); return; }
    srv.data = r;
    srv.draft = srvDraftFrom(r);
    toast(LA('Saved'));
  } catch {
    srv.errors = { form: LA('Couldn’t reach the server. Nothing was saved.') };
  } finally {
    srv.busy = false;
    $('#server-admin').classList.remove('adm-busy');
    if (srv.draft) {
      applyLayout(fullLayout(srv.draft.layout));
      renderAbout();
      if (admin.tab === 'server') renderServerAdmin();
      if (admin.tab === 'extensions') renderExtensionsAdmin();
      if (admin.tab === 'layout') renderLayoutAdmin();
    }
    renderAdminBar();
  }
}

/* ---------- Admin → Extensions: which extensions the server has, and each one's settings ---------- */

// The extensions (src/pages/extensions.js), switched on and off with the Save bar like the rest of the server's settings; then,
// for each one the server has (or is about to), a card of its own with its settings, under small headings where
// the extension sorts them. Owners and admins switch them.
function renderExtensionsAdmin(focusKey = document.activeElement?.dataset?.fk) {
  const d = srv.data, f = srv.draft;
  const root = $('#extensions-admin');
  if (!d || !f || !root) return;
  const redraw = (fk) => { renderExtensionsAdmin(fk); renderAdminBar(); };
  const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null)), ...kids);

  const switches = d.known_extensions?.length ? card(LA('Extensions'), LA('features only some servers have, switched on here for this server'),
    el('div', { class: 'adm-extension-list' }, ...d.known_extensions.map((a) => {
      const box = el('input', { type: 'checkbox', 'data-fk': `srv:extension:${a.id}` });
      box.checked = f.extensions.includes(a.id);
      box.addEventListener('change', () => {
        f.extensions = d.known_extensions.map((x) => x.id).filter((id) => (id === a.id ? box.checked : f.extensions.includes(id)));
        redraw(`srv:extension:${a.id}`);
      });
      return el('label', { class: 'srv-extension' }, box, el('span', {},
        el('strong', { text: a.name }),
        el('span', { class: 'site-hint', text: a.about })));
    }))) : card(LA('Extensions'), null, el('div', { class: 'empty', text: LA('Only the server’s owners and admins can switch extensions on or off.') }));

  // one setting: a tick, a line of text, or a pick of a few
  const setting = (o) => {
    const fk = `${o.extension}.${o.key}`;
    if (!o.type) {
      const box = el('input', { type: 'checkbox', 'data-fk': `srv:opt:${fk}` });
      box.checked = !!f.extension_opts[fk];
      box.addEventListener('change', () => { f.extension_opts[fk] = box.checked; redraw(`srv:opt:${fk}`); });
      return el('label', { class: 'srv-extension' }, box, el('span', {}, el('strong', { text: o.name }), o.about ? el('span', { class: 'site-hint', text: o.about }) : null));
    }
    let control;
    if (o.type === 'choice') {
      control = el('div', { class: 'seg', role: 'group', 'aria-label': o.name }, ...o.choices.map(([v, label]) => {
        const b = el('button', { type: 'button', text: label, 'aria-pressed': String(f.extension_opts[fk] === v), 'data-fk': `srv:opt:${fk}:${v}` });
        b.addEventListener('click', () => { f.extension_opts[fk] = v; redraw(`srv:opt:${fk}:${v}`); });
        return b;
      }));
    } else {
      control = el('input', { class: `adm-input srv-input${o.list ? ' adm-extension-list-input' : ''}`, 'data-fk': `srv:opt:${fk}`, maxlength: String(o.max || 60), placeholder: o.placeholder || '', spellcheck: o.list ? 'false' : null });
      control.value = f.extension_opts[fk] ?? '';
      // only the Save bar is drawn again while typing, so the box keeps its place
      control.addEventListener('input', () => { f.extension_opts[fk] = control.value; renderAdminBar(); });
    }
    return el('div', { class: 'site-field srv-field adm-extension-field' },
      el('span', { class: 'site-label', text: o.name }), control, o.about ? el('span', { class: 'site-hint', text: o.about }) : null);
  };

  const extName = (id) => d.known_extensions?.find((a) => a.id === id)?.name || id;
  // one place in a fold: its name (and its extension's, when the list has more than one), what it is, its choices,
  // with what Default is now
  const placeRow = (x, many) => {
    const fk = `${x.extension}.${x.key}`;
    const parent = (d.extension_options || []).find((p) => p.extension === x.extension && p.key === x.under);
    const now = parent ? (f.extension_opts[`${x.extension}.${x.under}`] ?? parent.choices?.[0]?.[0]) : null;
    const nowLabel = parent?.choices?.find(([v]) => v === now)?.[1]?.replace(/\s*\(.*\)$/, '');
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': x.name }, ...x.choices.map(([v, label]) => {
      const b = el('button', { type: 'button', 'aria-pressed': String((f.extension_opts[fk] ?? '') === v), 'data-fk': `srv:opt:${fk}:${v}`,
        text: v === '' && nowLabel ? `${label} (${nowLabel.toLowerCase()})` : label });
      b.addEventListener('click', () => { f.extension_opts[fk] = v; redraw(`srv:opt:${fk}:${v}`); });
      return b;
    }));
    return el('div', { class: 'adm-place' },
      el('div', { class: 'adm-place-name' }, el('strong', { text: x.name }), many ? el('span', { class: 'adm-place-ext', text: extName(x.extension) }) : null,
        x.about ? el('span', { class: 'site-hint', text: x.about }) : null),
      seg);
  };
  // each extension the server has (or is being given) with settings: a card headed by its name
  const byExtension = new Map();
  for (const o of d.extension_options || []) if (f.extensions.includes(o.extension)) (byExtension.get(o.extension) || byExtension.set(o.extension, []).get(o.extension)).push(o);
  const settingCards = [...byExtension].map(([id, list]) => {
    const name = d.known_extensions?.find((a) => a.id === id)?.name || id;
    const sections = [];
    for (const o of list) {
      const sec = o.section || '';
      if (!sections.length || sections.at(-1)[0] !== sec) sections.push([sec, []]);
      sections.at(-1)[1].push(o);
    }
    // a setting's finer ones (`under` it) go in a fold after it, shut until opened (and kept open while it's redrawn).
    // Settings with the same `link` (each extension's Amounts) share theirs: every extension's places in one list,
    // headed by the page they're on, the same list under each (a change in one shows in the other).
    const allOpts = [...byExtension.values()].flat();
    const parentOf = (x) => allOpts.find((p) => p.extension === x.extension && p.key === x.under);
    const kidsOf = (o) => allOpts.filter((x) => x.under && (o.link ? parentOf(x)?.link === o.link : x.extension === o.extension && x.under === o.key));
    const folded = (opts) => opts.filter((o) => !o.under).map((o) => {
      const kids = kidsOf(o);
      if (!kids.length) return setting(o);
      const set = kids.filter((x) => (f.extension_opts[`${x.extension}.${x.key}`] ?? '') !== '').length;
      const key = o.link ? `link:${o.link}` : `${o.extension}.${o.key}`;
      const many = new Set(kids.map((x) => x.extension)).size > 1;
      const pages = [...new Set(kids.map((x) => x.page || ''))].sort((a, b) => PLACE_PAGES.findIndex(([p]) => p === a) - PLACE_PAGES.findIndex(([p]) => p === b));
      const fold = el('details', { class: 'adm-extension-fold' },
        el('summary', {}, LA('Choose for each place'), set ? el('span', { class: 'adm-extension-fold-n', text: ' · ' + LA('{n} set', { n: set }) }) : null),
        el('div', { class: 'adm-place-list' },
          many ? el('span', { class: 'site-hint', text: LA('Every place amounts show, with {names}’s together: a change here shows under each. Default follows that extension’s own Amounts.', { names: [...new Set(kids.map((x) => extName(x.extension)))].join(LA(' and ')) }) }) : null,
          ...pages.map((pg) => {
            const [, title, color] = PLACE_PAGES.find(([p]) => p === pg) || [pg, LA('Elsewhere'), 'var(--ink-2)'];
            return el('div', { class: 'adm-place-page', style: `--c:${color}` }, el('h4', { class: 'adm-place-h', text: title }),
              // (this extension's own first)
              ...kids.filter((x) => (x.page || '') === pg).sort((a, b) => (a.extension !== o.extension) - (b.extension !== o.extension)).map((x) => placeRow(x, many)));
          })));
      fold.open = srvFolds.has(key);
      fold.addEventListener('toggle', () => { if (fold.open) srvFolds.add(key); else srvFolds.delete(key); });
      return el('div', {}, setting(o), fold);
    });
    return card(name, LA('settings'), ...sections.map(([sec, opts]) => el('div', { class: 'adm-extension-sec' },
      sec ? el('h3', { class: 'adm-extension-sec-h', text: sec }) : null,
      el('div', { class: 'adm-extension-opts' }, ...folded(opts)))));
  });
  // an extension switched on here but not saved yet: its settings come once it's saved
  const pending = f.extensions.filter((id) => !d.extensions.includes(id) && EXTENSION_HAS_SETTINGS(id));
  const later = pending.length ? el('div', { class: 'notice', text: LA('Save to set up {names}: its settings show here once it’s on.', { names: pending.map((id) => d.known_extensions.find((a) => a.id === id)?.name || id).join(LA(' and ')) }) }) : null;

  const formErr = srv.errors.extension_options || (admin.tab === 'extensions' && srv.errors.form) ? el('div', { class: 'notice notice-error', role: 'alert', text: srv.errors.extension_options || srv.errors.form }) : null;
  root.replaceChildren(...[formErr, switches, later, ...settingCards].filter(Boolean));
  if (focusKey) root.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}
// The pages places are on (an extension setting's `page`), in the order Admin → Extensions lists them, with their colors.
const PLACE_PAGES = [['rpg', LA('RPG tab'), 'var(--series-3)'], ['combat', LA('Combat page'), 'var(--critical)'], ['player', LA('Player pages'), 'var(--accent-blue)'], ['', LA('Elsewhere'), 'var(--ink-2)']];
// the folds of finer settings open on Admin → Extensions ('extension.key'), so a redraw keeps them open
const srvFolds = new Set();
// whether an extension has settings, before the server has it (only the ones it has are listed with theirs)
const EXTENSION_HAS_SETTINGS = (id) => srv.data?.known_extensions?.find((a) => a.id === id)?.settings === true;

/* ---------- Admin → Server: seasons (src/admin/seasonadmin.js) ---------- */

// A season is a stretch of time, so everything here can be put back: making one, moving a start, removing
// the newest. Each is its own action with its own confirmation, apart from the Save bar below.

// The time typed into a datetime-local box, in the dashboard's time zone -> unix seconds (null if empty).
function inputTs(v) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(v || '');
  return m ? zonedTs(m[1], +m[2], +m[3]) : null;
}
const seasonWhen = (ts) => fmt(ts, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

async function seasonsPost(body) {
  try {
    const res = await fetch('/api/admin/seasons', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const r = await res.json().catch(() => null);
    return res.ok ? { ok: true, data: r } : { ok: false, error: r?.error || LA('The server answered {status}.', { status: res.status }), field: r?.field };
  } catch {
    return { ok: false, error: LA('Couldn’t reach the server. Nothing was changed.') };
  }
}

// Seasons changed: every page of this server reads differently now. Start again from the main page.
function seasonsReload() {
  const to = `${BASE}#/admin/server`;
  if (location.pathname === BASE) { location.hash = '#/admin/server'; location.reload(); } else location.assign(to);
}

// A dialog that asks for the season's name to be typed before its button works. build(d) adds what's
// particular to it and returns the rest of the request; the request is sent with { confirm }.
function seasonDialog({ title, intro, phrase, go, danger, build }) {
  const dialog = el('dialog', { class: 'lv-dialog sea-dialog' });
  const err = el('div', { class: 'lv-gate-error', role: 'alert' });
  const typed = el('input', { class: 'adm-input', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: phrase, 'aria-label': LA('Type {phrase} to confirm', { phrase }) });
  const cancel = el('button', { class: 'btn', type: 'button', text: LA('Cancel') });
  const submit = el('button', { class: `btn ${danger ? 'sea-danger' : 'btn-primary'}`, type: 'submit', text: go });
  submit.disabled = true;
  const matches = () => typed.value.trim().replace(/\s+/g, ' ').toLowerCase() === phrase.toLowerCase();
  typed.addEventListener('input', () => { submit.disabled = !matches(); });
  const form = el('form', { autocomplete: 'off' }, el('h2', { text: title }), ...intro.map((t) => el('p', { text: t })));
  const more = build ? build(form) : () => ({});
  form.append(
    el('label', { class: 'sea-confirm' }, el('span', {}, LA('To confirm, type') + ' ', el('strong', { text: phrase })), typed),
    err, el('div', { class: 'range-actions' }, cancel, submit));
  dialog.append(form);
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!matches() || submit.disabled) return;
    const extra = more();
    if (extra.error) { err.textContent = extra.error; return; }
    submit.disabled = cancel.disabled = true;
    err.textContent = '';
    const r = await seasonsPost({ ...extra, confirm: typed.value });
    if (r.ok) return seasonsReload();
    err.textContent = r.error;
    cancel.disabled = false;
    submit.disabled = !matches();
  });
  document.body.append(dialog);
  dialog.showModal();
}

function newSeasonDialog() {
  const cur = srv.seasons.current, n = cur + 1;
  seasonDialog({
    title: LA('Start Season {n}', { n }),
    intro: [
      LA('The main page becomes Season {n} and starts empty. Season {cur} ends when Season {n} starts, and stays as an archive you can switch to at the bottom of the page.', { n, cur }),
      LA('Nothing is deleted. A season is only a stretch of time: you can move its start later, or remove the season again, here.'),
    ],
    // (typed back to confirm, and checked by the server, so it stays in English)
    phrase: `Season ${n}`,
    go: LA('Start Season {n}', { n }),
    build(form) {
      const pick = (value, label) => {
        const radio = el('input', { type: 'radio', name: 'sea-when', value });
        return [radio, el('label', { class: 'sea-opt' }, radio, el('span', { text: label }))];
      };
      const [nowRadio, nowOpt] = pick('now', LA('It starts now'));
      const [laterRadio, laterOpt] = pick('later', LA('It starts at a set time'));
      nowRadio.checked = true;
      const at = el('input', { class: 'adm-input adm-time', type: 'datetime-local', 'aria-label': LA('When Season {n} starts', { n }), min: localInput(nowSec()) });
      at.value = localInput(currentHourEnd());
      at.disabled = true;
      const note = el('span', { class: 'site-hint', text: LA('Times are in {zone}. Until then the main page says when Season {n} starts, and Season {cur} keeps recording.', { zone: TZ, n, cur }) });
      const later = el('div', { class: 'sea-later', hidden: '' }, at, note);
      const sync = () => { at.disabled = !laterRadio.checked; later.hidden = !laterRadio.checked; };
      nowRadio.addEventListener('change', sync);
      laterRadio.addEventListener('change', sync);
      const copy = el('input', { type: 'checkbox' });
      copy.checked = true;
      let backend = '';
      const where = seasonBackendPick('', (v) => { backend = v; }, 'sea:new:backend');
      form.append(
        el('div', { class: 'sea-opts', role: 'radiogroup', 'aria-label': LA('When it starts') }, nowOpt, laterOpt, later),
        ...(where ? [el('div', { class: 'sea-later' }, where, el('span', { class: 'site-hint', text: LA('A season for one server starts that server afresh. The others carry on in Season {cur}.', { cur }) }))] : []),
        el('label', { class: 'sea-opt sea-copy' }, copy, el('span', {},
          LA('Bring over Season {cur}’s teams, players and sign-in emails', { cur }),
          el('span', { class: 'site-hint', text: LA('Without them Season {n} has no teams, and nobody can chat from the website until players are added in Admin → Players.', { n }) }))));
      return () => {
        const out = { action: 'create', copy: copy.checked, ...(backend && { backend }) };
        if (laterRadio.checked) {
          const ts = inputTs(at.value);
          if (!ts) return { error: LA('Pick when it starts.') };
          out.start = ts;
        }
        return out;
      };
    },
  });
}

function removeSeasonDialog() {
  const cur = srv.seasons.current;
  seasonDialog({
    title: LA('Remove Season {n}', { n: cur }),
    intro: [
      LA('Season {n} stops existing. Everything recorded since it started counts as Season {prev} again, and Season {prev} goes back to being the main page.', { n: cur, prev: cur - 1 }),
      LA('Nothing is deleted, and Season {n}’s teams and players are kept in case you make it again.', { n: cur }),
    ],
    phrase: `Season ${cur}`,
    go: LA('Remove Season {n}', { n: cur }),
    danger: true,
    build: () => () => ({ action: 'remove' }),
  });
}

// On a network, which of its servers a season is for: all of them (the usual), or one, whose own data then starts
// afresh while the others carry on in the season before. null on a single server.
function seasonBackendPick(value, onChange, fk) {
  if (BK.list.length < 2) return null;
  const sel = el('select', { class: 'adm-input', 'data-fk': fk, 'aria-label': LA('Which servers it applies to') },
    el('option', { value: '', text: LA('Every server') }),
    ...BK.list.filter((b) => b.id).map((b) => el('option', { value: b.id, text: LA('{name} only', { name: b.name }) })));
  sel.value = value || '';
  sel.addEventListener('change', () => onChange(sel.value));
  return el('label', { class: 'sea-field' }, el('span', { class: 'site-label', text: LA('Applies to') }), sel);
}

// The Seasons card of Admin → Server. card: the tab's own card maker; redraw: draws the tab again.
function renderSeasons(card, redraw) {
  const { current, seasons, now } = srv.seasons;
  const rows = [...seasons].reverse().map((s) => {
    const n = s.n;
    const tag = n === current
      ? (s.started ? [LA('Current'), 'on'] : [LA('Starts {when}', { when: seasonWhen(s.start) }), 'wait'])
      : (s.ended ? [LA('Archive'), ''] : [LA('Still recording until Season {n} starts', { n: n + 1 }), 'wait']);
    const head = el('div', { class: 'sea-head' }, el('strong', { text: L('Season {n}', { n }) }), el('span', { class: `sea-tag ${tag[1]}`, text: tag[0] }));
    const ends = s.end == null ? LA('No end yet: it runs until a new season starts.')
      : s.ended ? LA('Ended {when}, when Season {n} started.', { when: seasonWhen(s.end), n: n + 1 })
        : LA('Ends {when}, when Season {n} starts.', { when: seasonWhen(s.end), n: n + 1 });
    if (n === 1) {
      return el('div', { class: 'sea-row' }, head,
        el('span', { class: 'site-hint', text: `${LA('Starts at the first thing recorded.')} ${ends}` }));
    }
    const saved = { start: s.start ? localInput(s.start) : '', opens: s.opens ? localInput(s.opens) : '', backend: s.backend || '' };
    const edit = srv.seasonEdits[n] || (srv.seasonEdits[n] = { ...saved });
    const box = (key, label) => {
      const input = el('input', { class: 'adm-input adm-time', type: 'datetime-local', 'aria-label': `${L('Season {n}', { n })}: ${label}`, 'data-fk': `sea:${n}:${key}` });
      input.value = edit[key];
      input.addEventListener('input', () => { edit[key] = input.value; save.disabled = !changed(); });
      return el('label', { class: 'sea-field' }, el('span', { class: 'site-label', text: label }), input);
    };
    const changed = () => edit.start !== saved.start || edit.opens !== saved.opens || edit.backend !== saved.backend;
    // on a network: the season can be for one of its servers only (src/stats/seasons.js); the others carry on in the one before
    const where = seasonBackendPick(edit.backend, (v) => { edit.backend = v; save.disabled = !changed(); }, `sea:${n}:backend`);
    const save = el('button', { type: 'button', class: 'btn', text: LA('Save'), 'data-fk': `sea:${n}:save` });
    save.disabled = !changed();
    save.addEventListener('click', async () => {
      const start = inputTs(edit.start), opens = inputTs(edit.opens);
      if (!start) { srv.seasonErrors[n] = LA('Pick when it starts.'); return redraw(`sea:${n}:start`); }
      // moving a start across time that's already been recorded changes which season that time counts for
      if (start !== s.start && Math.min(start, s.start ?? start) <= now) {
        const [a, b] = start < s.start ? [n, n - 1] : [n - 1, n];
        if (!confirm(LA('Move the start of Season {n} to {when}?', { n, when: seasonWhen(start) }) + '\n\n' + LA('What was recorded between the old and new start will count as Season {a} instead of Season {b}. Nothing is deleted, and you can move it back.', { a, b }))) return;
      }
      save.disabled = true;
      const r = await seasonsPost({ action: 'update', n, start, ...(opens && { opens }), ...(BK.list.length > 1 && { backend: edit.backend }) });
      if (!r.ok) { srv.seasonErrors[n] = r.error; return redraw(`sea:${n}:${r.field === 'opens' ? 'opens' : 'start'}`); }
      seasonsReload();
    });
    const err = srv.seasonErrors[n] ? el('span', { class: 'site-err', role: 'alert', text: srv.seasonErrors[n] }) : null;
    delete srv.seasonErrors[n];
    return el('div', { class: 'sea-row' }, head,
      el('div', { class: 'sea-fields' }, box('start', LA('Starts')), box('opens', LA('Officially opens (optional)')), where, save),
      err,
      el('span', { class: 'site-hint', text: `${ends} ${LA('A start on the hour is tidiest. Set “officially opens” only if recording starts before the season does: charts then mark the opening, and what’s recorded before it still counts.')}` }));
  });
  const add = el('button', { type: 'button', class: 'btn', text: LA('Start Season {n}…', { n: current + 1 }), 'data-fk': 'sea:new' });
  add.addEventListener('click', newSeasonDialog);
  const waiting = !seasons.at(-1).started;
  add.disabled = waiting || current >= 99;
  const remove = current > 1 ? el('button', { type: 'button', class: 'btn sea-remove', text: LA('Remove Season {n}…', { n: current }), 'data-fk': 'sea:remove' }) : null;
  remove?.addEventListener('click', removeSeasonDialog);
  return card(LA('Seasons'), LA('each season is a stretch of time; times are in {zone}', { zone: TZ }),
    el('div', { class: 'sea-list' }, ...rows),
    el('div', { class: 'sea-actions' }, add, remove),
    el('span', { class: 'site-hint', text: waiting
      ? LA('Season {n} hasn’t started yet, so another can’t be made. Change when it starts above, or remove it.', { n: current })
      : LA('A new season gives the main page a fresh start and keeps this one as an archive. Nothing recorded is ever deleted by changing seasons.') }));
}

function renderServerAdmin(focusKey) {
  const d = srv.data, f = srv.draft;
  if (!d || !f) return;
  const root = $('#server-admin');
  const owner = d.can.owner;
  const redraw = (fk) => renderServerAdmin(fk);

  const error = (key) => (srv.errors[key] ? el('span', { class: 'site-err', role: 'alert', text: srv.errors[key] }) : null);
  const field = (label, control, hint, key) => el('div', { class: 'site-field srv-field' },
    el('span', { class: 'site-label', text: label }), control, key ? error(key) : null, hint ? el('span', { class: 'site-hint', text: hint }) : null);
  // a text box that keeps the draft up to date as it's typed in (only the Save bar is drawn again, so it keeps its place)
  const text = (key, attrs) => {
    const box = el('input', { class: 'adm-input srv-input', 'data-fk': `srv:${key}`, ...attrs });
    box.value = f[key];
    box.addEventListener('input', () => { f[key] = box.value; renderAdminBar(); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') srvSave(); });
    return box;
  };
  const ownerOnly = owner ? null : LA('Only the server’s owners and admins can change this.');
  const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null),
    el('div', { class: 'srv-fields' }, ...kids));

  /* ---- the time zone: a region, then a place in it ---- */
  const mine = browserTz();
  const regions = tzRegions(f.tz, ...(mine ? [mine] : []));
  const select = (key, label, options, value, pick) => {
    const box = el('select', { class: 'adm-input srv-tz-select', 'aria-label': label, 'data-fk': key },
      ...options.map(([v, text]) => el('option', { value: v, text })));
    box.value = value;
    box.addEventListener('change', () => pick(box.value));
    return box;
  };
  const region = tzRegion(f.tz);
  const regionBox = select('srv:tz-region', LA('Region'), Object.keys(regions).map((r) => [r, r]), region, (r) => {
    // a new region starts at this browser's own place when it's in there, else its first
    f.tz = mine && tzRegion(mine) === r ? mine : regions[r][0];
    redraw('srv:tz-place');
  });
  const placeBox = region === 'UTC' ? null : select('srv:tz-place', LA('Place'), regions[region].map((z) => [z, tzLabel(z.slice(region.length + 1))]), f.tz, (z) => {
    f.tz = z;
    redraw('srv:tz-place');
  });
  const there = tzNow(f.tz);
  const useMine = mine && mine !== f.tz ? el('button', { type: 'button', class: 'btn btn-quiet', text: LA('Use mine ({zone})', { zone: tzLabel(mine) }), 'data-fk': 'srv:tz-mine' }) : null;
  useMine?.addEventListener('click', () => { f.tz = mine; redraw('srv:tz-place'); });
  const tzField = field(LA('Time zone'), el('div', { class: 'srv-row srv-tz' }, regionBox, placeBox, useMine),
    [there ? LA('It’s {time} there now ({offset}).', there) : '', LA('Times and days on every page are shown in it. Changing it loses nothing.'),
      there?.odd ? LA('This zone isn’t a whole number of hours from UTC, so hours and days on the charts sit up to 45 minutes off.') : ''].filter(Boolean).join(' '), 'tz');

  // whether each viewer sees times in their own zone, and whether they may pick one in the footer
  const check = (key, label, off = false) => {
    const box = el('input', { type: 'checkbox', 'data-fk': `srv:${key}`, disabled: off ? '' : null });
    box.checked = f[key];
    box.addEventListener('change', () => { f[key] = box.checked; redraw(`srv:${key}`); });
    return el('label', { class: `srv-check${off ? ' srv-check-off' : ''}` }, box, el('span', { text: label }));
  };
  const tzViewerField = field(LA('Viewers’ time'), check('tz_viewer', LA('Show times in each viewer’s own time zone')),
    LA('Each visitor sees times and days in the zone their browser is set to, instead of the one above.'), 'tz_viewer');
  const tzPickField = field(LA('Choosing a zone'), check('tz_pick', LA('Let viewers pick their own time zone')),
    LA('The footer then has a Time zone menu: the server’s zone, their own (found from their browser) or any place. Their pick is kept in their browser.'), 'tz_pick');

  /* ---- the language its pages are in (src/pages/lang.js) ---- */
  const langBox = select('srv:lang', LA('Language'), [['', 'English'], ...(d.langs || []), ['auto', LA('Each viewer’s own language')]], f.lang, (v) => {
    f.lang = v;
    redraw('srv:lang');
  });
  const langField = field(LA('Language'), langBox,
    LA('What visitors read the pages in, the admin pages included, with dates and numbers written their way, unless they pick their own with the language menu at the bottom of the page. “Each viewer’s own” follows their browser, and English when it’s none of these. Liveview stays in English; chat and death messages are as the game sends them.'), 'lang');

  /* ---- AFK time (src/stats/afk.js) ---- */
  // what the server's mod last said makes a player AFK (seconds without input); none from a mod that doesn't report it
  const afkAfter = d.afk_after ?? state.status?.afk?.after;
  const afkField = field(LA('AFK time'), el('div', { class: 'srv-checks' }, check('afk', LA('Tell AFK time apart from time played')),
    check('afk_last', LA('Move AFK players to the end of Online now'), !f.afk)),
    [LA('Players with no mouse or keyboard input are marked AFK, and that time is shown apart from their active playtime. Off, nothing is recorded as AFK; earlier AFK time returns when it’s back on.'),
      afkAfter ? LA('A player is AFK after {time} without input (afk_after_minutes in the mod’s config).', { time: LAn(Math.round(afkAfter / 60), '{n} minute', '{n} minutes') })
        : LA('Needs mod 2.17.0 or newer, with afk_detection=true in its config.')].join(' '), 'afk');

  /* ---- players with little playtime, left out of the lists of players (src/stats/hidden.js) ---- */
  const minBox = el('input', { type: 'checkbox', 'data-fk': 'srv:min_on' });
  minBox.checked = f.min_on;
  minBox.addEventListener('change', () => { f.min_on = minBox.checked; redraw('srv:min_on'); });
  const minMins = el('input', { type: 'number', class: 'adm-input srv-input srv-minutes', min: '1', max: '600', step: '1', inputmode: 'numeric',
    'aria-label': LA('Minutes'), 'data-fk': 'srv:min_mins', disabled: f.min_on ? null : '' });
  minMins.value = f.min_mins;
  minMins.addEventListener('input', () => { f.min_mins = minMins.value; renderAdminBar(); });
  const minField = field(LA('Little playtime'),
    el('div', { class: 'srv-row srv-min-row' },
      el('label', { class: 'srv-check' }, minBox, el('span', { text: LA('Hide players who have played less than') })),
      minMins, el('span', { text: LA('minutes') })),
    LA('Someone who joined once for a minute is left out of the leaderboard, the player search and the count of players seen. They’re only hidden: their time still counts in the charts, they show while they’re online, and they come back once they’ve played long enough or this is turned off.'), 'min_playtime');

  /* ---- name and address ---- */
  const slugBox = text('slug', { type: 'text', maxlength: '32', spellcheck: 'false', autocapitalize: 'none', autocomplete: 'off', 'aria-label': LA('Address'),
    disabled: owner && !d.slug_locked ? null : '' });
  slugBox.className = 'wiz-url-input srv-url-input';
  // the icon: what's saved, or what was picked and isn't saved yet
  const iconNow = f.icon !== undefined ? f.icon || null : d.icon ? `${BASE}${d.icon}` : null;
  const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: '', 'aria-hidden': 'true' });
  const takeIcon = async (picked) => {
    try {
      f.icon = await makeIcon(picked);
      delete srv.errors.icon;
    } catch (err) {
      srv.errors.icon = err.message;
    }
    redraw('srv:icon');
  };
  file.addEventListener('change', () => { if (file.files[0]) takeIcon(file.files[0]); });
  const slot = el('div', { class: `srv-icon-slot${iconNow ? '' : ' empty'}` },
    iconNow ? el('img', { src: iconNow, alt: LA('The server’s icon'), width: '64', height: '64' }) : el('span', { class: 'srv-icon-none', 'aria-hidden': 'true' }));
  slot.addEventListener('dragover', (e) => { e.preventDefault(); slot.classList.add('drop'); });
  slot.addEventListener('dragleave', () => slot.classList.remove('drop'));
  slot.addEventListener('drop', (e) => { e.preventDefault(); slot.classList.remove('drop'); const got = e.dataTransfer?.files?.[0]; if (got) takeIcon(got); });
  const upload = el('button', { type: 'button', class: 'btn', text: iconNow ? LA('Upload another…') : LA('Upload an image…'), 'data-fk': 'srv:icon' });
  upload.addEventListener('click', () => file.click());
  const unicon = iconNow ? el('button', { type: 'button', class: 'btn btn-quiet', text: LA('Remove'), 'data-fk': 'srv:icon-remove' }) : null;
  unicon?.addEventListener('click', () => { f.icon = d.icon ? '' : undefined; redraw('srv:icon'); });
  const iconField = field(LA('Icon'), el('div', { class: 'srv-icon' }, slot, el('div', { class: 'srv-icon-actions' }, upload, unicon, file)),
    LA('Square works best; anything else is cropped to the middle. The game’s 64×64 server-icon.png stays sharp. Also the icon in the browser tab.'), 'icon');
  const aboutBox = el('textarea', { class: 'adm-input srv-input srv-about', rows: '3', maxlength: '280', placeholder: LA('What the server is, who plays, when it’s on…'), 'aria-label': LA('Description'), 'data-fk': 'srv:about' });
  aboutBox.value = f.about;
  const aboutCount = el('span', { class: 'srv-count', text: `${f.about.length} / 280` });
  // the one phones show; empty, its placeholder is what they show instead
  const shortBox = text('about_short', { type: 'text', maxlength: String(MAX_ABOUT_SHORT), autocomplete: 'off', placeholder: shortAbout(f.about), 'aria-label': LA('Short description') });
  const shortCount = el('span', { class: 'srv-count', text: `${f.about_short.length} / ${MAX_ABOUT_SHORT}` });
  shortBox.addEventListener('input', () => { shortCount.textContent = `${shortBox.value.length} / ${MAX_ABOUT_SHORT}`; });
  aboutBox.addEventListener('input', () => {
    f.about = aboutBox.value;
    aboutCount.textContent = `${f.about.length} / 280`;
    shortBox.placeholder = shortAbout(f.about);
    renderAdminBar();
  });
  const details = card(LA('Server'), null,
    field(LA('Name'), text('name', { type: 'text', maxlength: '60', autocomplete: 'off', 'aria-label': LA('Name') }), LA('Shown at the top of its pages and in emails.'), 'name'),
    iconField,
    field(LA('Description'), el('div', { class: 'srv-about-wrap' }, aboutBox, aboutCount), LA('Shown under the name at the top of the Activity page (whether that header shows is on Layout & UI). Plain text; a line break starts a new line.'), 'about'),
    field(LA('Short description'), el('div', { class: 'srv-about-wrap' }, shortBox, shortCount), LA('Shown instead on phones, beside the icon. Leave it empty to use the description’s first sentence.'), 'about_short'),
    tzField, tzViewerField, tzPickField, langField, afkField, minField,
    field(LA('Address'), el('div', { class: 'wiz-url srv-url' }, el('span', { class: 'wiz-url-host', text: `${location.host}/` }), slugBox),
      d.slug_locked || ownerOnly || LA('3 to 32 lowercase letters, digits and dashes. Changing it moves the server: old links stop working, and everyone joins again at the new address.'), 'slug'));

  /* ---- who can see it, and the join password ---- */
  const vis = (pub, title, about) => {
    const radio = el('input', { type: 'radio', name: 'srv-vis', class: 'wiz-vis-radio', 'data-fk': `srv:vis:${pub}`, disabled: owner ? null : '' });
    radio.checked = f.public === pub;
    // a private server can't be in search results, so making it private turns that off too (src/admin/serveradmin.js)
    radio.addEventListener('change', () => { f.public = pub; if (!pub) f.indexable = false; redraw(`srv:vis:${pub}`); });
    return el('label', { class: 'wiz-vis-opt' }, radio, el('span', { class: 'wiz-vis-title', text: title }), el('span', { class: 'wiz-vis-text', text: about }));
  };
  const pass = (key, label) => text(key, { type: 'password', autocomplete: 'new-password', maxlength: '200', placeholder: label, 'aria-label': label, disabled: owner ? null : '' });
  const access = card(LA('Who can see it'), null,
    field(LA('Stats'), el('div', { class: 'wiz-vis srv-vis', role: 'radiogroup', 'aria-label': LA('Who can see the stats') },
      vis(false, LA('Private'), LA('Players get in with a join link, or with the server’s name and its join password.')),
      vis(true, LA('Public'), LA('Anyone with the address can look. No password needed.'))), ownerOnly, 'public'),
    field(d.has_password ? LA('New join password') : LA('Join password'), el('div', { class: 'srv-row' }, pass('password', LA('New password')), pass('confirm', LA('The same again'))),
      ownerOnly || (d.has_password
        ? LA('Leave empty to keep the one it has. 8 characters or more. A new one makes everyone who joined with the old one join again.')
        : LA('This server has none yet. 8 characters or more; it needs one before it can be made private.')), srv.errors.confirm ? 'confirm' : 'password'),
    searchField(f, owner, ownerOnly, field, redraw),
    joinLinkField(d, field));

  const seasonsCard = srv.seasons ? renderSeasons(card, redraw) : null;
  // whether this server's stats began with it (a new server) or partway through its life: the leaderboard then
  // names the season, or says where the data starts when a range reaches back before it
  const noteBox = el('input', { type: 'checkbox', 'data-fk': 'srv:data_note' });
  noteBox.checked = f.data_note;
  noteBox.addEventListener('change', () => { f.data_note = noteBox.checked; redraw('srv:data_note'); });
  const noteField = field(LA('Before the data'), el('label', { class: 'srv-check' }, noteBox, el('span', { text: LA('Say “Data starts …” when a leaderboard range reaches back before mcstats started recording') })),
    LA('For a server that was running before it was linked. Off, the leaderboard names the season instead, as for a server whose stats began with it.'), 'data_note');
  (seasonsCard?.querySelector('.srv-fields') || details.querySelector('.srv-fields')).append(noteField);
  const formErr = srv.errors.form ? el('div', { class: 'notice notice-error', role: 'alert', text: srv.errors.form }) : null;
  const builder = d.config_template ? configBuilder(d, card) : null;
  root.replaceChildren(...(formErr ? [formErr] : []), details, access, ...(seasonsCard ? [seasonsCard] : []), ...(builder ? [builder] : []));
  if (focusKey) root.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
  renderAdminBar();
}

// Admin → Server → Config file builder: the mod's config file (config_template, from src/admin/serveradmin.js) as a form,
// written out as text to copy or download. It's only a help for making the file: nothing is saved or sent anywhere, and
// it's apart from the page's own settings (never an unsaved change). Each `key=value` line of the template is a field:
// true/false a checkbox, auto_restart a menu, a number a number box, anything else a text box; the comments above
// each group of lines say what they're for, as they do in the file. Its values stay while the page is open.
const cfgBuild = { open: false, edition: 'fabric', values: {} };
function configBuilder(d, card) {
  const tpl = d.config_template;
  const btn = (text, run) => { const b = el('button', { type: 'button', class: 'btn', text }); b.addEventListener('click', run); return b; };
  const out = el('pre', { class: 'net-config cfg-out' });
  const write = () => tpl.replace(/^([a-z_]+)=(.*)$/gm, (line, k, v) => (k in cfgBuild.values ? `${k}=${cfgBuild.values[k]}` : line));
  const refresh = () => { out.textContent = write(); };
  const file = () => d.config_files?.[cfgBuild.edition] || 'config/mcstats-chat.properties';
  const toggle = btn(cfgBuild.open ? LA('Close') : LA('Build a config file'), () => { cfgBuild.open = !cfgBuild.open; renderServerAdmin(); });
  const kids = [
    el('p', { class: 'muted adm-note', text: LA('This only writes the text of the mod’s config file for you to copy or download. It changes nothing: not your Minecraft server, not this site. To use it, put the file on the server as {file}, in place of the one there; the mod picks it up within a few seconds.', { file: file() }) }),
    el('div', { class: 'dsc-actions' }, toggle),
  ];
  if (cfgBuild.open) {
    const edition = el('select', { class: 'adm-input', 'aria-label': LA('Edition') }, ...[['fabric', 'Fabric'], ['paper', 'Paper'], ['forge', 'Forge']].map(([v, text]) => el('option', { value: v, text })));
    edition.value = cfgBuild.edition;
    edition.addEventListener('change', () => { cfgBuild.edition = edition.value; renderServerAdmin(); });
    const groups = [];
    for (const block of tpl.split(/\n\s*\n/)) {
      const lines = block.split('\n');
      const keys = lines.map((l) => /^([a-z_]+)=(.*)$/.exec(l)).filter(Boolean);
      if (!keys.length) continue;
      const about = lines.filter((l) => l.startsWith('#')).map((l) => l.replace(/^#\s?/, '')).join(' ');
      const fields = keys.map(([, k, v0]) => {
        const v = k in cfgBuild.values ? cfgBuild.values[k] : v0;
        const set = (x) => { if (x === v0) delete cfgBuild.values[k]; else cfgBuild.values[k] = x; refresh(); };
        let input;
        if (v0 === 'true' || v0 === 'false') {
          input = el('input', { type: 'checkbox' });
          input.checked = v === 'true';
          input.addEventListener('change', () => set(String(input.checked)));
          return el('label', { class: 'srv-check cfg-field' }, input, el('code', { text: k }));
        }
        if (k === 'auto_restart') {
          input = el('select', { class: 'adm-input' }, ...['off', 'when_empty'].map((x) => el('option', { value: x, text: x })));
          input.addEventListener('change', () => set(input.value));
        } else {
          input = el('input', { class: 'adm-input', type: /^\d+$/.test(v0) ? 'number' : 'text', spellcheck: 'false', autocomplete: 'off',
            ...(k === 'token' && { placeholder: LA('mcs_… (leave blank to paste it in yourself)') }) });
          input.addEventListener('input', () => set(input.value.trim()));
        }
        input.value = v;
        input.setAttribute('aria-label', k);
        return el('label', { class: 'cfg-field' }, el('code', { text: k }), input);
      });
      groups.push(el('div', { class: 'cfg-group' }, ...fields, el('p', { class: 'muted adm-note', text: about })));
    }
    refresh();
    const copy = btn(LA('Copy'), () => navigator.clipboard?.writeText(write()).then(() => toast(LA('Copied.'))));
    const download = btn(LA('Download'), () => {
      const a = el('a', { href: URL.createObjectURL(new Blob([write()], { type: 'text/plain' })), download: 'mcstats-chat.properties' });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    const reset = btn(LA('Start over'), () => { cfgBuild.values = {}; renderServerAdmin(); });
    kids.push(el('label', { class: 'cfg-field' }, el('span', { text: LA('Edition') }), edition), ...groups,
      el('h3', { class: 'cfg-head', text: LA('The file') }), out, el('div', { class: 'dsc-actions' }, copy, download, reset));
  }
  return card(LA('Config file builder'), LA('a help for writing the mod’s config file; it changes nothing'), ...kids);
}

// Admin → Server → Who can see it: whether search engines may list a public server's pages (src/site/seo.js). Off unless
// the owner turns it on, and only while the server is public; turning it on asks first, since it can't quickly be undone.
const SEARCH_WARNING = LA('Show this server in search engines?') + '\n\n'
  + LA('Google, Bing and other search engines will be allowed to crawl its pages and list them in search results. Anyone could then find it by searching for its name or its players, without being given the address. What they’d see is what anyone with the address already can: its name and description, the players’ names, playtimes, deaths and advancements, and the chat if it’s shown.') + '\n\n'
  + LA('You can turn this off again, but search engines can take days or weeks to drop pages they’ve listed.');
function searchField(f, owner, ownerOnly, field, redraw) {
  const box = el('input', { type: 'checkbox', 'data-fk': 'srv:indexable', disabled: owner && f.public ? null : '' });
  box.checked = f.public && f.indexable;
  box.addEventListener('change', () => {
    if (box.checked && !confirm(SEARCH_WARNING)) { box.checked = false; return; }
    f.indexable = box.checked;
    redraw('srv:indexable');
  });
  const label = el('label', { class: `srv-check${f.public ? '' : ' srv-check-off'}` }, box, el('span', { text: LA('Make it findable in search engines like Google') }));
  return field(LA('Search engines'), label, ownerOnly || (f.public
    ? (f.indexable
      ? LA('Search engines may list its pages. New pages can take a few days to show up in results.')
      : LA('Off: search engines are asked not to list its pages, even though it’s public.'))
    : LA('Only a public server can be shown in search engines. Make it Public above to turn this on.')), 'indexable');
}

// Admin → Server → Who can see it: the join link, one address that lets players in without typing the server's
// name and password (src/accounts/joinlink.js). Made, replaced and turned off at once, apart from the Save bar: none of
// it waits on the other fields. Any admin can.
async function joinLinkSet(action) {
  try {
    const res = await fetch('/api/admin/server', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ join_link: action }),
    });
    const r = await res.json().catch(() => null);
    if (!res.ok) throw new Error(r?.error || LA('The server answered {status}.', { status: res.status }));
    // only the link: whatever else is being edited on this page stays as it is
    srv.data.join_link = r.join_link;
    return true;
  } catch (err) {
    toast(LA('The join link wasn’t changed: {why}', { why: err.message }), { error: true, ms: 5000 });
    return false;
  } finally {
    if (admin.tab === 'server') renderServerAdmin('srv:link');
  }
}

// Replacing or turning off the link stops it working for whoever still has it, so both ask first.
function joinLinkDialog({ title, lines, go, action, done }) {
  const dialog = el('dialog', { class: 'lv-dialog sea-dialog' });
  const cancel = el('button', { class: 'btn', type: 'button', text: LA('Cancel') });
  const submit = el('button', { class: 'btn btn-primary', type: 'submit', text: go });
  const form = el('form', {}, el('h2', { text: title }), ...lines.map((text) => el('p', { text })), el('div', { class: 'range-actions' }, cancel, submit));
  dialog.append(form);
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submit.disabled = cancel.disabled = true;
    const ok = await joinLinkSet(action);
    dialog.close();
    if (ok) toast(done);
  });
  document.body.append(dialog);
  dialog.showModal();
}

function joinLinkField(d, field) {
  if (d.public) {
    return field(LA('Join link'), el('span', { class: 'site-hint', text: LA('Not needed while the server is public: its address is all anyone needs.') }));
  }
  if (!d.join_link) {
    const make = el('button', { type: 'button', class: 'btn', text: LA('Create a join link'), 'data-fk': 'srv:link' });
    make.addEventListener('click', async () => {
      make.disabled = true;
      if (await joinLinkSet('new')) toast(LA('Join link created'));
    });
    return field(LA('Join link'), el('div', { class: 'srv-row' }, make),
      LA('One link to send players: opening it lets them straight in, with no server name or password to type.'));
  }
  const link = `${location.origin}${d.join_link}`;
  const box = el('input', { class: 'adm-input srv-input srv-link', type: 'text', readonly: '', 'aria-label': LA('Join link'), 'data-fk': 'srv:link' });
  box.value = link;
  box.addEventListener('focus', () => box.select());
  const copy = el('button', { type: 'button', class: 'btn', text: LA('Copy') });
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast(LA('Join link copied'));
    } catch {
      box.focus();
      toast(LA('Couldn’t copy. Select the link and copy it.'), { error: true });
    }
  });
  const renew = el('button', { type: 'button', class: 'btn', text: LA('New link…') });
  renew.addEventListener('click', () => joinLinkDialog({
    title: LA('Make a new join link'), go: LA('Make a new link'), action: 'new', done: LA('New join link made. The old one no longer works.'),
    lines: [LA('The link you have now stops working at once, for everyone you sent it to. Send players the new one.'),
      LA('People who already got in stay in. To make everyone join again, an owner or admin changes the join password.')],
  }));
  const off = el('button', { type: 'button', class: 'btn btn-quiet', text: LA('Turn off…') });
  off.addEventListener('click', () => joinLinkDialog({
    title: LA('Turn off the join link'), go: LA('Turn off'), action: 'off', done: LA('Join link turned off'),
    lines: [LA('The link stops working at once. Players then need the server’s name and join password, until you create a link again.'),
      LA('People who already got in stay in. To make everyone join again, an owner or admin changes the join password.')],
  }));
  return field(LA('Join link'), el('div', { class: 'srv-row srv-link-row' }, box, copy, renew, off),
    LA('Opening it lets anyone straight in to see the stats, with nothing to type, so send it only to players. If it gets out, make a new link.'));
}

// A picked image as the server's icon: a 128-pixel square PNG (data: URL), cropped to its middle. Pixel art
// that fits 128 a whole number of times (the game's 64×64 server-icon.png) is scaled up without blurring.
async function makeIcon(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error(LA('Pick an image: a PNG, JPG, WebP or GIF.'));
  if (file.size > 10 * 1024 * 1024) throw new Error(LA('That image is too large to use (at most 10 MB).'));
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error(LA('That image couldn’t be read. Try a PNG or JPG.')); }
  const side = Math.min(bmp.width, bmp.height);
  const draw = (size) => {
    const c = el('canvas', { width: String(size), height: String(size) });
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = !(side <= size && size % side === 0);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
    return c.toDataURL('image/png');
  };
  let url = draw(128);
  if (url.length > 87_000) url = draw(64); // past 64 KB as a PNG: a busy photo
  if (url.length > 87_000) throw new Error(LA('That image is too detailed to use as an icon. Try a simpler one.'));
  return url;
}

/* ---------- Admin → Layout: how each page is arranged (src/pages/layout.js) ---------- */

// The page as a plan: its sections as blocks in the page's own 6-column grid, in its order and widths, each with a
// small drawing of what it shows. Blocks are dragged to move them (or moved with the arrow buttons), sized with ⅓ ½ ⅔
// Full, switched off into the tray under the plan, and their headings renamed. It's kept in Server's draft (srv), so
// it's saved with the Save bar, and it's tried on the real pages as it's changed: a strip on each page says so.

const LAYOUT_W_NAMES = { narrow: LA('a third'), half: LA('half'), wide: LA('two thirds'), full: LA('full width') };

// What would change, one line per page: [] when nothing does.
function layoutChanges(baseRaw, draftRaw) {
  const base = fullLayout(baseRaw), draft = fullLayout(draftRaw);
  const out = [];
  for (const [page, info] of Object.entries(LAYOUT_PAGES)) {
    const nameOf = (id) => info.sections.find(([x]) => x === id)?.[1] || id;
    const a = base[page], b = draft[page];
    const what = [];
    const order = (list) => list.filter((s) => !s.hide).map((s) => s.id).join(' ');
    if (order(a) !== order(b) && a.map((s) => s.id).join() !== b.map((s) => s.id).join()) what.push(LA('new order'));
    for (const s of b) {
      const was = a.find((x) => x.id === s.id);
      if (!!was.hide !== !!s.hide) what.push(s.hide ? LA('{name} off', { name: nameOf(s.id) }) : LA('{name} on', { name: nameOf(s.id) }));
      if (!s.hide && was.w !== s.w) what.push(`${nameOf(s.id)} ${LAYOUT_W_NAMES[s.w]}`);
      if ((was.title || '') !== (s.title || '')) what.push(s.title ? LA('{name} called “{title}”', { name: nameOf(s.id), title: s.title }) : LA('{name} renamed back', { name: nameOf(s.id) }));
      for (const tg of info.toggles?.[s.id] || []) if (toggleOn(page, was, tg) !== toggleOn(page, s, tg)) what.push(toggleOn(page, s, tg) ? LA('{name}: {what} shown', { name: nameOf(s.id), what: tg[3] || tg[1].toLowerCase() }) : LA('{name}: {what} left out', { name: nameOf(s.id), what: tg[3] || tg[1].toLowerCase() }));
      const views = viewsOf(page, s.id);
      if (views && viewOf(page, was) !== viewOf(page, s)) what.push(LA('{name}: {what}', { name: nameOf(s.id), what: views.list.find(([k]) => k === viewOf(page, s))[1].toLowerCase() }));
      if (adminOnlyOf(page, was) !== adminOnlyOf(page, s)) what.push(adminOnlyOf(page, s) ? LA('{name} admin only', { name: nameOf(s.id) }) : LA('{name} for everyone', { name: nameOf(s.id) }));
      if ((was.c || '') !== (s.c || '')) what.push(s.c ? LA('{name} in {color}', { name: nameOf(s.id), color: accentOf(s.c)[1].toLowerCase() }) : LA('{name} in its own colors', { name: nameOf(s.id) }));
    }
    if (info.tiles) {
      const ta = base.tiles[page], tb = draft.tiles[page];
      if (ta.map((t) => t.id).join() !== tb.map((t) => t.id).join()) what.push(LA('tiles in a new order'));
      for (const t of tb) {
        if (!!ta.find((x) => x.id === t.id).hide !== !!t.hide) what.push(t.hide ? LA('{name} tile off', { name: info.tiles.find(([x]) => x === t.id)[1] }) : LA('{name} tile on', { name: info.tiles.find(([x]) => x === t.id)[1] }));
      }
    }
    if (what.length) out.push(LA('{page} page layout: {what}', { page: info.name, what: [...new Set(what)].join(', ') }));
  }
  if ((base.tabs || []).join() !== (draft.tabs || []).join()) out.push(LA('The top bar’s tabs in a new order'));
  if ((base.pins || []).join() !== (draft.pins || []).join()) out.push(LA('Pinned admin pages'));
  return out;
}

// On the dashboard's own pages, while a layout is being tried and isn't saved.
function renderLayoutNote(view) {
  const note = $('#layout-note');
  if (!note) return;
  const trying = view !== 'admin' && srv.draft && layoutChanges(srv.data.layout, srv.draft.layout).length;
  note.hidden = !trying;
  if (!trying) return;
  note.replaceChildren(el('strong', { text: LA('You’re seeing a layout that isn’t saved.') + ' ' }),
    LA('Everyone else still sees the saved one.') + ' ', el('a', { href: '#/admin/layout', text: LA('Back to Layout') }));
}

// The little drawings on the blocks: pixels on a 4px grid, in the ink and the accent.
function layoutGlyph(kind) {
  const s = sv('svg', { class: 'lay-glyph', viewBox: '0 0 64 28', 'aria-hidden': 'true', 'shape-rendering': 'crispEdges', preserveAspectRatio: 'xMinYMid meet' });
  const px = (x, y, w, h, cls = 'g1') => s.append(sv('rect', { x, y, width: w, height: h, class: cls }));
  if (kind === 'line') {
    const ys = [20, 16, 18, 12, 14, 8, 10, 4, 8, 12, 6, 10, 14, 10, 16, 12];
    ys.forEach((y, i) => { px(i * 4, y, 4, 4, 'ga'); px(i * 4, y + 4, 4, 24 - y, 'g0'); });
  } else if (kind === 'bars') {
    [10, 14, 6, 18, 12, 20, 8, 16, 22, 12, 6, 14].forEach((h, i) => px(i * 5 + 2, 26 - h, 3, h, i % 4 === 3 ? 'ga' : 'g1'));
  } else if (kind === 'rows') {
    for (let i = 0; i < 4; i++) { px(0, i * 7 + 1, 4, 4, 'g1'); px(8, i * 7 + 2, 26 - i * 4, 2, 'g1'); px(8, i * 7 + 5, 44 - i * 9, 2, 'ga'); }
  } else if (kind === 'commands') {
    // three commands as the box lists them: a "/" and the command on its button, then what it does
    [18, 10, 14].forEach((w, i) => {
      const y = i * 10;
      px(0, y, w + 14, 8, 'g0');
      px(2, y + 5, 2, 2, 'ga'); px(4, y + 3, 2, 2, 'ga'); px(6, y + 1, 2, 2, 'ga');
      px(10, y + 3, w, 2, 'ga');
      px(w + 18, y + 3, 40 - w - i * 4, 2, 'g1');
    });
  } else if (kind === 'grid') {
    const lv = ['g0', 'g1', 'ga', 'g1', 'g0', 'g0', 'ga'];
    for (let y = 0; y < 4; y++) for (let x = 0; x < 9; x++) px(x * 7, y * 7, 6, 6, lv[(x * 3 + y * 5) % 7]);
  } else if (kind === 'tiles') {
    for (let i = 0; i < 4; i++) { px(i * 16, 0, 15, 18, 'g0'); px(i * 16 + 3, 4, 8, 6, 'g1'); }
    for (let i = 0; i < 4; i++) { px(i * 14, 22, 4, 4, 'ga'); px(i * 14 + 5, 23, 7, 2, 'g1'); }
  } else if (kind === 'about') {
    px(0, 2, 22, 22, 'ga'); px(4, 6, 6, 6, 'g0'); px(12, 14, 6, 6, 'g0');
    px(28, 4, 30, 5, 'g1'); px(28, 14, 34, 2, 'g0'); px(28, 19, 24, 2, 'g0');
  } else if (kind === 'score') {
    px(0, 2, 36, 6, 'ga'); px(36, 2, 28, 6, 'g1');
    for (let i = 0; i < 3; i++) { px(0, 13 + i * 5, 20, 3, 'g1'); px(44, 13 + i * 5, 20, 3, 'g1'); }
  } else if (kind === 'tree') {
    [[0, 10], [14, 2], [14, 18], [28, 2], [28, 10], [42, 18], [56, 10]].forEach(([x, y], i) => px(x, y, 8, 8, i % 3 ? 'g1' : 'ga'));
    px(8, 13, 6, 2, 'g0'); px(22, 5, 6, 2, 'g0'); px(36, 21, 6, 2, 'g0'); px(50, 13, 6, 2, 'g0');
  } else {
    px(0, 0, 64, 28, 'g0'); px(6, 6, 16, 16, 'ga'); px(28, 8, 28, 3, 'g1'); px(28, 15, 20, 3, 'g1');
  }
  return s;
}

// Admin → Layout & UI's other cards: how every page looks (the accent, the tab style, the Activity page's header),
// and what extensions' tabs are called. Tried on the page as they're picked; nobody else sees them until Save.
function lookCards(redraw) {
  const d = srv.data, f = srv.draft;
  const owner = d.can.owner;
  const ownerOnly = owner ? null : LA('Only the server’s owners and admins can change this.');
  const error = (key) => (srv.errors[key] ? el('span', { class: 'site-err', role: 'alert', text: srv.errors[key] }) : null);
  const field = (label, control, hint, key) => el('div', { class: 'site-field srv-field' },
    el('span', { class: 'site-label', text: label }), control, key ? error(key) : null, hint ? el('span', { class: 'site-hint', text: hint }) : null);
  const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null),
    el('div', { class: 'srv-fields' }, ...kids));
  const iconNow = f.icon !== undefined ? f.icon || null : d.icon ? `${BASE}${d.icon}` : null;
  /* ---- how its pages look ---- */
  const custom = HEX6.test(f.accent);
  const swatch = (value, label, color) => {
    const on = value === 'custom' ? custom : f.accent === value;
    const b = el('button', { type: 'button', class: 'srv-swatch', 'aria-pressed': String(on), 'data-fk': `srv:accent:${value}` },
      el('i', { style: `background:${color}` }), label);
    b.addEventListener('click', () => { f.accent = value === 'custom' ? srv.custom : value; redraw(`srv:accent:${value}`); });
    return b;
  };
  const picker = el('input', { type: 'color', class: 'srv-color', 'aria-label': LA('Custom accent color'), 'data-fk': 'srv:color' });
  picker.value = srv.custom;
  const hex = el('input', { type: 'text', class: 'adm-input srv-hex', maxlength: '7', spellcheck: 'false', 'aria-label': LA('Custom accent color as a hex code'), 'data-fk': 'srv:hex' });
  hex.value = srv.custom;
  const setCustom = (v, from) => {
    srv.custom = f.accent = v;
    applyLook(f.accent, f.tab_style);
    if (from !== picker) picker.value = v;
    if (from !== hex) hex.value = v;
    renderAdminBar();
  };
  picker.addEventListener('input', () => setCustom(picker.value.toLowerCase(), picker));
  hex.addEventListener('input', () => {
    const v = (hex.value.trim().startsWith('#') ? hex.value.trim() : `#${hex.value.trim()}`).toLowerCase();
    if (HEX6.test(v)) setCustom(v, hex);
  });
  const tabs = (value, title, about) => {
    const radio = el('input', { type: 'radio', name: 'srv-tabs', class: 'wiz-vis-radio', 'data-fk': `srv:tabs:${value}` });
    radio.checked = f.tab_style === value;
    radio.addEventListener('change', () => { f.tab_style = value; redraw(`srv:tabs:${value}`); });
    return el('label', { class: 'wiz-vis-opt srv-tabs-opt' }, radio,
      el('span', { class: `srv-demo srv-demo-${value}`, 'aria-hidden': 'true' }, el('span', { class: 'on', text: L('Activity') }), el('span', { text: L('Combat') }), el('span', { text: L('Chat log') })),
      el('span', { class: 'wiz-vis-title', text: title }), el('span', { class: 'wiz-vis-text', text: about }));
  };
  // whether the header (icon, name, description) shows at the top of the Activity page: the owner's choice
  const bannerBox = el('input', { type: 'checkbox', 'data-fk': 'srv:banner', disabled: owner ? null : '' });
  bannerBox.checked = bannerOn(f.banner, iconNow);
  bannerBox.addEventListener('change', () => { f.banner = bannerBox.checked ? '1' : '0'; renderAbout(); redraw('srv:banner'); });
  const bannerField = field(LA('Header'), el('label', { class: 'srv-check' }, bannerBox, el('span', { text: LA('Show the icon, name and description at the top of the Activity page') })),
    ownerOnly || LA('On by default once there’s an icon. It needs an icon or a description to show (both are on Server).'), 'banner');
  // what's behind that header: a picture of each, tried on the Activity page as it's picked
  const bgOpt = ([value, title, about]) => {
    const radio = el('input', { type: 'radio', name: 'srv-banner-bg', class: 'wiz-vis-radio', 'data-fk': `srv:bg:${value}`, disabled: owner ? null : '' });
    radio.checked = f.banner_bg === value;
    radio.addEventListener('change', () => { f.banner_bg = value; renderAbout(); redraw(`srv:bg:${value}`); });
    const demo = el('span', { class: 'about-demo', 'data-bg': value === 'art' && !iconNow ? '' : value, 'aria-hidden': 'true' },
      el('span', { class: 'about-art', style: iconNow ? `--art:url("${iconNow}")` : '' }),
      iconNow ? el('img', { src: iconNow, alt: '', width: '28', height: '28' }) : el('i'),
      el('b', { text: f.name.trim() || d.name }));
    return el('label', { class: 'wiz-vis-opt srv-tabs-opt' }, radio, demo,
      el('span', { class: 'wiz-vis-title', text: title }), el('span', { class: 'wiz-vis-text', text: about }));
  };
  const bgField = field(LA('Header backdrop'), el('div', { class: 'wiz-vis srv-vis', role: 'radiogroup', 'aria-label': LA('Header backdrop') }, ...BANNER_BGS.map(bgOpt)),
    ownerOnly || (iconNow ? null : LA('Icon art needs an icon (on Server); until there is one it shows as Plain.')), 'banner_bg');
  const look = card(LA('Look'), LA('tried on this page as you pick; everyone sees it once it’s saved'),
    field(LA('Accent color'), el('div', { class: 'srv-swatches' },
      swatch('green', LA('Green'), 'var(--accent-green)'), swatch('blue', LA('Blue'), 'var(--accent-blue)'), swatch('custom', LA('Custom'), srv.custom),
      custom ? el('span', { class: 'srv-custom' }, picker, hex) : null),
    LA('Charts, links, the main buttons and the line under whatever’s picked. A custom color is lightened a little in dark mode.'), 'accent'),
    field(LA('Tab style'), el('div', { class: 'wiz-vis srv-vis', role: 'radiogroup', 'aria-label': LA('Tab style') },
      tabs('line', LA('Line'), LA('The current tab is a shade greyer, with a line in the accent color under it.')),
      tabs('frame', LA('Frame'), LA('The current tab is set in, with a frame around it and no color.'))), null, 'tab_style'),
    bannerField, bgField);

  // the top bar's tabs: their order (Admin stays last), and the names of extensions' tabs (src/pages/extensions.js tabName).
  // f.layout is already filled in by renderLayoutAdmin, and its buttons hold on to its rows, so it's never replaced
  // here: a fresh copy would leave Hide, the widths and the arrows changing rows nobody reads.
  f.layout ??= fullLayout(f.layout);
  const known = TAB_DEFAULT_ORDER().filter((id) => document.getElementById(`tab-${id}`));
  const order = [...(f.layout.tabs || []).filter((id) => known.includes(id)), ...known.filter((id) => !(f.layout.tabs || []).includes(id))];
  const named = (d.extension_options || []).filter((o) => o.tab_name && f.extensions.includes(o.extension) && d.extensions.includes(o.extension));
  const tabLabel = (id) => document.getElementById(`tab-${id}`)?.firstChild?.textContent?.trim() || id;
  // admin pages with a tab of their own: ticked here, shown in the top bar straight away
  const pinBoxes = Object.keys(PIN_NAMES).filter((id) => id !== 'roles' || site.super).map((id) => {
    const box = el('input', { type: 'checkbox', 'data-fk': `pin:${id}` });
    box.checked = !!f.layout.pins?.includes(id);
    box.addEventListener('change', () => {
      const on = new Set(f.layout.pins || []);
      if (box.checked) on.add(id); else on.delete(id);
      const pins = Object.keys(PIN_NAMES).filter((x) => on.has(x));
      if (pins.length) f.layout.pins = pins; else delete f.layout.pins;
      applyPins();
      redraw(`pin:${id}`);
    });
    return el('label', { class: 'lay-pin' }, box, el('span', { text: PIN_NAMES[id] }));
  });
  const tabsCard = card(LA('Tabs'), LA('the top bar’s tabs, in order; Admin stays last'),
    el('ol', { class: 'lay-tabs', 'aria-label': LA('Tabs, in order') }, ...order.map((id, i) => {
      const move = (by, label, d2) => {
        const b = el('button', { type: 'button', class: 'btn btn-quiet lay-mv', 'data-fk': `tabs:${id}:${by}`, 'aria-label': label === 'earlier' ? LA('Move {name} earlier', { name: tabLabel(id) }) : LA('Move {name} later', { name: tabLabel(id) }) }, icon([d2], 12));
        b.disabled = i + by < 0 || i + by >= order.length;
        b.addEventListener('click', () => {
          const next = [...order];
          next.splice(i + by, 0, ...next.splice(i, 1));
          f.layout.tabs = next;
          applyTabOrder(next);
          redraw(`tabs:${id}:${by}`);
        });
        return b;
      };
      const opt = named.find((o) => o.tab_name === id);
      let rename = null;
      if (opt) {
        const fk = `${opt.extension}.${opt.key}`;
        rename = el('input', { class: 'adm-input lay-tab-name', 'data-fk': `srv:opt:${fk}`, maxlength: String(opt.max || 16), placeholder: opt.placeholder || '', 'aria-label': LA('Name of the {tab} tab', { tab: opt.placeholder || id }) });
        rename.value = f.extension_opts[fk] ?? '';
        rename.addEventListener('input', () => { f.extension_opts[fk] = rename.value; renderAdminBar(); });
      }
      return el('li', { class: 'lay-tab' },
        el('span', { class: 'lay-tab-n', text: String(i + 1) }),
        rename ? el('span', { class: 'lay-tab-label' }, rename, el('span', { class: 'site-hint', text: LA('an extension’s tab: type its name') })) : el('span', { class: 'lay-tab-label', text: tabLabel(id) }),
        el('span', { class: 'lay-spacer' }),
        move(-1, 'earlier', 'M3.5 10 8 5.5 12.5 10'), move(1, 'later', 'M3.5 6 8 10.5 12.5 6'));
    })),
    el('span', { class: 'site-hint', text: LA('The order shows in the top bar as you change it, for you only, until it’s saved. A renamed tab shows its new name once it’s saved.') }),
    field(LA('Pinned admin pages'), el('div', { class: 'lay-pins', role: 'group', 'aria-label': LA('Pinned admin pages') }, ...pinBoxes), LA('Tabs in the top bar, for admins only.')));
  return [look, tabsCard].filter(Boolean);
}



const layoutUi = { page: 'home', rename: null, drag: null, colors: null }; // colors: the block whose bar colors are open

async function showLayoutAdmin() {
  showView('admin');
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  adminTab('layout');
  const root = $('#layout-admin');
  if (!site.admin || DUMMY) {
    root.replaceChildren(el('div', { class: 'card empty', text: DUMMY ? L('The sample data has no server to change.') : L('This page is only for admins.') }));
    return;
  }
  if (!srv.data) {
    root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
    srv.data = await api('/api/admin/server');
  }
  srv.draft ??= srvDraftFrom(srv.data);
  if (HEX6.test(srv.draft.accent)) srv.custom = srv.draft.accent;
  renderLayoutAdmin();
}

function renderLayoutAdmin(focusKey = document.activeElement?.dataset?.fk) {
  const root = $('#layout-admin');
  const f = srv.draft;
  if (!f || !root) return;
  applyLook(f.accent, f.tab_style);
  f.layout = fullLayout(f.layout);
  const page = layoutUi.page;
  const info = LAYOUT_PAGES[page];
  const list = f.layout[page];
  const nameOf = (id) => info.sections.find(([x]) => x === id);
  const changed = () => {
    applyLayout(fullLayout(f.layout));
    renderLayoutAdmin();
  };
  const btn = (text, cls, fk, run, attrs = {}) => {
    const b = el('button', { type: 'button', class: `btn ${cls}`, 'data-fk': fk, ...attrs }, ...(Array.isArray(text) ? text : [text]));
    b.addEventListener('click', run);
    return b;
  };
  const move = (id, to) => {
    const from = list.findIndex((s) => s.id === id);
    const [s] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(list.length, to > from ? to - 1 : to)), 0, s);
  };
  // the visible blocks, packed into rows as the page packs them
  const shown = list.filter((s) => !s.hide);
  const spans = new Map();
  {
    let row = [], used = 0;
    const close = () => { if (row.length) { spans.set(row.at(-1), spans.get(row.at(-1)) + 6 - used); row = []; used = 0; } };
    for (const s of shown) {
      const span = LAYOUT_SPAN[s.w];
      if (used + span > 6) close();
      spans.set(s.id, span);
      row.push(s.id);
      used += span;
    }
    close();
  }

  /* ---- which page ---- */
  const pages = el('div', { class: 'seg lay-pages', role: 'group', 'aria-label': LA('Page') });
  for (const [p, pi] of Object.entries(LAYOUT_PAGES)) {
    // (given only this page, so whatever it finds is this page's)
    const n = layoutChanges({ [p]: srv.data.layout[p], tiles: srv.data.layout.tiles }, { [p]: f.layout[p], tiles: f.layout.tiles }).length;
    const b = el('button', { type: 'button', 'aria-pressed': String(p === page), 'data-fk': `lay:page:${p}` }, pi.name, n ? el('i', { class: 'adm-seg-dot', title: LA('Unsaved changes') }) : null);
    b.addEventListener('click', () => { layoutUi.page = p; layoutUi.rename = null; renderLayoutAdmin(`lay:page:${p}`); });
    pages.append(b);
  }

  /* ---- the plan ---- */
  const plan = el('div', { class: 'lay-plan', role: 'list', 'aria-label': LA('{page} page, top to bottom', { page: info.name }) });
  const clearDrop = () => plan.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after', 'drop-side'));
  shown.forEach((s, i) => {
    const [, name, glyph, renamable, note] = nameOf(s.id);
    const adminOnly = adminOnlyOf(page, s);
    const block = el('div', { class: `lay-block${adminOnly ? ' lay-admin' : ''}`, role: 'listitem', draggable: 'true', 'data-id': s.id, style: `--span:${spans.get(s.id)}` });
    // width
    const widths = el('div', { class: 'seg lay-w', role: 'group', 'aria-label': LA('{name}: width', { name }) });
    for (const [w, label, full] of [['narrow', '⅓', LA('A third')], ['half', '½', LA('Half')], ['wide', '⅔', LA('Two thirds')], ['full', LA('Full'), LA('Full width')]]) {
      const b = el('button', { type: 'button', 'aria-pressed': String(s.w === w), 'aria-label': full, title: full, text: label, 'data-fk': `lay:${s.id}:w:${w}` });
      b.addEventListener('click', () => { s.w = w; changed(); });
      widths.append(b);
    }
    const earlier = btn(icon(['M10 3.5 5.5 8l4.5 4.5'], 12), 'btn-quiet lay-mv', `lay:${s.id}:up`, () => { move(s.id, list.indexOf(shown[i - 1])); changed(); }, { 'aria-label': LA('Move {name} earlier', { name }), title: LA('Earlier') });
    const later = btn(icon(['M6 3.5 10.5 8 6 12.5'], 12), 'btn-quiet lay-mv', `lay:${s.id}:down`, () => { move(s.id, list.indexOf(shown[i + 1]) + 1); changed(); }, { 'aria-label': LA('Move {name} later', { name }), title: LA('Later') });
    earlier.disabled = i === 0;
    later.disabled = i === shown.length - 1;
    const off = btn(LA('Hide'), 'btn-quiet lay-off-btn', `lay:${s.id}:hide`, () => { s.hide = true; changed(); }, { 'aria-label': LA('Hide {name}', { name }) });
    // its bars' color, on the boards that have one to change: their own (Auto) or one of the palette. Shut, it's the
    // color it has now; clicked, the palette opens beside it, and picking one shuts it again.
    let colors = null;
    if (info.accents?.has(s.id)) {
      const now = accentOf(s.c);
      const open = layoutUi.colors === s.id;
      // Auto shows the board's own colors, so it reads as a color too
      const auto = info.accents.get(s.id) || 'var(--series-1)';
      const toggle = el('button', { type: 'button', class: `lay-accent lay-accent-now${now ? '' : ' lay-accent-auto'}`, 'aria-expanded': String(open), 'data-fk': `lay:${s.id}:c`,
        title: open ? LA('Close the colors') : LA('Change the bars’ color'), 'aria-label': LA('{name}: bars color, {color}. Change it', { name, color: now ? now[1] : LA('its own colors') }), style: `--sw:${now ? now[2] : auto}`, text: now ? '' : LA('Auto') });
      toggle.addEventListener('click', () => { layoutUi.colors = open ? null : s.id; renderLayoutAdmin(`lay:${s.id}:c`); });
      colors = el('div', { class: 'lay-accents', role: 'group', 'aria-label': LA('{name}: bars color', { name }) }, el('span', { class: 'lay-accents-k', text: LA('Bars color') }), toggle,
        ...(open ? [el('span', { class: 'lay-accents-pick' }, ...[[null, LA('Auto'), null], ...LAYOUT_ACCENTS].filter(([k]) => k !== (s.c || null)).map(([k, label, css]) => {
          const b = el('button', { type: 'button', class: `lay-accent${k ? '' : ' lay-accent-auto'}`, 'data-fk': `lay:${s.id}:c:${k || 'auto'}`,
            title: k ? label : LA('Its own colors'), 'aria-label': k ? label : LA('Its own colors'), style: `--sw:${css || auto}`, text: k ? '' : LA('Auto') });
          b.addEventListener('click', () => { if (k) s.c = k; else delete s.c; layoutUi.colors = null; changed(); });
          return b;
        }))] : []));
    }
    // a heading of its own
    let title = null;
    if (renamable) {
      if (layoutUi.rename === s.id) {
        title = el('input', { class: 'adm-input lay-title-in', type: 'text', maxlength: '40', placeholder: name, 'aria-label': LA('{name}: heading', { name }), 'data-fk': `lay:${s.id}:title` });
        title.value = s.title || '';
        let closed = false;
        const done = () => {
          if (closed) return;
          closed = true;
          const v = title.value.trim().slice(0, 40);
          if (v) s.title = v; else delete s.title;
          layoutUi.rename = null;
          changed();
        };
        title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } if (e.key === 'Escape') { closed = true; layoutUi.rename = null; applyLayout(fullLayout(f.layout)); renderLayoutAdmin(); } });
        title.addEventListener('blur', done);
        title.addEventListener('input', () => { const h = document.querySelector(`.lay[data-page="${page}"] > [data-sec="${s.id}"] .card-head h2`); if (h) h.textContent = title.value.trim() || h.dataset.title0; });
      } else {
        title = btn(icon(['M3 13l1-3.5L11 2.5l2.5 2.5L6.5 12z', 'M9.5 4l2.5 2.5'], 12), 'btn-quiet lay-mv', `lay:${s.id}:rename`, () => { layoutUi.rename = s.id; renderLayoutAdmin(`lay:${s.id}:title`); },
          { 'aria-label': LA('Rename {name}', { name }), title: LA('Rename its heading') });
      }
    }
    // what it shows or leaves out (the profession boards' highest and lowest)
    // (AFK time only where the server has any to show: its mod reports it and Admin → Server hasn't turned it off)
    const offered = (info.toggles?.[s.id] || []).filter((tg) => !tg[0].startsWith('afk') || srv.data?.afk !== false);
    const toggles = offered.length ? el('div', { class: 'lay-toggles' }, el('span', { class: 'lay-accents-k', text: LA('Show') }),
      ...offered.map((tg) => {
        const box = el('input', { type: 'checkbox', 'data-fk': `lay:${s.id}:t:${tg[0]}` });
        box.checked = toggleOn(page, s, tg);
        box.addEventListener('change', () => { s.t = { ...(s.t || {}), [tg[0]]: box.checked }; changed(); });
        return el('label', { class: 'adm-check lay-toggle' }, box, el('span', { text: tg[1] }));
      })) : null;
    // how it shows what it shows (Busiest times: the switch between the teams)
    const viewList = viewsOf(page, s.id);
    let viewRow = null;
    if (viewList) {
      const pick = el('select', { class: 'adm-input lay-view', 'data-fk': `lay:${s.id}:v`, 'aria-label': LA('{name}: {what}', { name, what: viewList.label }) },
        ...viewList.list.map(([k, text]) => el('option', { value: k, text })));
      pick.value = viewOf(page, s);
      pick.addEventListener('change', () => { if (pick.value === viewList.list[0][0]) delete s.v; else s.v = pick.value; changed(); });
      viewRow = el('div', { class: 'lay-toggles' }, el('span', { class: 'lay-accents-k', text: viewList.label }), pick);
    }
    // shown to the server's admins only (its title goes gold while it is): on the sections that can be, and ticked
    // for good on Join addresses, which always is
    const always = !!LAYOUT_ALWAYS_ADMIN[page]?.includes(s.id);
    let adminRow = null;
    if (always || adminDefaultOf(page, s.id) != null) {
      const box = el('input', { type: 'checkbox', 'data-fk': `lay:${s.id}:admin` });
      box.checked = adminOnly;
      box.disabled = always;
      box.addEventListener('change', () => { s.admin = box.checked; changed(); });
      adminRow = el('div', { class: 'lay-toggles' }, el('label', { class: 'adm-check lay-toggle lay-admin-check', ...(always && { title: LA('Join addresses are always admin only.') }) },
        box, el('span', { text: LA('Admin only') })));
    }
    block.append(...[
      el('div', { class: 'lay-block-head' },
        el('span', { class: 'lay-grip', 'aria-hidden': 'true', title: LA('Drag to move') }),
        el('span', { class: 'lay-block-name' },
          el('strong', { text: s.title || name }),
          s.title ? el('span', { class: 'lay-was', text: name }) : LAYOUT_KIND[`${page}:${s.id}`] ? el('span', { class: 'lay-was', text: LAYOUT_KIND[`${page}:${s.id}`] }) : null),
        layoutUi.rename === s.id ? null : title),
      layoutUi.rename === s.id ? title : layoutGlyph(glyph),
      note ? el('span', { class: 'lay-note', text: note }) : null,
      toggles,
      viewRow,
      adminRow,
      colors,
      el('div', { class: 'lay-block-foot' }, widths, el('span', { class: 'lay-spacer' }), earlier, later, off),
    ].filter((n) => n != null));
    // dragging: the block it's over says before or after itself, by which half the pointer is in
    block.addEventListener('dragstart', (e) => {
      if (e.target.closest('input, button')) { e.preventDefault(); return; }
      layoutUi.drag = s.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', s.id);
      requestAnimationFrame(() => block.classList.add('dragging'));
    });
    block.addEventListener('dragend', () => { layoutUi.drag = null; block.classList.remove('dragging'); clearDrop(); });
    block.addEventListener('dragover', (e) => {
      if (!layoutUi.drag || layoutUi.drag === s.id) return;
      e.preventDefault();
      const r = block.getBoundingClientRect();
      // a block that fills the plan is stacked above the next one, so the drop is above or below it;
      // one sharing its row is beside its neighbours, so the drop is to the left or right
      const side = r.width < plan.getBoundingClientRect().width * 0.92 && spans.get(s.id) < 6;
      const before = side ? e.clientX < r.left + r.width / 2 : e.clientY < r.top + r.height / 2;
      clearDrop();
      block.classList.add(before ? 'drop-before' : 'drop-after');
      if (side) block.classList.add('drop-side');
    });
    block.addEventListener('drop', (e) => {
      e.preventDefault();
      const id = layoutUi.drag;
      if (!id || id === s.id) return;
      const before = block.classList.contains('drop-before');
      move(id, list.indexOf(s) + (before ? 0 : 1));
      layoutUi.drag = null;
      changed();
    });
    plan.append(block);
  });
  if (!shown.length) plan.append(el('div', { class: 'lay-empty muted', text: LA('Every section is hidden. Show one from the list below.') }));

  /* ---- what's switched off ---- */
  const hidden = list.filter((s) => s.hide);
  const tray = el('div', { class: 'lay-tray' },
    el('h3', { text: hidden.length ? LA('Hidden from the page') : LA('Nothing hidden') }),
    hidden.length ? el('div', { class: 'lay-tray-list' }, ...hidden.map((s) => {
      const [, name, glyph] = nameOf(s.id);
      return el('div', { class: `lay-chip${adminOnlyOf(page, s) ? ' lay-admin' : ''}` }, layoutGlyph(glyph), el('span', { class: 'lay-chip-name', text: s.title || name }),
        btn(LA('Show'), 'btn-quiet', `lay:${s.id}:show`, () => { delete s.hide; changed(); }, { 'aria-label': LA('Show {name}', { name }) }));
    })) : el('span', { class: 'site-hint', text: LA('Hide a section to leave it off the page for everyone. It can be shown again here.') }));

  /* ---- the number tiles ---- */
  let tilesCard = null;
  if (info.tiles) {
    const tiles = f.layout.tiles[page];
    const left = tiles.filter((t) => !t.hide).length;
    const row = el('div', { class: 'lay-tiles', role: 'list', 'aria-label': LA('Number tiles, in order') });
    tiles.forEach((t, i) => {
      const label = info.tiles.find(([x]) => x === t.id)[1];
      const box = el('input', { type: 'checkbox', 'data-fk': `lay:tile:${t.id}` });
      box.checked = !t.hide;
      box.disabled = !t.hide && left === 1; // one stays, or the row would be an empty frame
      box.addEventListener('change', () => { if (box.checked) delete t.hide; else t.hide = true; changed(); });
      const mv = (by, label2, d) => {
        const b = btn(icon([d], 12), 'btn-quiet lay-mv', `lay:tile:${t.id}:${by}`, () => { const [x] = tiles.splice(i, 1); tiles.splice(i + by, 0, x); changed(); }, { 'aria-label': label2 === 'earlier' ? LA('Move {name} earlier', { name: label }) : LA('Move {name} later', { name: label }) });
        b.disabled = i + by < 0 || i + by >= tiles.length;
        return b;
      };
      row.append(el('div', { class: `lay-tile${t.hide ? ' off' : ''}`, role: 'listitem' },
        el('label', { class: 'adm-check' }, box, el('span', { text: label })),
        el('span', { class: 'lay-spacer' }),
        mv(-1, 'earlier', 'M10 3.5 5.5 8l4.5 4.5'), mv(1, 'later', 'M6 3.5 10.5 8 6 12.5')));
    });
    tilesCard = el('div', { class: 'lay-tiles-box' }, el('h3', { text: page === 'home' ? LA('Number tiles in Right now') : page === 'player' ? LA('Number tiles beside their model') : LA('Number tiles at the top') }), row);
  }

  const isDefault = JSON.stringify(f.layout[page]) === JSON.stringify(defaultLayout()[page])
    && (!info.tiles || JSON.stringify(f.layout.tiles[page]) === JSON.stringify(defaultLayout().tiles[page]));
  const reset = btn(LA('Back to the default'), 'btn-quiet', 'lay:default', () => {
    f.layout[page] = defaultLayout()[page];
    if (info.tiles) f.layout.tiles[page] = defaultLayout().tiles[page];
    changed();
  });
  reset.disabled = isDefault;
  const look = info.href ? el('a', { class: 'btn', href: info.href, text: LA('Open {page}', { page: info.name }) }) : el('span', { class: 'site-hint', text: LA('Open any player to see it.') });

  root.replaceChildren(el('section', { class: 'card adm-card lay-card' },
    el('div', { class: 'card-head' }, el('h2', { text: LA('Layout') }), el('span', { class: 'card-sub', text: LA('what each page shows, in what order, and how wide; for everyone who looks') })),
    el('div', { class: 'lay-bar' }, pages, el('span', { class: 'lay-spacer' }), reset, look),
    el('p', { class: 'site-hint lay-how', text: LA('Drag a block to move it, or use its arrows. Blocks fill each row left to right; the last one in a row stretches to the end, so two half-width blocks sit side by side. On phones every section is full width. Changes show on the pages as you make them, for you only, until they’re saved.') }),
    plan, tray, tilesCard), ...(srv.data.can ? lookCards((fk) => renderLayoutAdmin(fk)) : []));
  if (focusKey) root.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
  renderAdminBar();
}

/* ---------- Admin → Roles: the server's mods and admins by Minecraft name (src/moderation/staff.js) ---------- */

function staffCard() {
  const s = roles.staff;
  if (!s) return null;
  const send = async (body) => {
    try {
      const res = await fetch('/api/admin/staff', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
      const r = await res.json().catch(() => null);
      if (!res.ok) throw new Error(r?.error || LA('the server answered {status}', { status: res.status }));
      roles.staff = r;
      renderRoles();
      return true;
    } catch (err) {
      toast(LA('That wasn’t saved: {why}', { why: err.message }), { error: true, ms: 5000 });
      return false;
    }
  };
  const level = (now) => { const pick = el('select', { class: 'adm-input', 'aria-label': LA('Mod or admin') }, el('option', { value: 'mod', text: LA('Mod') }), el('option', { value: 'admin', text: LA('Admin') })); pick.value = now; return pick; };
  const rows = s.staff.map((x) => {
    const pick = level(x.level);
    pick.addEventListener('change', () => send({ name: x.name, level: pick.value }));
    const off = el('button', { type: 'button', class: 'btn btn-quiet role-remove', text: LA('Remove'), 'aria-label': LA('Remove {name}', { name: x.name }) });
    off.addEventListener('click', () => send({ name: x.name, level: null }));
    return el('div', { class: 'staff-row' }, headImg(x.name, 24), el('span', { class: 'staff-who' }, el('strong', { text: x.name }),
      el('span', { class: 'muted', text: s.cracked ? LA('in game only') : x.account ? LA('has Moderation here too') : LA('no mcstats account connected yet') })), pick, off);
  });
  const name = el('input', { class: 'adm-input', type: 'text', maxlength: '20', placeholder: LA('Minecraft name'), 'aria-label': LA('Minecraft name'), autocomplete: 'off', spellcheck: 'false' });
  const add = level('mod');
  const form = el('form', { class: 'adm-form role-add' }, name, add, el('button', { type: 'submit', class: 'btn', text: LA('Add') }));
  form.addEventListener('submit', async (e) => { e.preventDefault(); if (name.value.trim()) await send({ name: name.value.trim(), level: add.value }); });
  return el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: LA('Staff by Minecraft name') }), el('span', { class: 'card-sub', text: LA('mods and admins as the game knows them') })),
    el('p', { class: 'adm-note', text: LA('In game they can flag a player with /mcstats flag as often as they need to, and on partner servers record one with /mcstats record. On the website they get Moderation once they connect their mcstats account with /mcstats connect: no Liveview, no commands and nothing else of Admin. An admin here can also delete rewinds and change what gets recorded.') }),
    s.cracked ? el('p', { class: 'adm-note staff-warn', text: LA('This server lets in cracked accounts, where a name proves nothing, so names only count in game here. For the website, give their account the Moderation tick above.') }) : null,
    rows.length ? el('div', { class: 'staff-list' }, ...rows) : null, form);
}

/* ---------- website analytics ---------- */

// Each page view, and each minute a page is open and visible, goes to /api/hit (src/admin/analytics.js).
// Only the route is sent (home, chat, combat, admin, player:<uuid>); the server knows who's signed in.
const analyticsPage = () => {
  const m = location.hash.match(/^#\/player\/([0-9a-fA-F-]{36})$/);
  if (m) return `player:${m[1].toLowerCase()}`;
  if (onLive()) return 'live';
  if (location.hash.startsWith('#/admin')) return 'admin';
  return { '#/chat': 'chat', '#/combat': 'combat' }[location.hash] || extensionPageAt()?.id || 'home';
};
const onPhone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
function sendHit(beat) {
  if (DUMMY) return;
  const body = JSON.stringify({ page: analyticsPage(), beat, mobile: onPhone() });
  fetch('/api/hit', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
}
let lastView = null;
function countView() {
  const page = analyticsPage();
  if (page === lastView) return; // a re-render of the same page isn't another view
  lastView = page;
  sendHit(false);
}
setInterval(() => { if (document.visibilityState === 'visible' && lastView) sendHit(true); }, 60_000);

// Admin → Analytics has two views, picked at its top right (and kept in this browser): Server, how the Minecraft
// server's players are doing (GET /api/admin/analytics/server, src/admin/serveranalytics.js), and Page, the visits to
// these web pages (GET /api/admin/analytics, src/admin/analytics.js). The range is the same for both.
const AN_RANGES = [7, 30, 90, 365];
const stats = {
  days: AN_RANGES.includes(Number(recall('analyticsDays'))) ? Number(recall('analyticsDays')) : 30,
  mode: recall('analyticsMode') === 'page' ? 'page' : 'server',
  data: null, server: null, serverDays: 0, joins: null, months: null, noAdmins: true, req: 0,
};

/* ---------- roles: what each sign-in may do ---------- */

// One row per person the site knows about, one checkbox per permission; a change is saved at once
// (POST /api/admin/roles, src/accounts/roles.js). The two Liveview permissions are only the dashboard's half:
// the Minecraft server keeps its own list of who it lets in, shown in the last column.
const ROLE_PERMS = [
  ['view', LA('View'), LA('See the dashboard: Activity, Combat, the Chat log and player pages')],
  ['chat', LA('Chat'), LA('Send chat and whispers from the Chat log, as whoever “Chats as” says: the player their email is linked to on Players, or Admin')],
  ['admin', LA('Admin page'), LA('Settings and Analytics on the admin page (not Roles)')],
  ['moderation', LA('Moderation'), LA('Review rewinds of players flagged for cheating, on Admin, then Moderation')],
  ['liveview', 'Liveview', LA('Watch the world live')],
  ['liveview_op', LA('Liveview controls'), LA('Run commands and move items from Liveview')],
];
const roles = { data: null, staff: null, busy: false };

async function rolesPost(body) {
  const res = await fetch('/api/admin/roles', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const r = await res.json().catch(() => null);
  if (!res.ok) throw new Error(r?.error || LA('the server answered {status}', { status: res.status }));
  return r;
}

// Making someone an owner: says what it gives and that this page can't take it back, and asks for the
// account password of whoever is doing it (checked by the server, src/accounts/roles.js). cancelled: puts the
// dropdown back when it's closed without doing it.
function ownerDialog(email, cancelled) {
  const me = MCS.account || MCS.email || '';
  const dialog = el('dialog', { class: 'lv-dialog sea-dialog' });
  const err = el('div', { class: 'lv-gate-error', role: 'alert' });
  const pass = el('input', { class: 'adm-input', type: 'password', autocomplete: 'current-password', 'aria-label': LA('Your mcstats account password') });
  const cancel = el('button', { class: 'btn', type: 'button', text: LA('Cancel') });
  const submit = el('button', { class: 'btn btn-primary', type: 'submit', text: LA('Make owner') });
  submit.disabled = true;
  pass.addEventListener('input', () => { submit.disabled = !pass.value; });
  // the account the password belongs to, for password managers
  const user = el('input', { type: 'email', autocomplete: 'username', hidden: '', 'aria-hidden': 'true', tabindex: '-1' });
  user.value = me;
  const form = el('form', {},
    el('h2', { text: LA('Make an owner') }),
    el('p', { text: LA('{email} becomes an owner of this server.', { email }) }),
    el('p', { text: LA('An owner can do everything you can: change the address, the join password and who can see the server, use Roles, and make more owners.') }),
    el('p', { text: LA('An owner can’t be changed back or removed from this page, by you or anyone else here. Only make owners of people you’d hand the server to.') }),
    user,
    el('label', { class: 'sea-confirm' }, el('span', {}, LA('To confirm, type the password of your mcstats account'), me ? el('span', { class: 'muted', text: ` (${me})` }) : null), pass),
    err, el('div', { class: 'range-actions' }, cancel, submit));
  dialog.append(form);
  let done = false;
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { dialog.remove(); if (!done) cancelled?.(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pass.value || submit.disabled) return;
    submit.disabled = cancel.disabled = true;
    err.textContent = '';
    try {
      roles.data = await rolesPost({ email, role: 'owner', password: pass.value });
      done = true;
      dialog.close();
      renderRoles();
      toast(LA('{email} is now an owner.', { email }));
    } catch (ex) {
      err.textContent = ex.message.replace(/^./, (c) => c.toUpperCase());
      cancel.disabled = false;
      submit.disabled = !pass.value;
      pass.select();
    }
  });
  document.body.append(dialog);
  dialog.showModal();
  pass.focus();
}

async function showRoles() {
  showView('admin');
  document.title = `${LA('Roles')} · ${SITE}`;
  const root = $('#roles');
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  adminTab('roles');
  if (!site.super) {
    root.replaceChildren(el('div', { class: 'card empty', text: LA('This page is only for the server’s owners and admins.') }));
    return;
  }
  if (!roles.data) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  [roles.data, roles.staff] = await Promise.all([api('/api/admin/roles'), api('/api/admin/staff')]);
  renderRoles();
}

function renderRoles() {
  const d = roles.data;
  if (!d) return;
  const root = $('#roles');
  const save = async (body, undo) => {
    if (roles.busy) return;
    roles.busy = true;
    root.classList.add('adm-busy');
    try {
      roles.data = await rolesPost(body);
    } catch (err) {
      undo?.();
      toast(LA('That wasn’t saved: {why}', { why: err.message }), { error: true, ms: 5000 });
    } finally {
      roles.busy = false;
      root.classList.remove('adm-busy');
      renderRoles();
    }
  };
  const serverCell = (u) => {
    // a mod from 2.22.0 goes by the ticks here alone (d.lv_roles)
    if (d.lv_roles && !u.server) return d.lv_roles.enabled
      ? el('span', { class: 'muted', text: LA('Not let in'), title: LA('Tick Liveview to let this account watch') })
      : el('span', { class: 'muted', text: LA('Liveview off'), title: LA('Liveview is turned off in the mod’s config file on the Minecraft server. Change liveview=false to true in mcstats-chat.properties to turn it on.') });
    if (!d.linked) return d.lv_off
      ? el('span', { class: 'muted', text: LA('Liveview off'), title: LA('Liveview is turned off in the mod’s config file on the Minecraft server. Change liveview=false to true in mcstats-chat.properties to turn it on.') })
      : d.chat_off
      ? el('span', { class: 'muted', text: LA('web chat off'), title: LA('Web chat is turned off in the mod’s config file (web_chat=false). This mod is older than 2.8.0, so Liveview can’t work until web chat is on again or the mod is updated.') })
      : el('span', { class: 'muted', text: LA('server off') });
    if (u.server === 'control') return el('span', { class: 'role-server control', text: LA('Watch and control'), title: LA('The Minecraft server lets this account watch and use controls') });
    if (u.server === 'viewer') return el('span', { class: 'role-server', text: LA('Watch'), title: LA('The Minecraft server lets this account watch') });
    return el('span', { class: 'muted', text: LA('Not let in'), title: LA('They enter the viewer key in the Liveview tab, or an operator runs /liveview access viewer with their email in game') });
  };
  const ago = (ts) => { const s = nowSec() - ts; return s < 120 ? L('just now') : s < 3600 ? LA('{n} min ago', { n: Math.round(s / 60) }) : s < 86400 ? LA('{n} h ago', { n: Math.round(s / 3600) }) : fmt(ts, { month: 'short', day: 'numeric' }); };
  const roleCell = (u) => {
    if (u.role === 'owner') return el('span', { class: 'an-tag', text: LA('Owner') });
    const pick = el('select', { class: 'adm-input', 'aria-label': LA('Role for {email}', { email: u.email }) },
      el('option', { value: '', text: LA('Not a member') }), el('option', { value: 'member', text: LA('Member') }), el('option', { value: 'mod', text: LA('Mod') }), el('option', { value: 'admin', text: LA('Admin') }),
      site.owner ? el('option', { value: 'owner', text: LA('Owner…') }) : null);
    pick.value = u.role || '';
    pick.addEventListener('change', () => {
      // an owner is made in its own dialog, with a password; closing it puts the dropdown back
      if (pick.value === 'owner') return ownerDialog(u.email, () => { pick.value = u.role || ''; });
      save(pick.value ? { email: u.email, role: pick.value } : { email: u.email, remove: true });
    });
    return pick;
  };
  const fixed = (u) => u.role === 'owner';
  // Who they send chat as (src/accounts/roles.js chat_as), so a Chat tick never promises more than it gives: a dropdown
  // between their player (the one their email is linked to on Players) and Admin, wherever there's a choice.
  const chatCell = (u) => {
    if (!u.role) return el('span', { class: 'muted', text: '–', title: LA('Not a member, so they can’t chat') });
    if (!u.perms.chat) return el('span', { class: 'muted', text: LA('Chat is off'), title: LA('Tick Chat to let them send chat from the Chat log') });
    const staff = u.role === 'owner' || u.role === 'admin';
    // an owner or admin with no player always sends as Admin: nothing to choose until they have one
    if (staff && !u.player) {
      return el('span', { class: 'role-chat-admin', text: LA('Admin'), title: LA('Owners and admins with no player send as Admin. To chat as a player, link their email to one on Players.') });
    }
    const pick = el('select', { class: 'adm-input', 'aria-label': LA('Who {email} chats as', { email: u.email }) },
      el('option', { value: 'player', text: u.player || LA('Nobody yet') }), el('option', { value: 'admin', text: LA('Admin') }));
    pick.value = u.chat_admin ? 'admin' : 'player';
    pick.title = u.chat_admin ? LA('Their messages show with the yellow Admin tag instead of a name')
      : u.player ? LA('Their messages show as {player}, the player their email is linked to on Players', { player: u.player })
      : LA('They can’t send chat until their email is linked to a player on Players, or they’re set to chat as Admin');
    pick.addEventListener('change', () => save({ email: u.email, chat_as: pick.value }, () => { pick.value = u.chat_admin ? 'admin' : 'player'; }));
    return pick;
  };
  // Reset (back to the role's ticks) and Remove (no longer a member), for anyone but an owner
  const actions = (u) => {
    if (fixed(u)) return null;
    const reset = u.custom ? el('button', { type: 'button', class: 'btn btn-quiet', text: LA('Reset'), title: LA('Back to what the role gives') }) : null;
    reset?.addEventListener('click', () => save({ email: u.email, reset: true }));
    const remove = u.role ? el('button', { type: 'button', class: 'btn btn-quiet role-remove', text: LA('Remove'), 'aria-label': LA('Remove {email}', { email: u.email }) }) : null;
    remove?.addEventListener('click', () => {
      const note = MCS.public
        ? LA('They lose their role and ticks. The server is public, so they can still look, and they become a member again if they choose to use their account here.')
        : LA('They lose their role and ticks, and can’t open the server again unless they have its join password.');
      if (confirm(`${LA('Remove {email} from this server?', { email: u.email })}\n\n${note}`)) save({ email: u.email, remove: true });
    });
    return reset || remove ? el('div', { class: 'role-acts' }, reset, remove) : null;
  };
  const body = d.users.map((u) => {
    const boxes = ROLE_PERMS.map(([key, label]) => {
      const box = el('input', { type: 'checkbox', 'aria-label': LA('{what} for {email}', { what: label, email: u.email }) });
      box.checked = !!u.perms[key];
      box.disabled = fixed(u);
      box.addEventListener('change', () => save({ email: u.email, perms: { ...u.perms, [key]: box.checked } }, () => { box.checked = !box.checked; }));
      return el('td', { class: 'role-box' }, box);
    });
    return el('tr', { class: fixed(u) ? 'role-super' : '' },
      el('td', {},
        el('div', { class: 'role-who' }, el('span', { class: 'adm-ign', text: u.email }),
          u.custom && !fixed(u) ? el('span', { class: 'an-tag', text: LA('Changed') }) : null),
        el('div', { class: 'role-sub muted', text: u.seen ? LA('here {when}', { when: ago(u.seen) }) : LA('hasn’t opened the site') })),
      el('td', {}, roleCell(u)),
      el('td', {}, chatCell(u)),
      ...boxes,
      el('td', {}, serverCell(u)),
      el('td', { class: 'adm-act' }, actions(u)));
  });
  const email = el('input', { class: 'adm-input', type: 'email', placeholder: 'someone@example.org', 'aria-label': LA('Email to add'), autocomplete: 'off' });
  const role = el('select', { class: 'adm-input', 'aria-label': LA('Role') }, el('option', { value: 'member', text: LA('Member') }), el('option', { value: 'mod', text: LA('Mod') }), el('option', { value: 'admin', text: LA('Admin') }),
    site.owner ? el('option', { value: 'owner', text: LA('Owner…') }) : null);
  const add = el('form', { class: 'adm-form role-add' }, email, role, el('button', { type: 'submit', class: 'btn', text: LA('Add') }));
  add.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = email.value.trim().toLowerCase();
    if (!v) return;
    const known = d.users.find((u) => u.email === v && u.role);
    if (known) { toast(LA('{email} is already a member.', { email: v })); return; }
    if (role.value === 'owner') return ownerDialog(v);
    save({ email: v, role: role.value });
  });
  root.replaceChildren(
    el('section', { class: 'card adm-card' },
      el('div', { class: 'card-head' }, el('h2', { text: LA('Roles') }), el('span', { class: 'card-sub', text: LA('changes save instantly') })),
      el('ul', { class: 'adm-note role-list' }, ...[
        [LA('Owner'), LA('everything, and can make other owners. Can’t be changed or removed here.')],
        [LA('Admin'), LA('everything, except making owners')],
        [LA('Mod'), LA('View, Chat and Moderation')],
        [LA('Member'), LA('View and Chat')],
      ].map(([name, what]) => el('li', {}, el('b', { text: name }), el('span', { text: what })))),
      el('p', { class: 'adm-note', text: LA('Liveview controls can run console commands: only for people you’d make an operator.') }),
      el('div', { class: 'adm-table-wrap' }, el('table', { class: 'adm-table role-table' },
        el('thead', {}, el('tr', {},
          el('th', { text: LA('Sign-in') }),
          el('th', { text: LA('Role') }),
          el('th', { text: LA('Chats as'), title: LA('Who their messages from the Chat log come from: their player, or Admin') }),
          ...ROLE_PERMS.map(([, label, title]) => el('th', { class: 'role-box', text: label, title })),
          el('th', { text: LA('Minecraft server'), title: LA('What the server itself lets this account do in Liveview') }),
          el('th', {}))),
        el('tbody', {}, ...body))),
      el('p', { class: 'adm-note', text: LA('Add someone before they’ve signed in, to set what they can do when they do (they sign in with this email on this server):') }),
      add), ...[staffCard()].filter(Boolean));
}

async function showAnalytics() {
  showView('admin');
  adminTab('analytics');
  document.title = `${LA('Analytics')} · ${SITE}`;
  const root = $('#analytics');
  if (!site.admin) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.admin) {
    root.replaceChildren(el('div', { class: 'card empty', text: L('This page is only for admins.') }));
    return;
  }
  const { mode, days } = stats;
  const req = ++stats.req;
  const have = mode === 'page' ? stats.data?.days : stats.server && stats.serverDays; // (the Server view's own `days` is the list of them)
  // what's known already shows at once (and is brought up to date); otherwise the switches stay up while it loads,
  // so another pick needn't wait for it
  if (have === days) { if (root.dataset.mode !== mode) renderAnalytics(); }
  else root.replaceChildren(analyticsControls(), el('div', { class: 'card empty', text: L('Loading…') }));
  if (mode === 'page') {
    const d = await api(`/api/admin/analytics?days=${days}`);
    if (req !== stats.req) return; // something else was picked meanwhile
    stats.data = d;
  } else {
    const to = nowSec();
    const [d, joins, months] = await Promise.all([
      api(`/api/admin/analytics/server?days=${days}&tz=${encodeURIComponent(TZ)}`),
      DUMMY ? null : api(`/api/joins?from=${to - days * 86400}&to=${to}`).catch(() => null),
      loadInsights().catch(() => null), // (the Retention chart is Activity's)
      loadFunnel().catch(() => { fnState.data = null; }), // (it says so in its own card)
    ]);
    if (req !== stats.req) return;
    const again = stats.serverDays === days && root.dataset.mode === mode;
    stats.server = d;
    stats.serverDays = days;
    stats.joins = joins;
    stats.months = months;
    // (the minute's update waits while the funnel's stages are being changed: it would take the field away mid-word)
    if (again && document.activeElement?.closest('.fn-edit')) return;
  }
  renderAnalytics();
}

// The range (both views), Leave out admins (Page only), and at the right the Server/Page switch.
function analyticsControls() {
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': LA('Range') }, ...AN_RANGES.map((n) => {
    const b = el('button', { type: 'button', text: n === 365 ? LA('Year') : LAn(n, '{n} day', '{n} days'), 'aria-pressed': String(stats.days === n) });
    b.addEventListener('click', () => {
      if (stats.days === n) return;
      stats.days = n;
      remember('analyticsDays', String(n));
      showAnalytics().catch((e) => showError(e.message));
    });
    return b;
  }));
  const mode = el('div', { class: 'seg an-mode', role: 'group', 'aria-label': LA('Analytics of') }, ...[
    ['server', LA('Server'), LA('The players on the Minecraft server')],
    ['page', LA('Page'), LA('Visits to this server’s pages on mcstats')],
  ].map(([m, text, title]) => {
    const b = el('button', { type: 'button', text, title, 'aria-pressed': String(stats.mode === m) });
    b.addEventListener('click', () => setAnalyticsMode(m));
    return b;
  }));
  let check = null;
  if (stats.mode === 'page') {
    const box = el('input', { type: 'checkbox' });
    box.checked = stats.noAdmins;
    box.addEventListener('change', () => { stats.noAdmins = box.checked; renderAnalytics(); });
    check = el('label', { class: 'an-check' }, box, ' ' + LA('Leave out admins'));
  }
  return el('div', { class: 'an-controls' }, seg, check, mode);
}
function setAnalyticsMode(m) {
  if (stats.mode === m) return;
  stats.mode = m;
  remember('analyticsMode', m);
  showAnalytics().catch((e) => showError(e.message));
}

const anTile = (label, value, ...sub) => el('div', { class: 'tile' }, el('div', { class: 'tile-label', text: label }), el('div', { class: 'tile-value', text: value }), el('div', { class: 'tile-sub' }, ...sub));
const anRange = () => (stats.days === 365 ? LA('last year') : LA('last {n} days', { n: stats.days }));
const anKey = (color, text) => el('span', {}, el('span', { class: 'key', style: `background:${color}` }), text);
// 0.4, 3.2, 12: a figure that's often under ten, to one decimal while it is
const anAvg = (v) => num(Number(v.toFixed(v < 10 ? 1 : 0)));

function renderAnalytics() {
  $('#analytics').dataset.mode = stats.mode;
  if (stats.mode === 'server') return renderServerAnalytics();
  const d = stats.data;
  if (!d) return;
  const root = $('#analytics');
  // Each visitor is only a number here: the page never gets their email or name (src/admin/analytics.js).
  const rows = d.rows.filter((r) => !(stats.noAdmins && d.visitors[r.v]?.admin));
  const pageName = (p) => (p.startsWith('player:') ? `${LA('Player')} · ${d.players[p.slice(7)] || LA('unknown')}` : { home: LA('Activity'), chat: LA('Chat log'), combat: LA('Combat'), admin: LA('Admin'), live: 'Liveview', advancements: LA('Advancements') }[p] || extensionPages().find((x) => x.id === p)?.title || p);
  const time = (min) => (min < 60 ? LA('{n} min', { n: num(min) }) : LA('{n} h', { n: fmtHours(min / 60) }));
  const dayTs = (day) => Date.parse(`${day}T00:00:00Z`) / 1000;

  // the range's days, oldest first
  const days = [];
  for (let t = dayTs(d.from); t <= dayTs(d.today); t += 86400) days.push(new Date(t * 1000).toISOString().slice(0, 10));
  const byDay = new Map(days.map((x) => [x, { visitors: new Set(), views: 0, minutes: 0 }]));
  const pages = new Map(), people = new Map();
  for (const r of rows) {
    const b = byDay.get(r.day);
    if (b) { b.visitors.add(r.v); b.views += r.views; b.minutes += r.minutes; }
    const p = pages.get(r.page) || pages.set(r.page, { views: 0, minutes: 0, visitors: new Set() }).get(r.page);
    p.views += r.views; p.minutes += r.minutes; p.visitors.add(r.v);
    people.set(r.v, people.get(r.v) || !!r.mobile);
  }
  const total = { views: 0, minutes: 0 };
  for (const r of rows) { total.views += r.views; total.minutes += r.minutes; }
  const newCount = [...people.keys()].filter((v) => d.visitors[v]?.first >= d.from).length;
  const phones = [...people.values()].filter(Boolean).length;

  const range = anRange();
  const tiles = el('div', { class: 'tiles' },
    anTile(LA('Visitors'), num(people.size), newCount ? `${LA('{n} new', { n: num(newCount) })} · ${range}` : range),
    anTile(LA('Page views'), num(total.views), range),
    anTile(LA('Time on the site'), time(total.minutes), people.size ? LA('{time} per visitor', { time: time(Math.round(total.minutes / people.size)) }) : LA('with the page open')),
    anTile(LA('On a phone'), people.size ? `${num(Math.round((phones / people.size) * 100))}%` : '–', LA('{n} of {total} visitors', { n: num(phones), total: num(people.size) })));

  const chart = el('div', { class: 'chart an-chart', id: 'an-page-chart' });
  const legend = el('div', { class: 'legend' }, anKey('var(--series-1)', LA('Visitors')), anKey('var(--series-2)', LA('Page views')));
  const chartCard = el('section', { class: 'card' },
    el('div', { class: 'card-head' }, el('h2', { text: LA('Each day') }), el('span', { class: 'card-sub', text: LA('days in UTC') })), legend, chart);

  const pageRows = [...pages].sort((a, b) => b[1].views - a[1].views || b[1].minutes - a[1].minutes).map(([p, x]) => {
    const name = p.startsWith('player:') ? el('a', { href: `#/player/${p.slice(7)}`, text: pageName(p) }) : pageName(p);
    return el('tr', {}, el('td', {}, name), el('td', { class: 'num', text: num(x.views) }), el('td', { class: 'num', text: num(x.visitors.size) }), el('td', { class: 'num', text: time(x.minutes) }));
  });
  const table = pageRows.length
    ? el('div', { class: 'an-scroll' }, el('table', { class: 'an-table' },
      el('thead', {}, el('tr', {}, ...[LA('Page'), LA('Views'), LA('Visitors'), LA('Time')].map((h, i) => el('th', { class: i ? 'num' : '', text: h })))),
      el('tbody', {}, ...pageRows)))
    : el('div', { class: 'muted adm-empty', text: LA('No visits in this range yet.') });

  root.replaceChildren(analyticsControls(), tiles, chartCard,
    el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', { text: LA('Pages') })), table),
    el('p', { class: 'adm-intro', text: LA('Time is minutes with a page open and visible. Only signed-in visitors count, and who they are isn’t shown.') }));

  const pts = (f) => days.map((x) => ({ t: dayTs(x), v: f(byDay.get(x)) }));
  renderLineChart(chart, {
    key: `analytics:${stats.days}`, from: dayTs(days[0]), to: dayTs(days[days.length - 1]), step: 86400, yScale: (vmax) => {
      const ystep = niceStep(Math.max(1, Math.max(vmax, 10) / 4));
      return { ymax: Math.max(10, Math.ceil(vmax / ystep) * ystep), ystep };
    },
    series: [
      { name: LA('Visitors'), cls: '1', color: 'var(--series-1)', area: true, pts: pts((b) => b.visitors.size) },
      { name: LA('Page views'), cls: '2', color: 'var(--series-2)', pts: pts((b) => b.views) },
    ],
    fmtValue: (v) => num(Math.round(v)),
    fmtTime: (t) => fmtDay(new Date(t * 1000).toISOString().slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric' }),
  });
}

const anCard = (title, sub, ...kids) => el('section', { class: 'card' },
  el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null), ...kids);
const anPct = (x) => (x?.n ? Math.round((x.back / x.n) * 100) : null);
// "2 days", "1.3 days", in the page's language
const anDays = (n) => new Intl.NumberFormat(LOCALE, { style: 'unit', unit: 'day', unitDisplay: 'long', maximumFractionDigits: 1 }).format(n);
// A heading over a few cards, with the question they answer.
const anSection = (title, about) => el('div', { class: 'an-sec' }, el('h2', { text: title }), el('p', { text: about }));

// The Server view. It's laid out by what an admin wants to know: how the server is growing, whether new players stay,
// who is still around weeks later, who the regulars are (and who's slipping away), and when everyone's on. What stands
// out in all that is said in words at the top (anFindings).
function renderServerAnalytics() {
  const d = stats.server;
  if (!d) return;
  const root = $('#analytics');
  const t = d.totals;
  const b = t.before; // the same length of time before the range (up to 90 days), or null
  const days = d.days;
  const range = anRange();
  const pctOf = (a, n) => (n ? Math.round((a / n) * 100) : null);
  // ▲ 12%: how a figure moved from the range before
  const moved = (now, before, show = num) => {
    if (before == null) return null;
    const dir = now > before ? 'up' : now < before ? 'down' : 'flat';
    const text = dir === 'flat' ? L('no change') : before ? `${dir === 'up' ? '▲' : '▼'} ${num(Math.round((Math.abs(now - before) / before) * 100))}%` : LA('none before');
    return el('span', { class: `wk-delta wk-${dir} wk-tone`, title: LA('{n} in the {days} days before', { n: show(before), days: stats.days }) }, text, ' ');
  };
  const avgDay = days.length ? days.reduce((n, x) => n + x.players, 0) / days.length : 0;
  const newShare = pctOf(t.new, t.players);
  const tiles = el('div', { class: 'tiles' },
    anTile(L('Players'), num(t.players), moved(t.players, b?.players), range),
    anTile(L('New players'), num(t.new), moved(t.new, b?.new), newShare == null ? range : LA('{n}% of players', { n: num(newShare) })),
    anTile(LA('On a typical day'), anAvg(avgDay), LA('at most {n} on at once', { n: num(t.peak) })),
    anTile(L('Time played'), LA('{n} h', { n: fmtHours(t.secs / 3600) }), moved(Math.round(t.secs / 3600), b && Math.round(b.secs / 3600), (h) => LA('{n} h', { n: num(h) })),
      t.median_session ? LA('{n} sessions, usually {time}', { n: num(t.sessions), time: dur(t.median_session) }) : range));

  const card = anCard;
  const dayTime = (x) => fmtDay(x.date, { weekday: 'short', month: 'short', day: 'numeric' });
  const dayAt = new Map(days.map((x) => [x.start, x]));

  // who played each day: returning players at the bottom, new ones on top (as on Activity)
  const perDay = el('div', { class: 'chart chart-bars', id: 'an-srv-days' });
  const playersCard = card(LA('Players each day'), `${LA('{n} new', { n: num(t.new) })} · ${range}`,
    el('div', { class: 'legend' }, anKey('var(--series-1)', LA('Returning')), anKey('var(--series-2)', L('New'))), perDay);

  // weekly and monthly active players beside the daily count
  const active = el('div', { class: 'chart an-chart', id: 'an-srv-active' });
  const sticky = (() => {
    const r = days.filter((x) => x.mau).map((x) => x.players / x.mau);
    return r.length ? Math.round((r.reduce((n, v) => n + v, 0) / r.length) * 100) : null;
  })();
  const activeCard = card(LA('Active players'), sticky == null ? null : LA('{n}% of a month’s players play on a typical day', { n: num(sticky) }),
    el('div', { class: 'legend' }, anKey('var(--series-1)', LA('Daily')), anKey('var(--series-2)', LA('Weekly')), anKey('var(--series-3)', LA('Monthly'))), active);

  // the most on at once each day, and how many on average
  const online = el('div', { class: 'chart an-chart', id: 'an-srv-online' });
  const onlineCard = card(LA('Online at once'), LA('at most {n} · {range}', { n: num(t.peak), range }),
    el('div', { class: 'legend' }, anKey('var(--series-1)', LA('Most at once')), anKey('var(--series-2)', LA('On average'))), online);

  // how long sessions last
  const bandNames = [LA('Under 5 min'), LA('5–15 min'), LA('15–30 min'), LA('30 min – 1 h'), LA('1–2 h'), LA('2–4 h'), LA('4 h or more')];
  const counts = d.lengths.counts;
  const most = Math.max(1, ...counts);
  const all = counts.reduce((n, v) => n + v, 0);
  const lengthsCard = card(LA('Session lengths'), t.median_session ? LA('half are shorter than {time}', { time: dur(t.median_session) }) : null,
    all ? el('div', { class: 'an-hbars' }, ...counts.map((n, i) => el('div', { class: 'an-hbar' },
      el('span', { class: 'an-hbar-name', text: bandNames[i] }),
      el('span', { class: 'an-hbar-track', role: 'presentation' }, el('i', { style: `width:${n ? Math.max(1, (n / most) * 100) : 0}%` })),
      el('span', { class: 'num', text: num(n) }),
      el('span', { class: 'num muted', text: `${num(Math.round((n / all) * 100))}%` }))))
      : el('div', { class: 'empty', text: LA('No sessions in this range yet.') }));

  // how often people play, and how much of all the time played each group makes up
  const hb = d.habits;
  const people = hb.bands.reduce((n, x) => n + x.n, 0), hours_ = hb.bands.reduce((n, x) => n + x.secs, 0);
  const mostN = Math.max(1, ...hb.bands.map((x) => x.n));
  const habitsCard = card(LA('How often people play'), people ? LA('half the time played comes from {n} of {total} players', { n: num(hb.half), total: num(people) }) : null,
    people ? el('div', { class: 'an-hbars an-habits' },
      el('span', { class: 'an-hbar-h', text: LA('Days played on') }), el('span'), el('span', { class: 'an-hbar-h num', text: L('Players') }), el('span', { class: 'an-hbar-h num', text: LA('Of the time') }),
      ...hb.bands.map((x) => el('div', { class: 'an-hbar' },
        el('span', { class: 'an-hbar-name', text: x.to >= stats.days && x.from < x.to ? LA('{n} or more', { n: num(x.from) }) : x.from === x.to ? num(x.from) : `${num(x.from)}–${num(x.to)}` }),
        el('span', { class: 'an-hbar-track', role: 'presentation' }, el('i', { style: `width:${x.n ? Math.max(1, (x.n / mostN) * 100) : 0}%` })),
        el('span', { class: 'num', text: num(x.n) }),
        el('span', { class: 'num muted', text: `${num(Math.round((x.secs / Math.max(1, hours_)) * 100))}%` }))))
      : el('div', { class: 'empty', text: LA('No sessions in this range yet.') }));

  // the retention table: each week's (or month's) new players, and the share who played in each one after
  const co = d.cohorts;
  const weekly = co.unit === 'week';
  const level = (v) => (v <= 0 ? 0 : v < 10 ? 1 : v < 25 ? 2 : v < 50 ? 3 : 4);
  const cohortRows = co.list.map((c) => el('tr', {},
    el('th', { scope: 'row', text: weekly ? fmtDay(c.start, { month: 'short', day: 'numeric' }) : fmtDay(`${c.start}-15`, { month: 'short', year: 'numeric' }) }),
    el('td', { class: 'num', text: num(c.n) }),
    ...Array.from({ length: co.after }, (_, i) => {
      const v = c.shares[i];
      if (v === undefined) return el('td', { class: 'an-coh' });
      if (v === null) return el('td', { class: 'an-coh num muted', text: '–' });
      const soFar = i + 1 === c.now;
      return el('td', {
        class: `an-coh an-lv${level(v)}${soFar ? ' an-coh-now' : ''}`,
        title: `${LA('{pct}% of the {n} who joined played in {when}', { pct: num(v), n: num(c.n), when: weekly ? LAn(i + 1, 'the week after', '{n} weeks after') : LAn(i + 1, 'the month after', '{n} months after') })}${soFar ? ` (${LA('so far')})` : ''}`,
        text: `${num(Math.round(v))}%`,
      });
    })));
  // and all of them together, for the weeks (months) that are over
  const every = Array.from({ length: co.after }, (_, i) => {
    let n = 0, sum = 0;
    for (const c of co.list) if (c.shares[i] != null && i + 1 !== c.now) { n += c.n; sum += c.n * c.shares[i]; }
    return n ? sum / n : null;
  });
  if (co.list.length > 1 && every.some((v) => v != null)) {
    cohortRows.push(el('tr', { class: 'an-coh-all' }, el('th', { scope: 'row', text: LA('All of them') }), el('td', { class: 'num', text: num(co.list.reduce((n, c) => n + c.n, 0)) }),
      ...every.map((v) => el('td', { class: v == null ? 'an-coh' : `an-coh an-lv${level(v)}`, text: v == null ? '' : `${num(Math.round(v))}%` }))));
  }
  const cohortCard = card(weekly ? LA('Retention by week joined') : LA('Retention by month joined'),
    weekly ? LA('share of each week’s new players who played in each week after') : LA('share of each month’s new players who played in each month after'),
    co.list.length ? el('div', { class: 'an-scroll' }, el('table', { class: 'an-table an-cohorts' },
      el('thead', {}, el('tr', {},
        el('th', { text: weekly ? LA('Week of') : LA('Month') }), el('th', { class: 'num', text: L('New') }),
        ...Array.from({ length: co.after }, (_, i) => el('th', { class: 'num', text: weekly ? LA('Week {n}', { n: i + 1 }) : LA('Month {n}', { n: i + 1 }) })))),
      el('tbody', {}, ...cohortRows)))
      : el('div', { class: 'empty', text: LA('Nobody has joined in this time yet.') }),
    co.list.length ? el('p', { class: 'reg-note', text: weekly ? LA('Weeks start on Monday. The newest figure in each row can still rise.') : LA('The newest figure in each row can still rise.') }) : null);

  // when they're on: how many on average at each hour of the day
  const hours = el('div', { class: 'chart chart-bars', id: 'an-srv-hours' });
  const busiest = d.hours.reduce((m, v, h) => (v > d.hours[m] ? h : m), 0);
  // (and the quietest, for a restart: the hour with the fewest on in it and around it, so the middle of a quiet night)
  const calm = d.hours.map((_, h) => [-3, -2, -1, 0, 1, 2, 3].reduce((n, o) => n + d.hours[(h + o + 24) % 24] / 2 ** Math.abs(o), 0));
  const quietest = calm.reduce((m, v, h) => (v < calm[m] ? h : m), 0);
  const slotRows = d.slots.list.map((x) => el('li', {},
    el('span', { class: 'an-slot-when', text: anSlot(x) }),
    el('span', { class: 'an-slot-n', text: `${LA('{n} on average', { n: anAvg(x.avg) })} · ${LA('{n} different players', { n: num(x.players) })}` })));
  const hoursCard = card(LA('When players are on'), d.hours[busiest] ? LA('busiest around {hour}, quietest around {quiet}', { hour: hourName(busiest, false), quiet: hourName(quietest, false) }) : null, hours,
    slotRows.length ? el('div', { class: 'an-slots' }, el('h3', { text: LA('Best times for an event') }), el('ol', {}, ...slotRows),
      el('p', { class: 'reg-note', text: LA('From the last {n} days. The quietest hour is best for a restart.', { n: num(d.slots.days) }) })) : null);

  // the addresses they came in by (as on Activity, for admins)
  const joinsBox = el('div', {});
  const joinsCard = card(L('Join addresses'), range, joinsBox);
  if (stats.joins) joinsBox.replaceChildren(...joinsTable(stats.joins, new Map(d.newcomers.hosts.map((h) => [h.host, h]))),
    ...(stats.joins.hosts.length ? [el('p', { class: 'reg-note', text: LA('Came back: new players from that address who were on again within a week.') })] : []));
  else joinsBox.replaceChildren(el('div', { class: 'empty', text: LA('These couldn’t be loaded.') }));

  // how long each month's new players keep coming back (Activity's chart)
  const months = el('div', { class: 'chart ret-chart' }), monthsKey = el('div', { class: 'legend ret-legend' });
  const monthsCard = card(L('Retention'), L('share of each month’s new players still playing, week by week'), monthsKey, months);
  monthsCard.classList.add('ret-card');

  const sharesCard = anSharesCard(d.shares);
  const flowBox = el('div', { class: 'chart', id: 'an-srv-flow' });
  const flowCard = anFlowCard(d.flow, flowBox);
  const began = d.since && days.length && d.since >= Math.min(days[0].start, Date.parse(`${d.newcomers.from}T00:00:00Z`) / 1000, fnState.data?.start ?? Infinity);

  root.replaceChildren(...[analyticsControls(),
    began ? el('p', { class: 'adm-note an-began', text: LA('Sessions start on {date}. Anyone already playing then counts as new that day, so early figures run high.', { date: fmt(d.since, { month: 'short', day: 'numeric', year: 'numeric' }) }) }) : null,
    tiles, anFindings(d),
    anSection(LA('Growth'), LA('Gaining players or losing them?')),
    playersCard,
    el('div', { class: 'grid2' }, flowCard, activeCard),
    anSection(L('New players'), LA('Do they stay, and why?')),
    ...anFunnelCards(),
    el('div', { class: 'grid2' }, anSignalsCard(d.newcomers), anMetCard(d.newcomers)),
    anSection(LA('Who’s still here'), LA('How many keep coming back?')),
    monthsCard,
    cohortCard,
    anSection(LA('Regulars'), LA('Who plays most, and who’s slipping away?')),
    anPeople(d.people),
    sharesCard.card,
    el('div', { class: 'grid2' }, habitsCard, lengthsCard),
    anSection(LA('When and from where'), LA('When is everyone on, and how did they find you?')),
    el('div', { class: 'grid2' }, hoursCard, onlineCard),
    joinsCard,
    el('p', { class: 'adm-intro', text: LA('In this page’s time zone. A player’s other accounts count as them, and hidden players are left out. New means first seen that day.') })].filter(Boolean));

  drawFlow(flowBox, d.flow);
  sharesCard.fill();
  renderRetention(stats.months, months, monthsKey);
  if (!days.length) return;
  const buckets = days.map((x, i) => ({ key: x.date, date: x.date, start: x.start, end: days[i + 1]?.start ?? x.start + 86400 }));
  renderBars(perDay, {
    buckets, vals: days.map((x) => x.players), windowKey: `an-days:${stats.days}`, labels: 'day', dataStart: chartStart(), fmtTick: (v) => num(v),
    split: days.map((x) => (x.players ? [['', (x.players - x.new) / x.players], ['dnew', x.new / x.players]] : null)),
    describe: (i) => {
      const x = days[i];
      return [
        { value: playersOn(x.players, buckets[i].start, buckets[i].end) },
        ...(x.players ? [
          { value: num(x.players - x.new), label: L('returning'), color: 'var(--series-1)' },
          { value: num(x.new), label: L('new'), color: 'var(--series-2)' },
          { label: `${LA('{n} h played', { n: fmtHours(x.secs / 3600) })} · ${LA('at most {n} on at once', { n: num(x.peak) })}` },
        ] : []),
        { label: fmtDay(x.date) },
      ];
    },
  });
  const from = days[0].start, to = days[days.length - 1].start;
  const pts = (f) => days.map((x, i) => ({ t: x.start, v: f(x, i) }));
  const fit = (vmax) => {
    const ystep = niceStep(Math.max(1, vmax) / 4);
    return { ymax: Math.max(ystep * 2, Math.ceil(vmax / ystep) * ystep), ystep };
  };
  const when = (ts) => (dayAt.get(ts) ? dayTime(dayAt.get(ts)) : fmt(ts, { weekday: 'short', month: 'short', day: 'numeric' }));
  renderLineChart(active, {
    key: `an-active:${stats.days}`, from, to, step: 86400, yScale: fit,
    series: [
      { name: LA('played that day'), cls: '1', color: 'var(--series-1)', area: true, pts: pts((x) => x.players) },
      { name: LA('in the 7 days to then'), cls: '2', color: 'var(--series-2)', pts: pts((x) => x.wau) },
      { name: LA('in the 30 days to then'), cls: '3', color: 'var(--series-3)', pts: pts((x) => x.mau) },
    ],
    fmtValue: (v) => num(Math.round(v)), fmtTime: when,
  });
  renderLineChart(online, {
    key: `an-online:${stats.days}`, from, to, step: 86400, yScale: fit,
    series: [
      { name: LA('Most at once'), cls: '1', color: 'var(--series-1)', area: true, pts: pts((x) => x.peak) },
      { name: LA('On average'), cls: '2', color: 'var(--series-2)', pts: pts((x, i) => x.secs / (buckets[i].end - x.start)) },
    ],
    fmtValue: anAvg, fmtTime: when,
  });
  drawHourBars(hours, d.hours);
}

// "Sat, 8 PM – 9 PM": a time of the week (src/admin/engagement.js slots)
const anSlot = (x) => `${DOW_SHOW[x.dow]}, ${hourName(x.hour, false)} – ${hourName((x.hour + 1) % 24, false)}`;

// What stands out: a few sentences picked from everything on the page, the ones an admin could do something about first.
// Each leads to the card it's from. Nothing is said about fewer than a handful of players, where chance is most of it.
function anFindings(d) {
  const out = []; // [tone, words, the card's title]
  const nc = d.newcomers;
  const share = (a, n) => Math.round((a / n) * 100);
  const [joined, stayed, back] = nc.steps;
  if (nc.n >= 10) {
    const pct = share(back, joined), was = nc.before?.n >= 10 ? share(nc.before.steps[2], nc.before.n) : null;
    const vars = { pct: num(pct), was: num(was ?? 0) };
    if (was != null && pct - was >= 5) out.push(['good', LA('{pct}% of new players came back within a week, up from {was}% before.', vars), LA('Which new players come back')]);
    else if (was != null && was - pct >= 5) out.push(['bad', LA('{pct}% of new players came back within a week, down from {was}% before.', vars), LA('Which new players come back')]);
    else out.push(['', LA('{pct}% of new players came back within a week.', vars), LA('Which new players come back')]);
    const left = share(joined - stayed, joined);
    if (left >= 25) out.push(['bad', LA('{pct}% of new players left within ten minutes and weren’t back that week.', { pct: num(left) }), LA('Which new players come back')]);
  }
  // the first day's biggest difference
  const says = {
    company: (v) => LA('New players come back more when somebody is on: {a}%, against {b}% on an empty server.', v),
    chat: (v) => LA('New players who chatted came back more: {a}%, against {b}%.', v),
    died: null,
  };
  const gaps = Object.entries(nc.signals).filter(([k, x]) => says[k] && x.yes.n >= 8 && x.no.n >= 8)
    .map(([k, x]) => [k, anPct(x.yes), anPct(x.no)]).filter(([, a, b]) => a - b >= 10).sort((x, y) => (y[1] - y[2]) - (x[1] - x[2]));
  if (gaps.length) out.push(['good', says[gaps[0][0]]({ a: num(gaps[0][1]), b: num(gaps[0][2]) }), LA('Which new players come back')]);
  const od = d.people.overdue;
  if (od.n) out.push(['warn', LAn(od.n, '{n} regular has been away longer than usual.', '{n} regulars have been away longer than usual.'), LA('Usually on by now')]);
  const f = d.flow.list.filter((x) => !x.now).at(-1);
  if (f && f.lost + f.new + f.back >= 5) {
    const up = f.new + f.back, vars = { a: num(up), b: num(f.lost) };
    out.push([up >= f.lost ? 'good' : 'bad', d.flow.unit === 'week' ? LA('Last week the server gained {a} and lost {b} players.', vars) : LA('Last month the server gained {a} and lost {b} players.', vars), LA('Players gained and lost')]);
  }
  const best = d.slots.list[0];
  if (best && best.players >= 4) out.push(['', LA('Most players are on {when}: a good time for an event.', { when: anSlot(best) }), LA('When players are on')]);
  if (!out.length) return null;
  return anCard(LA('What stands out'), null, el('ul', { class: 'an-finds' }, ...out.slice(0, 6).map(([tone, text, title]) => {
    const b = el('button', { type: 'button', class: `an-find${tone ? ` an-find-${tone}` : ''}` }, el('i', { 'aria-hidden': 'true' }), el('span', { text }), el('span', { class: 'an-find-go', 'aria-hidden': 'true', text: '↓' }));
    b.addEventListener('click', () => { const c = afindCard($('#analytics'), title); if (c) revealAfind(c); });
    return el('li', {}, b);
  })));
}

// ---- How far new players get: a funnel whose stages the admin picks (src/admin/funnel.js says what each one counts) ----
//
// Every stage follows the same people, and its days don't overlap the next one's. People don't go through them in order:
// someone can miss the first week and turn up in the second. So a stage's bar is solid for those who did it and striped
// for those who didn't but did a later one; only what's missing above both has gone.
// Until the admin picks stages of their own, the Worker chooses: the longest of these the server has enough days of data
// for (`auto`). Custom stages are remembered in this browser; one of these isn't, so the page moves on to a longer one by
// itself once there's the data for it.
const FN_PRESETS = [['1,2,4,7', LA('First week')], ['1,7,15', LA('First two weeks')], ['1,7,30', LA('First month')], ['1,7,30,90', LA('Three months')]];
const fnIsPreset = (cuts) => FN_PRESETS.some(([x]) => x === cuts.join());
const FN_PLAIN = { cuts: [1, 7, 30], time: 10, chat: false, often: null };
const FN_MAX = 180, FN_CUTS = 6; // (as in src/admin/funnel.js)
const fnState = { cfg: { ...FN_PLAIN }, auto: true, data: null, days: 0, req: 0, open: false, pick: null, box: null, nums: null };
try {
  const c = JSON.parse(recall('analyticsFunnel') || 'null');
  if (c && typeof c === 'object') {
    fnState.auto = !(Array.isArray(c.cuts) && c.cuts.length && c.cuts.every(Number.isInteger)) || fnIsPreset(c.cuts);
    fnState.cfg = { ...FN_PLAIN, ...c, ...(fnState.auto && { cuts: FN_PLAIN.cuts }) };
  }
} catch {}

// Asks for the funnel as it's set. The stages the Worker made of it are the ones kept.
async function loadFunnel() {
  const { cfg, auto } = fnState, days = stats.days, req = ++fnState.req;
  const q = new URLSearchParams({ days, tz: TZ, ...(!auto && { cuts: cfg.cuts.join() }), time: cfg.time, ...(cfg.chat && { chat: 1 }), ...(cfg.often && { often: `${cfg.often.n}-${cfg.often.within}` }) });
  const d = await api(`/api/admin/analytics/funnel?${q}`);
  if (req !== fnState.req) return; // changed again meanwhile
  Object.assign(fnState, { data: d, cfg: d.cfg, days });
}
async function setFunnel(change, auto = fnState.auto && !change.cuts) {
  const cfg = { ...fnState.cfg, ...change };
  // (a stage about days before a cut that's gone goes to the nearest one there is)
  if (cfg.often && !cfg.cuts.slice(1).includes(cfg.often.within)) {
    const within = cfg.cuts.slice(1).find((c) => c >= cfg.often.n);
    cfg.often = within ? { ...cfg.often, within } : null;
  }
  if (cfg.often) cfg.often = { ...cfg.often, n: Math.min(cfg.often.n, cfg.often.within) };
  fnState.cfg = cfg;
  fnState.auto = auto;
  fnState.pick = null;
  remember('analyticsFunnel', JSON.stringify({ ...cfg, cuts: auto || fnIsPreset(cfg.cuts) ? null : cfg.cuts }));
  drawFunnel(true);
  try { await loadFunnel(); } catch (e) { toast(e.message); }
  drawFunnel();
}

// { from, to } as dates to show, with the year when they aren't both in this one
const fnDates = ({ from, to }) => {
  const year = [from, to].every((x) => Number(x.slice(0, 4)) === new Date().getFullYear()) ? {} : { year: 'numeric' };
  const show = (x) => fmtDay(x, { month: 'short', day: 'numeric', ...year });
  return { from: show(from), to: show(to) };
};
// A stage's name, and the few words under it
function fnName(s, d) {
  if (s.kind === 'joined') { const { from, to } = fnDates(d); return [LA('Joined'), `${from} – ${to}`]; }
  if (s.kind === 'time') return [LA('Played {n} min or more', { n: num(s.min) }), LA('on their first day')];
  if (s.kind === 'chat') return [LA('Said something in chat'), LA('on their first day')];
  if (s.kind === 'often') return [LA('Played on {n} days or more', { n: num(s.n) }), LA('of their first {n}', { n: num(s.within) })];
  return [s.to === null ? LA('Day {n} or later', { n: num(s.from) }) : s.to === s.from ? LA('Day {n}', { n: num(s.from) }) : LA('Days {a}–{b}', { a: num(s.from), b: num(s.to) }), LA('on again')];
}

// Two cards: the funnel, and under it its big figures.
function anFunnelCards() {
  fnState.box = anCard(LA('How far new players get'), null);
  fnState.nums = el('section', { class: 'card fn fn-nums' });
  drawFunnel();
  return [fnState.box, fnState.nums];
}

// The funnel's card: its name and switches in one row, the stages to change under it when asked for, then the chart. And the
// figures' card with it, since they follow the same stages.
function drawFunnel(busy = false) {
  const { box, nums, data: d, cfg } = fnState;
  if (!box) return;
  const at = document.activeElement?.closest?.('[data-fn]')?.dataset.fn; // what's drawn again keeps the focus
  const key = cfg.cuts.join();
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': LA('Stages') }, ...FN_PRESETS.map(([cuts, text]) => {
    const p = d?.presets?.find((x) => x.cuts.join() === cuts);
    const b = el('button', { type: 'button', text, 'data-fn': `p${cuts}`, 'aria-pressed': String(cuts === key), ...(p && !p.ready && { class: 'fn-early', title: LA('Not enough data yet: this needs {n} days of it', { n: num(p.need) }) }) });
    b.addEventListener('click', () => { if (cuts !== key) setFunnel({ cuts: cuts.split(',').map(Number) }); });
    return b;
  }));
  const adjust = el('button', { type: 'button', class: 'btn', 'data-fn': 'adjust', 'aria-expanded': String(fnState.open), text: LA('Adjust stages') });
  adjust.addEventListener('click', () => { fnState.open = !fnState.open; drawFunnel(busy); });
  const body = !d ? el('div', { class: 'empty', text: busy ? L('Loading…') : LA('This didn’t load. Pick the stages again to retry.') })
    : d.n ? fnChart(d) : el('div', { class: 'empty', text: LA('Nobody joined in that time. Try a longer range or earlier stages.') });
  box.classList.add('fn');
  for (const c of [box, nums]) c.setAttribute('aria-busy', String(busy));
  nums.hidden = !d;
  nums.replaceChildren(...(d ? fnNumbers(d) : []));
  box.replaceChildren(...[
    el('div', { class: 'card-head fn-top' }, el('h2', { text: LA('How far new players get') }), seg, adjust),
    fnState.open ? fnEditor(cfg) : null, body,
    d?.n && fnState.pick != null && d.stages[fnState.pick] ? fnPeople(d, fnState.pick) : null].filter(Boolean));
  if (at) box.querySelector(`[data-fn="${at}"]`)?.focus({ preventScroll: true });
}

// ▲ 8: a share against the same one of those who joined in the range before (not for a few players: that's chance)
function fnMoved(pct, was, of, n) {
  const before = of >= 10 && n >= 10 && was != null ? Math.round((was / of) * 100) : pct;
  return before === pct ? null : el('span', { class: `wk-delta wk-tone wk-${pct > before ? 'up' : 'down'}`, title: LA('{pct}% of those who joined in the {days} days before them', { pct: num(before), days: num(stats.days) }), text: `${pct > before ? '▲' : '▼'} ${num(Math.abs(pct - before))}` });
}

// The big figures: of the funnel's new players, how many were on at all from a day on, whichever stages they missed. The
// last one is about other people (everyone who played in the range before), so it's under a heading of its own.
function fnNumbers(d) {
  const says = { 1: LA('came back'), 7: LA('still played a week on'), 15: LA('still played two weeks on'), 30: LA('still played a month on'), 90: LA('still played three months on') };
  const row = (n, of, label, sub, was, wasOf) => {
    const pct = of ? Math.round((n / of) * 100) : null;
    return el('div', { class: 'fn-num' }, el('b', { text: pct == null ? '–' : `${num(pct)}%` }),
      el('span', {}, el('span', { class: 'fn-num-label' }, label, ' ', pct == null ? null : fnMoved(pct, was, wasOf, of)), el('span', { class: 'fn-num-sub', text: of ? sub : LA('Nobody to count yet') })));
  };
  const group = (title, ...rows) => el('div', { class: 'fn-group' }, el('h3', { text: title }), el('div', { class: 'fn-rows' }, ...rows));
  const show = d.since.filter((s, i) => says[s.from] || i === d.since.length - 1);
  const c = stats.server?.carried;
  return [
    group(LAn(d.n, '{n} new player who joined {from} – {to}', '{n} new players who joined {from} – {to}', fnDates(d)),
      ...show.map((s) => row(s.n, d.n, says[s.from] || LA('still played {n} days on', { n: num(s.from) }), LA('{back} of {n} new players', { back: num(s.n), n: num(d.n) }), s.was, d.before))),
    c ? group(LA('Of everyone, new or not'), row(c.back, c.n, LA('back from the {n} days before', { n: num(stats.days) }), LA('{back} of {n} who played then', { back: num(c.back), n: num(c.n) }))) : null].filter(Boolean);
}

function fnChart(d) {
  const st = d.stages, share = (v) => (v / d.n) * 100, pct = (v) => `${num(Math.round(share(v)))}%`;
  const got = st.map((s) => s.here + s.skip); // did this one or a later one
  const list = el('ol', { class: 'fn-stages', style: `--n:${st.length}` }, ...st.map((s, i) => {
    const [name, sub] = fnName(s, d), end = i === st.length - 1;
    const b = el('button', { type: 'button', class: 'fn-stage', 'data-fn': `s${i}`, 'aria-expanded': String(fnState.pick === i), style: `--got:${share(got[i])}%;--next:${share(end ? got[i] : got[i + 1])}%` },
      el('span', { class: 'fn-head' }, el('span', { class: 'fn-name', text: name }), el('span', { class: 'fn-sub', text: sub })),
      el('span', { class: 'fn-fig' }, el('b', { text: pct(s.here) }), el('span', { text: num(s.here) }), i ? fnMoved(Math.round(share(s.here)), s.was, d.before, d.n) : null),
      el('span', { class: 'fn-plot', role: 'presentation' },
        el('span', { class: 'fn-bar' }, el('i', { class: 'fn-here', style: `flex-basis:${share(s.here)}%` }), s.skip ? el('i', { class: 'fn-skip', style: `flex-basis:${share(s.skip)}%` }) : null),
        el('i', { class: end ? 'fn-link fn-link-end' : 'fn-link' })),
      el('span', { class: 'fn-foot' },
        s.skip ? el('span', { text: LA('+{n} missed it', { n: num(s.skip) }) }) : null,
        !end && s.last ? el('span', { text: LA('−{n} last seen here', { n: num(s.last) }) }) : null));
    b.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      showTip(e.clientX, e.clientY, [{ label: name },
        { value: pct(s.here), label: `${LA('Did this stage')} · ${num(s.here)}`, color: 'var(--series-1)' },
        ...(i ? [{ value: pct(s.skip), label: `${LA('Missed it, but did a later one')} · ${num(s.skip)}`, color: 'color-mix(in oklab, var(--series-1) 45%, var(--surface))' },
          { value: pct(d.n - got[i]), label: `${LA('Gone by then')} · ${num(d.n - got[i])}`, color: 'var(--grid)' },
          { value: got[i - 1] ? `${num(Math.round((got[i] / got[i - 1]) * 100))}%` : '–', label: LA('of those who got to the stage before got this far') }] : [])]);
    });
    b.addEventListener('pointerleave', hideTip);
    b.addEventListener('click', () => { closeTip(); fnState.pick = fnState.pick === i ? null : i; drawFunnel(); });
    return el('li', {}, b);
  }));
  const key = (cls, text) => el('span', {}, el('span', { class: `key ${cls}` }), text);
  return el('div', { class: 'fn-chart' }, el('div', { class: 'fn-scroll' }, list),
    el('div', { class: 'legend' }, key('fn-key-here', LA('Did this stage')), key('fn-key-skip', LA('Missed it, but did a later one')), key('fn-key-gone', LA('Gone by then')),
      el('span', { class: 'fn-hint', text: LA('Pick a stage to see who') })));
}

// Who's behind a stage: the newest of those who weren't seen after it, and of those who missed it and came back.
function fnPeople(d, i) {
  const s = d.stages[i], end = i === d.stages.length - 1;
  const col = (title, n, list, none) => el('div', {}, el('h3', { text: `${title} · ${num(n)}` }),
    ...(list.length ? list.slice(0, 5).map((p) => anPerson(p, LA('joined {date}', { date: fmt(p.joined, { month: 'short', day: 'numeric' }) }), dur(p.secs), LA('Time played since they joined'))) : [el('p', { class: 'reg-note', text: none })]),
    n > 5 ? el('p', { class: 'reg-note', text: LA('The {n} who joined last.', { n: num(5) }) }) : null);
  return el('div', { class: 'fn-people', 'aria-label': fnName(s, d)[0], role: 'group' },
    col(end ? LA('Got this far') : LA('Not seen after this'), s.last, s.names.last, LA('Everyone who got here went on.')),
    i && !end ? col(LA('Missed it, but did a later one'), s.skip, s.names.skipped, LA('Nobody.')) : null);
}

// The stages, to change. The days are stretches that always join up: moving where one ends moves where the next begins, so
// none can overlap or leave a gap.
function fnEditor(cfg) {
  const { cuts, time, chat, often } = cfg;
  const number = (id, value, min, max, label, set) => {
    const n = el('input', { type: 'number', class: 'adm-input fn-n', 'data-fn': id, min: String(min), max: String(max), step: '1', inputmode: 'numeric', value: String(value), 'aria-label': label });
    n.addEventListener('change', () => {
      const v = Math.round(Number(n.value));
      if (!n.value || !Number.isFinite(v)) { n.value = String(value); return; }
      n.value = String(Math.max(min, Math.min(max, v)));
      if (Number(n.value) !== value) set(Number(n.value));
    });
    return n;
  };
  const stretch = cuts.map((from, i) => {
    const end = i === cuts.length - 1;
    const drop = el('button', { type: 'button', class: 'btn btn-quiet fn-x', 'data-fn': `x${i}`, text: '×', title: LA('Join with the stage beside it'), 'aria-label': LA('Join with the stage beside it') });
    drop.addEventListener('click', () => setFunnel({ cuts: cuts.filter((_, j) => j !== (end ? i : i + 1)) }));
    return el('li', {}, ...(end ? [el('span', { text: LA('Day {n} or later', { n: num(from) }) })]
      : LAparts('Days {a} to {b}', { a: num(from), b: number(`e${i}`, cuts[i + 1] - 1, from, (cuts[i + 2] ?? FN_MAX + 1) - 2, LA('Last day of this stage'), (v) => setFunnel({ cuts: cuts.map((c, j) => (j === i + 1 ? v + 1 : c)) })) })),
    cuts.length > 1 ? drop : null);
  });
  const next = [2, 4, 7, 14, 30, 60, 90, 120, FN_MAX].find((c) => c > cuts.at(-1));
  const add = el('button', { type: 'button', class: 'btn', 'data-fn': 'add', text: LA('Add a stage'), disabled: !next || cuts.length >= FN_CUTS ? '' : null });
  add.addEventListener('click', () => setFunnel({ cuts: [...cuts, next] }));
  const check = (id, on, set, ...words) => {
    const box = el('input', { type: 'checkbox', 'data-fn': id });
    box.checked = on;
    box.addEventListener('change', () => set(box.checked));
    return el('label', { class: 'fn-check' }, box, el('span', {}, ...words));
  };
  const within = often?.within ?? cuts.slice(1).find((c) => c >= 3) ?? cuts[1];
  const least = often?.n ?? Math.min(3, within ?? 3);
  const pick = el('select', { class: 'adm-input', 'data-fn': 'within', 'aria-label': LA('Counted over their first days') }, ...cuts.slice(1).map((c) => el('option', { value: String(c), text: num(c), selected: c === within ? '' : null })));
  pick.addEventListener('change', () => setFunnel({ often: { n: least, within: Number(pick.value) } }));
  const reset = el('button', { type: 'button', class: 'btn btn-quiet', 'data-fn': 'reset', text: LA('Reset') });
  reset.addEventListener('click', () => setFunnel({ ...FN_PLAIN }, true));
  return el('div', { class: 'fn-edit' },
    el('div', {}, el('h3', { text: LA('Days since they joined') }), el('ol', { class: 'fn-cuts' }, ...stretch), el('div', { class: 'fn-acts' }, add, reset)),
    el('div', {}, el('h3', { text: LA('Other stages') }), el('div', { class: 'fn-checks' },
      check('time', !!time, (on) => setFunnel({ time: on ? 10 : 0 }), ...LAparts('Played {n} minutes or more on their first day', { n: number('min', time || 10, 1, 600, LA('Minutes'), (v) => setFunnel({ time: v })) })),
      check('chat', chat, (on) => setFunnel({ chat: on }), LA('Said something in chat on their first day')),
      cuts.length > 1 ? check('often', !!often, (on) => setFunnel({ often: on ? { n: least, within } : null }), ...LAparts('Played on {n} different days or more of their first {days}', {
        n: number('least', least, 2, within, LA('Days'), (v) => setFunnel({ often: { n: v, within } })), days: pick })) : null)),
    el('p', { class: 'reg-note fn-note', text: LA('Everyone counted has had a whole week in the last stage, so earlier stages follow newer players. Day 1 is the day after they joined.') }));
}

// Which new players come back: everyone who joined over a stretch of days, split by what their first day had in it, and the
// share of each part who came back within a week. A sentence says who they are, and a line through every bar is all of them
// together, so each part reads as better or worse than usual.
function anSignalsCard(nc) {
  const s = nc.signals;
  const bandNames = [LA('Under 5 min'), LA('5–10 min'), LA('10–30 min'), LA('30 min – 1 h'), LA('1–2 h'), LA('2 h or more')];
  const title = LA('Which new players come back');
  const all = { n: nc.n, back: nc.steps[2] };
  if (!nc.n) return anCard(title, null, el('div', { class: 'empty', text: LA('Nobody to count yet') }));
  const few = 5, enough = 10; // fewer than these: no share, and nothing said about the difference
  const split = [
    [LA('Was anyone on when they joined?'), [[LA('Somebody was'), s.company.yes], [LA('Nobody was'), s.company.no]]],
    [LA('Did they say something in chat?'), [[LA('Chatted'), s.chat.yes], [LA('Didn’t chat'), s.chat.no]]],
    [LA('Did they die?'), [[LA('Died'), s.died.yes], [LA('Didn’t die'), s.died.no]]],
    // (a question nobody answered one way says nothing: no chat at all may only mean it isn't recorded)
  ].filter(([, rows]) => rows.every(([, x]) => x.n));
  // How far apart the two answers are, in points: -1 when that could just as well be chance (more often than one time in ten,
  // for two shares of so many players).
  const apart = ([, [[, a], [, b]]]) => {
    if (Math.min(a.n, b.n) < enough) return -1;
    const p = (a.back + b.back) / (a.n + b.n), gap = Math.abs(a.back / a.n - b.back / b.n);
    return gap < 0.05 || gap > 1.64 * Math.sqrt(p * (1 - p) * (1 / a.n + 1 / b.n)) ? Math.round(gap * 100) : -1;
  };
  split.sort((a, b) => apart(b) - apart(a)); // what differs most first
  const says = (g) => { const v = apart(g); return v < 0 ? LA('too few players to tell') : v >= 15 ? LA('big difference') : v >= 5 ? LA('some difference') : LA('little difference'); };
  const groups = [...split.map((g) => [...g, says(g), apart(g) >= 15]),
    [LA('How long did they play that day?'), nc.stayed.list.map((x, i) => [bandNames[i], x]).filter(([, x]) => x.n), null]].filter(([, rows]) => rows.length);
  const usual = anPct(all);
  const top = Math.max(10, usual, ...groups.flatMap(([, rows]) => rows.map(([, x]) => (x.n >= few ? anPct(x) : 0))));
  const row = ([name, x]) => {
    const pct = x.n >= few ? anPct(x) : null;
    return el('div', { class: 'an-hbar' },
      el('span', { class: 'an-hbar-name', text: name }),
      el('span', { class: 'an-hbar-track', role: 'presentation' }, el('i', { style: `width:${pct ? Math.max(1, (pct / top) * 100) : 0}%` })),
      el('span', { class: 'num an-sig-pct', text: pct == null ? '–' : `${num(pct)}%` }),
      el('span', { class: 'num muted', text: LA('{back} of {n}', { back: num(x.back), n: num(x.n) }) }));
  };
  const { from, to } = fnDates(nc);
  return anCard(title, null,
    el('div', { class: 'an-sig-lead' }, el('b', { text: `${num(usual)}%` }),
      el('p', { text: LAn(nc.n, '{back} of the {n} new player who joined {from} – {to} came back within a week.', '{back} of the {n} new players who joined {from} – {to} came back within a week.', { back: num(all.back), from, to }) })),
    el('p', { class: 'an-whose' }, LA('Here are the same players, split by their first day. Each bar is the share of that group who came back.'), ' ',
      el('span', { class: 'an-sig-key' }, el('i', { 'aria-hidden': 'true' }), `${LA('All of them')}: ${num(usual)}%`)),
    ...groups.map(([q, rows, said, big]) => el('div', { class: 'an-sig', style: `--usual:${usual / top}` },
      el('h3', {}, q, said ? el('span', { class: big ? 'an-sig-big' : null, text: said }) : null), el('div', { class: 'an-hbars' }, ...rows.map(row)))),
    el('p', { class: 'reg-note', text: `${LA('Only players who have had a full week to come back are counted.')} ${LA('These go together; one may not cause the other. A dash is fewer than {n} players.', { n: few })}` }));
}

// ---- Who the playtime comes from: how much of it the players who play most make up (src/admin/engagement.js shares) ----
//
// The line starts at whoever played most and adds one player at a time: at 50 it's the share the top 50 make up together.
// The dashed line is what it would be if everyone had played for as long as each other.
const SHARE_MARKS = [1, 5, 10, 25, 50, 100, 250, 500, 1000]; // (MARKS there: the answer always has these)
const shareState = { days: 30 };
// The share of a span's playtime its top n made up, from the points there are.
function shareOf(x, n) {
  const i = x.top.findIndex(([k]) => k >= n);
  if (i < 0) return 1;
  const [k, v] = x.top[i], [k0, v0] = x.top[i - 1] ?? [0, 0];
  return (v0 + ((v - v0) * (n - k0)) / (k - k0)) / Math.max(1, x.secs);
}
function anSharesCard(list) {
  const card = anCard(LA('Who the playtime comes from'), null);
  const names = { 1: LA('Daily'), 7: LA('Weekly'), 30: LA('Monthly') };
  const span = (x) => (x.days === 1 ? L('Last {n} hours', { n: num(24) }) : L('Last {n} days', { n: num(x.days) }));
  const chart = el('div', { class: 'chart', id: 'an-srv-shares' });
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': LA('Who the playtime comes from') }, ...list.map((x) => {
    const b = el('button', { type: 'button', text: names[x.days], title: span(x) });
    b.addEventListener('click', () => { shareState.days = x.days; fill(); });
    return b;
  }));
  card.querySelector('.card-head').append(seg);
  const sub = el('span', { class: 'card-sub' });
  card.querySelector('h2').after(sub);
  const lead = el('p', { class: 'an-share-lead' }), body = el('div', { class: 'an-share' });
  card.append(lead, body);
  const pct = (v) => `${num(Math.round(v * 100))}%`;
  function fill() {
    const x = list.find((s) => s.days === shareState.days) ?? list.at(-1);
    [...seg.children].forEach((b, i) => b.setAttribute('aria-pressed', String(list[i] === x)));
    sub.textContent = span(x);
    lead.hidden = !x.players;
    if (!x.players) { body.replaceChildren(el('div', { class: 'empty', text: LA('Nobody played in this time.') })); return; }
    const marks = SHARE_MARKS.filter((n) => n < x.players);
    // the group the sentence is about: whichever comes nearest to half of it all
    const about = marks.length ? marks.reduce((m, n) => (Math.abs(shareOf(x, n) - 0.5) < Math.abs(shareOf(x, m) - 0.5) ? n : m)) : x.players;
    lead.replaceChildren(el('b', { text: pct(shareOf(x, about)) }), el('span', { text: LAn(about, 'of the playtime is from the top player, out of {total}', 'of the playtime is from the top {n} players, out of {total}', { total: num(x.players) }) }));
    const rows = marks.slice(-6);
    body.replaceChildren(
      el('div', {}, el('div', { class: 'legend' }, anKey('var(--series-1)', LA('Share of the playtime')), el('span', {}, el('span', { class: 'key an-share-even' }), LA('If everyone played equally'))), chart),
      el('div', { class: 'an-hbars' },
        el('span', { class: 'an-hbar-h', text: L('Players') }), el('span'), el('span', { class: 'an-hbar-h num', text: LA('Of the time') }), el('span', { class: 'an-hbar-h num', text: LA('Hours') }),
        ...[...rows, x.players].map((n) => el('div', { class: 'an-hbar' },
          el('span', { class: 'an-hbar-name', text: n === x.players ? LA('All of them') : LAn(n, 'Top player', 'Top {n} players') }),
          el('span', { class: 'an-hbar-track', role: 'presentation' }, el('i', { style: `width:${shareOf(x, n) * 100}%` })),
          el('span', { class: 'num', text: pct(shareOf(x, n)) }),
          el('span', { class: 'num muted', text: fmtHours((shareOf(x, n) * x.secs) / 3600) })))));
    drawShares(chart, x, about);
  }
  return { card, fill };
}
function drawShares(root, x, about) {
  const draw = () => {
    root.replaceChildren();
    const W = Math.max(240, root.clientWidth), H = root.clientHeight || 240;
    const m = { l: 40, r: 12, t: 10, b: 24 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const at = (n) => m.l + (n / x.players) * pw, y = (v) => m.t + (1 - v) * ph;
    const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': LA('Who the playtime comes from') });
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v ? 'gridline' : 'baseline' }));
      const tx = sv('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' });
      tx.textContent = `${num(v * 100)}%`;
      svg.append(tx);
    }
    const step = Math.max(1, niceStep(x.players / Math.max(2, Math.floor(pw / 70))));
    for (let n = step; n <= x.players; n += step) {
      const tx = sv('text', { x: at(n), y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
      tx.textContent = num(n);
      keepInside(tx, at(n), W);
      svg.append(tx);
    }
    const line = [[0, 0], ...x.top].map(([n, s]) => `${at(n).toFixed(1)},${y(s / Math.max(1, x.secs)).toFixed(1)}`).join('L');
    svg.append(sv('path', { d: `M${line}L${at(x.players)},${y(0)}L${at(0)},${y(0)}Z`, class: 'an-share-area' }),
      sv('line', { x1: at(0), y1: y(0), x2: at(x.players), y2: y(1), class: 'an-share-diag' }),
      sv('path', { d: `M${line}`, class: 'an-share-line' }));
    // the group the sentence above is about, and under the pointer whichever it's on
    const mark = (n, cls) => {
      const g = sv('g', { class: cls });
      g.append(sv('line', { x1: at(n), x2: at(n), y1: y(shareOf(x, n)), y2: y(0) }), sv('rect', { x: at(n) - 4, y: y(shareOf(x, n)) - 4, width: 8, height: 8 }));
      return g;
    };
    svg.append(mark(about, 'an-share-mark'));
    let over = null;
    const hit = sv('rect', { x: m.l, y: m.t, width: pw, height: ph, fill: 'transparent' });
    const off = () => { over?.remove(); over = null; hideTip(); };
    const show = (e) => {
      const n = Math.max(1, Math.min(x.players, Math.round(((e.clientX - svg.getBoundingClientRect().left - m.l) / pw) * x.players)));
      const v = shareOf(x, n);
      over?.remove();
      over = mark(n, 'an-share-over');
      hit.before(over);
      showTip(e.clientX, e.clientY, [{ value: `${num(Math.round(v * 100))}%`, label: LA('Share of the playtime'), color: 'var(--series-1)' },
        { value: LAn(n, 'Top player', 'Top {n} players'), label: LA('{pct}% of all {total}', { pct: num(Number(((n / x.players) * 100).toFixed(n / x.players < 0.1 ? 1 : 0))), total: num(x.players) }) },
        { label: LA('{n} h played', { n: fmtHours((v * x.secs) / 3600) }) }]);
    };
    hit.addEventListener('pointermove', show);
    hit.addEventListener('pointerdown', show);
    hit.addEventListener('pointerleave', off);
    svg.append(hit);
    root.append(svg);
  };
  redraws.set(root, draw);
  draw();
}

// A player in one of the lists: their head and name, a line about them, and a figure. (As Regulars who stopped.)
function anPerson(p, line, figure, title) {
  knownNames.set(p.uuid, p.name);
  const a = el('a', { class: 'reg-row', href: `#/player/${p.uuid}` },
    headImg(p.name, 24, { width: 24, height: 24, class: 'reg-head' }),
    el('span', { class: 'reg-who' }, teamName(el('span', { class: 'reg-name', text: shownName(p.name) }), p.name), el('span', { class: 'reg-when', text: line })),
    el('span', { class: 'reg-time num', title, text: figure }));
  a.addEventListener('pointerenter', () => prefetchPlayer(p.uuid));
  return a;
}

// Who new players met on their first visit, and how many of those came back: often the ones who make people feel welcome.
function anMetCard(nc) {
  return anCard(LA('Who new players meet'), null,
    ...(nc.met.length ? nc.met.map((p) => anPerson(p, LA('on with {n} new players', { n: num(p.n) }), LA('{n} came back', { n: num(p.back) }), null))
      : [el('div', { class: 'empty', text: LA('Nobody has been on with three new players in this time.') })]),
    el('p', { class: 'reg-note', text: LA('On together for five minutes or more of a new player’s first visit.') }));
}

// Three lists of names: the regulars to miss, the new players to encourage and the ones to welcome back.
function anPeople(p) {
  const list = (title, x, none, note, line, timeTitle) => anCard(title, x.n ? num(x.n) : null,
    ...(x.list.length ? x.list.map((r) => anPerson(r, line(r), dur(r.secs), timeTitle)) : [el('div', { class: 'empty', text: none })]),
    el('p', { class: 'reg-note', text: note }));
  const month = LA('Time played in the last 30 days');
  return el('div', { class: 'an-three' },
    list(LA('Usually on by now'), p.overdue, LA('No regulars are away for longer than usual.'),
      LA('Regulars on a longer break than usual, up to 30 days.'),
      (r) => LA('Away {away}, usually {usual} between visits', { away: anDays(r.away), usual: anDays(r.every) }), L('Time played in their last 30 days on')),
    list(LA('Becoming regulars'), p.rising, LA('No new players on three days or more yet.'),
      LA('Joined in the last 30 days, on three days or more.'),
      (r) => LA('On {days} so far, joined {ago}', { days: anDays(r.days), ago: ago(r.joined) }), month),
    list(LA('Back after a break'), p.returned, LA('Nobody has come back from a long break this week.'),
      LA('On in the last 7 days after three weeks or more away.'),
      (r) => LA('Was away {away}', { away: anDays(r.gap) }), month));
}

// Players gained and lost: each week's (month's) players over the line, by where they came from, and under it the ones
// from the week before who weren't on.
function anFlowCard(f, box) {
  const weekly = f.unit === 'week';
  const last = f.list.filter((x) => !x.now).at(-1);
  const net = last ? last.new + last.back - last.lost : 0;
  return anCard(LA('Players gained and lost'), last ? (weekly ? LA('{n} last week', { n: `${net > 0 ? '+' : net < 0 ? '−' : ''}${num(Math.abs(net))}` }) : LA('{n} last month', { n: `${net > 0 ? '+' : net < 0 ? '−' : ''}${num(Math.abs(net))}` })) : null,
    el('div', { class: 'legend' }, anKey('var(--series-1)', LA('Stayed on')), anKey('var(--series-3)', LA('Back again')), anKey('var(--series-2)', L('New')), anKey('var(--critical)', LA('Lost'))),
    f.list.length ? box : el('div', { class: 'empty', text: LA('This needs two whole weeks of players.') }),
    el('p', { class: 'reg-note', text: weekly ? LA('Lost: on the week before but not this one. Weeks start on Monday.') : LA('Lost: on the month before but not this one.') }));
}
function drawFlow(root, f) {
  if (!f.list.length) return;
  const weekly = f.unit === 'week';
  const parts = [['kept', 'var(--series-1)'], ['back', 'var(--series-3)'], ['new', 'var(--series-2)']];
  const lostOf = (x) => (x.now ? 0 : x.lost);
  const name = (x) => (weekly ? fmtDay(x.start, { month: 'short', day: 'numeric' }) : fmtDay(`${x.start}-15`, { month: 'short' }));
  const draw = () => {
    root.replaceChildren();
    const W = Math.max(260, root.clientWidth), H = root.clientHeight || 240;
    const m = { l: 34, r: 4, t: 10, b: 24 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const up = Math.max(1, ...f.list.map((x) => x.kept + x.back + x.new)), down = Math.max(0, ...f.list.map(lostOf));
    const step = Math.max(1, niceStep((up + down) / 5));
    const hi = Math.ceil(up / step) * step, lo = Math.ceil(down / step) * step;
    const y = (v) => m.t + ((hi - v) / (hi + lo)) * ph;
    const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': LA('Players gained and lost') });
    for (let v = -lo; v <= hi; v += step) {
      if (v) svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'gridline' }));
      const tx = sv('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' });
      tx.textContent = v < 0 ? `−${num(-v)}` : num(v);
      svg.append(tx);
    }
    const slot = pw / f.list.length, bw = Math.min(28, slot * 0.7);
    const every = Math.ceil(46 / slot);
    f.list.forEach((x, i) => {
      const cx = m.l + slot * (i + 0.5);
      let at = 0;
      for (const [k, color] of parts) {
        if (!x[k]) continue;
        const a = y(at + x[k]), b = y(at);
        // (2px of the panel between one part and the next)
        svg.append(sv('rect', { x: cx - bw / 2, y: a, width: bw, height: Math.max(1, b - a - (at ? 2 : 0)), style: `fill:${color}`, class: x.now ? 'an-flow-now' : '' }));
        at += x[k];
      }
      const lost = lostOf(x);
      if (lost) svg.append(sv('rect', { x: cx - bw / 2, y: y(0) + 1, width: bw, height: Math.max(1, y(-lost) - y(0) - 1), style: 'fill:var(--critical)' }));
      if ((f.list.length - 1 - i) % every === 0) {
        const tx = sv('text', { x: cx, y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
        tx.textContent = name(x);
        keepInside(tx, cx, W);
        svg.append(tx);
      }
      const hit = sv('rect', { x: m.l + slot * i, y: m.t, width: slot, height: ph, fill: 'transparent' });
      const show = (e) => showTip(e.clientX, e.clientY, [
        { value: Ln(x.kept + x.back + x.new, '{n} player', '{n} players') },
        { value: num(x.new), label: L('new'), color: 'var(--series-2)' },
        { value: num(x.back), label: LA('back after missing one or more'), color: 'var(--series-3)' },
        { value: num(x.kept), label: weekly ? LA('also on the week before') : LA('also on the month before'), color: 'var(--series-1)' },
        ...(x.now ? [] : [{ value: num(x.lost), label: LA('lost'), color: 'var(--critical)' }]),
        { label: `${weekly ? LA('Week of') + ' ' : ''}${name(x)}${x.now ? ` (${LA('so far')})` : ''}` },
      ]);
      hit.addEventListener('pointermove', show);
      hit.addEventListener('pointerdown', show);
      hit.addEventListener('pointerleave', hideTip);
      svg.append(hit);
    });
    svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));
    root.append(svg);
  };
  redraws.set(root, draw);
  draw();
}

// Average players on at each hour of the day, as 24 bars (the hours in the server's time zone).
function drawHourBars(root, vals) {
  const draw = () => {
    root.replaceChildren();
    const W = Math.max(260, root.clientWidth), H = root.clientHeight || 200;
    const m = { l: 34, r: 4, t: 10, b: 24 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const top = Math.max(0, ...vals);
    const ystep = top > 0 ? niceStep(top / 4) : 1;
    const ymax = top > 0 ? Math.ceil(top / ystep) * ystep : 4;
    const y = (v) => m.t + ph - (v / ymax) * ph;
    const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': LA('Players on at each hour of the day, on average') });
    for (let v = 0; v <= ymax + 1e-9; v += ystep) {
      if (v) svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'gridline' }));
      const tx = sv('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' });
      tx.textContent = anAvg(v);
      svg.append(tx);
    }
    svg.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));
    const slot = pw / 24;
    const bw = Math.min(28, slot - Math.max(2, slot * 0.25));
    const every = slot >= 30 ? 1 : slot >= 16 ? 3 : 6;
    vals.forEach((v, h) => {
      const cx = m.l + slot * (h + 0.5);
      const top = y(v), base = y(0);
      if (base - top > 0.5) {
        const x0 = cx - bw / 2, x1 = cx + bw / 2, rr = Math.min(4, base - top, bw / 2);
        svg.append(sv('path', { d: `M${x0},${base}V${top + rr}Q${x0},${top} ${x0 + rr},${top}H${x1 - rr}Q${x1},${top} ${x1},${top + rr}V${base}Z`, class: 'dbar' }));
      }
      if (h % every === 0) {
        const tx = sv('text', { x: cx, y: H - 6, 'text-anchor': 'middle', class: 'axis-text' });
        tx.textContent = hourName(h, true);
        svg.append(tx);
      }
      const hit = sv('rect', { x: m.l + slot * h, y: m.t, width: slot, height: ph, fill: 'transparent' });
      const show = (e) => showTip(e.clientX, e.clientY, [{ value: LA('{n} on average', { n: anAvg(v) }) }, { label: `${hourName(h, false)} – ${hourName((h + 1) % 24, false)}` }]);
      hit.addEventListener('pointermove', show);
      hit.addEventListener('pointerdown', show);
      hit.addEventListener('pointerleave', hideTip);
      svg.append(hit);
    });
    root.append(svg);
  };
  redraws.set(root, draw);
  draw();
}

// Runs one of the things that happen at once, then reloads the lists. Unsaved changes stay as they are.
async function adminDo(body, done) {
  if (admin.busy) return;
  admin.busy = true;
  $('#admin').classList.add('adm-busy');
  try {
    await adminPost(body);
    if (done) toast(done);
    admin.data = await api('/api/admin');
    admin.loadedAt = Date.now();
  } catch (err) {
    if (err instanceof DbLimitError) showError(err.message);
    toast(err.message, { error: true });
  } finally {
    admin.busy = false;
    $('#admin').classList.remove('adm-busy');
    renderAdmin();
  }
}

// Save: every part of the draft that differs from what's saved, in one request (all of it or none).
// Whether it was saved.
async function adminSave() {
  if (admin.busy || !admin.draft) return false;
  const changes = adminChanges();
  const d = admin.draft;
  const body = { action: 'config.save' };
  if (changes.teams.length) body.teams = d.teams.map(({ id, name, short, color, bar, middle, chart, activity, activity_with }) => ({ id, name, short, color, bar, middle, chart, activity, activity_with }));
  if (changes.roster.length) body.roster = d.roster.map(({ ign, team, egg, name }) => ({ ign, team, egg: egg || null, name: name || '' }));
  if (changes.history.length) body.history = d.history.map(({ ign, team, until }) => ({ ign, team, until }));
  if (changes.hidden.length) body.hidden = d.hidden.map(({ name, note }) => ({ name, note: note || null }));
  if (changes.aliases.length) body.aliases = d.aliases.map(({ alias, name }) => ({ alias, name }));
  if (changes.emails.length) body.emails = d.emails.map(({ email, ign }) => ({ email, ign }));
  if (Object.keys(body).length === 1) return true;
  admin.busy = true;
  $('#admin').classList.add('adm-busy');
  renderAdminBar();
  let ok = false;
  try {
    await adminPost(body);
    admin.data = await api('/api/admin');
    admin.loadedAt = Date.now();
    admin.draft = adminDraftFrom(admin.data);
    await reloadRoster();
    toast(LA('Saved'));
    ok = true;
  } catch (err) {
    if (err instanceof DbLimitError) showError(err.message);
    toast(LA('Not saved: {why}', { why: err.message }), { error: true, ms: 6000 });
  } finally {
    admin.busy = false;
    $('#admin').classList.remove('adm-busy');
    if (ADMIN_SECTIONS[admin.tab][0] === 'admin') renderAdmin();
    else renderAdminBar();
  }
  return ok;
}

async function reloadRoster() {
  const r = await api('/api/roster');
  roster.clear();
  rosterAliases.clear();
  for (const a of r.aliases || []) rosterAliases.set(a.alias.toLowerCase(), a.name.toLowerCase());
  for (const p of r.players || []) roster.set(p.ign.toLowerCase(), p);
  setTeams(r.teams, r.players);
  setTeamHistory(r.history);
  syncHeatToggle();
  syncTlTeamToggle();
}

// A field that was typed in changes the draft without redrawing the page, so the click that took the
// focus away still lands on what it was aimed at; the page is redrawn right after that click (or at
// once, when the focus left by keyboard).
let admPointerDown = false;
document.addEventListener('pointerdown', () => { admPointerDown = true; }, true);
for (const type of ['pointerup', 'pointercancel']) {
  document.addEventListener(type, () => {
    admPointerDown = false;
    if (admin.stale) setTimeout(adminRedrawIfStale, 0);
  }, true);
}
function adminRedrawIfStale() {
  if (admin.stale && !admin.busy && !$('#view-admin').hidden && !$('#admin').hidden) renderAdmin();
}
function adminEdited() {
  admin.stale = true;
  renderAdminBar();
  if (!admPointerDown) setTimeout(adminRedrawIfStale, 0);
}

const IGN_OK = /^[A-Za-z0-9_.]{1,32}$/; // (src/admin/admin.js IGN_RE; the dot is for Bedrock players' names)
const EMAIL_OK = /^[^\s@"'<>,;]{1,64}@[^\s@"'<>,;]{1,180}\.[^\s@"'<>,;]{2,}$/;
const playerHref = (name) => `#/admin/players/${encodeURIComponent(name)}`;

// Admin → Mod and commands: a switch was clicked. Saved at once (POST /api/admin/server, src/admin/serveradmin.js);
// the mod hears straight away if it's connected, and the Activity page's box follows on this page.
async function commandsSave(body, fk, done, game = false) {
  if (admin.cmdBusy || !admin.data?.commands) return;
  admin.cmdBusy = true;
  try {
    const res = await fetch('/api/admin/server', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const r = await res.json().catch(() => null);
    if (!res.ok || !r?.commands) throw new Error(r?.error || LA('The server answered {status}.', { status: res.status }));
    const c = admin.data.commands = { ...admin.data.commands, ...r.commands };
    MCS.commands = r.commands;
    if (srv.data) srv.data.commands = r.commands;
    renderCommands();
    const where = !game ? '' : c.supported === false ? ' · ' + LA('in game once the mod is {version} or newer', { version: c.needs })
      : r.commands_told ? ' ' + LA('in game now') : ' · ' + LA('the mod isn’t connected, so in game once it is');
    toast(`${done}${where}`, { ms: where.length > 12 ? 5000 : 3000 });
  } catch (err) {
    toast(LA('Not saved: {why}', { why: err.message }), { error: true, ms: 5000 });
  } finally {
    admin.cmdBusy = false;
    if (admin.tab === 'mod') renderAdmin();
    document.querySelector(`#admin [data-fk="${CSS.escape(fk)}"]`)?.focus({ preventScroll: true });
  }
}

// Admin → Chat and deaths: how chat from the website works was changed. Saved at once.
async function chatSettingSave(body, fk) {
  if (admin.chatBusy || !admin.data) return;
  admin.chatBusy = true;
  try {
    const res = await fetch('/api/admin/server', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const r = await res.json().catch(() => null);
    if (!res.ok || !r?.chat_link) throw new Error(r?.error || LA('The server answered {status}.', { status: res.status }));
    Object.assign(admin.data, { chat_link: r.chat_link, whispers: r.whispers });
    compose.checked = 0; // the Chat log asks again what it may do
    toast(LA('Saved'));
  } catch (err) {
    toast(LA('Not saved: {why}', { why: err.message }), { error: true, ms: 5000 });
  } finally {
    admin.chatBusy = false;
    if (admin.tab === 'chatlog') renderAdmin();
    document.querySelector(`#admin [data-fk="${CSS.escape(fk)}"]`)?.focus({ preventScroll: true });
  }
}

// A switch for one of the pages that can be off for everyone (pageOff), on Admin → Chat and deaths and Admin → Liveview. Saved at once,
// and the top bar follows. modNote: said under it while the mod's config has the page off, whatever is picked here.
function pageSwitch(what, title, hint, modNote = null) {
  const box = el('input', { type: 'checkbox' });
  box.checked = !pageOff(what, 'site');
  box.addEventListener('change', async () => {
    box.disabled = true;
    try {
      const res = await fetch('/api/admin/server', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ pages: { [what]: box.checked } }),
      });
      const r = await res.json().catch(() => null);
      if (!res.ok || !r?.pages_off) throw new Error(r?.error || LA('The server answered {status}.', { status: res.status }));
      MCS.pages_off = r.pages_off;
      playerChatCache.clear(); // (it has what they said, or hasn't)
      syncLiveTab();
      toast(LA('Saved'));
    } catch (err) {
      box.checked = !box.checked;
      toast(LA('Not saved: {why}', { why: err.message }), { error: true, ms: 5000 });
    } finally {
      box.disabled = false;
      box.focus({ preventScroll: true });
    }
  });
  return el('div', { class: 'page-switch' }, el('label', { class: 'dsc-check' }, box, el('span', {}, el('b', { text: title }), el('span', { class: 'site-hint', text: hint }))),
    modNote && pageOff(what, 'mod') ? el('p', { class: 'adm-note adm-cmd-warn', text: modNote }) : null);
}

// Admin → Mod: whether the mod may update itself was switched. Saved at once (POST /api/admin/server, owners and
// admins only); a connected mod is offered the newer jar, or no longer, straight away. The page is read again, since
// how the update card reads follows it.
async function modAutoSave(on) {
  if (admin.autoBusy || !admin.data) return;
  admin.autoBusy = true;
  try {
    const res = await fetch('/api/admin/server', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ mod_auto_update: on }),
    });
    const r = await res.json().catch(() => null);
    if (!res.ok || typeof r?.mod_auto_update !== 'boolean') throw new Error(r?.error || LA('The server answered {status}.', { status: res.status }));
    admin.data = await api('/api/admin');
    admin.loadedAt = Date.now();
    const pending = !!admin.data.mod_update;
    toast(on ? (!pending ? LA('Updates are on here. The server’s config file has to allow them too.') : r.mod_told ? LA('The mod updates itself from now on, starting now') : LA('The mod updates itself from now on · the mod isn’t connected, so once it is'))
      : LA('The mod no longer updates itself'), { ms: on && pending ? 5000 : 3000 });
  } catch (err) {
    toast(LA('Not saved: {why}', { why: err.message }), { error: true, ms: 5000 });
  } finally {
    admin.autoBusy = false;
    if (admin.tab === 'mod') renderAdmin();
    document.querySelector('#admin [data-fk="mod:auto"]')?.focus({ preventScroll: true });
  }
}

// What there is to take teams from, for Admin → Teams (loaded once from Admin → Server's answer).
const teamSources = { data: null, load: null };
const TEAM_SOURCE_NAMES = { groups: LA('LuckPerms groups'), guilds: LA('MMOCore guilds'), classes: LA('MMOCore classes') };
function renderAdmin() {
  const d = admin.data;
  if (!d) return;
  admin.draft ??= adminDraftFrom(d);
  admin.stale = false;
  admPointerDown = false;
  const draft = admin.draft;
  const changes = adminChanges();
  const focusKey = document.activeElement?.dataset?.fk;
  const lower = (v) => v.toLowerCase();
  const redraw = () => renderAdmin();
  const section = ADMIN_SECTIONS[admin.tab]?.[0] === 'admin' ? admin.tab : 'players';

  const teamList = draft.teams;
  const teamIds = [...new Set([...teamList.map((t) => t.id), ...draft.roster.map((r) => r.team)])];
  const teamName = (id) => teamList.find((x) => x.id === id)?.name || (id ? id[0].toUpperCase() + id.slice(1) : LA('No team'));
  // columns the server's extensions put on the roster (the Egg SMP extension: Egg)
  const rosterCols = extensions('rosterColumn');
  const players = el('datalist', { id: 'adm-players' }, ...d.players.map((n) => el('option', { value: n })));
  const select = (options, value, label, fk) => {
    const s = el('select', { class: 'adm-input', 'aria-label': label, 'data-fk': fk });
    for (const [v, text] of options) s.append(el('option', { value: v, text }));
    if (value != null && !options.some(([v]) => v === value)) s.append(el('option', { value, text: value })); // a team that's gone
    s.value = value ?? '';
    return s;
  };
  // (a player's current team: set by the game when the teams come from LuckPerms groups or MMOCore guilds)
  const teamSelect = (v, fk) => {
    const s = select(teamIds.map((t) => [t, teamName(t)]), v, LA('Team'), fk);
    if (MCS.team_source) {
      s.disabled = true;
      s.title = LA('Teams come from {source} (Teams → Teams come from): the game sets who’s on which.', { source: TEAM_SOURCE_NAMES[MCS.team_source] || LA('the game') });
    }
    return s;
  };
  const colSelect = (c, v, fk) => select([['', c.none], ...c.options], v, c.title, fk);
  const button = (text, onClick, cls = '', fk = null) => {
    const b = el('button', { type: 'button', class: `btn ${cls}`, text, 'data-fk': fk });
    b.addEventListener('click', onClick);
    return b;
  };
  const nameInput = (placeholder, fk) => el('input', { class: 'adm-input', type: 'text', placeholder, 'aria-label': placeholder, list: 'adm-players', maxlength: '32', autocomplete: 'off', spellcheck: 'false', 'data-fk': fk });
  const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null), ...kids);
  const empty = (text) => el('div', { class: 'muted adm-empty', text });
  const when = (ms) => fmt(ms / 1000, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const unsaved = (text = LA('not saved yet')) => el('span', { class: 'adm-unsaved', text });
  const onEnter = (input, run) => input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  const field = (label, control, hint) => el('div', { class: 'site-field adm-field' },
    el('span', { class: 'site-label', text: label }), control, hint ? el('span', { class: 'site-hint', text: hint }) : null);

  /* ---- the teams themselves: name, color, order, and how much of the dashboard each is part of ---- */
  const onTeam = (id) => draft.roster.filter((r) => r.team === id).length;
  const ownSeries = (t) => t.activity && !t.activity_with;
  const arrow = (i, by, label) => {
    const b = el('button', { type: 'button', class: 'btn btn-quiet adm-arrow', 'aria-label': label, title: label, 'data-fk': `team:${teamList[i].id}:${by}` },
      icon([by < 0 ? 'M3.5 10 8 5.5 12.5 10' : 'M3.5 6 8 10.5 12.5 6'], 12));
    b.disabled = i + by < 0 || i + by >= teamList.length;
    b.addEventListener('click', () => {
      [teamList[i], teamList[i + by]] = [teamList[i + by], teamList[i]];
      redraw();
    });
    return b;
  };
  const teamRows = teamList.map((t, i) => {
    const base = (d.teams || []).find((x) => x.id === t.id);
    const name = el('input', { class: 'adm-input', type: 'text', value: t.name, maxlength: '40', 'aria-label': LA('Name'), 'data-fk': `team:${t.id}:name` });
    const short = el('input', { class: 'adm-input adm-short', type: 'text', value: t.short, maxlength: '16', 'aria-label': LA('Short name'), 'data-fk': `team:${t.id}:short` });
    const color = el('input', { class: 'adm-color', type: 'color', value: t.color, 'aria-label': LA('Color'), title: LA('Color (a lighter shade of it is used on a dark page)'), 'data-fk': `team:${t.id}:color` });
    name.addEventListener('change', () => { if (name.value.trim()) t.name = name.value.trim().slice(0, 40); else name.value = t.name; adminEdited(); });
    short.addEventListener('change', () => { if (short.value.trim()) t.short = short.value.trim().slice(0, 16); else short.value = t.short; adminEdited(); });
    color.addEventListener('change', () => { t.color = color.value; redraw(); });
    // the Combat scoreboard: a side (or block) of its own, in the middle of the two sides, or not at all
    const bar = select([['show', LA('Shown')], ['middle', LA('In the middle')], ['hide', LA('Hidden')]], !t.bar ? 'hide' : t.middle ? 'middle' : 'show', LA('Combat scoreboard'), `team:${t.id}:bar`);
    bar.title = LA('The Combat page’s scoreboard bar. In the middle: between the two sides of the bar, with no kills and deaths headline of its own: its deaths, with its kills of each side beside them.');
    bar.addEventListener('change', () => { t.bar = bar.value !== 'hide'; t.middle = bar.value === 'middle'; redraw(); });
    const chart = el('input', { type: 'checkbox', 'data-fk': `team:${t.id}:chart` });
    chart.checked = !!t.chart;
    chart.addEventListener('change', () => { t.chart = chart.checked; redraw(); });
    // the Activity page's by-team charts: a series of its own, none, or counted in another team's
    const hosts = teamList.filter((x) => x !== t && ownSeries(x));
    const activity = select([['show', LA('Show')], ['hide', LA('Hide')], ...hosts.map((x) => [`with:${x.id}`, LA('Group with {team}', { team: x.short })])],
      t.activity_with ? `with:${t.activity_with}` : t.activity ? 'show' : 'hide', LA('Activity charts'), `team:${t.id}:activity`);
    activity.title = LA('The Activity page’s by-team charts: Players online, Daily activity and Busiest times. Group with: the team isn’t shown there, and its players’ time counts as the other team’s.');
    activity.addEventListener('change', () => {
      t.activity = activity.value === 'show';
      t.activity_with = activity.value.startsWith('with:') ? activity.value.slice(5) : null;
      // a team that was counted in this one has nowhere to count once this one has no series of its own
      if (!ownSeries(t)) for (const x of teamList) if (x.activity_with === t.id) { x.activity_with = null; x.activity = false; }
      redraw();
    });
    const n = onTeam(t.id);
    return el('tr', { class: !base ? 'adm-row-new' : changes.teams.some((c) => c.startsWith(`${t.name}:`)) ? 'adm-row-changed' : '' },
      el('td', { class: 'adm-order' }, arrow(i, -1, LA('Move up')), arrow(i, 1, LA('Move down'))),
      el('td', {}, color), el('td', {}, name), el('td', {}, short),
      el('td', {}, bar),
      el('td', {}, el('label', { class: 'adm-check', title: LA('Its kills as their own color in the Combat page’s chart (otherwise with the other deaths)') }, chart, LA('Own color'))),
      el('td', {}, activity),
      el('td', { class: 'muted adm-count', text: LAn(n, '{n} player', '{n} players') }),
      el('td', { class: 'adm-act' }, !n ? button(LA('Remove'), () => {
        draft.teams = teamList.filter((x) => x !== t);
        for (const x of draft.teams) if (x.activity_with === t.id) { x.activity_with = null; x.activity = false; }
        redraw();
      }, 'btn-quiet', `team:${t.id}:remove`) : null));
  });
  const newTeamName = el('input', { class: 'adm-input', type: 'text', placeholder: LA('New team’s name'), 'aria-label': LA('New team’s name'), maxlength: '40', 'data-fk': 'team-new:name' });
  const newTeamColor = el('input', { class: 'adm-color', type: 'color', value: '#7a7f87', 'aria-label': LA('Color') });
  const addTeam = () => {
    const name = newTeamName.value.trim();
    if (!name) return;
    if (teamList.length >= 12) return toast(LA('At most 12 teams'), { error: true });
    // its id: the first word, as lowercase letters and digits (what the roster calls it)
    let id = name.toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9-]/g, '').replace(/^[^a-z]+/, '').slice(0, 20);
    if (!id) id = 'team';
    const taken = (x) => teamList.some((t) => t.id === x) || (d.teams || []).some((t) => t.id === x);
    for (let k = 2; taken(id); k++) id = `${id.replace(/\d+$/, '').slice(0, 18)}${k}`;
    teamList.push({ id, name: name.slice(0, 40), short: name.split(/\s+/)[0].slice(0, 16), color: newTeamColor.value, color_dark: null, bar: true, middle: false, chart: true, activity: true, activity_with: null });
    redraw();
  };
  onEnter(newTeamName, addTeam);
  const teamsCard = () => card(LA('Teams'), LA('listed and stacked in this order'),
    teamList.length ? el('div', { class: 'adm-table-wrap' }, el('table', { class: 'adm-table adm-teams' },
      el('thead', {}, el('tr', {}, ...['', LA('Color'), LA('Name'), LA('Short'), LA('Combat scoreboard'), LA('Kills chart'), LA('Activity charts'), '', ''].map((h) => el('th', { text: h })))),
      el('tbody', {}, ...teamRows))) : empty(LA('No teams yet. Add one to put players on it.')),
    el('div', { class: 'adm-form adm-team-add' }, newTeamColor, newTeamName, button(LA('Add team'), addTeam, 'btn-primary')),
    el('p', { class: 'muted adm-note', text: LA('Combat scoreboard: with two teams shown it’s the tug-of-war bar; with one, or three or more, each gets a block. A team “in the middle” sits between the two sides of the bar. Activity charts: “Group with” leaves the team out of the by-team charts and counts its players’ time as the other team’s. A team left out of a chart still has its players, in their color, everywhere else.') }));

  // Where the teams come from (src/stats/teamsync.js): the roster kept here, or the game's LuckPerms groups or MMOCore guilds
  // (mod 2.9.0), which then decide who's on which team. Changed at once, after asking, since it moves players.
  const sourceCard = () => {
    const now = MCS.team_source || '';
    const seen = teamSources.data?.team_sources;
    if (!teamSources.data && !teamSources.load) teamSources.load = api('/api/admin/server').then((x) => { teamSources.data = x; if (admin.tab === 'teams') renderAdmin(); }).catch(() => {});
    const choices = [
      ['', LA('The roster'), LA('Kept here (Players and below): you put each player on a team.')],
      ['groups', LA('LuckPerms groups'), seen?.groups === false ? LA('Needs mod 2.9.0 on a server with LuckPerms: no groups have come in yet.') : LA('Each player’s primary group, as LuckPerms ranks them; colours from their prefixes.')],
      ['guilds', LA('MMOCore guilds'), seen?.guilds === false ? LA('Needs mod 2.9.0 on Paper with MMOCore and PlaceholderAPI: no guilds have come in yet.') : LA('Each player’s guild; a player in none has no team.')],
      ['classes', LA('MMOCore classes'), seen?.classes === false ? LA('Needs the mod on Paper with MMOCore and PlaceholderAPI: no classes have come in yet.') : LA('Each player’s class; a player with none has no team.')],
    ];
    const pick = async (v) => {
      if (v === now) return;
      const what = TEAM_SOURCE_NAMES[v] || LA('the roster');
      const ok = confirm(v
        ? LA('Take this season’s teams from {source}?', { source: what }) + '\n\n' + { groups: LA('Everyone the mod has reported goes on the team for their group, and a team is made for each one (out of the Combat scoreboard until you show it).'), guilds: LA('Everyone the mod has reported goes on the team for their guild, and a team is made for each one (out of the Combat scoreboard until you show it).'), classes: LA('Everyone the mod has reported goes on the team for their class, and a team is made for each one (out of the Combat scoreboard until you show it).') }[v]
          + ' ' + LA('From then on, who’s on which team follows the game; colours, names and where each team shows stay yours to set here. What players did before still counts for the team they were on then.')
        : LA('Go back to the roster kept here?') + '\n\n' + LA('The teams stay as they are now; from then on you put players on teams yourself.'));
      if (!ok) return;
      try {
        const res = await fetch('/api/admin/server', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ team_source: v }) });
        const r = await res.json().catch(() => null);
        if (!res.ok) { toast(LA('Not changed: {why}', { why: r?.error || res.status }), { error: true }); return; }
        location.reload();
      } catch { toast(LA('Couldn’t reach the server. Nothing changed.'), { error: true }); }
    };
    return card(LA('Teams come from'), now ? LA('the game decides who’s on which team') : LA('you decide who’s on which team'),
      el('p', { class: 'muted adm-note', text: LA('Not wanting the game’s groups as teams? Pick The roster. To keep teams but use them less, see Use teams for, below.') }),
      el('div', { class: 'wiz-vis adm-source', role: 'radiogroup', 'aria-label': LA('Teams come from') }, ...choices.map(([v, title, about]) => {
        const radio = el('input', { type: 'radio', name: 'adm-team-source', class: 'wiz-vis-radio', 'data-fk': `teams:source:${v}` });
        radio.checked = v === now;
        radio.disabled = !!v && seen?.[v] === false && v !== now;
        radio.addEventListener('change', () => { pick(v); radio.checked = v === now; });
        return el('label', { class: `wiz-vis-opt${radio.disabled ? ' off' : ''}` }, radio, el('span', { class: 'wiz-vis-title', text: title }), el('span', { class: 'wiz-vis-text', text: about }));
      })));
  };

  // What the teams are used for (TEAM_USE, src/stats/teamsync.js): each part of the dashboard switched apart, saved at once.
  // Off, that part acts as if there were no teams; the teams and who's on them stay, for the parts still on.
  const useCard = () => {
    const use = { names: true, activity: true, combat: true, ...(MCS.team_use || {}) };
    const parts = [
      ['names', LA('Colour names by team'), LA('Players’ names in their team’s colour everywhere: leaderboards, the chat log, tooltips, player pages. Off, names keep the colour the game gives them.')],
      ['activity', LA('Split Activity by team'), LA('The By team and Share views of Players online, Daily activity and Busiest times. Off, those charts count everyone together.')],
      ['combat', LA('Teams in Combat'), LA('The team scoreboard and each team’s colour in the kills chart. Off, Combat counts players only.')],
    ];
    const save = async (key, on) => {
      const next = { ...use, [key]: on };
      try {
        const res = await fetch('/api/admin/server', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ team_use: next }) });
        const r = await res.json().catch(() => null);
        if (!res.ok) { toast(LA('Not saved: {why}', { why: r?.error || res.status }), { error: true }); return redraw(); }
        MCS.team_use = r?.team_use || next;
        Object.assign(teamUse, MCS.team_use);
        await reloadRoster().catch(() => {}); // the pages behind this one, redrawn with it
        toast(LA('Saved'));
      } catch { toast(LA('Couldn’t reach the server. Nothing changed.'), { error: true }); }
      redraw();
    };
    return card(LA('Use teams for'), LA('switch each apart: the teams and who’s on them stay'),
      el('div', { class: 'adm-uses' }, ...parts.map(([key, title, about]) => {
        const box = el('input', { type: 'checkbox', 'data-fk': `teams:use:${key}` });
        box.checked = !!use[key];
        box.addEventListener('change', () => save(key, box.checked));
        return el('label', { class: 'adm-use' }, box, el('span', { class: 'adm-use-text' }, el('strong', { text: title }), el('span', { class: 'muted', text: about })));
      })));
  };

  // What the pages call the teams (TEAM_WORD, src/stats/teamsync.js teamWordOf): as their source suggests (groups for
  // LuckPerms groups), or teams or groups whatever they come from. Saved at once; the pages say it from the next load.
  const wordCard = () => {
    const now = teamSources.data ? teamSources.data.team_word || '' : null;
    const auto = MCS.team_source === 'groups' ? LA('groups') : LA('teams');
    const pick = el('select', { class: 'adm-input', 'data-fk': 'teams:word', 'aria-label': LA('Call them') },
      ...[['', LA('As they come ({word})', { word: auto })], ['teams', LA('Teams')], ['groups', LA('Groups')]].map(([v, text]) => el('option', { value: v, text })));
    pick.value = now ?? '';
    pick.disabled = now == null;
    pick.addEventListener('change', async () => {
      try {
        const res = await fetch('/api/admin/server', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ team_word: pick.value }) });
        const r = await res.json().catch(() => null);
        if (!res.ok) { toast(LA('Not saved: {why}', { why: r?.error || res.status }), { error: true }); return redraw(); }
        teamSources.data.team_word = pick.value;
        MCS.team_word = pick.value || (MCS.team_source === 'groups' ? 'groups' : 'teams');
        toast(LA('Saved'));
      } catch { toast(LA('Couldn’t reach the server. Nothing changed.'), { error: true }); }
      redraw();
    });
    return card(LA('Call them'), LA('what the server’s pages call its teams'),
      el('div', { class: 'adm-form' }, pick),
      el('p', { class: 'muted adm-note', text: LA('As they come: groups when they’re LuckPerms groups, teams otherwise. Visitors see the new word when they next load a page.') }));
  };

  /* ---- a player's team, and their teams over time ---- */
  const now = nowSec();
  const seasonFrom = Math.min(now - 3600, Math.max(d.lo || 0, state.dataStart || 0) || now - 30 * 86400);
  const periodsOf = (ign) => draft.history.filter((h) => lower(h.ign) === lower(ign)).sort((a, b) => a.until - b.until);
  const minute = (ts) => fmt(ts, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const teamColor = (id) => teamList.find((x) => x.id === id)?.color || null;
  const dot = (id) => el('i', { class: 'adm-dot', style: teamColor(id) ? `background:${teamColor(id)}` : '' });

  // A change of team counts from now on: before now, they were on the team they had. The time can be
  // changed, and removing that earlier team makes the new one count for everything.
  const changeTeam = (r, team) => {
    const key = lower(r.ign);
    const base = d.roster.find((x) => lower(x.ign) === key);
    const was = r.team;
    r.team = team;
    const auto = draft.history.find((h) => h.auto && lower(h.ign) === key);
    if (auto) {
      if (auto.team === r.team) draft.history = draft.history.filter((h) => h !== auto); // changed back
    } else if (base && was !== r.team) {
      draft.history.push({ ign: r.ign, team: was, until: nowSec(), auto: true });
    }
  };

  // from the season's start to now, in the colors of the teams they were on
  const timeline = (r, periods) => {
    const bar = el('div', { class: 'adm-tl', role: 'img', 'aria-label': LA('{name}’s teams over the season', { name: r.ign }) });
    let t = seasonFrom;
    for (const [team, end] of [...periods.map((h) => [h.team, h.until]), [r.team, now]]) {
      const to = Math.min(now, Math.max(t, end));
      if (to > t) {
        bar.append(el('span', {
          class: `adm-tl-seg${team ? '' : ' none'}`, style: `flex-grow:${to - t};${teamColor(team) ? `background:${teamColor(team)}` : ''}`,
          title: `${teamName(team)}: ${t === seasonFrom ? LA('the start of the season') : minute(t)} – ${to === now ? LA('now') : minute(to)}`,
        }));
      }
      t = to;
    }
    return bar;
  };

  const periodEditor = (r) => {
    const periods = periodsOf(r.ign);
    const key = lower(r.ign);
    const rows = periods.map((h, i) => {
      const team = select([...teamIds.map((t) => [t, teamName(t)]), ['', LA('No team')]], h.team, LA('Team then'), `per:${key}:${i}:team`);
      team.addEventListener('change', () => { h.team = team.value; delete h.auto; redraw(); });
      const until = el('input', { class: 'adm-input adm-time', type: 'datetime-local', value: localInput(h.until), max: localInput(now), 'aria-label': LA('Until'), 'data-fk': `per:${key}:${i}:until` });
      until.addEventListener('change', () => {
        const [date, time] = until.value.split('T');
        const [hh, mm] = (time || '').split(':').map(Number);
        const ts = date && Number.isFinite(hh) && Number.isFinite(mm) ? zonedTs(date, hh, mm) : NaN;
        if (!Number.isFinite(ts) || ts <= 0) { until.value = localInput(h.until); return; }
        if (ts > nowSec()) { until.value = localInput(h.until); return toast(LA('That time hasn’t come yet'), { error: true }); }
        if (periods.some((x) => x !== h && x.until === ts)) { until.value = localInput(h.until); return toast(LA('{name} already has an earlier team ending then', { name: r.ign }), { error: true }); }
        h.until = ts;
        delete h.auto;
        adminEdited();
      });
      return el('div', { class: 'adm-period' },
        dot(h.team), team,
        el('span', { class: 'muted adm-period-from', text: i ? LA('from {when}', { when: minute(periods[i - 1].until) }) : LA('from the start') }),
        el('span', { class: 'muted', text: LA('until') }), until,
        button(LA('Remove'), () => { draft.history = draft.history.filter((x) => x !== h); redraw(); }, 'btn-quiet', `per:${key}:${i}:remove`));
    });
    const last = periods.at(-1);
    const add = button(LA('Add an earlier team'), () => {
      // before everything there is so far (a day before the first change, or an hour ago), on another team than what follows
      const first = periods[0];
      let until = first ? Math.max(seasonFrom + 3600, first.until - 86400) : now - 3600;
      while (periods.some((x) => x.until === until)) until -= 60;
      const after = first ? first.team : r.team;
      draft.history.push({ ign: r.ign, team: teamIds.find((t) => t !== after) ?? '', until: Math.floor(until / 60) * 60 });
      redraw();
    }, 'btn-quiet', `per:${key}:add`);
    return el('div', { class: 'adm-periods' },
      timeline(r, periods),
      ...rows,
      el('div', { class: 'adm-period adm-period-now' }, dot(r.team), el('strong', { text: teamName(r.team) }),
        el('span', { class: 'muted', text: last ? LA('from {when} on, and now', { when: minute(last.until) }) : LA('the whole season, and now') })),
      el('div', { class: 'adm-form adm-period-add' }, add));
  };

  /* ---- the roster at a glance (Teams): everyone's team in one table ---- */
  const rosterCard = () => {
    const rows = draft.roster.map((r) => {
      const key = lower(r.ign);
      const base = d.roster.find((x) => lower(x.ign) === key);
      const team = teamSelect(r.team, `ros:${key}:team`);
      team.addEventListener('change', () => { changeTeam(r, team.value); redraw(); });
      const extras = rosterCols.map((c) => {
        const sel = colSelect(c, r[c.key], `ros:${key}:${c.key}`);
        sel.addEventListener('change', () => { r[c.key] = sel.value || null; redraw(); });
        return el('td', {}, sel);
      });
      const periods = periodsOf(r.ign);
      const changed = !base ? 'adm-row-new' : playerState(d, key) !== playerState(draft, key) ? 'adm-row-changed' : '';
      return el('tr', { class: changed },
        el('td', { class: 'adm-ign' }, el('a', { href: playerHref(r.ign), class: 'adm-ign-link' }, headImg(r.ign, 16, { class: 'adm-head16' }), r.ign), !base ? unsaved(LA('new')) : null),
        el('td', {}, team), ...extras,
        el('td', { class: 'adm-tl-cell' }, periods.length ? timeline(r, periods) : el('span', { class: 'muted', text: '—' })),
        el('td', { class: 'adm-act' }, el('a', { class: 'btn btn-quiet', href: playerHref(r.ign), text: LA('Edit') })));
    });
    const newIgn = nameInput('IGN', 'ros-new:ign'), newTeam = teamSelect(teamIds[0], 'ros-new:team'), newExtras = rosterCols.map((c) => colSelect(c, ''));
    const addPlayer = () => {
      const ign = newIgn.value.trim();
      if (!ign) return;
      if (!IGN_OK.test(ign)) return toast(LA('An IGN is letters, digits and underscores'), { error: true });
      if (draft.roster.some((x) => lower(x.ign) === lower(ign))) return toast(LA('{name} is already on the roster', { name: ign }), { error: true });
      if (!newTeam.value) return toast(LA('Add a team first'), { error: true });
      const was = d.roster.find((x) => lower(x.ign) === lower(ign)); // taken off and put back: as they were known
      draft.roster.push({ ign: was?.ign || ign, team: newTeam.value, egg: null, name: was?.name || '', ...Object.fromEntries(rosterCols.map((c, i) => [c.key, newExtras[i].value || null])) });
      redraw();
    };
    onEnter(newIgn, addPlayer);
    const addRow = el('tr', { class: 'adm-add' }, el('td', {}, newIgn), el('td', {}, newTeam), ...newExtras.map((x) => el('td', {}, x)), el('td', {}),
      el('td', { class: 'adm-act' }, button(LA('Add'), addPlayer, 'btn-primary')));
    return card(LA('Roster'), LA('who’s on which team in Season {n}', { n: d.season }),
      el('div', { class: 'adm-table-wrap' }, el('table', { class: 'adm-table adm-roster' },
        el('thead', {}, el('tr', {}, ...[LA('Player'), LA('Team'), ...rosterCols.map((c) => c.title), LA('Teams over time'), ''].map((h) => el('th', { text: h })))),
        el('tbody', {}, ...rows, addRow))),
      el('p', { class: 'adm-note adm-from-now' }, el('strong', { text: LA('A team change counts from now on.') + ' ' }),
        LA('What they did before stays with the team they were on then. Edit the player to move that moment, or to have everything count for the new team.')));
  };

  /* ---- Players: everyone the server has seen, and one player's editor ---- */
  const playersView = () => {
    const people = new Map();
    const add = (n) => { if (n && !people.has(lower(n))) people.set(lower(n), n); };
    for (const r of draft.roster) add(r.ign);
    for (const r of d.roster) add(r.ign);
    for (const n of d.players) add(n);
    for (const h of draft.hidden) add(h.name);
    for (const a of draft.aliases) { add(a.alias); add(a.name); }
    for (const e of draft.emails) add(e.ign);
    const pick = admin.pick && (people.has(admin.pick) || IGN_OK.test(admin.pick)) ? admin.pick : null;
    if (pick && !people.has(pick)) add(unescaped(location.hash.split('/').pop() || pick));
    const changed = changedPlayers();
    const about = (key) => ({
      name: people.get(key),
      r: draft.roster.find((x) => lower(x.ign) === key),
      hidden: draft.hidden.find((h) => lower(h.name) === key),
      aliasOf: draft.aliases.find((a) => lower(a.alias) === key),
      alts: draft.aliases.filter((a) => lower(a.name) === key),
      emails: draft.emails.filter((e) => lower(e.ign) === key),
    });

    // the list
    const pf = admin.pf;
    const keys = [...people.keys()].sort((a, b) => a.localeCompare(b));
    const tally = { all: keys.length, roster: 0, off: 0, hidden: 0 };
    for (const k of keys) {
      const p = about(k);
      if (p.r) tally.roster++; else if (!p.aliasOf) tally.off++;
      if (p.hidden) tally.hidden++;
    }
    const listBox = el('div', { class: 'adm-plist', role: 'list' });
    if (pf.team && pf.team !== '-' && !teamIds.includes(pf.team)) pf.team = '';
    let listed = []; // the keys the list shows now, for the actions on all of them
    const bulk = el('div', { class: 'adm-bulk' });
    const drawList = () => {
      const q = pf.q.trim().toLowerCase();
      const shown = keys.filter((k) => {
        const p = about(k);
        if (pf.show === 'roster' && !p.r) return false;
        if (pf.show === 'off' && (p.r || p.aliasOf)) return false;
        if (pf.show === 'hidden' && !p.hidden) return false;
        if (pf.team === '-' && p.r) return false;
        if (pf.team && pf.team !== '-' && p.r?.team !== pf.team) return false;
        return !q || k.includes(q) || (p.r?.name || '').toLowerCase().includes(q);
      });
      listed = shown;
      drawBulk();
      const rows = shown.map((k) => {
        const p = about(k);
        const sub = p.aliasOf ? LA('counted as {name}', { name: p.aliasOf.name }) : p.r ? [p.r.name, teamName(p.r.team)].filter(Boolean).join(' · ') : LA('not on the roster');
        const a = el('a', { class: 'adm-prow', href: playerHref(p.name), 'aria-current': k === pick ? 'true' : null },
          headImg(p.name, 24, { class: 'adm-prow-head' }),
          el('span', { class: 'adm-prow-text' }, el('strong', { text: p.name }), el('span', { class: 'adm-prow-sub', text: sub })),
          el('span', { class: 'adm-prow-tags' },
            p.hidden ? el('span', { class: 'adm-tag', text: LA('Hidden'), title: LA('Left out of Activity and Combat') }) : null,
            p.alts.length ? el('span', { class: 'adm-tag', text: `+${p.alts.length}`, title: LAn(p.alts.length, '{n} other account counted as them', '{n} other accounts counted as them') }) : null,
            p.r ? el('i', { class: 'adm-dot adm-prow-team', style: teamColor(p.r.team) ? `background:${teamColor(p.r.team)}` : '', title: teamName(p.r.team) }) : null,
            changed.has(k) ? el('i', { class: 'adm-prow-unsaved', title: LA('Unsaved changes') }) : null));
        return el('div', { role: 'listitem' }, a);
      });
      // a name nobody has, typed in the search: put them on the roster
      const typed = pf.q.trim();
      const offer = IGN_OK.test(typed) && !people.has(typed.toLowerCase()) && teamIds.length
        ? el('div', { role: 'listitem' }, el('a', { class: 'adm-prow adm-prow-new', href: playerHref(typed) },
          el('span', { class: 'adm-prow-plus', 'aria-hidden': 'true', text: '+' }),
          el('span', { class: 'adm-prow-text' }, el('strong', { text: LA('Add {name}', { name: typed }) }), el('span', { class: 'adm-prow-sub', text: LA('a player the server hasn’t seen yet') }))))
        : null;
      listBox.replaceChildren(...rows, ...(offer ? [offer] : []), ...(!rows.length && !offer ? [empty(q ? LA('Nobody matches that.') : LA('Nobody here yet.'))] : []));
    };
    // Everyone listed at once (narrow it with the search, the filter and the team first): hidden from Activity and
    // Combat, shown again, or taken off the roster. Like any edit here, nothing changes until Save.
    function drawBulk() {
      const ps = listed.map(about).filter((p) => !p.aliasOf);
      const toHide = ps.filter((p) => !p.hidden);
      const toShow = ps.filter((p) => p.hidden);
      const onRoster = ps.filter((p) => p.r);
      const act = (text, list, run, title) => {
        const b = button(text, () => { run(list); redraw(); }, 'btn-quiet', `pl:bulk:${text}`);
        b.disabled = !list.length;
        if (title) b.title = title;
        return b;
      };
      const offTitle = MCS.team_source ? LA('Teams come from {source}: the game puts players on the roster.', { source: TEAM_SOURCE_NAMES[MCS.team_source] }) : LA('Their team and real name are dropped for this season. Hidden players stay hidden.');
      const off = act(LA('Take {n} off the roster', { n: onRoster.length }), onRoster, (list) => {
        const out = new Set(list.map((p) => p.r));
        draft.roster = draft.roster.filter((r) => !out.has(r));
      }, offTitle);
      if (MCS.team_source) off.disabled = true;
      bulk.replaceChildren(
        el('span', { class: 'adm-bulk-label muted', text: LAn(ps.length, 'The {n} player listed:', 'All {n} players listed:') }),
        act(LA('Hide {n}', { n: toHide.length }), toHide, (list) => { for (const p of list) draft.hidden.push({ name: p.name, note: null }); },
          LA('Leave them out of Activity and Combat (their pages and the chat log still have them).')),
        act(LA('Unhide {n}', { n: toShow.length }), toShow, (list) => { const back = new Set(list.map((p) => p.hidden)); draft.hidden = draft.hidden.filter((h) => !back.has(h)); }),
        off);
      bulk.hidden = !ps.length;
    }
    drawList();
    const teamFilter = select([['', LA('Any team')], ...teamIds.map((t) => [t, teamName(t)]), ['-', LA('No team')]], pf.team, LA('Team'), 'pl:team');
    teamFilter.classList.add('adm-pteam');
    teamFilter.addEventListener('change', () => { pf.team = teamFilter.value; drawList(); });
    const search = el('input', { class: 'adm-input adm-psearch', type: 'search', placeholder: LA('Find a player'), 'aria-label': LA('Find a player'), autocomplete: 'off', spellcheck: 'false', 'data-fk': 'pl:search' });
    search.value = pf.q;
    search.addEventListener('input', () => { pf.q = search.value; drawList(); });
    onEnter(search, () => { const first = listBox.querySelector('.adm-prow'); if (first) location.hash = first.getAttribute('href'); });
    const filter = el('div', { class: 'seg adm-pfilter', role: 'group', 'aria-label': LA('Show') });
    for (const [v, text] of [['all', LA('All')], ['roster', LA('Roster')], ['off', LA('Not on it')], ['hidden', LA('Hidden')]]) {
      const b = el('button', { type: 'button', 'aria-pressed': String(pf.show === v), 'data-fk': `pl:show:${v}` }, text, el('span', { class: 'adm-seg-n', text: String(tally[v]) }));
      b.addEventListener('click', () => { pf.show = v; redraw(); });
      filter.append(b);
    }
    const listCard = el('section', { class: 'card adm-card adm-plist-card' },
      el('div', { class: 'card-head' }, el('h2', { text: LA('Players') }), el('span', { class: 'card-sub', text: LA('{n} on the Season {season} roster', { n: tally.roster, season: d.season }) })),
      search, filter, teamIds.length ? teamFilter : null, bulk, listBox);

    // the editor
    let editor;
    if (!pick) {
      editor = el('section', { class: 'card adm-card adm-pedit adm-pedit-empty' },
        el('div', { class: 'adm-pick-hint' },
          el('span', { class: 'adm-pick-art', 'aria-hidden': 'true' }),
          el('strong', { text: LA('Pick a player to edit them') }),
          el('span', { class: 'muted', text: LA('Their team and real name, the teams they were on before, the emails they chat from the website with, and whether they’re hidden or merged with another account.') })));
    } else {
      const p = about(pick);
      const name = p.name;
      const r = p.r;
      const uuid = uuidForName(name);
      const base = d.roster.find((x) => lower(x.ign) === pick);

      // this season: the roster
      const season = [];
      if (r) {
        const team = teamSelect(r.team, `pe:${pick}:team`);
        team.addEventListener('change', () => { changeTeam(r, team.value); redraw(); });
        const real = el('input', { class: 'adm-input srv-input', type: 'text', maxlength: '60', placeholder: LA('Same as their IGN'), autocomplete: 'off', 'aria-label': LA('Real name'), 'data-fk': `pe:${pick}:name` });
        real.value = r.name || '';
        real.addEventListener('change', () => { r.name = real.value.trim().slice(0, 60); adminEdited(); });
        onEnter(real, () => real.blur());
        season.push(
          el('div', { class: 'adm-pgrid' },
            field(LA('Team'), team),
            ...rosterCols.map((c) => {
              const sel = colSelect(c, r[c.key], `pe:${pick}:${c.key}`);
              sel.addEventListener('change', () => { r[c.key] = sel.value || null; redraw(); });
              return field(c.title, sel);
            }),
            field(LA('Real name'), real, LA('Shown when someone picks Name at the top of the page.'))),
          field(LA('Teams over time'), periodEditor(r), LA('What they did before each change counts for the team they were on then: playtime in the by-team charts, kills and deaths in Combat.')));
      } else if (!p.aliasOf) {
        const team = teamSelect(teamIds[0], `pe:${pick}:newteam`);
        const put = button(LA('Add {name} to the roster', { name }), () => {
          if (!IGN_OK.test(name)) return toast(LA('An IGN is letters, digits and underscores'), { error: true });
          if (!team.value) return toast(LA('Add a team first, under Teams'), { error: true });
          const was = d.roster.find((x) => lower(x.ign) === pick);
          draft.roster.push({ ign: was?.ign || name, team: team.value, egg: null, name: was?.name || '', ...Object.fromEntries(rosterCols.map((c) => [c.key, null])) });
          redraw();
        }, 'btn-primary', `pe:${pick}:add`);
        season.push(el('div', { class: 'adm-pjoin' },
          el('p', { class: 'adm-note', text: teamIds.length ? LA('{name} isn’t on the Season {season} roster, so they have no team and no real name here.', { name, season: d.season }) : LA('There are no teams yet. Make one under Teams to put players on it.') }),
          teamIds.length ? el('div', { class: 'adm-form' }, team, put) : el('a', { class: 'btn', href: '#/admin/teams', text: LA('Go to Teams') })));
      }

      // the emails they chat from the website with
      const emailBox = el('input', { class: 'adm-input', type: 'email', placeholder: 'name@example.com', autocomplete: 'off', spellcheck: 'false', 'aria-label': LA('Add an email'), 'data-fk': `pe:${pick}:email` });
      const addEmail = () => {
        const e = emailBox.value.trim().toLowerCase();
        if (!e) return;
        if (!EMAIL_OK.test(e)) return toast(LA('That isn’t an email address'), { error: true });
        const other = draft.emails.find((x) => x.email === e);
        if (other) return toast(lower(other.ign) === pick ? LA('They have that one already') : LA('{email} already chats as {name}', { email: e, name: other.ign }), { error: true });
        draft.emails.push({ email: e, ign: name });
        redraw();
      };
      onEnter(emailBox, addEmail);
      const savedEmails = (d.emails || []).filter((x) => lower(x.ign) === pick).map((x) => x.email);
      season.push(field(LA('Chats from the website as them'),
        el('div', { class: 'adm-stack' },
          p.emails.length ? el('ul', { class: 'adm-list adm-emails' }, ...p.emails.map((e) => el('li', {},
            el('span', { class: 'adm-main', text: e.email }), savedEmails.includes(e.email) ? null : unsaved(LA('new')),
            button(LA('Remove'), () => { draft.emails = draft.emails.filter((x) => x !== e); redraw(); }, 'btn-quiet', `pe:${pick}:email:${e.email}`)))) : null,
          el('div', { class: 'adm-form' }, emailBox, button(LA('Add email'), addEmail, '', `pe:${pick}:email-add`))),
        LA('Someone signed in to mcstats.live with one of these can send chat from the Chat log as this player.')));

      // the email they connected themselves, in game with /mcstats connect (it counts once that account said yes)
      const own = (d.connected || []).find((c) => lower(c.name) === pick);
      season.push(field(LA('Connected account'),
        own ? el('ul', { class: 'adm-list adm-emails' }, el('li', {},
          el('span', { class: 'adm-main', text: own.email }),
          el('span', { class: 'muted', text: ' ' + (own.confirmed_at ? LA('connected {when}', { when: ago(own.confirmed_at) }) : LA('asked {when}, waiting for that account to say yes', { when: ago(own.requested_at) })) }),
          button(LA('Disconnect'), () => {
            if (confirm(LA('Disconnect {email} from {name}? They can connect again in game.', { email: own.email, name }))) adminDo({ action: 'account.disconnect', uuid: own.uuid }, LA('Disconnected'));
          }, 'btn-quiet', `pe:${pick}:own-off`)))
          : el('span', { class: 'muted', text: LA('None. A player connects one themselves in game, with /mcstats connect.') }),
        LA('The mcstats account the player connected in game. Signed in with it, someone chats from the website as this player.')));

      // every season: hidden, merged
      const hide = el('input', { type: 'checkbox', 'data-fk': `pe:${pick}:hide` });
      hide.checked = !!p.hidden;
      hide.addEventListener('change', () => {
        if (hide.checked) draft.hidden.push({ name, note: null });
        else draft.hidden = draft.hidden.filter((h) => h !== p.hidden);
        redraw();
      });
      const note = p.hidden ? el('input', { class: 'adm-input srv-input', type: 'text', maxlength: '200', placeholder: LA('Why (only admins see this)'), 'aria-label': LA('Note'), 'data-fk': `pe:${pick}:note` }) : null;
      if (note) {
        note.value = p.hidden.note || '';
        note.addEventListener('change', () => { p.hidden.note = note.value.trim() || null; adminEdited(); });
      }
      const merge = (alias, into) => {
        if (![alias, into].every((v) => IGN_OK.test(v))) return toast(LA('A player’s name is letters, digits and underscores'), { error: true });
        if (lower(alias) === lower(into)) return toast(LA('An account can’t be merged into itself'), { error: true });
        const rest = draft.aliases.filter((a) => lower(a.alias) !== lower(alias));
        if (rest.some((a) => lower(a.alias) === lower(into)) || rest.some((a) => lower(a.name) === lower(alias))) {
          return toast(LA('{into} is itself merged into another account, or {alias} already has accounts merged into it; merge into the main account', { into, alias }), { error: true, ms: 6000 });
        }
        draft.aliases = [...rest, { alias, name: into }];
        redraw();
      };
      let merged;
      if (p.aliasOf) {
        merged = el('div', { class: 'adm-form' },
          el('span', {}, LA('Counted as part of') + ' ', el('a', { href: playerHref(p.aliasOf.name), text: p.aliasOf.name }), '.'),
          button(LA('Unmerge'), () => { draft.aliases = draft.aliases.filter((a) => a !== p.aliasOf); redraw(); }, 'btn-quiet', `pe:${pick}:unmerge`));
      } else {
        const other = nameInput(LA('Another account'), `pe:${pick}:alt`);
        const go = () => { if (other.value.trim()) merge(other.value.trim(), name); };
        onEnter(other, go);
        merged = el('div', { class: 'adm-stack' },
          p.alts.length ? el('ul', { class: 'adm-list' }, ...p.alts.map((a) => el('li', {},
            headImg(a.alias, 16, { class: 'adm-head16' }), el('a', { class: 'adm-main', href: playerHref(a.alias), text: a.alias }),
            d.aliases.some((x) => lower(x.alias) === lower(a.alias) && lower(x.name) === pick) ? null : unsaved(),
            button(LA('Unmerge'), () => { draft.aliases = draft.aliases.filter((x) => x !== a); redraw(); }, 'btn-quiet', `pe:${pick}:unmerge:${lower(a.alias)}`)))) : null,
          el('div', { class: 'adm-form' }, other, button(LA('Merge into them'), go, '', `pe:${pick}:merge`)));
      }

      const status = [r ? `${teamName(r.team)}${r.name ? ` · ${r.name}` : ''}` : p.aliasOf ? LA('another account of {name}', { name: p.aliasOf.name }) : LA('not on the roster'), p.hidden ? LA('hidden') : null].filter(Boolean).join(' · ');
      editor = el('section', { class: 'card adm-card adm-pedit' },
        el('a', { class: 'adm-back', href: '#/admin/players', text: '← ' + LA('All players') }),
        el('div', { class: 'adm-phead' },
          headImg(name, 48, { class: 'adm-phead-img', width: '48', height: '48' }),
          el('div', { class: 'adm-phead-text' },
            el('h2', { class: 'adm-pname', text: name }),
            el('span', { class: 'adm-pmeta' }, r ? dot(r.team) : null, status, changed.has(pick) ? unsaved(LA('unsaved changes')) : null)),
          uuid ? el('a', { class: 'btn btn-quiet', href: `#/player/${uuid}`, text: LA('Their page') }) : null),
        el('div', { class: 'adm-pblock' }, el('h3', { text: L('Season {n}', { n: d.season }) }), ...season,
          r ? el('div', { class: 'adm-pfoot' }, button(LA('Take off the roster'), () => {
            draft.roster = draft.roster.filter((x) => x !== r);
            draft.history = draft.history.filter((h) => lower(h.ign) !== pick);
            redraw();
          }, 'btn-quiet adm-danger', `pe:${pick}:remove`), base ? el('span', { class: 'site-hint', text: LA('Their stats stay; they lose their team and real name here.') }) : null) : null),
        el('div', { class: 'adm-pblock' }, el('h3', { text: LA('Every season') }),
          field(LA('Hidden'), el('div', { class: 'adm-stack' }, el('label', { class: 'adm-check adm-check-lg' }, hide, LA('Leave them out of Activity and Combat')), note),
            LA('The chat log still shows them.')),
          field(p.aliasOf ? LA('Merged') : LA('Other accounts'), merged, p.aliasOf ? null : LA('Another account’s playtime, kills and chat count as this player’s, under this name.'))));
    }
    return [el('div', { class: `adm-players${pick ? ' has-pick' : ''}` }, listCard, editor)];
  };

  /* ---- what happens at once: deaths left out of Combat, deleted messages, gaps, the link ---- */
  const uncountedCard = () => card(LA('Left out of Combat'), LA('right-click or hold a death to leave it out'),
    d.uncounted.length ? el('ul', { class: 'adm-list adm-scroll' }, ...d.uncounted.map((u) => el('li', {},
      el('span', { class: 'adm-main', text: u.text }), el('span', { class: 'muted adm-when', text: when(u.ts) }),
      button(LA('Count again'), () => adminDo({ action: 'death.count', id: u.id }, LA('Counted again')), 'btn-quiet'))))
      : empty(LA('Every death counts.')));
  const deletedCard = () => card(LA('Deleted messages'), LA('right-click or hold a message to delete it'),
    d.deleted.length ? el('ul', { class: 'adm-list adm-scroll' }, ...d.deleted.map((m) => el('li', {},
      el('span', { class: 'adm-main', text: m.kind === 'chat' || m.kind === 'say' ? `<${m.name}> ${m.text}` : m.text }),
      el('span', { class: 'muted adm-when', text: when(m.ts) }),
      button(LA('Restore'), () => adminDo({ action: 'chat.restore', event_id: m.event_id }, LA('Restored')), 'btn-quiet'))))
      : empty(LA('Nothing deleted.')));

  /* ---- chat log rules: which lines are left out (src/stats/chatrules.js) ---- */
  const rulesCard = () => {
    const cr = d.chat_rules || { rules: [], hidden: 0 };
    const rf = (admin.ruleForm ??= { action: 'hide', kind: 'system', match: 'starts', text: '', from: '', to: '' });
    const rAction = select([['hide', LA('Hide')], ['show', LA('Always show')]], rf.action, LA('Hide or show'), 'cr:action');
    const rKind = select([['', LA('every kind of message')], ...RULE_KINDS], rf.kind, LA('Kind of message'), 'cr:kind');
    const rMatch = select(RULE_MATCHES, rf.match, LA('Which ones'), 'cr:match');
    const rText = el('input', { class: 'adm-input', type: 'text', placeholder: LA('text to match (capitals don’t matter)'), maxlength: '300',
      autocomplete: 'off', spellcheck: 'false', 'aria-label': LA('Text to match'), 'data-fk': 'cr:text' });
    rText.value = rf.text;
    rText.hidden = rf.match === 'any';
    const rFrom = el('input', { class: 'adm-input', type: 'datetime-local', 'aria-label': LA('Only messages from this time on'), 'data-fk': 'cr:from' });
    const rTo = el('input', { class: 'adm-input', type: 'datetime-local', 'aria-label': LA('Only messages before this time'), 'data-fk': 'cr:to' });
    rFrom.value = rf.from;
    rTo.value = rf.to;
    rAction.addEventListener('change', () => { rf.action = rAction.value; });
    rKind.addEventListener('change', () => { rf.kind = rKind.value; });
    rMatch.addEventListener('change', () => { rf.match = rMatch.value; rText.hidden = rf.match === 'any'; if (!rText.hidden) rText.focus(); });
    rText.addEventListener('input', () => { rf.text = rText.value; });
    rFrom.addEventListener('change', () => { rf.from = rFrom.value; });
    rTo.addEventListener('change', () => { rf.to = rTo.value; });
    const ms = (v) => (v ? new Date(v).getTime() || null : null);
    const addRule = async () => {
      if (rf.match !== 'any' && !rf.text.trim()) { rText.focus(); return; }
      const rule = { action: rf.action, kind: rf.kind || null, match: rf.match, text: rf.text, from_ms: ms(rf.from), to_ms: ms(rf.to) };
      const before = cr.rules.length;
      await adminDo({ action: 'rule.add', rule }, rf.action === 'hide' ? LA('Rule added · the chat log is updated') : LA('Rule added · those messages show again'));
      if ((admin.data.chat_rules?.rules.length ?? 0) > before) Object.assign(rf, { text: '', from: '', to: '' });
      renderAdmin();
    };
    onEnter(rText, addRule);
    return card(LA('Chat log rules'), LA('right-click or hold a message in the chat log to hide ones like it'),
      el('p', { class: 'adm-note', text: LA('A message is left out of the chat log when a Hide rule matches it and no Always show rule does. Rules cover messages already in the log too, unless you give them a start time.') + ' '
        + (cr.hidden ? LAn(cr.hidden, '{n} message is hidden now.', '{n} messages are hidden now.') : LA('Nothing is hidden now.')) }),
      cr.rules.length ? el('ul', { class: 'adm-list adm-scroll' }, ...cr.rules.map((r) => el('li', { class: r.enabled ? '' : 'adm-rule-off' },
        el('span', { class: `adm-rule-tag ${r.action}`, text: r.action === 'hide' ? LA('Hide') : LA('Show') }),
        el('span', { class: 'adm-main', text: ruleText(r, when) }),
        el('span', { class: 'muted adm-when', text: r.enabled ? LAn(r.matches, 'matches {n} message', 'matches {n} messages') : LA('turned off') }),
        button(r.enabled ? LA('Turn off') : LA('Turn on'), () => adminDo({ action: 'rule.update', id: r.id, enabled: !r.enabled }, r.enabled ? LA('Rule turned off') : LA('Rule turned on')), 'btn-quiet', `cr:t${r.id}`),
        button(LA('Delete'), () => adminDo({ action: 'rule.delete', id: r.id }, LA('Rule deleted')), 'btn-quiet', `cr:d${r.id}`))))
        : empty(LA('No rules yet: every message shows.')),
      el('div', { class: 'adm-form adm-rule-form' }, rAction, rKind, rMatch, rText),
      el('div', { class: 'adm-form adm-rule-form' },
        el('span', { class: 'muted', text: LA('Only messages from') }), rFrom, el('span', { class: 'muted', text: LA('until') }), rTo,
        el('span', { class: 'muted', text: LA('(leave empty for all time)') }), button(LA('Add rule'), addRule, 'btn-primary', 'cr:add')));
  };

  // A plugin's own wording of kills and deaths, with placeholders (src/stats/killformats.js).
  const formatsCard = () => {
    const list = d.kill_formats || [];
    const ff = (admin.formatForm ??= { text: '', type: null }); // type: null until one is picked, which goes by the placeholders
    const text = el('input', { class: 'adm-input kf-text', type: 'text', placeholder: '☠ {subject} was slain by {killer} using {weapon}', maxlength: '200',
      autocomplete: 'off', spellcheck: 'false', 'aria-label': LA('Message format'), 'data-fk': 'kf:text' });
    text.value = ff.text;
    const type = select([['kill', LA('Kill message')], ['death', LA('Death message')]], null, LA('Kill or death'), 'kf:type');
    const auto = () => (ff.text.includes('{killer}') ? 'kill' : 'death');
    const sync = () => {
      const kill = ff.text.includes('{killer}');
      if (!kill) ff.type = null; // (a kill needs one)
      type.options[0].disabled = !kill;
      type.value = ff.type ?? auto();
    };
    text.addEventListener('input', () => { ff.text = text.value; sync(); });
    type.addEventListener('change', () => { ff.type = type.value; });
    const put = (what) => {
      const at = text.selectionStart ?? text.value.length, to = text.selectionEnd ?? at;
      text.setRangeText(what, at, to, 'end');
      ff.text = text.value;
      sync();
      text.focus();
    };
    const add = async () => {
      if (!ff.text.trim()) { text.focus(); return; }
      const before = list.length;
      await adminDo({ action: 'format.add', format: ff.text, type: ff.type ?? auto() }, LA('Format added · messages already in the log are read too'));
      if ((admin.data.kill_formats?.length ?? 0) > before) { Object.assign(ff, { text: '', type: null }); renderAdmin(); }
    };
    onEnter(text, add);
    const words = (f) => f.split(/(\{[a-z]+\})/).filter(Boolean).map((p) => (/^\{[a-z]+\}$/.test(p) ? el('span', { class: 'kf-part', text: p }) : p));
    const parts = [['{subject}', LA('who died')], ['{killer}', LA('who killed them')], ['{weapon}', LA('what they used')]];
    sync();
    return card(LA('Kill and death messages'), LA('for plugins with their own wording'),
      el('p', { class: 'adm-note', text: LA('Messages that fit a format show like the game’s own kills and deaths, and count on the Combat page. The whole message has to fit, symbols included.') }),
      el('p', { class: 'adm-note kf-safe' }, icon(SYS_ICONS.system, 16), el('span', {}, el('strong', { text: LA('Only server messages are read') }), ` · ${LA('They have this icon in the Chat log. What players type never counts, so nobody can fake a kill.')}`)),
      list.length ? el('ul', { class: 'adm-list adm-scroll' }, ...list.map((f) => el('li', {},
        el('span', { class: `adm-rule-tag kf-${f.type}`, text: f.type === 'kill' ? LA('Kill') : LA('Death') }),
        el('span', { class: 'adm-main kf-format' }, ...words(f.format)),
        el('span', { class: 'muted adm-when', text: f.reading ? LA('reading the log…') : LAn(f.matches, 'matches {n} message', 'matches {n} messages') }),
        button(LA('Delete'), () => adminDo({ action: 'format.delete', id: f.id }, LA('Format deleted · its messages are server messages again')), 'btn-quiet', `kf:d${f.id}`))))
        : empty(LA('No formats yet: only the game’s own messages count.')),
      el('div', { class: 'adm-form adm-rule-form' }, text, type, button(LA('Add format'), add, 'btn-primary', 'kf:add')),
      el('div', { class: 'kf-parts' }, el('span', { class: 'muted', text: LA('Placeholders') }),
        ...parts.map(([p, about]) => el('span', { class: 'kf-pick' }, button(p, () => put(p), 'btn-quiet kf-part', `kf:p${p}`), el('span', { class: 'muted', text: about })))));
  };

  // Whether players can link their own Minecraft account to chat from the website, and which (src/accounts/chatlink.js).
  const webChatCard = () => {
    const c = d.chat_link;
    if (!c) return null;
    const save = (change, fk) => chatSettingSave({ chat_link: { ...c, ...change } }, fk);
    const tick = (on, fk, text, change, warning) => {
      const box = el('input', { type: 'checkbox', 'data-fk': fk, disabled: admin.chatBusy ? '' : null });
      box.checked = on;
      box.addEventListener('change', () => {
        if (box.checked && warning && !confirm(warning)) { box.checked = false; return; }
        save(change(box.checked), fk);
      });
      return el('label', { class: 'adm-check adm-check-lg' }, box, el('span', { text }));
    };
    const who = (value, title, about, warning) => {
      const radio = el('input', { type: 'radio', name: 'adm-link-who', class: 'wiz-vis-radio', 'data-fk': `link:who:${value}`, disabled: admin.chatBusy ? '' : null });
      radio.checked = c.who === value;
      radio.addEventListener('change', () => {
        if (warning && !confirm(warning)) { redraw(); return; }
        save({ who: value }, `link:who:${value}`);
      });
      return el('label', { class: 'wiz-vis-opt' }, radio, el('span', { class: 'wiz-vis-title', text: title }), el('span', { class: 'wiz-vis-text', text: about }));
    };
    // the groups to pick from, with any picked before that the server no longer has
    const groups = [...d.chat_groups, ...c.groups.filter((g) => !d.chat_groups.some((x) => x.id === g)).map((g) => ({ id: g, name: g }))];
    const advanced = el('details', { class: 'adm-link-more' }, el('summary', { text: LA('Advanced: only some LuckPerms groups') }),
      groups.length ? el('div', { class: 'adm-checks' }, ...groups.map((g) => tick(c.groups.includes(g.id), `link:g:${g.id}`, g.name,
        (on) => ({ groups: on ? [...c.groups, g.id] : c.groups.filter((x) => x !== g.id) }))))
        : el('p', { class: 'adm-note', text: LA('No groups yet. The mod sends them when players with LuckPerms groups are online.') }),
      el('p', { class: 'adm-note muted', text: LA('Tick none to let every group chat. This goes by a player’s primary group, and doesn’t apply to players you linked yourself on Players.') }));
    advanced.open = admin.linkMore ?? c.groups.length > 0;
    advanced.addEventListener('toggle', () => { admin.linkMore = advanced.open; });
    return card(LA('Web chat'), LA('chatting from this website · saved as you click'), field(LA('Linking accounts'), el('div', { class: 'adm-link-more' },
      tick(c.on, 'link:on', LA('Let players link their own Minecraft account'), (on) => ({ on })),
      el('p', { class: 'adm-note adm-link-note', text: LA('Off, only you decide who chats as which player, on Players. On, the Chat log shows a button to link an account: the player types /mcstats connect in game, then clicks Connect on the website. That also makes them a member, so you see their email on Roles.') }),
      c.on && d.commands?.off.includes('connect') ? el('p', { class: 'adm-note adm-cmd-warn', text: LA('/mcstats connect is switched off on Mod and commands, so nobody can link here until it’s back on.') }) : null,
      !c.on ? null : el('div', { class: 'wiz-vis', role: 'radiogroup', 'aria-label': LA('Who can chat') },
        who('here', LA('Players who have been on this server'), LA('They link by typing the command in game here.')),
        who('any', LA('Anyone with a linked Minecraft account'), LA('Also people who linked on another server that uses mcstats. They chat as the player they are there.'),
          `${LA('Let anyone with a linked Minecraft account chat?')}\n\n${LA('People could chat in your game without ever joining it. If your server has a whitelist or verifies its players, this goes around that.')}\n\n${LA('Who they are is only as sure as the server they linked on: a dishonest one could claim to have any player.')}`)),
      !c.on ? null : c.who === 'here' ? advanced : el('div', { class: 'adm-link-more' },
        tick(c.cracked, 'link:cracked', LA('Also accounts linked on cracked servers'), (on) => ({ cracked: on }),
          `${LA('Let in accounts linked on cracked servers?')}\n\n${LA('Anyone can join a cracked server under any name, so someone could chat here as a player they aren’t.')}`),
        el('p', { class: 'adm-note muted', text: LA('They can’t whisper, and can’t chat as a player who’s already linked, on your staff or known by that name here.') })))),
      field(LA('Whispers'), whisperTicks()),
      d.broadcast && field(LA('Broadcasts'), broadcastTick()));
  };
  // On a network: whether you're asked before a message goes to all its servers, and the same for every admin.
  const broadcastTick = () => {
    const save = async (ask, all, fk) => {
      if (admin.chatBusy) return;
      admin.chatBusy = true;
      try {
        await saveBroadcastAsk(ask, all);
        toast(all ? LA('Saved for all admins') : LA('Saved'));
      } catch (err) {
        toast(LA('Not saved: {why}', { why: err.message }), { error: true, ms: 5000 });
      } finally {
        admin.chatBusy = false;
        if (admin.tab === 'chatlog') renderAdmin();
        document.querySelector(`#admin [data-fk="${CSS.escape(fk)}"]`)?.focus({ preventScroll: true });
      }
    };
    const box = el('input', { type: 'checkbox', 'data-fk': 'broadcast:ask', disabled: admin.chatBusy ? '' : null });
    box.checked = d.broadcast.ask;
    box.addEventListener('change', () => save(box.checked, false, 'broadcast:ask'));
    const all = el('button', { type: 'button', class: 'btn', 'data-fk': 'broadcast:all', text: d.broadcast.ask ? LA('Turn on for all admins') : LA('Turn off for all admins') });
    all.addEventListener('click', () => save(d.broadcast.ask, true, 'broadcast:all'));
    return el('div', { class: 'adm-link-more' },
      el('label', { class: 'adm-check adm-check-lg' }, box, el('span', { text: LA('Ask me before sending a message to all servers') })),
      el('p', { class: 'adm-note muted adm-check-note', text: LA('Only for your account. The button gives every admin of this server the same.') }),
      el('div', { class: 'srv-row' }, all));
  };
  // Whispers to and from people on the website (src/stats/whisper.js): all of it, or each way.
  const whisperTicks = () => {
    const w = d.whispers;
    const tick = (key, text, under) => {
      const box = el('input', { type: 'checkbox', 'data-fk': `whisper:${key}`, disabled: admin.chatBusy || (under && !w.on) ? '' : null });
      box.checked = w[key] && (!under || w.on);
      box.addEventListener('change', () => chatSettingSave({ whispers: { ...w, [key]: box.checked } }, `whisper:${key}`));
      return el('label', { class: `adm-check adm-check-lg${under ? ' adm-check-under' : ''}` }, box, el('span', { text }));
    };
    return el('div', { class: 'adm-link-more' }, tick('on', LA('Use whispers on the website')),
      tick('send', LA('People can send whispers from the website'), true), tick('receive', LA('People can receive whispers on the website'), true),
      tick('admins', LA('Admins can see all whispers in the Chat log'), true),
      el('p', { class: 'adm-note muted adm-check-note', text: LA('Every whisper from when you switch this on, also between two players in game (needs mod 2.29.0). Everyone with the Admin page permission sees them. Let your players know.') }),
      el('p', { class: 'adm-note muted', text: LA('Whispers are /w, /msg and /tell. Switched off, mcstats passes none on and keeps none, and hides the ones it kept before. Whispers between two players in game are only recorded while admins can see all whispers.') }));
  };

  const gapsCard = () => {
    const gapNote = el('span', { class: 'muted adm-gap-note', text: admin.gapNote || '' });
    return card(LA('Missed checks'), LA('filled in every hour at :07 from joins and leaves, once the chat log catches up'),
      el('div', { class: 'adm-form' }, button(LA('Fill gaps now'), async () => {
        gapNote.textContent = LA('Working…');
        try {
          const { gaps } = await adminPost({ action: 'gaps.fill' });
          const done = gaps.filter((g) => g.filled), waiting = gaps.filter((g) => !g.filled);
          admin.gapNote = !gaps.length ? LA('No gaps in the last 2 days.')
            : [done.length ? LAn(done.length, 'Filled {n} gap ({minutes} minutes).', 'Filled {n} gaps ({minutes} minutes).', { minutes: num(done.reduce((n, g) => n + g.minutes, 0)) }) : '',
              ...waiting.map((g) => LA('{from} to {to}: waiting ({why}).', { from: when(g.from * 1000), to: when(g.to * 1000), why: g.why }))].filter(Boolean).join(' ');
        } catch (err) {
          admin.gapNote = err.message;
        }
        gapNote.textContent = admin.gapNote;
      }), gapNote));
  };

  // What has happened to the live link, newest first. Its times say how long ago, or, with a click on their heading, when it was.
  const linkLog = (log, secs) => {
    const asked = nowSec();
    const head = el('button', { type: 'button', class: 'adm-log-switch', title: LA('Switch between how long ago and the time') });
    const times = log.map(() => el('span', { class: 'muted adm-when' }));
    const paint = () => {
      const clock = recall('linkTimes') === 'clock';
      head.replaceChildren(clock ? LA('Time') : LA('How long ago'), ' ', el('span', { 'aria-hidden': 'true', text: '⇄' }));
      log.forEach((e, i) => { times[i].textContent = clock ? when((asked - e.ago) * 1000) : LA('{time} ago', { time: secs(e.ago) }); });
    };
    head.addEventListener('click', () => { remember('linkTimes', recall('linkTimes') === 'clock' ? 'ago' : 'clock'); paint(); });
    paint();
    return el('div', { class: 'adm-log' }, el('div', { class: 'adm-log-head' }, el('span', { text: LA('What happened') }), head),
      el('ul', { class: 'adm-list adm-scroll' }, ...log.map((e, i) => el('li', {}, el('span', { class: 'adm-main', text: e.what }), times[i]))));
  };

  // The server mod's connection, both halves: its uploads (chat, stats, who's online every 20 seconds, whatever web chat
  // is set to) and its live link (web chat into the game, and Liveview's handshake). Test checks the whole thing.
  const linkCard = () => {
    const l = d.link, up = d.uploads || {};
    const secs = (n) => (n == null ? '–' : n < 90 ? LA('{n}s', { n }) : n < 5400 ? LA('{n} min', { n: Math.round(n / 60) }) : LA('{n} h', { n: (n / 3600).toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }));
    const sinceTs = (ts) => (ts ? secs(Math.max(0, Math.round(nowSec() - ts))) : null);
    // 2.8.0 and newer open the live link for Liveview even with web chat off
    const newer = (v) => { const m = /^(\d+)\.(\d+)/.exec(v || ''); return !!m && (+m[1] > 2 || (+m[1] === 2 && +m[2] >= 8)); };
    const version = l?.version || l?.last_version;
    const row = (on, title, text) => el('div', { class: 'adm-link-now' },
      el('span', { class: `adm-link-dot${on === true ? ' up' : on === null ? ' unsure' : ''}` }), el('strong', { text: title }), el('span', { class: 'muted', text }));

    // the uploads: heard in the last minute counts as arriving (the who's-online report comes every 20 seconds)
    const lastUp = up.ago != null ? up.ago : up.last_at ? Math.round(nowSec() - up.last_at) : null;
    const arriving = lastUp != null && lastUp < 75;
    const uploads = row(arriving ? true : lastUp == null ? null : false, arriving ? LA('Uploads arriving') : lastUp == null ? LA('No uploads yet') : LA('Uploads stopped'),
      arriving ? LA('chat, stats and who’s online · last {time} ago', { time: secs(lastUp) }) + (version ? ' · ' + LA('mod {version}', { version }) : '')
        : lastUp == null ? LA('nothing from the mod yet: once it’s installed with this server’s key, it sends who’s online every 20 seconds')
        : LA('last one {time} ago: the server is off, or the mod isn’t running', { time: sinceTs(up.last_at) || secs(lastUp) }));

    // the live link
    const live = !l ? row(null, LA('Live link'), LA('couldn’t be checked'))
      : l.linked && l.off ? row(true, LA('Live link connected, web chat off'), LA('Liveview works. Messages from this site don’t reach the game, because the mod’s config file says web_chat=false. Change it to true to turn web chat on.'))
      : l.linked ? row(true, LA('Live link connected'), [LA('web chat and Liveview'), l.connected_ago != null ? LA('connected {time} ago', { time: secs(l.connected_ago) }) : null, LA('last heard {time} ago', { time: secs(l.heard_ago) })].filter(Boolean).join(' · '))
      : l.off && newer(version) ? row(false, LA('Live link closed'), LA('Web chat and Liveview are both turned off in the mod’s config file (web_chat=false and liveview=false), so the link isn’t needed. Chat and stats still arrive. Change either line to true to turn it back on.'))
      : l.off ? row(false, LA('Live link closed'), LA('Web chat is turned off in the mod’s config file (web_chat=false). Chat and stats still arrive, but messages from this site can’t reach the game. Liveview needs mod 2.8.0 or newer to work with web chat off.') + (version ? ' ' + LA('This server runs {version}.', { version }) : ''))
      : row(false, LA('Live link not connected'), arriving ? LA('Chat and stats arrive, but web chat and Liveview wait until the mod reconnects. It retries by itself.') : LA('Web chat and Liveview wait until the mod reconnects.'));

    const result = el('div', { class: 'adm-link-result', role: 'status' }, ...(admin.linkResult || []));
    const test = button(LA('Test connection'), async () => {
      admin.linkResult = [el('span', { class: 'muted', text: LA('Testing… this waits up to 30 seconds for the mod’s next upload.') })];
      result.replaceChildren(...admin.linkResult);
      test.disabled = true;
      try {
        const t = await adminPost({ action: 'link.test' });
        const lines = [];
        const line = (ok, text, ...more) => lines.push(el('p', { class: `adm-link-line ${ok ? 'ok' : ok === null ? 'unsure' : 'bad'}` }, el('span', { class: 'adm-link-mark', text: ok ? '✓' : ok === null ? '–' : '✕', 'aria-hidden': 'true' }), el('span', {}, text, ...more)));
        if (t.uploads.ok) line(true, t.uploads.ago ? LA('Uploads: the mod sent one {n}s ago.', { n: t.uploads.ago }) : LA('Uploads: the mod sent one just now.'));
        else line(false, LA('Uploads: nothing from the mod in 30 seconds.') + (t.uploads.last_at ? ' ' + LA('The last was {time} ago.', { time: sinceTs(t.uploads.last_at) }) : ''));
        const ln = t.link;
        if (t.probe.ok) line(true, (ln?.off ? LA('Live link: the mod answered in {ms} ms (web chat is off, Liveview works).', { ms: t.probe.ms }) : LA('Live link: the mod answered in {ms} ms.', { ms: t.probe.ms })) + ' ' + LA('Nothing was shown in game.'));
        else if (ln?.off && newer(ln?.last_version)) line(null, LA('Live link: closed, because web chat and Liveview are both turned off in the mod’s config file. That’s fine if you don’t use them.'));
        else if (ln?.off) line(false, LA('Live link: closed, because web chat is turned off in the mod’s config file and this mod is older than 2.8.0. Update the mod to use Liveview with web chat off.'));
        else line(false, LA('Live link: no answer ({why}).', { why: t.probe.why }));
        if (t.server_up === true) line(true, LA('Server: online, by its status check.'));
        else if (t.server_up === false) line(false, LA('Server: offline, by its status check.'));
        if (t.quiet) {
          const ed = t.quiet.edition && MOD_EDS[t.quiet.edition];
          line(false, (ed ? LA('The server is up but the mod is silent. Most often that’s a jar for the wrong software: this server runs {software}, so it needs the {kind}.', { software: ed.name + editionWhy(t.quiet), kind: ed.kind })
            : LA('The server is up but the mod is silent. Most often that’s a jar for the wrong software.')) + ' ' + LA('Download:') + ' ', ...editionLinks(t.quiet.jars, t.quiet.edition));
        } else if (!t.uploads.ok && t.server_up !== true) line(null, LA('If the server is running, check its log for lines starting with [mcstats].'));
        admin.linkResult = lines;
        d.link = ln;
        if (t.uploads.ok) d.uploads = { ...(d.uploads || {}), ago: t.uploads.ago };
      } catch (err) {
        admin.linkResult = [el('span', { class: 'muted', text: err.message })];
      }
      renderAdmin();
    });
    return card(LA('Mod connection'), LA('what the server mod sends, and its live link for web chat and Liveview'),
      el('div', {}, uploads, live,
        el('div', { class: 'adm-form' }, test), result,
        l?.log?.length ? linkLog(l.log.slice().reverse(), secs)
          : empty(LA('Nothing has happened to the live link lately.'))));
  };

  // every jar the site has, by edition (the Fabric mod, the Paper plugin or the Forge mod), Minecraft version and mod version,
  // starting on the one the server needs: the edition its mod said it is when it connected
  const downloadCard = () => {
    const m = d.mod;
    if (!m) return null;
    const runs = d.link?.minecraft;
    const known = m.server_edition || null;
    admin.edition ||= known || window.mcstatsUI.savedEdition();
    const UI = window.mcstatsUI;
    const where = el('div', { class: 'mod-edition-steps' });
    const fill = (e) => {
      if (!e) {
        where.replaceChildren(el('p', { class: 'site-hint mod-edition-wait', text: LA('Pick one to see what to download.') }));
        return;
      }
      const folder = e === 'paper' ? 'plugins/' : 'mods/';
      const old = e === 'paper' ? 'mcstats-paper' : e === 'forge' ? 'mcstats-forge' : 'mcstats-fabric / mcstats-chat';
      // the server's own edition starts on the jar for its Minecraft version; the other starts on the newest
      where.replaceChildren(
        modPicker(m.downloads, { suggested: e === known ? m.suggested : null, latest: m.version, edition: e }),
        el('p', { class: 'site-sub' }, LA('Put the jar in the server’s') + ' ', el('code', { text: folder }), ' ' + LA('folder in place of any older {old} jar, and restart the server. The config file stays as it is.', { old }) + ' ',
          el('a', { href: '/mod', text: LA('What it needs and how to install it') })));
    };
    fill(admin.edition);
    const said = d.mod_edition || {};
    const kindOf = (e) => MOD_EDS[e]?.kind || UI.EDITIONS[e].kind;
    const what = known && UI.EDITIONS[known] && said.from === 'ping' && said.software ? LA('The server says it runs {software}, so the {kind} is picked below.', { software: said.software, kind: kindOf(known) })
      : known && UI.EDITIONS[known] ? (runs ? LA('The server runs the {kind} on Minecraft {version}, so that’s picked below.', { kind: kindOf(known), version: runs }) : LA('The server runs the {kind}, so that’s picked below.', { kind: kindOf(known) }))
      : runs ? LA('The server runs Minecraft {version}, so that’s picked below.', { version: runs }) : LA('Players don’t install anything.');
    return el('section', { class: 'card adm-card mod-page adm-mod-dl' },
      el('h2', { class: 'site-title', text: LA('The mcstats mod') }),
      el('p', { class: 'site-sub', text: `${LA('It runs on the Minecraft server and sends what happens there to these pages, as a Fabric mod, a Paper plugin or a Forge mod.')} ${what}` }),
      UI.editionChoice(admin.edition, (e) => { admin.edition = e; fill(e); }),
      where,
      // the key that ties the mod to this server is made in setup, by its owners
      site.super && MCS.slug ? el('p', { class: 'site-sub' }, LA('The key in the mod’s config file is what ties it to this server.') + ' ',
        el('a', { href: `/new?server=${encodeURIComponent(MCS.slug)}&step=4`, text: LA('Make a new key in setup') }), ' ' + LA('(the old one stops working at once).')) : null);
  };

  // whether the mod may update itself (mod 2.14.0): off unless the server's owners switch it on, since it puts new
  // code on their Minecraft server (src/live/link.js offers the jar only then). The config file can still refuse it.
  const autoCard = () => {
    const owner = !!site.super;
    const box = el('input', { type: 'checkbox', 'data-fk': 'mod:auto', disabled: !owner || admin.autoBusy ? '' : null });
    box.checked = !!d.mod_auto_update;
    box.addEventListener('change', () => modAutoSave(box.checked));
    const runs = d.link?.last_version;
    return card(LA('Updates'), LA('whether the mod updates itself · saved as you click'),
      field(LA('New versions'), el('label', { class: 'adm-check adm-check-lg' }, box, el('span', { text: LA('Let the mod update itself') })),
        LA('Off by default. When it’s on and a new version is out, the mod downloads the jar for this server’s software and Minecraft version from mcstats.live, checks it, and puts it in place of the old one. Most updates start at once, without a restart; the rest start with the next one. When it’s off, operators are told in game and this page says what to download.')),
      el('p', { class: 'adm-note muted' }, (runs && !modUpdatesItself(runs) ? LA('Needs mod {version} or newer (the server runs {runs}, so update it by hand once more).', { version: MOD_AUTO_FROM.join('.'), runs })
        : LA('Needs mod {version} or newer.', { version: MOD_AUTO_FROM.join('.') })) + ' ' + LA('The server’s config file has to allow it too (off on new servers from mod {version}), with', { version: '2.37.0' }) + ' ',
        el('code', { text: 'auto_update=true' }), ' ' + LA('in mcstats-chat.properties.')),
      owner ? null : el('p', { class: 'adm-note', text: LA('Only the server’s owners and admins can change this.') }));
  };

  // the mod's /mcstats commands, each with a switch: one that's off is gone in game for everyone (src/mod/commands.js).
  // And whether the In-game commands box on the Activity page starts closed. Both are saved as they're clicked.
  const commandsCard = () => {
    const c = d.commands;
    if (!c) return null;
    const busy = !!admin.cmdBusy;
    const groups = [];
    for (const [cmd, what, id] of modCommands()) {
      const g = id && groups.find((x) => x.id === id);
      if (g) g.rows.push([cmd, what]);
      else groups.push({ id, rows: [[cmd, what]] });
    }
    const row = ({ id, rows }) => {
      const on = !id || !c.off.includes(id);
      const fk = `cmd:${id || 'help'}`;
      const box = el('input', { type: 'checkbox', 'data-fk': fk, disabled: !id || busy ? '' : null });
      box.checked = on;
      const name = rows[0][0];
      box.addEventListener('change', () => commandsSave(
        { commands_off: box.checked ? c.off.filter((x) => x !== id) : [...c.off, id] }, fk, box.checked ? LA('{command} is on', { command: name }) : LA('{command} is off', { command: name }), true));
      return el('li', { class: on ? null : 'off' }, el('label', { class: 'adm-cmd' }, box,
        el('span', { class: 'adm-cmd-rows' }, ...rows.map(([cmd, what]) => el('span', { class: 'adm-cmd-row' },
          el('code', { text: cmd === '/mcstats' ? '/mcstats · /mcstats view' : cmd }), el('span', { class: 'adm-cmd-what', text: L(what) })))),
        !id ? el('span', { class: 'muted adm-cmd-tag', text: LA('always on') }) : on ? null : el('span', { class: 'adm-rule-tag hide', text: LA('Off') })));
    };
    const old = c.supported === false
      ? el('p', { class: 'adm-note adm-cmd-warn', text: LA('The server’s mod is {version}, and switching commands off needs {needs} or newer. Until it’s updated every command stays on in game, whatever is picked here.', { version: d.link?.last_version || LA('an older version'), needs: c.needs }) })
      : c.supported == null ? el('p', { class: 'adm-note', text: LA('Switching a command off needs mod {version} or newer on the server.', { version: c.needs }) }) : null;
    const fold = el('input', { type: 'checkbox', 'data-fk': 'cmd:fold', disabled: busy ? '' : null });
    fold.checked = c.fold;
    fold.addEventListener('change', () => commandsSave({ commands_fold: fold.checked }, 'cmd:fold',
      fold.checked ? LA('The commands box starts closed') : LA('The commands box starts open')));
    return card(LA('/mcstats commands'), LA('what players can type in game · saved as you click'),
      el('p', { class: 'adm-note', text: LA('A command that’s switched off is gone for everyone within a moment: it doesn’t run, and it leaves tab completion, /mcstats help, the menus and the list on the Activity page.') }),
      old,
      el('ul', { class: 'adm-cmds' }, ...groups.map(row)),
      field(LA('On the Activity page'), el('label', { class: 'adm-check adm-check-lg adm-cmd-fold' }, fold, el('span', { text: LA('Keep the In-game commands box closed until someone opens it') })),
        LA('On by default. The box’s heading opens it. Switched off, the list is always showing.')));
  };

  // the mod's /liveview commands, to read: they aren't switched on or off here
  const liveviewCard = () => {
    const list = (rows) => el('ul', { class: 'adm-cmds adm-cmds-ro' }, ...rows.map(([cmd, what]) => el('li', {},
      el('span', { class: 'adm-cmd-row' }, el('code', { text: cmd }), el('span', { class: 'adm-cmd-what', text: what })))));
    return card(LA('/liveview commands'), LA('for reference; these can’t be switched off here'),
      el('p', { class: 'adm-note', text: LA('They come with Liveview. All but help only work for the Minecraft server’s operators, so players can’t run them.') }),
      el('p', { class: 'adm-note', text: LA('From mod 2.22.0, the Liveview ticks on Admin → Roles decide who may watch and use controls. The access and key commands only matter with an older mod.') }),
      el('h3', { class: 'adm-cmds-cap', text: LA('Everyone') }), list(LIVEVIEW_COMMANDS.filter((r) => !r[2])),
      el('h3', { class: 'adm-cmds-cap', text: LA('Operators') }), list(LIVEVIEW_COMMANDS.filter((r) => r[2])));
  };

  // How to update: the jar for the server's software (src/admin/admin.js modEdition) with the others a click away in case
  // that's wrong, or, when it isn't known, each one and where it goes. The wrong one doesn't load at all.
  // Before that, how the mod's update of itself is going (mod 2.14.0, src/admin/admin.js autoState): once the new jar is in
  // place there's nothing to do but restart; otherwise why it hasn't, above the steps to do it by hand.
  const updateHow = (mu) => {
    const a = mu.auto;
    const by = (lead) => [el('p', { class: 'adm-note' }, ...lead), byHand(mu)];
    if (a?.state === 'soon') {
      return el('p', { class: 'adm-note' }, el('strong', { text: LA('Nothing to do.') + ' ' }),
        LA('The server updates mcstats {old} to {new} itself within a few minutes of a release, without a restart. If it hasn’t after 15 minutes, this page says why and how to do it by hand.', { old: mu.current, new: mu.latest }));
    }
    if (a?.state === 'live') {
      return el('p', { class: 'adm-note' }, el('strong', { text: LA('Updating now.') + ' ' }),
        LA('The server downloaded mcstats {new} and is starting it in place of {old}, without a restart. This page shows the new version once it reconnects.', { old: mu.current, new: mu.latest }));
    }
    if (a?.state === 'staged') {
      return el('p', { class: 'adm-note' }, el('strong', { text: LA('Ready.') + ' ' }),
        (a.restart === 'when_empty' ? LA('The server downloaded mcstats {new} and put it in place of {old}. It starts the next time the server restarts, which the mod does by itself once nobody has been on for 5 minutes.', { old: mu.current, new: mu.latest })
          : LA('The server downloaded mcstats {new} and put it in place of {old}. It starts the next time the server restarts; nothing else to do.', { old: mu.current, new: mu.latest })) + ' '
          + (a.note ? LA('It couldn’t start without a restart: {why}.', { why: a.note }) + ' ' : ''),
        el('span', { class: 'muted', text: LA('The old jar is kept beside it as a .jar.old file until then.') }));
    }
    if (a?.state === 'downloading') return by([LA('The server is downloading mcstats {new} to update itself; once it’s in place it starts with the next restart. To do it by hand instead:', { new: mu.latest })]);
    if (a?.state === 'failed') return by([a.error ? LA('The server couldn’t update itself: {why}. It tries again later. To update it by hand:', { why: a.error }) : LA('The server couldn’t update itself. It tries again later. To update it by hand:')]);
    if (a?.state === 'manual') return by([a.error ? LA('The server can’t update itself ({why}). To update it:', { why: a.error }) : LA('The server can’t update itself. To update it:')]);
    if (a?.state === 'off') return by([LA('Updating itself is switched on here, but the server’s config refuses it') + ' (', el('code', { text: 'auto_update=false' }), ' ' + LA('in mcstats-chat.properties).') + ' ' + LA('To update it:')]);
    if (!modUpdatesItself(mu.current)) return [byHand(mu), el('p', { class: 'adm-note muted', text: LA('From {version} on, the mod can download new versions and start them itself, most of them without a restart, if you switch that on under Updates below.', { version: MOD_AUTO_FROM.join('.') }) })];
    if (!d.mod_auto_update) return [byHand(mu), el('p', { class: 'adm-note muted', text: LA('Or let the mod do it: switch on Updates below, and it downloads this version and the ones after it by itself.') })];
    return byHand(mu);
  };
  const byHand = (mu) => {
    const ed = MOD_EDS[mu.edition];
    if (ed && mu.jar_url) {
      const others = Object.fromEntries(Object.entries(mu.jars || {}).filter(([e]) => e !== mu.edition));
      return el('p', { class: 'adm-note' },
        LA('To update:') + ' ', el('a', { href: mu.jar_url, download: '', text: LA('download {file}', { file: mu.jar }) }),
        ', ' + LA('the {kind}{why}. Put it in the server’s {folder} folder in place of the old {old} jar, and restart the server. The config file stays as it is.', { kind: ed.kind, why: editionWhy(d.mod_edition || {}), folder: ed.folder, old: ed.old }) + ' ',
        el('span', { class: 'muted' }, LA('Not {software}?', { software: ed.name }) + ' ', ...editionLinks(others)));
    }
    return el('p', { class: 'adm-note' },
      LA('To update, download the jar for the server’s software:') + ' ', ...editionLinks(mu.jars),
      '. ' + LA('Paper’s (for Paper, Purpur and Spigot) goes in the plugins folder; Fabric’s and Forge’s go in the mods folder. Put it in place of the old mcstats jar and restart the server; the config file stays as it is. A jar for other software won’t load.'));
  };

  // a newer mod than the server runs (src/mod/modupdate.js): what changed in each release since, and how to update
  const updateCard = () => {
    const mu = d.mod_update;
    if (!mu) return null;
    // what changed is kept short (style.css .adm-update-body.short), so the cards under it stay in sight;
    // Read more opens it all the way. No button when it all fits anyway.
    const body = el('div', { class: `adm-update-body${admin.updateOpen ? '' : ' short'}` },
      ...mu.releases.map((r) => el('div', { class: 'adm-release' },
        el('h3', {},
          el('span', { text: r.version }),
          r.date ? el('span', { class: 'muted', text: ` · ${r.date}` }) : '',
          r.urgent ? el('span', { class: 'adm-rule-tag hide', text: LA('Urgent') }) : ''),
        ...(r.urgent_why ? [el('p', { class: 'adm-release-urgent', text: r.urgent_why })] : []),
        ...(r.summary ? [el('p', { class: 'adm-note', text: r.summary })] : []),
        ...r.changes.map((c) => el('div', {},
          el('h4', { text: c.section }),
          el('ul', { class: 'adm-release-list' }, ...c.items.map((it) => el('li', {},
            ...(it.title ? [el('strong', { text: `${it.title}. ` })] : []), it.text))))))));
    const more = el('button', { class: 'btn adm-update-more', type: 'button', 'aria-expanded': String(!!admin.updateOpen), text: admin.updateOpen ? LA('Show less') : LA('Read more') });
    more.addEventListener('click', () => {
      admin.updateOpen = !admin.updateOpen;
      body.classList.toggle('short', !admin.updateOpen);
      more.textContent = admin.updateOpen ? LA('Show less') : LA('Read more');
      more.setAttribute('aria-expanded', String(admin.updateOpen));
      if (!admin.updateOpen) body.closest('.adm-update')?.scrollIntoView({ block: 'nearest' });
    });
    requestAnimationFrame(() => {
      if (admin.updateOpen || body.scrollHeight > body.clientHeight + 4) return;
      body.classList.remove('short');
      more.hidden = true;
    });
    return el('section', { class: `card adm-card adm-update${mu.urgent ? ' urgent' : ''}` },
      el('div', { class: 'card-head' },
        el('h2', { text: mu.auto?.state === 'live' || mu.auto?.state === 'soon' ? LA('The server mod is updating')
          : mu.auto?.state === 'staged' ? (mu.urgent ? LA('Urgent server mod update: restart to start it') : LA('A server mod update is ready'))
          : mu.urgent ? LA('Urgent: update the server mod') : LA('A newer server mod is out') }),
        el('span', { class: 'card-sub', text: `mcstats ${mu.current} → ${mu.latest}` })),
      ...(mu.urgent ? [el('ul', { class: 'adm-update-why' }, ...mu.urgent_why.map((w) => el('li', { text: w })))] : []),
      ...[updateHow(mu)].flat(),
      body, more);
  };

  /* ---- the Chat log and Combat pages, on or off for everyone ---- */
  const pagesCard = () => card(LA('Pages'), null,
    pageSwitch('chat_log', LA('Chat log page'), LA('When off, nobody sees this page, admins included. Chat is still recorded, but the website shows nothing players said, and whispers are off.'),
      LA('Hidden now: the mod’s config file has record_chat=false. Set it to true to bring the page back.')),
    pageSwitch('combat', LA('Combat page'), LA('When off, nobody sees this page, admins included. Deaths are still recorded, and players’ own pages still show their fights.')));

  const views = {
    players: playersView,
    teams: () => [sourceCard(), useCard(), wordCard(), teamsCard(), rosterCard()],
    chatlog: () => [pagesCard(), webChatCard(), formatsCard(), rulesCard(), deletedCard(), uncountedCard()],
    mod: () => [updateCard(), autoCard(), downloadCard(), commandsCard(), liveviewCard()],
    data: () => [linkCard(), gapsCard()],
  };
  const root = $('#admin');
  const listTop = root.querySelector('.adm-plist')?.scrollTop ?? null;
  root.replaceChildren(players, ...views[section]().filter(Boolean));
  if (listTop != null) { const l = root.querySelector('.adm-plist'); if (l) l.scrollTop = listTop; }
  if (focusKey) root.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
  renderAdminBar();
}

// Chat log rules (src/stats/chatrules.js): the kinds of line and ways to match, as the admin page names them.
const RULE_KINDS = [['system', LA('info messages')], ['server', LA('server messages')], ['chat', LA('chat messages')], ['say', LA('/say messages')], ['emote', LA('/me messages')],
  ['join', LA('join messages')], ['leave', LA('leave messages')], ['death', LA('death messages')], ['advancement', LA('advancement messages')]];
const RULE_MATCHES = [['any', LA('all of them')], ['exact', LA('that say exactly')], ['starts', LA('that start with')], ['contains', LA('that contain')], ['ends', LA('that end with')]];
function ruleText(r, when) {
  const kind = r.kind ? RULE_KINDS.find(([k]) => k === r.kind)?.[1] ?? r.kind : LA('messages of every kind');
  const what = r.match === 'any' ? LA('all {kind}', { kind }) : LA('{kind} {match} “{text}”', { kind, match: RULE_MATCHES.find(([m]) => m === r.match)[1], text: r.text });
  const span = r.from_ms && r.to_ms ? ' · ' + LA('{from} to {to}', { from: when(r.from_ms), to: when(r.to_ms) }) : r.from_ms ? ' · ' + LA('from {when}', { when: when(r.from_ms) }) : r.to_ms ? ' · ' + LA('until {when}', { when: when(r.to_ms) }) : '';
  return what[0].toUpperCase() + what.slice(1) + span;
}
// The server's test, for taking newly hidden lines off the page at once.
function ruleMatches(r, m) {
  const low = (v) => v.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (r.kind && r.kind !== m.kind) return false;
  if (r.from_ms != null && m.ts < r.from_ms) return false;
  if (r.to_ms != null && m.ts >= r.to_ms) return false;
  if (r.match === 'any') return true;
  const text = low(m.text), want = low(r.text.trim());
  return r.match === 'exact' ? text === want : r.match === 'starts' ? text.startsWith(want) : r.match === 'ends' ? text.endsWith(want) : text.includes(want);
}

// "Hide messages like this": the menu turns into a small form for a new Hide rule, starting from the
// line that was clicked (its kind, its exact text).
function hideLikeThis(m, row, e) {
  const kindName = RULE_KINDS.find(([k]) => k === m.kind)?.[1] ?? m.kind;
  const match = el('select', { 'aria-label': LA('Which messages') });
  for (const [v, text] of [['exact', LA('With exactly this text')], ['starts', LA('Starting with')], ['contains', LA('Containing')], ['any', LA('Every one of the {kind}', { kind: kindName })]]) match.append(el('option', { value: v, text }));
  const input = el('input', { type: 'text', maxlength: '300', spellcheck: 'false', autocomplete: 'off', 'aria-label': LA('Text to match') });
  input.value = m.text.slice(0, 300);
  match.addEventListener('change', () => { input.hidden = match.value === 'any'; if (!input.hidden) { input.focus(); input.select(); } });
  const onlyKind = el('input', { type: 'checkbox' }), past = el('input', { type: 'checkbox' });
  onlyKind.checked = past.checked = true;
  const go = async () => {
    if (match.value !== 'any' && !input.value.trim()) { input.focus(); return; }
    if (match.value === 'any') onlyKind.checked = true; // never every message of every kind
    const rule = { action: 'hide', kind: onlyKind.checked ? m.kind : null, match: match.value, text: input.value, from_ms: past.checked ? null : Date.now(), to_ms: null };
    closeAdminMenu();
    let res;
    try {
      res = await adminPost({ action: 'rule.add', rule });
    } catch (err) {
      if (err instanceof DbLimitError) showError(err.message);
      toast(err.message, { error: true });
      return;
    }
    toast(`${res.changed ? LAn(res.changed, 'Hid {n} message', 'Hid {n} messages') : LA('Rule added')} · ${LA('change it under Chat log rules on the admin page')}`, { ms: 5000 });
    admin.data = null; // the admin page reads the rules again
    if (dropMessages((x) => ruleMatches(rule, x)) && !$('#view-chat').hidden) { syncSearchBar(); renderChat(); }
  };
  const ok = el('button', { type: 'button', class: 'ctx-primary', text: LA('Hide') });
  ok.addEventListener('click', go);
  input.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); go(); } });
  adminMenu.replaceChildren(el('div', { class: 'ctx-attr ctx-rule' },
    el('div', { class: 'ctx-label', text: LA('Hide from the chat log') }), match, input,
    el('label', { class: 'ctx-check' }, onlyKind, el('span', { text: LA('Only {kind}', { kind: kindName }) })),
    el('label', { class: 'ctx-check' }, past, el('span', { text: LA('Also ones already in the log') })),
    el('div', { class: 'ctx-row' }, ok)));
  row.classList.add('ctx-target');
  adminMenu.hidden = false;
  const { width, height } = adminMenu.getBoundingClientRect();
  adminMenu.style.left = `${Math.min(e.clientX, innerWidth - width - 8)}px`;
  adminMenu.style.top = `${Math.min(e.clientY, innerHeight - height - 8)}px`;
  match.focus({ preventScroll: true });
}

// Right-click (or press and hold) a chat line or a death, as an admin: delete it, hide ones like it, or leave a death out of Combat.
const adminMenu = el('div', { class: 'ctx-menu', role: 'menu', hidden: '' });
document.body.append(adminMenu);
function closeAdminMenu() {
  adminMenu.hidden = true;
  document.querySelector('.ctx-target')?.classList.remove('ctx-target');
}
document.addEventListener('contextmenu', (e) => {
  if (!site.admin) return;
  const row = e.target.closest('[data-chat-id]');
  // Shift + right-click still opens the browser's own menu.
  if (!row || e.shiftKey) {
    closeAdminMenu();
    return;
  }
  e.preventDefault();
  clearTimeout(adminHold?.timer); // Android sends this for a press and hold, so the one below isn't needed
  openAdminMenu(row, e);
});
// The same menu with a finger: press and hold. An iPhone or iPad never sends contextmenu, so it's timed here. While the
// finger is down the row can't be selected, or iOS would start picking words instead.
let adminHold = null;
function endAdminHold() {
  if (!adminHold) return;
  clearTimeout(adminHold.timer);
  adminHold.row.classList.remove('ctx-hold');
  adminHold = null;
}
document.addEventListener('touchstart', (e) => {
  endAdminHold();
  const row = site.admin && e.touches.length === 1 && e.target.closest('[data-chat-id]');
  if (!row) return;
  const { clientX, clientY } = e.touches[0];
  row.classList.add('ctx-hold');
  const hold = adminHold = { row, clientX, clientY, open: false };
  hold.timer = setTimeout(() => { hold.open = true; openAdminMenu(row, { clientX, clientY }); }, 500);
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  const t = e.touches[0];
  if (adminHold && !adminHold.open && Math.hypot(t.clientX - adminHold.clientX, t.clientY - adminHold.clientY) > 10) endAdminHold();
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (adminHold?.open && e.cancelable) e.preventDefault(); // lifting the finger isn't a tap on what was held
  endAdminHold();
}, { passive: false });
document.addEventListener('touchcancel', endAdminHold);

function openAdminMenu(row, e) {
  closeAdminMenu();
  const id = Number(row.dataset.chatId);
  const shown = loadedMessages().find((x) => x.id === id); // (a death in the Combat log may not be loaded here)
  const item = (text, run, danger = false) => {
    const b = el('button', { type: 'button', role: 'menuitem', class: danger ? 'danger' : '', text });
    b.addEventListener('click', () => { closeAdminMenu(); run(); });
    return b;
  };
  adminMenu.replaceChildren(
    ...(row.dataset.death ? [
      (() => {
        const now = deathKiller(id);
        const b = item(now.killer ? LA('Attribute death') + ' · ' : LA('Attribute death'), () => attributeDeath(id, row, e));
        if (now.killer) b.append(el('strong', { text: now.killer }));
        return b;
      })(),
      item(LA("Don't count in combat"), () => adminRemove(id, 'death.uncount'))] : []),
    ...(shown ? [item(LA('Hide messages like this…'), () => hideLikeThis(shown, row, e))] : []),
    item(LA('Delete message'), () => adminRemove(id, 'chat.delete'), true));
  row.classList.add('ctx-target');
  adminMenu.hidden = false;
  const { width, height } = adminMenu.getBoundingClientRect();
  adminMenu.style.left = `${Math.min(e.clientX, innerWidth - width - 8)}px`;
  adminMenu.style.top = `${Math.min(e.clientY, innerHeight - height - 8)}px`;
  adminMenu.querySelector('button').focus({ preventScroll: true });
}
document.addEventListener('pointerdown', (e) => { if (!adminMenu.hidden && !adminMenu.contains(e.target)) closeAdminMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !adminMenu.hidden) closeAdminMenu(); });
// scrolling what's under it closes it (not other scrolling, such as the chat log settling elsewhere)
window.addEventListener('scroll', (e) => {
  const t = document.querySelector('.ctx-target');
  if (!adminMenu.hidden && (!t || e.target === document || e.target.contains?.(t))) closeAdminMenu();
}, { passive: true, capture: true });

// "Attribute death": the menu turns into a small picker (type or pick a player, then Attribute; or No
// one to take the kill away). The death then counts as that player's kill on the Combat page.
// The killer a death has now, and whether its "(by name)" note shows, from whatever is loaded.
function deathKiller(id) {
  const m = deathLog.items.find((x) => x.id === id) || loadedMessages().find((x) => x.id === id);
  const d = combat.rows.find((x) => x.id === id);
  return { killer: m?.killer ?? d?.killer ?? null, note: !!m?.attr_note };
}

function attributeDeath(id, row, e) {
  const now = deathKiller(id);
  const names = [...new Set(knownNames.values())].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const list = el('datalist', { id: 'attr-names' }, ...names.map((n) => el('option', { value: n })));
  const input = el('input', { type: 'text', list: 'attr-names', placeholder: LA('Player name'), maxlength: '20',
    spellcheck: 'false', autocomplete: 'off', 'aria-label': LA('Player who gets the kill') });
  const go = async (killer) => {
    if (killer !== null && !/^[A-Za-z0-9_.]{1,20}$/.test(killer)) { input.focus(); input.select(); return; }
    closeAdminMenu();
    let res;
    try {
      res = await adminPost({ action: 'death.attribute', id, killer, note: noteBox.checked });
    } catch (err) {
      if (err instanceof DbLimitError) showError(err.message);
      toast(err.message, { error: true });
      return;
    }
    const who = names.find((n) => n.toLowerCase() === (killer || '').toLowerCase()) || killer;
    toast(killer ? LA('Counted as {name}’s kill', { name: who }) : LA('Cleared: no one gets the kill now'));
    for (const d of combat.rows) if (d.id === id) { d.killer = who; if (who) d.mob = null; }
    const note = who && noteBox.checked ? 1 : 0;
    for (const m of deathLog.items) if (m.id === id) { m.killer = who; m.attr_note = note; if (who) m.mob = null; }
    for (const m of loadedMessages()) if (m.id === id) { m.killer = who; m.attr_note = note; }
    if (!$('#view-chat').hidden) renderChat();
    renderDeathLog(); // drawn even while its page is hidden, so it's right when it next shows
    if (!$('#view-combat').hidden) renderCombat();
    else if (state.playerData && !$('#view-player').hidden) renderPlayerCombat(state.playerData.name).catch(() => {});
  };
  const ok = el('button', { type: 'button', class: 'ctx-primary', text: LA('Attribute') });
  ok.addEventListener('click', () => go(input.value.trim()));
  input.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); go(input.value.trim()); } });
  const noteBox = el('input', { type: 'checkbox' });
  noteBox.checked = !!now.note;
  // (the note the message gets, in the chat log's own language: L, as the chat log shows it)
  const updateNote = () => { noteText.textContent = L('(by {name})', { name: input.value.trim() || LA('name') }); };
  const noteText = el('em', {});
  input.addEventListener('input', updateNote);
  // who has it now, with a button to take it away
  const current = now.killer ? el('div', { class: 'ctx-current' },
    el('span', {}, LA('Now:') + ' ', el('strong', { text: now.killer })),
    (() => { const c = el('button', { type: 'button', class: 'danger', text: LA('Clear') }); c.addEventListener('click', () => go(null)); return c; })())
    : null;
  if (now.killer) input.value = now.killer;
  updateNote();
  adminMenu.replaceChildren(el('div', { class: 'ctx-attr' },
    el('div', { class: 'ctx-label', text: LA('Who gets the kill?') }), current, input, list,
    el('label', { class: 'ctx-check' }, noteBox, el('span', {}, LA('Show the note in the message:') + ' ', noteText)),
    el('div', { class: 'ctx-row' }, ok)));
  row.classList.add('ctx-target');
  adminMenu.hidden = false;
  const { width, height } = adminMenu.getBoundingClientRect();
  adminMenu.style.left = `${Math.min(e.clientX, innerWidth - width - 8)}px`;
  adminMenu.style.top = `${Math.min(e.clientY, innerHeight - height - 8)}px`;
  input.focus({ preventScroll: true });
}

// Takes it out here at once (the server has already changed by the time this runs).
async function adminRemove(id, action) {
  try {
    await adminPost({ action, id });
  } catch (err) {
    if (err instanceof DbLimitError) showError(err.message);
    toast(err.message, { error: true });
    return;
  }
  toast(action === 'chat.delete' ? LA('Deleted · restore it from the admin page') : LA('Left out of Combat · undo it from the admin page'));
  combat.rows = combat.rows.filter((d) => d.id !== id);
  deathLog.items = deathLog.items.filter((m) => m.id !== id);
  if (action === 'chat.delete') {
    dropMessages((m) => m.id === id);
    if (!$('#view-chat').hidden) { syncSearchBar(); renderChat(); }
  }
  for (const n of document.querySelectorAll(`.pcb-recent [data-chat-id="${id}"]`)) n.remove();
  if (!$('#view-combat').hidden) { renderDeathLog(); renderCombat(); }
  else if (state.playerData && !$('#view-player').hidden) renderPlayerCombat(state.playerData.name).catch(() => {});
}

/* ---------- Admin → Discord (DISCORD.md; GET/POST /api/admin/discord, src/discord/admin.js) ---------- */

// Unlike the rest of Admin, each change here is saved at once: linking happens partly on Discord's side, and
// every change takes effect in Discord straight away.
const dsc = { data: null, busy: false, code: null, notice: null };
const DSC_FEEDS = { status: LA('Status message'), events: LA('Events'), chat: LA('Chat'), digest: LA('Daily summary') };
// What each setting a channel can have does (their names come from src/discord/store.js PRESETS).
const DSC_SETTINGS = {
  commands: LA('Posts nothing here. Members can still use commands like /online and /top.'),
  status: LA('One message kept up to date with who’s online, plus a daily summary.'),
  community: LA('Who’s online, a daily summary, and joins, deaths and advancements as they happen.'),
  bridge: LA('Everything: who’s online, a daily summary, joins, deaths, advancements and the game’s chat.'),
};
const DSC_SHARE = [
  ['online', LA('Who’s online'), LA('Always on: the least a linked server shares.')],
  ['stats', LA('Stats'), LA('Playtime, the leaderboard, player cards, when someone was last on.')],
  ['deaths', LA('Deaths and kills'), LA('Needs the mod.')],
  ['advancements', LA('Advancements'), LA('Needs the mod.')],
  ['chat', LA('Chat'), LA('The game’s chat in a Discord channel. Needs the mod.')],
  ['joinlink', LA('Join link'), LA('A Join button on /dashboard, so Discord members get in without the password.')],
];
const DSC_NOTICES = {
  linked: LA('Linked. Now pick a channel below, and what the bot does there.'), cancelled: LA('Not added: nothing changed.'), expired: LA('That took too long. Try Add to Discord again.'),
  not_owner: LA('Only the server’s owners and admins can add the bot.'), taken: LA('That Discord server is already linked to another mcstats server. Unlink it there first.'),
  failed: LA('Discord didn’t confirm the bot was added. Try again.'), not_set_up: LA('The Discord bot isn’t set up on this site yet.'),
};

async function showDiscordAdmin() {
  showView('admin');
  adminTab('discord');
  const root = $('#discord-admin');
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.admin || DUMMY) {
    root.replaceChildren(el('div', { class: 'card empty', text: DUMMY ? L('The sample data has no Discord.') : L('This page is only for admins.') }));
    return;
  }
  // back from Discord's "Add app" screen (src/discord/install.js): say how it went, once
  const q = new URLSearchParams(location.search);
  if (q.has('discord')) {
    dsc.notice = DSC_NOTICES[q.get('discord')] || null;
    q.delete('discord');
    history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`);
  }
  if (!dsc.data) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  dsc.data = await api('/api/admin/discord');
  renderDiscordAdmin();
}

async function dscPost(body) {
  if (dsc.busy) return null;
  dsc.busy = true;
  $('#discord-admin').classList.add('adm-busy');
  try {
    const res = await fetch('/api/admin/discord', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
    });
    const r = await res.json().catch(() => null);
    if (!res.ok) throw new Error(r?.error || LA('the server answered {status}', { status: res.status }));
    if (r.link !== undefined) dsc.data = r;
    if (r.notes?.length) toast(r.notes.join(' '), { error: true, ms: 8000 });
    return r;
  } catch (err) {
    toast(err.message, { error: true, ms: 6000 });
    return null;
  } finally {
    dsc.busy = false;
    $('#discord-admin').classList.remove('adm-busy');
    renderDiscordAdmin();
  }
}

function renderDiscordAdmin() {
  const d = dsc.data;
  if (!d) return;
  const root = $('#discord-admin');
  const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null),
    el('div', { class: 'srv-fields dsc-fields' }, ...kids));
  const note = (text) => el('p', { class: 'adm-note', text });
  const btn = (text, onclick, primary = false, attrs = {}) => {
    const b = el('button', { class: primary ? 'btn btn-primary' : 'btn', type: 'button', text, ...attrs });
    b.addEventListener('click', onclick);
    return b;
  };
  const cards = [];
  if (dsc.notice) cards.push(el('div', { class: 'card dsc-notice', role: 'status', text: dsc.notice }));

  if (!d.ready) {
    cards.push(card('Discord', null, note(LA('The Discord bot isn’t set up on this site yet. Its operator follows “Operator setup” in DISCORD.md.'))));
    root.replaceChildren(...cards);
    return;
  }

  /* ---- not linked: the two ways in ---- */
  if (!d.link) {
    const kids = [
      note(LA('Bring this server into your Discord: commands like /online, /player and /top, a live status message, joins, deaths and advancements as they happen, and the game’s chat in a channel if you like. Once it’s linked, owners and admins choose below what Discord may see.')),
    ];
    if (d.owner) {
      const add = el('a', { class: 'btn btn-primary', href: d.install_url, text: LA('Add to Discord') });
      kids.push(el('div', { class: 'dsc-actions' }, add,
        btn(LA('Link with a code'), async () => { const r = await dscPost({ action: 'code' }); if (r?.code) { dsc.code = r; renderDiscordAdmin(); } })));
      kids.push(note(LA('Add to Discord: pick your Discord server on Discord’s own screen and you’re back here, linked. If someone else runs the Discord server, make a code and send them the command it shows.')));
      if (dsc.code) {
        const cmd = el('code', { class: 'dsc-code', text: dsc.code.command });
        kids.push(el('div', { class: 'site-field' }, el('span', { class: 'site-label', text: LA('Code (works once, for {n} minutes)', { n: dsc.code.minutes }) }), cmd,
          el('div', { class: 'dsc-actions' }, btn(LA('Copy'), () => navigator.clipboard?.writeText(dsc.code.command).then(() => toast(LA('Copied.')))))));
      }
    } else {
      kids.push(note(LA('Only the server’s owners and admins can add the bot to a Discord server.')));
    }
    cards.push(card('Discord', LA('Not linked'), ...kids));
    root.replaceChildren(...cards);
    return;
  }

  /* ---- linked ---- */
  const g = d.guild || {};
  const chans = g.channels || [];
  const chanName = (id) => chans.find((c) => c.id === id)?.name;
  const health = [];
  if (d.link.broken) health.push(el('p', { class: 'site-err', text: LA('Posting stopped: {why}', { why: d.link.broken }) }), el('div', { class: 'dsc-actions' }, btn(LA('Start posting again'), () => dscPost({ action: 'resume' }), true)));
  if (g.error) health.push(el('p', { class: 'site-err', text: g.error }));
  health.push(note(d.mod.off ? LA('The Minecraft server’s admin turned web chat off (web_chat=false in the mod’s config): chat and deaths still come, but /say can’t reach the game.')
    : d.mod.linked ? LA('The Minecraft server’s mod is connected ({version}).', { version: d.mod.version || LA('version unknown') })
    : d.has_mod ? LA('The Minecraft server’s mod isn’t connected right now: chat, deaths and /say wait for it.')
      : LA('The Minecraft server doesn’t run the mcstats mod: commands work, but there’s no chat, deaths or advancements.')));
  const linkedOn = fmt(d.link.linked_at, { month: 'short', day: 'numeric', year: 'numeric' });
  cards.push(card(`Discord · ${d.link.guild_name || LA('linked')}`, d.link.linked_by ? LA('Linked {when} by {who}', { when: linkedOn, who: d.link.linked_by }) : LA('Linked {when}', { when: linkedOn }),
    ...health,
    el('div', { class: 'dsc-actions' },
      el('a', { class: 'btn', href: d.install_url, text: LA('Add again (fix permissions)') }),
      btn(LA('Send a test'), async () => {
        const r = await dscPost({ action: 'test' });
        if (r?.results) toast(r.results.map((x) => `#${chanName(x.channel_id) || LA('unknown channel')}: ${x.result === 'ok' ? LA('posted') : x.result}`).join(' · ') || LA('No channels to test.'), { ms: 6000 });
      }),
      d.owner ? btn(LA('Unlink'), () => { if (confirm(LA('Unlink this Discord server? Its feeds stop and the bot’s webhooks and status message are deleted.'))) dscPost({ action: 'unlink' }); }) : null)));

  /* ---- what may be shared (owners and admins) ---- */
  const shareRows = DSC_SHARE.filter(([k]) => k !== 'joinlink' || (!d.public && d.has_join_link)).map(([k, label, hint]) => {
    const box = el('input', { type: 'checkbox', disabled: !d.owner || k === 'online' ? '' : null });
    box.checked = !!d.config.share[k];
    box.addEventListener('change', () => dscPost({ action: 'share', share: { [k]: box.checked } }));
    return el('label', { class: 'dsc-check' }, box, el('span', {}, el('b', { text: label }), ' ', el('span', { class: 'site-hint', text: hint })));
  });
  cards.push(card(LA('Shared with Discord'), d.owner ? LA('The most Discord ever gets') : LA('Only owners and admins can change this'), ...shareRows));

  /* ---- channels: each one has one of the four settings ---- */
  const field = (label, control) => el('div', { class: 'site-field' }, el('span', { class: 'site-label', text: label }), control);
  const settingBox = (aria, value) => {
    const s = el('select', { class: 'adm-input', 'aria-label': aria },
      ...Object.entries(d.presets).map(([id, p]) => {
        const blocked = p.needs.some((k) => !d.config.share[k]);
        return el('option', { value: id, text: LA(p.label), disabled: blocked ? '' : null, 'data-hint': blocked ? LA('Turn on “Chat” under Shared with Discord first.') : DSC_SETTINGS[id] });
      }));
    if (value) s.value = value;
    return s;
  };
  const chanRows = d.channels.map((c) => {
    const ch = chans.find((x) => x.id === c.channel_id);
    const name = `#${ch?.name || LA('unknown channel')}`;
    const feeds = Object.entries(c.feeds);
    const box = settingBox(LA('What the bot does in {channel}', { channel: name }), c.setting);
    if (!c.setting) {
      // set up before each channel had a setting: it keeps what it gets until one is picked
      box.prepend(el('option', { value: '', text: LA('Custom: {feeds}', { feeds: feeds.map(([f]) => DSC_FEEDS[f]).join(', ') }) }));
      box.value = '';
    }
    box.addEventListener('change', () => { if (box.value) dscPost({ action: 'channel', channel_id: c.channel_id, setting: box.value }); });
    const bad = feeds.find(([, f]) => f.last_error)?.[1];
    const last = Math.max(0, ...feeds.map(([, f]) => f.last_ok || 0));
    const missing = (ch && feeds.length && (c.feeds.chat ? ch.missing_webhook : ch.missing)) || [];
    const waiting = d.relay?.queued?.[c.channel_id];
    const state = !feeds.length ? null : missing.length ? `⚠ ${LA('The bot is missing permissions there: {list}.', { list: missing.join(', ') })}`
      : bad ? `⚠ ${bad.last_error}`
        : last ? LA('Last post {when}', { when: fmt(last, { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' }) }) : LA('Nothing posted yet');
    const options = (feed, o) => dscPost({ action: 'channel.options', channel_id: c.channel_id, feed, options: { ...c.feeds[feed].options, ...o } });
    const extra = [];
    if (c.feeds.events) {
      for (const [k, label] of [['joins', LA('joins')], ['deaths', LA('deaths')], ['advancements', LA('advancements')], ['server', LA('up/down')], ['season', LA('seasons')]]) {
        const tick = el('input', { type: 'checkbox' });
        tick.checked = c.feeds.events.options[k] !== false;
        tick.addEventListener('change', () => options('events', { [k]: tick.checked }));
        extra.push(el('label', { class: 'dsc-inline' }, tick, ` ${label}`));
      }
    }
    if (c.feeds.digest) {
      const hour = el('select', { class: 'adm-input dsc-hour', 'aria-label': LA('Hour of the daily summary') },
        ...Array.from({ length: 24 }, (_, h) => el('option', { value: String(h), text: `${String(h).padStart(2, '0')}:00` })));
      hour.value = String(c.feeds.digest.options.hour ?? 9);
      hour.addEventListener('change', () => options('digest', { hour: Number(hour.value) }));
      extra.push(el('span', { class: 'dsc-inline' }, `${LA('Daily summary')} ${LA('at')} `, hour));
    }
    return el('div', { class: 'dsc-chan' },
      el('div', { class: 'dsc-chan-head' }, el('div', {}, el('b', { text: name }), ch?.parent ? el('span', { class: 'site-hint', text: ` ${ch.parent}` }) : null),
        el('div', { class: 'dsc-actions' },
          bad && c.setting ? btn(LA('Try again'), () => dscPost({ action: 'channel', channel_id: c.channel_id, setting: c.setting })) : null,
          btn(LA('Remove'), () => { if (confirm(LA('Stop posting in {channel}? The bot’s status message there is deleted. The channel itself stays.', { channel: name }))) dscPost({ action: 'channel.remove', channel_id: c.channel_id }); }))),
      box,
      c.setting ? el('div', { class: 'site-hint', text: DSC_SETTINGS[c.setting] }) : null,
      extra.length ? el('div', {}, ...extra) : null,
      state ? el('div', { class: 'dsc-feed-state', text: `${state}${waiting ? ` · ${LA('{n} waiting', { n: waiting })}` : ''}` }) : null);
  });
  if (d.relay?.dropped) chanRows.push(note(LAn(d.relay.dropped, '{n} post was dropped while Discord couldn’t be reached.', '{n} posts were dropped while Discord couldn’t be reached.')));
  if (d.channels.length < d.max_channels) {
    const free = chans.filter((c) => !d.channels.some((x) => x.channel_id === c.id));
    const where = el('select', { class: 'adm-input', 'aria-label': LA('Channel') },
      el('option', { value: '', text: LA('Pick a channel') }),
      ...free.map((c) => el('option', { value: c.id, text: `#${c.name}${c.parent ? ` (${c.parent})` : ''}${c.missing.length ? ' ⚠' : ''}` })),
      g.can_make_channels ? el('option', { value: 'new', text: LA('Make a new channel'), 'data-hint': LA('The bot makes one for you, in a “Minecraft” category.') }) : null);
    const what = settingBox(LA('What the bot does there'), 'commands');
    const hint = el('div', { class: 'site-hint dsc-chan-hint' });
    const add = btn(LA('Connect channel'), () => dscPost({ action: 'channel', setting: what.value, ...(where.value === 'new' ? { make: true } : { channel_id: where.value }) }), true);
    const sync = () => { hint.textContent = DSC_SETTINGS[what.value]; add.disabled = !where.value; };
    where.addEventListener('change', sync);
    what.addEventListener('change', sync);
    sync();
    chanRows.push(el('div', { class: 'dsc-chan' }, el('b', { text: LA('Add a channel') }),
      el('div', { class: 'dsc-chan-add' }, field(LA('Channel'), where), field(LA('What the bot does there'), what), hint),
      el('div', { class: 'dsc-actions' }, add,
        d.owner && !g.error && !g.can_make_channels ? el('a', { class: 'btn btn-quiet', href: `${d.install_url}&channels=1`, text: LA('Let the bot make channels') }) : null)));
  }
  chanRows.push(note(LA('Commands like /online work in every channel, whatever its setting.')));
  cards.push(card(LA('Channels'), LA('Pick a channel, then what the bot does there'), ...chanRows));

  /* ---- commands and /say ---- */
  const on = el('input', { type: 'checkbox' });
  on.checked = d.config.commands.on;
  on.addEventListener('change', () => dscPost({ action: 'commands', commands: { on: on.checked } }));
  const quiet = el('input', { type: 'checkbox' });
  quiet.checked = d.config.commands.ephemeral;
  quiet.addEventListener('change', () => dscPost({ action: 'commands', commands: { ephemeral: quiet.checked } }));
  const sayBox = el('select', { class: 'adm-input', disabled: d.owner ? null : '', 'aria-label': LA('Who may /say') },
    el('option', { value: 'off', text: LA('Nobody') }), el('option', { value: 'linked', text: LA('Discord members linked to a player') }),
    el('option', { value: 'anyone', text: LA('Anyone (shown with a * in game; needs mod 2.4.0)') }));
  sayBox.value = d.config.bridge.say;
  sayBox.addEventListener('change', () => dscPost({ action: 'bridge', bridge: { say: sayBox.value } }));
  cards.push(card(LA('Commands'), null,
    el('label', { class: 'dsc-check' }, on, el('span', {}, el('b', { text: LA('Commands on') }), ' ', el('span', { class: 'site-hint', text: '/online, /server, /player, /top, /seen, /deaths, /dashboard, /me' }))),
    el('label', { class: 'dsc-check' }, quiet, el('span', {}, el('b', { text: LA('Answers only to whoever asked') }), ' ', el('span', { class: 'site-hint', text: LA('Otherwise everyone in the channel sees them.') }))),
    field(LA('Who may send chat into the game with /say'), sayBox)));

  /* ---- linked players ---- */
  const players = (d.players || []).map((p) => el('div', { class: 'dsc-feed' },
    el('div', {}, el('b', { text: p.name }), el('span', { class: 'site-hint', text: ' ' + LA('Discord user {id} · linked {when}', { id: p.discord_id, when: fmt(p.at, { month: 'short', day: 'numeric' }) }) })),
    btn(LA('Unlink'), () => dscPost({ action: 'player.unlink', discord_id: p.discord_id }))));
  cards.push(card(LA('Linked players'), LA('Discord members link themselves with /mcstats connect'),
    ...(players.length ? players : [note(LA('Nobody yet.'))])));

  root.replaceChildren(...cards);
}

/* ---------- Admin → Network (src/stats/backends.js; GET/POST /api/admin/network) ---------- */

// One mcstats server for several Minecraft servers behind a proxy (Velocity, BungeeCord): each is a "backend",
// named by backend=<name> in its mod's config, or by a key of its own made here. This page lists them, sets how
// each is shown (name, colour, hidden), and, for owners, makes and removes their keys.
const net = { data: null, busy: false, made: null, adding: false };

async function showNetworkAdmin() {
  showView('admin');
  adminTab('network');
  const root = $('#network-admin');
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.admin || DUMMY) {
    root.replaceChildren(el('div', { class: 'card empty', text: DUMMY ? L('The sample data has no network.') : L('This page is only for admins.') }));
    return;
  }
  if (!net.data) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  net.data = await api('/api/admin/network');
  renderNetworkAdmin();
}

async function netPost(body) {
  if (net.busy) return null;
  net.busy = true;
  $('#network-admin').classList.add('adm-busy');
  try {
    const res = await fetch('/api/admin/network', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
    });
    const r = await res.json().catch(() => null);
    if (!res.ok) throw new Error(r?.error || LA('the server answered {status}', { status: res.status }));
    net.data = r;
    // the page's own copy of the list (filters, tags) follows what was changed here
    MCS.backends = r.network ? r.backends.filter((b) => !b.hidden).map(({ id, name, color }) => ({ id, name, color })) : [];
    return r;
  } catch (err) {
    toast(err.message, { error: true, ms: 6000 });
    return null;
  } finally {
    net.busy = false;
    $('#network-admin').classList.remove('adm-busy');
    renderNetworkAdmin();
  }
}

function renderNetworkAdmin() {
  const d = net.data;
  if (!d) return;
  const root = $('#network-admin');
  const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null),
    el('div', { class: 'srv-fields net-fields' }, ...kids));
  const note = (text) => el('p', { class: 'adm-note', text });
  const btn = (text, onclick, { primary = false, danger = false, ...attrs } = {}) => {
    const b = el('button', { class: `btn${primary ? ' btn-primary' : ''}${danger ? ' adm-danger' : ''}`, type: 'button', text, ...attrs });
    b.addEventListener('click', onclick);
    return b;
  };
  const copy = (text) => btn(LA('Copy'), () => navigator.clipboard?.writeText(text).then(() => toast(LA('Copied.'))));
  const code = (text) => el('code', { class: 'dsc-code', text });
  const when = (ts) => fmt(ts, { month: 'short', day: 'numeric', year: 'numeric' });
  const heard = (ts) => { const s = nowSec() - ts; return s < 120 ? L('just now') : s < 3600 ? LA('{n} min ago', { n: Math.round(s / 60) }) : s < 86400 ? LA('{n} h ago', { n: Math.round(s / 3600) }) : when(ts); };
  const shown = d.backends.filter((b) => !b.hidden);
  const up = shown.filter((b) => b.up);
  const cards = [];

  // two servers sending under one name: their live links keep pushing each other off
  for (const c of d.clash) {
    const b = d.backends.find((x) => x.id === c.id);
    cards.push(el('div', { class: 'card net-warn', role: 'status' },
      el('b', { text: LA('Two servers are sending as “{name}”.', { name: b?.name || c.id }) }), ' ',
      LA('Their live links keep replacing each other, so web chat and Liveview drop in and out, and who’s online jumps between them. Give each server its own name: add a backend= line to each one’s config file, as shown below.')));
  }

  /* ---- what a network is, and how far this one is ---- */
  const steps = el('ol', { class: 'net-steps' },
    el('li', {}, el('b', { text: LA('Put the mod on every server.') }), ' ', LA('The lobby too: every server behind the proxy that players can be on. It needs mod {version} or newer.', { version: '2.18.0' })),
    el('li', {}, el('b', { text: LA('Give each one a name.') }), ' ', LA('Add one line to its config file ({file}), with a different name on each server:', { file: d.config_file || 'mcstats-chat.properties' }),
      el('div', { class: 'net-line' }, code('backend=survival'), copy('backend=survival'))),
    el('li', {}, el('b', { text: LA('Restart it.') }), ' ', LA('It shows up below within a minute, and the pages start showing which server things happened on.')));
  const summary = d.network
    ? LA('{servers} on this page, {up} up, {players} online.', { servers: LAn(shown.length, '{n} server', '{n} servers'), up: up.length, players: LAn(up.reduce((n, b) => n + b.online, 0), '{n} player', '{n} players') })
    : LA('Not a network yet: this page is for one Minecraft server.');
  cards.push(card(LA('Network'), summary,
    note(LA('Running several Minecraft servers behind a proxy, like Velocity or BungeeCord? Put them all on this one page. Playtime, chat, deaths and who’s online are counted across all of them, and the pages say which server each thing happened on. Moving from the lobby to survival doesn’t end a session.')),
    steps,
    note(LA('Every server can use the same key, the one already in your config file. To give a server a key of its own instead, use Keys below.'))));

  /* ---- the servers ---- */
  const rows = d.backends.map((b) => {
    const status = b.up ? el('span', { class: 'net-up' }, el('i', { class: 'net-dot on' }), LAn(b.online, '{n} online', '{n} online'))
      : b.heard_at ? el('span', { class: 'net-up' }, el('i', { class: 'net-dot' }), LA('Last heard {when}', { when: heard(b.heard_at) }))
      : el('span', { class: 'net-up' }, el('i', { class: 'net-dot' }), LA('Not heard from yet'));
    const name = el('input', { class: 'adm-input net-name', value: b.name, maxlength: '32', 'aria-label': `${LA('Its name on the page')} (${b.id ? `backend=${b.id}` : b.name})` });
    const saveName = () => { const v = name.value.trim(); if (v !== b.name) netPost({ action: 'rename', id: b.id, name: v }); };
    name.addEventListener('change', saveName);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
    const swatch = el('input', { type: 'color', class: 'net-color', value: b.color, 'aria-label': LA('Colour of {name}', { name: b.name }) });
    swatch.addEventListener('change', () => netPost({ action: 'color', id: b.id, color: swatch.value }));
    const ver = b.link?.version ? `${b.link.version}${b.link.minecraft ? ` · ${b.link.minecraft}` : ''}` : null;
    const keyText = b.unnamed ? LA('The shared key, with no backend= line')
      : b.key ? LA('Own key, made {when}', { when: when(b.key.created_at) })
      : LA('The shared key');
    const actions = [];
    if (d.can_keys && !b.unnamed) {
      actions.push(btn(b.key ? LA('New key') : LA('Make a key'), () => {
        if (b.key && !confirm(LA('Make a new key for {name}? Its old key stops working at once, until its config file has the new one.', { name: b.name }))) return;
        netPost({ action: 'key', id: b.id }).then((r) => { if (r?.key) { net.made = { id: r.id, name: b.name, key: r.key, config: r.config }; renderNetworkAdmin(); } });
      }));
      if (b.key) actions.push(btn(LA('Remove key'), () => {
        if (confirm(d.locked_only ? LA('Remove {name}’s key? Only servers with their own key can send right now, so it stops sending until it has a new one.', { name: b.name })
          : LA('Remove {name}’s key? It stops working at once. The server can go back to the shared key, with its backend= line.', { name: b.name }))) netPost({ action: 'revoke', id: b.id });
      }));
    }
    actions.push(btn(b.hidden ? LA('Show') : LA('Hide'), () => netPost({ action: 'hide', id: b.id, hidden: !b.hidden }), { title: LA('A hidden server still counts in playtime and its chat still shows; it just isn’t listed as a server of its own.') }));
    actions.push(btn(LA('Forget'), () => {
      if (confirm(LA('Forget {name}? It leaves this list and its key stops working. Its data stays. If it sends anything again, it comes back.', { name: b.name }))) netPost({ action: 'forget', id: b.id });
    }, { danger: true }));
    return el('div', { class: `net-row${b.hidden ? ' net-hidden' : ''}` },
      el('div', { class: 'net-who' }, swatch,
        el('div', { class: 'net-names' }, name,
          el('span', { class: 'net-id' }, b.unnamed ? LA('no backend= line (older mods, or the first server)') : el('code', { text: `backend=${b.id}` }), b.hidden ? ` · ${LA('hidden')}` : ''))),
      el('div', { class: 'net-state' }, status,
        el('span', { class: 'site-hint', text: [ver ? LA('mod {version}', { version: ver }) : null, keyText].filter(Boolean).join(' · ') })),
      el('div', { class: 'dsc-actions net-actions' }, ...actions));
  });
  const addId = el('input', { class: 'adm-input', placeholder: 'survival', maxlength: '24', spellcheck: 'false', autocomplete: 'off', required: '' });
  const addName = el('input', { class: 'adm-input', placeholder: 'Survival', maxlength: '32' });
  const add = el('form', { class: 'net-add' },
    el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: LA('Backend name') }), addId),
    el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: LA('Name on the page (optional)') }), addName),
    el('button', { class: 'btn', type: 'submit', text: LA('Add server') }));
  addId.addEventListener('input', () => { addId.value = addId.value.toLowerCase().replace(/\s+/g, '-'); });
  add.addEventListener('submit', (e) => {
    e.preventDefault();
    netPost({ action: 'add', id: addId.value, name: addName.value }).then((r) => { if (r) toast(LA('Added. Now put backend={id} in that server’s config file.', { id: addId.value })); });
  });
  cards.push(card(LA('Servers'), d.backends.length ? LAn(d.backends.length, '{n} server', '{n} servers') : LA('None yet'),
    ...(rows.length ? rows : [note(LA('No server has sent anything yet.'))]),
    d.backends.some((b) => b.unnamed) && d.backends.length > 1 ? note(LA('“{name}” is the server that sends without a backend= line: your first server, or any on a mod older than 2.18.0. Rename it to what it is, or give it a backend= line too.', { name: d.backends.find((b) => b.unnamed).name })) : null,
    note(LA('Servers add themselves when they first send. Add one here to make its key before it’s set up.')),
    add));

  /* ---- the top bar, once there's a menu of servers in it ---- */
  if (d.network) {
    const tint = el('input', { type: 'checkbox' });
    tint.checked = d.tint;
    tint.addEventListener('change', () => netPost({ action: 'tint', on: tint.checked }).then((r) => { if (r) { MCS.network_tint = r.tint; syncServerTint(); } }));
    cards.push(card(LA('Top bar'), null,
      el('label', { class: 'dsc-check' }, tint, el('span', {}, el('b', { text: LA('Tint the top bar with the server’s color') }), ' ',
        el('span', { class: 'site-hint', text: LA('When someone picks one server in the menu beside your network’s name, the bar takes on a little of that server’s color, for them only.') })))));
  }

  /* ---- keys ---- */
  const keyKids = [
    note(LA('The shared key is the one in your config file now. Every server can use it, and its backend= line says which server it is. That’s the simplest: copy the same file to every server and change one line.')),
    note(LA('A server can have its own key instead. That key already says which server it is, so a wrong backend= line can’t mix two servers up, and if it leaks you replace that one key without touching the others.')),
  ];
  if (net.made) {
    const m = net.made;
    keyKids.unshift(el('div', { class: 'net-made', role: 'status' },
      el('b', { text: LA('{name}’s key. Copy it now: it isn’t shown again.', { name: m.name }) }),
      note(LA('Put this file on that server as {file}, in place of the one there, and restart it. It has the key and its backend= line.', { file: d.config_file || 'mcstats-chat.properties' })),
      el('pre', { class: 'net-config' }, m.config),
      el('div', { class: 'dsc-actions' }, copy(m.config),
        btn(LA('Download'), () => {
          const a = el('a', { href: URL.createObjectURL(new Blob([m.config], { type: 'text/plain' })), download: d.config_file || 'mcstats-chat.properties' });
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }),
        btn(LA('Done'), () => { net.made = null; renderNetworkAdmin(); }))));
  }
  if (d.can_keys) {
    const locked = el('input', { type: 'checkbox' });
    locked.checked = d.locked_only;
    locked.addEventListener('change', () => {
      const users = d.shared_in_use.map((id) => d.backends.find((b) => b.id === id)?.name || id);
      if (locked.checked && users.length && !confirm(LA('These still use the shared key and would stop sending: {names}. Turn it off anyway?', { names: users.join(', ') }))) { locked.checked = false; return; }
      netPost({ action: 'locked_only', on: locked.checked });
    });
    keyKids.push(el('label', { class: 'dsc-check' }, locked, el('span', {}, el('b', { text: LA('Only servers with their own key') }), ' ',
      el('span', { class: 'site-hint', text: LA('Turns the shared key off. Make a key for every server first.') }))));
    if (d.shared_in_use.length && !d.locked_only && d.backends.some((b) => b.key)) {
      keyKids.push(note(LA('Still on the shared key: {names}.', { names: d.shared_in_use.map((id) => d.backends.find((b) => b.id === id)?.name || id).join(', ') })));
    }
  } else {
    keyKids.push(note(LA('Only the server’s owners can make keys.')));
  }
  cards.push(card(LA('Keys'), d.locked_only ? LA('Only own keys work') : LA('Shared key on'), ...keyKids));

  root.replaceChildren(...cards);
}

/* ---------- Admin → Liveview: its locations, what visitors may do, and the copy of the world they're shown (src/live/places.js; GET/POST /api/admin/liveview) ---------- */

// form: the location being added or changed, or null; dirty: something in it was typed; panel: what's open under that one's form, { id, kind: 'fill', 'again' or 'unload', n, all }, or null; want: changes shown but not sent yet; turn: counts what's been sent; drag: the
// id of the row being dragged
const liveAdm = { data: null, busy: false, form: null, dirty: false, panel: null, timer: 0, want: null, chain: Promise.resolve(), turn: 0, drag: null };
const LIVE_DIMS = [['minecraft:overworld', LA('Overworld')], ['minecraft:the_nether', LA('Nether')], ['minecraft:the_end', LA('End')]];

async function showLiveAdmin() {
  showView('admin');
  adminTab('liveview');
  const root = $('#live-admin');
  const say = (text) => root.replaceChildren(el('div', { class: 'card empty', text }));
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.admin || DUMMY) return say(DUMMY ? LA('The sample data has no Liveview.') : L('This page is only for admins.'));
  if (!site.perms?.liveview) return say(LA('This page shows coordinates, so it needs the Liveview permission (Admin → Roles).'));
  if (!liveAdm.data) say(L('Loading…'));
  liveAdm.data = await api('/api/admin/liveview');
  // "Save this spot" in Liveview leaves where the camera was (public/js/dashboard/liveview.js)
  try {
    const spot = JSON.parse(sessionStorage.getItem('mcs-lv-place') || 'null');
    sessionStorage.removeItem('mcs-lv-place');
    if (spot) liveAdm.form = spot;
  } catch { /* nothing left there */ }
  renderLiveAdmin();
  if (liveAdm.form) $('#live-place-name')?.focus();
  // how far the copies are, while the page is open and nothing's being typed
  clearInterval(liveAdm.timer);
  if (liveAdm.data.visitors) liveAdm.timer = setInterval(async () => {
    if (location.hash !== '#/admin/liveview') { clearInterval(liveAdm.timer); return; }
    if (document.hidden || liveAdm.busy || liveAdm.form || liveAdm.panel || liveAdm.drag || $('#live-admin').contains(document.activeElement)) return;
    const { turn } = liveAdm;
    const d = await api('/api/admin/liveview').catch(() => null);
    // (not if anything was changed meanwhile: this may be from before it)
    if (d && turn === liveAdm.turn && !liveAdm.form && !liveAdm.panel && !liveAdm.drag) { liveAdm.data = d; renderLiveAdmin(); }
  }, 30_000);
}

// What's sent goes one at a time, in the order it was done: two at once would each undo the other.
function liveQueue(job) {
  liveAdm.turn++;
  const done = liveAdm.chain.then(job);
  liveAdm.chain = done.catch(() => {});
  return done;
}
async function liveFetch(body) {
  const res = await fetch('/api/admin/liveview', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  const r = await res.json().catch(() => null);
  if (!res.ok) throw new Error(r?.error || LA('the server answered {status}', { status: res.status }));
  return r;
}

// A location saved, removed, cached or unloaded: the page waits for the answer, which has its new id and its copy.
async function livePost(body, done) {
  if (liveAdm.busy) return;
  liveAdm.busy = true;
  $('#live-admin').classList.add('adm-busy');
  try {
    await liveQueue(async () => { liveAdm.data = await liveFetch(body); liveApply(liveAdm.want); });
    if (body.action === 'save' || (body.action === 'remove' && body.id === liveAdm.form?.id)) liveAdm.form = null;
    if (['fill', 'again', 'unload'].includes(body.action) && body.id && body.id === liveAdm.form?.id) {
      // done with this one, unless something typed isn't saved yet: then it stays, with the distance as it is now
      if (!liveAdm.dirty) liveAdm.form = null;
      else if (body.action === 'unload') liveAdm.form.area = body.keep;
    }
    if (!liveAdm.form || (body.id && body.id === liveAdm.panel?.id)) liveAdm.panel = null;
    toast(done || LA('Saved'));
  } catch (err) {
    toast(err.message, { error: true, ms: 6000 });
  } finally {
    liveAdm.busy = false;
    $('#live-admin').classList.remove('adm-busy');
    renderLiveAdmin();
  }
}

// The order and what visitors get show at once and are sent behind: { ids, on, live, radius, may, cache }, any of them. What's
// changed while something is still on its way goes together after it, so quick clicks all count.
function liveSet(change) {
  const waiting = !!liveAdm.want;
  liveAdm.want = { ...liveAdm.want, ...change, ...Object.fromEntries(['may', 'cache'].filter((k) => change[k]).map((k) => [k, { ...liveAdm.want?.[k], ...change[k] }])) };
  liveApply(change);
  if (waiting) return;
  liveQueue(async () => {
    const { ids, ...visitors } = liveAdm.want;
    liveAdm.want = null;
    try {
      if (ids) await liveFetch({ action: 'order', ids });
      if (Object.keys(visitors).length) await liveFetch({ action: 'visitors', ...visitors });
      if (!liveAdm.want) toast(LA('Saved'));
    } catch (err) {
      toast(err.message, { error: true, ms: 6000 });
      // it wasn't taken: show what is
      const d = await api('/api/admin/liveview').catch(() => null);
      if (d) { liveAdm.data = d; liveApply(liveAdm.want); renderLiveAdmin(); }
    }
  });
}
function liveApply(change) {
  if (!change) return;
  const d = liveAdm.data, { ids, may, cache, ...visitors } = change;
  if (ids) d.places.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  if (d.visitors) { Object.assign(d.visitors, visitors); Object.assign(d.visitors.may, may); Object.assign(d.visitors.cache, cache); }
}

function renderLiveAdmin() {
  const d = liveAdm.data, v = d?.visitors; // v: null for an admin who doesn't run the server
  if (!d) return;
  const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null),
    el('div', { class: 'srv-fields net-fields live-fields' }, ...kids));
  const note = (...text) => el('p', { class: 'adm-note' }, ...text);
  const btn = (text, onclick, cls = '') => { const b = el('button', { class: `btn${cls}`, type: 'button', text }); b.addEventListener('click', onclick); return b; };
  const dimension = (id) => LIVE_DIMS.find(([k]) => k === id)?.[1] ?? id;
  const servers = MCS.backends || [];

  /* ---- the locations ---- */
  const mb = (n) => num(Math.round(n / 1e6));
  // What a location's copy is up to: [in a word or two, in full, whether it's under way]. null when there's nothing to say.
  const copyOf = (p, c) => {
    if (!v?.on || !(p.public || c?.radius || c?.looked)) return null;
    if (p.dimension !== 'minecraft:overworld') return [LA('Live only'), LA('Live only: just the Overworld is cached')];
    if (!c) return null;
    const one = (text) => [text, text];
    return c.old ? [LA('Old textures'), LA('Cached with older textures')]
      : c.filling ? [LA('Caching'), LA('It’s being cached'), true]
        : c.asked ? [LA('Waiting'), LA('Waiting to be cached')]
          : c.radius ? one(c.done || c.area <= c.radius ? LA('Cached') : LA('Partly cached')) : c.looked ? [LA('Partly cached'), LA('Cached where visitors looked')] : one(LA('Not cached'));
  };
  const blocksOf = (c) => [c.radius, Math.max(c.area, c.radius)];
  // where visitors start: the first they can have
  const start = v?.on ? d.places.find((p) => p.public)?.id : null;
  const clearDrop = () => { for (const r of document.querySelectorAll('#live-admin .live-row')) r.classList.remove('drop-before', 'drop-after'); };
  const moveTo = (id, to) => { // to: before the row that's there now
    const ids = d.places.map((p) => p.id), from = ids.indexOf(id);
    ids.splice(from, 1);
    ids.splice(to > from ? to - 1 : to, 0, id);
    if (ids.every((x, i) => x === d.places[i].id)) return;
    liveSet({ ids });
    renderLiveAdmin();
  };
  // Under a location's form: how far to cache it now, or how much of what's cached to let go of.
  const panelOf = (p, c) => {
    const w = liveAdm.panel, unload = w.kind === 'unload', most = v.radius;
    const n = el('input', { class: 'adm-input live-reach', type: 'number', min: String(v.min), max: String(most), step: '1', value: String(w.n) });
    const hint = el('span', { class: 'site-hint' });
    // (about: what's cached is a square, and reaches 80 blocks past the distance: src/live/democopy.js)
    const frees = () => { hint.textContent = LA('Frees about {n} MB.', { n: mb(w.all ? c.bytes : c.bytes * Math.max(0, 1 - ((Number(w.n) + 80) / (c.radius + 80)) ** 2)) }); };
    n.addEventListener('input', () => { w.n = n.value; if (unload) frees(); });
    const pick = (all, text) => {
      const box = el('input', { type: 'radio', name: 'live-unload' });
      box.checked = w.all === all;
      box.addEventListener('change', () => { w.all = all; far.hidden = all; frees(); });
      return el('label', { class: 'dsc-check' }, box, el('span', { text }));
    };
    const far = el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: unload ? LA('Blocks to keep around it') : LA('How far to cache, in blocks') }), n,
      unload ? null : el('span', { class: 'site-hint', text: LA('{min} to {max} each way from the location, in a square. Only for this time: the distance above stays as it is.', { min: v.min, max: most }) }));
    far.hidden = unload && w.all;
    if (unload) frees();
    const close = () => { liveAdm.panel = null; renderLiveAdmin(); };
    const form = el('form', { class: 'live-panel', novalidate: '' },
      el('h4', { text: unload ? LA('Unload {name}', { name: p.name }) : LA('Cache {name}', { name: p.name }) }),
      ...(unload ? [pick(true, LA('Everything')), pick(false, LA('Only what’s farther out')), far, hint] : [far]),
      unload ? el('span', { class: 'site-hint', text: LA('It won’t be cached that far again by itself, unless you change the distance above.') }) : null,
      unload && v.cache.looked ? el('span', { class: 'site-hint', text: LA('What visitors look at there is still cached. To stop that too, untick “Keep what visitors look at”.') }) : null,
      w.kind === 'again' ? el('span', { class: 'site-hint', text: LA('It’s cached from the start again. Until it’s done, visitors waiting for a live spot can’t see it.') }) : null,
      el('div', { class: 'dsc-actions' }, el('button', { class: 'btn btn-primary', type: 'submit', text: unload ? LA('Unload') : w.kind === 'again' ? LA('Cache again') : LA('Cache now') }), btn(LA('Cancel'), close)));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const to = Math.round(Number(w.n));
      if (!(unload && w.all) && !(to >= v.min && to <= most)) { toast(LA('It has to be {min} to {max} blocks.', { min: v.min, max: most }), { error: true }); return; }
      if (unload) livePost({ action: 'unload', id: p.id, keep: w.all ? 0 : to }, LA('Unloaded'));
      else livePost({ action: w.kind, id: p.id, area: to }, LA('It’s being cached'));
    });
    return form;
  };
  // Under a location's form too: what's cached of it, and the buttons for that.
  const cachingOf = (p) => {
    const c = v?.on ? d.copies?.[p.id] : null, state = c && copyOf(p, c);
    if (!state || p.dimension !== 'minecraft:overworld') return null;
    const open = (kind, n) => () => { liveAdm.panel = { id: p.id, kind, n, all: true }; renderLiveAdmin(); document.querySelector('#live-admin .live-panel input')?.focus(); };
    return el('div', { class: 'live-caching' },
      el('h3', { text: LA('World caching') }),
      el('span', { class: 'site-hint', text: [state[1], LA('{n} blocks', { n: blocksOf(c).join(' / ') }), c.bytes ? `${mb(c.bytes)} MB` : null].filter(Boolean).join(' · ') }),
      liveAdm.panel?.id === p.id ? panelOf(p, c) : el('div', { class: 'dsc-actions' },
        p.public && !c.done && !c.old && !c.asked && !c.filling ? btn(LA('Cache now'), open('fill', p.area || v.cache.area)) : null,
        p.public && (c.done || c.old) ? btn(LA('Cache again'), open('again', p.area || c.radius || v.cache.area)) : null,
        c.radius || c.looked ? btn(LA('Unload'), open('unload', Math.max(v.min, Math.round((c.radius || v.radius) / 2)))) : null));
  };
  // The columns, lined up over all rows. Where they are is only said when they aren't all in the same world.
  const world = (p) => [dimension(p.dimension), servers.length > 1 ? servers.find((b) => b.id === (p.backend || ''))?.name ?? p.backend : null].filter(Boolean).join(' · ');
  const worlds = new Set(d.places.map(world)).size > 1 || d.places.some((p) => p.dimension !== 'minecraft:overworld');
  const cell = (cls, ...kids) => el('span', { class: cls, role: 'cell' }, ...kids), top = (cls, text) => el('span', { class: cls, role: 'columnheader', text });
  const head = el('div', { class: 'live-head', role: 'row' }, el('span', { role: 'cell' }), top('', LA('Location')), top('live-n', 'X'), top('live-n', 'Y'), top('live-n', 'Z'),
    worlds ? top('', LA('Dimension')) : null, v ? top('', LA('Visitors')) : null,
    ...(v?.on ? [top('', LA('World caching')), top('live-n', LA('Blocks')), top('live-n', LA('Size'))] : []), el('span', { role: 'cell' }));
  const rows = d.places.map((p, i) => {
    const c = v?.on ? d.copies?.[p.id] : null, state = copyOf(p, c), editing = liveAdm.form?.id === p.id;
    const sized = state && c && p.dimension === 'minecraft:overworld';
    const grip = el('button', { type: 'button', class: 'lay-grip live-grip', title: LA('Drag to move'), 'aria-label': LA('Move {name} with the arrow keys', { name: p.name }) });
    grip.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (!by) return;
      e.preventDefault();
      if (i + by < 0 || i + by >= d.places.length) return;
      moveTo(p.id, by < 0 ? i - 1 : i + 2);
      document.querySelector(`#live-admin .live-row[data-id="${p.id}"] .live-grip`)?.focus();
    });
    const remove = el('button', { type: 'button', class: 'icon-btn live-x', title: LA('Remove'), 'aria-label': LA('Remove {name}', { name: p.name }) }, icon(['M4 4l8 8', 'M12 4l-8 8'], 13));
    remove.addEventListener('click', () => { if (confirm(LA('Remove {name}?', { name: p.name }))) livePost({ action: 'remove', id: p.id }, LA('Removed')); });
    const row = el('div', { class: `live-row${editing ? ' open' : ''}`, role: 'row', 'data-id': p.id },
      cell('', grip),
      cell('live-names', el('strong', { text: p.name }),
        p.id === start ? el('span', { class: 'adm-tag', text: LA('Default'), title: LA('Where visitors start') }) : null),
      el('div', { class: 'live-pos' }, ...[p.x, p.y, p.z].map((n) => cell('live-n', String(Math.floor(n)))), worlds ? cell('live-world', world(p)) : null),
      v ? el('div', { class: 'live-state' },
        cell('net-up', el('i', { class: `net-dot${p.public ? ' on' : ''}` }), p.public ? LA('Public') : p.mine ? LA('Only you') : LA('Owners only')),
        ...(v.on ? [
          el('span', { class: `live-copy${state?.[2] ? ' going' : ''}`, role: 'cell', title: state?.[1] ?? '', text: state?.[0] ?? '' }),
          cell('live-n live-of', ...(sized ? [el('span', { text: String(blocksOf(c)[0]) }), ' / ', el('span', { text: String(blocksOf(c)[1]) })] : [])),
          cell('live-n live-mb', sized && c.bytes ? `${c.bytes < 5e5 ? '<1' : mb(c.bytes)} MB` : '')] : [])) : null,
      el('div', { class: 'live-actions', role: 'cell' },
        el('button', { class: 'btn live-open', type: 'button', 'aria-expanded': String(editing), text: LA('Edit') }), remove));
    row.querySelector('.live-open').addEventListener('click', () => {
      Object.assign(liveAdm, { panel: null, dirty: false, form: editing ? null : { ...p } });
      renderLiveAdmin();
      if (editing) document.querySelector(`#live-admin .live-row[data-id="${p.id}"] .live-open`)?.focus(); else $('#live-place-name').focus();
    });
    // Pointer events rather than the browser's own dragging, which phones hardly have. A finger drags by the handle only, since
    // anywhere else it scrolls the page.
    row.addEventListener('pointerdown', (e) => {
      if (e.button || liveAdm.drag || e.target.closest('.live-actions, .live-edit') || (e.pointerType !== 'mouse' && !e.target.closest('.live-grip'))) return;
      const all = [...row.parentElement.querySelectorAll(':scope > .live-row')], from = e.clientY;
      let to = null;
      const move = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        if (!liveAdm.drag) {
          if (Math.abs(ev.clientY - from) < 4) return;
          liveAdm.drag = p.id;
          row.classList.add('dragging');
        }
        to = all.findIndex((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
        if (to < 0) to = all.length;
        clearDrop();
        if (to === i || to === i + 1) return; // where it is already
        if (to < all.length) all[to].classList.add('drop-before'); else all.at(-1).classList.add('drop-after');
      };
      const end = (ev) => {
        if (ev.type === 'keydown' ? ev.key !== 'Escape' : ev.pointerId !== e.pointerId) return;
        for (const t of ['pointermove', 'pointerup', 'pointercancel', 'keydown']) window.removeEventListener(t, t === 'pointermove' ? move : end);
        const dragged = liveAdm.drag;
        liveAdm.drag = null;
        row.classList.remove('dragging');
        clearDrop();
        if (dragged && ev.type === 'pointerup') moveTo(p.id, to);
      };
      window.addEventListener('pointermove', move);
      for (const t of ['pointerup', 'pointercancel', 'keydown']) window.addEventListener(t, end);
    });
    return row;
  });
  const f = liveAdm.form;
  const input = (key, attrs = {}) => el('input', { class: 'adm-input', autocomplete: 'off', value: f[key] == null ? '' : String(f[key]), ...attrs });
  const field = (label, ...kids) => el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: label }), ...kids);
  let form = null;
  if (f) {
    const name = input('name', { id: 'live-place-name', maxlength: '32', required: '' });
    const [x, y, z, yaw, pitch] = ['x', 'y', 'z', 'yaw', 'pitch'].map((k) => input(k, { type: 'number', step: 'any', ...(k.length === 1 && { required: '' }) }));
    const dims = LIVE_DIMS.some(([k]) => k === (f.dimension || LIVE_DIMS[0][0])) ? LIVE_DIMS : [...LIVE_DIMS, [f.dimension, f.dimension]];
    const dim = el('select', { class: 'adm-input' }, ...dims.map(([value, text]) => el('option', { value, text })));
    dim.value = f.dimension || LIVE_DIMS[0][0];
    const on = servers.length > 1 ? el('select', { class: 'adm-input' }, ...servers.map((b) => el('option', { value: b.id, text: b.name }))) : null;
    if (on) on.value = f.backend || servers[0].id;
    const shown = v ? el('input', { type: 'checkbox' }) : null;
    if (shown) shown.checked = !!f.public;
    const num = (n) => (n.value.trim() === '' ? undefined : Number(n.value));
    // its own distance to cache, instead of the default
    const area = v?.on ? input('area', { class: 'adm-input live-reach', type: 'number', step: '1', min: '0', max: String(v.most), placeholder: String(v.cache.area) }) : null;
    form = el('form', { class: 'live-form' },
      el('h3', { text: f.id ? LA('Edit {name}', { name: d.places.find((p) => p.id === f.id)?.name ?? '' }) : LA('Add a location') }),
      el('div', { class: 'net-add' }, field(LA('Name'), name), field(LA('Dimension'), dim), on ? field(LA('Server'), on) : null),
      el('div', { class: 'net-add live-xyz' }, field('X', x), field('Y', y), field('Z', z), field(LA('Yaw (optional)'), yaw), field(LA('Pitch (optional)'), pitch)),
      shown ? el('label', { class: 'dsc-check' }, shown, el('span', {}, el('b', { text: LA('Show it to visitors') }), ' ',
        el('span', { class: 'site-hint', text: d.home || MCS.public ? LA('Anyone on the internet can look around there.') : LA('Anyone who can open this server’s page can look around there.') }))) : null,
      area ? el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: LA('How far to cache, in blocks (optional)') }), area,
        el('span', { class: 'site-hint', text: LA('Empty is the default, {n}. 0 is only when you press Cache now.', { n: v.cache.area }) })) : null,
      el('div', { class: 'dsc-actions' }, el('button', { class: 'btn btn-primary', type: 'submit', text: LA('Save') }), btn(LA('Cancel'), () => { liveAdm.form = liveAdm.panel = null; renderLiveAdmin(); })));
    const typed = () => ({ ...(f.id && { id: f.id }), name: name.value, dimension: dim.value, x: num(x), y: num(y), z: num(z), yaw: num(yaw), pitch: num(pitch), area: area ? num(area) : f.area, ...(on ? { backend: on.value } : f.backend && { backend: f.backend }), ...(shown && { public: shown.checked }) });
    // kept as it's typed: the page is drawn again when a row is moved, or this isn't taken
    form.addEventListener('input', () => { liveAdm.form = typed(); liveAdm.dirty = true; });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      livePost({ action: 'save', place: liveAdm.form = typed() });
    });
    // one there is already opens under its row, with what's cached of it
    const at = f.id ? d.places.findIndex((p) => p.id === f.id) : -1;
    if (at >= 0) { rows[at].append(el('div', { class: 'live-edit', role: 'cell' }, form, cachingOf(d.places[at]))); form = null; }
  }
  // (as many of an account's own as public ones, which only those who run the server can add)
  const open = d.places.filter((p) => p.public).length, room = d.places.length - open < d.max || (v && open < d.max);
  const cards = [card(LA('Liveview page'), null, pageSwitch('liveview', LA('Liveview page'),
    LA('When off, nobody can use Liveview, admins and visitors included. Rewinds still work.'),
    LA('Hidden now: the mod says Liveview is off. Set liveview=true in its config file to bring the page back.'))),
  card(LA('Locations'), num(d.places.length),
    note(v?.on ? LA('Places to jump to from the Locations button in Liveview. Visitors get the public ones, and start at the first.')
      : LA('Places to jump to from the Locations button in Liveview.'), ' ', LA('Only you see the ones that aren’t public.')),
    rows.length ? el('div', { class: `live-rows${worlds ? ' has-world' : ''}${v ? ' has-state' : ''}${v?.on ? ' has-copy' : ''}`, role: 'table' }, head, ...rows) : null, form ?? (room ? el('div', { class: 'dsc-actions' }, btn(LA('Add a location'), () => { liveAdm.form = {}; liveAdm.panel = null; renderLiveAdmin(); $('#live-place-name').focus(); }, ' btn-primary')) : null))];

  /* ---- what visitors may do ---- */
  if (v) {
    // warning: asked before it's switched on, and why it's marked while it is
    const tick = (on, title, hint, warning, change) => {
      const box = el('input', { type: 'checkbox' });
      box.checked = on;
      box.addEventListener('change', () => {
        if (box.checked && warning && !confirm(`${title}?\n\n${warning}`)) { box.checked = false; return; }
        label.classList.toggle('on', box.checked);
        liveSet(change(box.checked));
      });
      const label = el('label', { class: `dsc-check live-tick${warning ? ' live-risk' : ''}${on ? ' on' : ''}` }, box, el('span', {}, el('b', { text: title }), el('span', { class: 'site-hint', text: hint })));
      return label;
    };
    const may = (key) => (on) => ({ may: { [key]: on } });
    // a distance: asks first with `warn(n)` when it goes up
    const blocks = (value, most, warn, change) => {
      const box = el('input', { class: 'adm-input live-reach', type: 'number', min: String(v.min), max: String(most), step: '1', value: String(value) });
      box.addEventListener('change', () => {
        const n = Math.round(Number(box.value));
        if (n === value) return;
        if (!(n >= v.min && n <= most)) { toast(LA('It has to be {min} to {max} blocks.', { min: v.min, max: most }), { error: true }); box.value = String(value); return; }
        if (n > value && warn && !confirm(warn(n))) { box.value = String(value); return; }
        change(n);
        renderLiveAdmin();
      });
      return box;
    };
    const open = d.home || MCS.public; // to anyone, not only its members
    const publics = d.places.filter((p) => p.public), kids = [
      note(d.home ? LA('What anyone on mcstats.live’s home page can do in this server’s Liveview. Changes apply at once.') : LA('What anyone who can open this server’s page can do in its Liveview. Changes apply at once.')),
      tick(v.on, LA('Liveview for visitors'), LA('Everyone who can open this server’s page gets a Liveview tab, with the public locations only.'),
        LA('Anyone who can open this server’s page can look around there.'), (on) => { setTimeout(renderLiveAdmin); return { on }; })];
    if (v.on) {
      if (!publics.length) kids.push(note(LA('No location is public yet, so visitors don’t have the tab. Edit a location and tick “Show it to visitors”.')));
      kids.push(
        tick(v.live, LA('Watch the real server'), LA('When off, everyone sees the cached world, without players or mobs.'), open ? LA('Anyone on the internet can watch your players live.') : LA('Anyone who can open this server’s page can watch your players live.'), (live) => ({ live })),
        el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: LA('Farthest they can go from a location, in blocks') }),
          blocks(v.radius, v.most, (n) => LA('Let visitors go {n} blocks from each public location? They can see every base in that area.', { n }), (radius) => liveSet({ radius, ...(v.cache.area > radius && { cache: { area: radius } }) })),
          el('span', { class: 'site-hint', text: LA('{min} to {max}. The mod allows no more than {max}.', { min: v.min, max: v.most }) })),
        tick(v.may.through, LA('Fly through blocks'), LA('When off, walls and floors stop the camera. It doesn’t hide what’s behind them.'), null, may('through')),
        tick(v.may.follow, LA('Follow players'), LA('See through a player’s eyes as they move.'), null, may('follow')),
        tick(v.may.inventories, LA('Open inventories'), LA('See what players carry and what’s in their ender chests.'), LA('Anyone can see who carries what, and pick whom to attack.'), may('inventories')),
        tick(v.may.chests, LA('Open chests'), LA('See what’s in chests, barrels and other containers.'), LA('Raiders can find out which chests are worth stealing from.'), may('chests')),
        tick(v.may.coordinates, LA('Show coordinates'), LA('Visitors see exactly where in the world they are.'), LA('Anyone can go to these places in game and grief or raid them. People who’ve seen the coordinates keep them after you switch this off.'), may('coordinates')),
        note(LA('Visitors can’t run commands, move items or change the world. The mod refuses it, whatever is set here.')));
    }
    cards.push(card(LA('Visitors'), v.on && d.watching != null ? LA('{n} watching live', { n: d.watching }) : null, ...kids));

    /* ---- the copy of the world they're shown ---- */
    if (v.on) {
      const fill = el('select', { class: 'adm-input live-fill' }, el('option', { value: 'manual', text: LA('Only when I press Cache now') }), el('option', { value: 'auto', text: LA('By itself, while the server isn’t busy') }));
      fill.value = v.cache.fill;
      fill.addEventListener('change', () => { liveSet({ cache: { fill: fill.value } }); renderLiveAdmin(); });
      const copies = publics.map((p) => d.copies?.[p.id]).filter(Boolean), going = copies.some((c) => c.asked || c.filling), left = copies.some((c) => !c.done && c.area > 0);
      // the locations with a distance of their own
      const own = d.places.filter((p) => p.area != null).map((p) => (p.area ? LA('{name}: {n} blocks', { name: p.name, n: Math.min(p.area, v.radius) }) : LA('{name}: only when you press Cache now', { name: p.name })));
      const why = d.can === 'offline' ? LA('The Minecraft server isn’t connected, or its mod is older than 2.23.0, so nothing can be cached right now.')
        : d.can === 'busy' ? LA('The Minecraft server is busy. Caching goes on once it’s quick again.') : null;
      const full = d.room && d.room.used >= d.room.of;
      cards.push(card(LA('World caching'), d.room ? `${mb(d.room.used)} / ${mb(d.room.of)} MB` : null,
        note(LA('mcstats.live can keep the world around public locations, so your Minecraft server only sends updated parts and player/entity movement. This makes Liveview load faster for visitors, and significantly reduces work for your server.')),
        tick(v.cache.looked, LA('Keep what visitors look at'), LA('Your server sends each spot to the first visitor who sees it. Everyone after them gets it from the cache.'), null, (looked) => ({ cache: { looked } })),
        el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: LA('Cache the area around public locations ahead of time') }), fill),
        el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: LA('How far to cache around each location by default, in blocks') }),
          blocks(v.cache.area, v.radius, null, (area) => liveSet({ cache: { area } })),
          el('span', { class: 'site-hint', text: `${v.min}–${v.radius}` }),
          own.length ? el('span', { class: 'site-hint live-own', text: LA('Custom, set with Edit: {list}', { list: own.join(' · ') }) }) : null),
        why || full ? note(...(full ? [LA('The cache is full. What’s in it is kept up to date, but nothing is added. Unload a location to make room.'), ' ', el('a', { href: '#/admin/usage', text: LA('See your usage') })] : [why])) : null,
        el('div', { class: 'dsc-actions' }, going && v.cache.fill === 'manual' ? btn(LA('Stop caching'), () => livePost({ action: 'fill', stop: true }))
          : v.cache.fill === 'manual' && left && !full ? btn(LA('Cache now'), () => livePost({ action: 'fill' }, LA('It’s being cached'))) : null)));
    }
  }
  $('#live-admin').replaceChildren(...cards);
  admToc.refresh();
}

/* ---------- Admin → Usage: what the server has used of its limits (GET/POST /api/admin/usage, src/usage/page.js) ---------- */

// Each limit's name, and what it counts with what happens once it's reached. src/usage/limits.js has the numbers.
const USAGE = {
  cache: [LA('World caching'), LA('The world kept for Liveview’s visitors right now, in MB. At the limit nothing new is cached; what’s there stays and is kept up to date.')],
  liveview: [LA('Liveview hours'), LA('Hours Liveview was running, however many people watched. At the limit Liveview pauses and visitors see the cached world.')],
  views: [LA('Page visits'), LA('Times a page of your stats was opened. At the limit visitors’ pages stop updating by themselves; members’ pages carry on.')],
  chat: [LA('Chat log lines'), LA('Lines added to the chat log. At the limit new chat messages aren’t kept; joins and deaths still are.')],
  log: [LA('Stored chat messages'), LA('What players have said that’s in the chat log now. From 95% of the limit the oldest are deleted to make room for new ones; joins, deaths and everything else stay.')],
  players: [LA('Hours played'), LA('Everyone’s time on the server, added up. There’s no limit.')],
  rewinds: [LA('Rewinds'), LA('Flagged players recorded for Moderation. At the limit new ones aren’t recorded.')],
};
// (the chat log's, where its admins switched making room off)
const USAGE_NO_ROLL = LA('What players have said that’s in the chat log now. At the limit new chat messages aren’t kept; joins and deaths still are.');
const TIER_NAMES = { basic: 'Basic', partner: 'Partner' };
const usage = { data: null };
const usageNum = (n) => num(n > 0 && n < 10 ? Math.round(n * 10) / 10 : Math.floor(n));
// (a limit of null is none: it's only counted)
const usageMax = (m) => (m.limit == null ? '∞' : usageNum(m.limit) + (m.id === 'cache' ? ' MB' : ''));
const usageShare = (m) => (m.limit > 0 ? Math.floor((m.used / m.limit) * 100) : 100);
const usageDay = (ts, more) => new Date(ts * 1000).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric', ...more });
// when the week is over, in the server's own zone, as every time on the page is
const usageResets = (ts) => usageDay(ts, { weekday: 'long', hour: 'numeric', minute: '2-digit', timeZone: TZ });

async function showUsage() {
  showView('admin');
  adminTab('usage');
  const root = $('#usage-admin');
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.admin || DUMMY) {
    root.replaceChildren(el('div', { class: 'card empty', text: DUMMY ? LA('The sample data has no usage.') : L('This page is only for admins.') }));
    return;
  }
  if (!usage.data) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  const [data] = await Promise.all([api('/api/admin/usage'), state.status ? null : loadStatus().catch(() => {})]); // (the status has the server's time zone)
  usage.data = data;
  renderUsage();
  paintReach('admin', 'usage'); // what it offers goes by the tier
}

function renderUsage() {
  const d = usage.data;
  const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null), ...kids);
  const note = (text) => el('p', { class: 'adm-note muted', text });

  const meter = (m) => {
    const [name, does] = USAGE[m.id], about = m.id === 'log' && !m.roll ? USAGE_NO_ROLL : does, pct = usageShare(m);
    const bar = m.limit == null ? null : el('div', { class: 'usage-bar', role: 'meter', 'aria-label': name, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, pct)), 'aria-valuetext': LA('{n} of {max}', { n: usageNum(m.used), max: usageNum(m.limit) }) }, el('i', { style: `width:${Math.min(100, pct)}%` }));
    // (counted from the day this page came, so the first week isn't a whole one)
    const since = d.since && (m.id === 'views' || m.id === 'liveview') ? ' ' + LA('Counted since {date}.', { date: usageDay(d.since) }) : '';
    return el('li', { class: 'usage-row', 'data-level': m.level },
      el('div', { class: 'usage-top' }, el('strong', { text: name }), el('span', { class: 'usage-n' }, LA('{n} of {max}', { n: usageNum(m.used), max: usageMax(m) }), m.limit == null ? null : el('b', { text: `${num(pct)}%` }))),
      bar, el('p', { class: 'usage-about', text: about + since }));
  };
  const now = card(LA('This week'), LA('starts again {when}', { when: usageResets(d.week.resets) }),
    el('p', { class: 'usage-tier' }, el('span', { class: 'usage-tag', 'data-tier': d.tier, text: TIER_NAMES[d.tier] }), ' ', LA('Your playtime, joins, deaths and advancements are always recorded, whatever you’ve used.')),
    el('ul', { class: 'usage-list' }, ...d.metrics.map(meter)));

  const table = (heads, rows) => el('div', { class: 'adm-table-wrap' }, el('table', { class: 'adm-table usage-table' },
    el('thead', {}, el('tr', {}, ...heads.map((t, i) => el('th', { class: i ? 'num' : '', text: t })))), el('tbody', {}, ...rows)));
  const weekly = d.metrics.filter((m) => !m.stored);
  const past = d.history.length ? card(LA('Earlier weeks'), null, table([LA('Week of'), ...weekly.map((m) => USAGE[m.id][0])],
    d.history.map((w) => el('tr', {}, el('td', { text: usageDay(Date.parse(`${w.week}T12:00:00Z`) / 1000, { timeZone: 'UTC' }) }),
      ...weekly.map((m) => el('td', { class: 'num', text: usageNum(w.used[m.id]) })))))) : null;

  // a server can have limits of its own, so its column has those
  const tiers = Object.keys(d.tiers);
  const compare = card(LA('Basic and Partner'), LA('limits for a week'), table(['', ...tiers.map((t) => (t === d.tier ? LA('{tier} (yours)', { tier: TIER_NAMES[t] }) : TIER_NAMES[t]))],
    d.metrics.map((m) => el('tr', {}, el('td', { text: USAGE[m.id][0] }),
      ...tiers.map((t) => el('td', { class: `num${t === d.tier ? ' usage-mine' : ''}`, text: ((n) => (n == null ? '∞' : num(n) + (m.id === 'cache' ? ' MB' : '')))(t === d.tier ? m.limit : d.tiers[t][m.id]) }))))));

  const save = async (change) => {
    try {
      usage.data = await postUsage(change);
      toast(LA('Saved'));
    } catch (err) {
      toast(err.message, { error: true, ms: 6000 });
    }
    renderUsage();
  };
  const tick = (key, text) => {
    const box = el('input', { type: 'checkbox' });
    box.checked = d.alerts[key];
    box.disabled = !d.can;
    box.addEventListener('change', () => save({ [key]: box.checked }));
    return el('label', { class: 'adm-check' }, box, ' ', text);
  };
  const to = el('select', { class: 'adm-input' }, el('option', { value: 'owner', text: LA('Only the owner') }), el('option', { value: 'admins', text: LA('The owner and all admins') }));
  to.value = d.alerts.to;
  to.disabled = !d.can || (!d.alerts.near && !d.alerts.over);
  to.addEventListener('change', () => save({ to: to.value }));
  const alerts = card(LA('Email alerts'), null,
    el('div', { class: 'adm-checks usage-alerts' }, tick('near', LA('When a limit is 90% used')), tick('over', LA('When a limit is reached'))),
    el('label', { class: 'site-field' }, el('span', { class: 'site-label', text: LA('Send them to') }), to),
    note(LA('At most one email a week for each limit and level.')));

  // the chat log makes room for itself (src/usage/meter.js rollLog), unless it's switched off here
  const rollBox = el('input', { type: 'checkbox' });
  rollBox.checked = d.roll.on;
  rollBox.disabled = !d.can;
  rollBox.addEventListener('change', () => save({ roll: rollBox.checked }));
  const roll = card(LA('When the chat log is nearly full'), null,
    el('div', { class: 'adm-checks usage-alerts' }, el('label', { class: 'adm-check usage-roll' }, rollBox, ' ', LA('Delete the oldest chat messages to make room'))),
    note(LA('Deleted messages can’t be brought back. To keep a copy, use Export data first.') + (d.roll.on && d.roll.from ? ' ' + LA('Nothing is deleted before {date}.', { date: usageDay(d.roll.from, { timeZone: TZ }) }) : '')));

  $('#usage-admin').replaceChildren(...[now, roll, alerts, past, compare].filter(Boolean));
  admToc.refresh();
}
async function postUsage(change) {
  const res = await fetch('/api/admin/usage', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(change) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
  return out;
}

// On every page, for admins only (/api/me says it): a note at the top once a limit is 90% used or reached, which × puts away for
// this visit, or until the next level or week. When something has stopped because of it, a box over the page says so, once a week.
const USAGE_STOPS = ['liveview', 'views', 'chat', 'rewinds'];
function renderUsageNote() {
  const box = $('#usage-note'), u = site.usage;
  if (!box) return;
  if (!u) { box.hidden = true; return; }
  const seenKey = `mcstats:usage-seen:${MCS.slug || ''}`, boxKey = `mcstats:usage-box:${MCS.slug || ''}`;
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const link = (cls = null) => el('a', { href: '#/admin/usage', 'data-track': 'usage_alert_click', ...(cls && { class: cls }), text: LA('See your usage') });
  const noteState = `${u.week}:${u.list.map((m) => m.id + m.level).join()}`;
  let seen = null;
  try { seen = sessionStorage.getItem(seenKey); } catch {}
  box.hidden = seen === noteState;
  if (!box.hidden) {
    const over = u.list.filter((m) => m.level === 'over'), near = u.list.filter((m) => m.level !== 'over');
    const names = (list) => list.map((m) => USAGE[m.id][0]).join(', ');
    const x = el('button', { type: 'button', class: 'icon-btn mod-update-close', 'aria-label': LA('Hide for now'), title: LA('Hide for now') }, icon(['M4 4l8 8', 'M12 4l-8 8'], 13));
    x.addEventListener('click', () => { try { sessionStorage.setItem(seenKey, noteState); } catch {} box.hidden = true; });
    box.classList.toggle('mod-update-urgent', over.length > 0);
    box.replaceChildren(el('div', { class: 'mod-update-text' },
      ...(over.length ? [el('strong', { text: LA('Usage limit reached: {what}.', { what: names(over) }) }), ' '] : []),
      ...(near.length ? [over.length ? LA('Close to the limit: {what}.', { what: near.map((m) => `${USAGE[m.id][0]} (${num(usageShare(m))}%)`).join(', ') }) : el('strong', { text: LA('Close to the limit: {what}.', { what: near.map((m) => `${USAGE[m.id][0]} (${num(usageShare(m))}%)`).join(', ') }) }), ' '] : []),
      link()), x);
  }
  if (!state.status) return; // the zone its time is in isn't known yet: it's drawn again once it is
  const stopped = u.list.filter((m) => m.level === 'over' && USAGE_STOPS.includes(m.id));
  const boxState = `${u.week}:${stopped.map((m) => m.id).join()}`;
  if (!stopped.length || get(boxKey) === boxState || location.hash === '#/admin/usage' || document.querySelector('dialog[open]')) return;
  set(boxKey, boxState);
  const dialog = el('dialog', { class: 'lv-dialog usage-dialog', 'aria-labelledby': 'usage-dialog-title' });
  const close = el('button', { class: 'btn', type: 'button', text: L('Close') }), go = link('btn btn-primary');
  close.addEventListener('click', () => dialog.close());
  go.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(el('h2', { id: 'usage-dialog-title', text: LA('This week’s limit is used up') }),
    ...stopped.map((m) => el('p', {}, el('strong', { text: `${USAGE[m.id][0]}: ` }), USAGE[m.id][1])),
    el('p', { text: LA('It starts again {when}.', { when: usageResets(u.resets) }) + ' ' + (u.tier === 'partner' ? USAGE_ASK.partner[1] : USAGE_ASK.basic[1]) }),
    reachChips(),
    el('div', { class: 'range-actions' }, close, go));
  document.body.append(dialog);
  dialog.showModal();
}

/* ---------- Admin → Performance: how the Minecraft server itself runs (mod 2.19.0; GET /api/admin/perf, src/stats/perf.js) ---------- */

// The range: the last hour, 6 or 24 hours, 7 or 30 days, or what a pinch or a sideways scroll of a chart makes of it
// (pinchZoom, the same as the Activity page's charts; at most 31 days, as src/stats/perf.js reads).
const PERF_PRESETS = [
  { v: '1h', label: '1h', unit: 'sec', count: 3600, long: 'Last hour' },
  { v: '6h', label: '6h', unit: 'sec', count: 6 * 3600, long: 'Last 6 hours' },
  { v: '24h', label: '24h', unit: 'sec', count: 86400, long: 'Last 24 hours' },
  { v: '7d', label: '7d', unit: 'sec', count: 7 * 86400, long: 'Last 7 days' },
  { v: '30d', label: '30d', unit: 'sec', count: 30 * 86400, long: 'Last 30 days' },
];
const PERF_MAX = 31 * 86400;
function pickPerf(from, to) {
  if (to - from > PERF_MAX) from = to - PERF_MAX;
  return pickSeconds(PERF_PRESETS)(from, to);
}
const perf = {
  data: null,
  backend: null, // on a network, whose figures (null: the Worker picks)
  ctl: null, // its range control, made once (perfCtl)
  charts: {}, // the four charts' boxes, made once, so a pinch on one carries on while it's redrawn
};
function perfCtl() {
  if (perf.ctl) return perf.ctl;
  const host = el('div', { class: 'range-ctl pf-range' });
  perf.ctl = rangeControl(host, {
    presets: PERF_PRESETS, picker: 'datetime', fromPicker: pickPerf,
    onChange: (w) => {
      if (w.preset !== 'custom') remember('perfRange', w.preset);
      showPerfAdmin({ refresh: true }).catch((e) => showError(e.message));
    },
  });
  perf.ctl.host = host;
  perf.ctl.set(presetWindow(PERF_PRESETS.find((p) => p.v === recall('perfRange')) || PERF_PRESETS[2]));
  return perf.ctl;
}
function perfChart(id) {
  if (perf.charts[id]) return perf.charts[id];
  const chart = el('div', { class: 'chart pf-chart', id: `pf-${id}` });
  pinchZoom(chart, { ctl: perfCtl(), toWindow: pickPerf, min: 15 * 60, max: PERF_MAX, render: () => showPerfAdmin({ refresh: true }).catch(() => {}) });
  perf.charts[id] = chart;
  return chart;
}

async function showPerfAdmin({ refresh = false } = {}) {
  showView('admin');
  adminTab('performance');
  const root = $('#perf-admin');
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.admin || DUMMY) {
    root.replaceChildren(el('div', { class: 'card empty', text: DUMMY ? LA('The sample data has no performance figures.') : L('This page is only for admins.') }));
    return;
  }
  if (!perf.data && !refresh) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  const r = resolveWindow(perfCtl().get());
  const to = Math.min(r.to, nowSec()), from = r.from;
  watchPerf();
  perf.data = await api(`/api/admin/perf?from=${from}&to=${to}${perf.backend != null ? `&backend=${encodeURIComponent(perf.backend)}` : ''}`);
  renderPerfAdmin();
}

// The tiles are what the server is doing now, with the picked range's average under each. The mod measures every 15
// seconds, so they're asked for as often while the page is open and looked at; the rest waits for refresh().
const PERF_LIVE_MS = 15_000;
let perfTimer = 0;
function watchPerf() {
  if (perfTimer) return;
  perfTimer = setInterval(async () => {
    if (location.hash !== '#/admin/performance') { clearInterval(perfTimer); perfTimer = 0; return; }
    if (document.hidden || !perf.data) return;
    const { backend } = perf.data;
    const r = await api(`/api/admin/perf?live=1&backend=${encodeURIComponent(backend)}`).catch(() => null);
    if (!r || perf.data.backend !== backend) return;
    perf.data.now = r.now;
    $('#perf-admin .pf-tiles')?.replaceWith(perfTiles(perf.data));
    $('#perf-admin .pf-live')?.replaceWith(perfLive(perf.data));
  }, PERF_LIVE_MS);
}
const perfGb = (mb) => (mb == null ? '–' : mb >= 1024 ? LA('{n} GB', { n: (mb / 1024).toFixed(1) }) : LA('{n} MB', { n: num(Math.round(mb)) }));
const perfFixed = (v, n = 1) => (v == null ? '–' : num(Number(v.toFixed(n))));
function perfTiles(d) {
  const now = d.now ?? {};
  const avg = (k) => {
    const at = d.cols.indexOf(k), v = d.rows.map((r) => r[at]).filter((x) => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const whole = (v) => (v == null ? '–' : num(Math.round(v)));
  const ms = (v) => LA('{n} ms', { n: perfFixed(v) });
  const tile = (label, value, k, show, cls = '') => {
    const mean = avg(k);
    const sub = [k === 'ram' && now.ram_max ? LA('of {n}', { n: perfGb(now.ram_max) }) : null, mean == null ? null : LA('average {n}', { n: show(mean) })].filter(Boolean);
    return el('div', { class: `tile ${cls}` }, el('div', { class: 'tile-label', text: label }), el('div', { class: 'tile-value', text: value }),
      el('div', { class: 'tile-sub' }, ...sub.map((text, i) => el('span', { text: i < sub.length - 1 ? `${text} · ` : text }))));
  };
  return el('div', { class: 'tiles pf-tiles' },
    tile(LA('Ticks per second'), perfFixed(now.tps), 'tps', perfFixed, now.tps != null && now.tps < 18 ? 'pf-warn' : ''),
    tile(LA('Milliseconds per tick'), perfFixed(now.mspt), 'mspt', ms, now.mspt > 50 ? 'pf-warn' : ''),
    tile(LA('Memory'), perfGb(now.ram), 'ram', perfGb),
    tile(LA('Entities'), whole(now.entities), 'entities', whole),
    tile(LA('Chunks loaded'), whole(now.chunks), 'chunks', whole));
}
// Whether those are coming in, at the top right of the page
const perfLive = (d) => el('div', { class: 'live pf-live', 'data-state': d.now ? 'up' : 'off', title: d.now ? null : LA('Offline: nothing from the server right now') }, el('span', { class: 'dot' }), el('span', { text: d.now ? LA('Live') : LA('Offline') }));

function renderPerfAdmin() {
  const d = perf.data;
  if (!d) return;
  const root = $('#perf-admin');
  perfCtl().sync();
  const controls = el('div', { class: 'an-controls' }, perf.ctl.host,
    el('span', { class: 'muted pf-hint', text: LA('Pinch or Ctrl+scroll a chart to zoom; scroll sideways to move.') }));
  // on a network, one server at a time
  if (d.backends.length > 1) {
    const pick = el('select', { class: 'adm-input', 'aria-label': LA('Server') }, ...d.backends.map((id) => el('option', { value: id, text: bkOf(id)?.name || id || LA('Main server') })));
    pick.value = d.backend;
    pick.addEventListener('change', () => { perf.backend = pick.value; showPerfAdmin({ refresh: true }).catch((e) => showError(e.message)); });
    controls.append(pick);
  }
  controls.append(perfLive(d));
  const intro = el('p', { class: 'adm-intro', text: LA('How well your Minecraft server is keeping up. History is kept for 90 days.') });
  if (!d.rows.length) {
    root.replaceChildren(controls, ...(d.now ? [perfTiles(d)] : []), el('section', { class: 'card' }, el('div', { class: 'empty' },
      d.since ? LA('No figures in this range: the server wasn’t running.') : LA('No figures yet. The mod sends them from version 2.19.0; once the server runs it, they start within a minute.'),
      d.since ? null : el('div', {}, el('a', { href: '#/admin/mod', text: LA('Update the mod') })))), intro);
    return;
  }
  const col = (k) => d.cols.indexOf(k);
  const gb = perfGb, fixed = perfFixed;

  const onlineAt = new Map(d.rows.map((r) => [r[0], r[col('online')]]));
  const when = (t) => {
    const n = onlineAt.get(t);
    const at = fmt(t, d.step >= 3600 ? { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    return n == null ? at : `${at} · ${LA('{n} online', { n: fixed(n, n < 10 ? 1 : 0) })}`;
  };
  const card = (title, sub, keys) => {
    const chart = perfChart(keys[0][0]);
    const legend = keys.length > 1 ? el('div', { class: 'legend' }, ...keys.map(([, name, cls]) => el('span', {}, el('span', { class: `key pf-key-${cls}` }), name))) : null;
    return { node: el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: title }), el('span', { class: 'card-sub', text: sub }))), legend, chart), chart, keys };
  };
  const charts = [
    card(LA('Ticks per second'), LA('20 is full speed'), [['tps', LA('average'), '1'], ['tps_min', LA('lowest'), 'muted']]),
    card(LA('Milliseconds per tick'), LA('under 50 keeps up'), [['mspt', LA('average'), '1'], ['mspt_max', LA('slowest'), 'muted']]),
    card(LA('Memory'), LA('in use'), [['ram', LA('in use'), '1'], ['ram_max', LA('the most it may use'), 'muted']]),
    card(LA('Entities and chunks'), LA('loaded'), [['entities', LA('Entities'), '1'], ['chunks', LA('Chunks'), '2']]),
  ];

  // lag spikes, newest first: what was going on while the server fell behind
  const s = d.spikes;
  const spikes = el('section', { class: 'card' },
    el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: LA('Lag spikes') }),
      el('span', { class: 'card-sub', text: LA('minutes below {n} ticks per second', { n: d.spike_tps }) }))),
    s.length ? el('div', { class: 'an-scroll' }, el('table', { class: 'an-table' },
      el('thead', {}, el('tr', {}, ...[LA('When'), LA('How long'), LA('Lowest TPS'), LA('Slowest tick'), LA('Players'), LA('Entities'), LA('Chunks')].map((h, i) => el('th', { class: i ? 'num' : '', text: h })))),
      el('tbody', {}, ...s.map((x) => el('tr', {},
        el('td', { text: fmt(x.start, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }),
        el('td', { class: 'num', text: dur(x.end - x.start + 60) }),
        el('td', { class: `num${x.tps < 10 ? ' pf-bad' : ''}`, text: fixed(x.tps) }),
        el('td', { class: 'num', text: x.mspt == null ? '–' : LA('{n} ms', { n: num(Math.round(x.mspt)) }) }),
        el('td', { class: 'num', text: x.online == null ? '–' : num(x.online) }),
        el('td', { class: 'num', text: x.entities == null ? '–' : num(x.entities) }),
        el('td', { class: 'num', text: x.chunks == null ? '–' : num(x.chunks) })))))) :
      el('div', { class: 'muted adm-empty', text: LA('None in this range: it kept up the whole time.') }));

  root.replaceChildren(controls, perfTiles(d), el('div', { class: 'grid2' }, charts[0].node, charts[1].node), el('div', { class: 'grid2' }, charts[2].node, charts[3].node), spikes, intro);
  for (const c of charts) {
    const scaleMb = c.keys[0][0] === 'ram' ? 1 / 1024 : 1;
    renderLineChart(c.chart, {
      key: `perf:${d.from}:${d.backend}:${c.keys[0][0]}`, from: d.from, to: d.to, step: d.step,
      series: c.keys.map(([k, name, cls]) => ({
        name, cls, color: cls === 'muted' ? 'var(--muted)' : `var(--series-${cls})`, area: cls === '1',
        pts: d.rows.filter((r) => r[col(k)] != null).map((r) => ({ t: r[0], v: r[col(k)] * scaleMb })),
      })).filter((x) => x.pts.length),
      yScale: c.keys[0][0] === 'tps' ? () => ({ ymax: 20, ystep: 5, ytop: 21 }) : undefined,
      fmtValue: (v) => (c.keys[0][0] === 'ram' ? gb(v * 1024) : c.keys[0][0] === 'mspt' ? LA('{n} ms', { n: fixed(v) }) : c.keys[0][0] === 'tps' ? fixed(v) : num(Math.round(v))),
      fmtTick: c.keys[0][0] === 'ram' ? (v) => `${v} GB` : undefined,
      fmtTime: when,
    });
  }
}

/* ---------- Admin → Import data and Export data (public/js/dashboard/admin-data.js, loaded the first time either is opened) ---------- */

let dataAdminLoad = null;
let dataChanged = false; // an import added or removed history: the other pages load again when next shown
window.addEventListener('mcs-data-changed', () => { dataChanged = true; });
async function showDataAdmin(which) {
  showView('admin');
  adminTab(which);
  const root = $(`#${which}-admin`);
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.admin || DUMMY) {
    root.replaceChildren(el('div', { class: 'card empty', text: DUMMY ? LA('The sample data can’t be imported into or exported.') : L('This page is only for admins.') }));
    return;
  }
  if (!root.childElementCount) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  dataAdminLoad ??= import('/js/dashboard/admin-data.js');
  let mod;
  try {
    mod = await dataAdminLoad;
  } catch (err) {
    console.error(err);
    dataAdminLoad = null;
    root.replaceChildren(el('div', { class: 'card empty', text: LA('This page’s code couldn’t be fetched. Check the connection and open it again.') }));
    return;
  }
  if (location.hash !== `#/admin/${which}`) return;
  await (which === 'import' ? mod.showImport(root) : mod.showExport(root));
  admToc.refresh();
}

/* ---------- Admin → Moderation (public/js/dashboard/moderation.js, loaded the first time it's opened) ---------- */

let rewindsLoad = null;
let rewindsMod = null;
// id: one rewind, or null for the list
async function showModeration(id) {
  showView('admin');
  adminTab('rewinds');
  const root = $('#rewinds-admin');
  if (!site.perms) {
    const r = DUMMY ? null : await api('/api/me').catch(() => null);
    if (r) setMe(r);
  }
  if (!site.moderate || DUMMY) {
    root.replaceChildren(el('div', { class: 'card empty', text: LA('This page is only for the server’s mods and admins.') }));
    return;
  }
  if (!root.childElementCount) root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  rewindsLoad ??= import('/js/dashboard/moderation.js');
  try {
    rewindsMod = await rewindsLoad;
  } catch (err) {
    console.error(err);
    rewindsLoad = null;
    root.replaceChildren(el('div', { class: 'card empty', text: LA('This page’s code couldn’t be fetched. Check the connection and open it again.') }));
    return;
  }
  if (!location.hash.startsWith('#/admin/rewinds')) return;
  await rewindsMod.showRewinds(root, id);
  admToc.refresh();
}

/* ---------- admin search: every setting on the admin page, found by name (⌘F / Ctrl+F on the admin page) ---------- */

// The box at the top of the admin rail. What it searches is put together each time it opens, from four places:
//   1. AFIND_ITEMS below: every card and setting on each admin section, by the name it has on the page, with
//      other words people might type for it. A new setting should get a line here (the DOM below finds it too,
//      but only once its section has been opened).
//   2. The layout's pages, sections and number tiles (LAYOUT_PAGES), and the server's extensions and their settings
//      (GET /api/admin/server, the same answer Server and Extensions use).
//   3. This season's players (GET /api/admin), straight to each one's editor.
//   4. Whatever the open section has drawn: each card's heading and each field's label, so nothing showing is missed.
// Results show once something is typed. Picking one goes to its section, waits for it to draw, brings the setting into view and marks it for a moment.

// [tab, card, field (or null for the card itself), other words, options]. options: { label: what the list calls it when the page's own name isn't clear alone, find(box): where it is,
// when finding the card and field by name isn't enough, network: only there on a network }
const AFIND_ITEMS = [
  ['players', LA('Players'), null, 'player list roster search players edit player'],
  ['players', LA('Players'), LA('Hidden players'), 'hide hidden bots alts ignore excluded', { find: (box) => afindSeg(box, '.adm-plist-card', LA('Hidden')) }],
  ['players', LA('A player'), LA('Real name'), 'irl actual name names', { find: afindPlayerField(LA('Real name')) }],
  ['players', LA('A player'), LA('Team'), 'player team assign move team', { label: LA('A player’s team'), find: afindPlayerField(LA('Team')) }],
  ['players', LA('A player'), LA('Teams over time'), 'team history switched changed teams before', { find: afindPlayerField(LA('Teams over time')) }],
  ['players', LA('A player'), LA('Chats from the website as them'), 'email web chat sign in emails link email', { find: afindPlayerField(LA('Chats from the website as them')) }],
  ['players', LA('A player'), LA('Connected account'), 'mcstats account linked account mcstats connect', { find: afindPlayerField(LA('Connected account')) }],
  ['players', LA('A player'), LA('Hide a player'), 'hidden leave out exclude remove', { find: afindPlayerField(LA('Hidden')) }],
  ['players', LA('A player'), LA('Merge accounts'), 'alt alias other accounts combine merged', { find: afindPlayerField(LA('Other accounts'), LA('Merged')) }],
  ['teams', LA('Teams come from'), null, 'team source luckperms groups mmocore guilds classes roster'],
  ['teams', LA('Use teams for'), null, 'team features'],
  ['teams', LA('Call them'), null, 'team word groups called name'],
  ['teams', LA('Use teams for'), LA('Colour names by team'), 'color colors name colour team colors'],
  ['teams', LA('Use teams for'), LA('Split Activity by team'), 'by team share team charts'],
  ['teams', LA('Use teams for'), LA('Teams in Combat'), 'team scoreboard kills chart'],
  ['teams', LA('Teams'), null, 'add team create team rename team team color colour short name scoreboard team order delete team'],
  ['teams', LA('Roster'), null, 'who is on which team members assign'],
  ['layout', LA('Layout'), null, 'arrange order sections blocks width hide rearrange move page layout'],
  ['layout', LA('Look'), null, 'theme appearance style colors'],
  ['layout', LA('Look'), LA('Accent color'), 'colour theme color brand green blue custom hex'],
  ['layout', LA('Look'), LA('Tab style'), 'tabs look line frame navigation style'],
  ['layout', LA('Look'), LA('Header'), 'banner about the server icon at the top'],
  ['layout', LA('Look'), LA('Header backdrop'), 'banner background header background icon art night'],
  ['layout', LA('Tabs'), null, 'tab order navigation top bar menu order rename tab nav', { label: LA('Top bar tabs') }],
  ['layout', LA('Tabs'), LA('Pinned admin pages'), 'pin admin tab shortcut top bar navigation'],
  ['server', LA('Server'), LA('Name'), 'server name title rename'],
  ['server', LA('Server'), LA('Icon'), 'logo image picture avatar favicon upload'],
  ['server', LA('Server'), LA('Description'), 'about bio motd text'],
  ['server', LA('Server'), LA('Short description'), 'about bio motd text phone mobile'],
  ['server', LA('Server'), LA('Time zone'), 'timezone tz clock hours utc region'],
  ['server', LA('Server'), LA('Viewers’ time'), 'local time own time zone viewer timezone'],
  ['server', LA('Server'), LA('Choosing a zone'), 'time zone menu footer pick timezone viewers'],
  ['server', LA('Server'), LA('AFK time'), 'afk away idle inactive active playtime detection'],
  ['server', LA('Config file builder'), null, 'config file properties mcstats-chat.properties make write generate settings mod config'],
  ['server', LA('Server'), LA('Little playtime'), 'hide players minimum playtime short new joined once threshold leaderboard'],
  ['server', LA('Server'), LA('Address'), 'url slug link web address domain path'],
  ['server', LA('Server'), LA('Language'), 'translate translation english spanish french german chinese japanese locale'],
  ['server', LA('Who can see it'), null, 'visibility privacy access'],
  ['server', LA('Who can see it'), LA('Stats'), 'visibility public private hidden who can see access', { label: LA('Private or public') }],
  ['server', LA('Who can see it'), LA('New join password'), 'password join change password access'],
  ['server', LA('Who can see it'), LA('Search engines'), 'google seo index indexable findable robots'],
  ['server', LA('Who can see it'), LA('Join link'), 'invite link share link join url'],
  ['server', LA('Seasons'), null, 'season reset archive wipe'],
  ['server', LA('Seasons'), LA('Start a new season'), 'new season reset wipe fresh start', { find: (box) => box.querySelector('[data-fk="sea:new"]') }],
  ['server', LA('Seasons'), LA('Before the data'), 'data starts leaderboard range history before linked'],
  ['extensions', LA('Extensions'), null, 'extension extensions add-on addon addons plugins features'],
  ['performance', LA('Performance'), null, 'tps mspt lag spikes ram memory entities chunks cpu performance slow ticks'],
  ['performance', LA('Lag spikes'), null, 'lag spike tps drop slow freeze'],
  ['usage', LA('This week'), null, 'usage limits limit quota tier plan basic partner how much used', { label: LA('Usage') }],
  ['usage', LA('Email alerts'), null, 'usage limit alert email notify warning'],
  ['usage', LA('Basic and Partner'), null, 'become a partner upgrade tiers compare limits'],
  ['import', LA('Plan (Player Analytics)'), null, 'import plan player analytics history database backup sqlite mysql bring in'],
  ['export', LA('What to download'), null, 'export download backup csv excel xlsx json zip spreadsheet copy data'],
  ['export', LA('Format'), null, 'csv excel xlsx json zip file type'],
  ['discord', LA('Discord'), null, 'bot add to discord link discord guild invite bot'],
  ['discord', LA('Shared with Discord'), null, 'privacy what discord sees share'],
  ['discord', LA('Channels'), null, 'setup preset feeds posts status board community full bridge just commands daily summary events joins deaths advancements chat relay'],
  ['discord', LA('Channels'), LA('Add a channel'), 'connect create make new channel'],
  ['discord', LA('Commands'), null, 'slash commands online top seen', { label: LA('Discord commands') }],
  ['discord', LA('Commands'), LA('Commands on'), 'slash commands enable'],
  ['discord', LA('Commands'), LA('Answers only to whoever asked'), 'ephemeral private replies'],
  ['discord', LA('Commands'), LA('Who may send chat into the game with /say'), 'say relay into game'],
  ['discord', LA('Linked players'), null, 'discord link connect members'],
  ['roles', LA('Roles'), null, 'members permissions owner admin access add member invite people users staff'],
  ['rewinds', LA('Rewinds'), null, 'moderation cheating cheater hacks flags flagged anticheat grim vulcan recording replay rewind review mods'],
  ['rewinds', LA('What gets recorded'), null, 'moderation rewind settings seconds before after length anticheat'],
  ['rewinds', LA('What gets recorded'), LA('Hide coordinates'), 'coords hidden xyz location base'],
  ['rewinds', LA('What gets recorded'), LA('Who can use /mcstats flag'), 'flag command report player cooldown'],
  ['roles', LA('Staff by Minecraft name'), null, 'mods moderators admins username ign in game staff'],
  ['chatlog', LA('Pages'), null, 'hide turn off disable chat log page combat page tab', { label: LA('Chat log page') }],
  ['chatlog', LA('Pages'), null, 'hide turn off disable combat page tab pvp kills deaths', { label: LA('Combat page') }],
  ['chatlog', LA('Web chat'), null, 'chat from the website link account connect self linking players minecraft luckperms groups cracked who can chat'],
  ['chatlog', LA('Web chat'), LA('Whispers'), 'whisper whispers w msg tell private messages dm send receive'],
  ['chatlog', LA('Web chat'), LA('Broadcasts'), 'broadcast all servers confirm confirmation warning ask network', { network: true }],
  ['chatlog', LA('Kill and death messages'), null, 'custom format death kill message plugin placeholder subject killer weapon combat slain'],
  ['chatlog', LA('Chat log rules'), null, 'filter hide messages spam moderation chat filter rules block words'],
  ['chatlog', LA('Deleted messages'), null, 'restore message deleted chat removed'],
  ['chatlog', LA('Left out of Combat'), null, 'deaths excluded deaths count again kills ignore'],
  ['mod', LA('The mcstats mod'), null, 'download install update jar fabric paper forge plugin version'],
  ['mod', LA('/mcstats commands'), null, 'commands in game switch off commands profile particles stats top link connect'],
  ['mod', LA('/mcstats commands'), LA('On the Activity page'), 'fold collapse closed in-game commands box', { label: LA('In-game commands box') }],
  ['mod', LA('Updates'), null, 'auto update automatic updates update itself new versions'],
  ['mod', LA('Updates'), LA('New versions'), 'let the mod update itself auto update automatic', { label: LA('Let the mod update itself') }],
  ['mod', LA('/liveview commands'), null, 'liveview keys access'],
  ['data', LA('Mod connection'), null, 'key mod key token uploads websocket live link connected status'],
  ['data', LA('Mod connection'), LA('Test connection'), 'check test ping', { find: (box) => afindText(afindCard(box, LA('Mod connection')), LA('Test connection')) }],
  ['data', LA('Missed checks'), null, 'gaps fill gaps missing data backfill'],
  ['network', LA('Servers'), null, 'network proxy velocity bungeecord backend backends lobby servers'],
  ['liveview', LA('Liveview page'), null, 'hide turn off disable liveview page tab'],
  ['liveview', LA('Locations'), null, 'liveview locations places poi points of interest jump teleport spawn coordinates'],
  ['liveview', LA('Visitors'), null, 'liveview public demo home page visitors permissions distance radius chests inventories follow coordinates tab fly through blocks walls solid'],
  ['liveview', LA('World caching'), null, 'liveview copy of the world cache copy cloudflare chunks terrain load faster area locations'],
  ['network', LA('Keys'), null, 'network key keys locked own key shared key'],
  ['analytics', LA('Players each day'), null, 'server analytics new returning players per day growth', { find: anFind('server', LA('Players each day')) }],
  ['analytics', LA('Active players'), null, 'daily weekly monthly active players dau wau mau stickiness', { find: anFind('server', LA('Active players')) }],
  ['analytics', LA('Online at once'), null, 'peak concurrent most online average online', { find: anFind('server', LA('Online at once')) }],
  ['analytics', LA('What stands out'), null, 'insights findings summary highlights analytics', { find: anFind('server', LA('What stands out')) }],
  ['analytics', LA('Players gained and lost'), null, 'growth churn gained lost net new returning resurrected', { find: anFind('server', LA('Players gained and lost')) }],
  ['analytics', LA('How far new players get'), null, 'funnel stages steps drop off onboarding new players first week month conversion retention churn returning came back coming back', { find: anFind('server', LA('How far new players get')) }],
  ['analytics', LA('Which new players come back'), null, 'what goes with coming back first day first session retention reasons chat deaths alone', { find: anFind('server', LA('Which new players come back')) }],
  ['analytics', LA('Who the playtime comes from'), null, 'top players share of playtime player hours concentration percent half daily weekly monthly', { find: anFind('server', LA('Who the playtime comes from')) }],
  ['analytics', LA('Who new players meet'), null, 'welcome greeters helpers met new players', { find: anFind('server', LA('Who new players meet')) }],
  ['analytics', L('Retention'), null, 'retention curve months churn still playing', { find: anFind('server', L('Retention')) }],
  ['analytics', LA('Usually on by now'), null, 'at risk churn slipping away inactive regulars missing', { find: anFind('server', LA('Usually on by now')) }],
  ['analytics', LA('Becoming regulars'), null, 'rising promising new players active', { find: anFind('server', LA('Becoming regulars')) }],
  ['analytics', LA('Back after a break'), null, 'returned comeback returning players', { find: anFind('server', LA('Back after a break')) }],
  ['analytics', LA('How often people play'), null, 'engagement frequency days played habits power users', { find: anFind('server', LA('How often people play')) }],
  ['analytics', LA('When players are on'), LA('Best times for an event'), 'event time schedule best hour restart maintenance quiet', { find: anFind('server', LA('When players are on')) }],
  ['analytics', LA('Session lengths'), null, 'session duration how long sessions last', { find: anFind('server', LA('Session lengths')) }],
  ['analytics', LA('Retention by week joined'), null, 'cohort cohorts retention table', { find: anFind('server', LA('Retention by week joined'), LA('Retention by month joined')) }],
  ['analytics', LA('When players are on'), null, 'busy hours time of day peak hours', { find: anFind('server', LA('When players are on')) }],
  ['analytics', LA('Each day'), null, 'website page visits views traffic', { find: anFind('page', LA('Each day')) }],
  ['analytics', LA('Pages'), null, 'page views website', { find: anFind('page', LA('Pages')) }],
];
// An Analytics card is in one of its two views (Server or Page): the search switches to that view first.
function anFind(mode, ...titles) {
  return (box) => {
    if (stats.mode !== mode) { setAnalyticsMode(mode); return null; }
    for (const t of titles) { const c = afindCard(box, t); if (c) return c; }
    return null;
  };
}

// The list goes to the end of the page: inside the rail (sticky, so a layer of its own) the admin cards beside it
// would be drawn over it.
document.body.append($('#afind-pop'));
const afind = { open: false, items: [], matches: [], active: 0, srv: null, players: null, seen: new Map(), loading: null, go: 0 };
const AFIND_MAX = 30;
$('#afind-kbd').textContent = isMac ? '⌘F' : 'Ctrl F';

// Lowercased, without accents or punctuation, curly quotes made straight: what's compared. (Letters of any
// script count, so the admin pages can be searched in the language they're shown in.)
const afindNorm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").toLowerCase()
  .replace(/[^\p{L}\p{M}\p{N}/'#]+/gu, ' ').trim();
const afindTabName = (tab) => ADMIN_SECTIONS[tab]?.[1] || tab;
const afindTabShown = (tab) => !document.getElementById(`adm-tab-${tab}`)?.hidden;

// one result: { key, tab, label, path: [..], words, hint, kind: tab|card|setting|page|player|extension, find, hash }
function afindItem(o) {
  const path = o.path || [afindTabName(o.tab)];
  return { words: '', hint: '', kind: 'setting', ...o, path, key: `${o.tab}|${path.join('>')}|${o.label}`,
    n: { label: afindNorm(o.label), path: afindNorm(path.join(' ')), words: afindNorm(o.words), hint: afindNorm(o.hint) } };
}

/* ---- where things are on the page ---- */

// The section's top-level card whose heading starts with `title`.
function afindCard(box, title) {
  if (!box) return null;
  const want = afindNorm(title);
  return [...box.querySelectorAll('.card')].find((c) => !c.parentElement.closest('.card') && c.offsetParent
    && afindNorm(c.querySelector('.card-head h2')?.textContent).startsWith(want)) || null;
}
// Inside `scope`, the label or heading that reads `text` (a string to match from the start, or a RegExp), as the
// whole field it names.
function afindText(scope, text) {
  if (!scope) return null;
  const want = typeof text === 'string' ? afindNorm(text) : null;
  const sel = '.site-label, label.adm-check, label.srv-check, .dsc-check b, .srv-extension strong, .adm-place-name strong, h3, h4, summary, button, strong, b';
  for (const n of scope.querySelectorAll(sel)) {
    if (!n.offsetParent) continue;
    const t = n.textContent.trim();
    if (want ? afindNorm(t) === want || afindNorm(t).startsWith(`${want} `) : text.test(t)) {
      if (n.tagName === 'BUTTON') return n;
      return n.closest('.site-field, label.srv-extension, .dsc-check, label.adm-check, label.srv-check, .adm-place, .adm-pblock') || n;
    }
  }
  return null;
}
// A button in a card's segmented control, pressed if it isn't already: Players' Hidden filter.
function afindSeg(box, cardSel, text) {
  const card = box.querySelector(cardSel);
  const b = card && [...card.querySelectorAll('.seg button')].find((x) => x.textContent.trim().startsWith(text));
  if (!b) return null;
  if (b.getAttribute('aria-pressed') !== 'true') { b.click(); return null; } // drawn again: found next time round
  return box.querySelector(cardSel);
}
// One of the player editor's fields: the field once a player is picked, the editor (which says to pick one) until then.
function afindPlayerField(...labels) {
  return (box) => {
    const ed = box.querySelector('.adm-pedit');
    if (!ed) return null;
    if (ed.classList.contains('adm-pedit-empty')) return ed;
    for (const l of labels) { const f = afindText(ed, l); if (f) return f; }
    return ed;
  };
}
// The layout editor on one page (pressing that page's button first), and in it a section's block or a tile.
function afindLayout(page, id = null, tile = null) {
  return (box) => {
    const b = box.querySelector(`[data-fk="lay:page:${page}"]`);
    if (!b) return null;
    if (b.getAttribute('aria-pressed') !== 'true') { b.click(); return null; }
    const card = afindCard(box, LA('Layout'));
    if (id) return card.querySelector(`.lay-block[data-id="${CSS.escape(id)}"]`) || afindText(card, LAYOUT_PAGES[page].sections.find(([x]) => x === id)?.[1] || id) || card;
    if (tile) return card.querySelector('.lay-tiles-box') || card;
    return card;
  };
}

/* ---- what there is to find ---- */

function afindBuild() {
  const out = [];
  for (const tab of Object.keys(ADMIN_SECTIONS)) {
    if (afindTabShown(tab)) out.push(afindItem({ tab, label: afindTabName(tab), path: [LA('Admin')], kind: 'tab', words: 'section' }));
  }
  for (const [tab, card, field, words, o = {}] of AFIND_ITEMS) {
    if (!afindTabShown(tab) || (o.network && !isNetwork())) continue;
    out.push(afindItem({
      tab, card, field, words, find: o.find, label: o.label || field || card,
      path: field ? [afindTabName(tab), card] : [afindTabName(tab)], kind: field ? 'setting' : 'card',
    }));
  }
  // the layout: each page, its sections and its number tiles
  for (const [page, info] of Object.entries(LAYOUT_PAGES)) {
    out.push(afindItem({ tab: 'layout', label: LA('{page} page', { page: info.name }), path: [LA('Layout & UI'), LA('Layout')], kind: 'page', words: `${info.name} page layout arrange`, find: afindLayout(page) }));
    for (const [id, name, , , note] of info.sections) {
      out.push(afindItem({ tab: 'layout', label: name, path: [LA('Layout & UI'), LA('Layout'), info.name], words: 'section block width hide rename', hint: note || '', find: afindLayout(page, id) }));
    }
    for (const [id, name] of info.tiles || []) {
      out.push(afindItem({ tab: 'layout', label: LA('{name} tile', { name }), path: [LA('Layout & UI'), LA('Layout'), info.name], words: `number tiles ${id}`, find: afindLayout(page, null, id) }));
    }
  }
  // the server's extensions, and each one's settings
  const sd = srv.data || afind.srv;
  for (const a of sd?.known_extensions || []) {
    out.push(afindItem({ tab: 'extensions', label: a.name, path: [LA('Extensions')], kind: 'extension', words: `extension addon ${a.id}`, hint: a.about || '',
      find: (box) => box.querySelector(`[data-fk="srv:extension:${CSS.escape(a.id)}"]`)?.closest('label') || null }));
  }
  for (const o of sd?.extension_options || []) {
    if (!(sd.extensions || []).includes(o.extension)) continue;
    const ext = sd.known_extensions?.find((a) => a.id === o.extension)?.name || o.extension;
    const fk = `srv:opt:${o.extension}.${o.key}`;
    out.push(afindItem({ tab: 'extensions', label: o.name, path: [LA('Extensions'), ext, ...(o.section ? [o.section] : [])], words: `${ext} extension`, hint: o.about || '',
      find: (box) => {
        const n = box.querySelector(`[data-fk="${CSS.escape(fk)}"], [data-fk^="${CSS.escape(fk)}:"]`);
        if (n) return n.closest('.adm-place, .site-field, label.srv-extension') || n;
        // a finer setting in a shut fold: open the fold it's in
        const fold = [...box.querySelectorAll('details.adm-extension-fold:not([open])')].find((d) => d.closest('.card') === afindCard(box, ext));
        if (fold) { fold.open = true; return null; }
        return afindCard(box, ext);
      } }));
  }
  // this season's players
  for (const [name, team] of afindPeople(admin.data) || afind.players || []) {
    out.push(afindItem({ tab: 'players', label: name, path: [LA('Players'), ...(team ? [team] : [])], kind: 'player', words: realName(name) || '',
      hash: `#/admin/players/${encodeURIComponent(name)}`, find: (box) => box.querySelector('.adm-pedit:not(.adm-pedit-empty)') }));
  }
  // what the sections have drawn, as they were last seen: whatever isn't already here
  const have = new Set(out.map((i) => `${i.tab}|${i.n.label}`));
  for (const list of afind.seen.values()) for (const i of list) if (!have.has(`${i.tab}|${i.n.label}`)) { have.add(`${i.tab}|${i.n.label}`); out.push(i); }
  afind.items = out;
}

// Everyone Admin → Players lists, from GET /api/admin: the roster (with each one's team) and those not on it.
function afindPeople(d) {
  if (!d) return null;
  const team = (id) => (d.teams || []).find((t) => t.id === id)?.name || (id ? id[0].toUpperCase() + id.slice(1) : '');
  const out = new Map();
  for (const r of d.roster || []) out.set(r.ign.toLowerCase(), [r.ign, team(r.team)]);
  for (const n of [...(d.players || []), ...(d.hidden || []).map((h) => h.name)]) if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), [n, '']);
  return [...out.values()];
}

// The open section's cards and fields, remembered for searches from the other sections.
function afindHarvest() {
  const tab = admin.tab;
  const box = document.getElementById(ADMIN_SECTIONS[tab]?.[0]);
  if (!box || $('#view-admin').hidden || ['players'].includes(tab)) return; // Players' cards are the players themselves
  const list = [];
  for (const c of box.querySelectorAll('.card')) {
    if (c.parentElement.closest('.card') || !c.offsetParent) continue;
    const h = c.querySelector(':scope > .card-head h2');
    if (!h) continue;
    const title = [...h.childNodes].filter((n) => n.nodeType === 3 || !n.matches?.('select, button, input')).map((n) => n.textContent).join('').trim();
    if (!title) continue;
    list.push(afindItem({ tab, card: title, label: title, kind: 'card' }));
    for (const l of c.querySelectorAll('.site-field > .site-label, .srv-extension > span > strong, .adm-extension-sec-h')) {
      const label = l.textContent.trim();
      if (!label || label.length > 80) continue;
      const hint = l.closest('.site-field, .srv-extension')?.querySelector('.site-hint')?.textContent.trim() || '';
      list.push(afindItem({ tab, card: title, field: label, label, hint, path: [afindTabName(tab), title] }));
    }
  }
  if (list.length) afind.seen.set(tab, list);
}

// The server's extensions and this season's players, once a minute at most, for a search from another section.
function afindLoad() {
  if (afind.loading || DUMMY || !site.admin) return afind.loading;
  const jobs = [];
  if (!srv.data && !afind.srv) jobs.push(api('/api/admin/server').then((r) => { afind.srv = r; }));
  if (!admin.data && !afind.players) jobs.push(api('/api/admin').then((r) => { afind.players = afindPeople(r); }));
  if (!jobs.length) return null;
  afind.loading = Promise.allSettled(jobs).then(() => { afind.loading = null; if (afind.open) { afindBuild(); renderAfind(); } });
  return afind.loading;
}

/* ---- matching ---- */

// Each word typed has to be found somewhere: best at the start of a word of the setting's name, then in a word
// of the other words for it, of its path, of its description. A slip of one letter in a longer word still counts.
function afindScore(item, tokens, whole) {
  const { label, path, words, hint } = item.n;
  const lw = label.split(' '), ww = words.split(' '), pw = path.split(' '), hw = hint ? hint.split(' ') : [];
  let score = 0;
  for (const t of tokens) {
    let s = 0;
    if (lw.includes(t)) s = 12;
    else if (lw.some((w) => w.startsWith(t))) s = 10;
    else if (label.includes(t)) s = 6;
    else if (ww.some((w) => w.startsWith(t))) s = 7;
    else if (pw.some((w) => w.startsWith(t))) s = 5;
    else if (t.length >= 4 && [...lw, ...ww].some((w) => afindNear(t, w))) s = 3;
    else if (hw.some((w) => w.startsWith(t))) s = 2;
    else if (words.includes(t) || hint.includes(t)) s = 1;
    if (!s) return 0;
    score += s;
  }
  if (label === whole) score += 25;
  else if (label.startsWith(whole)) score += 15;
  else if (words.includes(whole) && tokens.length > 1) score += 6;
  if (item.kind === 'tab') score += 3;
  if (item.kind === 'page') score += 2;
  if (item.kind === 'player') score -= label === whole ? -10 : 4;
  return score;
}
// One letter off (missing, extra, changed or two swapped), against the word or the start of it.
function afindNear(a, w) {
  for (const b of new Set([w.slice(0, a.length - 1), w.slice(0, a.length), w.slice(0, a.length + 1)])) {
    if (b.length < 3 || Math.abs(b.length - a.length) > 1) continue;
    // Damerau-Levenshtein, stopped at 1
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    if (d[a.length][b.length] <= 1) return true;
  }
  return false;
}

function afindSearch(q) {
  const whole = afindNorm(q);
  if (!whole) return { cap: '', list: [] };
  const tokens = [...new Set(whole.split(' '))];
  const scored = [];
  for (const i of afind.items) {
    const s = afindScore(i, tokens, whole);
    if (s > 0) scored.push([s, i]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].label.length - b[1].label.length);
  const seen = new Set();
  const list = scored.map(([, i]) => i).filter((i) => !seen.has(i.key) && seen.add(i.key)).slice(0, AFIND_MAX);
  return { cap: !list.length ? '' : list.length === AFIND_MAX ? LA('{n}+ results', { n: num(list.length) }) : LAn(list.length, '{n} result', '{n} results'), list };
}

// Where each word typed is, marked.
function afindMarked(text, q) {
  const tokens = afindNorm(q).split(' ').filter(Boolean);
  if (!tokens.length) return [text];
  const lower = text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").toLowerCase();
  if (lower.length !== text.length) return [text];
  const hit = new Array(text.length).fill(false);
  for (const t of tokens) {
    // at the start of a word first, anywhere otherwise
    let at = -1;
    for (let i = lower.indexOf(t); i !== -1; i = lower.indexOf(t, i + 1)) if (i === 0 || /[^a-z0-9]/.test(lower[i - 1])) { at = i; break; }
    if (at === -1) at = lower.indexOf(t);
    if (at !== -1) for (let k = at; k < at + t.length; k++) hit[k] = true;
  }
  const out = [];
  let run = '', on = false;
  const flush = () => { if (run) out.push(on ? el('mark', { text: run }) : run); run = ''; };
  for (let i = 0; i < text.length; i++) { if (hit[i] !== on) { flush(); on = hit[i]; } run += text[i]; }
  flush();
  return out;
}

/* ---- the list ---- */

const AFIND_ICONS = {
  tab: ['M2.5 3.5h11v9h-11z', 'M2.5 6.5h11'],
  card: ['M3 3.5h10v9H3z', 'M5.5 6.5h5', 'M5.5 9.5h3'],
  setting: ['M2.5 5h11', 'M2.5 11h11', 'M5.5 3.5v3', 'M10.5 9.5v3'],
  page: ['M3 3h4.5v4.5H3z', 'M8.5 3H13v4.5H8.5z', 'M3 8.5h10V13H3z'],
  extension: ['M6.5 2.5h3v2a1 1 0 0 0 2 0v-.5h2v3h-1a1 1 0 0 0 0 2h1v4.5h-11V9h1a1 1 0 0 0 0-2h-1V2.5h4z'],
};

function renderAfind() {
  const q = $('#afind-q').value;
  // nothing typed: nothing to show
  $('#afind-pop').hidden = !q.trim();
  $('#afind-q').setAttribute('aria-expanded', String(!!q.trim()));
  const { cap, list } = afindSearch(q);
  afind.matches = list;
  afind.active = Math.min(afind.active, Math.max(0, list.length - 1));
  const capEl = $('#afind-cap');
  if (!list.length) {
    capEl.replaceChildren(el('span', { class: 'afind-none' }, LA('No settings match') + ' “', el('strong', { text: q.trim() }), '”. ',
      afind.loading ? LA('Still loading the extensions and players…') : LA('Try another word for it, like “color” or “password”.')));
  } else capEl.textContent = cap;
  $('#afind-list').replaceChildren(...list.map((item, i) => {
    const glyph = item.kind === 'player' ? headImg(item.label, 18) : icon(AFIND_ICONS[item.kind] || AFIND_ICONS.setting, 14);
    const path = item.path.flatMap((p, k) => (k ? [el('span', { class: 'afind-sep', 'aria-hidden': 'true', text: '›' }), p] : [p]));
    const li = el('li', { id: `afind-o${i}`, role: 'option', class: `afind-item afind-${item.kind}`, 'aria-selected': String(i === afind.active) },
      el('span', { class: 'afind-icon' }, glyph),
      el('span', { class: 'afind-text' },
        el('span', { class: 'afind-label' }, ...afindMarked(item.label, q)),
        el('span', { class: 'afind-path' }, ...path)),
      el('kbd', { class: 'afind-enter', 'aria-hidden': 'true', text: '↵' }));
    li.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the focus in the box
    li.addEventListener('click', () => pickAfind(i));
    li.addEventListener('pointermove', () => { if (afind.active !== i) setAfindActive(i); });
    return li;
  }));
  $('#afind-clear').hidden = !q;
  syncAfindActive();
  placeAfind();
}

function setAfindActive(i) {
  if (!afind.matches.length) return;
  afind.active = (i + afind.matches.length) % afind.matches.length;
  syncAfindActive();
}
function syncAfindActive() {
  const q = $('#afind-q');
  [...$('#afind-list').children].forEach((li, i) => li.setAttribute('aria-selected', String(i === afind.active)));
  const cur = $(`#afind-o${afind.active}`);
  if (cur) { q.setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView({ block: 'nearest' }); }
  else q.removeAttribute('aria-activedescendant');
}

// The list floats over the page (the rail scrolls, which would cut it off): under the box, as wide as there's room for.
function placeAfind() {
  const pop = $('#afind-pop');
  if (pop.hidden) return;
  const r = $('#afind .afind-box').getBoundingClientRect();
  const narrow = window.innerWidth <= 800;
  const left = narrow ? 10 : r.left;
  pop.style.left = `${left}px`;
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.width = `${Math.min(narrow ? window.innerWidth - 20 : 440, window.innerWidth - left - 12)}px`;
  pop.style.maxHeight = `${Math.max(180, Math.min(520, window.innerHeight - r.bottom - 18))}px`;
}

function openAfind() {
  const q = $('#afind-q');
  if (!afind.open) {
    afind.open = true;
    afind.active = 0;
    closeFind();
    afindHarvest();
    afindBuild();
    afindLoad();
    renderAfind();
  }
  if (document.activeElement !== q) q.focus();
  q.select();
}
function closeAfind() {
  if (!afind.open) return;
  afind.open = false;
  $('#afind-pop').hidden = true;
  $('#afind-q').setAttribute('aria-expanded', 'false');
  $('#afind-q').removeAttribute('aria-activedescendant');
}

function pickAfind(i) {
  const item = afind.matches[i];
  if (!item) return;
  closeAfind();
  $('#afind-q').blur();
  goAfind(item);
}

// To the item's section, then (once it has drawn) to the item itself: into view, marked for a moment, and the
// focus on its control, so a field can be typed in straight away.
async function goAfind(item) {
  const go = ++afind.go;
  const hash = item.hash || `#/admin/${item.tab}`;
  if (location.hash !== hash) location.hash = hash;
  if (item.kind === 'tab') { window.scrollTo({ top: 0 }); return; }
  const boxOf = () => document.getElementById(ADMIN_SECTIONS[item.tab][0]);
  const until = performance.now() + 6000;
  let target = null;
  while (!target && performance.now() < until) {
    await new Promise((r) => setTimeout(r, 70));
    if (go !== afind.go) return; // another was picked meanwhile
    const box = boxOf();
    if (admin.tab !== item.tab || !box || box.hidden || $('#view-admin').hidden) continue;
    target = item.find ? item.find(box) : (item.field ? afindText(afindCard(box, item.card), item.field) : afindCard(box, item.card));
  }
  if (go !== afind.go) return;
  target ||= (item.card && afindCard(boxOf(), item.card)) || boxOf()?.querySelector('.card');
  if (target) revealAfind(target);
}

function revealAfind(node) {
  for (let d = node.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) d.open = true;
  const gap = (document.querySelector('.top')?.getBoundingClientRect().height || 0) + 16;
  const r = node.getBoundingClientRect();
  const at = Math.max(gap, Math.min((window.innerHeight - r.height) / 2, window.innerHeight * 0.28));
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, window.scrollY + r.top - at), behavior: smooth ? 'smooth' : 'auto' });
  node.classList.remove('adm-found');
  void node.offsetWidth; // so the mark plays again on the same field
  node.classList.add('adm-found');
  setTimeout(() => node.classList.remove('adm-found'), 2000);
  // a field's own control takes the focus; a card or a block is only shown
  const control = node.matches('input, select, textarea, button') ? node
    : node.matches('.site-field, label, .dsc-check, .adm-place') ? node.querySelector('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea, button:not([disabled])') : null;
  control?.focus({ preventScroll: true });
}

$('#afind-q').addEventListener('focus', openAfind);
$('#afind-q').addEventListener('input', () => { afind.active = 0; if (!afind.open) openAfind(); else renderAfind(); });
$('#afind-q').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); if (!afind.open) openAfind(); else setAfindActive(afind.active + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setAfindActive(afind.active - 1); }
  else if (e.key === 'Enter') { e.preventDefault(); pickAfind(afind.active); }
  else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    // first the words typed, then the list
    if (e.target.value) { e.target.value = ''; afind.active = 0; renderAfind(); } else { closeAfind(); e.target.blur(); }
  }
});
$('#afind-clear').addEventListener('pointerdown', (e) => e.preventDefault());
$('#afind-clear').addEventListener('click', () => { $('#afind-q').value = ''; afind.active = 0; renderAfind(); $('#afind-q').focus(); });
document.addEventListener('pointerdown', (e) => { if (afind.open && !$('#afind').contains(e.target) && !$('#afind-pop').contains(e.target)) closeAfind(); });
window.addEventListener('hashchange', () => closeAfind());
window.addEventListener('resize', placeAfind, { passive: true });
window.addEventListener('scroll', placeAfind, { passive: true });
// ⌘F / Ctrl+F on the admin page searches its settings. Pressed again in the box, it's the browser's own find.
document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return;
  if ($('#view-admin').hidden || document.activeElement === $('#afind-q')) return;
  e.preventDefault();
  openAfind();
});

/* ---------- routing & refresh ---------- */

// Part of an address as it was before it was written into one; one that was cut short or typed wrong stays as it is.
const unescaped = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

async function route() {
  // after an import (Admin → Import data), the other pages start again from what's there now
  if (dataChanged && !location.hash.startsWith('#/admin')) { location.reload(); return; }
  // another of a network's servers was picked on the Chat log: the other pages start again with that one (or, where it only
  // opened on the busiest, go on as they were)
  if (BK.on !== BK.drawn && location.hash !== '#/chat' && location.hash !== '#/chat/link') {
    if (!BK.auto) { location.reload(); return; }
    setServer(BK.drawn);
  }
  closeTip();
  closeGearMenu();
  showError('');
  // Extensions were called add-ons, at #/admin/addons; bookmarks of that still land there
  if (location.hash === '#/admin/addons') history.replaceState(null, '', '#/admin/extensions');
  // Chat and deaths was at #/admin/moderation, before there was a Moderation page
  if (location.hash === '#/admin/moderation') history.replaceState(null, '', '#/admin/chatlog');
  // a page that's off here (pageOff): an old link to it lands on Activity
  if ((/^#\/chat(\/link)?$/.test(location.hash) && !chatLogShown()) || (location.hash === '#/combat' && pageOff('combat')) || (onLive() && pageOff('liveview'))) history.replaceState(null, '', '#/');
  // from /account and the home page: the chat log, with how to link a player open
  if (location.hash === '#/chat/link') { history.replaceState(null, '', '#/chat'); compose.linkAsked = true; }
  if (location.hash !== '#/admin/layout') srvLeave(); // a look tried on Admin → Layout & UI but not saved
  const m = location.hash.match(/^#\/player\/([0-9a-fA-F-]{36})$/);
  // Admin's sections: #/admin (Players), #/admin/players/<name>, #/admin/teams, …
  const adm = location.hash.match(/^#\/admin(?:\/(players|teams|chatlog|mod|data)(?:\/([^/]{1,40}))?)?$/);
  const rew = location.hash.match(/^#\/admin\/rewinds(?:\/([0-9a-f]{16}))?$/);
  // the pill at the top of every page: the admin pages that don't load it with their own data, and extensions' own pages, have it loaded beside them
  if (((location.hash.startsWith('#/admin/') && !adm) || extensionPageAt()) && !state.status) loadStatus().catch(() => {});
  try {
    if (m) await showPlayer(m[1]);
    else if (location.hash === '#/chat') await showChat();
    else if (location.hash === '#/combat') await showCombat();
    else if (adm) await showAdmin(adm[1] || 'players', adm[2] ? unescaped(adm[2]) : null);
    else if (location.hash === '#/admin/layout') await showLayoutAdmin();
    else if (location.hash === '#/admin/server') await showServerAdmin();
    else if (location.hash === '#/admin/extensions') await showServerAdmin('extensions');
    else if (location.hash === '#/admin/analytics') await showAnalytics();
    else if (location.hash === '#/admin/roles') await showRoles();
    else if (location.hash === '#/admin/discord') await showDiscordAdmin();
    else if (location.hash === '#/admin/network') await showNetworkAdmin();
    else if (location.hash === '#/admin/liveview') await showLiveAdmin();
    else if (location.hash === '#/admin/performance') await showPerfAdmin();
    else if (location.hash === '#/admin/usage') await showUsage();
    else if (rew) await showModeration(rew[1] || null);
    else if (location.hash === '#/admin/import') await showDataAdmin('import');
    else if (location.hash === '#/admin/export') await showDataAdmin('export');
    else if (onLive()) await showLive();
    else if (extensionPageAt()) await showExtensionPage(extensionPageAt());
    else await showHome();
    renderUnread();
    countView();
  } catch (err) {
    console.error(err);
    if (err instanceof AuthError) {
      showError(L('Not signed in. Reload the page and sign in.'));
    } else if (err instanceof DbLimitError) {
      showError(err.message);
    } else {
      showError(L('Couldn’t load data ({error}).', { error: err.message }));
    }
  }
}

/* ---------- light / dark ---------- */

// Dark until the switch is used, then remembers the choice (set before first paint in index.html).
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const themeToggle = $('#theme-toggle');
const isDark = () => (document.documentElement.dataset.theme || (darkQuery.matches ? 'dark' : 'light')) === 'dark';
const syncThemeToggle = () => themeToggle.setAttribute('aria-checked', String(isDark()));

themeToggle.addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  const apply = () => {
    document.documentElement.dataset.theme = next;
    syncThemeToggle();
  };
  // Cross-fade the whole page where supported.
  if (document.startViewTransition && !reducedMotion()) document.startViewTransition(apply);
  else apply();
  try { localStorage.setItem('theme', next); } catch {}
});
darkQuery.addEventListener('change', syncThemeToggle);
syncThemeToggle();
requestAnimationFrame(() => requestAnimationFrame(() => themeToggle.classList.add('ready'))); // no slide on page load

// How far paging moved the time axis, in widths of the old window (-1 = a whole width earlier).
function pageShift(prev, w, dir) {
  if (!dir || !prev) return 0;
  const a = resolveWindow(prev), b = resolveWindow(w);
  const shift = (b.from - a.from) / (a.to - a.from);
  return Math.max(-1, Math.min(1, shift)) || dir;
}

// Charts that scroll sideways (pinchZoom, the combat running total) and Back/Forward. Chrome and Firefox
// on a Mac turn a sideways two-finger swipe the page doesn't use into Back or Forward. Such a chart cancels
// the wheel events it uses, but Chrome lets only the first event of a swipe be cancelled: if that one went
// by (it can be mostly up-and-down, or not move at all), the rest can't be, and the swipe turns the page
// while the chart moves. So while the pointer is over one (marked data-no-swipe), the page refuses to be
// swiped away (html.no-swipe: overscroll-behavior-x, which those browsers go by for this).
const swipeGuard = (e) => document.documentElement.classList.toggle('no-swipe', !!e.target.closest?.('[data-no-swipe]'));
document.addEventListener('pointerover', swipeGuard, { passive: true });
document.addEventListener('wheel', swipeGuard, { passive: true, capture: true });

// Which way a scroll over a chart is going: decided by its first movement and kept until the wheel
// rests, so a sideways swipe that wobbles doesn't scroll the page, and a scroll of the page that
// passes over the chart doesn't start moving it. Returns 'zoom' (a pinch: Ctrl+wheel), 'x', 'y', or
// null for an event that doesn't move yet (cancel it: the rest of a swipe can be cancelled only if
// its first event was).
function wheelAxis() {
  let axis = null, timer = 0;
  return (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { axis = null; }, 200);
    if (e.ctrlKey) return 'zoom';
    if (!axis) {
      const dx = Math.abs(e.deltaX), dy = Math.abs(e.deltaY);
      if (!dx && !dy) return null;
      axis = dx > dy || (e.shiftKey && dy) ? 'x' : 'y';
    }
    return axis;
  };
}
// How far a sideways wheel event moves things (Shift turns a mouse wheel sideways in some browsers).
function sidewaysDelta(e) {
  return e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
}

// Pinch to zoom a chart's time range around the point under the fingers: a trackpad pinch
// (Ctrl+wheel in most browsers, gesture events in Safari), Ctrl+scroll with a mouse, or two fingers.
// Each step is worked out from where the gesture started, so ranges that snap to whole hours
// or days don't drift. toWindow(from, to) gives the window for a span (or an error string).
// preload(), when given, fetches the data either side of what's shown: it's called when the pointer
// settles on the chart and as a gesture starts, so what scrolls into view is usually already here.
// onStretch(k, dx), when given, hears how the chart on screen is stretched (k) and moved (dx, in pixels)
// while it waits to be redrawn, so things drawn over it can follow; (1, 0) when it's back as drawn.
function pinchZoom(root, { ctl, toWindow, render, min, max, preload, onStretch }) {
  root.dataset.noSwipe = '';
  const axisOf = wheelAxis();
  let g = null;
  let idle = 0, timer = 0;
  if (preload) {
    let dwell = 0;
    root.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') dwell = setTimeout(preload, 200);
    });
    root.addEventListener('pointerleave', () => clearTimeout(dwell));
  }
  const begin = (clientX) => {
    if (g || !ctl.get()) return;
    preload?.();
    const r = resolveWindow(ctl.get());
    const box = root.getBoundingClientRect();
    const { l, r: right } = root.plotBox || { l: 0, r: 0 };
    const f = (clientX - box.left - l) / Math.max(1, box.width - l - right);
    g = { from: r.from, to: Math.min(r.to, nowSec()), f: Math.min(1, Math.max(0, f)), scale: 1, shift: 0 };
    drawn = null;
    hideTip();
  };
  // The span the fingers ask for right now (not yet snapped to whole hours or days).
  const wanted = () => {
    const span = Math.min(max, Math.max(min, (g.to - g.from) * g.scale));
    const at = g.from + g.f * (g.to - g.from);
    let from = at - g.f * span + g.shift, to = from + span;
    const now = nowSec();
    if (to > now) { from -= to - now; to = now; }
    const first = state.dataStart;
    if (first && from < first && to < now) { to += first - from; from = first; if (to > now) to = now; }
    return { from, to };
  };
  // Every frame the chart already on screen is stretched to the wanted span, which costs almost
  // nothing, so the zoom follows the fingers. The chart is redrawn for real (new data, sharp
  // labels) one drawing at a time behind that, and the stretch then starts again from the new one.
  let drawn = null; // the span of the chart on screen
  let busy = false, again = false, frame = 0, last = null;
  const stretch = () => {
    frame = 0;
    if (!g || !drawn) return;
    const { from, to } = wanted();
    const { l, r: right } = root.plotBox || { l: 0, r: 0 };
    const pw = Math.max(1, root.clientWidth - l - right);
    const k = (drawn.to - drawn.from) / (to - from);
    const dx = l * (1 - k) + ((drawn.from - from) / (to - from)) * pw;
    const same = Math.abs(k - 1) < 1e-4 && Math.abs(dx) < 0.25;
    for (const child of root.children) {
      const node = plotOf(child, l, pw) || child;
      node.style.transformOrigin = '0 0';
      node.style.transform = same ? '' : `translateX(${dx}px) scaleX(${k})`;
    }
    onStretch?.(same ? 1 : k, same ? 0 : dx);
  };
  // A chart that keeps its y-axis apart (.yaxis beside .slide-clip > .slide, as slideIn uses) has only
  // its plot moved, behind the plot's edges, so the axis and its numbers stay where they are. What the
  // chart drew past its edges (.overscan, and lines beyond .plot-clip) shows as it comes into view.
  const plotOf = (svg, l, pw) => {
    const frame = svg.querySelector(':scope > .slide-clip');
    const body = frame?.querySelector(':scope > .slide');
    if (!body) return null;
    if (!svg.querySelector(':scope > .pan-clip')) {
      const id = `pan-clip-${++slideClips}`;
      const c = sv('clipPath', { id, class: 'pan-clip' });
      c.append(sv('rect', { x: l - 1, y: -50, width: pw + 2, height: 5000 }));
      svg.append(c);
      frame.setAttribute('clip-path', `url(#${id})`);
      for (const r of body.querySelectorAll('.plot-clip > rect')) {
        r.setAttribute('x', l - pw);
        r.setAttribute('width', pw * 3);
      }
      for (const o of body.querySelectorAll('.overscan')) o.setAttribute('visibility', 'visible');
    }
    return body;
  };
  const unstretch = () => {
    const { l, r: right } = root.plotBox || { l: 0, r: 0 };
    for (const child of root.children) {
      child.style.transform = '';
      const clip = child.querySelector(':scope > .pan-clip');
      if (!clip) continue;
      const frame = child.querySelector(':scope > .slide-clip'), body = frame.querySelector(':scope > .slide');
      clip.remove();
      frame.removeAttribute('clip-path');
      body.style.transform = '';
      for (const r of body.querySelectorAll('.plot-clip > rect')) {
        r.setAttribute('x', l);
        r.setAttribute('width', Math.max(1, child.clientWidth - l - right));
      }
      for (const o of body.querySelectorAll('.overscan')) o.setAttribute('visibility', 'hidden');
    }
    root.style.overflow = '';
    onStretch?.(1, 0);
  };
  const shownSpan = () => {
    const r = resolveWindow(ctl.get()); // what the chart's x axis covers
    return { from: r.from, to: r.to };
  };
  const apply = () => {
    timer = 0;
    if (!g) return;
    if (busy) { again = true; return; }
    const { from, to } = wanted();
    const w = toWindow(Math.round(from), Math.round(to));
    if (typeof w === 'string' || windowKey(w) === windowKey(ctl.get())) return;
    ctl.set(w);
    busy = true;
    const mine = g;
    Promise.resolve(render()).catch(() => {}).then(() => {
      busy = false;
      if (g !== mine) { // the gesture ended meanwhile: draw where it ended, unstretched
        unstretch();
        if (last && typeof last !== 'string' && windowKey(last) !== windowKey(ctl.get())) {
          ctl.set(last);
          render();
        }
        last = null;
        return;
      }
      drawn = shownSpan();
      stretch();
      if (again) { again = false; apply(); }
    });
  };
  // Scrolling sideways moves the range along, the way zooming stretches it.
  const panBy = (px) => {
    const { l, r: right } = root.plotBox || { l: 0, r: 0 };
    const pw = Math.max(1, root.clientWidth - l - right);
    const span = Math.min(max, Math.max(min, (g.to - g.from) * g.scale));
    const base = g.from + g.f * (g.to - g.from) - g.f * span; // where the range starts unmoved
    g.shift += (px / pw) * span;
    g.shift = wanted().from - base; // pushing past now or the start doesn't build up
    kick();
  };
  const zoomTo = (scale) => {
    const span = g.to - g.from;
    g.scale = Math.min(max / span, Math.max(min / span, scale));
    kick();
  };
  const kick = () => {
    if (!drawn) {
      drawn = shownSpan();
      root.style.overflow = 'hidden';
    }
    if (!frame && !reducedMotion()) frame = requestAnimationFrame(stretch);
    if (!timer) timer = setTimeout(apply, 90);
  };
  const end = () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    frame = 0;
    again = false;
    if (g && busy) {
      const { from, to } = wanted();
      last = toWindow(Math.round(from), Math.round(to));
    } else if (g) apply();
    g = null;
    drawn = null;
    if (!busy) unstretch(); // otherwise the drawing in flight clears it when it lands
  };

  root.addEventListener('wheel', (e) => {
    const axis = axisOf(e);
    if (axis === 'y') return; // an ordinary scroll of the page
    e.preventDefault();
    if (!axis) return;
    begin(e.clientX);
    if (!g) return; // nothing drawn yet
    if (axis === 'x') panBy(sidewaysDelta(e));
    else zoomTo(g.scale * Math.exp(Math.max(-50, Math.min(50, e.deltaY)) * 0.01));
    clearTimeout(idle);
    idle = setTimeout(end, 300);
  }, { passive: false });

  root.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    begin(e.clientX);
  });
  root.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    if (g) zoomTo(1 / e.scale);
  });
  root.addEventListener('gestureend', (e) => {
    e.preventDefault();
    end();
  });

  let startDist = 0;
  const dist = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  root.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2) return;
    g = null;
    begin((e.touches[0].clientX + e.touches[1].clientX) / 2);
    startDist = dist(e.touches);
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    if (e.touches.length !== 2 || !g || !startDist) return;
    e.preventDefault();
    zoomTo(startDist / Math.max(1, dist(e.touches)));
  }, { passive: false });
  root.addEventListener('touchend', (e) => {
    if (e.touches.length < 2 && startDist) {
      startDist = 0;
      end();
    }
  });
}

const tlCtl = rangeControl($('#tl-ctl'), {
  presets: TL_PRESETS, picker: 'datetime', fromPicker: pickSeconds(TL_PRESETS),
  onChange: (w, dir, prev) => loadTimeline(pageShift(prev, w, dir)).catch((e) => showError(e.message)),
});
const dailyCtl = rangeControl($('#daily-ctl'), {
  presets: DAILY_PRESETS, picker: 'date', fromPicker: pickDays(DAILY_PRESETS),
  onChange: (w, dir, prev) => renderServerDaily(false, pageShift(prev, w, dir)).catch((e) => showError(e.message)),
});
const pCtl = rangeControl($('#pa-ctl'), {
  presets: PLAYER_PRESETS, picker: 'datetime', fromPicker: pickPlayerRange,
  onChange: (w, dir, prev) => renderPlayerActivity(false, pageShift(prev, w, dir)),
});
tlCtl.set(presetWindow(TL_PRESETS[1]));
dailyCtl.set(presetWindow(DAILY_PRESETS[0]));
pCtl.set(playerDefaultWindow());
const lbCtl = rangeControl($('#lb-ctl'), {
  presets: LB_PRESETS, picker: 'datetime', fromPicker: pickSeconds(LB_PRESETS),
  onChange: () => loadLeaderboard().catch((e) => showError(e.message)),
});
lbCtl.set(presetWindow(LB_PRESETS[0]));
// Combat: one range for the whole page; up to two days is drawn by the hour, longer by the day.
const cbCtl = rangeControl($('#cb-ctl'), {
  presets: COMBAT_PRESETS, picker: 'datetime',
  fromPicker: (from, to) => {
    const w = pickPlayerRange(from, to);
    return typeof w === 'string' ? w : { ...w, preset: matchPreset(COMBAT_PRESETS, w.unit, w.count) };
  },
  onChange: () => renderCombat(),
});
cbCtl.set(presetWindow(COMBAT_PRESETS[1])); // the last 7 days, until another is picked
$('#cb-chart-mode').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.v === combat.chartMode) return;
  combat.chartMode = b.dataset.v;
  remember('combatChart', combat.chartMode);
  renderCombatChart();
});
if (recall('deathLog') === 'closed') {
  $('#combat').classList.add('log-closed');
  $('#dl-open').hidden = false;
}

pinchZoom($('#timeline'), {
  ctl: tlCtl, toWindow: pickSeconds(TL_PRESETS), min: 30 * 60, max: 90 * 86400, preload: preloadTimeline,
  render: () => loadTimeline().catch((e) => showError(e.message)),
});
pinchZoom($('#heatmap'), {
  ctl: dailyCtl, min: 86400, max: 90 * 86400, preload: preloadDaily,
  toWindow: (from, to) => pickDays(DAILY_PRESETS)(hourInfo(from).date, hourInfo(to - 1).date),
  render: () => renderServerDaily().catch((e) => showError(e.message)),
});
// The chat log's graph zooms and scrolls the same way; the chat follows only a click on it.
pinchZoom($('#chat-chart'), {
  ctl: { get: () => chat.win, set: (w) => { chat.win = w; syncChatPager(); } },
  toWindow: chatZoomWindow, min: 30 * 60, max: 7 * 86400,
  preload: () => chat.win && preloadAround(resolveWindow(chat.win), [chatCache().snaps, chatCache().sessions, ...(chatSplit() === 'servers' ? [netStints] : [])]),
  render: () => loadChatGraph().catch((e) => showError(e.message)),
  onStretch: placeCursor,
});
pinchZoom($('#p-heatmap'), {
  ctl: pCtl, min: 2 * 3600, max: 365 * 86400,
  // Hourly ranges keep a whole number of hours as they're moved or stretched (snapping each end
  // outward on its own would add an hour to a range that was only scrolled sideways).
  toWindow: (from, to) => {
    if (to - from > 48 * 3600) return pickPlayerRange(from, to);
    const n = Math.max(1, Math.round((to - from) / 3600));
    const end = to >= nowSec() - 60 ? currentHourEnd() : Math.round(from / 3600) * 3600 + n * 3600;
    return pickPlayerRange(end - n * 3600, end);
  },
  render: () => renderPlayerActivity(),
});

window.addEventListener('hashchange', route);
setupBackendPick();
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (!$('#view-home').hidden) loadTimeline().catch(() => {});
});

// Live updates: re-render everything shortly after each once-a-minute server check,
// while the tab is visible. Fetches are incremental, so this stays cheap.
let refreshing = false;
let presenceUpdate = false; // a join or leave pushed by the server (see "live online list" below)
// Effects only play for automatic updates, not first loads or range changes.
function live() {
  return (refreshing || presenceUpdate) && !reducedMotion();
}
async function refresh() {
  if (document.hidden || refreshing || archived() || MCS.slow) return; // a finished season doesn't change (slow: past the week's page visits, src/usage/)
  refreshing = true;
  try {
    // the pill at the top of Admin, Liveview and extensions' own pages, which load no status of their own here: when it hasn't come yet, or no live list is pushed
    if ((/^#\/(admin|live)\b/.test(location.hash) || extensionPageAt()) && (!state.status || !livePresence())) await loadStatus();
    const m = location.hash.match(/^#\/player\/([0-9a-fA-F-]{36})$/);
    if (m) await showPlayer(m[1], { refresh: true });
    else if (location.hash === '#/chat') await showChat({ refresh: true });
    else if (location.hash === '#/combat') await showCombat({ refresh: true });
    else if (location.hash === '#/admin/analytics') await showAnalytics();
    else if (location.hash === '#/admin/performance') await showPerfAdmin({ refresh: true });
    else if (location.hash.startsWith('#/admin')) { /* the admin page reloads only on a change */ }
    else if (onLive()) { /* Liveview keeps itself up to date over its own connection */ }
    else if (extensionPageAt()) await showExtensionPage(extensionPageAt(), { refresh: true });
    else await showHome();
    renderUnread();
    showError('');
  } catch (err) {
    if (err instanceof AuthError) showError(L('Your login expired. Reload the page to sign in again.'));
    else if (err instanceof DbLimitError) showError(err.message);
    // other errors: keep showing the last good data; the next tick retries
  } finally {
    refreshing = false;
  }
}

function scheduleRefresh() {
  const ms = Date.now() % 60_000;
  const wait = (20_000 - ms + 60_000) % 60_000 || 60_000; // ~20s past each minute
  setTimeout(async () => { await refresh(); scheduleRefresh(); }, wait);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  refresh();
  if (!$('#view-chat').hidden) pollChat().catch(() => {});
  else checkUnread().catch(() => {});
});
scheduleRefresh();

/* ---------- find a player: the header's search, straight to a player's page ---------- */

// Everyone seen this season, from the all-season leaderboard (uuid, name, secs, last_seen), so each one
// has a page to go to. Fetched when the search first opens and again once it's a minute old.
const pfind = { players: null, at: 0, matches: [], active: 0, req: 0 };
const PFIND_MAX = 8;

async function loadFindPlayers() {
  if (pfind.players && Date.now() - pfind.at < 60_000) return;
  const req = ++pfind.req;
  const r = await api(`/api/leaderboard?from=1&to=${nowSec()}`);
  if (req !== pfind.req) return;
  pfind.players = r.players;
  pfind.at = Date.now();
  for (const p of r.players) knownNames.set(p.uuid, p.name);
}

// Best first: an IGN that starts with what was typed, then a real name (or a word of it) that does, then
// either one containing it anywhere; ties go to whoever has played longest.
function findMatches(q) {
  const players = pfind.players || [];
  const needle = q.trim().toLowerCase();
  if (!needle) {
    const on = new Set(archived() ? [] : onlineNow().online.map((p) => p.uuid));
    return [...players].sort((a, b) => on.has(b.uuid) - on.has(a.uuid) || b.secs - a.secs).slice(0, PFIND_MAX);
  }
  const scored = [];
  for (const p of players) {
    const ign = p.name.toLowerCase();
    const real = (realName(p.name) || '').toLowerCase();
    let rank = -1;
    if (ign.startsWith(needle)) rank = 0;
    else if (real && (real.startsWith(needle) || real.split(/\s+/).some((w) => w.startsWith(needle)))) rank = 1;
    else if (ign.includes(needle) || real.includes(needle)) rank = 2;
    if (rank >= 0) scored.push([rank, p]);
  }
  return scored.sort((a, b) => a[0] - b[0] || b[1].secs - a[1].secs).map((s) => s[1]).slice(0, PFIND_MAX);
}

function renderFind() {
  const q = $('#pfind-q').value;
  const list = $('#pfind-list');
  const note = $('#pfind-note');
  if (!pfind.players) {
    note.textContent = L('Loading players…');
    list.replaceChildren();
    return;
  }
  pfind.matches = findMatches(q);
  pfind.active = Math.min(pfind.active, Math.max(0, pfind.matches.length - 1));
  if (!pfind.players.length) note.textContent = L('Nobody has played this season yet.');
  else if (!pfind.matches.length) note.textContent = L('No player matches “{q}”. Try part of their in-game name.', { q: q.trim() });
  else note.textContent = '';
  const nowOn = archived() ? [] : onlineNow().online;
  const on = new Set(nowOn.map((p) => p.uuid));
  const away = new Set(afkShown() ? nowOn.filter((p) => p.afk).map((p) => p.uuid) : []); // online, but AFK
  list.replaceChildren(...pfind.matches.map((p, i) => {
    const real = realName(p.name);
    const nameEl = teamName(el('span', { class: 'pfind-name' }, ...highlighted(p.name, q.trim())), p.name);
    nameEl.removeAttribute('title');
    const li = el('li', { id: `pfind-o${i}`, role: 'option', class: 'pfind-item', 'aria-selected': String(i === pfind.active) },
      headImg(p.name, 24),
      el('span', { class: 'pfind-names' }, nameEl,
        real ? el('span', { class: 'pfind-real' }, ...highlighted(real, q.trim())) : null),
      away.has(p.uuid) ? el('span', { class: 'pfind-meta pfind-afk', text: L('AFK') })
        : on.has(p.uuid)
        ? el('span', { class: 'pfind-meta pfind-on', text: L('online') })
        : el('span', { class: 'pfind-meta', text: dur(p.secs), title: L('Time played this season. Last seen {ago}', { ago: ago(p.last_seen) }) })
    );
    li.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the focus in the box
    li.addEventListener('click', () => pickFind(i));
    li.addEventListener('pointerenter', () => { setFindActive(i); prefetchPlayer(p.uuid); });
    return li;
  }));
  syncFindActive();
}

function setFindActive(i) {
  if (!pfind.matches.length) return;
  pfind.active = (i + pfind.matches.length) % pfind.matches.length;
  syncFindActive();
}

function syncFindActive() {
  const q = $('#pfind-q');
  [...$('#pfind-list').children].forEach((li, i) => li.setAttribute('aria-selected', String(i === pfind.active)));
  const cur = $(`#pfind-o${pfind.active}`);
  if (cur) { q.setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView({ block: 'nearest' }); }
  else q.removeAttribute('aria-activedescendant');
}

function pickFind(i) {
  const p = pfind.matches[i];
  if (!p) return;
  closeFind();
  location.hash = `#/player/${p.uuid}`;
}

function openFind() {
  const pop = $('#pfind-pop');
  const q = $('#pfind-q');
  if (pop.hidden) {
    closeCard();
    pop.hidden = false;
    $('#pfind-btn').setAttribute('aria-expanded', 'true');
    q.value = '';
    // real names are searchable too, but only say so where the roster has some
    q.placeholder = [...roster.values()].some((r) => r.name && r.name.toLowerCase() !== r.ign.toLowerCase()) ? L('Username or real name') : L('Username');
    pfind.active = 0;
    renderFind();
    loadFindPlayers().then(renderFind, () => { $('#pfind-note').textContent = L('Couldn’t load the players. Close this and try again.'); });
  }
  q.focus();
}

function closeFind(refocus = false) {
  const pop = $('#pfind-pop');
  if (pop.hidden) return;
  pop.hidden = true;
  $('#pfind-btn').setAttribute('aria-expanded', 'false');
  if (refocus) $('#pfind-btn').focus();
}

$('#pfind-btn').addEventListener('click', () => ($('#pfind-pop').hidden ? openFind() : closeFind()));
$('#pfind-q').addEventListener('input', () => { pfind.active = 0; renderFind(); });
$('#pfind-q').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); setFindActive(pfind.active + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setFindActive(pfind.active - 1); }
  else if (e.key === 'Enter') { e.preventDefault(); pickFind(pfind.active); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(true); }
});
// A click anywhere else closes it, and so does going to another page.
document.addEventListener('pointerdown', (e) => { if (!$('#pfind').contains(e.target)) closeFind(); });
window.addEventListener('hashchange', () => closeFind());
// "/" opens it from anywhere on the page, except while typing somewhere.
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  e.preventDefault();
  openFind();
});

/* ---------- live online list ---------- */

// Who's online is pushed over a WebSocket the moment someone joins or leaves (src/live/presence.js): the
// server mod sends the join/leave lines and its tab list within a second or two. The badges, the
// online count and the live pill show it; the charts still come from the once-a-minute check. The
// list comes at least every 20 seconds while the server is up; without one for PRESENCE_STALE_MS (the
// server asleep, the mod not running, or the connection down) the page goes back to the minute check.
const PRESENCE_STALE_MS = 75_000;
const presence = { data: null, at: 0, ws: null, retry: 0, timer: null, idle: null, shown: '' };

function livePresence() {
  const p = presence.data;
  return p && p.fresh && Date.now() - presence.at <= PRESENCE_STALE_MS ? p : null;
}

// What to show as online now: the live list when it's current, otherwise the last minute check's.
// last is shaped like status.last ({ ts, up, online, listed, max, afk }); each of online may have afk (since when).
// vanished: players hidden in game, which only this server's admins are sent (src/live/presence.js); no count has them.
function onlineNow() {
  const all = onlineAll();
  if (BK.on == null || !all.last) return all;
  // one server of a network picked: who's on that one
  const online = all.online.filter((p) => (p.backend ?? '') === BK.on);
  const vanished = all.vanished.filter((p) => (p.backend ?? '') === BK.on);
  const b = state.status?.backends?.find((x) => x.id === BK.on);
  const up = all.live ? !!all.last.up && (b ? b.up || online.length > 0 : true) : b ? b.up : !!all.last.up;
  return { ...all, online, vanished, last: { ...all.last, up: up ? 1 : 0, online: online.length, listed: online.length, afk: online.filter((x) => x.afk).length, max: null } };
}
function onlineAll() {
  const st = state.status;
  const p = SEASON === CURRENT_SEASON && !archived() ? livePresence() : null;
  if (!p || !st) return { last: st?.last ?? null, online: st?.online ?? [], vanished: [], live: false };
  const n = p.players.length;
  return {
    last: { ...(st.last || {}), ts: Math.max(p.sent_at, st.last?.ts ?? 0), up: p.up ? 1 : 0, online: n, listed: n, afk: p.players.filter((x) => x.afk).length },
    online: p.players,
    vanished: (p.vanished || []).map((v) => ({ ...v, vanished: true })),
    live: true,
    stopping: p.stopping,
    reportAt: p.report_at,
  };
}

// Redraws what shows who's online, if what it would show changed.
function syncPresence() {
  if (!state.status || archived()) return;
  const now = onlineNow();
  const key = JSON.stringify([now.live, now.last?.up, now.stopping, now.online.map((p) => [p.uuid, p.name, p.start_ts, !!p.afk]), now.vanished.map((p) => [p.uuid, p.name])]);
  if (key === presence.shown) return;
  presence.shown = key;
  presenceUpdate = true;
  try {
    renderLive();
    if (!$('#view-home').hidden) { renderTiles(); renderOnlineChips(); }
    if (!$('#view-chat').hidden) renderChatOnline();
  } finally {
    presenceUpdate = false;
  }
}

// Whether new chat is pushed to this page.
const chatComes = () => presence.ws?.readyState === WebSocket.OPEN;

// The server checks again who a page is before it pushes more chat to it: once in a while, and when who may look at the server
// changed (src/live/presence.js sendChat). The old connection is let go of once the new one is there.
const RENEW_AFTER_MS = 60_000;
function renewPresence() {
  const old = presence.ws;
  presence.ws = null;
  connectPresence(old);
}

function connectPresence(replaced = null) {
  clearTimeout(presence.timer);
  if (DUMMY || MCS.slow || archived() || SEASON !== CURRENT_SEASON || presence.ws || document.hidden || !('WebSocket' in window)) return;
  let ws;
  try {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`);
  } catch {
    retryPresence();
    return;
  }
  presence.ws = ws;
  let ping = null;
  const openedAt = Date.now();
  ws.addEventListener('open', () => {
    replaced?.close(1000, 'connected again');
    // keeps the connection open while the server is asleep and nothing else is sent
    ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send('ping'); }, 30_000);
    // anything sent while this page wasn't connected: whispers, and chat
    if (presence.wasOpen) {
      if (compose.whispersLoaded) loadWhispers().catch(() => {});
      chatNudge();
    }
    presence.wasOpen = true;
  });
  ws.addEventListener('message', (e) => {
    if (e.data === 'pong' || presence.ws !== ws) return; // (one that's been replaced says nothing more here)
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m?.type === 'whisper') return onWhisper(m.whisper);
    if (m?.type === 'whispers') return whispersNudge();
    if (m?.type === 'chat') {
      if (m.renew && !document.hidden && Date.now() - openedAt > RENEW_AFTER_MS) return renewPresence();
      return chatPushed(m);
    }
    if (m?.type === 'link') {
      // (on a network it's one of its servers': which ones are connected is asked again)
      if (isNetwork() && !$('#view-chat').hidden) loadComposer();
      return onLink(m.up);
    }
    if (m?.type !== 'presence' || !Array.isArray(m.players)) return;
    presence.retry = 0;
    presence.data = m;
    presence.at = Date.now();
    if (typeof m.link === 'boolean') onLink(m.link);
    syncPresence();
    if (suggest.items.length) updateSuggest(); // who can be whispered to may have changed
  });
  ws.addEventListener('close', () => {
    clearInterval(ping);
    replaced?.close(1000, 'connected again');
    if (presence.ws !== ws) return;
    presence.ws = null;
    retryPresence();
  });
}

// Reconnects after a dropped connection: soon at first, then less often (up to a minute apart).
function retryPresence() {
  clearTimeout(presence.timer);
  if (document.hidden) return;
  const wait = Math.min(60_000, 1000 * 2 ** presence.retry++) * (0.75 + Math.random() * 0.5);
  presence.timer = setTimeout(() => connectPresence(), wait);
}

// New chat was logged: fetch it now rather than at the next check (a few in a row make one fetch).
let nudgeTimer = 0;
function chatNudge() {
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => {
    if (!$('#view-chat').hidden) pollChat().catch(() => {});
    else checkUnread().catch(() => {});
  }, 250);
}

// The server mod's web chat connection came up or went down: the message box says so at once.
function onLink(up) {
  const me = compose.me;
  if (!me || me.linked === up) return;
  me.linked = up;
  if (up) me.off = false;
  compose.checked = Date.now();
  renderComposer();
}

// A tab in the background lets go of its connection after a quarter of an hour (whispers to you
// reach you until then), and picks it up again when shown.
document.addEventListener('visibilitychange', () => {
  clearTimeout(presence.idle);
  if (!document.hidden) {
    presence.retry = 0;
    connectPresence();
    return;
  }
  presence.idle = setTimeout(() => {
    const ws = presence.ws;
    presence.ws = null;
    clearTimeout(presence.timer);
    ws?.close(1000, 'tab hidden');
  }, 15 * 60_000);
});
// the live list going stale shows up even when nothing arrives
setInterval(() => { if (!document.hidden) syncPresence(); }, 5_000);
connectPresence();

route().finally(() => checkUnread().catch(() => {}));
