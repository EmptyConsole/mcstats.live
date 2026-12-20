// Makes a test server that is a network (src/stats/backends.js), full of made-up players, and keeps it going: for the
// site's operators, to try networks (Admin → Network, the server menu, the tags) on a real copy of the site.
//
//   OPS_TOKEN=… node scripts/dev/fake-network.mjs --url https://mcstats.live --slug test-network --name test \
//     --password testingroom --owner you@example.org [--admin someone@example.org] [--days 21] [--live 120]
//
// 1. makes the server through the operator's routes (src/site/ops.js): private, with that join password, its owner and
//    admins, and a mod key (a new one each run: the old one stops working);
// 2. puts in its history: --days days of four backends (lobby, survival, creative, skyblock) with players moving
//    between them, their sessions and time on each, each minute's counts, the chat log and deaths, and what mod
//    2.19.0 adds: the address each player joined with, the item each PvP kill was made with, blocks mined and placed
//    and mobs killed each hour, and each server's performance (TPS, MSPT, memory, entities, chunks, a few lag spikes);
// 3. then adds what a few weeks of a real server would have and the made-up players don't: two regulars who played
//    nearly every day at first and then stopped (Regulars who stopped), three who joined once for a minute or two
//    (Admin → Server: hide players with little playtime), and more PvP kills, so Top PvP weapons has something to
//    rank. Rows this script made before mod 2.19.0's features existed get them too (join addresses, kill items,
//    blocks and mob kills, performance); nothing that's there is removed;
// 4. then, for --live minutes (0 for none), plays the part of the four servers' mods with that key, as mod 2.19.0
//    does: who's on each (every 20 seconds, X-MCS-Backend) with their join address, the server's performance and
//    everyone's blocks and mob kills, players joining, moving, chatting (now and then showing an item with
//    InteractiveChat's [i] or mentioning someone) and dying, PvP kills with the item used, and each one's web chat
//    link, so messages sent from the page (to all of them, or one with /to) show up as sent;
// 5. and Liveview on all four (scripts/dev/fake-liveview.mjs): a small made-up world each, built from the real game's
//    textures, with the players walking about in it and animals. The owner and --admin accounts may watch and use
//    the controls; anyone else on the server's dashboard with Liveview may watch with the viewer key it prints.
//    --no-liveview leaves it out; --viewer-key and --control-key pick the keys (else made up each run).
//
// Running it again on a server that already has history doesn't start the history over: its players keep their
// UUIDs, the time since its last minute check is filled in (so there's no gap before the live part), and step 3 is
// done again without counting anything twice (its rows have fixed ids, and are replaced).
// With --live-only, steps 2 and 3 are skipped; --key <key> uses that key instead of making one (it skips step 1,
// and steps 2 and 3 too unless --extras is given). --extras alone does steps 2 (the fill) and 3 on a server that
// exists, then step 4 with a new key, or with --key's.
import { createHash, randomBytes } from 'node:crypto';
import { MC_VERSION, startLiveview } from './fake-liveview.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback = null) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const flag = (name) => args.includes(`--${name}`);
const URL_BASE = (opt('url') || 'http://localhost:8787').replace(/\/$/, '');
const SLUG = opt('slug', 'test-network');
const NAME = opt('name', 'test');
const PASSWORD = opt('password');
const OWNER = opt('owner');
const ADMINS = args.flatMap((a, i) => (a === '--admin' ? [args[i + 1]] : []));
const DAYS = Number(opt('days', 21));
const LIVE_MIN = Number(opt('live', 60));
const TOKEN = process.env.OPS_TOKEN || '';
let KEY = opt('key');
const LIVEVIEW = !flag('no-liveview');
const LV_KEYS = { viewer: opt('viewer-key') || `view-${randomBytes(4).toString('hex')}`, control: opt('control-key') || `ctrl-${randomBytes(6).toString('hex')}` };
let lv = null; // Liveview, once it's started

const POLL = 60;
const MOD = '2.19.0';
const AGENT = `mcstats-chat/${MOD} (Minecraft ${MC_VERSION}) Paper`;
const BACKENDS = [['lobby', 'Lobby'], ['survival', 'Survival'], ['creative', 'Creative'], ['skyblock', 'Skyblock']];

