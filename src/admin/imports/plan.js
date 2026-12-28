// Importing history from Plan (Player Analytics), for Admin → Import data. The admin's browser reads Plan's database
// file itself (public/js/dashboard/admin-data.js, with sql.js): the file never comes here, only the rows taken out of it, in
// chunks, and they're held apart in the import_stage_* tables (src/core/schema.js) where nothing on the dashboard
// can see them. The preview and the import both work from those rows with the same code, run(), so what the preview
// promises is what the import does.
//
// mcstats always wins. It was tracking the server wherever its own minute checks (snapshots with no source) are, two
// checks up to TRACK_GAP apart counting as one stretch and a lone check as its minute. Plan's data is kept only outside
// those stretches, cut exactly at their edges: a Plan session from 2:10 to 4:00 with mcstats starting at 3:00 comes in
// as 2:10 to 3:00. Something with an exact time (a player kill, a sample of who was online) is kept or dropped by that
// time. What Plan only counted per session (deaths, mob kills, AFK time) is cut in proportion to the part kept, rounded.
//
// Where it goes (every row with source = 'plan', so removing the import takes out exactly what it added):
//   Plan's players         players (new ones with Plan's name and first join; a known player's first_seen moves back
//                          to Plan's if that's earlier, and import_players keeps what it was, to put it back)
//   sessions               stints on the backend each was on, and network-wide sessions made from them (a player's
//                          stints close together are one session, as the minute check makes them). end_ts is a
//                          session's last minute, as mcstats keeps it: the session counts until end_ts + 60.
//   kills                  deaths, killer and victim and exact time, with the item from Plan's weapon
//   deaths per session     deaths with cause 'unknown', no killer, time_unknown = 1 and the stretch they happened in
//                          (span_from/span_to, ms). ts_ms is that stretch's middle, so the death counts on its day.
//                          A session's PvP deaths are already Plan's kills, so they're taken off its count first.
//   mob kills per session  import_mob_kills, counted at the hour in the middle of their stretch
//   samples of online      snapshots and snapshot_backends (the network's count from the proxy's samples, or each
//                          backend's added up), hourly rebuilt from them; TPS and the rest into perf, for its 90 days
//   nicknames              import_nicknames
// IP addresses, countries, ping and anything else personal Plan keeps is never read (the browser doesn't send it).
//
// Routes (this server's owners and admins; src/core/api.js checks before calling):
//   GET  /api/admin/import                    { network, backends, plan: the import there is or null, staged }
//   POST /api/admin/import/plan/stage         { step: 'begin', info } then { step: 'rows', kind, rows } in chunks
//   POST /api/admin/import/plan/preview       what an import would do, from the staged rows
//   POST /api/admin/import/plan/commit        does it (replacing an earlier Plan import), and forgets the staged rows
//   POST /api/admin/import/plan/cancel        forgets the staged rows
//   POST /api/admin/import/plan/remove        takes out everything the Plan import added

import { json, UUID_RE } from '../../core/util.js';
import { listBackends } from '../../stats/backends.js';
import { cleanHost } from '../../stats/joins.js';
import { clearCache } from '../../core/cache.js';
import { REBUILD_HOUR_SQL } from '../../stats/poll.js';
import { PERF_KEEP_DAYS } from '../../stats/perf.js';
import { stageTables } from '../../core/schema.js';

export const SOURCE = 'plan';
const TRACK_GAP = 180; // seconds: mcstats's checks this close together are one stretch of tracking (src/stats/gapfill.js GAP_MIN)
const MERGE_GAP = 120_000; // ms: a player's stints this close together are one session (moving between backends)
const STAGE_TTL = 86400; // staged rows are forgotten after a day
const MAX_CHUNK = 5000;
// The most rows one upload may stage. Ten million (two million sessions, seven and a half million samples) took about
// 20 s to preview and 2 minutes to import in a local test; wrangler.jsonc gives a request 5 minutes of CPU.
const MAX_STAGED = 10_000_000;
const PAGE = 5000;
const BULK_SESSIONS = 50_000; // staged sessions from which an import's writes take the indexes off first (run())
const EARLIEST = Date.UTC(2009, 4, 1); // before Minecraft, so nothing real
const NAME_RE = /^[A-Za-z0-9_.*-]{1,32}$/;
const ITEM_RE = /^[a-z0-9_.\/-]{1,64}$/;

// ---------- when mcstats was tracking ----------

