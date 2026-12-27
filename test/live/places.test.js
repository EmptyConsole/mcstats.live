// Admin → Liveview (src/live/places.js): a server's locations, and what the home page's visitors may do in Liveview on the server
// it shows. Who may see and change them, and that a change reaches the visitors who are there.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, makeServer } from '../helpers.js';
import { forgetDemo } from '../../src/live/democonfig.js';
import { demoStateFresh } from '../../src/live/demo.js';

const SPOT = { name: 'Spawn  castle', x: 100.123, y: 64, z: -200, yaw: 270, pitch: 10 };
let home, other;
const api = (s, cookie, body) => call(`/${s.slug}/api/admin/liveview`, { method: body ? 'POST' : 'GET', body, cookie });
const act = async (s, body, status = 200) => {
  const res = await api(s, s.cookie, body);
  expect(res.status).toBe(status);
  return res.json();
};
const saved = async () => JSON.parse(await env.DIRECTORY.prepare("SELECT value FROM site_settings WHERE key = 'home_demo'").first('value'));
const relay = () => env.LIVEVIEW.get(env.LIVEVIEW.idFromName(home.id));
const member = async (s, email, perms) => {
  const cookie = await accountCookie(email);
  await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email, role: 'member' } });
  await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email, perms: { view: true, chat: true, admin: false, liveview: false, liveview_op: false, moderation: false, ...perms } } });
  return cookie;
};

beforeAll(async () => {
  home = await makeServer(env.HOME_SERVER);
  other = await makeServer('somewhere-else');
});
beforeEach(async () => {
  await env.DIRECTORY.prepare("DELETE FROM site_settings WHERE key = 'home_demo'").run();
  forgetDemo();
  demoStateFresh();
  await runInDurableObject(relay(), async (o, st) => { o.seats.forget(); o.capture.begin = async () => {}; o.capture.all = null; await st.storage.delete(['demo_copies', 'demo_atlas']); });
});

describe('a server’s locations', () => {
  it('are for its admins who may use Liveview, and nobody else', async () => {
    expect((await api(other, '')).status).toBe(401); // (it's private)
    expect((await api(other, await accountCookie('stranger@example.org'))).status).toBe(401);
    expect((await api(other, await member(other, 'viewer@example.org', {}))).status).toBe(403);
    expect((await api(other, await member(other, 'watcher@example.org', { liveview: true }))).status).toBe(403);
    const blind = await member(other, 'blind@example.org', { admin: true });
    expect((await api(other, blind)).status).toBe(403); // they're coordinates
    expect((await api(other, blind, { action: 'save', place: SPOT })).status).toBe(403);
    expect((await api(other, home.cookie)).status).toBe(401); // another server's owner is a stranger here
    expect((await api(other, await member(other, 'both@example.org', { admin: true, liveview: true }))).status).toBe(200);
  });

  it('can be added, changed and removed, and Liveview has them', async () => {
    let d = await act(other, { action: 'save', place: SPOT });
    expect(d).toMatchObject({ home: false, visitors: { on: false }, places: [{ name: 'Spawn castle', dimension: 'minecraft:overworld', x: 100.12, y: 64, z: -200, yaw: -90, pitch: 10 }] });
    const { id } = d.places[0];
    expect(d.places[0].public).toBe(false);
    d = await act(other, { action: 'save', place: { ...SPOT, id, name: 'Keep', dimension: 'minecraft:the_nether' } });
    expect(d.places).toHaveLength(1);
    const lv = await (await call(`/${other.slug}/api/liveview`, { cookie: other.cookie })).json();
    expect(lv).toMatchObject({ may_save: true, places: [{ name: 'Keep', dimension: 'minecraft:the_nether', x: 100.12 }] });
    const pub = await call(`/${other.slug}/api/liveview`, { cookie: await accountCookie('stranger@example.org') });
    expect(await pub.text()).not.toContain('Keep');
    d = await act(other, { action: 'remove', id: d.places[0].id });
    expect(d.places).toEqual([]);
  });

  it('refuses what isn’t a place, and more than sixteen', async () => {
    for (const bad of [{ ...SPOT, name: ' ' }, { ...SPOT, name: 'x'.repeat(33) }, { ...SPOT, x: '12' }, { ...SPOT, z: 4e7 }, { ...SPOT, dimension: 'no spaces here' }, null]) {
      expect((await api(other, other.cookie, { action: 'save', place: bad })).status).toBe(400);
    }
    await act(other, { action: 'save', place: { ...SPOT, id: 'gone' } }, 404);
    for (let i = 0; i < 16; i++) await act(other, { action: 'save', place: { ...SPOT, name: `Place ${i}` } });
    await act(other, { action: 'save', place: SPOT }, 400);
  });
});

