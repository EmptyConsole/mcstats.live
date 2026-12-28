// Website analytics, kept in our own database (no outside service). The page reports each view
// and, once a minute while it's open and visible, a minute on the page it shows:
//   POST /api/hit              { page, beat?, mobile? }  (any signed-in visitor)
//   GET  /api/admin/analytics  ?days=N  the Analytics tab's Page view (admins only; who visited is never in it)
// Rows are per visitor, page and UTC day, so a busy day is still only a few hundred rows.
import { json, UUID_RE } from '../core/util.js';
import { EXTENSIONS } from '../pages/extensions.js';
import { isAdmin } from './admin.js';

// The site's own pages, and the ones extensions add (the Advancements tab's, and those marked `own` in an extension's
// layout, as the RPG tab is).
const PAGES = new Set(['home', 'chat', 'combat', 'admin', 'live', 'advancements',
  ...Object.values(EXTENSIONS).flatMap((x) => Object.entries(x.layout || {}).filter(([, page]) => page.own).map(([id]) => id))]);
const MAX_DAYS = 365;

const day = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);

function cleanPage(v) {
  if (typeof v !== 'string') return null;
  if (PAGES.has(v)) return v;
  const m = v.match(/^player:(.+)$/);
  return m && UUID_RE.test(m[1]) ? `player:${m[1].toLowerCase()}` : null;
}

export async function recordHit(request, env, who) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const email = who?.email?.toLowerCase();
  if (!email) return json({ ok: true });
  const text = await request.text();
  if (text.length > 512) return json({ error: 'too big' }, 413);
  let b;
  try { b = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
  const page = cleanPage(b?.page);
  if (!page) return json({ error: 'bad page' }, 400);
  const now = Math.floor(Date.now() / 1000);
  const beat = b.beat === true;
  await env.DB.prepare(
    `INSERT INTO site_visits (day, visitor, page, views, minutes, mobile, last_ts) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (day, visitor, page) DO UPDATE SET
       views = views + excluded.views, minutes = minutes + excluded.minutes,
       mobile = max(mobile, excluded.mobile), last_ts = excluded.last_ts`
  ).bind(day(now), email, page, beat ? 0 : 1, beat ? 1 : 0, b.mobile ? 1 : 0, now).run();
  return json({ ok: true });
}

// The Page view of Admin → Analytics. Each visitor is a number in the answer, never their email or name: admins see how
// many came and what they looked at, not who. (rows: { day, v, page, views, minutes, mobile }; visitors[v]: { first, admin },
// the day they first visited and whether they're one of this server's admins, for "Leave out admins".)
export async function analytics(env, url, who) {
  if (!isAdmin(env, who)) return json({ error: 'forbidden' }, 403);
  const days = Math.min(MAX_DAYS, Math.max(1, Number(url.searchParams.get('days')) || 30));
  const now = Math.floor(Date.now() / 1000);
  const from = day(now - (days - 1) * 86400);
  const db = env.DB;
  const [rows, firsts, players, admins] = await db.batch([
    db.prepare('SELECT day, visitor, page, views, minutes, mobile FROM site_visits WHERE day >= ?').bind(from),
    db.prepare('SELECT visitor, MIN(day) AS first FROM site_visits WHERE visitor IN (SELECT DISTINCT visitor FROM site_visits WHERE day >= ?) GROUP BY visitor').bind(from),
    db.prepare(`SELECT DISTINCT p.uuid, p.name FROM players p
                WHERE p.uuid IN (SELECT DISTINCT substr(page, 8) FROM site_visits WHERE day >= ? AND page LIKE 'player:%')`).bind(from),
    // this server's admins (and owners), for "Leave out admins"
    db.prepare('SELECT email FROM user_perms WHERE admin = 1'),
  ]);
  const adminSet = new Set(admins.results.map((r) => r.email.toLowerCase()));
  const index = new Map();
  const visitors = [];
  for (const r of firsts.results) {
    index.set(r.visitor, visitors.length);
    visitors.push({ first: r.first, admin: adminSet.has(String(r.visitor).toLowerCase()) });
  }
  return json({
    days, from, today: day(now),
    rows: rows.results.map((r) => ({ day: r.day, v: index.get(r.visitor), page: r.page, views: r.views, minutes: r.minutes, mobile: r.mobile })),
    visitors,
    players: Object.fromEntries(players.results.map((r) => [r.uuid, r.name])),
  });
}
