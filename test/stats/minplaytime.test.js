// Hiding players with little playtime (MIN_PLAYTIME, src/stats/hidden.js): off unless a server's admins switch it on, and
// then players with less time than that in all are left out of the leaderboard and "Players seen", without anything
// about them being deleted: switching it off again brings them back.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, idCookie, viewerCookie, makeServer } from '../helpers.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const sql = (server, q, ...args) => runInDurableObject(tenant(server), (_o, s) => s.storage.sql.exec(q, ...args).toArray());
const settings = (server, cookie, body) => call(`/${server.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, body });
const T0 = Math.floor(Date.now() / 1000) - 86400;

// players: [uuid, name, minutes on the server]
async function seed(server, players) {
  for (const [uuid, name, minutes] of players) {
    await sql(server, 'INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', uuid, name, T0);
    await sql(server, 'INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', uuid, T0, T0 + minutes * 60 - 60);
  }
}
const names = async (server, cookie) => {
  const res = await call(`/${server.slug}/api/leaderboard?from=1&to=${T0 + 86400}`, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()).players.map((p) => p.name).sort();
};
const seen = async (server, cookie) => (await (await call(`/${server.slug}/api/status`, { cookie })).json()).players_total;

describe('hiding players with little playtime', () => {
  it('is off at first, hides only while on, and goes by each person’s time under their main account', async () => {
    const a = await makeServer('minplay');
    const view = await viewerCookie(a);
    await seed(a, [
      ['00000000-0000-4000-8000-0000000000b1', 'Regular', 120],
      ['00000000-0000-4000-8000-0000000000b2', 'Passerby', 2],
      ['00000000-0000-4000-8000-0000000000b3', 'Main', 4],
      ['00000000-0000-4000-8000-0000000000b4', 'MainAlt', 3],
    ]);
    // (Main's two accounts make 7 minutes together)
    await sql(a, 'INSERT INTO player_aliases (alias, name) VALUES (?, ?)', 'MainAlt', 'Main');

    expect(await (await settings(a, a.cookie)).json()).toMatchObject({ min_playtime: 0 });
    expect(await names(a, view)).toEqual(['Main', 'Passerby', 'Regular']);
    expect(await seen(a, view)).toBe(3);

    expect((await (await settings(a, a.cookie, { min_playtime: 5 })).json()).min_playtime).toBe(5);
    expect(await names(a, view)).toEqual(['Main', 'Regular']);
    expect(await seen(a, view)).toBe(2);
    // nothing was deleted
    expect((await sql(a, 'SELECT COUNT(*) AS n FROM sessions'))[0].n).toBe(4);

    expect((await (await settings(a, a.cookie, { min_playtime: 0 })).json()).min_playtime).toBe(0);
    expect(await names(a, view)).toEqual(['Main', 'Passerby', 'Regular']);
    expect(await seen(a, view)).toBe(3);
  });

  it('takes whole minutes, and only from the server’s admins', async () => {
    const a = await makeServer('minplay-who');
    for (const bad of [-1, 2.5, 601, 'five']) expect((await settings(a, a.cookie, { min_playtime: bad })).status).toBe(400);
    expect((await settings(a, await viewerCookie(a), { min_playtime: 5 })).status).toBe(403);
    const member = await idCookie(a, 'minplay-member@example.org');
    expect((await call(`/api/site/servers/${a.slug}/invite`, { method: 'POST', cookie: a.cookie, body: { email: 'minplay-member@example.org', role: 'member' } })).status).toBe(200);
    expect((await settings(a, member, { min_playtime: 5 })).status).toBe(403);
    expect((await (await settings(a, a.cookie)).json()).min_playtime).toBe(0);
  });
});
