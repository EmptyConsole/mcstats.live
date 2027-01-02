// The Bolt Practice Stats extension (public/extensions/boltpractice/server.js): Bolt's numbers from the mod's gear uploads (rpg.bolt, mod
// 2.40.0), the extension switching itself on for the server that sent them, and each server's kept apart.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { cleanBolt } from '../../public/extensions/boltpractice/server.js';

const U = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const t = Date.now() - 600_000;
const gear = (key, backend, people, ts = t) => upload(key, null, { path: '/api/ingest/gear', headers: backend == null ? {} : { 'X-MCS-Backend': backend },
  body: { players: people.map(([name, n, bolt]) => ({ uuid: U(n), name, ts, armor: {}, items: [], rpg: { src: 'custom', bolt } })) } });
const admin = (s, body) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie: s.cookie, ...(body && { body }) });
const sql = (s, q) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => { st.storage.sql.exec(q); });

describe('Bolt Practice Stats', () => {
  it('reads what the mod sends, and nothing it shouldn’t', () => {
    expect(cleanBolt({ kills: 12, wins: 9, ranked_wins: 4, winstreak: 2, kdr: 1.6667, tournament_wins: 1, event_wins: 0, elo: 1043, junk: 1 }))
      .toEqual({ kills: 12, wins: 9, ranked_wins: 4, winstreak: 2, kdr: 1.67, tournament_wins: 1, event_wins: 0, elo: 1043 });
    expect(cleanBolt({ kills: '12', elo: -5, kdr: NaN })).toBe(null);
    expect(cleanBolt(null)).toBe(null);
  });

  it('switches itself on for the practice server alone, and shows everyone’s latest', async () => {
    const s = await makeServer('bolt-net');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    await gear(key, 'lifesteal', [['Ann', 'c1', undefined]]);
    expect((await call(`/${s.slug}/api/bolt/summary`, { cookie: viewer })).status).toBe(404);
    await gear(key, 'practice', [['Ann', 'c1', { elo: 1000, wins: 1 }], ['Bob', 'c2', { elo: 1200, wins: 30, kdr: 2.5 }]]);
    const state = await (await admin(s)).json();
    expect([state.extensions, state.extension_servers]).toEqual([['boltpractice'], { boltpractice: ['practice'] }]);
    await gear(key, 'practice', [['Ann', 'c1', { elo: 1016, wins: 2 }]], t + 60_000);
    await gear(key, 'practice', [['Ann', 'c1', { elo: 900, wins: 0 }]], t - 60_000); // one that arrives late changes nothing
    const get = async (q = '') => { const r = await (await call(`/${s.slug}/api/bolt/summary${q}`, { cookie: viewer })).json(); return [r.servers.sort(), r.players.map((p) => [p.name, p.elo, p.wins]).sort()]; };
    expect(await get()).toEqual([['practice'], [['Ann', 1016, 2], ['Bob', 1200, 30]]]);
    expect(await get('?backend=lifesteal')).toEqual([[], []]);
    expect((await call(`/${s.slug}/api/bolt/summary`)).status).toBe(401);
    // a second practice server's Elo is its own
    await gear(key, 'practice2', [['Ann', 'c1', { elo: 1500, wins: 8 }]]);
    expect(await get()).toEqual([['practice', 'practice2'], []]);
    expect(await get('?backend=practice2')).toEqual([['practice2'], [['Ann', 1500, 8]]]);
    expect((await get('?backend=practice'))[1]).toEqual([['Ann', 1016, 2], ['Bob', 1200, 30]]);
    // a player's page: each server's, and where they rank on it
    const one = async (q) => (await (await call(`/${s.slug}/api/bolt/player?name=Ann${q}`, { cookie: viewer })).json()).servers.map((x) => [x.backend, x.elo, x.ranks]).sort();
    expect(await one('')).toEqual([['practice', 1016, { elo: [2, 2], wins: [2, 2] }], ['practice2', 1500, { elo: [1, 1], wins: [1, 1] }]]);
    expect(await one('&backend=practice2')).toEqual([['practice2', 1500, { elo: [1, 1], wins: [1, 1] }]]);
    expect(await one('&backend=lifesteal')).toEqual([]);
    for (const [name, status] of [['bad%20name', 400], ['Nobody', 200]]) expect((await call(`/${s.slug}/api/bolt/player?name=${name}`, { cookie: viewer })).status).toBe(status);
    expect((await call(`/${s.slug}/api/bolt/player?name=Ann`)).status).toBe(401);
    await sql(s, "INSERT INTO hidden_players (name) VALUES ('Bob')");
    expect((await get('?backend=practice'))[1]).toEqual([['Ann', 1016, 2]]);
    expect(await one('&backend=practice')).toEqual([['practice', 1016, { elo: [1, 1], wins: [1, 1] }]]);
    expect((await call(`/${s.slug}/api/bolt/player?name=Bob`, { cookie: viewer })).status).toBe(404);
  });

  it('works on a single server too', async () => {
    const s = await makeServer('bolt-one');
    await gear(await newKey(s), null, [['Ann', 'd1', { elo: 1000 }]]);
    const r = await (await call(`/${s.slug}/api/bolt/summary`, { cookie: s.cookie })).json();
    expect(r).toMatchObject({ servers: [], players: [{ name: 'Ann', elo: 1000 }] });
  });
});
