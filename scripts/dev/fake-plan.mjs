// Makes a made-up Plan (Player Analytics) database file, for trying Admin → Import data (src/admin/imports/plan.js,
// public/js/dashboard/admin-data.js) on a test server: what Plan on a network's proxy would have recorded before mcstats came.
//
//   OPS_TOKEN=… node scripts/dev/fake-plan.mjs --url https://mcstats.live --slug test [--days 21] [--gap 3] \
//     [--out ~/Downloads/test-plan-database.db]
//   node scripts/dev/fake-plan.mjs --end 2026-12-01T12:00:00Z [--out …]          (no server: made-up players)
//
// With --slug it reads the test server's players and when its own records begin (src/site/ops.js, the operator's token),
// so the file has the same players with the same UUIDs, plus a few who stopped playing before mcstats came. Plan's
// history ends exactly --gap hours (3) before mcstats's earliest record: no session, kill or sample of who was online
// falls in those hours or after them, and no session runs into them. That stretch is one neither recorded.
//
// The tables are Plan 5.6's, as its SQLite database has them (plan_users, plan_servers, plan_sessions, plan_kills,
// plan_tps, plan_user_info, plan_nicknames, plan_join_address, plan_worlds, plan_world_times, plan_ping and the rest),
// filled only with what Plan really records: a proxy (Velocity) and its four servers, each player's sessions on each
// server with Plan's own per-session counts of deaths and mob kills and AFK time, PvP kills with the weapon, samples
// of who was online (and TPS, memory, entities, chunks) every minute, nicknames and join addresses.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { existsSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
const opt = (name, fallback = null) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const URL_BASE = (opt('url') || 'https://mcstats.live').replace(/\/$/, '');
const SLUG = opt('slug');
const DAYS = Number(opt('days', 21));
const GAP_H = Number(opt('gap', 3));
const OUT = (opt('out') || '~/Downloads/test-plan-database.db').replace(/^~/, homedir());
const TOKEN = process.env.OPS_TOKEN || '';

const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
let seed = 99;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (list) => list[Math.floor(rand() * list.length)];

