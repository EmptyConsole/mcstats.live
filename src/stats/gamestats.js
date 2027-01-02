// The game's own counts for each player, from its statistics (mod 2.19.0): blocks mined (every block's "Mined"
// added up), blocks placed (every block item's "Used") and mobs killed. The mod reads them for everyone online about
// once a minute and sends the ones that changed, every few minutes, with its list of who's online (src/stats/online.js;
// a player who just left is sent once more with their last numbers).
//
// Two tables: player_stats, each player's latest totals (what the player page's "total" shows: the game counts from
// the world's start, so this goes back further than mcstats does), and stat_hours, how much each player's totals
// grew in each hour. The first numbers we get for a player only set where they start from, so the years before
// aren't counted as one busy hour. A total that goes down (a new world, a reset of the stats files) starts the
// player over from the new numbers the same way.
//
// Someone who was vanished for any of the time since their last numbers (mod 2.33.0: "vanished" on their entry) starts over
// too: their total moves on, and what they did isn't counted in any hour.
//
// On a network (src/stats/backends.js) every Minecraft server has totals of its own, so what a player's grew by is worked out
// against their last ones from that same server (backend_stats): against another's, going back and forth would count the
// difference between the two as play each time. What was done on each is also kept by the hour (backend_mob_hours: the mobs
// killed, and from v41 the blocks mined and placed). A player's total on the network is what they have on each server added up,
// unless its servers share the statistics, which would count them once for every server (sharedStats).
//
// Read for a player's tiles (today and total, src/core/api.js) and for the Combat page's mob kills each day.

import { canonName, canonUuid, marks } from './aliases.js';
import { sqlBackend } from './backends.js';
import { notHidden } from './hidden.js';
import { cached } from '../core/cache.js';
import { UUID_RE } from '../core/util.js';

const KEYS = ['mined', 'placed', 'mob_kills'];
const MAX_PLAYERS = 500;
// more than any player could do between two reports; a bigger jump is a bad number, not play
const MAX_STEP = 5_000_000;
const PER_QUERY = 90; // bound values per statement stay under the database's 100

// The mod's stats as sent: [{ uuid, mined, placed, mob_kills, vanished? }], re-checked -> the same
export function cleanStats(list) {
  if (!Array.isArray(list)) return [];
  const out = new Map();
  for (const s of list.slice(0, MAX_PLAYERS)) {
    if (!s || typeof s.uuid !== 'string' || !UUID_RE.test(s.uuid)) continue;
    if (!KEYS.every((k) => Number.isSafeInteger(s[k]) && s[k] >= 0 && s[k] < 2 ** 31)) continue;
    out.set(s.uuid.toLowerCase(), { uuid: s.uuid.toLowerCase(), mined: s.mined, placed: s.placed, mob_kills: s.mob_kills, ...(s.vanished === true && { vanished: true }) });
  }
  return [...out.values()];
}

// How much a player's totals (r) grew, for each of KEYS; null where they only start from here. last: their last totals from
// anywhere; own: on a network, their last from the server these came from. Some networks share the game's statistics
// between their servers, so what was already counted on another one isn't counted again: the smaller growth is the real one.
function growth(r, last, own, network) {
  const from = network ? own : last;
  if (!from) return null;
  const shared = network && last && KEYS.every((k) => r[k] >= last[k]);
  return KEYS.map((k) => Math.min(r[k] - from[k], shared ? r[k] - last[k] : Infinity));
}

