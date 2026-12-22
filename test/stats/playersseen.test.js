// The "Players seen" tile's periods: /api/status sends players_recent, how many played in the last 30 days, 7 days and
// 24 hours, counted once per person (a player's accounts merged) and without players hidden for little playtime.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, viewerCookie, makeServer } from '../helpers.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const sql = (server, q, ...args) => runInDurableObject(tenant(server), (_o, s) => s.storage.sql.exec(q, ...args).toArray());
const NOW = Math.floor(Date.now() / 1000);
const H = 3600, D = 86400;

describe('players seen by period', () => {
  it('counts who played in each window, once per person', async () => {
    const a = await makeServer('seen-periods');
    // [uuid, name, session ended this long ago, minutes played]
    const rows = [
      ['00000000-0000-4000-8000-0000000000c1', 'Today', 2 * H, 60],
      ['00000000-0000-4000-8000-0000000000c2', 'ThisWeek', 3 * D, 60],
      ['00000000-0000-4000-8000-0000000000c3', 'ThisMonth', 20 * D, 60],
      ['00000000-0000-4000-8000-0000000000c4', 'LongAgo', 60 * D, 60],
      ['00000000-0000-4000-8000-0000000000c5', 'TodayAlt', 1 * H, 30], // Today's second account
      ['00000000-0000-4000-8000-0000000000c6', 'Passerby', 5 * H, 2], // too little time once min_playtime is on
    ];
    for (const [uuid, name, ago, minutes] of rows) {
      await sql(a, 'INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', uuid, name, NOW - ago - minutes * 60 - 70 * D);
      await sql(a, 'INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', uuid, NOW - ago - minutes * 60, NOW - ago);
    }
    await sql(a, 'INSERT INTO player_aliases (alias, name) VALUES (?, ?)', 'TodayAlt', 'Today');
    const view = await viewerCookie(a);
    const status = async () => (await (await call(`/${a.slug}/api/status`, { cookie: view })).json());

    let st = await status();
    expect(st.players_total).toBe(5);
    expect(st.players_recent).toEqual({ '30d': 4, '7d': 3, '1d': 2 });

    // players hidden for little playtime are left out of every period, as they are of the total
    expect((await call(`/${a.slug}/api/admin/server`, { method: 'POST', cookie: a.cookie, body: { min_playtime: 5 } })).status).toBe(200);
    st = await status();
    expect(st.players_total).toBe(4);
    expect(st.players_recent).toEqual({ '30d': 3, '7d': 2, '1d': 1 });
  });

  it('is sent to viewers only, like the rest of the status', async () => {
    const a = await makeServer('seen-periods-private');
    expect((await call(`/${a.slug}/api/status`)).status).not.toBe(200);
  });
});
