// Liveview for visitors without sending the world again and again (mod 2.25.0, and as below from 2.27.0). The ground around each
// location is in Cloudflare: the copy (src/live/democopy.js). So a visitor on the real server is sent only what's alive from there,
// players and animals and what they do, and gets the ground they stand on from the copy's tiles, out of Cloudflare's cache.
//
// What keeps that true is one viewer of the relay's own for each location where someone is watching live: the keeper. It's told
// where its visitors are looking from (their "eyes") and what the copy has around there (a hash for each section), and the mod
// sends what's different, and after that each section that changes, once, however many are watching. Each goes at once to the
// visitors who can see it, and into the copy within FLUSH_MS, so it's there for whoever comes next, live or not.
//
// What the copy doesn't have is only another kind of different. So someone looking round ground nobody has looked at before is
// sent it that way, and from then on it's in the copy: the Minecraft server draws it once, for everyone. That's the setting "cache what
// visitors look at" (cache.looked, src/live/democonfig.js). With it off, or once the server's copies have grown to all they may, visitors
// get the ground this way only where the copy has been filled in, and from the mod elsewhere (reaches).
//
// A tile's address has the number of times it was changed in it (demo_copies[<place>].edits, { "<x>.<z>": n }), so it can still
// be cached for a year. A visitor is told the numbers when they go live and each time some go up, and sent what isn't in the tiles
// yet when they come near it.
//
// A mod before 2.27.0 can't be told more of what the copy has once it began, nor look from several places at once. So there each
// group of visitors has a viewer of its own here, opened again when they've gone past what it was told of (aimEach). It comes to the
// same for them; it's a little more work for the server.
//
// Not done, and the mod sends a visitor everything as before, when: the mod is older than 2.25.0; the page is from before this
// (it says ?tiles=2); the location isn't in the overworld; or the game's textures aren't the ones a finished copy was made with
// (copy.atlas), which every section's drawing depends on. That last is only known once the mod has said which it has.
import { KEEP_V, openMessage, OVERWORLD } from './democonfig.js';
import { copyStub, objectOf, readSection, TILE, versionOf } from './democopy.js';

const FLUSH_MS = 30_000;
const FLUSH_BYTES = 2 * 1024 * 1024;
const LINGER_MS = 60_000; // kept going after the last visitor leaves, since the next is often close behind
const MAX_KEPT_PLACES = 16;
const NEAR = 10; // chunks from a visitor within which they're sent what changes: the 8 they see and a little over
const SHARE = 2; // visitors this many chunks apart look from the same spot, as far as the mod is concerned
const WIDE = 8; // and this much further round is told at once to a mod that's only told when it begins
const HAS_BYTES = 14; // of a section, in what the copy has: its place and its hash
const HAS_MOST = 14_000 * HAS_BYTES; // in one message: the mod takes 512 KB
const BEGIN_MS = 5_000; // how long a visitor waits for the mod to say what a new copy is drawn with

const middleOf = (at) => at.map((n) => n * 16 + 8); // a section's middle, in blocks
const keyOf = (s) => `${s.cx},${s.sy},${s.cz}`;
const sameHash = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const nearTo = (at, s) => Math.abs(s.cx - at[0]) <= NEAR && Math.abs(s.sy - at[1]) <= NEAR && Math.abs(s.cz - at[2]) <= NEAR;

// Sections as one message for a page, as the relay passes on the mod's: u8 kind 1, u32 length, frame, each.
function batch(frames) {
  const out = new Uint8Array(frames.reduce((n, f) => n + 5 + f.length, 0)), view = new DataView(out.buffer);
  let at = 0;
  for (const f of frames) {
    out[at] = 1;
    view.setUint32(at + 1, f.length);
    out.set(f, at + 5);
    at += 5 + f.length;
  }
  return out;
}

export class DemoKeeper {
  constructor(relay, seats, capture) {
    this.relay = relay;
    this.seats = seats;
    this.capture = capture;
    this.ctx = relay.ctx;
    this.open = new Map(); // place id -> a keeper (start)
    this.bad = new Map(); // place id -> the mod's connection (modAt) that turned out to have other textures
    this.closing = new Map(); // place id -> the last of what one that's been let go had to put in the copy
    this.at = new WeakMap(); // a visitor's socket -> the section their camera is in, [x, y, z] from the location's
  }

