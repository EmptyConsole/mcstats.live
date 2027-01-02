// The site's internal pages, for those who run it. Only the landing page's top bar links to them, for accounts that may see one
// (public/js/site/site.js). Search engines are told to keep out (the
// headers and tags here, and public/robots.txt), and anyone who isn't let in gets a plain "not authorized" (403).
//
//   GET  /internals                 on to the first page whoever asks may see
//   GET  /internals/analytics       the site's own numbers (src/site/siteanalytics.js), at /site-analytics before
//   GET  /internals/performance     how the site is doing on Cloudflare, and how much of the month's allowance is used (src/site/performance.js)
//   GET  /internals/github          who has been committing (read from GitHub by the page itself)
//   GET  /internals/servers         "Servers and limits": every server with its tier and what it has used of its limits
//   GET  /internals/servers/all        its second part, Servers: when each was made, linked and last heard from, and whether it's being deleted
//   GET  /internals/servers/partners   its third: which partners are on the front page and /join, and in what order
//   GET  /internals/servers/messages   its fourth: an email to a server's owners, whose addresses aren't shown (src/site/messages.js)
//   GET  /internals/changelog       every commit to the repository (read from GitHub by the page itself)
//   GET  /internals/roles           who may see these pages: super admins only
//   GET  /internals/link/<token>    a temporary link, made on Roles: lets a browser see every page but Roles until it runs out
//   All of them are public/internals.html, with its tabs put in here; Site analytics and GitHub stats are drawn by public/js/site/site-analytics.js,
//   Performance by public/js/site/performance.js and the others by public/js/site/internal.js. Those files are only for whoever may see a page of theirs.
//
//   GET  /api/internal/performance ?range=24h|7d|30d: see src/site/performance.js
//   POST /api/internal/performance { meter, from, to } | { meter, reset: true }   the timeframe its rate is worked out from
//   GET  /api/internal/servers     { me, week, tiers, servers: [{ id, slug, name, public, created_at, tier, limits, featured, used, updated_at, linked_at, heard_at, mod, expiry }] }
//                                  linked_at: when its mod first sent anything. mod: the version it last ran, as of the last census
//                                  exempt: its page is never deleted for being unused
//                                  expiry: where it is on the way to being deleted, null when it isn't (src/accounts/expiry.js expiryReport)
//   POST /api/internal/servers     { id, tier?, limits?: { metric: number | null }, featured?, exempt? }   null: back to its tier's own
//   GET  /api/internal/partners    { me, max, first, custom, tags, label_max, ips_max, links_max, home: [{ id, slug, name, public, ips: [{ label, address }], ips_own,
//                                  links: [{ label, url }], links_own }],
//                                  join: [{ id, slug, name, public }], servers: every public one }
//   POST /api/internal/partners    { home: [ids, all of them] } | { join: [ids, at most max] | null }   null: the front page's
//                                | { tags: bool }   whether the front page's banners say cracked or premium
//                                | { banner: { id, ips?: [{ label, address }] | null, links?: [{ label, url }] | null } }   the addresses and links on a
//                                  front page banner; null: back to its own; one left out stays as it is
//   GET, POST /api/internal/messages   see src/site/messages.js
//   GET  /api/internal/changelog   { edit, reviewed, picked } | POST { sha, tags: [] | null }   the commits' tags: src/site/changelogtags.js
//   GET  /api/internal/roles       { supers, people: [{ email, pages, edit, added_by, added_at, has_account }] }
//   POST /api/internal/roles       { email, pages: [], edit } | { email, remove: true }
//   GET  /api/internal/links       { links: [{ id, by, made_at, until }] }   the temporary links that work now; super admins only
//   POST /api/internal/links       { minutes: one of LINK_MINUTES } -> { url, until, links } | { revoke: id } -> { links }
//   GET  /api/internal/link        { until }   for a page someone has open by a temporary link: when it ends, null if it has
//
// A private server is in the list like any other, but by its name, when it was made and linked, its mod's version, when that was last heard from and what it has used of its limits only (server_usage, which its own
// object sends: src/usage/meter.js). None of its stats are here, and there's no way from here to them.
import { accountOf } from '../accounts/account.js';
import { expiryPolicy, expiryReport } from '../accounts/expiry.js';
import { isSuper } from '../accounts/roles.js';
import { cleanEmail, EMAIL_RE } from '../accounts/session.js';
import { limit, tooMany } from '../core/limiter.js';
import { tenantStub } from '../core/tenantenv.js';
import { json } from '../core/util.js';
import { GTAG } from '../pages/gtag.js';
import { cleanLimits, hasLimit, MAX_LIMIT, METRIC_IDS, METRICS, TIERS, WEEK, weekOf, weekStart } from '../usage/limits.js';
import { changelogTags, changeTags } from './changelogtags.js';
import { cleanPages, GRANTS, insider, LINK_MINUTES, linkCookie, links, newLink, postBody, revokeLink } from './insiders.js';
import { messages, sendMessage } from './messages.js';
import { bannerIps, bannerLinks, chosenPartners, cleanIps, cleanLinks, forgetPartners, IPS_KEY, IPS_MAX, JOIN_MAX, LABEL_MAX, LINKS_KEY, LINKS_MAX, ON_JOIN } from './partners.js';
import { changePerformance, performance } from './performance.js';

