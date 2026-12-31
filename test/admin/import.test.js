// Admin → Import data (src/admin/imports/plan.js) and Export data (src/admin/export.js): Plan's rows staged, previewed, imported,
// replaced and removed, with mcstats winning wherever it was tracking; what an export holds and leaves out; and who may
// do any of it (this server's owners and admins only).
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, idCookie, makeServer, viewerCookie } from '../helpers.js';
import { cutSpan, cutSpans, causeOf, itemOf } from '../../src/admin/imports/plan.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const rows = (server, q, ...args) => runInDurableObject(tenant(server), (_o, s) => s.storage.sql.exec(q, ...args).toArray());
const ALEX = '00000000-0000-4000-8000-0000000000c1';
const STEVE = '00000000-0000-4000-8000-0000000000c2';
const GONE = '00000000-0000-4000-8000-0000000000c3';
async function invite(server, email, role) {
  expect((await call(`/api/site/servers/${server.slug}/invite`, { method: 'POST', cookie: server.cookie, body: { email, role } })).status).toBe(200);
  return idCookie(server, email);
}
const post = (server, step, body, cookie = server.cookie) => call(`/${server.slug}/api/admin/import/plan/${step}`, { method: 'POST', cookie, body: body ?? {} });

// A server mcstats tracked from T+1h to T+2h (one check a minute), where Alex was on the whole time.
const T = Math.floor(Date.now() / 3_600_000) * 3600 - 10 * 3600;
async function tracked(server) {
  await runInDurableObject(tenant(server), (_o, s) => {
    const sql = s.storage.sql;
    for (let ts = T + 3600; ts < T + 7200; ts += 60) sql.exec('INSERT INTO snapshots (ts, up, online, max, listed, afk) VALUES (?, 1, 1, 20, 1, 0)', ts);
    sql.exec('INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', ALEX, 'Alex', T + 3600);
    sql.exec('INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', ALEX, T + 3600, T + 7140);
    sql.exec(`INSERT INTO hourly (hour_ts, samples, up_samples, online_sum, peak, afk_sum, active_peak) VALUES (?, 60, 60, 60, 1, 0, 1)`, T + 3600);
  });
}

// What Plan recorded: Alex on from 2:10 to 4:00 (T+10m to T+2h), 13 deaths and 22 mob kills in it, killed by Steve
// twice (once before mcstats started, once after); a player who stopped before mcstats came; samples every minute.
async function stagePlan(server) {
  const ms = (s) => s * 1000;
  expect((await post(server, 'stage', { step: 'begin', info: { file: 'database.db', plan_version: '5.6', servers: [{ name: 'Survival', uuid: 'x', backend: '' }] } })).status).toBe(200);
  const send = async (kind, list) => {
    const res = await post(server, 'stage', { step: 'rows', kind, rows: list });
    expect(res.status).toBe(200);
    return res.json();
  };
  await send('users', [[ALEX, 'Alex', ms(T - 86400)], [STEVE, 'Steve', ms(T - 3600)], [GONE, 'Gone', ms(T - 7 * 86400)], ['bad', 'Nope', 1]]);
  await send('sessions', [
    [ALEX, '', 0, ms(T + 600), ms(T + 7200), 13, 22, 0, 'play.example.net:25565'],
    [STEVE, '', 0, ms(T + 600), ms(T + 1800), 0, 0, 60_000, null],
    [GONE, '', 0, ms(T - 6 * 86400), ms(T - 6 * 86400 + 3600), 1, 0, 0, null],
  ]);
  await send('kills', [[STEVE, ALEX, '', ms(T + 1200), 'DIAMOND_SWORD', 'ENTITY_ATTACK'], [STEVE, ALEX, '', ms(T + 5400), 'IRON_AXE', null]]);
  const tps = [];
  for (let t = T; t < T + 7200; t += 60) tps.push(['', 0, ms(t) + 5000, t < T + 1800 ? 2 : 1, 19.8, 12.5, 2048, 300, 400]);
  const r = await send('tps', tps);
  expect(r.kept).toBe(120);
  await send('nicks', [[ALEX, '§6Lexi', ms(T)], [ALEX, 'Alex', ms(T)]]);
}

