// Seasons split the recorded data by time; nothing is copied or deleted.
// Season 1 is everything before SEASON2_START. Season n runs from SEASONn_START up to SEASON(n+1)_START.
// Until SEASONn_START is set, season n hasn't started and has no data. These, and CURRENT_SEASON, are each
// server's own settings (src/core/tenantenv.js); a new server starts in season 1.
//
// On a network (src/stats/backends.js) a season can apply to one backend only (SEASONn_BACKEND): a survival world that's
// wiped while the lobby and creative carry on. Then that backend starts afresh at the season's start, and the others
// carry on in the season before: for them season n is the latest season that applies to them, with no break. What's
// recorded per backend (chat, deaths, time on each backend) is split that way (season.by, scopeSql); what's only
// counted for the network as a whole (the charts of who's on) goes by the seasons' dates, as on a single server.

// The season a server's main page shows; earlier ones live under /<server>/s1, /s2, …
export const currentSeason = (env) => {
  const n = Number(env.CURRENT_SEASON);
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : 1;
};

const FAR = 1e12; // "no end yet", in unix seconds (also used as the start of a season that hasn't begun)

// Unix seconds, or an ISO date like "2026-11-08T16:00:00-08:00". Empty or invalid means not set.
export function parseStart(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const t = /^\d+$/.test(s) ? Number(s) : Date.parse(s) / 1000;
  return Number.isFinite(t) ? Math.floor(t) : null;
}

const startOf = (env, n) => (n <= 1 ? 0 : parseStart(env[`SEASON${n}_START`]));
// When a season officially begins, if that's later than when its recording started (SEASONn_OPENS).
// It doesn't change what's recorded or counted; the dashboard's charts mark it as the season's start.
const opensAt = (env, n) => parseStart(env[`SEASON${n}_OPENS`]);

// The one backend season n applies to, or '' for every backend.
export const seasonBackend = (env, n) => (n <= 1 ? '' : String(env[`SEASON${n}_BACKEND`] || ''));

// For a network whose seasons don't all apply to every backend: each backend's own bounds for season n, as
// { def: [lo, hi] for every backend no season is limited to, of: { backend: [lo, hi] } }, or null when every
// season so far applies to every backend (the usual case, where the season's own lo and hi are everything).
function backendBounds(env, n) {
  const current = currentSeason(env);
  const scoped = new Set();
  for (let k = 2; k <= current; k++) if (seasonBackend(env, k)) scoped.add(seasonBackend(env, k));
  if (!scoped.size) return null;
  const now = Date.now() / 1000;
  const bounds = (b) => {
    const applies = (k) => k <= 1 || !seasonBackend(env, k) || seasonBackend(env, k) === b;
    let lo;
    if (applies(n)) {
      const start = startOf(env, n);
      lo = start != null && start <= now ? start : FAR;
    } else {
      // carrying on in the latest season before n that applies to it
      let m = n - 1;
      while (m > 1 && !(applies(m) && startOf(env, m) != null)) m--;
      lo = startOf(env, m) ?? 0;
    }
    let hi = FAR;
    for (let k = n + 1; k <= current; k++) {
      const start = startOf(env, k);
      if (applies(k) && start != null && start > lo) { hi = start; break; }
    }
    return [lo, hi];
  };
  return { def: bounds(null), of: Object.fromEntries([...scoped].map((b) => [b, bounds(b)])) };
}

// SQL for "this row is in the season" on a table that says which backend each row came from, when the season's
// bounds differ between backends (season.by): '' when they don't. tsCol in unix seconds, or ms for milliseconds.
// The numbers are worked out here and the backends' names are checked ones, so it's safe to put in a statement.
export function scopeSql(season, tsCol, backendCol, ms = false) {
  if (!season?.by) return '';
  const k = ms ? 1000 : 1;
  const span = ([lo, hi]) => `(${tsCol} >= ${lo * k} AND ${tsCol} < ${hi * k})`;
  const cases = Object.entries(season.by.of).map(([b, r]) => `WHEN '${b.replace(/[^a-z0-9_-]/g, '')}' THEN ${span(r)}`).join(' ');
  return `(CASE ${backendCol} ${cases} ELSE ${span(season.by.def)} END)`;
}

