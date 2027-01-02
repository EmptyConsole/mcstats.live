// On a network, what a player last had on each of its servers, and which one their 3D model starts on (src/stats/gear.js gearByServer,
// Admin → Network → Player pages); and the heads of players Mojang doesn't know, from the skin their server gives them (src/pages/heads.js).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { migrate } from '../../src/core/schema.js';
import { encodePng } from '../../src/discord/png.js';

const UUID = '0b8742e3-0f26-3ed7-9ff5-23215e137f4a'; // version 3: a cracked account
const HASH = '329a467ed4b79e3779a776e56e72f896bb3bad921f8aba10320a5ab1729e3093';
const gear = (key, backend, item, extra = {}) => upload(key, null, {
  path: '/api/ingest/gear', headers: backend == null ? {} : { 'X-MCS-Backend': backend },
  body: { players: [{ uuid: UUID, name: 'ProEsa', ts: Date.now(), items: [], armor: {}, mainhand: { id: item }, ...extra }] },
});
const tenant = (s, fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, state) => fn(state.storage.sql, state.storage, o));
// time played on each: { backend: seconds }
const played = (s, on) => tenant(s, (sql) => {
  const now = Math.floor(Date.now() / 1000);
  sql.exec('INSERT OR IGNORE INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', UUID, 'ProEsa', now - 90000);
  sql.exec('INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', UUID, now - 80000, now);
  for (const [b, secs] of Object.entries(on)) sql.exec('INSERT INTO stints (uuid, backend, start_ts, end_ts) VALUES (?, ?, ?, ?)', UUID, b, now - secs, now);
});
const player = async (s, cookie = s.cookie) => (await call(`/${s.slug}/api/player/${UUID}`, { cookie })).json();
const act = (s, body, cookie = s.cookie) => call(`/${s.slug}/api/admin/network`, { method: 'POST', cookie, body });

afterEach(() => vi.unstubAllGlobals());

describe('gear on a network', () => {
  it('keeps what they had on each server, and starts on the one they play on most', async () => {
    const s = await makeServer('gear-net');
    const key = await newKey(s);
    await gear(key, 'lobby', 'compass');
    await gear(key, 'lifesteal', 'netherite_sword');
    await gear(key, 'lobby', 'clock');
    await gear(key, 'practice', 'diamond_sword', { skin: { hash: HASH } });
    await played(s, { lifesteal: 36000, practice: 4000, lobby: 1000 });
    const r = await player(s);
    expect(r.gear).toMatchObject({ backend: 'practice', mainhand: { id: 'diamond_sword' } }); // the latest, as ever
    expect(Object.fromEntries(r.gears.map((g) => [g.backend, g.mainhand.id]))).toEqual({ lobby: 'clock', lifesteal: 'netherite_sword', practice: 'diamond_sword' });
    expect(r.gear_server).toBe('lifesteal');
    // their skin, though only one of the servers gave it
    expect(r.gears.every((g) => g.skin?.hash === HASH)).toBe(true);
  });

  it('keeps how much health they can have on each server, and nothing that isn’t one', async () => {
    const s = await makeServer('gear-hearts');
    const key = await newKey(s);
    await gear(key, 'lobby', 'compass', { max_health: 20 });
    await gear(key, 'lifesteal', 'stick', { max_health: 27.96 });
    await gear(key, 'practice', 'stick', { max_health: 'lots' });
    await gear(key, 'creative', 'stick', { max_health: -4 });
    await played(s, { lifesteal: 36000 });
    expect(Object.fromEntries((await player(s)).gears.map((g) => [g.backend, g.max_health]))).toEqual({ lobby: 20, lifesteal: 28, practice: undefined, creative: undefined });
  });

  it('starts on the server an admin picked, where the player has gear from it', async () => {
    const s = await makeServer('gear-pick');
    const key = await newKey(s);
    await gear(key, 'lobby', 'compass');
    await gear(key, 'practice', 'diamond_sword');
    await call(`/${s.slug}/api/admin/network`, { method: 'POST', cookie: s.cookie, body: { action: 'add', id: 'lifesteal' } });
    await played(s, { lobby: 5000, practice: 100 });
    expect((await player(s)).gear_server).toBe('lobby');
    const n = await (await act(s, { action: 'gear_server', server: 'practice' })).json();
    expect(n.gear_server).toBe('practice');
    expect(n.colors.length).toBe(16);
    expect((await player(s)).gear_server).toBe('practice');
    // no gear from this one: the one they've played on most
    await act(s, { action: 'gear_server', server: 'lifesteal' });
    expect((await player(s)).gear_server).toBe('lobby');
    expect((await (await act(s, { action: 'gear_server', server: null })).json()).gear_server).toBeNull();
    // and only its admins, and one of its servers
    expect((await act(s, { action: 'gear_server', server: 'nowhere' })).status).toBe(404);
    expect((await act(s, { action: 'gear_server', server: 'lobby' }, await accountCookie('stranger@example.org'))).status).toBe(401);
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'member@example.org', role: 'member' } });
    expect((await act(s, { action: 'gear_server', server: 'lobby' }, await accountCookie('member@example.org'))).status).toBe(403);
    // a hidden server's isn't offered
    await act(s, { action: 'hide', id: 'lifesteal', hidden: true });
    await act(s, { action: 'add', id: 'creative' });
    await act(s, { action: 'hide', id: 'lobby', hidden: true });
    expect((await player(s)).gears.map((g) => g.backend)).toEqual(['practice']);
  });

  it('a color picked for one server leaves the others theirs, and a new one gets one that isn’t in use', async () => {
    const s = await makeServer('net-colors');
    for (const id of ['lobby', 'survival', 'creative']) await act(s, { action: 'add', id });
    const colors = (n) => Object.fromEntries(n.backends.map((b) => [b.id, b.color]));
    const before = colors(await (await call(`/${s.slug}/api/admin/network`, { cookie: s.cookie })).json());
    const after = colors(await (await act(s, { action: 'color', id: 'lobby', color: '#123abc' })).json());
    expect(after).toEqual({ ...before, lobby: '#123abc' });
    const { creative, ...rest } = after;
    expect(colors(await (await act(s, { action: 'forget', id: 'creative' })).json())).toEqual(rest);
    const all = Object.values(colors(await (await act(s, { action: 'add', id: 'skyblock' })).json()));
    expect(new Set(all).size).toBe(all.length);
    expect(creative).toBeTruthy();
  });

  it('says nothing of it on a single server', async () => {
    const s = await makeServer('gear-single');
    const key = await newKey(s);
    await gear(key, null, 'stick');
    await played(s, {});
    const r = await player(s);
    expect(r.gear.mainhand.id).toBe('stick');
    expect(r.gears).toBeUndefined();
    await tenant(s, (sql) => expect(sql.exec('SELECT COUNT(*) AS n FROM gear_backends').one().n).toBe(0));
  });

  it('starts from what was known, and one network on its main server', async () => {
    const s = await makeServer('gear-old');
    const key = await newKey(s);
    await gear(key, 'lifesteal', 'stick', { skin: { hash: HASH } });
    await gear(key, 'lobby', 'compass', { skin: { hash: HASH } });
    await tenant(s, (sql, storage) => {
      const again = (slug) => {
        sql.exec('DELETE FROM gear_backends');
        sql.exec('DELETE FROM skins');
        sql.exec("UPDATE settings SET value = ? WHERE key = 'SLUG'", slug);
        sql.exec("UPDATE _meta SET value = '38' WHERE key = 'schema_version'");
        migrate(storage);
        return sql.exec("SELECT value FROM settings WHERE key = 'GEAR_SERVER'").toArray().map((r) => r.value);
      };
      expect(again('gear-old')).toEqual([]);
      expect(sql.exec('SELECT name, backend FROM gear_backends').toArray()).toEqual([{ name: 'ProEsa', backend: 'lobby' }]);
      expect(sql.exec('SELECT name, hash FROM skins').toArray()).toEqual([{ name: 'ProEsa', hash: HASH }]);
      expect(again('pcsmp')).toEqual(['=lifesteal']);
    });
  });
});

