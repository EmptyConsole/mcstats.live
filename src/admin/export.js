// Export data (Admin → Export data): everything mcstats holds for a server, imported history included, read a page
// at a time so the admin's browser can build the file as it goes (public/js/dashboard/admin-data.js), however big the server is.
// Never anything secret or private: no keys, passwords, sessions, tokens, permissions, settings, Discord links or
// email addresses (roster_email, player_accounts and user_perms are never read here).
//
//   GET /api/admin/export/counts?from=&to=&hidden=      roughly how many rows each item has
//   GET /api/admin/export/<item>?from=&to=&hidden=&merge=&cursor=
//       { cols: [names], types: ['text' | 'num' | 'time' | 'time_ms'], rows: [[…]], next: cursor or null }
// from/to: unix seconds (all time without them); scope=season&season=N keeps to that season's dates. hidden=1 includes hidden players (src/stats/hidden.js). merge=1 (the
// default) shows a player's other accounts as the player they belong to (src/stats/aliases.js). Every row says where it came
// from (source: "mcstats" or "Plan"), and what an import couldn't know is the word "Unknown". The page turns times
// (unix seconds, or ms for time_ms) into the server's time zone.
//
// Each item reads in the order of a key it can carry on from (an id, a time or a name), so a page is a bounded read.

import { json } from '../core/util.js';
import { EVERYWHERE } from '../stats/backends.js';
import { canonName, canonUuid } from '../stats/aliases.js';
import { notHidden } from '../stats/hidden.js';
import { POLL_SECONDS } from '../stats/poll.js';
import { seasonFor } from '../stats/seasons.js';

const PAGE = 5000;
const PLAYER_PAGE = 300; // players a page for the per-player items (each reads that player's sessions)
const UNKNOWN = 'Unknown';
const MIN_ID = -(2 ** 52);
const src = (s) => (s === 'plan' ? 'Plan' : 'mcstats');

function params(url) {
  const q = url.searchParams;
  const n = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Math.floor(Number(q.get(k))) : d);
  const from = Math.max(0, n('from', 0));
  const to = Math.min(n('to', 2 ** 40), 2 ** 40);
  return { from, to, hidden: q.get('hidden') === '1', merge: q.get('merge') !== '0', cursor: q.get('cursor') || '' };
}

// SQL pieces for a player name column: how it's shown and whether it's kept.
const who = (p, col) => (p.merge ? canonName(col) : col);
const whoUuid = (p, nameCol, uuidCol) => (p.merge ? canonUuid(nameCol, uuidCol) : uuidCol);
const keep = (p, col) => (p.hidden ? '1' : notHidden(col));

// The day (YYYY-MM-DD) a time falls on in a time zone.
function dayIn(tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const memo = new Map();
  return (ts) => {
    const q = Math.floor(ts / 900) * 900; // zones change on quarter hours at most
    if (!memo.has(q)) memo.set(q, f.format(new Date(q * 1000)));
    return memo.get(q);
  };
}

