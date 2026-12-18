// Makes a test server that is a network (src/backends.js), full of made-up players, and keeps it going: for the
// site's operators, to try networks (Admin → Network, the server menu, the tags) on a real copy of the site.
//
//   OPS_TOKEN=… node scripts/fake-network.mjs --url https://mcstats.live --slug test-network --name test \
//     --password testingroom --owner you@example.org [--admin someone@example.org] [--days 21] [--live 120]
//
// 1. makes the server through the operator's routes (src/ops.js): private, with that join password, its owner and
//    admins, and a mod key (a new one each run: the old one stops working);
// 2. puts in its history: --days days of four backends (lobby, survival, creative, skyblock) with players moving
//    between them, their sessions and time on each, each minute's counts, the chat log and deaths;
// 3. then, for --live minutes (0 for none), plays the part of the four servers' mods with that key, as mod 2.18.0
//    does: who's on each (every 20 seconds, X-MCS-Backend), players joining, moving, chatting and dying, and each
//    one's web chat link, so messages sent from the page (to all of them, or one with /to) show up as sent;
// 4. and Liveview on all four (scripts/fake-liveview.mjs): a small made-up world each, built from the real game's
//    textures, with the players walking about in it and animals. The owner and --admin accounts may watch and use
//    the controls; anyone else on the server's dashboard with Liveview may watch with the viewer key it prints.
//    --no-liveview leaves it out; --viewer-key and --control-key pick the keys (else made up each run).
// Running it again on the same server adds history again (rows with the same ids are replaced) and starts afresh.
// With --live-only, step 2 is skipped; --key <key> uses that key instead of making one (it skips step 1 too).
import { randomBytes, randomUUID } from 'node:crypto';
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
const AGENT = `mcstats-chat/2.18.0 (Minecraft ${MC_VERSION}) Paper`;
const BACKENDS = [['lobby', 'Lobby'], ['survival', 'Survival'], ['creative', 'Creative'], ['skyblock', 'Skyblock']];
const PLAYERS = [
  // name, chance of playing a day, favourite hour (server time), average session minutes, favourite backend
  ['Birchwood_Bea', 0.8, 19, 140, 'survival'], ['xX_Creeper_Xx', 0.55, 21, 90, 'skyblock'], ['TorchTim', 0.6, 17, 160, 'survival'],
  ['redstone_rae', 0.45, 22, 120, 'creative'], ['MossyMarta', 0.3, 13, 70, 'creative'], ['Pickaxe_Pat', 0.5, 20, 85, 'survival'],
  ['LlamaLuis', 0.25, 10, 50, 'skyblock'], ['EnderEllie', 0.35, 23, 110, 'survival'], ['GlowSquidGus', 0.4, 18, 75, 'skyblock'],
  ['quartz_quinn', 0.3, 16, 95, 'creative'], ['NetherNoor', 0.5, 21, 130, 'survival'], ['honey_hana', 0.2, 12, 60, 'creative'],
  ['Copper_Cole', 0.45, 19, 100, 'skyblock'], ['axolotl_ava', 0.35, 15, 80, 'survival'], ['DeepslateDev', 0.6, 22, 150, 'survival'],
  ['frostwalker_fi', 0.25, 20, 65, 'skyblock'],
].map(([name, p, hour, mins, fav]) => ({ name, p, hour, mins, fav, uuid: randomUUID() }));

const LINES = {
  lobby: ['anyone on survival?', 'heading to skyblock', 'gg', 'brb', 'what server are you on', 'the new lobby parkour is hard', 'hi all', 'o/'],
  survival: ['found diamonds!!', 'who wants to raid the stronghold', 'need iron, anyone?', 'my base is at 300 -1200', 'the villagers are breeding finally',
    'creeper blew up my roof', 'trading hall is open', 'nether hub is lit', 'anyone got mending?', 'going to the end tonight'],
  creative: ['look at my castle', 'worldedit is so good', 'need a palette for this roof', 'building a pixel art', 'how do you make glass panes look nice', 'brb screenshotting'],
  skyblock: ['my island is 20 levels now', 'cobble gen go brrr', 'anyone got a spare sapling', 'fell off again lol', 'trading melons for lava', 'just got a lava bucket'],
};
const DEATHS = {
  survival: [['{v} was slain by Zombie', 'melee', 'zombie'], ['{v} was shot by Skeleton', 'shot', 'skeleton'], ['{v} was blown up by Creeper', 'explosion', 'creeper'],
    ['{v} fell from a high place', 'fall', null], ['{v} tried to swim in lava', 'lava', null], ['{v} drowned', 'drown', null], ['{v} was slain by {k}', 'melee', null]],
  skyblock: [['{v} fell out of the world', 'void', null], ['{v} fell from a high place', 'fall', null], ['{v} was slain by Zombie', 'melee', 'zombie']],
};