// A made-up player's UUID, the same every run for the same server and name (so a second run replaces, not adds).
const uuidFor = (name) => {
  const h = createHash('sha256').update(`${SLUG}:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) % 4]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const PLAYERS = [
  // name, chance of playing a day, favourite hour (server time), average session minutes, favourite backend
  ['Birchwood_Bea', 0.8, 19, 140, 'survival'], ['xX_Creeper_Xx', 0.55, 21, 90, 'skyblock'], ['TorchTim', 0.6, 17, 160, 'survival'],
  ['redstone_rae', 0.45, 22, 120, 'creative'], ['MossyMarta', 0.3, 13, 70, 'creative'], ['Pickaxe_Pat', 0.5, 20, 85, 'survival'],
  ['LlamaLuis', 0.25, 10, 50, 'skyblock'], ['EnderEllie', 0.35, 23, 110, 'survival'], ['GlowSquidGus', 0.4, 18, 75, 'skyblock'],
  ['quartz_quinn', 0.3, 16, 95, 'creative'], ['NetherNoor', 0.5, 21, 130, 'survival'], ['honey_hana', 0.2, 12, 60, 'creative'],
  ['Copper_Cole', 0.45, 19, 100, 'skyblock'], ['axolotl_ava', 0.35, 15, 80, 'survival'], ['DeepslateDev', 0.6, 22, 150, 'survival'],
  ['frostwalker_fi', 0.25, 20, 65, 'skyblock'],
].map(([name, p, hour, mins, fav]) => ({ name, p, hour, mins, fav, uuid: uuidFor(name) }));
// two who played nearly every day for the first week and a half, then stopped; three who looked in once
const QUIT = [['Spruce_Sid', 19, 'survival'], ['lapis_lena', 21, 'skyblock']].map(([name, hour, fav]) => ({ name, hour, fav, uuid: uuidFor(name) }));
const BRIEF = ['quick_quill', 'JustLooking_J', 'tourist_tia'].map((name) => ({ name, uuid: uuidFor(name) }));

// the addresses players join with (Join addresses, admins only): most use the main one; an ad brings a few in
const HOSTS = [['play.testnetwork.net', 60], ['mc.testnetwork.net', 18], ['testnetwork.net', 10], ['yt.testnetwork.net', 8], ['vote.testnetwork.net', 4]];
// what PvP kills are made with (Top PvP weapons)
const WEAPONS = [['netherite_sword', 30], ['diamond_sword', 28], ['iron_sword', 12], ['diamond_axe', 12], ['mace', 8], ['trident', 6], ['stone_sword', 4]];
// blocks mined and placed and mobs killed a minute, on each server
const RATES = { lobby: [0, 0, 0], survival: [11, 7, 0.18], creative: [2, 26, 0], skyblock: [7, 9, 0.06] };

const LINES = {
  lobby: ['anyone on survival?', 'heading to skyblock', 'gg', 'brb', 'what server are you on', 'the new lobby parkour is hard', 'hi all', 'o/'],
  survival: ['found diamonds!!', 'who wants to raid the stronghold', 'need iron, anyone?', 'my base is at 300 -1200', 'the villagers are breeding finally',
    'creeper blew up my roof', 'trading hall is open', 'nether hub is lit', 'anyone got mending?', 'going to the end tonight'],
  creative: ['look at my castle', 'worldedit is so good', 'need a palette for this roof', 'building a pixel art', 'how do you make glass panes look nice', 'brb screenshotting'],
  skyblock: ['my island is 20 levels now', 'cobble gen go brrr', 'anyone got a spare sapling', 'fell off again lol', 'trading melons for lava', 'just got a lava bucket'],
};
// InteractiveChat lines: [i] and [inv] show an item or inventory, @Name mentions someone. The mod sends them with the
// plugin's markers in them; src/stats/chat.js puts back what was typed. (The history's lines are stored as typed.)
const IC_LINES = [['look at my [i]', 'look at my <chat={u}:[i]:>'], ['[inv] full of diamonds', '<chat={u}:[inv]:> full of diamonds'],
  ['@{o} come to spawn', '<chat={u}:<IC^@{o}>:> come to spawn'], ['got this from the end [i]', 'got this from the end <chat={u}:[i]:>']];
const DEATHS = {
  survival: [['{v} was slain by Zombie', 'melee', 'zombie'], ['{v} was shot by Skeleton', 'shot', 'skeleton'], ['{v} was blown up by Creeper', 'explosion', 'creeper'],
    ['{v} fell from a high place', 'fall', null], ['{v} tried to swim in lava', 'lava', null], ['{v} drowned', 'drown', null], ['{v} was slain by {k}', 'melee', null]],
  skyblock: [['{v} fell out of the world', 'void', null], ['{v} fell from a high place', 'fall', null], ['{v} was slain by Zombie', 'melee', 'zombie']],
};

let seed = 1234;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (list) => list[Math.floor(rand() * list.length)];
const weighted = (list) => { let r = rand() * list.reduce((a, [, w]) => a + w, 0); for (const [v, w] of list) if ((r -= w) < 0) return v; return list[0][0]; };
const minute = (t) => Math.floor(t / POLL) * POLL;
const hourOf = (t) => Math.floor(t / 3600) * 3600;
// a player's usual address, and now and then another
const hostFor = (uuid) => (rand() < 0.85 ? HOSTS[(parseInt(uuid.slice(0, 4), 16) || 0) % 3][0] : weighted(HOSTS));
const weaponFor = (uuid) => (rand() < 0.6 ? WEAPONS[(parseInt(uuid.slice(-4), 16) || 0) % 3][0] : weighted(WEAPONS));

async function ops(path, body) {
  const res = await fetch(`${URL_BASE}/api/ops${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.error) throw new Error(`${path}: ${res.status} ${JSON.stringify(out)}`);
  return out;
}
async function importRows(table, columns, rows) {
  for (let i = 0; i < rows.length; i += 4000) await ops(`/servers/${SLUG}/import`, { table, columns, rows: rows.slice(i, i + 4000) });
  console.log(`  ${table}: ${rows.length}`);
}
// every row of one of the tables src/site/ops.js lets us read, a page at a time
async function readAll(table) {
  const out = [];
  for (let after = 0; ;) {
    const { rows } = await ops(`/servers/${SLUG}/rows?table=${table}&after=${after}`);
    out.push(...rows);
    if (rows.length < 5000) return out;
    after = rows.at(-1).id;
  }
}

// ---------- 1. the server ----------
async function makeServer() {
  if (!TOKEN) throw new Error('OPS_TOKEN is the Worker\'s OPS_TOKEN secret');
  if (!PASSWORD || !OWNER) throw new Error('--password and --owner are needed');
  const made = await ops('/servers', { slug: SLUG, name: NAME, owner: OWNER, password: PASSWORD, admins: ADMINS, settings: { TZ_NAME: 'America/New_York' } });
  console.log(`server ${SLUG} (${made.id}): owner given${ADMINS.length ? `, ${ADMINS.length} admin(s)` : ''}`);
  KEY = (await ops(`/servers/${SLUG}/key`, {})).key;
  console.log('mod key made (a new one: the old one no longer works)');
}

// What the server already has: its players (each made-up name keeps the UUID it has most sessions under, so a run
// never makes the same player again under a new UUID), when its own minute checks begin and end, and its backends.
let server = null;
async function loadServer() {
  if (!TOKEN) return null;
  const s = await ops(`/servers/${SLUG}/players`).catch(() => null);
  if (!s || !s.players.length) return null;
  const sessions = await readAll('sessions');
  const count = new Map();
  for (const r of sessions) count.set(r.uuid, (count.get(r.uuid) || 0) + 1);
  const best = new Map(); // lowercased name -> uuid
  for (const p of s.players) {
    const k = p.name.toLowerCase();
    if (!best.has(k) || (count.get(p.uuid) || 0) > (count.get(best.get(k)) || 0)) best.set(k, p.uuid);
  }
  for (const p of [...PLAYERS, ...QUIT, ...BRIEF]) if (best.has(p.name.toLowerCase())) p.uuid = best.get(p.name.toLowerCase());
  server = { ...s, sessions, known: new Map(s.players.map((p) => [p.uuid, p.first_seen])) };
  return server;
}

// ---------- the minute counts, blocks and performance, from time on each backend ----------
// stints: [uuid, backend, start, end] with end the last minute check they were seen at (as src/stats/poll.js keeps them)
function perMinuteOf(stints, from, to) {
  const per = new Map(); // ts -> Map(backend -> n)
  for (const [, b, a, z] of stints) {
    for (let m = Math.max(minute(a), from); m <= Math.min(z, to - POLL); m += POLL) {
      const row = per.get(m) || new Map();
      row.set(b, (row.get(b) || 0) + 1);
      per.set(m, row);
    }
  }
  return per;
}
// each minute's checks over [from, to): the network's count and each backend's, and the hours they make
function checksOf(per, from, to) {
  const snapshots = [], backendRows = [], hourly = new Map();
  for (let t = from; t < to; t += POLL) {
    const row = per.get(t) || new Map();
    let n = 0;
    for (const [b] of BACKENDS) { const c = row.get(b) || 0; n += c; backendRows.push([t, b, c]); }
    snapshots.push([t, 1, n, 100, n, 0]);
    const h = hourOf(t);
    const a = hourly.get(h) || [h, 0, 0, 0, 0, 0, 0];
    a[1]++; a[2]++; a[3] += n; a[4] = Math.max(a[4], n); a[6] = Math.max(a[6], n);
    hourly.set(h, a);
  }
  return { snapshots, backendRows, hourly: [...hourly.values()] };
}
// blocks mined and placed and mobs killed, each hour, from each minute on a backend; and everyone's totals
function statsOf(stints) {
  const hours = new Map(); // hour|uuid -> [hour, uuid, mined, placed, mobs]
  for (const [uuid, b, a, z] of stints) {
    const [mi, pl, mk] = RATES[b] || RATES.lobby;
    if (!mi && !pl && !mk) continue;
    for (let m = minute(a); m <= z; m += POLL) {
      const busy = rand() < 0.75; // (some minutes go to walking, chatting, the inventory)
      if (!busy) continue;
      const k = `${hourOf(m)}|${uuid}`;
      const row = hours.get(k) || [hourOf(m), uuid, 0, 0, 0];
      row[2] += Math.round(mi * (0.3 + rand() * 1.4));
      row[3] += Math.round(pl * (0.3 + rand() * 1.4));
      row[4] += rand() < mk ? 1 + Math.floor(rand() * 2) : 0;
      hours.set(k, row);
    }
  }
  return [...hours.values()];
}
// each backend's performance every minute over [from, to): steady at 20 TPS, heavier with more players on, memory
// climbing until the garbage collector frees it, and now and then a lag spike of a few minutes
const perfState = () => ({ ram: { lobby: 1400, survival: 3800, creative: 2600, skyblock: 2900 }, spike: {} });
function perfOf(per, from, to, { ram, spike } = perfState()) {
  const rows = [];
  for (let t = from; t < to; t += POLL) {
    for (const [b] of BACKENDS) {
      const n = per.get(t)?.get(b) || 0;
      if (!spike[b] && rand() < (b === 'survival' ? 0.0016 : 0.0006) * (1 + n / 3)) spike[b] = 1 + Math.floor(rand() * 4);
      const lag = spike[b] > 0;
      if (lag) spike[b]--;
      const mspt = lag ? 70 + rand() * 90 : 6 + n * (b === 'survival' ? 2.6 : 1.4) + rand() * 6;
      const tps = Math.min(20, 1000 / Math.max(50, mspt)) - (lag ? rand() * 2 : 0);
      ram[b] += 25 + n * 12 + rand() * 40;
      const max = b === 'survival' ? 10240 : 6144;
      if (ram[b] > max * 0.85) ram[b] = max * (0.3 + rand() * 0.1);
      rows.push([b, t, Math.round(tps * 100) / 100, Math.round(mspt * 10) / 10, Math.round(ram[b]), max,
        Math.round((b === 'lobby' ? 60 : 280) + n * (b === 'survival' ? 95 : 40) + rand() * 40 + (lag ? 900 : 0)),
        Math.round((b === 'lobby' ? 120 : 380) + n * 130 + rand() * 30)]);
    }
  }
  return rows;
}
const PERF_COLS = ['backend', 'ts', 'tps', 'mspt', 'ram', 'ram_max', 'entities', 'chunks'];
const CHAT_COLS = ['id', 'event_id', 'ts_ms', 'kind', 'uuid', 'name', 'text', 'backend', 'hidden'];
const DEATH_COLS = ['id', 'ts_ms', 'victim', 'victim_uuid', 'killer', 'killer_uuid', 'mob', 'cause', 'weapon', 'backend', 'weapon_item'];

// ---------- 2. its history ----------
// --days days up to now, or on a server that has history, from its last minute check to now.
async function history() {
  const now = minute(Date.now() / 1000) - 2 * POLL;
  const start = server?.last_check ? server.last_check + POLL : now - DAYS * 86400;
  if (now - start < 10 * POLL) return;
  const days = Math.ceil((now - start) / 86400);
  const sessions = [], stints = [], chat = [], deaths = [];
  const first = new Map();
  // (ids of their own for each run's chat lines, so a later run doesn't replace an earlier one's)
  let chatId = server ? start * 10 : 1, ev = 0;
  const say = (ts, kind, p, text, backend) => {
    const id = chatId++;
    chat.push([id, `fake-${SLUG}-${start}-${ev++}`, ts * 1000 + Math.floor(rand() * 900), kind, p?.uuid ?? null, p?.name ?? null, text, backend, 0]);
    return id;
  };
  const tz = -5 * 3600; // close enough for made-up data
  const busy = (uuid, s, e) => sessions.some(([u, a, b]) => u === uuid && s <= b + 300 && e >= a - 300);
  for (const p of PLAYERS) {
    for (let d = 0; d <= days; d++) { // (the last is today)
      const dayStart = start - ((start + tz) % 86400) + d * 86400;
      if (rand() > p.p * (0.6 + 0.8 * Math.min(1, d / DAYS))) continue;
      const count = rand() < 0.3 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const s = minute(dayStart + ((p.hour + Math.round((rand() - 0.5) * 5) + k * 4 + 24) % 24) * 3600 + rand() * 3600);
        const len = Math.max(6, Math.round(p.mins * (0.4 + rand() * 1.2))) * 60;
        const e = Math.min(now, s + len);
        if (s < start || s >= now - 120 || busy(p.uuid, s, e)) continue;
        sessions.push([p.uuid, s, e, hostFor(p.uuid)]);
        if (!first.has(p.uuid) || s < first.get(p.uuid)) first.set(p.uuid, s);
        // the lobby first, then their favourite (or another), sometimes back through the lobby to a second one
        const parts = [];
        let t = s;
        const lobby = Math.min(e, t + (1 + Math.floor(rand() * 4)) * 60);
        parts.push(['lobby', t, lobby]);
        t = lobby;
        let where = rand() < 0.75 ? p.fav : pick(['survival', 'creative', 'skyblock']);
        while (t < e) {
          const until = rand() < 0.25 && e - t > 40 * 60 ? minute(t + (e - t) * (0.3 + rand() * 0.4)) : e;
          parts.push([where, t, until]);
          t = until;
          if (t < e) {
            const back = Math.min(e, t + 60);
            parts.push(['lobby', t, back]);
            t = back;
            where = pick(['survival', 'creative', 'skyblock'].filter((b) => b !== where));
          }
        }
        // each part ends the minute before the next begins, as the minute checks see it
        const kept = parts.filter(([, a, b]) => b > a);
        say(s, 'join', p, `${p.name} joined the game`, 'lobby');
        kept.forEach(([b, a, z], i) => {
          const last = i === kept.length - 1;
          stints.push([p.uuid, b, a, last ? z : z - POLL]);
          // things said and deaths while there
          for (let m = a + 120; m < z; m += 60) {
            if (rand() < (b === 'lobby' ? 0.12 : 0.04)) {
              const other = pick(PLAYERS.filter((x) => x !== p));
              say(m, 'chat', p, rand() < 0.08 ? pick(IC_LINES)[0].replace('{o}', other.name) : pick(LINES[b]), b);
            }
            if (DEATHS[b] && rand() < 0.006) {
              const [text, cause, mob] = pick(DEATHS[b]);
              const killer = text.includes('{k}') ? pick(PLAYERS.filter((x) => x !== p)) : null;
              const id = say(m, 'death', p, text.replace('{v}', p.name).replace('{k}', killer?.name ?? 'Zombie'), b);
              deaths.push([id, chat.at(-1)[2], p.name, p.uuid, killer?.name ?? null, killer?.uuid ?? null, killer ? null : mob, cause, null, b, killer ? weaponFor(killer.uuid) : null]);
            }
          }
          if (!last) {
            say(z, 'leave', p, `${p.name} left the game`, b);
            say(z, 'join', p, `${p.name} joined the game`, kept[i + 1][0]);
          }
        });
        if (e < now - 120) say(e + 30, 'leave', p, `${p.name} left the game`, kept.at(-1)[0]);
      }
    }
  }
  // (a player the server knows keeps when it first saw them)
  const players = PLAYERS.filter((p) => first.has(p.uuid)).map((p) => [p.uuid, p.name, Math.min(first.get(p.uuid), server?.known.get(p.uuid) ?? Infinity)]);
  const per = perMinuteOf(stints, start, now + POLL);
  const { snapshots, backendRows, hourly } = checksOf(per, start, now + POLL);
  // (an hour the server already has checks in is counted again by the next minute check, src/stats/poll.js)
  console.log(`history: ${new Date(start * 1000).toISOString()} to now, ${players.length} players, ${sessions.length} sessions`);
  await importRows('players', ['uuid', 'name', 'first_seen'], players);
  await importRows('sessions', ['uuid', 'start_ts', 'end_ts', 'host'], sessions);
  await importRows('stints', ['uuid', 'backend', 'start_ts', 'end_ts'], stints);
  await importRows('snapshots', ['ts', 'up', 'online', 'max', 'listed', 'afk'], snapshots);
  await importRows('hourly', ['hour_ts', 'samples', 'up_samples', 'online_sum', 'peak', 'afk_sum', 'active_peak'], server && start % 3600 ? hourly.slice(1) : hourly);
  await importRows('snapshot_backends', ['ts', 'backend', 'online'], backendRows);
  await importRows('chat', CHAT_COLS, chat);
  await importRows('deaths', DEATH_COLS, deaths);
  await importRows('stat_hours', ['hour_ts', 'uuid', 'mined', 'placed', 'mob_kills'], statsOf(stints));
  await importRows('perf', PERF_COLS, perfOf(per, start, now + POLL));
  if (!server) await importRows('backends', ['id', 'name', 'first_seen', 'last_seen', 'keyed', 'hidden'], BACKENDS.map(([id, name], i) => [id, name, start + i, now, 'shared', 0]));
}