const ROOT = '/internals';
const TABS = { analytics: 'Site analytics', performance: 'Performance', github: 'GitHub stats', servers: 'Servers and limits', changelog: 'Changelog', roles: 'Roles' };
const PARTS = { servers: ['all', 'partners', 'messages'] }; // a page's other parts, at /internals/<page>/<part>
const SCRIPTS = { '/js/site/site-analytics.js': ['analytics', 'github'], '/js/site/performance.js': ['performance'], '/js/site/internal.js': ['servers', 'changelog', 'roles'] };
const OLD = '/site-analytics';
const WAS = '/internal'; // where they all were before: the same page at ROOT, with whatever came after
const LINK = `${ROOT}/link/`;
const MAX_PEOPLE = 50;
const now = () => Math.floor(Date.now() / 1000);
const PRIVATE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'same-origin' };

// Whether a request is for one of the pages, their address from before, or their scripts (the API is matched separately).
export const isInternalPage = (p) => [ROOT, WAS, OLD].some((r) => p === r || p.startsWith(`${r}/`) || p === `${r}.html`) || p in SCRIPTS;

// What anyone else gets: that they aren't allowed here, and nothing about what the page holds.
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function notAuthorized(url, email) {
  if (url.pathname in SCRIPTS) return new Response('Not authorized', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...PRIVATE } });
  const next = `/account?${new URLSearchParams({ next: url.pathname.startsWith(LINK) ? ROOT : url.pathname })}`;
  const what = email
    ? `<p class="site-sub">You’re signed in as <b>${esc(email)}</b>, which can’t see this page. <a href="/">Back to mcstats.live</a></p>`
    : `<p class="site-sub">This page is only for some mcstats accounts. <a href="${esc(next)}">Sign in</a> if you have one of them.</p>`;
  const html = `<!doctype html><html lang="en" data-theme="dark"><head>${GTAG}<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Not authorized · mcstats.live</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400..800&family=Jersey+15&display=swap">
<link rel="stylesheet" href="/style.css">
<script>try { if (localStorage.getItem('theme') === 'light') document.documentElement.dataset.theme = 'light'; } catch {}</script>
</head><body class="site"><main class="site-main"><section class="card site-card">
<h1 class="site-title">Not authorized</h1>${what}</section></main></body></html>`;
  return new Response(html, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', ...PRIVATE } });
}

const to = (location, status = 302) => new Response(null, { status, headers: { Location: location, ...PRIVATE } });