describe('whose a location is', () => {
  const names = (d) => d.places.map((p) => p.name);
  const live = async (s, cookie) => names(await (await call(`/${s.slug}/api/liveview`, { cookie })).json());
  let s, ann, bob;
  const say = async (cookie, body, status = 200) => { const res = await api(s, cookie, body); expect(res.status).toBe(status); return res.json(); };
  beforeAll(async () => {
    s = await makeServer('each-their-own');
    [ann, bob] = [await member(s, 'ann@example.org', { admin: true, liveview: true }), await member(s, 'bob@example.org', { admin: true, liveview: true })];
  });

  it('is the account’s that saved it, and no other admin sees or changes it', async () => {
    const d = await say(ann, { action: 'save', place: { ...SPOT, name: 'Ann’s' } });
    expect(d.places).toMatchObject([{ name: 'Ann’s', mine: true, public: false }]);
    expect(JSON.stringify(d)).not.toContain('ann@example.org');
    const { id } = d.places[0];
    expect(names(await say(bob))).toEqual([]);
    expect(names(await say(s.cookie))).toEqual([]);
    expect(await live(s, bob)).toEqual([]);
    expect(await live(s, ann)).toEqual(['Ann’s']);
    for (const cookie of [bob, s.cookie]) {
      await say(cookie, { action: 'save', place: { ...SPOT, id, name: 'Taken' } }, 404);
      await say(cookie, { action: 'remove', id });
    }
    await say(s.cookie, { action: 'unload', id, keep: 0 }, 409);
    // each has as many as another, in an order of their own
    for (let i = 0; i < 16; i++) await say(bob, { action: 'save', place: { ...SPOT, name: `Bob ${i}` } });
    await say(bob, { action: 'save', place: SPOT }, 400);
    await say(ann, { action: 'save', place: { ...SPOT, name: 'Second' } });
    const ids = (await say(ann)).places.map((p) => p.id);
    expect(names(await say(ann, { action: 'order', ids: ids.toReversed() }))).toEqual(['Second', 'Ann’s']);
    expect(names(await say(bob))).toHaveLength(16);
    expect((await say(bob)).places[0].name).toBe('Bob 0');
  });

  it('is everyone’s once it’s public, and whoever takes that back has it', async () => {
    let d = await say(s.cookie, { action: 'save', place: { ...SPOT, name: 'Town', public: true } });
    const town = d.places.find((p) => p.name === 'Town');
    expect(names(await say(ann))).toContain('Town');
    expect(await live(s, bob)).toContain('Town');
    d = await say(s.cookie, { action: 'save', place: { ...town, public: false } });
    expect(d.places).toMatchObject([{ name: 'Town', mine: true, public: false }]);
    expect(names(await say(ann))).not.toContain('Town');
  });

  it('is the owners’ when it’s from before they had one, and goes with an account that’s taken off the server', async () => {
    const tenant = env.TENANT.get(env.TENANT.idFromName(s.id));
    const stored = (add) => runInDurableObject(tenant, (o) => {
      if (add) { o.put('LIVE_PLACES', JSON.stringify([...JSON.parse(o.settings.LIVE_PLACES), add])); o.load(); }
      return JSON.parse(o.settings.LIVE_PLACES).map((p) => p.name);
    });
    await stored({ id: 'old', name: 'Old', x: 1, y: 2, z: 3 });
    expect((await say(s.cookie)).places.find((p) => p.name === 'Old')).toMatchObject({ mine: false, public: false });
    expect(names(await say(ann))).not.toContain('Old');
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'bob@example.org', remove: true } });
    await say(ann, { action: 'save', place: { ...SPOT, name: 'Third' } });
    expect((await stored()).toSorted()).toEqual(['Ann’s', 'Old', 'Second', 'Third', 'Town']);
  });
});

