// What a Liveview page keeps of the world on this device, so that ground it has seen before is there at once: in memory while
// it's near, and in the browser's own database (IndexedDB) for the next visit. liveview.js draws from it straight away, and
// tells the mod what it has by each section's hash; from 2.27.0 the mod then only sends what's different.
//
// Sections are kept as the frames they came in (compressed, a few kilobytes), put together by 4x4 chunks to a tile, or the
// database would be asked for thousands of things at once. A tile belongs to one server, one dimension and one texture sheet:
// a frame says where on the sheet its textures are, so with another sheet it's of no use. What hasn't been looked at for the
// longest goes first once there's more than LIMIT.
//
// (The home page's visitors, and a server's own, don't need this: their ground comes as files the browser keeps by itself.)

export const TILE = 4; // columns along a tile's side
const LIMIT = 128 * 1024 * 1024; // on this device, for all servers together
const NEARBY = 48 * 1024 * 1024; // in memory, of what's no longer near
const DAYS = 21;
const SAVE_MS = 4000;
const AT_ONCE = 2; // tiles written down in one go: they're copied on the page's own thread, and more is a frame missed while flying
const DB = 'mcs-liveview';

const sectionOf = (cx, sy, cz) => `${cx},${sy},${cz}`;
const ask = (request) => new Promise((done, fail) => { request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error); });

let opened = null;
function database() {
  opened ??= new Promise((done, fail) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('tiles'); // id -> the frames, one after another, each after its length
      request.result.createObjectStore('about', { keyPath: 'id' }).createIndex('at', 'at'); // { id, scope, atlas, at, size }
    };
    request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); done(request.result); };
    request.onerror = () => fail(request.error);
    request.onblocked = () => fail(new Error('blocked'));
  });
  return opened;
}

// frames: Map of section -> Uint8Array. One block of bytes for the database, and back.
export function pack(frames) {
  let size = 0;
  for (const frame of frames.values()) size += 4 + frame.length;
  const out = new Uint8Array(size), view = new DataView(out.buffer);
  let at = 0;
  for (const frame of frames.values()) { view.setUint32(at, frame.length); out.set(frame, at + 4); at += 4 + frame.length; }
  return out;
}
export function unpack(bytes, frames = new Map()) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at + 4 <= bytes.length;) {
    const length = view.getUint32(at);
    const frame = bytes.slice(at + 4, at + 4 + length);
    at += 4 + length;
    if (frame.length !== length || length < 16) break;
    const head = new DataView(frame.buffer);
    const key = sectionOf(head.getInt32(2), head.getInt32(10), head.getInt32(6));
    if (!frames.has(key)) frames.set(key, frame); // (what has come since is newer)
  }
  return frames;
}

export class SectionCache {
  // scope: which server's world this is
  constructor(scope) {
    this.scope = scope;
    this.atlas = null;
    this.tiles = new Map(); // id -> { frames, loaded, loading, dirty (not written down), seen (only that it was looked at isn't), size, used }
    this.timer = 0;
    this.off = false; // no database here (a private window, or it's full): only what's in memory, then
  }

  // The texture sheet in use. Everything kept with another is no use.
  use(atlas) {
    if (atlas === this.atlas) return;
    this.save();
    this.atlas = atlas;
    this.tiles = new Map();
    this.tidy().catch(() => {});
  }

  id(dimension, tx, tz) { return `${this.scope}|${this.atlas}|${dimension}|${tx}.${tz}`; }

  tile(dimension, tx, tz) {
    const id = this.id(dimension, tx, tz);
    let tile = this.tiles.get(id);
    if (!tile) this.tiles.set(id, tile = { frames: new Map(), loaded: false, loading: null, dirty: false, seen: false, size: 0, used: 0 });
    tile.used = Date.now();
    return tile;
  }

  // A tile with whatever this device has of it.
  async load(dimension, tx, tz) {
    const tile = this.tile(dimension, tx, tz);
    if (tile.loaded) return tile;
    const id = this.id(dimension, tx, tz);
    tile.loading ??= (async () => {
      try {
        if (!this.off) {
          const bytes = await ask((await database()).transaction('tiles').objectStore('tiles').get(id));
          if (bytes) { unpack(bytes, tile.frames); tile.seen = true; this.soon(); }
        }
      } catch { this.off = true; }
      tile.size = [...tile.frames.values()].reduce((sum, frame) => sum + frame.length, 0);
      tile.loaded = true;
    })();
    await tile.loading;
    return tile;
  }

  get(dimension, cx, sy, cz) {
    return this.tiles.get(this.id(dimension, Math.floor(cx / TILE), Math.floor(cz / TILE)))?.frames.get(sectionOf(cx, sy, cz)) ?? null;
  }