// ---------- 3. what a few weeks of a real server has ----------
async function extras() {
  const s = await loadServer();
  if (!s) return;
  seed = 4321; // (the same made-up extras each run, as far as the history allows)
  const [stints, deaths] = [await readAll('stints'), await readAll('deaths')];
  const own = (r) => !r.source; // (never an import's rows)
  const from = minute(Math.min(...stints.filter(own).map((r) => r.start_ts)));
  const tz = -5 * 3600;
  const localDay = from - ((from + tz) % 86400); // the server's midnight before its first record

  // the regulars who stopped: an evening session almost every day for nine days, then nothing
  const sessions = [], newStints = [], chat = [], newDeaths = [];
  let id = 1_700_000_000, ev = 0, sid = 1_900_000_000;
  const say = (ts, kind, p, text, backend) => {
    chat.push([id, `fake-${SLUG}-extra-${ev++}`, ts * 1000 + Math.floor(rand() * 900), kind, p.uuid, p.name, text, backend, 0]);
    return id++;
  };
  const latest = minute(Date.now() / 1000) - 86400; // (a short history: nothing in the future, or today)
  const visit = (p, s0, e0, where) => {
    if (s0 < from || e0 > latest) return;
    sessions.push([sid++, p.uuid, s0, e0, hostFor(p.uuid)]);
    say(s0, 'join', p, `${p.name} joined the game`, 'lobby');
    const lobby = Math.min(e0, s0 + 120);
    newStints.push([sid + 500_000, p.uuid, 'lobby', s0, where === 'lobby' ? e0 : lobby - POLL]);
    if (where !== 'lobby' && e0 > lobby) {
      newStints.push([sid + 600_000, p.uuid, where, lobby, e0]);
      say(lobby, 'join', p, `${p.name} joined the game`, where);
      for (let m = lobby + 300; m < e0; m += 60) if (rand() < 0.04) say(m, 'chat', p, pick(LINES[where]), where);
    }
    say(e0 + 30, 'leave', p, `${p.name} left the game`, where);
  };
  for (const p of QUIT) {
    for (let d = 0; d < 9; d++) {
      const s0 = minute(localDay + d * 86400 + (p.hour - 1 + rand() * 2) * 3600);
      visit(p, s0, minute(s0 + (70 + rand() * 80) * 60), p.fav);
    }
  }
  // the three who looked in once, for a minute or two, on days 4 to 6
  BRIEF.forEach((p, i) => { const s0 = minute(localDay + (4 + i) * 86400 + (14 + i * 3) * 3600); visit(p, s0, s0 + (1 + i % 2) * 60, 'lobby'); });
  const players = [...QUIT, ...BRIEF].filter((p) => sessions.some((r) => r[1] === p.uuid))
    .map((p) => [p.uuid, p.name, Math.min(...sessions.filter((r) => r[1] === p.uuid).map((r) => r[2]))]);

  // more PvP: wherever two players were on survival at once in the first two weeks, now and then one kills the other
  const surv = stints.filter((r) => own(r) && r.backend === 'survival' && r.start_ts < from + 14 * 86400);
  for (const a of surv) {
    for (const b of surv) {
      if (a.uuid >= b.uuid || rand() > 0.35) continue;
      const lo = Math.max(a.start_ts, b.start_ts), hi = Math.min(a.end_ts, b.end_ts);
      if (hi - lo < 300) continue;
      const [killer, victim] = rand() < 0.5 ? [a, b] : [b, a];
      const kn = PLAYERS.find((p) => p.uuid === killer.uuid)?.name, vn = PLAYERS.find((p) => p.uuid === victim.uuid)?.name;
      if (!kn || !vn) continue;
      const t = minute(lo + rand() * (hi - lo));
      const item = weaponFor(killer.uuid);
      const did = say(t, 'death', { uuid: victim.uuid, name: vn }, `${vn} was slain by ${kn}`, 'survival');
      newDeaths.push([did, chat.at(-1)[2], vn, victim.uuid, kn, killer.uuid, null, 'melee', null, 'survival', item]);
    }
  }

  // the minute checks again, wherever the new players were on (and from the very first record: before, the history's
  // first hour had sessions but no checks), counted from everyone's time on each backend there
  const allStints = [...stints.filter(own).map((r) => [r.uuid, r.backend, r.start_ts, r.end_ts]), ...newStints.map((r) => r.slice(1))];
  const until = Math.min(hourOf(Math.max(from, ...newStints.map((r) => r[4]))) + 3600, s.last_check + POLL);
  const per = perMinuteOf(allStints, from, until);
  const checks = checksOf(per, from, until);

  // what rows from before mod 2.19.0 lack: the address each session was joined from, the item of each PvP kill
  const hosts = s.sessions.filter((r) => own(r) && !r.host).map((r) => ({ ...r, host: hostFor(r.uuid) }));
  const items = deaths.filter((r) => own(r) && r.killer && !r.weapon_item).map((r) => ({ ...r, weapon_item: weaponFor(r.killer_uuid || r.killer) }));
  // blocks and mob kills for every hour anyone was on, and each one's totals so far (which the live part goes on from)
  const statHours = statsOf(allStints);
  const now = Math.floor(Date.now() / 1000);
  const sums = new Map();
  for (const [, u, mi, pl, mk] of statHours) {
    const t = sums.get(u) || [0, 0, 0];
    t[0] += mi; t[1] += pl; t[2] += mk;
    sums.set(u, t);
  }
  // (the game counts from the world's start, long before mcstats: so everyone's totals start somewhere above zero)
  const stats = [...sums].map(([u, [mi, pl, mk]]) => {
    const tot = { mined: mi + 2000 + Math.floor(rand() * 30_000), placed: pl + 1500 + Math.floor(rand() * 25_000), mob_kills: mk + Math.floor(rand() * 600) };
    totals.set(u, tot);
    return [u, tot.mined, tot.placed, tot.mob_kills, now];
  });
  const fullPer = perMinuteOf(allStints, from, s.last_check + POLL);

  console.log(`extras: ${players.length} players (2 who stopped, 3 brief), ${sessions.length} sessions, ${newDeaths.length} PvP kills`);
  await importRows('players', ['uuid', 'name', 'first_seen'], players);
  await importRows('sessions', ['id', 'uuid', 'start_ts', 'end_ts', 'host'], sessions);
  await importRows('stints', ['id', 'uuid', 'backend', 'start_ts', 'end_ts'], newStints);
  await importRows('chat', CHAT_COLS, chat);
  await importRows('deaths', DEATH_COLS, newDeaths);
  await importRows('snapshots', ['ts', 'up', 'online', 'max', 'listed', 'afk'], checks.snapshots);
  await importRows('snapshot_backends', ['ts', 'backend', 'online'], checks.backendRows);
  await importRows('hourly', ['hour_ts', 'samples', 'up_samples', 'online_sum', 'peak', 'afk_sum', 'active_peak'], checks.hourly);
  if (hosts.length) await importRows('sessions', Object.keys(hosts[0]), hosts.map((r) => Object.values(r)));
  if (items.length) await importRows('deaths', Object.keys(items[0]), items.map((r) => Object.values(r)));
  await importRows('stat_hours', ['hour_ts', 'uuid', 'mined', 'placed', 'mob_kills'], statHours);
  await importRows('player_stats', ['uuid', 'mined', 'placed', 'mob_kills', 'ts'], stats);
  await importRows('perf', PERF_COLS, perfOf(fullPer, Math.max(from, minute(Date.now() / 1000) - 30 * 86400), s.last_check + POLL));
}

