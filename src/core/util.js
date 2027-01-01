export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// A piece of an address with its %-escapes read, or '' when they don't spell anything ("%E0%A4"): decodeURIComponent
// throws on those, and an address anyone can type is answered with "not found", not an error of ours.
export function decoded(piece) {
  try { return decodeURIComponent(piece); } catch { return ''; }
}

// For the mod's endpoints: null once its key for this server was checked (src/core/tenant.js sets INGEST_OK on
// the server's env), otherwise the 401 to send.
export const ingestDenied = (env) => (env.INGEST_OK === true ? null : json({ error: 'unauthorized' }, 401));

// The headers a Liveview asset is served with, from its name (<sha256>.png or .json). What it is comes from its name and never from
// the server's mod: anyone can make a server and connect a mod of their own, and a file it called HTML would be a page on
// the site's own address, able to do anything as whoever opened it.
export const assetHeaders = (name) => ({
  'Content-Type': name.endsWith('.png') ? 'image/png' : 'application/json', 'X-Content-Type-Options': 'nosniff',
});

// A time zone by location, the way browsers name them ("America/Los_Angeles", "Europe/London", "UTC"): its
// canonical spelling, or null when it isn't one. Abbreviations and fixed offsets ("PST", "+08:00") aren't taken:
// they don't follow a place's clock changes.
export function cleanTz(v) {
  if (typeof v !== 'string') return null;
  const name = v.trim();
  if (name.length > 64) return null;
  if (/^(utc|etc\/utc)$/i.test(name)) return 'UTC';
  if (!/^[A-Za-z][A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$/.test(name) || /^etc\//i.test(name)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

// InteractiveChat (a Paper plugin) swaps a player's [i], [inv] and the like for a marker of its own,
// <chat=<uuid>:[i]:>, and a mention (@Name) for <chat=<uuid>:<IC^@Name>:>, and fills it in only as each player's client is sent the line. The mod reads the
// message before that, so the marker arrives; this puts back what the player typed (on ingest in src/stats/chat.js,
// and for lines already stored, Tenant migrations 16 and 17).
const IC_MARK_RE = /<chat=[0-9a-f-]{36}:(?:<IC\^([^<>]{0,64})>|([^<>]{0,64}?)):>/gi;
export const unmark = (s) => s.replace(IC_MARK_RE, (_, mention, typed) => mention ?? typed);

// The chat log's index by kind (chat_rare, src/core/schema.js) leaves out what most lines are, so that they cost a row less to write.
// SQLite uses it only for a query that has this condition too, word for word: one looking for deaths, advancements or server
// messages must have it, or it reads the whole log.
export const RARE = "kind NOT IN ('chat', 'say', 'emote', 'join', 'leave')";
