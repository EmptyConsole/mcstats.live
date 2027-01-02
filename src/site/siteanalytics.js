// Site analytics: numbers about mcstats itself (accounts, servers, devices, the mod, the Discord bot), for the
// site's operators: what /internal/analytics draws (public/js/site/site-analytics.js). The page itself is src/site/internal.js.
//
//   GET  /api/site-analytics/data        everything the page draws
//   GET  /api/site-analytics/days        { today, periods, now, tz }: all /internal/github needs of it
//   POST /api/site-analytics/census      { since, discord? }  asks the next batch of servers whose census is
//                                        older than `since` (unix seconds): { asked, failed, left }
//   POST /api/site-analytics/baselines   { metric, value, from_day?, note? } | { remove: id }   super admins only
//   POST /api/site-analytics/settings    { tz }  the time zone days are counted in, from now on  super admins only
//
// For the super admins and the accounts they let see that page (src/site/insiders.js). Everyone else gets
// { error: 'not authorized' } (403).
//
// Counted from the rest of the site, without naming anyone:
//   POST /api/site/visit  { a, s, b, n, t, o }   a browser's first visit of the day, week or month, and its
//                                        theme (t) and system setting (o), light or dark (public/js/analytics/visit.js)
//   GET  /downloads/*.jar                  mod downloads, one per address and file a day
// and accounts.seen_day (src/accounts/account.js) for active accounts. See docs/HOW-IT-WORKS.md, "Site analytics".
import { accountOf } from '../accounts/account.js';
import { ipKey, limit, tooMany } from '../core/limiter.js';
import { cleanTz, json } from '../core/util.js';
import { aggregate, BATCH, refreshCensus, refreshDiscordCount, saveSnapshot } from './census.js';
import { insider, local, postBody } from './insiders.js';
import { pageViewWeeks } from './performance.js';
import { bump, DAY_RE, forgetSiteTz, periodsOf, siteDay, siteTz } from './sitecounts.js';
import { discordReady } from '../discord/api.js';
import { MOD } from '../mod/modinfo.gen.js';
import { editionOf } from '../mod/modupdate.js';

const METRICS = ['accounts', 'servers'];
const MAX_BASELINES = 200;
const now = () => Math.floor(Date.now() / 1000);

async function baselines(env) {
  const { results } = await env.DIRECTORY.prepare(
    'SELECT id, metric, value, from_day, note, set_by, set_at FROM site_baselines ORDER BY metric, COALESCE(from_day, \'\'), set_at'
  ).all();
  return results;
}

// New accounts, servers and Discord links per UTC day, all time: the growth charts add them up.
// servers_linked and servers_quiet split the servers the way Servers and limits does: never linked until the day its mod first sent
// something, active from then on, and inactive from 7 days after it last did. Only the last time is known, so a quiet spell that
// ended isn't in the past.
async function history(env) {
  const db = env.DIRECTORY;
  const linked = 'MAX(s.linked_at, s.created_at)';
  const heard = `MAX(${linked}, COALESCE(json_extract(c.data, '$.last_upload_at'), 0), COALESCE((SELECT MAX(json_extract(u.data, '$.heard')) FROM server_usage u WHERE u.server_id = s.id), 0))`;
  const split = (at, where) => db.prepare(`SELECT date(${at}, 'unixepoch') AS day, COUNT(*) AS n FROM servers s LEFT JOIN server_census c ON c.server_id = s.id
    WHERE s.linked_at IS NOT NULL AND ${where} GROUP BY day ORDER BY day`);
  const per = (table, col) => db.prepare(`SELECT date(${col}, 'unixepoch') AS day, COUNT(*) AS n FROM ${table} GROUP BY day ORDER BY day`);
  const [accounts, servers, discord, first, quiet] = await db.batch([per('accounts', 'created_at'), per('servers', 'created_at'), per('discord_guilds', 'linked_at'),
    split(linked, '1'), split(`${heard} + 604800`, `${heard} + 604800 <= unixepoch()`)]);
  const pairs = (r) => r.results.map((x) => [x.day, x.n]);
  return { accounts: pairs(accounts), servers: pairs(servers), discord: pairs(discord), servers_linked: pairs(first), servers_quiet: pairs(quiet) };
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
  const [hist, snaps, counts, dl, base, views] = await Promise.all([
    history(env),
    db.prepare('SELECT day, data FROM site_snapshots ORDER BY day').all(),
    db.prepare("SELECT day, metric, n FROM site_counts WHERE metric NOT LIKE 'dl:%' ORDER BY day").all(),
    db.prepare("SELECT day, metric, n FROM site_counts WHERE metric LIKE 'dl:%' ORDER BY day").all(),
    baselines(env),
    pageViewWeeks(env),
  ]);
  const tz = await siteTz(env);
  const today = await siteDay(env);
  return {
    me: { email: me.email, super: me.super }, today, periods: periodsOf(today), now: now(), tz, tz_set: await tzSet(env),
    totals,
    history: hist,
    snapshots: snaps.results.map((r) => { try { return [r.day, JSON.parse(r.data)]; } catch { return [r.day, {}]; } }),
    counts: counts.results.map((r) => [r.day, r.metric, r.n]),
    downloads: dl.results.map((r) => [r.day, r.metric, r.n]),
    baselines: base,
    page_views: views, // each of the last 14 finished days', or null when Cloudflare didn't say
    discord_ready: discordReady(env),
    census_batch: BATCH,
    mod: { latest: MOD.version, files: (MOD.downloads || []).map((d) => ({ file: d.file, version: d.version, label: d.label, edition: editionOf(d) })) },
  };
}

export async function handleSiteAnalytics(request, env, url) {
  const me = await insider(request, env, url);
  const path = url.pathname.slice('/api/site-analytics'.length);
  // the GitHub page counts commits by the same days, and is for some who don't see the rest
  if (path === '/days' && me?.pages.includes('github')) {
    const today = await siteDay(env);
    return json({ today, periods: periodsOf(today), now: now(), tz: await siteTz(env) });
  }
  if (!me?.pages.includes('analytics')) return json({ error: 'not authorized' }, 403);

  if (path === '/data') {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    return json(await data(env, me));
  }

  const r = await postBody(request, url);
  if (r instanceof Response) return r;
  const b = r.b;

  if (path === '/census') {
    const lim = await limit(env, [[`site-census:${me.email ?? 'link'}`, 120, 600]]);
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
  const r = await postBody(request, url, 512);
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
