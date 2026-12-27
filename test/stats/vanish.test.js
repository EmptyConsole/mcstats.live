// Vanished players (mod 2.33.0: /vanish in Essentials). The mod still sends them, marked, and nothing that counts or names
// who's on has them: not the checks, sessions, status, Discord's list or a page that isn't an admin's. This server's admins
// see them on the live list.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, idCookie, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { mergeOnline, poll } from '../../src/stats/poll.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const ALEX = '00000000-0000-4000-8000-0000000000b1';
const STEVE = '00000000-0000-4000-8000-0000000000b2';
const alex = { uuid: ALEX, name: 'Alex' }, steve = { uuid: STEVE, name: 'Steve' };
const hid = (p) => ({ ...p, vanished: true });
const send = async (key, players, extra = {}) => {
  const res = await upload(key, null, { path: '/api/ingest/online', body: { players, ...extra } });
  expect(res.status, await res.clone().text()).toBe(200);
};
const rows = (server, q, ...args) => runInDurableObject(tenant(server), (_o, s) => s.storage.sql.exec(q, ...args).toArray());
const minute = (server, ts, players) => runInDurableObject(tenant(server), async (obj, state) => {
  state.storage.sql.exec(
    `INSERT INTO backend_online (backend, ts, players, stopping, afk_after) VALUES ('', ?1, ?2, 0, 300)
     ON CONFLICT(backend) DO UPDATE SET ts = excluded.ts, players = excluded.players`, ts, JSON.stringify(players));
  await poll(obj.serverEnv(), ts);
});
const T0 = Math.floor(Date.now() / 3600_000) * 3600 - 7200;

// An open page: every message it's sent about who's on, and the latest.
async function watch(server, cookie) {
  const res = await call(`/${server.slug}/api/live`, { headers: { Upgrade: 'websocket', Cookie: cookie } });
  expect(res.status).toBe(101);
  const got = [];
  res.webSocket.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.type === 'presence') got.push(m); });
  res.webSocket.accept();
  const until = async (ok) => {
    for (let i = 0; i < 100 && !(got.length && ok(got.at(-1))); i++) await new Promise((r) => setTimeout(r, 10));
    expect(ok(got.at(-1)), JSON.stringify(got.at(-1))).toBe(true);
    return got.at(-1);
  };
  return { got, until, close: () => res.webSocket.close() };
}
const names = (list) => (list || []).map((p) => p.name).join();

