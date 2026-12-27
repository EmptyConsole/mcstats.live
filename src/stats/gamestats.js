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
// Read for a player's tiles (today and total, src/core/api.js) and for the Combat page's mob kills each day.

import { marks } from './aliases.js';
import { notHidden } from './hidden.js';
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

// Records a report's stats at time `now` (unix seconds): what each player's totals grew by goes to that hour.
export async function ingestStats(db, list, now) {
  const rows = cleanStats(list);
  if (!rows.length) return 0;
  const have = new Map();
  for (let i = 0; i < rows.length; i += PER_QUERY) {
    const part = rows.slice(i, i + PER_QUERY).map((r) => r.uuid);
    const { results } = await db.prepare(`SELECT uuid, mined, placed, mob_kills FROM player_stats WHERE uuid IN (${marks(part)})`).bind(...part).all();
    for (const r of results) have.set(r.uuid, r);
  }
  const hour = Math.floor(now / 3600) * 3600;
  const stmts = [];
  for (const r of rows) {
    const old = have.get(r.uuid);
    const step = old ? KEYS.map((k) => r[k] - old[k]) : null;
    if (step && step.every((d) => d === 0)) continue;
    // (a total that went down, or jumped impossibly far, is a new starting point rather than play)
    const counted = step && !r.vanished && step.every((d) => d >= 0 && d <= MAX_STEP);
    stmts.push(db.prepare(
      `INSERT INTO player_stats (uuid, mined, placed, mob_kills, ts) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET mined = excluded.mined, placed = excluded.placed, mob_kills = excluded.mob_kills, ts = excluded.ts`
    ).bind(r.uuid, r.mined, r.placed, r.mob_kills, now));
    if (counted) {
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

// A player's blocks (all of their accounts, src/stats/aliases.js): { mined, placed, mined_today, placed_today, since }, or
// null before the mod has sent any. today: the unix time the viewer's day began (their counts since that hour).
export async function playerBlocks(db, uuids, today) {
  if (!uuids.length) return null;
  const total = await db.prepare(
    `SELECT COUNT(*) AS n, SUM(mined) AS mined, SUM(placed) AS placed FROM player_stats WHERE uuid IN (${marks(uuids)})`
  ).bind(...uuids).first();
  if (!total?.n) return null;
  const from = Math.floor((Number(today) || 0) / 3600) * 3600;
  const day = from > 0 ? await db.prepare(
    `SELECT SUM(mined) AS mined, SUM(placed) AS placed FROM stat_hours WHERE uuid IN (${marks(uuids)}) AND hour_ts >= ?`
  ).bind(...uuids, from).first() : null;
  // since: when mcstats first heard their numbers (today's count only counts from then)
  const first = await db.prepare(`SELECT MIN(hour_ts) AS ts FROM stat_hours WHERE uuid IN (${marks(uuids)})`).bind(...uuids).first();
  return {
    mined: total.mined ?? 0, placed: total.placed ?? 0,
    mined_today: day?.mined ?? 0, placed_today: day?.placed ?? 0,
    since: first?.ts ?? null,
  };
}

// Everyone's mob kills in each hour of [from, to): [[hour_ts, kills]], hidden players left out. Also when the
// numbers begin (the first hour anything was counted), so a chart can hatch what came before. An import's mob kills
// (src/admin/imports/plan.js), only known per session, count at the hour in the middle of the part of the session kept.
export async function mobKillHours(db, from, to) {
  const rows = await db.prepare(
    `SELECT hour_ts, SUM(n) FROM (
       SELECT s.hour_ts, s.mob_kills AS n, p.name FROM stat_hours s LEFT JOIN players p ON p.uuid = s.uuid WHERE s.hour_ts >= ?1 AND s.hour_ts < ?2
       UNION ALL
       SELECT m.hour_ts, m.n, p.name FROM import_mob_kills m LEFT JOIN players p ON p.uuid = m.uuid WHERE m.hour_ts >= ?1 AND m.hour_ts < ?2
     ) WHERE name IS NULL OR ${notHidden('name')}
     GROUP BY hour_ts ORDER BY hour_ts`
  ).bind(from, to).raw();
  const first = await db.prepare('SELECT MIN(ts) AS ts FROM (SELECT MIN(hour_ts) AS ts FROM stat_hours UNION ALL SELECT MIN(hour_ts) FROM import_mob_kills)').first();
  return { rows, since: first?.ts ?? null };
}
