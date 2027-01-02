// The Worker: works out which server a request is for before anything else, then hands it to that server's
// own objects. It never takes a server from a request's body or query string.
//
//   /<slug>, /<slug>/... a server's pages and API; the server is the one the directory has for <slug>.
//                        Cookies (src/accounts/session.js, src/accounts/account.js) are checked here and what they prove goes along as X-MCS-Who.
//                        /<slug>/join/<token> is its join link (src/accounts/joinlink.js).
//   /s/<slug>/...        where servers were before: sent on to /<slug>/..., taking the viewer cookie along
//   /api/ingest/*        the mod's uploads; the server is the one its key names (mcs_<server id>_…), and that
//                        server's object checks the key itself. The old shared CHAT_INGEST_TOKEN still works,
//                        for the first server (LEGACY_SLUG) only. /api/ingest/setup is where the mod gets its key,
//                        for the code its owner typed (src/accounts/linking.js).
//   /api/site/*          joining and making servers, and each account's list of them (src/site/site.js, src/accounts/myservers.js)
//                        /api/ops/*  the operator's (src/site/ops.js); /api/site/status and /api/site/skin/* the landing page's
//                        server status lookup (src/site/status.js)
//   /api/account/*       mcstats accounts: signing in and out, passwords (src/accounts/account.js)
//   /api/head/<skin>.png a player's head, from the skin their server gives them (src/pages/heads.js)
//   /api/discord/*       the Discord bot: Discord's interactions, adding it to a Discord server, player faces (src/discord/)
//   /internals/*, /api/internal/*, /api/site-analytics/*  the pages for the site's operators: its own numbers, and every server's
//                        limits (src/site/internal.js, src/site/siteanalytics.js); anyone else is told they aren't
//                        authorized. /site-analytics is where the numbers were. /api/site/visit counts devices
//                        (public/js/analytics/visit.js) and /downloads/*.jar counts mod downloads for it
//   /s1/                 the old season 1 archive address: now the first server's
//   /api/mc/*            outside a server: just the game textures the landing page's example players wear
//   everything else      the static pages in public/ (/, /join, /new, /account, …: SITE_PATHS in src/core/directory.js)
// The workers.dev address the site had before its domain sends everything on to the domain, except what the
// mod itself asks for (it doesn't follow redirects).
import { handleApi } from './core/api.js';
import { body, handleSite } from './site/site.js';
import { noteServer, saveServer, unsaveServer } from './accounts/myservers.js';
import { accountOf, handleAccount, wideOf, withRenewal } from './accounts/account.js';
import { pictureOf } from './accounts/picture.js';
import { handleOps } from './site/ops.js';
import { serverById, serverBySlug, SITE_PATHS, SLUG_RE } from './core/directory.js';
import { indexable, serverHead, serverText, sitemap } from './site/seo.js';
import { serverStatus, statusSkin } from './site/status.js';
import { handleHome, homeScript } from './site/home.js';
import { continueCopy, handleDemo, visitedWorlds } from './live/demo.js';
import { joinByLink } from './accounts/joinlink.js';
import { tenantEnv, tenantStub } from './core/tenantenv.js';
import { remoteDb } from './core/sql.js';
import { cleanBackend } from './stats/backends.js';
import { clearCookie, cookie, DAY, keyServer, oldServerPath, parseCookies, passwordStamp, sameString, serverPath, signToken, verifyToken, VIEW_DAYS } from './accounts/session.js';
import { currentSeason } from './stats/seasons.js';
import { json } from './core/util.js';
import { serveHomeAsset } from './pages/mcassets.js';
import { EXTENSIONS, extensionList, extensionOptions, extensionServers, hasExtension } from './pages/extensions.js';
import { lookAttrs, lookOf } from './pages/look.js';
import { homeLangOf, langOf, LANGS, pickedLang, RTL, serverLangOf } from './pages/lang.js';
import { layoutOf } from './pages/layout.js';
import { commandsOf } from './mod/commands.js';
import { handleDiscord } from './discord/index.js';
import { keepOnline } from './discord/gateway.js';
import { discordAdmin } from './discord/admin.js';
import { uploadOrigin } from './site/site.js';
import { handleSiteAnalytics, recordVisit, serveDownload } from './site/siteanalytics.js';
import { handleInternal, internalPage, isInternalPage } from './site/internal.js';
import { withJoinPartners, withPartners } from './site/partners.js';
import { hourlyCensus } from './site/census.js';
import { purgeClosed } from './accounts/closing.js';
import { expiryFacts, expiryOf, expiryPolicy, expiryShown, isLinked, sweepExpiring } from './accounts/expiry.js';
import { redeemCode, setupCode } from './accounts/linking.js';
import { linkPage, unlinkedPage } from './pages/unlinked.js';
import { serveSkinHead } from './pages/heads.js';
import { groupSourceOf, groupUseOf } from './stats/groups.js';
import { teamUseOf } from './stats/teamsync.js';