// The lower and upper bound for each row, as SQL (the same CASE), for summing time within the season: [lo, hi].
export function scopeBounds(season, backendCol) {
  if (!season?.by) return [String(season.lo), String(season.hi)];
  const pick = (i) => `(CASE ${backendCol} ${Object.entries(season.by.of).map(([b, r]) => `WHEN '${b.replace(/[^a-z0-9_-]/g, '')}' THEN ${r[i]}`).join(' ')} ELSE ${season.by.def[i]} END)`;
  return [pick(0), pick(1)];
}

// The time bounds for a request's ?season=N, as [lo, hi) in unix seconds.
// Without ?season, nothing is filtered. Returns null for a malformed season.
// On a network with seasons limited to one backend, also by (backendBounds) and span: [lo, hi) taking in every
// backend's bounds, for what's read per backend.
export function seasonFor(env, url) {
  const raw = url.searchParams.get('season');
  if (raw == null) return { n: null, lo: 0, hi: FAR, info: null };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > currentSeason(env)) return null;
  const now = Date.now() / 1000;
  const start = startOf(env, n);
  const next = startOf(env, n + 1);
  const started = start != null && start <= now;
  const ended = started && next != null && next <= now;
  const info = {
    n,
    started,
    ended,
    start: start || null, // season 1 has no set start; its data starts at the first check
    end: next, // may be in the future: the season ends then
    opens: start != null && opensAt(env, n) > start ? opensAt(env, n) : null,
    backend: seasonBackend(env, n) || null, // the one backend it applies to on a network, or null for all of them
  };
  const by = backendBounds(env, n);
  const span = by ? [Math.min(by.def[0], ...Object.values(by.of).map((r) => r[0])), Math.max(by.def[1], ...Object.values(by.of).map((r) => r[1]))] : null;
  if (!started) return by && span[0] < FAR ? { n, lo: FAR, hi: FAR, info, by, span } : { n, lo: FAR, hi: FAR, info };
  return { n, lo: start, hi: next != null && next > start ? next : FAR, info, ...(by && { by, span }) };
}

// The bounds to read rows that say their backend by: the span every backend's bounds fit in, or the season's own.
export const readSpan = (s) => (s.by ? { lo: s.span[0], hi: s.span[1] } : { lo: s.lo, hi: s.hi });

// One backend's own [lo, hi) in the season: what scopeBounds picks for its rows.
export const backendSpan = (s, backend) => (s.by ? s.by.of[backend] ?? s.by.def : [s.lo, s.hi]);

// Chat resets: at each time in CHAT_RESETS (ISO times or unix seconds, separated by commas or
// spaces) the chat log starts over. Nothing is deleted: messages from before the latest reset that
// has passed are simply no longer shown or counted, and removing the time brings them back.
// Returns the season narrowed to start at that reset, with `reset` set to it (unix seconds).
export function chatSeason(env, season) {
  const now = Date.now() / 1000;
  let reset = 0;
  // (on a network with seasons for one backend, the chat log reads every backend's span: src/stats/backends.js)
  const { lo, hi } = readSpan(season);
  for (const part of String(env.CHAT_RESETS ?? '').split(/[\s,]+/)) {
    const t = parseStart(part);
    if (t != null && t <= now && t > lo && t < hi && t > reset) reset = t;
  }
  const base = season.by ? { ...season, lo, hi } : season;
  return reset ? { ...base, lo: reset, reset } : base;
}

// [from, to] narrowed to the season.
export const clampRange = (s, from, to) => [Math.max(from, s.lo), Math.min(to, s.hi)];

export const OPEN_ENDED = (s) => s.hi >= FAR;
