// What the reads that never stop cost in rows, which is what Cloudflare bills a server's database by: an open page asking for new chat
// every 10 seconds (src/stats/chat.js), and the silences in /api/status (src/stats/silences.js). Neither may grow with the server's age. And the two that
// go through a year of sessions (src/stats/insights.js, src/admin/serveranalytics.js), which may read each of them once.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { handleApi } from '../../src/core/api.js';
import { clearCache } from '../../src/core/cache.js';
import { localDb } from '../../src/core/sql.js';
import { compute as insights, eachSession } from '../../src/stats/insights.js';
import { compute as analytics } from '../../src/admin/serveranalytics.js';
import { silences } from '../../src/stats/silences.js';
import { makeServer } from '../helpers.js';

const now = Math.floor(Date.now() / 60_000) * 60;
const upTo = (n) => `WITH RECURSIVE c(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM c WHERE i < ${n - 1})`;

// Runs `f` inside a new server's object, with its database and a count of the rows read by whatever is run in between.
async function inside(slug, f) {
  const s = await makeServer(slug);
  await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), async (t, state) => {
    const { storage } = state, cursors = [];
    const db = localDb({
      sql: { exec: (q, ...a) => { const c = storage.sql.exec(q, ...a); cursors.push(c); return c; } },
      transactionSync: (g) => storage.transactionSync(g),
    });
    const e = Object.create(t.serverEnv({ WHO: { email: null, account: null } }), { DB: { value: db } });
    const rows = async (g) => { cursors.length = 0; const out = await g(); return { out, n: cursors.reduce((a, c) => a + c.rowsRead, 0) }; };
    const get = async (path) => { const url = new URL(path, 'https://mcstats.test'); return (await handleApi(new Request(url), e, url, null)).json(); };
    const set = (k, value) => Object.defineProperty(e, k, { value, configurable: true });
    await f({ sql: storage.sql, db, rows, get, set });
  });
}

describe('new chat', () => {
  const KINDS = "CASE i % 5 WHEN 0 THEN 'join' WHEN 1 THEN 'death' ELSE 'chat' END";
  it('reads the new lines, not the log', async () => {
    await inside('rows-chat', async ({ sql, rows, get, set }) => {
      sql.exec(`${upTo(20_000)} INSERT INTO chat (event_id, ts_ms, kind, name, text) SELECT 'e' || i, (${now} - 20000 + i) * 1000, ${KINDS}, 'Steve', 'line ' || i FROM c`);
      const none = await rows(() => get('/api/chat?since_id=20000&limit=200&unread_since=20000'));
      expect(none.out).toMatchObject({ messages: [], more_after: false, max_id: 20_000, unread: 0 });
      expect(none.n).toBeLessThan(20);
      const some = await rows(() => get('/api/chat?since_id=19990&limit=200&unread_since=19980'));
      expect(some.out.messages.map((m) => m.id)).toEqual([19991, 19992, 19993, 19994, 19995, 19996, 19997, 19998, 19999, 20000]);
      expect(some.out.unread).toBe(16); // (of 20 lines, four are joins)
      expect(some.n).toBeLessThan(100);
      // a line hidden by a rule, or from before a chat reset, still isn't there
      sql.exec('UPDATE chat SET hidden = 1 WHERE id = 19995');
      set('CHAT_RESETS', String(now - 20_000 + 19_996)); // (line n is n - 1 seconds in: from 19997 on)
      expect((await get('/api/chat?since_id=19990&limit=200')).messages.map((m) => m.id)).toEqual([19997, 19998, 19999, 20000]);
      set('CHAT_RESETS', '');
      expect((await get('/api/chat?since_id=19993&limit=200')).messages.map((m) => m.id)).toEqual([19994, 19996, 19997, 19998, 19999, 20000]);
    });
  });
});

