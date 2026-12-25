// Fills a test server with months of made-up players who come and go, for trying Admin → Analytics (src/admin/serveranalytics.js,
// src/admin/engagement.js) where it has something to say: new players every day, who come back more often when somebody
// was on or they said something in chat; regulars with habits of their own, some of whom drift off; breaks; and three
// join addresses that bring different kinds of players. (scripts/dev/fake-network.mjs makes a network with sixteen players.)
//
//   OPS_TOKEN=… node scripts/dev/fake-analytics.mjs --owner you@example.org [--url http://localhost:8787]
//     [--slug test-analytics] [--password testingroom] [--days 220] [--daily 3]
//
// --daily is how many new players a day it ends up with. It makes the server through the operator's routes
// (src/site/ops.js) and puts its history in; run again, it replaces the same rows (their ids and names are the same).
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const opt = (name, fallback = null) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const URL_BASE = opt('url', 'http://localhost:8787').replace(/\/$/, '');
const SLUG = opt('slug', 'test-analytics');
const DAYS = Number(opt('days', 220));
const DAILY = Number(opt('daily', 3));
const OWNER = opt('owner');
const TOKEN = process.env.OPS_TOKEN || '';
if (!TOKEN || !OWNER) { console.error('OPS_TOKEN and --owner are needed'); process.exit(1); }

const DAY = 86400;
let seed = 4321;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (list) => list[Math.floor(rand() * list.length)];
const minute = (t) => Math.floor(t / 60) * 60;
const now = minute(Date.now() / 1000) - 60;
const start = now - DAYS * DAY;

async function ops(path, body) {
  const res = await fetch(`${URL_BASE}/api/ops${path}`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.error) throw new Error(`${path}: ${res.status} ${JSON.stringify(out)}`);
}
async function importRows(table, columns, rows) {
  for (let i = 0; i < rows.length; i += 4000) await ops(`/servers/${SLUG}/import`, { table, columns, rows: rows.slice(i, i + 4000) });
  console.log(`  ${table}: ${rows.length}`);
}

const A = ['Mossy', 'Copper', 'Ender', 'Frost', 'Torch', 'Birch', 'Lapis', 'Nether', 'Pixel', 'Quartz', 'Rusty', 'Sunny', 'Tiny', 'Velvet', 'Wild', 'Amber', 'Cobble', 'Dusky', 'Glow', 'Honey'];
const B = ['Fox', 'Miner', 'Llama', 'Bea', 'Axolotl', 'Smith', 'Baker', 'Otter', 'Raven', 'Squid', 'Panda', 'Wolf', 'Archer', 'Farmer', 'Golem', 'Parrot'];
const HOSTS = [['play.example.net', 0.55, 1], ['yt.example.net', 0.3, 0.45], ['vote.example.net', 0.15, 0.8]]; // address, share, how well its players stay
const hostOf = () => { let r = rand(); for (const h of HOSTS) if ((r -= h[1]) < 0) return h; return HOSTS[0]; };

