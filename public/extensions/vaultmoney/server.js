// The Vault Money extension's part in the Worker (the rest is extension.js and extension.css here): who has the most money on each
// server, and a player's own. Bundled in through src/pages/extensions.js (`server`), never served (public/.assetsignore).
//
// It keeps nothing of its own. The server mod (2.9.0, the Paper plugin with PlaceholderAPI and its Vault expansion) sends each
// player's balance, and any currencies the owner named in mcstats-rpg.properties, with their gear report; the MMOCore extension's
// server.js keeps them in rpg_backends, whether or not either extension is on. So this has everyone's the moment it's switched on.
//
// Money on one server of a network isn't money on another, so nothing here ever adds two servers' together.
//
//   GET /api/money/top                 { servers: [ids of a network's servers with money], currencies: [{ id, name }],
//                                        players: [{ name, uuid, ts, v: { currency id: amount } }] }
//       With money on several servers and none picked (?backend=), only their ids: the page asks again for one of them.
//   GET /api/money/player?name=<name>  { servers: [{ backend, ts, money: [{ id, name, v, t? }], ranks: { id: [rank, of] } }] }
//       their balances on each server, where they were last first
import { canonName, canonUuid, playerGroup } from '../../../src/stats/aliases.js';
import { UNKNOWN_BACKEND, sqlBackend } from '../../../src/stats/backends.js';
import { notHidden } from '../../../src/stats/hidden.js';
import { cached } from '../../../src/core/cache.js';
import { json } from '../../../src/core/util.js';

const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const BOARD = 250; // a currency's richest that are sent
const HAS = "json_array_length(data, '$.money') > 0";

// The servers anyone has money on ('' alone on a single one), of those the extension is for.
const serversWith = async (db, where) => (await db.prepare(`SELECT DISTINCT backend FROM rpg_backends WHERE ${HAS}${where('backend')}`).all())
  .results.map((r) => r.backend).filter((b) => b !== UNKNOWN_BACKEND);

// One server's board: an account merged with others counts as the newest of them, as on the RPG tab.
const board = (db, backend) => cached(db, `money:${backend}`, 120, async () => {
  const main = canonName('s.name');
  const { results } = await db.prepare(
    `SELECT ${main} AS name, ${canonUuid('s.name', 's.uuid')} AS uuid, s.ts, json_extract(s.data, '$.money') AS money
     FROM rpg_backends s WHERE s.backend = ${sqlBackend(backend)} AND json_array_length(s.data, '$.money') > 0 AND ${notHidden(main)} ORDER BY s.ts DESC`
  ).all();
  const players = new Map(), names = new Map();
  for (const r of results) {
    const key = String(r.name).toLowerCase();
    if (players.has(key)) continue;
    const v = {};
    for (const c of JSON.parse(r.money)) {
      v[c.id] = c.v;
      if (!names.has(c.id)) names.set(c.id, c.name); // (the newest report's name for it)
    }
    players.set(key, { name: r.name, uuid: r.uuid || null, ts: r.ts, v });
  }
  const list = [...players.values()], top = new Set();
  for (const id of names.keys()) for (const p of list.filter((x) => id in x.v).sort((a, b) => b.v[id] - a.v[id]).slice(0, BOARD)) top.add(p);
  // (the balance first, then the owner's own in the order they're named)
  const currencies = [...names].map(([id, name]) => ({ id, name })).sort((a, b) => (b.id === 'balance') - (a.id === 'balance') || a.id.localeCompare(b.id));
  return { currencies, players: [...top] };
});

async function top(env, url, { where }) {
  const servers = await serversWith(env.DB, where);
  const one = servers.length === 1 ? await board(env.DB, servers[0]) : { currencies: [], players: [] };
  return json({ servers: servers.filter(Boolean), ...one });
}

async function player(env, url, { where }) {
  const db = env.DB;
  const name = url.searchParams.get('name') || '';
  if (!NAME_RE.test(name)) return json({ error: 'bad name' }, 400);
  const group = await playerGroup(db, { name });
  if (!group) return json({ servers: [] });
  if (await db.prepare('SELECT 1 FROM hidden_players WHERE name = ?').bind(group.name).first()) return json({ error: 'not found' }, 404);
  const marks = group.names.map(() => '?').join(', ');
  const { results } = await db.prepare(
    `SELECT backend, ts, json_extract(data, '$.money') AS money FROM rpg_backends WHERE name IN (${marks}) AND ${HAS}${where('backend')} ORDER BY ts DESC`
  ).bind(...group.names).all();
  const servers = [];
  for (const r of results) {
    if (r.backend === UNKNOWN_BACKEND || servers.some((s) => s.backend === r.backend)) continue;
    const money = JSON.parse(r.money).map(({ id, name: called, v, t }) => ({ id, name: called, v, ...(t && { t }) }));
    const ranks = {};
    for (const c of money) {
      const n = await db.prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(json_extract(m.value, '$.v') > ?1), 0) AS above FROM rpg_backends s, json_each(s.data, '$.money') m
         WHERE s.backend = ?2 AND json_extract(m.value, '$.id') = ?3 AND s.name NOT IN (${group.names.map((_, i) => `?${i + 4}`).join(', ')}) AND ${notHidden(canonName('s.name'))}`
      ).bind(c.v, r.backend, c.id, ...group.names).first();
      ranks[c.id] = [n.above + 1, n.n + 1];
    }
    servers.push({ backend: r.backend, ts: r.ts, money, ranks });
  }
  return json({ servers });
}

export const routes = { '/api/money/top': top, '/api/money/player': player };
