// How the Minecraft server itself is running (mod 2.19.0), for Admin → Performance: ticks per second, milliseconds per
// tick, memory, entities and loaded chunks. The mod measures them every 15 seconds and sends them with its list of
// who's online (src/stats/online.js); each minute gets a row in `perf`, one per backend on a network (src/stats/backends.js).
// Kept for PERF_KEEP_DAYS, then dropped by the hourly clean-up (Tenant alarm).
//
// The admin page reads them for a range (GET /api/admin/perf), averaged into steps that suit its length, together
// with how many were online, and the lag spikes in it: the stretches where the server fell below SPIKE_TPS, each with
// what was going on then (players, entities, chunks), so an admin can tell what slowed it down.

import { json } from '../core/util.js';
import { cleanBackend } from './backends.js';

export const PERF_KEEP_DAYS = 90;
export const SPIKE_TPS = 15;
const MAX_DAYS = 31;

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

// The mod's figures as sent -> a clean row's values, or null when there's nothing usable.
export function cleanPerf(p) {
  if (!p || typeof p !== 'object') return null;
  const row = {
    tps: num(p.tps, 0, 1000),
    mspt: num(p.mspt, 0, 600000),
    ram: num(p.ram, 0, 1 << 24), // megabytes in use
    ram_max: num(p.ram_max, 0, 1 << 24),
    entities: num(p.entities, 0, 1e8),
    chunks: num(p.chunks, 0, 1e8),
  };
  return row.tps == null && row.mspt == null ? null : row;
}

// Records one report's figures for its minute: the slowest of the minute's ticks rates are kept, so a spike that
// two reports in one minute disagree on still shows.
export async function ingestPerf(db, perf, backend, now) {
  const p = cleanPerf(perf);
  if (!p) return false;
  const ts = Math.floor(now / 60) * 60;
  await db.prepare(
    `INSERT INTO perf (backend, ts, tps, mspt, ram, ram_max, entities, chunks) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(backend, ts) DO UPDATE SET tps = MIN(COALESCE(tps, excluded.tps), COALESCE(excluded.tps, tps)),
       mspt = MAX(COALESCE(mspt, excluded.mspt), COALESCE(excluded.mspt, mspt)), ram = excluded.ram, ram_max = excluded.ram_max,
       entities = excluded.entities, chunks = excluded.chunks`
  ).bind(backend || '', ts, p.tps, p.mspt, p.ram == null ? null : Math.round(p.ram), p.ram_max == null ? null : Math.round(p.ram_max),
    p.entities == null ? null : Math.round(p.entities), p.chunks == null ? null : Math.round(p.chunks)).run();
  return true;
}

// The hourly clean-up: rows older than PERF_KEEP_DAYS go.
export const prunePerf = (db, now) => db.prepare('DELETE FROM perf WHERE ts < ?').bind(now - PERF_KEEP_DAYS * 86400).run().catch(() => {});

// The latest figures a backend's mod sent, as they were sent: { ts, tps, mspt, ram, ram_max, entities, chunks }, or null
// when it's stopped, or hasn't been heard from for NOW_FRESH seconds (it reports at least every 20).
const NOW_FRESH = 75;
async function perfNow(db, backend, now) {
  const r = await db.prepare('SELECT ts, perf FROM backend_online WHERE backend = ? AND stopping = 0 AND ts >= ?').bind(backend, now - NOW_FRESH).first();
  if (!r?.perf) return null;
  try { return { ts: r.ts, ...JSON.parse(r.perf) }; } catch { return null; }
}

// The step a range is shown in: each minute for up to two days, ten minutes for up to eight, then hours.
const stepFor = (span) => (span <= 2 * 86400 ? 60 : span <= 8 * 86400 ? 600 : 3600);