// For whoever is here by a temporary link: when it runs out, the page asks for itself again, and gets what they may see then. It looks
// every second rather than waiting once, since a computer that sleeps stops its timers. While it's in view it also asks every 15 seconds
// whether the link was revoked.
const untilScript = (left) => `<script>(() => {
  const end = Date.now() + ${left * 1000};
  let over = false, asked = Date.now();
  const leave = () => { if (over) return; over = true; clearInterval(timer); location.reload(); };
  const ask = async () => {
    asked = Date.now();
    try {
      const res = await fetch('/api/internal/link', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (res.status === 403 || (res.ok && !(await res.json()).until)) leave();
    } catch {}
  };
  const look = () => { if (Date.now() >= end) leave(); else if (!document.hidden && Date.now() - asked >= 15000) ask(); };
  const timer = setInterval(look, 1000);
  document.addEventListener('visibilitychange', look);
})();</script>`;

export async function internalPage(request, env, url) {
  const p = url.pathname;
  if (p.startsWith(OLD)) return to(`${ROOT}/analytics`, 301);
  if (p === WAS || p === `${WAS}.html` || p.startsWith(`${WAS}/`)) return to(ROOT + p.slice(WAS.length).replace(/^\.html$/, '') + url.search, 301);
  if (p.startsWith(LINK)) {
    const set = await linkCookie(env, p.slice(LINK.length));
    if (!set) return notAuthorized(url, (await accountOf(request, env))?.email ?? null);
    const res = to(ROOT);
    res.headers.append('Set-Cookie', set);
    return res;
  }
  const me = await insider(request, env, url);
  const refuse = async () => notAuthorized(url, me?.email ?? (await accountOf(request, env))?.email ?? null);
  if (!me) return refuse();
  let res;
  if (p in SCRIPTS) {
    if (!SCRIPTS[p].some((t) => me.pages.includes(t))) return refuse();
    res = await env.ASSETS.fetch(new Request(new URL(p, url)));
  } else {
    const [tab, part = '', ...more] = p.startsWith(`${ROOT}/`) ? p.slice(ROOT.length + 1).split('/') : [''];
    if (!Object.hasOwn(TABS, tab) || more.length || (part && !PARTS[tab]?.includes(part))) return to(`${ROOT}/${me.pages[0]}`);
    if (!me.pages.includes(tab)) return refuse();
    const tabs = me.pages.map((t) => `<a href="${ROOT}/${t}"${t === tab ? ' aria-current="page"' : ''}>${TABS[t]}</a>`).join('');
    const script = Object.keys(SCRIPTS).find((s) => SCRIPTS[s].includes(tab));
    res = new HTMLRewriter()
      .on('title', { element(e) { e.setInnerContent(`${TABS[tab]} · mcstats.live`); } })
      .on('body', { element(e) { e.setAttribute('data-tab', tab); if (part) e.setAttribute('data-part', part); } })
      .on('#internal-tabs', { element(e) { e.setInnerContent(tabs, { html: true }); } })
      .on('head', { element(e) { e.append(`<script src="${script}" defer></script>${me.until ? untilScript(Math.max(1, me.until - now())) : ''}`, { html: true }); } })
      .transform(await env.ASSETS.fetch(new Request(new URL(ROOT, url))));
  }
  const out = new Response(res.body, res);
  for (const h of ['ETag', 'Last-Modified']) out.headers.delete(h); // (the page isn't the same for everyone)
  for (const [k, v] of Object.entries(PRIVATE)) out.headers.set(k, v);
  return out;
}

/* ---------- servers and limits ---------- */

const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };
const COLS = `s.id, s.slug, s.name, s.public, s.created_at, s.linked_at, l.tier, l.limits, l.featured, l.exempt, u.data, u.updated_at, c.data AS census,
  (SELECT MAX(json_extract(h.data, '$.heard')) FROM server_usage h WHERE h.server_id = s.id) AS heard
  FROM servers s LEFT JOIN server_limits l ON l.server_id = s.id LEFT JOIN server_usage u ON u.server_id = s.id AND u.week = ?1
  LEFT JOIN server_census c ON c.server_id = s.id`;
