// Turns a section of the world, as the mod sends it, into the arrays the graphics card draws from (liveview.js handleFrame).
//
// It's the slow part of terrain, a few milliseconds a section, and hundreds come at once when a page opens or flies somewhere
// new. On the page's own thread nothing else moves meanwhile, players least of all, so it runs in a worker or two: this file
// is both the worker (at the bottom) and what the page asks (Mesher). Without workers it does the same on the page.
//
// A frame: u8 1, u8 flags, i32 chunk x, i32 chunk z, i32 section y, u16 length and the dimension's name, [8 bytes of the
// section's hash], and then the section, compressed or not (mod/PROTOCOL.md).

export const FLAGS = { ZIP: 1, LIGHT: 2, LITTLE: 4, SHADED: 8, COMPACT: 16, HASH: 32 };

const NAME = 'liveview-meshing'; // the worker's: how this file knows that's what it is
const decoder = new TextDecoder();

// What a frame says it is, without opening it; null when it isn't one.
export function readHead(frame) {
  const bytes = frame instanceof Uint8Array ? frame : new Uint8Array(frame);
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16 || bytes[0] !== 1) return null;
  const flags = bytes[1], length = head.getUint16(14);
  const hashAt = flags & FLAGS.HASH ? 16 + length : -1;
  const body = 16 + length + (hashAt < 0 ? 0 : 8);
  if (body > bytes.length) return null;
  return { flags, cx: head.getInt32(2), cz: head.getInt32(6), sy: head.getInt32(10), dimension: decoder.decode(bytes.subarray(16, 16 + length)), hashAt, body };
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Minecraft-style fixed face light: top 1.0, bottom 0.5, north/south 0.8, east/west 0.6.
function shadeOf(q, stride, o = 0) {
  const s1 = o + stride, s2 = o + stride * 2;
  const ax = q[s1] - q[o], ay = q[s1 + 1] - q[o + 1], az = q[s1 + 2] - q[o + 2];
  const bx = q[s2] - q[o], by = q[s2 + 1] - q[o + 1], bz = q[s2 + 2] - q[o + 2];
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  const len = Math.hypot(nx, ny, nz) || 1;
  const x = Math.abs(nx / len), y = ny / len, z = Math.abs(nz / len);
  if (y > 0.5) return 1.0;
  if (y < -0.5) return 0.5;
  return x > z ? 0.6 : 0.8;
}

// cells: { size, count, translucent }: the texture sheet's size, how many 16-pixel cells it has along a side, and which of them
// can be seen through. Returns { count (vertices), parts: [solid, see-through], tops, rest }: rest is what comes after the
// vertices (what gives off particles, and chests), which the page reads itself. A part's tint and light are bytes, four to a vertex
// (the graphics card wants them in fours): tint r g b of 255, light sky and block times 16.
export function build(raw, flags, cells) {
  const data = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const count = data.getUint32(0);
  // Flag 2: each vertex also carries sky and block light (10 floats); older frames are 8 floats and fully lit.
  const stride = (flags & FLAGS.LIGHT) ? 10 : 8;
  // Flag 16: rounded, and a byte of every vertex at a time, 15 a vertex (FrameCodec.compact). Older mods send it to landing page demos only.
  const packed = (flags & FLAGS.COMPACT) !== 0;
  const rest = raw.slice(4 + count * (packed ? 15 : stride * 4));
  if (count === 0) return { count, parts: [], tops: new Float32Array(0), rest };
  // Flag 4: vertex floats are little-endian and can be viewed in place (raw starts at offset 0, so +4 is aligned).
  let f;
  if (packed) {
    f = new Float32Array(count * 10);
    const b = raw.subarray(4, 4 + count * 15);
    for (let i = 0, o = 0; i < count; i++, o += 10) {
      for (let k = 0; k < 3; k++) f[o + k] = ((b[count * k * 2 + i] << 8) | b[count * (k * 2 + 1) + i]) / 2048 - 8;
      for (let k = 3; k < 5; k++) f[o + k] = ((b[count * k * 2 + i] << 8) | b[count * (k * 2 + 1) + i]) / 32768;
      for (let k = 5; k < 8; k++) f[o + k] = b[count * (k + 5) + i] / 255;
      f[o + 8] = b[count * 13 + i] / 16; f[o + 9] = b[count * 14 + i] / 16;
    }
  } else if ((flags & FLAGS.LITTLE) && (raw.byteOffset + 4) % 4 === 0) {
    f = new Float32Array(raw.buffer, raw.byteOffset + 4, count * stride);
  } else {
    f = new Float32Array(count * stride);
    for (let i = 0; i < f.length; i++) f[i] = data.getFloat32(4 + i * 4, (flags & FLAGS.LITTLE) !== 0);
  }
  const quads = count / 4;
  const side = new Uint8Array(quads);
  const used = [0, 0];
  const qs = stride * 4;
  // Up-facing quads as [minX, minZ, maxX, maxZ, y] in section coordinates, for liveview.js surfaceAt.
  const tops = [];
  for (let q = 0; q < quads; q++) {
    const o = q * qs, s1 = o + stride, s2 = o + stride * 2;
    const ax = f[s1] - f[o], ay = f[s1 + 1] - f[o + 1], az = f[s1 + 2] - f[o + 2];
    const bx = f[s2] - f[o], by = f[s2 + 1] - f[o + 1], bz = f[s2 + 2] - f[o + 2];
    const ny = az * bx - ax * bz, len = Math.hypot(ay * bz - az * by, ny, ax * by - ay * bx) || 1;
    if (ny / len <= 0.5) continue;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, y = -Infinity;
    for (let v = 0; v < 4; v++) {
      const b = o + v * stride;
      x0 = Math.min(x0, f[b]); x1 = Math.max(x1, f[b]); z0 = Math.min(z0, f[b + 2]); z1 = Math.max(z1, f[b + 2]); y = Math.max(y, f[b + 1]);
    }
    if (x1 - x0 > 0.01 && z1 - z0 > 0.01) tops.push(x0, z0, x1, z1, y);
  }
  const { size, count: along, translucent } = cells;
  const cell = (at) => Math.min(along - 1, Math.max(0, Math.floor(at * size / 16)));
  for (let q = 0; q < quads; q++) {
    const o = q * qs;
    const ou = f[o + 3], ov = f[o + 4];
    const u = ou + Math.sign(f[o + 2 * stride + 3] - ou) * 0.5 / size, v = ov + Math.sign(f[o + 2 * stride + 4] - ov) * 0.5 / size;
    side[q] = translucent[cell(v) * along + cell(u)] ? 1 : 0;
    used[side[q]]++;
  }
  const parts = used.map((n) => ({ n: 0, pos: new Float32Array(n * 12), uv: new Float32Array(n * 8), tint: new Uint8ClampedArray(n * 16), light: new Uint8ClampedArray(n * 16), origin: new Float32Array(n * 8) }));
  for (let q = 0; q < quads; q++) {
    const o = q * qs;
    const part = parts[side[q]];
    const k = part.n++;
    // Flag 8: the server already baked vanilla face shading (and each element's shade flag) into the color.
    const shade = (flags & FLAGS.SHADED) ? 1 : shadeOf(f, stride, o);
    const ou = f[o + 3], ov = f[o + 4];
    for (let v = 0; v < 4; v++) {
      const b = o + v * stride, w = k * 4 + v;
      part.pos[w * 3] = f[b]; part.pos[w * 3 + 1] = f[b + 1]; part.pos[w * 3 + 2] = f[b + 2];
      part.uv[w * 2] = f[b + 3]; part.uv[w * 2 + 1] = f[b + 4];
      part.tint[w * 4] = f[b + 5] * shade * 255; part.tint[w * 4 + 1] = f[b + 6] * shade * 255; part.tint[w * 4 + 2] = f[b + 7] * shade * 255;
      part.light[w * 4] = (stride === 10 ? f[b + 8] : 15) * 16; part.light[w * 4 + 1] = stride === 10 ? f[b + 9] * 16 : 0;
      part.origin[w * 2] = ou; part.origin[w * 2 + 1] = ov;
    }
  }
  return { count, parts, tops: new Float32Array(tops), rest };
}