// mcstats's own stretches of tracking, oldest first: [[from_ms, to_ms], …], from one ordered pass over its checks.
export function tracking(sql) {
  const out = [];
  let start = null, last = null;
  for (const [ts] of sql.exec('SELECT ts FROM snapshots WHERE source IS NULL ORDER BY ts').raw()) {
    if (last != null && ts - last <= TRACK_GAP) { last = ts; continue; }
    if (start != null) out.push([start * 1000, (last + 60) * 1000]);
    start = last = ts;
  }
  if (start != null) out.push([start * 1000, (last + 60) * 1000]);
  return out;
}

// The first stretch that ends after t (binary search), or tracked.length.
function firstEndingAfter(tracked, t) {
  let lo = 0, hi = tracked.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tracked[mid][1] <= t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// Whether mcstats was tracking at time t (ms).
export function isTracked(tracked, t) {
  const i = firstEndingAfter(tracked, t);
  return i < tracked.length && tracked[i][0] <= t;
}

// [from, to) (ms) with mcstats's stretches taken out: the parts of it to keep, [[from, to], …].
export function cutSpan(from, to, tracked) {
  const out = [];
  let at = from;
  for (let i = firstEndingAfter(tracked, from); i < tracked.length && tracked[i][0] < to; i++) {
    const [a, b] = tracked[i];
    if (a > at) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < to) out.push([at, to]);
  return out;
}

// The same for many spans: [[from, to], …] -> for each, its kept parts.
export const cutSpans = (spans, tracked) => spans.map(([a, b]) => cutSpan(a, b, tracked));

// ---------- staging ----------

const int = (v, lo, hi) => (Number.isSafeInteger(v) && v >= lo && v <= hi ? v : null);
const real = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const uuid = (v) => (typeof v === 'string' && UUID_RE.test(v) ? v.toLowerCase() : null);
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) || null : null);

// Each kind of row as the browser sends it (arrays, in this order), checked; null for a row that isn't usable.
function rowChecker(backends, network, now) {
  const time = (v) => int(v, EARLIEST, now + 86_400_000);
  const backend = (v) => (typeof v === 'string' && (network ? backends.has(v) : v === '') ? v : null);
  return {
    users([u, name, registered]) {
      const id = uuid(u), n = typeof name === 'string' && NAME_RE.test(name) ? name : null, at = time(registered);
      return id && n && at != null ? [id, n, at] : null;
    },
    sessions([u, b, proxy, start, end, deaths, mobs, afk, host]) {
      const id = uuid(u), s = time(start), e = time(end);
      const bk = proxy ? (network ? '' : null) : backend(b);
      if (!id || bk == null || s == null || e == null || e < s || e - s > 31 * 86_400_000) return null;
      return [id, bk, proxy && network ? 1 : 0, s, e, int(deaths, 0, 100_000) ?? 0, int(mobs, 0, 1_000_000) ?? 0,
        Math.min(int(afk, 0, 31 * 86_400_000) ?? 0, e - s), cleanHost(host)];
    },
    kills([k, v, b, ts, weapon, cause]) {
      const killer = uuid(k), victim = uuid(v), at = time(ts), bk = backend(b);
      if (!killer || !victim || killer === victim || at == null || bk == null) return null;
      return [killer, victim, bk, at, text(weapon, 60), text(cause, 40)];
    },
    tps([b, proxy, ts, online, tps, mspt, ram, entities, chunks]) {
      const at = time(ts), n = int(online, 0, 100_000);
      const bk = proxy ? (network ? '' : null) : backend(b);
      if (at == null || n == null || bk == null) return null;
      return [bk, proxy && network ? 1 : 0, at, n, real(tps, 0, 1000), real(mspt, 0, 600_000),
        int(ram, 0, 1 << 24), int(entities, 0, 1e8), int(chunks, 0, 1e8)];
    },
    nicks([u, nick, used]) {
      const id = uuid(u), n = text(nick, 64);
      return id && n ? [id, n, time(used)] : null;
    },
  };
}

const STAGE_SQL = {
  users: 'INSERT OR REPLACE INTO import_stage_users (uuid, name, registered) VALUES (?, ?, ?)',
  sessions: `INSERT INTO import_stage_sessions (uuid, backend, proxy, start_ms, end_ms, deaths, mob_kills, afk_ms, host)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  kills: 'INSERT INTO import_stage_kills (killer_uuid, victim_uuid, backend, ts_ms, weapon, cause) VALUES (?, ?, ?, ?, ?, ?)',
  tps: `INSERT INTO import_stage_tps (backend, proxy, ts_ms, online, tps, mspt, ram, entities, chunks)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  nicks: 'INSERT OR IGNORE INTO import_stage_nicks (uuid, nickname, last_used) VALUES (?, ?, ?)',
};
const STAGE_TABLES = ['import_stage_users', 'import_stage_sessions', 'import_stage_kills', 'import_stage_tps', 'import_stage_nicks'];