// ---------- who, and when mcstats begins ----------
let players, mcstatsFrom;
if (SLUG) {
  if (!TOKEN) throw new Error('OPS_TOKEN is the Worker\'s OPS_TOKEN secret (needed with --slug)');
  const res = await fetch(`${URL_BASE}/api/ops/servers/${SLUG}/players`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!res.ok) throw new Error(`reading ${SLUG}'s players: ${res.status}`);
  const s = await res.json();
  const firsts = [s.first_check * 1000, s.first_session * 1000, s.first_chat_ms, s.first_death_ms].filter((v) => Number.isFinite(v) && v > 0);
  mcstatsFrom = Math.min(...firsts);
  // each name once, under the UUID it has the most sessions with (scripts/dev/fake-network.mjs once made some players
  // again under new UUIDs); and not the three fake-network.mjs makes to look in only once, for a minute or two
  const count = new Map();
  for (let after = 0; ;) {
    const r = await fetch(`${URL_BASE}/api/ops/servers/${SLUG}/rows?table=sessions&after=${after}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    if (!r.ok) throw new Error(`reading ${SLUG}'s sessions: ${r.status}`);
    const { rows } = await r.json();
    for (const x of rows) if (!x.source) count.set(x.uuid, (count.get(x.uuid) || 0) + 1);
    if (rows.length < 5000) break;
    after = rows.at(-1).id;
  }
  const brief = new Set(['quick_quill', 'justlooking_j', 'tourist_tia']);
  const best = new Map();
  for (const p of s.players) {
    const k = p.name.toLowerCase();
    if (p.source || brief.has(k)) continue;
    if (!best.has(k) || (count.get(p.uuid) || 0) > (count.get(best.get(k).uuid) || 0)) best.set(k, { uuid: p.uuid, name: p.name });
  }
  players = [...best.values()];
  console.log(`${SLUG}: ${players.length} players; mcstats's earliest record is ${new Date(mcstatsFrom).toISOString()}`);
} else {
  mcstatsFrom = Date.parse(opt('end') || new Date(Date.now() - DAY).toISOString());
  players = ['Birchwood_Bea', 'xX_Creeper_Xx', 'TorchTim', 'redstone_rae', 'MossyMarta', 'Pickaxe_Pat', 'LlamaLuis', 'EnderEllie',
    'GlowSquidGus', 'quartz_quinn', 'NetherNoor', 'honey_hana'].map((name) => ({ uuid: randomUUID(), name }));
}
const END = mcstatsFrom - GAP_H * HOUR; // nothing of Plan's at or after this
const START = END - DAYS * DAY;
// a few who played back then and stopped before mcstats came
const GONE = ['old_oak_olly', 'Sapling_Sam', 'cobble_cara', 'WanderingWes'].map((name) => ({ uuid: randomUUID(), name, gone: true }));
const everyone = [...players, ...GONE].map((p) => ({
  ...p, p: 0.25 + rand() * 0.5, hour: Math.floor(12 + rand() * 11), mins: 40 + Math.floor(rand() * 130),
  fav: pick(['survival', 'survival', 'creative', 'skyblock']), stop: p.gone ? START + (0.3 + rand() * 0.5) * (END - START) : Infinity,
}));

// ---------- the file ----------
if (existsSync(OUT)) unlinkSync(OUT);
const db = new DatabaseSync(OUT);
db.exec(`
CREATE TABLE plan_servers (id integer PRIMARY KEY, uuid varchar(36) NOT NULL UNIQUE, name varchar(100), web_address varchar(100),
  is_installed boolean NOT NULL DEFAULT 1, is_proxy boolean NOT NULL DEFAULT 0, plan_version varchar(18));
CREATE TABLE plan_users (id integer PRIMARY KEY, uuid varchar(36) NOT NULL UNIQUE, registered bigint NOT NULL, name varchar(36) NOT NULL,
  times_kicked integer NOT NULL DEFAULT 0);
CREATE TABLE plan_join_address (id integer PRIMARY KEY, join_address varchar(191) UNIQUE);
CREATE TABLE plan_user_info (id integer PRIMARY KEY, user_id integer NOT NULL, server_id integer NOT NULL, join_address varchar(191),
  registered bigint NOT NULL, opped boolean NOT NULL DEFAULT 0, banned boolean NOT NULL DEFAULT 0, hostname varchar(255),
  FOREIGN KEY(user_id) REFERENCES plan_users(id), FOREIGN KEY(server_id) REFERENCES plan_servers(id));
CREATE TABLE plan_sessions (id integer PRIMARY KEY, user_id integer NOT NULL, server_id integer NOT NULL, session_start bigint NOT NULL,
  session_end bigint NOT NULL, mob_kills integer NOT NULL, deaths integer NOT NULL, afk_time bigint NOT NULL, join_address_id integer NOT NULL DEFAULT 1,
  FOREIGN KEY(user_id) REFERENCES plan_users(id), FOREIGN KEY(server_id) REFERENCES plan_servers(id));
CREATE TABLE plan_kills (id integer PRIMARY KEY, killer_uuid varchar(36) NOT NULL, victim_uuid varchar(36) NOT NULL, server_uuid varchar(36) NOT NULL,
  weapon varchar(30) NOT NULL, death_cause varchar(30) NOT NULL DEFAULT 'UNKNOWN', date bigint NOT NULL, session_id integer NOT NULL,
  FOREIGN KEY(session_id) REFERENCES plan_sessions(id));
CREATE TABLE plan_tps (id integer PRIMARY KEY, server_id integer NOT NULL, date bigint NOT NULL, tps double NOT NULL, players_online integer NOT NULL,
  cpu_usage double NOT NULL, ram_usage bigint NOT NULL, entities integer NOT NULL, chunks_loaded integer NOT NULL, free_disk_space bigint NOT NULL,
  mspt_average double, mspt_95th_percentile double, mspt_jitter_average double, mspt_jitter_max double, FOREIGN KEY(server_id) REFERENCES plan_servers(id));
CREATE TABLE plan_nicknames (id integer PRIMARY KEY, uuid varchar(36) NOT NULL, nickname varchar(75) NOT NULL, server_uuid varchar(36) NOT NULL,
  last_used bigint NOT NULL);
CREATE TABLE plan_worlds (id integer PRIMARY KEY, world_name varchar(100) NOT NULL, server_uuid varchar(36) NOT NULL);
CREATE TABLE plan_world_times (id integer PRIMARY KEY, user_id integer NOT NULL, world_id integer NOT NULL, server_id integer NOT NULL,
  session_id integer NOT NULL, survival_time bigint NOT NULL DEFAULT 0, creative_time bigint NOT NULL DEFAULT 0, adventure_time bigint NOT NULL DEFAULT 0,
  spectator_time bigint NOT NULL DEFAULT 0);
CREATE TABLE plan_ping (id integer PRIMARY KEY, user_id integer NOT NULL, server_id integer NOT NULL, date bigint NOT NULL, max_ping integer NOT NULL,
  min_ping integer NOT NULL, avg_ping double NOT NULL);
CREATE TABLE plan_geolocations (id integer PRIMARY KEY, uuid varchar(36) NOT NULL, geolocation varchar(50) NOT NULL, last_used bigint NOT NULL DEFAULT 0);
CREATE TABLE plan_settings (id integer PRIMARY KEY, server_uuid varchar(39) NOT NULL UNIQUE, updated bigint NOT NULL, content text);
CREATE TABLE plan_version (version integer NOT NULL);
CREATE TABLE plan_cookies (id integer PRIMARY KEY, web_username varchar(100) NOT NULL, expires bigint NOT NULL, cookie varchar(64) NOT NULL UNIQUE);
CREATE TABLE plan_security (id integer PRIMARY KEY, username varchar(100) NOT NULL UNIQUE, linked_to_uuid varchar(36) DEFAULT '', salted_pass_hash varchar(100) NOT NULL UNIQUE, group_id integer NOT NULL);
`);
db.exec('INSERT INTO plan_version (version) VALUES (41)');
const ins = (table, cols) => db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);

