// The WysternCraft Fishing extension's part in the Worker (the rest is extension.js and extension.css here): each
// player's catches, unique catches and sea creatures from the WysternFishing plugin, with where they rank and the
// server's top fishers, kept and read back for players' pages.
//
// It's bundled into the Worker through src/pages/extensions.js (`server`), and kept out of the site's public files by
// public/.assetsignore. The Worker asks it at three places:
//   gear(db, reports, backend)   every gear upload from the server mod (backend: which server of a network it's from), whether or not the extension is on (so switching it on
//                       shows what was already reported): statements to keep the numbers in it
//   wants(report)       whether an upload has what it's for: the first one switches it on (src/pages/extensions.js `auto`)
//   routes              its own API, answered only where the extension is switched on (src/core/api.js)
//
// The server mod (2.11.0, the Paper plugin with PlaceholderAPI and WysternFishing) sends `rpg.fishing` with each online
// player's gear report, at most once a minute and only when something changed: { catches, unique, creatures, rank:
// { catches?, unique?, creatures? }, top? }, read from %wysternfishing_catches%, _unique%, _creatures% and
// _rank_<kind>% ("-", unranked, is left out). top is the plugin's own top ten of each kind ({ kind: [[name, value]] },
// from %wysternfishing_top_<kind>_<n>_name% and _value%); it's the same for everyone, so it comes with one player's
// report only. Kept in the server's database (src/core/schema.js v13 and v40), each
// row with the server of a network it's from:
//   fishing_backends  each player's latest numbers on each server
//   fishing_history  a row whenever one of their counts changed, for their catches over time
//   fishing_top_backends  the plugin's top ten of each kind, as last sent
//
//   GET /api/fishing/player?name=<name>   one player's, with the top fishers of each kind

import { canonName, canonUuid, playerGroup } from '../../../src/stats/aliases.js';
import { UNKNOWN_BACKEND, goesWith } from '../../../src/stats/backends.js';
import { notHidden } from '../../../src/stats/hidden.js';
import { json } from '../../../src/core/util.js';

const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
export const KINDS = ['catches', 'unique', 'creatures'];
const TOP = 10;

const int = (v, lim = 1e12) => (Number.isFinite(v) && v >= 0 && v <= lim ? Math.round(v) : null);

// What the mod sent, re-checked; null when there's nothing in it.
function cleanFishing(r) {
  if (!r || typeof r !== 'object') return null;
  const out = {};
  for (const k of KINDS) { const v = int(r[k]); if (v !== null) out[k] = v; }
  if (!Object.keys(out).length) return null;
  const rank = {};
  for (const k of KINDS) { const v = int(r.rank?.[k], 1e7); if (v) rank[k] = v; }
  if (Object.keys(rank).length) out.rank = rank;
  if (r.top && typeof r.top === 'object') {
    const top = {};
    for (const k of KINDS) {
      const list = (Array.isArray(r.top[k]) ? r.top[k] : []).slice(0, TOP)
        .filter((row) => Array.isArray(row) && typeof row[0] === 'string' && NAME_RE.test(row[0]) && int(row[1]) !== null)
        .map(([name, v]) => [name, int(v)]);
      if (list.length) top[k] = list;
    }
    if (Object.keys(top).length) out.top = top;
  }
  return out;
}

export const wants = (report) => !!cleanFishing(report?.rpg?.fishing);

// Statements keeping these players' numbers, a history row for each whose counts changed (or who's new), and the top
// lists when a report brought them.
export async function gear(db, reports, backend = '') {
  const got = reports.map(({ name, uuid, ts, report }) => ({ name, uuid, ts, f: cleanFishing(report?.rpg?.fishing) })).filter((r) => r.f);
  if (!got.length) return [];
  const names = got.map((r) => r.name);
  const { results } = await db.prepare(`SELECT name, ts, catches, uniq, creatures FROM fishing_backends WHERE backend = ? AND name IN (${names.map(() => '?').join(', ')})`).bind(backend, ...names).all();
  const had = new Map(results.map((r) => [r.name, r]));
  const out = [];
  for (const { name, uuid, ts, f } of got) {
    const old = had.get(name);
    if (f.top) {
      for (const [kind, list] of Object.entries(f.top)) {
        out.push(db.prepare('INSERT INTO fishing_top_backends (kind, ts, data, backend) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(kind, backend) DO UPDATE SET ts = excluded.ts, data = excluded.data WHERE excluded.ts >= fishing_top_backends.ts')
          .bind(kind, ts, JSON.stringify(list), backend));
      }
    }
    if (old && old.ts > ts) continue; // an older report arriving late
    const { top, ...mine } = f;
    const row = [f.catches ?? null, f.unique ?? null, f.creatures ?? null];
    out.push(db.prepare(
      `INSERT INTO fishing_backends (name, uuid, ts, catches, uniq, creatures, data, backend) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT(name, backend) DO UPDATE SET uuid = excluded.uuid, ts = excluded.ts, catches = excluded.catches, uniq = excluded.uniq,
         creatures = excluded.creatures, data = excluded.data`
    ).bind(name, uuid, ts, ...row, JSON.stringify(mine), backend));
    const changed = !old || [old.catches, old.uniq, old.creatures].some((v, i) => (v ?? null) !== row[i]);
    if (changed) out.push(db.prepare('INSERT INTO fishing_history (name, ts, catches, uniq, creatures, backend) VALUES (?, ?, ?, ?, ?, ?)').bind(name, ts, ...row, backend));
  }
  return out;
}

