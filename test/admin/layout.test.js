// Admin → Layout and Server's icon and description (src/pages/layout.js), and Admin → Players' per-player edits
// (real names, sign-in emails: src/admin/admin.js config.save).
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { migrate } from '../../src/core/schema.js';
import { cleanLayout, defaultLayout, iconFromDataUrl, layoutSetting } from '../../src/pages/layout.js';
import { call, idCookie, makeServer, viewerCookie } from '../helpers.js';

const settings = (server, cookie, body) => call(`/${server.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, body });
const admin = (server, cookie, body) => call(`/${server.slug}/api/admin?season=1`, { method: body ? 'POST' : 'GET', cookie, body });

// a w×h PNG's first bytes (signature and IHDR), which is all iconFromDataUrl looks at
function png(w, h) {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  return `data:image/png;base64,${btoa(String.fromCharCode(...b))}`;
}

describe('layouts', () => {
  it('fills in what’s missing, drops what it doesn’t know, and keeps nothing for the default', () => {
    const l = cleanLayout({ home: [{ id: 'busiest', w: 'full', hide: true, title: '  Peak\u0007 hours ' }, { id: 'nope' }, { id: 'busiest' }], tiles: { home: [{ id: 'seen' }] } });
    expect(l.home[0]).toEqual({ id: 'busiest', w: 'full', hide: true, title: 'Peak hours' });
    // admins only: on by default for the sections that can be, kept as saved, never on one that can't
    expect(defaultLayout().home.filter((s) => s.admin).map((s) => s.id)).toEqual(['growth', 'retention', 'regulars']);
    expect(l.home.find((s) => s.id === 'growth').admin).toBe(true);
    const adm = cleanLayout({ home: [{ id: 'growth', w: 'full', admin: false }, { id: 'retention', w: 'wide' }, { id: 'busiest', w: 'narrow', admin: true }] });
    const of = (id) => adm.home.find((s) => s.id === id);
    expect([of('growth'), of('retention'), of('busiest')]).toEqual([{ id: 'growth', w: 'full', admin: false }, { id: 'retention', w: 'wide', admin: true }, { id: 'busiest', w: 'narrow' }]);
    expect(l.home.map((s) => s.id)).toEqual(['busiest', 'about', 'now', 'timeline', 'daily', 'weekly', 'leaderboard', 'blocks', 'mostmoney', 'growth', 'calendar', 'retention', 'regulars', 'joins', 'commands']);
    expect(l.tiles.home.map((t) => t.id)).toEqual(['seen', 'online', 'peak', 'played']);
    expect(l.player).toEqual(defaultLayout().player);
    // a board's bar color: one of the palette, or nothing
    const c = cleanLayout({ rpg: [{ id: 'profsum', w: 'half', c: 'teal' }, { id: 'levels', w: 'wide', c: 'url(x)' }, { id: 'profavg', w: 'half', c: 'pink' }] });
    expect(c.rpg.slice(0, 3)).toEqual([{ id: 'profsum', w: 'half', c: 'teal' }, { id: 'levels', w: 'wide' }, { id: 'profavg', w: 'half', c: 'pink' }]);
    // whether Combat's mob kills line is on at first
    expect(cleanLayout({ combat: [{ id: 'trend', w: 'full', t: { mobs: false } }] }).combat.find((s) => s.id === 'trend').t).toEqual({ mobs: false });
    // what a board shows or leaves out: short keys with true or false, nothing else
    const t = cleanLayout({ rpg: [{ id: 'profavg', w: 'half', t: { best: false, low: true, 'Bad Key': true, x: 'yes' } }, { id: 'profsum', w: 'half', t: ['low'] }] });
    expect(t.rpg.slice(0, 2)).toEqual([{ id: 'profavg', w: 'half', t: { best: false, low: true } }, { id: 'profsum', w: 'half' }]);
    // how a section shows something: one of its VIEWS, and nothing kept for the first (the default) or a section with none
    const v = cleanLayout({ home: [{ id: 'busiest', w: 'narrow', v: 'pick' }, { id: 'timeline', w: 'full', v: 'pick' }, { id: 'daily', w: 'full' }] });
    expect(v.home.slice(0, 2)).toEqual([{ id: 'busiest', w: 'narrow', v: 'pick' }, { id: 'timeline', w: 'full' }]);
    expect(cleanLayout({ home: [{ id: 'busiest', w: 'narrow', v: 'each' }] }).home[0]).toEqual({ id: 'busiest', w: 'narrow', v: 'each' });
    expect(cleanLayout({ home: [{ id: 'busiest', w: 'narrow', v: 'auto' }] }).home[0]).toEqual({ id: 'busiest', w: 'narrow' });
    // which tabs Players online has
    expect(cleanLayout({ home: [{ id: 'timeline', w: 'full', t: { groups: true, groupshare: false } }] }).home[0]).toEqual({ id: 'timeline', w: 'full', t: { groups: true, groupshare: false } });
    expect(cleanLayout({ home: [{ id: 'busiest', w: 'narrow', v: 'nope' }] }).home[0]).toEqual({ id: 'busiest', w: 'narrow' });
    // Combat's Kills and deaths over time: one way for all of a network's servers and one for a single server, each on its own
    const chart = (row) => cleanLayout({ combat: [{ id: 'chart', w: 'full', ...row }] }).combat[0];
    expect(chart({ v: 'teams', one: 'none' })).toEqual({ id: 'chart', w: 'full', v: 'teams', one: 'none' });
    expect(chart({ v: 'none' })).toEqual({ id: 'chart', w: 'full', v: 'none' });
    expect(chart({ v: 'servers', one: 'teams' })).toEqual({ id: 'chart', w: 'full' });
    expect(chart({ v: 'each', one: 'servers' })).toEqual({ id: 'chart', w: 'full' });
    expect(cleanLayout({ home: [{ id: 'busiest', w: 'narrow', one: 'none' }] }).home[0]).toEqual({ id: 'busiest', w: 'narrow' });
    // a section added since a layout was saved goes where it is by default, between the two it sits between
    const saved = cleanLayout({ player: ['advancements', 'recent', 'when', 'activity', 'combat', 'extension'].map((id) => ({ id, w: 'full' })).reverse() });
    expect(saved.player.map((x) => x.id)).toEqual(['extension', 'money', 'combat', 'vaultmoney', 'wanted', 'fishing', 'extensionwide', 'collections', 'bolt', 'activity', 'when', 'recent', 'advancements']);
    // an extension's own page (the MMOCore extension's Profiles), with blocks and tiles that start hidden
    const rpg = defaultLayout();
    expect(rpg.rpg.find((x) => x.id === 'money1')).toEqual({ id: 'money1', w: 'half', hide: true });
    expect(rpg.tiles.rpg.find((x) => x.id === 'wealth')).toEqual({ id: 'wealth', hide: true });
    const two = cleanLayout({ rpg: [{ id: 'money1', w: 'half' }, { id: 'money2', w: 'half' }, { id: 'levels', w: 'full' }] });
    expect(two.rpg.slice(0, 3)).toEqual([{ id: 'money1', w: 'half' }, { id: 'money2', w: 'half' }, { id: 'levels', w: 'full' }]);
    expect(two.rpg.find((x) => x.id === 'money3')).toEqual({ id: 'money3', w: 'half', hide: true });
    // the top bar's tabs in an order: ids only, once each
    expect(cleanLayout({ tabs: ['rpg', 'activity', 'rpg', 'Bad Id', 'chat'] }).tabs).toEqual(['rpg', 'activity', 'chat']);
    expect(cleanLayout({}).tabs).toBeUndefined();
    // admin pages pinned to the top bar: known ones only, once each, in the Admin menu's order
    expect(cleanLayout({ pins: ['analytics', 'discord', 'nope', 'discord', 3] }).pins).toEqual(['discord', 'analytics']);
    expect(cleanLayout({ pins: [] }).pins).toBeUndefined();
    expect(cleanLayout({ pins: 'discord' }).pins).toBeUndefined();
    expect(cleanLayout('not json')).toBeNull();
    expect(layoutSetting(cleanLayout({}))).toBe('');
    // a row of tiles is never left empty
    expect(cleanLayout({ tiles: { player: ['total', 'sessions', 'longest', 'chat', 'mined', 'placed'].map((id) => ({ id, hide: true })) } }).tiles.player[0].hide).toBeUndefined();
  });

  it('a saved layout gets the new Combat order only where its admins never arranged that page', async () => {
    const a = await makeServer('lay-weapons');
    const after = (combat) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(a.id)), (o, st) => {
      o.put('LAYOUT', JSON.stringify({ ...defaultLayout(), combat }));
      st.storage.sql.exec("UPDATE _meta SET value = '29' WHERE key = 'schema_version'");
      migrate(st.storage);
      return JSON.parse(st.storage.sql.exec("SELECT value FROM settings WHERE key = 'LAYOUT'").one().value).combat;
    });
    const now = defaultLayout().combat;
    const was = [...now.slice(0, -2), now.at(-1), now.at(-2)];
    expect(was.slice(-2).map((s) => s.id)).toEqual(['leaderboard', 'weapons']);
    expect(await after(was)).toEqual(now);
    const wide = was.map((s) => (s.id === 'leaderboard' ? { ...s, w: 'wide' } : s));
    expect(await after(wide)).toEqual(wide);
    const titled = was.map((s) => (s.id === 'weapons' ? { ...s, title: 'Swords' } : s));
    expect(await after(titled)).toEqual(titled);
    expect(await after([...was].reverse())).toEqual([...was].reverse());
  });

  it('an admin saves one, and the page gets it', async () => {
    const a = await makeServer('lay-save');
    const owner = await idCookie(a, a.owner);
    const layout = { ...defaultLayout(), combat: [{ id: 'leaderboard', w: 'half' }, { id: 'chart', w: 'half' }, { id: 'score', w: 'full', hide: true }] };
    const res = await settings(a, owner, { layout });
    expect(res.status).toBe(200);
    // (with the WysternCraft Combat extension's sections after, since the layout didn't place them)
    expect((await res.json()).layout.combat).toEqual([...layout.combat, ...['pvpnow', 'bounties', 'streaks', 'bountyfeed', 'hunters', 'trend', 'weapons'].map((id) => expect.objectContaining({ id }))]);
    const html = await (await call(`/${a.slug}`, { cookie: owner })).text();
    expect(html).toContain('"combat":[{"id":"leaderboard","w":"half"}');
    expect((await settings(a, owner, { layout: [1, 2] })).status).toBe(400);
    // back to the default: nothing is kept
    expect((await (await settings(a, owner, { layout: defaultLayout() })).json()).layout).toEqual(defaultLayout());
  });
});

describe('the server’s icon and description', () => {
  it('takes a square PNG only', () => {
    expect(iconFromDataUrl(png(64, 64)).size).toBe(64);
    expect(iconFromDataUrl(png(64, 32)).error).toMatch(/square/);
    expect(iconFromDataUrl(png(512, 512)).error).toMatch(/256/);
    expect(iconFromDataUrl('data:image/jpeg;base64,AAAA').error).toMatch(/PNG/);
    expect(iconFromDataUrl(`data:image/png;base64,${btoa('x'.repeat(40))}`).error).toMatch(/PNG/);
  });

  it('is set by an admin, shown to viewers, and removed again', async () => {
    const a = await makeServer('icon-set');
    const owner = await idCookie(a, a.owner);
    const viewer = await viewerCookie(a);
    expect((await call(`/${a.slug}/api/icon`, { cookie: viewer })).status).toBe(404);
    const res = await settings(a, owner, { icon: png(64, 64), about: '  A survival server\n\n\nfor friends.  ' });
    expect(res.status).toBe(200);
    const got = await res.json();
    expect(got.about).toBe('A survival server\nfor friends.');
    expect(got.icon).toMatch(/^\/api\/icon\?v=\d+$/);
    const icon = await call(`/${a.slug}${got.icon}`, { cookie: viewer });
    expect(icon.status).toBe(200);
    expect(icon.headers.get('Content-Type')).toBe('image/png');
    expect(icon.headers.get('Cache-Control')).toContain('immutable');
    // nobody who can't look at the server gets it
    expect((await call(`/${a.slug}${got.icon}`)).status).toBe(401);
    const html = await (await call(`/${a.slug}`, { cookie: viewer })).text();
    // the browser tab keeps the mcstats icon; link previews show the server's own icon, name and description
    expect(html).toContain('<link rel="icon" href="/icons/favicon.svg"');
    expect(html).toMatch(new RegExp(`<meta property="og:image" content="https?://[^"]+/${a.slug}/api/icon\\?v=\\d+">`));
    expect(html).toContain('<meta property="og:description" content="A survival server\nfor friends.">');
    expect(html).not.toContain('og:image:width');
    expect(html).toContain('"about":"A survival server\\nfor friends."');

    expect((await settings(a, owner, { icon: png(10, 10) })).status).toBe(400);
    expect((await settings(a, owner, { about: 'x'.repeat(281) })).status).toBe(400);
    expect((await (await settings(a, owner, { icon: '' })).json()).icon).toBeNull();
    expect((await call(`/${a.slug}/api/icon`, { cookie: viewer })).status).toBe(404);
  });
});

