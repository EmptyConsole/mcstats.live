// Networks: one mcstats server for several Minecraft servers behind a proxy (Velocity, BungeeCord). Each of
// those servers is a "backend". Every backend runs the mod with the server's key and says which one it is,
// with backend=<name> in its config (mod 2.18.0, sent as the X-MCS-Backend header), or with a key of its own
// that names it (a locked key, made on Admin → Network). A server that never says is the unnamed backend '',
// which is every single server and every mod before 2.18.0, so nothing about a single server changes.
//
// What's kept per backend: who's on (backend_online), time on each one (stints), each minute's count
// (snapshot_backends), and which backend each chat line and death came from (chat.backend, deaths.backend).
// Sessions and playtime stay network-wide: moving from the lobby to survival doesn't end a session. Each
// backend has its own web chat connection (ServerLink) and its own Liveview (LiveRelay); see src/live/link.js and
// src/live/liveview.js. Seasons apply to every backend unless one is set to apply to one only (src/stats/seasons.js).
//
// This file: the backends table (names, colours, hidden), the locked keys, and Admin → Network's API:
//   GET  /api/admin/network   the backends, each one's connection, keys and the network's settings (admins)
//   POST /api/admin/network   { action, ... } (see handleNetwork): names, colours, hiding, forgetting, the top
//                             bar's tint and whose gear shows first for admins; keys and "only locked keys" for owners, as the server's own key is
import { json } from '../core/util.js';
import { loadPerms } from '../accounts/roles.js';
import { newApiKey, sha256Hex } from '../accounts/session.js';
import { MOD } from '../mod/modinfo.gen.js';
import { scopeSql } from './seasons.js';

// A backend's name as the mod's config and the header give it: lowercase letters, digits, _ and -.
export const BACKEND_RE = /^[a-z0-9_-]{1,24}$/;
export const MAX_BACKENDS = 24;
const MAX_NAME = 32;
// What chat.backend says for a line that came from the whole network: the mod's message to everyone every 15 minutes, which its
// servers all send at once under one id (mod 2.38.0), so it's stored once; and a message sent from the website or Discord to all
// of them, which only one of them logs (noteBroadcast, below). Never a backend's name (BACKEND_RE).
export const EVERYWHERE = '*';
// What an extension's stats say for what was kept before they were told apart by server (src/core/schema.js v40), where it can't be
// told which server of a network they came from. Never a backend's name either.
export const UNKNOWN_BACKEND = '?';
// Whether a row of theirs goes with a player's numbers from `backend`: it's from that server, or nobody knows which.
export const goesWith = (row, backend) => row.backend === backend || row.backend === UNKNOWN_BACKEND;
export const SHARED_ID_RE = /^notice-\d{1,12}$/;

// '' for none, the name when it's a good one, null when it isn't.
export function cleanBackend(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return '';
  return BACKEND_RE.test(s) ? s : null;
}

// A backend as a literal in SQL. Only ever a name BACKEND_RE allows (no quotes can get in), so it's safe to
// put in a statement; used where a statement's numbered parameters are already spoken for.
export function sqlBackend(b) {
  if (b !== '' && !BACKEND_RE.test(b)) throw new Error(`bad backend ${b}`);
  return `'${b}'`;
}

// The colours backends are given in turn, until an admin picks one: the chart series and other strong colours
// that aren't the accent (the accent means the whole network) or a state's.
export const PALETTE = ['#ea6a33', '#dd9a00', '#2f7de0', '#9b5de5', '#0fa3a3', '#d6457a', '#7a8b2a', '#8d949d'];

// What an admin picks a backend's colour from on Admin → Network, by hue: those, and others as strong as they are. Any other can be
// picked too (Custom). [name, colour]; app.js has the names' translations (NET_COLORS).
export const COLORS = [
  ['red', '#d64545'], ['orange', '#ea6a33'], ['brown', '#a4683c'], ['gold', '#dd9a00'], ['olive', '#7a8b2a'], ['green', '#3f9a3c'],
  ['mint', '#22a87a'], ['teal', '#0fa3a3'], ['sky', '#2b9bd6'], ['blue', '#2f7de0'], ['indigo', '#5f66dc'], ['purple', '#9b5de5'],
  ['magenta', '#c04fc0'], ['pink', '#d6457a'], ['slate', '#64748b'], ['gray', '#8d949d'],
];

