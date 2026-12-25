// Benchmarks the mod: a real Paper server on this computer, with and without mcstats, at several numbers of players.
// docs/BENCHMARKS.md has the results and says how to read them.
//
//   JAVA_HOME=<a JDK 25> node scripts/dev/bench-mod.mjs --dir <an empty folder outside the repo> [--reps 3]
//     [--jar public/downloads/mcstats-paper-<version>+mc26.2.jar] [--players 5,20,50,100] [--seconds 60] [--settle 20]
//     [--watch 100,20] [--out results.json]
//
// Running it makes a Minecraft server, so it accepts Minecraft's EULA (https://aka.ms/MinecraftEULA) in that folder.
//
// 1. Downloads Paper (the version and build below) and, with 100 bots on, makes a world and saves it with everyone in place.
//    Every run starts from a copy of that world, so each one has the same terrain, players and gear.
// 2. Runs it with and without the mod in turn (on, off, off, on, on, off), so that a computer that gets slower or busier
//    meanwhile does it to both.
// 3. In each run, measures at each number of players: the tick time Paper reports, CPU time (the process's, and each
//    thread's), Java Flight Recorder samples of the game's thread (how much of it is in the mod's code), and memory in
//    use straight after a full garbage collection. Runs with the mod then do --watch: the same with an admin watching Liveview.
//
// The bots are real connections speaking the game's protocol. They walk in circles, look around, change what they hold and
// chat. They don't explore, build or fight. The mod's uploads go to a stand-in for mcstats.live in this script, which
// answers as the site does and counts the bytes. Nothing is sent to mcstats.live.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const list = (s) => s.split(',').filter(Boolean).map(Number);

const MC = '26.2', PROTOCOL = 776, PAPER_BUILD = 135;
const PAPER_SHA = 'ef3dbc68b013deafdbbee3bebf1ba351671ebcda94a8f136809b7532d5ba2fe1';
const DIR = path.resolve(opt('dir', ''));
const JAR = path.resolve(opt('jar', path.join(ROOT, `public/downloads/mcstats-paper-2.29.0+mc${MC}.jar`)));
const COUNTS = list(opt('players', '5,20,50,100'));
const WATCH = list(opt('watch', '100,20'));
const REPS = Number(opt('reps', 3));
const SECONDS = Number(opt('seconds', 60));
const SETTLE = Number(opt('settle', 20));
const HEAP = opt('heap', '2G');
const OUT = path.resolve(opt('out', path.join(DIR || '.', 'results.json')));
const PORT = 25599, SITE_PORT = 25598, MAX = 100;
if (!opt('dir') || DIR.startsWith(ROOT + path.sep)) { console.error('Say where to work with --dir: an empty folder outside the repository.'); process.exit(1); }
if (!process.env.JAVA_HOME) { console.error('Set JAVA_HOME to a JDK 25.'); process.exit(1); }
const bin = (name) => path.join(process.env.JAVA_HOME, 'bin', name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);

/* ---------- the stand-in for mcstats.live ---------- */

const up = {}; // what the mod sent, by where: { bytes, requests }. Bytes are the whole request, headers too
const down = { bytes: 0 };
const count = (kind, bytes, requests = 1) => { const u = (up[kind] ??= { bytes: 0, requests: 0 }); u.bytes += bytes; u.requests += requests; };
// (over plain http the mod's HTTP client asks to go up to HTTP/2 with each upload: only a WebSocket's upgrade is taken)
const site = http.createServer({ shouldUpgradeCallback: (req) => req.headers.upgrade?.toLowerCase() === 'websocket' }, (req, res) => {
  const kind = req.url.replace('/api/ingest/', '');
  req.on('data', () => {});
  req.on('end', () => {
    const s = req.socket;
    count(kind, s.bytesRead - (s.seen ?? 0));
    s.seen = s.bytesRead;
    const body = JSON.stringify(kind === 'gear' ? { ok: true, need: [] } : kind === 'online' ? { ok: true, link: true } : { ok: true });
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-MCS-Page': `http://127.0.0.1:${SITE_PORT}/bench/` });
    res.end(body);
    down.bytes += body.length + 200;
  });
});
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
let link = null, relay = null;
site.on('upgrade', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, (ws) => {
    const kind = req.url.replace('/api/ingest/', '');
    let seen = 0;
    ws.on('message', (data) => {
      count(kind, socket.bytesRead - seen);
      seen = socket.bytesRead;
      if (kind === 'link' && data.toString() === 'ping') ws.send('pong');
    });
    ws.on('error', () => {});
    if (kind === 'link') {
      link = ws;
      ws.send(JSON.stringify({ type: 'hello', page: `http://127.0.0.1:${SITE_PORT}/bench/`, commands_off: [] }));
      // a Basic server's Moderation settings, as they come (src/moderation/plan.js): the last 5 seconds are kept for rewinds
      ws.send(JSON.stringify({ type: 'moderation', v: 1, on: true, before: 5, after: 5, max: 10, record_max: 0, bytes: 12 * 1024 * 1024, at_once: 2,
        flag: { who: 'all', cooldown: 3600 }, tell: true, off: [], patterns: [], staff: [] }));
    } else if (kind === 'liveview') relay = ws;
  });
});

