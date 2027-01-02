// How the server's playerbase is growing and holding on, for the Activity page's newer sections (GET /api/insights):
//
//   days       every day of the last year (or of the season): how many played that day, and how many of them were new
//              (first seen that day). "New and returning players" draws them as bars and the Calendar as a year of squares.
//   week       the last 7 days next to the 7 before: players, new players, sessions, time played, PvP kills, deaths
//              and mob kills (from the game's own counts, src/stats/gamestats.js, mod 2.19.0), for "This week vs last week".
//   day        the same for the last 24 hours next to the 24 before, for that card's Day picker.
//   retention  of the new players in the last 7 and 30 days, how many came back on a later day.
//   cohorts    the players who joined in each of the last six months, and the share of them still playing after each
//              week since they joined (anyone who played on or after that week), for the Retention chart. Each week
//              counts only those who joined at least that long ago: `weeks` is the share, `of` how many it's a share of.
//   regulars   the regulars: how many there are, how many went quiet lately, and the ones who stopped, newest first.
//              A regular played on REGULAR_DAYS or more of the 30 days up to their last time on; they've stopped once
//              that was GONE_DAYS or more ago.
//
// Days are the viewer's (?tz=, the zone the page shows times in; the server's own otherwise). Everything is read from
// sessions and the players table, with other accounts merged into the player they belong to (src/stats/aliases.js) and
// hidden players left out (src/stats/hidden.js). With ?backend=, one backend of a network (src/stats/backends.js): the same
// from time on it (stints), where a player is new the first time they're on it. It reads every session of the year, so it's kept for a few minutes
// (src/core/cache.js).

import { cached } from '../core/cache.js';
import { selectIn } from '../core/sql.js';
import { cleanTz, json } from '../core/util.js';
import { shownParam, sqlBackend } from './backends.js';
import { POLL_SECONDS } from './poll.js';
import { backendSpan } from './seasons.js';

const DAY = 86400;
const YEAR_DAYS = 371; // 53 weeks, so the Calendar's first column is whole
const REGULAR_DAYS = 8;
const GONE_DAYS = 14;
const COHORT_MONTHS = 6;
const COHORT_WEEKS = 12;
const COHORT_MIN = 10; // the fewest players a week may rest on while the rest of its month hasn't got that far

// Local midnights in a time zone: dayStart(ts) is the moment that ts's day began, and dateOf(ts) its YYYY-MM-DD.
// (zone, daysIn, dayIndex and playerKeys are used by Admin → Analytics' Server view too: src/admin/serveranalytics.js)
export function zone(tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const parts = (ts) => {
    const p = {};
    for (const { type, value } of f.formatToParts(ts * 1000)) p[type] = value;
    return p;
  };
  return {
    dayStart: (ts) => { const p = parts(ts); return ts - ((+p.hour % 24) * 3600 + +p.minute * 60 + +p.second); },
    dateOf: (ts) => { const p = parts(ts); return `${p.year}-${p.month}-${p.day}`; },
  };
}

// Every local day that overlaps [from, to): [{ date, start }], in order. (A day starting at d ends before d + 26 hours
// and the next one ends after it, whatever the clocks do in between.)
export function daysIn(z, from, to) {
  const out = [];
  for (let d = z.dayStart(from); d < to; d = z.dayStart(d + 26 * 3600)) out.push({ date: z.dateOf(d), start: d });
  return out;
}

// The index of the day ts falls in (days in order, as daysIn gives them), or -1 before the first.
export function dayIndex(days, ts) {
  let lo = 0, hi = days.length - 1, at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (days[mid].start <= ts) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return at;
}

// Players, with other accounts merged in: uuid -> key (the main name, lower-cased), and per key { name, uuid,
// first_seen }. Hidden players aren't there at all.
export async function playerKeys(db) {
  const [players, aliases, hidden] = await Promise.all([
    db.prepare('SELECT uuid, name, first_seen FROM players').all(),
    db.prepare('SELECT alias, name FROM player_aliases').all(),
    db.prepare('SELECT name FROM hidden_players').all(),
  ]);
  const mainOf = new Map(aliases.results.map((a) => [a.alias.toLowerCase(), a.name]));
  const hide = new Set(hidden.results.map((h) => h.name.toLowerCase()));
  const keyOf = new Map();
  const info = new Map();
  for (const p of players.results) {
    if (hide.has(p.name.toLowerCase())) continue;
    const main = mainOf.get(p.name.toLowerCase()) || p.name;
    const key = main.toLowerCase();
    keyOf.set(p.uuid, key);
    const have = info.get(key);
    const own = p.name.toLowerCase() === key;
    if (!have) info.set(key, { name: main, uuid: p.uuid, first_seen: p.first_seen, own, seen: p.first_seen });
    else {
      have.first_seen = Math.min(have.first_seen, p.first_seen);
      // the main account's uuid to link to; among its own rows, the newest
      if (own && (!have.own || p.first_seen >= have.seen)) { have.uuid = p.uuid; have.name = p.name; have.own = true; have.seen = p.first_seen; }
    }
  }
  return { keyOf, info };
}