  // Before a visitor is opened at a place: whether their ground can come from the copy. What's needed for that is ready after.
  async ready(place, ws) {
    const mod = this.relay.modAt(), can = await this.seats.can();
    if (this.bad.get(place.id) === mod || !can.keeps) return false;
    await this.closing.get(place.id);
    const cfg = await this.seats.config();
    if (!cfg || this.relay.modAt() !== mod) return false;
    const now = this.open.get(place.id);
    if (now) return (now.copy || await now.begun) && this.reaches(now, cfg, ws);
    const copies = await this.capture.copies(), had = copies[place.id], copy = had?.atlas && had.rev === cfg.rev ? had : null;
    const all = !!copy?.done && (copy.full || copy.radius >= cfg.radius);
    const stores = await this.stores(cfg);
    if (place.dimension !== OVERWORLD || !(all || copy?.radius > 0 || stores)) return false;
    const there = this.open.get(place.id); // someone else got here meanwhile
    if (there) return (there.copy || await there.begun) && this.reaches(there, cfg, ws);
    if (this.open.size >= MAX_KEPT_PLACES || this.relay.modAt() !== mod) return false;
    const k = this.start(place, cfg, copy, stores, !!can.eyes);
    return (await k.begun) && this.reaches(k, cfg, ws);
  }

  // copy: its record (democopy.js), or null for a location that has none yet: then it begins once the mod has said what its ground
  // is drawn with. begun: whether that worked out.
  start(place, cfg, copy, stores, eyes) {
    const first = this.looker();
    const k = {
      id: place.id, place, cfg, copy, stores, eyes, fresh: new Map(), size: 0, timer: 0, linger: 0,
      // this location's viewers: { v (its number), at (where it looks from), known (the tiles whose hashes it was told) }. One, or for a mod
      // before 2.27.0 one for each group of visitors
      lookers: [first],
      aiming: Promise.resolve(),
    };
    this.open.set(place.id, k);
    k.begun = copy ? Promise.resolve(true) : new Promise((done) => { k.begin = done; setTimeout(() => done(false), BEGIN_MS); });
    this.openLooker(k, first);
    return k;
  }

  looker() {
    let v = KEEP_V;
    while (this.byNumber(v)) v++;
    return { v, at: '', known: new Set() };
  }
  openLooker(k, l) {
    this.relay.toMod(`o${JSON.stringify(openMessage(l.v, k.place, k.cfg.radius, 'keep'))}`);
  }
  byNumber(v) {
    return [...this.open.values()].find((k) => k.lookers.some((l) => l.v === v));
  }

  // Whether what visitors look at goes in the copy: it's switched on, and there's room.
  async stores(cfg) {
    return cfg.cache.looked && !(await this.capture.over(cfg));
  }

  // Whether the ground can come from the copy where a visitor is. When it doesn't grow, only as far as it was filled in.
  reaches(k, cfg, ws) {
    if (k.stores || (k.copy.done && (k.copy.full || k.copy.radius >= cfg.radius))) return true;
    const [x, , z] = this.at.get(ws) || [0, 0, 0];
    return Math.max(Math.abs(x), Math.abs(z)) * 16 <= k.copy.radius;
  }

  // What the copy has of some tiles, for the mod. last: it can begin.
  async tellHashes(k, l, tiles, last) {
    const have = tiles.length ? await this.stub(k).hashesOf(tiles) : new Uint8Array(0);
    if (this.open.get(k.id) !== k || !k.lookers.includes(l)) return;
    let at = 0;
    do {
      const part = have.subarray(at, at + HAS_MOST), out = new Uint8Array(4 + part.length);
      at += HAS_MOST;
      out[0] = 3; out[1] = l.v >> 8; out[2] = l.v & 255; out[3] = last && at >= have.length ? 1 : 0;
      out.set(part, 4);
      this.relay.toMod(out);
    } while (at < have.length);
  }

  stub(k) {
    return copyStub(this.relay.env.RAW, this.relay.env.TENANT.id, `${k.id}:${objectOf(k.copy)}`);
  }

