// Who's online according to the server mod (POST /api/ingest/online, from mod 1.7.0): everyone in
// the server's tab list. The minute-by-minute check (src/stats/poll.js) adds these players to the ones the
// server-list ping names, since the ping can leave some out.
//
// On a network (src/stats/backends.js) each backend sends its own list, kept in its own row of backend_online, and
// the lists are taken together when they're read: everyone on any backend, each player once, on the backend
// whose list is newest (a player moving between backends is briefly on two lists).
//
// The mod marks a player who's vanished (mod 2.33.0: /vanish in Essentials, or another plugin's). They're kept in the list with
// "vanished": true, but modOnline gives them apart from everyone else, so nothing that counts or names who's on has
// them. Only the live list shows them, to the server's admins (src/live/presence.js). That's the EssentialsX Vanish extension
// (src/pages/extensions.js), which the first vanished player switches on: where an admin has switched it off, the marks are
// dropped here and they're players like any other.

import { json, UUID_RE, ingestDenied } from '../core/util.js';
import { syncGroups } from './groups.js';
import { noteGroups, syncTeams } from './teamsync.js';
import { AFK_AFTER_MAX, AFK_AFTER_MIN, AFK_SLACK, afkOn } from './afk.js';
import { ingestStats } from './gamestats.js';
import { cleanPerf, ingestPerf } from './perf.js';
import { cleanHost } from './joins.js';
import { hasExtension } from '../pages/extensions.js';

const MAX_PLAYERS = 500;
const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/; // Java names, and Bedrock ones through Floodgate's "." prefix
const GROUP_RE = /^[A-Za-z0-9_.+-]{1,48}$/;
// The server's LuckPerms groups as the mod sends them: [{ id, name?, weight?, color?, prefix? }], re-checked.
function cleanCatalog(list) {
  if (!Array.isArray(list)) return null;
  const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]|§[0-9a-fk-orx]/gi, '').trim().slice(0, max) : '');
  return list.slice(0, 64).filter((g) => g && typeof g.id === 'string' && GROUP_RE.test(g.id)).map((g) => ({
    id: g.id.toLowerCase(),
    ...(text(g.name, 32) && { name: text(g.name, 32) }),
    ...(Number.isInteger(g.weight) && Math.abs(g.weight) < 1e6 && { weight: g.weight }),
    ...(typeof g.color === 'string' && /^#[0-9a-f]{6}$/i.test(g.color) && { color: g.color.toLowerCase() }),
    ...(text(g.prefix, 24) && { prefix: text(g.prefix, 24) }),
  }));
}
// Someone who left one of a network's servers this recently and is now on another moved there (a resource pack can take a
// while to load on the way).
const MOVE_SECONDS = 60;
// A report older than this isn't trusted (the mod sends one at least every 20 seconds while running).
export const ONLINE_FRESH_SECONDS = 75;

// Who came to this backend from another of the network's, and who has just left this one. lists: every backend's row from
// before this list. Someone moved if another backend still has them on its list (theirs can come after this one) or said
// within MOVE_SECONDS that they'd left. It's the same answer when the mod sends a list again. Nothing on a single server.
//   -> { moved: [uuids], gone: { uuid: when, unix seconds } or null }
function movedHere(lists, backend, ids, now) {
  const parsed = (s, none) => { try { return JSON.parse(s) ?? none; } catch { return none; } };
  const others = lists.filter((r) => r.backend !== backend);
  if (!others.length) return { moved: [], gone: null };
  const fresh = (r) => now - r.ts <= ONLINE_FRESH_SECONDS;
  const recent = (r) => Object.entries(parsed(r.gone, {})).filter(([, ts]) => now - ts <= MOVE_SECONDS);
  const elsewhere = new Set();
  for (const r of others) {
    if (fresh(r) && !r.stopping) for (const p of parsed(r.players, [])) elsewhere.add(p.uuid);
    for (const [uuid] of recent(r)) elsewhere.add(uuid);
  }
  const own = lists.find((r) => r.backend === backend);
  const gone = own ? Object.fromEntries(recent(own)) : {};
  if (own && fresh(own)) for (const p of parsed(own.players, [])) gone[p.uuid] = now;
  for (const uuid of ids) delete gone[uuid];
  return { moved: [...ids].filter((uuid) => elsewhere.has(uuid)), gone: Object.keys(gone).length ? gone : null };
}