describe('the home page’s server', () => {
  it('shows visitors only what was made public, and never where it is unless that’s switched on', async () => {
    // (a change of what visitors may do is answered before the relay has heard of it: src/live/places.js, liveTold)
    const heard = () => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(home.id)), async (o) => { await o.liveTold; });
    const page = async () => { await heard(); demoStateFresh(); return runInDurableObject(relay(), (o) => o.capture.state()); };
    let d = await act(home, { action: 'save', place: { ...SPOT, name: 'Secret base' } });
    expect(d.places[0].public).toBe(false);
    expect((await page()).places).toEqual([]);
    d = await act(home, { action: 'save', place: { ...SPOT, name: 'Town', x: 4321, public: true } });
    expect(d.home).toBe(true);
    expect(d.visitors).toEqual({ on: true, live: true, radius: 1000, min: 50, most: 1000, may: { inventories: true, chests: true, follow: true, coordinates: false, through: true }, cache: { looked: true, fill: 'auto', area: 1000 } });
    let text = JSON.stringify(await page());
    expect(text).toContain('Town');
    expect(text).not.toContain('Secret');
    expect(text).not.toMatch(/43\d\d/);
    await act(home, { action: 'visitors', may: { coordinates: true } });
    expect((await page()).places[0].from).toEqual([4320, 64, -208]);
    await act(home, { action: 'visitors', may: { coordinates: false } });
    expect(JSON.stringify(await page())).not.toMatch(/43\d\d/);
  });

  it('keeps the rest of the setting, and gives a place that’s moved another id, since its copy is of where it was', async () => {
    await env.DIRECTORY.prepare("INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('home_demo', ?1, 'test', 0)")
      .bind(JSON.stringify({ server: env.HOME_SERVER, live: true, rev: 7, places: [{ id: 'one', name: 'One', x: 1, y: 2, z: 3 }, { id: 'two', name: 'Two', x: 4, y: 5, z: 6 }] })).run();
    let d = await (await api(home, home.cookie)).json();
    expect(d.places.map((p) => p.public)).toEqual([true, true]); // from before there was a choice
    d = await act(home, { action: 'save', place: { id: 'one', name: 'First', x: 1, y: 2, z: 3, public: true } });
    expect(d.places[0]).toMatchObject({ id: 'one', name: 'First' });
    d = await act(home, { action: 'order', ids: ['two', 'one'] });
    expect(d.places.map((p) => p.id)).toEqual(['two', 'one']);
    expect((await saved()).places.map((p) => p.id)).toEqual(['two', 'one']);
    for (const ids of [['one'], ['one', 'one'], ['one', 'two', 'three'], ['one', 'gone'], undefined]) await act(home, { action: 'order', ids }, 409); // nothing is lost
    d = await act(home, { action: 'save', place: { id: 'one', name: 'First', x: 900, y: 2, z: 3, public: true } });
    expect(d.places[1].id).not.toBe('one');
    expect(await saved()).toMatchObject({ rev: 7, live: true });
  });

  it('is only for those who run it, and refuses a distance or permission there isn’t', async () => {
    expect((await api(home, await member(home, 'both@example.org', { admin: true, liveview: true }))).status).toBe(403);
    for (const bad of [{ radius: 1001 }, { radius: 10 }, { radius: 'far' }, { live: 'yes' }, { may: { commands: true } }, { may: { chests: 1 } }, { on: 1 }, { cache: { looked: 'yes' } }, { cache: { fill: 'sometimes' } }, { cache: { area: 5000 } }, { cache: { more: 1 } }, { cache: null }]) await act(home, { action: 'visitors', ...bad }, 400);
    await act(home, { action: 'again', id: 'nowhere' }, 404);
    expect((await call(`/${home.slug}/api/admin/liveview`, { method: 'POST', cookie: home.cookie, body: { action: 'visitors', radius: 100 }, headers: { Origin: 'https://elsewhere.example' } })).status).toBe(403);
  });

  it('tells the visitors who are there, and stops them opening what was switched off', async () => {
    await act(home, { action: 'save', place: { ...SPOT, name: 'Town', public: true } });
    const res = await call('/api/site/demo/ws', { headers: { Upgrade: 'websocket', Origin: 'https://mcstats.test', 'CF-Connecting-IP': '10.9.0.1' } });
    expect(res.status).toBe(101);
    const got = [];
    res.webSocket.addEventListener('message', (e) => got.push(JSON.parse(e.data)));
    res.webSocket.accept();
    await act(home, { action: 'visitors', radius: 300, may: { chests: false } });
    for (let i = 0; i < 100 && !got.some((m) => m.type === 'changed'); i++) await scheduler.wait(10);
    expect(got.find((m) => m.type === 'changed').state).toMatchObject({ may: { chests: false, inventories: true }, places: [{ name: 'Town' }] });
    // what a page sends goes by the setting, whatever the page itself shows
    const sent = await runInDurableObject(relay(), async (o) => {
      const ws = o.seats.sockets()[0], out = [], real = o.toMod;
      o.toMod = (m) => out.push(m);
      const a = { ...ws.deserializeAttachment(), v: 1000 };
      await o.seats.fromPage(ws, a, '{"type":"open_container","x":1,"y":2,"z":3}');
      await o.seats.fromPage(ws, a, '{"type":"subscribe_inventory","uuid":"x"}');
      o.toMod = real;
      return out;
    });
    expect(sent).toEqual(['m1000 {"type":"subscribe_inventory","uuid":"x"}']);
    res.webSocket.close(1000, 'done');
  });
});

