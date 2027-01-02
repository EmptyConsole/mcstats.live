// Mod 2.19.0's figures and what's read from them: the game's own counts for each player (blocks mined and placed,
// mobs killed; src/stats/gamestats.js), how the server is running (Admin → Performance; src/stats/perf.js), the address each
// player joined with (src/stats/joins.js), what a kill was made with (src/stats/combat.js), and the Activity page's weeks,
// newcomers, retention and regulars (src/stats/insights.js). And who may read which: performance and join addresses are
// for this server's admins only.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, chatEvent, idCookie, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { compute, playerKeys } from '../../src/stats/insights.js';
import { poll } from '../../src/stats/poll.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const rows = (server, q, ...args) => runInDurableObject(tenant(server), (_o, s) => s.storage.sql.exec(q, ...args).toArray());
const ALEX = '00000000-0000-4000-8000-0000000000b1';
const STEVE = '00000000-0000-4000-8000-0000000000b2';
const online = (key, body) => upload(key, null, { path: '/api/ingest/online', body });
async function invite(server, email, role) {
  expect((await call(`/api/site/servers/${server.slug}/invite`, { method: 'POST', cookie: server.cookie, body: { email, role } })).status).toBe(200);
  return idCookie(server, email);
}
// One minute's check at `ts`, with the mod's list as it would be then.
async function minute(server, ts, players) {
  await runInDurableObject(tenant(server), async (obj, state) => {
    state.storage.sql.exec(
      `INSERT INTO backend_online (backend, ts, players, stopping) VALUES ('', ?1, ?2, 0)
       ON CONFLICT(backend) DO UPDATE SET ts = excluded.ts, players = excluded.players, stopping = 0`,
      ts, JSON.stringify(players));
    await poll(obj.serverEnv(), ts);
  });
}

describe('the game’s own counts', () => {
  it('the first numbers only set where a player starts; what they grow by is counted for the hour', async () => {
    const a = await makeServer('ins-stats');
    const key = await newKey(a);
    const view = await viewerCookie(a);
    const players = [{ uuid: ALEX, name: 'Alex' }];
    expect((await online(key, { players, stats: [{ uuid: ALEX, mined: 5000, placed: 3000, mob_kills: 40 }] })).status).toBe(200);
    expect(await rows(a, 'SELECT mined, placed, mob_kills FROM player_stats')).toEqual([{ mined: 5000, placed: 3000, mob_kills: 40 }]);
    expect(await rows(a, 'SELECT COUNT(*) AS n FROM stat_hours')).toEqual([{ n: 0 }]);
    expect((await online(key, { players, stats: [{ uuid: ALEX, mined: 5120, placed: 3010, mob_kills: 43 }] })).status).toBe(200);
    expect(await rows(a, 'SELECT mined, placed, mob_kills FROM stat_hours')).toEqual([{ mined: 120, placed: 10, mob_kills: 3 }]);
    // a total that goes down (a new world) starts the player over, and isn't counted as play
    expect((await online(key, { players, stats: [{ uuid: ALEX, mined: 10, placed: 0, mob_kills: 0 }] })).status).toBe(200);
    expect(await rows(a, 'SELECT SUM(mined) AS m FROM stat_hours')).toEqual([{ m: 120 }]);
    // bad entries are left out and don't refuse the report
    expect((await online(key, { players, stats: [{ uuid: 'nope', mined: 1, placed: 1, mob_kills: 1 }, { uuid: STEVE, mined: -4, placed: 0, mob_kills: 0 }] })).status).toBe(200);
    expect(await rows(a, 'SELECT COUNT(*) AS n FROM player_stats')).toEqual([{ n: 1 }]);
    // the player page: totals, and today from the viewer's midnight
    await minute(a, Math.floor(Date.now() / 1000) - 60, players);
    const midnight = Math.floor(Date.now() / 1000) - 3 * 3600;
    const page = await (await call(`/${a.slug}/api/player/${ALEX}?today=${midnight}`, { cookie: view })).json();
    expect(page.blocks).toMatchObject({ mined: 10, placed: 0, mined_today: 120, placed_today: 10 });
    // the Combat page's mob kills, by hour
    const mobs = await call(`/${a.slug}/api/mobkills`, { cookie: view });
    expect(mobs.status).toBe(200);
    expect((await mobs.json()).rows.reduce((n, [, k]) => n + k, 0)).toBe(3);
    // nobody without access reads them
    expect((await call(`/${a.slug}/api/mobkills`)).status).not.toBe(200);
  });
});

