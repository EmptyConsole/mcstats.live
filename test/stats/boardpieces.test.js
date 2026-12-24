// The leaderboard in pieces (src/core/api.js boardPiece): what the page's loading bar counts. Added up, they have to come
// to exactly what the whole range gives, with sessions and AFK time that cross the cuts between them.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, makeServer } from '../helpers.js';

const DAY = 86400;
const T0 = Math.floor(Date.now() / 1000) - 40 * DAY;
const NAMES = ['Alex', 'Steve', 'Zuri', 'Ari', 'Efe'];
const uuid = (i) => `00000000-0000-4000-8000-0000000000b${i}`;

async function fill(server) {
  await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(server.id)), (_o, state) => {
    const sql = state.storage.sql;
    NAMES.forEach((name, i) => sql.exec('INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)', uuid(i), name, T0 + i));
    // long sessions at uneven times, so plenty of them cross a cut; the last player was only ever on once
    for (let k = 0; k < 120; k++) {
      const i = k === 60 ? 4 : k % 4;
      const start = T0 + k * 27_000 + i * 911, end = start + 9000 + ((k * 7919) % 15_000);
      sql.exec('INSERT INTO sessions (uuid, start_ts, end_ts, afk_secs) VALUES (?, ?, ?, ?)', uuid(i), start, end, k % 10 ? null : 300);
      sql.exec('INSERT INTO stints (uuid, backend, start_ts, end_ts) VALUES (?, ?, ?, ?)', uuid(i), k % 2 ? 'lobby' : 'survival', start, end);
      if (k % 3 === 0) sql.exec('INSERT INTO afk (uuid, start_ts, end_ts) VALUES (?, ?, ?)', uuid(i), start + 600, start + 4200);
    }
  });
}
// as the page does it (public/js/dashboard/app.js mergeBoard)
function merge(parts) {
  const all = new Map(), away = new Map();
  for (const part of parts) {
    for (const [name, secs] of part.away || []) away.set(name, (away.get(name) || 0) + secs);
    for (const p of part.players) {
      const have = all.get(p.name.toLowerCase());
      if (!have) all.set(p.name.toLowerCase(), { ...p });
      else {
        for (const k of ['secs', 'sessions', 'afk']) have[k] += p[k];
        have.last_seen = Math.max(have.last_seen, p.last_seen);
      }
    }
  }
  for (const [k, p] of all) p.afk = Math.min(p.secs, p.afk + (away.get(k) || 0));
  return [...all.values()].sort((a, b) => b.secs - a.secs);
}

describe('the leaderboard in pieces', () => {
  it('adds up to the whole range', async () => {
    const s = await makeServer('board-pieces');
    await fill(s);
    const get = async (q) => {
      const res = await call(`/${s.slug}/api/leaderboard?${q}`, { cookie: s.cookie });
      expect(res.status).toBe(200);
      return res.json();
    };
    const now = T0 + 40 * DAY;
    for (const [q, n] of [[`from=1&to=${now}`, 10], [`from=${T0 + 5 * DAY + 77}&to=${T0 + 12 * DAY}`, 4], [`from=1&to=${now}&backend=lobby`, 10]]) {
      const whole = await get(q);
      const parts = await Promise.all(Array.from({ length: n }, (_, i) => get(`${q}&piece=${i}&pieces=${n}`)));
      expect(parts.filter((p) => p.players.length).length, q).toBeGreaterThan(2);
      expect(whole.players.length, q).toBeGreaterThan(1);
      expect(merge(parts), q).toEqual(whole.players);
    }
  });

  it('gives the whole range when the piece makes no sense', async () => {
    const s = await makeServer('board-odd');
    await fill(s);
    const get = async (q) => (await call(`/${s.slug}/api/leaderboard?from=1&to=${T0 + 40 * DAY}${q}`, { cookie: s.cookie })).json();
    const whole = await get('');
    for (const q of ['&piece=0', '&piece=5&pieces=5', '&piece=-1&pieces=4', '&piece=0&pieces=9999', '&piece=x&pieces=4']) expect(await get(q), q).toEqual(whole);
  });

  it('is only for those let in, like the whole', async () => {
    const s = await makeServer('board-private');
    expect((await call(`/${s.slug}/api/leaderboard?from=1&piece=0&pieces=4`)).status).toBe(401);
  });
});