// a proxy (Velocity) and its servers, named as the test network's backends are
const SERVERS = [['Velocity', true], ['Lobby'], ['Survival'], ['Creative'], ['Skyblock']].map(([name, proxy], i) => ({ id: i + 1, uuid: randomUUID(), name, proxy: !!proxy }));
const server = Object.fromEntries(SERVERS.map((s) => [s.name.toLowerCase(), s]));
const addServer = ins('plan_servers', ['id', 'uuid', 'name', 'web_address', 'is_installed', 'is_proxy', 'plan_version']);
for (const s of SERVERS) addServer.run(s.id, s.uuid, s.name, s.proxy ? 'https://plan.example.net' : null, 1, s.proxy ? 1 : 0, '5.6 build 2965');
const worlds = new Map();
const addWorld = ins('plan_worlds', ['world_name', 'server_uuid']);
for (const s of SERVERS.filter((x) => !x.proxy)) worlds.set(s.id, Number(addWorld.run('world', s.uuid).lastInsertRowid));

const HOSTS = ['unknown', 'play.testnetwork.net', 'mc.testnetwork.net', 'join.testnetwork.net'];
const addHost = ins('plan_join_address', ['id', 'join_address']);
HOSTS.forEach((h, i) => addHost.run(i + 1, h));

// ---------- play ----------
const sessions = []; // { user, server, start, end, deaths, mobs, afk, host }
const online = new Map(); // minute -> Map(server id -> n)
const firstOn = new Map(); // "user|server" -> first join there
for (const p of everyone) {
  p.host = 2 + Math.floor(rand() * (HOSTS.length - 1));
  for (let d = 0; d < DAYS; d++) {
    const dayStart = START + d * DAY;
    if (dayStart > p.stop || rand() > p.p) continue;
    let s = dayStart + ((p.hour + Math.round((rand() - 0.5) * 4) + 24) % 24) * HOUR + Math.floor(rand() * HOUR);
    const len = Math.max(8, Math.round(p.mins * (0.4 + rand() * 1.2))) * MIN;
    let e = Math.min(s + len, END - MIN * (1 + Math.floor(rand() * 20))); // never into the gap
    if (e - s < 5 * MIN) continue;
    if (sessions.some((x) => x.uuid === p.uuid && s < x.end + 5 * MIN && e > x.start - 5 * MIN)) continue;
    // the lobby first, then their favourite; sometimes back through the lobby to another
    const parts = [];
    const lobbyEnd = Math.min(e, s + (1 + rand() * 3) * MIN);
    parts.push(['lobby', s, lobbyEnd]);
    let t = lobbyEnd + 2000, where = rand() < 0.75 ? p.fav : pick(['survival', 'creative', 'skyblock']);
    while (t < e) {
      const until = rand() < 0.25 && e - t > 40 * MIN ? t + (e - t) * (0.3 + rand() * 0.4) : e;
      parts.push([where, t, Math.round(until)]);
      t = Math.round(until) + 2000;
      if (t < e - 3 * MIN) { parts.push(['lobby', t, t + MIN]); t += MIN + 2000; where = pick(['survival', 'creative', 'skyblock'].filter((b) => b !== where)); }
    }
    for (const [b, a, z] of parts) {
      if (z - a < 20_000) continue;
      const mins = (z - a) / MIN;
      const fights = b === 'survival' || b === 'skyblock';
      sessions.push({
        uuid: p.uuid, user: p, server: server[b], start: Math.round(a), end: Math.round(z),
        deaths: fights && rand() < mins / 150 ? 1 + Math.floor(rand() * 2) : 0,
        mobs: fights ? Math.floor(mins * (0.2 + rand() * 0.6)) : 0,
        afk: rand() < 0.3 ? Math.floor(rand() * 0.25 * (z - a)) : 0,
        host: p.host,
      });
      const k = `${p.uuid}|${server[b].id}`;
      if (!firstOn.has(k) || a < firstOn.get(k)) firstOn.set(k, a);
      for (let m = Math.ceil(a / MIN) * MIN; m < z; m += MIN) {
        const row = online.get(m) || new Map();
        row.set(server[b].id, (row.get(server[b].id) || 0) + 1);
        online.set(m, row);
      }
    }
  }
}
sessions.sort((a, b) => a.start - b.start);

