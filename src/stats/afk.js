// AFK time: when players were on the server but away from their keyboard, so the page can tell active time from
// AFK time and show who's AFK now.
//
// The server mod (2.17.0) works out who's AFK (mod AfkTracker: no mouse, key, hotbar, inventory, chat or command
// input for afk_after seconds, five minutes unless the server's config says otherwise) and says so in its list of
// who's online: { players: [{ uuid, name, afk: true, idle: <seconds since their last input> }], afk_after }.
// src/stats/online.js keeps, for each AFK player, the moment they stopped ("afk": unix seconds, in backend_online), and
// keeps that same moment for as long as the mod goes on saying they're AFK. The once-a-minute check (src/stats/poll.js)
// turns it into rows of the `afk` table (afkSteps below), shaped like sessions: start_ts and end_ts are checks.
//
// AFK time counts from when the player stopped, not from when they were noticed five minutes later: the stretch
// starts at the first check after their last input, and the checks already recorded since then are counted again
// with them as AFK. So the numbers agree wherever they're read: a player's active time is their sessions less
// their AFK stretches, and a check's active players are its players less the ones a stretch covers.
//
// A server's admins can turn all of this off (the AFK setting, '0'; Admin → Server): nothing is recorded while it's
// off, and everything here answers as if no one was ever AFK. What was recorded before comes back when it's turned
// on again. A server whose mod doesn't report it (an older mod, or afk_detection=false in its config) has no AFK
// time, and the page shows none of this (status.afk.on).
import { canonName, canonUuid, marks } from './aliases.js';
import { notHidden } from './hidden.js';

// Whether this server keeps and shows AFK time at all.
export const afkOn = (env) => env.AFK !== '0';

// The most a stretch is counted back from when the mod first said it, past its own afk_after: the first list a
// player is AFK in normally comes within seconds of their becoming it.
export const AFK_SLACK = 300;
export const AFK_AFTER_MIN = 60, AFK_AFTER_MAX = 3600;

// What the page needs to know to show AFK at all: { on, after, last }. It's on when the server's mod reports AFK now or
// ever did (so a season recorded with it still shows it after the mod's setting is turned off).
// `after` is the mod's own setting as its last list had it (seconds), null from a mod that doesn't report AFK.
// `last`: whether AFK players are at the end of Online now (the AFK_LAST setting, on unless switched off).
export async function afkState(env) {
  const [row, any] = await env.DB.batch([
    // (on a network, the backend heard from last: src/stats/backends.js)
    env.DB.prepare('SELECT afk_after FROM backend_online WHERE afk_after IS NOT NULL ORDER BY ts DESC LIMIT 1'),
    env.DB.prepare('SELECT 1 AS x FROM afk LIMIT 1'),
  ]);
  const after = row.results[0]?.afk_after ?? null;
  return { on: afkOn(env) && (after != null || any.results.length > 0), after, last: env.AFK_LAST !== '0' };
}

// The check's part in it. away: Map uuid -> the moment they stopped (unix seconds), for the players this check
// counts who are AFK; sessionStart(uuid): the check their session began at; known: Set of "uuid:start_ts" for the
// stretches already recorded and still going. Returns { count: how many of them are AFK at this check, stmts: what
// to write (after the check's own row, in the same batch), hours: the hours whose figures must be worked out again }.
export function afkSteps(db, ts, step, away, sessionStart, known) {
  const stmts = [];
  const hours = new Set();
  let count = 0;
  for (const [uuid, since] of away) {
    // the first check after they stopped, and never before their session began
    const start = Math.max(Math.ceil(since / step) * step, sessionStart(uuid));
    if (!(start <= ts)) continue;
    count++;
    stmts.push(db.prepare(
      'INSERT INTO afk (uuid, start_ts, end_ts) VALUES (?1, ?2, ?3) ON CONFLICT(uuid, start_ts) DO UPDATE SET end_ts = excluded.end_ts'
    ).bind(uuid, start, ts));
    if (known.has(`${uuid}:${start}`) || start >= ts) continue;
    // newly AFK, since before this check: the checks in between counted them as active
    stmts.push(db.prepare('UPDATE snapshots SET afk = afk + 1 WHERE ts >= ?1 AND ts < ?2 AND afk < online').bind(start, ts));
    for (let h = start - (start % 3600); h <= ts; h += 3600) hours.add(h);
  }
  return { count, stmts, hours };
}

// Seconds each player was AFK in [from, to): Map lowercased name -> seconds, under their main account, with hidden
// players left out (as the leaderboard's own sessions are). also: one more SQL condition on the stretches (a), for one
// piece of a range (src/core/api.js boardPiece).
export async function afkTotals(db, from, to, step, also = '') {
  const { results } = await db.prepare(
    `SELECT lower(${canonName('p.name')}) AS k, SUM(MIN(a.end_ts + ?3, ?2) - MAX(a.start_ts, ?1)) AS secs
     FROM afk a JOIN players p ON p.uuid = a.uuid
     WHERE a.end_ts > ?1 - ?3 AND a.start_ts < ?2 AND ${notHidden('p.name')}${also}
     GROUP BY k`
  ).bind(from, to, step).all();
  return new Map(results.map((r) => [r.k, Math.max(0, r.secs)]));
}

// Everyone's AFK stretches overlapping [from, to), as /api/sessions gives sessions: [uuid, name, start_ts, end_ts],
// cut to the season (lo, hi).
export async function afkRows(db, from, to, step, lo, hi) {
  return db.prepare(
    `SELECT ${canonUuid('p.name', 'p.uuid')}, ${canonName('p.name')}, MAX(a.start_ts, ?4), MIN(a.end_ts, ?5 - ?3) FROM afk a JOIN players p ON p.uuid = a.uuid
     WHERE a.end_ts > ?1 - ?3 AND a.start_ts < ?2 AND a.end_ts >= ?4 AND a.start_ts < ?5 AND ${notHidden('p.name')} ORDER BY a.start_ts`
  ).bind(from, to, step, lo, hi).raw();
}

// One player's (all of their accounts'), cut to the season: [[start_ts, end_ts]].
export async function afkFor(db, uuids, step, lo, hi) {
  if (!uuids.length) return [];
  return db.prepare(
    `SELECT MAX(start_ts, ?1), MIN(end_ts, ?2 - ?3) FROM afk
     WHERE uuid IN (${marks(uuids)}) AND end_ts > ?1 - ?3 AND start_ts < ?2 ORDER BY start_ts`
  ).bind(lo, hi, step, ...uuids).raw();
}

// Who's AFK at the check at `ts`: Map uuid (their main account's) -> when the stretch began.
export async function afkAt(db, ts) {
  const { results } = await db.prepare(
    `SELECT ${canonUuid('p.name', 'p.uuid')} AS uuid, a.start_ts FROM afk a JOIN players p ON p.uuid = a.uuid WHERE a.end_ts = ? AND ${notHidden('p.name')}`
  ).bind(ts).all();
  return new Map(results.map((r) => [r.uuid, r.start_ts]));
}

// SQL condition: the death row `d` happened while its victim was AFK (the Combat page's log marks those).
export const diedAfk = (d) => `EXISTS (SELECT 1 FROM afk a WHERE a.uuid = lower(${d}.victim_uuid) AND a.start_ts <= ${d}.ts_ms / 1000 AND a.end_ts + 60 > ${d}.ts_ms / 1000)`;