describe('cutting Plan’s time at mcstats’s', () => {
  it('keeps only what mcstats wasn’t tracking, to the exact time', () => {
    const h = 3_600_000;
    const tracking = [[15 * h, 16 * h], [17 * h, 18 * h]];
    // 2:10 to 4:00 with mcstats from 3:00: 2:10 to 3:00
    expect(cutSpan(14 * h + 600_000, 16 * h, [[15 * h, 99 * h]])).toEqual([[14 * h + 600_000, 15 * h]]);
    expect(cutSpans([[14 * h, 19 * h], [15 * h + 1, 15 * h + 2], [16 * h, 17 * h]], tracking))
      .toEqual([[[14 * h, 15 * h], [16 * h, 17 * h], [18 * h, 19 * h]], [], [[16 * h, 17 * h]]]);
  });
  it('reads Plan’s weapons and damage causes', () => {
    expect(itemOf('DIAMOND_SWORD')).toBe('diamond_sword');
    expect(itemOf('minecraft:bow')).toBe('bow');
    expect(causeOf('PROJECTILE')).toBe('shot');
    // what a player's own deaths are called when the mod reports them: src/stats/combat.js
    expect(causeOf('FALL')).toBe('fall');
    expect(causeOf('FALLING_BLOCK')).toBe('crush');
    expect(causeOf('CRAMMING')).toBe('crush');
    expect(causeOf('SUFFOCATION')).toBe('suffocation');
    expect(causeOf(null)).toBe('unknown');
    expect(causeOf('UNKNOWN')).toBe('unknown');
  });
});

