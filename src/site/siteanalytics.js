// Site analytics: numbers about mcstats itself (accounts, servers, devices, the mod, the Discord bot), for the
// site's operators. Nothing on the site links to it, and anyone else is told they aren't allowed to see it.
//
//   GET  /site-analytics                 the page (public/site-analytics.html, public/js/site/site-analytics.js), for viewers only
//   GET  /api/site-analytics/data        everything the page draws
//   POST /api/site-analytics/census      { since, discord? }  asks the next batch of servers whose census is
//                                        older than `since` (unix seconds): { asked, failed, left }
//   POST /api/site-analytics/baselines   { metric, value, from_day?, note? } | { remove: id }   super admins only
//   POST /api/site-analytics/viewers     { email } | { email, remove: true }                     super admins only
//   POST /api/site-analytics/settings    { tz }  the time zone days are counted in, from now on  super admins only
//
// Viewers are the super admins (the SUPER_ADMIN_EMAIL secret) and the accounts they add (site_viewers), signed
// in to their mcstats account. Everyone else gets a plain "not authorized" (403): the page says so (with a way to
// sign in when nobody is), the API answers { error: 'not authorized' }, and the script isn't served.
//
// Counted from the rest of the site, without naming anyone:
//   POST /api/site/visit  { a, s, b, n, t, o }   a browser's first visit of the day, week or month, and its
//                                        theme (t) and system setting (o), light or dark (public/js/analytics/visit.js)
//   GET  /downloads/*.jar                  mod downloads, one per address and file a day
// and accounts.seen_day (src/accounts/account.js) for active accounts. See docs/HOW-IT-WORKS.md, "Site analytics".
import { accountOf } from '../accounts/account.js';
import { GTAG } from '../pages/gtag.js';
import { isSuper } from '../accounts/roles.js';
import { cleanEmail, EMAIL_RE } from '../accounts/session.js';
import { ipKey, limit, tooMany } from '../core/limiter.js';
import { cleanTz, json } from '../core/util.js';
import { aggregate, BATCH, refreshCensus, refreshDiscordCount, saveSnapshot } from './census.js';
import { bump, DAY_RE, forgetSiteTz, periodsOf, siteDay, siteTz } from './sitecounts.js';
import { discordReady } from '../discord/api.js';
import { MOD } from '../mod/modinfo.gen.js';
import { editionOf } from '../mod/modupdate.js';

export const PAGE = '/site-analytics';
const SCRIPT = '/js/site/site-analytics.js';
const METRICS = ['accounts', 'servers'];
const MAX_VIEWERS = 50;
const MAX_BASELINES = 200;
const now = () => Math.floor(Date.now() / 1000);

// Whether a request is for the page or its script (the API is matched separately).
export const isSitePage = (p) => p === PAGE || p.startsWith(`${PAGE}/`) || p === `${PAGE}.html` || p === SCRIPT;

const local = (url) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

// Who's asking, if they may see the site analytics: { email, super }. Null for everyone else.
export async function viewerOf(request, env, url) {
  let email = (await accountOf(request, env))?.email ?? null;
  // a developer's own machine with DEV_NO_AUTH: whoever DEV_EMAIL is, as everywhere else on the site
  if (!email && env.DEV_NO_AUTH === '1' && local(url) && env.DEV_EMAIL) email = env.DEV_EMAIL.toLowerCase();
  if (!email) return null;
  if (isSuper(env, { email })) return { email, super: true };
  const row = await env.DIRECTORY.prepare('SELECT 1 AS ok FROM site_viewers WHERE email = ?').bind(email).first();
  return row ? { email, super: false } : null;
}

// What anyone else gets: a 403 saying they aren't allowed here, and nothing about what the page holds.
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function notAuthorized(url, email) {
  if (url.pathname !== PAGE) return new Response('Not authorized', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  const next = `/account?${new URLSearchParams({ next: PAGE })}`;
  const what = email
    ? `<p class="site-sub">You’re signed in as <b>${esc(email)}</b>, which can’t see this page. <a href="/">Back to mcstats.live</a></p>`
    : `<p class="site-sub">This page is only for some mcstats accounts. <a href="${next}">Sign in</a> if you have one of them.</p>`;
  const html = `<!doctype html><html lang="en" data-theme="dark"><head>${GTAG}<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Not authorized · mcstats.live</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400..800&family=Jersey+15&display=swap">
<link rel="stylesheet" href="/style.css">
<script>try { if (localStorage.getItem('theme') === 'light') document.documentElement.dataset.theme = 'light'; } catch {}</script>
</head><body class="site"><main class="site-main"><section class="card site-card">
<h1 class="site-title">Not authorized</h1>${what}</section></main></body></html>`;
  return new Response(html, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
}

const PRIVATE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'same-origin' };

export async function sitePage(request, env, url) {
  const me = await viewerOf(request, env, url);
  if (!me) return notAuthorized(url, (await accountOf(request, env))?.email ?? null);
  const p = url.pathname;
  if (p !== PAGE && p !== SCRIPT) {
    return new Response(null, { status: 302, headers: { Location: PAGE, 'Cache-Control': 'no-store' } });
  }
  const res = await env.ASSETS.fetch(new Request(new URL(p, url)));
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(PRIVATE)) out.headers.set(k, v);
  return out;
}

