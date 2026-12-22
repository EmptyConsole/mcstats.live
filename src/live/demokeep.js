// The home page's Liveview without sending its world again and again (mod 2.25.0). The terrain around each location is in
// Cloudflare already: the copy (src/live/democopy.js). So a visitor on the real server is sent only what's alive from there,
// players and animals and what they do, and gets the ground they stand on from the copy's tiles, out of Cloudflare's cache.
//
// What keeps that true is one viewer of the relay's own for each location where someone is watching live. The mod is told
// what the copy has (a hash for each section around the location), sends the sections that are different, and after that each
// one that changes, once, however many are watching. Each goes to the visitors there at once, and into the copy within
// FLUSH_MS, so it's there for whoever comes next, live or not.
//
// A tile's address has the number of times it was changed in it (demo_copies[<place>].edits, { "<x>.<z>": n }), so it can still
// be cached for a year. A visitor is told the numbers when they go live, and sent what isn't in the tiles yet.
//
// Not done, and the mod sends a visitor everything as before, when: the mod is older; the page is (it says ?tiles=1); the
// location's copy isn't finished; or the game's textures have changed since the copy was made, which every section's drawing
// depends on. That last is only known once the mod has said which it has.
import { KEEP_V, openMessage } from './democonfig.js';
import { copyStub, readSection, TILE } from './democopy.js';

const FLUSH_MS = 30_000;
const FLUSH_BYTES = 2 * 1024 * 1024;
const LINGER_MS = 60_000; // kept going after the last visitor leaves, since the next is often close behind
const MAX_KEPT_PLACES = 16;

const keyOf = (s) => `${s.cx},${s.sy},${s.cz}`;
const tileOf = (s) => `${Math.floor(s.cx / TILE)}.${Math.floor(s.cz / TILE)}`;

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
    this.open = new Map(); // place id -> { v, rev, edits, atlas, fresh: key -> section, size, timer, linger }
    this.bad = new Map(); // place id -> the mod's connection (modAt) that turned out to have other textures
    this.closing = new Map(); // place id -> the last of what one that's been let go had to put in the copy
  }

  // Before a visitor is opened at a place: whether their terrain can come from the copy. What's needed for that is ready after.
  async ready(place) {
    const at = this.relay.modAt();
    if (this.bad.get(place.id) === at || !(await this.seats.can()).keeps) return false;
    if (this.open.has(place.id)) return true;
    await this.closing.get(place.id);
    const cfg = await this.seats.config();
    const copy = (await this.capture.copies())[place.id];
    const atlas = await this.ctx.storage.get('demo_atlas');
    if (!atlas || !copy?.done || copy.rev !== cfg?.rev) return false;
    if (this.open.has(place.id)) return true; // someone else got here meanwhile
    let v = KEEP_V;
    while ([...this.open.values()].some((k) => k.v === v)) v++;
    if (v >= KEEP_V + MAX_KEPT_PLACES || this.relay.modAt() !== at) return false;
    const k = { id: place.id, v, rev: copy.rev, edits: { ...copy.edits }, atlas: atlas.url, fresh: new Map(), size: 0, timer: 0, linger: 0 };
    this.open.set(place.id, k);
    this.relay.toMod(`o${JSON.stringify(openMessage(v, place, 'keep'))}`);
    this.ctx.waitUntil(this.tellHashes(k).catch((err) => { console.error('liveview keeper:', err.message); this.fail(k); }));
    return true;
  }

  async tellHashes(k) {
    const have = await this.stub(k).hashes();
    if (this.open.get(k.id) !== k) return;
    const out = new Uint8Array(4 + have.length);
    out[0] = 3; out[1] = k.v >> 8; out[2] = k.v & 255; out[3] = 1;
    out.set(have, 4);
    this.relay.toMod(out);
  }

  stub(k) {
    return copyStub(this.relay.env.RAW, this.relay.env.TENANT.id, `${k.id}:${k.rev}`);
  }

  // A visitor is being opened at a place that's ready: the tiles' numbers, and what's not in them yet. From here on they're
  // among those who are told of each change (visitors), so nothing may be waited for between the two.
  welcome(ws, place) {
    const k = this.open.get(place);
    clearTimeout(k.linger);
    k.linger = 0;
    this.relay.tell(ws, { type: 'tiles', place, v: k.rev, edits: k.edits });
    if (k.fresh.size) try { ws.send(batch([...k.fresh.values()].map((s) => s.frame))); } catch {}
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
    const k = [...this.open.values()].find((x) => x.v === v);
    if (!k) { this.relay.toMod(`g${v}`); return; } // from before this object slept
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const now = [];
    for (let at = 0; at + 5 <= bytes.length;) {
      const kind = bytes[at], length = view.getUint32(at + 1);
      at += 5;
      if (at + length > bytes.length) break;
      if (kind === 1) {
        const s = readSection(bytes.slice(at, at + length));
        const old = k.fresh.get(keyOf(s));
        if (old) k.size -= old.frame.length;
        k.fresh.set(keyOf(s), s);
        k.size += s.frame.length;
        now.push(s.frame);
      } else if (!this.message(k, bytes.subarray(at, at + length))) return;
      at += length;
    }
    if (!now.length) return;
    const out = batch(now);
    for (const ws of this.visitors(k)) try { ws.send(out); } catch {}
    if (k.size > FLUSH_BYTES) this.flush(k);
    else k.timer ||= setTimeout(() => this.flush(k), FLUSH_MS);
  }

  // Returns false when this viewer is no use after all.
  message(k, bytes) {
    if (!new TextDecoder().decode(bytes.subarray(0, 16)).startsWith('{"type":"atlas"')) return true;
    if (JSON.parse(new TextDecoder().decode(bytes)).url === k.atlas) return true;
    console.log(`liveview keeper: the server’s textures aren’t the ones ${k.id} was copied with; raise "rev" in home_demo to copy it afresh`);
    this.fail(k);
    return false;
  }

  // The copy can't be used at this place while this mod is connected: those there are sent everything by the mod instead.
  fail(k) {
    if (this.open.get(k.id) !== k) return;
    this.bad.set(k.id, this.relay.modAt());
    const there = this.visitors(k);
    this.close(k);
    for (const ws of there) this.ctx.waitUntil(this.seats.open(ws));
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
        await this.stub(k).put(rows.map(({ empty, ...s }) => (empty ? { ...s, frame: null } : s)));
        for (const s of rows) {
          if (k.fresh.get(keyOf(s)) !== s) continue;
          k.fresh.delete(keyOf(s));
          k.size -= s.frame.length;
        }
        // (the numbers here go up along with that, before anything is waited for: see welcome)
        for (const t of new Set(rows.map(tileOf))) k.edits[t] = (k.edits[t] || 0) + 1;
        await this.capture.edited(k.id, k.rev, k.edits);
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
    clearTimeout(k.linger);
    this.relay.toMod(`g${k.v}`);
    const last = this.flush(k).then(() => { if (this.closing.get(k.id) === last) this.closing.delete(k.id); });
    this.closing.set(k.id, last);
  }

  // The mod sent one away (it's struggling, or Liveview was turned off).
  refused(v) {
    for (const k of this.open.values()) if (k.v === v) this.close(k);
  }

  // The mod's connection ended, or another began.
  closeAll() {
    for (const k of [...this.open.values()]) this.close(k);
  }
}
