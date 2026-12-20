// Join addresses: the address players typed to connect (play.example.net, a numeric IP, an address made for one
// advert), from mod 2.19.0. The mod sends each online player's with its list of who's on (src/stats/online.js), and the
// minute check keeps it with their session (src/stats/poll.js). The Activity page's "Join addresses" (shown to admins only:
// a server may have addresses it doesn't advertise) counts, for a range, how many players came in through each,
// how many of them were new, and how many sessions began there.

import { canonName } from './aliases.js';
import { notHidden } from './hidden.js';
import { json } from '../core/util.js';

// What the mod sent as a player's address -> a clean one (lower case, no port, no Forge marker), or null.
export function cleanHost(v) {
  if (typeof v !== 'string') return null;
  let s = v.split('\u0000')[0].trim().toLowerCase();
  if (/^[^:]+:\d+$/.test(s)) s = s.replace(/:\d+$/, '');
  s = s.replace(/\.$/, '');
  return /^[a-z0-9_.:\[\]-]{1,100}$/.test(s) ? s : null;
}

// GET /api/joins?from=&to= (this server's admins; checked by the caller)
//   { from, to, hosts: [{ host, players, new_players, sessions }], unknown: sessions without one, since }
export async function readJoins(env, url, season) {
  const db = env.DB;
  const now = Math.floor(Date.now() / 1000);
  let to = Math.min(Math.floor(Number(url.searchParams.get('to')) || now), season.hi);
  let from = Math.max(Math.floor(Number(url.searchParams.get('from')) || to - 30 * 86400), season.lo);
  if (from >= to) return json({ from, to, hosts: [], unknown: 0, since: null });
  const player = `lower(${canonName('p.name')})`;
  const { results } = await db.prepare(
    `SELECT s.host, COUNT(DISTINCT ${player}) AS players, COUNT(*) AS sessions,
            COUNT(DISTINCT CASE WHEN p.first_seen >= ?1 THEN ${player} END) AS new_players
     FROM sessions s JOIN players p ON p.uuid = s.uuid
     WHERE s.end_ts >= ?1 AND s.start_ts >= ?1 AND s.start_ts < ?2 AND s.host IS NOT NULL AND ${notHidden('p.name')}
     GROUP BY s.host ORDER BY players DESC, sessions DESC LIMIT 50`
  ).bind(from, to).all();
  const unknown = await db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE end_ts >= ?1 AND start_ts >= ?1 AND start_ts < ?2 AND host IS NULL').bind(from, to).first();
  const since = await db.prepare('SELECT MIN(start_ts) AS ts FROM sessions WHERE host IS NOT NULL').first();
  return json({ from, to, hosts: results, unknown: unknown?.n ?? 0, since: since?.ts ?? null });
}
