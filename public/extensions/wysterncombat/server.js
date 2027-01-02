// The WysternCraft Combat extension's part in the Worker (the rest is extension.js and extension.css here): bounties,
// kill streaks and PvP kills, deaths and K/D from the WysternKills plugin, kept and read back for the Combat page and
// players' pages.
//
// It's bundled into the Worker through src/pages/extensions.js (`server`), and kept out of the site's public files by
// public/.assetsignore. The Worker asks it at three places:
//   gear(db, reports, backend)   every gear upload from the server mod (backend: which server of a network it's from), whether or not the extension is on (so switching it on
//                       shows what was already reported): statements to keep the numbers in it
//   wants(report)       whether an upload has what it's for: the first one switches it on (src/pages/extensions.js `auto`)
//   routes              its own API, answered only where the extension is switched on (src/core/api.js)
//
// The server mod (2.10.0, the Paper plugin with PlaceholderAPI and WysternKills) sends `rpg.pvp` with each player's gear
// report, at most once a minute and only when something changed: { bounty, bounty_text, bounty_short, rank, streak,
// kills, deaths, kdr }, read from %wysternkills_bounty%, _bounty_formatted%, _bounty_short%, _rank%, _streak%,
// _kills%, _deaths% and _kdr%. Only players who are online are read, so an offline player's numbers are as they were
// when they were last on. Kept in the server's database (src/core/schema.js v12 and v40), each
// row with the server of a network it's from:
//   pvp_backends  each player's latest numbers on each server
//   pvp_history   a row whenever their bounty, streak, kills or deaths changed. Bounties being raised, claimed and
//                 kill streaks are worked out from these: a bounty that went down while its owner's deaths went up was
//                 claimed, by whoever the death log says killed them then.
//
//   GET /api/pvp/summary              everyone at once, for the Combat page
//   GET /api/pvp/player?name=<name>   one player's, for their page

import { canonName, canonUuid, playerGroup } from '../../../src/stats/aliases.js';
import { UNKNOWN_BACKEND, goesWith } from '../../../src/stats/backends.js';
import { notHidden } from '../../../src/stats/hidden.js';
import { json } from '../../../src/core/util.js';

const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const HISTORY_SCAN = 5000; // the newest history rows the feed and the bounty hunters are worked out from
const FEED = 50;
// kill streaks worth a line in the feed when they're reached
const MILESTONES = [3, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100];
// how long after a bounty's owner died the upload that shows it gone can come (the mod sends at most once a minute)
const CLAIM_LAG_MS = 90_000;

const text = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]|§[0-9a-fk-orx]/gi, '').trim().slice(0, max) : '');
const num = (v, lim = 1e15) => (Number.isFinite(v) && v >= 0 && v <= lim ? Math.round(v * 100) / 100 : null);
const int = (v, lim = 1e9) => (Number.isFinite(v) && v >= 0 && v <= lim ? Math.round(v) : null);

// What the mod sent, re-checked; null when there's nothing in it.
function cleanPvp(r) {
  if (!r || typeof r !== 'object') return null;
  const out = {};
  const put = (k, v) => { if (v !== null && v !== '') out[k] = v; };
  put('bounty', num(r.bounty));
  put('bounty_text', text(r.bounty_text, 32));
  put('bounty_short', text(r.bounty_short, 16));
  const rank = int(r.rank, 1e7);
  if (rank) out.rank = rank;
  put('streak', int(r.streak, 1e6));
  put('kills', int(r.kills));
  put('deaths', int(r.deaths));
  put('kdr', num(r.kdr, 1e9));
  return out.bounty != null || out.kills != null || out.deaths != null ? out : null;
}

export const wants = (report) => !!cleanPvp(report?.rpg?.pvp);