// Records a report's stats at time `now` (unix seconds), from one server of a network or the only one ('' or its name): what
// each player's totals grew by goes to that hour.
export async function ingestStats(db, list, now, backend = '') {
  const rows = cleanStats(list);
  if (!rows.length) return 0;
  const network = !!(await db.prepare('SELECT 1 FROM backends WHERE id != ? LIMIT 1').bind(backend).first());
  const have = new Map();
  const own = new Map();
  for (let i = 0; i < rows.length; i += PER_QUERY) {
    const part = rows.slice(i, i + PER_QUERY).map((r) => r.uuid);
    const { results } = await db.prepare(`SELECT uuid, mined, placed, mob_kills FROM player_stats WHERE uuid IN (${marks(part)})`).bind(...part).all();
    for (const r of results) have.set(r.uuid, r);
    if (!network) continue;
    const here = await db.prepare(`SELECT uuid, mined, placed, mob_kills FROM backend_stats WHERE backend = ? AND uuid IN (${marks(part)})`).bind(backend, ...part).all();
    for (const r of here.results) own.set(r.uuid, r);
  }
  const hour = Math.floor(now / 3600) * 3600;
  const stmts = [];
  for (const r of rows) {
    const same = (old) => !!old && KEYS.every((k) => r[k] === old[k]);
    if (same(have.get(r.uuid)) && (!network || same(own.get(r.uuid)))) continue;
    const step = growth(r, have.get(r.uuid), own.get(r.uuid), network);
    // (a total that went down, or jumped impossibly far, is a new starting point rather than play)
    const counted = step && !r.vanished && step.every((d) => d >= 0 && d <= MAX_STEP);
    stmts.push(db.prepare(
      `INSERT INTO player_stats (uuid, mined, placed, mob_kills, ts) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET mined = excluded.mined, placed = excluded.placed, mob_kills = excluded.mob_kills, ts = excluded.ts`
    ).bind(r.uuid, r.mined, r.placed, r.mob_kills, now));
    if (network) {
      stmts.push(db.prepare(
        `INSERT INTO backend_stats (backend, uuid, mined, placed, mob_kills) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(backend, uuid) DO UPDATE SET mined = excluded.mined, placed = excluded.placed, mob_kills = excluded.mob_kills`
      ).bind(backend, r.uuid, r.mined, r.placed, r.mob_kills));
      if (counted && step.some((d) => d > 0)) {
        stmts.push(db.prepare(
          `INSERT INTO backend_mob_hours (backend, hour_ts, uuid, mined, placed, mob_kills) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(backend, hour_ts, uuid) DO UPDATE SET mined = mined + excluded.mined, placed = placed + excluded.placed,
             mob_kills = mob_kills + excluded.mob_kills`
        ).bind(backend, hour, r.uuid, ...step));
      }
    }
    if (counted && step.some((d) => d > 0)) {
      stmts.push(db.prepare(
        `INSERT INTO stat_hours (hour_ts, uuid, mined, placed, mob_kills) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(hour_ts, uuid) DO UPDATE SET mined = mined + excluded.mined, placed = placed + excluded.placed,
           mob_kills = mob_kills + excluded.mob_kills`
      ).bind(hour, r.uuid, ...step));
    }
  }
  if (stmts.length) await db.batch(stmts);
  return stmts.length;
}

