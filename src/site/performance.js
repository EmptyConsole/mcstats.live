// /internal/performance: how the site is doing on Cloudflare, in one place in place of the many pages of Cloudflare's own dashboard.
// How fast it answers and what fails, when it was slow and what stood out then, how much of the month's allowance is used and where
// that's heading, and what uses it. The page is public/js/site/performance.js.
//
//   GET  /api/internal/performance?range=24h|7d|30d     (src/site/internal.js lets in only those who were given the page)
//   POST /api/internal/performance { meter, from, to } | { meter, reset: true }     the timeframe an allowance's rate is worked out from
//
// Every number is Cloudflare's, asked for with CF_STATS_TOKEN, a token that can only read (docs/HOW-IT-WORKS.md, "Performance"): the
// GraphQL Analytics API for what was used and how long it took, and the account's subscription for when its billing month starts. They're
// Cloudflare's estimates, from samples once there's a lot, so a bill can differ a little. None of them is stored here: answers are
// kept in memory for a minute or a few, so opening the page again doesn't ask again (Cloudflare allows 300 questions in five minutes).
//
// Object names never leave this file: some hold an address or an email (the Limiter's). Only a server's id is read out of them,
// and what's sent is that server's name, as Servers and limits lists it.
import { json } from '../core/util.js';

const API = 'https://api.cloudflare.com/client/v4';
const DAY = 86400, HOUR = 3600;
const PLAN_PRICE = 5; // Workers Paid a month, when the subscription can't be read

// What Workers Paid includes in a month, and what more of it costs (developers.cloudflare.com/workers/platform/pricing,
// /durable-objects/platform/pricing, /d1/platform/pricing and /workers/ci-cd/builds/limits-and-pricing, read on 2026-12-28).
// More is billed by the whole unit. `stored`: billed by what's kept on average over the month, not by what adds up.
export const METERS = {
  do_reads: { included: 25e9, unit: 1e6, price: 0.001 },
  do_writes: { included: 50e6, unit: 1e6, price: 1 },
  do_duration: { included: 400_000, unit: 1e6, price: 12.5 },
  do_requests: { included: 1e6, unit: 1e6, price: 0.15 },
  do_storage: { included: 5, unit: 1, price: 0.2, stored: true },
  requests: { included: 10e6, unit: 1e6, price: 0.3 },
  cpu: { included: 30e6, unit: 1e6, price: 0.02 },
  d1_reads: { included: 25e9, unit: 1e6, price: 0.001 },
  d1_writes: { included: 50e6, unit: 1e6, price: 1 },
  d1_storage: { included: 5, unit: 1, price: 0.75, stored: true },
  builds: { included: 6000, unit: 1, price: 0.005 },
};
export const METER_IDS = Object.keys(METERS);
const TIGHT = 0.8; // of what's included, by the end of the month: when it's no longer simply "on track"

// The Durable Object classes, by the id Cloudflare gives each one's namespace (its API says only the id). A class missing here is
// shown as "Other": add a new one with the id from the dashboard, Workers & Pages → Durable Objects.
const PARTS = {
  '7dcb49a5b3da45b0b5aa560c59961d56': 'Tenant',
  '0e4a1217072e4a4da2e635fd8f7fd03a': 'ServerLink',
  b5cc949cbfdf487f8813da7d7df9a227: 'Presence',
  a7138eac2f864f84aaaa49536c3a4ebb: 'LiveRelay',
  '7bb00360ab144c0d88b79538b2876df3': 'LiveCopy',
  '8532029029db4531a11b70a5010f2c65': 'RewindStore',
  d256d4b856ba4b39be063740ae0b5369: 'DiscordRelay',
  '382cebaf24ed42c5ad2de1a92f429003': 'DiscordGateway',
  '068d39299a5f4c8d96eeaa5c9494521f': 'Limiter',
};
const LIMITER = '068d39299a5f4c8d96eeaa5c9494521f';
// These hold connections open for as long as someone's there, so how long their calls take says nothing about being slow.
const HOLDS = new Set(['ServerLink', 'Presence', 'LiveRelay', 'DiscordGateway']);
const partOf = (ns) => PARTS[ns] || 'Other';

// The ranges to look at, and how long one point on their charts is.
export const RANGES = {
  '24h': { span: DAY, step: 900, dim: 'datetimeFifteenMinutes', zone: 'datetimeFifteenMinutes' },
  '7d': { span: 7 * DAY, step: HOUR, dim: 'datetimeHour', zone: 'datetimeHour' },
  '30d': { span: 30 * DAY, step: 6 * HOUR, dim: 'datetimeSixHours', zone: 'datetimeHour' },
};

const iso = (ts) => `${new Date(ts * 1000).toISOString().slice(0, 19)}Z`;
const dayOf = (ts) => iso(ts).slice(0, 10);
const unix = (s) => Math.floor(Date.parse(s) / 1000);
const dayStart = (ts) => ts - (ts % DAY);

/* ---------- asking Cloudflare ---------- */