// everyone's blocks and mob kills so far, which the live part counts on from (src/stats/gamestats.js takes the mod's
// running totals, so they must not go down)
const totals = new Map();
async function loadTotals() {
  // (without step 3 the server's totals aren't known here: the live part starts each player well above any it has)
  for (const p of PLAYERS) if (!totals.has(p.uuid)) totals.set(p.uuid, { mined: 40_000 + Math.floor(rand() * 20_000), placed: 30_000 + Math.floor(rand() * 20_000), mob_kills: 900 + Math.floor(rand() * 400) });
}

// ---------- 4. the four servers, live ----------
// A failed upload (the network drops, a request times out) is logged and skipped, as the mod does: the next one
// 20 seconds later sends the whole online list again, so nothing is lost for long, and the run carries on.
const send = async (path, body, backend) => {
  let res;
  try {
    res = await fetch(`${URL_BASE}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'User-Agent': `mcstats-chat/${MOD} (fake network)`, 'X-MCS-Backend': backend },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    console.log(`  ${path} as ${backend}: not sent (${e.cause?.code ?? e.name}), trying again with the next one`);
    return;
  }
  if (!res.ok) console.log(`  ${path} as ${backend}: ${res.status} ${await res.text().catch(() => '')}`);
};
// One server's web chat link (/api/ingest/link), as the mod keeps it: it answers each message from the page and
// logs it as chat (unless told log: false, when another server of the network logs it), and pings every 30 seconds.
function link(backend, on, end) {
  const url = `${URL_BASE.replace(/^http/, 'ws')}/api/ingest/link`;
  const open = () => {
    if (Date.now() > end) return;
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${KEY}`, 'User-Agent': AGENT, 'X-MCS-Backend': backend, 'X-MCS-Web-Chat': 'on' } });
    const ping = setInterval(() => { try { ws.send('ping'); } catch { /* closed */ } }, 30_000);
    ws.addEventListener('open', () => lv?.hello(backend, ws));
    ws.addEventListener('message', async (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (lv?.onLink(backend, ws, m)) return;
      if (m.type !== 'say' && m.type !== 'whisper') return;
      ws.send(JSON.stringify({ type: 'ack', id: m.id, ok: true }));
      if (m.type === 'say' && m.log !== false && m.text !== 'connection test') {
        const p = PLAYERS.find((x) => x.name === m.name);
        await send('/api/ingest/chat', { events: [{ id: `web-${m.id}`, ts: Date.now(), kind: 'chat', uuid: p && on.has(p.uuid) ? p.uuid : null, name: m.admin ? null : m.name, text: m.text, via: m.admin ? 'admin' : 'web' }] }, backend);
      }
    });
    ws.addEventListener('close', () => { clearInterval(ping); setTimeout(open, 5000); });
    ws.addEventListener('error', () => {});
  };
  open();
}

