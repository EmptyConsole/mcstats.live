// The site's internal pages (src/site/internal.js): who gets in, to what, and who may change servers' tiers and limits.
import { env, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import page from '../../public/index.html?raw';
import robots from '../../public/robots.txt?raw';
import { cleanLinks, BY_HAND, forgetPartners } from '../../src/site/partners.js';
import { newLink } from '../../src/site/insiders.js';
import { forgetPolicy } from '../../src/accounts/expiry.js';
import { accountCookie, call, link, makeServer } from '../helpers.js';

const OPERATOR = 'operator@example.org';
const PAGES = ['analytics', 'performance', 'github', 'servers', 'changelog', 'roles'];
const status = async (path, cookie) => (await call(path, { cookie })).status;
let op;
const post = (what, body, cookie = op, headers) => call(`/api/internal/${what}`, { method: 'POST', cookie, body, headers });
beforeAll(async () => { op = await accountCookie(OPERATOR); });

describe('who gets in', () => {
  it('nobody signed out, and no account that isn’t let in, even one that owns a server', async () => {
    const s = await makeServer('in-owner');
    for (const cookie of ['', s.cookie]) {
      for (const p of ['', ...PAGES.map((x) => `/${x}`)]) {
        const res = await call(`/internals${p}`, { cookie });
        expect(res.status, p).toBe(403);
        expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
        const html = await res.text();
        expect(html).toContain('Not authorized');
        expect(html).not.toContain('internal-tabs');
      }
      for (const p of ['/internals.html', '/js/site/internal.js', '/js/site/site-analytics.js', '/api/internal/servers', '/api/internal/roles', '/api/site-analytics/days']) expect(await status(p, cookie), p).toBe(403);
      for (const what of ['servers', 'roles']) expect((await post(what, { id: s.id, tier: 'partner', email: s.owner, pages: ['servers'] }, cookie)).status).toBe(403);
    }
  });

  it('none of the pages loads Google Analytics, nor does the one that turns people away', async () => {
    for (const cookie of ['', op]) {
      for (const p of [...PAGES, 'servers/all', 'servers/partners', 'servers/messages']) {
        const res = await call(`/internals/${p}`, { cookie });
        expect(res.status, p).toBe(cookie ? 200 : 403);
        expect(await res.text(), p).not.toMatch(/googletagmanager|gtag|analytics\/track\.js/);
      }
    }
  });

  it('the old address goes on to the new one, and none of it is for search engines', async () => {
    for (const p of ['/site-analytics', '/site-analytics.html', '/site-analytics/']) {
      const res = await call(p);
      expect(res.status, p).toBe(301);
      expect(res.headers.get('Location')).toBe('/internals/analytics');
      expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
    }
    for (const [p, to] of [['', ''], ['/', '/'], ['.html', ''], ['/analytics', '/analytics'], ['/servers/partners', '/servers/partners'], ['/changelog?tag=home&who=a', '/changelog?tag=home&who=a'], ['/link/abc', '/link/abc']]) {
      const res = await call(`/internal${p}`);
      expect([res.status, res.headers.get('Location')], p).toEqual([301, `/internals${to}`]);
    }
    expect(robots).toMatch(/^Disallow: \/internal$/m);
    expect(robots).toMatch(/^Disallow: \/site-analytics$/m);
    expect(await (await call('/sitemap.xml')).text()).not.toMatch(/internal|site-analytics/);
  });

  it('an account is told whether it may see any, for the link in the landing page’s top bar', async () => {
    const told = async (cookie) => (await (await call('/api/account/me', { cookie })).json()).internals;
    const helper = await accountCookie('bar-helper@example.org');
    expect([await told(''), await told(helper), await told(op)]).toEqual([false, false, true]);
    await post('roles', { email: 'bar-helper@example.org', pages: ['github'] });
    expect(await told(helper)).toBe(true);
    await post('roles', { email: 'bar-helper@example.org', remove: true });
    expect(await told(helper)).toBe(false);
  });

  it('a super admin sees every page, with its own script', async () => {
    const root = await call('/internals', { cookie: op });
    expect([root.status, root.headers.get('Location')]).toEqual([302, '/internals/analytics']);
    for (const p of PAGES) {
      const res = await call(`/internals/${p}`, { cookie: op });
      expect(res.status, p).toBe(200);
      expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const html = await res.text();
      for (const other of PAGES) expect(html).toContain(`href="/internals/${other}"`);
      expect(html).toContain(p === 'performance' ? '/js/site/performance.js' : p === 'analytics' || p === 'github' ? '/js/site/site-analytics.js' : '/js/site/internal.js');
    }
  });

  it('an account sees the pages it was given and no others', async () => {
    const email = 'helper@example.org', helper = await accountCookie(email);
    expect((await (await post('roles', { email: 'Helper@Example.org', pages: ['github'], edit: true })).json()).people).toMatchObject([{ email, pages: ['github'], edit: false, has_account: true }]);
    expect((await call('/internals', { cookie: helper })).headers.get('Location')).toBe('/internals/github');
    const html = await (await call('/internals/github', { cookie: helper })).text();
    expect(html).not.toContain('/internals/servers');
    expect(html).not.toContain('/internals/changelog');
    for (const p of ['/internals/analytics', '/internals/servers', '/internals/changelog', '/internals/roles', '/js/site/internal.js', '/api/internal/servers', '/api/internal/roles', '/api/site-analytics/data']) expect(await status(p, helper), p).toBe(403);
    expect(await status('/api/site-analytics/days', helper)).toBe(200);
    // only super admins hand these out, and never to themselves by another's request
    expect((await post('roles', { email, pages: ['servers'], edit: true }, helper)).status).toBe(403);
    expect((await post('roles', { email: 'x@example.org', pages: ['servers'] }, op, { Origin: 'https://evil.example' })).status).toBe(403);
    for (const bad of [{ email, pages: [] }, { email, pages: ['roles'] }, { email: 'nope', pages: ['github'] }, { email: OPERATOR, pages: ['github'] }]) expect((await post('roles', bad)).status).toBe(400);
    expect((await (await post('roles', { email, remove: true })).json()).people).toEqual([]);
    expect(await status('/internals/github', helper)).toBe(403);
  });
});

describe('temporary links', () => {
  afterEach(() => { vi.useRealTimers(); });
  const make = async (minutes) => (await (await post('links', { minutes })).json());
  const open = async (link, cookie) => {
    const res = await call(new URL(link.url).pathname, { cookie });
    return { res, cookie: (res.headers.get('Set-Cookie') || '').split(';')[0] };
  };
  // only the clock: the requests still need their timers
  const later = (minutes) => vi.useFakeTimers({ now: Date.now() + minutes * 60_000, toFake: ['Date'] });

  it('only super admins make them, for one of the times offered', async () => {
    const email = 'linker@example.org', helper = await accountCookie(email);
    await post('roles', { email, pages: ['analytics', 'performance', 'github', 'servers', 'changelog'], edit: true });
    for (const cookie of ['', helper]) expect((await post('links', { minutes: 60 }, cookie)).status).toBe(403);
    expect((await post('links', { minutes: 60 }, op, { Origin: 'https://evil.example' })).status).toBe(403);
    for (const minutes of [0, 61, '60', null, 100000]) expect((await post('links', { minutes })).status).toBe(400);
    for (const minutes of [5, 15, 60, 180, 360, 720, 1440, 2880]) expect((await make(minutes)).until - Date.now() / 1000).toBeCloseTo(minutes * 60, -1);
    await post('roles', { email, remove: true });
  });

  it('shows every page but Roles, and changes nothing', async () => {
    const link = await make(60);
    const { res, cookie } = await open(link);
    expect([res.status, res.headers.get('Location')]).toEqual([302, '/internals']);
    expect(res.headers.get('Set-Cookie')).toMatch(/Max-Age=3(600|59\d); HttpOnly; Secure/);
    for (const p of PAGES.filter((x) => x !== 'roles')) {
      const page = await call(`/internals/${p}`, { cookie });
      expect(page.status, p).toBe(200);
      const html = await page.text();
      expect(html).not.toContain('/internals/roles');
      expect(html).toContain('location.reload()');
    }
    expect(await (await call('/internals/github', { cookie: op })).text()).not.toContain('location.reload()');
    for (const p of ['/api/internal/servers', '/api/internal/partners', '/api/site-analytics/days', '/js/site/internal.js']) expect(await status(p, cookie), p).toBe(200);
    expect((await (await call('/api/internal/servers', { cookie })).json()).me).toEqual({ email: null, edit: false });
    for (const p of ['/internals/roles', '/api/internal/roles', '/api/internal/links']) expect(await status(p, cookie), p).toBe(403);
    const s = await makeServer('in-link');
    for (const [what, body] of [['servers', { id: s.id, tier: 'partner' }], ['partners', { join: null }], ['roles', { email: 'x@example.org', pages: ['github'] }], ['links', { minutes: 60 }], ['links', { revoke: 'a'.repeat(64) }]]) expect((await post(what, body, cookie)).status, what).toBe(403);
    expect((await call('/api/site-analytics/settings', { method: 'POST', cookie, body: { tz: 'UTC' } })).status).toBe(403);
  });

  it('stops when its time is up, for new visits and for whoever is in already', async () => {
    const link = await make(15);
    const { cookie } = await open(link);
    later(14);
    expect(await status('/internals/github', cookie)).toBe(200);
    vi.useRealTimers();
    later(16);
    for (const p of ['/internals/github', '/internals', '/api/internal/servers', '/js/site/internal.js']) expect(await status(p, cookie), p).toBe(403);
    const late = await open(link);
    expect([late.res.status, late.cookie]).toEqual([403, '']);
    const html = await late.res.text();
    expect(html).toContain('Not authorized');
    expect(html).toContain('next=%2Finternals"');
  });

  it('a changed or made-up link doesn’t work, nor does one from someone who’s no super admin now', async () => {
    const link = await make(60);
    for (const url of [`${link.url}x`, link.url.replace('/link/', '/link/e'), 'https://mcstats.test/internals/link/', 'https://mcstats.test/internals/link/a.b']) expect((await open({ url })).res.status, url).toBe(403);
    const gone = await newLink(env, 'was-super@example.org', 60);
    expect(await status(`/internals/link/${gone.token}`)).toBe(403);
  });

  it('lists the ones that work, and revoking one ends it for whoever is in', async () => {
    const active = async () => (await (await call('/api/internal/links', { cookie: op })).json()).links;
    for (const l of await active()) await post('links', { revoke: l.id });
    const a = await make(15), b = await make(60);
    const [inA, inB] = [(await open(a)).cookie, (await open(b)).cookie];
    const list = await active();
    expect(list.map((l) => l.until).sort()).toEqual([a.until, b.until]);
    expect(list.every((l) => l.by === OPERATOR)).toBe(true);
    // (the list can't be used to get in)
    expect(JSON.stringify(list)).not.toContain(a.url.split('/').pop());
    for (const l of list) expect(await status(`/internals/link/${l.id}`)).toBe(403);
    const until = async (cookie) => (await (await call('/api/internal/link', { cookie })).json()).until;
    expect([await until(inA), await until(inB), await until(op)]).toEqual([a.until, b.until, null]);
    for (const bad of [null, 5, 'x']) expect((await post('links', { revoke: bad })).status).toBe(400);
    const after = await (await post('links', { revoke: list.find((l) => l.until === b.until).id })).json();
    expect(after.links.map((l) => l.until)).toEqual([a.until]);
    for (const p of ['/internals/github', '/api/internal/link', '/api/internal/servers']) expect([await status(p, inA), await status(p, inB)], p).toEqual([200, 403]);
    expect((await open(b)).res.status).toBe(403);
    later(16);
    expect((await (await call('/api/internal/links', { cookie: await accountCookie(OPERATOR) })).json()).links).toEqual([]);
  });

  it('adds to what an account may see, and takes nothing from it', async () => {
    const email = 'both@example.org', helper = await accountCookie(email);
    await post('roles', { email, pages: ['servers'], edit: true });
    const { cookie } = await open(await make(15), helper);
    const both = `${helper}; ${cookie}`;
    expect(await status('/internals/github', both)).toBe(200);
    expect((await (await call('/api/internal/servers', { cookie: both })).json()).me).toEqual({ email, edit: true });
    later(16);
    expect(await status('/internals/github', both)).toBe(403);
    expect(await status('/internals/servers', both)).toBe(200);
    vi.useRealTimers();
    await post('roles', { email, remove: true });
  });
});

describe('servers and limits', () => {
  let s;
  const find = async (cookie = op) => (await (await call('/api/internal/servers', { cookie })).json()).servers.find((x) => x.id === s.id);
  beforeAll(async () => { s = await makeServer('in-limits', { linked: false }); });

  it('lists every server, private ones too, by what they’ve used and nothing else', async () => {
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (t) => t.meter.check());
    const row = await find();
    expect(row).toMatchObject({ slug: 'in-limits', public: false, tier: 'basic', limits: {}, featured: false });
    expect(Object.keys(row).sort()).toEqual(['created_at', 'exempt', 'expiry', 'featured', 'heard_at', 'id', 'limits', 'linked_at', 'mod', 'name', 'public', 'slug', 'tier', 'updated_at', 'used']);
    expect(Object.keys(row.used).sort()).toEqual(['cache', 'chat', 'liveview', 'players', 'rewinds', 'views']);
  });

  it('says when a server’s mod was last heard from, or that it never was', async () => {
    const stub = env.TENANT.get(env.TENANT.idFromName(s.id));
    expect((await find()).heard_at).toBe(0);
    // the census knows too, for a server with no report yet this week
    const then = Math.floor(Date.now() / 1000) - 86400;
    const census = (data) => env.DIRECTORY.prepare('INSERT OR REPLACE INTO server_census (server_id, data, taken_at) VALUES (?, ?, ?)').bind(s.id, JSON.stringify(data), then).run();
    await env.DIRECTORY.prepare('DELETE FROM server_usage WHERE server_id = ?').bind(s.id).run();
    expect(await find()).toMatchObject({ heard_at: null, used: null });
    await census({ failed: true });
    expect((await find()).heard_at).toBe(null);
    await census({ first_upload_at: null, last_upload_at: null });
    expect((await find()).heard_at).toBe(0);
    await census({ first_upload_at: then - 60, last_upload_at: then });
    expect((await find()).heard_at).toBe(then);
    // and the newer of the two counts
    await runInDurableObject(stub, (t) => { t.put('LAST_UPLOAD_AT', then + 3600); t.load(); return t.meter.check(); });
    expect((await find()).heard_at).toBe(then + 3600);
    // a new week has no report yet: last week's still says
    await env.DIRECTORY.prepare("UPDATE server_usage SET week = '2020-01-06' WHERE server_id = ?").bind(s.id).run();
    expect(await find()).toMatchObject({ heard_at: then + 3600, used: null });
    await runInDurableObject(stub, (t) => t.meter.check());
  });

  it('says whether a server is queued for deletion, and why', async () => {
    const t = Math.floor(Date.now() / 1000), DAY = 86400;
    const q = await makeServer('in-queue', { linked: false }), stub = env.TENANT.get(env.TENANT.idFromName(q.id));
    const see = async () => (await (await call('/api/internal/servers', { cookie: op })).json()).servers.find((x) => x.id === q.id).expiry;
    const policy = async (key, value) => { await env.DIRECTORY.prepare("INSERT OR REPLACE INTO site_settings (key, value, set_by, set_at) VALUES (?, ?, 'test', 1)").bind(key, String(value)).run(); forgetPolicy(); };
    await policy('expiry_from', t + 60);
    expect(await see()).toMatchObject({ kind: 'unlinked', held: true, deletes_at: null, first_email: null });
    await policy('expiry_from', t - 100 * DAY);
    expect(await see()).toMatchObject({ kind: 'unlinked', held: false, first_email: null, last_email: null });
    await stub.setExpiry({ kind: 'unlinked', last: null, warned_at: t, delete_at: t + 5 * DAY });
    expect(await see()).toMatchObject({ kind: 'unlinked', first_email: t, last_email: null, deletes_at: t + 5 * DAY });
    // linked and running: nothing to say. Quiet for 24 days: inactive
    await link(q.id);
    expect(await see()).toBe(null);
    await link(q.id, t - 24 * DAY);
    await stub.setExpiry({ kind: 'inactive', last: t - 24 * DAY, warned_at: t - DAY, delete_at: t + 6 * DAY });
    expect(await see()).toMatchObject({ kind: 'inactive', since: t - 24 * DAY, first_email: t - DAY, deletes_at: t + 6 * DAY });
    // exempt: out of the queue, and not back in it by the sweep; taken off, it starts over
    expect((await post('servers', { id: q.id, exempt: 'yes' })).status).toBe(400);
    expect((await (await post('servers', { id: q.id, exempt: true })).json()).server).toMatchObject({ exempt: true, expiry: { kept: true } });
    expect(await stub.setExpiry({ kind: 'inactive', last: t - 24 * DAY, warned_at: t, delete_at: t + 7 * DAY })).toEqual({ error: 'heard' });
    await post('servers', { id: q.id, tier: 'basic' }); // (another change leaves it)
    expect(await see()).toEqual({ kept: true });
    expect((await (await post('servers', { id: q.id, exempt: false })).json()).server).toMatchObject({ exempt: false, expiry: { kind: 'inactive', first_email: null } });
    // the server from before servers had their own is exempt until someone says otherwise
    await runInDurableObject(stub, (o) => { o.put('EXPIRY_KEEP', ''); o.put('LEGACY', '1'); o.load(); });
    expect(await see()).toEqual({ kept: true });
  });

  it('changes a tier and single limits, which the server goes by at once', async () => {
    const own = async () => { const d = await (await call(`/${s.slug}/api/admin/usage`, { cookie: s.cookie })).json(); return { tier: d.tier, ...Object.fromEntries(d.metrics.map((m) => [m.id, m.limit])) }; };
    expect((await (await post('servers', { id: s.id, tier: 'partner', limits: { chat: 7 } })).json()).server).toMatchObject({ tier: 'partner', limits: { chat: 7 } });
    expect(await own()).toMatchObject({ tier: 'partner', chat: 7, cache: 2000 });
    expect((await (await call(`/${s.slug}/api/moderation`, { cookie: s.cookie })).json()).plan).toMatchObject({ partner: true, max: 120, record_max: 15 });
    await post('servers', { id: s.id, tier: 'basic', limits: { chat: null } });
    expect(await own()).toMatchObject({ tier: 'basic', chat: 100_000, cache: 500 });
    for (const bad of [{ tier: 'gold' }, { limits: { chat: -1 } }, { limits: { chat: 1.5 } }, { limits: { rows: 1 } }, { limits: { players: 5 } }, { limits: [] }, { featured: 1 }]) expect((await post('servers', { id: s.id, ...bad })).status, JSON.stringify(bad)).toBe(400);
    expect((await post('servers', { id: 'ffffffffffffffff', tier: 'partner' })).status).toBe(404);
  });

  it('can be looked at without being changed, and the server’s own owner can’t change its tier', async () => {
    const email = 'looker@example.org', looker = await accountCookie(email);
    await post('roles', { email, pages: ['servers'], edit: false });
    expect(await find(looker)).toMatchObject({ slug: 'in-limits' });
    expect((await post('servers', { id: s.id, tier: 'partner' }, looker)).status).toBe(403);
    await post('roles', { email, pages: ['servers'], edit: true });
    expect((await post('servers', { id: s.id, limits: { rewinds: 5 } }, looker)).status).toBe(200);
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { partner: true } });
    expect((await find()).tier).toBe('basic');
  });

  it('puts a public server’s banner on the home page and takes it off, those made by hand too', async () => {
    const shown = async () => { forgetPartners(); return [...(await (await call('/')).text()).matchAll(/<article class="home-partner" data-server="([^"]+)"/g)].map((m) => m[1]); };
    const onJoin = async () => { forgetPartners(); return [...(await (await call('/join')).text()).matchAll(/<a class="join-partner" data-server="([^"]+)"/g)].map((m) => m[1]); };
    expect([...page.matchAll(/data-server="([^"]+)"/g)].map((m) => m[1])).toEqual(BY_HAND);
    expect(await shown()).toEqual(BY_HAND);
    expect((await post('servers', { id: s.id, featured: true })).status).toBe(409); // private
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { public: true, about: 'Fun <b>& games</b>' } });
    expect((await post('servers', { id: s.id, featured: true })).status).toBe(200);
    expect(await shown()).toEqual([...BY_HAND, s.id]);
    expect(await onJoin()).toEqual([...BY_HAND, s.id]);
    expect(await (await call('/join')).text()).not.toContain('View more'); // three fit
    expect(await (await call('/')).text()).not.toContain('Fun <b>');
    await env.DIRECTORY.prepare('UPDATE server_limits SET featured = 0 WHERE server_id = ?').bind(BY_HAND[0]).run();
    expect(await shown()).toEqual([BY_HAND[1], s.id]);
    expect(await onJoin()).toEqual([BY_HAND[1], s.id]);
    const join = await (await call('/join')).text();
    expect(join).toContain(`href="/${s.slug}#/"`);
    await env.DIRECTORY.prepare('UPDATE server_limits SET featured = 1 WHERE server_id = ?').bind(BY_HAND[0]).run();
    // private again: it's gone from there by itself
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { public: false, password: s.password, confirm: s.password } });
    expect(await shown()).toEqual(BY_HAND);
  });

  it('gives a banner made by hand its server’s own description, and keeps the rest of it', async () => {
    const [id] = BY_HAND;
    const shown = async () => { forgetPartners(); return (await (await call('/')).text()).match(new RegExp(`<article class="home-partner" data-server="${id}"[\\s\\S]*?</article>`))[0]; };
    const words = (html) => html.match(/class="home-partner-about"[^>]*>([^<]*)</)[1];
    const written = await shown();
    await env.DIRECTORY.prepare(`INSERT INTO servers (id, slug, name, join_salt, join_hash, join_iter, owner_email, created_at, public)
      VALUES (?, 'by-hand', 'By hand', 'x', 'x', 1, 'by-hand@example.org', 1, 1)`).bind(id).run();
    const set = (about) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(id)), (t) => { t.put('PUBLIC', '1'); t.put('ABOUT', about); t.load(); });
    try {
      await set('');
      expect(await shown()).toBe(written); // none of its own: the page's
      await set('New <b>words</b> for $& $1');
      const now = await shown();
      expect(words(now)).toBe('New &#60;b&#62;words&#60;/b&#62; for $&#38; $1');
      expect(now.replace(words(now), () => words(written))).toBe(written); // its addresses, tag and links too
      await set('Newer');
      expect(words(await shown())).toBe('Newer');
    } finally {
      await env.DIRECTORY.prepare('DELETE FROM servers WHERE id = ?').bind(id).run();
      forgetPartners();
    }
  });

  it('changes the addresses on a partner’s banner, and puts its own back', async () => {
    const t = await makeServer('in-ips');
    await call(`/${t.slug}/api/admin/server`, { method: 'POST', cookie: t.cookie, body: { public: true } });
    const ips = async (id) => { forgetPartners(); return [...(await (await call('/')).text()).match(new RegExp(`data-server="${id}"[\\s\\S]*?</article>`))[0].matchAll(/data-copy="([^"]+)" title="([^"]+)"><span data-l10n-skip>([^<]+)</g)].map((m) => m.slice(1)); };
    const listed = async (id) => (await (await call('/api/internal/partners', { cookie: op })).json()).home.find((s) => s.id === id);
    const set = (id, list, cookie) => post('partners', { banner: { id, ips: list } }, cookie);
    const java = { label: 'Java', address: 'play.example.org:25566' };
    expect((await set(t.id, [java])).status).toBe(409); // not on the front page
    await post('servers', { id: t.id, featured: true });
    try {
      // what the page is told of the banners made by hand is what they have in public/index.html
      for (const id of BY_HAND) expect((await listed(id)).ips.map((x) => x.address)).toEqual((await ips(id)).map((x) => x[0]));
      for (const id of [BY_HAND[0], t.id]) {
        const before = await ips(id);
        const r = await set(id, [java, { label: 'Eagler', address: ' wss://play.example.org/a?b&c ' }, { label: ' Our <b>own</b>  words ', address: 'all.example.org' }]);
        expect(r.status).toBe(200);
        expect((await r.json()).home.find((s) => s.id === id)).toMatchObject({ ips_own: false, ips: [java, { label: 'Eagler', address: 'wss://play.example.org/a?b&c' }, { label: 'Our <b>own</b> words' }] });
        expect(await ips(id)).toEqual([['play.example.org:25566', 'Copy the Java address', 'Java'], ['wss://play.example.org/a?b&#38;c', 'Copy the Eagler address', 'Eagler'], ['all.example.org', 'Copy the address', 'Our &#60;b&#62;own&#60;/b&#62; words']]);
        expect((await set(id, [])).status).toBe(200);
        expect(await ips(id)).toEqual([]);
        expect((await set(id, null)).status).toBe(200);
        expect(await ips(id)).toEqual(before);
        expect((await listed(id)).ips_own).toBe(true);
      }
      // no label: only the address
      expect((await set(t.id, [{ label: ' ', address: 'a.b' }])).status).toBe(200);
      forgetPartners();
      expect(await (await call('/')).text()).toContain('data-copy="a.b" title="Copy the address"><code>a.b</code>');
      // saved before labels could be typed
      await env.DIRECTORY.prepare('UPDATE site_settings SET value = ? WHERE key = ?').bind(JSON.stringify([{ type: 'both', address: 'old.example.org' }]), `partner_ips:${t.id}`).run();
      expect((await listed(t.id)).ips).toEqual([{ label: 'Java & Bedrock', address: 'old.example.org' }]);
      expect(await ips(t.id)).toEqual([['old.example.org', 'Copy the address', 'Java &#38; Bedrock']]);
      for (const bad of [undefined, 'x', [{ label: 1, address: 'a.b' }], [{ label: 'Java' }], [{ label: 'Java', address: ' ' }], [{ label: 'Java', address: 'a b' }], [{ label: 'Java', address: 'a.b/c' }],
        [{ type: 'java', address: 'a.b' }], [{ label: 'x'.repeat(41), address: 'a.b' }], [{ label: 'Java', address: '"><script>' }], Array(7).fill(java)]) expect((await set(t.id, bad)).status, JSON.stringify(bad)).toBe(400);
      expect((await post('partners', { banner: null })).status).toBe(400);
      for (const cookie of ['', t.cookie]) expect((await set(t.id, [java], cookie)).status).toBe(403);
    } finally {
      await post('servers', { id: t.id, featured: false });
      forgetPartners();
    }
  });

  it('adds, changes and takes away the links on a partner’s banner', async () => {
    // (the one the test above made, which is public: only so many can be made from one address)
    const t = { ...await env.DIRECTORY.prepare("SELECT id FROM servers WHERE slug = 'in-ips'").first(), cookie: await accountCookie('owner-in-ips@example.org') };
    const html = async (id) => { forgetPartners(); return (await (await call('/')).text()).match(new RegExp(`data-server="${id}"[\\s\\S]*?</article>`))[0]; };
    const links = async (id) => [...(await html(id)).matchAll(/<a class="home-partner-more" href="([^"]+)" target="_blank" rel="noopener">([^<]+)</g)].map((m) => m.slice(1));
    const listed = async (id) => (await (await call('/api/internal/partners', { cookie: op })).json()).home.find((s) => s.id === id);
    const set = (id, list, cookie) => post('partners', { banner: { id, links: list } }, cookie);
    const site = { label: 'Our <b>site</b>', url: 'https://example.org/a?b&c' };
    expect((await set(t.id, [site])).status).toBe(409); // not on the front page
    await post('servers', { id: t.id, featured: true });
    try {
      await post('partners', { banner: { id: t.id, ips: null } });
      // what the page is told of the banners made by hand is what they have in public/index.html
      for (const id of BY_HAND) expect((await listed(id)).links.map((x) => [x.url, x.label])).toEqual(await links(id));
      expect((await links(BY_HAND[0])).map((x) => x[1])).toEqual(['See it on Eaglercraft']);
      for (const id of [BY_HAND[0], t.id]) {
        const before = await html(id);
        const r = await set(id, [site, { label: ' Our  Discord ', url: 'discord.gg/x' }]);
        expect(r.status).toBe(200);
        expect((await r.json()).home.find((s) => s.id === id)).toMatchObject({ links_own: false, ips_own: true, links: [site, { label: 'Our Discord', url: 'https://discord.gg/x' }] });
        expect(await links(id)).toEqual([['https://example.org/a?b&#38;c', 'Our &#60;b&#62;site&#60;/b&#62;'], ['https://discord.gg/x', 'Our Discord']]);
        expect(await html(id)).toContain('View their stats');
        expect((await set(id, [])).status).toBe(200);
        expect(await links(id)).toEqual([]);
        expect((await set(id, null)).status).toBe(200);
        expect(await html(id)).toBe(before);
      }
      for (const bad of ['x', [{ label: 'x' }], [{ label: '', url: 'https://a.b' }], [{ label: 'x', url: '' }], [{ label: 'x', url: 'javascript:alert(1)' }], [{ label: 'x', url: 'javascript://a.b/%0aalert(1)' }],
        [{ label: 'x', url: 'ftp://a.b' }], [{ label: 'x', url: 'nowhere' }], [{ label: 'x', url: 'https://a.b/c d' }], [{ label: 'x'.repeat(41), url: 'https://a.b' }], Array(5).fill(site)]) expect(cleanLinks(bad).error, JSON.stringify(bad)).toBeTruthy(); // (not sent: an account's requests are limited)
      // one bad list: neither is saved
      expect((await post('partners', { banner: { id: t.id, ips: [{ label: '', address: 'a.b' }], links: 'x' } })).status).toBe(400);
      expect(await listed(t.id)).toMatchObject({ ips_own: true, links_own: true });
      for (const cookie of ['', t.cookie]) expect((await set(t.id, [site], cookie)).status).toBe(403);
    } finally {
      await post('servers', { id: t.id, featured: false });
      forgetPartners();
    }
  });

  it('says cracked or premium on every banner on the home page only when that’s switched on', async () => {
    const t = await makeServer('in-tagged');
    await call(`/${t.slug}/api/admin/server`, { method: 'POST', cookie: t.cookie, body: { public: true } });
    await post('servers', { id: t.id, featured: true });
    const tags = async () => { forgetPartners(); return [...(await (await call('/')).text()).matchAll(/<article class="home-partner" data-server="([^"]+)"[\s\S]*?<\/article>/g)].map((m) => [m[1], m[0].match(/home-partner-auth" data-kind="(\w+)"/)?.[1] ?? null]); };
    const hand = [[BY_HAND[0], 'cracked'], [BY_HAND[1], 'premium']];
    const seen = (uuid) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(t.id)), (o) => {
      o.ctx.storage.sql.exec('DELETE FROM cache');
      o.ctx.storage.sql.exec('INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, 1)', uuid, `P${uuid[14]}`);
    });
    try {
      expect((await tags()).map((x) => x[1])).toEqual([null, null, null]); // off until it's switched on
      await post('partners', { tags: true });
      expect(await tags()).toEqual([...hand, [t.id, null]]); // nobody to tell by yet
      await seen('00000000-0000-4000-8000-000000000001');
      expect(await tags()).toEqual([...hand, [t.id, 'premium']]);
      await seen('00000000-0000-3000-8000-000000000002');
      expect(await tags()).toEqual([...hand, [t.id, 'cracked']]);
      expect((await post('partners', { tags: 'no' })).status).toBe(400);
      expect((await post('partners', { tags: false }, t.cookie)).status).toBe(403);
      expect(await (await post('partners', { tags: false })).json()).toMatchObject({ tags: false });
      expect((await tags()).map((x) => x[1])).toEqual([null, null, null]);
      const html = await (await call('/')).text();
      expect(html).not.toContain('auth-tip');
      expect(html).toContain('See it on Eaglercraft'); // the rest of the banner stays
      expect(await (await post('partners', { tags: true })).json()).toMatchObject({ tags: true });
      expect(await tags()).toEqual([...hand, [t.id, 'cracked']]);
    } finally {
      await post('servers', { id: t.id, featured: false });
      forgetPartners();
    }
  });

  it('puts the partners on the home page in the order chosen, and any two public servers on /join', async () => {
    const on = async (path, what) => { forgetPartners(); return [...(await (await call(path)).text()).matchAll(new RegExp(`<(?:article|a) class="${what}" data-server="([^"]+)"`, 'g'))].map((m) => m[1]); };
    const home = () => on('/', 'home-partner'), join = () => on('/join', 'join-partner');
    const lists = async (cookie = op) => (await call('/api/internal/partners', { cookie })).json();
    const [a, b] = [await makeServer('in-join-a'), await makeServer('in-join-b')];
    await call(`/${a.slug}/api/admin/server`, { method: 'POST', cookie: a.cookie, body: { public: true } });
    const now = (await lists()).home.map((x) => x.id);
    expect(now.slice(0, 2)).toEqual(BY_HAND);
    expect(await lists()).toMatchObject({ custom: false, max: 12, first: 3, join: BY_HAND.map((id) => ({ id })) });

    // the home page's order, which /join follows until it has its own
    const turned = [BY_HAND[1], BY_HAND[0], ...now.slice(2)];
    expect((await post('partners', { home: turned })).status).toBe(200);
    expect((await home()).slice(0, 2)).toEqual([BY_HAND[1], BY_HAND[0]]);
    expect(await (await call('/')).text()).toContain('play.wysterncraft.xyz'); // the whole banner moved
    expect(await join()).toEqual([BY_HAND[1], BY_HAND[0]]);
    expect((await post('partners', { home: [BY_HAND[0]] })).status).toBe(409);

    // its own: any public server, the first three in view and the rest behind a button
    expect(await (await post('partners', { join: [a.id, BY_HAND[0]] })).json()).toMatchObject({ custom: true, join: [{ id: a.id }, { id: BY_HAND[0] }] });
    expect(await join()).toEqual([a.id, BY_HAND[0]]);
    expect((await home())).not.toContain(a.id);
    expect((await post('partners', { join: [b.id] })).status).toBe(409); // private
    const [c, d] = [await makeServer('in-join-c'), await makeServer('in-join-d')];
    for (const x of [c, d]) await call(`/${x.slug}/api/admin/server`, { method: 'POST', cookie: x.cookie, body: { public: true } });
    expect((await post('partners', { join: [a.id, ...BY_HAND, c.id, d.id] })).status).toBe(200);
    expect(await join()).toEqual([a.id, ...BY_HAND, c.id, d.id]);
    const [first, rest] = (await (await call('/join')).text()).split('id="join-partners-rest" hidden>');
    expect(first.match(/class="join-partner"/g)).toHaveLength(3);
    expect(rest.match(/class="join-partner"/g)).toHaveLength(2);
    expect(rest).toContain('View more…');
    for (const bad of [{}, { join: 'x' }, { join: [a.id, a.id] }, { join: Array.from({ length: 13 }, (_, i) => `x${i}`) }, { home: 1 }]) expect((await post('partners', bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await post('partners', { join: [] })).status).toBe(200);
    expect(await (await call('/join')).text()).not.toContain('join-partners');
    await post('partners', { join: null });
    expect(await join()).toEqual([BY_HAND[1], BY_HAND[0]]);

    // who may: whoever sees Servers and limits looks, and only those who may change servers change it
    const email = 'arranger@example.org', helper = await accountCookie(email);
    for (const cookie of ['', a.cookie, helper]) {
      expect(await status('/api/internal/partners', cookie)).toBe(403);
      expect(await status('/internals/servers/partners', cookie)).toBe(403);
      expect((await post('partners', { join: [] }, cookie)).status).toBe(403);
    }
    await post('roles', { email, pages: ['servers'], edit: false });
    expect(await status('/internals/servers/partners', helper)).toBe(200);
    expect((await lists(helper)).me).toEqual({ email, edit: false });
    expect((await post('partners', { join: [] }, helper)).status).toBe(403);
    expect(await (await call('/internals/servers/partners', { cookie: op })).text()).toContain('data-part="partners"');
    expect(await (await call('/internals/servers/all', { cookie: op })).text()).toContain('data-part="all"');
    expect((await call('/internals/servers/nope', { cookie: op })).status).toBe(302);
  });
});
