// Admin → Analytics, Server view: the parts that are about people rather than totals. src/admin/serveranalytics.js reads
// the sessions once and works out who played on which day; the functions here take that (its `ctx`) and answer what an
// admin would ask next:
//
//   newcomers  how many new players stayed and came back in their first week, what those who came
//              back had in common on their first day (somebody on when they joined, a chat message, a death, how long
//              they stayed), who was on with them, and which join address the ones who stay came in by
//   flow       players gained and lost: each week (month, for a year) who's new, who carried on from the one before, who
//              came back after missing it, and who didn't
//   people     three short lists with names, to act on while it still matters: regulars who are away for longer than is
//              usual for them, new players on their way to becoming regulars, and players back after a long break
//   habits     how many days people play on, and how much of the time played each group makes up
//   shares     how much of the time played the players who play most make up, over the last day, week and month
//   slots      the times of the week with the most players on, for picking when to hold an event
//
// ctx: { all: the days read (src/stats/insights.js daysIn), R and last: the range's first and last index in it, N: how
// many days the range is, end: now, sessions: [[key, uuid, start, end, host]] by start, of: the same for each key,
// seen: who played on each day, firstDay: key -> the index of the day they were first seen, playedOn: key -> the indexes
// they played on, info: key -> { name, uuid, first_seen }, keyOf: uuid -> key }

import { dayIndex } from '../stats/insights.js';

const DAY = 86400;
// A new player has this many days after their first to come back in, so only those who joined longer ago are counted
// and everyone counted had the same chance: this range and the one before it can be compared.
export const CHANCE = 7;
const STAYED = 600; // the first step: ten minutes or more on their first day
const FIRST_DAY_BANDS = [300, 600, 1800, 3600, 7200];
const MET = 300; // on together for this long is having met
const LIST = 8;

// The first index of the new players' window, `shift` days earlier: as long as the range, its last day CHANCE whole days ago.
export const newcomersFrom = ({ R }, shift = 0) => R - CHANCE - 1 - shift;

// Each player's sessions, in order: key -> [session].
export function sessionsOf(sessions) {
  const out = new Map();
  for (const s of sessions) (out.get(s[0]) || out.set(s[0], []).get(s[0])).push(s);
  return out;
}

// The sessions that began on each day (those from before the first day read are the first day's).
function byStartDay({ all, sessions }) {
  const out = all.map(() => []);
  for (const s of sessions) out[Math.max(0, dayIndex(all, s[2]))].push(s);
  return out;
}

// Which of the visits ([index, uuid, from, to]) had something said in chat during them, by index.
export async function whoChatted(db, visits) {
  const out = new Set();
  for (let i = 0; i < visits.length; i += 2000) {
    const part = JSON.stringify(visits.slice(i, i + 2000).map(([n, uuid, a, b]) => [n, uuid, a * 1000, b * 1000]));
    const rows = await db.prepare(
      `SELECT json_extract(v.value, '$[0]') FROM json_each(?) v WHERE EXISTS (
         SELECT 1 FROM chat c WHERE c.uuid = json_extract(v.value, '$[1]') AND c.kind = 'chat'
           AND c.ts_ms >= json_extract(v.value, '$[2]') AND c.ts_ms < json_extract(v.value, '$[3]'))`
    ).bind(part).raw();
    for (const [n] of rows) out.add(n);
  }
  return out;
}

// Everyone's deaths between two moments: key -> [seconds] (none for a death an import couldn't time).
async function deathsOf(db, { info, keyOf }, from, to) {
  const out = new Map();
  const rows = await db.prepare('SELECT victim_uuid, victim, ts_ms FROM deaths WHERE ts_ms >= ? AND ts_ms < ? AND uncounted = 0 AND time_unknown = 0')
    .bind(from * 1000, to * 1000).raw();
  for (const [uuid, name, ms] of rows) {
    const k = keyOf.get(uuid) ?? name.toLowerCase();
    if (info.has(k)) (out.get(k) || out.set(k, []).get(k)).push(ms / 1000);
  }
  return out;
}