// players, with when Plan first saw them (their first join anywhere) and on each server
const users = everyone.filter((p) => sessions.some((s) => s.uuid === p.uuid));
const addUser = ins('plan_users', ['id', 'uuid', 'registered', 'name', 'times_kicked']);
const userId = new Map();
users.forEach((p, i) => {
  const first = Math.min(...sessions.filter((s) => s.uuid === p.uuid).map((s) => s.start));
  userId.set(p.uuid, i + 1);
  addUser.run(i + 1, p.uuid, first, p.name, rand() < 0.05 ? 1 : 0);
});
const addInfo = ins('plan_user_info', ['user_id', 'server_id', 'join_address', 'registered', 'opped', 'banned']);
for (const [k, at] of firstOn) {
  const [uuid, sid] = k.split('|');
  const p = users.find((u) => u.uuid === uuid);
  addInfo.run(userId.get(uuid), Number(sid), HOSTS[p.host - 1], Math.round(at), 0, 0);
}
// and the proxy saw everyone join
for (const p of users) addInfo.run(userId.get(p.uuid), server.velocity.id, HOSTS[p.host - 1], Math.min(...sessions.filter((s) => s.uuid === p.uuid).map((s) => s.start)), 0, 0);

const addSession = ins('plan_sessions', ['user_id', 'server_id', 'session_start', 'session_end', 'mob_kills', 'deaths', 'afk_time', 'join_address_id']);
const addTimes = ins('plan_world_times', ['user_id', 'world_id', 'server_id', 'session_id', 'survival_time', 'creative_time', 'adventure_time', 'spectator_time']);
for (const s of sessions) {
  s.id = Number(addSession.run(userId.get(s.uuid), s.server.id, s.start, s.end, s.mobs, s.deaths, s.afk, s.host).lastInsertRowid);
  const len = s.end - s.start;
  addTimes.run(userId.get(s.uuid), worlds.get(s.server.id), s.server.id, s.id, s.server.name === 'Creative' ? 0 : len, s.server.name === 'Creative' ? len : 0, 0, 0);
}

// PvP kills: on survival, between two players on at the same time; each is one of the victim's session's deaths
const addKill = ins('plan_kills', ['killer_uuid', 'victim_uuid', 'server_uuid', 'weapon', 'death_cause', 'date', 'session_id']);
const WEAPONS = [['DIAMOND_SWORD', 'ENTITY_ATTACK'], ['NETHERITE_SWORD', 'ENTITY_ATTACK'], ['IRON_SWORD', 'ENTITY_ATTACK'], ['BOW', 'PROJECTILE'],
  ['IRON_AXE', 'ENTITY_ATTACK'], ['CROSSBOW', 'PROJECTILE'], ['TRIDENT', 'PROJECTILE'], ['DIAMOND_AXE', 'ENTITY_ATTACK']];