describe('server performance', () => {
  it('a minute’s figures keep the slowest of its reports, and only this server’s admins see them', async () => {
    const a = await makeServer('ins-perf');
    const b = await makeServer('ins-perf-other');
    const key = await newKey(a);
    const perf = (tps, mspt) => ({ tps, mspt, ram: 3900, ram_max: 8192, entities: 1800, chunks: 1100 });
    expect((await online(key, { players: [], perf: perf(19.9, 12) })).status).toBe(200);
    expect((await online(key, { players: [], perf: perf(6.1, 160) })).status).toBe(200);
    expect((await online(key, { players: [], perf: perf(19.5, 20) })).status).toBe(200);
    expect(await rows(a, 'SELECT tps, mspt, ram, entities FROM perf')).toEqual([{ tps: 6.1, mspt: 160, ram: 3900, entities: 1800 }]);
    // nonsense is left out without refusing the report
    expect((await online(key, { players: [], perf: { tps: 'fast' } })).status).toBe(200);

    const path = `/${a.slug}/api/admin/perf`;
    const owner = await call(path, { cookie: a.cookie });
    expect(owner.status).toBe(200);
    const d = await owner.json();
    expect(d.rows.length).toBe(1);
    expect(d.spikes).toHaveLength(1);
    expect(d.spikes[0].tps).toBe(6.1);
    // now is the latest report as it came, not the minute's worst; a report without usable figures says nothing of now
    expect(d.now).toBe(null);
    expect((await online(key, { players: [], perf: perf(19.5, 20) })).status).toBe(200);
    const live = await (await call(`${path}?live=1`, { cookie: a.cookie })).json();
    expect(live).toMatchObject({ backend: '', now: { tps: 19.5, mspt: 20, entities: 1800, chunks: 1100 } });
    expect(live.rows).toBeUndefined();
    expect((await call(`${path}?live=1`, { cookie: await viewerCookie(a) })).status).toBe(403);
    expect((await online(key, { players: [], stopping: true })).status).toBe(200);
    expect((await (await call(`${path}?live=1`, { cookie: a.cookie })).json()).now).toBe(null);
    expect((await call(path, { cookie: await invite(a, 'perf-admin@example.org', 'admin') })).status).toBe(200);
    // refused: a member, a viewer, a stranger, and another server's owner
    expect((await call(path, { cookie: await invite(a, 'perf-member@example.org', 'member') })).status).toBe(403);
    expect((await call(path, { cookie: await viewerCookie(a) })).status).toBe(403);
    expect((await call(path)).status).not.toBe(200);
    expect((await call(path, { cookie: b.cookie })).status).not.toBe(200);
    // and another server's page never shows this one's figures
    expect((await (await call(`/${b.slug}/api/admin/perf`, { cookie: b.cookie })).json()).rows).toEqual([]);
  });
});

describe('join addresses', () => {
  it('each session keeps the address its player joined with; only admins read the counts', async () => {
    const a = await makeServer('ins-joins');
    const now = Math.floor(Date.now() / 1000);
    await minute(a, now - 600, [{ uuid: ALEX, name: 'Alex', host: 'play.example.net' }, { uuid: STEVE, name: 'Steve', host: 'ads.example.net' }]);
    await minute(a, now - 540, [{ uuid: ALEX, name: 'Alex', host: 'play.example.net' }, { uuid: STEVE, name: 'Steve', host: 'ads.example.net' }]);
    expect(await rows(a, 'SELECT uuid, host FROM sessions ORDER BY uuid')).toEqual([{ uuid: ALEX, host: 'play.example.net' }, { uuid: STEVE, host: 'ads.example.net' }]);

    const path = `/${a.slug}/api/joins`;
    const res = await call(path, { cookie: a.cookie });
    expect(res.status).toBe(200);
    expect((await res.json()).hosts.map((h) => h.host).sort()).toEqual(['ads.example.net', 'play.example.net']);
    expect((await call(path, { cookie: await invite(a, 'joins-member@example.org', 'member') })).status).toBe(403);
    expect((await call(path, { cookie: await viewerCookie(a) })).status).toBe(403);
    expect((await call(path)).status).not.toBe(200);
  });

  it('the mod’s list keeps a clean address for each player', async () => {
    const a = await makeServer('ins-hosts');
    const key = await newKey(a);
    expect((await online(key, { players: [{ uuid: ALEX, name: 'Alex', host: 'Play.Example.NET.:25565\u0000FML3\u0000' }, { uuid: STEVE, name: 'Steve', host: '<script>' }] })).status).toBe(200);
    const kept = JSON.parse((await rows(a, 'SELECT players FROM backend_online'))[0].players);
    expect(kept.find((p) => p.uuid === ALEX).host).toBe('play.example.net');
    expect(kept.find((p) => p.uuid === STEVE).host).toBeUndefined();
  });
});