// When a server's mod last sent anything (unix seconds), 0 if it never has, null if the server hasn't said yet. Its ten-minute report
// says (src/usage/meter.js; the newest of any week's, since a new week starts with none), and so does the site's census, which is older.
function heardAt(heard, census) {
  const said = [heard, census && 'last_upload_at' in census ? census.last_upload_at || census.first_upload_at || 0 : null].filter(Number.isFinite);
  return said.length ? Math.max(...said) : null;
}
const usedOf = (data) => data && Object.fromEntries(Object.entries(data).filter(([k]) => k !== 'heard'));
const row = (r) => ({
  id: r.id, slug: r.slug, name: r.name, public: !!r.public, created_at: r.created_at, linked_at: r.linked_at ?? null, mod: parsed(r.census)?.mod?.version ?? null,
  tier: r.tier === 'partner' ? 'partner' : 'basic', limits: cleanLimits(r.limits), featured: !!r.featured,
  used: usedOf(parsed(r.data)), updated_at: r.updated_at ?? null, heard_at: heardAt(r.heard, parsed(r.census)),
});

// Rows with whether each is queued for deletion. Only a server's own object knows, so the ones that could be are asked: those never
// linked, and those not heard from for a week. One that doesn't answer says { failed: true }.
async function withExpiry(env, results) {
  const policy = await expiryPolicy(env), t = now();
  return Promise.all(results.map(async (r) => {
    const out = { ...row(r), exempt: r.exempt == null ? r.slug === env.LEGACY_SLUG : !!r.exempt, expiry: null };
    if (r.linked_at != null && (out.heard_at || r.linked_at) > t - 7 * 86400) return out;
    try {
      out.expiry = expiryReport(await tenantStub(env, r.id).expiryFacts(), r.created_at, policy, t);
    } catch (err) {
      console.error(`internal: asking ${r.slug}:`, err.message);
      out.expiry = { failed: true };
    }
    return out;
  }));
}

async function servers(env, me) {
  const week = weekOf(now());
  const { results } = await env.DIRECTORY.prepare(`SELECT ${COLS} WHERE s.closed_at IS NULL ORDER BY s.created_at`).bind(week).all();
  return {
    me: { email: me.email, edit: me.edit }, week: { from: weekStart(week), resets: weekStart(week) + WEEK },
    metrics: METRIC_IDS.map((id) => ({ id, stored: !!METRICS[id].stored })),
    tiers: Object.fromEntries(TIERS.map((t) => [t, Object.fromEntries(METRIC_IDS.map((k) => [k, METRICS[k][t]]))])),
    servers: await withExpiry(env, results),
  };
}