  // A section as it is now. One with nothing in it is kept too: that there's nothing is as good to know.
  keep(dimension, cx, sy, cz, frame) {
    if (!this.atlas) return;
    const tile = this.tile(dimension, Math.floor(cx / TILE), Math.floor(cz / TILE)), key = sectionOf(cx, sy, cz);
    tile.size += frame.length - (tile.frames.get(key)?.length ?? 0);
    tile.frames.set(key, frame);
    tile.dirty = true;
    this.soon();
  }

  soon() { this.timer ||= setTimeout(() => { this.timer = 0; this.save(); }, SAVE_MS); }

  // Lets go of what isn't near any more, the longest ago first. near: whether a tile is, by its id.
  release(near) {
    let size = 0;
    for (const tile of this.tiles.values()) size += tile.size;
    if (size <= NEARBY) return;
    for (const [id, tile] of [...this.tiles].sort((a, b) => a[1].used - b[1].used)) {
      if (size <= NEARBY) break;
      if (tile.dirty || !tile.loaded || near(id)) continue;
      this.tiles.delete(id);
      size -= tile.size;
    }
  }

  // Writes down what's new. What was there of a tile that hasn't been read yet is read first, or it would be lost.
  async save() {
    clearTimeout(this.timer);
    this.timer = 0;
    const { scope, atlas } = this, now = Date.now();
    if (this.off || !atlas) return;
    const todo = [...this.tiles].filter(([, tile]) => tile.dirty || tile.seen);
    if (!todo.length) return;
    try {
      await Promise.all(todo.map(([id, tile]) => {
        if (tile.loaded) return null;
        const [tx, tz] = id.slice(id.lastIndexOf('|') + 1).split('.').map(Number);
        const dimension = id.slice(`${scope}|${atlas}|`.length, id.lastIndexOf('|'));
        return atlas === this.atlas ? this.load(dimension, tx, tz) : null;
      }));
      const db = await database();
      for (let i = 0; i < todo.length; i += AT_ONCE) {
        const tx = db.transaction(['tiles', 'about'], 'readwrite');
        const written = new Promise((done, fail) => { tx.oncomplete = done; tx.onabort = tx.onerror = () => fail(tx.error); });
        for (const [id, tile] of todo.slice(i, i + AT_ONCE)) {
          if (!tile.loaded) continue;
          if (tile.dirty) tx.objectStore('tiles').put(pack(tile.frames), id);
          tx.objectStore('about').put({ id, scope, atlas, at: now, size: tile.size + tile.frames.size * 4 });
          tile.dirty = tile.seen = false;
        }
        await written;
      }
    } catch { this.off = true; } // the device is full, most likely
  }

  // Once a visit: what's old, what's of a sheet this server doesn't use any more, and what there's no room for.
  async tidy() {
    const db = await database();
    const all = await ask(db.transaction('about').objectStore('about').index('at').getAll()); // oldest first
    let size = all.reduce((sum, a) => sum + a.size, 0);
    const gone = all.filter((a) => {
      if (size <= LIMIT && a.at > Date.now() - DAYS * 86400_000 && !(a.scope === this.scope && a.atlas !== this.atlas)) return false;
      size -= a.size;
      return true;
    });
    await remove(db, gone);
  }

  // This account may not watch this server any more: nothing of its world stays here.
  async forget() {
    this.tiles.clear();
    clearTimeout(this.timer);
    this.timer = 0;
    const db = await database();
    const all = await ask(db.transaction('about').objectStore('about').getAll());
    await remove(db, all.filter((a) => a.scope === this.scope));
  }
}

async function remove(db, gone) {
  if (!gone.length) return;
  const tx = db.transaction(['tiles', 'about'], 'readwrite');
  for (const { id } of gone) { tx.objectStore('tiles').delete(id); tx.objectStore('about').delete(id); }
  await new Promise((done, fail) => { tx.oncomplete = done; tx.onabort = tx.onerror = () => fail(tx.error); });
}

// "These I have", for the mod: 4, u16 viewer (the relay fills it in), u8 length and the dimension's name, i32 chunk x and z to count
// from, and for each section i16 x, y and z and its 8 bytes of hash. list: [cx, sy, cz, hash]; as many messages as it takes.
export function having(dimension, list, most = 4000) {
  const name = new TextEncoder().encode(dimension), out = [];
  for (let i = 0; i < list.length; i += most) {
    const some = list.slice(i, i + most), at = 4 + name.length + 8;
    const bytes = new Uint8Array(at + some.length * 14), view = new DataView(bytes.buffer);
    bytes[0] = 4; bytes[3] = name.length;
    bytes.set(name, 4);
    const [cx0, , cz0] = some[0];
    view.setInt32(4 + name.length, cx0); view.setInt32(8 + name.length, cz0);
    some.forEach(([cx, sy, cz, hash], n) => {
      const o = at + n * 14;
      view.setInt16(o, cx - cx0); view.setInt16(o + 2, sy); view.setInt16(o + 4, cz - cz0);
      bytes.set(hash, o + 6);
    });
    out.push(bytes);
  }
  return out;
}