describe('what a kill was made with', () => {
  it('keeps the killer’s item, and the Combat page gives it with each kill', async () => {
    const a = await makeServer('ins-weapon');
    const key = await newKey(a);
    const view = await viewerCookie(a);
    const kill = chatEvent('Steve was slain by Alex', { kind: 'death', name: 'Steve', uuid: STEVE,
      death: { cause: 'death.attack.player', killer: 'Alex', killer_uuid: ALEX, item: 'minecraft:mace' } });
    const fall = chatEvent('Steve fell from a high place', { kind: 'death', name: 'Steve', uuid: STEVE,
      death: { cause: 'death.fell.accident.generic', item: 'mace' } });
    expect((await upload(key, [kill, fall])).status).toBe(200);
    expect(await rows(a, 'SELECT weapon_item FROM deaths ORDER BY ts_ms')).toEqual([{ weapon_item: 'mace' }, { weapon_item: null }]);
    const d = await (await call(`/${a.slug}/api/combat`, { cookie: view })).json();
    const col = d.cols.indexOf('item');
    expect(d.rows.map((r) => r[col]).sort()).toEqual(['mace', null].sort());
  });
});

describe('the Activity page’s weeks and newcomers', () => {
  it('counts this week against the last, newcomers and who came back', async () => {
    const a = await makeServer('ins-weeks');
    const view = await viewerCookie(a);
    const now = Math.floor(Date.now() / 1000);
    // Alex played ten days ago and today; Steve only today, his first time
    await minute(a, now - 10 * 86400, [{ uuid: ALEX, name: 'Alex' }]);
    await minute(a, now - 10 * 86400 + 60, [{ uuid: ALEX, name: 'Alex' }]);
    await minute(a, now - 300, [{ uuid: ALEX, name: 'Alex' }, { uuid: STEVE, name: 'Steve' }]);
    await minute(a, now - 240, [{ uuid: ALEX, name: 'Alex' }, { uuid: STEVE, name: 'Steve' }]);
    const res = await call(`/${a.slug}/api/insights?tz=UTC`, { cookie: view });
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d.week.now.players).toBe(2);
    expect(d.week.now.new).toBe(1);
    expect(d.week.before.players).toBe(1);
    // the last 24 hours against the 24 before: both today, nobody the day before
    expect(d.day.now.players).toBe(2);
    expect(d.day.now.new).toBe(1);
    expect(d.day.before.players).toBe(0);
    // (minutes ago is the day before, for a few minutes after midnight UTC)
    const late = d.days.slice(-2);
    expect(Math.max(...late.map((x) => x.players))).toBe(2);
    expect(late.reduce((n, x) => n + x.new, 0)).toBe(1);
    // New and returning players' side, Retention and Regulars who stopped are admins' only until they say otherwise
    // (src/pages/layout.js ADMIN_ONLY): a member reads none of what they show
    expect(d.retention).toBeNull();
    expect(d.cohorts).toEqual([]);
    expect(d.regulars).toBeNull();
    const owner = await idCookie(a, a.owner);
    const full = await (await call(`/${a.slug}/api/insights?tz=UTC`, { cookie: owner })).json();
    expect(full.regulars).toBeTruthy();
    expect(full.retention).toBeTruthy();
    expect(full.cohorts.length).toBeGreaterThan(0);
    // shown to everyone on Admin → Layout & UI: the member reads them too
    const home = [{ id: 'growth', w: 'full', admin: false }, { id: 'regulars', w: 'narrow', admin: false }];
    expect((await call(`/${a.slug}/api/admin/server`, { method: 'POST', cookie: owner, body: { layout: { home } } })).status).toBe(200);
    const open = await (await call(`/${a.slug}/api/insights?tz=UTC`, { cookie: view })).json();
    expect(open.regulars).toBeTruthy();
    expect(open.retention).toBeTruthy();
    expect(open.cohorts).toEqual([]); // (Retention is still admins' only)
    // a stranger reads nothing
    expect((await call(`/${a.slug}/api/insights`)).status).not.toBe(200);
  });

  it('Retention: each week counts only those who joined that long ago, and stops where they’re too few', async () => {
    const a = await makeServer('ins-cohorts');
    const D = 86400;
    const now = Date.UTC(2026, 11, 30, 12) / 1000;
    const add = async (n, at, stayed) => {
      const uuid = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      await rows(a, 'INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', uuid, `P${n}`, at);
      await rows(a, 'INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', uuid, at, at + 600);
      if (stayed) await rows(a, 'INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', uuid, now - 3600, now - 60);
    };
    // November: only two joined, long enough ago for four weeks. December: 3 joined 22 days ago, 9 more 15 days ago
    // (6 of the 12 still play), and 8 yesterday, who can't have stayed a week yet.
    let n = 1;
    await add(n++, now - 32 * D, true);
    await add(n++, now - 32 * D, false);
    for (let i = 0; i < 3; i++) await add(n++, now - 22 * D, true);
    for (let i = 0; i < 9; i++) await add(n++, now - 15 * D, i < 3);
    for (let i = 0; i < 8; i++) await add(n++, now - D, false);
    await runInDurableObject(tenant(a), async (o) => {
      const r = await compute(o.serverEnv().DB, { tz: 'UTC', lo: 0, hi: 4e9, now });
      expect(r.cohorts).toEqual([
        { month: '2026-11', n: 2, weeks: [50, 50, 50, 50], of: [2, 2, 2, 2] }, // few, but all of them: still drawn
        { month: '2026-12', n: 20, weeks: [50, 50], of: [12, 12] }, // (week 3 would rest on three players)
      ]);
    });
  });

  it('a name two accounts have had links to the newest of them', async () => {
    const a = await makeServer('ins-same-name');
    const now = Math.floor(Date.now() / 1000);
    await rows(a, 'INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?), (?, ?, ?)', ALEX, 'Alex', now - 9e5, STEVE, 'Alex', now - 1e5);
    await runInDurableObject(tenant(a), async (o) => {
      const { info } = await playerKeys(o.serverEnv().DB);
      expect(info.get('alex')).toMatchObject({ uuid: STEVE, first_seen: now - 9e5 });
    });
  });

  it('a new season’s first weeks don’t count the last season’s days', async () => {
    const a = await makeServer('ins-new-season');
    // Noon yesterday (UTC), not the time it is: Steve's ten minutes would run past midnight from 23:50 on, and count as
    // coming back the next day.
    const now = Math.floor(Date.now() / 86400000) * 86400 - 43200;
    const D = 86400;
    await rows(a, 'INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?), (?, ?, ?)', ALEX, 'Alex', now - 5 * D, STEVE, 'Steve', now - 2 * D);
    await rows(a, 'INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
      ALEX, now - 5 * D, now - 5 * D + 600, ALEX, now - 3600, now - 1800, STEVE, now - 2 * D, now - 2 * D + 600);
    await runInDurableObject(tenant(a), async (o) => {
      const r = await compute(o.serverEnv().DB, { tz: 'UTC', lo: now - 3 * D, hi: 4e9, now });
      expect(r.week.now).toMatchObject({ players: 2, new: 1, sessions: 2 });
      expect(r.week.before).toMatchObject({ players: 0, new: 0, sessions: 0, secs: 0 });
      expect(r.retention.d7).toEqual({ n: 1, back: 0 });
    });
  });
});
