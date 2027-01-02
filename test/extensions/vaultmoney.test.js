// The Vault Money extension (public/extensions/vaultmoney/server.js): who has the most on each server of a network, a player's own on
// each, never added together, from the balances the MMOCore extension's part keeps; only where an admin switched it on.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';

const U = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const t = Date.now() - 600_000;
const gear = (key, backend, people) => upload(key, null, { path: '/api/ingest/gear', headers: backend == null ? {} : { 'X-MCS-Backend': backend },
  body: { players: people.map(([name, n, balance, gems], i) => ({ uuid: U(n), name, ts: t + i * 5000, armor: {}, items: [],
    rpg: { src: 'custom', money: [...(gems == null ? [] : [{ id: 'c1', name: 'Gems', v: gems }]), { id: 'balance', name: 'Balance', v: balance }] } })) } });
const admin = (s, body) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie: s.cookie, ...(body && { body }) });
const sql = (s, q) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => { st.storage.sql.exec(q); st.storage.sql.exec('DELETE FROM cache'); });

describe('Vault Money', () => {
  it('is off until an admin switches it on, and then has what was already sent', async () => {
    const s = await makeServer('vm-one');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    await gear(key, null, [['Ann', 'a1', 50], ['Bob', 'a2', 1200.5, 3]]);
    expect((await (await admin(s)).json()).extensions).toEqual([]); // not by itself
    expect((await call(`/${s.slug}/api/money/top`, { cookie: viewer })).status).toBe(404);
    expect((await call(`/${s.slug}/api/money/player?name=Ann`, { cookie: viewer })).status).toBe(404);
    expect((await admin(s, { extensions: ['vaultmoney'], extension_options: { vaultmoney: { symbol: '$' } } })).status).toBe(200);
    const top = await (await call(`/${s.slug}/api/money/top`, { cookie: viewer })).json();
    expect(top.servers).toEqual([]);
    expect(top.currencies).toEqual([{ id: 'balance', name: 'Balance' }, { id: 'c1', name: 'Gems' }]);
    expect(top.players.map((p) => [p.name, p.v]).sort()).toEqual([['Ann', { balance: 50 }], ['Bob', { balance: 1200.5, c1: 3 }]]);
    const ann = await (await call(`/${s.slug}/api/money/player?name=Ann`, { cookie: viewer })).json();
    expect(ann.servers).toMatchObject([{ backend: '', money: [{ id: 'balance', v: 50 }], ranks: { balance: [2, 2] } }]);
    expect((await call(`/${s.slug}/api/money/player?name=bad%20name`, { cookie: viewer })).status).toBe(400);
    expect((await call(`/${s.slug}/api/money/top`)).status).toBe(401);
    // a hidden player has no board, no page, and no rank to push others down
    await sql(s, "INSERT INTO hidden_players (name) VALUES ('Bob')");
    expect((await (await call(`/${s.slug}/api/money/top`, { cookie: viewer })).json()).players.map((p) => p.name)).toEqual(['Ann']);
    expect((await call(`/${s.slug}/api/money/player?name=Bob`, { cookie: viewer })).status).toBe(404);
    expect((await (await call(`/${s.slug}/api/money/player?name=Ann`, { cookie: viewer })).json()).servers[0].ranks.balance).toEqual([1, 1]);
  });

  it('keeps each server’s money apart, for the servers it’s for', async () => {
    const s = await makeServer('vm-net');
    const key = await newKey(s);
    await gear(key, 'lifesteal', [['Ann', 'b1', 900], ['Bob', 'b2', 20]]);
    await gear(key, 'genblock', [['Ann', 'b1', 7], ['Bob', 'b2', 8]]);
    await admin(s, { extensions: ['vaultmoney'] });
    const get = async (path) => (await call(`/${s.slug}/api/money/${path}`, { cookie: s.cookie })).json();
    const board = async (q = '') => { const r = await get(`top${q}`); return [r.servers.sort(), r.players.map((p) => [p.name, p.v.balance]).sort()]; };
    // two servers have some and none is picked: which ones, and no mix of the two
    expect(await board()).toEqual([['genblock', 'lifesteal'], []]);
    expect(await board('?backend=lifesteal')).toEqual([['lifesteal'], [['Ann', 900], ['Bob', 20]]]);
    expect(await board('?backend=genblock')).toEqual([['genblock'], [['Ann', 7], ['Bob', 8]]]);
    const ann = (await get('player?name=Ann')).servers;
    expect(Object.fromEntries(ann.map((x) => [x.backend, [x.money[0].v, x.ranks.balance]]))).toEqual({ lifesteal: [900, [1, 2]], genblock: [7, [2, 2]] });
    // for lifesteal only
    await admin(s, { extension_servers: { vaultmoney: ['lifesteal'] } });
    expect(await board()).toEqual([['lifesteal'], [['Ann', 900], ['Bob', 20]]]);
    expect(await board('?backend=genblock')).toEqual([[], []]);
    expect((await get('player?name=Ann')).servers.map((x) => x.backend)).toEqual(['lifesteal']);
    // two accounts merged are one player, with the newest one's money
    await sql(s, "INSERT INTO player_aliases (alias, name) VALUES ('Bob', 'Ann')");
    expect((await board())[1]).toEqual([['Ann', 20]]);
  });
});