// Whether a network's servers share the game's statistics (some copy players' files between them), so a player's numbers on one are
// the same count as on another. Then their latest is never below what they had anywhere; on servers with counts of their own it is
// for anyone who goes from where they've done more to where they've done less. One in ten of those seen on several is enough to
// tell (a stray report can come late), and until then nothing is added up.
const sharedStats = (db) => cached(db, 'stats-shared', 600, async () => {
  const r = await db.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(below), 0) AS below FROM (
       SELECT MAX(b.mined > p.mined OR b.placed > p.placed OR b.mob_kills > p.mob_kills) AS below
       FROM backend_stats b JOIN player_stats p ON p.uuid = b.uuid GROUP BY b.uuid HAVING COUNT(*) > 1)`
  ).first();
  return !r.below || r.below * 10 < r.n;
});

// Each account's all-time blocks, as SQL for a FROM: (uuid, mined, placed). backend: one server of a network's; shown: the
// network's servers that aren't hidden ([] on a single server), whose numbers are the network's.
async function blocksFrom(db, backend, shown) {
  if (!shown.length) return 'SELECT uuid, mined, placed FROM player_stats';
  if (backend != null) return `SELECT uuid, mined, placed FROM backend_stats WHERE backend = ${sqlBackend(backend)}`;
  const all = (await sharedStats(db)) ? 'MAX' : 'SUM';
  return `SELECT uuid, ${all}(mined) AS mined, ${all}(placed) AS placed FROM backend_stats WHERE backend IN (${shown.map((b) => sqlBackend(b.id)).join(', ')}) GROUP BY uuid`;
}

// A player's blocks (all of their accounts, src/stats/aliases.js): { mined, placed, mined_today, placed_today, since }, or
// null before the mod has sent any. today: the unix time the viewer's day began (their counts since that hour). On a network,
// backend and shown as above.
export async function playerBlocks(db, uuids, today, { backend = null, shown = [] } = {}) {
  if (!uuids.length) return null;
  const mine = `uuid IN (${marks(uuids)})`;
  const total = await db.prepare(`SELECT COUNT(*) AS n, SUM(mined) AS mined, SUM(placed) AS placed FROM (${await blocksFrom(db, backend, shown)}) WHERE ${mine}`).bind(...uuids).first();
  // (numbers from before each server's were kept apart, v28)
  if (!total?.n) return shown.length && backend == null ? playerBlocks(db, uuids, today) : null;
  const from = Math.floor((Number(today) || 0) / 3600) * 3600;
  const hours = backend == null || !shown.length ? `stat_hours WHERE ${mine}` : `backend_mob_hours WHERE backend = ${sqlBackend(backend)} AND mined + placed > 0 AND ${mine}`;
  const day = from > 0 ? await db.prepare(`SELECT SUM(mined) AS mined, SUM(placed) AS placed FROM ${hours} AND hour_ts >= ?`).bind(...uuids, from).first() : null;
  // since: when mcstats first heard their numbers (today's count only counts from then)
  const first = await db.prepare(`SELECT MIN(hour_ts) AS ts FROM ${hours}`).bind(...uuids).first();
  return {
    mined: total.mined ?? 0, placed: total.placed ?? 0,
    mined_today: day?.mined ?? 0, placed_today: day?.placed ?? 0,
    since: first?.ts ?? null,
  };
}

// Who has mined the most blocks, all time: { players: [{ name, uuid, mined, placed }] (the first BOARD, an account's others counted
// with it, hidden players left out), servers: [the network's servers someone has mined on] }. backend and shown as above. Kept five
// minutes, by server.
const BOARD = 250;
export const blocksBoard = (db, { backend = null, shown = [] } = {}) => cached(db, `blocks:${backend ?? '*'}`, 300, async () => {
  const main = canonName('p.name');
  const { results } = await db.prepare(
    `SELECT ${main} AS name, ${canonUuid('p.name', 'p.uuid')} AS uuid, SUM(b.mined) AS mined, SUM(b.placed) AS placed
     FROM (${await blocksFrom(db, backend, shown)}) b JOIN players p ON p.uuid = b.uuid
     WHERE ${notHidden(main)} GROUP BY lower(${main}) HAVING SUM(b.mined) > 0 ORDER BY SUM(b.mined) DESC LIMIT ${BOARD}`
  ).all();
  const servers = [];
  for (const { id } of shown) if (await db.prepare('SELECT 1 FROM backend_stats WHERE backend = ? AND mined > 0 LIMIT 1').bind(id).first()) servers.push(id);
  return { players: results, servers };
});

// Everyone's mob kills in each hour of [from, to): [[hour_ts, kills]], hidden players left out. Also when the
// numbers begin (the first hour anything was counted), so a chart can hatch what came before. An import's mob kills
// (src/admin/imports/plan.js), only known per session, count at the hour in the middle of the part of the session kept. backend: only the ones killed on that
// server of a network, which an import's aren't known by. backends: which of a network's
// servers have any at all in the season (its bounds, [lo, hi)).
export async function mobKillHours(db, from, to, backend = null, [lo, hi] = [from, to]) {
  const backends = (await db.prepare(
    'SELECT b.id FROM backends b WHERE EXISTS (SELECT 1 FROM backend_mob_hours m WHERE m.backend = b.id AND m.mob_kills > 0 AND m.hour_ts >= ?1 AND m.hour_ts < ?2)'
  ).bind(Math.floor(lo / 3600) * 3600, hi).all()).results.map((r) => r.id);
  if (backend != null) {
    const b = sqlBackend(backend);
    const rows = await db.prepare(
      `SELECT m.hour_ts, SUM(m.mob_kills) FROM backend_mob_hours m LEFT JOIN players p ON p.uuid = m.uuid
       WHERE m.backend = ${b} AND m.hour_ts >= ?1 AND m.hour_ts < ?2 AND (p.name IS NULL OR ${notHidden('p.name')}) GROUP BY m.hour_ts ORDER BY m.hour_ts`
    ).bind(from, to).raw();
    const first = await db.prepare(`SELECT MIN(hour_ts) AS ts FROM backend_mob_hours WHERE backend = ${b}`).first();
    return { rows, since: first?.ts ?? null, backends };
  }
  const rows = await db.prepare(
    `SELECT hour_ts, SUM(n) FROM (
       SELECT s.hour_ts, s.mob_kills AS n, p.name FROM stat_hours s LEFT JOIN players p ON p.uuid = s.uuid WHERE s.hour_ts >= ?1 AND s.hour_ts < ?2
       UNION ALL
       SELECT m.hour_ts, m.n, p.name FROM import_mob_kills m LEFT JOIN players p ON p.uuid = m.uuid WHERE m.hour_ts >= ?1 AND m.hour_ts < ?2
     ) WHERE name IS NULL OR ${notHidden('name')}
     GROUP BY hour_ts ORDER BY hour_ts`
  ).bind(from, to).raw();
  const first = await db.prepare('SELECT MIN(ts) AS ts FROM (SELECT MIN(hour_ts) AS ts FROM stat_hours UNION ALL SELECT MIN(hour_ts) FROM import_mob_kills)').first();
  return { rows, since: first?.ts ?? null, backends };
}
