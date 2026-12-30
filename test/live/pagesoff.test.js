// The pages that can be off for everyone, admins too (src/core/tenant.js pagesOff): switched off on the website (POST /api/admin/server
// { pages }), or Liveview in the mod's config (liveview=false). record_chat=false is in recordchat.test.js.
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { accountCookie, call, makeServer, newKey, ORIGIN, viewerCookie } from '../helpers.js';

const page = async (s, cookie) => JSON.parse((await (await call(`/${s.slug}`, { cookie })).text()).match(/window\.MCS=(\{.*?\});<\/script>/s)[1]);
const pages = (s, cookie, body) => call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie, body: { pages: body } });
const get = async (s, path, cookie = s.cookie) => (await call(`/${s.slug}${path}`, { cookie })).json();
const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const until = async (fn) => {
  for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error('it never happened');
};
const modOff = (s) => runInDurableObject(tenant(s), (t) => t.liveviewModOff());
// as if the mod had said so a while ago
const longAgo = (s, backends) => runInDurableObject(tenant(s), (t) => {
  t.put('LIVEVIEW_MOD_OFF', JSON.stringify(Object.fromEntries(backends.map((b) => [b, 1000]))));
  t.load();
});
const upload = async (key, headers = {}) => expect((await SELF.fetch(`${ORIGIN}/api/ingest/online`, {
  method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ players: [] }),
})).status).toBe(200);

describe('pages switched off on the website', () => {
  it('are off for guests, members and admins, until they are switched on again', async () => {
    const s = await makeServer('off-all'), guest = await viewerCookie(s);
    expect((await page(s, s.cookie)).pages_off).toEqual({});
    const r = await pages(s, s.cookie, { chat_log: false, combat: false, liveview: false });
    expect(r.status).toBe(200);
    const off = { chat_log: ['site'], combat: ['site'], liveview: ['site'] };
    expect((await r.json()).pages_off).toEqual(off);
    for (const c of [guest, s.cookie]) expect((await page(s, c)).pages_off).toEqual(off);
    await pages(s, s.cookie, { combat: true });
    expect((await page(s, guest)).pages_off).toEqual({ chat_log: ['site'], liveview: ['site'] });
    await pages(s, s.cookie, { chat_log: true, liveview: true });
    expect((await page(s, guest)).pages_off).toEqual({});
  });

  it('only by its admins, and only those three', async () => {
    const s = await makeServer('off-who');
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'alex@example.org', role: 'member' } });
    expect((await pages(s, await accountCookie('alex@example.org'), { combat: false })).status).toBe(403);
    expect((await pages(s, await viewerCookie(s), { combat: false })).status).toBe(403);
    expect((await pages(s, await accountCookie('nobody@example.org'), { combat: false })).status).toBe(401);
    for (const bad of [{}, { activity: false }, { toString: false }, { combat: 0 }, [false], 'combat']) expect((await pages(s, s.cookie, bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await page(s, s.cookie)).pages_off).toEqual({});
  });

  it('the Chat log: nothing players said is given out, and it all comes back', async () => {
    const s = await makeServer('off-chat'), key = await newKey(s), uuid = '11111111-2222-3333-4444-555555555555';
    const ts = Date.now() - 5000;
    const sent = await SELF.fetch(`${ORIGIN}/api/ingest/chat`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [
        { id: 'said-0001', ts, kind: 'chat', uuid, name: 'Steve', text: 'a secret base' },
        { id: 'died-0001', ts: ts + 1, kind: 'death', uuid, name: 'Steve', text: 'Steve fell from a high place' },
      ] }),
    });
    expect(await sent.json()).toMatchObject({ accepted: 2 });
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { whispers: { on: true, send: true, receive: true, admins: true } } });
    const seen = async () => ({
      log: (await get(s, '/api/chat')).messages.map((m) => m.kind),
      live: (await get(s, '/api/chat?since_id=0')).messages.map((m) => m.kind),
      unread: (await get(s, '/api/chat?since_id=0&unread_since=0')).unread,
      found: (await get(s, '/api/chat/search?q=Steve')).results.length,
      player: (await get(s, `/api/chat/player?uuid=${uuid}&events=1`)).events.map((e) => e[2]),
      whispers: (await get(s, '/api/chat/me')).whispers.on,
    });
    const on = { log: ['chat', 'death'], live: ['chat', 'death'], unread: 2, found: 2, player: ['chat', 'death'], whispers: true };
    expect(await seen()).toEqual(on);
    await pages(s, s.cookie, { chat_log: false });
    expect(await seen()).toEqual({ log: ['death'], live: ['death'], unread: 1, found: 1, player: ['death'], whispers: false });
    await pages(s, s.cookie, { chat_log: true });
    expect(await seen()).toEqual(on);
  });

  it('Liveview: its API refuses admins, and visitors have no worlds', async () => {
    const s = await makeServer('off-live');
    const act = (body) => call(`/${s.slug}/api/admin/liveview`, { method: 'POST', cookie: s.cookie, body });
    await act({ action: 'save', place: { name: 'Spawn', x: 0, y: 64, z: 0, public: true } });
    await act({ action: 'visitors', on: true });
    expect((await page(s, s.cookie)).live_visitors).toEqual(['']);
    expect((await call(`/${s.slug}/api/liveview`, { cookie: s.cookie })).status).toBe(200);
    await pages(s, s.cookie, { liveview: false });
    expect((await page(s, s.cookie)).live_visitors).toEqual([]);
    const no = await call(`/${s.slug}/api/liveview`, { cookie: s.cookie });
    expect(no.status).toBe(403);
    expect(await no.json()).toMatchObject({ reason: 'off' });
    expect(await get(s, '/api/visit')).toMatchObject({ live: false, places: [], backends: [] });
    // its settings stay, to switch it on again
    expect((await call(`/${s.slug}/api/admin/liveview`, { cookie: s.cookie })).status).toBe(200);
    await pages(s, s.cookie, { liveview: true });
    expect((await page(s, s.cookie)).live_visitors).toEqual(['']);
  });
});

