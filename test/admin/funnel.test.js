// Admin → Analytics → How far new players get (src/admin/funnel.js): stages the admin picks, over one group of new players,
// where whoever misses a stage and does a later one is told apart from whoever has gone.
import { env, runInDurableObject } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { cleanStages, daysNeeded, PRESETS } from '../../src/admin/funnel.js';
import { accountCookie, call, makeServer } from '../helpers.js';

const DAY = 86400;
const stub = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const today = Math.floor(Date.now() / 1000 / DAY) * DAY;
const id = (n) => `00000000-0000-4000-8000-0000000fa${String(n).padStart(3, '0')}`;
const cfg = (q) => cleanStages(new URLSearchParams(q));

describe('the stages', () => {
  it('are made sensible, whatever is asked for', () => {
    expect(cfg('')).toEqual({ cuts: [1, 7, 30], time: 10, chat: false, often: null });
    expect(cfg('cuts=30,7,7,1&time=0&chat=1&often=3-7')).toEqual({ cuts: [1, 7, 30], time: 0, chat: true, often: { n: 3, within: 7 } });
    expect(cfg('cuts=5,14').cuts).toEqual([1, 5, 14]); // the first stretch always begins the day after
    expect(cfg('cuts=x,-3,2.5,9999').cuts).toEqual([1, 7, 30]);
    expect(cfg('cuts=1,2,3,4,5,6,7,8').cuts).toHaveLength(6);
    expect(cfg('time=-5').time).toBe(10);
    expect(cfg('cuts=1,7,30&often=3-9').often).toBeNull(); // not one of the cuts
    expect(cfg('cuts=1,7,30&often=9-7').often).toBeNull(); // nine days of the first seven
  });
});

