// Kills and deaths, for the Combat page and the combat part of player pages.
//
// Every death message the mod logs also gets a row in `deaths` saying who died, who the game
// credits with it (another player, or a creature), and how. The mod (1.4.0 or newer) sends that
// with the message; for messages from older versions, and the ones logged before this table
// existed, it's worked out here from the message itself: the styled text marks every player it
// names, and the wording says how it happened.

import { canonName, canonUuid } from './aliases.js';
import { notHidden } from './hidden.js';
import { afkOn, diedAfk } from './afk.js';
import { json } from '../core/util.js';
import { readSpan } from './seasons.js';
import { backendWhere } from './backends.js';

const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^death\.[A-Za-z0-9_.]{1,80}$/;
const MOB_RE = /^[a-z0-9_.:-]{1,64}$/;
const ITEM_RE = /^(minecraft:)?[a-z0-9_.\/-]{1,64}$/;

// The game's damage types (death.attack.<type>…), grouped into the causes the dashboard shows.
const BY_TYPE = {
  player: 'melee', mob: 'melee', sting: 'melee', mace_smash: 'melee', spear: 'melee',
  arrow: 'shot', trident: 'shot', thrown: 'shot', fireball: 'shot', witherSkull: 'shot',
  explosion: 'explosion', fireworks: 'explosion', badRespawnPoint: 'explosion',
  fall: 'fall', flyIntoWall: 'fall', stalagmite: 'fall',
  inFire: 'fire', onFire: 'fire', hotFloor: 'fire',
  lava: 'lava',
  drown: 'drown', dryout: 'drown',
  outOfWorld: 'void', outsideBorder: 'border',
  magic: 'magic', indirectMagic: 'magic', even_more_magic: 'magic', dragonBreath: 'magic',
  wither: 'wither', sonic_boom: 'sonic', lightningBolt: 'lightning',
  anvil: 'crush', fallingBlock: 'crush', fallingStalactite: 'crush', cramming: 'crush',
  inWall: 'suffocation', starve: 'starve', freeze: 'freeze',
  cactus: 'thorns', sweetBerryBush: 'thorns', thorns: 'thorns',
};
export const CAUSES = new Set([...Object.values(BY_TYPE), 'other']);

function causeFromKey(key) {
  if (key.startsWith('death.fell.')) return 'fall';
  const type = /^death\.attack\.([A-Za-z_]+)/.exec(key)?.[1];
  return BY_TYPE[type] || 'other';
}