function stageInfo(sql) {
  const rows = sql.exec('SELECT key, value FROM import_stage_info').toArray();
  const o = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  if (!o.started) return null;
  try { return { started: Number(o.started), info: JSON.parse(o.info || '{}'), skipped: JSON.parse(o.skipped || '{}'), rows: Number(o.rows || 0) }; } catch { return null; }
}
const putInfo = (sql, key, value) => sql.exec('INSERT OR REPLACE INTO import_stage_info (key, value) VALUES (?, ?)', key, String(value));

export function clearStage(sql) {
  stageTables(sql);
  sql.exec('DELETE FROM import_stage_info');
  for (const t of STAGE_TABLES) sql.exec(`DELETE FROM ${t}`);
}

// Staged rows nobody imported or cancelled within a day are forgotten (also from the hourly clean-up).
export function expireStage(sql, now = Date.now()) {
  try {
    const s = stageInfo(sql);
    if (s && now - s.started > STAGE_TTL * 1000) clearStage(sql);
  } catch { /* no tables yet */ }
}

// What the page says about Plan's servers, cleaned: [{ name, uuid, proxy, backend }] (backend: where its rows go, or null).
function cleanServers(list, backends, network) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 64).map((s) => ({
    name: text(s?.name, 64) || '', uuid: text(s?.uuid, 64) || '', proxy: !!s?.proxy,
    backend: s?.backend == null ? null : network ? (backends.has(s.backend) ? s.backend : null) : (s.backend === '' ? '' : null),
  }));
}

async function stage(env, body, who) {
  const sql = env.STORAGE.sql;
  stageTables(sql);
  const { network, ids } = await backendsOf(env);
  if (body?.step === 'begin') {
    const i = body.info || {};
    const info = {
      file: text(i.file, 200), plan_version: text(i.plan_version, 40), layout: text(i.layout, 20),
      servers: cleanServers(i.servers, ids, network), by: who.email,
    };
    env.STORAGE.transactionSync(() => {
      clearStage(sql);
      putInfo(sql, 'started', Date.now());
      putInfo(sql, 'info', JSON.stringify(info));
      putInfo(sql, 'skipped', '{}');
      putInfo(sql, 'rows', 0);
    });
    return json({ ok: true });
  }
  if (body?.step !== 'rows') return json({ error: 'Unknown step.' }, 400);
  const s = stageInfo(sql);
  if (!s) return json({ error: 'nothing_staged', message: 'The upload was forgotten (after a day, or another admin started one). Choose the file again.' }, 409);
  const kind = body.kind;
  if (!STAGE_SQL[kind]) return json({ error: 'Unknown kind of rows.' }, 400);
  if (!Array.isArray(body.rows) || body.rows.length > MAX_CHUNK) return json({ error: `Send at most ${MAX_CHUNK} rows at a time.` }, 400);
  if (s.rows + body.rows.length > MAX_STAGED) return json({ error: 'too_big', message: 'This Plan database is bigger than mcstats can import at once.' }, 413);
  const check = rowChecker(ids, network, Date.now())[kind];
  let kept = 0, bad = 0;
  env.STORAGE.transactionSync(() => {
    for (const r of body.rows) {
      const row = Array.isArray(r) ? check(r) : null;
      if (!row) { bad++; continue; }
      sql.exec(STAGE_SQL[kind], ...row);
      kept++;
    }
    s.skipped[kind] = (s.skipped[kind] || 0) + bad;
    putInfo(sql, 'skipped', JSON.stringify(s.skipped));
    putInfo(sql, 'rows', s.rows + kept);
  });
  return json({ ok: true, kept, skipped: bad });
}

async function backendsOf(env) {
  const list = (await listBackends(env.DB)).filter((b) => !b.hidden);
  const network = list.length > 1;
  return { network, list, ids: new Set(network ? list.map((b) => b.id) : ['']) };
}

// ---------- the import itself ----------

