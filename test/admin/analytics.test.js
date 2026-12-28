// Admin → Analytics: the Page view (the website's own visits, src/admin/analytics.js), which says how many came and
// what they looked at but never who, and the Server view (src/admin/serveranalytics.js): players each day, new and
// returning, the most on at once and the cohort table, from the server's sessions with other accounts merged
// and hidden players left out; and what it says about people (src/admin/engagement.js): new players' first week and what
// their first day was like, players gained and lost, and who to look out for. Both are for this server's admins only.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { MARKS, people, shares } from '../../src/admin/engagement.js';
import { call, idCookie, makeServer, viewerCookie } from '../helpers.js';

const DAY = 86400;
const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const exec = (server, q, ...args) => runInDurableObject(tenant(server), (_o, s) => { s.storage.sql.exec(q, ...args); });
async function invite(server, email, role) {
  expect((await call(`/api/site/servers/${server.slug}/invite`, { method: 'POST', cookie: server.cookie, body: { email, role } })).status).toBe(200);
  return idCookie(server, email);
}

describe('Admin → Analytics, Page', () => {
  it('counts visits without ever sending who made them, and only to admins', async () => {
    const a = await makeServer('an-page');
    const member = await invite(a, 'reader@example.org', 'member');
    const admin = await invite(a, 'helper@example.org', 'admin');
    for (const page of ['home', 'chat', 'home']) {
      expect((await call(`/${a.slug}/api/hit`, { method: 'POST', cookie: member, body: { page } })).status).toBe(200);
    }
    expect((await call(`/${a.slug}/api/hit`, { method: 'POST', cookie: admin, body: { page: 'admin' } })).status).toBe(200);

    const res = await call(`/${a.slug}/api/admin/analytics?days=30`, { cookie: a.cookie });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('@');
    expect(text).not.toContain('reader');
    const d = JSON.parse(text);
    expect(d.visitors).toHaveLength(2);
    const views = (v) => d.rows.filter((r) => r.v === v).reduce((n, r) => n + r.views, 0);
    const reader = d.visitors.findIndex((x) => !x.admin);
    expect(views(reader)).toBe(3);
    expect(d.visitors.filter((x) => x.admin)).toHaveLength(1);
    expect(d.rows.every((r) => Number.isInteger(r.v) && !('visitor' in r))).toBe(true);

    expect((await call(`/${a.slug}/api/admin/analytics`, { cookie: member })).status).toBe(403);
    expect((await call(`/${a.slug}/api/admin/analytics`, { cookie: await viewerCookie(a) })).status).toBe(403);
    expect((await call(`/${a.slug}/api/admin/analytics`)).status).not.toBe(200);
  });
});

describe('Admin → Analytics, extensions’ pages', () => {
  it('counts views of a page an extension adds, and of no page that isn’t there', async () => {
    const a = await makeServer('an-rpg');
    const hit = (page) => call(`/${a.slug}/api/hit`, { method: 'POST', cookie: a.cookie, body: { page } });
    expect((await hit('rpg')).status).toBe(200);
    expect((await hit('nowhere')).status).toBe(400);
    const d = await (await call(`/${a.slug}/api/admin/analytics?days=30`, { cookie: a.cookie })).json();
    expect(d.rows.map((r) => r.page)).toEqual(['rpg']);
  });
});

