// Time nothing was recorded, so the dashboard's charts don't pretend to know what happened then. A silence is
// SILENCE seconds or more with no minute check at all, from mcstats or from an import (src/admin/imports/plan.js), from the
// first one on. Most of it is "nothing recorded" (hatched, as the time before the first check is): a crash, the mod
// losing its connection while the server ran, mcstats itself being down, gaps in an import's history.
//
// Part of a silence is known instead: when the mod said the server was stopping (its "Server stopped" line, sent at
// shutdown, or saved and sent at the next start if it couldn't be), the server was off from then until it said it
// started again, or until the checks came back. That's drawn as offline, as it always was. On a network it's offline
// only when every backend's latest line said so. A crash sends nothing, so it stays "nothing recorded"; Plan never
// records stops, so its gaps do too.
//
// /api/status sends both, [[from, to], …] in unix seconds, for the season it's for (cached for a few minutes).
//
// Finding the silences means reading every check there is, and a server with years of history has a million of them. The past
// hardly ever changes, so what was found is kept (the cache table) and only the checks since are read. Whatever does change the past
// empties that table: filling a gap, an import, copying a server in. And once a day they're all read again anyway.
import { RARE } from '../core/util.js';

const SILENCE = 600;
const NEAR = 300; // a stop line this close to the last check is what ended it
const MAX = 1000;
const KEPT = 5000; // silences remembered, over all seasons
const HOUR = 3600, DAY = 86400;

// Every silence there has been, newest first: [the last check before it, the first one after it].
async function gapsIn(db, now) {
  const row = await db.prepare("SELECT value FROM cache WHERE key = 'gaps'").bind().first().catch(() => null);
  let had = null;
  try { had = JSON.parse(row?.value ?? 'null'); } catch { /* read them all again */ }
  if (!had || now - had.at >= DAY || had.upto > now) had = null;
  const { results } = await db.prepare(
    `SELECT prev, ts FROM (SELECT ts, LAG(ts) OVER (ORDER BY ts) AS prev FROM snapshots WHERE ts >= ?1)
     WHERE prev IS NOT NULL AND ts - prev >= ?2 ORDER BY ts DESC LIMIT ${KEPT}`
  ).bind(had?.upto ?? 0, SILENCE + 60).all();
  const gaps = [...results.map((g) => [g.prev, g.ts]), ...(had?.gaps ?? [])].slice(0, KEPT);
  // What's kept goes up to a check at least an hour old, so one that's written late still counts; and it's written once an hour.
  const upto = (await db.prepare('SELECT MAX(ts) AS ts FROM snapshots WHERE ts <= ?').bind(now - HOUR).first())?.ts;
  if (upto != null && (!had || upto - had.upto >= HOUR)) {
    await db.prepare("INSERT INTO cache (key, ts, value) VALUES ('gaps', ?, ?) ON CONFLICT(key) DO UPDATE SET ts = excluded.ts, value = excluded.value")
      .bind(now, JSON.stringify({ at: had?.at ?? now, upto, gaps: gaps.filter(([, ts]) => ts <= upto) })).run().catch(() => {});
  }
  return gaps;
}

export async function silences(db, lo, hi, now) {
  const end = Math.min(hi, now);
  const gaps = (await gapsIn(db, now)).filter(([prev, ts]) => ts > lo && prev < end).slice(0, MAX);
  const spans = gaps.map(([prev, ts]) => [prev, prev + 60, ts]).reverse();
  // and the silence going on now, if the checks have stopped
  const last = await db.prepare('SELECT MAX(ts) AS ts FROM snapshots WHERE ts < ?').bind(end).first();
  if (last?.ts != null && end - (last.ts + 60) >= SILENCE && last.ts + 60 > lo) spans.push([last.ts, last.ts + 60, end]);

  const unrecorded = [], offline = [];
  for (const [prev, a, b] of spans) {
    const { results: lines } = await db.prepare(
      `SELECT backend, text, MAX(ts_ms) AS at FROM chat INDEXED BY chat_rare WHERE kind = 'server' AND ${RARE} AND ts_ms <= ? GROUP BY backend`
    ).bind((a + NEAR) * 1000).all();
    const stopped = lines.length > 0 && lines.every((l) => /stopp/i.test(l.text))
      && Math.max(...lines.map((l) => l.at)) >= (prev - NEAR) * 1000;
    if (!stopped) { unrecorded.push([a, b]); continue; }
    const start = await db.prepare(
      `SELECT MIN(ts_ms) AS at FROM chat WHERE kind = 'server' AND ${RARE} AND ts_ms > ? AND ts_ms < ? AND text NOT LIKE '%stopp%'`
    ).bind(a * 1000, b * 1000).first();
    const on = start?.at != null ? Math.floor(start.at / 1000) : b;
    offline.push([a, on]);
    if (b - on >= SILENCE) unrecorded.push([on, b]);
  }
  const clip = (list) => list.map(([x, y]) => [Math.max(x, lo), Math.min(y, end)]).filter(([x, y]) => y > x);
  return { unrecorded: clip(unrecorded), offline: clip(offline) };
}