export { ServerLink } from './live/link.js';
export { Presence } from './live/presence.js';
export { LiveRelay } from './live/liveview.js';
export { LiveCopy } from './live/democopy.js';
export { RewindStore } from './moderation/store.js';
export { Tenant } from './core/tenant.js';
export { Limiter } from './core/limiter.js';
export { DiscordRelay } from './discord/relay.js';
export { DiscordGateway } from './discord/gateway.js';

const INGEST = /^\/api\/ingest\/(chat|gear|online|advancements|pack|link|liveview|moderation|rewind\/(?:part|needs|asset))$/;
// Handled here rather than in the server's object: WebSockets (passed straight to the server's Presence,
// LiveRelay or ServerLink object), game textures (kept in Cloudflare's cache) and recordings (from the server's RewindStore).
const HERE = (p) => p === '/api/live' || p === '/api/liveview/ws' || p.startsWith('/api/liveview/assets/') || p === '/api/visit' || p.startsWith('/api/visit/') || p.startsWith('/api/mc/') || p.startsWith('/api/skin/') || p.startsWith('/api/skull/') || p.startsWith('/api/moderation/part/') || p.startsWith('/api/moderation/assets/');

// The viewer cookies due to be made again: request -> its Set-Cookie (proof() below, withViewRenewal at the end).
const viewRenewals = new WeakMap();

// What the cookies on a request to server `row` prove. who: { viewer, email }, what goes to the server's
// object. viewer: they joined with this server's password. email: the mcstats account that's signed in
// (src/accounts/account.js); what it may do here, if anything, is the server's to say (src/core/tenant.js, access()).
// account: that account ({ id, email }), and view: the viewer cookie's { stamp, until }, for the account's
// list of servers (src/accounts/myservers.js).
async function proof(request, env, row, url) {
  const account = await accountOf(request, env);
  if (env.DEV_NO_AUTH === '1' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
    return { who: { viewer: true, email: env.DEV_EMAIL ? env.DEV_EMAIL.toLowerCase() : account?.email ?? null }, account, view: null };
  }
  const c = parseCookies(request);
  const token = await verifyToken(env, c.mcs_view, 'view', row.id);
  const view = token && token.p === passwordStamp(row) ? { stamp: token.p, until: token.x } : null;
  // Every visit keeps them in for another 90 days, once the cookie has lost a day. Only a cookie that got in just now is
  // made again, with the same stamp, so a new password still ends it.
  const until = Math.floor(Date.now() / 1000) + VIEW_DAYS * DAY;
  if (view && view.until < until - DAY) {
    view.until = until;
    const fresh = await signToken(env, { k: 'view', s: row.id, p: view.stamp, x: until });
    viewRenewals.set(request, cookie('mcs_view', fresh, { path: serverPath(row.slug), maxAge: VIEW_DAYS * DAY }));
  }
  return { who: { viewer: !!view, email: account?.email ?? null }, account, view };
}

// POST /<server>/api/mine { saved }: this server on or off the signed-in account's list. Answered here rather
// than by the server's object, since the list is the directory's; adding needs the account to be able to see the
// server (someone who can't learns nothing, as everywhere).
async function mine(request, env, url, row, stub, { who, account, view }) {
  const r = await body(request, url, 256);
  if (r instanceof Response) return r;
  if (!account) return json({ error: 'Sign in to mcstats.live first.', reason: 'signed_out' }, 401);
  if (typeof r.b.saved !== 'boolean') return json({ error: 'expected { saved: true | false }' }, 400);
  if (!r.b.saved) {
    await unsaveServer(env, account.id, row.id);
    return json({ ok: true, saved: false });
  }
  const g = await stub.gate(who);
  if (!g.who) return json({ error: 'unauthorized' }, 401);
  const out = await saveServer(env, account.id, row.id, view);
  return out.error ? json({ error: out.error }, 409) : json({ ok: true, saved: true });
}

// The request as the server's own code expects it: its path without /<slug>, and none of our own
// X-MCS- headers unless we put them there.
function forServer(request, url, rest, headers = {}) {
  const u = new URL(url);
  u.pathname = rest;
  const req = new Request(u, request);
  for (const k of [...req.headers.keys()]) if (k.toLowerCase().startsWith('x-mcs-')) req.headers.delete(k);
  for (const [k, v] of Object.entries(headers)) req.headers.set(k, v);
  return req;
}

const page = (location) => new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });
// Link previews (Discord and the like) only load an og:image given as a full address, and the pages are
// served from more than one host (workers.dev, the custom domain, localhost), so it's filled in per request.
const absoluteOgImage = (rw, url) => rw.on('meta[property="og:image"]', {
  element(e) { e.setAttribute('content', new URL(e.getAttribute('content') || '/og.png', url).href); },
});
async function withPreviewTags(res, url) {
  if (!(res.headers.get('Content-Type') || '').includes('text/html')) return res;
  return absoluteOgImage(new HTMLRewriter(), url).transform(res);
}