// What the page calls the unnamed backend: a single server's only one, or a network's servers on older mods.
const UNNAMED = 'Main';
const title = (id) => (id ? id.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : UNNAMED);

// Every backend this server knows, in the order they were first seen, with names and colours filled in:
// [{ id, name, color, hidden, first_seen, last_seen, keyed }]. A table that isn't there yet (a database
// before migration 15 reached it) is no backends.
export async function listBackends(db) {
  let rows = [];
  try {
    rows = (await db.prepare('SELECT id, name, color, hidden, first_seen, last_seen, keyed FROM backends ORDER BY first_seen, id').all()).results;
  } catch {
    return [];
  }
  // (one that's picked for another isn't given too, while there are others)
  const free = PALETTE.filter((c) => !rows.some((r) => r.color === c));
  const turn = free.length ? free : PALETTE;
  let i = 0;
  return rows.map((r) => ({
    id: r.id, name: r.name || title(r.id), color: r.color || turn[i++ % turn.length], hidden: !!r.hidden,
    first_seen: r.first_seen, last_seen: r.last_seen, keyed: r.keyed || 'shared',
  }));
}

// The backends the pages show: more than one that isn't hidden makes the server a network. A single server
// gets [] here, so its pages show nothing about backends at all.
export async function shownBackends(db) {
  const list = (await listBackends(db)).filter((b) => !b.hidden);
  return list.length > 1 ? list.map(({ id, name, color }) => ({ id, name, color })) : [];
}

// The ids of every backend with its own web chat connection and Liveview: the ones the table knows, and ''.
export async function backendIds(db) {
  const ids = new Set(['']);
  for (const b of await listBackends(db)) ids.add(b.id);
  return [...ids];
}

// The ?backend= of a request: '' or a name, or null when there's no filter (or it isn't a backend's name).
export function backendParam(url) {
  if (!url.searchParams.has('backend')) return null;
  return cleanBackend(url.searchParams.get('backend'));
}

// The same, only when it's one the pages show (null otherwise), for figures that are kept for a while: they're kept by its
// name, so a made-up one mustn't get that far.
export async function shownParam(db, url) {
  const b = backendParam(url);
  return b != null && (await shownBackends(db)).some((x) => x.id === b) ? b : null;
}

// What narrows what's read per backend (chat, deaths) on a network: one backend's lines (?backend=), and each backend's own bounds where a
// season applies to one backend only (src/stats/seasons.js). '' on a single server; otherwise starts with AND.
// everywhere: with the lines that went to the whole network too (EVERYWHERE), since that backend's players saw them as well.
export function backendWhere(url, season, col = 'backend', ts = 'ts_ms', everywhere = false) {
  const b = backendParam(url);
  const scope = scopeSql(season, ts, col, true);
  return `${b != null ? ` AND ${col} ${everywhere ? `IN (${sqlBackend(b)}, '${EVERYWHERE}')` : `= ${sqlBackend(b)}`}` : ''}${scope ? ` AND ${scope}` : ''}`;
}

// What an extension may read on a network: the backend that's picked (?backend=), only the ones it's for (servers:
// src/pages/extensions.js extensionServers; null, all of them), and never a hidden one's.
// -> where(col): SQL that starts with AND, or '' when it's everything (always so on a single server). What's from no known backend
// (UNKNOWN_BACKEND) is only among all of them.
export async function extensionScope(db, url, servers = null) {
  const list = await listBackends(db);
  if (list.length < 2) return () => '';
  const hidden = list.filter((b) => b.hidden).map((b) => b.id);
  const picked = backendParam(url);
  if (picked != null) return (col) => (hidden.includes(picked) || (servers && !servers.includes(picked)) ? ' AND 0' : ` AND ${col} = ${sqlBackend(picked)}`);
  if (servers) return (col) => ` AND ${col} IN (${servers.filter((b) => !hidden.includes(b)).map(sqlBackend).join(', ')})`;
  return (col) => (hidden.length ? ` AND ${col} NOT IN (${hidden.map(sqlBackend).join(', ')})` : '');
}