let seed = 1234;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (list) => list[Math.floor(rand() * list.length)];
const minute = (t) => Math.floor(t / POLL) * POLL;

async function ops(path, body) {
  const res = await fetch(`${URL_BASE}/api/ops${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(out)}`);
  return out;
}
async function importRows(table, columns, rows) {
  for (let i = 0; i < rows.length; i += 4000) await ops(`/servers/${SLUG}/import`, { table, columns, rows: rows.slice(i, i + 4000) });
  console.log(`  ${table}: ${rows.length}`);
}

// ---------- 1. the server ----------
async function makeServer() {
  if (!TOKEN) throw new Error('OPS_TOKEN is the Worker\'s OPS_TOKEN secret');
  if (!PASSWORD || !OWNER) throw new Error('--password and --owner are needed');
  const made = await ops('/servers', { slug: SLUG, name: NAME, owner: OWNER, password: PASSWORD, admins: ADMINS, settings: { TZ_NAME: 'America/New_York' } });
  console.log(`server ${SLUG} (${made.id}): owner ${OWNER}${ADMINS.length ? `, admins ${ADMINS.join(', ')}` : ''}`);
  KEY = (await ops(`/servers/${SLUG}/key`, {})).key;
  console.log('mod key made (shown once):', KEY);
}

// ---------- 2. its history ----------
async function history() {
  const now = minute(Date.now() / 1000) - 2 * POLL;
  const start = now - DAYS * 86400;
  const sessions = [], stints = [], chat = [], deaths = [];
  const perMinute = new Map(); // ts -> Map(backend -> n)
  const first = new Map();
  let chatId = 1, ev = 0;
  const say = (ts, kind, p, text, backend, extra = {}) => {
    const id = chatId++;
    chat.push([id, `fake-${SLUG}-${ev++}`, ts * 1000 + Math.floor(rand() * 900), kind, p?.uuid ?? null, p?.name ?? null, text, backend, 0]);
    return { id, ...extra };
  };
  const tz = -5 * 3600; // close enough for made-up data
  for (const p of PLAYERS) {
    for (let d = 0; d <= DAYS; d++) { // (the last is today)
      const dayStart = start - ((start + tz) % 86400) + d * 86400;
      if (rand() > p.p * (0.6 + 0.8 * d / DAYS)) continue;
      const count = rand() < 0.3 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const s = minute(dayStart + ((p.hour + Math.round((rand() - 0.5) * 5) + k * 4 + 24) % 24) * 3600 + rand() * 3600);
        const len = Math.max(6, Math.round(p.mins * (0.4 + rand() * 1.2))) * 60;
        const e = Math.min(now, s + len);
        if (s >= now - 120 || sessions.some(([u, a, b]) => u === p.uuid && s <= b + 300 && e >= a - 300)) continue;
        sessions.push([p.uuid, s, e]);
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
          for (let m = a; m <= (last ? z : z - POLL); m += POLL) {
            const row = perMinute.get(m) || new Map();
            row.set(b, (row.get(b) || 0) + 1);
            perMinute.set(m, row);
          }
          // things said and deaths while there
          for (let m = a + 120; m < z; m += 60) {
            if (rand() < (b === 'lobby' ? 0.12 : 0.04)) say(m, 'chat', p, pick(LINES[b]), b);
            if (DEATHS[b] && rand() < 0.006) {
              const [text, cause, mob] = pick(DEATHS[b]);
              const killer = text.includes('{k}') ? pick(PLAYERS.filter((x) => x !== p)) : null;
              const line = say(m, 'death', p, text.replace('{v}', p.name).replace('{k}', killer?.name ?? 'Zombie'), b);
              deaths.push([line.id, chat.at(-1)[2], p.name, p.uuid, killer?.name ?? null, killer?.uuid ?? null, killer ? null : mob, cause, null, b]);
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
  const players = PLAYERS.filter((p) => first.has(p.uuid)).map((p) => [p.uuid, p.name, first.get(p.uuid)]);
  const snapshots = [], backendRows = [], hourly = new Map();
  for (let t = start; t <= now; t += POLL) {
    const row = perMinute.get(t) || new Map();
    let n = 0;
    for (const [b] of BACKENDS) { const c = row.get(b) || 0; n += c; backendRows.push([t, b, c]); }
    snapshots.push([t, 1, n, 100, n, 0]);
    const h = Math.floor(t / 3600) * 3600;
    const a = hourly.get(h) || [h, 0, 0, 0, 0, 0, 0];
    a[1]++; a[2]++; a[3] += n; a[4] = Math.max(a[4], n); a[6] = Math.max(a[6], n);
    hourly.set(h, a);
  }
  console.log(`history: ${DAYS} days, ${players.length} players, ${sessions.length} sessions`);
  await importRows('players', ['uuid', 'name', 'first_seen'], players);
  await importRows('sessions', ['uuid', 'start_ts', 'end_ts'], sessions);
  await importRows('stints', ['uuid', 'backend', 'start_ts', 'end_ts'], stints);
  await importRows('snapshots', ['ts', 'up', 'online', 'max', 'listed', 'afk'], snapshots);
  await importRows('hourly', ['hour_ts', 'samples', 'up_samples', 'online_sum', 'peak', 'afk_sum', 'active_peak'], [...hourly.values()]);
  await importRows('snapshot_backends', ['ts', 'backend', 'online'], backendRows);
  await importRows('chat', ['id', 'event_id', 'ts_ms', 'kind', 'uuid', 'name', 'text', 'backend', 'hidden'], chat);
  await importRows('deaths', ['id', 'ts_ms', 'victim', 'victim_uuid', 'killer', 'killer_uuid', 'mob', 'cause', 'weapon', 'backend'], deaths);
  await importRows('backends', ['id', 'name', 'first_seen', 'last_seen', 'keyed', 'hidden'], BACKENDS.map(([id, name], i) => [id, name, start + i, now, 'shared', 0]));
}

// ---------- 3. the four servers, live ----------
// A failed upload (the network drops, a request times out) is logged and skipped, as the mod does: the next one
// 20 seconds later sends the whole online list again, so nothing is lost for long, and the run carries on.
const send = async (path, body, backend) => {
  let res;
  try {
    res = await fetch(`${URL_BASE}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'User-Agent': 'mcstats-chat/2.18.0 (fake network)', 'X-MCS-Backend': backend },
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
  const on = new Map(); // uuid -> { p, backend, since }
  if (LIVEVIEW) {
    const access = Object.fromEntries([OWNER, ...ADMINS].filter(Boolean).map((e) => [e.toLowerCase(), 'control']));
    lv = await startLiveview({ urlBase: URL_BASE, key: KEY, agent: AGENT, backends: BACKENDS.map(([b]) => b), access, keys: LV_KEYS });
  }
  for (const [b] of BACKENDS) link(b, on, end);
  let n = 0;
  // who's on each server, for Liveview, straight away rather than at the next list
  const sync = () => { for (const [b] of BACKENDS) lv?.players(b, [...on.values()].filter((x) => x.backend === b).map(({ p }) => p)); };
  const event = (kind, p, text, backend) => {
    sync();
    lv?.event(backend, kind, p, text);
    return send('/api/ingest/chat', { events: [{ id: `live-${SLUG}-${Date.now()}-${n++}`, ts: Date.now(), kind, uuid: p.uuid, name: p.name, text }] }, backend);
  };
  // some players are on when it starts
  for (const p of PLAYERS) if (rand() < 0.4) on.set(p.uuid, { p, backend: rand() < 0.2 ? 'lobby' : p.fav });
  console.log(`live for ${LIVE_MIN} minutes: ${on.size} on to start with`);
  sync();
  let tick = 0;
  while (Date.now() < end) {
    // every 20 seconds, each server's list
    for (const [b] of BACKENDS) {
      const players = [...on.values()].filter((x) => x.backend === b).map(({ p }) => ({ uuid: p.uuid, name: p.name }));
      await send('/api/ingest/online', { players, max: 100, afk_after: 300 }, b);
    }
    if (tick % 3 === 0) {
      // about once a minute, something happens
      const r = rand();
      const here = [...on.values()];
      if (r < 0.25 && on.size < PLAYERS.length) {
        const p = pick(PLAYERS.filter((x) => !on.has(x.uuid)));
        on.set(p.uuid, { p, backend: 'lobby' });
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
      } else if (r < 0.92 && here.length) {
        const x = pick(here);
        await event('chat', x.p, pick(LINES[x.backend]), x.backend);
      } else if (here.length) {
        const x = pick(here.filter((y) => DEATHS[y.backend]).concat(here).slice(0, 1));
        const [text] = pick(DEATHS[x.backend] || DEATHS.survival);
        await event('death', x.p, text.replace('{v}', x.p.name).replace('{k}', pick(PLAYERS).name), x.backend);
      }
    }
    tick++;
    await new Promise((r) => setTimeout(r, 20_000));
  }
  console.log('live: done');
  process.exit(0); // (the links' sockets would keep it running)
}

if (!KEY) await makeServer();
if (!flag('live-only') && !opt('key')) await history();
// A long run shouldn't end on one stray error: it's logged, and the servers keep going.
process.on('unhandledRejection', (e) => console.log(`  (carried on after: ${e?.cause?.code ?? e?.message ?? e})`));
if (LIVE_MIN > 0) await live();
