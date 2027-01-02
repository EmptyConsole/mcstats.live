// GET /api/discord/head/<uuid>.png[?n=<name>]: a player's face (with the hat layer), 64×64, for webhook avatars and
// embed thumbnails. Discord fetches these itself, so unlike the dashboard's skins they need no sign-in. It says
// nothing about which servers that player plays on (skins are public at Mojang anyway). Made from the same cached
// skin the dashboard's player pages use (src/pages/mcassets.js).
//
// A Mojang uuid (version 4) is looked up by uuid only, and the name is ignored: when Mojang is busy it asks mirrors
// by the same uuid. An offline-mode server's uuids (version 3, made from the name) mean nothing to Mojang, so then
// the face is looked up by the name, as the dashboard does; without one it's the default face.
import { serveSkin } from '../pages/mcassets.js';
import { encodePng } from './png.js';

const SIZE = 64;
const NAME_RE = /^[A-Za-z0-9_]{1,16}$/;

export async function serveHead(env, uuid, name = null) {
  if (!/^[0-9a-f]{32}$/.test(uuid)) return new Response('Not found', { status: 404 });
  const byName = uuid[12] !== '4' && NAME_RE.test(name || '') ? name : null;
  const cache = caches.default;
  // v4: faces cached before may be wrong (someone else's, or the default face for an offline-mode uuid)
  const key = new Request(`https://mcstats-cache.invalid/discord-head/v4/${uuid}${byName ? `/${byName.toLowerCase()}` : ''}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  const skin = byName ? await serveSkin(env, byName, null) : await serveSkin(env, null, uuid);
  let png = null;
  if (skin.ok) {
    try {
      png = await face(new Uint8Array(await skin.arrayBuffer()));
    } catch (err) {
      console.error('discord head:', err.message);
    }
  }
  if (!png) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
  const res = new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
  await cache.put(key, res.clone());
  return res;
}

// The 8×8 face at (8, 8) with the hat at (40, 8) over it, scaled up to 64×64.
export async function face(bytes) {
  const img = await decodePng(bytes);
  if (!img || img.width < 64 || img.height < 32) return null;
  // Like the game: an old 64×32 skin's hat layer counts only if some of it is see-through. Otherwise it's
  // leftover paint (Notch's skin has it solid black) and would cover the whole face.
  let hatLayer = img.height >= 64;
  for (let y = 0; y < 16 && !hatLayer; y++) for (let x = 32; x < 64 && !hatLayer; x++) if (img.pixel(x, y)[3] < 128) hatLayer = true;
  const out = new Uint8Array(SIZE * SIZE * 4);
  const scale = SIZE / 8;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const base = img.pixel(8 + x, 8 + y);
      const hat = img.pixel(40 + x, 8 + y);
      const a = hatLayer ? hat[3] / 255 : 0;
      const px = [0, 1, 2].map((i) => Math.round(hat[i] * a + base[i] * (1 - a))).concat(255);
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) out.set(px, ((y * scale + dy) * SIZE + (x * scale + dx)) * 4);
      }
    }
  }
  return encodePng(SIZE, SIZE, out);
}

// ---- just enough PNG: 8-bit RGB or RGBA (or palette), not interlaced, which is what skins are ----

const readU32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

async function inflate(data) {
  const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function decodePng(b) {
  if (b.length < 33 || readU32(b, 0) !== 0x89504e47) return null;
  let i = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0, palette = null, trns = null;
  const idat = [];
  while (i + 8 <= b.length) {
    const len = readU32(b, i);
    const kind = String.fromCharCode(...b.subarray(i + 4, i + 8));
    const data = b.subarray(i + 8, i + 8 + len);
    if (kind === 'IHDR') { width = readU32(data, 0); height = readU32(data, 4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === 'PLTE') palette = data;
    else if (kind === 'tRNS') trns = data;
    else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    i += 12 + len;
  }
  const channels = { 2: 3, 6: 4, 3: 1, 0: 1, 4: 2 }[type];
  // Item textures in the client jar are often 4-bit palettes (the nether star, emerald, TNT).
  if (![1, 2, 4, 8].includes(depth) || interlace || !channels || width > 1024 || height > 1024) return null;
  if ((type === 2 || type === 6) && depth !== 8) return null;
  const joined = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
  let at = 0;
  for (const d of idat) { joined.set(d, at); at += d.length; }
  const raw = await inflate(joined);
  const rowBytes = Math.ceil(width * channels * depth / 8);
  const bpp = Math.max(1, Math.ceil(channels * depth / 8));
  const packed = new Uint8Array(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (rowBytes + 1)];
    const line = raw.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= bpp ? packed[y * rowBytes + x - bpp] : 0;
      const up = y ? packed[(y - 1) * rowBytes + x] : 0;
      const ul = y && x >= bpp ? packed[(y - 1) * rowBytes + x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += left;
      else if (f === 2) v += up;
      else if (f === 3) v += (left + up) >> 1;
      else if (f === 4) {
        const p = left + up - ul, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - ul);
        v += pa <= pb && pa <= pc ? left : pb <= pc ? up : ul;
      }
      packed[y * rowBytes + x] = v & 255;
    }
  }
  const sample = (x, y, ch) => {
    const bit = (x * channels + ch) * depth;
    const byte = packed[y * rowBytes + (bit >> 3)];
    const rawV = (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
    if (type === 3 || depth === 8) return rawV;
    if (depth === 4) return rawV * 17;
    if (depth === 2) return rawV * 85;
    return rawV ? 255 : 0;
  };
  const pixel = (x, y) => {
    if (type === 6) return [sample(x, y, 0), sample(x, y, 1), sample(x, y, 2), sample(x, y, 3)];
    if (type === 2) {
      const rgb = [sample(x, y, 0), sample(x, y, 1), sample(x, y, 2)];
      const transparent = trns && trns.length >= 6 && depth === 8
        && rgb[0] === (trns[0] << 8 | trns[1]) && rgb[1] === (trns[2] << 8 | trns[3]) && rgb[2] === (trns[4] << 8 | trns[5]);
      return [...rgb, transparent ? 0 : 255];
    }
    if (type === 0) {
      const v = sample(x, y, 0);
      // Greyscale textures (the grass overlay) mark one shade transparent in tRNS.
      const transparent = trns && trns.length >= 2 && depth === 8 && v === (trns[0] << 8 | trns[1]);
      return [v, v, v, transparent ? 0 : 255];
    }
    if (type === 4) return [sample(x, y, 0), sample(x, y, 0), sample(x, y, 0), sample(x, y, 1)];
    const c = sample(x, y, 0);
    return palette ? [palette[c * 3], palette[c * 3 + 1], palette[c * 3 + 2], trns && c < trns.length ? trns[c] : 255] : [0, 0, 0, 0];
  };
  return { width, height, pixel };
}

export const _test = { decodePng, encodePng, face };
