// The home page's Liveview (src/live/demo.js): who gets one of the eight places on the real server, the line behind them, what
// their pages may send, the copy, and that no coordinate of the world ever reaches a page. The mod is played by hand.
import { beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { call, makeServer, newKey } from '../helpers.js';
import { forgetDemo } from '../../src/live/democonfig.js';
import { captureHeights, captureStops, whole } from '../../src/live/democopy.js';

const PLACES = [{ id: 'one', name: 'First place', x: 4321.5, y: 70, z: -8765 }, { id: 'two', name: 'Second place', x: -99999, y: 40, z: 77777 }];
let s, key, mod, pages;
const relay = () => env.LIVEVIEW.get(env.LIVEVIEW.idFromName(s.id));
const until = async (what, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { const got = await what(); if (got) return got; await scheduler.wait(10); }
  throw new Error(`timed out waiting for ${what}`);
};
const setting = async (value) => {
  await env.DIRECTORY.prepare("INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('home_demo', ?1, 'test', 0) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(value)).run();
  forgetDemo();
};
const alarm = async () => { await runInDurableObject(relay(), (o, st) => { o.seats.able = null; return st.storage.setAlarm(Date.now() + 60_000); }); await runDurableObjectAlarm(relay()); };
const demos = () => runInDurableObject(relay(), (o) => o.seats.sockets().map((ws) => ws.deserializeAttachment()));

// The mod: its link says what it can do, and it opens the Liveview socket when it's asked to.
async function startMod(live = { enabled: true, demo: true, roles: true, control: true }) {
  const open = async (path) => {
    const res = await call(path, { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}` } });
    expect(res.status).toBe(101);
    res.webSocket.accept();
    return res.webSocket;
  };
  const m = { got: [], sock: null, link: await open('/api/ingest/link') };
  let connecting = null;
  m.connect = () => (m.sock ? null : connecting ??= (async () => { // one at a time, as the mod does
    const sock = await open('/api/ingest/liveview');
    m.sock = sock;
    m.sock.addEventListener('message', (e) => { m.got.push(e.data); });
    m.sock.addEventListener('close', () => { m.sock = null; connecting = null; });
  })());
  m.link.addEventListener('message', (e) => { if (/"liveview_open/.test(e.data)) m.connect(); });
  m.link.send(JSON.stringify({ type: 'liveview', ...live }));
  // frames for one viewer, as RelayLink batches them
  m.frames = (v, ...frames) => {
    const body = frames.map((f) => (typeof f === 'string' ? [0, new TextEncoder().encode(f)] : [1, f]));
    const size = body.reduce((n, [, b]) => n + 5 + b.length, 0);
    const out = new Uint8Array(7 + size), view = new DataView(out.buffer);
    out[0] = 1; view.setUint16(1, v); view.setUint32(3, size);
    let at = 7;
    for (const [k, b] of body) { out[at] = k; view.setUint32(at + 1, b.length); out.set(b, at + 5); at += 5 + b.length; }
    m.sock.send(out);
  };
  m.opened = () => m.got.filter((t) => t[0] === 'o').map((t) => JSON.parse(t.slice(1)));
  m.stop = () => { m.sock?.close(1000, 'bye'); m.link.close(1000, 'bye'); };
  await until(() => runInDurableObject(relay(), (o) => o.demoAble().then((ok) => ok === !!(live.demo && live.enabled))));
  return m;
}

async function page(ip, { place = 'one', token = '' } = {}) {
  const res = await call(`/api/site/demo/ws?place=${place}&token=${token}`, { headers: { Upgrade: 'websocket', Origin: 'https://mcstats.test', 'CF-Connecting-IP': ip } });
  expect(res.status).toBe(101);
  const p = { got: [], bytes: [], sock: res.webSocket, closed: null };
  p.sock.addEventListener('message', (e) => { if (typeof e.data === 'string') p.got.push(JSON.parse(e.data)); else p.bytes.push(new Uint8Array(e.data)); });
  p.sock.addEventListener('close', (e) => { p.closed = e.code; });
  p.sock.accept();
  p.send = (m) => p.sock.send(JSON.stringify(m));
  p.seat = () => p.got.filter((m) => m.type === 'seat').at(-1);
  p.last = (type) => p.got.filter((m) => m.type === type).at(-1);
  pages.push(p);
  await until(() => p.seat());
  return p;
}
const eight = async () => { const all = []; for (let i = 0; i < 8; i++) all.push(await page(`10.0.0.${i}`)); return all; };

beforeAll(async () => {
  s = await makeServer(env.HOME_SERVER);
  key = await newKey(s);
});
beforeEach(async () => {
  pages = [];
  await setting({ server: env.HOME_SERVER, live: true, rev: 1, places: PLACES });
  await runInDurableObject(relay(), async (o, st) => { o.seats.able = null; o.capture.begin = async () => {}; await st.storage.delete(['demo_cool', 'demo_held', 'demo_copies', 'demo_atlas']); });
  mod = await startMod();
  await scheduler.wait(50); // the last test's mod may still be saying goodbye
  await runInDurableObject(relay(), (o) => { o.seats.able = null; });
});
afterEach(async () => {
  for (const p of pages) try { p.sock.close(1000, 'done'); } catch {}
  mod.stop();
  await until(async () => (await demos()).length === 0);
  await until(() => runInDurableObject(relay(), (o) => !o.mod()));
});

describe('the home page’s Liveview', () => {
  it('names the places and never says where they are', async () => {
    const body = await (await call('/api/site/demo')).text();
    expect(JSON.parse(body)).toMatchObject({ live: true, of: 8, places: [{ id: 'one', name: 'First place', copy: null }, { id: 'two' }] });
    const p = await page('10.0.0.1');
    await until(() => mod.opened().length);
    p.send({ type: 'place', id: 'two' });
    await until(() => mod.opened().length === 2);
    const all = body + JSON.stringify(p.got);
    for (const n of ['4321', '8765', '99999', '77777']) expect(all).not.toContain(n);
    // only the mod is told, and it's told to hold them to a box there
    expect(mod.opened()).toMatchObject([
      { v: 1000, control: false, demo: { dimension: 'minecraft:overworld', x: 4321.5, y: 70, z: -8765, radius: 1000 } },
      { v: 1000, control: false, demo: { x: -99999, z: 77777, radius: 1000 } },
    ]);
  });

  it('is nothing without its setting, and only takes a page from this site', async () => {
    const headers = { Upgrade: 'websocket', 'CF-Connecting-IP': '10.1.1.1' };
    expect((await call('/api/site/demo/ws', { headers: { ...headers, Origin: 'https://elsewhere.example' } })).status).toBe(403);
    expect((await call('/api/site/demo/ws', { headers: { Origin: 'https://mcstats.test' } })).status).toBe(426);
    expect((await call('/api/site/demo', { method: 'POST', body: {} })).status).toBe(405);
    await setting({ server: 'some-other-server', places: PLACES });
    expect(await (await call('/api/site/demo')).json()).toEqual({ live: false, places: [] });
    expect((await call('/api/site/demo/ws', { headers: { ...headers, Origin: 'https://mcstats.test' } })).status).toBe(404);
  });

  it('never opens a visitor on a mod that hasn’t said it can hold them', async () => {
    mod.stop();
    await until(() => runInDurableObject(relay(), (o) => !o.mod()));
    mod = await startMod({ enabled: true, roles: true, control: true });
    await runInDurableObject(relay(), (o) => { o.seats.able = null; });
    const p = await page('10.0.0.1');
    expect(p.seat()).toMatchObject({ live: false, why: 'offline' });
    await mod.connect();
    await scheduler.wait(100);
    expect(mod.opened()).toEqual([]);
  });

  it('has eight places, and gives the next free one to whoever’s first in line', async () => {
    const live = await eight();
    expect(live.map((p) => p.seat().live)).toEqual(Array(8).fill(true));
    await until(() => live[0].last('seats')?.used === 8);
    const ninth = await page('10.0.1.1'), tenth = await page('10.0.1.2');
    expect(ninth.seat()).toMatchObject({ live: false, why: 'full' });
    expect(tenth.seat()).toMatchObject({ live: false, why: 'full' });
    live[3].sock.close(1000, 'leaving');
    await until(() => ninth.last('offer'));
    expect(tenth.last('offer')).toBeUndefined();
    ninth.send({ type: 'take' });
    await until(() => ninth.seat().live);
    expect(ninth.seat()).toMatchObject({ used: 8, of: 8 });
    expect(tenth.seat().live).toBe(false);
  });

  it('passes over someone who doesn’t answer', async () => {
    const live = await eight();
    const gone = await page('10.0.1.1'), next = await page('10.0.1.2');
    live[0].sock.close(1000, 'leaving');
    await until(() => gone.last('offer'));
    await runInDurableObject(relay(), (o) => { for (const ws of o.seats.sockets()) if (ws.deserializeAttachment().offer) o.seats.set(ws, { offer: Date.now() - 1 }); });
    await alarm();
    await until(() => next.last('offer'));
    gone.send({ type: 'take' }); // too late
    next.send({ type: 'take' });
    await until(() => next.seat().live);
    expect(gone.seat().live).toBe(false);
  });

  it('lets one connection have two places, and keeps a dropped one’s for a moment', async () => {
    const a = await page('10.0.0.1'), b = await page('10.0.0.1'), c = await page('10.0.0.1');
    expect([a, b, c].map((p) => p.seat().live)).toEqual([true, true, false]);
    expect(c.seat().why).toBe('two');
    const token = a.last('token').token;
    a.sock.close(4000, 'the connection dropped');
    await until(async () => (await demos()).filter((x) => x.v).length === 1);
    expect(c.seat().live).toBe(false); // its place is still a's
    const back = await page('10.0.0.1', { token });
    expect(back.seat().live).toBe(true);
  });

  it('takes a place from someone idle only when somebody’s waiting', async () => {
    const live = await eight();
    const old = (ws, o) => o.seats.set(ws, { active: Date.now() - 6 * 60_000 });
    await runInDurableObject(relay(), (o) => old(o.seats.liveSockets().get(1002), o));
    await alarm();
    expect((await demos()).filter((a) => a.v)).toHaveLength(8);
    const ninth = await page('10.0.1.1');
    expect(ninth.seat().live).toBe(true);
    expect(live[2].seat()).toMatchObject({ live: false, why: 'idle' });
    // not offered one again until they're back at it
    live[0].sock.close(1000, 'leaving');
    await scheduler.wait(100);
    expect(live[2].last('offer')).toBeUndefined();
    live[2].send({ type: 'active' });
    await until(() => live[2].last('offer'));
  });

  it('sends the server only what looking takes', async () => {
    const p = await page('10.0.0.1');
    await until(() => mod.opened().length);
    p.send({ type: 'camera', dimension: 'x', x: 1, y: 2, z: 3 });
    await until(() => mod.got.some((t) => t.startsWith('m1000 {"type":"camera"')));
    for (const bad of [{ type: 'command', id: 1, command: 'stop' }, { type: 'arm', on: true }, { type: 'container_move', from: 'c' }]) {
      const x = await page('10.0.0.2');
      x.send(bad);
      await until(() => x.closed === 4400);
    }
    expect(mod.got.filter((t) => t[0] === 'm')).toHaveLength(1);
    expect(mod.got.some((t) => t[0] === 'c')).toBe(false);
  });

  it('passes a visitor’s frames to that visitor alone', async () => {
    const a = await page('10.0.0.1'), b = await page('10.0.0.2');
    await until(() => mod.opened().length === 2);
    mod.frames(1001, '{"type":"players","players":[]}');
    await until(() => b.bytes.length);
    expect(a.bytes).toHaveLength(0);
  });

  it('puts everyone on the copy when the server is busy, switched off here, or gone', async () => {
    const a = await page('10.0.0.1'), b = await page('10.0.0.2');
    await until(() => mod.opened().length === 2);
    mod.sock.send('x{"v":1000,"code":"busy"}');
    await until(() => !a.seat().live && !b.seat().live);
    expect([a.seat().why, b.seat().why]).toEqual(['busy', 'busy']);
    expect((await page('10.0.0.3')).seat().why).toBe('busy');

    await runInDurableObject(relay(), (_o, st) => st.storage.delete('demo_cool'));
    await alarm();
    await until(() => a.last('offer') && b.last('offer'));
    a.send({ type: 'take' });
    await until(() => a.seat().live);

    await setting({ server: env.HOME_SERVER, live: false, rev: 1, places: PLACES });
    await alarm();
    await until(() => a.seat().why === 'off');

    await setting({ server: env.HOME_SERVER, live: true, rev: 1, places: PLACES });
    await alarm();
    await until(() => a.got.filter((m) => m.type === 'offer').length === 2);
    a.send({ type: 'take' });
    await until(() => a.seat().live);
    mod.stop();
    await until(() => a.seat().why === 'offline');
    expect(a.closed).toBe(null); // still there, for when it's back
  });
});

describe('the copy', () => {
  // a section frame as FrameCodec writes it: kind, flags, cx, cz, sy, dimension, then the (compressed) mesh
  const frame = (cx, cz, sy, size = 60) => {
    const dim = new TextEncoder().encode('minecraft:overworld');
    const out = new Uint8Array(16 + dim.length + size).fill(7), view = new DataView(out.buffer);
    out[0] = 1; out[1] = 15;
    view.setInt32(2, cx); view.setInt32(6, cz); view.setInt32(10, sy); view.setUint16(14, dim.length);
    out.set(dim, 16);
    return out;
  };
  const NAME = `${'a'.repeat(64)}.png`, META = `${'b'.repeat(64)}.json`, MORE = `${'c'.repeat(64)}.json`;

  it('covers the box, middle first', () => {
    const { stops, reach } = captureStops(8);
    expect(stops[0]).toMatchObject({ ring: 0, x: 0, z: 0, last: true });
    expect(stops).toHaveLength(11 * 11);
    expect(reach(5)).toBe(1000);
    expect(reach(1)).toBe((13 + 6) * 16 - 80);
    // no gaps: neighbouring stops see right up to each other
    expect(stops.filter((x) => x.ring === 1).map((x) => x.x).sort((a, b) => a - b)[0]).toBe(-13 * 16);
    expect(captureHeights(70)).toEqual([70]);
    expect(captureHeights(275)).toEqual([275, 100]);
    expect(whole({ radius: 224, done: false }, 0, 0)).toBe(true);
    expect(whole({ radius: 224, done: false }, 5, 0)).toBe(false);
    expect(whole({ radius: 224, done: true }, 5, 0)).toBe(true);
  });

  it('is made of what the mod shows it, and served without asking the mod again', async () => {
    await mod.connect();
    // answers for textures, as RelayLink does
    mod.sock.addEventListener('message', (e) => {
      if (e.data[0] !== 'a') return;
      const { id, name } = JSON.parse(e.data.slice(1));
      const type = new TextEncoder().encode(name.endsWith('png') ? 'image/png' : 'application/json');
      const data = new TextEncoder().encode(name === META ? JSON.stringify({ models: `/assets/${MORE}` }) : `bytes of ${name}`);
      const out = new Uint8Array(8 + type.length + data.length), view = new DataView(out.buffer);
      out[0] = 2; view.setUint32(1, id); out[5] = 1; view.setUint16(6, type.length); out.set(type, 8); out.set(data, 8 + type.length);
      mod.sock.send(out);
    });
    await runInDurableObject(relay(), async (o) => { delete o.capture.begin; await o.capture.begin(); });
    const open = await until(() => mod.opened().find((o) => o.v === 2000));
    expect(open.demo).toMatchObject({ x: 4321.5, radius: 1000 });
    mod.frames(2000, JSON.stringify({ type: 'hello', view: { cameraChunkRadius: 8 }, demo: { radius: 1000, x: 1.5, y: 6, z: 3 } }),
      JSON.stringify({ type: 'atlas', url: `/api/liveview/assets/${NAME}`, meta: `/api/liveview/assets/${META}`, size: 256 }));
    const cameras = () => mod.got.filter((t) => t.startsWith('m2000 ')).map((t) => JSON.parse(t.slice(6)));
    await until(() => cameras().length === 1);
    expect(cameras()[0]).toMatchObject({ type: 'camera', x: 8, z: 8, y: 6 });

    // the first ring of stops: some terrain, then nothing more to come
    for (let i = 1; i <= 9; i++) {
      mod.frames(2000, frame(i, -1, 0), frame(0, 0, i, 12)); // the second has nothing to draw, so it isn't kept
      await until(() => runInDurableObject(relay(), (o) => { if (!o.capture.run.size) return false; o.capture.run.stopAt -= 5000; return true; }));
      mod.frames(2000, '{"type":"status","pending":3}', '{"type":"status","pending":0}', '{"type":"status","pending":0}');
      await until(() => cameras().length === i + 1);
    }
    await runInDurableObject(relay(), (o) => o.capture.stop());
    mod.stop();
    await until(() => runInDurableObject(relay(), (o) => !o.mod()));
    await scheduler.wait(20);
    const { demoStateFresh } = await import('../../src/live/demo.js');
    demoStateFresh();
    const d = await (await call('/api/site/demo')).json();
    expect(d).toMatchObject({ live: false, atlas: { size: 256 }, places: [{ id: 'one', copy: { v: 1, radius: 224, done: false, x: 1.5, y: 6, z: 3 } }, { id: 'two', copy: null }] });

    const tile = await call('/api/site/demo/copy/one/1/0.-1');
    expect(tile.status).toBe(200);
    expect(tile.headers.get('Cache-Control')).toContain('immutable');
    const bytes = new Uint8Array(await tile.arrayBuffer());
    expect(bytes.length).toBe(3 * (5 + frame(0, 0, 0).length)); // columns 1, 2 and 3
    expect((await call('/api/site/demo/copy/one/1/2.-1')).headers.get('Cache-Control')).toContain('immutable');
    expect((await call('/api/site/demo/copy/one/1/9.9')).headers.get('Cache-Control')).toContain('max-age=60');
    for (const bad of ['one/2/0.0', 'two/1/0.0', 'three/1/0.0', 'one/1/0']) expect((await call(`/api/site/demo/copy/${bad}`)).status).toBe(404);
    expect(await (await call(`/api/site/demo/assets/${MORE}`)).text()).toBe(`bytes of ${MORE}`);
    expect((await call(`/api/site/demo/assets/${'d'.repeat(64)}.png`)).status).toBe(503);
  });
});
