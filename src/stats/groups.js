// Players' groups: what kind of player someone is (a rank like VIP, staff, a class), which a server's pages color names by
// and can split the Activity page by. They aren't teams: nobody plays against another group, so the Combat page knows
// nothing of them. Teams are an extension of their own, for the few servers with sides (src/stats/teamsync.js).
//
// Kept apart from seasons, since a rank doesn't end with one (schema v44):
//   group_defs     the groups, in their order, with their names and colors; game = 1 for one made from what the mod sent
//   group_members  who's in which; hand = 1 when an admin put them there ('' then means in no group)
//   group_history  the groups players were in before, so what they did then counts for the group they were in then
//
// Where they come from (GROUP_SOURCE, Admin → Groups → "Groups come from"):
//   ''         each player's LuckPerms primary group, while the server has the LuckPerms extension (mod 2.9.0)
//   'classes'  each player's MMOCore class
//   'hand'     only who an admin puts in them
// Whichever it is, a player an admin put in a group by hand stays in it: the game's answer is only for the others.
import { hasExtension } from '../pages/extensions.js';
import { groupCatalog, lighter, paletteFor, playerClasses, teamSlug } from './teamsync.js';

export const GROUP_SOURCES = ['', 'classes', 'hand'];

// What groups are used for (GROUP_USE, kept like TEAM_USE): names colored by group, and the Activity page's by-group
// charts. Where the server has teams doing the same, the teams go first.
export const GROUP_USES = ['names', 'activity'];
export function groupUseOf(settings) {
  const v = settings.GROUP_USE;
  const on = v == null || v === '' ? GROUP_USES : v.split(',');
  return Object.fromEntries(GROUP_USES.map((k) => [k, on.includes(k)]));
}
export function cleanGroupUse(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return GROUP_USES.filter((k) => v[k] === true).join(',') || '-';
}

// 'luckperms', 'classes' or 'hand': where the groups come from now.
export const groupSourceOf = (settings) => settings.GROUP_SOURCE || (hasExtension(settings, 'luckperms') ? 'luckperms' : 'hand');

// The groups and who's in them, as the dashboard and the admin page get them:
//   { groups: [{ id, name, short, color, color_dark, activity, activity_with, game? }], members: [[ign, group id, by hand]],
//     history: [{ ign, until, group }] }
// With the LuckPerms extension switched off, the ones that came from LuckPerms aren't there; what admins set by hand is.
export async function groupState(env) {
  const [defs, members, history] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, short, color, color_dark, show_activity, activity_with, game FROM group_defs ORDER BY sort, id'),
    env.DB.prepare('SELECT ign, grp, hand FROM group_members ORDER BY ign COLLATE NOCASE'),
    env.DB.prepare('SELECT ign, until, grp FROM group_history ORDER BY ign, until'),
  ]);
  const handOnly = !env.GROUP_SOURCE && !hasExtension(env, 'luckperms');
  const rows = members.results.filter((m) => !handOnly || m.hand);
  const used = new Set(rows.map((m) => m.grp));
  const names = new Set(rows.map((m) => m.ign.toLowerCase()));
  return {
    groups: defs.results.filter((g) => !handOnly || !g.game || used.has(g.id)).map((g) => ({
      id: g.id, name: g.name, short: g.short, color: g.color, color_dark: g.color_dark,
      activity: !!g.show_activity, activity_with: g.activity_with || null, ...(g.game && { game: true }),
    })),
    members: rows.map((m) => [m.ign, m.grp, !!m.hand]),
    history: history.results.filter((h) => !handOnly || names.has(h.ign.toLowerCase())).map((h) => ({ ign: h.ign, until: h.until, group: h.grp })),
  };
}

// What the game says of everyone, and how it names and colors each group: { people: [{ name, v }], catalog: [{ id, name?, color?, weight? }] }.
async function fromGame(env) {
  const source = groupSourceOf(env);
  if (source === 'classes') return playerClasses(env.DB);
  if (source !== 'luckperms') return { people: [], catalog: [] };
  const [people, catalog] = await Promise.all([
    env.DB.prepare('SELECT name, grp AS v FROM player_groups WHERE grp IS NOT NULL').all().then((r) => r.results), groupCatalog(env.DB),
  ]);
  return { people, catalog };
}