describe('Admin → Analytics, Server', () => {
  it('players each day, new and returning, and the most on at once, from the sessions', async () => {
    const a = await makeServer('an-server');
    const now = Math.floor(Date.now() / 1000);
    const today = Math.floor(now / DAY) * DAY;
    const at = (daysAgo, hour) => today - daysAgo * DAY + hour * 3600;
    const ALEX = '00000000-0000-4000-8000-00000000a001', ALT = '00000000-0000-4000-8000-00000000a002';
    const STEVE = '00000000-0000-4000-8000-00000000a003', OLD = '00000000-0000-4000-8000-00000000a004';
    const GHOST = '00000000-0000-4000-8000-00000000a005';
    const players = [[ALEX, 'Alex', at(20, 1)], [ALT, 'AlexAlt', at(1, 1)], [STEVE, 'Steve', at(5, 2)], [OLD, 'Oldtimer', at(200, 1)], [GHOST, 'Ghost', at(1, 1)]];
    for (const p of players) await exec(a, 'INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', ...p);
    const sessions = [
      [ALEX, at(20, 1), at(20, 2)], [ALEX, at(10, 1), at(10, 1) + 1800], [ALEX, at(2, 1), at(2, 1) + 600],
      [ALT, at(1, 1), at(1, 1) + 600], // Alex's other account: counts as Alex
      [STEVE, at(5, 2), at(5, 4)], [OLD, at(5, 3), at(5, 5)], // on together for an hour
      [GHOST, at(1, 1), at(1, 3)], // hidden: left out
    ];
    for (const s of sessions) await exec(a, 'INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', ...s);
    await exec(a, "INSERT INTO player_aliases (alias, name) VALUES ('AlexAlt', 'Alex')");
    await exec(a, "INSERT INTO hidden_players (name) VALUES ('Ghost')");

    const res = await call(`/${a.slug}/api/admin/analytics/server?days=30&tz=UTC`, { cookie: a.cookie });
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d.days).toHaveLength(30);
    expect(d.totals).toMatchObject({ players: 3, new: 2, sessions: 6, peak: 2 });
    expect(d.totals.before).toMatchObject({ players: 0, new: 0 });
    const day = (n) => d.days.find((x) => x.start === today - n * DAY);
    expect(day(5)).toMatchObject({ players: 2, new: 1, peak: 2, sessions: 2 });
    expect(day(1)).toMatchObject({ players: 1, new: 0 }); // Alex's other account, and not Ghost
    expect(day(20)).toMatchObject({ players: 1, new: 1 });
    expect(d.carried).toEqual({ n: 0, back: 0 }); // nobody played in the 30 days before
    expect(d.lengths.counts.reduce((n, v) => n + v, 0)).toBe(6);
    expect(d.hours).toHaveLength(24);
    // the cohort table: weeks, the newest last, each with the share who played in the weeks after
    expect(d.cohorts.unit).toBe('week');
    expect(d.cohorts.list.reduce((n, c) => n + c.n, 0)).toBe(2);
    const alexWeek = d.cohorts.list.find((c) => c.n === 1 && c.shares.length >= 2);
    expect(alexWeek.shares.some((v) => v === 100)).toBe(true);

    // a year counts the cohorts by month, and has no range before it to compare with
    const year = await (await call(`/${a.slug}/api/admin/analytics/server?days=365`, { cookie: a.cookie })).json();
    expect(year.cohorts.unit).toBe('month');
    expect(year.totals.before).toBeNull();
    expect(year.days).toHaveLength(365);
  });

  it('new players’ first week, and what was different for the ones who came back', async () => {
    const a = await makeServer('an-newcomers');
    const now = Math.floor(Date.now() / 1000);
    const today = Math.floor(now / DAY) * DAY;
    const at = (daysAgo, hour) => today - daysAgo * DAY + hour * 3600;
    const id = (n) => `00000000-0000-4000-8000-00000000b00${n}`;
    const [HOST, STAYER, LEAVER, NIGHT, LATE, BEFORE] = [1, 2, 3, 4, 5, 6].map(id);
    const player = (uuid, name, first) => exec(a, 'INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', uuid, name, first);
    const session = (uuid, s, e, host = null) => exec(a, 'INSERT INTO sessions (uuid, start_ts, end_ts, host) VALUES (?, ?, ?, ?)', uuid, s, e, host);
    await player(HOST, 'Host', at(150, 1));
    await session(HOST, at(150, 1), at(150, 2));
    await session(HOST, at(20, 9), at(20, 12));
    // on with Host, said something, died, and came back on two more days
    await player(STAYER, 'Stayer', at(20, 10));
    await session(STAYER, at(20, 10), at(20, 11), 'play.example.net');
    await session(STAYER, at(18, 10), at(18, 11));
    await session(STAYER, at(15, 10), at(15, 11));
    await exec(a, "INSERT INTO chat (event_id, ts_ms, kind, uuid, name, text) VALUES ('an-1', ?, 'chat', ?, 'Stayer', 'hi')", (at(20, 10) + 60) * 1000, STAYER);
    await exec(a, "INSERT INTO deaths (id, ts_ms, victim, victim_uuid, cause) VALUES (900, ?, 'Stayer', ?, 'fall')", (at(20, 10) + 120) * 1000, STAYER);
    // two minutes on an empty server
    await player(LEAVER, 'Leaver', at(19, 3));
    await session(LEAVER, at(19, 3), at(19, 3) + 120, 'yt.example.net');
    // an evening that ran on past midnight isn't coming back; a chat message on a later visit isn't the first day's
    await player(NIGHT, 'Night', at(17, 23));
    await session(NIGHT, at(17, 23), at(16, 1), 'yt.example.net');
    // too new to have had a week: not counted yet
    await player(LATE, 'Late', at(3, 5));
    await session(LATE, at(3, 5), at(3, 6));
    // joined in the range before this one, and never came back
    await player(BEFORE, 'Before', at(50, 5));
    await session(BEFORE, at(50, 5), at(50, 6));

    const d = await (await call(`/${a.slug}/api/admin/analytics/server?days=30&tz=UTC`, { cookie: a.cookie })).json();
    const nc = d.newcomers;
    expect(nc.n).toBe(3);
    expect(nc.steps).toEqual([3, 2, 1]);
    expect(nc.before).toEqual({ n: 1, steps: [1, 1, 0] });
    expect(nc.signals.company).toEqual({ yes: { n: 1, back: 1 }, no: { n: 2, back: 0 } });
    expect(nc.signals.chat).toEqual({ yes: { n: 1, back: 1 }, no: { n: 2, back: 0 } });
    expect(nc.signals.died).toEqual({ yes: { n: 1, back: 1 }, no: { n: 2, back: 0 } });
    expect(nc.stayed.list.map((x) => x.n)).toEqual([1, 0, 0, 0, 1, 1]);
    expect(nc.hosts).toContainEqual({ host: 'yt.example.net', n: 2, back: 0 });
    expect(nc.hosts).toContainEqual({ host: 'play.example.net', n: 1, back: 1 });
    expect(nc.met).toEqual([]); // (Host met one new player: too few to say)
    expect(d.since).toBe(at(150, 1));
    // a year has no range before it to compare with
    const year = await (await call(`/${a.slug}/api/admin/analytics/server?days=365&tz=UTC`, { cookie: a.cookie })).json();
    expect(year.newcomers.n).toBe(5);
    expect(year.newcomers.before).toBeNull();
  });

  it('how much of the time played the top players make up', () => {
    const end = 100 * DAY, h = 3600;
    const at = (daysAgo, hours, k) => [k, k, end - daysAgo * DAY, end - daysAgo * DAY + hours * h];
    const [day, week, month] = shares({ end, sessions: [at(40, 9, 'old'), at(20, 6, 'a'), at(5, 3, 'b'), at(1.25, 8, 'c'), at(0.5, 1, 'a')] });
    // (c's session began before the last day and ran two hours into it)
    expect(day).toEqual({ days: 1, players: 2, secs: 3 * h, top: [[1, 2 * h], [2, 3 * h]] });
    expect(week).toEqual({ days: 7, players: 3, secs: 12 * h, top: [[1, 8 * h], [2, 11 * h], [3, 12 * h]] });
    expect(month).toEqual({ days: 30, players: 3, secs: 18 * h, top: [[1, 8 * h], [2, 15 * h], [3, 18 * h]] });
    // a big server's line is a short list, that still has every group the page names, and everyone
    const big = shares({ end, sessions: Array.from({ length: 3000 }, (_, i) => at(0.5, 1, `p${i}`)) })[0];
    expect(big.top.length).toBeLessThan(160);
    for (const n of [...MARKS, 3000]) expect(big.top.find(([k]) => k === n)).toEqual([n, n * h]);
    expect(shares({ end, sessions: [] })[0]).toEqual({ days: 1, players: 0, secs: 0, top: [] });
  });

  it('counts the days someone was away the same at any time of day', () => {
    const all = Array.from({ length: 10 }, (_, i) => ({ start: (1000 + i) * DAY }));
    const gapAt = (end, wasOn) => people({
      all, last: 9, end, sessions: [['a', 'u', all[8].start, all[8].start + 60]], of: new Map(), seen: all.map(() => new Set()),
      playedOn: new Map([['a', [8]]]), firstDay: new Map(), info: new Map([['a', { name: 'A', uuid: 'u' }]]),
    }, new Map([['a', wasOn]])).returned.list[0].gap;
    for (const now of [60, DAY / 2, DAY - 60]) {
      for (const on of [60, DAY / 2, DAY - 60]) expect(gapAt(all[9].start + now, 900 * DAY + on)).toBe(108);
    }
  });

  it('who to look out for, how often people play, and players gained and lost', async () => {
    const a = await makeServer('an-people');
    const now = Math.floor(Date.now() / 1000);
    const today = Math.floor(now / DAY) * DAY;
    const id = (n) => `00000000-0000-4000-8000-00000000c00${n}`;
    // (each an hour, before the server's first moment today)
    const plays = async (uuid, name, days, first = days[0]) => {
      await exec(a, 'INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', uuid, name, today - first * DAY);
      for (const n of days) await exec(a, 'INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', uuid, today - n * DAY, today - n * DAY + 3600);
    };
    const every = (from, to, step = 1) => Array.from({ length: Math.floor((from - to) / step) + 1 }, (_, i) => from - i * step);
    await plays(id(1), 'Steady', every(80, 1));
    await plays(id(2), 'Slipping', every(70, 8, 2)); // every other day, then nothing for eight
    await plays(id(3), 'Weekly', every(78, 8, 7)); // eight days is nothing new for them
    await plays(id(4), 'Rising', [9, 7, 4, 2]);
    await plays(id(5), 'Returned', [75, 74, 2]);
    await plays(id(6), 'LongAgo', [300, 3]); // away since before what's read
    await plays(id(7), 'Hidden', [70, 68, 66, 64, 62, 60, 8]);
    await exec(a, "INSERT INTO hidden_players (name) VALUES ('Hidden')");

    const d = await (await call(`/${a.slug}/api/admin/analytics/server?days=30&tz=UTC`, { cookie: a.cookie })).json();
    expect(d.people.overdue.n).toBe(1);
    expect(d.people.overdue.list[0]).toMatchObject({ name: 'Slipping', away: 8, every: 2 });
    expect(d.people.rising.list.map((p) => [p.name, p.days])).toEqual([['Rising', 4]]);
    expect(d.people.returned.list.map((p) => [p.name, p.gap]).sort()).toEqual([['LongAgo', 297], ['Returned', 72]]);
    expect(JSON.stringify(d.people)).not.toContain('Hidden');

    // six played in the 30 days: Steady 29 days, Slipping 11, Weekly 4 (at 29, 22, 15 and 8 days ago), Rising 4, two on one day
    expect(d.habits.bands.map((b) => [b.from, b.to, b.n])).toEqual([[1, 1, 2], [2, 3, 0], [4, 7, 2], [8, 14, 1], [15, 30, 1]]);
    expect(d.habits.half).toBe(1);
    expect(d.slots.list[0].hour).toBe(0);
    expect(d.slots.days).toBe(30);

    // every whole week adds up: its players are the ones before, less the lost, and the new and the returned
    const { list } = d.flow;
    expect(list.length).toBeGreaterThan(8);
    for (let i = 1; i < list.length; i++) {
      const was = list[i - 1].kept + list[i - 1].new + list[i - 1].back;
      expect(list[i].kept + list[i].lost).toBe(was);
    }
    expect(list.at(-1).now).toBe(true);
    expect(list.reduce((n, w) => n + w.new, 0)).toBeGreaterThanOrEqual(1);
  });

  it('a server nobody has played on yet', async () => {
    const a = await makeServer('an-nobody');
    const d = await (await call(`/${a.slug}/api/admin/analytics/server?days=90`, { cookie: a.cookie })).json();
    expect(d.newcomers).toMatchObject({ n: 0, steps: [0, 0, 0], before: null, met: [], hosts: [] });
    expect(d.flow.list).toEqual([]);
    expect(d.people.overdue).toEqual({ n: 0, list: [] });
    expect(d.slots.list).toEqual([]);
    expect(d.since).toBeNull();
  });

  it('is for this server’s admins only', async () => {
    const a = await makeServer('an-server-who');
    const b = await makeServer('an-server-other');
    const path = `/${a.slug}/api/admin/analytics/server`;
    expect((await call(path, { cookie: await invite(a, 'member@example.org', 'member') })).status).toBe(403);
    expect((await call(path, { cookie: await viewerCookie(a) })).status).toBe(403);
    expect((await call(path, { cookie: b.cookie })).status).not.toBe(200);
    expect((await call(path)).status).not.toBe(200);
    expect((await call(path, { cookie: await invite(a, 'helper@example.org', 'admin') })).status).toBe(200);
  });
});
