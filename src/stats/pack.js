// Custom items and armor: how they look, from the Minecraft server's own resource pack.
//
// Players' gear (src/stats/gear.js) can carry a `look` for an item the server's resource pack draws differently from
// the game: a custom sword's picture, a 3D model, a set of armor textures. The server mod (2.5.0) works that out
// from the pack and sends only references: "mc:<path>" for one of the game's own textures, or the SHA-1 of a
// file from the pack. Those files it uploads here once (POST /api/ingest/pack), when the gear upload's answer
// says they're missing (`need`). They're kept in the server's own database (pack_assets), named by their SHA-1,
// so a file is stored once however many items use it and can be cached for good: GET /api/pack/<sha1>.
//
// A player head worn or carried can name its skin (`skull`, the id at the end of its textures.minecraft.net
// address); GET /api/skull/<id> fetches that skin from Mojang for the 3D model (player3d.js).

import { json, ingestDenied } from '../core/util.js';
import { isWorn, keepSkin } from './eaglerskins.js';

const MAX_BODY = 6 * 1024 * 1024; // base64 of up to ~4 MB
const MAX_PNG = 1024 * 1024;
const MAX_JSON = 256 * 1024;
const MAX_NEED = 200;
export const SHA_RE = /^[0-9a-f]{40}$/;
const MC_REF_RE = /^mc:(item|block|entity\/equipment\/(humanoid|humanoid_leggings|wings))\/[a-z0-9_]{1,64}$/;
const SKULL_RE = /^[0-9a-f]{16,80}$/;
const YEAR = 365 * 86400;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const isRef = (v) => typeof v === 'string' && (SHA_RE.test(v) || MC_REF_RE.test(v));
const num3 = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n) && Math.abs(n) <= 360) ? v.map((n) => Math.round(n * 1000) / 1000) : null;

// A model's display transforms: { thirdperson_righthand?, head? } of { rotation?, translation?, scale? }.
export function cleanDisplay(d) {
  if (!d || typeof d !== 'object') return null;
  const out = {};
  for (const ctx of ['thirdperson_righthand', 'head']) {
    const t = d[ctx];
    if (!t || typeof t !== 'object') continue;
    const one = {};
    for (const k of ['rotation', 'translation', 'scale']) {
      const v = num3(t[k]);
      if (v) one[k] = v;
    }
    if (Object.keys(one).length) out[ctx] = one;
  }
  return Object.keys(out).length ? out : null;
}

// An item's look (see the top of this file), re-checked: { layers?, hand?, model?, display?, wear? }, or null.
export function cleanLook(l) {
  if (!l || typeof l !== 'object') return null;
  const out = {};
  if (Array.isArray(l.layers)) {
    const layers = l.layers.slice(0, 8).filter(isRef);
    if (layers.length) out.layers = layers;
  }
  if (['handheld', 'rod', 'generated'].includes(l.hand)) out.hand = l.hand;
  if (typeof l.model === 'string' && SHA_RE.test(l.model)) out.model = l.model;
  const display = cleanDisplay(l.display);
  if (display) out.display = display;
  if (Array.isArray(l.wear)) {
    const wear = l.wear.slice(0, 8).filter((w) => w && ['humanoid', 'humanoid_leggings', 'wings'].includes(w.layer) && isRef(w.tex))
      .map((w) => ({ layer: w.layer, tex: w.tex, ...(w.dye === true && { dye: true }) }));
    if (wear.length) out.wear = wear;
  }
  if (!out.layers && !out.model && !out.wear) return null;
  return out;
}

export const cleanSkull = (v) => (typeof v === 'string' && SKULL_RE.test(v) ? v : null);

// The pack files a set of looks names (their SHA-1s).
export function lookRefs(looks) {
  const refs = new Set();
  for (const l of looks) {
    if (!l) continue;
    for (const r of [...(l.layers || []), l.model, ...(l.wear || []).map((w) => w.tex)]) if (typeof r === 'string' && SHA_RE.test(r)) refs.add(r);
  }
  return refs;
}

// Which of these files this server doesn't have yet (at most MAX_NEED), for the gear upload's answer. A 3D model
// it has already counts the textures it uses too, so they're asked for if they didn't come with it.
export async function missingAssets(db, refs) {
  const want = new Set(refs);
  if (!want.size) return [];
  const have = new Set();
  const look = async (keys) => {
    const models = [];
    for (let i = 0; i < keys.length; i += 90) {
      const part = keys.slice(i, i + 90);
      const { results } = await db.prepare(`SELECT key, kind, CASE WHEN kind = 'json' THEN data END AS data FROM pack_assets WHERE key IN (${part.map(() => '?').join(', ')})`).bind(...part).all();
      for (const r of results) {
        have.add(r.key);
        if (r.kind === 'json' && r.data) models.push(r.data);
      }
    }
    return models;
  };
  const inner = [];
  for (const data of await look([...want])) {
    try {
      const m = JSON.parse(new TextDecoder().decode(data instanceof ArrayBuffer ? new Uint8Array(data) : data));
      for (const e of m.elements || []) for (const f of Object.values(e.faces || {})) if (SHA_RE.test(f.texture) && !want.has(f.texture)) { want.add(f.texture); inner.push(f.texture); }
    } catch { /* unreadable: nothing more to ask for */ }
  }
  if (inner.length) await look(inner);
  return [...want].filter((k) => !have.has(k)).slice(0, MAX_NEED);
}

function fromBase64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const isPng = (b) => b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