describe('what’s recorded', () => {
  it('has no vanished player in the checks, sessions, stints or players', async () => {
    const s = await makeServer('vanish-poll');
    await minute(s, T0, [alex, hid(steve)]);
    await minute(s, T0 + 60, [hid(alex), hid(steve)]);
    expect(await rows(s, 'SELECT ts, up, online, listed FROM snapshots ORDER BY ts')).toEqual([
      { ts: T0, up: 1, online: 1, listed: 1 }, { ts: T0 + 60, up: 1, online: 0, listed: 0 },
    ]);
    expect(await rows(s, 'SELECT uuid, start_ts, end_ts FROM sessions')).toEqual([{ uuid: ALEX, start_ts: T0, end_ts: T0 }]);
    expect(await rows(s, 'SELECT uuid FROM stints')).toEqual([{ uuid: ALEX }]);
    expect(await rows(s, 'SELECT name FROM players')).toEqual([{ name: 'Alex' }]);
  });

  it('starts a new session after vanishing, where a missed check carries the old one on', async () => {
    const s = await makeServer('vanish-back');
    await minute(s, T0, [alex, steve]);
    await minute(s, T0 + 60, [hid(alex)]); // Alex vanishes; Steve just isn't seen
    await minute(s, T0 + 120, [{ ...alex, afk: T0 + 30 }, steve]);
    const of = (t, u) => rows(s, `SELECT start_ts, end_ts FROM ${t} WHERE uuid = ? ORDER BY start_ts`, u);
    for (const t of ['sessions', 'stints']) {
      expect(await of(t, ALEX), t).toEqual([{ start_ts: T0, end_ts: T0 }, { start_ts: T0 + 120, end_ts: T0 + 120 }]);
      expect(await of(t, STEVE), t).toEqual([{ start_ts: T0, end_ts: T0 + 120 }]);
    }
    // nor is the time vanished counted as AFK
    expect(await of('afk', ALEX)).toEqual([{ start_ts: T0 + 120, end_ts: T0 + 120 }]);
    // and the next check carries the new session on
    await minute(s, T0 + 180, [alex, steve]);
    expect((await of('sessions', ALEX)).at(-1)).toEqual({ start_ts: T0 + 120, end_ts: T0 + 180 });
    await minute(s, T0 + 600, [alex]);
    expect(await rows(s, 'SELECT * FROM vanished')).toEqual([]);
  });

  it('leaves them out even when the server ping names them', () => {
    const ping = { online: true, players: { online: 2, max: 20, list: [{ uuid: ALEX, name_clean: 'Alex' }, { uuid: STEVE, name_clean: 'Steve' }] } };
    const m = mergeOnline(ping, { players: [alex], vanished: [steve], stopping: false });
    expect([[...m.seen.values()], m.online]).toEqual([['Alex'], 1]);
  });

  it('doesn’t count blocks and mobs from the time they were vanished', async () => {
    const s = await makeServer('vanish-blocks');
    const key = await newKey(s);
    const stats = (mined, more) => send(key, [alex], { stats: [{ uuid: ALEX, mined, placed: 0, mob_kills: 0, ...more }] });
    await stats(100);
    await stats(110);
    await stats(500, { vanished: true });
    await stats(503);
    expect((await rows(s, 'SELECT SUM(mined) AS n FROM stat_hours'))[0].n).toBe(13);
    expect((await rows(s, 'SELECT mined FROM player_stats'))[0].mined).toBe(503);
  });
});