async function changeServer(env, me, b) {
  if (!me.edit) return json({ error: 'You can look at servers’ limits, but not change them.' }, 403);
  const week = weekOf(now());
  const find = () => env.DIRECTORY.prepare(`SELECT ${COLS} WHERE s.id = ?2 AND s.closed_at IS NULL`).bind(week, String(b.id || '')).first();
  const found = await find();
  if (!found) return json({ error: 'That server is gone. Reload the page.' }, 404);
  const was = row(found);
  if (b.tier !== undefined && !TIERS.includes(b.tier)) return json({ error: 'The tier is basic or partner.' }, 400);
  if (b.featured !== undefined && typeof b.featured !== 'boolean') return json({ error: 'expected featured: true or false' }, 400);
  if (b.exempt !== undefined && typeof b.exempt !== 'boolean') return json({ error: 'expected exempt: true or false' }, 400);
  const limits = { ...was.limits };
  if (b.limits !== undefined) {
    if (!b.limits || typeof b.limits !== 'object' || Array.isArray(b.limits)) return json({ error: 'expected limits' }, 400);
    for (const [k, v] of Object.entries(b.limits)) {
      if (!METRIC_IDS.includes(k)) return json({ error: `There’s no limit called ${String(k).slice(0, 40)}.` }, 400);
      if (v !== null && !hasLimit(k)) return json({ error: 'Hours played has no limit.', field: k }, 400);
      if (v === null) { delete limits[k]; continue; }
      if (!Number.isInteger(v) || v < 0 || v > MAX_LIMIT) return json({ error: 'A limit is a whole number, 0 or more.', field: k }, 400);
      limits[k] = v;
    }
  }
  const tier = b.tier ?? was.tier, featured = b.featured ?? was.featured;
  // its banner has its name, description and address on it, which are for its own members only while it's private
  if (featured && !was.featured && !was.public) return json({ error: 'A private server can’t be on the home page. Its owner has to make it public first.' }, 409);
  await env.DIRECTORY.prepare(
    `INSERT INTO server_limits (server_id, tier, limits, featured, position, set_by, set_at)
     VALUES (?1, ?2, ?3, ?4, CASE WHEN ?4 THEN (SELECT COALESCE(MAX(position), 0) + 1 FROM server_limits) ELSE 0 END, ?5, ?6)
     ON CONFLICT (server_id) DO UPDATE SET tier = excluded.tier, limits = excluded.limits,
       position = CASE WHEN excluded.featured AND NOT server_limits.featured THEN excluded.position ELSE server_limits.position END,
       featured = excluded.featured, set_by = excluded.set_by, set_at = excluded.set_at`
  ).bind(was.id, tier, JSON.stringify(limits), featured ? 1 : 0, me.email, now()).run();
  // its own object first: that's what the sweep goes by, so the page never says it's exempt when it isn't
  const exempt = found.exempt == null ? was.slug === env.LEGACY_SLUG : !!found.exempt;
  if (b.exempt !== undefined && b.exempt !== exempt) {
    try {
      await tenantStub(env, was.id).setExempt(b.exempt);
    } catch (err) {
      console.error(`internal: exempting ${was.slug}:`, err.message);
      return json({ error: 'Whether it’s exempt from deletion couldn’t be changed. Try again.' }, 502);
    }
    await env.DIRECTORY.prepare('UPDATE server_limits SET exempt = ? WHERE server_id = ?').bind(b.exempt ? 1 : 0, was.id).run();
    console.log(`internal: ${me.email} made ${was.slug} ${b.exempt ? 'exempt from deletion' : 'no longer exempt from deletion'}`);
  }
  forgetPartners();
  console.log(`internal: ${me.email} set ${was.slug} to ${tier}, limits ${JSON.stringify(limits)}${featured ? ', on the home page' : ''}`);
  // its own object goes by its copy, and answers with what it has used; one that can't be reached picks it up by itself within minutes
  if (tier !== was.tier || JSON.stringify(limits) !== JSON.stringify(was.limits)) {
    await tenantStub(env, was.id).setPlan({ tier, limits }).catch((err) => console.error(`internal: telling ${was.slug}:`, err.message));
  }
  return json({ ok: true, server: (await withExpiry(env, [await find()]))[0] });
}

/* ---------- partners: which are on the front page and /join, and in what order (src/site/partners.js) ---------- */

async function partnerLists(env, me) {
  const [{ home, join, custom, tags, ips, links }, { results }] = await Promise.all([
    chosenPartners(env), env.DIRECTORY.prepare('SELECT id, slug, name, public FROM servers WHERE closed_at IS NULL AND public = 1 ORDER BY name COLLATE NOCASE').all(),
  ]);
  const plain = (list) => list.map((r) => ({ id: r.id, slug: r.slug, name: r.name, public: !!r.public && !r.closed_at }));
  const theirs = await bannerIps(env, home, ips), linked = bannerLinks(home, links);
  return { me: { email: me.email, edit: me.edit }, max: JOIN_MAX, first: ON_JOIN, custom, tags,
    label_max: LABEL_MAX, ips_max: IPS_MAX, links_max: LINKS_MAX,
    home: plain(home).map((s, i) => ({ ...s, ips: theirs[i].ips, ips_own: theirs[i].own, links: linked[i].links, links_own: linked[i].own })), join: plain(join), servers: plain(results) };
}