describe('Import data', () => {
  it('previews, imports, replaces and removes a Plan import; mcstats wins where it was tracking', async () => {
    const a = await makeServer('imp-a');
    await tracked(a);
    await stagePlan(a);
    const pre = await post(a, 'preview');
    expect(pre.status).toBe(200);
    const { preview } = await pre.json();
    expect(preview).toMatchObject({ players: 3, players_known: 1, players_new: 2, sessions: 3, kills: 1 });
    expect(preview.skipped).toMatchObject({ sessions_shortened: 1, kills_dropped: 1, samples_dropped: 60, secs_cut: 3600 });
    expect(preview.bad_rows.users).toBe(1);
    // nothing is added before Import
    expect(await rows(a, "SELECT COUNT(*) AS n FROM sessions WHERE source = 'plan'")).toEqual([{ n: 0 }]);

    const res = await post(a, 'commit');
    expect(res.status).toBe(200);
    // Alex's session: 2:10 to 3:00 (its last minute starts at 2:59)
    expect(await rows(a, "SELECT start_ts, end_ts, host FROM sessions WHERE source = 'plan' AND uuid = ?", ALEX))
      .toEqual([{ start_ts: T + 600, end_ts: T + 3540, host: 'play.example.net' }]);
    // 13 deaths, 2 of them Steve's kills: 11 of unknown time, cut to the 50 of 110 minutes kept (5), plus the one kill kept
    const deaths = await rows(a, "SELECT id, cause, killer, time_unknown, span_from, span_to, weapon_item FROM deaths WHERE source = 'plan' AND victim_uuid = ? ORDER BY ts_ms", ALEX);
    expect(deaths.filter((d) => d.time_unknown)).toHaveLength(5);
    expect(deaths.every((d) => d.id < 0)).toBe(true);
    expect(deaths.find((d) => d.time_unknown)).toMatchObject({ cause: 'unknown', killer: null, span_from: (T + 600) * 1000, span_to: (T + 3600) * 1000 });
    expect(deaths.filter((d) => !d.time_unknown)).toEqual([expect.objectContaining({ killer: 'Steve', cause: 'melee', weapon_item: 'diamond_sword' })]);
    expect(await rows(a, "SELECT SUM(n) AS n FROM import_mob_kills WHERE uuid = ?", ALEX)).toEqual([{ n: 10 }]);
    // Alex was known; first seen moves back to Plan's, Gone and Steve are new
    expect(await rows(a, 'SELECT name, first_seen, source FROM players ORDER BY name')).toEqual([
      { name: 'Alex', first_seen: T - 86400, source: null },
      { name: 'Gone', first_seen: T - 7 * 86400, source: 'plan' },
      { name: 'Steve', first_seen: T - 3600, source: 'plan' },
    ]);
    // the minutes before mcstats came, with Plan's counts; mcstats's own hour untouched
    expect(await rows(a, "SELECT COUNT(*) AS n, MIN(ts) AS lo FROM snapshots WHERE source = 'plan'")).toEqual([{ n: 60, lo: T }]);
    expect(await rows(a, 'SELECT hour_ts, samples, online_sum FROM hourly ORDER BY hour_ts')).toEqual([
      { hour_ts: T, samples: 60, online_sum: 90 }, { hour_ts: T + 3600, samples: 60, online_sum: 60 },
    ]);
    expect(await rows(a, 'SELECT nickname FROM import_nicknames')).toEqual([{ nickname: 'Lexi' }]);

    // the dashboard: combat lists the imported deaths, the chart's data begins with Plan's
    const view = await viewerCookie(a);
    const combat = await (await call(`/${a.slug}/api/combat`, { cookie: view })).json();
    expect(combat.rows.filter((r) => r[2] === 'Alex')).toHaveLength(6);
    const status = await (await call(`/${a.slug}/api/status`, { cookie: view })).json();
    expect(status.data_start).toBe(T);
    expect(status.imported).toMatchObject({ source: 'plan' });
    const log = await (await call(`/${a.slug}/api/combat/log?limit=20`, { cookie: view })).json();
    expect(log.results.find((r) => r.time_unknown)).toMatchObject({ name: 'Alex', imported: 'plan' });

    // importing again replaces it: nothing counted twice
    await stagePlan(a);
    expect((await post(a, 'commit')).status).toBe(200);
    expect(await rows(a, "SELECT COUNT(*) AS n FROM sessions WHERE source = 'plan'")).toEqual([{ n: 3 }]);
    expect(await rows(a, "SELECT COUNT(*) AS n FROM deaths WHERE source = 'plan'")).toEqual([{ n: 7 }]);
    const state = await (await call(`/${a.slug}/api/admin/import`, { cookie: a.cookie })).json();
    expect(state.plan).toMatchObject({ file: 'database.db', added: { sessions: 3 } });

    // and removing takes out exactly what it added
    expect((await post(a, 'remove')).status).toBe(200);
    for (const t of ['sessions', 'deaths', 'snapshots', 'stints', 'import_mob_kills', 'import_nicknames']) {
      expect(await rows(a, `SELECT COUNT(*) AS n FROM ${t} WHERE source IS NOT NULL`)).toEqual([{ n: 0 }]);
    }
    expect(await rows(a, 'SELECT name, first_seen FROM players')).toEqual([{ name: 'Alex', first_seen: T + 3600 }]);
    expect(await rows(a, 'SELECT hour_ts FROM hourly')).toEqual([{ hour_ts: T + 3600 }]);
    expect(await rows(a, 'SELECT COUNT(*) AS n FROM sessions')).toEqual([{ n: 1 }]);
    expect((await post(a, 'remove')).status).toBe(409);
  });

  it('leaves imported players out of the site’s count of those mcstats saw itself', async () => {
    const server = await makeServer('plan-census');
    await tracked(server);
    const days = async () => (await tenant(server).census()).sketch;
    const list = (d) => d.map(([day, n]) => [day, n]);
    const utc = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
    expect((await days()).own_days).toBeNull();
    await stagePlan(server);
    expect((await post(server, 'commit')).status).toBe(200);
    // Alex, whom Plan saw first, still counts from when mcstats did; Steve and Gone are only Plan's
    let s = await days();
    expect(s.days.reduce((n, d) => n + d[1], 0)).toBe(3);
    expect(list(s.own_days)).toEqual([[utc(T + 3600), 1]]);
    // until mcstats sees Steve itself
    await runInDurableObject(tenant(server), (_o, st) => {
      st.storage.sql.exec('UPDATE players SET source = NULL WHERE uuid = ?', STEVE);
      st.storage.sql.exec('INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', STEVE, T + 5 * 86400, T + 5 * 86400 + 60);
    });
    s = await days();
    expect(list(s.own_days)).toEqual([[utc(T + 3600), 1], [utc(T + 5 * 86400), 1]]);
  });

  it('adds up a network’s backends a minute at a time, across pages, and prefers the proxy’s own count', async () => {
    const a = await makeServer('imp-net');
    await runInDurableObject(tenant(a), (_o, s) => {
      for (const id of ['lobby', 'survival']) s.storage.sql.exec('INSERT INTO backends (id, name, first_seen) VALUES (?, ?, 1)', id, id);
    });
    const start = (T - 30 * 86400) * 1000;
    const MINUTES = 6000; // more minutes than run() reads in a page, with samples of a minute on both sides of a page's end
    const stage = async (withProxy) => {
      expect((await post(a, 'stage', { step: 'begin', info: { file: 'net.db', servers: [] } })).status).toBe(200);
      const all = [];
      for (let i = 0; i < MINUTES; i++) {
        const t = start + i * 60_000;
        // each backend sampled three times a minute (so a page of 5,000 ends inside a minute): its highest counts are
        // i % 7 + 1 and i % 5 + 1
        all.push(['lobby', 0, t + 1000, i % 7, null], ['lobby', 0, t + 31_000, i % 7 + 1, null], ['lobby', 0, t + 50_000, 0, null],
          ['survival', 0, t + 2000, i % 5 + 1, null], ['survival', 0, t + 40_000, i % 5, null], ['survival', 0, t + 55_000, 0, null]);
        if (withProxy) all.push(['', 1, t + 5000, 50, null], ['', 1, t + 45_000, 60, null], ['', 1, t + 50_000, 55, null]);
      }
      for (let i = 0; i < all.length; i += 5000) {
        const res = await post(a, 'stage', { step: 'rows', kind: 'tps', rows: all.slice(i, i + 5000) });
        expect((await res.json()).skipped).toBe(0);
      }
    };
    const expected = Array.from({ length: MINUTES }, (_, i) => (i % 7 + 1) + (i % 5 + 1));
    await stage(false);
    const pre = await (await post(a, 'preview')).json();
    expect(pre.preview).toMatchObject({ samples: MINUTES, skipped: { samples_dropped: 0 } });
    expect((await post(a, 'commit')).status).toBe(200);
    const got = await rows(a, "SELECT ts, online FROM snapshots WHERE source = 'plan' ORDER BY ts");
    expect(got.map((r) => r.online)).toEqual(expected);
    expect(got[0].ts).toBe(start / 1000);
    expect(await rows(a, "SELECT COUNT(*) AS n FROM snapshot_backends WHERE source = 'plan'")).toEqual([{ n: 2 * MINUTES }]);
    // with the proxy's samples, the network's count is the proxy's (its highest in the minute)
    await stage(true);
    expect((await post(a, 'commit')).status).toBe(200);
    expect(await rows(a, "SELECT COUNT(*) AS n, MIN(online) AS lo, MAX(online) AS hi FROM snapshots WHERE source = 'plan'"))
      .toEqual([{ n: MINUTES, lo: 60, hi: 60 }]);
  });
  it('imports a big file with the indexes off, and puts them back exactly as they were', async () => {
    const a = await makeServer('imp-big');
    await tracked(a);
    expect((await post(a, 'stage', { step: 'begin', info: { file: 'big.db', servers: [] } })).status).toBe(200);
    const N = 50_000; // BULK_SESSIONS in src/admin/imports/plan.js
    const indexes = () => rows(a, `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL
      AND tbl_name IN ('sessions', 'stints', 'deaths', 'import_mob_kills') ORDER BY name`);
    const before = await indexes();
    expect(before.map((i) => i.name)).toEqual(expect.arrayContaining(['sessions_end', 'sessions_uuid', 'stints_end', 'deaths_ts', 'import_mob_kills_hour']));
    // 500 players (one of them Alex, …0c1, whom mcstats knows), each with 100 sessions an hour apart, each with one death
    // and two mob kills, all before mcstats came
    await runInDurableObject(tenant(a), (_o, s) => {
      const sql = s.storage.sql;
      const uuid = (e) => `printf('00000000-0000-4000-8000-%012x', ${e})`;
      sql.exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 499)
        INSERT INTO import_stage_users (uuid, name, registered) SELECT ${uuid('i')}, 'p' || i, ? FROM n`, (T - 200 * 86400) * 1000);
      sql.exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ? - 1)
        INSERT INTO import_stage_sessions (uuid, backend, proxy, start_ms, end_ms, deaths, mob_kills, afk_ms, host)
        SELECT ${uuid('i % 500')}, '', 0, ? + (i / 500) * 3600000, ? + (i / 500) * 3600000 + 1800000, 1, 2, 0, NULL FROM n`,
      N, (T - 100 * 86400) * 1000, (T - 100 * 86400) * 1000);
      sql.exec("INSERT OR REPLACE INTO import_stage_info (key, value) VALUES ('rows', ?)", String(N + 500));
    });
    const pre = await (await post(a, 'preview')).json();
    expect(pre.preview).toMatchObject({ players: 500, players_known: 1, players_new: 499, sessions: N, deaths: N, mob_kills: 2 * N });
    expect((await post(a, 'commit')).status).toBe(200);
    expect(await indexes()).toEqual(before);
    expect(await rows(a, "SELECT COUNT(*) AS n FROM sessions WHERE source = 'plan'")).toEqual([{ n: N }]);
    expect(await rows(a, "SELECT COUNT(*) AS n FROM deaths WHERE source = 'plan' AND time_unknown = 1")).toEqual([{ n: N }]);
    expect(await rows(a, "SELECT COUNT(*) AS n FROM stints WHERE source = 'plan'")).toEqual([{ n: N }]);
    // and the dashboard's reads still find them through the indexes
    const plan = await rows(a, "EXPLAIN QUERY PLAN SELECT * FROM sessions WHERE uuid = '00000000-0000-4000-8000-000000000001' ORDER BY start_ts");
    expect(plan.map((r) => r.detail).join(' ')).toContain('sessions_uuid');
    expect((await post(a, 'remove')).status).toBe(200);
    expect(await rows(a, 'SELECT COUNT(*) AS n FROM sessions')).toEqual([{ n: 1 }]);
  });
  it('cancels, and refuses rows it can’t use', async () => {
    const a = await makeServer('imp-b');
    expect((await post(a, 'preview')).status).toBe(409);
    expect((await post(a, 'stage', { step: 'rows', kind: 'users', rows: [] })).status).toBe(409);
    await stagePlan(a);
    expect((await post(a, 'stage', { step: 'rows', kind: 'secrets', rows: [] })).status).toBe(400);
    expect((await post(a, 'stage', { step: 'rows', kind: 'users', rows: new Array(5001).fill([ALEX, 'Alex', 1]) })).status).toBe(400);
    // a backend this server doesn't have is a row skipped
    const r = await (await post(a, 'stage', { step: 'rows', kind: 'sessions', rows: [[ALEX, 'lobby', 0, Date.now() - 9e6, Date.now() - 8e6, 0, 0, 0, null]] })).json();
    expect(r).toMatchObject({ kept: 0, skipped: 1 });
    expect((await post(a, 'cancel')).status).toBe(200);
    expect(await rows(a, 'SELECT COUNT(*) AS n FROM import_stage_users')).toEqual([{ n: 0 }]);
    expect((await post(a, 'commit')).status).toBe(409);
  });

  it('is for this server’s owners and admins only', async () => {
    const a = await makeServer('imp-c');
    const b = await makeServer('imp-d');
    const admin = await invite(a, 'admin-imp@example.org', 'admin');
    const member = await invite(a, 'member-imp@example.org', 'member');
    const view = await viewerCookie(a);
    const routes = [
      ['GET', '/api/admin/import'], ['POST', '/api/admin/import/plan/stage'], ['POST', '/api/admin/import/plan/preview'],
      ['POST', '/api/admin/import/plan/commit'], ['POST', '/api/admin/import/plan/cancel'], ['POST', '/api/admin/import/plan/remove'],
      ['GET', '/api/admin/export/counts'], ['GET', '/api/admin/export/players'], ['GET', '/api/admin/export/deaths'],
    ];
    for (const [method, path] of routes) {
      const body = method === 'POST' ? { step: 'begin', info: {} } : undefined;
      for (const [who, cookie] of [['member', member], ['viewer', view], ['stranger', undefined], ['another server’s owner', b.cookie]]) {
        const res = await call(`/${a.slug}${path}`, { method, cookie, body });
        expect([401, 403], `${who} ${method} ${path}`).toContain(res.status);
      }
      expect([401, 403], `admin ${method} ${path}`).not.toContain((await call(`/${a.slug}${path}`, { method, cookie: admin, body })).status);
    }
    expect((await call(`/${a.slug}/api/admin/export/players`, { method: 'POST', cookie: admin, body: {} })).status).toBe(405);
    expect((await call(`/${a.slug}/api/admin/export/keys`, { cookie: admin })).status).toBe(404);
  });
});

