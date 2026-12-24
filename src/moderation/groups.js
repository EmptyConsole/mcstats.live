// LuckPerms groups on the Moderation page: which groups a flagged player was in, and what those groups may do, so whoever
// reviews a rewind can tell a cheater from someone who is allowed to fly.
//
// The groups themselves are known from any mod since 2.9.0: each online player's primary group (player_groups) and the
// server's groups with their names and colours (group_catalog), both kept by src/stats/teamsync.js. A rewind keeps the
// player's as they were when it was made, in its ctx.groups, the primary one first: from mod 2.28.0 every group they
// were put in, from an older one the primary group. One made before that shows the group they're in now.
//
// What a group may do comes from mod 2.28.0, as an event of its own among the moderation ones (ingest.js), whenever it
// changed:
//   { t: 'groups', groups: [{ id, parents?: [ids], perms: [{ p, no?: true, in?: 'world=nether' }], more?: n }] }
// It's always every group, and replaces what was kept (group_perms, one row per group for each backend of a network).
// no: the permission is denied; in: it only counts there; more: how many the mod left out. Only those who
// moderate ever see it: a permission list says a lot about how a server is run.
import { groupCatalog } from '../stats/teamsync.js';

export const GROUPS_MOD = '2.28.0'; // the first mod that says what groups may do
const GROUP_ID = /^[^\s\u0000-\u001f\u007f]{1,48}$/;
const MAX_GROUPS = 64, MAX_PERMS = 500, MAX_OWN = 12;
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

// A list of group ids as the mod sent it: lower case, each once.
export const cleanGroups = (list, max = MAX_OWN) => (Array.isArray(list)
  ? [...new Set(list.filter((g) => typeof g === 'string' && GROUP_ID.test(g)).map((g) => g.toLowerCase()))].slice(0, max) : []);

export async function keepGroupPerms(env, e) {
  if (!Array.isArray(e.groups)) return;
  const now = Math.floor(Date.now() / 1000), backend = env.BACKEND || '', rows = new Map();
  for (const g of e.groups.slice(0, MAX_GROUPS)) {
    const [id] = cleanGroups([g?.id]);
    if (!id) continue;
    const all = (Array.isArray(g.perms) ? g.perms : []).filter((x) => text(x?.p, 200));
    const perms = all.slice(0, MAX_PERMS).map((x) => ({ p: text(x.p, 200), ...(x.no === true && { no: true }), ...(text(x.in, 120) && { in: text(x.in, 120) }) }));
    const more = (Number.isInteger(g.more) && g.more > 0 ? Math.min(g.more, 1e6) : 0) + all.length - perms.length;
    rows.set(id, JSON.stringify({ parents: cleanGroups(g.parents, MAX_GROUPS), perms, ...(more && { more }) }));
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM group_perms WHERE backend = ?').bind(backend),
    ...[...rows].map(([id, data]) => env.DB.prepare('INSERT INTO group_perms (backend, id, data, ts) VALUES (?, ?, ?, ?)').bind(backend, id, data, now)),
  ]);
}

// The primary group of a player as the mod last said, or null.
export const groupOf = (env, uuid) => env.DB.prepare('SELECT grp FROM player_groups WHERE uuid = ? AND grp IS NOT NULL ORDER BY ts DESC LIMIT 1').bind(uuid).first().then((r) => r?.grp ?? null);

// The groups of everyone who has a rewind, as they are now: Map of uuid -> group id.
export async function groupsNow(env) {
  const { results } = await env.DB.prepare('SELECT uuid, grp FROM player_groups WHERE grp IS NOT NULL AND uuid IN (SELECT uuid FROM rewinds) ORDER BY ts').all();
  return new Map(results.map((r) => [r.uuid, r.grp])); // (a player who changed their name has two: the newest counts)
}

// What a group is called and its colour, for a tag: { id, name?, color? }.
export async function tagger(env) {
  const known = new Map((await groupCatalog(env.DB)).map((g) => [g.id, g]));
  return (id) => {
    const g = known.get(id);
    return { id, ...((g?.name || g?.prefix) && { name: g.name || g.prefix }), ...(g?.color && { color: g.color }) };
  };
}

// The primary groups of everyone who was on between two moments (unix seconds): { uuid: group id }.
export async function groupsAround(env, from, to) {
  const { results } = await env.DB.prepare(
    `SELECT uuid, grp FROM player_groups WHERE grp IS NOT NULL AND uuid IN (SELECT uuid FROM sessions WHERE end_ts >= ?1 AND start_ts <= ?2) ORDER BY ts LIMIT 1000`
  ).bind(from - 180, to + 120).all();
  return Object.fromEntries(results.map((r) => [r.uuid, r.grp]));
}

// What these groups may do, and after them the groups they inherit from: [{ id, name?, color?, own, parents, perms, more? }],
// or null when the mod hasn't said (own: one of `ids`, rather than one they inherit from).
export async function permissionsOf(env, backend, ids, tag) {
  if (!ids.length) return null;
  const { results } = await env.DB.prepare('SELECT id, data FROM group_perms WHERE backend = ?').bind(backend || '').all();
  const known = new Map(results.map((r) => [r.id, r.data]));
  const out = [], seen = new Set(ids), queue = [...ids];
  for (let i = 0; i < queue.length; i++) {
    if (!known.has(queue[i])) continue;
    const g = JSON.parse(known.get(queue[i]));
    out.push({ ...tag(queue[i]), own: i < ids.length, ...g });
    for (const p of g.parents) if (!seen.has(p)) { seen.add(p); queue.push(p); }
  }
  return out.length ? out : null;
}