// The whole of it for one frame; null when it isn't one. key: which texture sheet it's for.
export async function buildFrame(frame, cells) {
  const head = readHead(frame);
  if (!head) return null;
  const body = new Uint8Array(frame).subarray(head.body);
  const built = build(head.flags & FLAGS.ZIP ? await inflate(body) : body.slice(), head.flags, cells);
  built.key = cells.key;
  return built;
}

const buffersOf = (built) => [built.rest.buffer, built.tops.buffer, ...built.parts.flatMap((p) => [p.pos, p.uv, p.tint, p.light, p.origin].map((a) => a.buffer))];

// The page's side: hands frames to the workers, and gets them back built.
export class Mesher {
  constructor() {
    this.jobs = new Map(); // id -> { frame, done }
    this.next = 1;
    this.cells = null; // { key, size, count, translucent } of the texture sheet in use
    this.workers = [];
    if (typeof Worker === 'undefined') return;
    try {
      const many = (navigator.hardwareConcurrency || 2) > 4 ? 2 : 1;
      for (let i = 0; i < many; i++) {
        const w = new Worker(new URL('./meshing.js', import.meta.url), { type: 'module', name: NAME });
        w.onmessage = ({ data }) => { const job = this.jobs.get(data.id); this.jobs.delete(data.id); job?.done(data.built); };
        w.onerror = () => this.alone();
        this.workers.push(w);
      }
    } catch { this.alone(); }
  }

  // The workers can't be had: what they were asked, and everything after, is done here.
  alone() {
    for (const w of this.workers) w.terminate();
    this.workers = [];
    const jobs = [...this.jobs.values()];
    this.jobs.clear();
    for (const { frame, done } of jobs) buildFrame(frame, this.cells).then(done, () => done(null));
  }

  use(key, size, count, translucent) {
    this.cells = { key, size, count, translucent };
    for (const w of this.workers) w.postMessage({ cells: this.cells });
  }

  // Resolves to the section, built for the texture sheet in use now, or to null when it can't be read.
  build(frame) {
    if (!this.workers.length) return buildFrame(frame, this.cells).catch(() => null);
    return new Promise((done) => {
      const id = this.next++;
      this.jobs.set(id, { frame, done });
      this.workers[id % this.workers.length].postMessage({ id, frame });
    });
  }
}

if (globalThis.name === NAME && typeof document === 'undefined') {
  let cells = null;
  globalThis.onmessage = async ({ data }) => {
    if (data.cells) { cells = data.cells; return; }
    let built = null;
    try { built = await buildFrame(data.frame, cells); } catch { /* it's left out */ }
    globalThis.postMessage({ id: data.id, built }, built ? buffersOf(built) : []);
  };
}
