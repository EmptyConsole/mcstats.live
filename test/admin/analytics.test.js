// Admin → Analytics: the Page view (the website's own visits, src/admin/analytics.js), which says how many came and
// what they looked at but never who, and the Server view (src/admin/serveranalytics.js): players each day, new and
// returning, the most on at once, retention and the cohort table, from the server's sessions with other accounts merged
// and hidden players left out. Both are for this server's admins only.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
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

describe('Admin → Analytics, Server', () => {
  it('players each day, new and returning, the most on at once and retention, from the sessions', async () => {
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
    // Alex came back another day and a week on; Steve hasn't come back (yet), and is too new for "a week on"
    expect(d.retention.d1).toEqual({ n: 2, back: 1 });
    expect(d.retention.d7).toEqual({ n: 1, back: 1 });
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