export async function newcomers(db, ctx) {
  const { all, last, N, of, firstDay, info } = ctx;
  const days = byStartDay(ctx);
  // a new player's first week: the sessions that began in it. (By the day a session began, so staying on past midnight
  // isn't coming back.)
  const weekOf = (k, fi) => {
    const first = [], on = new Set();
    for (const s of of.get(k) || []) {
      const i = Math.max(0, dayIndex(all, s[2]));
      if (i < fi) continue;
      if (i > fi + CHANCE) break;
      on.add(i);
      if (i === fi) first.push(s);
    }
    return { k, first, secs: first.reduce((n, s) => n + s[3] - s[2], 0), back: on.size > (on.has(fi) ? 1 : 0) };
  };
  const group = (shift) => {
    const a = newcomersFrom(ctx, shift), b = a + N;
    if (a < 0) return null;
    const list = [];
    for (const [k, fi] of firstDay) if (fi >= a && fi < b) list.push(weekOf(k, fi));
    // each step counts whoever got that far or further, so the steps only ever go down
    const steps = [
      list.length,
      list.filter((p) => p.secs >= STAYED || p.back).length,
      list.filter((p) => p.back).length,
    ];
    return { from: all[a].date, to: all[b - 1].date, n: list.length, steps, list };
  };
  const now = group(0);
  const before = N <= 90 ? group(N) : null;
  const { list } = now;

  const tally = (rows, test) => {
    const yes = { n: 0, back: 0 }, no = { n: 0, back: 0 };
    rows.forEach((p, i) => { const g = test(p, i) ? yes : no; g.n++; if (p.back) g.back++; });
    return { yes, no };
  };
  // (only those with a session to look at: an imported player can have a first day and nothing else)
  const seen = list.filter((p) => p.first.length);
  const signals = {};
  const met = new Map(); // key -> how many new players they were on with, and how many of those came back
  const company = [];
  for (const p of seen) {
    const [, , s, e] = p.first[0];
    const fi = firstDay.get(p.k);
    const with_ = new Map(); // key -> seconds on together during the new player's first visit
    let greeted = false;
    for (let i = Math.max(0, fi - 2); i <= Math.min(last, fi + 1); i++) {
      for (const o of days[i]) {
        if (o[0] === p.k || o[3] <= s || o[2] >= e) continue;
        if (o[2] < s) greeted = true;
        with_.set(o[0], (with_.get(o[0]) || 0) + Math.min(e, o[3]) - Math.max(s, o[2]));
      }
    }
    company.push(greeted);
    for (const [k, secs] of with_) {
      // (someone just as new isn't who they met)
      if (secs < MET || (firstDay.get(k) ?? -1) >= fi) continue;
      const m = met.get(k) || met.set(k, { n: 0, back: 0 }).get(k);
      m.n++;
      if (p.back) m.back++;
    }
  }
  signals.company = tally(seen, (_p, i) => company[i]);
  const visits = seen.flatMap((p, i) => p.first.map((s) => [i, s[1], s[2], s[3]]));
  const chatted = visits.length ? await whoChatted(db, visits) : new Set();
  signals.chat = tally(seen, (_p, i) => chatted.has(i));
  const a = Math.max(0, newcomersFrom(ctx));
  const deaths = seen.length ? await deathsOf(db, ctx, all[a].start, all[Math.min(last, a + N + 1)].start) : new Map();
  signals.died = tally(seen, (p) => (deaths.get(p.k) || []).some((t) => p.first.some((s) => t >= s[2] && t < s[3])));

  const stayed = Array.from({ length: FIRST_DAY_BANDS.length + 1 }, () => ({ n: 0, back: 0 }));
  const hosts = new Map();
  for (const p of seen) {
    const band = FIRST_DAY_BANDS.findIndex((x) => p.secs < x);
    const g = stayed[band < 0 ? FIRST_DAY_BANDS.length : band];
    g.n++;
    if (p.back) g.back++;
    const host = p.first[0][4];
    if (!host) continue;
    const h = hosts.get(host) || hosts.set(host, { host, n: 0, back: 0 }).get(host);
    h.n++;
    if (p.back) h.back++;
  }
  return {
    from: now.from, to: now.to, n: now.n, steps: now.steps,
    before: before && before.n ? { n: before.n, steps: before.steps } : null,
    stayed: { bands: FIRST_DAY_BANDS, list: stayed },
    signals,
    met: [...met].filter(([k, m]) => m.n >= 3 && info.has(k)).sort((x, y) => y[1].back - x[1].back || y[1].n - x[1].n).slice(0, LIST)
      .map(([k, m]) => ({ name: info.get(k).name, uuid: info.get(k).uuid, ...m })),
    hosts: [...hosts.values()].sort((x, y) => y.n - x.n).slice(0, 50),
  };
}