// Every session that ended at `from` or later and began before `to`, the last to end first: each(uuid, start_ts, end_ts, host).
// They're read a piece at a time, so a server with years of them never has them all in memory at once, and by the end_ts index:
// asked for in the order they began, SQLite sorts them first, and every row sorted is billed as another row read.
// Given a backend, its stints instead (with no host).
const PIECE = 5000;
export async function eachSession(db, from, to, each, backend = null) {
  const source = backend == null ? ['host', 'sessions', ''] : ['NULL AS host', 'stints', `backend = ${sqlBackend(backend)} AND `];
  for (let at = [Number.MAX_SAFE_INTEGER, 0]; at;) {
    const rows = await db.prepare(
      `SELECT uuid, start_ts, end_ts, ${source[0]}, id FROM ${source[1]} WHERE ${source[2]}end_ts >= ? AND +start_ts < ? AND (end_ts, id) < (?, ?)
       ORDER BY end_ts DESC, id DESC LIMIT ${PIECE}`
    ).bind(from, to, ...at).raw();
    for (const [uuid, s, e, host] of rows) each(uuid, s, e, host);
    at = rows.length === PIECE ? [rows.at(-1)[2], rows.at(-1)[4]] : null;
  }
}

// When each of these players was last on, of the sessions `where` allows (its bound values in `args`): key -> end_ts. Only their own
// sessions are read, by the uuid index; without the + SQLite may go by time and read everyone's.
export async function lastEnds(db, keyOf, keys, where, args) {
  const out = new Map();
  if (!keys.size) return out;
  const uuids = [...keyOf].filter(([, k]) => keys.has(k)).map(([uuid]) => uuid);
  for (const r of await selectIn(db, uuids, (marks) => `SELECT uuid, MAX(+end_ts) AS ts FROM sessions WHERE ${where} AND uuid IN (${marks}) GROUP BY uuid`, args)) {
    const k = keyOf.get(r.uuid);
    out.set(k, Math.max(r.ts, out.get(k) ?? 0));
  }
  return out;
}

// The PvP kills, deaths and mob kills in [a, b) (deaths counted as the Combat page counts them, src/stats/combat.js), or one
// backend's.
async function fights(db, a, b, backend = null) {
  const row = await db.prepare(
    `SELECT COUNT(*) AS deaths, SUM(killer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM hidden_players hp WHERE hp.name = d.killer)) AS kills
     FROM deaths d WHERE ts_ms >= ? AND ts_ms < ? AND uncounted = 0 AND (cause IS NOT 'border' OR killer IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM hidden_players hp WHERE hp.name = d.victim)${backend != null ? ` AND d.backend = ${sqlBackend(backend)}` : ''}`
  ).bind(a * 1000, b * 1000).first();
  let mob = null;
  try {
    const m = await db.prepare(
      backend != null ? `SELECT SUM(mob_kills) AS n, COUNT(*) AS rows FROM backend_mob_hours WHERE mob_kills > 0 AND backend = ${sqlBackend(backend)} AND hour_ts >= ?1 AND hour_ts < ?2`
        : `SELECT SUM(n) AS n, COUNT(*) AS rows FROM (SELECT mob_kills AS n FROM stat_hours WHERE hour_ts >= ?1 AND hour_ts < ?2
         UNION ALL SELECT n FROM import_mob_kills WHERE hour_ts >= ?1 AND hour_ts < ?2)`
    ).bind(a, b).first();
    mob = m?.rows ? m.n : null;
  } catch { /* not there yet */ }
  return { kills: row?.kills ?? 0, deaths: row?.deaths ?? 0, mob_kills: mob };
}