describe('who sees them', () => {
  it('only this server’s admins, on the live list', async () => {
    const s = await makeServer('vanish-live');
    const key = await newKey(s);
    await call(`/${s.slug}/api/admin/members`, { method: 'POST', cookie: s.cookie, body: { email: 'mem@example.org', role: 'member' } });
    const owner = await watch(s, s.cookie), viewer = await watch(s, await viewerCookie(s));
    const stranger = await watch(s, `${await viewerCookie(s)}; ${await idCookie(s, 'someone@example.org')}`);
    await send(key, [alex, steve]);
    for (const p of [owner, viewer, stranger]) await p.until((m) => names(m.players) === 'Alex,Steve');
    const sent = viewer.got.length;

    await send(key, [alex, hid(steve)]);
    const seen = await owner.until((m) => names(m.players) === 'Alex' && names(m.vanished) === 'Steve');
    expect(seen.changed).toBe(true);
    for (const p of [viewer, stranger]) await p.until((m) => names(m.players) === 'Alex');
    // someone else coming on vanished: not a word of it to anyone else's page
    const before = viewer.got.length;
    await send(key, [hid(alex), hid(steve)]);
    await owner.until((m) => names(m.vanished) === 'Alex,Steve');
    await viewer.until((m) => names(m.players) === '');
    const quiet = viewer.got.length;
    await send(key, [hid(steve)]);
    await owner.until((m) => names(m.vanished) === 'Steve');
    expect(viewer.got.length).toBe(quiet);
    expect(before).toBeGreaterThan(sent);
    for (const p of [viewer, stranger]) expect(JSON.stringify(p.got.slice(sent))).not.toContain('vanished');

    // back again: on from now, not from when they first came on
    await runInDurableObject(env.PRESENCE.get(env.PRESENCE.idFromName(s.id)), (o) => { o.st.since[STEVE] = 1000; });
    await send(key, [steve]);
    const back = await viewer.until((m) => names(m.players) === 'Steve');
    expect(Date.now() / 1000 - back.players[0].start_ts).toBeLessThan(10);
    for (const p of [owner, viewer, stranger]) p.close();
  });

  it('nobody, on the status, the Discord bot’s list, or a page of their own', async () => {
    const s = await makeServer('vanish-status');
    const key = await newKey(s);
    await send(key, [alex, hid(steve)]);
    await runInDurableObject(tenant(s), (o) => poll(o.serverEnv(), Math.floor(Date.now() / 1000)));
    expect(await tenant(s).onlineNow()).toMatchObject({ online: 1, players: ['Alex'] });
    for (const cookie of [s.cookie, await viewerCookie(s)]) {
      const text = await (await call(`/${s.slug}/api/status`, { cookie })).text();
      expect(JSON.parse(text).last.online).toBe(1);
      expect(text).not.toContain('Steve');
      expect((await call(`/${s.slug}/api/player/${STEVE}`, { cookie })).status).toBe(404);
    }
  });

  it('a whisper finds them for an admin only', async () => {
    const s = await makeServer('vanish-whisper');
    await send(await newKey(s), [alex, hid(steve)]);
    const link = (admin) => runInDurableObject(env.LINK.get(env.LINK.idFromName(s.id)), async (o) => {
      const res = await o.fetch(new Request('https://link/whisper', { method: 'POST', body: JSON.stringify({ name: 'Alex', admin, key: `k${admin}`, target: 'steve', text: 'hi' }) }));
      return (await res.json()).error;
    });
    expect(await link(false)).toMatch(/No player was found/);
    expect(await link(true)).toMatch(/isn't connected right now/); // found: only the mod isn't there to tell
  });

  it('everyone, where an admin has switched the extension off', async () => {
    const s = await makeServer('vanish-off');
    const key = await newKey(s);
    const set = (body, cookie = s.cookie) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, body });
    const have = async () => (await (await set()).json()).extensions;
    expect((await (await set()).json()).known_extensions.find((x) => x.id === 'essentialsvanish')?.name).toBe('EssentialsX Vanish');
    await send(key, [alex, steve]);
    expect(await have()).not.toContain('essentialsvanish');
    // the first vanished player switches it on, for that very list
    await send(key, [alex, hid(steve)]);
    expect(await have()).toContain('essentialsvanish');
    expect((await tenant(s).onlineNow()).players).toEqual(['Alex']);
    expect((await call(`/${s.slug}`, { cookie: s.cookie })).status).toBe(200);

    expect((await set({ extensions: [] }, await idCookie(s, 'someone@example.org'))).status).toBeGreaterThanOrEqual(400);
    expect((await set({ extensions: [] })).status).toBe(200);
    // off, they're like anyone else, and it stays off
    const stats = (mined) => ({ stats: [{ uuid: STEVE, mined, placed: 0, mob_kills: 0, vanished: true }] });
    await send(key, [alex, hid(steve)], stats(10));
    await send(key, [alex, hid(steve)], stats(15));
    expect(await have()).not.toContain('essentialsvanish');
    expect((await tenant(s).onlineNow()).players).toEqual(['Alex', 'Steve']);
    expect((await rows(s, 'SELECT SUM(mined) AS n FROM stat_hours'))[0].n).toBe(5);
    // and on again by hand
    expect((await set({ extensions: ['essentialsvanish'] })).status).toBe(200);
    await send(key, [alex, hid(steve)]);
    expect((await tenant(s).onlineNow()).players).toEqual(['Alex']);
  });

  it('a mod that doesn’t say changes nothing', async () => {
    const s = await makeServer('vanish-old');
    await send(await newKey(s), [alex, { ...steve, vanished: 'yes' }]);
    expect((await tenant(s).onlineNow()).players).toEqual(['Alex', 'Steve']);
  });
});