describe('heads from a server’s own skins', () => {
  it('lists the players who have one, to whoever may see the server', async () => {
    const s = await makeServer('heads-own');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    await gear(key, null, 'stick', { skin: { hash: HASH } });
    const skins = async (cookie = viewer) => (await (await call(`/${s.slug}/api/skins`, { cookie })).json()).skins;
    const fresh = () => tenant(s, (sql) => sql.exec('DELETE FROM cache').toArray());
    expect(await skins()).toEqual([]); // never seen on the server: nobody's told of them
    await played(s, {});
    await fresh();
    expect(await skins()).toEqual([['ProEsa', HASH]]);
    expect((await call(`/${s.slug}/api/skins`)).status).toBe(401);
    expect(await (await call(`/${s.slug}`, { cookie: viewer })).text()).toContain('"skins":true');
    // hidden, then shown without a skin any more
    await tenant(s, (sql) => sql.exec("INSERT INTO hidden_players (name) VALUES ('ProEsa')").toArray());
    await fresh();
    expect(await skins()).toEqual([]);
    await tenant(s, (sql) => sql.exec('DELETE FROM hidden_players').toArray());
    await gear(key, null, 'stick');
    await fresh();
    expect(await skins()).toEqual([]);
  });

  it('leaves Mojang’s own players to their names', async () => {
    const s = await makeServer('heads-premium');
    const key = await newKey(s);
    await gear(key, null, 'stick', { uuid: '00000000-0000-4000-8000-0000000000b1', skin: { hash: HASH } });
    await tenant(s, (sql) => expect(sql.exec('SELECT COUNT(*) AS n FROM skins').one().n).toBe(0));
    expect(await (await call(`/${s.slug}`, { cookie: s.cookie })).text()).toContain('"skins":false');
  });

  it('cuts the head from the skin', async () => {
    const px = new Uint8Array(64 * 64 * 4);
    for (let y = 8; y < 16; y++) for (let x = 8; x < 16; x++) px.set([200, 100, 50, 255], (y * 64 + x) * 4);
    const skin = await encodePng(64, 64, px);
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', async (input, init) => {
      const url = String(input?.url ?? input);
      if (url === `https://textures.minecraft.net/texture/${HASH}`) return new Response(skin, { headers: { 'Content-Type': 'image/png' } });
      if (url.startsWith('https://textures.minecraft.net/')) return new Response('', { status: 404 });
      return inner(input, init);
    });
    const res = await call(`/api/head/${HASH}.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Cache-Control')).toContain('immutable');
    expect([...new Uint8Array(await res.arrayBuffer()).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect((await call(`/api/head/${'ab'.repeat(32)}.png`)).status).toBe(404);
    expect((await call('/api/head/nope.png')).status).toBe(404);
  });
});