// periods: [{ key, first }]; activeIn: key -> the periods they played in; periodOf: a day's period; from: the first period
// to show. The first period read may be cut short, so nothing is compared with it unless `whole`.
export function flow({ firstDay }, { periods, periodOf, activeIn, from, whole }) {
  const lo = Math.max(from, whole ? 1 : 2);
  const rows = periods.map((p, i) => ({ start: p.key, kept: 0, new: 0, back: 0, lost: 0, now: i === periods.length - 1 }));
  for (const [k, set] of activeIn) {
    const joined = firstDay.has(k) ? periodOf[firstDay.get(k)] : -1;
    for (const p of set) {
      if (p === joined) rows[p].new++;
      else if (set.has(p - 1)) rows[p].kept++;
      else rows[p].back++;
      if (p + 1 < rows.length && !set.has(p + 1)) rows[p + 1].lost++;
    }
  }
  let list = rows.slice(lo);
  while (list.length && !list[0].kept && !list[0].new && !list[0].back && !list[0].lost) list = list.slice(1);
  return list;
}

// lastBefore: key -> when they were last on before the days read.
export function people({ all, last, sessions, of, seen, playedOn, firstDay, info, end }, lastBefore) {
  const lastSeen = new Map(), recent = new Map(); // recent: time played in the last 30 days
  for (const [k, , s, e] of sessions) {
    lastSeen.set(k, Math.max(e, lastSeen.get(k) || 0));
    if (e > end - 30 * DAY) recent.set(k, (recent.get(k) || 0) + e - Math.max(s, end - 30 * DAY));
  }
  // time played in the 30 days up to their last time on
  const late = (k) => {
    const to = lastSeen.get(k);
    let n = 0;
    for (const s of of.get(k)) if (s[3] > to - 30 * DAY) n += s[3] - Math.max(s[2], to - 30 * DAY);
    return n;
  };
  const who = (k) => ({ name: info.get(k).name, uuid: info.get(k).uuid, last_seen: lastSeen.get(k) });
  // how many days somebody has played on since a day: a day the whole server was off isn't one they stayed away
  const open = Array(last + 1).fill(0);
  for (let i = last - 1; i >= 0; i--) open[i] = open[i + 1] + (seen[i + 1].size ? 1 : 0);
  const overdue = [], rising = [], returned = [];
  for (const [k, days] of playedOn) {
    const lately = days[days.length - 1];
    const away = last - lately;
    // Regulars away for longer than is usual for them: on five days or more in the 60 up to their last, and now gone
    // for well over nearly every break they took in that time (and four days at least).
    const run = days.filter((i) => i > lately - 60);
    if (open[lately] >= 4 && away <= 30 && run.length >= 5) {
      const gaps = run.slice(1).map((d, i) => d - run[i]).sort((a, b) => a - b);
      const long = gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * 0.9))];
      if (open[lately] > long * 1.5) overdue.push({ k, away, every: Math.round(((run[run.length - 1] - run[0]) / (run.length - 1)) * 10) / 10 });
    }
    // New players on their way to becoming regulars: joined in the last 30 days, on three days or more, and lately.
    const fi = firstDay.get(k);
    if (fi !== undefined && fi >= last - 30 && days.length >= 3 && away <= 6) rising.push({ k, days: days.length, joined: info.get(k).first_seen });
    // Back after three weeks or more away, in the last 7 days.
    const i = days.findIndex((d) => d >= last - 6);
    if (i < 0) continue;
    // (from before the days read: whole days, counted back from where the first of them starts, whatever the time is now)
    const gap = i > 0 ? days[i] - days[i - 1] : lastBefore.has(k) ? days[i] + Math.ceil((all[0].start - lastBefore.get(k)) / DAY) : 0;
    if (gap >= 21) returned.push({ k, gap });
  }
  const time = (k) => recent.get(k) || 0;
  const list = (rows, sort, more) => ({ n: rows.length, list: rows.sort(sort).slice(0, LIST).map((r) => ({ ...who(r.k), ...more(r) })) });
  for (const r of overdue) r.secs = late(r.k);
  return {
    overdue: list(overdue, (a, b) => b.secs - a.secs, (r) => ({ away: r.away, every: r.every, secs: r.secs })),
    rising: list(rising, (a, b) => b.days - a.days || time(b.k) - time(a.k), (r) => ({ days: r.days, joined: r.joined, secs: time(r.k) })),
    returned: list(returned, (a, b) => time(b.k) - time(a.k), (r) => ({ gap: r.gap, secs: time(r.k) })),
  };
}