export async function ingestOnline(request, env) {
  // the mod's key for this server was checked before the request got here (src/core/tenant.js)
  const denied = ingestDenied(env);
  if (denied) return denied;

  const raw = await request.text();
  // (up to 500 players, each with their stats since mod 2.19.0)
  if (raw.length > 256 * 1024) return json({ error: 'too large' }, 413);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  if (!body || !Array.isArray(body.players) || body.players.length > MAX_PLAYERS) {
    return json({ error: `expected { players: [{ uuid, name }], stopping? }, at most ${MAX_PLAYERS}` }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  // AFK (mod 2.17.0, src/stats/afk.js): the mod says after how long it calls a player AFK, and who is now with how long
  // they've been idle. Each one's moment of stopping is kept as first worked out for as long as they stay AFK, so
  // the minute check gives the stretch the same start every time.
  // (afk_after is kept whether or not the server's admins have AFK time on, so Admin → Server can say what the mod does)
  const afkAfter = Number.isInteger(body.afk_after) && body.afk_after >= AFK_AFTER_MIN && body.afk_after <= AFK_AFTER_MAX
    ? body.afk_after : null;
  const keepAfk = afkAfter != null && afkOn(env);
  const stopped = new Map();
  const backend = env.BACKEND || '';
  const lists = (await env.DB.prepare('SELECT backend, ts, players, stopping, gone FROM backend_online').all()).results;
  if (keepAfk) {
    try {
      const before = lists.find((r) => r.backend === backend);
      for (const p of JSON.parse(before?.players || '[]')) if (Number.isFinite(p.afk)) stopped.set(p.uuid, p.afk);
    } catch { /* nothing kept, or unreadable: they start from this list */ }
  }
  const players = [];
  const ids = new Set();
  for (const p of body.players) {
    // anyone malformed means the list can't be trusted to be complete, so the whole report is refused
    if (!p || typeof p.uuid !== 'string' || !UUID_RE.test(p.uuid) || typeof p.name !== 'string' || !NAME_RE.test(p.name)) {
      return json({ error: 'bad player entry' }, 400);
    }
    const uuid = p.uuid.toLowerCase();
    if (ids.has(uuid)) continue;
    ids.add(uuid);
    // their LuckPerms group (mod 2.9.0), when it has one
    const group = typeof p.group === 'string' && GROUP_RE.test(p.group) ? p.group.toLowerCase() : null;
    let afk = null;
    if (keepAfk && p.afk === true) {
      const idle = Number.isFinite(p.idle) ? Math.min(Math.max(0, Math.floor(p.idle)), afkAfter + AFK_SLACK) : afkAfter;
      afk = stopped.get(uuid) ?? now - idle;
    }
    // the address they joined with (mod 2.19.0, src/stats/joins.js)
    const host = cleanHost(p.host);
    players.push({ uuid, name: p.name, ...(group && { group }), ...(afk != null && { afk }), ...(host && { host }), ...(p.vanished === true && { vanished: true }) });
  }
  const stats = Array.isArray(body.stats) ? body.stats : [];
  const vanished = [...players, ...stats].some((p) => p?.vanished === true);
  // (the env was made before the extension was switched on by this list, so what that says counts too)
  const hides = vanished && (!!env.AUTO_EXTENSION?.('essentialsvanish') || hasExtension(env, 'essentialsvanish'));
  if (!hides) for (const p of players) delete p.vanished;
  const stopping = body.stopping === true;
  // (a list sent on the way down says nothing of AFK: what the last one said about afk_after stays)
  const { moved, gone } = movedHere(lists, backend, stopping ? new Set() : ids, now);
  const perf = stopping ? null : cleanPerf(body.perf);
  await env.DB.prepare(
    `INSERT INTO backend_online (backend, ts, players, stopping, afk_after, perf, gone) VALUES (?5, ?1, ?2, ?3, ?4, ?6, ?7)
     ON CONFLICT(backend) DO UPDATE SET ts = excluded.ts, players = excluded.players, stopping = excluded.stopping, perf = excluded.perf, gone = excluded.gone,
       afk_after = CASE WHEN excluded.stopping = 1 THEN afk_after ELSE excluded.afk_after END`
  ).bind(now, JSON.stringify(stopping ? [] : players), stopping ? 1 : 0, afkAfter, backend, perf && JSON.stringify(perf), gone && JSON.stringify(gone)).run();
  // the game's own counts (mod 2.19.0): blocks mined and placed and mobs killed, for whoever's changed (src/stats/gamestats.js);
  // and how the server is running (src/stats/perf.js). Neither is worth refusing the list over.
  if (stats.length) await ingestStats(env.DB, hides ? stats : stats.map((s) => ({ ...s, vanished: false })), now, backend).catch((err) => console.error('stats:', err.message));
  if (!stopping && body.perf) await ingestPerf(env.DB, body.perf, backend, now).catch((err) => console.error('perf:', err.message));
  // the live badges (src/live/presence.js), for this backend's list, when there's something to tell (src/live/tell.js)
  await env.TENANT_SELF.live.list(env, { backend, players: players.map(({ uuid, name, afk, vanished }) => ({ uuid, name, ...(afk != null && { afk }), ...(vanished && { vanished }) })), stopping });
  // LuckPerms groups (mod 2.9.0): players' groups and the server's (src/stats/groups.js), and teams from them on a server whose
  // teams are its LuckPerms groups (src/stats/teamsync.js); the first ones switch the LuckPerms extension on
  if (!stopping && (players.some((p) => p.group) || Array.isArray(body.groups))) {
    const catalog = cleanCatalog(body.groups);
    const { stmts, changed } = await noteGroups(env.DB, players, catalog);
    if (stmts.length) await env.DB.batch(stmts);
    const auto = players.some((p) => p.group) ? env.AUTO_EXTENSION?.('luckperms') : null;
    if (auto) env.EXTENSIONS = auto.extensions; // (the env was made before; this upload already counts)
    if (changed || auto) {
      await syncGroups(env).catch((err) => console.error('groups:', err.message));
      if (env.TEAM_SOURCE === 'groups') await syncTeams(env).catch((err) => console.error('teams from groups:', err.message));
    }
  }
  // link: whether the dashboard holds the mod's web chat connection (mod 1.7.1 reconnects when it doesn't)
  const link = stopping ? null : await env.TENANT_SELF.live.linked(env);
  // moved: players on this list who came from another of the network's servers, who the mod doesn't greet again (mod 2.38.0)
  return json({ ok: true, players: stopping ? 0 : players.length, ...(link == null ? {} : { link }), ...(moved.length && { moved }) });
}

// The mod's latest lists, every backend's that's recent enough to trust, taken together:
//   { players: [{ uuid, name, backend, afk? }], vanished: [the same], stopping, age, backends: [{ id, up, players }] } or null
// (vanished: on, but hidden from the players in game: in none of the counts, and never to be named to anyone but admins)
// (afk: when an AFK player stopped, unix seconds). stopping only when every backend heard from is stopping: the
// network is up while any of it is. A player on two lists (moving between backends) counts once, on the newest.
export async function modOnline(db, nowSeconds) {
  let rows;
  try {
    rows = (await db.prepare('SELECT backend, ts, players, stopping FROM backend_online').all()).results;
  } catch {
    return null; // table not there yet (migration not applied): the ping alone, as before
  }
  const fresh = rows.filter((r) => nowSeconds - r.ts <= ONLINE_FRESH_SECONDS && r.ts <= nowSeconds + 60).sort((a, b) => a.ts - b.ts);
  if (!fresh.length) return null;
  const where = new Map();
  const backends = [];
  for (const r of fresh) {
    let list = [];
    try { list = r.stopping ? [] : JSON.parse(r.players); } catch { continue; }
    for (const p of list) where.set(p.uuid, { ...p, backend: r.backend });
    backends.push({ id: r.backend, up: !r.stopping });
  }
  const players = [...where.values()].filter((p) => !p.vanished);
  const vanished = [...where.values()].filter((p) => p.vanished);
  for (const b of backends) b.players = players.filter((p) => p.backend === b.id).length;
  return { players, vanished, stopping: backends.every((b) => !b.up), age: nowSeconds - fresh[fresh.length - 1].ts, backends };
}
