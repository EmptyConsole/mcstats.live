// Admin → Analytics, Server view: how the Minecraft server's playerbase is doing over a range of days, for its admins
// (GET /api/admin/analytics/server?days=N&tz=Zone). The Page view beside it is the website's own visits
// (src/admin/analytics.js); this one is about the players in the game:
//
//   days      each day of the range: who played, how many of them were new (first seen that day), the time played,
//             the sessions begun, the most on at once, and how many played in the 7 and 30 days up to it (weekly and
//             monthly active players)
//   totals    the range as a whole (and the same range before it, for ranges up to 90 days, so the tiles can say
//             how it moved)
//   carried   of those who played in the range before, how many played again in this one (how far new players get is a
//             request of its own, as its stages are the admin's to pick: src/admin/funnel.js)
//   cohorts   the players who joined each of the last 12 weeks (months, for a year), and the share of them who played
//             in each week (month) after the one they joined in: the classic retention table
//   lengths   how long the range's sessions were, in a few bands
//   hours     how many were on, on average, at each hour of the day
//   newcomers, flow, people, habits, shares, slots   new players' first week, players gained and lost, who to look out for,
//             how often people play, how much of the time the top players make up, and the best times for an event: src/admin/engagement.js
//   since     when the first session was recorded: whoever was already playing by then counts as new
//
// Read from sessions and the players table the way the Activity page's playerbase sections are (src/stats/insights.js,
// whose helpers this uses): other accounts merged into the player they belong to, hidden players left out, days in the
// viewer's time zone. It reads every session of the range and a little before it, so it's kept for five minutes.

import { cached } from '../core/cache.js';
import { cleanTz, json } from '../core/util.js';
import { POLL_SECONDS } from '../stats/poll.js';
import { dayIndex, daysIn, eachSession, lastEnds, playerKeys, zone } from '../stats/insights.js';
import { isAdmin } from './admin.js';
import { CHANCE, flow, habits, newcomers, people, sessionsOf, shares, slots } from './engagement.js';

const DAY = 86400;
const RANGES = [7, 30, 90, 365];
const COHORTS = 12;
// how many periods after joining the cohort table shows: weeks for the shorter ranges, months for a year
const AFTER = { week: 8, month: 6 };
// session length bands, in seconds: under 5 minutes, 5–15, 15–30, 30–60, 1–2 hours, 2–4 hours, 4 hours or more
const BANDS = [300, 900, 1800, 3600, 7200, 14400];

// The Monday of a YYYY-MM-DD's week, as YYYY-MM-DD.
function mondayOf(date) {
  const t = Date.parse(`${date}T00:00:00Z`);
  const back = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - back * DAY * 1000).toISOString().slice(0, 10);
}

// How many distinct players there were in each window of `width` days ending on each day.
function rolling(seen, width) {
  const count = new Map();
  const out = [];
  for (let i = 0; i < seen.length; i++) {
    for (const k of seen[i]) count.set(k, (count.get(k) || 0) + 1);
    if (i >= width) {
      for (const k of seen[i - width]) {
        const n = count.get(k) - 1;
        if (n) count.set(k, n); else count.delete(k);
      }
    }
    out.push(count.size);
  }
  return out;
}