const DAMAGE_CAUSES = [
  [/^(ENTITY_ATTACK|ENTITY_SWEEP_ATTACK|PLAYER_ATTACK|MOB_ATTACK|STING|THORNS_?MELEE)$/, 'melee'],
  [/PROJECTILE|ARROW|TRIDENT|THROWN/, 'shot'],
  [/EXPLOSION|FIREWORK/, 'explosion'],
  [/^LAVA$/, 'lava'],
  [/FIRE|HOT_FLOOR|CAMPFIRE|MELTING/, 'fire'],
  // before the falls: an anvil or a stalactite landing on someone isn't one (the same groups as src/stats/combat.js)
  [/^FALLING_|CRAMMING/, 'crush'],
  [/FALL|FLY_INTO_WALL/, 'fall'],
  [/DROWN|DRYOUT/, 'drown'],
  [/VOID|OUT_OF_WORLD/, 'void'],
  [/MAGIC|POISON|DRAGON_BREATH/, 'magic'],
  [/WITHER/, 'wither'],
  [/LIGHTNING/, 'lightning'],
  [/THORNS|CONTACT|CACTUS/, 'thorns'],
  [/SUFFOCATION/, 'suffocation'],
  [/STARVATION/, 'starve'],
  [/FREEZE/, 'freeze'],
  [/SONIC_BOOM/, 'sonic'],
];
// Plan's death_cause (a damage cause's name, from newer Plan versions) as one of mcstats's causes; 'unknown' without one.
export function causeOf(v) {
  if (!v) return 'unknown';
  const s = String(v).toUpperCase().replace(/[\s-]+/g, '_').replace(/^MINECRAFT:/, '');
  if (s === 'UNKNOWN') return 'unknown';
  return DAMAGE_CAUSES.find(([re]) => re.test(s))?.[1] || 'other';
}

// Plan's weapon (a material's name, "DIAMOND_SWORD", or an item id) -> an item id, or null.
export function itemOf(v) {
  if (!v) return null;
  const s = String(v).trim().toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_');
  return ITEM_RE.test(s) ? s : null;
}

// Colour codes out of a nickname (§a, &a, and Plan's HTML-escaped ones).
const plainNick = (s) => s.replace(/[§&][0-9a-fk-orx]/gi, '').replace(/<[^>]*>/g, '').trim().slice(0, 48);

