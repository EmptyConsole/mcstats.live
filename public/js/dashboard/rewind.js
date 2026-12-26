// A rewind: the 3D recording of the moment a player was flagged for cheating, played on Admin → Moderation.
// moderation.js (the page around it) calls mountRewind.
//
// The recording comes in parts (/api/moderation/part/<id>/<n>), each a zlib stream of records as the mod wrote them
// (mod/…/rewind/Recording.java): u8 kind, i32 ms from the flag (before it: negative), u32 length, payload.
//   0  a JSON message of Liveview's (mod/PROTOCOL.md): who's there and what they look like, mobs, who did what, chests …
//   1  a terrain section
//   2  where everyone was, tick by tick (PoseWriter.java)
//
// The world is drawn by the Liveview tab's own renderer, loaded a second time as a copy of its own (liveview.js?rewind)
// and told what to draw at each moment. Nothing is replayed to get somewhere: on loading, everyone and everything is made a
// track of its own, in order of time, so any moment can be looked up. That's what lets it be scrubbed, stepped a tick at a
// time and slowed down.
//
// Terrain is only sent when it changes, and the first of it comes in over the seconds after the flag. A section's first
// version therefore stands for all the time before it. Blocks broken in that time are drawn back in where they were until
// they break (ghosts).
//
// Under the world is what a moderator looks for, over time (LANES): how fast the player turned, clicked and moved, whom
// they hit from how far, and whether they were in the air, so the moment worth watching can be seen before it's watched.

import { groupName, groupTag } from '/js/dashboard/moderation.js';
import { evenTimes, lastAt as at, Path } from '/js/dashboard/motion.js';

const TICK = 50;
const EYES = { standing: 1.62, crouching: 1.27, swimming: 0.4, fall_flying: 0.4, spin_attack: 0.4, sleeping: 0.2 };
const POSES = ['standing', 'fall_flying', 'sleeping', 'swimming', 'spin_attack', 'crouching', 'long_jumping', 'dying', 'sitting'];
const SPEEDS = [0.1, 0.25, 0.5, 1, 2];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const utf8 = new TextDecoder();

async function unzip(buffer) {
  return new Uint8Array(await new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
}

/* ---------- the recording, made into tracks ---------- */

class Actor {
  constructor(key, id) {
    this.key = key;
    this.id = id;
    this.name = '';
    this.states = []; // { t, o }: everything about it but where it is, each time any of it changed
    this.spans = []; // [from, to]: when it was there
    this.path = []; // { t, x, y, z, yaw, pitch, head, bits, since }: where it was
    this.now = null; // the state as the messages have built it up so far
    this.open = false;
    this.p = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, head: 0, bits: 0 }; // the pose the numbers coming in add to
    this.stateAt = this.spanAt = this.pathAt = 0;
  }

  here(t) {
    if (this.open) return;
    this.open = true;
    this.spans.push([t, Infinity]);
  }

  gone(t) {
    if (!this.open) return;
    this.open = false;
    this.spans.at(-1)[1] = t;
  }

  // still: if it's known to have been looked at since the last of these and hadn't moved, [when that last was, how many times].
  // One that hasn't moved isn't written again, so it stood still until then.
  sample(t, s, still) {
    const last = this.path.at(-1);
    if (last && this.open && still && still[0] > last.t && still[0] < t) this.path.push({ ...last, t: still[0], held: still[1] });
    this.here(t);
    this.path.push({ t, ...s });
  }

  set(t, fields) {
    const next = { ...this.now, ...fields };
    const moved = new Set(['x', 'y', 'z', 'yaw', 'pitch', 'headYaw', 'uuid', 'id']);
    const same = this.now && Object.keys(fields).every((k) => moved.has(k));
    this.now = next;
    if (same) this.states.at(-1).o = next; else this.states.push({ t, o: next });
  }

  span(t) {
    let s = this.spans[this.spanAt];
    if (!s || t < s[0] || t > s[1]) { this.spanAt = this.spans.findIndex(([a, b]) => t >= a && t <= b); s = this.spans[this.spanAt]; }
    return !!s;
  }

  // Where it was at t, straight from one tick to the next, exactly as recorded: what's measured is measured from this.
  // (what's drawn is made even first: this.shown, a Path)
  where(t) {
    const list = this.path;
    if (!list.length) return null;
    const i = this.pathAt = Math.max(0, at(list, t, this.pathAt));
    const a = list[i], b = list[i + 1];
    if (!b || t <= a.t || b.t - a.t > 1000) return a;
    if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 8) return a; // a teleport
    const u = (t - a.t) / (b.t - a.t), mix = (k) => a[k] + (b[k] - a[k]) * u;
    const turn = (k) => a[k] + (((b[k] - a[k]) % 360 + 540) % 360 - 180) * u;
    return { x: mix('x'), y: mix('y'), z: mix('z'), yaw: turn('yaw'), pitch: mix('pitch'), head: turn('head'), bits: a.bits, since: a.since };
  }
}

// How long a mob may go unmentioned without having stood still: those further off are only looked at now and then.
const MOB_STILL = 450;

export class Recording {
  constructor() {
    this.ticks = []; // the time of each tick anyone's place was written in
    this.actors = new Map(); // 'p:<uuid>' or 'e:<entity id>' -> Actor
    this.numbered = [];
    this.sections = new Map(); // '<dimension>|cx,sy,cz' -> [{ t, frame }]
    this.changes = []; // { t, key }: sections changing after they first came
    this.containers = new Map(); // '<dimension>|x,y,z' -> [{ t, m }]
    this.inventories = new Map(); // uuid -> [{ t, slots }]
    this.status = [];
    this.particles = [];
    this.actions = [];
    this.opened = []; // { from, to, dimension, at: [x, y, z] }: chests someone had open
    this.atlas = null;
    this.moment = -Infinity;
    this.noTerrain = null;
  }

