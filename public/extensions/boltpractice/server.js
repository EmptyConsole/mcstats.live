// The Bolt Practice Stats extension's part in the Worker (the rest is extension.js and extension.css here): each player's numbers from
// Refine Development's Bolt, a practice plugin (duels and queues), kept and read back for the Combat page and player pages.
//
// It's bundled into the Worker through src/pages/extensions.js (`server`), and kept out of the site's public files by
// public/.assetsignore. The Worker asks it at three places:
//   gear(db, reports, backend)   every gear upload from the server mod (backend: which server of a network it's from), whether or not
//                       the extension is on: statements to keep the numbers in it
//   wants(report)       whether an upload has what it's for: the first one switches it on (src/pages/extensions.js `auto`)
//   routes              its own API, answered only where the extension is switched on (src/core/api.js)
//
// The server mod (2.40.0, the Paper plugin with PlaceholderAPI and Bolt) sends `rpg.bolt` with each online player's gear report:
// { kills?, wins?, ranked_wins?, winstreak?, kdr?, tournament_wins?, event_wins?, elo? }, from Bolt's own placeholders
// (%bolt_stats_kills% and so on). They're all time, as Bolt counts them. Kept in the server's database (src/core/schema.js v42):
//   bolt_backends  each player's latest numbers on each server of a network
// A player's Elo on one server isn't their Elo on another, so nothing here adds two servers' together.
//
//   GET /api/bolt/summary   { servers: [ids of a network's servers with numbers], players: [{ name, uuid, ts, …numbers }] }
//       With numbers from several servers and none picked (?backend=), only their ids: the page asks again for one of them.
//   GET /api/bolt/player?name=<name>   { servers: [{ backend, ts, …numbers, ranks: { elo?: [rank, of], wins?: [rank, of] } }] }
//       their numbers on each server, where they were last first
import { canonName, canonUuid, playerGroup } from '../../../src/stats/aliases.js';
import { sqlBackend } from '../../../src/stats/backends.js';
import { notHidden } from '../../../src/stats/hidden.js';
import { json } from '../../../src/core/util.js';

const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const COUNTS = ['kills', 'wins', 'ranked_wins', 'winstreak', 'tournament_wins', 'event_wins', 'elo'];

// What the mod sent, re-checked; null when there's nothing in it.
export function cleanBolt(b) {
  if (!b || typeof b !== 'object') return null;
  const out = {};
  for (const k of COUNTS) if (Number.isFinite(b[k]) && b[k] >= 0 && b[k] <= 1e9) out[k] = Math.round(b[k]);
  if (Number.isFinite(b.kdr) && b.kdr >= 0 && b.kdr <= 1e6) out.kdr = Math.round(b.kdr * 100) / 100;
  return Object.keys(out).length ? out : null;
}

export const wants = (report) => !!cleanBolt(report?.rpg?.bolt);

export async function gear(db, reports, backend = '') {
  return reports.map(({ name, uuid, ts, report }) => [name, uuid, ts, cleanBolt(report?.rpg?.bolt)]).filter((r) => r[3]).map(([name, uuid, ts, bolt]) => db.prepare(
    `INSERT INTO bolt_backends (name, backend, uuid, ts, data) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(name, backend) DO UPDATE SET uuid = excluded.uuid, ts = excluded.ts, data = excluded.data WHERE excluded.ts >= bolt_backends.ts`
  ).bind(name, backend, uuid, ts, JSON.stringify(bolt)));
}

// Everyone on one server, an account merged with others counting as the newest of them.
async function everyone(db, backend) {
  const main = canonName('s.name');
  const { results } = await db.prepare(
    `SELECT ${main} AS name, ${canonUuid('s.name', 's.uuid')} AS uuid, s.ts, s.data FROM bolt_backends s
     WHERE s.backend = ${sqlBackend(backend)} AND ${notHidden(main)} ORDER BY s.ts DESC LIMIT 5000`
  ).all();
  const players = new Map();
  for (const r of results) {
    const key = String(r.name).toLowerCase();
    if (!players.has(key)) players.set(key, { name: r.name, uuid: r.uuid || null, ts: r.ts, ...JSON.parse(r.data) });
  }
  return [...players.values()];
}

async function summary(env, url, { where }) {
  const servers = (await env.DB.prepare(`SELECT DISTINCT backend FROM bolt_backends WHERE 1${where('backend')}`).all()).results.map((r) => r.backend);
  return json({ servers: servers.filter(Boolean), players: servers.length === 1 ? await everyone(env.DB, servers[0]) : [] });
}

async function player(env, url, { where }) {
  const db = env.DB;
  const name = url.searchParams.get('name') || '';
  if (!NAME_RE.test(name)) return json({ error: 'bad name' }, 400);
  const group = await playerGroup(db, { name });
  if (!group) return json({ servers: [] });
  if (await db.prepare('SELECT 1 FROM hidden_players WHERE name = ?').bind(group.name).first()) return json({ error: 'not found' }, 404);
  const { results } = await db.prepare(
    `SELECT backend, ts, data FROM bolt_backends WHERE name IN (${group.names.map(() => '?').join(', ')})${where('backend')} ORDER BY ts DESC`
  ).bind(...group.names).all();
  const mine = new Set(group.names.map((n) => n.toLowerCase()));
  const servers = [];
  for (const r of results) {
    if (servers.some((s) => s.backend === r.backend)) continue; // (an older one, of another of their accounts)
    const own = JSON.parse(r.data);
    const others = (await everyone(db, r.backend)).filter((p) => !mine.has(p.name.toLowerCase()));
    const ranks = {};
    for (const k of ['elo', 'wins']) {
      if (own[k] == null) continue;
      const theirs = others.filter((p) => p[k] != null);
      ranks[k] = [1 + theirs.filter((p) => p[k] > own[k]).length, theirs.length + 1];
    }
    servers.push({ backend: r.backend, ts: r.ts, ...own, ranks });
  }
  return json({ servers });
}

export const routes = { '/api/bolt/summary': summary, '/api/bolt/player': player };