describe('silences', () => {
  // the answer as it was worked out before anything was kept: from every check there is
  const plain = (sql, lo, hi) => {
    const gaps = sql.exec(`SELECT prev, ts FROM (SELECT ts, LAG(ts) OVER (ORDER BY ts) AS prev FROM snapshots) WHERE ts - prev >= 660 AND ts > ? AND prev < ? ORDER BY ts`, lo, hi).toArray();
    return gaps.map((g) => [Math.max(g.prev + 60, lo), Math.min(g.ts, hi)]);
  };
  const check = (sql, ts) => sql.exec('INSERT OR IGNORE INTO snapshots (ts, up, online, max, listed) VALUES (?, 1, 3, 20, 3)', ts);

  it('are the same as reading everything, for a few rows, as time goes on', async () => {
    await inside('rows-silences', async ({ sql, db, rows }) => {
      // 20,000 minutes of checks, with 20 missing every 4,000
      sql.exec(`${upTo(20_000)} INSERT INTO snapshots (ts, up, online, max, listed) SELECT ${now} - i * 60, 1, 3, 20, 3 FROM c WHERE i % 4000 < 1000 OR i % 4000 >= 1020`);
      const first = await rows(() => silences(db, 0, 1e11, now));
      expect(first.out.unrecorded).toHaveLength(5);
      expect(first.out.unrecorded).toEqual(plain(sql, 0, now));
      expect(first.n).toBeGreaterThan(20_000);
      const again = await rows(() => silences(db, 0, 1e11, now));
      expect(again.out).toEqual(first.out);
      expect(again.n).toBeLessThan(1000);
      // six hours on, with a new silence in them; one season only; and before the first hour's copy is moved along
      let t = now;
      for (let i = 1; i <= 360; i++) if (i < 100 || i > 130) check(sql, t = now + i * 60);
      const later = await rows(() => silences(db, 0, 1e11, t));
      expect(later.out.unrecorded).toHaveLength(6);
      expect(later.out.unrecorded).toEqual(plain(sql, 0, t));
      expect(later.n).toBeLessThan(3000);
      expect((await rows(() => silences(db, 0, 1e11, t))).n).toBeLessThan(1000);
      const lo = now - 10_000 * 60;
      expect((await silences(db, lo, 1e11, t)).unrecorded).toEqual(plain(sql, lo, t));
    });
  });

  it('are found again when the past changes', async () => {
    await inside('rows-past', async ({ sql, db, rows }) => {
      sql.exec(`${upTo(3000)} INSERT INTO snapshots (ts, up, online, max, listed) SELECT ${now} - i * 60, 1, 3, 20, 3 FROM c WHERE i < 1000 OR i >= 1030`);
      expect((await silences(db, 0, 1e11, now)).unrecorded).toHaveLength(1);
      for (let i = 1000; i < 1030; i++) check(sql, now - i * 60);
      await clearCache(db); // as filling a gap and importing do
      expect((await silences(db, 0, 1e11, now)).unrecorded).toEqual([]);
      // and by itself within a day, whatever changed it
      sql.exec('DELETE FROM snapshots WHERE ts > ? AND ts < ?', now - 2000 * 60, now - 1900 * 60);
      expect((await silences(db, 0, 1e11, now)).unrecorded).toEqual([]);
      for (let i = 1; i <= 1441; i++) check(sql, now + i * 60);
      const daily = await rows(() => silences(db, 0, 1e11, now + 86400));
      expect(daily.out.unrecorded).toHaveLength(1);
    });
  });
});

describe('a year of sessions', () => {
  it('is read once, in pieces, for the Activity page and for Admin → Analytics', async () => {
    await inside('rows-sessions', async ({ sql, db, rows }) => {
      const N = 12_000, P = 600, step = 2000, uuid = (i) => `printf('00000000-0000-4000-8000-%012d', ${i})`;
      // (two end at each moment, so pieces also end between two that ended together)
      sql.exec(`${upTo(P)} INSERT INTO players (uuid, name, first_seen) SELECT ${uuid('i')}, 'P' || i, ${now - N * step} + i * 40 FROM c`);
      sql.exec(`${upTo(N)} INSERT INTO sessions (uuid, start_ts, end_ts) SELECT ${uuid(`i % ${P}`)}, ${now} - (i / 2) * ${step} - 1800, ${now} - (i / 2) * ${step} FROM c`);
      const got = [];
      await eachSession(db, 0, now, (id, s, e) => got.push(`${id} ${s} ${e}`));
      expect(got).toHaveLength(N);
      expect(new Set(got).size).toBe(N);
      const a = await rows(() => insights(db, { tz: 'UTC', lo: 0, hi: 1e11, now }));
      expect(a.out.week.now.sessions).toBe(2 * Math.floor((7 * 86400 - 1800) / step + 1));
      expect(a.n).toBeLessThan(N * 1.2);
      for (const days of [7, 365]) {
        const b = await rows(() => analytics(db, { tz: 'UTC', days, now }));
        expect(b.out.since).toBe(now - (N / 2 - 1) * step - 1800);
        expect(b.n).toBeLessThan(N * 1.4);
      }
    });
  });
});
