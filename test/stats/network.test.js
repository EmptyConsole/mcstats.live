// Networks (src/stats/backends.js): several Minecraft servers on one mcstats server, each a "backend" named by the mod's
// backend= line (X-MCS-Backend) or by a key of its own. What's recorded says which backend it came from, the pages
// can show one backend, and Admin → Network is for the server's admins, with keys for its owners only.
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { accountCookie, call, chatEvent, makeServer, newKey, ORIGIN, viewerCookie } from '../helpers.js';
import { migrate } from '../../src/core/schema.js';
import { parseCommand } from '../../src/stats/whisper.js';
import { backendConfig, cleanBackend } from '../../src/stats/backends.js';

const send = (token, path, body, backend) => SELF.fetch(`${ORIGIN}${path}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(backend != null && { 'X-MCS-Backend': backend }) },
  body: JSON.stringify(body),
});
const chat = (token, text, backend, extra) => send(token, '/api/ingest/chat', { events: [chatEvent(text, extra)] }, backend);
const online = (token, players, backend) => send(token, '/api/ingest/online', { players }, backend);
const network = (s, cookie = s.cookie) => call(`/${s.slug}/api/admin/network`, { cookie });
const act = (s, body, cookie = s.cookie) => call(`/${s.slug}/api/admin/network`, { method: 'POST', cookie, body });
const addMember = (s, email, role) => call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email, role } });
const STEVE = { uuid: '00000000-0000-4000-8000-000000000001', name: 'Steve' };
const ALEX = { uuid: '00000000-0000-4000-8000-000000000002', name: 'Alex' };

describe('backends', () => {
  it('a single server shows nothing of networks', async () => {
    const s = await makeServer('net-single');
    const key = await newKey(s);
    expect((await chat(key, 'hello')).status).toBe(200);
    const status = await (await call(`/${s.slug}/api/status`, { cookie: s.cookie })).json();
    expect(status.backends).toEqual([]);
    const n = await (await network(s)).json();
    expect(n.network).toBe(false);
    expect(n.backends.map((b) => b.id)).toEqual(['']);
  });

  it('records which backend sent what, with one shared key', async () => {
    const s = await makeServer('net-shared');
    const key = await newKey(s);
    expect((await online(key, [STEVE], 'lobby')).status).toBe(200);
    expect((await online(key, [ALEX], 'survival')).status).toBe(200);
    expect((await chat(key, 'from the lobby', 'lobby')).status).toBe(200);
    expect((await chat(key, 'from survival', 'survival', { name: 'Alex', uuid: ALEX.uuid })).status).toBe(200);

    const n = await (await network(s)).json();
    expect(n.network).toBe(true);
    expect(n.backends.map((b) => b.id).sort()).toEqual(['lobby', 'survival']);
    expect(n.backends.find((b) => b.id === 'lobby')).toMatchObject({ name: 'Lobby', up: true, online: 1, keyed: 'shared' });

    // the chat log says where each line came from, and shows one backend's lines when asked
    const all = await (await call(`/${s.slug}/api/chat`, { cookie: s.cookie })).json();
    expect(Object.fromEntries(all.messages.map((m) => [m.text, m.backend]))).toMatchObject({ 'from the lobby': 'lobby', 'from survival': 'survival' });
    const one = await (await call(`/${s.slug}/api/chat?backend=survival`, { cookie: s.cookie })).json();
    expect(one.messages.map((m) => m.text)).toEqual(['from survival']);

    // the page knows the backends, with how many are on each
    const status = await (await call(`/${s.slug}/api/status`, { cookie: s.cookie })).json();
    expect(status.backends.map((b) => [b.id, b.online]).sort()).toEqual([['lobby', 1], ['survival', 1]]);
  });

  it('tells the mod who came from another of the network’s servers, and nobody else', async () => {
    const s = await makeServer('net-moved');
    const key = await newKey(s);
    const moved = async (players, backend) => (await (await online(key, players, backend)).json()).moved;
    // (ages what a backend said, as if it had been said `secs` ago)
    const age = (secs) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (_o, state) => {
      const sql = state.storage.sql;
      for (const r of sql.exec('SELECT backend, gone FROM backend_online').toArray()) {
        const gone = r.gone && JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(r.gone)).map(([u, ts]) => [u, ts - secs])));
        sql.exec('UPDATE backend_online SET ts = ts - ?, gone = ? WHERE backend = ?', secs, gone, r.backend);
      }
    });
    expect(await moved([STEVE, ALEX], 'lobby')).toBeUndefined(); // joined the network
    expect(await moved([], 'survival')).toBeUndefined();

    // the new server's list comes before the old one's, and again when the mod sends it again
    expect(await moved([STEVE], 'survival')).toEqual([STEVE.uuid]);
    expect(await moved([STEVE], 'survival')).toEqual([STEVE.uuid]);
    // the old one's comes first
    expect(await moved([], 'lobby')).toBeUndefined();
    expect(await moved([STEVE, ALEX], 'survival')).toEqual([STEVE.uuid, ALEX.uuid]);

    // a server that stops sends its players on to another
    await age(70);
    await online(key, [STEVE], 'survival');
    await send(key, '/api/ingest/online', { players: [], stopping: true }, 'survival');
    expect(await moved([STEVE], 'lobby')).toEqual([STEVE.uuid]);

    // left the network and came back later, on another server or the same one
    await online(key, [], 'lobby');
    expect(await moved([STEVE], 'lobby')).toEqual([STEVE.uuid]); // (survival's minute isn't up)
    await online(key, [], 'lobby');
    await age(61);
    expect(await moved([STEVE], 'survival')).toBeUndefined();
    expect(await moved([ALEX], 'lobby')).toBeUndefined();
  });

  it('keeps what every server says at once one time, as the whole network’s', async () => {
    const s = await makeServer('net-notice');
    const key = await newKey(s);
    const notice = { id: 'notice-1984321', kind: 'system', name: null, uuid: null };
    for (const b of ['lobby', 'survival', 'creative']) expect((await chat(key, 'tracked by mcstats.live', b, notice)).status).toBe(200);
    await chat(key, 'Restarting soon', 'lobby', { kind: 'system', name: null, uuid: null });
    await chat(key, 'not a notice', 'lobby', { id: 'notice-1984322' }); // (what a player says is always its own server's)
    const all = await (await call(`/${s.slug}/api/chat`, { cookie: s.cookie })).json();
    expect(all.messages.map((m) => [m.text, m.backend])).toEqual([['tracked by mcstats.live', '*'], ['Restarting soon', 'lobby'], ['not a notice', 'lobby']]);
  });

  it('finds what the server itself said, on one server or all of them', async () => {
    const s = await makeServer('net-system');
    const key = await newKey(s);
    for (const b of ['lobby', 'survival']) await online(key, [], b);
    const nobody = { name: null, uuid: null };
    await chat(key, 'Restarting soon', 'lobby', { kind: 'system', ...nobody });
    await chat(key, 'Welcome back', 'survival', { kind: 'server', ...nobody });
    await chat(key, 'hello', 'lobby');
    await chat(key, 'Steve joined the game', 'lobby', { kind: 'join' });
    const found = async (q) => (await (await call(`/${s.slug}/api/chat/search?${q}`, { cookie: s.cookie })).json()).results?.map((m) => m.text).sort();
    expect(await found('kind=server')).toEqual(['Restarting soon', 'Welcome back']);
    expect(await found('kind=server&backend=lobby')).toEqual(['Restarting soon']);
    expect(await found('kind=server&q=welcome')).toEqual(['Welcome back']);
  });

  it('a single server is never told anyone moved', async () => {
    const s = await makeServer('net-unmoved');
    const key = await newKey(s);
    for (const players of [[STEVE], [], [STEVE]]) expect((await (await online(key, players)).json()).moved).toBeUndefined();
  });

  it('refuses a backend name it can’t use', async () => {
    const s = await makeServer('net-badname');
    const key = await newKey(s);
    const res = await chat(key, 'hi', 'Not A Name!');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ reason: 'backend' });
    expect(cleanBackend('Survival')).toBe('survival');
    expect(cleanBackend('lobby 1')).toBe(null);
    expect(cleanBackend('')).toBe('');
  });

  it('a locked key sends as its own backend, whatever the config says, and can be the only kind allowed', async () => {
    const s = await makeServer('net-locked');
    const shared = await newKey(s);
    // can't require locked keys before there are any
    expect((await act(s, { action: 'locked_only', on: true })).status).toBe(409);

    const made = await act(s, { action: 'key', id: 'creative' });
    expect(made.status, await made.clone().text()).toBe(200);
    const { key, config } = await made.json();
    expect(key).toMatch(/^mcs_/);
    expect(config).toContain(`token=${key}`);
    expect(config).toMatch(/^backend=creative$/m);

    // a wrong backend= line doesn't matter with a locked key
    expect((await chat(key, 'built a house', 'lobby')).status).toBe(200);
    const lines = await (await call(`/${s.slug}/api/chat`, { cookie: s.cookie })).json();
    expect(lines.messages.find((m) => m.text === 'built a house').backend).toBe('creative');
    const n = await (await network(s)).json();
    expect(n.backends.find((b) => b.id === 'creative')).toMatchObject({ keyed: 'locked', key: { created_at: expect.any(Number) } });

    // the shared key still works until only locked keys are allowed
    expect((await chat(shared, 'still here', 'lobby')).status).toBe(200);
    expect((await act(s, { action: 'locked_only', on: true })).status).toBe(200);
    expect((await chat(shared, 'shut out', 'lobby')).status).toBeGreaterThanOrEqual(400);
    expect((await chat(key, 'still in')).status).toBe(200);

    // a new key stops the old one; removing it stops that one too
    const again = await (await act(s, { action: 'key', id: 'creative' })).json();
    expect((await chat(key, 'old key')).status).toBeGreaterThanOrEqual(400);
    expect((await chat(again.key, 'new key')).status).toBe(200);
    expect((await act(s, { action: 'revoke', id: 'creative' })).status).toBe(200);
    expect((await chat(again.key, 'gone')).status).toBeGreaterThanOrEqual(400);

    // making a key for the whole server (setup) leaves the backends' keys alone
    const third = await (await act(s, { action: 'key', id: 'creative' })).json();
    expect((await act(s, { action: 'locked_only', on: false })).status).toBe(200);
    await newKey(s);
    expect((await chat(third.key, 'kept')).status).toBe(200);
  });

  it('names, colours, hiding and forgetting', async () => {
    const s = await makeServer('net-names');
    const key = await newKey(s);
    await online(key, [STEVE], 'lobby');
    await online(key, [ALEX], 'survival');
    expect((await act(s, { action: 'rename', id: 'survival', name: 'Survival SMP' })).status).toBe(200);
    expect((await act(s, { action: 'color', id: 'survival', color: '#123456' })).status).toBe(200);
    expect((await act(s, { action: 'color', id: 'survival', color: 'red' })).status).toBe(400);
    let n = await (await network(s)).json();
    expect(n.backends.find((b) => b.id === 'survival')).toMatchObject({ name: 'Survival SMP', color: '#123456' });

    // a hidden backend isn't one of the network's on the pages: with one left, it's a single server again
    expect((await act(s, { action: 'hide', id: 'lobby', hidden: true })).status).toBe(200);
    n = await (await network(s)).json();
    expect(n.network).toBe(false);
    const status = await (await call(`/${s.slug}/api/status`, { cookie: s.cookie })).json();
    expect(status.backends).toEqual([]);

    // added by hand (to make its key first), then forgotten
    expect((await act(s, { action: 'add', id: 'Bad Name' })).status).toBe(400);
    expect((await act(s, { action: 'add', id: 'skyblock', name: 'Skyblock' })).status).toBe(200);
    expect((await act(s, { action: 'add', id: 'skyblock' })).status).toBe(409);
    expect((await act(s, { action: 'forget', id: 'skyblock' })).status).toBe(200);
    n = await (await network(s)).json();
    expect(n.backends.some((b) => b.id === 'skyblock')).toBe(false);
  });

  it('an admin switches the top bar’s tint off and on, and the page is told', async () => {
    const s = await makeServer('net-tint');
    const key = await newKey(s);
    await online(key, [STEVE], 'lobby');
    await online(key, [ALEX], 'survival');
    const page = async () => JSON.parse((await (await call(`/${s.slug}`, { cookie: s.cookie })).text()).match(/window\.MCS=(\{.*?\});?<\/script>/s)[1]);
    expect((await (await network(s)).json()).tint).toBe(true);
    expect((await page()).network_tint).toBe(true);
    // a member can't
    expect((await addMember(s, 'tint-member@example.org', 'member')).status).toBe(200);
    expect((await act(s, { action: 'tint', on: false }, await accountCookie('tint-member@example.org'))).status).toBe(403);
    expect((await page()).network_tint).toBe(true);

    expect((await addMember(s, 'tint-admin@example.org', 'admin')).status).toBe(200);
    const admin = await accountCookie('tint-admin@example.org');
    const off = await act(s, { action: 'tint', on: false }, admin);
    expect(off.status).toBe(200);
    expect((await off.json()).tint).toBe(false);
    expect((await page()).network_tint).toBe(false);
    expect((await act(s, { action: 'tint', on: true }, admin)).status).toBe(200);
    expect((await page()).network_tint).toBe(true);
  });

  it('one backend’s hours in a finished season stop where the season did', async () => {
    const s = await makeServer('net-hours');
    const end = Math.floor(Date.now() / 3600e3) * 3600 - 10 * 3600;
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => {
      o.put('SEASON2_START', new Date(end * 1000).toISOString());
      o.put('CURRENT_SEASON', '2');
      o.load();
      for (const ts of [end - 1800, end + 600]) st.storage.sql.exec("INSERT INTO snapshot_backends (backend, ts, online) VALUES ('lobby', ?, 1)", ts);
    });
    const hours = async (n) => (await (await call(`/${s.slug}/api/hourly?season=${n}&backend=lobby`, { cookie: s.cookie })).json()).rows.map((r) => r[0]);
    expect(await hours(1)).toEqual([end - 3600]);
    expect(await hours(2)).toEqual([end]);
  });

  it('counts one server’s own players, time, weeks and newcomers when it’s the one picked', async () => {
    const s = await makeServer('net-one');
    const now = Math.floor(Date.now() / 1000), D = 86400, M = 60;
    const u = (n) => `00000000-0000-4000-8000-0000000000f${n}`;
    const tenant = env.TENANT.get(env.TENANT.idFromName(s.id));
    await runInDurableObject(tenant, (_o, st) => {
      const sql = st.storage.sql;
      for (const b of ['lobby', 'survival']) sql.exec('INSERT INTO backends (id, first_seen, last_seen) VALUES (?, ?, ?)', b, now - 500 * D, now);
      // [player, server, ended this long ago, minutes]
      const on = [
        ['Old', 'survival', 450 * D, 60], ['Old', 'survival', 2 * D, 30], // on survival long before this year
        ['Mover', 'lobby', 40 * D, 60], ['Mover', 'survival', 3 * D, 20], // on the network for weeks, new to survival
        ['Lobbyist', 'lobby', 1 * D, 120], // never on survival
        ['Hidden', 'survival', 2 * D, 600],
        ['Before', 'survival', 10 * D, 10], // the week before
      ];
      const ids = [...new Set(on.map(([n]) => n))];
      ids.forEach((n, i) => sql.exec('INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', u(i), n,
        Math.min(...on.filter(([x]) => x === n).map(([, , ago, m]) => now - ago - m * M))));
      for (const [n, b, ago, m] of on) {
        for (const [t, col] of [['sessions', ''], ['stints', 'backend, ']]) {
          sql.exec(`INSERT INTO ${t} (${col}uuid, start_ts, end_ts) VALUES (${col ? `'${b}', ` : ''}?, ?, ?)`, u(ids.indexOf(n)), now - ago - m * M, now - ago - M);
        }
      }
      sql.exec("INSERT INTO hidden_players (name) VALUES ('Hidden')");
      for (const [i, b] of ['lobby', 'survival', 'survival'].entries()) {
        sql.exec("INSERT INTO deaths (id, ts_ms, victim, killer, cause, backend) VALUES (?, ?, 'Old', 'Mover', 'melee', ?)", 900 + i, (now - D) * 1000, b);
      }
      const hour = Math.floor((now - D) / 3600) * 3600;
      sql.exec("INSERT INTO backend_mob_hours (backend, hour_ts, uuid, mob_kills) VALUES ('lobby', ?1, ?2, 5), ('survival', ?1, ?2, 7)", hour, u(0));
      sql.exec('INSERT INTO stat_hours (hour_ts, uuid, mob_kills) VALUES (?, ?, 12)', hour, u(0));
    });
    const get = async (path) => (await (await call(`/${s.slug}/api/${path}`, { cookie: s.cookie })).json());

    const all = await get('status'), one = await get('status?backend=survival');
    expect(all.players_total).toBe(4);
    expect(one).toMatchObject({ players_total: 3, players_recent: { '30d': 3, '7d': 2, '1d': 0 }, played_minutes: 60 + 30 + 20 + 10 });
    expect(one.backends).toEqual(all.backends); // (the rest is still the whole network's)
    expect((await get('status?backend=lobby')).played_minutes).toBe(60 + 120);
    // one it doesn't have is no filter, and nothing is kept for it
    expect((await get('status?backend=nowhere')).players_total).toBe(4);

    expect((await get('insights')).week.now).toMatchObject({ players: 3, new: 1, kills: 3, deaths: 3, mob_kills: 12 });
    const ins = await get('insights?backend=survival');
    expect(ins.week.now).toEqual({ players: 2, new: 1, sessions: 2, secs: 50 * M, kills: 2, deaths: 2, mob_kills: 7 });
    expect(ins.week.before).toMatchObject({ players: 1, new: 1, sessions: 1, secs: 10 * M, kills: 0, mob_kills: null });
    expect(ins.days.reduce((n, d) => n + d.new, 0)).toBe(2); // Mover and Before: Old was on it before the year read
    expect(ins.days.reduce((n, d) => n + d.players, 0)).toBeGreaterThanOrEqual(3);
    expect((await get('insights?backend=nowhere')).week.now.players).toBe(3);
    const kept = await runInDurableObject(tenant, (_o, st) => st.storage.sql.exec("SELECT key FROM cache WHERE key LIKE '%nowhere%'").toArray());
    expect(kept).toEqual([]);
  });

  it('one server’s totals keep to its own season', async () => {
    const s = await makeServer('net-one-season');
    const now = Math.floor(Date.now() / 1000), D = 86400;
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => {
      const sql = st.storage.sql;
      // season 2 is survival's only: the lobby carries on in season 1
      o.put('SEASON2_START', new Date((now - 5 * D) * 1000).toISOString());
      o.put('SEASON2_BACKEND', 'survival');
      o.put('CURRENT_SEASON', '2');
      o.load();
      for (const b of ['lobby', 'survival']) sql.exec('INSERT INTO backends (id, first_seen, last_seen) VALUES (?, ?, ?)', b, now - 20 * D, now);
      sql.exec("INSERT INTO players (uuid, name, first_seen) VALUES (?, 'Steve', ?)", STEVE.uuid, now - 10 * D);
      for (const b of ['lobby', 'survival']) for (const ago of [10 * D, 2 * D]) sql.exec('INSERT INTO stints (uuid, backend, start_ts, end_ts) VALUES (?, ?, ?, ?)', STEVE.uuid, b, now - ago, now - ago + 540);
      sql.exec("INSERT INTO snapshot_backends (backend, ts, online) VALUES ('survival', ?, 3), ('survival', ?, 9)", now - 10 * D, now - 2 * D);
    });
    const st = async (n, b) => (await (await call(`/${s.slug}/api/status?season=${n}&backend=${b}`, { cookie: s.cookie })).json());
    expect(await st(2, 'survival')).toMatchObject({ played_minutes: 10, players_total: 1 });
    expect(await st(2, 'lobby')).toMatchObject({ played_minutes: 20 });
    expect(await st(1, 'survival')).toMatchObject({ played_minutes: 10, players_recent: null, peak_ever: 3 });
  });

  it('gives everyone’s time on each server that isn’t hidden, for the chart by server', async () => {
    const s = await makeServer('net-stints');
    const now = Math.floor(Date.now() / 1000);
    const read = async (cookie = s.cookie) => call(`/${s.slug}/api/stints?from=${now - 7200}&to=${now}`, { cookie });
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => {
      const sql = st.storage.sql;
      sql.exec("INSERT INTO players (uuid, name, first_seen) VALUES (?, 'Steve', ?)", STEVE.uuid, now - 7200);
      sql.exec("INSERT INTO backends (id, first_seen) VALUES ('lobby', 1)");
      sql.exec("INSERT INTO stints (uuid, backend, start_ts, end_ts) VALUES (?1, 'lobby', ?2, ?3), (?1, 'survival', ?3, ?4), (?1, 'old', ?4, ?4)", STEVE.uuid, now - 3600, now - 1800, now - 600);
    });
    expect((await (await read()).json()).rows).toEqual([]); // one server: not a network
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => {
      st.storage.sql.exec("INSERT INTO backends (id, first_seen, hidden) VALUES ('survival', 2, 0), ('old', 3, 1)");
    });
    expect((await (await read()).json()).rows.map((r) => r.slice(1))).toEqual([
      ['Steve', now - 3600, now - 1800, 'lobby'], ['Steve', now - 1800, now - 600, 'survival']]);
    // the servers anyone has been on this season come along, whatever the time asked for
    const early = await (await call(`/${s.slug}/api/stints?from=${now - 7200}&to=${now - 7000}`, { cookie: s.cookie })).json();
    expect([early.rows, early.backends.sort()]).toEqual([[], ['lobby', 'survival']]);
    expect((await read(null)).status).toBe(401);
    expect((await read(await accountCookie('stranger@example.org'))).status).toBe(401);
  });

  it('counts mob kills on each server by its own totals, so moving between them adds none', async () => {
    const s = await makeServer('net-mobs');
    const key = await newKey(s);
    const says = async (backend, mob_kills) => expect((await send(key, '/api/ingest/online', { players: [STEVE], stats: [{ uuid: STEVE.uuid, mined: 0, placed: 0, mob_kills }] }, backend)).status).toBe(200);
    const kills = async (q = '', cookie = s.cookie) => (await (await call(`/${s.slug}/api/mobkills${q}`, { cookie })).json()).rows.reduce((n, [, k]) => n + k, 0);
    await online(key, [], 'lobby');
    await online(key, [], 'survival');
    await says('survival', 1000); // where they start on each
    await says('lobby', 5);
    await says('survival', 1003); // three more there, not 998
    await says('lobby', 5);
    await says('survival', 1003);
    await says('lobby', 7);
    expect([await kills(), await kills('?backend=survival'), await kills('?backend=lobby'), await kills('?backend=creative')]).toEqual([5, 3, 2, 0]);
    // statistics shared between the servers: what was counted on one isn't counted again on the other
    await says('survival', 1010);
    await says('lobby', 1010);
    await says('survival', 1020);
    await says('lobby', 1021);
    expect([await kills('?backend=survival'), await kills('?backend=lobby')]).toEqual([20, 3]);
    // which servers have any in the time asked for
    const having = async (q = '') => (await (await call(`/${s.slug}/api/mobkills${q}`, { cookie: s.cookie })).json()).backends.sort();
    expect(await having()).toEqual(['lobby', 'survival']);
    expect(await having('?backend=lobby')).toEqual(['lobby', 'survival']);
    expect(await having(`?from=1000&to=${Math.floor(Date.now() / 1000) - 86400}`)).toEqual(['lobby', 'survival']); // (this season, not only then)
    expect((await call(`/${s.slug}/api/mobkills?backend=survival`)).status).toBe(401);
  });

  it('adds up a player’s blocks from every server, unless the servers share them, or shows the picked one’s', async () => {
    const U = '00000000-0000-4000-8000-0000000000f8';
    const s = await makeServer('net-blocks');
    const key = await newKey(s);
    const send = (backend, mined, placed, uuid = U, name = 'Mover') => SELF.fetch(`${ORIGIN}/api/ingest/online`, { method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-MCS-Backend': backend },
      body: JSON.stringify({ players: [{ uuid, name }], stats: [{ uuid, mined, placed, mob_kills: 0 }] }) });
    const tenant = (fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => fn(st.storage.sql));
    const midnight = Math.floor(Date.now() / 1000) - 3 * 3600;
    const blocks = async (q = '') => {
      await tenant((sql) => sql.exec('DELETE FROM cache'));
      return (await (await call(`/${s.slug}/api/player/${U}?today=${midnight}${q}`, { cookie: s.cookie })).json()).blocks;
    };
    for (const b of ['survival', 'lobby', 'creative']) await send(b, 0, 0, '00000000-0000-4000-8000-0000000000f9', 'Other');
    await tenant((sql) => sql.exec("INSERT OR IGNORE INTO players (uuid, name, first_seen) VALUES (?, 'Mover', 1)", U));
    await send('survival', 5000, 100);
    await send('lobby', 7, 0);
    await send('survival', 5010, 100);
    await send('lobby', 9, 1);
    expect(await blocks()).toMatchObject({ mined: 5019, placed: 101, mined_today: 12, placed_today: 1 });
    expect(await blocks('&backend=survival')).toMatchObject({ mined: 5010, placed: 100, mined_today: 10, placed_today: 0 });
    expect(await blocks('&backend=lobby')).toMatchObject({ mined: 9, placed: 1, mined_today: 2, placed_today: 1 });
    expect(await blocks('&backend=creative')).toBeNull();
    // and who has mined the most, on all of them and on each
    await tenant((sql) => sql.exec("INSERT OR IGNORE INTO players (uuid, name, first_seen) VALUES ('00000000-0000-4000-8000-0000000000f7', 'Alt', 1)"));
    await send('lobby', 30, 0, '00000000-0000-4000-8000-0000000000f7', 'Alt');
    const top = async (q = '') => {
      await tenant((sql) => sql.exec('DELETE FROM cache'));
      const r = await (await call(`/${s.slug}/api/blocks/top${q}`, { cookie: s.cookie })).json();
      return [r.players.map((p) => [p.name, p.mined]), r.servers.sort()];
    };
    expect(await top()).toEqual([[['Mover', 5019], ['Alt', 30]], ['lobby', 'survival']]);
    expect((await top('?backend=lobby'))[0]).toEqual([['Alt', 30], ['Mover', 9]]);
    expect((await top('?backend=creative'))[0]).toEqual([]);
    expect((await call(`/${s.slug}/api/blocks/top`)).status).toBe(401);
    // an account merged with another counts with it, and a hidden player isn't there
    await tenant((sql) => sql.exec("INSERT INTO player_aliases (alias, name) VALUES ('Alt', 'Mover')"));
    expect((await top())[0]).toEqual([['Mover', 5049]]);
    await tenant((sql) => sql.exec("INSERT INTO hidden_players (name) VALUES ('Mover')"));
    expect((await top())[0]).toEqual([]);
    await tenant((sql) => { sql.exec('DELETE FROM hidden_players'); sql.exec('DELETE FROM player_aliases'); });
    // a hidden server's aren't part of it
    await tenant((sql) => sql.exec("UPDATE backends SET hidden = 1 WHERE id = 'lobby'"));
    expect((await blocks()).mined).toBe(5010);
    await tenant((sql) => sql.exec("UPDATE backends SET hidden = 0 WHERE id = 'lobby'"));
    // servers that share the statistics send the same count on, from wherever it got to
    await tenant((sql) => sql.exec('DELETE FROM backend_stats'));
    await send('survival', 6000, 200);
    await send('lobby', 6001, 200);
    await send('survival', 6005, 201);
    expect(await blocks()).toMatchObject({ mined: 6005, placed: 201 });
  });

  it('sets one network’s miscounted hours aside, and nobody else’s', async () => {
    const after = async (slug, ids) => {
      const s = await makeServer(slug);
      return runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => {
        const sql = st.storage.sql;
        for (const id of ids) sql.exec('INSERT INTO backends (id, first_seen) VALUES (?, 1)', id);
        sql.exec("INSERT INTO stat_hours (hour_ts, uuid, mined, mob_kills) VALUES (3600, 'a', 9, 900), (7200, 'a', 9, 800)");
        sql.exec("INSERT INTO backend_mob_hours (backend, hour_ts, uuid, mob_kills) VALUES ('lobby', 7200, 'a', 2), ('survival', 7200, 'a', 3)");
        sql.exec("UPDATE _meta SET value = '28' WHERE key = 'schema_version'");
        migrate(st.storage);
        const kept = sql.exec("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'stat_hours_v28'").one().n ? sql.exec('SELECT COUNT(*) AS n FROM stat_hours_v28').one().n : null;
        return [sql.exec('SELECT hour_ts, mined, mob_kills FROM stat_hours ORDER BY hour_ts').toArray().map((r) => Object.values(r)), kept];
      });
    };
    const six = ['lobby', 'practice', 'lifesteal', 'genblock', 'survival', 'creative'];
    expect(await after('net-aside', six)).toEqual([[[7200, 0, 5]], 2]);
    expect(await after('net-other', ['lobby', 'survival'])).toEqual([[[3600, 9, 900], [7200, 9, 800]], null]);
  });

  it('is for the server’s admins, and keys for its owners', async () => {
    const s = await makeServer('net-who');
    const key = await newKey(s);
    await online(key, [STEVE], 'lobby');
    // in with the password only, a stranger's account, a member: no
    expect((await network(s, await viewerCookie(s))).status).toBe(403);
    expect([401, 403]).toContain((await network(s, await accountCookie('stranger@example.org'))).status);
    expect((await addMember(s, 'member@example.org', 'member')).status).toBe(200);
    const member = await accountCookie('member@example.org');
    expect((await network(s, member)).status).toBe(403);
    expect((await act(s, { action: 'rename', id: 'lobby', name: 'x' }, member)).status).toBe(403);
    // an admin sees it and names things, but doesn't make or remove keys or change which keys work
    expect((await addMember(s, 'admin@example.org', 'admin')).status).toBe(200);
    const admin = await accountCookie('admin@example.org');
    const seen = await (await network(s, admin)).json();
    expect(seen.can_keys).toBe(false);
    expect((await act(s, { action: 'rename', id: 'lobby', name: 'Hub' }, admin)).status).toBe(200);
    expect((await act(s, { action: 'key', id: 'lobby' }, admin)).status).toBe(403);
    expect((await act(s, { action: 'revoke', id: 'lobby' }, admin)).status).toBe(403);
    expect((await act(s, { action: 'locked_only', on: false }, admin)).status).toBe(403);
    // and nobody sets LOCKED_KEYS through the server's settings
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { LOCKED_KEYS: '1', settings: { LOCKED_KEYS: '1' } } });
    expect((await (await network(s)).json()).locked_only).toBe(false);
  });

  it('another server’s key can’t send as this one’s backend', async () => {
    const a = await makeServer('net-iso-a');
    const b = await makeServer('net-iso-b');
    await newKey(a);
    const bKey = await newKey(b);
    const made = await (await act(a, { action: 'key', id: 'survival' })).json();
    // B's key with A's backend's name only ever reaches B
    expect((await chat(bKey, 'from b', 'survival')).status).toBe(200);
    const aLines = await (await call(`/${a.slug}/api/chat`, { cookie: a.cookie })).json();
    expect(aLines.messages.some((m) => m.text === 'from b')).toBe(false);
    // and A's locked key never reaches B
    expect((await chat(made.key, 'from a')).status).toBe(200);
    const bLines = await (await call(`/${b.slug}/api/chat`, { cookie: b.cookie })).json();
    expect(bLines.messages.some((m) => m.text === 'from a')).toBe(false);
  });
});

describe('setting up a network before anything has been sent', () => {
  it('names the server set up first before it has sent anything, and gives each other server its own file', async () => {
    const s = await makeServer('net-wizard');
    // nothing sent yet: naming the unnamed backend makes it
    let st = await (await act(s, { action: 'rename', id: '', name: 'Lobby' })).json();
    expect(st.backends.find((b) => b.id === '')).toMatchObject({ name: 'Lobby', unnamed: true });
    // an empty name for a backend that isn't there yet is still refused
    expect((await act(s, { action: 'rename', id: 'nope', name: '' })).status).toBe(404);
    const made = await (await act(s, { action: 'key', id: 'survival' })).json();
    expect(made.config).toMatch(/^backend=survival$/m);
    st = await (await act(s, { action: 'rename', id: 'survival', name: 'Survival' })).json();
    expect(st.network).toBe(true);
    expect(st.backends.map((b) => [b.id, b.name])).toEqual([['', 'Lobby'], ['survival', 'Survival']]);
  });

  it('setup stays on linking, whatever has been done, until the mod has sent something; opening the page finishes it', async () => {
    const s = await makeServer('net-steps', { linked: false });
    const key = await newKey(s);
    const state = async () => (await call(`/api/site/servers/${s.slug}`, { cookie: s.cookie })).json();
    const open = () => call(`/api/site/servers/${s.slug}/open`, { method: 'POST', cookie: s.cookie, body: {} });
    expect(await state()).toMatchObject({ step: 3, linked: false, finished: false });
    expect((await open()).status).toBe(409);
    await call(`/api/site/servers/${s.slug}/step`, { method: 'POST', cookie: s.cookie, body: { step: 5 } });
    expect(await state()).toMatchObject({ step: 3, finished: false });
    await online(key, [STEVE]);
    expect(await state()).toMatchObject({ step: 4, linked: true, finished: false });
    expect((await open()).status).toBe(200);
    await call(`/api/site/servers/${s.slug}/step`, { method: 'POST', cookie: s.cookie, body: { step: 4 } }); // the mod downloaded again
    await newKey(s);
    expect(await state()).toMatchObject({ step: 4, finished: true });
  });
});

describe('a test network made by the site’s operator (src/site/ops.js)', () => {
  const ops = (path, body, token = env.OPS_TOKEN) => call(`/api/ops${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body });
  it('makes the server with its admins, a mod key, and takes a network’s history', async () => {
    // without the operator's token there's nothing here
    expect((await ops('/servers', { slug: 'net-ops', owner: 'o@example.org', password: 'a-long-password' }, 'wrong-token-0123456789abcdefghijklmnop')).status).toBe(404);
    const made = await ops('/servers', { slug: 'net-ops', name: 'test', owner: 'o@example.org', password: 'a-long-password', admins: ['helper@example.org'] });
    expect(made.status, await made.clone().text()).toBe(200);
    const s = { slug: 'net-ops' };
    const helper = await accountCookie('helper@example.org');
    expect((await call('/net-ops/api/admin/network', { cookie: helper })).status).toBe(200);
    expect((await (await call('/net-ops/api/admin/network', { cookie: helper })).json()).can_keys).toBe(false);
    const owner = await accountCookie('o@example.org');
    expect((await (await call('/net-ops/api/admin/network', { cookie: owner })).json()).can_keys).toBe(true);

    const k = await ops('/servers/net-ops/key', {});
    expect(k.status).toBe(200);
    const { key } = await k.json();
    expect((await online(key, [STEVE], 'survival')).status).toBe(200);
    const imp = await ops('/servers/net-ops/import', { table: 'stints', columns: ['uuid', 'backend', 'start_ts', 'end_ts'], rows: [[STEVE.uuid, 'lobby', 1, 2]] });
    expect(imp.status, await imp.clone().text()).toBe(200);
    expect((await ops('/servers/net-ops/import', { table: 'api_keys', columns: ['key_hash'], rows: [['x']] })).status).toBe(400);
    expect(s.slug).toBe('net-ops');
  });
});

