// The skins Eaglercraft players wear. Eaglercraft (Minecraft in a browser) keeps its skins to itself: one of its built-in ones, or a
// picture the player uploaded, which Mojang's texture server has never seen. The server mod (2.41.0, EaglerSkins.java) gets them from
// Eaglercraft's server plugin and names them in the gear report: skin: { own: <SHA-1 of the picture>, slim? } or { preset: <number> }.
// A picture we don't have is asked for in the gear upload's answer and comes with the resource pack's files (src/stats/pack.js).
//
// A player's latest is in `skins` like any other player's own (src/stats/gear.js), under its SHA-1 or `preset-<number>`, and the picture
// in skin_images for as long as somebody wears it. Both are this server's alone, so they're read at its own address:
//
//   GET /<server>/api/worn/<sha1>.png          the skin, for the 3D model
//   GET /<server>/api/worn/head/<skin>.png     the head on it, by either name
import { json } from '../core/util.js';
import { decodePng, face } from '../discord/head.js';
import { serveTexture } from '../pages/mcassets.js';

const SHA_RE = /^[0-9a-f]{40}$/;
const MAX_BYTES = 24 * 1024; // 64×64 at four bytes a pixel is 16 KB before it's packed
const PRESETS = 29;
const YEAR = 365 * 86400;

// The skin in a gear report, as it's kept, or null.
export function cleanWorn(s) {
  if (!s || typeof s !== 'object') return null;
  if (typeof s.own === 'string' && SHA_RE.test(s.own)) return { own: s.own, ...(s.slim === true && { slim: true }) };
  if (Number.isInteger(s.preset) && s.preset >= 0 && s.preset < PRESETS) return { preset: s.preset };
  return null;
}
// What it's called in `skins`.
export const wornName = (skin) => skin?.own ?? (skin?.preset != null ? `preset-${skin.preset}` : null);

// Which of these pictures aren't here yet.
export async function missingSkins(db, shas) {
  const want = [...new Set(shas)];
  if (!want.length) return [];
  const { results } = await db.prepare(`SELECT sha FROM skin_images WHERE sha IN (${want.map(() => '?').join(', ')})`).bind(...want).all();
  const have = new Set(results.map((r) => r.sha));
  return want.filter((s) => !have.has(s));
}

// Whether an uploaded file is a skin somebody here wears, rather than part of the resource pack.
export async function isWorn(db, sha) {
  return !!(await db.prepare('SELECT 1 AS x FROM skins WHERE hash = ?').bind(sha).first());
}

// Keeps a skin's picture (its SHA-1 was checked), and lets go of those nobody wears any more. false: it isn't a skin.
export async function keepSkin(db, sha, bytes, now) {
  if (bytes.length > MAX_BYTES) return false;
  const img = await decodePng(bytes).catch(() => null);
  if (!img || img.width !== 64 || img.height !== 64) return false;
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO skin_images (sha, data, ts) VALUES (?, ?, ?)').bind(sha, bytes, now),
    db.prepare('DELETE FROM skin_images WHERE sha NOT IN (SELECT hash FROM skins)'),
  ]);
  return true;
}

const picture = (body) => new Response(body, {
  headers: { 'Content-Type': 'image/png', 'Cache-Control': `private, max-age=${YEAR}, immutable`, 'X-Content-Type-Options': 'nosniff' },
});
const stored = async (db, sha) => {
  const row = await db.prepare('SELECT data FROM skin_images WHERE sha = ?').bind(sha).first();
  return row && (row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : row.data);
};

export async function serveWorn(env, sha) {
  const data = await stored(env.DB, sha);
  return data ? picture(data) : json({ error: 'not found' }, 404);
}

// A built-in skin has the head of Steve or Alex, whichever it's made from: Eaglercraft's pictures of them aren't ours to serve.
export async function serveWornHead(env, name) {
  const preset = name.match(/^preset-(\d{1,2})$/);
  let data;
  if (preset) {
    const res = await serveTexture(env, `textures/${presetPath(Number(preset[1]))}.png`);
    data = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  } else data = await stored(env.DB, name);
  const png = data && await face(data).catch(() => null);
  return png ? picture(png) : json({ error: 'not found' }, 404);
}

// The first 18 are a Steve and an Alex in turn (the same rule as public/js/shared/player3d.js wornPreset).
const presetPath = (n) => (n < 18 && n % 2 ? 'entity/player/slim/alex' : 'entity/player/wide/steve');