// A message sent to every backend at once is logged by only one of them (src/live/link.js sendToGame), and nothing in what the mod
// sends back says the others showed it too. So it's remembered here for a minute, in the memory of the server's own object, which
// both sends it and takes what the mod logs: the copy that comes back is then kept as EVERYWHERE's.
const BROADCAST_MS = 60_000;
const broadcasts = new WeakMap(); // a server's Tenant -> [{ key, at }]
const broadcastKey = (via, name, text) => `${via}\u0000${via === 'admin' ? '' : String(name || '').toLowerCase()}\u0000${text}`;
export function noteBroadcast(tenant, { via, name, text }) {
  if (!tenant) return;
  const now = Date.now();
  const list = (broadcasts.get(tenant) || []).filter((b) => now - b.at < BROADCAST_MS).slice(-49);
  list.push({ key: broadcastKey(via, name, text), at: now });
  broadcasts.set(tenant, list);
}
// Whether a logged line is the copy of one of those (the first to come back is).
export function wasBroadcast(tenant, { via, name, text }) {
  const list = tenant && via ? broadcasts.get(tenant) : null;
  const i = list ? list.findIndex((b) => b.key === broadcastKey(via, name, text) && Date.now() - b.at < BROADCAST_MS) : -1;
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}

// ---------- Admin → Network ----------

const LIVE_SECS = 90; // a backend heard from this recently is up

// What the page shows: every backend with how it's doing, the keys, and the network's settings.
export async function networkState(t, perms) {
  const env = t.serverEnv();
  const sql = t.ctx.storage.sql;
  const now = Math.floor(Date.now() / 1000);
  const list = await listBackends(t.db);
  const keys = new Map(sql.exec('SELECT backend, created_at FROM api_keys WHERE backend IS NOT NULL').toArray().map((r) => [r.backend, r.created_at]));
  const online = new Map(sql.exec('SELECT backend, ts, players, stopping FROM backend_online').toArray().map((r) => [r.backend, r]));
  // a backend made on this page (for its key) and never heard from yet is listed too
  for (const id of keys.keys()) if (!list.some((b) => b.id === id)) list.push({ id, name: title(id), color: PALETTE[list.length % PALETTE.length], hidden: false, first_seen: null, last_seen: null, keyed: 'locked' });
  const links = await Promise.all(list.map((b) => linkInfo(env, b.id)));
  const backends = list.map((b, i) => {
    const o = online.get(b.id);
    const fresh = o && now - o.ts <= LIVE_SECS && !o.stopping;
    let players = 0;
    try { players = fresh ? JSON.parse(o.players).filter((p) => !p.vanished).length : 0; } catch { /* none */ }
    return {
      ...b, unnamed: b.id === '', up: !!fresh, online: players, heard_at: o?.ts ?? b.last_seen ?? null,
      key: keys.has(b.id) ? { created_at: keys.get(b.id) } : null, link: links[i],
    };
  });
  // the shared key in use by backends that have their own: they'd stop if only locked keys were allowed
  const shared = backends.filter((b) => !b.hidden && b.keyed === 'shared' && b.last_seen && now - b.last_seen < 86400).map((b) => b.id);
  return {
    backends,
    network: backends.filter((b) => !b.hidden).length > 1,
    locked_only: t.settings.LOCKED_KEYS === '1',
    tint: t.settings.NETWORK_TINT !== '0', // whether the top bar takes on the color of the server picked in it
    can_keys: !!perms?.owner,
    shared_in_use: shared,
    // two servers sending as one: their web chat connections keep replacing each other (src/live/link.js)
    clash: backends.filter((b) => (b.link?.swaps || 0) >= SWAP_WARN).map((b) => ({ id: b.id, swaps: b.link.swaps })),
    // whose gear a player's 3D model starts on (src/stats/gear.js): a backend's id, or null for the one each has played on most
    gear_server: gearServer(t.settings.GEAR_SERVER, backends),
    colors: COLORS,
    mod: MOD.version,
    config_file: MOD.config_file,
  };
}
const SWAP_WARN = 4;
const gearServer = (v, backends) => (v?.[0] === '=' && backends.some((b) => b.id === v.slice(1) && !b.hidden) ? v.slice(1) : null);