// The landing page (/), in the language its visitor picked with the menu in its top bar (src/pages/lang.js; English unless
// they did): that language's dashboard dictionary (the example dashboard on the page says the same words as the
// real one) and the landing page's own (public/i18n/home/<code>.js) go on ahead of its scripts, which put them in
// place (public/js/home/home.js). It's the same address in every language, so it isn't kept by caches as one: each request
// is answered afresh (no ETag to answer 304 with in the language it was before).
async function homePage(request, env, url, ctx) {
  const lang = homeLangOf(request);
  // and the example server's own stats, so the page is drawn with them from the start (src/site/home.js)
  const [res, example] = await Promise.all([
    env.ASSETS.fetch(new Request(new URL('/', url))), request.method === 'HEAD' ? '' : homeScript(env, ctx),
  ]);
  if (!res.ok || !(res.headers.get('Content-Type') || '').includes('text/html')) return res;
  let rw = absoluteOgImage(new HTMLRewriter(), url);
  if (example) rw = rw.on('script[src="/js/home/home.js"]', { element(e) { e.before(example, { html: true }); } });
  if (lang !== 'en') {
    rw = rw
      .on('html', { element(e) {
        e.setAttribute('lang', lang);
        if (RTL.includes(lang)) e.setAttribute('dir', 'rtl');
      } })
      .on('script[src="/js/shared/ui.js"]', { element(e) {
        e.before(`<script src="/i18n/${lang}.js" defer></script><script src="/i18n/home/${lang}.js" defer></script>`, { html: true });
      } });
  }
  // with our partners' banners in their order (src/site/partners.js)
  const out = rw.transform(new Response(await withPartners(await res.text(), env), res));
  const headers = new Headers(out.headers);
  headers.delete('Content-Length');
  headers.delete('ETag');
  headers.delete('Last-Modified');
  headers.set('Cache-Control', 'private, no-cache');
  headers.set('Vary', 'Cookie');
  return new Response(request.method === 'HEAD' ? null : out.body, { status: out.status, headers });
}

// /join, with our partners under its form (src/site/partners.js). They can change without a deploy, so no ETag to answer
// 304 with: each request is answered afresh.
async function joinHtml(request, env, url) {
  const res = await env.ASSETS.fetch(new Request(new URL('/join', url)));
  if (!res.ok || !(res.headers.get('Content-Type') || '').includes('text/html')) return res;
  const out = (await withJoinPartners(absoluteOgImage(new HTMLRewriter(), url), env)).transform(res);
  const headers = new Headers(out.headers);
  headers.delete('ETag');
  headers.delete('Last-Modified');
  headers.set('Cache-Control', 'private, no-cache');
  return new Response(request.method === 'HEAD' ? null : out.body, { status: out.status, headers });
}

const joinPage = (slug) => page(`/join?server=${encodeURIComponent(slug)}`);

// Moved for good: 301 for pages, 308 for anything that carries a body (so it's sent again as it was).
function moved(request, location, cookies = []) {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append('Set-Cookie', c);
  if (cookies.length) headers.set('Cache-Control', 'no-store');
  return new Response(null, { status: request.method === 'GET' || request.method === 'HEAD' ? 301 : 308, headers });
}

// The site's scripts and icons sat at the top of the site until 2026-12-20 (/app.js, /favicon.svg). They're in
// folders now (public/js/<part>/, public/icons/). A page left open or kept by a browser from before still asks for
// the old address, and so does anything outside that remembered one (a search engine's copy of the logo): each is
// sent to where its file is. /favicon.ico, /og.png, /robots.txt and /style.css never moved.
const OLD_FILES = new Map(Object.entries({
  '/js/dashboard/': ['app.js', 'tenant.js', 'admin-data.js', 'liveview.js', 'dummy.js'],
  '/js/home/': ['home.js', 'home3d.js', 'homesky.js', 'homelive.js', 'homeworld.js', 'homefoot.js'],
  '/js/shared/': ['ui.js', 'mcfont.js', 'mcicons.js', 'player3d.js'],
  '/js/analytics/': ['track.js', 'visit.js'],
  '/js/site/': ['site.js', 'site-analytics.js'],
  '/icons/': ['favicon.svg', 'favicon-48.png', 'favicon-192.png', 'apple-touch-icon.png'],
}).flatMap(([folder, names]) => names.map((name) => [`/${name}`, folder + name])));