  // A visitor is being opened at a place that's ready: the tiles' numbers, and what's not in them yet. From here on they're
  // among those who are told of each change (visitors), so nothing may be waited for between the two.
  welcome(ws, place) {
    const k = this.open.get(place), { copy } = k;
    clearTimeout(k.linger);
    k.linger = 0;
    if (!this.at.has(ws)) this.at.set(ws, [0, 0, 0]); // the location itself, until its page says
    this.relay.tell(ws, { type: 'tiles', place, v: versionOf(copy), edits: copy.edits || {}, radius: copy.radius, atlas: copy.atlas });
    this.send(ws, [...k.fresh.values()].filter((s) => nearTo(this.at.get(ws), s)));
    this.aim(k);
  }

  send(ws, list) {
    if (list.length) try { ws.send(batch(list.map((s) => s.frame))); } catch {}
  }

  // A visitor's camera moved: m, as their page sent it.
  moved(ws, a, m) {
    if (!a.v || !a.tiles || ![m.x, m.y, m.z].every(Number.isFinite)) return;
    const to = [m.x, m.y, m.z].map((n) => Math.floor(Math.max(-1000, Math.min(1000, n)) / 16)), was = this.at.get(ws) || [0, 0, 0];
    if (this.at.has(ws) && to.every((n, i) => n === was[i])) return;
    this.at.set(ws, to);
    const k = this.open.get(a.place);
    if (!k?.copy) return;
    // out of the part that's in the copy, or back in it: opened again, the other way
    if (this.reaches(k, k.cfg, ws) !== !!a.kept) { this.ctx.waitUntil(this.seats.open(ws)); return; }
    if (!a.kept) return;
    this.send(ws, [...k.fresh.values()].filter((s) => nearTo(to, s) && !nearTo(was, s)));
    this.aim(k);
  }

  // Has the mod look from wherever the visitors here are, once it knows what the copy has around there.
  aim(k) {
    k.aiming = k.aiming.then(async () => {
      if (this.open.get(k.id) !== k || !k.copy) return;
      const spots = new Map();
      for (const ws of this.visitors(k)) {
        const at = (this.at.get(ws) || [0, 0, 0]).map((n) => Math.round(n / SHARE) * SHARE);
        spots.set(at.join(), at);
      }
      if (spots.size) await (k.eyes ? this.aimOne(k, spots) : this.aimEach(k, spots));
    }).catch((err) => { console.error('liveview keeper:', err.message); this.fail(k); });
    this.ctx.waitUntil(k.aiming);
  }

  // The tiles within so many chunks of a spot: Map of "<x>.<z>" -> [x, z]
  around([x, , z], reach, out = new Map()) {
    for (let tx = Math.floor((x - reach) / TILE); tx * TILE <= x + reach; tx++) {
      for (let tz = Math.floor((z - reach) / TILE); tz * TILE <= z + reach; tz++) out.set(`${tx}.${tz}`, [tx, tz]);
    }
    return out;
  }

  // One viewer with all their eyes (mod 2.27.0), told what the copy has as they come to it.
  async aimOne(k, spots) {
    const [l] = k.lookers, looking = [...spots.keys()].sort().join(' ');
    if (looking === l.at) return;
    const tiles = new Map(), first = !l.at;
    for (const at of spots.values()) this.around(at, NEAR, tiles);
    for (const id of l.known) tiles.delete(id);
    const look = () => this.relay.toMod(`m${l.v} ${JSON.stringify({ type: 'eyes', at: [...spots.values()].map(middleOf) })}`);
    if (first) look(); // (it waits for the hashes before it does anything)
    if (tiles.size || first) await this.tellHashes(k, l, [...tiles.values()], first);
    if (this.open.get(k.id) !== k) return;
    for (const id of tiles.keys()) l.known.add(id);
    l.at = looking;
    if (!first) look();
  }

