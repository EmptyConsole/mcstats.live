// Usage limits: how much of mcstats one server may use in a week, by its tier. They're here so that one server can't run up
// Cloudflare's bill for everyone by accident (an endless chat spammer, a bot on its pages, Liveview left open for good). Ordinary
// servers never come near them, and a partner's are high enough that reaching one means something unusual is going on.
//
// They're counted in things a server's owner knows from their own server. Each stands for what it costs underneath:
//   cache     world kept for Liveview's visitors (src/live/democopy.js), MB: Durable Object storage
//   liveview  hours the Minecraft server was connected for Liveview, however many watched: a Durable Object awake, and its messages
//   views     times one of the server's pages was opened: requests, and the database reads behind each page
//   chat      lines added to the chat log: rows written
//   log       what players said that's in the chat log now: storage. At its limit the oldest are deleted to make room (ROLL_AT)
//   players   hours played, everyone's added up: rows written, a few for each player each minute. Counted, but with no limit (null)
//   rewinds   rewinds recorded on Admin → Moderation: rows, and storage while they're kept
//
// Two tiers: Basic, and Partner. There's no paid plan (yet): which servers are partners is set by the site's operators on
// /internal/servers (src/site/internal.js), where any one limit of any one server can be changed too. The DIRECTORY's server_limits
// has both; each server's own object keeps a copy in its settings (PARTNER, LIMITS), so nothing has to be looked up as it runs.
//
// What happens at a limit (src/usage/meter.js) is never that a server's stats stop: playtime, joins, deaths and advancements are
// always recorded.

export const METRICS = {
  // stored: what there is now, not what a week added up to
  cache: { stored: true, basic: 500, partner: 2_000 },
  liveview: { basic: 50, partner: 400 },
  views: { basic: 50_000, partner: 1_000_000 },
  chat: { basic: 100_000, partner: 1_000_000 },
  log: { stored: true, basic: 500_000, partner: 5_000_000 },
  players: { basic: null, partner: null },
  rewinds: { basic: 300, partner: 5_000 },
};
export const METRIC_IDS = Object.keys(METRICS);
// Some are only counted: null for a limit is none, shown as ∞, and a server can't be given one of its own.
export const hasLimit = (id) => METRICS[id]?.basic != null;
export const TIERS = ['basic', 'partner'];
export const NEAR = 0.9; // of a limit: when its admins are first told
// The chat log makes room for itself: once what players said fills this much of its limit (all of it), the oldest of it is deleted as more
// comes in (src/usage/meter.js rollLog). Deleting can't be undone, so it waits this long after it came to a server, or after the
// server's limit was lowered: its owner has had the email at 90% by then, and can switch it off or export the log.
export const ROLL_AT = 1;
export const ROLL_WAIT = 7 * 86400;
export const MAX_LIMIT = 1_000_000_000;
export const MB = 1e6;

// The partners there were when this was made (directory-migrations/0020_usage_limits.sql puts them in the directory). A server's own
// object starts without knowing its tier, and until it has looked it up it must not take one of these for Basic: the rewinds
// past a Basic server's few would be deleted.
const FIRST_PARTNERS = new Set(['83bcd760c3c433c9', '781d18e6a1dc8825']);

// PARTNER in a server's settings: '1' a partner, '0' Basic, missing until its object has asked the directory.
export const isPartner = (partner, id) => partner === '1' || (partner == null && FIRST_PARTNERS.has(id));
export const tierOf = (settings, id) => (isPartner(settings?.PARTNER, id) ? 'partner' : 'basic');

// A server's own limits, where they differ from its tier's: { metric: number }. Anything that isn't one is dropped.
export function cleanLimits(v) {
  let o = v;
  if (typeof v === 'string') try { o = JSON.parse(v); } catch { o = null; }
  return Object.fromEntries(METRIC_IDS.filter((k) => hasLimit(k) && Number.isFinite(o?.[k]) && o[k] >= 0 && o[k] <= MAX_LIMIT).map((k) => [k, Math.round(o[k])]));
}
export const limitsOf = (tier, own) => ({ ...Object.fromEntries(METRIC_IDS.map((k) => [k, METRICS[k][tier]])), ...cleanLimits(own) });

// Weeks run from Monday, 00:00 UTC, for every server alike. -> its first day, 'YYYY-MM-DD'
export const dayOf = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
export const weekOf = (ts) => dayOf(ts - ((Math.floor(ts / 86400) + 3) % 7) * 86400);
export const weekStart = (week) => Date.parse(`${week}T00:00:00Z`) / 1000;
export const WEEK = 7 * 86400;

// How full a limit is: '' fine, 'near' from 90%, 'over' at it or past it. A limit of 0 is off altogether, so it's always reached; null is no limit.
export const levelOf = (used, limit) => (limit == null ? '' : used >= limit ? 'over' : used >= limit * NEAR ? 'near' : '');

// How to reach us, wherever a limit is mentioned
export const CONTACT = { discord: 'emptyconsolegamedev', email: 'consoleempty@gmail.com' };