describe('GET /api/admin/analytics/funnel', () => {
  let a;
  const run = (sql, ...args) => runInDurableObject(stub(a), (_o, s) => { s.storage.sql.exec(sql, ...args); });
  const get = async (q, cookie = a.cookie) => (await call(`/${a.slug}/api/admin/analytics/funnel?tz=UTC&${q}`, { cookie })).json();
  // a player who joined `ago` days ago at noon: [day since they joined, minutes] for each visit
  const plays = async (n, name, ago, visits) => {
    const at = today - ago * DAY + 12 * 3600;
    await run('INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', id(n), name, at);
    for (const [d, mins] of visits) await run('INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', id(n), at + d * DAY, at + d * DAY + mins * 60);
    return at;
  };
  const row = (d) => d.stages.map((s) => [s.here, s.skip, s.last]);

  beforeAll(async () => {
    a = await makeServer('funnel-a');
    // First month, 30 days: those who joined 37 to 66 days ago
    const at = await plays(1, 'Regular', 50, [[0, 60], [1, 60], [3, 60], [10, 60], [33, 60]]);
    await run("INSERT INTO chat (event_id, ts_ms, kind, uuid, name, text) VALUES ('fn-1', ?, 'chat', ?, 'Regular', 'hi')", (at + 60) * 1000, id(1));
    await plays(2, 'Peeked', 49, [[0, 2]]); // two minutes and gone
    await plays(3, 'Skipper', 48, [[0, 2], [12, 60]]); // two minutes, nothing for the first week, then back
    await plays(4, 'Later', 47, [[0, 30], [35, 60]]); // stayed, missed a whole month, then back
    await plays(5, 'OneWeek', 46, [[0, 30], [1, 30], [2, 30]]);
    await plays(6, 'Hidden', 45, [[0, 30], [35, 60]]);
    await run("INSERT INTO hidden_players (name) VALUES ('Hidden')");
    await plays(7, 'TooNew', 20, [[0, 30], [1, 30]]); // hasn't had a month yet
    // the 30 days before: back only 45 days on, which hadn't happened yet when this group is judged as it stood then
    await plays(8, 'Before', 70, [[0, 30], [2, 30], [45, 30]]);
  });

  it('tells those who missed a stage from those who have gone', async () => {
    const d = await get('days=30');
    expect(d.stages.map((s) => [s.kind, s.from ?? null, s.to ?? null])).toEqual([['joined', null, null], ['time', null, null], ['back', 1, 6], ['back', 7, 29], ['back', 30, null]]);
    expect(d.n).toBe(5);
    // [did it, missed it but did a later one, last seen in it]
    expect(row(d)).toEqual([[5, 0, 1], [3, 1, 0], [2, 2, 1], [2, 1, 1], [2, 0, 2]]);
    const [, time, week, month] = d.stages;
    expect(time.names.skipped.map((p) => p.name)).toEqual(['Skipper']);
    expect(week.names.skipped.map((p) => p.name).sort()).toEqual(['Later', 'Skipper']);
    expect(week.names.last.map((p) => p.name)).toEqual(['OneWeek']);
    expect(month.names.skipped.map((p) => p.name)).toEqual(['Later']);
    expect(d.stages[0].names.last.map((p) => p.name)).toEqual(['Peeked']);
    // the big figures say the same as the chart: on at all from that day on
    expect(d.since.map((s) => [s.from, s.n])).toEqual([[1, 4], [7, 3], [30, 2]]);
    expect(JSON.stringify(d)).not.toMatch(/Hidden|TooNew/);
  });

  it('always adds up: whoever is left only goes down, and the difference is who was last seen', async () => {
    for (const q of ['cuts=1,2,4,7', 'cuts=1,2,4,7&often=3-7&chat=1', 'cuts=1,7,30,90&often=2-90', 'cuts=1&time=0', 'cuts=1,3,5,8,13,21&often=2-3']) {
      const d = await get(`days=90&${q}`);
      const got = d.stages.map((s) => s.here + s.skip);
      expect(got[0]).toBe(d.n);
      d.stages.forEach((s, i) => expect(s.last, `${q} ${i}`).toBe(got[i] - (got[i + 1] ?? 0)));
      // at each stretch of days, whoever did it or missed it was on from its first day on
      d.stages.filter((s) => s.kind === 'back').forEach((s, i) => expect(s.here + s.skip, `${q} day ${s.from}`).toBe(d.since[i].n));
    }
  });

  it('has the stages asked for', async () => {
    const d = await get('days=30&chat=1&often=3-7&time=45');
    const by = Object.fromEntries(d.stages.map((s) => [s.kind === 'back' ? s.from : s.kind, s]));
    expect(d.stages.map((s) => s.kind)).toEqual(['joined', 'time', 'chat', 'back', 'often', 'back', 'back']);
    expect(by.time.here).toBe(1); // an hour: Regular
    expect(by.chat.here).toBe(1);
    expect(by.often.here).toBe(2); // Regular on days 0, 1 and 3; OneWeek on 0, 1 and 2
    expect(by[7].here).toBe(2);
  });

  it('compares with the players before them, as they stood then', async () => {
    const d = await get('days=30');
    expect(d.before).toBe(1);
    expect(d.stages.map((s) => s.was)).toEqual([1, 1, 1, 0, 0]);
    expect((await get('days=365')).before).toBeNull();
  });

  it('picks the longest stages the server has enough days of data for, when none are asked for', async () => {
    expect(daysNeeded(30)).toEqual([43, 51, 66, 126]);
    expect(daysNeeded(7)).toEqual([20, 28, 43, 103]);
    expect(daysNeeded(365)).toEqual(daysNeeded(30));
    // [days since the first session, the preset picked]
    for (const [age, preset] of [[10, 0], [50, 0], [51, 1], [65, 1], [66, 2], [126, 3]]) {
      const s = await makeServer(`funnel-age-${age}`);
      const at = today - age * DAY + 3600;
      await runInDurableObject(stub(s), (_o, st) => {
        st.storage.sql.exec('INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', id(1), 'First', at);
        st.storage.sql.exec('INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', id(1), at, at + 60);
      });
      const ask = async (q = '') => (await call(`/${s.slug}/api/admin/analytics/funnel?tz=UTC&days=30${q}`, { cookie: s.cookie })).json();
      const d = await ask();
      expect(d.cfg.cuts, `${age} days`).toEqual(PRESETS[preset]);
      expect(d.presets.map((p) => p.ready)).toEqual(PRESETS.map((_, i) => age >= daysNeeded(30)[i]));
      expect((await ask('&cuts=1,7,30')).cfg.cuts).toEqual([1, 7, 30]); // asked for: as asked
    }
  });

  it('is for this server’s admins', async () => {
    const path = `/${a.slug}/api/admin/analytics/funnel`;
    expect((await call(path)).status).toBeGreaterThanOrEqual(401);
    expect((await call(path, { cookie: await accountCookie('stranger-fn@example.org') })).status).toBeGreaterThanOrEqual(401);
    const other = await makeServer('funnel-b');
    expect((await call(path, { cookie: other.cookie })).status).toBeGreaterThanOrEqual(401);
    const theirs = await (await call('/funnel-b/api/admin/analytics/funnel', { cookie: other.cookie })).json();
    expect(theirs.n).toBe(0);
  });
});
