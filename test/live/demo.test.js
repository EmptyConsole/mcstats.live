// The home page's Liveview (src/live/demo.js): who gets one of the eight places on the real server, the line behind them, what
// their pages may send, the copy, and that no coordinate of the world ever reaches a page. The mod is played by hand.
import { beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { call, makeServer, newKey } from '../helpers.js';
import { forgetDemo } from '../../src/live/democonfig.js';
import { captureHeights, captureStops, copyStub, whole } from '../../src/live/democopy.js';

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
  if (s) await runInDurableObject(relay(), (o) => o.seats.forget());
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
    m.sock.binaryType = 'arraybuffer';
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

async function page(ip, { place = 'one', token = '', tiles = false } = {}) {
  const res = await call(`/api/site/demo/ws?place=${place}&token=${token}${tiles ? `&tiles=${tiles === true ? 2 : tiles}` : ''}`, { headers: { Upgrade: 'websocket', Origin: 'https://mcstats.test', 'CF-Connecting-IP': ip } });
  expect(res.status).toBe(101);
  const p = { got: [], bytes: [], sock: res.webSocket, closed: null };
  p.sock.binaryType = 'arraybuffer';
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
  await runInDurableObject(relay(), async (o, st) => { o.seats.able = null; o.capture.begin = async () => {}; o.capture.all = null; await st.storage.delete(['demo_cool', 'demo_held', 'demo_copies', 'demo_atlas']); });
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

  it('counts the time the mod is connected, and puts everyone on the copy once the week’s hours are used up', async () => {
    const tenant = (fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), fn);
    const a = await page('10.0.0.1');
    await until(() => a.seat().live);
    await until(() => mod.opened().length === 1); // the seat can come before the mod has connected
    // the mod connected two hours ago, as far as the relay knows
    const count = (hours) => runInDurableObject(relay(), (o) => { const ws = o.mod(); ws.serializeAttachment({ ...ws.deserializeAttachment(), counted: Date.now() - hours * 3600_000 }); return o.count(ws); });
    const before = await tenant((t) => t.meter.used().liveview);
    await count(2);
    expect(await tenant((t) => t.meter.used().liveview) - before).toBeCloseTo(2, 1);
    expect(a.seat().live).toBe(true);
    await tenant((t) => t.applyPlan({ tier: 'basic', limits: { liveview: 3 } }));
    await count(1.5);
    await until(() => a.seat().why === 'off');
    expect(a.seat().live).toBe(false);
    await tenant((t) => { t.ctx.storage.sql.exec("DELETE FROM usage_days WHERE metric = 'liveview'"); return t.applyPlan({ tier: 'basic', limits: {} }); });
    await runInDurableObject(relay(), (o) => o.seats.forget());
  });

  it('puts everyone on the copy when the server is busy, switched off here, or gone', async () => {
    const a = await page('10.0.0.1'), b = await page('10.0.0.2');
    await until(() => mod.opened().length === 2);
    mod.sock.send('x{"v":1000,"code":"busy"}');
    await until(() => !a.seat().live && !b.seat().live);
    expect([a.seat().why, b.seat().why]).toEqual(['busy', 'busy']);
    expect((await page('10.0.0.3')).seat().why).toBe('busy');

    // busy again as soon as they were let back on: twice as long this time, however many were sent away at once
    const cooled = () => runInDurableObject(relay(), (_o, st) => st.storage.get('demo_cool'));
    expect((await cooled()).ms).toBe(120_000);
    await runInDurableObject(relay(), async (o, st) => {
      await st.storage.put('demo_cool', { why: 'busy', ms: 120_000, until: Date.now() - 1000 });
      await o.seats.refused(1000, 'busy');
      await o.seats.refused(1001, 'busy');
    });
    expect((await cooled()).ms).toBe(240_000);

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

// a section frame as FrameCodec writes it: kind, flags, cx, cz, sy, dimension, then its hash if asked for, and the (compressed) mesh
function frame(cx, cz, sy, size = 60, { hash = null, fill = 7 } = {}) {
  const dim = new TextEncoder().encode('minecraft:overworld');
  const out = new Uint8Array(16 + dim.length + (hash ? 8 : 0) + size).fill(fill), view = new DataView(out.buffer);
  out[0] = 1; out[1] = 15 + (hash ? 32 : 0);
  view.setInt32(2, cx); view.setInt32(6, cz); view.setInt32(10, sy); view.setUint16(14, dim.length);
  out.set(dim, 16);
  if (hash) view.setBigInt64(16 + dim.length, hash);
  return out;
}

describe('the copy', () => {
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
    expect(whole({ radius: 304, done: true }, 5, 0)).toBe(true);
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
    expect(d).toMatchObject({ live: false, places: [{ id: 'one', copy: { atlas: { url: `/api/liveview/assets/${NAME}`, size: 256 }, radius: 224, done: false, x: 1.5, y: 6, z: 3 } }, { id: 'two', copy: null }] });
    const { v } = d.places[0].copy; // its own number, never the setting's "rev": tiles are cached for a year under it

    const tile = await call(`/api/site/demo/copy/one/${v}/0.-1`);
    expect(tile.status).toBe(200);
    expect(tile.headers.get('Cache-Control')).toContain('immutable');
    const bytes = new Uint8Array(await tile.arrayBuffer());
    expect(bytes.length).toBe(3 * (5 + frame(0, 0, 0).length)); // columns 1, 2 and 3
    expect((await call(`/api/site/demo/copy/one/${v}/2.-1`)).headers.get('Cache-Control')).toContain('immutable');
    expect((await call(`/api/site/demo/copy/one/${v}/9.9`)).headers.get('Cache-Control')).toContain('max-age=60');
    for (const bad of ['one/1/0.0', `two/${v}/0.0`, `three/${v}/0.0`, `one/${v}/0`, `one/${v}/40.0`]) expect((await call(`/api/site/demo/copy/${bad}`)).status).toBe(404);
    expect(await (await call(`/api/site/demo/assets/${MORE}`)).text()).toBe(`bytes of ${MORE}`);
    expect((await call(`/api/site/demo/assets/${'d'.repeat(64)}.png`)).status).toBe(503);
  });

  // Anyone can make a server and connect a mod of their own to it, so what a mod calls a file can't be what a browser is told:
  // a page of HTML served from the site's own address would act as whoever opened it.
  it('is served as a picture or JSON, whatever the mod says it is', async () => {
    await mod.connect();
    mod.sock.addEventListener('message', (e) => {
      if (e.data[0] !== 'a') return;
      const type = new TextEncoder().encode('text/html'), data = new TextEncoder().encode('<script>alert(1)</script>');
      const out = new Uint8Array(8 + type.length + data.length), view = new DataView(out.buffer);
      out[0] = 2; view.setUint32(1, JSON.parse(e.data.slice(1)).id); out[5] = 1; view.setUint16(6, type.length); out.set(type, 8); out.set(data, 8 + type.length);
      mod.sock.send(out);
    });
    const kinds = { png: 'image/png', json: 'application/json' };
    for (const [ext, type] of Object.entries(kinds)) {
      const name = `${'9'.repeat(64)}.${ext}`;
      for (const [path, cookie] of [[`/api/site/demo/assets/${name}`], [`/${s.slug}/api/visit/assets/${name}`, s.cookie], [`/${s.slug}/api/liveview/assets/${name}`, s.cookie]]) {
        for (const time of ['first', 'from the cache']) {
          const res = await call(path, { cookie });
          await res.arrayBuffer();
          expect([path, time, res.status, res.headers.get('Content-Type'), res.headers.get('X-Content-Type-Options')]).toEqual([path, time, 200, type, 'nosniff']);
        }
      }
    }
    // and one that was kept as HTML before this was so, in the copy or in Cloudflare's cache
    const old = `${'8'.repeat(64)}.json`;
    await copyStub(env, s.id, 'textures').putAsset(old, 'text/html', new TextEncoder().encode('<b>'));
    const kept = await call(`/api/site/demo/assets/${old}`);
    expect([await kept.text(), kept.headers.get('Content-Type')]).toEqual(['<b>', 'application/json']);
    for (const path of ['/api/site/demo', '/api/liveview']) {
      const name = `${path.length % 2 ? '7' : '6'}`.repeat(64) + '.json';
      await caches.default.put(new Request(`https://mcstats.test/_server/${s.id}${path}/assets/${name}`), new Response('<b>', { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=600' } }));
      const res = await call(path === '/api/liveview' ? `/${s.slug}${path}/assets/${name}` : `${path}/assets/${name}`, { cookie: s.cookie });
      expect([path, await res.text(), res.headers.get('Content-Type')]).toEqual([path, '<b>', 'application/json']);
    }
  });

  // The home page's world was once drawn with the wrong textures: a new version of the mod packed them another way while the copy
  // was being made, and what had been copied before that still pointed at where they used to be.
  it('is begun again when the textures it was begun with are no longer the server’s', async () => {
    const old = { rev: 1, v: 5, stop: 9, ring: 1, radius: 224, done: false, bytes: 10, atlas: { url: '/api/liveview/assets/old.png', meta: '/m.json', size: 256 }, center: { x: 1, y: 2, z: 3 } };
    await runInDurableObject(relay(), async (o, st) => {
      o.capture.all = null;
      await st.storage.put({ demo_copies: { one: old }, demo_atlas: { url: '/api/liveview/assets/new.png', meta: '/n.json', size: 512 } });
    });
    await mod.connect();
    await runInDurableObject(relay(), async (o) => { delete o.capture.begin; await o.capture.begin(); });
    await until(() => mod.opened().find((o) => o.v === 2000));
    const hello = JSON.stringify({ type: 'hello', view: { cameraChunkRadius: 8 }, demo: { radius: 1000, x: 1.5, y: 6, z: 3 } });
    mod.frames(2000, hello, JSON.stringify({ type: 'atlas', url: '/api/liveview/assets/new.png', meta: '/n.json', size: 512 }));
    const saved = await until(() => runInDurableObject(relay(), async (o, st) => { const c = (await st.storage.get('demo_copies')).one; return c.v !== 5 && c; }));
    expect(saved).toMatchObject({ stop: 0, radius: 0, atlas: { url: '/api/liveview/assets/new.png' } });
    // from the middle again
    await until(() => mod.got.some((t) => t.startsWith('m2000 ')));
    expect(JSON.parse(mod.got.find((t) => t.startsWith('m2000 ')).slice(6))).toMatchObject({ x: 8, z: 8 });
    await runInDurableObject(relay(), (o) => o.capture.stop());
  });

  it('waits while the server’s ticks are slow, and goes on once it has rested', async () => {
    await mod.connect();
    await runInDurableObject(relay(), async (o, st) => {
      o.capture.all = null;
      await st.storage.delete(['demo_copies', 'demo_rest']);
      delete o.capture.begin;
      await o.capture.begin();
    });
    const running = () => runInDurableObject(relay(), (o) => !!o.capture.run);
    expect(await running()).toBe(true);
    const status = (mspt) => JSON.stringify({ type: 'status', mspt, pending: 9 });
    mod.frames(2000, status(60), status(60), status(20), status(60), status(60)); // now and then is nothing
    await new Promise((done) => setTimeout(done, 100));
    expect(await running()).toBe(true);
    mod.frames(2000, status(60));
    await until(async () => !(await running()));
    expect(mod.got).toContain('g2000');
    await runInDurableObject(relay(), async (o) => { await o.capture.begin(); await o.capture.nudge(); });
    expect(await running()).toBe(false);
    await runInDurableObject(relay(), async (o, st) => { await st.storage.put('demo_rest', Date.now() - 1); await o.capture.begin(); });
    expect(await running()).toBe(true);
    await runInDurableObject(relay(), (o) => o.capture.stop());
  });

  it('isn’t shown when nobody wrote down what it was drawn with, and each is shown with its own textures', async () => {
    const done = (atlas) => ({ rev: 1, radius: 1000, done: true, center: { x: 1, y: 2, z: 3 }, ...(atlas && { atlas: { url: atlas, meta: '/m.json', size: 256 } }) });
    const state = async (copies) => {
      await runInDurableObject(relay(), async (o, st) => { o.capture.all = null; await st.storage.put({ demo_copies: copies, demo_atlas: { url: '/b.png', meta: '/m.json', size: 256 } }); });
      return runInDurableObject(relay(), async (o) => ({ copies: (await o.capture.state()).places.map((p) => p.copy), todo: (await o.capture.todo())?.place.id }));
    };
    expect(await state({ one: done(null), two: done('/b.png') })).toMatchObject({ copies: [null, { atlas: { url: '/b.png' } }], todo: 'one' });
    const each = await state({ one: done('/a.png'), two: done('/b.png') });
    expect(each).toMatchObject({ copies: [{ atlas: { url: '/a.png' } }, { atlas: { url: '/b.png' } }] });
    expect(each.todo).toBeUndefined();
  });
});

describe('the copy under those watching live', () => {
  const URL = `/api/liveview/assets/${'e'.repeat(64)}.png`, atlas = (url = URL) => JSON.stringify({ type: 'atlas', url, meta: '/m.json', size: 256 });
  const copyOf = (rev = 1) => env.LIVE_COPY.get(env.LIVE_COPY.idFromName(`${s.id}:copy:one:${rev}`));
  const hashes = () => mod.got.filter((m) => typeof m !== 'string').map((m) => new Uint8Array(m));
  const flush = () => runInDurableObject(relay(), async (o) => { for (const k of o.keep.open.values()) await o.keep.flush(k); });
  const keeps = { enabled: true, demo: true, keeps: true, roles: true, control: true };

  beforeEach(async () => {
    mod.stop();
    await until(() => runInDurableObject(relay(), (o) => !o.mod()));
    await runInDurableObject(copyOf(), (o) => { o.sql.exec('DELETE FROM section'); });
    await copyOf().put([{ cx: 0, cz: 0, sy: 1, frame: frame(0, 0, 1), hash: new Uint8Array([0, 0, 0, 0, 0, 0, 1, 2]) }, { cx: 1, cz: 0, sy: 1, frame: frame(1, 0, 1), hash: null }]);
    await runInDurableObject(relay(), async (o, st) => {
      o.keep.bad.clear();
      o.capture.all = null;
      await st.storage.put({ demo_copies: { one: { rev: 1, atlas: { url: URL, meta: '/m.json', size: 256 }, radius: 1000, done: true, center: { x: 1.5, y: 6, z: 3 } } }, demo_atlas: { url: URL, meta: '/m.json', size: 256 } });
    });
    mod = await startMod(keeps);
    await scheduler.wait(50);
    await runInDurableObject(relay(), (o) => { o.seats.able = null; });
    (await import('../../src/live/demo.js')).demoStateFresh();
  });

  it('leaves a visitor’s ground to the tiles, and asks the mod only for what has changed', async () => {
    const a = await page('10.0.0.1', { tiles: true });
    await until(() => mod.opened().length === 2);
    const [keeper, visitor] = mod.opened();
    expect(keeper).toMatchObject({ v: 3000, demo: { x: 4321.5, terrain: 'keep' } });
    expect(visitor).toMatchObject({ v: 1000, demo: { x: 4321.5, terrain: 'copied' } });
    expect(a.last('tiles')).toEqual({ type: 'tiles', place: 'one', v: 1, edits: {}, radius: 1000, atlas: { url: URL, meta: '/m.json', size: 256 } });
    // what the copy has: only the section whose hash is known
    await until(() => hashes().length);
    expect([...hashes()[0]]).toEqual([3, 3000 >> 8, 3000 & 255, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);
    // a second visitor needs no second keeper
    const b = await page('10.0.0.2', { tiles: true });
    await until(() => mod.opened().length === 3);
    expect(mod.opened()[2]).toMatchObject({ v: 1001, demo: { terrain: 'copied' } });

    // one that changed goes to both of them, without its hash; and into the copy, whose tile gets another address
    mod.frames(3000, atlas(), frame(0, 0, 1, 60, { hash: 77n, fill: 9 }), frame(-1, 0, 2, 12, { hash: 5n }));
    await until(() => a.bytes.length && b.bytes.length);
    const plain = frame(0, 0, 1, 60, { fill: 9 });
    expect(a.bytes[0].slice(5, 5 + plain.length)).toEqual(plain);
    expect(b.bytes[0]).toEqual(a.bytes[0]);
    expect((await call('/api/site/demo/copy/one/1/0.0.1')).status).toBe(404); // not yet: it would be kept under that address

    // someone who comes before it's in there is sent it
    const c = await page('10.0.0.3', { tiles: true });
    await until(() => c.bytes.length);
    expect(c.last('tiles').edits).toEqual({});
    expect(c.bytes[0].slice(5, 5 + plain.length)).toEqual(plain);

    await flush();
    const d = await page('10.0.0.4', { tiles: true });
    await until(() => mod.opened().length === 5);
    expect(d.last('tiles').edits).toEqual({ '0.0': 1 }); // (that there's nothing in the other changes no tile)
    expect(a.last('edits')).toEqual({ type: 'edits', place: 'one', edits: { '0.0': 1 } });
    expect(d.bytes).toHaveLength(0);
    await scheduler.wait(1100);
    const tile = await call('/api/site/demo/copy/one/1/0.0.1');
    expect(tile.headers.get('Cache-Control')).toContain('immutable');
    const bytes = new Uint8Array(await tile.arrayBuffer());
    expect(bytes.length).toBe(2 * (5 + plain.length));
    expect((await call('/api/site/demo/copy/one/1/-1.0.1')).status).toBe(404);
    expect((await call('/api/site/demo/copy/one/1/0.0.2')).status).toBe(404);
    // and the mod is told all of it next time
    expect((await copyOf().hashesOf([[0, 0], [-1, 0]])).length).toBe(2 * 14);
  });

  it('lets the mod send everything when the page, the mod or the copy can’t do that', async () => {
    await setting({ server: env.HOME_SERVER, live: true, rev: 1, cache: { looked: false }, places: PLACES });
    await page('10.0.0.1'); // a page from before
    await until(() => mod.opened().length === 1);
    expect(mod.opened()[0].demo.terrain).toBeUndefined();
    const b = await page('10.0.0.2', { tiles: true, place: 'two' }); // no copy of this one
    await until(() => mod.opened().length === 2);
    expect(mod.opened()[1].demo.terrain).toBeUndefined();
    expect(b.last('tiles')).toMatchObject({ place: 'two', v: 0 });
    b.send({ type: 'place', id: 'one' });
    await until(() => mod.opened().length === 4);
    expect(mod.opened().slice(2).map((o) => o.demo.terrain)).toEqual(['keep', 'copied']);

    mod.stop();
    await until(() => runInDurableObject(relay(), (o) => !o.mod()));
    mod = await startMod();
    await runInDurableObject(relay(), (o) => { o.seats.able = null; });
    await page('10.0.0.3', { tiles: true });
    await until(() => mod.opened().length);
    expect(mod.opened().every((o) => !o.demo.terrain)).toBe(true);
  });

  it('goes back to that when the server’s textures aren’t the copy’s', async () => {
    const a = await page('10.0.0.1', { tiles: true });
    await until(() => mod.opened().length === 2);
    mod.frames(3000, atlas('/api/liveview/assets/other.png'), frame(0, 0, 1, 60, { hash: 77n }));
    await until(() => mod.opened().length === 3);
    expect(mod.opened()[2]).toMatchObject({ v: 1000, demo: { x: 4321.5 } });
    expect(mod.opened()[2].demo.terrain).toBeUndefined();
    expect(a.last('tiles').v).toBe(0);
    expect(a.bytes).toHaveLength(0);
    expect(mod.got).toContain('g3000');
    await page('10.0.0.2', { tiles: true });
    await until(() => mod.opened().length === 4);
    expect(mod.opened()[3].demo.terrain).toBeUndefined();
  });

  it('lets the keeper go once nobody is there, with what it had put away', async () => {
    const a = await page('10.0.0.1', { tiles: true });
    await until(() => mod.opened().length === 2);
    mod.frames(3000, atlas(), frame(2, 2, 2, 60, { hash: 9n }));
    await until(() => a.bytes.length);
    a.sock.close(1000, 'leaving');
    await until(() => runInDurableObject(relay(), (o) => [...o.keep.open.values()].every((k) => k.linger)));
    await runInDurableObject(relay(), async (o) => { o.keep.closeAll(); await Promise.all(o.keep.closing.values()); });
    await until(() => mod.got.includes('g3000'));
    expect(await runInDurableObject(relay(), (o, st) => st.storage.get('demo_copies'))).toMatchObject({ one: { edits: { '0.0': 1 } } });
    expect((await copyOf().hashesOf([[0, 0], [-1, 0]])).length).toBe(2 * 14);
  });

  it('has a viewer for each group of visitors on a mod from before 2.27.0, opened again as they go further', async () => {
    const a = await page('10.0.0.1', { tiles: true });
    await until(() => hashes().length);
    const looks = (v) => mod.got.filter((t) => typeof t === 'string' && t.startsWith(`m${v} {"type":"camera"`)).map((t) => JSON.parse(t.slice(6)));
    expect(looks(3000)).toEqual([{ type: 'camera', dimension: 'minecraft:overworld', x: 8, y: 8, z: 8 }]);
    const cam = (p, x, z = 0) => p.send({ type: 'camera', dimension: 'minecraft:overworld', x, y: 0, z });

    // a little way: its camera follows. Further than it was told of: opened again, told of what's there
    cam(a, 64);
    await until(() => looks(3000).length === 2);
    expect(looks(3000)[1].x).toBe(72);
    expect(hashes()).toHaveLength(1);
    cam(a, 600);
    await until(() => hashes().length === 2);
    expect(mod.opened().filter((o) => o.v === 3000)).toHaveLength(2);
    expect(hashes()[1]).toHaveLength(4); // the copy has nothing there

    // someone somewhere else has their own, and each is sent what's near them
    const b = await page('10.0.0.2', { tiles: true });
    await until(() => mod.opened().some((o) => o.v === 3001));
    await until(() => hashes().length === 3);
    expect(new DataView(hashes()[2].buffer, hashes()[2].byteOffset).getUint16(1)).toBe(3001);
    mod.frames(3000, frame(37, 0, 0, 60, { hash: 9n }));
    mod.frames(3001, frame(0, 0, 0, 60, { hash: 9n }));
    await until(() => a.bytes.length && b.bytes.length);
    expect([a, b].map((p) => new DataView(p.bytes[0].buffer).getInt32(7))).toEqual([37, 0]);

    // together again: one is enough
    cam(b, 600);
    await until(() => mod.got.some((t) => t === 'g3000' || t === 'g3001'));
    expect(await runInDurableObject(relay(), (o) => o.keep.open.get('one').lookers.length)).toBe(1);
  });

  describe('with a mod that can look from wherever visitors are', () => {
    const follows = { ...keeps, eyes: true };
    const eyes = () => mod.got.filter((t) => typeof t === 'string' && t.startsWith('m3000 ')).map((t) => JSON.parse(t.slice(6))).filter((m) => m.type === 'eyes');
    const hello = JSON.stringify({ type: 'hello', view: { cameraChunkRadius: 8 }, demo: { radius: 1000, x: 1.5, y: 6, z: 3 } });
    const saved = () => runInDurableObject(relay(), (o, st) => st.storage.get('demo_copies'));

    beforeEach(async () => {
      mod.stop();
      await until(() => runInDurableObject(relay(), (o) => !o.mod()));
      mod = await startMod(follows);
      await scheduler.wait(50);
      await runInDurableObject(relay(), (o) => { o.seats.able = null; o.capture.textures = async () => {}; });
    });

    it('keeps what visitors look at where there’s no copy yet, and gives it to the next', async () => {
      const opening = page('10.0.0.1', { tiles: true, place: 'two' });
      const keeper = await until(() => mod.opened()[0]);
      expect(keeper).toMatchObject({ v: 3000, demo: { x: -99999, terrain: 'keep' } });
      expect(mod.opened()).toHaveLength(1); // the visitor waits to hear what it's drawn with
      mod.frames(3000, hello, atlas());
      const a = await opening;
      const visitor = await until(() => mod.opened()[1]);
      expect(visitor.demo.terrain).toBe('copied');
      expect(a.last('tiles')).toMatchObject({ place: 'two', edits: {}, radius: 0, atlas: { url: URL } });
      const { v } = a.last('tiles');
      expect(v).toBeGreaterThan(1);
      // told where to look from first, and then that the copy has nothing there: with that it begins
      await until(() => hashes().length);
      expect(eyes()).toEqual([{ type: 'eyes', at: [[8, 8, 8]] }]);
      expect([...hashes()[0]]).toEqual([3, 3000 >> 8, 3000 & 255, 1]);

      // they fly off: it looks from there. What comes of it goes to them, and not to someone still at the location itself
      const b = await page('10.0.0.2', { tiles: true, place: 'two' });
      a.send({ type: 'camera', dimension: 'minecraft:overworld', x: 520, y: 20, z: -330 });
      await until(() => eyes().length === 2);
      expect(eyes()[1].at.sort((x, y) => x[0] - y[0])).toEqual([[8, 8, 8], [32 * 16 + 8, 2 * 16 + 8, -20 * 16 + 8]]);
      mod.frames(3000, frame(33, -20, 1, 60, { hash: 3n }), frame(1, 1, 0, 60, { hash: 4n }));
      await until(() => a.bytes.length && b.bytes.length);
      expect(new DataView(a.bytes[0].buffer).getInt32(7)).toBe(33);
      expect(new DataView(b.bytes[0].buffer).getInt32(7)).toBe(1);
      // the other comes over before it's in the copy, and is sent it then
      b.send({ type: 'camera', dimension: 'minecraft:overworld', x: 500, y: 20, z: -330 });
      await until(() => b.bytes.length === 2);
      expect(new DataView(b.bytes[1].buffer).getInt32(7)).toBe(33);

      await flush();
      await until(() => a.last('edits'));
      expect(a.last('edits').edits).toEqual({ '8.-5': 1, '0.0': 1 });
      expect((await saved()).two).toMatchObject({ v, done: false, radius: 0, edits: { '8.-5': 1, '0.0': 1 }, center: { x: 1.5, y: 6, z: 3 } });
      await scheduler.wait(1100);
      const tile = await call(`/api/site/demo/copy/two/${v}/8.-5.1`);
      expect(tile.status).toBe(200);
      expect(tile.headers.get('Cache-Control')).toContain('immutable');
      expect((await tile.arrayBuffer()).byteLength).toBe(5 + frame(33, -20, 1).length);
      // it isn't a copy to be shown round yet, to someone who isn't on the real server
      const d = await (await call('/api/site/demo')).json();
      expect(d.places[1].copy).toBe(null);
      expect(d.copies).toBeUndefined();

      // the next visitor's keeper says what's there already
      a.sock.close(1000, 'x'); b.sock.close(1000, 'x');
      await until(() => runInDurableObject(relay(), (o) => !o.seats.liveSockets().size));
      await runInDurableObject(relay(), async (o) => { o.keep.closeAll(); await Promise.all(o.keep.closing.values()); });
      mod.got.length = 0;
      const c = await page('10.0.0.3', { tiles: true, place: 'two' });
      expect(c.last('tiles')).toMatchObject({ v, edits: { '8.-5': 1, '0.0': 1 } });
      await until(() => hashes().length);
      expect(hashes()[0]).toHaveLength(4 + 14); // near the location: the one there
      c.send({ type: 'camera', dimension: 'minecraft:overworld', x: 520, y: 20, z: -330 });
      await until(() => hashes().length === 2);
      expect(hashes()[1][3]).toBe(0);
      expect(hashes()[1]).toHaveLength(4 + 14);
      expect(mod.got.findIndex((m) => typeof m !== 'string' && new Uint8Array(m)[3] === 0)).toBeLessThan(mod.got.findLastIndex((m) => typeof m === 'string' && m.includes('"eyes"')));
    });

    it('leaves the ground to the mod where the copy doesn’t reach, when that’s switched off or there’s no room', async () => {
      await setting({ server: env.HOME_SERVER, live: true, rev: 1, cache: { looked: false, fill: 'manual' }, places: PLACES });
      const b = await page('10.0.0.2', { tiles: true, place: 'two' });
      await until(() => mod.opened().length === 1);
      expect(mod.opened()[0].demo.terrain).toBeUndefined();
      expect(b.last('tiles')).toMatchObject({ v: 0 });

      // filled in as far as 200 blocks: from there until they fly out of it
      await runInDurableObject(relay(), async (o, st) => {
        const c = { one: { rev: 1, atlas: { url: URL, meta: '/m.json', size: 256 }, radius: 200, done: true, center: { x: 1.5, y: 6, z: 3 } } };
        o.capture.all = null;
        await st.storage.put('demo_copies', c);
      });
      const a = await page('10.0.0.1', { tiles: true });
      await until(() => mod.opened().length === 3);
      expect(mod.opened()[2].demo.terrain).toBe('copied');
      a.send({ type: 'camera', dimension: 'minecraft:overworld', x: 400, y: 20, z: 0 });
      await until(() => mod.opened().length === 4);
      expect(mod.opened()[3]).toMatchObject({ v: mod.opened()[2].v, demo: { x: 4321.5 } });
      expect(mod.opened()[3].demo.terrain).toBeUndefined();
      expect(a.last('tiles').v).toBe(0);
      a.send({ type: 'camera', dimension: 'minecraft:overworld', x: 100, y: 20, z: 0 });
      await until(() => mod.opened().length === 5);
      expect(mod.opened()[4].demo.terrain).toBe('copied');

      // and with it on, but nowhere to put any more
      await setting({ server: env.HOME_SERVER, live: true, rev: 1, places: PLACES });
      await runInDurableObject(relay(), async (o, st) => {
        const all = await o.capture.copies();
        all.one.bytes = 1e12;
        o.keep.closeAll();
        await st.storage.put('demo_copies', all);
      });
      const c = await page('10.0.0.3', { tiles: true, place: 'two' });
      await until(() => c.last('tiles'));
      expect(c.last('tiles').v).toBe(0);
    });

    it('lets visitors on when the mod never says what the ground is drawn with', async () => {
      await runInDurableObject(relay(), (o) => { const start = o.keep.start.bind(o.keep); o.keep.start = (...a) => { const k = start(...a); k.begin?.(false); delete o.keep.start; return k; }; });
      const a = await page('10.0.0.1', { tiles: true, place: 'two' });
      await until(() => mod.opened().length === 2);
      expect(mod.opened()[1].demo.terrain).toBeUndefined();
      expect(a.last('tiles').v).toBe(0);
    });
  });
});

describe('filling the copy in', () => {
  const cfg = (cache) => ({ server: env.HOME_SERVER, live: true, rev: 1, places: PLACES, cache });
  const todo = () => runInDurableObject(relay(), async (o) => { const t = await o.capture.todo(); return t && { id: t.place.id, by: t.by }; });
  const done = (radius) => ({ rev: 1, radius, done: true, center: { x: 1, y: 2, z: 3 }, atlas: { url: '/a.png', meta: '/m.json', size: 256 } });

  it('is by itself or when it’s asked for, as far as it’s set to go, and stops with no room left', async () => {
    await setting(cfg({ fill: 'manual', area: 300 }));
    expect(await todo()).toBe(null);
    await runInDurableObject(relay(), (o) => o.capture.fill('two'));
    expect(await todo()).toEqual({ id: 'two', by: 'asked' });
    await runInDurableObject(relay(), (o) => o.capture.fill('two', false));
    expect(await todo()).toBe(null);

    await setting(cfg({ fill: 'auto', area: 300 }));
    expect(await todo()).toEqual({ id: 'one', by: 'auto' });
    await runInDurableObject(relay(), async (o, st) => { o.capture.all = null; await st.storage.put('demo_copies', { one: done(300), two: done(300) }); });
    expect(await todo()).toBe(null);
    await setting(cfg({ fill: 'auto', area: 400 }));
    expect(await todo()).toEqual({ id: 'one', by: 'auto' });
    expect(await runInDurableObject(relay(), (o) => o.capture.next())).toBeGreaterThan(Date.now());
    await runInDurableObject(relay(), async (o) => { (await o.capture.copies()).two.bytes = 1e12; });
    expect(await todo()).toBe(null);
  });

  it('goes as far as a location’s own distance, or as far as was asked for this once', async () => {
    await runInDurableObject(relay(), async (o, st) => { o.capture.all = null; await st.storage.delete('demo_fill'); await st.storage.put('demo_copies', { one: done(300), two: done(300) }); });
    const own = (one, two) => setting({ ...cfg({ fill: 'auto', area: 300 }), places: [{ ...PLACES[0], ...one }, { ...PLACES[1], ...two }] });
    await own({ area: 200 }, { area: 500 });
    const next = () => runInDurableObject(relay(), async (o) => { const t = await o.capture.todo(); return t && [t.place.id, t.area, t.by]; });
    expect(await next()).toEqual(['two', 500, 'auto']);
    await own({ area: 0 }, {});
    expect(await next()).toBe(null);
    const ask = (id, area) => runInDurableObject(relay(), async (o) => { const c = await o.seats.config(); await o.capture.ask(c, c.places.find((p) => p.id === id), area); });
    await ask('one', 700);
    expect(await next()).toEqual(['one', 700, 'asked']);
    await ask('one', 250); // it's there already
    expect(await next()).toBe(null);
    // asked for before there was a distance to ask for
    await own({ area: 400 }, {});
    await runInDurableObject(relay(), (o, st) => st.storage.put('demo_fill', ['one']));
    expect(await next()).toEqual(['one', 400, 'asked']);
  });

  it('can be let go of, all of it or past a distance, and filled in again from there', async () => {
    await setting(cfg({ fill: 'manual', area: 1000 }));
    const sections = (v) => runInDurableObject(copyStub(env, s.id, `one:${v}`), (o) => [...o.sql.exec('SELECT DISTINCT tx, tz FROM section')].map((r) => `${r.tx}.${r.tz}`).sort());
    const row = (cx, cz) => ({ cx, cz, sy: 0, frame: crypto.getRandomValues(new Uint8Array(60_000)), hash: null });
    const before = await copyStub(env, s.id, 'one:9').put([row(0, 0), row(17, 0), row(-18, 3), row(40, 0), row(0, -50)]);
    await runInDurableObject(relay(), async (o, st) => {
      o.capture.all = null;
      await st.storage.delete('demo_fill');
      await st.storage.put('demo_copies', { one: { ...done(900), v: 9, stop: 81, bytes: before.size, edits: { '0.0': 2, '10.0': 3 } }, two: { ...done(400), stop: 99, full: true, bytes: 1000 } });
      await o.capture.unload('one', 200);
    });
    const copies = () => runInDurableObject(relay(), async (o) => structuredClone(await o.capture.copies()));
    let { one, two } = await copies();
    expect(one).toMatchObject({ at: 9, radius: 200, done: true, edits: { '0.0': 2 } });
    expect(Object.keys(one.edits)).toEqual(['0.0']);
    expect(one.v).toBeGreaterThan(9); // tiles are cached for a year by their number
    expect(one.bytes).toBeLessThan(before.size - 100_000);
    expect(await sections(9)).toEqual(['0.0']); // columns 16 to 19 reach past 200 + 64 blocks
    expect(two).toMatchObject({ full: false, cut: true }); // there's room for it to go on

    // further again: from the ring that has what was let go of, not from the middle nor from where it had got to
    await mod.connect();
    await runInDurableObject(relay(), async (o) => { const c = await o.seats.config(); await o.capture.ask(c, c.places[0], 500); delete o.capture.begin; await o.capture.begin(); });
    mod.frames(2000, JSON.stringify({ type: 'hello', view: { cameraChunkRadius: 8 }, demo: { radius: 1000, x: 1, y: 2, z: 3 } }), JSON.stringify({ type: 'atlas', url: '/a.png', meta: '/m.json', size: 256 }));
    await runInDurableObject(relay(), (o) => { o.capture.textures = async () => {}; });
    const kept = await until(async () => { const c = (await copies()).one; return c.cut ? null : c; });
    expect(kept).toMatchObject({ radius: 200, stop: 1 });
    await runInDurableObject(relay(), async (o) => { o.capture.stop(); delete o.capture.textures; await o.capture.unload('one', 0); });
    expect((await copies()).one).toBeUndefined();
    expect(await runInDurableObject(relay(), (o) => o.capture.asked())).toEqual(new Map());
    expect(await runInDurableObject(copyStub(env, s.id, 'one:9'), (o) => [...o.ctx.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'section'")].length)).toBe(0); // the lot
  });
});
