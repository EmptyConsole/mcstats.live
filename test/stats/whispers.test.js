// Whispers to and from the website, and an admin's switches for them (src/stats/whisper.js).
import { afterAll, describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, makeServer, newKey, viewerCookie } from '../helpers.js';
import { cleanWhispers, isWhispers, whisperRules } from '../../src/stats/whisper.js';

const set = (s, whispers, cookie = s.cookie) => call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie, body: { whispers } });
const ALL = { on: true, send: true, receive: true };
const wait = async (fn) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('never happened'); };

// A server with its mod connected, Steve (a member) with the page open, and Steve's cookie.
async function scene(slug) {
  const s = await makeServer(slug);
  await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'steve@example.org', role: 'member' } });
  await call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'config.save', emails: [{ email: 'steve@example.org', ign: 'Steve' }] } });
  const steve = await accountCookie('steve@example.org');
  const mod = (await call('/api/ingest/link', { headers: { Upgrade: 'websocket', 'User-Agent': 'mcstats-chat/2.8.0 (Minecraft 1.21.1)', Authorization: `Bearer ${await newKey(s)}` } })).webSocket;
  const got = [];
  mod.accept();
  mod.addEventListener('message', (e) => { try { got.push(JSON.parse(e.data)); } catch { /* pong */ } });
  const page = (await call(`/${s.slug}/api/live`, { cookie: steve, headers: { Upgrade: 'websocket' } })).webSocket;
  page.accept();
  const names = () => got.filter((m) => m.type === 'web').at(-1)?.names;
  await wait(() => names()?.includes('Steve'));
  let n = 0;
  return {
    s, steve, names,
    kept: () => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, state) => state.storage.sql.exec('SELECT COUNT(*) AS n FROM whispers').one().n),
    read: async () => (await (await call(`/${s.slug}/api/chat/whispers`, { cookie: steve })).json()).whispers.length,
    fromGame: async () => { const id = `w${++n}`; mod.send(JSON.stringify({ type: 'whisper', id, from: 'Alex', to: 'Steve', text: 'hi' })); await wait(() => got.some((m) => m.id === id)); return got.find((m) => m.id === id); },
    // the owner, who whispers as Admin
    fromWeb: () => call(`/${s.slug}/api/chat/send`, { method: 'POST', cookie: s.cookie, body: { text: '/w Steve hi' } }),
    close: () => { mod.close(); page.close(); },
  };
}

// The sockets are closed at the end of each test; what the objects do about that is let finish before the file is.
afterAll(() => new Promise((done) => { setTimeout(done, 400); }));

describe('the setting', () => {
  it('reads and checks what’s switched off', () => {
    expect(whisperRules('')).toEqual(ALL);
    for (const v of [ALL, { on: false, send: true, receive: false }, { on: true, send: false, receive: true }]) {
      expect(isWhispers(cleanWhispers(v))).toBe(true);
      expect(whisperRules(cleanWhispers(v))).toEqual(v);
    }
    for (const v of [null, 'off', {}, { on: 1, send: true, receive: true }]) expect(cleanWhispers(v)).toBe(null);
    expect(isWhispers('everything')).toBe(false);
  });
  it('is for the server’s admins', async () => {
    const s = await makeServer('whisper-who');
    expect((await set(s, ALL, await viewerCookie(s))).status).toBe(403);
    expect((await set(s, { on: 'no' })).status).toBe(400);
    expect((await (await set(s, { ...ALL, send: false })).json()).whispers).toEqual({ ...ALL, send: false });
  });
});

describe('whispers', () => {
  it('go both ways as they come', async () => {
    const t = await scene('whisper-on');
    expect(await t.fromGame()).toMatchObject({ ok: true });
    expect((await t.fromWeb()).status).toBe(200);
    expect(await t.kept()).toBe(2);
    expect(await t.read()).toBe(2);
    t.close();
  });
  it('aren’t received on the website when that’s off, and the mod is told nobody’s there', async () => {
    const t = await scene('whisper-in');
    await set(t.s, { ...ALL, receive: false });
    await wait(() => t.names().length === 0);
    expect(await t.fromGame()).toMatchObject({ ok: false });
    expect((await t.fromWeb()).status).toBe(404); // to someone who's only on the website
    expect(await t.kept()).toBe(0);
    await set(t.s, ALL);
    await wait(() => t.names().includes('Steve'));
    t.close();
  });
  it('aren’t sent from the website when that’s off', async () => {
    const t = await scene('whisper-out');
    await set(t.s, { ...ALL, send: false });
    const r = await t.fromWeb();
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ reason: 'command' });
    expect(await t.fromGame()).toMatchObject({ ok: true });
    t.close();
  });
  it('switched off altogether, none pass, none are kept and the old ones are hidden', async () => {
    const t = await scene('whisper-off');
    await t.fromGame();
    await set(t.s, { ...ALL, on: false });
    expect(await t.read()).toBe(0);
    expect(await t.fromGame()).toMatchObject({ ok: false });
    expect((await t.fromWeb()).status).toBe(403);
    expect(await t.kept()).toBe(1);
    expect(await (await call(`/${t.s.slug}/api/chat/me`, { cookie: t.steve })).json()).toMatchObject({ whispers: { on: false, send: false, receive: false } });
    await set(t.s, ALL);
    expect(await t.read()).toBe(1);
    t.close();
  });
});