// A 3D model from the pack (see SPEC: elements with faces already pointing at refs), checked before it's kept, so
// the page only ever gets numbers and refs it understands.
function cleanModel(m) {
  if (!m || typeof m !== 'object' || !Array.isArray(m.elements) || !m.elements.length || m.elements.length > 512) return null;
  const v3 = (v, lim) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n) && Math.abs(n) <= lim);
  const elements = [];
  for (const e of m.elements) {
    if (!e || !v3(e.from, 64) || !v3(e.to, 64) || !e.faces || typeof e.faces !== 'object') continue;
    const faces = {};
    for (const side of ['north', 'south', 'east', 'west', 'up', 'down']) {
      const f = e.faces[side];
      if (!f || !isRef(f.texture)) continue;
      const face = { texture: f.texture };
      if (Array.isArray(f.uv) && f.uv.length === 4 && f.uv.every((n) => Number.isFinite(n) && Math.abs(n) <= 64)) face.uv = f.uv;
      if ([90, 180, 270].includes(f.rotation)) face.rotation = f.rotation;
      if (Number.isInteger(f.tintindex)) face.tintindex = f.tintindex;
      faces[side] = face;
    }
    if (!Object.keys(faces).length) continue;
    const el = { from: e.from, to: e.to, faces };
    const r = e.rotation;
    if (r && ['x', 'y', 'z'].includes(r.axis) && Number.isFinite(r.angle) && Math.abs(r.angle) <= 180 && v3(r.origin, 64)) {
      el.rotation = { origin: r.origin, axis: r.axis, angle: r.angle, ...(r.rescale === true && { rescale: true }) };
    }
    if (e.shade === false) el.shade = false;
    elements.push(el);
  }
  if (!elements.length) return null;
  const display = cleanDisplay(m.display);
  return { elements, ...(display && { display }) };
}

// POST /api/ingest/pack from the server mod: { assets: [{ key, type: 'png'|'json', data: base64 }] }
export async function ingestPack(request, env) {
  const denied = ingestDenied(env);
  if (denied) return denied;
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'too large' }, 413);
  let assets;
  try {
    assets = JSON.parse(raw).assets;
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  if (!Array.isArray(assets) || assets.length > 400) return json({ error: 'expected { assets: [...] }, at most 400' }, 400);
  const now = Math.floor(Date.now() / 1000);
  const rows = [];
  let refused = 0, skins = 0;
  for (const a of assets) {
    if (!a || typeof a !== 'object' || typeof a.key !== 'string' || !SHA_RE.test(a.key) || typeof a.data !== 'string') { refused++; continue; }
    let bytes;
    try { bytes = fromBase64(a.data); } catch { refused++; continue; }
    // named by its own SHA-1, so a file can't be passed off as another
    if (hex(await crypto.subtle.digest('SHA-1', bytes)) !== a.key) { refused++; continue; }
    if (a.type === 'png') {
      // a skin worn in Eaglercraft comes the same way (src/stats/eaglerskins.js)
      if (await isWorn(env.DB, a.key)) {
        if (await keepSkin(env.DB, a.key, bytes, now)) skins++; else refused++;
        continue;
      }
      if (bytes.length > MAX_PNG || !isPng(bytes)) { refused++; continue; }
      rows.push(env.DB.prepare('INSERT OR IGNORE INTO pack_assets (key, kind, data, ts) VALUES (?, ?, ?, ?)').bind(a.key, 'png', bytes, now));
    } else if (a.type === 'json') {
      if (bytes.length > MAX_JSON) { refused++; continue; }
      let model;
      try { model = cleanModel(JSON.parse(new TextDecoder().decode(bytes))); } catch { model = null; }
      if (!model) { refused++; continue; }
      // kept as checked (so what the page reads is always the cleaned model), under the key the mod knows it by
      rows.push(env.DB.prepare('INSERT OR IGNORE INTO pack_assets (key, kind, data, ts) VALUES (?, ?, ?, ?)')
        .bind(a.key, 'json', new TextEncoder().encode(JSON.stringify(model)), now));
    } else refused++;
  }
  if (rows.length) await env.DB.batch(rows);
  return json({ stored: rows.length + skins, refused });
}

// GET /api/pack/<sha1>: a file from the server's resource pack, for its own pages.
export async function servePack(env, key) {
  if (!SHA_RE.test(key)) return json({ error: 'not found' }, 404);
  const row = await env.DB.prepare('SELECT kind, data FROM pack_assets WHERE key = ?').bind(key).first();
  if (!row) return json({ error: 'not found' }, 404);
  const body = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : row.data;
  return new Response(body, {
    headers: {
      'Content-Type': row.kind === 'png' ? 'image/png' : 'application/json',
      // named by its contents, so it never changes
      'Cache-Control': `private, max-age=${YEAR}, immutable`,
      // only ever read as what it says it is (a server's mod key uploads these, and they're on the site's own address)
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// GET /api/skull/<id>: the skin a player head wears, from Mojang's texture server (cached a week).
export async function serveSkull(id) {
  if (!SKULL_RE.test(id)) return json({ error: 'not found' }, 404);
  const req = new Request(`https://mcstats-cache.invalid/skull/${id}`);
  const cache = caches.default;
  let res = await cache.match(req);
  if (!res) {
    const got = await fetch(`https://textures.minecraft.net/texture/${id}`);
    const type = got.headers.get('Content-Type') || '';
    if (!got.ok || !type.startsWith('image/')) return json({ error: 'skin unavailable' }, 502);
    const bytes = await got.arrayBuffer();
    if (bytes.byteLength > 256 * 1024) return json({ error: 'skin unavailable' }, 502);
    res = new Response(bytes, { headers: { 'Content-Type': 'image/png', 'Cache-Control': `public, max-age=${7 * 86400}` } });
    await cache.put(req, res.clone());
  }
  return new Response(res.body, { headers: { 'Content-Type': 'image/png', 'Cache-Control': `private, max-age=${7 * 86400}`, 'X-Content-Type-Options': 'nosniff' } });
}