// The site's own domain, when this request came to its old workers.dev address or to www. instead (SITE_ORIGIN says
// which domain). Null anywhere else: the domain itself, a developer's machine, a test.
function mainOrigin(env, url) {
  if (!/^https:\/\/[a-z0-9.-]+$/.test(env.SITE_ORIGIN || '')) return null;
  const main = new URL(env.SITE_ORIGIN).hostname;
  if (url.hostname !== `www.${main}` && !url.hostname.endsWith('.workers.dev')) return null;
  return main === url.hostname ? null : env.SITE_ORIGIN;
}

// /s/<slug>/... is where servers were before they moved to /<slug>/...: every old link, bookmark and open page
// still leads to the same place. A browser that joined back then has its viewer cookie on the old address
// (Path=/s/<slug>/), which it sends here and nowhere under the new one, so the cookie moves with it.
async function oldAddress(request, env, url, raw, rest) {
  let slug;
  try { slug = decodeURIComponent(raw).toLowerCase(); } catch { return new Response('Not found', { status: 404 }); }
  if (!SLUG_RE.test(slug)) return new Response('Not found', { status: 404 });
  const cookies = [];
  const had = parseCookies(request).mcs_view;
  if (had) {
    const row = await serverBySlug(env, slug);
    const token = row && (await verifyToken(env, had, 'view', row.id));
    const left = token ? Math.floor(token.x - Date.now() / 1000) : 0;
    if (left > 0) cookies.push(cookie('mcs_view', had, { path: serverPath(slug), maxAge: left }), clearCookie('mcs_view', oldServerPath(slug)));
  }
  return moved(request, `/${slug}${rest === '/' ? '' : rest.replace(/^(\/s\d{1,2})\/$/, '$1')}${url.search}`, cookies);
}

async function ingest(request, env, url, ctx, kind) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  let row = null;
  const id = keyServer(token);
  if (id) row = await serverById(env, id);
  else if ((env.CHAT_INGEST_TOKEN || '').length >= 32 && token && (await sameString(token, env.CHAT_INGEST_TOKEN))) {
    row = await serverBySlug(env, env.LEGACY_SLUG || '');
  }
  if (!row) return json({ error: 'unauthorized' }, 401);
  const stub = tenantStub(env, row.id);
  // Which server of a network sent it (mod 2.18.0, backend= in its config; src/stats/backends.js). None is the unnamed
  // backend: every single server, and every older mod. A key made for one backend says which itself, and wins.
  const said = cleanBackend(request.headers.get('X-MCS-Backend'));
  if (said == null) {
    return json({ error: 'backend= in the mod’s config is 1 to 24 lowercase letters, digits, _ or -, like survival or lobby-1.', reason: 'backend' }, 400);
  }
  if (kind === 'link' || kind === 'liveview' || kind.startsWith('rewind/')) {
    // the mod's WebSockets go straight to the server's ServerLink or LiveRelay object (its backend's), once its key checks
    // out, and a recording's bytes to its RewindStore (src/moderation/ingest.js)
    const { ok, paused, backend } = await stub.verifyKey(token, said);
    if (!ok) return json({ error: 'unauthorized' }, 401);
    if (paused) return json({ error: 'paused' }, 503);
    const g = await stub.gate(null);
    return handleApi(request, tenantEnv(env, g.tenant, remoteDb(stub), g.settings, { INGEST_OK: true, BACKEND: backend }), url, ctx);
  }
  // whether the mod's web chat is switched on (mod 2.7.0, src/core/tenant.js noteWebChat): forServer drops every
  // X-MCS- header the request came with, so the one the mod sends is passed on here, as 'on' or 'off' only
  const webChat = request.headers.get('X-MCS-Web-Chat');
  // and whether it records what players say (record_chat, mod 2.31.0; noteRecordChat)
  const recordChat = request.headers.get('X-MCS-Record-Chat');
  const res = await stub.fetch(forServer(request, url, url.pathname, {
    'X-MCS-Ingest': '1', ...(said && { 'X-MCS-Backend': said }),
    ...(webChat === 'on' || webChat === 'off' ? { 'X-MCS-Web-Chat': webChat } : {}),
    ...(recordChat === 'on' || recordChat === 'off' ? { 'X-MCS-Record-Chat': recordChat } : {}),
  }));
  if (!res.ok) return res;
  // Where this server's pages are, on every upload that got in (mod 2.7.1): the mod links to it in its "stats are
  // tracked by mcstats" notice and its /mcstats menus. The web chat connection's hello says the same, but a server
  // with web_chat=false never opens that, and without this the notice was never sent there. Ends in a slash, as
  // the hello's does (the mod only takes an address that does).
  const out = new Response(res.body, res);
  out.headers.set('X-MCS-Page', `${uploadOrigin(env, url)}/${encodeURIComponent(row.slug)}/`);
  return out;
}

