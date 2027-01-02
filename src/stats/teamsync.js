// Teams that come from the game: LuckPerms groups, MMOCore guilds or MMOCore classes, instead of the roster an admin
// keeps by hand. And what a server's teams are used for (TEAM_USE): colouring names, the Activity page's by-team
// charts, the Combat page's scoreboard and kills chart, each switched on or off apart.
//
// A server's TEAM_SOURCE setting says where its teams come from (Admin → Teams → "Teams come from"):
//   ''        the roster (Admin → Players and Teams, or npm run roster:remote), as always
//   'groups'  each player's LuckPerms primary group (mod 2.9.0 sends it with who's online, any edition)
//   'guilds'  each player's MMOCore guild (mod 2.9.0, Paper with PlaceholderAPI, with their RPG stats)
//   'classes' each player's MMOCore class (any mod that sends RPG stats; read from rpg_backends, which the MMOCore
//             extension keeps, src/core/schema.js v40)
// What the mod last said is kept in player_groups (one row per player: their group and their guild) and the server's
// groups in group_catalog (display name, weight, prefix colour; schema v10). With groups or guilds as the source, the current
// season's roster and teams are kept in step with them here, so everything the dashboard does with teams (names in
// their colours, the by-team charts, the Combat leaderboard by team) works with them unchanged:
//   - a group or guild nobody has had a team for gets one, named after it, coloured by the group's prefix (a guild
//     gets one from a palette), and shown on the Combat scoreboard and chart from the start (an admin can hide it)
//   - a player whose group or guild changed gets a team_history row for the old one, so what they did before counts
//     for the team they were on then (as when an admin moves someone)
//   - a player with no guild (guilds as the source) or class has no team
// An admin's own edits to these teams (colours, names, where they show) stay; only who's on which team follows the game.
import { selectIn } from '../core/sql.js';

const SLUG_MAX = 24;
const PALETTE = ['#2f7de0', '#d4552d', '#1fa64a', '#a855f7', '#dd9a00', '#14918c', '#cf4689', '#6b7280', '#c42f2a', '#4f46e5'];

export const TEAM_SOURCES = ['', 'groups', 'guilds', 'classes'];

// What teams can be used for (Admin → Teams → "Use teams for"), kept in TEAM_USE as the ones switched on, joined by
// commas ('-' for none). Unset, all of them are on, as before the setting existed.
//   names     names coloured by team everywhere (a name off a team keeps its own colour from the game)
//   activity  the Activity page's By team and Share views (Players online, Daily activity, Busiest times)
//   combat    the Combat page's team scoreboard and its kills chart's colour per team
export const TEAM_USES = ['names', 'activity', 'combat'];
export function teamUseOf(settings) {
  const v = settings.TEAM_USE;
  const on = v == null || v === '' ? TEAM_USES : v.split(',');
  return Object.fromEntries(TEAM_USES.map((k) => [k, on.includes(k)]));
}
// The setting from { names, activity, combat } (true / false), or null if that isn't one.
export function cleanTeamUse(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return TEAM_USES.filter((k) => v[k] === true).join(',') || '-';
}

// What a server's pages call its teams (Admin → Teams → "Call them"), kept in TEAM_WORD: '' as their source suggests
// (groups when they're LuckPerms groups, else teams), or 'teams' or 'groups' whatever they come from.
export const TEAM_WORDS = ['', 'teams', 'groups'];
export const teamWordOf = (settings) => (TEAM_WORDS.includes(settings.TEAM_WORD) && settings.TEAM_WORD) || (settings.TEAM_SOURCE === 'groups' ? 'groups' : 'teams');

// A team id from a group's or guild's name: lowercase letters, digits and dashes (roster.team's rule).
export const teamSlug = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX) || null;

