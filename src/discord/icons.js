// The bot's custom emoji, taken from Minecraft's own item and block textures (the same client jar the
// dashboard already reads, src/pages/mcassets.js). Scaled up with nearest-neighbour so the pixels stay the
// game's pixels. Nothing here is drawn by hand.
import { readFromJar } from '../pages/mcassets.js';
import { decodePng } from './head.js';
import { encodePng } from './png.js';

const VERSION = '26.2';
const SIZE = 128;
// name -> jar paths to try, in order. Faces are cropped off a mob or player texture.
const ICONS = {
  mcstats: ['textures/block/grass_block_side.png'],
  grass: ['textures/block/grass_block_side.png'],
  player: { face: 'textures/entity/player/wide/steve.png', x: 8, y: 8, hatX: 40, hatY: 8 },
  clock: ['textures/item/clock_00.png', 'textures/item/clock.png'],
  sword: ['textures/item/iron_sword.png'],
  // 26.2 has no flat skull item; the skeleton skull is this face on the mob texture.
  skull: { face: 'textures/entity/skeleton/skeleton.png', x: 8, y: 8 },
  star: ['textures/item/nether_star.png'],
  compass: ['textures/item/compass_16.png', 'textures/item/compass_00.png', 'textures/item/compass.png'],
  diamond: ['textures/item/diamond.png'],
  book: ['textures/item/book.png', 'textures/item/writable_book.png'],
  emerald: ['textures/item/emerald.png'],
  bow: ['textures/item/bow.png'],
  tnt: ['textures/block/tnt_side.png', 'textures/item/tnt.png'],
};

export function iconNames() {
  return Object.keys(ICONS);
}

async function jarPng(version, path) {
  const bytes = await readFromJar(version, `assets/minecraft/${path}`);
  return bytes ? decodePng(bytes) : null;
}

async function first(version, paths) {
  for (const path of paths) {
    const img = await jarPng(version, path);
    if (img) return img;
  }
  return null;
}

// Nearest-neighbour scale onto a SIZE×SIZE canvas, centred if the source isn't square.
async function fitted(img) {
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  const side = Math.max(img.width, img.height);
  const ox = Math.floor((SIZE - Math.round(img.width * SIZE / side)) / 2);
  const oy = Math.floor((SIZE - Math.round(img.height * SIZE / side)) / 2);
  const dw = Math.round(img.width * SIZE / side);
  const dh = Math.round(img.height * SIZE / side);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(img.width - 1, Math.floor(x * img.width / dw));
      const sy = Math.min(img.height - 1, Math.floor(y * img.height / dh));
      const px = img.pixel(sx, sy);
      rgba.set(px, ((oy + y) * SIZE + (ox + x)) * 4);
    }
  }
  return encodePng(SIZE, SIZE, rgba);
}

// An 8×8 face off a mob or player texture, with the hat layer on top when there is one.
async function faceCrop(version, spec) {
  const img = await jarPng(version, spec.face);
  if (!img || img.width < spec.x + 8 || img.height < spec.y + 8) return null;
  const rgba = new Uint8Array(8 * 8 * 4);
  const hat = spec.hatX != null && img.width >= spec.hatX + 8 && img.height >= spec.hatY + 8;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const base = img.pixel(spec.x + x, spec.y + y);
      let px = base;
      if (hat) {
        const over = img.pixel(spec.hatX + x, spec.hatY + y);
        const a = over[3] / 255;
        px = [0, 1, 2].map((i) => Math.round(over[i] * a + base[i] * (1 - a)));
        px.push(Math.max(base[3], over[3]));
      }
      rgba.set(px, (y * 8 + x) * 4);
    }
  }
  return fitted({ width: 8, height: 8, pixel: (x, y) => rgba.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4) });
}

// 128×128 PNG of one icon, or null.
export async function renderIcon(name, version = VERSION) {
  const spec = ICONS[name];
  if (!spec) return null;
  if (spec.face) return faceCrop(version, spec);
  const img = await first(version, spec);
  return img ? fitted(img) : null;
}

export async function serveIcon(env, name) {
  if (!ICONS[name]) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
  const version = env.MC_VERSION || VERSION;
  const cache = caches.default;
  const key = new Request(`https://mcstats-cache.invalid/discord-icon/${version}/${name}`);
  try {
    const hit = await cache.match(key);
    if (hit) return hit;
  } catch { /* draw it */ }
  let png = null;
  try { png = await renderIcon(name, version); } catch (err) { console.error('discord icon:', err.message); }
  if (!png) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
  const res = new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
  try { await cache.put(key, res.clone()); } catch { /* still serve */ }
  return res;
}