// Takes off the indexes of these tables (not those a PRIMARY KEY or UNIQUE makes, which have no SQL) and returns the
// statements that make them again, exactly as they were.
function dropIndexes(sql, tables) {
  const list = sql.exec(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL
    AND tbl_name IN (${tables.map(() => '?').join(', ')})`, ...tables).toArray();
  for (const i of list) sql.exec(`DROP INDEX "${i.name}"`);
  return list.map((i) => i.sql);
}

// Works out (and with write, does) an import from the staged rows. Returns what it adds and what it leaves out.
// Runs inside one transaction when writing.
//
// A big Plan file is millions of rows (a year of one server's samples alone is half a million), and all of this runs
// in one request inside the server's Durable Object, with its CPU time and 128 MB of memory. So every table is read
// once, a page at a time, in an order an index gives, and nothing grows with the number of rows held in memory:
// players' names come from the database with each page rather than from a map of everyone, and who has something kept
// is one byte per Plan player (by the row's rowid in import_stage_users).
function run(sql, { write, now = Date.now(), network }) {
  const s = stageInfo(sql);
  const tracked = tracking(sql);
  const tracking_from = tracked.length ? tracked[0][0] : null;
  const out = {
    from: null, to: null,
    players: 0, players_known: 0, players_new: 0,
    sessions: 0, playtime_secs: 0, kills: 0, deaths: 0, mob_kills: 0, samples: 0,
    skipped: { sessions_dropped: 0, sessions_shortened: 0, secs_cut: 0, kills_dropped: 0, samples_dropped: 0, deaths_cut: 0, mob_kills_cut: 0 },
    bad_rows: s?.skipped ?? {},
    tracking_from,
  };
  const span = (a, b) => {
    if (out.from == null || a < out.from) out.from = a;
    if (out.to == null || b > out.to) out.to = b;
  };

  // who's who: a player's name is mcstats's if it knows them, else Plan's (NAME_SQL, for a uuid column); a player Plan
  // doesn't name and mcstats doesn't know has none, and their rows are left out
  const NAME_SQL = (col) => `COALESCE((SELECT name FROM players WHERE uuid = ${col} AND source IS NULL),
                                      (SELECT name FROM import_stage_users WHERE uuid = ${col}))`;
  const USER_SQL = (col) => `(SELECT rowid FROM import_stage_users WHERE uuid = ${col})`;
  // Plan's players with something kept (by rowid, which the players' pass at the end reads in order)
  const used = new Uint8Array((sql.exec('SELECT MAX(rowid) AS m FROM import_stage_users').one().m ?? 0) + 1);
  const use = (rowid) => { if (rowid != null) used[rowid] = 1; };

  let nextId = -1;
  if (write) {
    nextId = Math.min(-1, (sql.exec('SELECT MIN(id) AS m FROM deaths').one().m ?? 0) - 1);
  }
  const hours = new Set();

  // sessions, cut at mcstats's stretches; a network's from its backends' (or, if Plan has none, its proxy's)
  const proxyOnly = network && !sql.exec('SELECT 1 FROM import_stage_sessions WHERE proxy = 0 LIMIT 1').toArray().length;
  const wantProxy = proxyOnly ? 1 : 0;
  const haveKills = sql.exec('SELECT 1 FROM import_stage_kills LIMIT 1').toArray().length > 0;
  const pvpDeaths = (u, b, a, z) => (haveKills
    ? sql.exec('SELECT COUNT(*) AS n FROM import_stage_kills WHERE victim_uuid = ? AND ts_ms >= ? AND ts_ms <= ? AND (? = 1 OR backend = ?)', u, a, z, wantProxy, b).one().n
    : 0);
  let open = null; // the session being made: { uuid, from, to, host, afk }
  const flush = () => {
    if (!open) return;
    out.sessions++;
    out.playtime_secs += Math.round((open.to - open.from) / 1000);
    if (write) {
      const startTs = Math.floor(open.from / 1000);
      sql.exec('INSERT INTO sessions (uuid, start_ts, end_ts, host, afk_secs, source) VALUES (?, ?, ?, ?, ?, ?)',
        open.uuid, startTs, Math.max(startTs, Math.round(open.to / 1000) - 60), open.host, Math.round(open.afk / 1000) || null, SOURCE);
    }
    open = null;
  };
  // A big import's sessions are written with the indexes of the tables they go into taken off, and made again after in
  // one sorted pass (in this transaction, so a failure puts them back as they were). They're read a player at a time,
  // so every index on time would otherwise be written at random places: a million sessions took most of a minute that way.
  // Nothing in this pass reads those tables.
  const remake = write && sql.exec('SELECT COUNT(*) AS n FROM import_stage_sessions').one().n >= BULK_SESSIONS
    ? dropIndexes(sql, ['sessions', 'stints', 'deaths', 'import_mob_kills']) : [];
  let after = ['', -1, -1];
  for (;;) {
    const page = sql.exec(
      `SELECT id, uuid, backend, start_ms, end_ms, deaths, mob_kills, afk_ms, host, ${NAME_SQL('s.uuid')} AS name, ${USER_SQL('s.uuid')} AS user
       FROM import_stage_sessions s
       WHERE proxy = ? AND (uuid, start_ms, id) > (?, ?, ?) ORDER BY uuid, start_ms, id LIMIT ${PAGE}`, wantProxy, ...after
    ).toArray();
    if (!page.length) break;
    for (const r of page) {
      if (r.name == null) { out.skipped.sessions_dropped++; continue; } // (a player Plan's file doesn't name)
      const full = r.end_ms - r.start_ms;
      const parts = cutSpan(r.start_ms, r.end_ms, tracked);
      const kept = parts.reduce((n, [a, b]) => n + (b - a), 0);
      if (!parts.length) out.skipped.sessions_dropped++;
      else if (kept < full) out.skipped.sessions_shortened++;
      out.skipped.secs_cut += Math.round((full - kept) / 1000);
      const unknownDeaths = Math.max(0, r.deaths - pvpDeaths(r.uuid, r.backend, r.start_ms, r.end_ms));
      for (const [a, b] of parts) {
        const frac = full > 0 ? (b - a) / full : 1;
        span(a, b);
        use(r.user);
        if (!wantProxy && write) {
          const st = Math.floor(a / 1000);
          sql.exec('INSERT INTO stints (uuid, backend, start_ts, end_ts, source) VALUES (?, ?, ?, ?, ?)',
            r.uuid, r.backend, st, Math.max(st, Math.round(b / 1000) - 60), SOURCE);
        }
        if (open && (open.uuid !== r.uuid || a > open.to + MERGE_GAP)) flush();
        if (!open) open = { uuid: r.uuid, from: a, to: b, host: r.host, afk: 0 };
        open.to = Math.max(open.to, b);
        open.host ??= r.host;
        open.afk += r.afk_ms * frac;
        const mid = Math.floor((a + b) / 2);
        const nDeaths = Math.round(unknownDeaths * frac);
        const nMobs = Math.round(r.mob_kills * frac);
        out.deaths += nDeaths;
        out.mob_kills += nMobs;
        if (write) {
          for (let k = 0; k < nDeaths; k++) {
            sql.exec(`INSERT INTO deaths (id, ts_ms, victim, victim_uuid, cause, backend, time_unknown, span_from, span_to, source)
                      VALUES (?, ?, ?, ?, 'unknown', ?, 1, ?, ?, ?)`, nextId--, mid, r.name, r.uuid, r.backend, a, b, SOURCE);
          }
          if (nMobs) {
            sql.exec('INSERT INTO import_mob_kills (uuid, backend, hour_ts, n, span_from, span_to, source) VALUES (?, ?, ?, ?, ?, ?, ?)',
              r.uuid, r.backend, Math.floor(mid / 3_600_000) * 3600, nMobs, a, b, SOURCE);
          }
        }
      }
      out.skipped.deaths_cut += unknownDeaths - parts.reduce((n, [a, b]) => n + Math.round(unknownDeaths * (full > 0 ? (b - a) / full : 1)), 0);
      out.skipped.mob_kills_cut += r.mob_kills - parts.reduce((n, [a, b]) => n + Math.round(r.mob_kills * (full > 0 ? (b - a) / full : 1)), 0);
    }
    const last = page[page.length - 1];
    after = [last.uuid, last.start_ms, last.id];
  }
  flush();
  for (const q of remake) sql.exec(q);

  // player kills, kept or dropped by their own time (and dropped where mcstats has the same death, give or take 10 s)
  let afterId = 0;
  for (;;) {
    const page = sql.exec(`SELECT id, killer_uuid, victim_uuid, backend, ts_ms, weapon, cause,
        ${NAME_SQL('k.killer_uuid')} AS killer, ${USER_SQL('k.killer_uuid')} AS killer_user,
        ${NAME_SQL('k.victim_uuid')} AS victim, ${USER_SQL('k.victim_uuid')} AS victim_user
      FROM import_stage_kills k WHERE id > ? ORDER BY id LIMIT ${PAGE}`, afterId).toArray();
    if (!page.length) break;
    for (const k of page) {
      const { killer, victim } = k;
      const dup = !isTracked(tracked, k.ts_ms) && sql.exec(
        'SELECT 1 FROM deaths WHERE source IS NULL AND victim_uuid = ? AND ts_ms BETWEEN ? AND ? LIMIT 1', k.victim_uuid, k.ts_ms - 10_000, k.ts_ms + 10_000
      ).toArray().length;
      if (isTracked(tracked, k.ts_ms) || dup || !killer || !victim) { out.skipped.kills_dropped++; continue; }
      out.kills++;
      span(k.ts_ms, k.ts_ms);
      use(k.killer_user);
      use(k.victim_user);
      if (write) {
        const item = itemOf(k.weapon);
        sql.exec(`INSERT INTO deaths (id, ts_ms, victim, victim_uuid, killer, killer_uuid, cause, weapon, weapon_item, backend, source)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        nextId--, k.ts_ms, victim, k.victim_uuid, killer, k.killer_uuid, causeOf(k.cause), item ? null : k.weapon, item, k.backend, SOURCE);
      }
    }
    afterId = page[page.length - 1].id;
  }
  out.deaths += out.kills;

  // who was online: each minute Plan sampled that mcstats didn't check. The network's count is its proxy's samples,
  // or its backends' added up (each backend's highest in the minute); a single server's, its own. One pass over the
  // samples in time order (the (proxy, ts_ms) index), a minute's added up as it ends: a GROUP BY with a LIMIT here
  // would group every sample left for each page, which took a minute for two years of one server.
  const proxySamples = network && sql.exec('SELECT 1 FROM import_stage_tps WHERE proxy = 1 LIMIT 1').toArray().length > 0;
  let minute = null;
  const inMinute = new Map(); // backend -> its highest count in this minute
  const endMinute = () => {
    if (minute == null) return;
    let n = 0;
    for (const v of inMinute.values()) n += v;
    inMinute.clear();
    const m = minute;
    if (isTracked(tracked, m * 1000) || isTracked(tracked, m * 1000 + 59_999)) { out.skipped.samples_dropped++; return; }
    out.samples++;
    span(m * 1000, m * 1000 + 60_000);
    if (write) {
      sql.exec('INSERT OR IGNORE INTO snapshots (ts, up, online, max, listed, afk, source) VALUES (?, 1, ?, NULL, ?, 0, ?)', m, n, n, SOURCE);
      hours.add(m - (m % 3600));
    }
  };
  let afterSample = [-1, -1];
  for (;;) {
    const page = sql.exec(`SELECT id, backend, ts_ms, online FROM import_stage_tps WHERE proxy = ? AND (ts_ms, id) > (?, ?)
      ORDER BY ts_ms, id LIMIT ${PAGE}`, proxySamples ? 1 : 0, ...afterSample).raw().toArray();
    if (!page.length) break;
    for (const [, backend, ts, online] of page) {
      const m = Math.floor(ts / 60000) * 60;
      if (m !== minute) { endMinute(); minute = m; }
      inMinute.set(backend, Math.max(inMinute.get(backend) ?? 0, online));
    }
    const last = page[page.length - 1];
    afterSample = [last[2], last[0]];
  }
  endMinute();
  // and each backend's own count and how it ran (performance only for the days Admin → Performance keeps)
  if (write) {
    const perfFrom = Math.floor(now / 1000) - PERF_KEEP_DAYS * 86400;
    let afterRow = 0;
    for (;;) {
      const page = sql.exec(`SELECT id, backend, proxy, ts_ms, online, tps, mspt, ram, entities, chunks FROM import_stage_tps WHERE id > ? ORDER BY id LIMIT ${PAGE}`, afterRow).toArray();
      if (!page.length) break;
      for (const r of page) {
        const m = Math.floor(r.ts_ms / 60000) * 60;
        if (r.proxy || isTracked(tracked, m * 1000) || isTracked(tracked, m * 1000 + 59_999)) continue;
        if (network) sql.exec('INSERT OR IGNORE INTO snapshot_backends (ts, backend, online, source) VALUES (?, ?, ?, ?)', m, r.backend, r.online, SOURCE);
        if (m >= perfFrom && (r.tps != null || r.mspt != null)) {
          sql.exec('INSERT OR IGNORE INTO perf (backend, ts, tps, mspt, ram, ram_max, entities, chunks, source) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)',
            r.backend, m, r.tps, r.mspt, r.ram, r.entities, r.chunks, SOURCE);
        }
      }
      afterRow = page[page.length - 1].id;
    }
  }

  // the players: everyone with something kept, or who Plan saw join a chosen server. A known player is one mcstats
  // has itself (source IS NULL: players this import adds have source 'plan', so the pass never meets its own)
  let afterUser = 0;
  for (;;) {
    const page = sql.exec(`SELECT u.rowid AS r, u.uuid, u.name, u.registered, p.first_seen AS had, p.uuid IS NOT NULL AS known
      FROM import_stage_users u LEFT JOIN players p ON p.uuid = u.uuid AND p.source IS NULL
      WHERE u.rowid > ? ORDER BY u.rowid LIMIT ${PAGE}`, afterUser).toArray();
    if (!page.length) break;
    for (const u of page) {
      if (!used[u.r] && isTracked(tracked, u.registered)) continue;
      out.players++;
      if (u.known) {
        out.players_known++;
        const at = Math.floor(u.registered / 1000);
        if (write && at < u.had) {
          sql.exec('INSERT OR IGNORE INTO import_players (uuid, source, added, first_seen) VALUES (?, ?, 0, ?)', u.uuid, SOURCE, u.had);
          sql.exec('UPDATE players SET first_seen = ? WHERE uuid = ?', at, u.uuid);
        }
      } else {
        out.players_new++;
        if (write) {
          sql.exec('INSERT INTO players (uuid, name, first_seen, source) VALUES (?, ?, ?, ?)', u.uuid, u.name, Math.floor(u.registered / 1000), SOURCE);
          sql.exec('INSERT OR IGNORE INTO import_players (uuid, source, added, first_seen) VALUES (?, ?, 1, NULL)', u.uuid, SOURCE);
        }
      }
    }
    afterUser = page[page.length - 1].r;
  }

  if (write) {
    let afterNick = 0;
    for (;;) {
      const page = sql.exec(`SELECT n.rowid AS r, n.uuid, n.nickname, n.last_used, ${NAME_SQL('n.uuid')} AS name
        FROM import_stage_nicks n WHERE n.rowid > ? ORDER BY n.rowid LIMIT ${PAGE}`, afterNick).toArray();
      if (!page.length) break;
      for (const n of page) {
        const nick = plainNick(n.nickname);
        if (!nick || n.name == null || nick.toLowerCase() === n.name.toLowerCase()) continue;
        sql.exec('INSERT OR IGNORE INTO import_nicknames (uuid, nickname, last_used, source) VALUES (?, ?, ?, ?)', n.uuid, nick,
          n.last_used == null ? null : Math.floor(n.last_used / 1000), SOURCE);
      }
      afterNick = page[page.length - 1].r;
    }
    for (const h of hours) sql.exec(REBUILD_HOUR_SQL, h);
  }
  return out;
}

