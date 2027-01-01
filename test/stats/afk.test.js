// AFK time (src/stats/afk.js): what the mod's list says about who's AFK becomes stretches the minute check records, and
// every figure read back agrees with them: the leaderboard's active time, the checks' and hours' AFK counts, a
// player's own page, and who's AFK now. A server's admins can turn it off.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, idCookie, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { poll } from '../../src/stats/poll.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const ALEX = '00000000-0000-4000-8000-0000000000a1';
const STEVE = '00000000-0000-4000-8000-0000000000a2';
const settings = (server, cookie, body) => call(`/${server.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, body });

// One minute's check at `ts`, with the mod's list as it would be then: players = [[uuid, name, afkSince?]].
async function minute(server, ts, players, afkAfter = 300) {
  await runInDurableObject(tenant(server), async (obj, state) => {
    state.storage.sql.exec(
      `INSERT INTO backend_online (backend, ts, players, stopping, afk_after) VALUES ('', ?1, ?2, 0, ?3)
       ON CONFLICT(backend) DO UPDATE SET ts = excluded.ts, players = excluded.players, stopping = 0, afk_after = excluded.afk_after`,
      ts, JSON.stringify(players.map(([uuid, name, afk]) => ({ uuid, name, ...(afk != null && { afk }) }))), afkAfter);
    await poll(obj.serverEnv(), ts);
  });
}
const rows = (server, q, ...args) => runInDurableObject(tenant(server), (_o, s) => s.storage.sql.exec(q, ...args).toArray());
const get = async (server, path, cookie) => {
  const res = await call(`/${server.slug}${path}`, { cookie });
  expect(res.status, await res.clone().text()).toBe(200);
  return res.json();
};
// two hours ago, on the hour: every check of the test falls in one hour
const T0 = Math.floor(Date.now() / 3600_000) * 3600 - 7200;

describe('the mod’s list', () => {
  it('keeps the moment an AFK player stopped, the same for as long as they stay AFK', async () => {
    const a = await makeServer('afk-ingest', { linked: false });
    const key = await newKey(a);
    const send = (players, extra = { afk_after: 300 }) => upload(key, null, { path: '/api/ingest/online', body: { players, ...extra } });
    const kept = async () => (await rows(a, 'SELECT players, afk_after FROM backend_online'))[0];
    // before the mod has sent anything the page hears nothing from it (and says it isn't connected); after, it has
    const view = await viewerCookie(a);
    expect((await get(a, '/api/status', view)).mod_ago).toBe(null);

    expect((await send([{ uuid: ALEX, name: 'Alex', afk: true, idle: 320 }, { uuid: STEVE, name: 'Steve' }])).status).toBe(200);
    const first = await kept();
    const since = JSON.parse(first.players)[0].afk;
    expect(first.afk_after).toBe(300);
    expect(Math.abs(Date.now() / 1000 - 320 - since)).toBeLessThan(5);
    expect(JSON.parse(first.players)[1].afk).toBeUndefined();
    expect((await get(a, '/api/status', view)).mod_ago).toBeLessThan(5);
    // twenty seconds on, still AFK: the same moment, whatever "idle" has grown to
    expect((await send([{ uuid: ALEX, name: 'Alex', afk: true, idle: 900 }, { uuid: STEVE, name: 'Steve' }])).status).toBe(200);
    expect(JSON.parse((await kept()).players)[0].afk).toBe(since);
    // back, then AFK again later: a new moment, and never counted back further than the mod's own wait plus a little
    expect((await send([{ uuid: ALEX, name: 'Alex' }])).status).toBe(200);
    expect(JSON.parse((await kept()).players)[0].afk).toBeUndefined();
    expect((await send([{ uuid: ALEX, name: 'Alex', afk: true, idle: 99999 }])).status).toBe(200);
    expect(Date.now() / 1000 - JSON.parse((await kept()).players)[0].afk).toBeLessThan(300 + 300 + 5);
    // a list on the way down says nothing of AFK, and what the mod does stays known
    expect((await send([], { stopping: true })).status).toBe(200);
    expect((await kept()).afk_after).toBe(300);
    // an older mod says nothing of AFK at all
    expect((await send([{ uuid: ALEX, name: 'Alex', afk: true, idle: 400 }], {})).status).toBe(200);
    expect(JSON.parse((await kept()).players)[0].afk).toBeUndefined();
    expect((await kept()).afk_after).toBe(null);
  });
});

describe('active and AFK time', () => {
  it('counts a stretch from when the player stopped, and every figure agrees', async () => {
    const a = await makeServer('afk-count');
    const view = await viewerCookie(a);
    const both = [[ALEX, 'Alex'], [STEVE, 'Steve']];
    // five minutes with both playing
    for (let m = 0; m <= 5; m++) await minute(a, T0 + m * 60, both);
    expect(await rows(a, 'SELECT COUNT(*) AS n FROM afk')).toEqual([{ n: 0 }]);
    expect((await get(a, '/api/status', view)).afk).toEqual({ on: true, after: 300, last: true });
    // at the sixth check the mod says Steve has been idle since just before the first minute's check
    const stopped = T0 + 50;
    await minute(a, T0 + 360, [[ALEX, 'Alex'], [STEVE, 'Steve', stopped]]);
    expect(await rows(a, 'SELECT uuid, start_ts, end_ts FROM afk')).toEqual([{ uuid: STEVE, start_ts: T0 + 60, end_ts: T0 + 360 }]);
    // the checks since then are counted again with him AFK
    expect((await rows(a, 'SELECT afk FROM snapshots ORDER BY ts')).map((r) => r.afk)).toEqual([0, 1, 1, 1, 1, 1, 1]);
    await minute(a, T0 + 420, [[ALEX, 'Alex'], [STEVE, 'Steve', stopped]]);
    expect(await rows(a, 'SELECT start_ts, end_ts FROM afk')).toEqual([{ start_ts: T0 + 60, end_ts: T0 + 420 }]);

    // who's AFK now
    const status = await get(a, '/api/status', view);
    expect(status.last).toMatchObject({ online: 2, afk: 1 });
    expect(status.online.find((p) => p.name === 'Steve').afk).toBe(T0 + 60);
    expect(status.online.find((p) => p.name === 'Alex').afk).toBeUndefined();

    // he comes back, and plays two more minutes
    await minute(a, T0 + 480, both);
    await minute(a, T0 + 540, both);
    expect(await rows(a, 'SELECT start_ts, end_ts FROM afk')).toEqual([{ start_ts: T0 + 60, end_ts: T0 + 420 }]);
    expect((await get(a, '/api/status', view)).online.every((p) => p.afk == null)).toBe(true);

    // ten checks each; seven of Steve's were AFK
    const range = `from=${T0}&to=${T0 + 600}`;
    const lb = (await get(a, `/api/leaderboard?${range}`, view)).players;
    expect(lb.map((p) => [p.name, p.secs, p.afk]).sort()).toEqual([['Alex', 600, 0], ['Steve', 600, 420]]);
    const snaps = await get(a, `/api/snapshots?${range}`, view);
    expect(snaps.cols).toEqual(['ts', 'up', 'online', 'afk']);
    expect(snaps.rows.map((r) => r[3])).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 0, 0]);
    const hourly = await get(a, `/api/hourly?${range}`, view);
    expect(hourly.cols.slice(5)).toEqual(['afk_sum', 'active_peak']);
    expect(hourly.rows).toEqual([[T0, 10, 10, 20, 2, 7, 2]]);
    expect((await get(a, `/api/afk?${range}`, view)).rows).toEqual([[STEVE, 'Steve', T0 + 60, T0 + 420]]);
    expect((await get(a, `/api/player/${STEVE}`, view)).afk).toEqual([[T0 + 60, T0 + 420]]);
    expect((await get(a, `/api/player/${ALEX}`, view)).afk).toEqual([]);
    // a range that cuts the stretch counts only its part
    expect((await get(a, `/api/leaderboard?from=${T0 + 300}&to=${T0 + 600}`, view)).players.find((p) => p.name === 'Steve')).toMatchObject({ secs: 300, afk: 180 });

    // only people who can see the server can ask
    expect((await call(`/${a.slug}/api/afk?${range}`)).status).toBe(401);
    const b = await makeServer('afk-count-b');
    expect((await call(`/${a.slug}/api/afk?${range}`, { cookie: await viewerCookie(b) })).status).toBe(401);
    expect((await get(b, `/api/afk?${range}`, await viewerCookie(b))).rows).toEqual([]);
  });

  it('a stretch never starts before the session it’s in, and one in a later hour leaves the hours right', async () => {
    const a = await makeServer('afk-edges');
    const view = await viewerCookie(a);
    // Alex joins at the hour's last check, already idle "since" before she was seen
    await minute(a, T0 + 3540, [[ALEX, 'Alex']]);
    await minute(a, T0 + 3600, [[ALEX, 'Alex']]);
    await minute(a, T0 + 3660, [[ALEX, 'Alex', T0 + 3000]]);
    expect(await rows(a, 'SELECT start_ts, end_ts FROM afk')).toEqual([{ start_ts: T0 + 3540, end_ts: T0 + 3660 }]);
    const hourly = await get(a, `/api/hourly?from=${T0}&to=${T0 + 7200}`, view);
    // [hour, samples, up, player-minutes, peak, AFK minutes, most active at once]
    expect(hourly.rows).toEqual([[T0, 1, 1, 1, 1, 1, 0], [T0 + 3600, 2, 2, 2, 1, 2, 0]]);
  });

  it('leaves hidden players out of the AFK counts too', async () => {
    const a = await makeServer('afk-hidden');
    const view = await viewerCookie(a);
    for (let m = 0; m < 3; m++) await minute(a, T0 + m * 60, [[ALEX, 'Alex'], [STEVE, 'Steve', T0 - 30]]);
    const range = `from=${T0}&to=${T0 + 180}`;
    expect((await get(a, `/api/snapshots?${range}`, view)).rows.map((r) => [r[2], r[3]])).toEqual([[2, 1], [2, 1], [2, 1]]);
    const hide = await call(`/${a.slug}/api/admin?season=1`, { method: 'POST', cookie: a.cookie, body: { action: 'config.save', hidden: [{ name: 'Steve', note: '' }] } });
    expect(hide.status, await hide.clone().text()).toBe(200);
    expect((await get(a, `/api/snapshots?${range}`, view)).rows.map((r) => [r[2], r[3]])).toEqual([[1, 0], [1, 0], [1, 0]]);
    expect((await get(a, `/api/hourly?${range}`, view)).rows).toEqual([[T0, 3, 3, 3, 1, 0, 1]]);
    expect((await get(a, `/api/afk?${range}`, view)).rows).toEqual([]);
    expect((await get(a, `/api/leaderboard?${range}`, view)).players.map((p) => [p.name, p.afk])).toEqual([['Alex', 0]]);
  });
});

describe('turning it off', () => {
  it('is the admins’ to do, and then nothing is recorded or shown until it’s on again', async () => {
    const a = await makeServer('afk-off');
    const view = await viewerCookie(a);
    const steveAway = [[ALEX, 'Alex'], [STEVE, 'Steve', T0 - 30]];
    for (let m = 0; m < 2; m++) await minute(a, T0 + m * 60, steveAway);
    const range = `from=${T0}&to=${T0 + 600}`;
    expect((await get(a, `/api/leaderboard?${range}`, view)).players.find((p) => p.name === 'Steve').afk).toBe(120);

    // (with what the mod last said makes a player AFK, for the note under the switch)
    expect(await (await settings(a, a.cookie)).json()).toMatchObject({ afk: true, afk_after: 300 });
    // members and viewers can't
    expect((await settings(a, view, { afk: false })).status).toBe(403);
    const member = await idCookie(a, 'afk-member@example.org');
    expect((await call(`/api/site/servers/${a.slug}/invite`, { method: 'POST', cookie: a.cookie, body: { email: 'afk-member@example.org', role: 'member' } })).status).toBe(200);
    expect((await settings(a, member, { afk: false })).status).toBe(403);
    expect((await (await settings(a, a.cookie, { afk: false })).json()).afk).toBe(false);

    // off: the page is told so, every figure reads as if nobody was ever AFK, and the checks stop recording it
    expect((await get(a, '/api/status', view)).afk).toEqual({ on: false, after: 300, last: true });
    expect((await get(a, `/api/leaderboard?${range}`, view)).players.every((p) => p.afk === 0)).toBe(true);
    expect((await get(a, `/api/snapshots?${range}`, view)).rows.every((r) => r[3] === 0)).toBe(true);
    expect((await get(a, `/api/hourly?${range}`, view)).rows.map((r) => [r[5], r[6]])).toEqual([[0, 2]]);
    expect((await get(a, `/api/afk?${range}`, view)).rows).toEqual([]);
    expect((await get(a, `/api/player/${STEVE}`, view)).afk).toEqual([]);
    await minute(a, T0 + 120, steveAway);
    expect(await rows(a, 'SELECT end_ts FROM afk')).toEqual([{ end_ts: T0 + 60 }]);
    expect((await rows(a, 'SELECT afk FROM snapshots WHERE ts = ?', T0 + 120))[0].afk).toBe(0);
    // and the mod's list keeps no AFK moments while it's off
    const key = await newKey(a);
    expect((await upload(key, null, { path: '/api/ingest/online', body: { players: [{ uuid: STEVE, name: 'Steve', afk: true, idle: 400 }], afk_after: 300 } })).status).toBe(200);
    expect(JSON.parse((await rows(a, 'SELECT players FROM backend_online'))[0].players)[0].afk).toBeUndefined();

    // on again: what was recorded before is back
    expect((await (await settings(a, a.cookie, { afk: true })).json()).afk).toBe(true);
    expect((await get(a, `/api/leaderboard?${range}`, view)).players.find((p) => p.name === 'Steve').afk).toBe(120);
  });

  it('AFK players at the end of Online now is on unless the admins switch it off', async () => {
    const a = await makeServer('afk-last');
    const view = await viewerCookie(a);
    expect((await (await settings(a, a.cookie)).json()).afk_last).toBe(true);
    expect((await settings(a, view, { afk_last: false })).status).toBe(403);
    expect((await get(a, '/api/status', view)).afk.last).toBe(true);
    expect((await (await settings(a, a.cookie, { afk_last: false })).json())).toMatchObject({ afk: true, afk_last: false });
    expect((await get(a, '/api/status', view)).afk.last).toBe(false);
    expect((await (await settings(a, a.cookie, { afk_last: true })).json()).afk_last).toBe(true);
    expect((await get(a, '/api/status', view)).afk.last).toBe(true);
  });

  it('a server whose mod never reported AFK shows none of it', async () => {
    const a = await makeServer('afk-none');
    await minute(a, T0, [[ALEX, 'Alex']], null);
    const status = await get(a, '/api/status', await viewerCookie(a));
    expect(status.afk).toEqual({ on: false, after: null, last: true });
    expect(status.last.afk).toBe(0);
  });
});