export async function compute(db, { tz, lo, hi, now, backend = null }) {
  const z = zone(tz);
  const end = Math.min(now, hi);
  const from = Math.max(lo, z.dayStart(end) - (YEAR_DAYS - 1) * DAY);
  const days = daysIn(z, from, end);
  if (!days.length) return null;
  let { keyOf, info } = await playerKeys(db);

  // One pass over every session that touches the year, the last to end first: who played each day, and for the regulars, when each
  // player was last on (their first session here) and their time in the 30 days up to then.
  const seen = days.map(() => new Set());
  const dayOf = new Map(); // key -> Set of day indexes they played on (for regulars)
  const lastOf = new Map(); // key -> last moment on (before the season's end)
  const lateSecs = new Map();
  const firstOf = new Map(); // key -> when their first time on began
  const lately = []; // the last two weeks' sessions, for the weeks and days next to each other: [key, start, end]
  await eachSession(db, days[0].start - POLL_SECONDS, end, (uuid, s, e0) => {
    const k = keyOf.get(uuid);
    if (!k) return;
    const e = Math.min(end, e0 + POLL_SECONDS);
    if (e0 + POLL_SECONDS > end - 14 * DAY) lately.push([k, s, e0 + POLL_SECONDS]);
    if (!lastOf.has(k)) lastOf.set(k, e);
    firstOf.set(k, Math.min(s, firstOf.get(k) ?? s));
    const late = lastOf.get(k) - 30 * DAY;
    if (e > late) lateSecs.set(k, (lateSecs.get(k) || 0) + e - Math.max(s, late));
    for (let i = Math.max(0, dayIndex(days, s)); i < days.length && days[i].start < e; i++) {
      seen[i].add(k);
      if (!dayOf.has(k)) dayOf.set(k, new Set());
      dayOf.get(k).add(i);
    }
  }, backend);
  // one backend: its players only, each new when they were first on it. Someone the network knew before the time read may have
  // been on it before then too, so theirs is looked up.
  if (backend != null) {
    const uuids = [...keyOf].filter(([, k]) => firstOf.has(k) && info.get(k).first_seen < days[0].start).map(([uuid]) => uuid);
    for (const r of await selectIn(db, uuids, (marks) => `SELECT uuid, MIN(start_ts) AS ts FROM stints WHERE +backend = ${sqlBackend(backend)} AND uuid IN (${marks}) GROUP BY uuid`, [])) {
      const k = keyOf.get(r.uuid);
      firstOf.set(k, Math.min(r.ts, firstOf.get(k)));
    }
    info = new Map([...firstOf].map(([k, ts]) => [k, { ...info.get(k), first_seen: ts }]));
  }
  const out = days.map((d, i) => {
    let fresh = 0;
    const next = days[i + 1]?.start ?? end;
    for (const k of seen[i]) {
      const f = info.get(k)?.first_seen;
      if (f >= d.start && f < next) fresh++;
    }
    return { date: d.date, start: d.start, players: seen[i].size, new: fresh };
  });

  // the last 7 days next to the 7 before. Only this season's part of them counts: in a season's first two weeks the
  // days before it belong to the last one, and a stretch wholly before the season has nothing in it.
  const weekOf = async (from7, b) => {
    const a = Math.max(from7, lo);
    if (a >= b) return { players: 0, new: 0, sessions: 0, secs: 0, kills: 0, deaths: 0, mob_kills: null };
    const who = new Set();
    let secs = 0, count = 0, fresh = 0;
    for (const [k, s, e] of lately) {
      if (e <= a || s >= b) continue;
      who.add(k);
      secs += Math.min(e, b) - Math.max(s, a);
      if (s >= a) count++;
    }
    for (const p of info.values()) if (p.first_seen >= a && p.first_seen < b) fresh++;
    return { players: who.size, new: fresh, sessions: count, secs, ...(await fights(db, a, b, backend)) };
  };
  const week = { now: await weekOf(end - 7 * DAY, end), before: await weekOf(end - 14 * DAY, end - 7 * DAY) };
  const day = { now: await weekOf(end - DAY, end), before: await weekOf(end - 2 * DAY, end - DAY) };

  // new players who came back on a later day (ones who joined today can't have yet, so they're left out)
  const today = days.length - 1;
  const cameBack = (span) => {
    let n = 0, back = 0;
    for (const [k, p] of info) {
      if (p.first_seen < lo || p.first_seen < end - span * DAY || p.first_seen >= days[today].start || p.first_seen >= end) continue;
      n++;
      const first = dayIndex(days, p.first_seen);
      if ([...(dayOf.get(k) || [])].some((i) => i > first)) back++;
    }
    return { n, back };
  };
  const retention = { d7: cameBack(7), d30: cameBack(30) };

  // the cohorts: joiners of each of the last six months, and the share still playing k weeks after they joined
  // (of those who joined at least k weeks ago: later joiners haven't had the chance yet. So a month that's still filling
  // up has a line at once, though one that can move as more of its players get that far. It ends where fewer than
  // COHORT_MIN have, unless that's the whole month: a small server's months are drawn however few joined.)
  const cohorts = [];
  const month = (ts) => z.dateOf(ts).slice(0, 7);
  const byMonth = new Map();
  for (const [k, p] of info) {
    if (p.first_seen < lo || p.first_seen >= end) continue;
    const m = month(p.first_seen);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push([p.first_seen, k]);
  }
  const shown = [...byMonth.keys()].sort().slice(-COHORT_MONTHS);
  // (whoever hasn't been on in the year read: their last time was before it, if they've a session at all)
  const older = await lastEnds(db, keyOf, new Set(shown.flatMap((m) => byMonth.get(m).map(([, k]) => k)).filter((k) => !lastOf.has(k))), '+start_ts < ?', [end]);
  for (const m of shown) {
    const list = byMonth.get(m).map(([f, k]) => [f, lastOf.get(k) ?? (older.has(k) ? Math.min(end, older.get(k) + POLL_SECONDS) : f)]);
    const weeks = [], of = [];
    for (let w = 1; w <= COHORT_WEEKS; w++) {
      const there = list.filter(([f]) => f + w * 7 * DAY <= end);
      if (!there.length || (there.length < COHORT_MIN && there.length < list.length)) break;
      weeks.push(Math.round((1000 * there.filter(([f, l]) => l >= f + w * 7 * DAY).length) / there.length) / 10);
      of.push(there.length);
    }
    cohorts.push({ month: m, n: list.length, weeks, of });
  }

  // regulars: on REGULAR_DAYS or more of the 30 days up to their last time on
  const regular = (k) => {
    const last = lastOf.get(k);
    const set = dayOf.get(k);
    if (!last || !set) return false;
    const lastDay = dayIndex(days, last - 1);
    let n = 0;
    for (const i of set) if (i <= lastDay && i > lastDay - 30) n++;
    return n >= REGULAR_DAYS;
  };
  let regularNow = 0, quiet = 0;
  const stopped = [];
  for (const k of dayOf.keys()) {
    if (!regular(k)) continue;
    const last = lastOf.get(k);
    if (end - last < GONE_DAYS * DAY) { regularNow++; continue; }
    if (end - last < (GONE_DAYS + 30) * DAY) quiet++;
    const p = info.get(k);
    stopped.push({ name: p.name, uuid: p.uuid, last_seen: last, first_seen: p.first_seen, secs: lateSecs.get(k) || 0 });
  }
  stopped.sort((a, b) => b.last_seen - a.last_seen);
  return {
    tz, days: out, week, day, retention, cohorts,
    regulars: { now: regularNow, quiet, list: stopped.slice(0, 30), min_days: REGULAR_DAYS, gone_days: GONE_DAYS },
  };
}