// One backend's web chat connection, as the page needs it: { linked, version, minecraft, edition, swaps } or null.
async function linkInfo(env, id) {
  if (!env.LINK) return null;
  try {
    const s = await (await env.LINK.get(env.LINK.idFromName(linkName(id))).fetch('https://link/status')).json();
    return { linked: !!s.linked, version: s.version ?? s.last_version ?? null, minecraft: s.minecraft ?? null, edition: s.edition ?? null, swaps: s.swaps ?? 0 };
  } catch {
    return null;
  }
}

// The name a backend's web chat connection and Liveview go by, inside the server (scoped() in src/core/tenantenv.js
// puts the server's id in front): the unnamed backend keeps the one every server has always had.
export const linkName = (id) => (id ? `link:${id}` : 'server');
export const liveName = (id) => (id ? `live:${id}` : 'server');

// The file a backend's server needs, filled in: the key, and the line that names the backend.
// (The file from mod 2.18.0 on has a backend= line under its own explanation; an older template gets one added.)
export function backendConfig(base, id) {
  if (/^backend=.*$/m.test(base)) return base.replace(/^backend=.*$/m, `backend=${id}`);
  return `${base.trimEnd()}\n\n# Which server of the network this is (mcstats 2.18.0 or newer).\nbackend=${id}\n`;
}