// Takes out everything a Plan import added and puts back what it changed. Returns the hours whose figures changed.
function removeImport(sql) {
  const hours = sql.exec(`SELECT DISTINCT ts - (ts % 3600) AS h FROM snapshots WHERE source = '${SOURCE}'`).toArray().map((r) => r.h);
  for (const t of ['deaths', 'sessions', 'stints', 'snapshots', 'snapshot_backends', 'perf', 'import_mob_kills', 'import_nicknames']) {
    sql.exec(`DELETE FROM ${t} WHERE source = ?`, SOURCE);
  }
  // (each as one statement over every player it touched, so a big import's players are never all held in memory)
  // a player Plan brought in, unless mcstats has seen them since (src/stats/poll.js takes the mark off): then their first
  // session with mcstats is when it first saw them
  const added = `SELECT uuid FROM import_players WHERE source = '${SOURCE}' AND added = 1`;
  sql.exec(`DELETE FROM players WHERE source = ? AND uuid IN (${added})`, SOURCE);
  sql.exec(`UPDATE players SET first_seen = COALESCE((SELECT MIN(start_ts) FROM sessions s WHERE s.uuid = players.uuid), first_seen)
            WHERE uuid IN (${added})`);
  // a player mcstats knew, whose first join Plan moved back: back to what it was
  sql.exec(`UPDATE players SET first_seen = MAX(first_seen, (SELECT i.first_seen FROM import_players i
              WHERE i.uuid = players.uuid AND i.source = ?1 AND i.added = 0))
            WHERE uuid IN (SELECT uuid FROM import_players WHERE source = ?1 AND added = 0)`, SOURCE);
  sql.exec('DELETE FROM import_players WHERE source = ?', SOURCE);
  for (const h of hours) {
    sql.exec(REBUILD_HOUR_SQL, h);
    sql.exec('DELETE FROM hourly WHERE hour_ts = ?1 AND NOT EXISTS (SELECT 1 FROM snapshots WHERE ts >= ?1 AND ts < ?1 + 3600)', h);
  }
  sql.exec('DELETE FROM imports WHERE source = ?', SOURCE);
  return hours.length;
}