// The fewest days of each group of players in "How often people play", by the range.
const HABITS = { 7: [1, 2, 3, 5], 30: [1, 2, 4, 8, 15], 90: [1, 2, 4, 10, 30], 365: [1, 2, 5, 20, 100] };

export function habits({ all, R, N, sessions, playedOn }) {
  const secs = new Map();
  for (const [k, , s, e] of sessions) {
    const t = e - Math.max(s, all[R].start);
    if (t > 0) secs.set(k, (secs.get(k) || 0) + t);
  }
  const from = HABITS[N];
  const bands = from.map((a, i) => ({ from: a, to: (from[i + 1] ?? N + 1) - 1, n: 0, secs: 0 }));
  for (const [k, days] of playedOn) {
    const n = days.reduce((c, i) => c + (i >= R), 0);
    if (!n) continue;
    const b = bands.findLast((x) => n >= x.from);
    b.n++;
    b.secs += secs.get(k) || 0;
  }
  // the fewest players whose time adds up to half of everyone's
  const total = [...secs.values()].reduce((n, v) => n + v, 0);
  let half = 0, run = 0;
  for (const v of [...secs.values()].sort((a, b) => b - a)) { if (run * 2 >= total) break; run += v; half++; }
  return { bands, half };
}

// How much of the last day's, week's and month's time played (up to now, whatever the range) comes from the players who
// played most: for each, how many played, all of their time, and `top`: [n, the seconds the n who played most make up
// together]. Every n up to 50, then further and further apart, so a big server's line is still a short list.
export const SPANS = [1, 7, 30];
export function shares({ sessions, end }) {
  return SPANS.map((days) => {
    const from = end - days * DAY;
    const secs = new Map();
    for (const [k, , s, e] of sessions) if (e > from) secs.set(k, (secs.get(k) || 0) + e - Math.max(s, from));
    const list = [...secs.values()].sort((a, b) => b - a);
    const top = [];
    let sum = 0, next = 1;
    list.forEach((v, i) => {
      const n = i + 1;
      sum += v;
      if (n !== next && n !== list.length && !MARKS.includes(n)) return;
      top.push([n, sum]);
      if (n >= next) next = n < 50 ? n + 1 : Math.ceil(n * 1.05);
    });
    return { days, players: list.length, secs: sum, top };
  });
}
export const MARKS = [1, 5, 10, 25, 50, 100, 250, 500, 1000]; // the groups the page names (app.js SHARE_MARKS)

// The times of the week (weekday, hour) with the most players on, on average over the range (over four weeks at least,
// so one busy evening isn't a habit, and 90 days at most), with how many different players were on then. No two within three hours of each other.
export function slots({ all, last, end, N, sessions }) {
  // (since the first session, if that's later, and 90 days at most: what people did last spring says little about tonight)
  const from = Math.max(0, all.length - Math.min(90, Math.max(N, 28)), sessions.length ? dayIndex(all, sessions[0][2]) : 0);
  const days = all.length - from;
  const secs = Array.from({ length: 7 }, () => Array(24).fill(0));
  const who = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => new Set()));
  const dow = all.map((d) => new Date(`${d.date}T00:00:00Z`).getUTCDay());
  const count = Array(7).fill(0);
  for (let i = from; i <= last; i++) count[dow[i]]++;
  for (const [k, , s, e] of sessions) {
    for (let i = Math.max(from, dayIndex(all, s)); i <= last && all[i].start < e; i++) {
      const next = all[i + 1]?.start ?? end;
      const a = Math.max(s, all[i].start), b = Math.min(e, next);
      for (let h = Math.max(0, Math.floor((a - all[i].start) / 3600)); h < 24; h++) {
        const ha = all[i].start + h * 3600;
        if (ha >= b) break;
        const on = Math.min(b, ha + 3600) - Math.max(a, ha);
        if (on <= 0) continue;
        secs[dow[i]][h] += on;
        who[dow[i]][h].add(k);
      }
    }
  }
  const cells = [];
  for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) if (secs[d][h]) cells.push({ dow: d, hour: h, avg: Math.round((100 * secs[d][h]) / (3600 * Math.max(1, count[d]))) / 100, players: who[d][h].size });
  cells.sort((a, b) => b.avg - a.avg || b.players - a.players);
  const at = (c) => c.dow * 24 + c.hour;
  const list = [];
  for (const c of cells) {
    if (list.length === 3) break;
    if (list.every((x) => { const gap = Math.abs(at(x) - at(c)); return Math.min(gap, 168 - gap) >= 3; })) list.push(c);
  }
  return { days, list };
}
