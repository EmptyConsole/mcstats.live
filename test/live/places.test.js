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
  await runInDurableObject(relay(), async (o, st) => { o.seats.able = null; o.capture.begin = async () => {}; o.capture.all = null; await st.storage.delete(['demo_copies', 'demo_atlas']); });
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
    expect(d).toMatchObject({ home: null, places: [{ name: 'Spawn castle', dimension: 'minecraft:overworld', x: 100.12, y: 64, z: -200, yaw: -90, pitch: 10 }] });
    const { id } = d.places[0];
    expect(d.places[0]).not.toHaveProperty('public');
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
    await act(other, { action: 'home', radius: 100 }, 404); // it isn't on the home page
    for (let i = 0; i < 16; i++) await act(other, { action: 'save', place: { ...SPOT, name: `Place ${i}` } });
    await act(other, { action: 'save', place: SPOT }, 400);
  });
});

describe('the home page’s server', () => {
  it('shows visitors only what was made public, and never where it is unless that’s switched on', async () => {
    const page = async () => { demoStateFresh(); return runInDurableObject(relay(), (o) => o.capture.state()); };
    let d = await act(home, { action: 'save', place: { ...SPOT, name: 'Secret base' } });
    expect(d.places[0].public).toBe(false);
    expect((await page()).places).toEqual([]);
    d = await act(home, { action: 'save', place: { ...SPOT, name: 'Town', x: 4321, public: true } });
    expect(d.home).toEqual({ live: true, radius: 1000, min: 50, most: 1000, may: { inventories: true, chests: true, follow: true, coordinates: false } });
    let text = JSON.stringify(await page());
    expect(text).toContain('Town');
    expect(text).not.toContain('Secret');
    expect(text).not.toMatch(/43\d\d/);
    await act(home, { action: 'home', may: { coordinates: true } });
    expect((await page()).places[0].from).toEqual([4320, 64, -208]);
    await act(home, { action: 'home', may: { coordinates: false } });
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
    for (const bad of [{ radius: 1001 }, { radius: 10 }, { radius: 'far' }, { live: 'yes' }, { may: { commands: true } }, { may: { chests: 1 } }]) await act(home, { action: 'home', ...bad }, 400);
    await act(home, { action: 'again', id: 'nowhere' }, 404);
    expect((await call(`/${home.slug}/api/admin/liveview`, { method: 'POST', cookie: home.cookie, body: { action: 'home', radius: 100 }, headers: { Origin: 'https://elsewhere.example' } })).status).toBe(403);
  });

  it('tells the visitors who are there, and stops them opening what was switched off', async () => {
    await act(home, { action: 'save', place: { ...SPOT, name: 'Town', public: true } });
    const res = await call('/api/site/demo/ws', { headers: { Upgrade: 'websocket', Origin: 'https://mcstats.test', 'CF-Connecting-IP': '10.9.0.1' } });
    expect(res.status).toBe(101);
    const got = [];
    res.webSocket.addEventListener('message', (e) => got.push(JSON.parse(e.data)));
    res.webSocket.accept();
    await act(home, { action: 'home', radius: 300, may: { chests: false } });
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