  actor(key, id) {
    let a = this.actors.get(key);
    if (!a) this.actors.set(key, a = new Actor(key, id));
    return a;
  }

  // One part's records. They come in the order they were written, which is nearly the order they happened in.
  read(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = [];
    for (let p = 0; p + 9 <= bytes.length;) {
      const kind = bytes[p], t = view.getInt32(p + 1), length = view.getUint32(p + 5);
      p += 9;
      if (p + length > bytes.length) break;
      out.push({ kind, t, data: bytes.subarray(p, p + length) });
      p += length;
    }
    return out;
  }

  build(records) {
    records.forEach((r, i) => { r.i = i; });
    records.sort((a, b) => a.t - b.t || a.i - b.i);
    this.begins = records[0]?.t ?? 0;
    for (const r of records) {
      if (r.kind === 1) this.section(r.t, r.data);
      else if (r.kind === 2) this.poses(r.t, r.data);
      else {
        let m = null;
        try { m = JSON.parse(utf8.decode(r.data)); } catch { /* not one of ours */ }
        if (m) this.message(r.t, m);
      }
    }
    this.finish();
  }

  section(t, frame) {
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const dimension = utf8.decode(frame.subarray(16, 16 + view.getUint16(14)));
    const key = `${dimension}|${view.getInt32(2)},${view.getInt32(10)},${view.getInt32(6)}`;
    const list = this.sections.get(key);
    if (list) { list.push({ t, frame }); this.changes.push({ t, key }); } else this.sections.set(key, [{ t: -Infinity, came: t, frame }]);
  }

  poses(t0, b) {
    let p = 0, t = t0;
    const u = () => { let v = 0, shift = 0, x; do { x = b[p++]; v |= (x & 127) << shift; shift += 7; } while (x & 128); return v >>> 0; };
    const z = () => { const v = u(); return (v >>> 1) ^ -(v & 1); };
    while (p < b.length) {
      t += u();
      if (!this.ticks.length || t > this.ticks.at(-1)) this.ticks.push(t);
      const tick = this.ticks.length - 1;
      for (let n = u(); n > 0; n--) {
        const a = this.numbered[u()], mask = b[p++], s = a.p;
        const ago = tick - (a.tick ?? tick), seen = a.tick;
        a.tick = tick;
        if (mask & 128) { a.gone(t); continue; }
        if (mask & 1) s.x = (s.x + z()) | 0;
        if (mask & 2) s.y = (s.y + z()) | 0;
        if (mask & 4) s.z = (s.z + z()) | 0;
        if (mask & 8) s.yaw = (s.yaw + z()) | 0;
        if (mask & 16) s.pitch = (s.pitch + z()) | 0;
        if (mask & 32) s.head = (s.head + z()) | 0;
        if (mask & 64) s.bits ^= u();
        const last = a.path.at(-1), using = (s.bits >> 10) & 1;
        // A player is looked at in every tick there was, a mob in one of four. Nothing at all was written in a tick in which nobody moved.
        const every = a.key[0] === 'p' ? 1 : 4, quiet = seen === undefined ? 0 : t - this.ticks[Math.max(seen, tick - 1)];
        const still = ago > every * 1.5 ? [this.ticks[tick - every], Math.round(ago / every) - 1] : quiet > TICK * 6 ? [t - TICK * every, 9] : null;
        a.sample(t, { x: s.x / 1000, y: s.y / 1000, z: s.z / 1000, yaw: s.yaw / 100, pitch: s.pitch / 100, head: s.head / 100, bits: s.bits,
          since: !using ? null : last?.since ?? t }, still);
      }
    }
  }

  message(t, m) {
    if (m.type === 'actors') {
      for (const [n, kind, id, name, width, height] of m.a) {
        const a = this.numbered[n] = this.actor(`${kind}:${id}`, id);
        if (kind === 'p') a.name = name;
        // (a mob that was gone by the flag has no more to it than this)
        else a.type ??= { id, type: name, width, height };
      }
    } else if (m.type === 'players') {
      for (const { uuid, x, y, z, yaw, pitch, ...rest } of m.players) { const a = this.actor(`p:${uuid}`, uuid); a.set(t, { uuid, ...rest }); a.name ||= rest.name; }
    } else if (m.type === 'player_deltas') {
      for (const { uuid, x, y, z, yaw, pitch, ...rest } of m.players) if (Object.keys(rest).length) this.actor(`p:${uuid}`, uuid).set(t, { uuid, ...rest });
    } else if (m.type === 'entities') {
      const there = new Set(m.entities.map((e) => `e:${e.id}`));
      for (const a of this.actors.values()) if (a.key[0] === 'e' && a.open && !there.has(a.key)) a.gone(a.path.at(-1).t + 120);
      for (const e of m.entities) this.entity(t, e);
    } else if (m.type === 'entity_deltas') {
      for (const e of m.entities) this.entity(t, e);
      for (const id of m.removed || []) this.actors.get(`e:${id}`)?.gone(t);
    } else if (m.type === 'inventory') {
      (this.inventories.get(m.uuid) || this.inventories.set(m.uuid, []).get(m.uuid)).push({ t, slots: m.unavailable ? null : m.slots });
    } else if (m.type === 'container') {
      const key = `${m.dimension}|${m.x},${m.y},${m.z}`;
      (this.containers.get(key) || this.containers.set(key, []).get(key)).push({ t, m });
    } else if (m.type === 'atlas') this.atlas = m;
    else if (m.type === 'assets_error') this.noTerrain = m.message;
    else if (m.type === 'status') this.status.push({ t, m });
    else if (m.type === 'particles') this.particles.push({ t, m });
    else if (m.type === 'action') this.action(t, m);
  }