  // One viewer for each spot (mods from 2.25.0). Its camera can be moved, but it's told what the copy has only as it's opened.
  async aimEach(k, spots) {
    const free = k.lookers.filter((l) => !spots.has(l.at)), went = [];
    for (const [key, at] of spots) {
      if (k.lookers.some((l) => l.at === key)) continue;
      const far = (l) => { const from = l.at.split(',').map(Number); return l.at ? Math.max(...at.map((n, i) => Math.abs(n - from[i]))) : 0; };
      free.sort((a, b) => far(a) - far(b));
      let l = free.shift();
      if (!l) { k.lookers.push(l = this.looker()); this.openLooker(k, l); }
      went.push([l, key, at]);
    }
    for (const l of free) if (k.lookers.length > 1) { k.lookers.splice(k.lookers.indexOf(l), 1); this.relay.toMod(`g${l.v}`); }
    for (const [l, key, at] of went) {
      const again = l.at && [...this.around(at, NEAR).keys()].some((id) => !l.known.has(id)), first = !l.at;
      if (again) this.openLooker(k, l);
      const [x, y, z] = middleOf(at);
      this.relay.toMod(`m${l.v} ${JSON.stringify({ type: 'camera', dimension: OVERWORLD, x, y, z })}`);
      l.at = key;
      if (!again && !first) continue;
      const tiles = this.around(at, NEAR + WIDE);
      l.known = new Set(tiles.keys());
      await this.tellHashes(k, l, [...tiles.values()], true);
      if (this.open.get(k.id) !== k) return;
    }
  }

  visitors(k) {
    return [...this.seats.liveSockets().values()].filter((ws) => { const a = ws.deserializeAttachment(); return a.kept && a.place === k.id; });
  }

  // After who's live, or where they are, may have changed: a location nobody is at any more is let go in a while.
  look() {
    for (const k of this.open.values()) {
      if (this.visitors(k).length) {
        clearTimeout(k.linger);
        k.linger = 0;
      } else if (!k.linger) k.linger = setTimeout(() => { if (!this.visitors(k).length) this.close(k); else k.linger = 0; }, LINGER_MS);
    }
  }

  // Frames the mod sent one of these viewers.
  frames(v, bytes) {
    const k = this.byNumber(v);
    if (!k) { this.relay.toMod(`g${v}`); return; } // from before this object slept
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const now = [];
    for (let at = 0; at + 5 <= bytes.length;) {
      const kind = bytes[at], length = view.getUint32(at + 1);
      at += 5;
      if (at + length > bytes.length) break;
      if (kind === 1) {
        const s = readSection(bytes.slice(at, at + length)), old = k.fresh.get(keyOf(s));
        at += length;
        if (!k.copy || sameHash(old?.hash, s.hash)) continue;
        if (old) k.size -= old.frame.length;
        k.fresh.set(keyOf(s), s);
        k.size += s.frame.length;
        now.push(s);
        continue;
      } else if (!this.message(k, bytes.subarray(at, at + length))) return;
      at += length;
    }
    if (!now.length) return;
    for (const ws of this.visitors(k)) { const at = this.at.get(ws) || [0, 0, 0]; this.send(ws, now.filter((s) => nearTo(at, s))); }
    if (k.size > FLUSH_BYTES) this.flush(k);
    else k.timer ||= setTimeout(() => this.flush(k), FLUSH_MS);
  }