// The same, from the English wording (messages logged without their key).
const BY_WORDING = [
  [/left the confines of this world/, 'border'],
  [/fell out of the world|didn't want to live in the same world/, 'void'],
  [/hit the ground too hard|fell (from|off|while|too far)|was doomed to fall|experienced kinetic energy|impaled on a stalagmite/, 'fall'],
  [/tried to swim in lava/, 'lava'],
  [/went up in flames|burned to death|walked into fire|burnt to a crisp|danger zone|floor was lava/, 'fire'],
  [/drowned|died from dehydration/, 'drown'],
  [/blew up|was blown up|went off with a bang|Intentional Game Design/, 'explosion'],
  [/was shot by|was impaled by|was pummeled by|was fireballed by/, 'shot'],
  [/struck by lightning/, 'lightning'],
  [/withered away/, 'wither'],
  [/sonically-charged shriek/, 'sonic'],
  [/killed by magic|using magic|even more magic|dragon's breath/, 'magic'],
  [/suffocated in a wall/, 'suffocation'],
  [/was squashed|was squished|skewered by a falling/, 'crush'],
  [/starved to death/, 'starve'],
  [/pricked to death|poked to death|walked into a cactus|trying to hurt/, 'thorns'],
  [/froze to death|frozen to death/, 'freeze'],
  [/was slain by|stung to death|was smashed by|was speared by/, 'melee'],
];
// Deaths to the world border ("left the confines of this world") with no player behind them aren't counted
// or listed on the Combat page: they come from resets and border changes, not play. Their rows and their
// chat messages stay.
const COUNTED = `(uncounted = 0 AND (cause IS NOT 'border' OR killer IS NOT NULL))`; // admins can leave a death out (src/admin/admin.js)
// Hidden players (src/stats/hidden.js): their deaths aren't shown, and a kill of theirs has no killer.
// Other accounts (src/stats/aliases.js) are shown as the player they belong to.
const KILLER = (d) => `CASE WHEN ${d}killer IS NOT NULL AND ${notHidden(`${d}killer`)} THEN ${canonName(`${d}killer`)} END`;
const KILLER_UUID = (d) => canonUuid(`${d}killer`, `${d}killer_uuid`);

const causeFromText = (text) => BY_WORDING.find(([re]) => re.test(text))?.[1] || 'other';

const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// Who and how, for one death message.
//   m: { name (the victim), text, rich?: [{ t, c?, p? }] (parsed), death?: the mod's { cause, killer?, killer_uuid?, mob?, weapon? } }
//   names: every known player name, to find a killer in messages logged without styling (optional)
// -> { killer, killer_uuid, mob, cause, weapon, item } (null where unknown; cause is always set). item: what the killer
// held (mod 2.19.0), an item id like "netherite_sword", or "air" for an empty hand
export function describeDeath(m, names = null) {
  const d = m.death && typeof m.death === 'object' ? m.death : null;
  const text = String(m.text || '');
  let killer = null, killerUuid = null, mob = null, weapon = null, item = null;
  let cause = d && typeof d.cause === 'string' && KEY_RE.test(d.cause) ? causeFromKey(d.cause) : causeFromText(text);

  if (d) {
    if (typeof d.killer === 'string' && NAME_RE.test(d.killer)) killer = d.killer;
    if (killer && typeof d.killer_uuid === 'string' && UUID_RE.test(d.killer_uuid)) killerUuid = d.killer_uuid.toLowerCase();
    if (!killer && typeof d.mob === 'string' && MOB_RE.test(d.mob)) mob = d.mob;
    if (typeof d.weapon === 'string') weapon = d.weapon.replace(/[\u0000-\u001f\u007f]|§./g, '').trim().slice(0, 60) || null;
    if (killer && typeof d.item === 'string' && ITEM_RE.test(d.item)) item = d.item.replace(/^minecraft:/, '');
  } else {
    // every player a styled message names is marked; the first one who isn't the victim did it
    const named = Array.isArray(m.rich) ? m.rich.find((p) => p && typeof p.p === 'string' && NAME_RE.test(p.p) && !same(p.p, m.name)) : null;
    if (named) killer = named.p;
    else if (!Array.isArray(m.rich) && names) {
      const rest = ` ${text.replace(/[^A-Za-z0-9_. ]/g, ' ')} `;
      killer = names.find((n) => !same(n, m.name) && rest.includes(` ${n} `)) || null;
    }
    weapon = / using (.+)$/.exec(text)?.[1].replace(/^\[|\]$/g, '').slice(0, 60) || null;
    if (!killer) {
      // "was slain by Wither Skeleton", "… whilst trying to escape Zombie"
      const by = /(?: by| escape| fighting) ((?:[A-Z][A-Za-z']+)(?: [A-Z][A-Za-z']+){0,2})(?: using .+)?$/.exec(text)?.[1];
      if (by && !same(by, m.name)) mob = by.toLowerCase().replace(/[^a-z]+/g, '_');
    }
  }
  if (killer && same(killer, m.name)) { killer = null; killerUuid = null; item = null; } // their own arrow, their own TNT
  return { killer, killer_uuid: killerUuid, mob, cause, weapon, item };
}

// The statement that records a just-logged death message (by its event id, or else its own id) in `deaths`.
export function deathInsert(db, eventId, m, id = null) {
  const d = describeDeath(m);
  return db.prepare(
    `INSERT OR IGNORE INTO deaths (id, ts_ms, victim, victim_uuid, killer, killer_uuid, mob, cause, weapon, backend, weapon_item)
     SELECT id, ts_ms, name, uuid, ?2,
            COALESCE(?3, (SELECT uuid FROM players WHERE name = ?2 COLLATE NOCASE ORDER BY first_seen DESC LIMIT 1)),
            ?4, ?5, ?6, backend, ?7
     FROM chat WHERE ${eventId == null ? 'id' : 'event_id'} = ?1 AND kind = 'death' AND name IS NOT NULL`
  ).bind(eventId ?? id, d.killer, d.killer_uuid, d.mob, d.cause, d.weapon, d.item);
}

// Deaths copied in from the chat log before this table existed still need their killer and cause.
// Done a few hundred at a time, whenever combat data is asked for, until none are left.
async function describePending(db) {
  for (let round = 0; round < 8; round++) {
    const { results } = await db.prepare(
      `SELECT d.id, d.victim, c.text, c.rich FROM deaths d JOIN chat c ON c.id = d.id WHERE d.cause IS NULL LIMIT 250`
    ).all();
    if (!results.length) return;
    let names = null;
    if (results.some((r) => !r.rich)) {
      names = (await db.prepare('SELECT name FROM players').all()).results.map((r) => r.name).filter((n) => NAME_RE.test(n));
    }
    const stmt = db.prepare(
      `UPDATE deaths SET killer = ?2, mob = ?3, cause = ?4, weapon = ?5,
              killer_uuid = (SELECT uuid FROM players WHERE name = ?2 COLLATE NOCASE ORDER BY first_seen DESC LIMIT 1)
       WHERE id = ?1`
    );
    await db.batch(results.map((r) => {
      let rich = null;
      try { rich = r.rich ? JSON.parse(r.rich) : null; } catch {}
      const d = describeDeath({ name: r.victim, text: r.text, rich }, names);
      return stmt.bind(r.id, d.killer, d.mob, d.cause, d.weapon);
    }));
    if (results.length < 250) return;
  }
}

// GET /api/combat[?after=ID] — every death in the season, oldest first, as compact rows
// [id, ts (unix seconds), victim, killer or null, cause, mob or null, backend, weapon or null, item or null, imported], plus the
// uuid of each player named (by lowercased name) when it's known. after=ID gives only deaths logged since that id.
// imported: null for mcstats's own; for an import's (src/admin/imports/plan.js; their ids are below zero, so they're never
// "since" anything), [source, span_from, span_to] where only the session it happened in is known (seconds), else [source].
// A big server has hundreds of thousands of them, so they come a page at a time: `more` is null, or where the next page
// starts, asked for with &from=<it> beside whatever else was asked. (&limit= asks for smaller pages.)
const PAGE = 50_000;
export async function combatData(env, url, season) {
  const db = env.DB;
  await describePending(db);
  const after = Math.max(0, Math.floor(Number(url.searchParams.get('after'))) || 0);
  const since = url.searchParams.has('after') ? after : -(2 ** 52);
  // A live update (after=ID) reads only newer deaths by row number; the + keeps SQLite from reading the
  // whole season through the time index instead. A first load reads the season through that index.
  const T = after ? '+ts_ms' : 'ts_ms';
  const limit = Math.min(PAGE, Math.max(1, Math.floor(Number(url.searchParams.get('limit'))) || PAGE));
  const from = /^(\d{1,15}):(-?\d{1,15})$/.exec(url.searchParams.get('from') ?? '0:0');
  if (!from) return json({ error: 'bad cursor' }, 400);
  const [fromTs, fromId] = url.searchParams.has('from') ? [Number(from[1]), Number(from[2])] : [-1, 0];
  // on a network: one backend's deaths (?backend=), and each backend's own bounds where a season is for one (src/stats/seasons.js)
  const { lo, hi } = readSpan(season);
  const rows = await db.prepare(
    `SELECT id, ts_ms, ${canonName('victim')}, ${canonUuid('victim', 'victim_uuid')}, ${KILLER('')}, ${KILLER_UUID('')}, cause, mob, backend, weapon, weapon_item,
            source, time_unknown, span_from, span_to FROM deaths
     WHERE ${T} >= ? AND ${T} < ? AND id > ? AND (ts_ms > ? OR id > ?) AND ${COUNTED} AND ${notHidden('victim')}${backendWhere(url, season)} ORDER BY ${T}, id LIMIT ?`
  ).bind(Math.max(lo * 1000, fromTs), hi * 1000, since, fromTs, fromId, limit + 1).raw();
  const last = rows.length > limit ? rows[limit - 1] : null;
  if (last) rows.length = limit;
  const uuids = {};
  let maxId = after;
  const out = rows.map(([id, ts, victim, victimUuid, killer, killerUuid, cause, mob, backend, weapon, item, source, unknown, spanFrom, spanTo]) => {
    if (victimUuid) uuids[victim.toLowerCase()] = victimUuid;
    if (killer && killerUuid) uuids[killer.toLowerCase()] = killerUuid;
    if (id > maxId) maxId = id;
    // (the weapon, by name and by what was held, only for a kill by a player: the Combat page's Top PvP weapons)
    const imported = source ? (unknown ? [source, Math.floor(spanFrom / 1000), Math.floor(spanTo / 1000)] : [source]) : null;
    return [id, Math.floor(ts / 1000), victim, killer, cause || 'other', mob, backend, killer ? weapon : null, killer ? item : null, imported];
  });
  return json({ cols: ['id', 'ts', 'victim', 'killer', 'cause', 'mob', 'backend', 'weapon', 'item', 'imported'], rows: out, uuids, max_id: maxId, more: last ? `${last[1]}:${last[0]}` : null });
}

// The home page's cut of the season's fights (src/stats/homesummary.js), counted here rather than sent row by row: who
// killed whom since `week` (unix ms), everyone's kills and deaths this season, and `name`'s own victims, killers and
// other deaths. Names are as the rest of the page shows them; hidden players are left out as above.
export async function fightCounts(env, url, season, week, name) {
  const db = env.DB;
  await describePending(db);
  const { lo, hi } = readSpan(season);
  const where = `${COUNTED} AND ${notHidden('victim')} AND ts_ms >= ? AND ts_ms < ?${backendWhere(url, season)}`;
  const killer = KILLER(''), victim = canonName('victim');
  const all = async (sql, ...args) => (await db.prepare(sql).bind(...args).raw());
  const mine = name ? [name] : ['\u0000'];
  const [recent, deaths, kills, victims, killers, other] = await Promise.all([
    all(`SELECT ${victim}, ${killer} FROM deaths WHERE ${where}`, Math.max(week, lo * 1000), hi * 1000),
    all(`SELECT ${victim} AS n, COUNT(*), COUNT(${killer}) FROM deaths WHERE ${where} GROUP BY lower(n)`, lo * 1000, hi * 1000),
    all(`SELECT ${killer} AS n, COUNT(*) FROM deaths WHERE ${where} AND ${killer} IS NOT NULL GROUP BY lower(n)`, lo * 1000, hi * 1000),
    all(`SELECT ${victim} AS n, COUNT(*) AS c FROM deaths WHERE ${where} AND ${killer} = ? COLLATE NOCASE GROUP BY lower(n) ORDER BY c DESC LIMIT 30`, lo * 1000, hi * 1000, ...mine),
    all(`SELECT ${killer} AS n, COUNT(*) AS c FROM deaths WHERE ${where} AND ${victim} = ? COLLATE NOCASE AND ${killer} IS NOT NULL GROUP BY lower(n) ORDER BY c DESC LIMIT 30`, lo * 1000, hi * 1000, ...mine),
    all(`SELECT mob, COALESCE(cause, 'other') AS k, COUNT(*) AS c FROM deaths WHERE ${where} AND ${victim} = ? COLLATE NOCASE AND ${killer} IS NULL GROUP BY mob, k ORDER BY c DESC LIMIT 30`, lo * 1000, hi * 1000, ...mine),
  ]);
  return { recent, deaths, kills, victims, killers, other };
}

// GET /api/combat/log — death messages, newest first, `limit` at a time, as the chat log gives them
// (with their styled text) plus killer, cause and mob:
//   player=NAME     only deaths of, or kills by, this player
//   type=pvp|other  only deaths by another player's hand, or only the rest
//   before=TS:ID    the next page          after=TS:ID  only newer ones (live updates)
export async function combatLog(env, url, season) {
  const q = url.searchParams;
  const limit = Math.min(100, Math.max(1, Math.floor(Number(q.get('limit'))) || 40));
  const where = ['d.ts_ms >= ?', 'd.ts_ms < ?', COUNTED, notHidden('d.victim')];
  const { lo, hi } = readSpan(season);
  const args = [lo * 1000, hi * 1000];
  const narrow = backendWhere(url, season, 'd.backend', 'd.ts_ms');
  if (narrow) where.push(narrow.slice(5));
  const player = q.get('player');
  if (player) {
    if (!NAME_RE.test(player)) return json({ error: 'bad name' }, 400);
    where.push(`(${canonName('d.victim')} = ? COLLATE NOCASE OR ${canonName('d.killer')} = ? COLLATE NOCASE)`);
    args.push(player, player);
  }
  if (q.get('type') === 'pvp') where.push(`${KILLER('d.')} IS NOT NULL`);
  else if (q.get('type') === 'other') where.push(`${KILLER('d.')} IS NULL`);
  for (const [key, cmp] of [['before', '<'], ['after', '>']]) {
    if (!q.has(key)) continue;
    const c = /^(\d+):(-?\d+)$/.exec(q.get(key));
    if (!c) return json({ error: 'bad cursor' }, 400);
    where.push(`(d.ts_ms ${cmp} ? OR (d.ts_ms = ? AND d.id ${cmp} ?))`);
    args.push(Number(c[1]), Number(c[1]), Number(c[2]));
  }
  const { results } = await env.DB.prepare(
    `SELECT d.id, d.ts_ms AS ts, 'death' AS kind, COALESCE(c.uuid, d.victim_uuid) AS uuid, COALESCE(c.name, d.victim) AS name, c.text, c.display, c.rich,
            d.backend, ${KILLER('d.')} AS killer, d.cause, d.mob, d.attr_note, d.weapon, d.weapon_item,
            d.source AS imported, d.time_unknown, d.span_from, d.span_to,
            ${afkOn(env) ? diedAfk('d') : '0'} AS afk
     FROM deaths d LEFT JOIN chat c ON c.id = d.id AND d.source IS NULL
     WHERE ${where.join(' AND ')} ORDER BY d.ts_ms DESC, d.id DESC LIMIT ?`
  ).bind(...args, limit + 1).all();
  const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
  return json({
    results: results.slice(0, limit).map((r) => ({ ...r, display: parse(r.display), rich: parse(r.rich) })),
    more: results.length > limit,
  });
}