async function changePartners(env, me, b) {
  if (!me.edit) return json({ error: 'You can look at the partners, but not change them.' }, 403);
  const ids = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string') && new Set(v).size === v.length;
  const lists = await partnerLists(env, me);
  if (b.home !== undefined) {
    if (!ids(b.home)) return json({ error: 'expected home: a list of servers' }, 400);
    if (b.home.length !== lists.home.length || !lists.home.every((s) => b.home.includes(s.id))) return json({ error: 'The partners on the front page changed meanwhile. Reload the page.' }, 409);
    if (b.home.length) await env.DIRECTORY.batch(b.home.map((id, i) => env.DIRECTORY.prepare('UPDATE server_limits SET position = ? WHERE server_id = ?').bind(i + 1, id)));
  } else if (b.tags !== undefined) {
    if (typeof b.tags !== 'boolean') return json({ error: 'expected tags: true or false' }, 400);
    await env.DIRECTORY.prepare("INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('partner_tags', ?1, ?2, ?3) ON CONFLICT (key) DO UPDATE SET value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at")
      .bind(b.tags ? '1' : '0', me.email, now()).run();
  } else if (b.banner !== undefined) {
    const { id, ips, links } = b.banner ?? {};
    if (typeof id !== 'string' || (ips === undefined && links === undefined)) return json({ error: 'expected banner: a server’s id, and its addresses or links' }, 400);
    if (!lists.home.some((s) => s.id === id)) return json({ error: 'That server isn’t on the front page any more. Reload the page.' }, 409);
    // both are checked before either is saved
    const changes = [];
    for (const [key, list, clean] of [[IPS_KEY, ips, cleanIps], [LINKS_KEY, links, cleanLinks]]) {
      if (list === undefined) continue;
      if (list === null) {
        changes.push(env.DIRECTORY.prepare('DELETE FROM site_settings WHERE key = ?').bind(key + id));
        continue;
      }
      const { error, ...good } = clean(list);
      if (error) return json({ error }, 400);
      changes.push(env.DIRECTORY.prepare('INSERT INTO site_settings (key, value, set_by, set_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (key) DO UPDATE SET value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at')
        .bind(key + id, JSON.stringify(Object.values(good)[0]), me.email, now()));
    }
    await env.DIRECTORY.batch(changes);
  } else if (b.join === null) {
    await env.DIRECTORY.prepare("DELETE FROM site_settings WHERE key = 'join_partners'").run();
  } else {
    if (!ids(b.join)) return json({ error: 'expected join: a list of servers' }, 400);
    if (b.join.length > JOIN_MAX) return json({ error: `Only ${JOIN_MAX} fit on that page.` }, 400);
    // (one that's there already may stay, and be moved, while it's private: it just doesn't show)
    const can = new Set([...lists.servers, ...lists.home.filter((s) => s.public), ...lists.join].map((s) => s.id));
    if (!b.join.every((id) => can.has(id))) return json({ error: 'Only a public server can be there.' }, 409);
    await env.DIRECTORY.prepare("INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('join_partners', ?1, ?2, ?3) ON CONFLICT (key) DO UPDATE SET value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at")
      .bind(JSON.stringify(b.join), me.email, now()).run();
  }
  forgetPartners();
  console.log(b.tags !== undefined ? `internal: ${me.email} turned the partners' cracked/premium tags ${b.tags ? 'on' : 'off'}`
    : b.banner !== undefined ? `internal: ${me.email} changed ${b.banner.id}'s banner: ${JSON.stringify({ ips: b.banner.ips, links: b.banner.links })}`
    : `internal: ${me.email} set the partners on ${b.home ? 'the front page' : '/join'} to ${JSON.stringify(b.home ?? b.join)}`);
  return json({ ok: true, ...(await partnerLists(env, me)) });
}

/* ---------- roles ---------- */

