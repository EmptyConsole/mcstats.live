// The skins players wear in Eaglercraft (src/stats/eaglerskins.js): named in the gear report, uploaded when asked for, and shown.
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { encodePng } from '../../src/discord/png.js';
import { decodePng } from '../../src/discord/head.js';

const UUID = '0b8742e3-0f26-3ed7-9ff5-23215e137f4a';
const send = (key, path, body, backend) => upload(key, null, { path, headers: backend == null ? {} : { 'X-MCS-Backend': backend }, body });
const gear = async (key, skin, extra = {}, backend) => (await send(key, '/api/ingest/gear', { players: [{ uuid: UUID, name: 'ProEsa', ts: Date.now(), items: [], armor: {}, skin, ...extra }] }, backend)).json();
const sql = (s, fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, state) => fn(state.storage.sql));
// a skin all in one color, as { sha, data }
async function picture(rgb, side = 64) {
  const px = new Uint8Array(side * side * 4);
  for (let i = 0; i < side * side; i++) px.set([...rgb, 255], i * 4);
  const png = await encodePng(side, side, px);
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-1', png))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { sha, data: btoa(String.fromCharCode(...png)) };
}
const put = async (key, p, as = p.sha) => (await send(key, '/api/ingest/pack', { assets: [{ key: as, type: 'png', data: p.data }] })).json();

describe('skins worn in Eaglercraft', () => {
  it('are asked for once, kept, and shown to whoever may see the server', async () => {
    const s = await makeServer('eagler-own');
    const key = await newKey(s);
    const red = await picture([200, 30, 30]);
    expect((await gear(key, { own: red.sha, slim: true })).need).toEqual([red.sha]);
    expect(await put(key, red)).toEqual({ stored: 1, refused: 0 });
    expect((await gear(key, { own: red.sha, slim: true })).need).toBeUndefined();
    await sql(s, (q) => {
      expect(q.exec('SELECT COUNT(*) AS n FROM pack_assets').one().n).toBe(0);
      q.exec("INSERT INTO players (uuid, name, first_seen) VALUES (?, 'ProEsa', 1700000000)", UUID);
    });
    const cookie = await viewerCookie(s);
    expect((await (await call(`/${s.slug}/api/player/${UUID}`, { cookie })).json()).gear.skin).toEqual({ own: red.sha, slim: true });
    expect((await (await call(`/${s.slug}/api/skins`, { cookie })).json()).skins).toEqual([['ProEsa', red.sha]]);
    for (const path of [`/${s.slug}/api/worn/${red.sha}.png`, `/${s.slug}/api/worn/head/${red.sha}.png`]) {
      const res = await call(path, { cookie });
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('image/png');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect([...(await decodePng(new Uint8Array(await res.arrayBuffer()))).pixel(10, 10)]).toEqual([200, 30, 30, 255]);
      expect((await call(path)).status).toBe(401);
      expect((await call(path, { cookie: await accountCookie('stranger@example.org') })).status).toBe(401);
    }
    // not another server's
    const other = await makeServer('eagler-other');
    expect((await call(`/${other.slug}/api/worn/${red.sha}.png`, { cookie: other.cookie })).status).toBe(404);
    expect((await call(`/${other.slug}/api/worn/head/${red.sha}.png`, { cookie: other.cookie })).status).toBe(404);
  });

  it('let go of the last picture with the next, and only take a skin somebody wears', async () => {
    const s = await makeServer('eagler-next');
    const key = await newKey(s);
    const [red, blue, big] = await Promise.all([picture([200, 30, 30]), picture([30, 30, 200]), picture([1, 2, 3], 128)]);
    await gear(key, { own: red.sha });
    await put(key, red);
    await gear(key, { own: blue.sha });
    await put(key, blue);
    await sql(s, (q) => expect(q.exec('SELECT sha FROM skin_images').toArray()).toEqual([{ sha: blue.sha }]));
    // under another's name, or not a skin's size
    await gear(key, { own: red.sha });
    expect(await put(key, blue, red.sha)).toEqual({ stored: 0, refused: 1 });
    await gear(key, { own: big.sha });
    expect(await put(key, big)).toEqual({ stored: 0, refused: 1 });
    // one nobody wears is the resource pack's
    expect(await put(key, red)).toEqual({ stored: 1, refused: 0 });
    await sql(s, (q) => expect(q.exec('SELECT key FROM pack_assets').toArray()).toEqual([{ key: red.sha }]));
  });

  it('can be a built-in one, and nothing else gets through', async () => {
    const s = await makeServer('eagler-preset');
    const key = await newKey(s);
    const kept = () => sql(s, (q) => [JSON.parse(q.exec('SELECT data FROM gear').one().data).skin ?? null, q.exec('SELECT hash FROM skins').toArray().map((r) => r.hash)]);
    expect((await gear(key, { preset: 7 })).need).toBeUndefined();
    expect(await kept()).toEqual([{ preset: 7 }, ['preset-7']]);
    for (const bad of [{ preset: 29 }, { preset: -1 }, { preset: '3' }, { own: '../x' }, { own: 'ab' }]) {
      await gear(key, bad);
      expect(await kept()).toEqual([null, []]);
    }
    for (const path of ['worn/nope.png', 'worn/head/nope.png', 'worn/head/preset-123.png']) expect((await call(`/${s.slug}/api/${path}`, { cookie: s.cookie })).status).toBe(404);
  });

  it('are the latest on every server of a network', async () => {
    const s = await makeServer('eagler-net');
    const key = await newKey(s);
    const red = await picture([200, 30, 30]);
    await gear(key, { preset: 0 }, {}, 'lobby');
    await gear(key, { preset: 0 }, {}, 'survival');
    await gear(key, { own: red.sha }, { ts: Date.now() + 2000 }, 'lobby');
    await sql(s, (q) => q.exec("INSERT INTO players (uuid, name, first_seen) VALUES (?, 'ProEsa', 1700000000)", UUID).toArray());
    const r = await (await call(`/${s.slug}/api/player/${UUID}`, { cookie: s.cookie })).json();
    expect(r.gears.map((g) => [g.backend, g.skin])).toEqual([['lobby', { own: red.sha }], ['survival', { own: red.sha }]]);
  });
});