// The colour a dark page shows a team in: its own, lifted towards white (as the Teams card does for a picked colour).
function lighter(hex) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * 0.35);
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, '0')).join('')}`;
}
const paletteFor = (id) => {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

// Statements keeping what the mod said: players' groups (from who's online) and the server's groups.
//   players: [{ uuid, name, group? }], catalog: [{ id, name?, weight?, color?, prefix? }] | null
// -> { stmts, changed } (changed: whether anyone's group, or the list of groups, is new)
export async function noteGroups(db, players, catalog) {
  const stmts = [];
  let changed = false;
  const named = players.filter((p) => p.group);
  if (named.length) {
    const results = await selectIn(db, named.map((p) => p.name), (marks) => `SELECT name, grp FROM player_groups WHERE name IN (${marks})`);
    const had = new Map(results.map((r) => [r.name, r.grp]));
    const now = Math.floor(Date.now() / 1000);
    for (const p of named) {
      if (had.get(p.name) === p.group) continue;
      changed = true;
      stmts.push(db.prepare(`INSERT INTO player_groups (name, uuid, grp, ts) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(name) DO UPDATE SET uuid = excluded.uuid, grp = excluded.grp, ts = excluded.ts`).bind(p.name, p.uuid, p.group, now));
    }
  }
  if (catalog?.length) {
    const key = JSON.stringify(catalog);
    const was = await db.prepare('SELECT data FROM group_catalog WHERE id = 1').first().catch(() => null);
    if (was?.data !== key) {
      changed = true;
      stmts.push(db.prepare('INSERT INTO group_catalog (id, data, ts) VALUES (1, ?1, ?2) ON CONFLICT(id) DO UPDATE SET data = excluded.data, ts = excluded.ts')
        .bind(key, Math.floor(Date.now() / 1000)));
    }
  }
  return { stmts, changed };
}

// Statements keeping players' guilds (from their RPG stats): [{ name, uuid, guild: { name, tag? } | null }].
export async function noteGuilds(db, reports) {
  const stmts = [];
  let changed = false;
  if (!reports.length) return { stmts, changed };
  const { results } = await db.prepare(`SELECT name, guild FROM player_groups WHERE name IN (${reports.map(() => '?').join(', ')})`).bind(...reports.map((r) => r.name)).all();
  const had = new Map(results.map((r) => [r.name, r.guild]));
  const now = Math.floor(Date.now() / 1000);
  for (const r of reports) {
    const g = r.guild?.name || null;
    if ((had.get(r.name) ?? null) === g && had.has(r.name)) continue;
    changed = true;
    stmts.push(db.prepare(`INSERT INTO player_groups (name, uuid, guild, ts) VALUES (?1, ?2, ?3, ?4)
      ON CONFLICT(name) DO UPDATE SET uuid = COALESCE(excluded.uuid, player_groups.uuid), guild = excluded.guild, ts = excluded.ts`).bind(r.name, r.uuid, g, now));
  }
  return { stmts, changed };
}

// The server's groups as the mod last sent them: [{ id, name?, weight?, color?, prefix? }].
export async function groupCatalog(db) {
  try {
    const row = await db.prepare('SELECT data FROM group_catalog WHERE id = 1').first();
    return row ? JSON.parse(row.data) : [];
  } catch {
    return [];
  }
}

// Whether there's anything to take teams from: { groups, guilds, classes } (some player has one).
export async function teamSourcesSeen(db) {
  const out = { groups: false, guilds: false, classes: false };
  try {
    const r = await db.prepare('SELECT COUNT(grp) AS groups, COUNT(guild) AS guilds FROM player_groups').first();
    out.groups = (r?.groups || 0) > 0;
    out.guilds = (r?.guilds || 0) > 0;
  } catch { /* nothing yet */ }
  try {
    const r = await db.prepare('SELECT COUNT(class) AS n FROM rpg_backends').first();
    out.classes = (r?.n || 0) > 0;
  } catch { /* nothing yet */ }
  return out;
}

// Players' MMOCore classes, as [{ name, v }] (v the class's id), and each class as the game names and colours it.
async function playerClasses(db) {
  const { results } = await db.prepare("SELECT name, class AS v, data, json_extract(data, '$.src') AS src FROM rpg_backends ORDER BY ts DESC").all();
  // on a network a player has a profile from each server: the latest from one with MMOCore says their class, since the
  // others' (only money, say) never have one
  const latest = new Map();
  for (const r of results) if (!latest.has(r.name) || (r.src === 'mmocore' && latest.get(r.name).src !== 'mmocore')) latest.set(r.name, r);
  const catalog = new Map();
  for (const r of results) {
    if (!r.v || catalog.has(r.v)) continue;
    let c = null;
    try { c = JSON.parse(r.data)?.class || null; } catch { /* the id will do */ }
    catalog.set(r.v, { id: r.v, name: c?.name || r.v, color: c?.color || null });
  }
  return { people: [...latest.values()].map((r) => ({ name: r.name, v: r.v })), catalog: [...catalog.values()] };
}

// Puts the current season's roster and teams in step with players' groups or guilds (see the top of this file).
// Returns how many players' teams it changed.
export async function syncTeams(env) {
  const source = env.TEAM_SOURCE;
  if (!TEAM_SOURCES.includes(source) || !source) return 0;
  const db = env.DB;
  const season = Number(env.CURRENT_SEASON) || 1;
  const classes = source === 'classes' ? await playerClasses(db) : null;
  const col = source === 'groups' ? 'grp' : 'guild';
  const [people, teamsNow, roster, catalog] = await Promise.all([
    classes ? classes.people : db.prepare(`SELECT name, ${col} AS v FROM player_groups`).all().then((r) => r.results),
    db.prepare('SELECT id, sort FROM teams WHERE season = ?').bind(season).all().then((r) => r.results),
    db.prepare('SELECT ign, name, team FROM roster WHERE season = ?').bind(season).all().then((r) => r.results),
    source === 'groups' ? groupCatalog(db) : classes ? classes.catalog : [],
  ]);
  const stmts = [];
  const have = new Set(teamsNow.map((t) => t.id));
  let sort = Math.max(0, ...teamsNow.map((t) => t.sort + 1));
  // the teams: one for each group or guild someone is in (groups by weight, heaviest first, as LuckPerms ranks them)
  const values = [...new Set(people.map((p) => p.v).filter(Boolean))];
  const info = (v) => catalog.find((g) => g.id === v) || {};
  values.sort((a, b) => (info(b).weight ?? 0) - (info(a).weight ?? 0) || a.localeCompare(b));
  for (const v of values) {
    const id = teamSlug(v);
    if (!id || have.has(id)) continue;
    have.add(id);
    const g = info(v);
    const name = String(g.name || v).slice(0, 40);
    const color = /^#[0-9a-f]{6}$/i.test(g.color || '') ? g.color.toLowerCase() : paletteFor(id);
    stmts.push(db.prepare(`INSERT OR IGNORE INTO teams (season, id, name, short, color, color_dark, sort, show_bar, show_chart, show_activity)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 1)`).bind(season, id, name, name.slice(0, 20), color, lighter(color), sort++));
  }
  // who's on which: their group's or guild's team; a change keeps the old team in their history
  const onRoster = new Map(roster.map((r) => [r.ign.toLowerCase(), r]));
  const now = Math.floor(Date.now() / 1000);
  let moved = 0;
  for (const p of people) {
    const team = teamSlug(p.v) || '';
    const r = onRoster.get(p.name.toLowerCase());
    if (r && r.team === team) continue;
    if (!r && !team) continue;
    moved++;
    if (r?.team) stmts.push(db.prepare('INSERT OR REPLACE INTO team_history (season, ign, until, team) VALUES (?, ?, ?, ?)').bind(season, r.ign, now, r.team));
    if (r && !team && !r.name) stmts.push(db.prepare('DELETE FROM roster WHERE season = ? AND ign = ?').bind(season, r.ign));
    else if (r) stmts.push(db.prepare('UPDATE roster SET team = ? WHERE season = ? AND ign = ?').bind(team, season, r.ign));
    else stmts.push(db.prepare("INSERT INTO roster (season, ign, name, team) VALUES (?, ?, '', ?)").bind(season, p.name, team));
  }
  if (stmts.length) await db.batch(stmts);
  return moved;
}