describe('Export data', () => {
  it('pages through every item, marks Plan’s rows, writes Unknown, and never holds an email or a key', async () => {
    const a = await makeServer('exp-a');
    await tracked(a);
    await stagePlan(a);
    expect((await post(a, 'commit')).status).toBe(200);
    await runInDurableObject(tenant(a), (_o, s) => {
      const sql = s.storage.sql;
      for (let i = 0; i < 5100; i++) sql.exec("INSERT INTO chat (event_id, ts_ms, kind, name, uuid, text) VALUES (?, ?, 'chat', 'Alex', ?, ?)", `e${i}`, (T + 4000) * 1000 + i, ALEX, `hello ${i}`);
      sql.exec("INSERT INTO roster_email (season, email, ign) VALUES (1, 'secret-person@example.org', 'Alex')");
      sql.exec("INSERT INTO roster (season, ign, name, team) VALUES (1, 'Alex', 'Alex R.', 'red')");
    });
    const counts = await (await call(`/${a.slug}/api/admin/export/counts`, { cookie: a.cookie })).json();
    expect(counts.counts).toMatchObject({ players: 3, chat: 5100, sessions: 4 });
    const all = async (item, q = '') => {
      const out = [];
      let cursor = '';
      let cols;
      for (let i = 0; i < 20; i++) {
        const page = await (await call(`/${a.slug}/api/admin/export/${item}?cursor=${encodeURIComponent(cursor)}${q}`, { cookie: a.cookie })).json();
        cols = page.cols;
        out.push(...page.rows);
        if (!page.next) return { cols, rows: out, pages: i + 1 };
        cursor = page.next;
      }
      throw new Error('never ended');
    };
    const chat = await all('chat');
    expect(chat.rows).toHaveLength(5100);
    expect(chat.pages).toBe(2);
    const players = await all('players');
    expect(players.rows.map((r) => [r[0], r.at(-1)])).toEqual([['Alex', 'mcstats and Plan'], ['Gone', 'Plan'], ['Steve', 'Plan']]);
    expect(players.rows[0][5]).toBe('Lexi');
    const deaths = await all('deaths');
    const unknown = deaths.rows.find((r) => r[0] === 'Unknown');
    expect(unknown).toBeTruthy();
    expect(unknown.slice(4, 8)).toEqual(['Unknown', 'Unknown', 'Unknown', 'Unknown']);
    expect(unknown[1]).toMatch(/^during a session/);
    expect(unknown.at(-1)).toBe('Plan');
    const sessions = await all('sessions');
    expect(sessions.rows.filter((r) => r.at(-1) === 'Plan')).toHaveLength(3);
    const mobs = await all('mob_kills');
    expect(mobs.rows.reduce((n, r) => n + r[5], 0)).toBe(10);
    const days = await all('playtime_days');
    expect(days.rows.length).toBeGreaterThan(0);
    const activity = await all('activity');
    expect(activity.rows.filter((r) => r.at(-1) === 'Plan')).toHaveLength(60);
    let everything = '';
    for (const item of ['players', 'playtime', 'playtime_days', 'sessions', 'stints', 'deaths', 'mob_kills', 'chat', 'advancements', 'gear', 'teams', 'activity']) {
      everything += JSON.stringify(await all(item));
    }
    expect(everything).not.toContain('@example.org');
    expect(everything).not.toContain('mcs_');
    // a date range, and a range that's empty
    const some = await all('chat', `&from=${T + 4000}&to=${T + 4001}`);
    expect(some.rows).toHaveLength(1000);
    expect((await call(`/${a.slug}/api/admin/export/chat?from=10&to=5`, { cookie: a.cookie })).status).toBe(400);
  });
});