let kills = 0;
const fixDeaths = db.prepare('UPDATE plan_sessions SET deaths = deaths + 1 WHERE id = ?');
for (const v of sessions.filter((s) => s.server.name === 'Survival' || s.server.name === 'Skyblock')) {
  if (rand() > 0.35) continue;
  const k = sessions.find((s) => s.server === v.server && s.uuid !== v.uuid && s.start < v.end - 2 * MIN && s.end > v.start + 2 * MIN);
  if (!k) continue;
  const from = Math.max(k.start, v.start) + MIN, to = Math.min(k.end, v.end) - MIN;
  if (to <= from) continue;
  const at = Math.round(from + rand() * (to - from));
  const [weapon, cause] = pick(WEAPONS);
  addKill.run(k.uuid, v.uuid, v.server.uuid, weapon, cause, at, k.id);
  fixDeaths.run(v.id);
  kills++;
}

// who was online, every minute each server was running: the proxy's count is the whole network's. The servers
// restarted once each in the night (a few minutes with no samples), as servers do.
const addTps = ins('plan_tps', ['server_id', 'date', 'tps', 'players_online', 'cpu_usage', 'ram_usage', 'entities', 'chunks_loaded',
  'free_disk_space', 'mspt_average', 'mspt_95th_percentile', 'mspt_jitter_average', 'mspt_jitter_max']);
const restart = new Map(SERVERS.map((s) => [s.id, START + Math.floor(DAYS / 2) * DAY + (4 + s.id) * HOUR]));
let samples = 0;
db.exec('BEGIN');
for (let m = Math.ceil(START / MIN) * MIN; m < END; m += MIN) {
  const row = online.get(m) || new Map();
  for (const s of SERVERS) {
    const r = restart.get(s.id);
    if (m >= r && m < r + 6 * MIN) continue;
    const n = s.proxy ? [...row.values()].reduce((a, b) => a + b, 0) : row.get(s.id) || 0;
    const busy = s.proxy ? 0 : n;
    const lag = !s.proxy && s.name === 'Survival' && rand() < 0.004;
    const tps = s.proxy ? 20 : lag ? 9 + rand() * 6 : Math.min(20, 19.6 + rand() * 0.45 - busy * 0.02);
    const mspt = s.proxy ? null : lag ? 60 + rand() * 80 : 8 + busy * 1.8 + rand() * 6;
    addTps.run(s.id, m + Math.floor(rand() * 3000), Math.round(tps * 100) / 100, n, Math.round((4 + busy * 3 + rand() * 6) * 10) / 10,
      (s.proxy ? 400 : 2200 + busy * 180) + Math.floor(rand() * 300), s.proxy ? 0 : 300 + busy * 90 + Math.floor(rand() * 60),
      s.proxy ? 0 : 250 + busy * 120 + Math.floor(rand() * 40), 48_000 + Math.floor(rand() * 1000),
      mspt == null ? null : Math.round(mspt * 100) / 100, mspt == null ? null : Math.round(mspt * 1.4 * 100) / 100, null, null);
    samples++;
  }
}
db.exec('COMMIT');

// nicknames some players set (with colour codes, as Plan keeps them), and ping (Plan records it; mcstats leaves it out)
const addNick = ins('plan_nicknames', ['uuid', 'nickname', 'server_uuid', 'last_used']);
for (const p of users) {
  const last = Math.max(...sessions.filter((s) => s.uuid === p.uuid).map((s) => s.end));
  addNick.run(p.uuid, p.name, server.survival.uuid, last);
  if (rand() < 0.3) addNick.run(p.uuid, `§${pick(['6', 'b', 'd', 'a'])}${p.name.replace(/[_\d]+/g, '').slice(0, 10) || p.name}`, server.survival.uuid, last);
}
const addPing = ins('plan_ping', ['user_id', 'server_id', 'date', 'max_ping', 'min_ping', 'avg_ping']);
for (const s of sessions.filter((x) => x.end - x.start > 10 * MIN)) {
  const base = 30 + Math.floor(rand() * 90);
  addPing.run(userId.get(s.uuid), s.server.id, s.start + 5 * MIN, base + 40, base - 10, base + rand() * 10);
}
db.close();

const iso = (t) => new Date(t).toISOString();
const last = Math.max(...sessions.map((s) => s.end));
console.log(`wrote ${OUT}
  ${users.length} players (${users.filter((u) => u.gone).length} who stopped before mcstats), ${sessions.length} sessions, ${kills} PvP kills, ${samples} samples
  Plan's history: ${iso(START)} to ${iso(END)} (its last session ends ${iso(last)})
  nothing recorded from ${iso(END)} to ${iso(mcstatsFrom)} (${GAP_H} hours), when mcstats begins`);