  entity(t, e) {
    const a = this.actor(`e:${e.id}`, e.id);
    a.set(t, e);
    const n = a.now;
    if (Number.isFinite(n.x)) a.sample(t, { x: n.x, y: n.y, z: n.z, yaw: n.yaw ?? 0, pitch: n.pitch ?? 0, head: n.headYaw ?? n.yaw ?? 0, bits: 0, since: null },
      a.path.length && t - a.path.at(-1).t > MOB_STILL ? [t - TICK * 2, 9] : null);
  }

  action(t, m) {
    m.t = t;
    if (m.kind === 'container_open') this.opened.push({ from: t, to: Infinity, who: m.actor, dimension: m.dimension, at: [m.x, m.y, m.z] });
    if (m.kind === 'container_close') { const o = this.opened.findLast((x) => x.who === m.actor && x.to === Infinity); if (o) o.to = t; }
    this.actions.push(m);
  }

  // A time of the recording's as the ticks would have it had they been even (motion.js): what's drawn goes by these.
  even(t) {
    const { ticks, evened } = this, i = this.evenAt = Math.max(0, at(ticks, t, this.evenAt, (x) => x));
    if (!ticks.length) return t;
    if (i + 1 >= ticks.length || t <= ticks[i]) return t + evened[i] - ticks[i];
    return evened[i] + ((t - ticks[i]) / (ticks[i + 1] - ticks[i])) * (evened[i + 1] - evened[i]);
  }

  finish() {
    this.evened = evenTimes(this.ticks);
    this.evenAt = 0;
    for (const a of this.actors.values()) a.shown = new Path(a.path, (t) => this.even(t), a.key[0] === 'p' ? TICK : TICK * 2);
    for (const a of this.actors.values()) {
      // whoever is there at the first tick was there at the start, a few hundredths of a second before it
      if (a.spans.length && a.spans[0][0] < this.begins + 300) a.spans[0][0] = -Infinity;
      if (a.key[0] === 'e' && a.type && !a.states.length) a.set(-Infinity, { dimension: null, look: null, baby: false, health: null, uuid: null, ...a.type });
      // a player's skin comes a moment after they do: it was theirs all along
      const known = a.states.findLast((s) => s.o.skin || s.o.look?.cape)?.o;
      if (known) for (const s of a.states) { s.o.skin ??= known.skin; s.o.skinModel ??= known.skinModel; if (s.o.look && known.look?.cape && !s.o.look.cape) s.o.look = { ...s.o.look, cape: known.look.cape }; }
    }
    // what was in a chest or an inventory the first time it was looked into was in it before that, as far as anyone knows
    for (const lists of [this.containers, this.inventories]) for (const list of lists.values()) list[0].t = -Infinity;
    this.changes.sort((a, b) => a.t - b.t);
    // blocks broken before their section first came: there to be put back
    this.ghosts = this.actions.filter((m) => m.kind === 'block_break' && m.x != null).flatMap((m) => {
      const s = this.sections.get(`${m.dimension}|${Math.floor(m.x / 16)},${Math.floor(m.y / 16)},${Math.floor(m.z / 16)}`)?.[0];
      return s && s.came > m.t ? [{ until: m.t, dimension: m.dimension, at: [m.x, m.y, m.z], block: m.target }] : [];
    });
  }
}