  // Returns false when this viewer is no use after all.
  message(k, bytes) {
    const type = /^\{"type":"([a-z_]+)"/.exec(new TextDecoder().decode(bytes.subarray(0, 40)))?.[1];
    if (type !== 'atlas' && type !== 'hello') return true;
    const m = JSON.parse(new TextDecoder().decode(bytes));
    if (type === 'hello') { k.center = m.demo && { x: m.demo.x, y: m.demo.y, z: m.demo.z }; return true; }
    if (k.copy?.atlas.url === m.url) return true;
    if (!k.copy || !k.copy.done) {
      // one that isn't there yet, or was only begun, with textures the server no longer has: a new one, with these
      if (k.center) this.ctx.waitUntil(this.begin(k, m).catch((err) => { console.error('liveview keeper:', err.message); this.fail(k); }));
      return !!k.center;
    }
    console.log(`liveview keeper: the server’s textures aren’t the ones ${k.id} was copied with; Admin → Liveview can copy it again`);
    this.fail(k);
    return false;
  }

  async begin(k, atlas) {
    const had = k.copy, copy = await this.capture.record(k.id, k.cfg.rev, atlas, k.center);
    if (this.open.get(k.id) !== k) return;
    k.copy = copy;
    k.begin?.(true);
    // the textures too, for when the server isn't there to ask
    this.ctx.waitUntil(this.capture.textures(atlas, k.cfg).catch((err) => console.error('liveview keeper: textures:', err.message)));
    if (!had) return;
    const there = this.visitors(k); // they were told of the last one
    this.close(k);
    for (const ws of there) this.ctx.waitUntil(this.seats.open(ws));
  }

  // The copy can't be used at this place while this mod is connected: those there are sent everything by the mod instead.
  fail(k) {
    if (this.open.get(k.id) !== k) return;
    this.bad.set(k.id, this.relay.modAt());
    k.begin?.(false);
    const there = this.visitors(k);
    this.close(k);
    for (const ws of there) this.ctx.waitUntil(this.seats.open(ws));
  }

  // Some of a copy's tiles have another number now: { "<x>.<z>": n }. Whoever's there and wasn't near enough to be sent what changed asks for them.
  numbered(id, edits) {
    const k = this.open.get(id);
    if (!k || !edits || !Object.keys(edits).length) return;
    // what isn't in the copy yet of those is sent again after it: the page goes by the last it heard
    const later = [...k.fresh.values()].filter((s) => edits[`${Math.floor(s.cx / TILE)}.${Math.floor(s.cz / TILE)}`]);
    for (const ws of this.visitors(k)) {
      this.relay.tell(ws, { type: 'edits', place: id, edits });
      this.send(ws, later.filter((s) => nearTo(this.at.get(ws) || [0, 0, 0], s)));
    }
  }

  // Into the copy, and then its tiles' numbers go up. What changes again meanwhile stays for the next time.
  flush(k) {
    clearTimeout(k.timer);
    k.timer = 0;
    k.flushing ??= this.save(k).finally(() => { k.flushing = null; });
    this.ctx.waitUntil(k.flushing);
    return k.flushing;
  }

  async save(k) {
    const kept = () => this.open.get(k.id) === k;
    try {
      while (k.fresh.size) {
        const rows = [...k.fresh.values()];
        const put = await this.stub(k).put(rows.map(({ empty, ...s }) => (empty ? { ...s, frame: null } : s)));
        for (const s of rows) {
          if (k.fresh.get(keyOf(s)) !== s) continue;
          k.fresh.delete(keyOf(s));
          k.size -= s.frame.length;
        }
        // (the numbers go up along with that, before anything is waited for: see welcome)
        this.numbered(k.id, await this.capture.edited(k.id, k.copy, put));
        // grown to all it may: from here on it's kept up, and no longer added to
        if (k.stores && !(await this.stores(k.cfg))) { k.stores = false; for (const ws of this.visitors(k)) if (!this.reaches(k, k.cfg, ws)) this.ctx.waitUntil(this.seats.open(ws)); }
        if (kept() && k.size < FLUSH_BYTES) break; // one that was let go of meanwhile puts in all it has
      }
    } catch (err) {
      console.error('liveview keeper:', err.message); // (the mod sends again what the copy turns out not to have)
    }
    if (k.fresh.size && kept()) k.timer ||= setTimeout(() => this.flush(k), FLUSH_MS);
  }

  close(k) {
    if (this.open.get(k.id) !== k) return;
    this.open.delete(k.id);
    k.begin?.(false);
    clearTimeout(k.linger);
    for (const l of k.lookers) this.relay.toMod(`g${l.v}`);
    const last = (k.copy ? this.flush(k) : Promise.resolve()).then(() => { if (this.closing.get(k.id) === last) this.closing.delete(k.id); });
    this.closing.set(k.id, last);
  }

  // The mod sent one away (it's struggling, or Liveview was turned off).
  refused(v) {
    const k = this.byNumber(v);
    if (k) this.close(k);
  }

  // The mod's connection ended, or another began.
  closeAll() {
    for (const k of [...this.open.values()]) this.close(k);
  }
}
