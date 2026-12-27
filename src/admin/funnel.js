// Admin → Analytics → How far new players get: a funnel of new players whose stages the admin picks
// (GET /api/admin/analytics/funnel?days=&tz=&cuts=1,7,30&time=10&chat=1&often=3-7, this server's admins).
//
// The stages, always in this order:
//   joined   everyone it follows
//   time     played this many minutes or more on their first day (none when time=0)
//   chat     said something in chat on their first day (only with chat=1)
//   back     on again in a stretch of days since they joined. `cuts` are the days each stretch begins on, so 1,7,30 is days 1–6,
//            days 7–29 and day 30 on: they never overlap or leave a gap, and the last never ends, so whoever isn't in
//            this one or a later one hasn't been seen since. Day 1 is the day after they joined
//   often    on this many different days or more before one of the cuts (3-7: three or more of the first seven). It comes
//            straight after the first stretch whatever its cut: whoever did it was on in that stretch or a later one, so
//            nobody can count as skipping a stretch, when they had in fact gone, because of it
//
// People don't go through these in order: someone plays for two minutes, or misses the first week, and comes back a month
// later. So each stage counts three kinds of players, who add up to everyone who joined: `here`, who did it; `skip`, who
// didn't but did a later one; and the rest, who did neither it nor anything later. here + skip only ever goes down.
//
// It follows those who joined over a stretch as long as the range, ending far enough back that everyone has had a whole week
// of the last stage: the later the stages reach, the earlier the players. The same stretch before it is judged as it
// stood then (nothing its players did since counts), so the two can be compared.
//
// Asked without `cuts`, it picks the stages itself: the longest of the ready-made ones (PRESETS) this server has been
// recorded for long enough to fill (`ready`), so a new server isn't shown months it doesn't have.
//
// Days are those a session began on, as in src/admin/engagement.js: an evening that runs past midnight isn't coming back.

import { cached } from '../core/cache.js';
import { cleanTz, json } from '../core/util.js';
import { POLL_SECONDS } from '../stats/poll.js';
import { dayIndex, daysIn, playerKeys, zone } from '../stats/insights.js';
import { isAdmin } from './admin.js';
import { whoChatted } from './engagement.js';

const DAY = 86400;
const RANGES = [7, 30, 90, 365];
const LAST_WEEK = 6; // the days after its first that the last stage is given
const MAX_CUT = 180;
const MAX_CUTS = 6;
const NAMES = 5;
export const PRESETS = [[1, 2, 4, 7], [1, 7, 15], [1, 7, 30], [1, 7, 30, 90]]; // First week, First two weeks, First month, Three months (app.js FN_PRESETS)
const PLAIN = [1, 7, 30]; // when what's asked for makes no sense
const FULL = 30; // the days of new players a preset needs to be full (or the whole range, for a shorter one)

