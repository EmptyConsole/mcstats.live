// Whispers to and from the website, and an admin's switches for them (src/stats/whisper.js).
import { afterAll, describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, makeServer, newKey, viewerCookie } from '../helpers.js';
import { cleanWhispers, isWhispers, whisperRules } from '../../src/stats/whisper.js';

const set = (s, whispers, cookie = s.cookie) => call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie, body: { whispers } });
const inside = (s, fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, state) => fn(state.storage.sql));
const ALL = { on: true, send: true, receive: true, admins: false };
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
    mod, got,
    list: async (cookie, q = '') => (await (await call(`/${s.slug}/api/chat/whispers${q}`, { cookie })).json()).whispers.map((w) => w.text),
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
    for (const v of [ALL, { ...ALL, on: false, receive: false }, { ...ALL, send: false }, { ...ALL, admins: true }]) {
      expect(isWhispers(cleanWhispers(v))).toBe(true);
      expect(whisperRules(cleanWhispers(v))).toEqual(v);
    }
    expect(cleanWhispers({ on: true, send: true, receive: true })).toBe(''); // (a page from before admins could see them)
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
    expect(await (await call(`/${t.s.slug}/api/chat/me`, { cookie: t.steve })).json()).toMatchObject({ whispers: { on: false, send: false, receive: false, admins: false, all: false } });
    await set(t.s, ALL);
    expect(await t.read()).toBe(1);
    t.close();
  });
});

describe('admins seeing every whisper', () => {
  const between = (t, text, extra = {}) => t.mod.send(JSON.stringify({ type: 'players_whisper', from: 'Alex', to: 'Bert', text, ts: Date.now(), ...extra }));
  const settle = () => new Promise((r) => { setTimeout(r, 150); });

  it('is off to start with: the mod is told not to send them, and none is kept or shown', async () => {
    const t = await scene('whisper-spy-off');
    await wait(() => t.got.some((m) => m.type === 'whispers'));
    expect(t.got.find((m) => m.type === 'whispers')).toEqual({ type: 'whispers', log: false });
    between(t, 'secret');
    await t.fromGame();
    await settle();
    expect(await t.kept()).toBe(1);
    expect(await t.list(t.s.cookie)).toEqual([]);
    t.close();
  });

  it('switched on, admins get everyone’s from then on, and nobody else does', async () => {
    const t = await scene('whisper-spy-on');
    await t.fromGame(); // before it: stays between the two of them
    const page = (await call(`/${t.s.slug}/api/live`, { cookie: t.s.cookie, headers: { Upgrade: 'websocket' } })).webSocket;
    const heard = [];
    page.accept();
    page.addEventListener('message', (e) => { try { heard.push(JSON.parse(e.data)); } catch { /* pong */ } });
    const member = (await call(`/${t.s.slug}/api/live`, { cookie: t.steve, headers: { Upgrade: 'websocket' } })).webSocket;
    const memberHeard = [];
    member.accept();
    member.addEventListener('message', (e) => { try { memberHeard.push(JSON.parse(e.data)); } catch { /* pong */ } });

    expect((await (await set(t.s, { ...ALL, admins: true })).json()).whispers.admins).toBe(true);
    await wait(() => t.got.some((m) => m.type === 'whispers' && m.log === true));
    between(t, 'over §chere');
    await wait(async () => (await t.kept()) === 2);
    await t.fromGame();
    await wait(async () => (await t.list(t.s.cookie)).length === 2);
    expect(await t.list(t.s.cookie)).toEqual(['over here', 'hi']);
    // the member sees only their own, is never told of the other, and is told admins can see theirs
    expect(await t.list(t.steve)).toEqual(['hi', 'hi']);
    await wait(() => heard.some((m) => m.type === 'whispers'));
    await settle();
    expect(memberHeard.some((m) => m.type === 'whispers' || m.whisper?.text === 'over here')).toBe(false);
    expect((await (await call(`/${t.s.slug}/api/chat/me`, { cookie: t.steve })).json()).whispers).toMatchObject({ admins: true, all: false });
    expect((await (await call(`/${t.s.slug}/api/chat/me`, { cookie: t.s.cookie })).json()).whispers).toMatchObject({ admins: true, all: true });
    // someone who only looks, and a mod, get none
    expect(await t.list(await viewerCookie(t.s))).toEqual([]);
    await call(`/${t.s.slug}/api/admin/roles`, { method: 'POST', cookie: t.s.cookie, body: { email: 'mod@example.org', role: 'mod' } });
    expect(await t.list(await accountCookie('mod@example.org'))).toEqual([]);
    // nor, once the server is public, someone who isn't signed in or isn't a member
    expect((await call(`/${t.s.slug}/api/admin/server`, { method: 'POST', cookie: t.s.cookie, body: { public: true } })).status).toBe(200);
    for (const cookie of [undefined, await accountCookie('stranger@example.org')]) {
      expect((await call(`/${t.s.slug}/api/chat`, { cookie })).status).toBe(200);
      expect(await t.list(cookie)).toEqual([]);
      expect((await (await call(`/${t.s.slug}/api/chat/me`, { cookie })).json()).whispers).toMatchObject({ all: false });
    }
    // a stretch of the log
    expect(await t.list(t.s.cookie, `?from=${Date.now() + 1000}&to=${Date.now() + 2000}`)).toEqual([]);

    // off again: hidden from admins, and no longer kept
    await set(t.s, ALL);
    expect(await t.list(t.s.cookie)).toEqual([]);
    between(t, 'after');
    await settle();
    expect(await t.kept()).toBe(3);
    page.close(); member.close();
    t.close();
  });

  it('keeps when a held one was sent, but not a time that can’t be', async () => {
    const t = await scene('whisper-spy-held');
    await set(t.s, { ...ALL, admins: true });
    await wait(() => t.got.some((m) => m.type === 'whispers' && m.log === true));
    const now = Date.now();
    between(t, 'held', { ts: now - 60_000 });
    between(t, 'future', { ts: now + 3600_000 });
    between(t, 'nobody', { from: 'not a name!' });
    await wait(async () => (await t.kept()) === 2);
    const { whispers } = await (await call(`/${t.s.slug}/api/chat/whispers`, { cookie: t.s.cookie })).json();
    expect(whispers.map((w) => w.text)).toEqual(['held', 'future']);
    expect(whispers[0].ts).toBe(now - 60_000);
    expect(whispers[1].ts).toBeLessThan(now + 60_000);
    t.close();
  });
});