describe('the operator’s reads for a test server’s made-up history', () => {
  it('lists players and rows with the token, and nothing without it', async () => {
    const a = await makeServer('imp-ops');
    await tracked(a);
    const get = (path, token = env.OPS_TOKEN) => call(`/api/ops/servers/${a.slug}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    const players = await (await get('players')).json();
    expect(players).toMatchObject({ players: [{ uuid: ALEX, name: 'Alex' }], first_check: T + 3600, first_session: T + 3600 });
    const rows = await (await get('rows?table=sessions')).json();
    expect(rows.rows).toHaveLength(1);
    expect((await get('rows?table=user_perms')).status).toBe(200);
    expect(await (await get('rows?table=user_perms')).json()).toMatchObject({ error: expect.any(String) });
    for (const path of ['players', 'rows?table=sessions']) expect([401, 403, 404]).toContain((await get(path, 'wrong-token-0123456789abcdefghijklmnop')).status);
  });
});

describe('time nothing was recorded', () => {
  it('is a silence with no word of the server stopping; after “Server stopped” it’s offline', async () => {
    const { silences } = await import('../../src/stats/silences.js');
    const a = await makeServer('imp-gaps');
    const t0 = T;
    await runInDurableObject(tenant(a), (_o, s) => {
      const sql = s.storage.sql;
      const check = (ts) => sql.exec('INSERT INTO snapshots (ts, up, online, max, listed, afk) VALUES (?, 1, 1, 20, 1, 0)', ts);
      for (let ts = t0; ts < t0 + 3600; ts += 60) check(ts); // an hour
      for (let ts = t0 + 5400; ts < t0 + 7200; ts += 60) check(ts); // a crash: 30 minutes of nothing, then 30 minutes
      // a clean stop a minute after the last check, then a start 40 minutes later, then 20 more minutes of silence
      sql.exec("INSERT INTO chat (event_id, ts_ms, kind, text) VALUES ('s1', ?, 'server', 'Server stopped')", (t0 + 7200) * 1000);
      sql.exec("INSERT INTO chat (event_id, ts_ms, kind, text) VALUES ('s2', ?, 'server', 'Server started')", (t0 + 9600) * 1000);
      for (let ts = t0 + 10800; ts < t0 + 11400; ts += 60) check(ts);
    });
    const db = { prepare: (q) => ({ bind: (...args) => ({
      all: () => runInDurableObject(tenant(a), (_o, s) => ({ results: s.storage.sql.exec(q, ...args).toArray() })),
      first: () => runInDurableObject(tenant(a), (_o, s) => s.storage.sql.exec(q, ...args).toArray()[0] ?? null),
      run: () => runInDurableObject(tenant(a), (_o, s) => { s.storage.sql.exec(q, ...args); }),
    }) }) };
    const out = await silences(db, 0, 2 ** 40, t0 + 11400);
    expect(out.unrecorded).toEqual([[t0 + 3600, t0 + 5400], [t0 + 9600, t0 + 10800]]);
    expect(out.offline).toEqual([[t0 + 7200, t0 + 9600]]);
  });
});