describe('visitors on any other server', () => {
  const visit = (s, path = '', cookie, headers) => call(`/${s.slug}/api/visit${path}`, { cookie, headers });
  const relayOf = (s) => env.LIVEVIEW.get(env.LIVEVIEW.idFromName(s.id));
  const ws = { Upgrade: 'websocket', Origin: 'https://mcstats.test', 'CF-Connecting-IP': '10.9.1.1' };
  let shop;
  beforeAll(async () => { shop = await makeServer('visited'); });

  it('are off until someone who runs it switches them on, and then have only the public locations', async () => {
    let d = await act(shop, { action: 'save', place: { ...SPOT, name: 'Vault' } });
    d = await act(shop, { action: 'save', place: { ...SPOT, name: 'Market', x: 4321, public: true } });
    expect(d.visitors).toMatchObject({ on: false, radius: 300, cache: { looked: true, fill: 'manual', area: 300 } });
    const state = async (cookie = shop.cookie) => { demoStateFresh(); return (await visit(shop, '', cookie)).json(); };
    expect(await state()).toMatchObject({ live: false, places: [], backends: [] });
    expect((await visit(shop, '/ws', shop.cookie, ws)).status).toBe(404);
    // the ones who only see to its locations can't, or make one public
    const helper = await member(shop, 'helper@example.org', { admin: true, liveview: true });
    const say = (body) => api(shop, helper, body);
    expect((await say({ action: 'visitors', on: true })).status).toBe(403);
    expect((await say({ action: 'fill' })).status).toBe(403);
    const seen = await (await say({ action: 'save', place: { ...SPOT, name: 'Trap', public: true } })).json();
    expect(seen).toMatchObject({ visitors: null, places: [{ name: 'Market', public: true }, { name: 'Trap', public: false, mine: true }] }); // (Vault is the owner's own)
    expect(seen.copies).toBeUndefined();

    await act(shop, { action: 'fill' }, 409);
    d = await act(shop, { action: 'visitors', on: true, radius: 120 });
    expect(d.visitors).toMatchObject({ on: true, radius: 120, cache: { area: 120 } });
    await runInDurableObject(relayOf(shop), (o) => { o.seats.forget(); o.capture.begin = async () => {}; o.capture.nudge = async () => {}; });
    expect(await runInDurableObject(relayOf(shop), (o) => o.seats.config())).toMatchObject({ server: shop.id, home: false, radius: 120, places: [{ name: 'Market' }] });
    // nothing to show yet: its mod isn't there, and nothing has been copied. Then some is
    expect(await state()).toMatchObject({ live: false, places: [], backends: [''] });
    const { id } = d.places.find((p) => p.name === 'Market');
    await runInDurableObject(relayOf(shop), async (o, st) => {
      o.capture.all = null;
      await st.storage.put('demo_copies', { [id]: { rev: 1, v: 9, radius: 120, done: true, bytes: 5, center: { x: 1, y: 2, z: 3 }, atlas: { url: '/a.png', meta: '/m.json', size: 1 } } });
    });
    const text = JSON.stringify(await state());
    expect(JSON.parse(text)).toMatchObject({ live: false, places: [{ id, name: 'Market', copy: { v: 9 } }] });
    expect(text).not.toMatch(/Vault|Trap|43\d\d/);
    const tile = await visit(shop, `/copy/${id}/9/0.0`, shop.cookie);
    expect(tile.status).toBe(200);
    expect(tile.headers.get('Cache-Control')).toMatch(/^private/);
    expect((await visit(shop, `/copy/${id}/9/5.0`, shop.cookie)).status).toBe(404); // past where they may look
    const opened = await visit(shop, '/ws', shop.cookie, ws);
    expect(opened.status).toBe(101);
    opened.webSocket.accept();
    opened.webSocket.close(1000, 'x');
    expect(await (await api(shop, shop.cookie)).json()).toMatchObject({ can: 'offline', room: { used: 5 }, copies: { [id]: { radius: 120, done: true } } });

    // a distance of its own, one asked for once, and letting go of what's cached
    const place = d.places.find((p) => p.id === id);
    for (const area of [20, 5000, 'far']) await act(shop, { action: 'save', place: { ...place, area } }, 400);
    expect((await act(shop, { action: 'save', place: { ...place, area: 90 } })).places.find((p) => p.id === id)).toMatchObject({ area: 90 });
    const theirs = await (await say({ action: 'save', place: { ...place, area: 60 } })).json(); // not for one who only sees to the locations
    expect(theirs.places.find((p) => p.id === id).area).toBe(90);
    await act(shop, { action: 'fill', id, area: 20 }, 400);
    await act(shop, { action: 'fill', area: 80 }, 400);
    expect((await say({ action: 'unload', id, keep: 0 })).status).toBe(403);
    await act(shop, { action: 'unload', id: 'gone', keep: 0 }, 404);
    for (const keep of [undefined, 10, -1, 'all']) await act(shop, { action: 'unload', id, keep }, 400);
    d = await act(shop, { action: 'unload', id, keep: 60 });
    expect(d.places.find((p) => p.id === id).area).toBe(60);
    expect(d.copies[id]).toMatchObject({ radius: 60, area: 60, done: true });
    demoStateFresh();
    const now = (await (await visit(shop, '', shop.cookie)).json()).places[0].copy;
    expect(now).toMatchObject({ radius: 60 });
    expect(now.v).toBeGreaterThan(9);
    expect((await visit(shop, `/copy/${id}/${now.v}/0.0`, shop.cookie)).status).toBe(200);
    d = await act(shop, { action: 'unload', id, keep: 0 });
    expect(d.copies[id]).toMatchObject({ radius: 0, bytes: 0, done: false });
    expect((await act(shop, { action: 'fill', id, area: 80 })).copies[id]).toMatchObject({ asked: true, area: 80 });
    await runInDurableObject(relayOf(shop), async (o, st) => {
      o.capture.all = null;
      await st.storage.put('demo_copies', { [id]: { rev: 1, v: 9, radius: 120, done: true, bytes: 5, center: { x: 1, y: 2, z: 3 }, atlas: { url: '/a.png', meta: '/m.json', size: 1 } } });
    });
    demoStateFresh();

    // only for those who may see the server at all, and never by another's address or the home page's
    expect((await visit(shop, '')).status).toBe(401);
    expect((await visit(shop, `/copy/${id}/9/0.0`, await accountCookie('stranger@example.org'))).status).toBe(401);
    expect((await visit(shop, '/ws', home.cookie, ws)).status).toBe(401);
    expect((await visit(shop, `/copy/${id}/9/0.0?backend=elsewhere`, shop.cookie)).status).toBe(404);
    expect((await visit(other, `/copy/${id}/9/0.0`, other.cookie)).status).toBe(404);
    expect((await call(`/api/site/demo/copy/${id}/9/0.0`)).status).toBe(404);
    expect((await visit(shop, '/ws', shop.cookie, { ...ws, Origin: 'https://elsewhere.example' })).status).toBe(403);

    await act(shop, { action: 'visitors', on: false });
    await runInDurableObject(relayOf(shop), (o) => o.seats.forget());
    expect(await state()).toMatchObject({ places: [], backends: [] });
    expect((await visit(shop, `/copy/${id}/9/0.0`, shop.cookie)).status).toBe(404);
  });

  it('have a tab on its page while they’re on, and the home page’s server can switch them all off', async () => {
    const config = async (s) => JSON.parse(/window\.MCS\s*=\s*(\{.*?\});?<\/script>/s.exec(await (await call(`/${s.slug}`, { cookie: s.cookie })).text())[1]);
    expect((await config(shop)).live_visitors).toEqual([]);
    await act(shop, { action: 'visitors', on: true });
    expect((await config(shop)).live_visitors).toEqual(['']);

    await act(home, { action: 'save', place: { ...SPOT, name: 'Town', public: true } });
    expect((await config(home)).live_visitors).toEqual(['']);
    await act(home, { action: 'visitors', on: false });
    expect((await config(home)).live_visitors).toEqual([]);
    expect(await (await call('/api/site/demo')).json()).toEqual({ live: false, places: [] });
    expect((await call('/api/site/demo/ws', { headers: ws })).status).toBe(404);
  });
});

describe('what a page has kept of the world (public/js/dashboard/livecache.js)', () => {
  it('goes on to the mod with that page’s own number, and nothing else does', async () => {
    const sent = await runInDurableObject(relay(), async (o) => {
      const out = [], mod = o.mod;
      o.mod = () => ({ send: (m) => out.push(m) });
      let closed = 0;
      const ws = { close: () => { closed++; } }, bytes = (first, size = 40) => { const b = new Uint8Array(size); b[0] = first; b[2] = 99; return b.buffer; };
      await o.fromPage(ws, { v: 3 }, bytes(4));
      await o.fromPage(ws, { v: 3 }, bytes(3));
      await o.fromPage(ws, { v: 3 }, bytes(4, 70_000));
      o.mod = mod;
      return { out: out.map((b) => [...new Uint8Array(b)].slice(0, 4)), closed };
    });
    expect(sent).toEqual({ out: [[4, 0, 3, 0]], closed: 2 });
  });
});