async function live() {
  const end = Date.now() + LIVE_MIN * 60_000;
  const on = new Map(); // uuid -> { p, backend, host }
  if (LIVEVIEW) {
    const access = Object.fromEntries([OWNER, ...ADMINS].filter(Boolean).map((e) => [e.toLowerCase(), 'control']));
    lv = await startLiveview({ urlBase: URL_BASE, key: KEY, agent: AGENT, backends: BACKENDS.map(([b]) => b), access, keys: LV_KEYS });
  }
  for (const [b] of BACKENDS) link(b, on, end);
  let n = 0;
  // who's on each server, for Liveview, straight away rather than at the next list
  const sync = () => { for (const [b] of BACKENDS) lv?.players(b, [...on.values()].filter((x) => x.backend === b).map(({ p }) => p)); };
  const event = (kind, p, text, backend, extra = {}) => {
    sync();
    lv?.event(backend, kind, p, text);
    return send('/api/ingest/chat', { events: [{ id: `live-${SLUG}-${Date.now()}-${n++}`, ts: Date.now(), kind, uuid: p.uuid, name: p.name, text, ...extra }] }, backend);
  };
  const join = (p, backend) => on.set(p.uuid, { p, backend, host: hostFor(p.uuid) });
  // some players are on when it starts
  for (const p of PLAYERS) if (rand() < 0.4) join(p, rand() < 0.2 ? 'lobby' : p.fav);
  console.log(`live for ${LIVE_MIN} minutes: ${on.size} on to start with`);
  sync();
  const state = perfState(); // each backend's memory and lag spike, carried from report to report
  let tick = 0;
  while (Date.now() < end) {
    // every 20 seconds, each server's list, with how it's running and the blocks and mob kills of who's on it
    const t = minute(Date.now() / 1000);
    const counts = new Map(BACKENDS.map(([b]) => [b, [...on.values()].filter((x) => x.backend === b).length]));
    const perf = perfOf(new Map([[t, counts]]), t, t + POLL, state);
    for (const [b] of BACKENDS) {
      const here = [...on.values()].filter((x) => x.backend === b);
      const players = here.map(({ p, host }) => ({ uuid: p.uuid, name: p.name, host }));
      const stats = here.map(({ p }) => {
        const tot = totals.get(p.uuid);
        const [mi, pl, mk] = RATES[b];
        tot.mined += Math.round(mi / 3 * rand() * 2);
        tot.placed += Math.round(pl / 3 * rand() * 2);
        tot.mob_kills += rand() < mk / 3 ? 1 : 0;
        return { uuid: p.uuid, ...tot };
      });
      const [, , tps, mspt, ram, ram_max, entities, chunks] = perf.find((r) => r[0] === b);
      await send('/api/ingest/online', { players, max: 100, afk_after: 300, stats, perf: { tps, mspt, ram, ram_max, entities, chunks } }, b);
    }
    if (tick % 3 === 0) {
      // about once a minute, something happens
      const r = rand();
      const here = [...on.values()];
      if (r < 0.25 && on.size < PLAYERS.length) {
        const p = pick(PLAYERS.filter((x) => !on.has(x.uuid)));
        join(p, 'lobby');
        await event('join', p, `${p.name} joined the game`, 'lobby');
      } else if (r < 0.5 && here.length) {
        const x = pick(here);
        const to = x.backend === 'lobby' ? x.p.fav : pick(BACKENDS.map(([b]) => b).filter((b) => b !== x.backend));
        await event('leave', x.p, `${x.p.name} left the game`, x.backend);
        x.backend = to;
        await event('join', x.p, `${x.p.name} joined the game`, to);
      } else if (r < 0.62 && here.length > 3) {
        const x = pick(here);
        on.delete(x.p.uuid);
        sync();
        await event('leave', x.p, `${x.p.name} left the game`, x.backend);
      } else if (r < 0.84 && here.length) {
        const x = pick(here);
        await event('chat', x.p, pick(LINES[x.backend]), x.backend);
      } else if (r < 0.9 && here.length) {
        // InteractiveChat's markers, as the mod receives them
        const x = pick(here);
        const other = pick(PLAYERS.filter((y) => y !== x.p));
        await event('chat', x.p, pick(IC_LINES)[1].replace('{u}', x.p.uuid).replace('{o}', other.name), x.backend);
      } else if (r < 0.95 && here.filter((y) => y.backend === 'survival').length > 1) {
        // a PvP kill on survival, with the item it was made with
        const [v, k] = here.filter((y) => y.backend === 'survival').sort(() => rand() - 0.5);
        await event('death', v.p, `${v.p.name} was slain by ${k.p.name}`, 'survival', { death: { killer: k.p.name, killer_uuid: k.p.uuid, item: `minecraft:${weaponFor(k.p.uuid)}` } });
      } else if (here.length) {
        const x = pick(here.filter((y) => DEATHS[y.backend]).concat(here).slice(0, 1));
        const [text] = pick((DEATHS[x.backend] || DEATHS.survival).filter(([w]) => !w.includes('{k}')));
        await event('death', x.p, text.replace('{v}', x.p.name), x.backend);
      }
    }
    tick++;
    await new Promise((r) => setTimeout(r, 20_000));
  }
  console.log('live: done');
  process.exit(0); // (the links' sockets would keep it running)
}

const resume = !!opt('key') && !flag('extras');
if (!KEY) await makeServer();
if (!flag('live-only') && !resume) {
  await loadServer();
  await history();
  await extras();
} else {
  await loadServer();
}
await loadTotals();
// A long run shouldn't end on one stray error: it's logged, and the servers keep going.
process.on('unhandledRejection', (e) => console.log(`  (carried on after: ${e?.cause?.code ?? e?.message ?? e})`));
if (LIVE_MIN > 0) await live();
