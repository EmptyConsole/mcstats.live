// What the extensions keep, told apart by the server of a network it came from (src/core/schema.js v40): the same player's money, PvP
// numbers and fishing on one server don't replace another's, and what was there before is brought over.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { accountCookie, call, makeServer, newKey, upload } from '../helpers.js';
import { migrate } from '../../src/core/schema.js';

const A = '00000000-0000-4000-8000-0000000000e1';
const tenant = (s, fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, state) => fn(state.storage.sql, state.storage, o));
const gear = (key, backend, ts, rpg, name = 'Ann', uuid = A) => upload(key, null, {
  path: '/api/ingest/gear', headers: backend == null ? {} : { 'X-MCS-Backend': backend },
  body: { players: [{ uuid, name, ts, armor: {}, items: [], rpg: { src: 'custom', ...rpg } }] },
});
const money = (v) => ({ money: [{ id: 'balance', name: 'Balance', v }] });
const extensions = (s, list) => call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extensions: list } });
const get = async (s, path) => (await call(`/${s.slug}${path}`, { cookie: s.cookie })).json();

describe('extensions’ stats on a network', () => {
  it('keeps each server’s own, and a player’s history from the server their numbers are from', async () => {
    const s = await makeServer('ps-net');
    const key = await newKey(s);
    await extensions(s, ['mmocore', 'wysterncombat', 'wysternfishing']);
    const t = Date.now() - 4 * 3600_000;
    await gear(key, 'survival', t, { ...money(900), pvp: { bounty: 0, kills: 50, deaths: 5, streak: 9 }, fishing: { catches: 700, top: { catches: [['Zed', 900]] } } });
    await gear(key, 'lifesteal', t + 3600_000, { ...money(20), pvp: { bounty: 0, kills: 1, deaths: 1, streak: 0 }, fishing: { catches: 3, top: { catches: [['Yan', 4]] } } });
    await gear(key, 'lifesteal', t + 2 * 3600_000, { ...money(35), pvp: { bounty: 0, kills: 2, deaths: 1, streak: 1 }, fishing: { catches: 4 } });
    await tenant(s, (sql) => {
      expect(sql.exec("SELECT backend, json_extract(data, '$.money[0].v') AS v FROM rpg_backends ORDER BY backend").toArray()).toEqual([{ backend: 'lifesteal', v: 35 }, { backend: 'survival', v: 900 }]);
      expect(sql.exec('SELECT backend, kills FROM pvp_backends ORDER BY backend').toArray()).toEqual([{ backend: 'lifesteal', kills: 2 }, { backend: 'survival', kills: 50 }]);
      expect(sql.exec('SELECT backend, catches FROM fishing_backends ORDER BY backend').toArray()).toEqual([{ backend: 'lifesteal', catches: 4 }, { backend: 'survival', catches: 700 }]);
    });
    const r = await get(s, '/api/rpg/player?name=Ann');
    expect(r.rpg.money[0].v).toBe(35);
    expect(r.money.map((m) => m[1].balance)).toEqual([20, 35]); // never survival's 900
    const p = await get(s, '/api/pvp/player?name=Ann');
    expect(p.pvp).toMatchObject({ kills: 2, backend: 'lifesteal' });
    expect(p.history.map((h) => h[3])).toEqual([1, 2]);
    // going from one server to another isn't a streak ending
    expect((await get(s, '/api/pvp/summary')).events).toEqual([]);
    const f = await get(s, '/api/fishing/player?name=Ann');
    expect(f.fishing.catches).toBe(4);
    expect(f.fishing.backend).toBeUndefined();
    expect(f.history.map((h) => h[1])).toEqual([3, 4]);
    expect(f.top.catches.map((x) => x.name)).toEqual(['Yan']);
  });

  it('reads only the server that’s picked, and never a hidden one’s', async () => {
    const s = await makeServer('ps-pick');
    const key = await newKey(s);
    await extensions(s, ['mmocore', 'wysterncombat', 'wysternfishing']);
    const t = Date.now() - 3600_000;
    await gear(key, 'survival', t, { ...money(900), pvp: { kills: 50, deaths: 5 }, fishing: { catches: 700 } });
    await gear(key, 'lifesteal', t + 60_000, { ...money(20), pvp: { kills: 1, deaths: 1 }, fishing: { catches: 3 } });
    await gear(key, 'lobby', t, { pvp: { kills: 7, deaths: 0 } }, 'Bob', '00000000-0000-4000-8000-0000000000e2');
    const all = async (q) => {
      const [rpg, sum, pvp, one, fish] = await Promise.all([get(s, `/api/rpg/player?name=Ann${q}`), get(s, `/api/rpg/summary?${q}`), get(s, `/api/pvp/summary?${q}`), get(s, `/api/pvp/player?name=Ann${q}`), get(s, `/api/fishing/player?name=Ann${q}`)]);
      return [rpg.rpg?.money[0].v ?? null, sum.players.map((p) => p.money.balance), pvp.players.map((p) => p.kills).sort(), one.pvp?.kills ?? null, fish.fishing?.catches ?? null];
    };
    expect(await all('&backend=survival')).toEqual([900, [900], [50], 50, 700]);
    // the servers the Combat leaderboard has a button for
    expect((await get(s, '/api/pvp/summary')).servers.sort()).toEqual(['lifesteal', 'lobby', 'survival']);
    expect((await get(s, '/api/pvp/summary?backend=survival')).servers).toEqual(['survival']);
    expect(await all('&backend=lifesteal')).toEqual([20, [20], [1], 1, 3]);
    expect(await all('&backend=lobby')).toEqual([null, [], [7], null, null]);
    expect(await all('')).toEqual([20, [20], [1, 7], 1, 3]); // all servers: each player's latest
    await call(`/${s.slug}/api/admin/network`, { method: 'POST', cookie: s.cookie, body: { action: 'hide', id: 'lifesteal', hidden: true } });
    expect(await all('')).toEqual([900, [900], [50, 7], 50, 700]);
    expect(await all('&backend=lifesteal')).toEqual([null, [], [], null, null]);
  });

  const admin = (s, body, cookie = s.cookie) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, ...(body && { body }) });

  it('can be for some of its servers only, as its admins choose', async () => {
    const s = await makeServer('ps-some');
    const key = await newKey(s);
    await extensions(s, ['mmocore', 'luckperms']);
    const t = Date.now() - 3600_000;
    await gear(key, 'survival', t, money(900));
    await gear(key, 'lobby', t + 60_000, money(1));
    const balances = async (q = '') => (await get(s, `/api/rpg/summary?${q}`)).players.map((p) => p.money.balance);
    expect(await balances()).toEqual([1]);
    expect((await (await admin(s)).json()).extension_servers).toEqual({});
    const r = await (await admin(s, { extension_servers: { mmocore: ['survival'] } })).json();
    expect(r.extension_servers).toEqual({ mmocore: ['survival'] });
    expect([await balances(), await balances('backend=survival'), await balances('backend=lobby')]).toEqual([[900], [900], []]);
    // the page is told, so its tab and cards follow
    expect(await (await call(`/${s.slug}`, { cookie: s.cookie })).text()).toContain('"extension_servers":{"mmocore":["survival"]}');
    // not a server it has, none at all, one it hasn't switched on, or one that's for the whole network
    for (const bad of [{ mmocore: ['nowhere'] }, { mmocore: [] }, { mmocore: 'survival' }, { eggsmp: ['survival'] }, { luckperms: ['survival'] }]) expect((await admin(s, { extension_servers: bad })).status).toBe(400);
    expect((await admin(s, { extension_servers: { mmocore: null } }, await accountCookie('stranger@example.org'))).status).toBe(401);
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'member@example.org', role: 'member' } });
    expect((await admin(s, { extension_servers: { mmocore: null } }, await accountCookie('member@example.org'))).status).toBe(403);
    expect((await (await admin(s, { extension_servers: { mmocore: null } })).json()).extension_servers).toEqual({});
    expect(await balances()).toEqual([1]);
  });

  it('switches itself on for the servers that send what it’s for, each once', async () => {
    const s = await makeServer('ps-auto');
    const key = await newKey(s);
    const t = Date.now() - 3600_000;
    const state = async () => { const r = await (await admin(s)).json(); return [r.extensions, r.extension_servers]; };
    await gear(key, 'lobby', t, money(1));
    await gear(key, 'practice', t, { pvp: { kills: 1, deaths: 1 } });
    expect(await state()).toEqual([['wysterncombat'], { wysterncombat: ['practice'] }]);
    await gear(key, 'survival', t + 1000, { pvp: { kills: 2, deaths: 1 } });
    expect(await state()).toEqual([['wysterncombat'], { wysterncombat: ['practice', 'survival'] }]);
    // one an admin takes off stays off
    await admin(s, { extension_servers: { wysterncombat: ['practice'] } });
    await gear(key, 'survival', t + 2000, { pvp: { kills: 3, deaths: 1 } });
    expect(await state()).toEqual([['wysterncombat'], { wysterncombat: ['practice'] }]);
    // and for all of them, it's for new ones too
    await admin(s, { extension_servers: { wysterncombat: null } });
    await gear(key, 'creative', t + 3000, { pvp: { kills: 3, deaths: 1 } });
    expect(await state()).toEqual([['wysterncombat'], {}]);
  });

  const back = (s, backends) => tenant(s, (sql, storage) => {
    for (const t of ['rpg_backends', 'rpg_money_backends', 'pvp_backends', 'fishing_backends', 'fishing_top_backends']) sql.exec(`DROP TABLE ${t}`);
    for (const t of ['rpg_history', 'pvp_history', 'fishing_history']) sql.exec(`ALTER TABLE ${t} DROP COLUMN backend`);
    const now = Math.floor(Date.now() / 1000), hour = Math.floor(now / 3600) * 3600;
    sql.exec('DELETE FROM backends');
    for (const b of backends) sql.exec('INSERT INTO backends (id, first_seen, last_seen) VALUES (?, 1, 1)', b);
    sql.exec("INSERT INTO gear (name, uuid, ts, data, backend) VALUES ('Ann', ?, ?, '{}', ?), ('Bob', NULL, ?, '{}', ?)", A, now - 50, backends.at(-1), now, backends[0]);
    for (const [n, ts] of [['Ann', now - 50], ['Bob', now - 90]]) {
      sql.exec("INSERT INTO rpg (name, ts, level, data) VALUES (?, ?, 4, '{\"src\":\"custom\",\"level\":4}')", n, ts);
      sql.exec("INSERT INTO pvp_stats (name, ts, kills, data) VALUES (?, ?, 4, '{\"kills\":4}')", n, ts);
      sql.exec("INSERT INTO fishing_stats (name, ts, catches, data) VALUES (?, ?, 4, '{\"catches\":4}')", n, ts);
      sql.exec('INSERT INTO rpg_history (name, ts, level) VALUES (?, ?, 4)', n, ts);
    }
    sql.exec("INSERT INTO rpg_money (name, hour, data) VALUES ('Ann', ?, '{\"balance\":5}'), ('Ann', ?, '{\"balance\":1}')", hour, hour - 200 * 86400);
    sql.exec("INSERT INTO fishing_top (kind, ts, data) VALUES ('catches', 1, '[[\"Ann\",4]]')");
    sql.exec("UPDATE _meta SET value = '39' WHERE key = 'schema_version'");
    migrate(storage);
    const of = (t) => sql.exec(`SELECT name, backend FROM ${t} ORDER BY name`).toArray().map((r) => `${r.name}:${r.backend}`);
    const out = { rpg: of('rpg_backends'), pvp: of('pvp_backends'), fishing: of('fishing_backends'), history: of('rpg_history'), money: of('rpg_money_backends'), top: sql.exec('SELECT backend FROM fishing_top_backends').one().backend };
    expect(sql.exec('SELECT COUNT(*) AS n FROM rpg').one().n).toBe(2); // the old ones stay
    return out;
  });

  it('brings over what a network had: the server’s where its gear says so, else of no known one', async () => {
    const s = await makeServer('ps-old');
    const own = ['Ann:lifesteal', 'Bob:?'];
    expect(await back(s, ['survival', 'lifesteal'])).toEqual({ rpg: own, pvp: own, fishing: own, history: ['Ann:?', 'Bob:?'], money: ['Ann:?'], top: '?' });
    // and it's still shown
    await extensions(s, ['mmocore']);
    expect((await get(s, '/api/rpg/summary')).players.map((p) => [p.name, p.level]).sort()).toEqual([['Ann', 4], ['Bob', 4]]);
  });

  it('brings over a single server’s as its own', async () => {
    const s = await makeServer('ps-one');
    const own = ['Ann:', 'Bob:'];
    expect(await back(s, [''])).toEqual({ rpg: own, pvp: own, fishing: own, history: own, money: ['Ann:'], top: '' });
  });
});