// What each of the Activity page's sections that can be admin-only (src/pages/layout.js ADMIN_ONLY) draws from this,
// and what it's left as for those who may not see it: New and returning players' side has the retention figures (its
// bars are the days, which the Calendar draws too); Retention the cohorts; Regulars who stopped the regulars.
const ADMIN_PARTS = { growth: ['retention', null], retention: ['cohorts', []], regulars: ['regulars', null] };

// GET /api/insights[?tz=Zone][&backend=name] for the season asked for (src/stats/seasons.js). adminOnly: the ids of the sections only
// the server's admins see, when the viewer isn't one (their parts are left out); null for an admin.
export async function insights(env, url, season, adminOnly = null) {
  const tz = cleanTz(url.searchParams.get('tz')) || cleanTz(env.TZ_NAME) || 'UTC';
  const now = Math.floor(Date.now() / 1000);
  const backend = await shownParam(env.DB, url);
  const [lo, hi] = backend != null ? backendSpan(season, backend) : [season.lo, season.hi];
  // (kept five minutes, per zone and season, and backend)
  const key = `insights3:${season.n ?? 'all'}:${tz}${backend != null ? `:b:${backend}` : ''}`;
  const data = { ...((await cached(env.DB, key, 300, () => compute(env.DB, { tz, lo, hi, now, backend })))
    ?? { tz, days: [], week: null, day: null, retention: null, cohorts: [], regulars: null }) };
  for (const id of adminOnly || []) if (ADMIN_PARTS[id]) data[ADMIN_PARTS[id][0]] = ADMIN_PARTS[id][1];
  return json(data);
}