// The import there is, as the page shows it: { at, file, plan_version, from, to, added: {…} }, or null.
export function currentImport(sql) {
  try {
    const r = sql.exec('SELECT at, info FROM imports WHERE source = ?', SOURCE).toArray()[0];
    return r ? { at: r.at, ...JSON.parse(r.info) } : null;
  } catch { return null; }
}

// ---------- routes ----------

// Anything that goes wrong comes back as a sentence the page can show, not a bare 500: the transactions roll back, so
// nothing was changed. (Running out of CPU time can't be caught here; wrangler.jsonc's limits.cpu_ms is set so a big
// file has room.)
export async function handleImport(request, env, url, who) {
  try {
    return await importRoute(request, env, url, who);
  } catch (err) {
    console.error('import:', url.pathname, err?.stack || err);
    return json({ error: 'failed', message: 'Something went wrong working through this file, and nothing was changed. Try again, and if it happens again tell us at the link at the bottom of the page.' }, 500);
  }
}

async function importRoute(request, env, url, who) {
  const sql = env.STORAGE.sql;
  stageTables(sql);
  expireStage(sql);
  if (url.pathname === '/api/admin/import') {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    const { network, list } = await backendsOf(env);
    const s = stageInfo(sql);
    const known = sql.exec('SELECT COUNT(*) AS n FROM players WHERE source IS NULL').one().n;
    const first = sql.exec('SELECT MIN(ts) AS ts FROM snapshots WHERE source IS NULL').one().ts;
    return json({
      network, backends: network ? list.map(({ id, name }) => ({ id, name })) : [],
      plan: currentImport(sql), staged: s ? { started: s.started, file: s.info.file, rows: s.rows } : null,
      players: known, tracking_from: first,
    });
  }
  const m = /^\/api\/admin\/import\/plan\/(stage|preview|commit|cancel|remove)$/.exec(url.pathname);
  if (!m) return json({ error: 'not found' }, 404);
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const step = m[1];
  if (step === 'stage') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'That wasn’t readable. Try again.' }, 400); }
    return stage(env, body, who);
  }
  if (step === 'cancel') { clearStage(sql); return json({ ok: true }); }
  if (step === 'remove') {
    if (!currentImport(sql)) return json({ error: 'nothing_imported', message: 'There’s no imported Plan data to remove.' }, 409);
    env.STORAGE.transactionSync(() => removeImport(sql));
    await clearCache(env.DB);
    return json({ ok: true });
  }
  const s = stageInfo(sql);
  if (!s || !s.rows) return json({ error: 'nothing_staged', message: 'There’s nothing to import yet. Choose your Plan file again.' }, 409);
  const { network } = await backendsOf(env);
  if (step === 'preview') {
    const out = run(sql, { write: false, network });
    return json({ ok: true, preview: out, file: s.info.file, replaces: currentImport(sql) });
  }
  // commit: replace any earlier Plan import, then add this one, in one go
  let out;
  env.STORAGE.transactionSync(() => {
    removeImport(sql);
    out = run(sql, { write: true, network });
    const info = { file: s.info.file, plan_version: s.info.plan_version, servers: s.info.servers, from: out.from, to: out.to, added: out };
    sql.exec('INSERT OR REPLACE INTO imports (source, at, by, info) VALUES (?, ?, ?, ?)', SOURCE, Date.now(), who.email, JSON.stringify(info));
    clearStage(sql);
  });
  await clearCache(env.DB);
  return json({ ok: true, added: out, plan: currentImport(sql) });
}
