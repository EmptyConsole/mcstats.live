// Admin → Server (src/admin/serveradmin.js): a server's name, address, password, look and extensions, changed
// from its own dashboard, by the right people only.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, cookieOf, idCookie, link, makeServer, viewerCookie } from '../helpers.js';
import { cleanLang, fromAcceptLanguage } from '../../src/pages/lang.js';

const both = (...c) => c.filter(Boolean).join('; ');
const settings = (server, cookie, body) => call(`/${server.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, body });
const page = async (slug, cookie) => (await call(`/${slug}`, { cookie })).text();
async function invite(server, email, role) {
  const res = await call(`/api/site/servers/${server.slug}/invite`, { method: 'POST', cookie: server.cookie, body: { email, role } });
  expect(res.status).toBe(200);
  return idCookie(server, email);
}

describe('who can change what', () => {
  it('members and viewers can’t see or change the server’s details', async () => {
    const a = await makeServer('sa-members');
    expect((await settings(a, await viewerCookie(a))).status).toBe(403);
    // admins are offered the mod to download; it isn't something viewers are shown
    expect((await (await settings(a, await idCookie(a, a.owner))).json()).mod).toMatchObject({ jar_url: expect.stringMatching(/^\/downloads\/mcstats-fabric-[\d.]+\+mc[\d.]+\.jar$/) });
    const member = await invite(a, 'member@example.org', 'member');
    expect((await settings(a, member)).status).toBe(403);
    expect((await settings(a, member, { accent: 'blue' })).status).toBe(403);
    expect((await settings(a, null)).status).toBe(401);
  });

  it('an admin sets the name and the look, and the password and visibility too, and switches extensions', async () => {
    const a = await makeServer('sa-admin');
    const admin = await invite(a, 'helper@example.org', 'admin');
    const got = await (await settings(a, admin)).json();
    expect(got).toMatchObject({ slug: a.slug, accent: 'green', tab_style: 'line', public: false, has_password: true, extensions: [] });
    expect(got.can).toEqual({ owner: true });
    // the extensions it could have: all of them
    expect(got.known_extensions.map((x) => x.id)).toEqual(expect.arrayContaining(['mmocore', 'eggsmp']));

    const ok = await settings(a, admin, { name: 'Renamed', accent: 'blue', tab_style: 'frame' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ name: 'Renamed', accent: 'blue', tab_style: 'frame' });
    for (const body of [{ password: 'another-password', confirm: 'another-password' }, { public: true }]) {
      const r = await settings(a, admin, body);
      expect(r.status, await r.clone().text()).toBe(200);
    }
    expect((await settings(a, admin, { public: false })).status).toBe(200);
    expect((await (await settings(a, admin, { extensions: ['mmocore'] })).json()).extensions).toEqual(['mmocore']);
    expect((await (await settings(a, admin, { extensions: [] })).json()).extensions).toEqual([]);
    // the banner at the top of Activity (icon, description, and whether Layout shows it) is an admin's too
    const png = new Uint8Array(40);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 64);
    new DataView(png.buffer).setUint32(20, 64);
    const banner = await settings(a, admin, { about: 'For friends.', icon: `data:image/png;base64,${btoa(String.fromCharCode(...png))}`, layout: { home: [{ id: 'about', w: 'full', hide: true }] } });
    expect(banner.status, await banner.clone().text()).toBe(200);
    const set = await banner.json();
    expect(set).toMatchObject({ about: 'For friends.', icon: expect.stringMatching(/^\/api\/icon/) });
    expect(set.layout.home.find((x) => x.id === 'about').hide).toBe(true);
    expect((await (await settings(a, admin, { about: '', icon: '' })).json())).toMatchObject({ about: '', icon: null });
    // what's behind that header: one of the backdrops, shown on the page; anything else is refused
    expect((await (await settings(a, admin)).json()).banner_bg).toBe('');
    expect((await (await settings(a, admin, { banner_bg: 'art' })).json()).banner_bg).toBe('art');
    expect(await (await call(`/${a.slug}`, { cookie: admin })).text()).toContain('"banner_bg":"art"');
    const bad = await settings(a, admin, { banner_bg: 'url(https://example.com/x.png)' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).field).toBe('banner_bg');
    expect((await (await settings(a, admin, { banner_bg: '' })).json()).banner_bg).toBe('');
    // an admin of another server gets nowhere here
    const b = await makeServer('sa-admin-b');
    expect((await settings(a, await idCookie(b, b.owner), { accent: 'green' })).status).toBe(401);
  });

  it('the leaderboard says where the data starts unless the server was new when it was linked', async () => {
    const a = await makeServer('sa-datanote');
    const admin = await invite(a, 'note-helper@example.org', 'admin');
    expect((await (await settings(a, admin)).json()).data_note).toBe(true);
    expect(await (await call(`/${a.slug}`, { cookie: admin })).text()).toContain('"data_note":true');
    expect((await (await settings(a, admin, { data_note: false })).json()).data_note).toBe(false);
    expect(await (await call(`/${a.slug}`, { cookie: admin })).text()).toContain('"data_note":false');
    // made on /new with "This is a new server" ticked: off from the start
    const cookie = await idCookie(a, 'fresh-owner@example.org');
    const made = await call('/api/site/servers', { method: 'POST', cookie, body: { name: 'Fresh', slug: 'sa-fresh', visibility: 'public', fresh: true } });
    expect(made.status, await made.clone().text()).toBe(200);
    await link(await env.DIRECTORY.prepare('SELECT id FROM servers WHERE slug = ?').bind('sa-fresh').first('id'));
    expect(await (await call('/sa-fresh', { cookie })).text()).toContain('"data_note":false');
    // members can't change it
    expect((await settings(a, await invite(a, 'note-member@example.org', 'member'), { data_note: true })).status).toBe(403);
    expect((await settings(a, await invite(a, 'note-member2@example.org', 'member'), { banner_bg: 'night' })).status).toBe(403);
  });

  it('an admin picks the time zone by place; the dashboard then shows times in it', async () => {
    const a = await makeServer('sa-tz');
    const admin = await invite(a, 'tz-helper@example.org', 'admin');
    const status = async () => (await (await call(`/${a.slug}/api/status?season=1`, { cookie: await viewerCookie(a) })).json()).tz;
    // made without a zone (the tests' requests carry none): UTC
    expect((await (await settings(a, admin)).json()).tz).toBe('UTC');
    expect(await status()).toBe('UTC');

    const ok = await settings(a, admin, { tz: 'america/los_angeles' });
    expect(ok.status).toBe(200);
    expect((await ok.json()).tz).toBe('America/Los_Angeles');
    expect(await status()).toBe('America/Los_Angeles');
    expect((await (await call(`/${a.slug}/api/admin/seasons`, { cookie: admin })).json()).tz).toBe('America/Los_Angeles');

    // only places: not abbreviations, fixed offsets or made-up names; a refused one changes nothing
    for (const tz of ['PST', '+08:00', 'Etc/GMT+8', 'Mars/Olympus_Mons', '', 'America/Los_Angeles; DROP']) {
      const res = await settings(a, admin, { tz });
      expect(res.status, tz).toBe(400);
      expect((await res.json()).field).toBe('tz');
    }
    expect(await status()).toBe('America/Los_Angeles');
    expect((await (await settings(a, admin, { tz: 'UTC' })).json()).tz).toBe('UTC');
    expect((await (await settings(a, admin, { tz: 'Asia/Kolkata' })).json()).tz).toMatch(/^Asia\/(Kolkata|Calcutta)$/);
    // members can't
    expect((await settings(a, await invite(a, 'tz-member@example.org', 'member'), { tz: 'Europe/London' })).status).toBe(403);
  });

  it('times are in each viewer’s own zone and viewers pick theirs, both on unless an admin switches them off', async () => {
    const a = await makeServer('sa-tz-viewer');
    const admin = await invite(a, 'tzv-helper@example.org', 'admin');
    const page = async () => (await call(`/${a.slug}`, { cookie: admin })).text();
    const got = await (await settings(a, admin)).json();
    expect([got.tz_viewer, got.tz_pick]).toEqual([true, true]);
    expect(await page()).toContain('"tz_viewer":true,"tz_pick":true');

    const ok = await settings(a, admin, { tz_viewer: false, tz_pick: false });
    expect(ok.status).toBe(200);
    const saved = await ok.json();
    expect([saved.tz_viewer, saved.tz_pick]).toEqual([false, false]);
    expect(await page()).toContain('"tz_viewer":false,"tz_pick":false');
    // members can't
    expect((await settings(a, await invite(a, 'tzv-member@example.org', 'member'), { tz_viewer: false })).status).toBe(403);
  });

  it('owners and admins switch any extension on and off, and only that server’s page then loads them', async () => {
    const a = await makeServer('sa-extension-a');
    const b = await makeServer('sa-extension-b');
    const owner = await idCookie(a, a.owner);
    expect(await page(a.slug, owner)).not.toContain('"/extensions/');
    // a member can't switch any, nor one of the site's operators who isn't an admin here
    for (const cookie of [await invite(a, 'extension-member@example.org', 'member'), await idCookie(a, 'operator@example.org')]) {
      expect([401, 403]).toContain((await settings(a, cookie, { extensions: ['eggsmp'] })).status);
    }
    const admin = await invite(a, 'extension-admin@example.org', 'admin');
    for (const cookie of [owner, admin]) {
      const state = await (await settings(a, cookie)).json();
      expect(state.known_extensions.find((x) => x.id === 'eggsmp')).toMatchObject({ name: 'Nueva Eggs' });
      const unknown = await settings(a, cookie, { extensions: ['nope'] });
      expect(unknown.status).toBe(400);
      expect((await unknown.json()).error).toMatch(/extension/);
      expect((await (await settings(a, cookie, { extensions: ['mmocore', 'eggsmp'] })).json()).extensions).toEqual(['eggsmp', 'mmocore']);
      expect((await (await settings(a, cookie, { extensions: [] })).json()).extensions).toEqual([]);
    }
    expect((await (await settings(a, admin, { extensions: ['eggsmp'] })).json()).extensions).toEqual(['eggsmp']);

    const html = await page(a.slug, owner);
    // the section is called Extensions, at its new address (the dashboard still opens the old #/admin/addons)
    expect(html).toContain('<a href="#/admin/extensions" id="adm-tab-extensions">Extensions');
    expect(html).not.toMatch(/>Add-ons</);
    expect(html).toContain('<script src="/extensions/eggsmp/extension.js" defer></script>');
    expect(html).toContain('<link rel="stylesheet" href="/extensions/eggsmp/extension.css">');
    expect(html.indexOf('/extensions/eggsmp/extension.js')).toBeLessThan(html.indexOf('src="/js/dashboard/app.js"'));
    expect(await page(b.slug, await idCookie(b, b.owner))).not.toContain('"/extensions/');
  });

  it('the first server, copied in from before, keeps its eggs', async () => {
    const res = await call('/api/ops/servers', {
      method: 'POST', headers: { Authorization: `Bearer ${env.OPS_TOKEN}` },
      body: { slug: env.LEGACY_SLUG, name: 'eggSMP', owner: 'owner@example.org', password: 'first-server-pw', legacy: true },
    });
    expect(res.status).toBe(200);
    const first = { slug: env.LEGACY_SLUG, password: 'first-server-pw', id: (await res.json()).id };
    const owner = await idCookie(first, 'owner@example.org');
    expect(await page(first.slug, owner)).toContain('/extensions/eggsmp/extension.js');
    // the old shared mod token finds it by its address, so the address stays while that token is in use
    const moved = await settings(first, owner, { slug: 'eggsmp-moved' });
    expect(moved.status).toBe(400);
    expect((await moved.json()).field).toBe('slug');
  });
});

describe('the look', () => {
  it('is on the page before it’s drawn: green and line unless the server chose otherwise', async () => {
    const a = await makeServer('sa-look');
    const owner = await idCookie(a, a.owner);
    expect(await page(a.slug, owner)).toMatch(/<html[^>]* data-accent="green" data-tabs="line"/);
    expect((await settings(a, owner, { accent: 'blue', tab_style: 'frame' })).status).toBe(200);
    expect(await page(a.slug, owner)).toMatch(/<html[^>]* data-accent="blue" data-tabs="frame"/);
    // a custom color, with text that can be read on it (dark on a light color, white on a dark one)
    expect((await (await settings(a, owner, { accent: '#FFD23F' })).json()).accent).toBe('#ffd23f');
    expect(await page(a.slug, owner)).toMatch(/data-accent="custom" data-tabs="frame" style="--accent-custom:#ffd23f;--accent-ink:#16181b"/);
    expect((await settings(a, owner, { accent: '#5b2a86' })).status).toBe(200);
    expect(await page(a.slug, owner)).toContain('--accent-custom:#5b2a86;--accent-ink:#ffffff');
  });

  it('refuses anything that isn’t a color or a known style, and changes nothing', async () => {
    const a = await makeServer('sa-look-bad');
    const owner = await idCookie(a, a.owner);
    for (const body of [{ accent: 'red' }, { accent: '#12' }, { accent: 'url(x)' }, { accent: '#fff;color:red' }, { tab_style: 'round' }, { name: '' }, { name: 'x'.repeat(61) }]) {
      expect((await settings(a, owner, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await (await settings(a, owner)).json()).toMatchObject({ accent: 'green', tab_style: 'line', name: 'Server sa-look-bad' });
  });
});

describe('the language (src/pages/lang.js)', () => {
  const pageIn = async (slug, cookie, acceptLanguage) =>
    (await call(`/${slug}`, { cookie, headers: acceptLanguage ? { 'Accept-Language': acceptLanguage } : {} })).text();
  const dictionary = (html) => html.match(/<script src="\/i18n\/([\w-]+)\.js" defer><\/script>/)?.[1] ?? null;

  it('is English unless an admin picks another; the page then says so and carries that one dictionary, before app.js', async () => {
    const a = await makeServer('sa-lang');
    const owner = await idCookie(a, a.owner);
    expect(await (await settings(a, owner)).json()).toMatchObject({ lang: '', langs: expect.arrayContaining([['de', 'Deutsch'], ['pt-BR', 'Português (Brasil)']]) });
    let html = await pageIn(a.slug, owner);
    expect(html).toMatch(/<html lang="en"/);
    expect(dictionary(html)).toBeNull();

    expect((await (await settings(a, owner, { lang: 'de' })).json()).lang).toBe('de');
    html = await pageIn(a.slug, owner, 'fr');
    expect(html).toMatch(/<html lang="de"/);
    expect(dictionary(html)).toBe('de');
    expect(html.indexOf('/i18n/de.js')).toBeLessThan(html.indexOf('src="/js/dashboard/app.js"'));
    // and for someone who only joined with the password, too
    expect(dictionary(await pageIn(a.slug, await viewerCookie(a)))).toBe('de');

    // back to English (the code or '' both mean it)
    expect((await (await settings(a, owner, { lang: 'en' })).json()).lang).toBe('');
    expect(dictionary(await pageIn(a.slug, owner))).toBeNull();
  });

  it('the admin pages’ own dictionary goes only to those who can open them', async () => {
    const a = await makeServer('sa-lang-admin');
    const owner = await idCookie(a, a.owner);
    const admin = await invite(a, 'lang-admin@example.org', 'admin');
    const member = await invite(a, 'lang-plain@example.org', 'member');
    expect((await settings(a, owner, { lang: 'de' })).status).toBe(200);
    const adminDict = (html) => /<script src="\/i18n\/admin\/de\.js" defer><\/script>/.test(html);
    for (const [who, cookie, gets] of [['owner', owner, true], ['admin', admin, true], ['member', member, false], ['viewer', await viewerCookie(a), false]]) {
      const html = await pageIn(a.slug, cookie);
      expect(dictionary(html), who).toBe('de');
      expect(adminDict(html), who).toBe(gets);
      if (gets) expect(html.indexOf('/i18n/admin/de.js'), who).toBeLessThan(html.indexOf('src="/js/dashboard/app.js"'));
    }
    // in English there's nothing to load, admin or not
    expect(adminDict(await pageIn(a.slug, `${owner}; mcs-lang=en`))).toBe(false);
    expect(await pageIn(a.slug, `${owner}; mcs-lang=en`)).not.toContain('/i18n/admin/');
  });

  it('each viewer’s own: the first of their browser’s languages the site has, else English', async () => {
    const a = await makeServer('sa-lang-auto');
    const owner = await idCookie(a, a.owner);
    expect((await settings(a, owner, { lang: 'auto' })).status).toBe(200);
    const cases = [
      ['pt-PT,pt;q=0.9,en;q=0.8', 'pt-BR'], ['sv,fr-CA;q=0.5', 'fr'], ['en-GB,de;q=0.9', null], ['sv', null], [null, null],
      ['ja-JP', 'ja'], ['zh-Hans-CN', 'zh-CN'], ['zh-TW', null], ['ar-EG', 'ar'],
    ];
    for (const [asked, got] of cases) {
      const html = await pageIn(a.slug, owner, asked);
      expect(dictionary(html), String(asked)).toBe(got);
      expect(html).toContain(`<html lang="${got || 'en'}"`);
      // Arabic reads right to left; nothing else here does
      expect(html.includes('dir="rtl"'), String(asked)).toBe(got === 'ar');
    }
  });

  it('only admins change it, and only to a language there is', async () => {
    const a = await makeServer('sa-lang-who');
    const owner = await idCookie(a, a.owner);
    const member = await invite(a, 'lang-member@example.org', 'member');
    expect((await settings(a, member, { lang: 'de' })).status).toBe(403);
    expect((await settings(a, await viewerCookie(a), { lang: 'de' })).status).toBe(403);
    for (const lang of ['xx', 'de-AT', '../de', 'auto ']) {
      const res = await settings(a, owner, { lang });
      if (lang === 'auto ') { expect(res.status).toBe(200); continue; } // spaces at the ends don't count
      expect(res.status, lang).toBe(400);
      expect((await res.json()).field).toBe('lang');
    }
    expect((await (await settings(a, owner)).json()).lang).toBe('auto');
  });

  it('a visitor’s own pick (the footer’s menu, a site-wide cookie) wins over the server’s, and the footer is told both', async () => {
    const a = await makeServer('sa-lang-pick');
    const owner = await idCookie(a, a.owner);
    expect((await settings(a, owner, { lang: 'de' })).status).toBe(200);
    const menuOf = (html) => JSON.parse(html.match(/window\.MCS=(\{.*?\});<\/script>/)[1]).lang_menu;

    // nothing picked: the server's language, and the menu says it's the server's
    let html = await pageIn(a.slug, owner);
    expect(dictionary(html)).toBe('de');
    expect(menuOf(html)).toMatchObject({ pick: '', fallback: 'de', all: expect.arrayContaining([['en', 'English'], ['ja', '日本語']]) });

    // picked: theirs, whoever they are here (a member or someone who joined with the password)
    html = await pageIn(a.slug, `${owner}; mcs-lang=ja`);
    expect(dictionary(html)).toBe('ja');
    expect(html).toMatch(/<html lang="ja"/);
    expect(menuOf(html)).toMatchObject({ pick: 'ja', fallback: 'de' });
    expect(dictionary(await pageIn(a.slug, `${await viewerCookie(a)}; mcs-lang=ar`))).toBe('ar');
    // English picked is English, even on a server that's in German
    html = await pageIn(a.slug, `mcs-lang=en; ${owner}`);
    expect(dictionary(html)).toBeNull();
    expect(html).toMatch(/<html lang="en"/);
    // the code in any case; something that isn't a language is no pick at all
    expect(dictionary(await pageIn(a.slug, `${owner}; mcs-lang=PT-br`))).toBe('pt-BR');
    for (const bad of ['xx', '..%2Fde', 'de-AT', '%E0%A4%A']) {
      html = await pageIn(a.slug, `${owner}; mcs-lang=${bad}`);
      expect(dictionary(html), bad).toBe('de');
      expect(menuOf(html).pick, bad).toBe('');
    }
    // a server that follows each viewer's browser: the pick still wins over it
    expect((await settings(a, owner, { lang: 'auto' })).status).toBe(200);
    expect(dictionary(await pageIn(a.slug, `${owner}; mcs-lang=ko`, 'fr'))).toBe('ko');
    expect(menuOf(await pageIn(a.slug, owner, 'fr')).fallback).toBe('fr');
  });

  it('the landing page is English unless its visitor picked a language, and is never cached as one', async () => {
    const home = async (cookie, method = 'GET') => {
      const res = await call('/', { method, cookie });
      return { res, html: await res.text() };
    };
    let { res, html } = await home();
    expect(res.status).toBe(200);
    expect(html).toMatch(/<html lang="en"/);
    expect(html).not.toContain('/i18n/');
    expect(html).toContain('id="lang-pick"');
    expect(res.headers.get('Vary')).toMatch(/Cookie/);
    expect(res.headers.get('ETag')).toBeNull();
    expect(res.headers.get('Cache-Control')).toMatch(/no-cache/);

    ({ html } = await home('mcs-lang=ja'));
    expect(html).toMatch(/<html lang="ja"/);
    expect(html).not.toContain('dir="rtl"');
    // both dictionaries, the dashboard's and the landing page's own, ahead of the scripts that use them
    expect(html.indexOf('<script src="/i18n/ja.js" defer></script>')).toBeGreaterThan(0);
    expect(html.indexOf('<script src="/i18n/home/ja.js" defer></script>')).toBeGreaterThan(html.indexOf('/i18n/ja.js'));
    expect(html.indexOf('/i18n/home/ja.js')).toBeLessThan(html.indexOf('src="/js/shared/ui.js"'));
    expect(html.indexOf('src="/js/shared/ui.js"')).toBeLessThan(html.indexOf('src="/js/home/home.js"'));

    ({ html } = await home('mcs-lang=ar'));
    expect(html).toMatch(/<html lang="ar" dir="rtl"/);
    for (const c of ['mcs-lang=en', 'mcs-lang=xx', 'other=1']) expect((await home(c)).html, c).not.toContain('/i18n/');
    ({ res, html } = await home('mcs-lang=de', 'HEAD'));
    expect(res.status).toBe(200);
    expect(html).toBe('');
  });

  it('reads a browser’s languages in order of preference', () => {
    expect(fromAcceptLanguage('de;q=0.2, es;q=0.9')).toBe('es');
    expect(fromAcceptLanguage('pt')).toBe('pt-BR');
    expect(fromAcceptLanguage('*, fr;q=0')).toBe('en');
    expect(fromAcceptLanguage('')).toBe('en');
    expect(cleanLang('PT-br')).toBe('pt-BR');
    expect(cleanLang('klingon')).toBeNull();
  });
});

describe('the address and the password', () => {
  it('a new address moves the server: the old one is gone, and whoever moved it is let in at the new one', async () => {
    const a = await makeServer('sa-move');
    const owner = await idCookie(a, a.owner);
    for (const slug of ['ab', 'admin', 'Has Space', '-dash']) expect((await settings(a, owner, { slug })).status, slug).toBe(400);
    const other = await makeServer('sa-move-taken');
    expect((await settings(a, owner, { slug: other.slug })).status).toBe(409);

    const res = await settings(a, owner, { slug: 'sa-moved' });
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ slug: 'sa-moved', moved: '/sa-moved' });
    // the account is signed in site-wide, so it comes along; the viewer cookie is made again for the new address
    expect(res.headers.getSetCookie().some((c) => c.startsWith('mcs_view=') && c.includes('Path=/sa-moved'))).toBe(true);
    const fresh = both(cookieOf(res, 'mcs_view'), owner);
    expect((await call('/sa-moved/api/me', { cookie: fresh })).status).toBe(200);
    expect((await (await call('/sa-moved/api/me', { cookie: fresh })).json()).email).toBe(a.owner);
    // the old address is no server at all now, and the data came along
    expect((await call('/sa-move', { cookie: owner })).status).toBe(302);
    expect((await call('/sa-move/api/me', { cookie: owner })).status).toBe(401);
    const row = await env.DIRECTORY.prepare('SELECT slug FROM servers WHERE id = ?').bind(a.id).first();
    expect(row.slug).toBe('sa-moved');
    // and players join at the new name with the same password
    expect((await call('/api/site/join', { method: 'POST', body: { server: 'sa-moved', password: a.password } })).status).toBe(200);
    expect((await call('/api/site/join', { method: 'POST', body: { server: 'sa-move', password: a.password } })).status).toBe(401);
  });

  it('a new password ends the old viewer sessions, but not the one of whoever set it', async () => {
    const a = await makeServer('sa-pass');
    const owner = await idCookie(a, a.owner);
    const viewer = await viewerCookie(a);
    expect((await call(`/${a.slug}/api/me`, { cookie: viewer })).status).toBe(200);
    expect((await settings(a, owner, { password: 'short', confirm: 'short' })).status).toBe(400);
    const mismatch = await settings(a, owner, { password: 'a-new-password', confirm: 'a-new-passw0rd' });
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).field).toBe('confirm');

    const res = await settings(a, owner, { password: 'a-new-password', confirm: 'a-new-password' });
    expect(res.status).toBe(200);
    expect((await call(`/${a.slug}/api/me`, { cookie: viewer })).status).toBe(401);
    expect((await call(`/${a.slug}/api/me`, { cookie: cookieOf(res, 'mcs_view') })).status).toBe(200);
    expect((await call('/api/site/join', { method: 'POST', body: { server: a.slug, password: a.password } })).status).toBe(401);
    expect((await call('/api/site/join', { method: 'POST', body: { server: a.slug, password: 'a-new-password' } })).status).toBe(200);
  });

  it('a public server needs a password before it can be made private', async () => {
    const cookie = (await makeServer('sa-pub-owner')).cookie;
    const made = await call('/api/site/servers', { method: 'POST', cookie, body: { name: 'Open', slug: 'sa-open', visibility: 'public' } });
    expect(made.status).toBe(200);
    const row = await env.DIRECTORY.prepare('SELECT id FROM servers WHERE slug = ?').bind('sa-open').first();
    const open = { slug: 'sa-open', id: row.id };
    const owner = await idCookie(open, 'owner-sa-pub-owner@example.org');
    expect(await (await settings(open, owner)).json()).toMatchObject({ public: true, has_password: false });
    const refused = await settings(open, owner, { public: false });
    expect(refused.status).toBe(400);
    expect((await refused.json()).field).toBe('password');
    expect((await settings(open, owner, { public: false, password: 'now-it-has-one', confirm: 'now-it-has-one' })).status).toBe(200);
    expect(await (await settings(open, owner)).json()).toMatchObject({ public: false, has_password: true });
    expect((await call('/sa-open')).status).toBe(302);
  });
});

describe('search engines (src/site/seo.js)', () => {
  it('only a public server can be made indexable; its pages then say so and the sitemap lists it', async () => {
    const a = await makeServer('sa-search');
    const owner = await idCookie(a, a.owner);
    const robots = async () => /<meta name="robots" content="([^"]+)">/.exec(await page(a.slug, owner))[1];
    const sitemap = async () => (await call('/sitemap.xml')).text();
    const title = async (cookie = owner) => /<title>([^<]*)<\/title>/.exec(await page(a.slug, cookie))[1];
    expect(await (await settings(a, owner)).json()).toMatchObject({ public: false, indexable: false });
    // out of search, the tab is just the server's name
    expect(await title()).not.toContain('Minecraft Server Stats');
    // private: refused, and its pages stay out of search
    const refused = await settings(a, owner, { indexable: true });
    expect(refused.status).toBe(400);
    expect((await refused.json()).field).toBe('indexable');
    expect(await robots()).toBe('noindex, nofollow');
    // public but not asked: still out
    expect((await settings(a, owner, { public: true })).status).toBe(200);
    expect(await robots()).toBe('noindex, nofollow');
    expect(await sitemap()).not.toContain(`/${a.slug}<`);
    expect(await page(a.slug, null)).not.toContain('<noscript>');
    // a member who isn't an owner or admin can't turn it on
    const member = await invite(a, 'search-member@example.org', 'member');
    expect((await settings(a, member, { indexable: true })).status).toBe(403);
    // the owner says yes
    const on = await settings(a, owner, { indexable: true });
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ public: true, indexable: true });
    const html = await page(a.slug, null);
    expect(html).toContain('<meta name="robots" content="index, follow">');
    expect(html).toMatch(new RegExp(`<link rel="canonical" href="https?://[^"]+/${a.slug}">`));
    expect(await sitemap()).toContain(`/${a.slug}</loc>`);
    // titled for the searches it should turn up in
    expect(await title(null)).toMatch(/: Minecraft Server Stats, Players &amp; Playtime$/);
    expect(html).toContain('"seo_title"');
    // and says what it is without running its script
    expect(html).toMatch(/<noscript>.*<h1[^>]*>[^<]+: Minecraft server stats<\/h1>/);
    // and described as a Minecraft server in structured data, at its canonical address
    const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1]);
    expect(data).toMatchObject({ '@type': 'WebPage', about: { '@type': 'GameServer', game: { name: 'Minecraft' } } });
    expect(data.url).toMatch(new RegExp(`/${a.slug}$`));
    expect(html).toContain(`<meta property="og:url" content="${data.url}">`);
    // a description can't break out of it
    expect((await settings(a, owner, { about: 'Fun </script><b>"& more' })).status).toBe(200);
    const odd = await page(a.slug, null);
    expect(JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(odd)[1]).description).toBe('Fun </script><b>"& more');
    expect(/<noscript>.*?<\/noscript>/s.exec(odd)[0]).toContain('Fun &#60;/script&#62;&#60;b&#62;&#34;&#38; more');
    // made private again: out of search, and it stays off if it's made public later
    expect((await settings(a, owner, { public: false })).status).toBe(200);
    expect(await (await settings(a, owner)).json()).toMatchObject({ public: false, indexable: false });
    expect(await sitemap()).not.toContain(`/${a.slug}</loc>`);
    expect((await settings(a, owner, { public: true })).status).toBe(200);
    expect(await (await settings(a, owner)).json()).toMatchObject({ public: true, indexable: false });
    expect(await robots()).toBe('noindex, nofollow');
    expect(await title()).not.toContain('Minecraft Server Stats');
    expect(await page(a.slug, owner)).not.toContain('application/ld+json');
  });
});

describe('players on Bedrock (src/admin/admin.js)', () => {
  it('can be hidden, merged and put on the roster: their names start with a dot', async () => {
    const a = await makeServer('sa-bedrock');
    const save = (body) => call(`/${a.slug}/api/admin?season=1`, { method: 'POST', cookie: a.cookie, body: { action: 'config.save', ...body } });
    expect((await save({ hidden: [{ name: '.Bedrock', note: null }], aliases: [{ alias: '.Alex', name: 'Alex' }] })).status).toBe(200);
    const d = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: a.cookie })).json();
    expect(d.hidden.map((h) => h.name)).toEqual(['.Bedrock']);
    expect(d.aliases).toEqual([expect.objectContaining({ alias: '.Alex', name: 'Alex' })]);
    expect((await save({ hidden: [{ name: 'not a name', note: null }] })).status).toBe(400);
  });
});
