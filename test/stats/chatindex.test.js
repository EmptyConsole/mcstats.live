// The chat log's index by kind leaves out chat, joins and leaves (RARE, src/core/util.js). SQLite goes by it only for a query with that
// very condition, and says nothing when it doesn't: it reads the whole log. So the real queries are looked at as they're made.
import { env, runInDurableObject } from 'cloudflare:test';
import { beforeAll, expect, it } from 'vitest';
import { gearStyles } from '../../src/stats/gear.js';
import { rewordDeaths, wordDeath } from '../../src/stats/chat.js';
import { silences } from '../../src/stats/silences.js';
import { call, makeServer } from '../helpers.js';

const LINES = 3000, AT = Date.now() - LINES * 60_000;
const tenant = (s, fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), fn);
let s;
beforeAll(async () => {
  s = await makeServer('chat-index');
  await tenant(s, (_t, st) => {
    const kinds = { 5: 'server', 11: 'death', 21: 'advancement', 31: 'system' };
    for (let i = 0; i < LINES; i++) {
      st.storage.sql.exec("INSERT INTO chat (event_id, ts_ms, kind, name, text) VALUES (?, ?, ?, 'Steve', 'Server stopped')", `i${i}`, AT + i * 60_000, kinds[i] || (i % 5 ? 'chat' : 'join'));
    }
  });
});

it('a chat line, a join or a leave costs a row less to write than a death', async () => {
  const wrote = await tenant(s, (_t, st) => Object.fromEntries(['chat', 'join', 'leave', 'death'].map((kind) => [kind,
    st.storage.sql.exec("INSERT INTO chat (event_id, ts_ms, kind, name, text) VALUES (?, 1, ?, 'Steve', 'x')", `w-${kind}`, kind).rowsWritten])));
  expect(wrote).toEqual({ chat: 5, join: 5, leave: 5, death: 6 });
});

it('whatever looks for deaths, advancements or server messages goes by the index', async () => {
  const seen = new Map(); // each such query -> how many rows it read
  await tenant(s, async (t) => {
    const real = t.db.prepare.bind(t.db);
    t.db.prepare = (sql) => { if (/FROM chat\b/.test(sql) && /(?<!\+)\bkind (= '(death|advancement|server)'|IN \('server')/.test(sql) && !/event_id = |\bid BETWEEN/.test(sql)) seen.set(sql, null); return real(sql); };
  });
  for (const path of ['status', ...['death', 'advancement', 'server'].map((k) => `chat/search?kind=${k}`)]) expect((await call(`/${s.slug}/api/${path}`, { cookie: s.cookie })).status).toBe(200);
  await tenant(s, async (t, st) => {
    await silences(t.db, 0, Date.now() / 1000, Math.floor(Date.now() / 1000));
    // a gap in the checks is what it looks for server messages about
    for (const ts of [AT / 1000 + 60, AT / 1000 + 90_000]) st.storage.sql.exec('INSERT INTO snapshots (ts, up, online, listed) VALUES (?, 1, 0, 0)', Math.floor(ts));
    await silences(t.db, 0, Date.now() / 1000, Math.floor(Date.now() / 1000));
    await gearStyles(t.db, { mainhand: { name: 'Axe' } }, ['Steve']);
    await wordDeath(t.db, 'Steve', { killer: 'Alex', weapon: 'Axe' });
    await rewordDeaths(t.db);
    delete t.db.prepare;
    for (const sql of seen.keys()) {
      const n = Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((m) => +m[1])) || (sql.match(/\?/g) || []).length;
      seen.set(sql, st.storage.sql.exec(`EXPLAIN QUERY PLAN ${sql}`, ...Array(n).fill(0)).toArray().map((r) => r.detail).join('; '));
    }
  });
  expect(seen.size).toBeGreaterThanOrEqual(9);
  for (const [sql, plan] of seen) expect(plan, sql).toContain('chat_rare');
});