describe('web chat on a network', () => {
  it('/to sends to one server', () => {
    const net = ['lobby', 'survival'];
    expect(parseCommand('/to survival hello there', net)).toMatchObject({ to: 'survival', text: 'hello there' });
    expect(parseCommand('/to Survival hi', net)).toMatchObject({ to: 'survival', text: 'hi' });
    expect(parseCommand('/to nowhere hi', net).error).toMatch(/nowhere/);
    expect(parseCommand('/to survival', net).error).toBeTruthy();
    // on a single server /to isn't a command
    expect(parseCommand('/to survival hi', []).to).toBeUndefined();
  });

  // one backend's mod, connected for web chat: what it's told to say, and it says yes to everything
  async function mod(key, backend) {
    const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': 'mcstats-chat/2.38.0 (Minecraft 1.21.11; Paper)', 'X-MCS-Backend': backend } });
    expect(res.status).toBe(101);
    const said = [];
    const ws = res.webSocket;
    ws.addEventListener('message', (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type !== 'say') return;
      said.push(m);
      ws.send(JSON.stringify({ type: 'ack', id: m.id, ok: true }));
    });
    ws.accept();
    return { said, ws };
  }

  it('sends to the server picked on the Chat log, and to all of them only from an admin', async () => {
    const s = await makeServer('net-send');
    const key = await newKey(s);
    for (const b of ['lobby', 'survival']) await online(key, [], b);
    const lobby = await mod(key, 'lobby'), survival = await mod(key, 'survival');
    expect((await addMember(s, 'net-steve@example.org', 'member')).status).toBe(200);
    const linked = await call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'config.save', emails: [{ email: 'net-steve@example.org', ign: 'Steve' }] } });
    expect(linked.status, await linked.clone().text()).toBe(200);
    const steve = await accountCookie('net-steve@example.org');
    const say = (cookie, body) => call(`/${s.slug}/api/chat/send`, { method: 'POST', cookie, body });
    const who = async (cookie) => (await call(`/${s.slug}/api/chat/me`, { cookie })).json();
    expect(await who(steve)).toMatchObject({ ign: 'Steve', broadcast: false, links: { lobby: true, survival: true } });
    expect(await who(s.cookie)).toMatchObject({ admin: true, broadcast: true });

    // a member's goes to the one server they picked
    expect((await say(steve, { text: 'hi survival', backend: 'survival' })).status).toBe(200);
    expect(survival.said.map((m) => m.text)).toEqual(['hi survival']);
    expect(lobby.said).toEqual([]);
    // never to all of them, asked for or not, nor to one there isn't
    for (const backend of ['*', undefined, null]) {
      const no = await say(steve, { text: 'hi everyone', backend });
      expect(no.status).toBe(403);
      expect(await no.json()).toMatchObject({ reason: 'server', error: expect.stringContaining('Select a server') });
    }
    expect((await say(steve, { text: 'hi', backend: 'nowhere' })).status).toBe(400);
    expect((await say(s.cookie, { text: 'hi', backend: 'nowhere' })).status).toBe(400);
    expect(lobby.said).toEqual([]);
    expect(survival.said.length).toBe(1);

    // an admin's goes to every one, and only one of them logs it
    expect((await say(s.cookie, { text: 'restarting soon', backend: '*' })).status).toBe(200);
    expect([lobby, survival].map((m) => m.said.at(-1))).toMatchObject([{ text: 'restarting soon', admin: true }, { text: 'restarting soon', admin: true }]);
    expect([lobby, survival].filter((m) => m.said.at(-1).log === false).length).toBe(1);

    // the one copy that's logged shows on each server's chat, as a line from all of them; the same words later are only its own
    await chat(key, 'restarting soon', 'lobby', { via: 'admin', name: 'Admin', uuid: null });
    await chat(key, 'restarting soon', 'lobby', { via: 'admin', name: 'Admin', uuid: null });
    const read = async (q) => (await (await call(`/${s.slug}/api/chat${q}`, { cookie: s.cookie })).json()).messages.map((m) => m.backend);
    expect(await read('')).toEqual(['*', 'lobby']);
    expect(await read('?backend=survival')).toEqual(['*']);
    expect(await read('?backend=lobby')).toEqual(['*', 'lobby']);
    lobby.ws.close(); survival.ws.close();
  });

  it('asks an admin before a message goes to every server, until they or another admin say not to', async () => {
    const s = await makeServer('net-ask');
    const key = await newKey(s);
    const ask = async (cookie) => (await (await call(`/${s.slug}/api/chat/me`, { cookie })).json()).broadcast_ask;
    const set = (cookie, body) => call(`/${s.slug}/api/chat/broadcast-ask`, { method: 'POST', cookie, body });
    const page = async () => (await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json()).broadcast;
    expect(await ask(s.cookie)).toBeUndefined(); // (a single server has nothing to ask about)
    expect(await page()).toBe(null);
    for (const b of ['lobby', 'survival']) await online(key, [], b);
    await addMember(s, 'ask-admin@example.org', 'admin');
    await addMember(s, 'ask-member@example.org', 'member');
    const other = await accountCookie('ask-admin@example.org'), member = await accountCookie('ask-member@example.org');
    expect([await ask(s.cookie), await ask(other), await ask(member)]).toEqual([true, true, undefined]);
    expect(await page()).toEqual({ ask: true });

    // for the one account
    expect((await set(other, { ask: false })).status).toBe(200);
    expect([await ask(s.cookie), await ask(other)]).toEqual([true, false]);
    // for every admin, whatever they picked before, and the ones added later
    expect((await set(s.cookie, { ask: true, all: true })).status).toBe(200);
    expect([await ask(s.cookie), await ask(other)]).toEqual([true, true]);
    expect((await set(s.cookie, { ask: false, all: true })).status).toBe(200);
    await addMember(s, 'ask-late@example.org', 'admin');
    expect([await ask(s.cookie), await ask(other), await ask(await accountCookie('ask-late@example.org'))]).toEqual([false, false, false]);
    expect((await set(other, { ask: true })).status).toBe(200);
    expect([await ask(s.cookie), await ask(other)]).toEqual([false, true]);

    // only an admin's to change
    for (const body of [{ ask: false }, { ask: false, all: true }]) {
      expect((await set(member, body)).status).toBe(403);
      expect((await set(await viewerCookie(s), body)).status).toBe(403);
      expect((await set(undefined, body)).status).toBe(401);
    }
    expect((await set(s.cookie, { ask: 'no' })).status).toBe(400);
  });

  it('counts what’s unread on the server being looked at', async () => {
    const s = await makeServer('net-unread');
    const key = await newKey(s);
    for (const b of ['lobby', 'survival']) await online(key, [], b);
    await chat(key, 'one', 'lobby');
    await chat(key, 'two', 'survival');
    await chat(key, 'three', 'survival');
    const unread = async (q) => (await (await call(`/${s.slug}/api/chat?since_id=0&unread_since=0${q}`, { cookie: s.cookie })).json()).unread;
    expect([await unread(''), await unread('&backend=lobby'), await unread('&backend=survival')]).toEqual([3, 1, 2]);
  });

  it('a backend’s config file has its name filled in', () => {
    expect(backendConfig('token=x\nbackend=\nweb_chat=true\n', 'lobby')).toBe('token=x\nbackend=lobby\nweb_chat=true\n');
    expect(backendConfig('token=x\n', 'lobby')).toMatch(/\nbackend=lobby\n$/);
  });
});
