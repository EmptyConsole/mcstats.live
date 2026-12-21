// The Combat page's list of the season's deaths (src/stats/combat.js, GET /api/combat), which a big server's page reads in
// parts: all of them must come, each once, however many there are.
import { runInDurableObject, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, makeServer, viewerCookie } from '../helpers.js';

const T = Date.UTC(2026, 10, 1);

describe('the season’s deaths, a page at a time', () => {
  it('gives every death once, in order, over as many pages as it takes', async () => {
    const a = await makeServer('combat-pages');
    const view = await viewerCookie(a);
    // imported ones (ids below zero) before mcstats's own, and four at the very same moment across a page's end
    const made = [[-3, T], [-2, T + 1000], [-1, T + 1000], [1, T + 1000], [2, T + 1000], [3, T + 2000], [4, T + 3000]];
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(a.id)), (_o, state) => {
      for (const [id, ts] of made) state.storage.sql.exec("INSERT INTO deaths (id, ts_ms, victim, cause, source) VALUES (?, ?, 'Steve', 'fall', ?)", id, ts, id < 0 ? 'plan' : null);
    });
    const get = async (q) => (await call(`/${a.slug}/api/combat${q}`, { cookie: view })).json();
    const all = async (q) => {
      const ids = [];
      let pages = 0, max = 0;
      for (let more = ''; more !== null; pages++) {
        const d = await get(`?limit=3${q}${more && `&from=${more}`}`);
        ids.push(...d.rows.map((r) => r[0]));
        max = Math.max(max, d.max_id);
        more = d.more;
      }
      return { ids, pages, max };
    };
    expect(await all('')).toEqual({ ids: [-3, -2, -1, 1, 2, 3, 4], pages: 3, max: 4 });
    expect((await all('&after=0')).ids).toEqual([1, 2, 3, 4]);
    expect((await all('&after=2')).ids).toEqual([3, 4]);
    // small enough for one: nothing more to ask for
    const whole = await get('');
    expect(whole.rows).toHaveLength(7);
    expect(whole.more).toBeNull();
    expect((await call(`/${a.slug}/api/combat?from=x`, { cookie: view })).status).toBe(400);
  });
});

describe('mob kills over all time', () => {
  it('go back further than a year or so, for “All” on a server with a long history', async () => {
    const a = await makeServer('combat-mobs');
    const view = await viewerCookie(a);
    const now = Math.floor(Date.now() / 1000), old = Math.floor((now - 700 * 86400) / 3600) * 3600;
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(a.id)), (_o, state) => {
      state.storage.sql.exec("INSERT INTO import_mob_kills (uuid, hour_ts, n, source, span_from, span_to) VALUES ('00000000-0000-4000-8000-0000000000c1', ?, 5, 'plan', ?, ?)", old, old, old + 3600);
    });
    const d = await (await call(`/${a.slug}/api/mobkills?from=${old}&to=${now}`, { cookie: view })).json();
    expect(d.rows).toEqual([[old, 5]]);
  });
});