// rest: what follows /<slug> in the address. '' is the server's page (its current season), /sN an earlier
// season's, /api/... its API, /join/<token> its join link.
async function server(request, env, url, ctx, slug, rest) {
  const isApi = rest.startsWith('/api/');
  const link = /^\/join\/([^/]+)\/?$/.exec(rest);
  if (link) return joinByLink(request, env, slug, link[1]);
  const season = /^(?:\/s(\d{1,2}))?$/.exec(rest);
  if (!isApi && !season) {
    // one address per page: no slash on the end (the viewer cookie's Path is /<slug>, which covers both)
    if (rest === '/' || /^\/s\d{1,2}\/$/.test(rest)) return moved(request, `/${slug}${rest.slice(0, -1)}${url.search}`);
    return new Response('Not found', { status: 404 });
  }
  const row = await serverBySlug(env, slug);

  if (!row) {
    // No such server looks the same as one you can't see.
    if (!isApi) return joinPage(slug);
    return json({ error: 'unauthorized' }, 401);
  }
  const stub = tenantStub(env, row.id);
  const proved = await proof(request, env, row, url);
  const { who, account } = proved;

  if (rest === '/api/mine') return mine(request, env, url, row, stub, proved);
  // GET /<server>/api/can-view: whether this browser may look at the server already (it's public, the account is a
  // member, or it joined before), so /join can go straight there instead of asking for the password. Anyone else
  // gets the same 401 as for a server that doesn't exist, so it tells nobody which private servers there are.
  if (rest === '/api/can-view') {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    const g = await stub.gate(who);
    return g.who ? json({ ok: true, url: serverPath(row.slug), name: row.name }) : json({ error: 'unauthorized' }, 401);
  }
  // Admin → Discord talks to Discord and the directory, so it's answered here (src/discord/admin.js)
  if (rest === '/api/admin/discord') return discordAdmin(request, env, url, row, stub, who, uploadOrigin(env, url));
  if (isApi && !HERE(rest)) {
    return stub.fetch(forServer(request, url, rest, { 'X-MCS-Who': JSON.stringify(who) }));
  }

  // (a page being opened is counted: src/usage/meter.js)
  const g = await stub.gate(who, { view: !isApi && request.method === 'GET', live: rest === '/api/live' });
  if (isApi) {
    if (!g.who) return json({ error: 'unauthorized' }, 401);
    const env2 = tenantEnv(env, g.tenant, remoteDb(stub), g.settings, { WHO: g.who, LIVE_ACCESS: g.access });
    const req = forServer(request, url, rest);
    return handleApi(req, env2, new URL(req.url), ctx);
  }

  // The stats page: /<slug> for the current season, /<slug>/sN for an earlier one.
  if (!g.who) return joinPage(slug);
  // No Minecraft server linked to it yet: its admins get what links one, under its own top bar, and
  // there's nothing for anyone else to see.
  if (!isLinked(g.settings)) {
    if (account?.email === row.owner_email) return linkPage({ name: row.name, slug: row.slug, html: await env.ASSETS.fetch(new Request(new URL('/new', url))) });
    return unlinkedPage({ name: row.name, slug: row.slug, signedIn: !!account, method: request.method, command: g.admin ? (await setupCode(env, row))?.command : null });
  }
  const current = currentSeason(g.settings);
  if (season[1] && (Number(season[1]) < 1 || Number(season[1]) >= current)) return new Response('Not found', { status: 404 });
  // Opened by a member, or by someone who joined with the password: it goes on their list of servers by itself
  // (unless they took it off). saved: whether it's on the list; null when nobody's signed in.
  const saved = account
    ? await noteServer(env, account.id, row.id, { auto: g.member || !!proved.view, view: proved.view }).catch((err) => { console.error('my servers:', err.message); return null; })
    : null;
  const html = await env.ASSETS.fetch(new Request(new URL('/stats', url)));
  // What the page needs to know about its server, before app.js runs (public/js/dashboard/tenant.js reads it).
  const look = lookOf(g.settings);
  // the language it's shown in, for this viewer (src/pages/lang.js): its dictionary goes on the page before app.js
  const lang = langOf(g.settings, request);
  // and for the footer's language menu: what they picked ('' nothing), what the server would show them instead, and
  // every language there is, [code, its own name]
  const langMenu = { pick: pickedLang(request) || '', fallback: serverLangOf(g.settings, request), all: Object.entries(LANGS) };
  const extensions = extensionList(g.settings);
  const config = {
    base: `/${row.slug}`, slug: row.slug, name: row.name, season: current,
    // email: who they are on this server (a member). account: the mcstats account that's signed in, member or not.
    // admin: whether they're one of its admins, so its admin-only sections show from the start (/api/me says for sure,
    // and the API itself leaves what those show out for everyone else)
    admin: !!g.admin,
    // for its admins, when its mod hasn't been heard from for a week: when the page will be deleted (src/accounts/expiry.js)
    expiry: g.admin ? expiryShown(expiryOf(expiryFacts(g.settings), row.created_at, await expiryPolicy(env))) : null,
    // moderate: they may open Admin → Moderation, which is all of the admin page a mod gets (src/moderation/)
    moderate: !!g.moderate,
    // slow: past the server's limit of page visits, so a visitor's page doesn't update by itself (src/usage/meter.js)
    ...(g.slow && { slow: true }),
    // the pages nobody gets here, admins included, and why: { chat_log, combat, liveview: ['site', 'mod'] } (src/core/tenant.js pagesOff)
    pages_off: g.off,
    email: g.who.email, account: who.email, public: g.settings.PUBLIC === '1', accent: look.accent, tabs: look.tabs, lang, lang_menu: langMenu, extensions,
    // how its admins set its extensions' options ({ extension: { key: true|false } }), for the extensions' own scripts
    extension_options: extensionOptions(g.settings),
    // on a network, which servers an extension is for, where it isn't all of them: { extension: [backend ids] }
    ...(g.backends?.length && { extension_servers: extensionServers(g.settings) }),
    // whether this server is on the signed-in account's list (/servers); null when nobody's signed in
    saved,
    // the signed-in account's picture for the top bar (src/accounts/picture.js): on its own, the head of the player it is here
    picture: account ? await pictureOf(env, account.id, row.id) : null,
    // whether its pages start out in wide mode (public/js/dashboard/wide.js)
    ...(account && (await wideOf(env, account.id)) && { wide: true }),
    // how its pages are arranged, its description and its icon (Admin → Layout and Server; src/pages/layout.js)
    layout: layoutOf(g.settings), about: g.settings.ABOUT || '', about_short: g.settings.ABOUT_SHORT || '',
    icon: g.settings.ICON_AT ? `/${row.slug}/api/icon?v=${g.settings.ICON_AT}` : null,
    banner: g.settings.BANNER || '', banner_bg: g.settings.BANNER_BG || '',
    // times in each viewer's own zone rather than the server's, and whether viewers may pick a zone in the footer
    tz_viewer: g.settings.TZ_VIEWER !== '0', tz_pick: g.settings.TZ_PICK !== '0',
    // whether a leaderboard range reaching back before the data says where it starts, rather than the season
    data_note: g.settings.DATA_NOTE !== '0',
    // where its players' groups come from ('luckperms', 'classes' or 'hand'), and what they're used for: { names, activity }
    // (src/stats/groups.js)
    group_source: groupSourceOf(g.settings),
    group_use: groupUseOf(g.settings),
    // whether it has teams at all (the Teams extension); where they come from: '' the roster, 'groups' LuckPerms groups,
    // 'guilds' MMOCore guilds, 'classes' MMOCore classes; and what they're used for: { names, activity, combat } (src/stats/teamsync.js)
    teams_on: hasExtension(g.settings, 'teams'),
    team_source: g.settings.TEAM_SOURCE || '',
    team_use: teamUseOf(g.settings),
    // the /mcstats commands switched off, and whether the commands box on the Activity page starts closed (src/mod/commands.js)
    commands: commandsOf(g.settings),
    // which of its worlds visitors can look round in Liveview, '' for a single server's: [] unless its admins switched that on
    live_visitors: g.off.liveview ? [] : await visitedWorlds(env, g.tenant, g.settings),
    // a network's backends, { id, name, color }, [] for a single server; and the seasons that apply to one backend
    // only, { n: backend } (src/stats/backends.js, src/stats/seasons.js)
    backends: g.backends || [],
    // whether the top bar takes on a picked one's color (Admin → Network)
    network_tint: g.settings.NETWORK_TINT !== '0',
    // whether it has skins of its own for any player, whose heads are drawn from those (src/pages/heads.js)
    skins: !!g.skins,
    season_backends: Object.fromEntries(Object.entries(g.settings).filter(([k, v]) => /^SEASON\d{1,2}_BACKEND$/.test(k) && v).map(([k, v]) => [k.match(/\d+/)[0], v])),
  };
  // Only this server's extensions are put on its page (src/pages/extensions.js), ahead of app.js so they're there when it starts.
  const extras = [
    ...(lang === 'en' ? [] : [`<script src="/i18n/${lang}.js" defer></script>`]),
    // and the admin pages' own words, only for those who can open them
    ...(lang === 'en' || !(g.admin || g.moderate) ? [] : [`<script src="/i18n/admin/${lang}.js" defer></script>`]),
    ...extensions.flatMap((id) => [
      ...EXTENSIONS[id].styles.map((href) => `<link rel="stylesheet" href="${href}">`),
      ...EXTENSIONS[id].scripts.map((src) => `<script src="${src}" defer></script>`),
    ]),
  ].join('');
  // A server that search engines may list (src/site/seo.js) is titled for the searches it should turn up in, on its
  // Activity page; app.js keeps it there (showHome). Every other server's tab is just its name.
  if (indexable(g.settings)) config.seo_title = `${row.name}: Minecraft Server Stats, Players & Playtime`;
  const script = `<script>window.MCS=${JSON.stringify(config).replace(/</g, '\\u003c')};</script><script src="/js/dashboard/tenant.js"></script>`;
  // Link previews (Discord and the like) show the server: its name, its description and its icon, as set in
  // Admin → Server. The browser tab keeps the mcstats icon. A crawler only gets this far on a public server.
  const ogDesc = (config.about || `${row.name} Minecraft server stats: who’s online, the playtime leaderboard, the chat log, deaths and advancements, on mcstats.live.`).slice(0, 300);
  const ogImage = config.icon ? new URL(config.icon, url).href : null;
  const out = absoluteOgImage(new HTMLRewriter(), url)
    // the server's accent color and tab style, on <html> before anything is drawn (src/pages/look.js)
    .on('html', { element(e) {
      for (const [k, v] of Object.entries(lookAttrs(look))) e.setAttribute(k, v);
      e.setAttribute('lang', lang);
      if (RTL.includes(lang)) e.setAttribute('dir', 'rtl');
    } })
    .on('head', { element(e) { e.prepend(script, { html: true }); } })
    .on('title', { element(e) { e.setInnerContent(config.seo_title || row.name); } })
    // search engines: only a public server whose owner said yes (src/site/seo.js); every other server page stays noindex
    .on('meta[name="robots"]', { element(e) {
      if (!indexable(g.settings)) return;
      e.setAttribute('content', 'index, follow');
      e.after(serverHead(env, url, { name: row.name, title: config.seo_title, description: ogDesc, image: ogImage }), { html: true });
    } })
    // and what the page is, for a crawler that doesn't run its script
    .on('body', { element(e) { if (indexable(g.settings)) e.prepend(serverText({ name: row.name, description: ogDesc }), { html: true }); } })
    .on('meta[property="og:title"]', { element(e) { e.setAttribute('content', row.name); } })
    .on('meta[property="og:description"]', { element(e) { e.setAttribute('content', ogDesc); } })
    .on('meta[property="og:image"]', { element(e) { if (ogImage) e.setAttribute('content', ogImage); } })
    // the icon's own size (16-256, always square) isn't known here, so leave it to the crawler
    .on('meta[property="og:image:width"], meta[property="og:image:height"]', { element(e) { if (ogImage) e.remove(); } })
    // after the site's stylesheet, so an extension's rules can build on it
    .on('script[src="/js/dashboard/app.js"]', { element(e) { if (extras) e.before(extras, { html: true }); } })
    .transform(html);
  const res = new Response(out.body, out);
  // said here too: the page's own <meta charset> comes after window.MCS, further in than browsers and crawlers look for it
  res.headers.set('Content-Type', 'text/html; charset=utf-8');
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export default {
  // Once an hour: the site analytics' census of the servers whose numbers are oldest, and today's totals
  // (src/site/census.js), and deleting the servers that closed a week ago (src/accounts/closing.js) and the pages
  // nobody uses, after telling their owners (src/accounts/expiry.js). Each server's own status
  // checks don't use this: they run on its own alarm (src/core/tenant.js).
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(hourlyCensus(env).catch((err) => console.error('census:', err.message)));
    ctx.waitUntil(purgeClosed(env).catch((err) => console.error('closing:', err.message)));
    ctx.waitUntil(sweepExpiring(env).catch((err) => console.error('expiry:', err.message)));
    ctx.waitUntil(continueCopy(env).catch((err) => console.error('home copy:', err.message)));
    ctx.waitUntil(keepOnline(env).catch((err) => console.error('discord gateway:', err.message)));
  },

  // Every visit keeps someone signed in for longer (src/accounts/account.js), and in the private server they're looking at.
  async fetch(request, env, ctx) {
    return withRenewal(request, env, withViewRenewal(request, await route(request, env, ctx)));
  },
};