describe('searching whispers', () => {
  it('finds only the ones this person can read', async () => {
    const t = await scene('whisper-search');
    const found = async (cookie, q = '') => (await (await call(`/${t.s.slug}/api/chat/search?kind=whisper${q}`, { cookie })).json()).results?.map((w) => w.text);
    await inside(t.s, (sql) => {
      const add = (ts, a, b, text, via, admins) => sql.exec('INSERT INTO whispers (ts_ms, sender, target, text, via, admins) VALUES (?, ?, ?, ?, ?, ?)', ts, a, b, text, via, admins);
      const now = Date.now();
      add(now - 5000, 'Steve', 'Alex', 'my base is north', 'web', 0);
      add(now - 4000, 'Alex', 'Steve', 'on my way', 'game', 0);
      add(now - 3000, 'Alex', 'Bert', 'a secret', 'web', 0);
      add(now - 2000, 'Alex', 'Bert', 'seen by admins', 'players', 1);
      add(now - 1000, 'Alex', 'Steve', 'in game only', 'players', 1);
    });
    expect(await found(t.steve)).toEqual(['on my way', 'my base is north']);
    expect(await found(t.steve, '&q=north')).toEqual(['my base is north']);
    expect(await found(t.steve, '&q=alex&in=text')).toEqual([]);
    expect(await found(t.steve, '&q=alex&in=name')).toHaveLength(2);
    expect(await found(t.steve, '&q=secret')).toEqual([]);
    // the owner sees everyone's only once that's on, and then only the ones from while it was
    expect(await found(t.s.cookie)).toEqual([]);
    await set(t.s, { ...ALL, admins: true });
    expect(await found(t.s.cookie)).toEqual(['in game only', 'seen by admins']);
    expect(await found(t.steve)).toEqual(['on my way', 'my base is north']);
    // someone with only the server's password, a stranger, and whispers switched off
    expect(await found(await viewerCookie(t.s))).toEqual([]);
    expect((await call(`/${t.s.slug}/api/chat/search?kind=whisper`, { cookie: await accountCookie('stranger@example.org') })).status).toBe(401);
    // a page at a time, and from one player
    const first = await (await call(`/${t.s.slug}/api/chat/search?kind=whisper&limit=1`, { cookie: t.steve })).json();
    expect(first).toMatchObject({ more: true, results: [{ kind: 'whisper', sender: 'Alex', target: 'Steve' }] });
    expect(await found(t.steve, `&before=${first.results[0].ts}:${first.results[0].id}`)).toEqual(['my base is north']);
    await inside(t.s, (sql) => sql.exec("INSERT INTO players (uuid, name, first_seen) VALUES ('00000000-0000-4000-8000-0000000000a1', 'Alex', 1)"));
    expect(await found(t.steve, '&from=00000000-0000-4000-8000-0000000000a1')).toEqual(['on my way']);
    expect((await call(`/${t.s.slug}/api/chat/search?kind=whisper&from=x`, { cookie: t.steve })).status).toBe(400);
    await set(t.s, { ...ALL, on: false });
    expect(await found(t.steve)).toEqual([]);
    t.close();
  });
});