// The parts of a rewind, fetched at once and read as they come. progress(done, of)
export async function loadRecording(id, parts, progress) {
  const rec = new Recording();
  let done = 0;
  const all = await Promise.all(Array.from({ length: parts }, async (_, n) => {
    const res = await fetch(`/api/moderation/part/${id}/${n}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    const records = rec.read(await unzip(await res.arrayBuffer()));
    progress(++done, parts);
    return records;
  }));
  rec.build(all.flat());
  return rec;
}

/* ---------- what there is to see in it, over time ---------- */

const swingOf = (bits) => (bits >> 4) & 15;
// How far an attack reached: from the attacker's eyes to the nearest point of whom they hit.
function reachOf(rec, attacker, m) {
  const from = attacker.where(m.t);
  if (!from) return null;
  const eye = [from.x, from.y + (EYES[POSES[from.bits & 15]] ?? 1.62), from.z];
  let best = null;
  for (const a of rec.actors.values()) {
    if (a === attacker || !a.span(m.t)) continue;
    const type = a.key[0] === 'p' ? 'minecraft:player' : (a.now?.type ?? a.type?.type);
    if (type !== m.target) continue;
    const w = a.where(m.t);
    if (!w || Math.hypot(w.x - m.x - 0.5, w.y - m.y, w.z - m.z - 0.5) > 3) continue; // someone else of the kind
    const half = (a.now?.width ?? 0.6) / 2, tall = a.now?.height ?? 1.8;
    const near = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const d = Math.hypot(eye[0] - near(eye[0], w.x - half, w.x + half), eye[1] - near(eye[1], w.y, w.y + tall), eye[2] - near(eye[2], w.z - half, w.z + half));
    if (!best || d < best.reach) best = { reach: d, who: a };
  }
  return best;
}

export function evidence(rec, uuid) {
  const a = rec.actors.get(`p:${uuid}`);
  const out = { turn: [], speed: [], clicks: [], hits: [], air: [], fastest: 0, sharpest: 0, reach: 0 };
  if (!a) return out;
  const at0 = a.where(0); // where they were when they were flagged (or, in a recording someone started, at its beginning)
  if (at0) out.place = [at0.x, at0.y, at0.z];
  let up = null;
  for (let i = 1; i < a.path.length; i++) {
    const b = a.path[i], c = a.path[i - 1], dt = b.t - c.t;
    const swing = swingOf(b.bits), was = swingOf(c.bits);
    if (swing && (!was || swing < was)) out.clicks.push(b.t);
    if (dt <= 0 || dt > 400) continue;
    const far = Math.hypot(b.x - c.x, b.z - c.z);
    if (far <= 8) out.speed.push({ t: b.t, v: (far / dt) * 1000 });
    const dy = Math.abs(((b.yaw - c.yaw) % 360 + 540) % 360 - 180), dp = Math.abs(b.pitch - c.pitch);
    out.turn.push({ t: b.t, v: Math.hypot(dy, dp) * (TICK / dt) });
    const ground = (b.bits >> 16) & 1;
    if (!ground && up == null) up = c.t;
    if (ground && up != null) { if (b.t - up > 150) out.air.push([up, b.t]); up = null; }
  }
  if (up != null) out.air.push([up, a.path.at(-1).t]);
  for (const m of rec.actions) if (m.kind === 'attack' && m.actor === uuid) out.hits.push({ t: m.t, m, ...reachOf(rec, a, m) });
  // an arm already swinging doesn't start again before it's halfway, so of fast clicking only the hits tell all of it
  for (const h of out.hits) if (!out.clicks.some((t) => Math.abs(t - h.t) < 60)) out.clicks.push(h.t);
  out.clicks.sort((x, y) => x - y);
  // the server hears where someone is unevenly on a bad connection: a tick of nothing and then two at once isn't speed
  for (let i = 1; i < out.speed.length - 1; i++) out.speed[i].s = (out.speed[i - 1].v + out.speed[i].v + out.speed[i + 1].v) / 3;
  out.fastest = Math.max(0, ...out.speed.map((x) => x.s ?? 0));
  out.sharpest = Math.max(0, ...out.turn.map((x) => x.v));
  out.reach = Math.max(0, ...out.hits.map((x) => x.reach ?? 0));
  return out;
}

const cpsAt = (clicks, t) => clicks.reduce((n, c) => n + (c > t - 1000 && c <= t), 0);

/* ---------- the player ---------- */

const svg = (d, size = 16) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('aria-hidden', 'true'); s.setAttribute('shape-rendering', 'crispEdges'); s.innerHTML = `<path fill="currentColor" d="${d}"/>`; return s; };
// pixel drawings on the 16 grid: play, pause, a tick back, a tick on, full screen
const ICONS = { play: 'M4 2h2v12H4zM6 3h2v10H6zM8 5h2v6H8zM10 6h2v4h-2zM12 7h1v2h-1z', pause: 'M3 2h4v12H3zM9 2h4v12H9z', back: 'M3 3h2v10H3zM11 3h2v10h-2zM9 4h2v8H9zM7 6h2v4H7z', on: 'M11 3h2v10h-2zM3 3h2v10H3zM5 4h2v8H5zM7 6h2v4H7z',
  full: 'M2 2h5v2H4v3H2zM9 2h5v5h-2V4H9zM2 9h2v3h3v2H2zM12 9h2v5H9v-2h3z' };

const seconds = (ms, long) => {
  const s = Math.abs(ms) / 1000;
  const n = long ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`;
  return `${ms < -49 ? '−' : ms > 49 && !long ? '+' : ''}${n}`;
};

// host: where it goes. d: the rewind as /api/moderation/rewind/<id> says. Returns { seek(ms), destroy() }.
// The renderer is a page's worth of code, textures and shaders, so there's one of it, handed from one rewind to the next:
// opening another is quick, and nothing of the last one stays in memory. It reads its hooks from the one object it was
// given when it loaded, and its elements by id, so both stay the same ones too.
let kept = null; // { player, stage, hooks, owner: the rewind that has it now, parts: the renderer, once it's asked for }
let loads = 0;
const IDLE = { place: () => null, group: () => null, groupTag: () => null, openChests: () => [], container: () => null, inventory() {}, onFrame() {}, placeName: () => '', dt: () => 0, jumped: () => false, fullscreen() {} };

function makeStage() {
  const stage = el('div', { class: 'lv-stage rw-stage', id: 'rw-stage' });
  stage.innerHTML = `
    <canvas id="rw-view" class="lv-canvas" tabindex="0"></canvas>
    <div class="lv-hud"><b id="rw-hud-pos"></b><span id="rw-hud-more"></span></div>
    <div class="lv-cross"></div>
    <div class="lv-banner" id="rw-banner" hidden></div>
    <div class="lv-chat" id="rw-chat-lines"></div>
    <div class="lv-tools"></div>
    <aside class="lv-side" id="rw-side" hidden><header><h3></h3><button type="button" class="icon-btn" id="rw-side-close"></button></header><div class="lv-side-list" id="rw-side-list"></div></aside>
    <div class="lv-screen-wrap" id="rw-screen-wrap" hidden><div id="rw-screen-host"></div></div>
    <div class="toast lv-toast" id="rw-toast" role="status" hidden></div>`;
  const close = stage.querySelector('#rw-side-close');
  close.append(icon(['M4 4l8 8', 'M12 4l-8 8'], 13));
  close.setAttribute('aria-label', LA('Close'));
  stage.querySelector('.lv-side h3').textContent = LA('Players here');
  stage.querySelector('#rw-view').setAttribute('aria-label', LA('3D view of the moment'));
  return { player: el('div', { class: 'rw-player', id: 'view-rewind' }, stage), stage, hooks: { ...IDLE }, owner: null, parts: null };
}

export async function mountRewind(host, d) {
  const long = d.kind === 'record';
  const from = d.start - d.at, to = d.end - d.at, length = to - from;
  const say = el('div', { class: 'rw-load', role: 'status' }, el('div', { class: 'imp-bar' }, el('span')), el('span', { text: LA('Loading the recording…') }));
  kept ??= makeStage();
  const me = kept.owner = {}, { player, stage, hooks } = kept; // (the renderer's, whichever rewind it's showing)
  const button = (text, title, run, attrs = {}) => { const b = el('button', { type: 'button', ...(title && { title }), ...attrs }); if (typeof text === 'string') b.textContent = text; else b.append(text); b.addEventListener('click', run); return b; };
  const play = button(svg(ICONS.play), `${LA('Play')} (K)`, () => toggle(), { class: 'rw-play', 'aria-label': LA('Play') });
  const back = button(svg(ICONS.back), LA('Back one tick (,)'), () => step(-1), { class: 'icon-btn', 'aria-label': LA('Back one tick (,)') });
  const on = button(svg(ICONS.on), LA('On one tick (.)'), () => step(1), { class: 'icon-btn', 'aria-label': LA('On one tick (.)') });
  const clock = el('output', { class: 'rw-clock' });
  const speeds = el('div', { class: 'seg rw-speeds', role: 'group', 'aria-label': LA('Speed') }, ...SPEEDS.map((v) => button(`${String(v).replace(/^0/, '')}×`, '', () => setSpeed(v), { 'data-v': v })));
  const VIEWS = [['first', LA('Their view'), ''], ['back', LA('Behind'), ''], ['front', LA('In front'), ''], ['', LA('Free'), LA('Fly anywhere: W A S D, Space and Shift')]];
  const views = el('div', { class: 'seg', role: 'group', 'aria-label': LA('Camera') }, ...VIEWS.map(([v, text, title]) => button(text, title, () => setView(v), { 'data-v': v })));
  const lanes = el('canvas', { class: 'rw-lanes', role: 'img', 'aria-label': LA('What the player did, over time') });
  const names = el('div', { class: 'rw-lane-names', 'aria-hidden': 'true' }), figures = el('div', { class: 'rw-lane-now', 'aria-live': 'off' });
  const line = el('div', { class: 'rw-line', role: 'slider', tabindex: '0', 'aria-label': LA('Time'), 'aria-valuemin': String(from), 'aria-valuemax': String(to) });
  const marks = el('div', { class: 'rw-marks' }), head = el('div', { class: 'rw-head', 'aria-hidden': 'true' });
  const full = button(svg(ICONS.full, 14), LA('Fullscreen (F)'), () => fullscreen(), { class: 'icon-btn', 'aria-label': LA('Fullscreen (F)') });
  line.append(marks, lanes, head);
  stage.querySelector('#rw-banner').hidden = true;
  player.replaceChildren(stage,
    el('div', { class: 'rw-bar' }, el('div', { class: 'rw-go' }, back, play, on), clock, speeds, views, full),
    el('div', { class: 'rw-strip' }, names, line, figures));
  for (const old of stage.querySelectorAll('.rw-load')) old.remove(); // of one that was left while it loaded
  stage.append(say);
  host.replaceChildren(player);

  let gone = false, up = false, lv = null, rec = null, loaded = null, ghosts = []; // up: all of it is ready to be drawn
  const ends = new AbortController();
  const over = () => gone || kept.owner !== me; // left, or another rewind has the renderer now
  const destroy = () => {
    if (gone) return;
    const had = !over();
    gone = true;
    ends.abort();
    watching?.disconnect();
    if (had) {
      fill(false);
      Object.assign(hooks, IDLE);
      for (const g of ghosts) if (g.mesh) lv.scene.remove(g.mesh);
      if (lv) { lv.draw(false); lv.reset(); }
    }
    rec = loaded = null; // tens of megabytes
  };
  let now = from, playing = false, speed = 1, jumped = true, moved = 0, follow = 'first', mine = '', watching = null;
  const openNow = () => (rec ? rec.opened.filter((o) => now >= o.from && now < o.to && o.dimension === lv.cameraDim()).map((o) => o.at) : []);
  const base = window.MCS?.base || '';
  const groupFor = (uuid) => (uuid === d.uuid ? d.groups?.[0] : d.around?.[uuid]) ?? null;
  Object.assign(hooks, {
    TIME: 6000,
    url: (u) => (typeof u === 'string' ? u.replace('/api/liveview/assets/', '/api/moderation/assets/') : u),
    dt: () => moved, jumped: () => jumped,
    // whoever's LuckPerms group is known has it over their head and in the list of players
    group: (uuid) => { const g = groupFor(uuid); return g && { name: groupName(g), color: g.color ? parseInt(g.color.slice(1), 16) : 0xaaaaaa }; },
    groupTag: (uuid) => { const g = groupFor(uuid); return g && groupTag(g); },
    place: (key) => rec.actors.get(key)?.shown.at(now) ?? null,
    openChests: openNow, cloudsAt: () => 192 - (d.origin?.[1] ?? 64),
    // where the camera is, in the world's own coordinates when the server shows them
    placeName: (p) => (d.origin ? [p.x + d.origin[0], p.y + d.origin[1], p.z + d.origin[2]].map((v) => v.toFixed(1)).join('  ') : d.coords_hidden ? LA('coordinates hidden').replace(/^./, (x) => x.toUpperCase()) : ''),
    container(dimension, x, y, z, half) {
      // (either half of a double chest opens it; half: where the other one is)
      for (const one of half ? [{ x, z }, half] : [{ x, z }]) {
        const list = rec.containers.get(`${dimension}|${one.x},${y},${one.z}`);
        const m = list?.[Math.max(0, at(list, now))]?.m;
        if (m && !m.missing) return m;
      }
      return null;
    },
    inventory: (uuid) => { inv = { uuid, i: -1 }; showInventory(); },
    onFrame: () => { if (up) tick(); }, onSection: () => {}, onStatus: () => {}, onHello: () => {}, onGone: () => {}, takesTerrain: () => true, paint: () => {}, mayTalk: () => false, say: async () => '',
    keepInside: () => {}, fullscreen: () => fullscreen(),
  });
  window.MCS_REWIND = hooks;
  void base;

  /* ---- the renderer and the recording come together ---- */
  const bar = say.querySelector('.imp-bar span');
  try {
    // (the number only tells a second try, after one that didn't load, from the first)
    kept.parts ??= import(`/js/dashboard/liveview.js?rewind=${++loads}`).catch((err) => { kept.parts = null; throw err; });
    [{ parts: lv }, loaded] = await Promise.all([
      kept.parts,
      loadRecording(d.id, d.parts, (n, of) => { bar.style.width = `${Math.round((n / of) * 70)}%`; }),
    ]);
  } catch (err) {
    console.error('rewind:', err);
    say.replaceChildren(el('span', { text: LA('The recording didn’t load ({why}). Check the connection and open it again.', { why: err.message }) }));
    return { seek() {}, destroy };
  }
  if (over()) return { seek() {}, destroy };
  rec = loaded;
  lv.draw(false); // (it may still be drawing one that was left before it had loaded)
  lv.reset();
  const target = rec.actors.get(`p:${d.uuid}`);
  const proof = evidence(rec, d.uuid);
  lv.onServerMessage({ type: 'hello', protocol: 1, view: { cameraChunkRadius: 6, playerChunkRadius: 0, entityRadiusBlocks: 48 } });
  if (rec.atlas) await new Promise((done) => { lv.queueSection(() => lv.loadAtlas(rec.atlas).catch((err) => console.error('rewind textures:', err))); lv.queueSection(async () => done()); });
  if (over()) return { seek() {}, destroy };
  bar.style.width = '80%';

  /* ---- the world, a few sections a frame, nearest the player first ---- */
  const shown = new Map(); // section -> the version of it that's up
  let wanted = [];
  const versionAt = (key) => { const list = rec.sections.get(key); return Math.max(0, at(list, now)); };
  const dimensionNow = () => (target && state(target)?.dimension) || d.dimension || 'minecraft:overworld';
  function wantAll() {
    const dim = `${lv.cameraDim()}|`, c = target?.where(now) ?? { x: 0, y: 0, z: 0 };
    const far = (key) => { const [x, y, z] = key.slice(dim.length).split(',').map(Number); return (x * 16 + 8 - c.x) ** 2 + ((y * 16 + 8 - c.y) * 1.3) ** 2 + (z * 16 + 8 - c.z) ** 2; };
    wanted = [...rec.sections.keys()].filter((k) => k.startsWith(dim) && shown.get(k) !== versionAt(k)).map((k) => [far(k), k]).sort((a, b) => b[0] - a[0]).map(([, k]) => k);
  }
  let first = 0, building = false;
  async function build() {
    if (building) return;
    building = true;
    const began = performance.now();
    while (wanted.length && !over() && performance.now() - began < (first < 60 ? 24 : 7)) {
      const some = []; // made ready together (meshing.js), then put in the world one after the other
      while (wanted.length && some.length < 12) {
        const key = wanted.pop(), v = versionAt(key);
        if (shown.get(key) === v) continue;
        shown.set(key, v);
        const copy = rec.sections.get(key)[v].frame.slice().buffer;
        some.push([copy, lv.startInflate(copy)]);
      }
      for (const [copy, started] of some) {
        await lv.handleFrame(copy, started).catch((err) => console.warn('rewind section', err));
        first++;
      }
    }
    building = false;
    if (say.isConnected) {
      const all = [...rec.sections.keys()].length || 1;
      bar.style.width = `${80 + Math.min(20, (first / Math.min(all, 160)) * 20)}%`;
      if (first >= Math.min(all, 160) || !wanted.length) ready();
    }
  }

  /* ---- everyone in it, as they were at this moment ---- */
  function state(a) {
    const i = a.stateAt = Math.max(0, at(a.states, now, a.stateAt));
    return a.states[i]?.o ?? null;
  }
  function pose(a, o, p) {
    // the same object while nothing but the place changes, so the renderer needn't look again at how they're dressed
    if (a.seen?.o === o && a.seen.bits === p.bits && !p.since) return a.seen.made;
    const b = p.bits, swing = swingOf(b);
    const motion = { pose: POSES[b & 15], sprint: !!(b >> 9 & 1), swing: swing ? swing - 1 : -1, swingOff: !!(b >> 8 & 1), using: p.since == null ? -1 : Math.round((now - p.since) / TICK), useOff: !!(b >> 11 & 1),
      hurt: b >> 12 & 15, riding: !!(b >> 17 & 1) };
    const made = { ...o, look: { ...o.look, motion }, selectedSlot: b >> 18 & 15, health: (b >>> 22 & 255) / 4 };
    a.seen = { o, bits: b, made };
    return made;
  }
  function people() {
    const dim = dimensionNow();
    for (const a of rec.actors.values()) {
      const into = a.key[0] === 'p' ? lv.players : lv.entities;
      const o = a.span(now) ? state(a) : null, p = o && a.shown.at(now);
      if (!p) { into.delete(a.id); continue; }
      const it = a.key[0] === 'p' ? pose(a, o, p) : o;
      it.x = p.x; it.y = p.y; it.z = p.z; it.yaw = p.yaw; it.pitch = p.pitch;
      if (!it.dimension) it.dimension = dim;
      into.set(a.id, it);
    }
  }

  let inv = null; // whose inventory is up, and which of its versions
  function showInventory() {
    const list = inv && rec.inventories.get(inv.uuid);
    if (!inv) return;
    const i = list ? Math.max(0, at(list, now)) : -2;
    if (i === inv.i) return;
    inv.i = i;
    lv.setInventory(list ? list[i].slots : null);
  }

  /* ---- blocks broken before the world around them was saved ---- */
  ghosts = rec.ghosts.map((g) => ({ ...g, mesh: null }));
  function ghost() {
    for (const g of ghosts) {
      const on = now < g.until && g.dimension === lv.cameraDim();
      if (on && !g.mesh) { g.mesh = lv.blockAt(g.block, ...g.at); if (g.mesh) lv.scene.add(g.mesh); }
      if (g.mesh) g.mesh.visible = on;
    }
  }

  /* ---- time ---- */
  let last = performance.now(), partAt = 0, actAt = 0, changeAt = 0, painted = '';
  function tick() {
    const real = performance.now(), dt = Math.min(100, real - last);
    last = real;
    const was = now;
    if (playing) {
      now = Math.min(to, now + dt * speed);
      if (now >= to) setPlaying(false);
    }
    moved = (now - was) / 1000;
    if (moved > 0) happened(was, now);
    people();
    if (jumped || moved) {
      const s = rec.status[Math.max(0, at(rec.status, now))]?.m;
      if (s && s !== tick.status) { tick.status = s; lv.onServerMessage({ ...s, spawn: null }); }
      const dim = dimensionNow();
      if (following() && dim !== lv.cameraDim()) { lv.setCameraDimension(dim); shown.clear(); wantAll(); }
      showInventory();
      lv.repaint();
      ghost();
    }
    paint();
    if (jumped) jumped = afterJump-- > 0;
    if (wanted.length) build();
  }
  let afterJump = 0;
  const following = () => follow !== '';

  // What went on between two moments, while it plays.
  function happened(a, b) {
    for (; partAt < rec.particles.length && rec.particles[partAt].t <= b; partAt++) if (rec.particles[partAt].t > a && speed <= 1) lv.spawnServerParticles(rec.particles[partAt].m.p);
    for (; actAt < rec.actions.length && rec.actions[actAt].t <= b; actAt++) { const m = rec.actions[actAt]; if (m.t > a && (m.kind === 'chat' || m.kind === 'system_message')) lv.said(m); }
    for (; changeAt < rec.changes.length && rec.changes[changeAt].t <= b; changeAt++) if (rec.changes[changeAt].key.startsWith(`${lv.cameraDim()}|`)) wanted.push(rec.changes[changeAt].key);
  }

  function seek(t) {
    now = Math.max(from, Math.min(to, t));
    const after = (list) => { let i = at(list, now); return i + 1; };
    partAt = after(rec.particles); actAt = after(rec.actions); changeAt = after(rec.changes);
    jumped = true;
    afterJump = 1;
    lv.clearParticles();
    lv.clearChat();
    wantAll();
    paint();
  }
  const step = (n) => { setPlaying(false); seek((Math.round(now / TICK) + n) * TICK); };
  function setPlaying(v) {
    playing = v;
    play.replaceChildren(svg(v ? ICONS.pause : ICONS.play));
    play.setAttribute('aria-label', v ? LA('Pause') : LA('Play'));
  }
  function toggle() { if (!playing && now >= to) seek(from); setPlaying(!playing); }
  function setSpeed(v) { speed = v; press(speeds, v); }
  const press = (seg, v) => { for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
  function setView(v) {
    follow = v;
    press(views, v);
    if (v) lv.startFollow(d.uuid, v); else lv.stopFollow();
    lv.canvas.focus({ preventScroll: true });
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (player.classList.contains('filled') || !player.requestFullscreen) fill(!player.classList.contains('filled'));
    else player.requestFullscreen().catch(() => fill(true));
  }
  // iPhones only let videos go fullscreen: there it covers the whole page instead
  function fill(on) {
    player.classList.toggle('filled', on);
    document.documentElement.classList.toggle('lv-filled', on);
  }

  /* ---- the strip: time, with what a moderator looks for ---- */
  const x = (t) => (t - from) / length;
  const LANES = [
    { name: LA('Turning'), title: LA('How far they turned in a tick. A person’s hand speeds up and slows down; a snap is one tall spike'), top: Math.max(40, proof.sharpest), points: proof.turn, now: () => { const p = near(proof.turn); return `${Math.round(p?.v ?? 0)}°`; } },
    { name: LA('Clicks'), title: LA('Each swing of their arm and each hit, and how many in the last second. More than about 15 is hard to do by hand'), ticks: proof.clicks, now: () => LA('{n} a second', { n: cpsAt(proof.clicks, now) }) },
    { name: LA('Hits'), title: LA('Each hit, and about how far from their eyes to whom they hit. The game allows 3 blocks'), ticks: proof.hits.map((h) => h.t), hot: proof.hits.map((h) => (h.reach ?? 0) > 3.3), now: () => { const h = proof.hits.findLast((e) => e.t <= now && e.t > now - 1500); return h?.reach != null ? LA('{n} blocks', { n: h.reach.toFixed(1) }) : '–'; } },
    { name: LA('Speed'), title: LA('How fast they moved along the ground. Sprinting is 5.6 blocks a second, sprint-jumping about 7'), top: Math.max(10, proof.fastest), points: proof.speed.map((p) => ({ t: p.t, v: p.s ?? p.v })), now: () => { const p = near(proof.speed); return LA('{n} blocks/s', { n: (p?.s ?? p?.v ?? 0).toFixed(1) }); } },
    { name: LA('In the air'), title: LA('When they weren’t standing on anything'), bars: proof.air, now: () => { const a = proof.air.find(([s, e]) => now >= s && now <= e); return a ? `${((now - a[0]) / 1000).toFixed(1)}s` : '–'; } },
  ];
  const near = (list) => list[Math.max(0, at(list, now))];
  for (const l of LANES) { names.append(el('span', { text: l.name, title: l.title })); l.out = el('span', {}); figures.append(l.out); }
  function draw() {
    const w = lanes.clientWidth, h = lanes.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (!w) return;
    lanes.width = w * dpr; lanes.height = h * dpr;
    const c = lanes.getContext('2d'), css = getComputedStyle(player), v = (n) => css.getPropertyValue(n).trim();
    c.scale(dpr, dpr);
    const row = h / LANES.length, [accent, hot, grid] = [v('--series-1'), v('--critical'), v('--grid')];
    LANES.forEach((l, i) => {
      const y = i * row, foot = Math.round(y + row) - 1;
      c.fillStyle = grid; c.fillRect(0, foot, w, 1);
      c.fillStyle = accent;
      // bars two pixels wide, like everything else here; the highest in each stands for its slice of time
      if (l.points) {
        const tops = new Float32Array(Math.ceil(w / 2));
        for (const p of l.points) { const k = Math.floor((x(p.t) * w) / 2); if (k >= 0 && k < tops.length) tops[k] = Math.max(tops[k], p.v); }
        // (at a wide scale a tick is several bars across: it's held until the next)
        const hold = Math.ceil(((TICK / length) * w) / 2);
        for (let k = 0, held = 0, left = 0; k < tops.length; k++) { if (tops[k]) { held = tops[k]; left = hold; } else if (left-- <= 0) held = 0; const tall = Math.round((held / l.top) * (row - 5)); if (tall > 0) c.fillRect(k * 2, foot - tall, 2, tall); }
      }
      (l.ticks || []).forEach((t, n) => { c.fillStyle = l.hot?.[n] ? hot : accent; c.fillRect(Math.round((x(t) * w) / 2) * 2, y + 4, 2, row - 9); });
      c.fillStyle = accent;
      for (const [s, e] of l.bars || []) c.fillRect(x(s) * w, y + row / 2 - 3, Math.max(2, (x(e) - x(s)) * w), 5);
    });
  }
  // the flags, along the top
  const flagged = d.list.length ? d.list : [];
  for (const f of flagged) {
    const t = Math.max(from, Math.min(to, f.at - d.at));
    const b = button('', `${[f.source_name, f.check].filter(Boolean).join(': ')}${f.n > 1 ? ` ×${f.n}` : ''}`, () => { setPlaying(false); seek(t); }, { class: 'rw-flag', style: `left:${x(t) * 100}%`, tabindex: '-1' });
    marks.append(b);
  }
  let boxes = null; // shows and hides the button for the box they have open
  function paint() {
    boxes?.();
    const text = seconds(now, long);
    if (text === painted && !jumped) return;
    painted = text;
    clock.textContent = text;
    head.style.left = `${x(now) * 100}%`;
    line.setAttribute('aria-valuenow', String(Math.round(now)));
    line.setAttribute('aria-valuetext', text);
    for (const l of LANES) l.out.textContent = l.now();
  }
  const opt = { signal: ends.signal };
  const timeAt = (e) => { const r = line.getBoundingClientRect(); return from + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * length; };
  line.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.rw-flag') || e.button) return;
    const was = playing;
    setPlaying(false);
    line.setPointerCapture(e.pointerId);
    seek(timeAt(e));
    const move = (m) => seek(timeAt(m));
    line.addEventListener('pointermove', move);
    line.addEventListener('lostpointercapture', () => { line.removeEventListener('pointermove', move); if (was) setPlaying(true); }, { once: true });
  }, opt);
  const keys = { k: toggle, ',': () => step(-1), '.': () => step(1), j: () => seek(now - 1000), l: () => seek(now + 1000) };
  player.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const run = keys[e.key.toLowerCase()] || (e.target === line && { ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => seek(from), End: () => seek(to), ' ': toggle }[e.key]);
    if (run) { e.preventDefault(); run(); }
  }, opt);
  // the view the renderer itself went to (V, or flying off) shows on its button
  const mind = setInterval(() => { const v = lv.following() === d.uuid ? lv.followMode() : ''; if (v !== mine) { mine = v; follow = v; press(views, v); } }, 200);
  ends.signal.addEventListener('abort', () => clearInterval(mind));

  stage.querySelector('#rw-side-close').addEventListener('click', () => lv.toggleSide(false), opt);
  const tools = stage.querySelector('.lv-tools');
  // while they have a chest, a barrel or the like open: what's in it at that moment
  const boxNow = () => rec.opened.find((o) => o.who === d.uuid && now >= o.from && now < o.to && o.dimension === lv.cameraDim());
  const inside = button(LA('Look inside'), LA('What’s in the box {name} has open', { name: d.name }), () => { const o = boxNow(); if (o) lv.openContainerAt(...o.at); }, { hidden: '' });
  boxes = () => { inside.hidden = !boxNow(); };
  tools.replaceChildren(inside, button(LA('Players'), `${LA('Players here')} (M)`, () => lv.toggleSide()),
    button(LA('Inventory'), `${LA('Inventory')} (E)`, () => lv.openInventory(d.uuid)));

  function ready() {
    say.remove();
    if (!rec.sections.size) { const b = stage.querySelector('#rw-banner'); b.textContent = LA('The world around wasn’t saved, so only the players and mobs are shown.'); b.hidden = false; }
    if (!reduced()) setPlaying(true);
  }
  setSpeed(1);
  seek(from);
  lv.setCameraDimension(dimensionNow());
  people();
  setView(target ? 'back' : '');
  if (!target) { const any = [...lv.players.values()][0]; if (any) lv.flyTo(any); }
  up = true;
  lv.draw(true);
  wantAll();
  if (!rec.sections.size) ready();
  watching = new ResizeObserver(draw);
  watching.observe(lanes);
  draw();
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPlaying(false); }, opt);
  // drawn again when the colours change with the theme
  const colours = new MutationObserver(draw);
  colours.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent'] });
  ends.signal.addEventListener('abort', () => colours.disconnect());
  return { seek: (t) => { setPlaying(false); seek(t); player.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); }, destroy, evidence: proof };
}