describe('the short description phones show', () => {
  it('is set by an admin on one line, sent with the page, limited, and cleared again', async () => {
    const a = await makeServer('about-short');
    const owner = await idCookie(a, a.owner);
    const viewer = await viewerCookie(a);
    expect((await (await settings(a, owner, { about: 'A server. For friends.' })).json()).about_short).toBe('');
    const res = await settings(a, owner, { about_short: '  Survival\nfor  friends ' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ about: 'A server. For friends.', about_short: 'Survival for friends' });
    expect(await (await call(`/${a.slug}`, { cookie: viewer })).text()).toContain('"about_short":"Survival for friends"');

    const long = await settings(a, owner, { about_short: 'x'.repeat(101) });
    expect(long.status).toBe(400);
    expect((await long.json()).field).toBe('about_short');
    expect((await settings(a, owner, { about_short: 'x'.repeat(100) })).status).toBe(200);
    expect((await settings(a, viewer, { about_short: 'Mine now' })).status).toBeGreaterThanOrEqual(401);
    expect((await (await settings(a, owner, { about_short: '' })).json()).about_short).toBe('');
  });
});

describe('editing a player', () => {
  it('saves a real name and the emails they chat with, and leaves names alone when they’re not sent', async () => {
    const a = await makeServer('player-edit');
    const owner = await idCookie(a, a.owner);
    const teams = [{ id: 'red', name: 'Red', short: 'Red', color: '#cc3333', bar: true, middle: false, chart: true, activity: true, activity_with: null }];
    let res = await admin(a, owner, { action: 'config.save', teams, roster: [{ ign: 'Steve', team: 'red', name: 'Steven' }, { ign: 'Alex', team: 'red' }],
      emails: [{ email: 'Steve@Example.org', ign: 'Steve' }] });
    expect(res.status).toBe(200);
    let d = await (await admin(a, owner)).json();
    expect(d.roster.find((r) => r.ign === 'Steve').name).toBe('Steven');
    expect(d.roster.find((r) => r.ign === 'Alex').name).toBe('');
    expect(d.emails).toEqual([{ email: 'steve@example.org', ign: 'Steve' }]);

    // a save without names (an older page) keeps them; '' takes one away
    res = await admin(a, owner, { action: 'config.save', roster: [{ ign: 'Steve', team: 'red' }, { ign: 'Alex', team: 'red', name: 'Alexandra' }] });
    expect(res.status).toBe(200);
    d = await (await admin(a, owner)).json();
    expect(d.roster.map((r) => [r.ign, r.name])).toEqual([['Alex', 'Alexandra'], ['Steve', 'Steven']]);
    await admin(a, owner, { action: 'config.save', roster: [{ ign: 'Steve', team: 'red', name: '' }, { ign: 'Alex', team: 'red' }], emails: [] });
    d = await (await admin(a, owner)).json();
    expect(d.roster.find((r) => r.ign === 'Steve').name).toBe('');
    expect(d.emails).toEqual([]);

    for (const emails of [[{ email: 'nope', ign: 'Steve' }], [{ email: 'a@b.org', ign: 'Steve' }, { email: 'A@b.org', ign: 'Alex' }]]) {
      expect((await admin(a, owner, { action: 'config.save', emails })).status).toBe(400);
    }
  });
});