/* ---------- bots ---------- */

const varint = (n) => { const b = []; n >>>= 0; do { let x = n & 127; n >>>= 7; if (n) x |= 128; b.push(x); } while (n); return Buffer.from(b); };
const str = (s) => { const b = Buffer.from(s); return Buffer.concat([varint(b.length), b]); };
const readVarint = (b, at) => { let v = 0, s = 0, x; do { if (at >= b.length) return null; x = b[at++]; v |= (x & 127) << s; s += 7; } while (x & 128); return [v, at]; };
const doubles = (...n) => { const b = Buffer.alloc(8 * n.length); n.forEach((v, i) => b.writeDoubleBE(v, i * 8)); return b; };
const floats = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((v, i) => b.writeFloatBE(v, i * 4)); return b; };
const LINES = ['anyone want to trade some iron?', 'gg', 'where is the village again', 'brb', 'I found diamonds at the big cave', 'lol', 'who took my boat'];
let received = 0; // bytes the game sent to all the bots

class Bot {
  constructor(i) {
    this.i = i; this.name = `Bench_${String(i).padStart(3, '0')}`; this.state = 'login'; this.compressed = false;
    this.parts = []; this.have = 0; this.need = 0; this.tick = i * 7; this.at = null;
    this.ready = new Promise((ok, no) => { this.ok = ok; this.no = no; });
    this.ready.catch(() => {});
    const s = this.socket = net.connect(PORT, '127.0.0.1');
    s.setNoDelay(true);
    s.on('connect', () => {
      this.send(0, varint(PROTOCOL), str('127.0.0.1'), Buffer.from([PORT >> 8, PORT & 255]), varint(2));
      const id = createHash('md5').update(`OfflinePlayer:${this.name}`).digest();
      id[6] = (id[6] & 15) | 48; id[8] = (id[8] & 63) | 128;
      this.send(0, str(this.name), id);
    });
    s.on('data', (d) => this.data(d));
    s.on('error', (e) => this.no(e));
    s.on('close', () => { clearInterval(this.timer); if (!this.leaving) { this.no(new Error('closed')); if (this.at) say(`${this.name} was disconnected`); } this.gone = true; });
  }
  frame(id, ...body) {
    const data = Buffer.concat([varint(id), ...body]);
    // everything a bot sends is under the server's compression threshold, so it goes as it is
    return this.compressed ? Buffer.concat([varint(data.length + 1), Buffer.from([0]), data]) : Buffer.concat([varint(data.length), data]);
  }
  send(id, ...body) { if (!this.socket.destroyed) this.socket.write(this.frame(id, ...body)); }
  data(d) {
    received += d.length;
    this.parts.push(d); this.have += d.length;
    if (this.have < this.need) return;
    const b = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
    let at = 0;
    this.need = 0;
    for (;;) {
      const l = readVarint(b, at);
      if (!l) break;
      if (l[1] + l[0] > b.length) { this.need = l[1] + l[0] - at; break; }
      this.packet(b.subarray(l[1], l[1] + l[0]));
      at = l[1] + l[0];
    }
    this.parts = at < b.length ? [b.subarray(at)] : [];
    this.have = b.length - at;
  }
  packet(p) {
    let at = 0;
    if (this.compressed) {
      const [size, next] = readVarint(p, 0);
      // a compressed one is big (chunks, registries): nothing a bot has to answer
      if (size) return;
      at = next;
    }
    const [id, next] = readVarint(p, at);
    const body = p.subarray(next);
    if (this.state === 'login') {
      if (id === 3) this.compressed = true;
      else if (id === 2) {
        this.send(3);
        this.state = 'config';
        this.send(0, str('en_us'), Buffer.from([8]), varint(0), Buffer.from([1, 127]), varint(1), Buffer.from([0, 1]), varint(0)); // client_information
      } else if (id === 0) this.no(new Error(`refused: ${body.toString()}`));
    } else if (this.state === 'config') {
      if (id === 14) this.send(7, varint(0)); // known packs: none
      else if (id === 4) this.send(4, body);
      else if (id === 5) this.send(5, body);
      else if (id === 2) this.no(new Error(`disconnected: ${body.toString()}`));
      else if (id === 3) { this.send(3); this.state = 'play'; }
    } else if (id === 44) this.send(28, body); // keep_alive
    else if (id === 61) this.send(45, body); // ping
    else if (id === 11) this.send(11, floats(20)); // a batch of chunks: 20 a tick
    else if (id === 32) say(`${this.name} kicked: ${body.toString().replace(/[^ -~]+/g, ' ')}`);
    else if (id === 104 && body.readFloatBE(0) <= 0) this.send(12, varint(0)); // died: respawn
    else if (id === 72) { // where the server says it is
      const [tp, o] = readVarint(body, 0);
      this.at = [body.readDoubleBE(o), body.readDoubleBE(o + 8), body.readDoubleBE(o + 16)];
      this.send(0, varint(tp));
      // walks on from here: at once if it was moved far, after two seconds if it only bumped into something
      const first = !this.home;
      const near = !first && Math.hypot(this.at[0] - this.home[0], this.at[2] - this.home[2]) < 8;
      this.home = [...this.at]; this.from = this.tick + (near ? 40 : 0); this.turn = (this.turn ?? this.i) + 2;
      if (first) {
        this.send(44); // player_loaded
        this.timer = setInterval(() => this.walk(), 50);
        this.ok();
      }
    }
  }
  // One client tick. Two in three bots walk around a circle a few blocks wide; the others stand and look around.
  walk() {
    const t = ++this.tick, a = t / 30 + this.i;
    const out = [];
    if (this.i % 3 && t >= this.from) {
      const w = (t - this.from) / 30 + this.turn;
      this.at = [this.home[0] + 2 * Math.sin(w) - 2 * Math.sin(this.turn), this.at[1], this.home[2] + 2 * Math.cos(w) - 2 * Math.cos(this.turn)];
    }
    if (this.i % 3 || t % 4 === 0) out.push(this.frame(31, doubles(...this.at), floats((a * 57) % 360, 20 * Math.sin(a / 3)), Buffer.from([1])));
    if (t % 160 === 0) out.push(this.frame(53, Buffer.from([0, (t / 160) % 3]))); // another hotbar slot
    if (t % 40 === 0) out.push(this.frame(63, varint(0))); // swing
    // each says something every two minutes
    if (t % 2400 === 0) {
      const b = Buffer.alloc(16); b.writeBigInt64BE(BigInt(Date.now()));
      out.push(this.frame(9, str(LINES[(t / 2400 + this.i) % LINES.length]), b, Buffer.from([0]), varint(0), Buffer.from([0, 0, 0, 0])));
    }
    out.push(this.frame(13)); // client_tick_end
    if (!this.socket.destroyed) this.socket.write(Buffer.concat(out));
  }
  leave() { this.leaving = true; clearInterval(this.timer); this.socket.destroy(); }
}
const bots = [];
async function players(n) {
  while (bots.length > n) bots.pop().leave();
  while (bots.length < n) {
    const b = new Bot(bots.length);
    bots.push(b);
    await Promise.race([b.ready, sleep(30_000).then(() => { throw new Error(`${b.name} couldn't join in 30 seconds`); })]);
    await sleep(100);
  }
}