async function people(env) {
  const { results } = await env.DIRECTORY.prepare(
    `SELECT i.email, i.pages, i.edit, i.added_by, i.added_at, (a.id IS NOT NULL) AS has_account
     FROM internal_access i LEFT JOIN accounts a ON a.email = i.email ORDER BY i.added_at, i.email`
  ).all();
  return {
    supers: String(env.SUPER_ADMIN_EMAIL || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
    people: results.map((r) => ({ ...r, pages: cleanPages(r.pages), edit: !!r.edit, has_account: !!r.has_account })),
  };
}

async function changeRole(env, me, b) {
  const email = cleanEmail(b.email);
  if (!EMAIL_RE.test(email)) return json({ error: 'That isn’t an email address.', field: 'email' }, 400);
  if (isSuper(env, { email })) return json({ error: 'Super admins can always see and change everything here.', field: 'email' }, 400);
  if (b.remove === true) {
    await env.DIRECTORY.prepare('DELETE FROM internal_access WHERE email = ?').bind(email).run();
    console.log(`internal: ${me.email} took ${email} off`);
    return json({ ok: true, ...(await people(env)) });
  }
  if (!Array.isArray(b.pages) || !b.pages.every((p) => GRANTS.includes(p))) return json({ error: 'expected pages' }, 400);
  const pages = cleanPages(b.pages);
  if (!pages.length) return json({ error: 'Pick at least one page, or remove the account.', field: 'pages' }, 400);
  const edit = b.edit === true && pages.includes('servers');
  const have = await env.DIRECTORY.prepare('SELECT (SELECT COUNT(*) FROM internal_access) AS n, EXISTS (SELECT 1 FROM internal_access WHERE email = ?) AS there').bind(email).first();
  if (!have.there && have.n >= MAX_PEOPLE) return json({ error: `At most ${MAX_PEOPLE} accounts.` }, 409);
  await env.DIRECTORY.prepare('INSERT INTO internal_access (email, pages, edit, added_by, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (email) DO UPDATE SET pages = excluded.pages, edit = excluded.edit')
    .bind(email, pages.join(','), edit ? 1 : 0, me.email, now()).run();
  console.log(`internal: ${me.email} gave ${email} ${pages.join(', ')}${edit ? ' (may change servers)' : ''}`);
  return json({ ok: true, ...(await people(env)) });
}

async function makeLink(env, me, b, url) {
  if (b.revoke !== undefined) {
    if (typeof b.revoke !== 'string' || !/^[0-9a-f]{64}$/.test(b.revoke)) return json({ error: 'expected revoke: a link’s id' }, 400);
    await revokeLink(env, b.revoke);
    console.log(`internal: ${me.email} revoked a link`);
    return json({ ok: true, links: await links(env) });
  }
  if (!LINK_MINUTES.includes(b.minutes)) return json({ error: 'Pick how long the link works.' }, 400);
  const made = await newLink(env, me.email, b.minutes);
  if (!made) return json({ error: 'There are too many active links. Revoke one first.' }, 409);
  const { token, until } = made;
  console.log(`internal: ${me.email} made a link for ${b.minutes} minutes`);
  return json({ ok: true, url: `${url.origin}${LINK}${token}`, until, links: await links(env) });
}

export async function handleInternal(request, env, url) {
  const me = await insider(request, env, url);
  const what = url.pathname.slice('/api/internal/'.length);
  const known = ['performance', 'servers', 'partners', 'messages', 'changelog', 'roles', 'links'].includes(what);
  // (Partners and Messages are parts of Servers and limits: whoever sees that sees them; the links are made on Roles)
  if (!me || (known && !me.pages.includes({ partners: 'servers', messages: 'servers', links: 'roles' }[what] ?? what))) return json({ error: 'not authorized' }, 403);
  if (what === 'link' && request.method === 'GET') return json({ until: me.until ?? null });
  if (!known) return json({ error: 'not found' }, 404);
  if (what === 'performance' && request.method === 'GET') return performance(env, url, me);
  if (request.method === 'GET' && what === 'links') return json({ links: await links(env) });
  if (request.method === 'GET') return json(await { servers, partners: partnerLists, messages, changelog: changelogTags, roles: people }[what](env, me));
  const r = await postBody(request, url, what === 'messages' ? 20_000 : undefined);
  if (r instanceof Response) return r;
  const few = await limit(env, [[`internal:${me.email}`, 120, 600]]);
  if (!few.ok) return tooMany(few.retry);
  return { performance: changePerformance, servers: changeServer, partners: changePartners, messages: sendMessage, changelog: changeTags, roles: changeRole, links: makeLink }[what](env, me, r.b, url);
}