describe('Liveview off in the mod’s config', () => {
  it('is remembered when the mod says so, but not while it is only starting', async () => {
    const s = await makeServer('off-mod'), key = await newKey(s);
    await upload(key);
    const { status, webSocket: sock } = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': 'mcstats-chat/2.36.0 (Minecraft 26.2)', 'X-MCS-Web-Chat': 'on' } });
    expect(status).toBe(101);
    sock.accept();
    const say = (enabled) => sock.send(JSON.stringify({ type: 'liveview', enabled, control: false, roles: true, viewer_key: null, control_key: null, access: {} }));
    say(false);
    await until(async () => '' in (await modOff(s)));
    expect((await page(s, s.cookie)).pages_off).toEqual({}); // it may be starting
    await longAgo(s, ['']);
    expect((await page(s, s.cookie)).pages_off).toEqual({ liveview: ['mod'] });
    say(true);
    await until(async () => !('' in (await modOff(s))));
    expect((await page(s, s.cookie)).pages_off).toEqual({});
    sock.close();
  });

  it('is worked out for a mod that never connects, with web chat off too', async () => {
    const s = await makeServer('off-both'), key = await newKey(s);
    await upload(key, { 'X-MCS-Web-Chat': 'on', 'User-Agent': 'mcstats-chat/2.36.0 (Minecraft 26.2)' });
    await upload(key, { 'X-MCS-Web-Chat': 'off', 'User-Agent': 'mcstats-chat/2.7.0 (Minecraft 26.2)' }); // this one never connects without web chat
    expect(await modOff(s)).toEqual({});
    await upload(key, { 'X-MCS-Web-Chat': 'off', 'User-Agent': 'mcstats-chat/2.36.0 (Minecraft 26.2)' });
    await until(async () => '' in (await modOff(s)));
  });

  it('on a network, only when every server has it off', async () => {
    const s = await makeServer('off-net'), key = await newKey(s);
    for (const b of ['lobby', 'survival']) await upload(key, { 'X-MCS-Backend': b });
    await longAgo(s, ['lobby']);
    expect((await page(s, s.cookie)).pages_off).toEqual({});
    await longAgo(s, ['lobby', 'survival']);
    expect((await page(s, s.cookie)).pages_off).toEqual({ liveview: ['mod'] });
  });
});