// POST actions. Each answers with the page's state again ({ ...networkState, key?, config? }), or { error }.
export async function handleNetwork(t, request, url, who, configFor) {
  const env = t.serverEnv();
  const perms = await loadPerms(env, who);
  if (!who.email || !perms.admin) return json({ error: 'forbidden' }, 403);
  if (request.method === 'GET') return json(await networkState(t, perms));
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
    return json({ error: 'bad json' }, 400);
  }
  const sql = t.ctx.storage.sql;
  const id = cleanBackend(b?.id);
  const known = () => sql.exec('SELECT 1 FROM backends WHERE id = ?', id).toArray().length > 0;
  const owner = perms.owner;
  const now = Math.floor(Date.now() / 1000);
  const add = (name = null) => {
    const n = sql.exec('SELECT COUNT(*) AS n FROM backends').one().n;
    if (n >= MAX_BACKENDS) return `A network can have at most ${MAX_BACKENDS} backends. Forget one you no longer use first.`;
    sql.exec('INSERT INTO backends (id, name, first_seen, last_seen) VALUES (?, ?, ?, NULL) ON CONFLICT(id) DO NOTHING', id, name, now);
    return null;
  };
  // Colours nobody picked are given in turn, so one server's being picked, or a server going, would move the others' along: they
  // keep the ones they have.
  const keepColors = async () => { for (const x of await listBackends(t.db)) sql.exec('UPDATE backends SET color = ? WHERE id = ? AND color IS NULL', x.color, x.id); };
  let extra = {};

  switch (b?.action) {
    case 'add': {
      if (!id) return json({ error: 'A backend’s name is 1 to 24 lowercase letters, digits, _ or -, like survival or lobby-1.', field: 'id' }, 400);
      if (known()) return json({ error: `There’s already a backend called ${id}.`, field: 'id' }, 409);
      const name = cleanName(b.name);
      const full = add(name || null);
      if (full) return json({ error: full }, 409);
      break;
    }
    case 'rename': {
      const name = cleanName(b.name);
      // the unnamed backend (the server set up first) can be named before it has sent anything
      if (id === '' && !known() && name) {
        const full = add();
        if (full) return json({ error: full }, 409);
      }
      if (id == null || !known()) return json({ error: 'No such backend.' }, 404);
      if (name == null) return json({ error: `A backend’s name on the page is at most ${MAX_NAME} characters.`, field: 'name' }, 400);
      sql.exec('UPDATE backends SET name = ? WHERE id = ?', name || null, id);
      break;
    }
    case 'color': {
      if (id == null || !known()) return json({ error: 'No such backend.' }, 404);
      const c = String(b.color ?? '');
      if (c && !/^#[0-9a-f]{6}$/i.test(c)) return json({ error: 'A colour is like #ea6a33.' }, 400);
      await keepColors();
      sql.exec('UPDATE backends SET color = ? WHERE id = ?', c ? c.toLowerCase() : null, id);
      break;
    }
    case 'hide': {
      if (id == null || !known()) return json({ error: 'No such backend.' }, 404);
      sql.exec('UPDATE backends SET hidden = ? WHERE id = ?', b.hidden ? 1 : 0, id);
      break;
    }
    case 'forget': {
      if (id == null || !known()) return json({ error: 'No such backend.' }, 404);
      await keepColors();
      // its data stays (each line still says where it came from); if it sends anything again it's back
      sql.exec('DELETE FROM backends WHERE id = ?', id);
      sql.exec('DELETE FROM backend_online WHERE backend = ?', id);
      if (id) sql.exec('DELETE FROM api_keys WHERE backend = ?', id);
      break;
    }
    case 'key': {
      if (!owner) return json({ error: 'Only the server’s owners can make keys.' }, 403);
      if (!id) return json({ error: 'A key is for a named backend.' }, 400);
      if (!known()) {
        const full = add();
        if (full) return json({ error: full }, 409);
      }
      const key = newApiKey(t.id);
      const keyHash = await sha256Hex(key);
      t.ctx.storage.transactionSync(() => {
        sql.exec('DELETE FROM api_keys WHERE backend = ?', id);
        sql.exec('INSERT INTO api_keys (key_hash, created_at, backend) VALUES (?, ?, ?)', keyHash, now, id);
      });
      console.log(`network: ${who.email} made a key for the backend ${id} on ${t.settings.SLUG}`);
      extra = { key, id, config: backendConfig(configFor(key), id) };
      break;
    }
    case 'revoke': {
      if (!owner) return json({ error: 'Only the server’s owners can remove keys.' }, 403);
      if (!id) return json({ error: 'A key is for a named backend.' }, 400);
      sql.exec('DELETE FROM api_keys WHERE backend = ?', id);
      // with no key of its own it's back on the shared one, if only locked keys aren't required
      sql.exec("UPDATE backends SET keyed = 'shared' WHERE id = ?", id);
      break;
    }
    case 'tint': {
      t.put('NETWORK_TINT', b.on === false ? '0' : '');
      t.load();
      break;
    }
    case 'gear_server': {
      // (null: the one each player has played on most)
      if (b.server != null && !(await shownBackends(t.db)).some((x) => x.id === b.server)) return json({ error: 'No such backend.' }, 404);
      t.put('GEAR_SERVER', b.server == null ? '' : `=${b.server}`);
      t.load();
      break;
    }
    case 'locked_only': {
      if (!owner) return json({ error: 'Only the server’s owners can change which keys work.' }, 403);
      const on = b.on === true;
      if (on && !sql.exec('SELECT 1 FROM api_keys WHERE backend IS NOT NULL').toArray().length) {
        return json({ error: 'Make a key for each backend first: with only locked keys allowed and none made, nothing could upload.' }, 409);
      }
      t.put('LOCKED_KEYS', on ? '1' : '');
      t.load();
      break;
    }
    default:
      return json({ error: 'unknown action' }, 400);
  }
  t.forgetBackends?.();
  return json({ ...(await networkState(t, perms)), ...extra });
}

// A name for the page: '' to go back to the one made from the backend's id, null when it's too long.
function cleanName(v) {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return s.length > MAX_NAME ? null : s;
}
