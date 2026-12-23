// The copy of the home page's server that visitors see while the real one's places are taken, or it can't be reached: the
// terrain around each location, as the mod drew it, and the game's textures it's drawn with. No players, animals,
// inventories or chest contents are ever in it.
//
// LiveCopy     a Durable Object for each location (and one for the textures) holding the terrain by section. Its rows are the
//              mod's own frames, already in the location's coordinates rather than the world's (mod/…/hub/Demo.java), so
//              where in the world it is isn't here to be found.
// DemoCapture  makes it: a viewer of the relay's own (src/live/liveview.js) that the mod shows round each location, from
//              the middle outward in square rings, waiting at each stop until everything around it has come. A location can
//              be visited once its first rings are in, and reaches as far as they do.
//
// It's made once, and what's built around a location after that is brought in whenever someone watches there live
// (src/live/demokeep.js). Its server's admins can have one made afresh on Admin → Liveview (src/live/places.js), and raising "rev" in
// the home_demo setting (src/live/democonfig.js) does it for all of them. Each time it's made it has another number (versionOf).
//
// A section says which part of the game's texture sheet (the atlas) each face is drawn from, so it's only right with the sheet it
// was made for, and another version of the mod or the game packs another sheet. So each copy names its own (atlas), the page
// draws it with that one, and one that's half made when the sheet changes is begun again rather than finished with another.
import { DurableObject } from 'cloudflare:workers';
import { CAPTURE_V, openMessage, OVERWORLD, RADIUS, SEATS } from './democonfig.js';

export const TILE = 4; // columns along a tile's side
export const KEPT_CHUNKS = 10; // around a location, what's kept up to date and a little over: the mod shows 8 at most
const VIEW_BLOCKS = 80; // the copy's edge is kept this far inside what was captured, so there's something to see from it
const MIN_RADIUS = 200; // a copy reaching less far than this isn't offered yet (unless that's as far as anyone may go)
const MAX_PLACE_BYTES = 300 * 1024 * 1024;
const FLUSH_BYTES = 1024 * 1024;
const STOP_MIN_MS = 2_500;
const STOP_MAX_MS = 60_000;
// The copy can wait and the server's players can't: while its ticks take this long (a tick has 50 ms), three times in a row,
// nothing is copied for a while. The mod sends visitors away over the same number.
const SLOW_MSPT = 45, SLOW_TIMES = 3;
const REST_MS = 10 * 60_000;
const ASSET_CHUNK = 1024 * 1024;
const EMPTY_BYTES = 30; // a section with nothing to draw compresses to less than this
const ASSET_NAMES = /[0-9a-f]{64}\.(?:png|json)/g;