// GET /api/admin/perf?from=&to=[&backend=] (this server's admins only; checked by the caller)
//   { from, to, step, cols, rows: [[ts, tps, tps_min, mspt, mspt_max, ram, ram_max, entities, chunks, online]],
//     spikes: [{ start, end, tps, mspt, online, entities, chunks, ram }], backends: [ids with figures], since, now }
// With ?live=1, only { backend, now }: the page asks every 15 seconds while it's open.
export async function readPerf(env, url) {
  const db = env.DB;
  const now = Math.floor(Date.now() / 1000);
  // (up to and including this second: in a minute's first one, that minute's row starts right now)
  let to = Math.floor(Number(url.searchParams.get('to')) || now + 1);
  let from = Math.floor(Number(url.searchParams.get('from')) || to - 86400);
  if (to - from > MAX_DAYS * 86400) from = to - MAX_DAYS * 86400;
  if (from >= to) return json({ error: 'bad range' }, 400);
  const backends = (await db.prepare('SELECT DISTINCT backend FROM perf').all()).results.map((r) => r.backend);
  let backend = url.searchParams.has('backend') ? cleanBackend(url.searchParams.get('backend')) : null;
  if (backend == null) backend = backends.includes('') || !backends.length ? '' : backends.sort()[0];
  const latest = await perfNow(db, backend, now);
  if (url.searchParams.has('live')) return json({ backend, now: latest });
  const step = stepFor(to - from);
  const rows = await db.prepare(
    `SELECT ts - ts % ?3 AS t, AVG(tps), MIN(tps), AVG(mspt), MAX(mspt), AVG(ram), MAX(ram_max), AVG(entities), AVG(chunks)
     FROM perf WHERE backend = ?4 AND ts >= ?1 AND ts < ?2 GROUP BY t ORDER BY t`
  ).bind(from, to, step, backend).raw();
  // players online over the same steps (the whole server's count: on a network, every backend's)
  const online = new Map((await db.prepare(
    'SELECT ts - ts % ?3 AS t, AVG(online) FROM snapshots WHERE ts >= ?1 AND ts < ?2 AND up = 1 GROUP BY t'
  ).bind(from, to, step).raw()).map(([t, n]) => [t, n]));
  const round = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
  const out = rows.map(([t, tps, tpsMin, mspt, msptMax, ram, ramMax, ents, chunks]) => [
    t, round(tps), round(tpsMin), round(mspt, 1), round(msptMax, 1), round(ram, 0), ramMax, round(ents, 0), round(chunks, 0), round(online.get(t) ?? null, 1),
  ]);

  // lag spikes: minutes below SPIKE_TPS, run together when no more than two minutes apart
  const slow = await db.prepare(
    `SELECT p.ts, p.tps, p.mspt, p.entities, p.chunks, p.ram, s.online FROM perf p LEFT JOIN snapshots s ON s.ts = p.ts
     WHERE p.backend = ?3 AND p.ts >= ?1 AND p.ts < ?2 AND p.tps < ${SPIKE_TPS} ORDER BY p.ts`
  ).bind(from, to, backend).all();
  const spikes = [];
  for (const r of slow.results) {
    const last = spikes.at(-1);
    if (last && r.ts - last.end <= 180) {
      last.end = r.ts;
      last.tps = Math.min(last.tps, r.tps);
      last.mspt = Math.max(last.mspt ?? 0, r.mspt ?? 0) || null;
      for (const k of ['entities', 'chunks', 'ram', 'online']) last[k] = Math.max(last[k] ?? 0, r[k] ?? 0) || last[k] || null;
    } else {
      spikes.push({ start: r.ts, end: r.ts, tps: r.tps, mspt: r.mspt, online: r.online ?? null, entities: r.entities, chunks: r.chunks, ram: r.ram });
    }
  }
  for (const s of spikes) { s.tps = round(s.tps); s.mspt = round(s.mspt, 1); }
  const first = await db.prepare('SELECT MIN(ts) AS ts FROM perf WHERE backend = ?').bind(backend).first();
  return json({
    from, to, step, backend, backends,
    cols: ['ts', 'tps', 'tps_min', 'mspt', 'mspt_max', 'ram', 'ram_max', 'entities', 'chunks', 'online'],
    rows: out, spikes: spikes.reverse().slice(0, 100), spike_tps: SPIKE_TPS, since: first?.ts ?? null, now: latest,
  });
}