// A POST's JSON body, from this site's own pages only. A Response when it isn't one.
async function body(request, url, max = 2048) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  try {
    const raw = await request.text();
    if (raw.length > max) return json({ error: 'too large' }, 413);
    const b = JSON.parse(raw || '{}');
    return b && typeof b === 'object' && !Array.isArray(b) ? { b } : json({ error: 'bad json' }, 400);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
}

async function baselines(env) {
  const { results } = await env.DIRECTORY.prepare(
    'SELECT id, metric, value, from_day, note, set_by, set_at FROM site_baselines ORDER BY metric, COALESCE(from_day, \'\'), set_at'
  ).all();
  return results;
}

async function viewers(env) {
  const { results } = await env.DIRECTORY.prepare(
    `SELECT v.email, v.added_by, v.added_at, a.seen_day, (a.id IS NOT NULL) AS has_account
     FROM site_viewers v LEFT JOIN accounts a ON a.email = v.email ORDER BY v.added_at`
  ).all();
  const supers = String(env.SUPER_ADMIN_EMAIL || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return { supers, viewers: results.map((r) => ({ ...r, has_account: !!r.has_account })) };
}

// New accounts, servers and Discord links per UTC day, all time: the growth charts add them up.
async function history(env) {
  const db = env.DIRECTORY;
  const per = (table, col) => db.prepare(`SELECT date(${col}, 'unixepoch') AS day, COUNT(*) AS n FROM ${table} GROUP BY day ORDER BY day`);
  const [accounts, servers, discord] = await db.batch([per('accounts', 'created_at'), per('servers', 'created_at'), per('discord_guilds', 'linked_at')]);
  const pairs = (r) => r.results.map((x) => [x.day, x.n]);
  return { accounts: pairs(accounts), servers: pairs(servers), discord: pairs(discord) };
}

// Who set the time zone and when: { by, at }, or null while it's never been set (UTC).
async function tzSet(env) {
  const row = await env.DIRECTORY.prepare("SELECT set_by, set_at FROM site_settings WHERE key = 'analytics_tz'").first().catch(() => null);
  return row ? { by: row.set_by, at: row.set_at } : null;
}

async function data(env, me) {
  const db = env.DIRECTORY;
  const totals = await aggregate(env);
  // today's snapshot follows the latest numbers, whoever looks
  await saveSnapshot(env, totals);
  const [hist, snaps, counts, dl, base] = await Promise.all([
    history(env),
    db.prepare('SELECT day, data FROM site_snapshots ORDER BY day').all(),
    db.prepare("SELECT day, metric, n FROM site_counts WHERE metric NOT LIKE 'dl:%' ORDER BY day").all(),
    db.prepare("SELECT day, metric, n FROM site_counts WHERE metric LIKE 'dl:%' ORDER BY day").all(),
    baselines(env),
  ]);
  const tz = await siteTz(env);
  const today = await siteDay(env);
  return {
    me, today, periods: periodsOf(today), now: now(), tz, tz_set: await tzSet(env),
    totals,
    history: hist,
    snapshots: snaps.results.map((r) => { try { return [r.day, JSON.parse(r.data)]; } catch { return [r.day, {}]; } }),
    counts: counts.results.map((r) => [r.day, r.metric, r.n]),
    downloads: dl.results.map((r) => [r.day, r.metric, r.n]),
    baselines: base,
    access: me.super ? await viewers(env) : null,
    discord_ready: discordReady(env),
    census_batch: BATCH,
    mod: { latest: MOD.version, files: (MOD.downloads || []).map((d) => ({ file: d.file, version: d.version, label: d.label, edition: editionOf(d) })) },
  };
}

export async function handleSiteAnalytics(request, env, url) {
  const me = await viewerOf(request, env, url);
  if (!me) return json({ error: 'not authorized' }, 403);
  const path = url.pathname.slice('/api/site-analytics'.length);

  if (path === '/data') {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    return json(await data(env, me));
  }

  const r = await body(request, url);
  if (r instanceof Response) return r;
  const b = r.b;

  if (path === '/census') {
    const lim = await limit(env, [[`site-census:${me.email}`, 120, 600]]);
    if (!lim.ok) return tooMany(lim.retry);
    const t = now();
    // census taken before this moment gets taken again; never further back than a week, never in the future
    const since = Math.min(t, Math.max(t - 7 * 86400, Math.floor(Number(b.since)) || t));
    const out = await refreshCensus(env, { before: since });
    if (b.discord === true) out.discord = await refreshDiscordCount(env).catch(() => null);
    return json(out);
  }

  // what follows changes the page for everyone who can see it: the super admins only
  if (!me.super) return json({ error: 'Only the site’s super admins can change this.' }, 403);

  if (path === '/baselines') {
    if (b.remove != null) {
      await env.DIRECTORY.prepare('DELETE FROM site_baselines WHERE id = ?').bind(Number(b.remove) || 0).run();
      return json({ ok: true, baselines: await baselines(env) });
    }
    if (!METRICS.includes(b.metric)) return json({ error: 'metric is accounts or servers' }, 400);
    const value = Number(b.value);
    if (!Number.isInteger(value) || value < 0 || value > 10_000_000) return json({ error: 'The baseline is a whole number, 0 or more.', field: 'value' }, 400);
    let from = b.from_day == null || b.from_day === '' ? null : String(b.from_day);
    if (from != null && (!DAY_RE.test(from) || Number.isNaN(Date.parse(`${from}T00:00:00Z`)) || new Date(`${from}T00:00:00Z`).toISOString().slice(0, 10) !== from)) {
      return json({ error: 'The date is YYYY-MM-DD.', field: 'from_day' }, 400);
    }
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 120) : '';
    const n = await env.DIRECTORY.prepare('SELECT COUNT(*) AS n FROM site_baselines').first('n');
    if (n >= MAX_BASELINES) return json({ error: `At most ${MAX_BASELINES} baselines; remove some first.` }, 409);
    await env.DIRECTORY.prepare('INSERT INTO site_baselines (metric, value, from_day, note, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(b.metric, value, from, note || null, me.email, now()).run();
    return json({ ok: true, baselines: await baselines(env) });
  }

  if (path === '/settings') {
    const tz = cleanTz(b.tz);
    if (!tz) return json({ error: 'Pick a time zone by place, like Europe/London.', field: 'tz' }, 400);
    await env.DIRECTORY.prepare("INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('analytics_tz', ?1, ?2, ?3) ON CONFLICT (key) DO UPDATE SET value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at")
      .bind(tz, me.email, now()).run();
    forgetSiteTz();
    console.log(`site analytics: ${me.email} set the time zone to ${tz}`);
    return json({ ok: true, tz, tz_set: await tzSet(env) });
  }

  if (path === '/viewers') {
    const email = cleanEmail(b.email);
    if (!EMAIL_RE.test(email)) return json({ error: 'That isn’t an email address.', field: 'email' }, 400);
    if (b.remove === true) {
      await env.DIRECTORY.prepare('DELETE FROM site_viewers WHERE email = ?').bind(email).run();
      return json({ ok: true, ...(await viewers(env)) });
    }
    if (isSuper(env, { email })) return json({ error: 'Super admins can always see this page.', field: 'email' }, 400);
    const n = await env.DIRECTORY.prepare('SELECT COUNT(*) AS n FROM site_viewers').first('n');
    if (n >= MAX_VIEWERS) return json({ error: `At most ${MAX_VIEWERS} viewers.` }, 409);
    await env.DIRECTORY.prepare('INSERT INTO site_viewers (email, added_by, added_at) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING')
      .bind(email, me.email, now()).run();
    console.log(`site analytics: ${me.email} let ${email} in`);
    return json({ ok: true, ...(await viewers(env)) });
  }

  return json({ error: 'not found' }, 404);
}

// ---------- counting devices, without telling them apart ----------
//
// A browser remembers (in its own localStorage, public/js/analytics/visit.js) which day, week and month it was last counted
// in, separately for any visit (a), a visit while signed in (s) and a visit to a server's dashboard (b). It sends
// those back once a day, and whichever is older than the current period adds 1 to that period's counter; the
// answer says which periods to remember now. The periods are the Worker's (in the site analytics' time zone), so a browser with its clock
// wrong is still counted once. Nothing comes with it that tells one browser from another: no id, no cookie of
// its own, and the address only ever as an unreadable rate-limit key (src/core/limiter.js) that isn't kept.
// "Signed in" is checked here, from the account cookie, not taken from the browser.

const BOT_RE = /bot|crawl|spider|slurp|headless|lighthouse|curl|wget|python|java\//i;
const KINDS = ['a', 's', 'b'];

// The periods a browser's stored ones ({ d, w, m }, or nothing) are behind on: 'dwm', 'd', ''.
function behind(stored, p) {
  if (!stored || typeof stored !== 'object') return 'dwm';
  return ['d', 'w', 'm'].filter((f) => stored[f] !== p[f]).join('');
}

export async function recordVisit(request, env, url) {
  const r = await body(request, url, 512);
  if (r instanceof Response) return r;
  // a developer's own machine isn't a visitor (AGENTS.md)
  if (local(url)) return json({ ok: true, counted: null });
  if (BOT_RE.test(request.headers.get('User-Agent') || '')) return json({ ok: true, counted: null });
  const lim = await limit(env, [[`visit:${await ipKey(env, request)}`, 60, 3600]]);
  if (!lim.ok) return tooMany(lim.retry);
  const signedIn = !!(await accountOf(request, env));
  const p = periodsOf(await siteDay(env));
  const counted = {};
  const pairs = [];
  for (const kind of KINDS) {
    // a kind the browser didn't send (null) isn't counted: s while signed out, b away from a dashboard
    if (r.b[kind] === undefined || r.b[kind] === null || (kind === 's' && !signedIn)) { counted[kind] = null; continue; }
    counted[kind] = behind(r.b[kind], p);
    for (const f of counted[kind]) pairs.push([p[f], `dev:${kind}:${f}`]);
  }
  // a browser seen for the first time (it had nothing stored), with its first visit of the day
  if (r.b.n === true && counted.a?.includes('d')) pairs.push([p.d, 'dev:new']);
  // How long since this browser was last counted (any page, and signed in), in days, on its first visit of the day:
  // gap:<a|s>:<1..30>, or gap:<a|s>:31 for 31 or more and for a browser never counted. Its stored day is the last day
  // it was counted, so nothing new is sent. A browser seen within the last N days is one with a visit in that window
  // whose gap reaches back past the window's start, so the page can count unique devices over any last-N-days
  // window (up to 30) exactly from these, without ever telling browsers apart.
  for (const kind of ['a', 's']) {
    if (!counted[kind]?.includes('d')) continue;
    const prev = r.b[kind]?.d;
    let gap = 31;
    if (typeof prev === 'string' && DAY_RE.test(prev)) {
      const days = Math.round((Date.parse(`${p.d}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`)) / 86400_000);
      if (Number.isFinite(days)) gap = Math.min(31, Math.max(1, days));
    }
    pairs.push([p.d, `gap:${kind}:${gap}`]);
  }
  // light or dark: the theme the page showed (t) and the device's own setting (o), counted with each period the
  // any-visit count is: once per browser per day, week and month. Anything else is left out, never guessed.
  for (const [key, v] of [['theme', r.b.t], ['os', r.b.o]]) {
    if (v !== 'dark' && v !== 'light') continue;
    for (const f of counted.a || '') pairs.push([p[f], `${key}:${v}:${f}`]);
  }
  await bump(env, pairs);
  return json({ ok: true, signedIn, counted, periods: p });
}

// ---------- mod downloads ----------

const JAR_RE = /^\/downloads\/([A-Za-z0-9._+-]{1,120}\.jar)$/;

// Serves a file from /downloads/ and counts a jar: 'web' from a browser, 'cli' from anything else (curl or wget
// on the server itself, say). Crawlers and the mod updating itself aren't counted, nor the rest of a download already started, nor the same
// file again from the same address on the same day.
export async function serveDownload(request, env, url, ctx) {
  // The files are served at their encoded names: asked for with a "+", the assets answer with a redirect to "%2B".
  // A browser follows it, but the mod doesn't follow redirects (it downloads its own update from here, mod 2.14.0),
  // so a "+" is asked for as %2B here and both spellings answer straight away.
  let res;
  if (url.pathname.includes('+')) {
    const at = new URL(url);
    at.pathname = url.pathname.replaceAll('+', '%2B');
    res = await env.ASSETS.fetch(new Request(at, request));
  } else {
    res = await env.ASSETS.fetch(request);
  }
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { /* not a file of ours */ }
  const m = JAR_RE.exec(path);
  if (m && request.method === 'GET' && res.status === 200 && !local(url)) ctx.waitUntil(countDownload(request, env, m[1]).catch((err) => console.error('download count:', err.message)));
  return res;
}

async function countDownload(request, env, file) {
  const ua = request.headers.get('User-Agent') || '';
  if (/bot|crawl|spider|slurp|preview|headless/i.test(ua)) return;
  // a server's mod updating itself (mod 2.14.0): not someone installing it, so not a download
  if (/^mcstats-chat\//.test(ua)) return;
  const range = request.headers.get('Range');
  if (range && !/^bytes=0-/.test(range)) return;
  const kind = /^Mozilla\//.test(ua) ? 'web' : 'cli';
  const once = await limit(env, [[`dl:${file}:${await ipKey(env, request)}`, 1, 86400]]);
  if (!once.ok) return;
  await bump(env, [[await siteDay(env), `dl:${kind}:${file}`]]);
}