// Each player's group in the game, [[name, group id]], for the admin page to offer beside the groups set by hand.
export const gameGroups = async (env) => (await fromGame(env)).people.filter((p) => p.v).map((p) => [p.name, teamSlug(p.v)]).filter((p) => p[1]);

// Puts players in the groups the game says they're in, making a group for each one someone is in. Players an admin put
// in a group by hand are left where they are. Returns how many it moved.
export async function syncGroups(env) {
  if (groupSourceOf(env) === 'hand') return 0;
  const db = env.DB;
  const [{ people, catalog }, defs, members] = await Promise.all([
    fromGame(env),
    db.prepare('SELECT id, sort FROM group_defs').all().then((r) => r.results),
    db.prepare('SELECT ign, grp, hand FROM group_members').all().then((r) => r.results),
  ]);
  const stmts = [];
  const have = new Set(defs.map((g) => g.id));
  let sort = Math.max(0, ...defs.map((g) => g.sort + 1));
  const info = (v) => catalog.find((g) => g.id === v) || {};
  // (by weight, heaviest first, as LuckPerms ranks them)
  const values = [...new Set(people.map((p) => p.v).filter(Boolean))]
    .sort((a, b) => (info(b).weight ?? 0) - (info(a).weight ?? 0) || a.localeCompare(b));
  for (const v of values) {
    const id = teamSlug(v);
    if (!id || have.has(id)) continue;
    have.add(id);
    const g = info(v);
    const name = String(g.name || v).slice(0, 40);
    const color = /^#[0-9a-f]{6}$/i.test(g.color || '') ? g.color.toLowerCase() : paletteFor(id);
    stmts.push(db.prepare('INSERT OR IGNORE INTO group_defs (id, name, short, color, color_dark, sort, game) VALUES (?, ?, ?, ?, ?, ?, 1)')
      .bind(id, name, name.slice(0, 20), color, lighter(color), sort++));
  }
  const byName = new Map(members.map((m) => [m.ign.toLowerCase(), m]));
  const now = Math.floor(Date.now() / 1000);
  let moved = 0;
  for (const p of people) {
    const m = byName.get(p.name.toLowerCase());
    const grp = teamSlug(p.v) || '';
    if (m?.hand || (m?.grp || '') === grp) continue;
    moved++;
    stmts.push(...moveStmts(db, m?.ign || p.name, m?.grp, grp, false, now));
  }
  if (stmts.length) await db.batch(stmts);
  return moved;
}

// Statements that put a player in a group ('' none) from now on: the one they were in is kept in their history.
export function moveStmts(db, ign, was, grp, hand, now = Math.floor(Date.now() / 1000)) {
  return [
    ...(was && was !== grp ? [db.prepare('INSERT OR REPLACE INTO group_history (ign, until, grp) VALUES (?, ?, ?)').bind(ign, now, was)] : []),
    grp || hand
      ? db.prepare(`INSERT INTO group_members (ign, grp, hand) VALUES (?, ?, ?)
          ON CONFLICT(ign) DO UPDATE SET grp = excluded.grp, hand = excluded.hand`).bind(ign, grp, hand ? 1 : 0)
      : db.prepare('DELETE FROM group_members WHERE ign = ?').bind(ign),
  ];
}

// The groups come from somewhere else in the game now (LuckPerms ↔ classes): everyone who wasn't put in theirs by hand starts again
// from what it says, and the other source's groups go, unless someone is in one by hand.
export async function restartGroups(env) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM group_history WHERE ign NOT IN (SELECT ign FROM group_members WHERE hand = 1)'),
    env.DB.prepare('DELETE FROM group_members WHERE hand = 0'),
    env.DB.prepare('DELETE FROM group_defs WHERE game = 1 AND id NOT IN (SELECT grp FROM group_members)'),
    env.DB.prepare('UPDATE group_defs SET activity_with = NULL WHERE activity_with NOT IN (SELECT id FROM group_defs)'),
  ]);
  return syncGroups(env);
}
