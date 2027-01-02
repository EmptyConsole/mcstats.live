// Heads of players whose skin only their own server knows. Most heads on the pages come from minotar.net by name, which looks the
// name up at Mojang. A player on a server that lets in cracked accounts (Eaglercraft's too) often isn't there, or is somebody else,
// so that gives Steve, or a stranger's face. The server mod sends the skin the server gives each player with their gear (mod 2.13.0,
// src/stats/gear.js), the one their 3D model wears, and their head is cut from it here.
//
//   GET /<server>/api/skins    { skins: [[name, skin]] }: the players here who have one (ownSkins; asked for by app.js headImg)
//   GET /api/head/<skin>.png   the head on that skin, 64×64, hat layer included. The same address for every server: a skin is
//                              named by its contents and public at Mojang's texture server, and says nothing of whose it is
import { json } from '../core/util.js';
import { cached } from '../core/cache.js';
import { face } from '../discord/head.js';
import { notHidden } from '../stats/hidden.js';
import { serveSkull } from '../stats/pack.js';

const MAX_SKINS = 3000; // the latest to be given one; anyone past that has the head the name gets

// (only players the pages name: nobody hidden, and nobody who has only ever been vanished)
export async function ownSkins(db) {
  return json({
    skins: await cached(db, 'skins1', 120, () => db.prepare(
      `SELECT s.name, s.hash FROM skins s WHERE s.name IN (SELECT name FROM players) AND ${notHidden('s.name')} ORDER BY s.ts DESC LIMIT ${MAX_SKINS}`
    ).raw()),
  });
}

export async function serveSkinHead(hash) {
  const cache = caches.default;
  const key = new Request(`https://mcstats-cache.invalid/skin-head/v1/${hash}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  let png = null;
  try {
    const skin = await serveSkull(hash);
    if (skin.ok) png = await face(new Uint8Array(await skin.arrayBuffer()));
  } catch (err) {
    console.error(`head ${hash}:`, err.message);
  }
  if (!png) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
  const res = new Response(png, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
  await cache.put(key, res.clone());
  return res;
}