// The items, each { cols, types, read(db, p, env) -> { rows, next } }.
const ITEMS = {
  players: {
    cols: ['player', 'uuid', 'other_accounts', 'first_seen', 'last_seen', 'nicknames_from_plan', 'source'],
    types: ['text', 'text', 'text', 'time', 'time', 'text', 'text'],
    async read(db, p) {
      const key = `lower(${who(p, 'p.name')})`;
      // a page of players (by the name they're shown as), each with all their accounts
      const { results: names } = await db.prepare(
        `SELECT DISTINCT ${key} AS k FROM players p WHERE ${key} > ? AND ${keep(p, 'p.name')}
           AND p.first_seen < ? AND (? = 0 OR EXISTS (SELECT 1 FROM sessions s WHERE s.uuid = p.uuid AND s.end_ts + ${POLL_SECONDS} > ? AND s.start_ts < ?))
         ORDER BY k LIMIT ${PLAYER_PAGE}`
      ).bind(p.cursor, p.to, p.from, p.from, p.to).all();
      if (!names.length) return { rows: [], next: null };
      const ks = names.map((r) => r.k);
      const { results } = await db.prepare(
        `SELECT ${key} AS k, ${who(p, 'p.name')} AS shown, ${whoUuid(p, 'p.name', 'p.uuid')} AS main, p.uuid, p.name, p.first_seen, p.source,
                (SELECT MAX(end_ts) FROM sessions s WHERE s.uuid = p.uuid) AS last_end,
                (SELECT group_concat(nickname, ', ') FROM import_nicknames n WHERE n.uuid = p.uuid) AS nicks,
                COALESCE((SELECT ip.source FROM import_players ip WHERE ip.uuid = p.uuid LIMIT 1),
                         (SELECT s.source FROM sessions s WHERE s.uuid = p.uuid AND s.source IS NOT NULL LIMIT 1)) AS also
         FROM players p WHERE ${key} IN (SELECT value FROM json_each(?)) AND ${keep(p, 'p.name')} ORDER BY k, p.first_seen`
      ).bind(JSON.stringify(ks)).all();
      const by = new Map();
      for (const r of results) {
        const g = by.get(r.k) || { shown: r.shown, uuid: r.main, accounts: [], first: r.first_seen, last: null, nicks: [], sources: new Set() };
        g.accounts.push(r);
        g.first = Math.min(g.first, r.first_seen);
        if (r.last_end != null) g.last = Math.max(g.last ?? 0, r.last_end + POLL_SECONDS);
        if (r.nicks) g.nicks.push(r.nicks);
        g.sources.add(src(r.source));
        if (r.also) g.sources.add(src(r.also)); // a player mcstats knew whose earlier history came from an import
        by.set(r.k, g);
      }
      const rows = [...by.values()].map((g) => [
        g.shown, g.uuid, g.accounts.filter((a) => a.uuid !== g.uuid).map((a) => `${a.name} (${a.uuid})`).join('; ') || null,
        g.first, g.last, g.nicks.join(', ') || null, [...g.sources].sort().reverse().join(' and '),
      ]);
      return { rows, next: names.length < PLAYER_PAGE ? null : ks[ks.length - 1] };
    },
  },

  playtime: {
    cols: ['player', 'uuid', 'hours', 'sessions', 'hours_from_plan'],
    types: ['text', 'text', 'num', 'num', 'num'],
    async read(db, p) {
      const key = `lower(${who(p, 'p.name')})`;
      const { results } = await db.prepare(
        `SELECT ${key} AS k, MAX(${who(p, 'p.name')}) AS shown, MAX(${whoUuid(p, 'p.name', 'p.uuid')}) AS uuid,
                SUM(MIN(s.end_ts + ?3, ?2) - MAX(s.start_ts, ?1)) AS secs, COUNT(*) AS n,
                SUM(CASE WHEN s.source IS NOT NULL THEN MIN(s.end_ts + ?3, ?2) - MAX(s.start_ts, ?1) ELSE 0 END) AS plan_secs
         FROM sessions s JOIN players p ON p.uuid = s.uuid
         WHERE s.end_ts + ?3 > ?1 AND s.start_ts < ?2 AND ${keep(p, 'p.name')} AND ${key} > ?4
         GROUP BY k ORDER BY k LIMIT ${PAGE}`
      ).bind(p.from, p.to, POLL_SECONDS, p.cursor).all();
      const h = (s) => Math.round((s / 3600) * 100) / 100;
      return {
        rows: results.map((r) => [r.shown, r.uuid, h(r.secs), r.n, h(r.plan_secs)]),
        next: results.length < PAGE ? null : results[results.length - 1].k,
      };
    },
  },

  playtime_days: {
    cols: ['day', 'player', 'uuid', 'hours', 'source'],
    types: ['text', 'text', 'text', 'num', 'text'],
    async read(db, p, env) {
      const key = `lower(${who(p, 'p.name')})`;
      const { results: names } = await db.prepare(
        `SELECT DISTINCT ${key} AS k FROM sessions s JOIN players p ON p.uuid = s.uuid
         WHERE s.end_ts + ${POLL_SECONDS} > ? AND s.start_ts < ? AND ${keep(p, 'p.name')} AND ${key} > ? ORDER BY k LIMIT ${PLAYER_PAGE}`
      ).bind(p.from, p.to, p.cursor).all();
      if (!names.length) return { rows: [], next: null };
      const ks = names.map((r) => r.k);
      const { results } = await db.prepare(
        `SELECT ${key} AS k, ${who(p, 'p.name')} AS shown, ${whoUuid(p, 'p.name', 'p.uuid')} AS uuid,
                MAX(s.start_ts, ?1) AS a, MIN(s.end_ts + ${POLL_SECONDS}, ?2) AS b, s.source
         FROM sessions s JOIN players p ON p.uuid = s.uuid
         WHERE s.end_ts + ${POLL_SECONDS} > ?1 AND s.start_ts < ?2 AND ${key} IN (SELECT value FROM json_each(?3)) AND ${keep(p, 'p.name')}`
      ).bind(p.from, p.to, JSON.stringify(ks)).all();
      const day = dayIn(env.TZ_NAME || 'America/Los_Angeles');
      const sums = new Map();
      for (const r of results) {
        for (let t = r.a; t < r.b;) {
          const next = Math.min(r.b, (Math.floor(t / 900) + 1) * 900);
          const k = `${r.k}\u0000${day(t)}\u0000${src(r.source)}`;
          const g = sums.get(k) || { shown: r.shown, uuid: r.uuid, day: day(t), source: src(r.source), secs: 0, k: r.k };
          g.secs += next - t;
          sums.set(k, g);
          t = next;
        }
      }
      const rows = [...sums.values()].sort((x, y) => (x.k < y.k ? -1 : x.k > y.k ? 1 : x.day < y.day ? -1 : x.day > y.day ? 1 : 0))
        .map((g) => [g.day, g.shown, g.uuid, Math.round((g.secs / 3600) * 100) / 100, g.source]);
      return { rows, next: names.length < PLAYER_PAGE ? null : ks[ks.length - 1] };
    },
  },

  sessions: {
    cols: ['start', 'end', 'minutes', 'player', 'account', 'uuid', 'join_address', 'afk_minutes', 'source'],
    types: ['time', 'time', 'num', 'text', 'text', 'text', 'text', 'num', 'text'],
    async read(db, p) {
      const { results } = await db.prepare(
        `SELECT s.id, s.start_ts, s.end_ts + ${POLL_SECONDS} AS end_ts, ${who(p, 'p.name')} AS shown, p.name, ${whoUuid(p, 'p.name', 'p.uuid')} AS uuid,
                s.host, s.afk_secs, s.source
         FROM sessions s JOIN players p ON p.uuid = s.uuid
         WHERE s.id > ? AND s.end_ts + ${POLL_SECONDS} > ? AND s.start_ts < ? AND ${keep(p, 'p.name')} ORDER BY s.id LIMIT ${PAGE}`
      ).bind(Number(p.cursor) || 0, p.from, p.to).all();
      return {
        rows: results.map((r) => [r.start_ts, r.end_ts, Math.round((r.end_ts - r.start_ts) / 60), r.shown, r.name, r.uuid, r.host,
          r.source ? (r.afk_secs != null ? Math.round(r.afk_secs / 60) : 0) : null, src(r.source)]),
        next: results.length < PAGE ? null : String(results[results.length - 1].id),
      };
    },
  },

  stints: {
    cols: ['start', 'end', 'minutes', 'player', 'uuid', 'server', 'source'],
    types: ['time', 'time', 'num', 'text', 'text', 'text', 'text'],
    async read(db, p) {
      const { results } = await db.prepare(
        `SELECT s.id, s.start_ts, s.end_ts + ${POLL_SECONDS} AS end_ts, ${who(p, 'p.name')} AS shown, ${whoUuid(p, 'p.name', 'p.uuid')} AS uuid,
                COALESCE(b.name, s.backend) AS server, s.source
         FROM stints s JOIN players p ON p.uuid = s.uuid LEFT JOIN backends b ON b.id = s.backend
         WHERE s.id > ? AND s.end_ts + ${POLL_SECONDS} > ? AND s.start_ts < ? AND ${keep(p, 'p.name')} ORDER BY s.id LIMIT ${PAGE}`
      ).bind(Number(p.cursor) || 0, p.from, p.to).all();
      return {
        rows: results.map((r) => [r.start_ts, r.end_ts, Math.round((r.end_ts - r.start_ts) / 60), r.shown, r.uuid, r.server || 'Main', src(r.source)]),
        next: results.length < PAGE ? null : String(results[results.length - 1].id),
      };
    },
  },

  deaths: {
    cols: ['time', 'happened_between', 'victim', 'victim_uuid', 'killer', 'killer_uuid', 'mob', 'cause', 'weapon', 'weapon_item', 'server', 'counted', 'source'],
    types: ['time_ms', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text'],
    async read(db, p, env, fmtSpan) {
      const after = p.cursor === '' ? MIN_ID : Number(p.cursor);
      const { results } = await db.prepare(
        `SELECT d.id, d.ts_ms, ${who(p, 'd.victim')} AS victim, ${whoUuid(p, 'd.victim', 'd.victim_uuid')} AS victim_uuid,
                CASE WHEN d.killer IS NOT NULL AND ${keep(p, 'd.killer')} THEN ${who(p, 'd.killer')} END AS killer,
                CASE WHEN d.killer IS NOT NULL AND ${keep(p, 'd.killer')} THEN ${whoUuid(p, 'd.killer', 'd.killer_uuid')} END AS killer_uuid,
                d.mob, d.cause, d.weapon, d.weapon_item, d.backend, d.uncounted, d.time_unknown, d.span_from, d.span_to, d.source
         FROM deaths d WHERE d.id > ? AND d.ts_ms >= ? AND d.ts_ms < ? AND ${keep(p, 'd.victim')} ORDER BY d.id LIMIT ${PAGE}`
      ).bind(after, p.from * 1000, p.to * 1000).all();
      return {
        rows: results.map((r) => {
          const unknown = !!r.time_unknown;
          return [
            unknown ? UNKNOWN : r.ts_ms, unknown ? fmtSpan(r.span_from, r.span_to) : null, r.victim, r.victim_uuid,
            unknown ? UNKNOWN : r.killer, unknown ? UNKNOWN : r.killer_uuid, unknown ? UNKNOWN : r.mob,
            r.cause === 'unknown' || !r.cause ? UNKNOWN : r.cause, unknown ? UNKNOWN : r.weapon, unknown ? UNKNOWN : r.weapon_item, r.backend || null,
            r.uncounted ? 'no' : 'yes', src(r.source),
          ];
        }),
        next: results.length < PAGE ? null : String(results[results.length - 1].id),
      };
    },
  },

  mob_kills: {
    cols: ['from', 'to', 'player', 'uuid', 'mob', 'mob_kills', 'source'],
    types: ['time', 'time', 'text', 'text', 'text', 'num', 'text'],
    async read(db, p) {
      // mcstats's per hour (from the game's own statistics), then an import's per stretch of a session; cursor "m:<hour>:<uuid>" or "i:<id>"
      const [part, ...rest] = (p.cursor || 'm:').split(':');
      if (part === 'm') {
        const [hour, uuid] = [Number(rest[0]) || -1, rest.slice(1).join(':') || ''];
        const { results } = await db.prepare(
          `SELECT s.hour_ts, s.uuid, s.mob_kills, ${who(p, 'p.name')} AS shown, ${whoUuid(p, 'p.name', 's.uuid')} AS cuuid
           FROM stat_hours s JOIN players p ON p.uuid = s.uuid
           WHERE (s.hour_ts, s.uuid) > (?, ?) AND s.mob_kills > 0 AND s.hour_ts >= ? AND s.hour_ts < ? AND ${keep(p, 'p.name')}
           ORDER BY s.hour_ts, s.uuid LIMIT ${PAGE}`
        ).bind(hour, uuid, p.from, p.to).all();
        const rows = results.map((r) => [r.hour_ts, r.hour_ts + 3600, r.shown, r.cuuid, UNKNOWN, r.mob_kills, 'mcstats']);
        const last = results[results.length - 1];
        return { rows, next: results.length < PAGE ? 'i:0' : `m:${last.hour_ts}:${last.uuid}` };
      }
      const { results } = await db.prepare(
        `SELECT m.id, m.span_from, m.span_to, m.n, ${who(p, 'p.name')} AS shown, ${whoUuid(p, 'p.name', 'm.uuid')} AS cuuid
         FROM import_mob_kills m JOIN players p ON p.uuid = m.uuid
         WHERE m.id > ? AND m.hour_ts >= ? AND m.hour_ts < ? AND ${keep(p, 'p.name')} ORDER BY m.id LIMIT ${PAGE}`
      ).bind(Number(rest[0]) || 0, p.from, p.to).all();
      return {
        rows: results.map((r) => [Math.floor(r.span_from / 1000), Math.floor(r.span_to / 1000), r.shown, r.cuuid, UNKNOWN, r.n, 'Plan']),
        next: results.length < PAGE ? null : `i:${results[results.length - 1].id}`,
      };
    },
  },

  chat: {
    cols: ['time', 'kind', 'player', 'uuid', 'text', 'server', 'hidden_by_moderator', 'source'],
    types: ['time_ms', 'text', 'text', 'text', 'text', 'text', 'text', 'text'],
    async read(db, p) {
      const { results } = await db.prepare(
        `SELECT c.id, c.ts_ms, c.kind, CASE WHEN c.name IS NOT NULL THEN ${who(p, 'c.name')} END AS shown, c.uuid, c.text, c.backend, c.hidden
         FROM chat c WHERE c.id > ? AND c.ts_ms >= ? AND c.ts_ms < ? AND (c.name IS NULL OR ${keep(p, 'c.name')}) ORDER BY c.id LIMIT ${PAGE}`
      ).bind(Number(p.cursor) || 0, p.from * 1000, p.to * 1000).all();
      return {
        rows: results.map((r) => [r.ts_ms, r.kind, r.shown, r.uuid, r.text, r.backend === EVERYWHERE ? 'all' : r.backend || null, r.hidden ? 'yes' : 'no', 'mcstats']),
        next: results.length < PAGE ? null : String(results[results.length - 1].id),
      };
    },
  },

  advancements: {
    cols: ['time', 'player', 'uuid', 'advancement', 'title', 'source'],
    types: ['time_ms', 'text', 'text', 'text', 'text', 'text'],
    async read(db, p) {
      const tree = await db.prepare('SELECT data FROM advancement_tree WHERE id = 1').first().catch(() => null);
      const titles = new Map();
      try { for (const n of JSON.parse(tree?.data || '[]')) titles.set(n.id, n.title); } catch { /* none */ }
      const { results } = await db.prepare(
        `SELECT a.name, ${who(p, 'a.name')} AS shown, ${whoUuid(p, 'a.name', 'a.uuid')} AS uuid, a.data FROM advancements a
         WHERE a.name > ? AND ${keep(p, 'a.name')} ORDER BY a.name LIMIT ${PLAYER_PAGE}`
      ).bind(p.cursor).all();
      const rows = [];
      for (const r of results) {
        let data;
        try { data = JSON.parse(r.data); } catch { continue; }
        for (const [id, at] of Object.entries(data.done || {})) {
          const ms = Number(at) || null;
          if (ms != null && (ms < p.from * 1000 || ms >= p.to * 1000)) continue;
          rows.push([ms, r.shown, r.uuid, id, titles.get(id) || null, 'mcstats']);
        }
      }
      return { rows, next: results.length < PLAYER_PAGE ? null : results[results.length - 1].name };
    },
  },

  gear: {
    cols: ['updated', 'player', 'uuid', 'slot', 'item', 'count', 'item_name', 'source'],
    types: ['time', 'text', 'text', 'text', 'text', 'num', 'text', 'text'],
    async read(db, p) {
      const { results } = await db.prepare(
        `SELECT g.name, ${who(p, 'g.name')} AS shown, ${whoUuid(p, 'g.name', 'g.uuid')} AS uuid, g.ts, g.data FROM gear g
         WHERE g.name > ? AND ${keep(p, 'g.name')} ORDER BY g.name LIMIT ${PLAYER_PAGE}`
      ).bind(p.cursor).all();
      const rows = [];
      for (const r of results) {
        let d;
        try { d = JSON.parse(r.data); } catch { continue; }
        const put = (slot, it) => { if (it?.id) rows.push([r.ts, r.shown, r.uuid, slot, it.id, it.n || 1, it.name || null, 'mcstats']); };
        for (const slot of ['head', 'chest', 'legs', 'feet']) put(slot, d.armor?.[slot]);
        put('mainhand', d.mainhand);
        put('offhand', d.offhand);
        (d.items || []).forEach((it, i) => put(`item ${i + 1}`, it));
      }
      return { rows, next: results.length < PLAYER_PAGE ? null : results[results.length - 1].name };
    },
  },

  teams: {
    cols: ['season', 'kind', 'team', 'team_name', 'player', 'real_name', 'until', 'source'],
    types: ['num', 'text', 'text', 'text', 'text', 'text', 'time', 'text'],
    async read(db, p) {
      // small tables, in parts: teams, then the roster (never its emails), players' groups and earlier ones, then who moved team
      const part = p.cursor || 'teams';
      if (part === 'teams') {
        const { results } = await db.prepare('SELECT season, id, name FROM teams ORDER BY season, sort, id').all().catch(() => ({ results: [] }));
        return { rows: results.map((r) => [r.season, 'team', r.id, r.name, null, null, null, 'mcstats']), next: 'roster' };
      }
      if (part === 'roster') {
        const { results } = await db.prepare(`SELECT season, ign, name, team FROM roster r WHERE ${keep(p, 'r.ign')} ORDER BY season, team, ign`).all();
        return { rows: results.map((r) => [r.season, 'roster', r.team, null, r.ign, r.name, null, 'mcstats']), next: 'groups' };
      }
      // players' groups, which have no season (src/stats/groups.js)
      if (part === 'groups') {
        const { results } = await db.prepare(`SELECT m.ign, m.grp, g.name FROM group_members m LEFT JOIN group_defs g ON g.id = m.grp WHERE m.grp != '' AND ${keep(p, 'm.ign')} ORDER BY m.grp, m.ign`).all();
        return { rows: results.map((r) => [null, 'group', r.grp, r.name, r.ign, null, null, 'mcstats']), next: 'group_history' };
      }
      if (part === 'group_history') {
        const { results } = await db.prepare(`SELECT ign, until, grp FROM group_history h WHERE ${keep(p, 'h.ign')} ORDER BY ign, until`).all();
        return { rows: results.map((r) => [null, 'earlier group', r.grp, null, r.ign, null, r.until, 'mcstats']), next: 'history' };
      }
      const { results } = await db.prepare(`SELECT season, ign, until, team FROM team_history h WHERE ${keep(p, 'h.ign')} ORDER BY season, ign, until`).all()
        .catch(() => ({ results: [] }));
      return { rows: results.map((r) => [r.season, 'earlier team', r.team, null, r.ign, null, r.until, 'mcstats']), next: null };
    },
  },

  activity: {
    cols: ['time', 'server', 'up', 'online', 'afk', 'source'],
    types: ['time', 'text', 'text', 'num', 'num', 'text'],
    async read(db, p) {
      // the whole server's checks, then each backend's on a network; cursor "s:<ts>" or "b:<ts>:<backend>"
      const [part, ...rest] = (p.cursor || 's:').split(':');
      if (part === 's') {
        const { results } = await db.prepare(
          `SELECT ts, up, online, afk, source FROM snapshots WHERE ts > ? AND ts >= ? AND ts < ? ORDER BY ts LIMIT ${PAGE}`
        ).bind(Number(rest[0]) || -1, p.from, p.to).all();
        const rows = results.map((r) => [r.ts, null, r.up ? 'yes' : 'no', r.online, r.source ? UNKNOWN : r.afk, src(r.source)]);
        return { rows, next: results.length < PAGE ? 'b:-1:' : `s:${results[results.length - 1].ts}` };
      }
      const { results } = await db.prepare(
        `SELECT s.ts, s.backend, COALESCE(b.name, s.backend) AS server, s.online, s.source FROM snapshot_backends s LEFT JOIN backends b ON b.id = s.backend
         WHERE (s.ts, s.backend) > (?, ?) AND s.ts >= ? AND s.ts < ? ORDER BY s.ts, s.backend LIMIT ${PAGE}`
      ).bind(Number(rest[0]) || -1, rest.slice(1).join(':'), p.from, p.to).all().catch(() => ({ results: [] }));
      const last = results[results.length - 1];
      return {
        rows: results.map((r) => [r.ts, r.server || 'Main', 'yes', r.online, null, src(r.source)]),
        next: results.length < PAGE ? null : `b:${last.ts}:${last.backend}`,
      };
    },
  },
};
export const EXPORT_ITEMS = Object.keys(ITEMS);

// Roughly how many rows each item has, for the page to show beside it.
async function counts(db, p) {
  const one = async (q, ...args) => (await db.prepare(q).bind(...args).first().catch(() => null))?.n ?? 0;
  const ms = [p.from * 1000, p.to * 1000];
  const hid = (col) => keep(p, col);
  return {
    players: await one(`SELECT COUNT(*) AS n FROM players p WHERE first_seen < ? AND ${hid('p.name')}`, p.to),
    playtime: await one(`SELECT COUNT(DISTINCT s.uuid) AS n FROM sessions s JOIN players p ON p.uuid = s.uuid WHERE s.end_ts >= ? AND s.start_ts < ? AND ${hid('p.name')}`, p.from, p.to),
    playtime_days: await one('SELECT COUNT(*) AS n FROM sessions WHERE end_ts >= ? AND start_ts < ?', p.from, p.to),
    sessions: await one('SELECT COUNT(*) AS n FROM sessions WHERE end_ts >= ? AND start_ts < ?', p.from, p.to),
    stints: await one('SELECT COUNT(*) AS n FROM stints WHERE end_ts >= ? AND start_ts < ?', p.from, p.to),
    deaths: await one('SELECT COUNT(*) AS n FROM deaths WHERE ts_ms >= ? AND ts_ms < ?', ...ms),
    mob_kills: (await one('SELECT COUNT(*) AS n FROM stat_hours WHERE mob_kills > 0 AND hour_ts >= ? AND hour_ts < ?', p.from, p.to))
      + (await one('SELECT COUNT(*) AS n FROM import_mob_kills WHERE hour_ts >= ? AND hour_ts < ?', p.from, p.to)),
    chat: await one('SELECT COUNT(*) AS n FROM chat WHERE ts_ms >= ? AND ts_ms < ?', ...ms),
    advancements: await one('SELECT COALESCE(SUM((SELECT COUNT(*) FROM json_each(data, \'$.done\'))), 0) AS n FROM advancements'),
    gear: (await one('SELECT COUNT(*) AS n FROM gear')) * 8,
    teams: (await one('SELECT COUNT(*) AS n FROM teams')) + (await one('SELECT COUNT(*) AS n FROM roster')) + (await one('SELECT COUNT(*) AS n FROM team_history'))
      + (await one("SELECT COUNT(*) AS n FROM group_members WHERE grp != ''")) + (await one('SELECT COUNT(*) AS n FROM group_history')),
    activity: (await one('SELECT COUNT(*) AS n FROM snapshots WHERE ts >= ? AND ts < ?', p.from, p.to))
      + (await one('SELECT COUNT(*) AS n FROM snapshot_backends WHERE ts >= ? AND ts < ?', p.from, p.to)),
  };
}

// GET /api/admin/export/... (this server's admins only; checked by the caller)
export async function handleExport(env, url) {
  const db = env.DB;
  const p = params(url);
  // scope=season: within a season's dates (?season=N)
  if (url.searchParams.get('scope') === 'season') {
    const season = seasonFor(env, url);
    if (!season) return json({ error: 'There’s no such season.' }, 400);
    p.from = Math.max(p.from, season.lo);
    p.to = Math.min(p.to, season.hi);
  }
  if (p.from >= p.to) return json({ error: 'The date range is empty: pick an end after its start.' }, 400);
  const name = url.pathname.slice('/api/admin/export/'.length);
  if (name === 'counts') return json({ counts: await counts(db, p) });
  const item = Object.hasOwn(ITEMS, name) ? ITEMS[name] : null;
  if (!item) return json({ error: 'There’s no such thing to export.' }, 404);
  const tz = env.TZ_NAME || 'America/Los_Angeles';
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fmtSpan = (a, b) => (a == null ? UNKNOWN : `during a session, ${f.format(new Date(a)).replace(',', '')} – ${f.format(new Date(b)).replace(',', '')}`);
  try {
    const { rows, next } = await item.read(db, p, env, fmtSpan);
    return json({ cols: item.cols, types: item.types, rows, next });
  } catch (err) {
    console.error('export failed:', name, err.message);
    return json({ error: 'That part of the export couldn’t be read. Try again; if it keeps failing, leave it out.' }, 500);
  }
}