// The stages asked for, made sensible: whatever can't be is left out or put back to how it comes.
export function cleanStages(q) {
  let cuts = [...new Set(String(q.get('cuts') || '').split(',').map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= MAX_CUT).sort((a, b) => a - b).slice(0, MAX_CUTS);
  if (!cuts.length) cuts = [...PLAIN];
  if (cuts[0] !== 1) cuts = [1, ...cuts].slice(0, MAX_CUTS);
  const time = q.get('time') === null ? 10 : Math.floor(Number(q.get('time')));
  const [n, within] = String(q.get('often') || '').split('-').map(Number);
  return {
    cuts,
    time: time >= 0 && time <= 600 ? time : 10,
    chat: q.get('chat') === '1',
    often: Number.isInteger(n) && n >= 2 && n <= within && cuts.slice(1).includes(within) ? { n, within } : null,
  };
}

// How many days of recording each of the presets needs: its players' days to join in, and then the time all of them must have had.
export const daysNeeded = (days) => PRESETS.map((cuts) => cuts.at(-1) + LAST_WEEK + Math.min(days, FULL));

// How many whole days ago recording began, in this time zone (the first session to end: ends are indexed, starts aren't).
async function daysRecorded(db, tz, now) {
  const first = await db.prepare('SELECT start_ts FROM sessions ORDER BY end_ts LIMIT 1').first();
  if (!first) return 0;
  const z = zone(tz);
  return Math.max(0, Math.round((z.dayStart(now) - z.dayStart(first.start_ts)) / DAY));
}

function stagesOf({ cuts, time, chat, often }) {
  const out = [{ kind: 'joined' }];
  if (time) out.push({ kind: 'time', min: time });
  if (chat) out.push({ kind: 'chat' });
  cuts.forEach((from, i) => {
    out.push({ kind: 'back', from, to: i + 1 < cuts.length ? cuts[i + 1] - 1 : null });
    if (often && i === 0) out.push({ kind: 'often', ...often });
  });
  return out;
}

// Whether a player ({ secs: time played on the first day, chatted, on: the days since they joined they were on, 0 the first })
// did a stage.
function did(p, s) {
  if (s.kind === 'time') return p.secs >= s.min * 60;
  if (s.kind === 'chat') return !!p.chatted;
  if (s.kind === 'often') return p.on.filter((d) => d < s.within).length >= s.n;
  if (s.kind === 'back') return p.on.some((d) => d >= s.from && (s.to === null || d <= s.to));
  return true;
}

export async function compute(db, { tz, days: N, now, cfg }) {
  const z = zone(tz);
  const stages = stagesOf(cfg);
  const wait = cfg.cuts.at(-1) + LAST_WEEK;
  const compare = N <= 90;
  const look = (compare ? 2 * N : N) + wait + 1;
  const all = daysIn(z, z.dayStart(z.dayStart(now) - (look - 1) * DAY + 12 * 3600), now);
  const last = all.length - 1;
  // the first index of the players it follows, and the one after their last
  const b = last - wait, a = b - N;
  const { keyOf, info } = await playerKeys(db);
  const people = new Map();
  for (const [k, p] of info) {
    const fi = p.first_seen < now ? dayIndex(all, p.first_seen) : -1;
    if (fi >= 0 && fi < b) people.set(k, { k, fi, secs: 0, total: 0, on: [], visits: [] });
  }
  for (const [uuid, s, e0] of await db.prepare('SELECT uuid, start_ts, end_ts FROM sessions WHERE start_ts >= ? AND start_ts < ? ORDER BY start_ts').bind(all[0].start, now).raw()) {
    const p = people.get(keyOf.get(uuid));
    if (!p) continue;
    const d = dayIndex(all, s) - p.fi;
    if (d < 0) continue;
    const secs = Math.max(0, Math.min(now, e0 + POLL_SECONDS) - s);
    p.total += secs;
    if (d === 0) { p.secs += secs; p.visits.push([uuid, s, s + secs]); }
    if (p.on.at(-1) !== d) p.on.push(d);
  }
  if (cfg.chat) {
    const list = [...people.values()];
    const said = await whoChatted(db, list.flatMap((p, i) => p.visits.map((v) => [i, ...v])));
    for (const i of said) list[i].chatted = true;
  }

  const group = (from, until) => {
    const list = [];
    for (const p of people.values()) {
      if (p.fi < from || p.fi >= from + N) continue;
      list.push(until < last ? { ...p, on: p.on.filter((d) => p.fi + d <= until) } : p);
    }
    const rows = stages.map(() => ({ here: 0, skip: 0, last: [], skipped: [] }));
    for (const p of list) {
      const f = stages.map((s) => did(p, s));
      const end = f.lastIndexOf(true);
      for (let i = 0; i <= end; i++) {
        if (f[i]) rows[i].here++; else { rows[i].skip++; rows[i].skipped.push(p); }
      }
      rows[end].last.push(p);
    }
    // how many were on at all from each of the cuts on: what the big figures say
    const since = cfg.cuts.map((c) => list.filter((p) => p.on.some((d) => d >= c)).length);
    return { n: list.length, rows, since };
  };
  const cur = group(a, last);
  const was = compare ? group(a - N, last - N) : null;
  const names = (list) => list.sort((x, y) => y.fi - x.fi || y.total - x.total).slice(0, NAMES).map((p) => {
    const { name, uuid, first_seen } = info.get(p.k);
    return { name, uuid, joined: first_seen, secs: p.total };
  });
  return {
    from: all[a].date, to: all[b - 1].date, start: all[a].start, wait, n: cur.n, before: was?.n || null,
    stages: stages.map((s, i) => {
      const r = cur.rows[i];
      return { ...s, here: r.here, skip: r.skip, last: r.last.length, was: was?.n ? was.rows[i].here : null, names: { last: names(r.last), skipped: names(r.skipped) } };
    }),
    since: cfg.cuts.map((from, i) => ({ from, n: cur.since[i], was: was?.n ? was.since[i] : null })),
  };
}

export async function funnel(env, url, who) {
  if (!isAdmin(env, who)) return json({ error: 'forbidden' }, 403);
  const asked = Number(url.searchParams.get('days'));
  const days = RANGES.includes(asked) ? asked : 30;
  const tz = cleanTz(url.searchParams.get('tz')) || cleanTz(env.TZ_NAME) || 'UTC';
  const now = Math.floor(Date.now() / 1000);
  const need = daysNeeded(days), recorded = await daysRecorded(env.DB, tz, now);
  const q = new URLSearchParams(url.searchParams);
  // (none of them full yet: the shortest, which has the most to show)
  if (!q.get('cuts')) q.set('cuts', PRESETS[Math.max(0, need.findLastIndex((n) => recorded >= n))].join());
  const cfg = cleanStages(q);
  const work = () => compute(env.DB, { tz, days, now, cfg });
  // Only the stages that come ready made are kept (five minutes): an admin's own can be anything, and would fill the cache table.
  const p = PRESETS.findIndex((x) => x.join() === cfg.cuts.join());
  const plain = p >= 0 && cfg.time === 10 && !cfg.chat && !cfg.often;
  const data = plain ? await cached(env.DB, `funnel2:${p}:${days}:${tz}`, 300, work) : await work();
  return json({ days, cfg, presets: PRESETS.map((cuts, i) => ({ cuts, need: need[i], ready: recorded >= need[i] })), ...data });
}