async function ask(env, path, body, wait = 20_000) {
  const res = await fetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(wait),
    headers: { Authorization: `Bearer ${env.CF_STATS_TOKEN}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const out = await res.json().catch(() => null);
  const wrong = out?.errors?.[0]?.message;
  if (!res.ok || wrong) throw new Error(wrong || `HTTP ${res.status}`);
  return out;
}
const account = async (env, fields) => (await ask(env, '/graphql', { query: `{ viewer { accounts(filter: { accountTag: "${env.CF_ACCOUNT_ID}" }) { ${fields} } } }` })).data.viewer.accounts[0];
const zone = async (env, fields, wait) => (await ask(env, '/graphql', { query: `{ viewer { zones(filter: { zoneTag: "${env.CF_ZONE_ID}" }) { ${fields} } } }` }, wait)).data.viewer.zones[0];

// Kept in this isolate's memory for `ttl` seconds. Whoever asks while it's being fetched waits for the same answer; a failure isn't kept.
const kept = new Map();
export const forgetPerformance = () => kept.clear();
function keep(key, ttl, make) {
  const have = kept.get(key);
  if (have && Date.now() - have.at < ttl * 1000) return have.value;
  const value = make();
  kept.set(key, { at: Date.now(), value });
  value.catch(() => { if (kept.get(key)?.value === value) kept.delete(key); });
  return value;
}

/* ---------- page views, for the site analytics ---------- */

// Pages the whole site served on each day of last week and of this one so far, for the Growth tiles on /internal/analytics
// (src/site/siteanalytics.js), which compare this week so far with last week. Weeks start on Monday; days are UTC, as Cloudflare counts them.
// -> { week: this week's Monday, days: from last week's Monday on, at: when it was asked }, or null when Cloudflare can't be asked or
// a day that's over is missing. Today is the last of `days` once Cloudflare has something for it.
export async function pageViewWeeks(env, now = Math.floor(Date.now() / 1000)) {
  if (!env.CF_STATS_TOKEN) return null;
  const today = dayOf(now);
  try {
    return await keep(`views:${today}`, HOUR, async () => {
      const into = (new Date(now * 1000).getUTCDay() + 6) % 7; // days of this week that are over
      const from = dayOf(now - (into + 7) * DAY);
      const z = await zone(env, `httpRequests1dGroups(limit: 14, orderBy: [date_ASC], filter: { date_geq: "${from}", date_leq: "${today}" }) { dimensions { date } sum { pageViews } }`, 5000);
      const by = new Map(z.httpRequests1dGroups.map((r) => [r.dimensions.date, r.sum.pageViews]));
      const days = [];
      for (let back = into + 7; back >= 0; back--) {
        const n = by.get(dayOf(now - back * DAY));
        if (n != null) days.push(n);
        else if (back > 0) throw new Error(`nothing for ${dayOf(now - back * DAY)}`);
      }
      return { week: dayOf(now - into * DAY), days, at: now };
    });
  } catch (err) {
    console.warn('page views:', err.message);
    return null;
  }
}

/* ---------- the billing month ---------- */

const addMonth = (ts, n = 1) => { const d = new Date(ts * 1000); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return Math.floor(d.getTime() / 1000); };

// The billing month `now` is in, from the account's subscriptions; the calendar month when they can't be read.
export function monthOf(subscriptions, now) {
  const plan = (subscriptions || []).find((s) => s?.rate_plan?.id === 'workers_paid');
  let from = unix(plan?.current_period_start), to = unix(plan?.current_period_end);
  if (!(from < to)) {
    const d = new Date(now * 1000);
    return { from: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000, to: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000, billed: false, price: PLAN_PRICE };
  }
  // (just after a month ends, the subscription can still say the last one)
  while (to <= now) { from = to; to = addMonth(from); }
  return { from, to, billed: true, price: Number.isFinite(plan.price) ? plan.price : PLAN_PRICE };
}
const month = (env, now) => keep('month', HOUR, async () => {
  const subs = await ask(env, `/accounts/${env.CF_ACCOUNT_ID}/subscriptions`).then((r) => r.result, (err) => { console.warn('performance: the billing month:', err.message); return null; });
  return subs;
}).then((subs) => monthOf(subs, now));

/* ---------- what's used, day by day ---------- */

// What's kept is measured by namespace or database, and a quiet one can be missing for a day: it's then what it last was.
// (`days` can be hours too: `by` is the dimension they are.)
export function storedByDay(rows, key, value, days, by = 'date') {
  const at = new Map();
  for (const r of rows) at.set(`${r.dimensions[key]}|${r.dimensions[by]}`, r.max[value]);
  const last = new Map(), ids = [...new Set(rows.map((r) => r.dimensions[key]))];
  return days.map((d) => ids.reduce((sum, id) => { if (at.has(`${id}|${d}`)) last.set(id, at.get(`${id}|${d}`)); return sum + (last.get(id) || 0); }, 0) / 1e9);
}

// Billable Durable Object requests: calls, RPC and alarms each count as one, and twenty incoming WebSocket messages as one
// ("hibernation" is a sleeping object woken by one).
const billable = (type, n) => (type === 'hibernation' ? n / 20 : n);

const byDay = (env, now) => keep('days', 300, async () => {
  const today = dayStart(now), first = today - 31 * DAY;
  const days = Array.from({ length: 32 }, (_, i) => dayOf(first + i * DAY));
  const f = `filter: { date_geq: "${days[0]}" }`;
  const r = await account(env, `
    w: workersInvocationsAdaptive(limit: 100, ${f}) { dimensions { date } sum { requests cpuTimeUs } }
    i: durableObjectsInvocationsAdaptiveGroups(limit: 1000, ${f}) { dimensions { date type } sum { requests } }
    p: durableObjectsPeriodicGroups(limit: 100, ${f}) { dimensions { date } sum { duration rowsRead rowsWritten inboundWebsocketMsgCount } }
    s: durableObjectsSqlStorageGroups(limit: 2000, ${f}) { dimensions { date namespaceId } max { storedBytes } }
    d: d1AnalyticsAdaptiveGroups(limit: 100, ${f}) { dimensions { date } sum { rowsRead rowsWritten } }
    ds: d1StorageAdaptiveGroups(limit: 1000, ${f}) { dimensions { date databaseId } max { databaseSizeBytes } }
    b: workersBuildsBuildMinutesAdaptiveGroups(limit: 100, ${f}) { dimensions { date } sum { buildMinutes } }`);
  const sums = (rows, get) => { const m = new Map(); for (const x of rows) m.set(x.dimensions.date, (m.get(x.dimensions.date) || 0) + get(x)); return days.map((d) => m.get(d) || 0); };
  const messages = sums(r.p, (x) => x.sum.inboundWebsocketMsgCount / 20);
  return {
    days,
    series: {
      requests: sums(r.w, (x) => x.sum.requests),
      cpu: sums(r.w, (x) => x.sum.cpuTimeUs / 1000),
      do_requests: sums(r.i, (x) => billable(x.dimensions.type, x.sum.requests)).map((n, i) => n + messages[i]),
      do_duration: sums(r.p, (x) => x.sum.duration),
      do_reads: sums(r.p, (x) => x.sum.rowsRead),
      do_writes: sums(r.p, (x) => x.sum.rowsWritten),
      do_storage: storedByDay(r.s, 'namespaceId', 'storedBytes', days),
      d1_reads: sums(r.d, (x) => x.sum.rowsRead),
      d1_writes: sums(r.d, (x) => x.sum.rowsWritten),
      d1_storage: storedByDay(r.ds, 'databaseId', 'databaseSizeBytes', days),
      builds: sums(r.b, (x) => x.sum.buildMinutes),
    },
    // the biggest database now: each may hold 10 GB
    database: Math.max(0, ...r.ds.map((x) => x.max.databaseSizeBytes)),
  };
});

// The same figures hour by hour, for the chart behind each allowance and for a rate worked out from a timeframe someone picked.
// Cloudflare answers for at most 32 days at a time. -> { from, end, series }: `end` is when the last hour that's over ended (its
// numbers come in a few minutes late); the hour after it, still filling, is the last in `series`.
const byHour = (env, now) => keep('hours', 300, async () => {
  const from = dayStart(now) - 31 * DAY, n = Math.floor((now - from) / HOUR) + 1;
  const hours = Array.from({ length: n }, (_, i) => iso(from + i * HOUR));
  const f = `limit: 10000, filter: { datetime_geq: "${hours[0]}" }`;
  const r = await account(env, `
    w: workersInvocationsAdaptive(${f}) { dimensions { datetimeHour } sum { requests cpuTimeUs } }
    i: durableObjectsInvocationsAdaptiveGroups(${f}) { dimensions { datetimeHour type } sum { requests } }
    p: durableObjectsPeriodicGroups(${f}) { dimensions { datetimeHour } sum { duration rowsRead rowsWritten inboundWebsocketMsgCount } }
    s: durableObjectsSqlStorageGroups(${f}) { dimensions { datetimeHour namespaceId } max { storedBytes } }
    d: d1AnalyticsAdaptiveGroups(${f}) { dimensions { datetimeHour } sum { rowsRead rowsWritten } }
    ds: d1StorageAdaptiveGroups(${f}) { dimensions { datetimeHour databaseId } max { databaseSizeBytes } }
    b: workersBuildsBuildMinutesAdaptiveGroups(${f}) { dimensions { datetimeHour } sum { buildMinutes } }`);
  const tidy = (list) => list.map((v) => Number(v.toPrecision(6))); // (it's sent to the page: a long tail of digits is only weight)
  const sums = (rows, get) => { const out = Array(n).fill(0); for (const x of rows) { const i = (unix(x.dimensions.datetimeHour) - from) / HOUR; if (i >= 0 && i < n) out[i] += get(x); } return out; };
  const stored = (rows, key, value) => tidy(storedByDay(rows, key, value, hours, 'datetimeHour'));
  const messages = sums(r.p, (x) => x.sum.inboundWebsocketMsgCount / 20);
  return {
    from, end: Math.floor((now - 180) / HOUR) * HOUR,
    series: {
      requests: tidy(sums(r.w, (x) => x.sum.requests)),
      cpu: tidy(sums(r.w, (x) => x.sum.cpuTimeUs / 1000)),
      do_requests: tidy(sums(r.i, (x) => billable(x.dimensions.type, x.sum.requests)).map((v, i) => v + messages[i])),
      do_duration: tidy(sums(r.p, (x) => x.sum.duration)),
      do_reads: tidy(sums(r.p, (x) => x.sum.rowsRead)),
      do_writes: tidy(sums(r.p, (x) => x.sum.rowsWritten)),
      do_storage: stored(r.s, 'namespaceId', 'storedBytes'),
      d1_reads: tidy(sums(r.d, (x) => x.sum.rowsRead)),
      d1_writes: tidy(sums(r.d, (x) => x.sum.rowsWritten)),
      d1_storage: stored(r.ds, 'databaseId', 'databaseSizeBytes'),
      builds: tidy(sums(r.b, (x) => x.sum.buildMinutes)),
    },
  };
});

// When each billing month in the hours above began, oldest first. The first began before them, or with them.
export function monthStarts({ from }, first) {
  const starts = [from];
  for (let back = 1; starts[0] > first; back++) starts.unshift(addMonth(from, -back));
  return starts;
}

// What that first month had used before the hours begin, so its running total starts from the right figure: { meter: amount }. Null when it
// can't be known: Cloudflare gives most figures for 90 days, but build minutes only for 32. The page then leaves that month's line out.
const before = (env, start, first) => keep(`before:${start}:${first}`, HOUR, async () => {
  const added = METER_IDS.filter((id) => !METERS[id].stored); // (what's kept doesn't add up)
  if (start >= first) return Object.fromEntries(added.map((id) => [id, 0]));
  const f = `limit: 100, filter: { datetime_geq: "${iso(start)}", datetime_lt: "${iso(first)}" }`;
  const r = await account(env, `
    w: workersInvocationsAdaptive(${f}) { sum { requests cpuTimeUs } }
    i: durableObjectsInvocationsAdaptiveGroups(${f}) { dimensions { type } sum { requests } }
    p: durableObjectsPeriodicGroups(${f}) { sum { duration rowsRead rowsWritten inboundWebsocketMsgCount } }
    d: d1AnalyticsAdaptiveGroups(${f}) { sum { rowsRead rowsWritten } }`);
  const sum = (rows, get) => rows.reduce((n, x) => n + get(x), 0);
  return {
    requests: sum(r.w, (x) => x.sum.requests), cpu: sum(r.w, (x) => x.sum.cpuTimeUs / 1000),
    do_requests: sum(r.i, (x) => billable(x.dimensions.type, x.sum.requests)) + sum(r.p, (x) => x.sum.inboundWebsocketMsgCount / 20),
    do_duration: sum(r.p, (x) => x.sum.duration), do_reads: sum(r.p, (x) => x.sum.rowsRead), do_writes: sum(r.p, (x) => x.sum.rowsWritten),
    d1_reads: sum(r.d, (x) => x.sum.rowsRead), d1_writes: sum(r.d, (x) => x.sum.rowsWritten), builds: null,
  };
}).catch((err) => { console.warn('performance: the month before:', err.message); return {}; });

/* ---------- the timeframe a rate is worked out from ---------- */

// Unless someone picked another, an allowance is expected to go on as in the last seven full days. After a fix, or a day that won't come
// again, that's the wrong guess, so the page lets them pick the timeframe: kept in the DIRECTORY's site_settings, for everyone who sees
// the page, as { meter: { from, to } } in unix seconds on the hour. One without a `to` goes on until now.
const FRAMES = 'performance_frames';
export const MIN_FRAME = 3 * HOUR;
async function framesOf(env) {
  const text = await env.DIRECTORY.prepare('SELECT value FROM site_settings WHERE key = ?').bind(FRAMES).first('value');
  try { return JSON.parse(text) || {}; } catch { return {}; }
}

// What an allowance's rate is worked out from: { from, to, live, set, rate }. A picked timeframe counts for the part of it Cloudflare still
// has; once too little is left, it's as if none was picked. `rate` is only there for a picked one: used a day, or for what's kept, how
// much a day it grew.
export function frameOf(id, saved, { from: first, end, series }, now) {
  const from = Math.max(saved?.from ?? 0, first), to = Math.min(saved?.to ?? end, end);
  if (!saved || to - from < MIN_FRAME) return { from: Math.max(first, dayStart(now) - 7 * DAY), to: dayStart(now), live: false, set: false, rate: null };
  const part = series[id].slice((from - first) / HOUR, (to - first) / HOUR);
  const rate = METERS[id].stored ? (part.at(-1) - part[0]) / ((part.length - 1) / 24) : part.reduce((a, b) => a + b, 0) / (part.length / 24);
  return { from, to, live: saved.to == null, set: true, rate };
}

// What more than the included costs, by the whole unit.
export const costOf = (id, n) => { const m = METERS[id]; return n > m.included ? Math.ceil((n - m.included) / m.unit) * m.price : 0; };

// Where a meter stands and where it's heading. `values` is a figure a day, the last of them today's so far.
//   used       so far this month                  pace      a day, on average over the last seven full days
//   projected  by the end of the month, at that pace        latest    the last 24 hours, about
//   fast       the same at the last 24 hours' pace          runs_out  when what's included is gone, at the seven days' pace
// `rate` is from a timeframe someone picked (frameOf). It then takes the place of the seven days' pace, and the last 24 hours no longer count:
// whoever picked it said what to go by. For what's kept it's how much a day it grows, where otherwise it's expected to stay as it is.
//   state      over (it's gone), will (it will be), tight (80% of it, or gone at the last 24 hours' pace) or ok
export function meter(id, values, { from, to }, now, rate = null) {
  const { included, stored } = METERS[id];
  const today = values.length - 1, part = (now % DAY) / DAY;
  const start = Math.max(0, today - Math.round((dayStart(now) - from) / DAY)); // the month's first day
  const month = values.slice(start), left = Math.max(0, (to - now) / DAY), length = (to - from) / DAY;
  let used, pace, latest, projected, fast;
  const growth = stored && rate ? rate : 0;
  if (stored) {
    latest = pace = values[today];
    used = (month.slice(0, -1).reduce((a, b) => a + b, 0) + values[today] * part) / length;
    const until = growth < 0 ? Math.min(left, -latest / growth) : left; // (it can't shrink to less than nothing)
    projected = fast = used + (latest * until + (growth * until ** 2) / 2) / length;
  } else {
    const week = values.slice(Math.max(0, today - 7), today);
    used = month.reduce((a, b) => a + b, 0);
    latest = values[today] + (values[today - 1] || 0) * (1 - part);
    pace = rate ?? (week.length ? week.reduce((a, b) => a + b, 0) / week.length : latest);
    projected = used + pace * left;
    fast = rate == null ? used + latest * left : projected;
  }
  const state = used >= included ? 'over' : projected > included ? 'will' : projected > included * TIGHT || fast > included ? 'tight' : 'ok';
  const perDay = stored ? latest / length : pace, short = included - used;
  // days until it's gone; when what's kept grows, each day adds more than the last
  const days = growth ? (Math.sqrt(Math.max(0, latest ** 2 + 2 * growth * short * length)) - latest) / growth : short / perDay;
  return {
    id, included, stored: !!stored, used, pace, latest, projected, fast, state,
    runs_out: state === 'will' && Number.isFinite(days) ? Math.round(now + days * DAY) : null,
    cost: costOf(id, projected), cost_now: costOf(id, used), cost_fast: costOf(id, fast),
  };
}

/* ---------- who uses it: the last seven days, by part of the site and by server ---------- */

const SERVER = /^([0-9a-f]{16})(?::|$)/; // an object for a server is named by its id, alone or first
const users = (env, now) => keep('users', 600, async () => {
  const f = `datetime_geq: "${iso(now - 7 * DAY)}"`;
  const [r, { results }] = await Promise.all([
    account(env, `
      i: durableObjectsInvocationsAdaptiveGroups(limit: 200, filter: { ${f} }) { dimensions { namespaceId type } sum { requests } }
      p: durableObjectsPeriodicGroups(limit: 100, filter: { ${f} }) { dimensions { namespaceId } sum { duration rowsRead rowsWritten } }
      s: durableObjectsSqlStorageGroups(limit: 1000, orderBy: [date_ASC], filter: { date_geq: "${dayOf(now - 7 * DAY)}" }) { dimensions { date namespaceId } max { storedBytes } }
      si: durableObjectsInvocationsAdaptiveGroups(limit: 9000, orderBy: [sum_requests_DESC], filter: { ${f}, namespaceId_neq: "${LIMITER}" }) { dimensions { name type } sum { requests } }
      sp: durableObjectsPeriodicGroups(limit: 9000, orderBy: [sum_rowsRead_DESC], filter: { ${f}, namespaceId_neq: "${LIMITER}" }) { dimensions { name } sum { duration rowsRead rowsWritten } }`),
    env.DIRECTORY.prepare('SELECT id, name FROM servers').all(),
  ]);
  const table = () => {
    const rows = new Map();
    return { rows, add(key, id, n) { if (!rows.has(key)) rows.set(key, {}); const o = rows.get(key); o[id] = (o[id] || 0) + n; } };
  };
  const usage = (t, key, s) => { t.add(key, 'do_duration', s.duration); t.add(key, 'do_reads', s.rowsRead); t.add(key, 'do_writes', s.rowsWritten); };
  const parts = table(), servers = table();
  for (const x of r.i) parts.add(partOf(x.dimensions.namespaceId), 'do_requests', billable(x.dimensions.type, x.sum.requests));
  for (const x of r.p) usage(parts, partOf(x.dimensions.namespaceId), x.sum);
  const now_ = new Map(r.s.map((x) => [x.dimensions.namespaceId, x.max.storedBytes])); // (in order of date: the last one counts)
  for (const [ns, bytes] of now_) parts.add(partOf(ns), 'do_storage', bytes / 1e9);
  const names = new Map(results.map((s) => [s.id, s.name]));
  const server = (name) => SERVER.exec(name || '')?.[1];
  for (const x of r.si) { const id = server(x.dimensions.name); if (id) servers.add(id, 'do_requests', billable(x.dimensions.type, x.sum.requests)); }
  for (const x of r.sp) { const id = server(x.dimensions.name); if (id) usage(servers, id, x.sum); }
  return {
    parts: [...parts.rows].map(([id, use]) => ({ id, use })),
    servers: [...servers.rows].map(([id, use]) => ({ name: names.get(id) ?? null, use })),
  };
});

/* ---------- speed, errors and slow spells ---------- */

const median = (list) => { const s = list.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };
const ms = (us) => (us == null ? null : Math.round(us / 100) / 10);
const FAILED = 'status_notin: ["success", "clientDisconnected", "responseStreamDisconnected"]'; // (someone closing the page isn't a failure)

const timeline = (env, id, now) => keep(`range:${id}`, 60, async () => {
  const { span, step, dim, zone: zdim } = RANGES[id];
  const from = Math.ceil((now - span) / step) * step, f = `datetime_geq: "${iso(from)}"`;
  const pages = `requestSource: "eyeball"`; // what visitors and mods got; the rest is the Worker's own fetches and cache lookups, whose misses are logged as 504
  const [a, z] = await Promise.all([
    account(env, `
      w: workersInvocationsAdaptive(limit: 1000, filter: { ${f} }) { dimensions { ${dim} } sum { requests } quantiles { requestDurationP50 requestDurationP95 cpuTimeP99 } }
      bad: workersInvocationsAdaptive(limit: 3000, filter: { ${f}, ${FAILED} }) { dimensions { ${dim} status } sum { requests } }
      v: workersInvocationsAdaptive(limit: 9000, orderBy: [${dim}_ASC], filter: { ${f}, eventType: "fetch" }) { dimensions { ${dim} scriptVersion } sum { requests } }
      p: durableObjectsInvocationsAdaptiveGroups(limit: 5000, filter: { ${f}, type_in: ["http", "jsrpc"] }) { dimensions { ${dim} namespaceId } sum { requests } quantiles { wallTimeP75 } }
      d: d1AnalyticsAdaptiveGroups(limit: 1000, filter: { ${f} }) { dimensions { ${dim} } quantiles { queryBatchTimeMsP95 } }`),
    zone(env, `
      bad: httpRequestsAdaptiveGroups(limit: 5000, filter: { ${f}, ${pages}, edgeResponseStatus_geq: 500 }) { count dimensions { ${zdim} } }
      paths: httpRequestsAdaptiveGroups(limit: 300, orderBy: [count_DESC], filter: { ${f}, ${pages}, edgeResponseStatus_geq: 500 }) { count dimensions { edgeResponseStatus clientRequestPath } }`)
      .catch((err) => { console.warn('performance: the zone:', err.message); return null; }),
  ]);
  const at = new Map();
  for (let t = from; t <= now; t += step) at.set(t, { t, requests: 0, p50: null, p95: null, cpu99: null, d1: null, failed: 0, memory: 0, pages: 0, parts: {} });
  const point = (x, d = dim) => { const t = unix(x.dimensions[d]); return at.get(t - (t % step)); };
  for (const x of a.w) { const o = point(x); if (o) Object.assign(o, { requests: x.sum.requests, p50: ms(x.quantiles.requestDurationP50), p95: ms(x.quantiles.requestDurationP95), cpu99: ms(x.quantiles.cpuTimeP99) }); }
  for (const x of a.bad) { const o = point(x); if (o) { o.failed += x.sum.requests; if (x.dimensions.status === 'exceededMemory') o.memory += x.sum.requests; } }
  for (const x of z?.bad || []) { const o = point(x, zdim); if (o) o.pages += x.count; }
  for (const x of a.p) { const o = point(x); const part = partOf(x.dimensions.namespaceId); if (o && x.sum.requests >= 10 && !HOLDS.has(part)) o.parts[part] = ms(x.quantiles.wallTimeP75); }
  for (const x of a.d) { const o = point(x); if (o) o.d1 = x.quantiles.queryBatchTimeMsP95; }
  const points = [...at.values()];
  // a version's first requests are when it went live; the ones already there at the start came before
  const seen = new Set(), deploys = new Map();
  for (const x of a.v) {
    const t = unix(x.dimensions[dim]), v = x.dimensions.scriptVersion;
    if (seen.has(v)) continue;
    seen.add(v);
    if (t > from) deploys.set(t, (deploys.get(t) || 0) + 1);
  }
  // (over a month nearly every point has one, which tells nothing)
  const live = step > HOUR ? [] : [...deploys].map(([t, n]) => ({ t, n }));
  return {
    from, step, deploys: live, spells: spells(points, live, step),
    points: points.map(({ parts, cpu99, d1, ...rest }) => rest),
    paths: z ? group(z.paths) : null,
  };
});

// Failed addresses, those that differ only in what they're for put together: one texture of hundreds says nothing by itself.
export function group(rows) {
  const by = new Map();
  for (const { count, dimensions: { edgeResponseStatus: status, clientRequestPath: path } } of rows) {
    const plain = path.replace(/\/[^/]*\.(png|webp|jpg|json|jar|js|css)$/, '/*.$1').replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}|\/[0-9a-f]{16,}|\/\d+(?=\/|$)/gi, '/*');
    const key = `${status} ${plain}`;
    if (!by.has(key)) by.set(key, { status, path: plain, n: 0 });
    by.get(key).n += count;
  }
  return [...by.values()].sort((a, b) => b.n - a.n).slice(0, 8);
}

// When the site was slow or failing, newest first, and what was different then. A point is slow when its slowest twentieth took half as
// long again as usual (the range's median) and 150 ms more, and failing when at least 5 requests and 1% of them failed. Points next to each
// other, or one apart, are one spell. `why` is what stood out, most telling first: it happened at the same time, which isn't proof.
export function spells(points, deploys, step) {
  const busy = points.filter((p) => p.requests >= 20);
  if (busy.length < 8) return [];
  const usual = median(busy.map((p) => p.p95)), traffic = median(busy.map((p) => p.requests)), cpu = median(busy.map((p) => p.cpu99)), d1 = median(busy.map((p) => p.d1));
  const parts = Object.fromEntries([...new Set(busy.flatMap((p) => Object.keys(p.parts)))].map((k) => [k, median(busy.map((p) => p.parts[k]))]));
  // (a request the Worker failed is usually also a page that got a 5xx: the same failure, counted once)
  const bad = (p) => Math.max(p.failed, p.pages);
  const slow = (p) => p.p95 >= usual * 1.5 && p.p95 >= usual + 150;
  const failing = (p) => bad(p) >= 5 && bad(p) >= p.requests * 0.01;
  const out = [];
  for (const p of busy) {
    if (!slow(p) && !failing(p)) continue;
    const last = out.at(-1);
    if (last && p.t - last.at(-1).t <= 2 * step) last.push(p); else out.push([p]);
  }
  return out.map((list) => {
    const from = list[0].t, to = list.at(-1).t + step, peak = list.reduce((a, b) => (b.p95 > a.p95 ? b : a));
    const sum = (get) => list.reduce((n, p) => n + get(p), 0), top = (get) => Math.max(0, ...list.map((p) => get(p) || 0));
    const why = [];
    const memory = sum((p) => p.memory);
    if (memory) why.push({ what: 'memory', n: memory });
    const shipped = deploys.filter((d) => d.t >= from - step && d.t < to).reduce((n, d) => n + d.n, 0);
    if (shipped && step <= HOUR) why.push({ what: 'deploy', n: shipped });
    const times = top((p) => p.requests) / traffic;
    if (times >= 1.8) why.push({ what: 'traffic', times });
    const slowest = Object.entries(parts).map(([part, was]) => ({ part, was, ms: top((p) => p.parts[part]) })).filter((x) => x.was > 0 && x.ms >= x.was * 2 && x.ms >= x.was + 50).sort((a, b) => b.ms / b.was - a.ms / a.was)[0];
    if (slowest) why.push({ what: 'part', ...slowest });
    if (d1 > 0 && top((p) => p.d1) >= d1 * 3 && top((p) => p.d1) >= 20) why.push({ what: 'd1', ms: top((p) => p.d1), was: d1 });
    if (cpu > 0 && top((p) => p.cpu99) >= cpu * 2 && top((p) => p.cpu99) >= 50) why.push({ what: 'cpu', ms: top((p) => p.cpu99), was: cpu });
    return { from, to, slow: list.some(slow), p95: peak.p95, usual, failed: sum(bad), requests: sum((p) => p.requests), why };
  }).reverse().slice(0, 20);
}

/* ---------- the limits on one request or object, over the last 24 hours ---------- */

// The most that was reached, and how often a limit was passed. Past one of these a request fails, whatever is left of the month's
// allowances. Always the last 24 hours, whichever range the charts show, so one bad day a week ago doesn't look like trouble now.
const lastDay = (env, now) => keep('limits', 60, async () => {
  const f = `datetime_geq: "${iso(now - DAY)}"`;
  // Which server's object had the highest reading. Asked for by itself, so the limits still show if only this can't be read.
  const highest = account(env, `one: durableObjectsPeriodicGroups(limit: 9000, orderBy: [sum_rowsRead_DESC], filter: { ${f}, namespaceId_neq: "${LIMITER}" }) { dimensions { name namespaceId } max { memoryUsageBytes } }`)
    .then((x) => x.one, (err) => { console.warn('performance: whose memory:', err.message); return []; });
  const r = await account(env, `
    top: workersInvocationsAdaptive(limit: 1, filter: { ${f} }) { max { cpuTime } }
    out: workersInvocationsAdaptive(limit: 10, filter: { ${f}, status_in: ["exceededMemory", "exceededResources"] }) { dimensions { status } sum { requests } }
    mem: durableObjectsPeriodicGroups(limit: 100, filter: { ${f} }) { dimensions { namespaceId } max { memoryUsageBytes } sum { exceededMemoryErrors exceededCpuErrors } }`);
  // Cloudflare measures the memory of a whole isolate, which can hold several objects of one class: the server named is the one whose
  // object the highest reading came from, not necessarily what filled it.
  const top = r.mem.map((x) => ({ ns: x.dimensions.namespaceId, bytes: x.max.memoryUsageBytes })).sort((x, y) => y.bytes - x.bytes)[0];
  const id = top && (await highest).filter((x) => x.dimensions.namespaceId === top.ns).sort((x, y) => y.max.memoryUsageBytes - x.max.memoryUsageBytes)
    .map((x) => SERVER.exec(x.dimensions.name || '')?.[1])[0];
  const server = id ? await env.DIRECTORY.prepare('SELECT name FROM servers WHERE id = ?').bind(id).first('name') : null;
  const ranOut = (status) => r.out.filter((x) => x.dimensions.status === status).reduce((n, x) => n + x.sum.requests, 0);
  return {
    cpu: ms(r.top[0]?.max.cpuTime ?? 0),
    memory: top ? { part: partOf(top.ns), bytes: top.bytes, server } : null,
    worker_memory: ranOut('exceededMemory'),
    object_memory: r.mem.reduce((n, x) => n + x.sum.exceededMemoryErrors, 0),
    out_of_cpu: r.mem.reduce((n, x) => n + x.sum.exceededCpuErrors, 0) + ranOut('exceededResources'),
  };
});

/* ---------- right now ---------- */

const lastHour = (env, now) => keep('now', 60, async () => {
  // (the last two minutes aren't all in yet)
  const to = now - 120, one = 'sum { requests } quantiles { requestDurationP50 requestDurationP95 }';
  const span = (from, until, more = '') => `limit: 1, filter: { datetime_geq: "${iso(from)}", datetime_lt: "${iso(until)}"${more} }`;
  const r = await account(env, `
    hour: workersInvocationsAdaptive(${span(to - HOUR, to)}) { ${one} }
    usual: workersInvocationsAdaptive(${span(to - 7 * DAY, to)}) { ${one} }
    bad: workersInvocationsAdaptive(${span(to - HOUR, to, `, ${FAILED}`)}) { sum { requests } }
    usualBad: workersInvocationsAdaptive(${span(to - 7 * DAY, to, `, ${FAILED}`)}) { sum { requests } }`);
  const shape = (x, bad, hours) => ({ requests: (x?.sum.requests || 0) / hours, failed: (bad?.sum.requests || 0) / hours, p50: ms(x?.quantiles.requestDurationP50), p95: ms(x?.quantiles.requestDurationP95) });
  const hour = shape(r.hour[0], r.bad[0], 1), usual = shape(r.usual[0], r.usualBad[0], 168);
  return { ...hour, usual, state: health(hour, usual) };
});

// bad: 2% of requests fail, or the slowest take three times what they usually do. warn: 0.5%, or half as long again. quiet: nothing came in.
export function health(hour, usual) {
  const share = hour.requests ? hour.failed / hour.requests : 0, times = usual.p95 ? hour.p95 / usual.p95 : 1;
  if (!hour.requests) return 'quiet';
  if ((share >= 0.02 && hour.failed >= 10) || times >= 3) return 'bad';
  return (share >= 0.005 && hour.failed >= 5) || times >= 1.5 ? 'warn' : 'ok';
}

/* ---------- the page's answer ---------- */

// Every allowance, where it's heading and what that costs.
async function standings(env, now) {
  const [m, d, hours, frames] = await Promise.all([month(env, now), byDay(env, now), byHour(env, now), framesOf(env)]);
  const meters = METER_IDS.map((id) => {
    const { rate, ...frame } = frameOf(id, frames[id], hours, now);
    return { ...meter(id, d.series[id], m, now, rate), frame, growth: METERS[id].stored ? rate : null };
  });
  const total = (k) => m.price + meters.reduce((n, x) => n + x[k], 0);
  return { d, hours, meters, month: { ...m, cost: total('cost'), cost_now: total('cost_now'), cost_fast: total('cost_fast') } };
}

// Picks the timeframe an allowance's rate is worked out from, or goes back to the last seven days. Whoever was given the page may: it
// changes what the page expects, and nothing else. Someone who only sees it by a temporary link may not (src/site/insiders.js). -> { ok, meters, month }, worked out again
const mayPick = (me) => !me.until || me.own.includes('performance');
export async function changePerformance(env, me, b) {
  if (!mayPick(me)) return json({ error: 'You can look at the allowances, but not change their timeframes.' }, 403);
  if (!METER_IDS.includes(b.meter)) return json({ error: 'There’s no such allowance.' }, 400);
  const now = Math.floor(Date.now() / 1000);
  let frame = null;
  if (b.reset !== true) {
    const hour = (t) => Number.isInteger(t) && t % HOUR === 0;
    if (!hour(b.from) || !(b.to === null || hour(b.to))) return json({ error: 'A timeframe starts and ends on the hour.' }, 400);
    if (b.from < now - 32 * DAY || (b.to ?? now) > now) return json({ error: 'Pick a timeframe in the last 31 days.' }, 400);
    if ((b.to ?? now) - b.from < MIN_FRAME) return json({ error: `Pick at least ${MIN_FRAME / HOUR} hours.` }, 400);
    frame = { from: b.from, to: b.to };
  }
  // (merged by the database, so two people changing two allowances at once don't undo each other; a null takes one out)
  await env.DIRECTORY.prepare(`INSERT INTO site_settings (key, value, set_by, set_at) VALUES (?1, json_patch('{}', ?2), ?3, ?4)
    ON CONFLICT (key) DO UPDATE SET value = json_patch(site_settings.value, ?2), set_by = excluded.set_by, set_at = excluded.set_at`)
    .bind(FRAMES, JSON.stringify({ [b.meter]: frame }), me.email, now).run();
  console.log(`performance: ${me.email} set the timeframe of ${b.meter} to ${frame ? `${iso(frame.from)} – ${frame.to ? iso(frame.to) : 'now'}` : 'the last seven days'}`);
  if (!env.CF_STATS_TOKEN) return json({ ok: true });
  try {
    const { meters, month: m } = await standings(env, now);
    return json({ ok: true, meters, month: m });
  } catch (err) {
    console.error('performance:', err.message);
    return json({ error: `It’s saved, but Cloudflare didn’t give its numbers: ${err.message}. Reload the page in a minute.` }, 502);
  }
}

export async function performance(env, url, me) {
  if (!env.CF_STATS_TOKEN) return json({ error: 'There’s no Cloudflare token yet. Make one that can read the account’s analytics and billing, and save it as the CF_STATS_TOKEN secret (docs/HOW-IT-WORKS.md, “Performance”).' }, 503);
  const range = Object.hasOwn(RANGES, url.searchParams.get('range') || '') ? url.searchParams.get('range') : '24h';
  const now = Math.floor(Date.now() / 1000);
  try {
    const [{ d, hours, meters, month: m }, u, t, h, l] = await Promise.all([standings(env, now), users(env, now), timeline(env, range, now), lastHour(env, now), lastDay(env, now)]);
    const starts = monthStarts(m, hours.from);
    return json({
      at: now, me: { pick: mayPick(me) }, range, month: m, now: h, meters, hours: { ...hours, starts, before: await before(env, starts[0], hours.from) }, days: d.days, daily: d.series, users: u, timeline: t, limits: l, database: d.database,
    });
  } catch (err) {
    console.error('performance:', err.message);
    return json({ error: `Cloudflare didn’t give its numbers: ${err.message}. Try again in a minute.` }, 502);
  }
}