// Statements keeping these players' numbers, and a history row for each whose numbers changed (or who's new).
export async function gear(db, reports, backend = '') {
  const got = reports.map(({ name, uuid, ts, report }) => ({ name, uuid, ts, pvp: cleanPvp(report?.rpg?.pvp) })).filter((r) => r.pvp);
  if (!got.length) return [];
  const names = got.map((r) => r.name);
  const { results } = await db.prepare(`SELECT name, ts, bounty, streak, kills, deaths FROM pvp_backends WHERE backend = ? AND name IN (${names.map(() => '?').join(', ')})`).bind(backend, ...names).all();
  const had = new Map(results.map((r) => [r.name, r]));
  const out = [];
  for (const { name, uuid, ts, pvp } of got) {
    const old = had.get(name);
    if (old && old.ts > ts) continue; // an older report arriving late
    const row = [pvp.bounty ?? null, pvp.streak ?? null, pvp.kills ?? null, pvp.deaths ?? null];
    out.push(db.prepare(
      `INSERT INTO pvp_backends (name, uuid, ts, bounty, streak, kills, deaths, data, backend) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT(name, backend) DO UPDATE SET uuid = excluded.uuid, ts = excluded.ts, bounty = excluded.bounty, streak = excluded.streak,
         kills = excluded.kills, deaths = excluded.deaths, data = excluded.data`
    ).bind(name, uuid, ts, ...row, JSON.stringify(pvp), backend));
    const changed = !old || [old.bounty, old.streak, old.kills, old.deaths].some((v, i) => (v ?? null) !== row[i]);
    if (changed) out.push(db.prepare('INSERT INTO pvp_history (name, ts, bounty, streak, kills, deaths, backend) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(name, ts, ...row, backend));
  }
  return out;
}

// How the plugin writes money, from players' bounty_text ("$5,000" -> { pre: '$', suf: '' }): the most common way.
function currencyOf(texts) {
  const counts = new Map();
  for (const t of texts) {
    const m = /^([^\d-]*)-?\d[\d.,\s]*(.*)$/.exec(t || '');
    if (!m) continue;
    const key = JSON.stringify([m[1].trim(), m[2].trim()]);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (!best) return { pre: '$', suf: '' };
  const [pre, suf] = JSON.parse(best[0]);
  // a short form's letter isn't a currency ("5K")
  return { pre: pre.slice(0, 4), suf: /^[kmbt]$/i.test(suf) ? '' : suf.slice(0, 6) };
}

// The feed and the bounty hunters, from the newest history rows: each row against the one before it for that account.
//   events: [{ name, ts, kind, … }] newest first
//     raised   { from, to }               their bounty went up
//     claimed  { amount, from, to, by? }  it went down when they died: by is who killed them, from the death log
//     lowered  { from, to }               it went down without them dying (taken off, run out)
//     streak   { streak }                 they reached a kill streak milestone (3, 5, 10, …)
//     ended    { streak, by? }            a streak of 3 or more ended with their death
//   hunters: { killer name: { amount, count } }
//   claims: the ids of the deaths (src/stats/combat.js) that claimed a bounty, for the Combat chart's bounty kills
async function feed(db, hiddenSet, where) {
  const { results } = await db.prepare(
    `SELECT h.name, ${canonName('h.name')} AS main, h.backend, h.ts, h.bounty, h.streak, h.deaths,
            (SELECT json_array(p.ts, p.bounty, p.streak, p.deaths) FROM pvp_history p WHERE p.name = h.name AND p.backend = h.backend AND p.ts < h.ts ORDER BY p.ts DESC LIMIT 1) AS prev
     FROM pvp_history h WHERE 1${where('h.backend')} ORDER BY h.ts DESC LIMIT ${HISTORY_SCAN}`
  ).all();
  const oldest = results.length ? results.at(-1).ts : Math.floor(Date.now() / 1000);
  // PvP deaths since then, to say who claimed each bounty and ended each streak (a kill by one of a player's other accounts
  // is theirs, as on the rest of the Combat page)
  const { results: kills } = await db.prepare(
    `SELECT id, ts_ms, victim, backend, ${canonName('killer')} AS killer FROM deaths WHERE killer IS NOT NULL AND uncounted = 0 AND ts_ms >= ? ORDER BY ts_ms`
  ).bind((oldest - 86400) * 1000).all();
  // the death that did it: the last PvP death of theirs in that time (null when the death log has none, or the killer
  // is hidden), on the same server of a network
  const deathOf = (victim, backend, fromMs, toMs) => {
    let found = null;
    for (const d of kills) {
      if (d.ts_ms > toMs) break;
      if (d.ts_ms >= fromMs && (backend === UNKNOWN_BACKEND || (d.backend ?? '') === backend) && d.victim.toLowerCase() === victim.toLowerCase()) found = d;
    }
    return found && !hiddenSet.has(found.killer.toLowerCase()) ? found : null;
  };
  const events = [];
  const hunters = {};
  const claims = [];
  for (const h of results) {
    if (!h.prev || hiddenSet.has(String(h.main).toLowerCase())) continue; // the first row is where they started
    let prev;
    try { prev = JSON.parse(h.prev); } catch { continue; }
    const [pTs, pBounty, pStreak, pDeaths] = prev;
    const died = h.deaths != null && pDeaths != null && h.deaths > pDeaths;
    const base = { name: h.main, ts: h.ts };
    let death;
    const killing = () => (death === undefined ? (death = died ? deathOf(h.name, h.backend, pTs * 1000 - 5000, h.ts * 1000 + CLAIM_LAG_MS) : null) : death);
    const who = () => killing()?.killer || null;
    if (h.bounty != null && pBounty != null && h.bounty !== pBounty) {
      if (h.bounty > pBounty) events.push({ ...base, kind: 'raised', from: pBounty, to: h.bounty });
      else if (died) {
        const amount = Math.round((pBounty - h.bounty) * 100) / 100;
        events.push({ ...base, kind: 'claimed', amount, from: pBounty, to: h.bounty, ...(who() && { by: who() }) });
        if (who()) {
          claims.push(killing().id);
          const k = (hunters[who()] ??= { amount: 0, count: 0 });
          k.amount += amount;
          k.count++;
        }
      } else events.push({ ...base, kind: 'lowered', from: pBounty, to: h.bounty });
    }
    if (h.streak != null && pStreak != null) {
      const hit = MILESTONES.filter((m) => pStreak < m && h.streak >= m).at(-1);
      if (hit) events.push({ ...base, kind: 'streak', streak: h.streak });
      if (h.streak < pStreak && pStreak >= 3 && died) events.push({ ...base, kind: 'ended', streak: pStreak, ...(who() && { by: who() }) });
    }
  }
  return { events, hunters, claims };
}

const hiddenNames = async (db) => new Set((await db.prepare('SELECT name FROM hidden_players').all()).results.map((r) => String(r.name).toLowerCase()));

// Everyone's latest numbers, a player's accounts as one (their newest account's).
async function everyone(db, where) {
  const main = canonName('s.name');
  const [latest, best] = await db.batch([
    db.prepare(`SELECT ${main} AS main, ${canonUuid('s.name', 's.uuid')} AS uuid, s.ts, s.backend, s.data FROM pvp_backends s WHERE ${notHidden(main)}${where('s.backend')} ORDER BY s.ts DESC LIMIT 5000`),
    db.prepare(`SELECT ${canonName('h.name')} AS main, MAX(h.streak) AS best FROM pvp_history h WHERE 1${where('h.backend')} GROUP BY main`),
  ]);
  const bestOf = new Map(best.results.map((r) => [String(r.main).toLowerCase(), r.best]));
  const players = [];
  const seen = new Set();
  for (const r of latest.results) {
    const key = String(r.main).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    let p;
    try { p = JSON.parse(r.data); } catch { continue; }
    players.push({ name: r.main, uuid: r.uuid || null, ts: r.ts, ...(r.backend && { backend: r.backend }), ...p, best: Math.max(bestOf.get(key) ?? 0, p.streak ?? 0) });
  }
  return players;
}

// GET /api/pvp/summary
//   { players: [{ name, uuid, ts, bounty?, bounty_text?, bounty_short?, rank?, streak?, best, kills?, deaths?, kdr? }],
//     servers: [the servers of a network there are numbers from], currency: { pre, suf }, events: [...] (see feed), hunters: [{ name, amount, count }] most claimed first,
//     claims: [death id] the deaths that claimed a bounty }
async function summary(env, url, { opts, where }) {
  const db = env.DB;
  const [players, hidden, servers] = await Promise.all([everyone(db, where), hiddenNames(db),
    db.prepare(`SELECT DISTINCT backend FROM pvp_backends WHERE 1${where('backend')}`).all()]);
  // (with "No bounty activity", no feed and no hunters)
  // (the claims are worked out either way: the chart shows bounty kills even with "No bounty activity")
  const { events, hunters, claims } = await feed(db, hidden, where);
  return json({
    claims,
    players,
    servers: servers.results.map((r) => r.backend).filter((b) => b && b !== UNKNOWN_BACKEND),
    currency: currencyOf(players.map((p) => p.bounty_text)),
    events: opts?.nofeed ? [] : events.slice(0, FEED),
    hunters: opts?.nofeed ? [] : Object.entries(hunters).map(([name, h]) => ({ name, ...h })).sort((a, b) => b.amount - a.amount || b.count - a.count).slice(0, 25),
  });
}

// GET /api/pvp/player?name=…
//   { pvp: { ts, …their numbers, best } | null, history: [[ts, bounty, streak, kills, deaths]] (the last 90 days, oldest
//     first), place: [their place on the bounty board, how many have a bounty] | null, currency, events (theirs, as
//     victim or claimer), hunted: { amount, count } (bounties they claimed) }
async function player(env, url, { opts, where }) {
  const db = env.DB;
  const name = url.searchParams.get('name') || '';
  if (!NAME_RE.test(name)) return json({ error: 'bad name' }, 400);
  const group = await playerGroup(db, { name });
  if (!group) return json({ pvp: null, history: [] });
  if (await db.prepare('SELECT 1 FROM hidden_players WHERE name = ?').bind(group.name).first()) return json({ error: 'not found' }, 404);
  const marks = group.names.map(() => '?').join(', ');
  const [players, hidden, hist] = await Promise.all([
    everyone(db, where),
    hiddenNames(db),
    db.prepare(`SELECT ts, bounty, streak, kills, deaths, backend FROM pvp_history WHERE name IN (${marks}) AND ts >= ?${where('backend')} ORDER BY ts LIMIT 5000`)
      .bind(...group.names, Math.floor(Date.now() / 1000) - 90 * 86400).raw(),
  ]);
  const mine = new Set(group.names.map((n) => n.toLowerCase()));
  const me = players.find((p) => mine.has(p.name.toLowerCase())) || null;
  if (!me) return json({ pvp: null, history: [] });
  const wanted = players.filter((p) => p.bounty > 0).sort((a, b) => b.bounty - a.bounty);
  const at = wanted.findIndex((p) => p === me);
  const { events, hunters } = opts?.nofeed ? { events: [], hunters: {} } : await feed(db, hidden, where);
  const hunted = Object.entries(hunters).filter(([n]) => mine.has(n.toLowerCase())).reduce((t, [, h]) => ({ amount: t.amount + h.amount, count: t.count + h.count }), { amount: 0, count: 0 });
  return json({
    pvp: me,
    history: hist.filter((h) => goesWith({ backend: h[5] }, me.backend ?? '')).map((h) => h.slice(0, 5)),
    place: at >= 0 ? [me.rank || at + 1, wanted.length] : null,
    currency: currencyOf(players.map((p) => p.bounty_text)),
    events: events.filter((e) => mine.has(e.name.toLowerCase()) || (e.by && mine.has(e.by.toLowerCase()))).slice(0, 20),
    hunted,
  });
}

export const routes = { '/api/pvp/summary': summary, '/api/pvp/player': player };

// (for the tests)
export { cleanPvp, currencyOf };