const players = [], sessions = [], chat = [], deaths = [];
let id = 1;
// a time to play on a day: evenings mostly, weekends all afternoon (UTC, near enough New York's for made-up data)
const timeOn = (day, fav) => {
  const weekend = [0, 6].includes(new Date(day * 1000).getUTCDay());
  return minute(day + (((fav + (rand() - 0.5) * (weekend ? 9 : 5)) + 29) % 24) * 3600);
};
const onAt = (t) => sessions.some((s) => s[2] <= t && s[3] > t);
function play(p, s, mins) {
  const e = Math.min(now, s + Math.max(1, Math.round(mins)) * 60);
  if (s < start || s >= now - 60 || sessions.some((x) => x[1] === p.uuid && x[2] <= e + 120 && x[3] >= s - 120)) return null;
  sessions.push([sessions.length + 1, p.uuid, s, e, p.host]);
  let talked = false;
  for (let t = s + 120; t < e; t += 300) {
    if (rand() < p.chatty) { talked = true; chat.push([id, `fakean-${id}`, t * 1000, 'chat', p.uuid, p.name, pick(['hi', 'gg', 'anyone on?', 'nice base', 'brb', 'who has mending?']), 0]); id++; }
    if (rand() < 0.02) { chat.push([id, `fakean-${id}`, t * 1000, 'death', p.uuid, p.name, `${p.name} fell from a high place`, 0]); deaths.push([id, t * 1000, p.name, p.uuid, 'fall']); id++; }
  }
  return { talked, mins: (e - s) / 60 };
}
for (let d = 0; d <= DAYS; d++) {
  const day = start - (start % DAY) + d * DAY;
  // those who are still around play first, so new players find them on
  for (const p of players) {
    if (d <= p.day || d > p.until || (d > p.rest[0] && d < p.rest[1])) continue;
    if (rand() < p.often) play(p, timeOn(day, p.fav), p.mins * (0.4 + rand() * 1.2));
  }
  const arrive = d === 0 ? 14 : Math.floor(rand() * 2 * DAILY * (0.4 + (0.6 * d) / DAYS) + 0.5);
  for (let i = 0; i < arrive; i++) {
    const n = players.length;
    const name = `${A[n % A.length]}${B[Math.floor(n / A.length) % B.length]}${n >= A.length * B.length ? n : ''}`;
    const h = createHash('sha256').update(`${SLUG}:${name}`).digest('hex');
    const host = hostOf();
    const p = {
      uuid: `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`, name, host: host[0], day: d, until: d, rest: [0, 0],
      fav: 17 + rand() * 6, mins: 25 + rand() * 110, often: 0.1 + rand() * rand() * 0.8, chatty: rand() < 0.5 ? 0.02 : 0.2,
    };
    const s = timeOn(day, p.fav);
    const company = onAt(s);
    const first = play(p, s, d === 0 ? 90 : rand() < 0.4 ? 2 + rand() * 8 : 10 + rand() * 80);
    if (!first) continue;
    p.first = s;
    players.push(p);
    const stays = d === 0 ? 0.9 : (0.12 + (company ? 0.18 : 0) + (first.talked ? 0.2 : 0) + (first.mins > 30 ? 0.12 : 0)) * host[2];
    if (rand() < stays) p.until = d + Math.round(3 + -Math.log(1 - rand()) * (rand() < 0.35 ? 160 : 18));
    else if (rand() < 0.15) p.until = d + 2;
    if (p.until - d > 60 && rand() < 0.5) { const from = d + 20 + Math.floor(rand() * 30); p.rest = [from, from + 22 + Math.floor(rand() * 30)]; }
  }
}
await ops('/servers', { slug: SLUG, name: 'Test analytics', owner: OWNER, password: opt('password', 'testingroom'), settings: { TZ_NAME: 'America/New_York' } });
console.log(`${URL_BASE}/${SLUG}: ${players.length} players, ${sessions.length} sessions over ${DAYS} days`);
const snapshots = [];
sessions.sort((a, b) => a[2] - b[2]);
for (let t = start; t <= now; t += 600) snapshots.push([t, 1, sessions.reduce((n, s) => n + (s[2] <= t && s[3] > t), 0), 100, 1]);
await importRows('players', ['uuid', 'name', 'first_seen'], players.map((p) => [p.uuid, p.name, p.first]));
await importRows('sessions', ['id', 'uuid', 'start_ts', 'end_ts', 'host'], sessions);
await importRows('chat', ['id', 'event_id', 'ts_ms', 'kind', 'uuid', 'name', 'text', 'hidden'], chat);
await importRows('deaths', ['id', 'ts_ms', 'victim', 'victim_uuid', 'cause'], deaths);
await importRows('snapshots', ['ts', 'up', 'online', 'max', 'listed'], snapshots);