// The response with the viewer cookie made again, if it was due. Not on a WebSocket or a file browsers keep (the next
// request does it), nor when the answer sets or clears that cookie itself (a new password or address).
function withViewRenewal(request, res) {
  const fresh = viewRenewals.get(request);
  if (!fresh || res.status === 101 || res.webSocket || /\bpublic\b/.test(res.headers.get('Cache-Control') || '')) return res;
  if (res.headers.getSetCookie().some((c) => c.startsWith('mcs_view='))) return res;
  const out = new Response(res.body, res);
  out.headers.append('Set-Cookie', fresh);
  return out;
}

// Where a request goes.
async function route(request, env, ctx) {
  const url = new URL(request.url);
  const p = url.pathname;

  // the mod trading a setup code for a key: the one thing it sends with no server's key (src/accounts/linking.js)
  if (p === '/api/ingest/setup') return redeemCode(request, env, (row) => `${uploadOrigin(env, url)}/${encodeURIComponent(row.slug)}/`);
  const ing = INGEST.exec(p);
  // The old workers.dev address, and www.: everything goes to the same place on the site's domain. Not the mod's own
  // requests, though: a server set up before the domain still uploads here (and fetches its updates from
  // /downloads/), and the mod doesn't follow redirects.
  const home = mainOrigin(env, url);
  if (home && !ing && !p.startsWith('/downloads/')) return moved(request, `${home}${p}${url.search}`);

  if (ing) return ingest(request, env, url, ctx, ing[1]);
  // Extensions were add-ons, at /addons/<id>/addon.js and addon.css: a page or bookmark from then finds them here.
  if (p.startsWith('/addons/')) return moved(request, p.replace(/^\/addons\//, '/extensions/').replace(/\/addon\.(js|css)$/, '/extension.$1') + url.search);
  if (OLD_FILES.has(p)) return moved(request, OLD_FILES.get(p) + url.search);
  if (p === '/api/site/visit') return recordVisit(request, env, url);
  if (p === '/sitemap.xml') return sitemap(env, url);
  if (p === '/api/site/status') return serverStatus(request, env, url);
  if (p.startsWith('/api/site/skin/')) return statusSkin(request, env, url);
  if (p === '/api/site/demo' || p.startsWith('/api/site/demo/')) return handleDemo(request, env, url, ctx);
  if (p === '/api/site/home' || p.startsWith('/api/site/home/')) return handleHome(request, env, url, ctx);
  if (p.startsWith('/api/site/')) return handleSite(request, env, url);
  if (p.startsWith('/api/site-analytics/')) return handleSiteAnalytics(request, env, url);
  if (p.startsWith('/api/internal/')) return handleInternal(request, env, url);
  if (isInternalPage(p)) return internalPage(request, env, url);
  // the mod's jars (and the readme beside them), counted for the site analytics
  if (p.startsWith('/downloads/')) return serveDownload(request, env, url, ctx);
  if (p.startsWith('/api/account/')) return handleAccount(request, env, url);
  if (p.startsWith('/api/ops/')) return handleOps(request, env, url);
  if (p.startsWith('/api/discord/')) return handleDiscord(request, env, url, ctx);
  const head = /^\/api\/head\/([0-9a-f]{16,80})\.png$/.exec(p);
  if (head && request.method === 'GET') return serveSkinHead(head[1]);

  const s = /^\/s\/([^/]+)(\/.*)?$/.exec(p);
  if (s) return oldAddress(request, env, url, s[1], s[2] || '');

  // The old addresses: the season 1 archive belonged to the first server.
  const old = /^\/s(\d{1,2})(\/.*)?$/.exec(p);
  if (old && env.LEGACY_SLUG) return page(`/${env.LEGACY_SLUG}/s${old[1]}${url.search}`);

  // A server: /<slug> and everything under it. The site's own pages come first (SITE_PATHS), and nothing with
  // a dot in it (a file) or shorter than three characters can be a server's address.
  const m = /^\/([^/]+)(\/.*)?$/.exec(p);
  if (m) {
    let name = '';
    try { name = decodeURIComponent(m[1]); } catch { /* not a server */ }
    const slug = name.toLowerCase();
    if (SLUG_RE.test(slug) && !SITE_PATHS.has(slug)) {
      // one spelling per server, or its cookies (Path=/<slug>) wouldn't be sent
      if (name !== slug) return moved(request, `/${slug}${m[2] || ''}${url.search}`);
      return server(request, env, url, ctx, slug, m[2] || '');
    }
  }

  // The stats page only makes sense inside a server.
  if (p === '/stats' || p === '/stats.html') return new Response('Not found', { status: 404 });
  // the landing page, in the language its visitor picked (English unless they did)
  if (p === '/' && (request.method === 'GET' || request.method === 'HEAD')) return homePage(request, env, url, ctx);
  if (p === '/join' && (request.method === 'GET' || request.method === 'HEAD')) return joinHtml(request, env, url);
  // the landing page's example players, in the game's own textures (only the few it uses)
  if (p.startsWith('/api/mc/') && request.method === 'GET') return serveHomeAsset(env, p.slice(8));
  if (p.startsWith('/api/')) return json({ error: 'not found' }, 404);
  const res = await env.ASSETS.fetch(request);
  // /mod/ and /mod.html are /mod. Workers' assets say so with a 307, "for now"; it's for good, so search engines keep only the one address.
  if (res.status === 307 && res.headers.has('Location')) return moved(request, res.headers.get('Location'));
  return withPreviewTags(res, url);
}