export async function compute(db, { tz, days: N, now }) {
  const z = zone(tz);
  const end = now;
  const today = z.dayStart(end);
  // (stepping back from midday, so a change of the clocks never lands a day early)
  const back = (n) => z.dayStart(today - n * DAY + 12 * 3600);
  const unit = N >= 365 ? 'month' : 'week';
  // The days read: the range, and before it enough for the 30-day active count, the range before (to compare
  // with, up to 90 days, and the time its new players had to come back) and the cohort table's twelve whole weeks or
  // months, with one more before them to see who was gained and lost.
  const look = unit === 'month' ? 430 : Math.max(2 * N + CHANCE + 1, N + 30, 7 * (COHORTS + 2));
  const all = daysIn(z, back(look - 1), end);
  const R = Math.max(0, all.length - N); // the index of the range's first day
  const rangeStart = all[R].start;
  const last = all.length - 1;
  const { keyOf, info } = await playerKeys(db);

  const seen = all.map(() => new Set());
  const secs = all.map(() => 0);
  const begun = all.map(() => 0);
  const hourSecs = Array(24).fill(0);
  const lengths = Array(BANDS.length + 1).fill(0);
  const spans = [];
  const events = []; // comings and goings, each one number: twice its time, and one more for a coming (as arrays, they'd take most of the memory)
  const kept = []; // [key, uuid, start, end, host], for src/admin/engagement.js
  // (each row read has its own copy of the uuid and address: one of each is kept, not one a session)
  const same = new Map(), one = (v) => (v == null ? v : same.get(v) ?? (same.set(v, v), v));
  await eachSession(db, all[0].start - POLL_SECONDS, end, (uuid, s, e0, host) => {
    const k = keyOf.get(uuid);
    if (!k) return;
    const e = Math.min(end, e0 + POLL_SECONDS);
    if (e <= s) return;
    kept.push([k, one(uuid), s, e, one(host)]);
    const first = dayIndex(all, s);
    if (first >= 0) begun[first]++;
    for (let i = Math.max(0, first); i <= last && all[i].start < e; i++) {
      const dayEnd = all[i + 1]?.start ?? end;
      const a = Math.max(s, all[i].start), b = Math.min(e, dayEnd);
      if (b <= a) continue;
      seen[i].add(k);
      secs[i] += b - a;
      if (i < R) continue;
      // the time in each hour of the day (a 25-hour day's last hour counts as its 24th)
      for (let h = Math.floor((a - all[i].start) / 3600); h < 24; h++) {
        const ha = all[i].start + h * 3600, hb = h === 23 ? dayEnd : ha + 3600;
        if (ha >= b) break;
        hourSecs[h] += Math.max(0, Math.min(b, hb) - Math.max(a, ha));
      }
    }
    if (s >= rangeStart) {
      const len = e - s;
      let band = BANDS.findIndex((x) => len < x);
      if (band < 0) band = BANDS.length;
      lengths[band]++;
      spans.push(len);
    }
    if (e > rangeStart) events.push(s * 2 + 1, e * 2);
  });
  kept.sort((a, b) => a[2] - b[2]); // in the order they began, as engagement.js takes them

  // the most on at once each day: a sweep over everyone's comings and goings (a leaving before a joining at the
  // same moment, so back-to-back sessions aren't counted twice)
  const peak = all.map(() => 0);
  events.sort((a, b) => a - b);
  let on = 0, di = 0;
  for (const x of events) {
    const d = x % 2 ? 1 : -1;
    const at = Math.max(0, dayIndex(all, Math.floor(x / 2)));
    while (di < at) { di++; peak[di] = Math.max(peak[di], on); }
    on += d;
    if (on > peak[di]) peak[di] = on;
  }
  while (di < last) { di++; peak[di] = Math.max(peak[di], on); }

  const firstDay = new Map(); // key -> the index of the day they were first seen (for those first seen in what's read)
  for (const [k, p] of info) if (p.first_seen >= all[0].start && p.first_seen < end) firstDay.set(k, dayIndex(all, p.first_seen));
  const playedOn = new Map(); // key -> the day indexes they played on
  seen.forEach((set, i) => { for (const k of set) (playedOn.get(k) || playedOn.set(k, []).get(k)).push(i); });

  const wau = rolling(seen, 7), mau = rolling(seen, 30);
  const out = [];
  for (let i = R; i <= last; i++) {
    let fresh = 0;
    for (const k of seen[i]) if (firstDay.get(k) === i) fresh++;
    out.push({ date: all[i].date, start: all[i].start, players: seen[i].size, new: fresh, secs: secs[i], sessions: begun[i], peak: peak[i], wau: wau[i], mau: mau[i] });
  }

  // the range as a whole, and (up to 90 days) the same length of time before it
  const sum = (a, b) => {
    const who = new Set();
    let time = 0, count = 0, fresh = 0;
    for (let i = a; i < b; i++) { for (const k of seen[i]) who.add(k); time += secs[i]; count += begun[i]; }
    for (const i of firstDay.values()) if (i >= a && i < b) fresh++;
    return { players: who.size, new: fresh, secs: time, sessions: count, who };
  };
  const cur = sum(R, last + 1);
  const before = N <= 90 && R - N >= 0 ? sum(R - N, R) : null;
  const median = spans.length ? spans.sort((a, b) => a - b)[Math.floor(spans.length / 2)] : null;
  const strip = ({ who, ...rest }) => rest;
  const totals = { ...strip(cur), median_session: median, peak: Math.max(0, ...peak.slice(R)), before: before && strip(before) };

  // of those who played in the range before, how many played again in this one
  let carried = null;
  if (before) {
    let back = 0;
    for (const k of before.who) if (cur.who.has(k)) back++;
    carried = { n: before.who.size, back };
  }

  // the cohorts: whole weeks (from Monday) or calendar months, the last twelve, and for each the share of its new
  // players who played in each period after the one they joined in (the current period, not over yet, is "so far")
  const periodOf = [];
  const periods = [];
  for (let i = 0; i <= last; i++) {
    const key = unit === 'month' ? all[i].date.slice(0, 7) : mondayOf(all[i].date);
    if (periods.at(-1)?.key !== key) periods.push({ key, first: i });
    periodOf.push(periods.length - 1);
  }
  // (the first is cut short by where reading began, so it's left out)
  const whole = (p) => (unit === 'month' ? all[p.first].date.endsWith('-01') : all[p.first].date === p.key);
  const from = Math.max(whole(periods[0]) ? 0 : 1, periods.length - COHORTS);
  const members = periods.map(() => []);
  for (const [k, fi] of firstDay) members[periodOf[fi]].push(k);
  const activeIn = new Map(); // key -> the periods they played in
  for (const [k, list] of playedOn) activeIn.set(k, new Set(list.map((i) => periodOf[i])));
  let cohorts = [];
  for (let p = from; p < periods.length; p++) {
    const list = members[p];
    const shares = [];
    for (let a = 1; a <= AFTER[unit] && p + a < periods.length; a++) {
      shares.push(list.length ? Math.round((1000 * list.filter((k) => activeIn.get(k)?.has(p + a)).length) / list.length) / 10 : null);
    }
    cohorts.push({ start: periods[p].key, n: list.length, shares, now: periods.length - 1 - p });
  }
  // (none before the server had any players)
  while (cohorts.length && !cohorts[0].n) cohorts = cohorts.slice(1);

  // the rest is about people (src/admin/engagement.js)
  // (when they were last on before what's read only matters for whoever has just come back: on in the last 7 days, and not before in it)
  const justBack = new Set([...playedOn].filter(([, list]) => list[0] >= last - 6).map(([k]) => k));
  const lastBefore = await lastEnds(db, keyOf, justBack, '+end_ts < ?', [all[0].start - POLL_SECONDS]);
  // (each player's first by the uuid index, not every session there is)
  const since = await db.prepare('SELECT MIN((SELECT s.start_ts FROM sessions s WHERE s.uuid = p.uuid ORDER BY s.start_ts LIMIT 1)) AS ts FROM players p').first();
  const ctx = { all, R, last, N, end, sessions: kept, of: sessionsOf(kept), seen, firstDay, playedOn, info, keyOf };

  return {
    tz, days: out, totals, carried,
    cohorts: { unit, after: AFTER[unit], list: cohorts },
    lengths: { bands: BANDS, counts: lengths },
    hours: hourSecs.map((s) => Math.round((s / (3600 * out.length)) * 100) / 100),
    newcomers: await newcomers(db, ctx),
    flow: { unit, list: flow(ctx, { periods, periodOf, activeIn, from, whole: whole(periods[0]) }) },
    people: people(ctx, lastBefore),
    habits: habits(ctx),
    shares: shares(ctx),
    slots: slots(ctx),
    since: since?.ts ?? null,
  };
}

// GET /api/admin/analytics/server?days=7|30|90|365&tz=Zone (this server's admins)
export async function serverAnalytics(env, url, who) {
  if (!isAdmin(env, who)) return json({ error: 'forbidden' }, 403);
  const asked = Number(url.searchParams.get('days'));
  const days = RANGES.includes(asked) ? asked : 30;
  const tz = cleanTz(url.searchParams.get('tz')) || cleanTz(env.TZ_NAME) || 'UTC';
  const now = Math.floor(Date.now() / 1000);
  const data = await cached(env.DB, `srvanalytics4:${days}:${tz}`, 300, () => compute(env.DB, { tz, days, now }));
  return json({ days, ...data });
}