export class LiveCopy extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS section (tx INTEGER, tz INTEGER, cx INTEGER, cz INTEGER, sy INTEGER, frame BLOB, PRIMARY KEY (tx, tz, cx, cz, sy)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS asset (name TEXT, part INTEGER, type TEXT, data BLOB, PRIMARY KEY (name, part)) WITHOUT ROWID;`);
    // the mod's own hash of what's in a section, from 2.25.0
    if (![...this.sql.exec("SELECT 1 FROM pragma_table_info('section') WHERE name = 'hash'")].length) this.sql.exec('ALTER TABLE section ADD COLUMN hash BLOB');
  }

  // [{ cx, cz, sy, frame, hash }]: hash is 8 bytes, or null from an older mod; frame null for a section with nothing to draw
  put(rows) {
    for (const r of rows) {
      this.sql.exec('INSERT OR REPLACE INTO section (tx, tz, cx, cz, sy, frame, hash) VALUES (?, ?, ?, ?, ?, ?, ?)',
        Math.floor(r.cx / TILE), Math.floor(r.cz / TILE), r.cx, r.cz, r.sy, r.frame, r.hash ?? null);
    }
  }

  // What's here around the location, for the mod to say what has changed since: for each section i16 x, y, z and its hash.
  hashes(reach = KEPT_CHUNKS) {
    const t = Math.ceil(reach / TILE);
    const rows = [...this.sql.exec('SELECT cx, sy, cz, hash FROM section WHERE tx BETWEEN ? AND ? AND tz BETWEEN ? AND ? AND hash IS NOT NULL', -t, t, -t, t)]
      .filter((r) => Math.abs(r.cx) <= reach && Math.abs(r.cz) <= reach);
    const out = new Uint8Array(rows.length * 14), view = new DataView(out.buffer);
    rows.forEach((r, i) => {
      view.setInt16(i * 14, r.cx); view.setInt16(i * 14 + 2, r.sy); view.setInt16(i * 14 + 4, r.cz);
      out.set(new Uint8Array(r.hash), i * 14 + 6);
    });
    return out;
  }

  // A tile's sections, as the relay would send them to a page: u8 kind 1, u32 length, frame, one after another.
  tile(tx, tz) {
    const frames = [...this.sql.exec('SELECT frame FROM section WHERE tx = ? AND tz = ? AND frame IS NOT NULL ORDER BY sy DESC', tx, tz)].map((r) => new Uint8Array(r.frame));
    const out = new Uint8Array(frames.reduce((n, f) => n + 5 + f.length, 0));
    const view = new DataView(out.buffer);
    let at = 0;
    for (const f of frames) {
      out[at] = 1;
      view.setUint32(at + 1, f.length);
      out.set(f, at + 5);
      at += 5 + f.length;
    }
    return out;
  }

  putAsset(name, type, bytes) {
    this.sql.exec('DELETE FROM asset WHERE name = ?', name);
    for (let at = 0, part = 0; at < bytes.length || !part; at += ASSET_CHUNK, part++) {
      this.sql.exec('INSERT INTO asset (name, part, type, data) VALUES (?, ?, ?, ?)', name, part, type, bytes.slice(at, at + ASSET_CHUNK));
    }
  }

  hasAsset(name) {
    return [...this.sql.exec('SELECT 1 FROM asset WHERE name = ? LIMIT 1', name)].length > 0;
  }

  asset(name) {
    const parts = [...this.sql.exec('SELECT type, data FROM asset WHERE name = ? ORDER BY part', name)];
    if (!parts.length) return null;
    const out = new Uint8Array(parts.reduce((n, p) => n + p.data.byteLength, 0));
    let at = 0;
    for (const p of parts) { out.set(new Uint8Array(p.data), at); at += p.data.byteLength; }
    return { type: parts[0].type, bytes: out };
  }

  size() {
    return this.sql.databaseSize;
  }

  async drop() {
    await this.ctx.storage.deleteAll();
  }
}

// raw: the Worker's own env. Named by the server first, so one server's copy can never be another's.
export const copyStub = (raw, server, what) => raw.LIVE_COPY.get(raw.LIVE_COPY.idFromName(`${server}:copy:${what}`));

// Which making of a location's copy this is: its LiveCopy object is named by it, and so is each tile's address, which is cached for a
// year. For a new one the seconds since 2026; the first ones went by the setting's "rev".
export const versionOf = (copy) => copy.v ?? copy.rev;
const newVersion = (old) => Math.max(Math.floor(Date.now() / 1000) - 1_767_225_600, old ? versionOf(old) + 1 : 0);

// A section as the mod sent it, taken apart: where it is (from the location), its hash if the mod put it in (flag 32), and the
// frame as a page is to have it, without that. empty: there's nothing in it to draw.
export function readSection(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const body = 16 + view.getUint16(14);
  let frame = bytes, hash = null;
  if (bytes[1] & 32) {
    hash = bytes.slice(body, body + 8);
    frame = new Uint8Array(bytes.length - 8);
    frame.set(bytes.subarray(0, body));
    frame.set(bytes.subarray(body + 8), body);
    frame[1] &= ~32;
  }
  return { cx: view.getInt32(2), cz: view.getInt32(6), sy: view.getInt32(10), frame, hash, empty: frame.length - body < EMPTY_BYTES };
}

// The stops around a location, middle first: ring after ring of a square grid, `step` columns apart. A viewer sees
// `half` columns each way whole from a stop.
export function captureStops(viewRadius, radius = RADIUS) {
  const half = Math.max(1, Math.floor(Math.sqrt((viewRadius * viewRadius + viewRadius) / 2)));
  const step = half * 2 + 1;
  const rings = Math.max(0, Math.ceil((radius + VIEW_BLOCKS - half * 16) / (step * 16)));
  const stops = [];
  for (let ring = 0; ring <= rings; ring++) {
    const at = [];
    for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) if (Math.max(Math.abs(i), Math.abs(j)) === ring) at.push([i, j]);
    // walked round rather than jumped about, so the chunks loaded for one stop serve the next
    at.sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]));
    at.forEach(([i, j], n) => stops.push({ ring, x: i * step * 16 + 0, z: j * step * 16 + 0, last: n === at.length - 1 }));
  }
  return { stops, reach: (ring) => Math.min(radius, (ring * step + half) * 16 - VIEW_BLOCKS) };
}

// Whether everything in a tile has been captured, so it will never change.
export const whole = (copy, tx, tz) => copy.done
  || Math.max(...[tx, tz].map((t) => Math.max(-t * TILE, t * TILE + TILE - 1))) * 16 <= copy.radius + VIEW_BLOCKS - 16;

// The heights to look from: the location's own, and one nearer the ground when that's too far off to be seen from there.
export function captureHeights(y) {
  if (y > 176) return [y, 100];
  if (y < 8) return [y, 150];
  return [y];
}

// Whether there's more of a copy to make: it isn't finished, or visitors may go further than when it was.
const wants = (copy, cfg) => !copy.done || (!copy.full && copy.radius < cfg.radius);
const fresh = (rev, old) => ({ rev, v: newVersion(old), stop: 0, ring: -1, radius: 0, done: false, bytes: 0 });

export class DemoCapture {
  constructor(relay, seats) {
    this.relay = relay;
    this.seats = seats;
    this.ctx = relay.ctx;
    this.run = null;
    this.work = Promise.resolve();
    this.all = null; // copies(), once read
  }

  // { <place id>: { rev, v, atlas: { url, meta, size }, stop, ring, radius, done, full, bytes, edits, center: { x, y, z } } }.
  // atlas: the textures it's drawn with; one from before that was kept has none, and is made again. full: it stopped where it
  // is because it was big enough. demo_atlas, beside it, is the last textures that were all fetched.
  // The one object, kept: the keeper of a place (demokeep.js) changes it too.
  async copies() {
    const saved = await this.ctx.storage.get('demo_copies');
    return (this.all ??= saved || {});
  }

  // Some of a copy's tiles were changed: { "<x>.<z>": how many times }, for their addresses.
  async edited(id, v, edits) {
    const all = await this.copies();
    if (!all[id] || versionOf(all[id]) !== v) return;
    all[id].edits = { ...edits };
    await this.ctx.storage.put('demo_copies', all);
  }

  async state() {
    const cfg = await this.seats.config();
    const have = await this.copies();
    const atlas = (await this.ctx.storage.get('demo_atlas')) || null;
    return {
      atlas,
      may: cfg?.may,
      places: (cfg?.places || []).map((p) => {
        const { id, name, yaw, pitch } = p, c = have[id];
        const ready = c?.atlas && c.rev === cfg.rev && c.radius >= Math.min(MIN_RADIUS, cfg.radius);
        return {
          id, name, ...(p.dimension !== OVERWORLD && { dimension: p.dimension }), ...(Number.isFinite(yaw) && { yaw }), ...(Number.isFinite(pitch) && { pitch }),
          // where it is, only once its server's admins said visitors may know: what everything the page has is measured from (mod/…/hub/Demo.java)
          ...(cfg.may.coordinates && { from: [p.x, p.y, p.z].map((n) => Math.floor(Math.floor(n) / 16) * 16) }),
          copy: ready ? { v: versionOf(c), atlas: c.atlas, radius: Math.min(c.radius, cfg.radius), done: !!c.done, ...(c.edits && { edits: c.edits }), ...c.center } : null,
        };
      }),
    };
  }

  // For Admin → Liveview: how far each location's copy is. old: the server's textures have changed since, so its live visitors are
  // sent the ground by the mod.
  async progress() {
    const cfg = await this.seats.config();
    const have = await this.copies();
    return Object.fromEntries((cfg?.places || []).filter((p) => p.dimension === OVERWORLD).map((p) => {
      const c = have[p.id]?.atlas && have[p.id].rev === cfg.rev ? have[p.id] : null;
      return [p.id, { radius: Math.min(c?.radius ?? 0, cfg.radius), done: !!c && !wants(c, cfg), old: this.relay.keep.bad.has(p.id) }];
    }));
  }

  // A location's copy is let go of, to be made again.
  async again(id) {
    if (this.run?.place.id === id) this.stop();
    this.relay.keep.bad.delete(id);
    await this.drop(id);
  }

  async drop(id) {
    const all = await this.copies(), c = all[id];
    if (!c) return;
    delete all[id];
    await this.ctx.storage.put('demo_copies', all);
    await copyStub(this.relay.env.RAW, this.relay.env.TENANT.id, `${id}:${versionOf(c)}`).drop();
  }

  // The locations, or how far anyone may go from one, changed: what's being made is begun again with them, and the copies of
  // locations that are gone go too.
  async changed() {
    this.stop();
    const cfg = await this.seats.config();
    if (!cfg) return;
    for (const id of Object.keys(await this.copies())) if (!cfg.ids.includes(id)) await this.drop(id);
  }

  async todo() {
    const cfg = await this.seats.config();
    if (!cfg?.live) return null;
    const have = await this.copies();
    // (only the overworld: a copy leaves out what no daylight reaches, which is all of the Nether and the End)
    const place = cfg.places.find((p) => p.dimension === OVERWORLD && (have[p.id]?.rev !== cfg.rev || !have[p.id].atlas || wants(have[p.id], cfg)));
    return place ? { cfg, place, have } : null;
  }

  // Starts, or goes on with, whatever is still to be captured. Asks the server to connect if it has to.
  async nudge() {
    if (this.run) {
      if (Date.now() - this.run.heard < STOP_MAX_MS) return;
      this.stop(); // nothing has come for a while: begin the stop again
    }
    // visitors first: it waits while more than half the places are taken
    if (this.seats.liveSockets().size > SEATS / 2) return;
    if (Date.now() < ((await this.ctx.storage.get('demo_rest')) || 0) || !(await this.todo()) || !(await this.seats.can()).ok) return;
    if (!this.relay.mod()) await this.relay.askMod(); // it starts when the mod is there (modUp)
    else await this.begin();
  }

  async begin() {
    if (this.run) return;
    const next = await this.todo();
    if (!next || !this.relay.mod() || !(await this.seats.can()).ok || Date.now() < ((await this.ctx.storage.get('demo_rest')) || 0) || this.run) return;
    const { cfg, place, have } = next;
    const had = have[place.id];
    const kept = had?.atlas && had.rev === cfg.rev ? { ...had, done: false } : fresh(cfg.rev, had);
    this.run = {
      place, radius: cfg.radius, kept, plan: null, height: 0, heights: captureHeights(place.y), oy: Math.floor(place.y / 16) * 16,
      rows: [], size: 0, heard: Date.now(), stopAt: 0, quiet: 0, slow: 0, ready: false,
    };
    this.relay.toMod(`o${JSON.stringify(openMessage(CAPTURE_V, place, cfg.radius, 'copy'))}`);
    console.log(`liveview copy: capturing ${place.id} from stop ${kept.stop}`);
  }

  stop() {
    if (!this.run) return;
    this.run = null;
    this.relay.toMod(`g${CAPTURE_V}`);
  }

  // The server closed: nothing of its world is kept.
  async forget() {
    this.run = null;
    const { RAW, TENANT } = this.relay.env;
    const all = await this.copies();
    this.all = null;
    for (const [id, c] of Object.entries(all)) await copyStub(RAW, TENANT.id, `${id}:${versionOf(c)}`).drop();
    if (await this.ctx.storage.get('demo_atlas')) await copyStub(RAW, TENANT.id, 'textures').drop();
    await this.ctx.storage.delete(['demo_copies', 'demo_atlas']);
  }

  // Frames the mod sent this viewer: the same as a page gets.
  frames(bytes) {
    if (!this.run) { this.relay.toMod(`g${CAPTURE_V}`); return; } // from before this object slept
    this.run.heard = Date.now();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let at = 0; at + 5 <= bytes.length;) {
      const kind = bytes[at], length = view.getUint32(at + 1);
      at += 5;
      if (at + length > bytes.length) break;
      if (kind === 1) this.section(bytes.slice(at, at + length));
      else this.message(bytes.subarray(at, at + length));
      at += length;
    }
  }

  section(frame) {
    const run = this.run;
    const { empty, ...row } = readSection(frame);
    if (empty) {
      // only near the location is it worth remembering that there's nothing: that's what is asked about again (demokeep.js)
      if (!row.hash || Math.abs(row.cx) > KEPT_CHUNKS || Math.abs(row.cz) > KEPT_CHUNKS) return;
      row.frame = null;
    }
    run.rows.push(row);
    run.size += frame.length;
    if (run.size >= FLUSH_BYTES) this.flush();
  }

  flush() {
    const run = this.run;
    const rows = run.rows;
    if (!rows.length) return;
    run.kept.bytes += run.size;
    run.rows = [];
    run.size = 0;
    const to = copyStub(this.relay.env.RAW, this.relay.env.TENANT.id, `${run.place.id}:${versionOf(run.kept)}`);
    this.work = this.work.then(() => to.put(rows)).catch((err) => { run.failed = true; console.error('liveview copy:', err.message); });
  }

  message(bytes) {
    const run = this.run;
    // only a few kinds matter here; the rest (players, animals) is dropped unread
    const head = new TextDecoder().decode(bytes.subarray(0, 40));
    const type = /^\{"type":"([a-z_]+)"/.exec(head)?.[1];
    if (type !== 'hello' && type !== 'atlas' && type !== 'status' && type !== 'assets_error') return;
    const m = JSON.parse(new TextDecoder().decode(bytes));
    if (type === 'hello') {
      run.plan = captureStops(m.view.cameraChunkRadius, run.radius);
      run.kept.center = { x: m.demo.x, y: m.demo.y, z: m.demo.z };
    } else if (type === 'atlas') {
      if (!run.ready) this.ctx.waitUntil(this.textures(m).then(() => this.drawnWith(run, m)).then(() => { if (this.run === run) { run.ready = true; this.go(); } }).catch((err) => { console.error('liveview copy: textures:', err.message); this.stop(); }));
    } else if (type === 'assets_error') {
      this.stop();
    } else if (type === 'status' && (run.slow = m.mspt > SLOW_MSPT ? run.slow + 1 : 0) >= SLOW_TIMES) {
      console.log(`liveview copy: the server is busy (${m.mspt} ms a tick), so ${run.place.id} waits`);
      this.ctx.waitUntil(this.ctx.storage.put('demo_rest', Date.now() + REST_MS));
      this.stop();
    } else if (run.ready && run.stopAt) {
      const been = Date.now() - run.stopAt;
      if (been < STOP_MIN_MS) return;
      run.quiet = m.pending === 0 ? run.quiet + 1 : 0;
      if (run.quiet >= 2 || been > STOP_MAX_MS) this.ctx.waitUntil(this.arrived());
    }
  }

  // The textures and models the pages draw with, once for all locations.
  async textures(atlas) {
    const have = await this.ctx.storage.get('demo_atlas');
    if (have?.url === atlas.url && have.meta === atlas.meta) return;
    const to = copyStub(this.relay.env.RAW, this.relay.env.TENANT.id, 'textures');
    const seen = new Set();
    const get = async (name) => {
      if (seen.has(name)) return null;
      seen.add(name);
      const got = await this.relay.getAsset(name);
      if (!got.bytes) { if (got.missing) return null; throw new Error('the server did not answer'); }
      await to.putAsset(name, got.type, got.bytes);
      if (this.run) this.run.heard = Date.now();
      return got;
    };
    await get(atlas.url.split('/').pop());
    const meta = await get(atlas.meta.split('/').pop());
    const names = [...new Set(new TextDecoder().decode(meta.bytes).match(ASSET_NAMES) || [])];
    for (let i = 0; i < names.length; i += 16) await Promise.all(names.slice(i, i + 16).map(get));
    await this.ctx.storage.put('demo_atlas', { url: atlas.url, meta: atlas.meta, size: atlas.size });
  }

  // What this copy is drawn with, before any of it is asked for. One begun with other textures can't be gone on with.
  async drawnWith(run, { url, meta, size }) {
    if (this.run !== run) return;
    if (run.kept.atlas && run.kept.atlas.url !== url) {
      console.log(`liveview copy: the server's textures changed, so ${run.place.id} is begun again`);
      const { rev, center } = run.kept;
      run.kept = { ...fresh(rev, run.kept), center };
      run.rows = [];
      run.size = 0;
    }
    run.kept.atlas = { url, meta, size };
    await this.save(); // (its number too, so that what's put in it now is found again)
  }

  go() {
    const run = this.run;
    const at = run.plan.stops[run.kept.stop];
    if (!at) return this.ctx.waitUntil(this.finish());
    run.stopAt = Date.now();
    run.quiet = 0;
    this.relay.toMod(`m${CAPTURE_V} ${JSON.stringify({ type: 'camera', dimension: OVERWORLD, x: at.x + 8, y: run.heights[run.height] - run.oy, z: at.z + 8 })}`);
    return undefined;
  }

  async arrived() {
    const run = this.run;
    if (!run || !run.stopAt) return;
    run.stopAt = 0;
    this.flush();
    if (++run.height < run.heights.length) return this.go();
    run.height = 0;
    await this.work;
    if (this.run !== run) return;
    if (run.failed) return this.stop();
    const at = run.plan.stops[run.kept.stop];
    run.kept.stop++;
    if (at.last) {
      run.kept.ring = at.ring;
      run.kept.radius = run.plan.reach(at.ring);
      if (run.kept.bytes > MAX_PLACE_BYTES) { run.kept.stop = run.plan.stops.length; run.kept.full = true; } // big enough: it reaches as far as this
    }
    await this.save();
    if (this.seats.liveSockets().size > SEATS / 2) return this.stop();
    return this.go();
  }

  async save(change = {}) {
    const run = this.run;
    const all = await this.copies();
    const old = all[run.place.id];
    all[run.place.id] = Object.assign(run.kept, change);
    await this.ctx.storage.put('demo_copies', all);
    if (old && versionOf(old) !== versionOf(run.kept)) await copyStub(this.relay.env.RAW, this.relay.env.TENANT.id, `${run.place.id}:${versionOf(old)}`).drop();
  }

  async finish() {
    // (every ring there is has been seen, even when going further than last time took no more of them)
    await this.save({ done: true, ...(!this.run.kept.full && { radius: this.run.radius }) });
    console.log(`liveview copy: ${this.run.place.id} is done, ${Math.round(this.run.kept.bytes / 1048576)} MB out to ${this.run.kept.radius} blocks`);
    this.stop();
    await this.begin();
  }
}