// GET /api/fishing/player?name=…
//   { fishing: { ts, catches?, unique?, creatures?, rank: { kind: place }, ranked: { kind: 'plugin' | 'site' } } | null,
//     history: [[ts, catches, unique, creatures]] the last 90 days, oldest first,
//     top: { kind: [{ name, value, uuid? }] } the top ten of each, from the plugin (every player it counts, online or
//       not) where it has sent them, else worked out from the players the mod has reported,
//     from: { kind: 'plugin' | 'site' } which of those each list is,
//     players: how many players the site has fishing numbers for }
// A rank the plugin didn't give (an older report, or "-") is worked out the same way, among the players reported.
async function player(env, url, { where }) {
  const db = env.DB;
  const name = url.searchParams.get('name') || '';
  if (!NAME_RE.test(name)) return json({ error: 'bad name' }, 400);
  const group = await playerGroup(db, { name });
  if (!group) return json({ fishing: null, history: [] });
  if (await db.prepare('SELECT 1 FROM hidden_players WHERE name = ?').bind(group.name).first()) return json({ error: 'not found' }, 404);
  const marks = group.names.map(() => '?').join(', ');
  const main = canonName('s.name');
  const [everyone, hist, tops, hidden, aliases] = await db.batch([
    db.prepare(`SELECT ${main} AS main, ${canonUuid('s.name', 's.uuid')} AS uuid, s.ts, s.backend, s.data FROM fishing_backends s WHERE ${notHidden(main)}${where('s.backend')} ORDER BY s.ts DESC LIMIT 5000`),
    db.prepare(`SELECT ts, backend, catches, uniq, creatures FROM fishing_history WHERE name IN (${marks}) AND ts >= ?${where('backend')} ORDER BY ts LIMIT 5000`)
      .bind(...group.names, Math.floor(Date.now() / 1000) - 90 * 86400),
    db.prepare('SELECT kind, backend, data FROM fishing_top_backends'),
    db.prepare('SELECT name FROM hidden_players'),
    db.prepare('SELECT alias, name FROM player_aliases'),
  ]);
  // everyone's latest numbers, a player's accounts as one (their newest account's)
  const players = [];
  const seen = new Set();
  for (const r of everyone.results) {
    const key = String(r.main).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    try { players.push({ name: r.main, uuid: r.uuid || null, ts: r.ts, backend: r.backend, ...JSON.parse(r.data) }); } catch { /* unreadable */ }
  }
  const mine = new Set(group.names.map((n) => n.toLowerCase()));
  const me = players.find((p) => mine.has(p.name.toLowerCase()));
  if (!me) return json({ fishing: null, history: [] });

  const hiddenSet = new Set(hidden.results.map((r) => String(r.name).toLowerCase()));
  const uuidOf = new Map(players.map((p) => [p.name.toLowerCase(), p.uuid]));
  const top = {}, from = {};
  const pluginTop = Object.fromEntries(tops.results.filter((r) => goesWith(r, me.backend)).sort((a, b) => (a.backend === UNKNOWN_BACKEND ? -1 : 1) - (b.backend === UNKNOWN_BACKEND ? -1 : 1)).map((r) => { try { return [r.kind, JSON.parse(r.data)]; } catch { return [r.kind, []]; } }));
  // the plugin ranks accounts, so one that's merged into a player is that player here, once, at the higher of the two
  const mainOf = new Map(aliases.results.map((r) => [String(r.alias).toLowerCase(), r.name]));
  for (const k of KINDS) {
    const listed = new Set();
    const list = (pluginTop[k] || []).map(([n, value]) => [mainOf.get(n.toLowerCase()) || n, value])
      .filter(([n]) => !hiddenSet.has(n.toLowerCase()) && !listed.has(n.toLowerCase()) && listed.add(n.toLowerCase()));
    if (list.length) {
      top[k] = list.map(([n, value]) => ({ name: n, value, uuid: uuidOf.get(n.toLowerCase()) || null }));
      from[k] = 'plugin';
    } else {
      top[k] = players.filter((p) => p[k] > 0).sort((a, b) => b[k] - a[k] || a.name.localeCompare(b.name)).slice(0, TOP)
        .map((p) => ({ name: p.name, value: p[k], uuid: p.uuid }));
      from[k] = 'site';
    }
  }
  const rank = { ...(me.rank || {}) };
  const ranked = Object.fromEntries(Object.keys(rank).map((k) => [k, 'plugin']));
  for (const k of KINDS) {
    if (rank[k] || !(me[k] > 0)) continue;
    rank[k] = 1 + players.filter((p) => p !== me && p[k] > me[k]).length;
    ranked[k] = 'site';
  }
  const { name: _n, uuid: _u, backend: _b, ...numbers } = me;
  return json({
    fishing: { ...numbers, rank, ranked },
    history: hist.results.filter((h) => goesWith(h, me.backend)).map((h) => [h.ts, h.catches, h.uniq, h.creatures]),
    top,
    from,
    players: players.length,
  });
}

export const routes = { '/api/fishing/player': player };

// (for the tests)
export { cleanFishing };