/* ---------- the Minecraft server ---------- */

const SERVER = path.join(DIR, 'server'), WORLD = path.join(DIR, 'pristine');
const PROPS = { 'server-port': PORT, 'server-ip': '127.0.0.1', 'online-mode': false, 'max-players': MAX + 5, 'view-distance': 8, 'simulation-distance': 6,
  'level-seed': 'mcstats', 'allow-flight': true, 'spawn-protection': 0, 'enforce-secure-profile': false, 'pause-when-empty-seconds': 0, difficulty: 'easy',
  'sync-chunk-writes': false, motd: 'bench' };
class Server {
  async start() {
    this.log = [];
    const file = createWriteStream(path.join(DIR, 'server.log'));
    this.p = spawn(bin('java'), [`-Xms${HEAP}`, `-Xmx${HEAP}`, '-XX:+UseG1GC', '-XX:FlightRecorderOptions=stackdepth=128', '-jar', 'paper.jar', '--nogui'], { cwd: SERVER });
    const lines = (d) => { file.write(d); this.log.push(...d.toString().replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter(Boolean)); };
    this.p.stdout.on('data', lines); this.p.stderr.on('data', lines);
    this.p.on('exit', (c) => { this.exited = true; if (!this.stopping) { say(`the server stopped (${c}); see server.log`); process.exit(1); } });
    await this.wait(/Done \(/, 240_000);
  }
  async wait(re, ms, from = 0) {
    const until = Date.now() + ms;
    for (;;) {
      const l = this.log.slice(from).find((x) => re.test(x));
      if (l) return l;
      if (Date.now() > until) throw new Error(`the server never said ${re}`);
      await sleep(100);
    }
  }
  say(cmd) { const at = this.log.length; this.p.stdin.write(`${cmd}\n`); return at; }
  async jcmd(...a) { return (await run(bin('jcmd'), [String(this.p.pid), ...a], { maxBuffer: 1e8 })).stdout; }
  async stop() { this.stopping = true; this.say('stop'); for (let i = 0; i < 600 && !this.exited; i++) await sleep(100); if (!this.exited) this.p.kill('SIGKILL'); }

  async cpu() {
    const t = (await run('ps', ['-o', 'cputime=', '-p', String(this.p.pid)])).stdout.trim().split(':').map(Number);
    const process = t.reduce((a, b) => a * 60 + b, 0) * 1000;
    const threads = {};
    for (const m of (await this.jcmd('Thread.print')).matchAll(/^"(.*?)" #.*? cpu=([\d.]+)ms/gm)) {
      const kind = m[1] === 'Server thread' ? 'server' : m[1].startsWith('mcstats') ? 'mod' : m[1].startsWith('HttpClient') ? 'http' : null;
      if (kind) threads[kind] = (threads[kind] || 0) + Number(m[2]);
    }
    return { process, server: threads.server || 0, mod: threads.mod || 0, http: threads.http || 0 };
  }
  async memory() {
    for (let i = 0; i < 2; i++) { await this.jcmd('GC.run'); await sleep(1000); }
    const info = await this.jcmd('GC.heap_info'), meta = await this.jcmd('VM.metaspace', 'basic', 'scale=K');
    return { heap: Number(/garbage-first heap.*?used (\d+)K/s.exec(info)[1]) / 1024, metaspace: Number(/Both:\s+([\d.]+) KB used/.exec(meta)?.[1] || 0) / 1024 };
  }
}

async function measure(server, label) {
  await sleep(SETTLE * 1000);
  const jfr = path.join(DIR, 'window.jfr');
  rmSync(jfr, { force: true });
  await server.jcmd('JFR.start', 'name=bench', `settings=${path.join(DIR, 'bench.jfc')}`);
  const c0 = await server.cpu(), t0 = Date.now(), up0 = structuredClone(up), down0 = down.bytes, r0 = received;
  await sleep(SECONDS * 1000);
  const at = server.say('mspt');
  const c1 = await server.cpu(), t1 = Date.now(), up1 = structuredClone(up), down1 = down.bytes, r1 = received;
  await server.jcmd('JFR.stop', 'name=bench', `filename=${jfr}`);
  const s = (t1 - t0) / 1000;
  // "avg/min/max, avg/min/max, avg/min/max" over the last 5 seconds, 10 seconds and minute
  const line = await server.wait(/[\d.]+\/[\d.]+\/[\d.]+,.*[\d.]+\/[\d.]+\/[\d.]+/, 10_000, at);
  const ticks = [...line.matchAll(/([\d.]+)\/([\d.]+)\/([\d.]+)/g)].at(-1).slice(1).map(Number);
  const f = JSON.parse((await run(bin('java'), ['-Xmx512m', path.join(HERE, 'BenchJfr.java'), jfr])).stdout);
  const mem = await server.memory();
  const net = {};
  for (const k of Object.keys(up1)) { const b = up1[k].bytes - (up0[k]?.bytes || 0), n = up1[k].requests - (up0[k]?.requests || 0); if (n) net[k] = { bytes_s: b / s, requests_min: (n / s) * 60 }; }
  const perTick = (c1.server - c0.server) / (s * 20);
  const out = {
    label, players: bots.filter((b) => !b.gone).length, seconds: s, mspt: ticks[0], mspt_max: ticks[2],
    cpu_cores: (c1.process - c0.process) / 1000 / s, // of the whole server; 1 is one core kept busy
    server_thread_ms_tick: perTick, // CPU time the game's thread spent per tick
    mod_ms_tick: f.samples ? (perTick * f.samplesMod) / f.samples : 0, samples: f.samples, samples_mod: f.samplesMod,
    mod_threads_cores: (c1.mod - c0.mod) / 1000 / s, http_threads_cores: Math.max(0, c1.http - c0.http) / 1000 / s,
    ...mem,
    game_out_bytes_s: (r1 - r0) / s, mod_out_bytes_s: Object.values(net).reduce((a, x) => a + x.bytes_s, 0), mod_in_bytes_s: (down1 - down0) / s, net,
    load: os.loadavg()[0],
  };
  say(`${label}: ${out.players} players, ${out.mspt} ms a tick, thread ${perTick.toFixed(2)} ms, mod ${out.mod_ms_tick.toFixed(3)} ms (${f.samplesMod}/${f.samples}), ${out.cpu_cores.toFixed(2)} cores, heap ${mem.heap.toFixed(0)} MB, up ${out.mod_out_bytes_s.toFixed(0)} B/s, load ${out.load.toFixed(1)}`);
  return out;
}

function prepare(withMod) {
  for (const w of ['world', 'plugins']) rmSync(path.join(SERVER, w), { recursive: true, force: true });
  if (existsSync(WORLD)) cpSync(WORLD, path.join(SERVER, 'world'), { recursive: true });
  mkdirSync(path.join(SERVER, 'plugins/mcstats'), { recursive: true });
  // everything but where to send and updating itself is as the mod's own config file has it
  if (withMod) {
    cpSync(JAR, path.join(SERVER, 'plugins', path.basename(JAR)));
    if (existsSync(path.join(DIR, 'mod-cache'))) cpSync(path.join(DIR, 'mod-cache'), path.join(SERVER, 'plugins/mcstats'), { recursive: true });
    writeFileSync(path.join(SERVER, 'plugins/mcstats/mcstats-chat.properties'), `url=http://127.0.0.1:${SITE_PORT}/api/ingest/chat\ntoken=mcs_bench_local\nauto_update=false\nafk_detection=true\nafk_after_minutes=5\n`);
  }
}

async function setup() {
  mkdirSync(SERVER, { recursive: true });
  const jar = path.join(SERVER, 'paper.jar');
  if (!existsSync(jar)) {
    say(`downloading Paper ${MC} build ${PAPER_BUILD}`);
    const r = await fetch(`https://fill-data.papermc.io/v1/objects/${PAPER_SHA}/paper-${MC}-${PAPER_BUILD}.jar`, { headers: { 'User-Agent': 'bench-mod' } });
    writeFileSync(jar, Buffer.from(await r.arrayBuffer()));
  }
  if (createHash('sha256').update(readFileSync(jar)).digest('hex') !== PAPER_SHA) throw new Error('paper.jar is not the file it should be');
  writeFileSync(path.join(SERVER, 'eula.txt'), 'eula=true\n');
  writeFileSync(path.join(SERVER, 'server.properties'), Object.entries(PROPS).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  writeFileSync(path.join(DIR, 'bench.jfc'), `<?xml version="1.0" encoding="UTF-8"?>
<configuration version="2.0"><event name="jdk.ExecutionSample"><setting name="enabled">true</setting><setting name="period">2 ms</setting></event></configuration>\n`);
  if (existsSync(WORLD)) return;
  say('making the world, with everyone in place');
  prepare(false);
  const s = new Server();
  await s.start();
  await players(MAX);
  s.say(`spreadplayers 0 0 30 ${opt('spread', '300')} false @a`);
  for (const [slot, item] of [['armor.head', 'diamond_helmet'], ['armor.chest', 'diamond_chestplate[enchantments={"minecraft:protection":4}]'], ['armor.legs', 'iron_leggings'], ['armor.feet', 'iron_boots'],
    ['hotbar.0', 'diamond_sword[enchantments={"minecraft:sharpness":5}]'], ['hotbar.1', 'iron_pickaxe'], ['hotbar.2', 'bow'], ['inventory.5', 'cobblestone 64'], ['inventory.6', 'bread 20']]) s.say(`item replace entity @a ${slot} with ${item}`);
  for (const e of ['resistance', 'water_breathing', 'saturation']) s.say(`effect give @a ${e} infinite 5 true`); // nobody dies
  s.say('time set day'); s.say('weather clear 1000000');
  await sleep(100_000); // the chunks around everyone are made
  s.say('save-all flush');
  await s.wait(/Saved the game/, 120_000);
  await players(0);
  await sleep(3000);
  await s.stop();
  cpSync(path.join(SERVER, 'world'), WORLD, { recursive: true });
  // what the mod downloads and packs once, the first time it runs (the game's own textures): not part of its everyday cost
  say('letting the mod make its texture cache');
  prepare(true);
  const m = new Server();
  await m.start();
  await players(1);
  await sleep(90_000);
  await players(0);
  await m.stop();
  for (const f of ['mcstats-chat.properties', 'mcstats-chat-pending.json']) rmSync(path.join(SERVER, 'plugins/mcstats', f), { force: true });
  cpSync(path.join(SERVER, 'plugins/mcstats'), path.join(DIR, 'mod-cache'), { recursive: true });
}

async function watch() {
  link.send(JSON.stringify({ type: 'liveview_open' }));
  for (let i = 0; i < 200 && relay?.readyState !== 1; i++) await sleep(100);
  if (relay?.readyState !== 1) throw new Error('the mod never opened its Liveview connection');
  relay.send('o{"v":1,"who":"bench","control":false}');
  let t = 0;
  const look = () => {
    const [x, y, z] = bots[0].at;
    relay.send(`m1 ${JSON.stringify({ type: 'camera', dimension: 'minecraft:overworld', x: x + 10 * Math.sin(t / 20), y: y + 12, z: z + 10 * Math.cos(t++ / 20) })}`);
  };
  look();
  const timer = setInterval(look, 500);
  return () => { clearInterval(timer); relay.send('g1'); };
}

async function session(withMod) {
  prepare(withMod);
  link = relay = null;
  const s = new Server(), points = [];
  await s.start();
  if (withMod) for (let i = 0; i < 300 && !link; i++) await sleep(100);
  if (withMod && !link) throw new Error('the mod never connected');
  // the game's code is compiled as it runs: a busy minute first, so the first measurement isn't the slowest
  await players(50);
  await sleep(60_000);
  for (const n of COUNTS) { await players(n); points.push(await measure(s, withMod ? 'with' : 'without')); }
  if (withMod) for (const n of WATCH) {
    await players(n);
    const stop = await watch();
    points.push(await measure(s, 'watched'));
    stop();
    await sleep(3000);
  }
  await players(0);
  await s.stop();
  return { withMod, points, errors: s.log.filter((l) => /mcstats/i.test(l) && /WARN|ERROR/.test(l)) };
}

await new Promise((r) => site.listen(SITE_PORT, '127.0.0.1', r));
await setup();
const order = Array.from({ length: REPS }, (_, i) => (i % 2 ? [false, true] : [true, false])).flat();
const results = { mod: path.basename(JAR), paper: `${MC} build ${PAPER_BUILD}`, java: execFileSync(bin('java'), ['--version']).toString().split('\n')[0], heap: HEAP,
  cpu: os.cpus()[0].model, cores: os.cpus().length, ram_gb: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()}`, seconds: SECONDS, settle: SETTLE, date: new Date().toISOString().slice(0, 10), sessions: [] };
for (const withMod of order) {
  say(`run ${results.sessions.length + 1} of ${order.length}: ${withMod ? 'with' : 'without'} the mod`);
  results.sessions.push(await session(withMod));
  writeFileSync(OUT, JSON.stringify(results, null, 1) + '\n'); // after every run, so stopping early keeps what there is
}
say(`done: ${OUT}`);
process.exit(0);
