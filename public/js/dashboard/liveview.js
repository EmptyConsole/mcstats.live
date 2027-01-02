// Liveview: the admins' live view of the Minecraft world, in the Liveview tab (#/live).
//
// app.js imports this the first time the tab is opened (like player3d.js) and calls show() and hide() as
// the page changes. The markup it paints into is the #view-live section of index.html; every id there
// starts with "lv-".
//
// What the server mod sends arrives through the dashboard's relay (src/live/liveview.js): one WebSocket,
// /api/liveview/ws, whose binary messages are batches of frames, each either a JSON message or a terrain
// section. Nothing here talks to the Minecraft server directly.
//
// Two tiers, kept apart on purpose:
//   watching   needs the "liveview" permission (Admin → Roles). A mod before 2.22.0 also has to let the account
//              in: once it has entered the server's viewer key (the gate card asks for it), or an operator
//              has allowed it by name in game;
//   controls   running commands and moving items. Needs the "liveview_op" permission (and, with such a mod, the
//              control key or an operator), and is off every time the page opens until it's switched
//              on with the button at the top.
// Watching never changes the world.
//
// The landing page's Liveview (public/js/home/homelivedemo.js) is this file too: it draws a small part of the markup, puts its
// own hooks on window.MCS_LIVE_DEMO before loading this, and uses `parts` (at the end) to feed it the real server or a
// copy of it. There's no gate, console, controls or coordinates there, and Locations instead of Players. The server
// decides what a visitor is sent; nothing here is what keeps the rest from them.
//
// So is a rewind on Admin → Moderation (public/js/dashboard/rewind.js): it loads this file a second time, as
// liveview.js?rewind, which gives it a copy of everything below with its own state, drawing in its own page (ids there start
// with "rw-") beside the Liveview tab's. Its hooks are window.MCS_REWIND, and it has two more than the landing page: a clock
// that can stop, go slowly and jump (dt, place), and what was in every chest and inventory (container, inventory).
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
import { glintPattern, skinSheet } from '/js/shared/mcicons.js';
import { hermite, Stream, Track, wingAim, WINGS_FOLDED } from '/js/dashboard/motion.js';
import { Mesher, readHead } from '/js/dashboard/meshing.js';
import { slide, wallsOf } from '/js/dashboard/solid.js';
import { having, SectionCache, TILE } from '/js/dashboard/livecache.js';

// ---------- shared state (the 3D engine below reads these) ----------
const players = new Map();
const entities = new Map();
const slots = new Map();
const actions = [];
const seenActions = new Set();
const REWIND = new URL(import.meta.url).searchParams.has('rewind');
const root = document.getElementById(REWIND ? 'view-rewind' : 'view-live');
const DEMO = (REWIND ? window.MCS_REWIND : window.MCS_LIVE_DEMO) ?? null; // the landing page's or a rewind's hooks, or null in the Liveview tab
const HOME = REWIND ? null : DEMO; // the landing page only
// The landing page and rewinds leave out much of the markup below: whatever isn't there is a loose element nobody sees.
const loose = new Map();
const $ = (id) => {
  const el = document.getElementById((REWIND ? 'rw-' : 'lv-') + id);
  if (el || !DEMO) return el;
  if (!loose.has(id)) loose.set(id, document.createElement('div'));
  return loose.get(id);
};
const app = $('app');

// ---------- networks: which server's world (src/stats/backends.js) ----------
// On a network (several Minecraft servers on one page) each server has its own world and its own Liveview. This shows
// one: the one picked in the Liveview bar (kept in this browser), else the one the page's top bar shows, else the
// first. Every request to /api/liveview says which (?backend=); picking another opens the page again.
const NET = window.MCS?.backends || [];
const NET_KEY = 'mcs-lv-backend:' + (window.MCS?.slug || '');
const lvBackend = (() => {
  if (NET.length < 2) return null;
  let v = null;
  try { v = localStorage.getItem(NET_KEY) ?? localStorage.getItem('mcs-backend:' + (window.MCS?.slug || '')); } catch { /* the first, then */ }
  return NET.some((b) => b.id === v) ? v : NET[0].id;
})();
const lvUrl = (u) => (DEMO ? DEMO.url(u) : lvBackend == null || typeof u !== 'string' || !u.startsWith('/api/liveview') ? u : u + (u.includes('?') ? '&' : '?') + 'backend=' + encodeURIComponent(lvBackend));
const fetch = (u, o) => window.fetch(lvUrl(u), o);
// Images (skins, capes, the files the atlas names) don't go through fetch, so tenant.js can't send them to this
// server's /<server>/api/...: they're given its address here, or they'd be asked of the site's root and not found.
const lvImg = (u) => { const s = lvUrl(u); return typeof s === 'string' && s.startsWith('/api/') && window.MCS?.base ? window.MCS.base + s : s; };
{
  const pick = $('backend');
  if (pick && lvBackend != null && !DEMO) { // (a rewind on a network has no menu: it says which server itself)
    pick.replaceChildren(...NET.map((b) => Object.assign(document.createElement('option'), { value: b.id, textContent: b.name })));
    pick.value = lvBackend;
    pick.hidden = false;
    pick.parentElement.style.setProperty('--bk', NET.find((b) => b.id === lvBackend)?.color || 'transparent');
    pick.addEventListener('change', () => {
      try { localStorage.setItem(NET_KEY, pick.value); } catch { /* this page only */ }
      location.reload();
    });
  }
}
const statusEl = $('status'), statusPill = $('status-pill'), terrainEl = $('terrain');
const throttleEl = $('throttle'), stage = $('stage'), canvas = $('view'), banner = $('banner');
const hudPos = $('hud-pos'), hudMore = $('hud-more');
let socket = null;
let selected = null;
let inventoryUuid = null;
let inventoryUnavailable = false;
let currentView = 'map';
let view = { cameraChunkRadius: 8, playerChunkRadius: 2, entityRadiusBlocks: 64 };
// The Liveview tab is the page being shown (set by show() and hide()).
let active = false;
const mapVisible = () => active && currentView === 'map' && !app.hidden;
// Set once the lighting and particle code further down has initialized (avoids let/const temporal-dead-zone reads).
let lightingReady = false;
let particlesReady = false;
// Read-only handle for checking the renderer from the browser console.
const debugState = {};
window[REWIND ? 'rewindDebug' : 'liveviewDebug'] = debugState;

// ---------- scene ----------
// Atlas texels and hex colours are used as stored; nothing is converted to or from linear.
THREE.ColorManagement.enabled = false;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); // (sharpness() may lower it)
// Reading back whether a shader compiled stops everything until the graphics card has answered, for something that only helps whoever
// writes them (rewrite one below and this wants to be true).
renderer.debug.checkShaderErrors = false;
// three.js throws a shader away with the last thing drawn by it, and makes it again for the next, a frame or more each time as mobs come
// and go. There are only a dozen or so kinds: each is held on to once it's been made.
let shadersKept = 0;
function keepShaders() {
  const { programs } = renderer.info;
  if (!programs || programs.length === shadersKept) return;
  shadersKept = programs.length;
  for (const program of programs) if (!program.held) { program.held = true; program.usedTimes++; }
}
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 400);
camera.rotation.order = 'YXZ';
camera.position.set(0, 80, 0);
const terrainRoot = new THREE.Group();
const actorRoot = new THREE.Group();
scene.add(terrainRoot, actorRoot);
// three.js goes over everything in the scene each frame to see where it is now. The ground never moves (handleFrame says where each
// piece is, once), and mobs and players nobody can see (userData.out, syncActors) needn't be asked.
terrainRoot.updateMatrixWorld = () => {};
actorRoot.updateMatrixWorld = (force) => { for (const actor of actorRoot.children) if (!actor.userData.out) actor.updateMatrixWorld(force); };
const SKY = { 'minecraft:overworld': 0x9fc3f5, 'minecraft:the_nether': 0x2a0b0b, 'minecraft:the_end': 0x120e1a };
const fog = { color: new THREE.Color(0x9fc3f5), near: 80, far: 140 };
scene.fog = new THREE.Fog(fog.color, fog.near, fog.far);
let cameraDim = 'minecraft:overworld';
let cameraPlaced = false;

// ---------- atlas ----------
const atlas = { ready: false, url: null, meta: null, size: 0, texture: null, cells: null, cellTranslucent: null, cellCount: 0, canvas: null, anims: [], keys: [] };
const uniforms = {
  atlas: { value: null }, cells: { value: null }, atlasSize: { value: 1 }, cellCount: { value: 1 },
  fogColor: { value: fog.color }, fogNear: { value: fog.near }, fogFar: { value: fog.far },
  fullbright: { value: 0 }, skyBright: { value: 1 }, ambient: { value: 0 }, endTint: { value: 0 }
};
const vertexShader = `
attribute vec2 origin;
attribute vec4 tint;
attribute vec4 light;
uniform float atlasSize;
varying vec2 vPx;
varying vec2 vOrigin;
varying vec3 vTint;
varying vec2 vLight;
varying float vDepth;
void main() {
  vPx = uv * atlasSize;
  vOrigin = origin * atlasSize;
  vTint = tint.rgb;
  vLight = light.xy / 16.0;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const fragmentShader = `
precision highp float;
uniform sampler2D atlas;
uniform sampler2D cells;
uniform float atlasSize;
uniform float cellCount;
uniform vec3 fogColor;
uniform float fogNear;
uniform float fogFar;
uniform float alphaCut;
uniform float fullbright;
uniform float skyBright;
uniform float ambient;
uniform float endTint;
varying vec2 vPx;
varying vec2 vOrigin;
varying vec3 vTint;
varying vec2 vLight;
varying float vDepth;
// Vanilla LightTexture: brightness curve f / (4 - 3f) lifted by the dimension's ambient light, warm block light with
// a 1.5 flicker factor, sky light scaled by the time of day and tinted toward blue at night, then the gamma lift at
// the default brightness setting (0.5).
float curve(float level) {
  float f = level / 15.0;
  float g = f / (4.0 - 3.0 * f);
  return g + ambient * (1.0 - g);
}
vec3 lightmap(vec2 l) {
  float sky = curve(l.x) * skyBright;
  float blk = curve(l.y) * 1.5;
  vec3 c = vec3(blk, blk * ((blk * 0.6 + 0.4) * 0.6 + 0.4), blk * (blk * blk * 0.6 + 0.4));
  c += mix(vec3(skyBright, skyBright, 1.0), vec3(1.0), 0.35) * sky;
  if (endTint > 0.5) c = mix(c, vec3(0.99, 1.12, 1.0), 0.25);
  c = clamp(mix(c, vec3(0.75), 0.04), 0.0, 1.0);
  vec3 dark = (1.0 - c) * (1.0 - c);
  vec3 lifted = 1.0 - dark * dark;
  c = mix(c, lifted, 0.5);
  return clamp(mix(c, vec3(0.75), 0.04), 0.0, 1.0);
}
void main() {
  // Greedy quads carry UVs that run past their tile; wrap them inside the rect that owns the quad's first corner.
  vec2 probe = vOrigin + sign(vPx - vOrigin) * 0.5;
  vec4 rect = texture2D(cells, (floor(probe / 16.0) + 0.5) / cellCount);
  vec2 px = rect.z > 0.0 ? rect.xy + mod(vPx - rect.xy, rect.zw) : vPx;
  vec4 c = texture2D(atlas, px / atlasSize);
  if (c.a < alphaCut) discard;
  float f = smoothstep(fogNear, fogFar, vDepth);
  vec3 lit = fullbright > 0.5 ? vec3(1.0) : lightmap(vLight);
  gl_FragColor = vec4(mix(c.rgb * vTint * lit, fogColor, f), c.a);
}`;
const opaqueMaterial = new THREE.ShaderMaterial({ uniforms: { ...uniforms, alphaCut: { value: 0.5 } }, vertexShader, fragmentShader });
const translucentMaterial = new THREE.ShaderMaterial({ uniforms: { ...uniforms, alphaCut: { value: 0.004 } }, vertexShader, fragmentShader, transparent: true, depthWrite: false });

async function loadAtlas(msg) {
  // The image can be byte-identical across restarts while the meta (models, babies) changed, so compare both.
  if (atlas.url === msg.url && atlas.metaUrl === msg.meta) return;
  terrainEl.textContent = 'Loading the game’s textures';
  const [metaRes, pngRes] = await Promise.all([
    fetch(msg.meta, { credentials: 'same-origin' }),
    fetch(msg.url, { credentials: 'same-origin' })
  ]);
  if (!metaRes.ok || !pngRes.ok) throw new Error('atlas HTTP ' + metaRes.status + '/' + pngRes.status);
  const meta = await metaRes.json();
  const bitmap = await createImageBitmap(await pngRes.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'none' });
  const size = meta.size;
  const pixels = document.createElement('canvas');
  pixels.width = size; pixels.height = size;
  const ctx2d = pixels.getContext('2d', { willReadFrequently: true });
  ctx2d.drawImage(bitmap, 0, 0);
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.premultiplyAlpha = false;
  texture.needsUpdate = true;
  const cellCount = size / 16;
  const cellData = new Float32Array(cellCount * cellCount * 4);
  const cellTranslucent = new Uint8Array(cellCount * cellCount);
  const translucent = new Set(meta.translucent || []);
  for (const [key, r] of Object.entries(meta.textures)) {
    const cw = Math.ceil(r.w / 16), ch = Math.ceil(r.h / 16);
    for (let cy = 0; cy < ch; cy++) {
      for (let cx = 0; cx < cw; cx++) {
        const index = (r.v / 16 + cy) * cellCount + (r.u / 16 + cx);
        cellData.set([r.u, r.v, r.w, r.h], index * 4);
        cellTranslucent[index] = translucent.has(key) ? 1 : 0;
      }
    }
  }
  const cells = new THREE.DataTexture(cellData, cellCount, cellCount, THREE.RGBAFormat, THREE.FloatType);
  cells.magFilter = THREE.NearestFilter;
  cells.minFilter = THREE.NearestFilter;
  cells.flipY = false;
  cells.needsUpdate = true;
  const anims = [];
  for (const a of meta.animations || []) {
    const r = meta.textures[a.texture];
    if (!r || !Array.isArray(a.frames) || a.frames.length === 0) continue;
    const frames = [];
    for (let i = 0; i < a.frameCount; i++) frames.push(ctx2d.getImageData(r.u, r.v + i * a.frameHeight, r.w, a.frameHeight));
    anims.push({ x: r.u, y: r.v, frametime: Math.max(1, a.frametime || 1), order: a.frames, frames, shown: 0 });
  }
  // what's drawn already says where on the last sheet its textures are, which is somewhere else on this one
  if (atlas.url && atlas.url !== msg.url) clearSections();
  if (atlas.texture) atlas.texture.dispose();
  if (atlas.cells) atlas.cells.dispose();
  Object.assign(atlas, { ready: true, url: msg.url, metaUrl: msg.meta, meta, size, texture, cells, cellTranslucent, cellCount, canvas: pixels, anims });
  for (const material of [opaqueMaterial, translucentMaterial]) {
    material.uniforms.atlas.value = texture;
    material.uniforms.cells.value = cells;
    material.uniforms.atlasSize.value = size;
    material.uniforms.cellCount.value = cellCount;
  }
  entityTextures.clear();
  mesher.use(atlas.url, size, cellCount, cellTranslucent);
  buildWaiting();
  kept?.use(msg.url + '|' + msg.meta);
  lookAround(true);
  onAtlasReady();
}

function animateAtlas(now) {
  if (!atlas.ready || atlas.anims.length === 0) return;
  const props = renderer.properties.get(atlas.texture);
  const glTex = props && props.__webglTexture;
  if (!glTex) return;
  const gl = renderer.getContext();
  const tick = Math.floor(now / 50);
  let bound = false;
  for (const a of atlas.anims) {
    const frame = a.order[Math.floor(tick / a.frametime) % a.order.length];
    if (frame === a.shown || !a.frames[frame]) continue;
    if (!bound) {
      renderer.state.bindTexture(gl.TEXTURE_2D, glTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      bound = true;
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, a.x, a.y, gl.RGBA, gl.UNSIGNED_BYTE, a.frames[frame]);
    a.shown = frame;
  }
}

function atlasRect(key) {
  return atlas.ready ? atlas.meta.textures[key] : null;
}

function cropAtlas(r, w, h) {
  const c = document.createElement('canvas');
  c.width = w || r.w; c.height = h || r.h;
  c.getContext('2d').drawImage(atlas.canvas, r.u, r.v, c.width, c.height, 0, 0, c.width, c.height);
  return c;
}

// ---------- sections ----------
const sections = new Map();
let sectionChain = Promise.resolve();
let vertexTotal = 0;
const sectionKey = (cx, sy, cz) => cx + ',' + sy + ',' + cz;

function queueSection(work) {
  sectionChain = sectionChain.then(work).catch((error) => console.warn('liveview section', error));
}

// Highest up-facing surface per block column, from the section meshes' top faces: where rain stops and splashes
// (vanilla uses the MOTION_BLOCKING heightmap, which also counts leaves and water). Rebuilt per chunk on demand.
const columnSections = new Map();
const columnTops = new Map();
function noteColumn(cx, cz, key, add) {
  const ck = cx + ',' + cz;
  let set = columnSections.get(ck);
  if (add) { if (!set) columnSections.set(ck, set = new Set()); set.add(key); }
  else if (set) { set.delete(key); if (!set.size) columnSections.delete(ck); }
  columnTops.delete(ck);
}
function surfaceAt(x, z) {
  const bx = Math.floor(x), bz = Math.floor(z);
  const cx = Math.floor(bx / 16), cz = Math.floor(bz / 16);
  const ck = cx + ',' + cz;
  let tops = columnTops.get(ck);
  if (!tops) {
    tops = new Float32Array(256).fill(-Infinity);
    for (const key of columnSections.get(ck) || []) {
      const entry = sections.get(key);
      if (!entry || !entry.tops) continue;
      const t = entry.tops, base = entry.sy * 16;
      for (let i = 0; i < t.length; i += 5) {
        const y = base + t[i + 4];
        for (let lx = Math.max(0, Math.floor(t[i])); lx < Math.min(16, Math.ceil(t[i + 2])); lx++) {
          for (let lz = Math.max(0, Math.floor(t[i + 1])); lz < Math.min(16, Math.ceil(t[i + 3])); lz++) {
            if (y > tops[lz * 16 + lx]) tops[lz * 16 + lx] = y;
          }
        }
      }
    }
    columnTops.set(ck, tops);
  }
  return tops[(bz - cz * 16) * 16 + (bx - cx * 16)];
}

function dropSection(key) {
  const entry = sections.get(key);
  if (!entry) return;
  if (entry.tops) noteColumn(entry.cx, entry.cz, key, false);
  for (const mesh of entry.meshes) { terrainRoot.remove(mesh); mesh.geometry.dispose(); }
  vertexTotal -= entry.vertices;
  sections.delete(key);
  if (particlesReady) sectionEmitters.delete(key);
  dropChests(key);
}

function clearSections() {
  for (const key of [...sections.keys()]) dropSection(key);
}

// One index pattern (0 1 2, 0 2 3 per quad) shared by every section; subarrays of it are never written.
let quadIndex = new Uint32Array(0);
function quadIndices(quads) {
  if (quadIndex.length < quads * 6) {
    const size = Math.max(quads, 16384);
    quadIndex = new Uint32Array(size * 6);
    for (let q = 0; q < size; q++) {
      const v = q * 4, i = q * 6;
      quadIndex[i] = v; quadIndex[i + 1] = v + 1; quadIndex[i + 2] = v + 2;
      quadIndex[i + 3] = v; quadIndex[i + 4] = v + 2; quadIndex[i + 5] = v + 3;
    }
  }
  return quadIndex.subarray(0, quads * 6);
}

// Building starts as soon as a frame arrives, several at once, in a worker (meshing.js); putting them in the world is one after
// the other. Those that come before the texture sheet wait for it: where a texture is decides how it's drawn.
const ground = { came: 0, kept: 0, same: 0 }; // for the console: sections the server sent, drawn from this device, and said to be as they were
const mesher = new Mesher();
let waitingBuilds = [];
function startInflate(frame) {
  if (atlas.ready) return mesher.build(frame);
  return new Promise((done) => waitingBuilds.push({ frame, done }));
}
function buildWaiting() {
  const waiting = waitingBuilds;
  waitingBuilds = [];
  for (const { frame, done } of waiting) if (atlas.ready) mesher.build(frame).then(done); else done(null);
}

// Hundreds of sections can be ready at the same moment. They go in a few at a time, between frames, so that everyone keeps moving.
// Where frames are far apart anyway (a slow computer, a window that's behind others) it's more at a time, or it would never be done.
// While someone flies or looks around it's fewer, since a frame that's late is seen then, and the far edge filling in a little later isn't.
const PLACING_MS = 5, PLACING_VERTICES = 90_000, PLACING_SHARE = 0.3, PLACING_MOVING = 0.35;
let placingSince = 0, placed = 0, placingMs = PLACING_MS;
let movedAt = -Infinity; // when the camera last moved or turned (frame)
async function breathe() {
  const share = performance.now() - movedAt < 250 ? PLACING_MOVING : 1;
  if (document.hidden || (performance.now() - placingSince < placingMs * share && placed < PLACING_VERTICES * share * placingMs / PLACING_MS)) return;
  await new Promise((done) => { const late = setTimeout(done, 100); requestAnimationFrame(() => { clearTimeout(late); done(); }); });
  const now = performance.now();
  placingMs = Math.max(PLACING_MS, Math.min(250, (now - placingSince) * PLACING_SHARE));
  placingSince = now;
  placed = 0;
}

const drawnOnce = () => {};
// What's on the graphics card needn't be here as well, but for the shape, which clicks are looked up in. It's hundreds of megabytes on
// a big server, and the browser stops everything for a moment whenever it tidies that up. Should the card lose it all, the ground is
// drawn again from what's kept (so where nothing is, this isn't done).
function letGo() { this.array = new this.array.constructor(0); }
canvas.addEventListener('webglcontextrestored', () => { if (kept) { clearSections(); lookAround(true); } });
async function handleFrame(buffer, started) {
  const head = readHead(buffer);
  if (!head) return;
  const { flags, cx, cz, sy, dimension } = head;
  if (dimension !== cameraDim || !atlas.ready) return;
  let built = await (started || startInflate(buffer));
  if (built && built.key !== atlas.url) built = await startInflate(buffer); // it was built for the sheet before this one
  if (!built || dimension !== cameraDim) return;
  await breathe();
  if (dimension !== cameraDim) return;
  if (kept && buffer !== kept.get(dimension, cx, sy, cz)?.buffer) kept.keep(dimension, cx, sy, cz, new Uint8Array(buffer));
  const { count, parts, tops, rest } = built;
  const key = sectionKey(cx, sy, cz);
  dropSection(key);
  DEMO?.onSection(key);
  const after = new DataView(rest.buffer, rest.byteOffset, rest.byteLength);
  readEmitters(key, cx, sy, cz, after, 0);
  readSpecials(key, cx, sy, cz, after, 4 + (rest.byteLength >= 4 ? after.getUint32(0) * 4 : 0));
  if (count === 0) { sections.set(key, { meshes: [], vertices: 0, cx, sy, cz }); return; }
  placed += count;
  const meshes = [];
  parts.forEach((part, index) => {
    if (part.n === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(part.pos, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(part.uv, 2));
    geometry.setAttribute('tint', new THREE.BufferAttribute(part.tint, 4, true));
    geometry.setAttribute('origin', new THREE.BufferAttribute(part.origin, 2));
    geometry.setAttribute('light', new THREE.BufferAttribute(part.light, 4));
    geometry.setIndex(new THREE.BufferAttribute(quadIndices(part.n), 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(8, 8, 8), 14);
    if (kept) for (const name of ['uv', 'tint', 'origin', 'light']) geometry.attributes[name].onUpload(letGo);
    const mesh = new THREE.Mesh(geometry, index === 0 ? opaqueMaterial : translucentMaterial);
    mesh.position.set(cx * 16, sy * 16, cz * 16);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.matrixWorld.copy(mesh.matrix);
    if (index === 1) mesh.renderOrder = 1;
    // Drawn once wherever it is, so that it's on the graphics card from the start. Left until it came into view, everything behind
    // the camera would go there at the moment someone turns around, and turning would stutter.
    mesh.frustumCulled = false;
    mesh.onAfterRender = () => { mesh.frustumCulled = true; mesh.onAfterRender = drawnOnce; };
    terrainRoot.add(mesh);
    meshes.push(mesh);
  });
  sections.set(key, { meshes, vertices: count, tops, cx, sy, cz });
  farAt = ''; // (looked at again: it may be past the render distance)
  noteColumn(cx, cz, key, true);
  vertexTotal += count;
}

function handleWindow(msg) {
  if (msg.dimension !== cameraDim) return;
  // (what's still near and kept stays: its chunk is no longer loaded on the server, and this is how it was)
  for (const s of msg.remove || []) if (!kept || !inView(s.cx, s.sy, s.cz) || !kept.get(cameraDim, s.cx, s.sy, s.cz)) dropSection(sectionKey(s.cx, s.sy, s.cz));
}

// ---------- the ground this device has kept ----------
// Sections seen before are drawn at once from what's kept here (livecache.js), then the mod is told what that is, and sends only
// what has changed since. A mod before 2.27.0 can't be told: it sends everything as ever, over what's drawn already.
// Not for the home page's visitors or a server's own, whose ground is files the browser keeps, nor for rewinds.
const kept = DEMO ? null : new SectionCache((window.MCS?.slug || '') + (lvBackend ? '/' + lvBackend : ''));
let modKeeps = false; // whether this connection's mod can be told what's here
let told = new Set(); // the tiles it has been told of
let lookedFrom = ''; // the chunk the camera was in when it was last looked at what's here
const cameraChunk = () => [camera.position.x, camera.position.y, camera.position.z].map((v) => Math.floor(v / 16));
function inView(cx, sy, cz) {
  const [x, y, z] = cameraChunk(), r = view.cameraChunkRadius;
  return Math.abs(cx - x) <= r && Math.abs(sy - y) <= r && Math.abs(cz - z) <= r;
}
// What's been left behind goes a few pieces a frame: flying into the next chunk leaves hundreds at the same moment.
const LEAVING = 24;
let leaving = [];
function dropLeft() {
  if (!leaving.length) return;
  const [x, y, z] = cameraChunk(), r = view.cameraChunkRadius + 1;
  for (const key of leaving.splice(-LEAVING)) {
    const at = sections.get(key);
    if (at && (Math.abs(at.cx - x) > r || Math.abs(at.sy - y) > r || Math.abs(at.cz - z) > r)) dropSection(key);
  }
}
// again: even if the camera is where it was
function lookAround(again = false) {
  if (!kept?.atlas || !cameraPlaced || !socket) return;
  const [x, y, z] = cameraChunk(), from = [cameraDim, x, y, z].join();
  if (from === lookedFrom && !again) return;
  lookedFrom = from;
  const r = view.cameraChunkRadius, near = [];
  const past = (a, b) => Math.abs(a - b) > r + 1;
  leaving = [];
  for (const [key, at] of sections) if (past(at.cx, x) || past(at.sy, y) || past(at.cz, z)) leaving.push(key);
  const lo = (v) => Math.floor((v - r) / TILE), hi = (v) => Math.floor((v + r) / TILE);
  for (let tx = lo(x); tx <= hi(x); tx++) for (let tz = lo(z); tz <= hi(z); tz++) near.push([Math.hypot((tx + 0.5) * TILE - x, (tz + 0.5) * TILE - z), tx, tz]);
  near.sort((a, b) => a[0] - b[0]);
  const ids = new Set(near.map(([, tx, tz]) => kept.id(cameraDim, tx, tz)));
  kept.release((id) => ids.has(id));
  const dimension = cameraDim, sheet = kept.atlas, ws = socket;
  for (const [, tx, tz] of near) {
    kept.load(dimension, tx, tz).then((tile) => {
      if (dimension !== cameraDim || sheet !== kept.atlas) return;
      for (const key of tile.frames.keys()) if (!sections.has(key) && inView(...key.split(',').map(Number))) drawKept(key);
      const id = kept.id(dimension, tx, tz);
      if (!modKeeps || ws !== socket || ws.readyState !== WebSocket.OPEN || told.has(id)) return;
      told.add(id);
      const list = [];
      for (const [key, frame] of tile.frames) {
        const at = readHead(frame)?.hashAt ?? -1;
        if (at > 0) list.push([...key.split(',').map(Number), frame.subarray(at, at + 8)]);
      }
      for (const bytes of having(dimension, list)) ws.send(bytes);
    });
  }
}
const drawing = new Set(); // sections on their way from what's kept to the world
function drawKept(key) {
  const dimension = cameraDim, at = key.split(',').map(Number);
  const frame = kept.get(dimension, ...at);
  const job = dimension + key;
  if (!frame || drawing.has(job)) return !!frame;
  drawing.add(job);
  const started = startInflate(frame.buffer);
  queueSection(async () => {
    drawing.delete(job);
    // by now the server may have sent it, or the camera be somewhere else
    if (dimension !== cameraDim || sections.has(key) || !inView(...at) || kept.get(dimension, ...at) !== frame) return;
    ground.kept++;
    await handleFrame(frame.buffer, started);
  });
  return true;
}
// The mod says these are as they were when they were kept.
async function onSame(msg) {
  if (!kept || msg.dimension !== cameraDim || !Array.isArray(msg.s)) return;
  const missing = [], { dimension } = msg;
  ground.same += msg.s.length;
  for (const { cx, cz, sy } of msg.s) {
    const key = sectionKey(cx, sy, cz);
    if (sections.has(key) || !inView(cx, sy, cz)) continue;
    await kept.load(dimension, Math.floor(cx / TILE), Math.floor(cz / TILE));
    if (dimension !== cameraDim) return;
    if (!sections.has(key) && !drawKept(key)) missing.push([cx, sy, cz]);
  }
  for (let i = 0; i < missing.length; i += 300) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'missing', dimension, s: missing.slice(i, i + 300) }));
  }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) kept?.save(); });

// ---------- actors ----------
const skinTextures = new Map();
const entityTextures = new Map();
const actorMeshes = new Map();
const textureLoader = new THREE.TextureLoader();

function pixelTexture(source) {
  const texture = source instanceof THREE.Texture ? source : new THREE.CanvasTexture(source);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

function skinTexture(player) {
  const slim = player.skinModel === 'slim';
  if (player.skin) {
    if (!skinTextures.has(player.skin)) {
      const texture = textureLoader.load(lvImg(player.skin), (t) => { pixelTexture(t); });
      skinTextures.set(player.skin, pixelTexture(texture));
    }
    return skinTextures.get(player.skin);
  }
  const key = atlas.ready ? atlas.meta.playerSkins[slim ? 'slim' : 'wide'] : null;
  const rect = key ? atlasRect(key) : null;
  if (!rect) return null;
  if (!skinTextures.has(key)) skinTextures.set(key, pixelTexture(cropAtlas(rect, 64, 64)));
  return skinTextures.get(key);
}

// Box UV layout used by Minecraft skins: [side d][front w][side d][back w] under [top w][bottom w].
function boxGeometry(w, h, d, u, v, texW, texH, grow = 0) {
  const x0 = -w / 2 - grow, x1 = w / 2 + grow, y0 = -h / 2 - grow, y1 = h / 2 + grow, z0 = -d / 2 - grow, z1 = d / 2 + grow;
  const faces = [
    [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1], u + d, v + d, w, h],
    [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0], u + 2 * d + w, v + d, w, h],
    [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0], u, v + d, d, h],
    [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1], u + d + w, v + d, d, h],
    [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], u + d, v, w, d],
    [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], u + d + w, v, w, d]
  ];
  const pos = [], uv = [], index = [];
  faces.forEach((f, i) => {
    const [tl, tr, br, bl, fu, fv, fw, fh] = f;
    pos.push(...tl, ...tr, ...br, ...bl);
    const u0 = fu / texW, u1 = (fu + fw) / texW, v0 = fv / texH, v1 = (fv + fh) / texH;
    uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    const b = i * 4;
    index.push(b, b + 3, b + 2, b, b + 2, b + 1);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

const PLAYER_PARTS = [
  // name, w, h, d, u, v, pivot [x, y, z] at the joint, offset of box centre from pivot, overlay [u, v]
  ['head', 8, 8, 8, 0, 0, [0, 24, 0], [0, 4, 0], [32, 0]],
  ['body', 8, 12, 4, 16, 16, [0, 24, 0], [0, -6, 0], [16, 32]],
  ['rightArm', 4, 12, 4, 40, 16, [-6, 22, 0], [0, -4, 0], [40, 32]],
  ['leftArm', 4, 12, 4, 32, 48, [6, 22, 0], [0, -4, 0], [48, 48]],
  ['rightLeg', 4, 12, 4, 0, 16, [-2, 12, 0], [0, -6, 0], [0, 32]],
  ['leftLeg', 4, 12, 4, 16, 48, [2, 12, 0], [0, -6, 0], [0, 48]]
];

function buildPlayer(player) {
  const slim = player.skinModel === 'slim';
  const texture = skinTexture(player);
  if (models.data && texture) {
    const built = modelActor(models.data.player[slim ? 'slim' : 'wide'], texture, 0.9375);
    if (built) {
      const root = new THREE.Group();
      root.add(built.turn);
      const label = nameSprite(player.name || player.uuid.slice(0, 8), REWIND && player.name ? DEMO.group(player.uuid) : null);
      label.position.set(0, 2.19, 0);
      root.add(label);
      const look = player.look || {};
      const extras = dress(root, built, look, {
        armor: models.data.player[slim ? 'slimArmor' : 'wideArmor'], scale: 0.9375, baby: false, type: 'minecraft:player'
      });
      if (look.cape && models.data.player.cape && !extras.some((e) => e.wings)) { // (CapeLayer: not with an elytra on, which wears it instead)
        const capeTex = capeTexture(look.cape);
        const cape = capeTex ? modelActor(models.data.player.cape, capeTex, 0.9375) : null;
        if (cape) {
          if (cape.parts.cape) cape.parts.cape.base[0] += 0.1;
          root.add(cape.turn);
          extras.push({ turn: cape.turn, material: cape.material, model: { parts: cape.parts, walk: 0, zombie: false } });
        }
      }
      root.userData = { kind: 'player', uuid: player.uuid, skin: player.skin || '', skinModel: player.skinModel || '', hasTexture: true, hasModel: true,
        model: { parts: built.parts, walk: 0, zombie: false }, turn: built.turn, extras, last: null,
        materials: [built.material, ...extras.map((e) => e.material)], lookKey: lookKey(look), label, fonted: !!files.font };
      return root;
    }
  }
  const base = new THREE.MeshBasicMaterial({ map: texture, color: texture ? 0xffffff : 0x8899aa, alphaTest: 0.5 });
  const overlay = new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5, side: THREE.DoubleSide, visible: !!texture });
  const root = new THREE.Group();
  const model = new THREE.Group();
  model.scale.setScalar(0.9375 / 16);
  root.add(model);
  const joints = {};
  for (const [name, w0, h, d, u, v, pivot, offset, over] of PLAYER_PARTS) {
    const arm = name.endsWith('Arm');
    const w = arm && slim ? 3 : w0;
    const joint = new THREE.Group();
    const px = arm ? Math.sign(pivot[0]) * (slim ? 5.5 : 6) : pivot[0];
    joint.position.set(px, pivot[1], pivot[2]);
    const inner = new THREE.Mesh(boxGeometry(w, h, d, u, v, 64, 64), base);
    inner.position.set(offset[0], offset[1], offset[2]);
    const outer = new THREE.Mesh(boxGeometry(w, h, d, over[0], over[1], 64, 64, name === 'head' ? 0.5 : 0.25), overlay);
    outer.position.copy(inner.position);
    joint.add(inner, outer);
    model.add(joint);
    joints[name] = joint;
  }
  const label = nameSprite(player.name || player.uuid.slice(0, 8), REWIND && player.name ? DEMO.group(player.uuid) : null);
  label.position.set(0, 2.25, 0);
  root.add(label);
  root.userData = { kind: 'player', uuid: player.uuid, joints, skin: player.skin || '', skinModel: player.skinModel || '', hasTexture: !!texture, walk: 0, last: null };
  return root;
}

function entityTexture(type) {
  if (!atlas.ready) return null;
  if (entityTextures.has(type)) return entityTextures.get(type);
  const key = atlas.meta.entities ? atlas.meta.entities[type] : null;
  const rect = key ? atlasRect(key) : null;
  const value = rect ? { texture: pixelTexture(cropAtlas(rect)), w: rect.w, h: rect.h } : null;
  entityTextures.set(type, value);
  return value;
}

function babyEntityTexture(type) {
  if (!atlas.ready || !atlas.meta.babyEntities) return null;
  const cacheKey = 'baby:' + type;
  if (entityTextures.has(cacheKey)) return entityTextures.get(cacheKey);
  const key = atlas.meta.babyEntities[type];
  const rect = key ? atlasRect(key) : null;
  const value = rect ? { texture: pixelTexture(cropAtlas(rect)), w: rect.w, h: rect.h } : null;
  entityTextures.set(cacheKey, value);
  return value;
}

// Overlay layers carry their own texture next to the body's: <body>_wool (sheep; <body>_fur before 1.21.2), <body>_overlay
// (stray, bogged), <body>_outer_layer (drowned). Slime's outer gel reuses the body texture.
const isWool = (layerKey) => layerKey.endsWith('#wool') || layerKey.endsWith('#fur');
function overlayTexture(type, layerKey) {
  const body = atlas.ready && atlas.meta.entities ? atlas.meta.entities[type] : null;
  if (!body) return null;
  if (layerKey.endsWith('#inner')) return atlasTexture(body.replace(/_outer$/, '_inner') + (layerKey.includes('_small#') ? '_small' : ''));
  let suffixes = isWool(layerKey) ? ['_wool', '_fur'] : ['_overlay', '_outer_layer'];
  // from 26.1 a baby's has a texture of its own (sheep_wool_baby); before, it's the adult's
  if (layerKey.includes('_baby#')) suffixes = [...suffixes.map((s) => s + '_baby'), ...suffixes];
  for (const suffix of suffixes) {
    const cacheKey = 'overlay:' + body + suffix;
    if (entityTextures.has(cacheKey)) { const hit = entityTextures.get(cacheKey); if (hit) return hit; continue; }
    const rect = atlasRect(body + suffix);
    const value = rect ? { texture: pixelTexture(cropAtlas(rect)), w: rect.w, h: rect.h } : null;
    entityTextures.set(cacheKey, value);
    if (value) return value;
  }
  return null;
}

// Dropped items and XP orbs are flat sprites in vanilla (ItemEntityRenderer draws the item, ExperienceOrbRenderer a
// 16x16 cell of the orb sheet). Both always face the camera here.
function spriteActor(rect, size, cell) {
  const c = cropAtlas(rect);
  const texture = pixelTexture(c);
  texture.flipY = true;
  texture.needsUpdate = true;
  if (cell) {
    texture.repeat.set(cell[2], cell[3]);
    texture.offset.set(cell[0], cell[1]);
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, alphaTest: 0.1 }));
  sprite.scale.set(size, size, 1);
  sprite.position.y = size / 2 + 0.05;
  return sprite;
}

// ---------- looks: variants, armor, held items, capes, light ----------
function lookKey(look) {
  if (!look) return '';
  return JSON.stringify([look.texture, look.model, look.variant, look.wool, look.armor, look.dye, look.main, look.off, look.cape, look.foil, look.mainTint, look.offTint, flyingBlind(look),
    look.display && [look.display.b, look.display.text, look.display.w, look.display.bg, look.display.o, look.display.f, look.display.ctx]]); // (its place is eased, placeDisplay)
}

function atlasTexture(key) {
  const cacheKey = 'tex:' + key;
  if (entityTextures.has(cacheKey)) return entityTextures.get(cacheKey);
  const rect = atlasRect(key);
  const value = rect ? { texture: pixelTexture(cropAtlas(rect)), w: rect.w, h: rect.h } : null;
  entityTextures.set(cacheKey, value);
  return value;
}

// A tropical fish's patterns, by name: which of the two shapes' textures (TropicalFishPatternLayer, in its order).
const FISH_PATTERNS = Object.fromEntries(['kob', 'sunstreak', 'snooper', 'dasher', 'brinely', 'spotty', 'flopper', 'stripey', 'glitter', 'blockfish', 'betty', 'clayfish']
  .map((name, i) => [name, 'minecraft:entity/fish/tropical_' + (i < 6 ? 'a' : 'b') + '_pattern_' + (i % 6 + 1)]));

// Data-driven variants name their texture exactly; enum variants (fox, rabbit, parrot, llama, axolotl, horse,
// mooshroom) follow the jar's file naming next to the default texture: <type>_<v>, <v>, or <v>_<type>. From 26.1 a baby's
// has the suffix _baby (rabbit_brown_baby); an exact texture is already the baby's.
const VARIANT_FILES = { gray: ['gray', 'grey'], evil: ['caerbannog'], dark_brown: ['darkbrown', 'dark_brown'] };
function variantTexture(type, look, suffix = '') {
  if (!look || !atlas.ready) return null;
  if (look.texture) {
    const hit = atlasTexture(look.texture);
    if (hit) return hit;
  }
  if (look.variant && atlas.meta.entities && atlas.meta.entities[type]) {
    const def = atlas.meta.entities[type];
    const dir = def.slice(0, def.lastIndexOf('/') + 1);
    const name = type === 'minecraft:trader_llama' ? 'llama' : type.slice(type.indexOf(':') + 1);
    for (const v of VARIANT_FILES[look.variant] || [look.variant]) {
      for (const candidate of [dir + name + '_' + v, dir + v, dir + v + '_' + name]) {
        const hit = atlasTexture(candidate + suffix);
        if (hit) return hit;
      }
    }
  }
  return null;
}

const capeTextures = new Map();
function capeTexture(path) {
  if (!capeTextures.has(path)) capeTextures.set(path, pixelTexture(textureLoader.load(lvImg(path), (t) => { pixelTexture(t); })));
  return capeTextures.get(path);
}

// ---------- elytra ----------
// The game's wings (ElytraModel, 26.2 client jar, javap): two boxes hung from the shoulders, the same picture mirrored, 0.125 of a
// block behind the back (WingsLayer). It isn't among the models the mod sends, and hasn't changed since 1.9, so it's written here.
const WINGS = (() => {
  const wing = (x, x0, mirror) => ({ pose: [x, 0, 0, WINGS_FOLDED.x, 0, mirror ? -WINGS_FOLDED.z : WINGS_FOLDED.z, 1, 1, 1], cubes: [[x0, 0, 0, 10, 20, 2, 22, 0, 1, 1, 1, mirror, 1, 1, 63]], children: {} });
  const both = { left_wing: wing(5, -10, false), right_wing: wing(-5, 0, true) };
  const layer = (pose) => ({ tw: 64, th: 32, root: { pose, cubes: [], children: both } });
  return { adult: layer([0, 0, 2, 0, 0, 0, 1, 1, 1]), baby: layer([0, 24.016 * 0.5, 2, 0, 0, 0, 0.5, 0.5, 0.5]) };
})();
const ELYTRA = 'minecraft:elytra';
const wingLayers = (asset) => (atlas.ready && atlas.meta.equipment?.[asset]?.wings) || null;
// Before Minecraft 1.21.2 the mod doesn't say when someone wears an elytra, but it says when they fly, which takes one.
function flyingBlind(look) {
  return look?.motion?.pose === 'fall_flying' && !look.armor?.[1] && atlas.ready && !wingLayers(ELYTRA);
}
// The wings on someone's back: a server's own glider has its own picture, and the game's wears its player's cape, if they have one.
function wearWings(look, opts) {
  const blind = flyingBlind(look), asset = blind ? ELYTRA : look.armor[1], layers = blind ? [[null, null]] : wingLayers(asset);
  if (!layers) return [];
  const cape = asset === ELYTRA && look.cape ? capeTexture(look.cape) : null;
  const worn = [];
  for (const [textureKey, undyed] of layers) {
    const texture = cape || (textureKey ? atlasTexture(textureKey)?.texture : capeTexture('/api/mc/textures/entity/equipment/wings/elytra.png'));
    const wings = texture ? modelActor(opts.baby ? 'wings#baby' : 'wings#adult', texture, opts.scale) : null;
    if (!wings) continue;
    if (undyed !== null && undyed !== undefined) tint(wings.material, look.dye && look.dye[1] >= 0 ? look.dye[1] : undyed >= 0 ? undyed : 0xffffff);
    if ((look.foil || 0) & 2) addArmorGlint(wings);
    worn.push(wings);
  }
  return worn;
}
// Folds and opens them as the game does (ElytraAnimationState): 0.3 of the way there every tick. s is kept while someone's in view,
// so changing what they hold doesn't fold them.
function poseWings(wings, s, crouch) {
  const at = s.wings || WINGS_FOLDED, { left_wing: left, right_wing: right } = wings;
  left.node.rotation.set(at.x, at.y, at.z);
  right.node.rotation.set(at.x, -at.y, -at.z);
  left.node.position.y = right.node.position.y = crouch ? 3 : 0;
}
function moveWings(s, flying, crouch, dt, jumped) {
  const to = wingAim(flying, crouch, s.down || 0), k = jumped || !s.wings ? 1 : 1 - 0.7 ** (dt * 20);
  const at = s.wings || (s.wings = { ...to });
  for (const axis of ['x', 'y', 'z']) at[axis] += (to[axis] - at[axis]) * k;
}

function tint(material, rgb) {
  material.userData.tint = rgb;
  material.color.setHex(rgb);
}

// Armor: equipment/<asset>.json lists texture layers per body kind; head, chest and feet use "humanoid", legs use
// "humanoid_leggings". Dyeable layers (leather) take the item's dye or the asset's undyed color. Held items are the
// item's icon, held in the hand at the end of right_arm / left_arm.
function dress(root, built, look, opts) {
  const extras = [];
  const equipment = atlas.ready && atlas.meta.equipment;
  if (look && Array.isArray(look.armor) && Array.isArray(opts.armor) && equipment) {
    for (let i = 0; i < 4; i++) {
      const asset = look.armor[i], layerKey = opts.armor[i];
      if (!asset || !layerKey || !equipment[asset]) continue;
      const kinds = [...(opts.baby ? ['humanoid_baby'] : []), i === 2 ? 'humanoid_leggings' : 'humanoid'];
      const layers = kinds.map((k) => equipment[asset][k]).find(Boolean);
      if (!layers) continue;
      for (const [textureKey, undyed] of layers) {
        const tex = atlasTexture(textureKey);
        const piece = tex ? modelActor(layerKey, tex.texture, opts.scale) : null;
        if (!piece) continue;
        if (undyed !== null && undyed !== undefined) {
          const dye = look.dye && look.dye[i] >= 0 ? look.dye[i] : undyed >= 0 ? undyed : 0xA06540;
          tint(piece.material, dye);
        }
        if ((look.foil || 0) & (1 << i)) addArmorGlint(piece);
        root.add(piece.turn);
        extras.push({ turn: piece.turn, material: piece.material, model: { parts: piece.parts, walk: 0, zombie: !!opts.zombie } });
      }
    }
  }
  if (look && Array.isArray(look.armor) && Array.isArray(opts.armor)) {
    for (const wings of wearWings(look, opts)) {
      root.add(wings.turn);
      extras.push({ turn: wings.turn, material: wings.material, wings: wings.parts });
    }
  }
  holdItems(built, look, extras);
  return extras;
}

// The lightmap from the terrain shader, on the CPU: mobs and players take the light where they stand.
// Each light is worked out once for as long as the sky stays as it is; what comes back is shared, so it's only to be read.
const FULL_LIGHT = [1, 1, 1];
const lightTints = { sky: NaN, ambient: NaN, end: NaN, of: new Map() };
function lightTint(light) {
  if (fullbright || typeof light !== 'number') return FULL_LIGHT;
  const u = opaqueMaterial.uniforms;
  if (lightTints.sky !== u.skyBright.value || lightTints.ambient !== u.ambient.value || lightTints.end !== u.endTint.value) {
    Object.assign(lightTints, { sky: u.skyBright.value, ambient: u.ambient.value, end: u.endTint.value });
    lightTints.of.clear();
  }
  let tint = lightTints.of.get(light);
  if (!tint) lightTints.of.set(light, tint = lightTintOf(light, u));
  return tint;
}
function lightTintOf(light, u) {
  const skyB = u.skyBright.value, amb = u.ambient.value;
  const curve = (l) => { const f = l / 15, g = f / (4 - 3 * f); return g + amb * (1 - g); };
  const sky = curve(light >> 4) * skyB, blk = curve(light & 15) * 1.5;
  let c = [blk, blk * ((blk * 0.6 + 0.4) * 0.6 + 0.4), blk * (blk * blk * 0.6 + 0.4)];
  const skyColor = [skyB * 0.65 + 0.35, skyB * 0.65 + 0.35, 1];
  c = c.map((v, i) => v + skyColor[i] * sky);
  if (u.endTint.value > 0.5) c = c.map((v, i) => v * 0.75 + [0.99, 1.12, 1][i] * 0.25);
  c = c.map((v) => Math.min(1, Math.max(0, v * 0.96 + 0.03)));
  c = c.map((v) => v * 0.5 + (1 - Math.pow(1 - v, 4)) * 0.5);
  return c.map((v) => Math.min(1, Math.max(0, v * 0.96 + 0.03)));
}

// The light on something that gives off some of its own.
const glowing = (light, glow) => (typeof light === 'number' && glow ? (light & 0xF0) | Math.max(light & 15, glow) : light);

function lightActor(root, light) {
  const materials = root.userData.materials;
  if (!materials) return;
  const t = lightTint(light);
  for (const m of materials) {
    if (!m) continue;
    const base = m.userData.tint === undefined ? 0xffffff : m.userData.tint;
    m.color.setRGB(((base >> 16) & 255) / 255 * t[0], ((base >> 8) & 255) / 255 * t[1], (base & 255) / 255 * t[2]);
  }
}

// What a renderer adds to its model (26.2 client jar, javap). Most mobs' sizes are in their models; a wither is drawn at twice
// its, and slimes, magma cubes and phantoms by their size, which their width tells (the game grows both together).
// A sulfur cube's model is twice its size, but a small one's isn't.
const CUBE_WIDTH = 0.52, PHANTOM_WIDTH = 0.9;
function actorSize(type, width, baby) {
  if (type === 'minecraft:wither') return 2;
  if (!(width > 0)) return 1;
  if (type === 'minecraft:slime' || type === 'minecraft:magma_cube') return width / CUBE_WIDTH;
  if (type === 'minecraft:sulfur_cube') return width / CUBE_WIDTH * (baby ? 1 : 0.5);
  return type === 'minecraft:phantom' ? width / PHANTOM_WIDTH : 1;
}
// Layers you can see through: a slime's gel, with its face inside, and a sulfur cube's.
const SEE_THROUGH = new Set(['minecraft:slime#outer', 'minecraft:sulfur_cube#main', 'minecraft:sulfur_cube_small#main']);
// Where the ones that aren't standing mobs go: minecarts and boats sit 0.375 up (a boat's model points along its side, hence
// the turn), a leash knot hangs from its middle, a phantom flies lower than its model stands, a sulfur cube's model is about
// its middle, and an end crystal is upright, twice the size and starts a block down.
const isCart = (type) => type === 'minecraft:minecart' || type.endsWith('_minecart');
const isBoat = (type) => /[:_](boat|raft)$/.test(type);
function actorPlace(type, size, baby) {
  const flipped = (y, turn = 0, z = 0) => ({ y, z, turn, sx: -size / 16, sy: -size / 16, sz: size / 16 });
  if (isCart(type)) return flipped(0.375);
  if (isBoat(type)) return flipped(0.375, -Math.PI / 2);
  if (type === 'minecraft:leash_knot') return flipped(0);
  if (type === 'minecraft:phantom') return flipped((1.501 - 1.3125) * size, 0, 0.1875 * size);
  if (type === 'minecraft:sulfur_cube') return flipped((1.501 + 1 / 16 - (baby ? 1.24 : 0.98)) * size);
  if (type === 'minecraft:end_crystal') return { y: -1, sx: 2 / 16, sy: 2 / 16, sz: 2 / 16 };
  return undefined;
}
// Parts the game shows only at times. The server says when with foil's 256 (mod 2.26.4; Look.FOIL_EXTRA), and without it
// they're hidden, as they mostly are in game: chests on a donkey, eggs in a turtle, arms on an armor stand. An illager has its
// arms twice, crossed and free, and shows one or the other; a pillager's are always free.
const EXTRA_PARTS = {
  'minecraft:donkey': ['left_chest', 'right_chest'], 'minecraft:mule': ['left_chest', 'right_chest'], 'minecraft:llama': ['left_chest', 'right_chest'],
  'minecraft:trader_llama': ['left_chest', 'right_chest'], 'minecraft:turtle': ['egg_belly'], 'minecraft:armor_stand': ['left_arm', 'right_arm'],
  'minecraft:evoker': ['left_arm', 'right_arm'], 'minecraft:vindicator': ['left_arm', 'right_arm'], 'minecraft:illusioner': ['left_arm', 'right_arm'],
  'minecraft:pillager': []
};
function hideExtras(type, parts, foil) {
  const names = EXTRA_PARTS[type];
  if (!names) return;
  const shown = type === 'minecraft:pillager' || !!((foil || 0) & 256);
  if (parts.arms) parts.arms.node.visible = !shown;
  for (const name of names) {
    if (!parts[name]) continue;
    // (an armor stand holds things in arms it doesn't show)
    if (type === 'minecraft:armor_stand') { for (const mesh of parts[name].node.children) if (mesh.isMesh) mesh.visible = shown; }
    else parts[name].node.visible = shown;
  }
}
// What's in a minecart, and how many sixteenths up (AbstractMinecart.getDefaultDisplayOffset): the block, at 3/4 size.
const CART_BLOCKS = {
  'minecraft:chest_minecart': ['minecraft:chest', 8], 'minecraft:furnace_minecart': ['minecraft:furnace', 6], 'minecraft:tnt_minecart': ['minecraft:tnt', 6],
  'minecraft:hopper_minecart': ['minecraft:hopper', 1], 'minecraft:spawner_minecart': ['minecraft:spawner', 6], 'minecraft:command_block_minecart': ['minecraft:command_block', 6]
};
// EndCrystalModel.setupAnim: the glass bobs and turns, the inner one and the core the other way about.
const CRYSTAL_TILT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 1).normalize(), Math.PI / 3);
const crystalSpin = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
function turnCrystal(parts, age) {
  const { outer_glass: outer, inner_glass: inner, cube } = parts;
  if (!outer || !inner || !cube) return;
  const f = Math.sin(age * 0.2) / 2 + 0.5;
  outer.node.position.y = outer.pos[1] + ((f * f + f) * 0.4 - 1.4) * 8;
  crystalSpin.setFromAxisAngle(UP, age * 3 * DEG);
  outer.node.quaternion.copy(crystalSpin).multiply(CRYSTAL_TILT);
  inner.node.quaternion.copy(CRYSTAL_TILT).multiply(crystalSpin);
  cube.node.quaternion.copy(inner.node.quaternion);
}

// Projectiles are not living entities, so they skip LivingEntityRenderer's flip and lift and use their own
// renderer's transform (26.2 client jar, javap): ArrowRenderer and LlamaSpitRenderer rotate Y by yRot - 90 then Z by
// xRot; ThrownTridentRenderer uses xRot + 90; WitherSkullRenderer scales (-1, -1, 1) and turns the skull's head part;
// ShulkerBulletRenderer spins by age and scales (-0.5, -0.5, 0.5) under a 1.5x translucent shell.
const PROJECTILES = {
  'minecraft:arrow': 'arrow', 'minecraft:spectral_arrow': 'arrow', 'minecraft:trident': 'trident', 'minecraft:wither_skull': 'skull',
  'minecraft:shulker_bullet': 'bullet', 'minecraft:llama_spit': 'spit', 'minecraft:wind_charge': 'plain', 'minecraft:breeze_wind_charge': 'plain'
};
// Projectiles that vanilla draws as a flat camera-facing texture: [size in blocks, height of its centre].
const BILLBOARDS = { 'minecraft:dragon_fireball': [2, 0.5], 'minecraft:fishing_bobber': [0.5, 0.25] };
const unflipped = (s) => ({ y: 0, sx: s / 16, sy: s / 16, sz: s / 16 });
function buildProjectile(entity, kind) {
  const map = models.data && models.data.entities[entity.type];
  if (!map) return null;
  const look = entity.look || {};
  let tex = entityTexture(entity.type);
  if (entity.type === 'minecraft:arrow' && look.mainTint >= 0) tex = atlasTexture('minecraft:entity/projectiles/arrow_tipped') || tex;
  if (entity.type === 'minecraft:wither_skull' && ((look.foil || 0) & 128)) tex = atlasTexture('minecraft:entity/wither/wither_invulnerable') || tex;
  if (!tex) return null;
  const place = kind === 'skull' ? { y: 0, sx: -1 / 16, sy: -1 / 16, sz: 1 / 16 }
    : kind === 'bullet' ? { y: 0, sx: -0.5 / 16, sy: -0.5 / 16, sz: 0.5 / 16 } : unflipped(1);
  const built = modelActor(map.main, tex.texture, 1, place);
  if (!built) return null;
  const root = new THREE.Group();
  root.add(built.turn);
  const materials = [built.material];
  if (kind === 'bullet') {
    const shell = modelActor(map.main, tex.texture, 1, { y: 0, sx: -0.75 / 16, sy: -0.75 / 16, sz: 0.75 / 16 });
    if (shell) {
      Object.assign(shell.material, { transparent: true, opacity: 0.15, depthWrite: false, alphaTest: 0 });
      built.turn.add(shell.turn);
      materials.push(shell.material);
    }
  }
  root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, projectile: kind,
    turn: built.turn, parts: built.parts, materials, lookKey: lookKey(look) };
  return root;
}

function buildEntity(entity) {
  const look0 = entity.look || {};
  if (entity.type === 'minecraft:lightning_bolt') return buildLightning(entity);
  const projectileKind = PROJECTILES[entity.type];
  if (projectileKind && atlas.ready) {
    const root = buildProjectile(entity, projectileKind);
    if (root) return root;
  }
  if (BILLBOARDS[entity.type] && atlas.ready) {
    const key = atlas.meta.entities && atlas.meta.entities[entity.type];
    const rect = key ? atlasRect(key) : null;
    if (rect) {
      const [size, centre] = BILLBOARDS[entity.type];
      const sprite = spriteActor(rect, size);
      sprite.position.y = centre;
      const root = new THREE.Group();
      root.add(sprite);
      root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, still: true,
        materials: [sprite.material], lookKey: lookKey(look0) };
      return root;
    }
  }
  if (entity.type === 'minecraft:item' && entity.item && atlas.ready && files.items) {
    // ItemEntityRenderer: the ground display transform, spinning and bobbing.
    const obj = buildItem(entity.item, 'ground', { color: typeof look0.mainTint === 'number' ? look0.mainTint : -1, foil: !!((look0.foil || 0) & 16) });
    if (obj) {
      const root = new THREE.Group();
      const spin = new THREE.Group();
      spin.add(obj);
      root.add(spin);
      root.userData = { kind: 'entity', id: entity.id, type: entity.type, item: entity.item, baby: false, hasTexture: true, hasModel: true,
        bob: Math.random() * 6, spin, materials: obj.userData.materials, lookKey: lookKey(look0) };
      return root;
    }
  }
  if (entity.type !== 'minecraft:item' && entity.item && atlas.ready && !(models.data && models.data.entities[entity.type])) {
    // ThrownItemRenderer: the item, facing the camera (splash and lingering potions take their potion color).
    const icon = itemIconCanvas(entity.item, typeof look0.mainTint === 'number' ? look0.mainTint : -1);
    if (icon) {
      const texture = pixelTexture(icon);
      texture.flipY = true; texture.needsUpdate = true;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, alphaTest: 0.1 }));
      const size = entity.type === 'minecraft:fireball' || entity.type === 'minecraft:dragon_fireball' ? 1.5 : 0.5;
      sprite.scale.set(size, size, 1);
      sprite.position.y = Math.max(0.12, (entity.height || 0.25) / 2);
      const root = new THREE.Group();
      root.add(sprite);
      root.userData = { kind: 'entity', id: entity.id, type: entity.type, item: entity.item, baby: false, hasTexture: true, hasModel: true, lookKey: lookKey(look0), still: true,
        materials: [sprite.material] };
      return root;
    }
  }
  if (entity.type === 'minecraft:area_effect_cloud') {
    const root = new THREE.Group();
    root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, lookKey: lookKey(look0), still: true, cloud: true };
    return root;
  }
  if (entity.type === 'minecraft:item' && entity.item && atlas.ready) {
    const rect = itemIcon(entity.item);
    if (rect) {
      const root = new THREE.Group();
      const sprite = spriteActor({ u: rect.u, v: rect.v, w: Math.min(16, rect.w), h: Math.min(16, rect.h) }, 0.35);
      root.add(sprite);
      root.userData = { kind: 'entity', id: entity.id, type: entity.type, item: entity.item, baby: !!entity.baby, hasTexture: true, hasModel: true, bob: Math.random() * 6,
        materials: [sprite.material] };
      return root;
    }
  }
  if (isFrame(entity.type)) return buildFrame(entity);
  if (entity.type === 'minecraft:painting' && look0.texture) return buildPainting(entity);
  if (look0.display) return buildDisplay(entity);
  if (entity.type === 'minecraft:falling_block' || entity.type === 'minecraft:tnt') {
    // (which block is falling: mod 2.28.1)
    const block = atlas.ready && files.items && buildItem(entity.type === 'minecraft:tnt' ? entity.type : look0.main, 'none');
    const root = new THREE.Group();
    if (block) { block.position.y = 0.5; root.add(block); }
    root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, still: true, waits: !atlas.ready || !files.items,
      materials: block ? block.userData.materials : [], lookKey: lookKey(look0) };
    return root;
  }
  if (entity.type === 'minecraft:experience_orb' && atlas.ready) {
    const key = atlas.meta.entities && atlas.meta.entities['minecraft:experience_orb'];
    const rect = key ? atlasRect(key) : null;
    if (rect) {
      const root = new THREE.Group();
      const sprite = spriteActor(rect, 0.25, [0, 0.75, 0.25, 0.25]);
      root.add(sprite);
      // ExperienceOrbRenderer lifts the orb's block light, so orbs glow a little in the dark.
      root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, bob: Math.random() * 6,
        materials: [sprite.material], glow: 8 };
      return root;
    }
  }
  const map = models.data && models.data.entities[entity.type];
  if (map) {
    const look = entity.look || {};
    // Variant geometry (cold/warm pig, cow, chicken) and the variant's exact texture, as the server read them.
    const climate = look.model && look.model !== 'normal' && map.variants ? look.model : null;
    let mainLayer = climate && map.variants[climate] ? map.variants[climate] : map.main;
    let babyLayer = climate && map.variants[climate + '_baby'] ? map.variants[climate + '_baby'] : map.baby;
    const suffix = entity.baby && !map.babyWearsAdult ? '_baby' : '';
    const variantTex = variantTexture(entity.type, look, suffix);
    const babyTex = entity.baby ? (variantTex || babyEntityTexture(entity.type) || (map.babyWearsAdult ? entityTexture(entity.type) : null)) : null;
    const useBabyLayer = entity.baby && babyLayer && babyTex;
    const tex = useBabyLayer ? babyTex : (variantTexture(entity.type, look) || entityTexture(entity.type));
    const scale = (entity.baby && !useBabyLayer ? 0.5 : 1) * actorSize(entity.type, entity.width, entity.baby);
    const place = actorPlace(entity.type, scale, entity.baby);
    const built = tex ? modelActor(useBabyLayer ? babyLayer : mainLayer, tex.texture, scale, place) : null;
    if (built) {
      const root = new THREE.Group();
      root.add(built.turn);
      hideExtras(entity.type, built.parts, look.foil);
      const fish = entity.type === 'minecraft:tropical_fish';
      if (fish && look.mainTint >= 0) tint(built.material, look.mainTint);
      const zombie = ZOMBIE_ARMS.has(entity.type);
      const extras = [];
      for (const layerKey of (useBabyLayer ? map.babyOverlays : map.overlays) || []) {
        const wool = isWool(layerKey);
        if (wool && look.wool === -2) continue;
        const pattern = fish && atlasTexture(FISH_PATTERNS[look.variant]);
        if (fish && !pattern) continue;
        const tex2 = pattern || overlayTexture(entity.type, layerKey) || tex;
        const extra = modelActor(fish ? mainLayer.replace('#main', '#pattern') : layerKey, tex2.texture, scale, place);
        if (!extra) continue;
        if (fish && look.offTint >= 0) tint(extra.material, look.offTint);
        if (wool && look.wool >= 0) tint(extra.material, look.wool);
        root.add(extra.turn);
        extras.push({ turn: extra.turn, material: extra.material, model: { parts: extra.parts, walk: 0, zombie } });
      }
      extras.push(...dress(root, built, look, { armor: (useBabyLayer && map.babyArmor) || map.armor, scale, baby: !!useBabyLayer, type: entity.type, zombie }));
      const [cargo, up] = CART_BLOCKS[entity.type] || [];
      const block = cargo && files.items ? buildItem(cargo, 'none') : null;
      if (block) {
        block.scale.setScalar(0.75);
        block.rotation.y = Math.PI / 2;
        block.position.y = 0.375 + 0.75 * ((up - 8) / 16 + 0.5);
        built.turn.add(block);
        extras.push(...block.userData.materials.map((material) => ({ material })));
      }
      root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: !!entity.baby, hasTexture: true, hasModel: true,
        model: { parts: built.parts, walk: 0, zombie }, turn: built.turn, extras, last: null,
        materials: [built.material, ...extras.map((e) => e.material)], lookKey: lookKey(look) };
      return root;
    }
  }
  const width = Number.isFinite(entity.width) && entity.width > 0 ? entity.width : 0.6;
  const height = Number.isFinite(entity.height) && entity.height > 0 ? entity.height : 1.0;
  const tex = entityTexture(entity.type);
  // Something of the game's own that there's nothing to draw with: one that isn't seen there either (markers, interactions), or
  // that the mod says nothing about (paintings and displays before 2.29.0). Only what another mod adds gets a plain box.
  if (!tex && entity.type.startsWith('minecraft:')) {
    const root = new THREE.Group();
    root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: !!entity.baby, hasTexture: false, hasModel: false, still: true, materials: [] };
    return root;
  }
  let g;
  if (tex) {
    // Fallback model: the 8x8x8 box-UV head region of the real texture stretched over the hitbox.
    g = boxGeometry(8, 8, 8, 0, 0, tex.w, tex.h);
    g.scale(width / 8, height / 8, width / 8);
  } else {
    g = new THREE.BoxGeometry(width, height, width);
  }
  const material = tex
    ? new THREE.MeshBasicMaterial({ map: tex.texture, alphaTest: 0.1 })
    : new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL((Math.abs(hash(entity.type || '')) % 360) / 360, 0.4, 0.45) });
  if (!tex) tint(material, material.color.getHex());
  const mesh = new THREE.Mesh(g, material);
  mesh.position.y = height / 2;
  const root = new THREE.Group();
  root.add(mesh);
  root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: !!entity.baby, hasTexture: !!tex, hasModel: false, materials: [material] };
  return root;
}

// An item frame as ItemFrameRenderer draws it: the block model item_frame (template_item_frame, or its wider one around a map) against
// the wall, floor or ceiling it's on, and in front of it what's in it, at half size and turned an eighth at a time. The mod says what
// that is from 2.28.1 (look.main, look.variant, and foil's 512 for a frame that isn't seen); without it a frame is empty.
const isFrame = (type) => type === 'minecraft:item_frame' || type === 'minecraft:glow_item_frame';
const FRAME_BACK = 0.46875; // how far its position is from the middle of the block it's in
const FRAME_BOXES = {
  item: [['back', 3, 3, 15.5, 13, 13, 16], ['wood', 2, 2, 15, 14, 3, 16], ['wood', 2, 13, 15, 14, 14, 16], ['wood', 2, 3, 15, 3, 13, 16], ['wood', 13, 3, 15, 14, 13, 16]],
  map: [['back', 1, 1, 15.001, 15, 15, 16], ['wood', 0, 0, 15.001, 16, 1, 16], ['wood', 0, 15, 15.001, 16, 16, 16], ['wood', 0, 1, 15.001, 1, 15, 16], ['wood', 15, 1, 15.001, 16, 15, 16]]
};
function frameGeometry(type, map) {
  const quads = [];
  for (const [part, x0, y0, z0, x1, y1, z1] of FRAME_BOXES[map ? 'map' : 'item']) {
    const r = atlasRect(part === 'wood' ? 'minecraft:block/birch_planks' : 'minecraft:block/' + type.slice(10));
    if (!r) continue;
    const at = (x, y, z) => [x / 16, y / 16, z / 16], uv = (u, v) => [(r.u + u * r.w / 16) / atlas.size, (r.v + v * r.h / 16) / atlas.size];
    // each face's corners from its top left, seen from outside, with the texture where the block model puts it; then the side it's on, for its shade
    const face = (corners, [u0, v0, u1, v1], side) => quads.push([...corners.flat(), ...uv(u0, v0), ...uv(u0, v1), ...uv(u1, v1), ...uv(u1, v0), -1, side, 1]);
    face([at(x1, y1, z0), at(x1, y0, z0), at(x0, y0, z0), at(x0, y1, z0)], [16 - x1, 16 - y1, 16 - x0, 16 - y0], 2);
    face([at(x0, y1, z1), at(x0, y0, z1), at(x1, y0, z1), at(x1, y1, z1)], [x0, 16 - y1, x1, 16 - y0], 3);
    if (part === 'back') continue;
    face([at(x0, y1, z0), at(x0, y0, z0), at(x0, y0, z1), at(x0, y1, z1)], [z0, 16 - y1, z1, 16 - y0], 4);
    face([at(x1, y1, z1), at(x1, y0, z1), at(x1, y0, z0), at(x1, y1, z0)], [16 - z1, 16 - y1, 16 - z0, 16 - y0], 5);
    face([at(x0, y1, z0), at(x0, y1, z1), at(x1, y1, z1), at(x1, y1, z0)], [x0, z0, x1, z1], 1);
    face([at(x0, y0, z1), at(x0, y0, z0), at(x1, y0, z0), at(x1, y0, z1)], [x0, 16 - z1, x1, 16 - z0], 0);
  }
  return quads.length ? quadGeometry(quads, null, -1) : null;
}
function buildFrame(entity) {
  const look = entity.look || {}, item = look.main && look.main !== 'minecraft:air' ? look.main : null;
  const root = new THREE.Group(), turn = new THREE.Group(), materials = [];
  turn.rotation.set((entity.pitch || 0) * DEG, (180 - (entity.yaw || 0)) * DEG, 0, 'XYZ');
  root.add(turn);
  const unseen = !!((look.foil || 0) & 512), map = item === 'minecraft:filled_map';
  const wood = atlas.ready && !unseen ? frameGeometry(entity.type, map) : null;
  if (wood) {
    const mesh = new THREE.Mesh(wood, itemMaterial(false));
    mesh.position.set(-0.5, -0.5, -0.5 - FRAME_BACK);
    turn.add(mesh);
    materials.push(mesh.material);
  }
  const obj = item && atlas.ready && files.items ? buildItem(item, 'fixed', { color: typeof look.mainTint === 'number' ? look.mainTint : -1, foil: !!((look.foil || 0) & 16) }) : null;
  if (obj) {
    const holder = new THREE.Group();
    holder.position.z = (unseen ? 0.5 : 0.4375) - FRAME_BACK;
    holder.rotation.z = (Number(look.variant) || 0) * (map ? 90 : 45) * DEG;
    holder.scale.setScalar(0.5);
    holder.add(obj);
    turn.add(holder);
    materials.push(...obj.userData.materials);
  }
  root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, still: true, waits: !atlas.ready || (!!item && !files.items),
    materials, glow: entity.type === 'minecraft:glow_item_frame' ? (item ? 15 : 5) : 0, lookKey: lookKey(look) };
  return root;
}

// A painting as PaintingRenderer draws it: a board a sixteenth of a block thick, its picture on the front and the game's plain back
// on the other sides. The mod says which and how many blocks it covers (2.29.0: look.texture, look.variant "4x3"); its position is its
// middle. The pictures come from the game's own files, so one that a mod or a data pack adds shows its back.
const PAINTING_RE = /^minecraft:painting\/([a-z0-9_]{1,64})$/;
const paintingTexture = (name) => capeTexture('/api/mc/textures/painting/' + name + '.png');
function buildPainting(entity) {
  const look = entity.look, [w, h] = (/^(\d{1,2})x(\d{1,2})$/.exec(look.variant || '') || [0, 1, 1]).slice(1).map((n) => Math.max(1, Number(n)));
  const x = w / 2, y = h / 2, z = 1 / 32, t = 1 / 16;
  const face = (corners, [u0, v0, u1, v1], side) => [...corners.flat(), u0, v0, u0, v1, u1, v1, u1, v0, -1, side, 1];
  const front = quadGeometry([face([[x, y, -z], [x, -y, -z], [-x, -y, -z], [-x, y, -z]], [0, 0, 1, 1], -1)], null, -1);
  // the back's texture is one block, over and over
  const back = [];
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) {
    const x0 = i - x, x1 = x0 + 1, y0 = j - y, y1 = y0 + 1;
    back.push(face([[x0, y1, z], [x0, y0, z], [x1, y0, z], [x1, y1, z]], [0, 0, 1, 1], -1));
    if (!i) back.push(face([[x0, y1, -z], [x0, y0, -z], [x0, y0, z], [x0, y1, z]], [0, 0, t, 1], -1));
    if (i === w - 1) back.push(face([[x1, y1, z], [x1, y0, z], [x1, y0, -z], [x1, y1, -z]], [0, 0, t, 1], -1));
    if (!j) back.push(face([[x0, y0, z], [x0, y0, -z], [x1, y0, -z], [x1, y0, z]], [0, 0, 1, t], -1));
    if (j === h - 1) back.push(face([[x0, y1, -z], [x0, y1, z], [x1, y1, z], [x1, y1, -z]], [0, 0, 1, t], -1));
  }
  const name = PAINTING_RE.exec(look.texture);
  const root = new THREE.Group(), turn = new THREE.Group();
  turn.rotation.y = (180 - (entity.yaw || 0)) * DEG;
  root.add(turn);
  const materials = [[front, name ? name[1] : 'back'], [quadGeometry(back, null, -1), 'back']].map(([geometry, file]) => {
    const material = new THREE.MeshBasicMaterial({ map: paintingTexture(file), vertexColors: true });
    turn.add(new THREE.Mesh(geometry, material));
    return material;
  });
  root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, still: true, materials, lookKey: lookKey(look) };
  return root;
}

// Text, item and block displays (DisplayRenderer), from what the mod says in look.display (2.29.0; mc/Displays.java): b, how it turns to
// whoever's looking (0 not at all, 1 around its upright axis, 2 up and down, 3 both), m, its own transformation (translation, left
// rotation, scale, right rotation), and d, how many ticks a change of that takes.
const blockModels = new Map(); // where the mod keeps a block's model -> it, or null while it loads
function blockModel(path) {
  if (!blockModels.has(path)) {
    blockModels.set(path, null);
    retrying(async () => { const r = await fetch(path, { credentials: 'same-origin' }); if (!r.ok) throw new Error('block HTTP ' + r.status); return r.json(); })
      .then((m) => blockModels.set(path, m), () => blockModels.set(path, { q: [] }));
  }
  return blockModels.get(path);
}
function buildDisplay(entity) {
  const look = entity.look, d = look.display;
  const root = new THREE.Group(), outer = new THREE.Group(), mid = new THREE.Group(), inner = new THREE.Group();
  root.add(outer); outer.add(mid); mid.add(inner);
  let materials = [], waits = false;
  if (Array.isArray(d.text)) {
    waits = !files.font;
    const mesh = textDisplay(d);
    if (mesh) { inner.add(mesh); materials = [mesh.material]; }
  } else if (look.main && look.main !== 'minecraft:air') {
    waits = !atlas.ready || !files.items;
    const color = typeof look.mainTint === 'number' ? look.mainTint : -1;
    if (entity.type === 'minecraft:block_display') {
      const model = look.model && atlas.ready ? blockModel(look.model) : null;
      waits ||= !!look.model && !model;
      if (model?.q?.length) {
        const tints = [...Array(4)].map(() => ['c', model.c >= 0 ? model.c : 0xFFFFFF]);
        const mesh = new THREE.Mesh(quadGeometry(model.q, tints, -1), itemMaterial(false));
        inner.add(mesh);
        materials = [mesh.material];
      } else if (!waits) {
        // drawn by its own code in the game, not from a block model (a chest, a head): as the item is
        const obj = buildItem(look.main, 'none');
        if (obj) { obj.position.addScalar(0.5); inner.add(obj); materials = obj.userData.materials; }
      }
    } else if (!waits) {
      const obj = buildItem(look.main, d.ctx || 'none', { color, foil: !!((look.foil || 0) & 16) });
      if (obj) {
        const turned = new THREE.Group();
        turned.rotation.y = Math.PI;
        turned.add(obj);
        inner.add(turned);
        materials = obj.userData.materials;
      }
    }
  }
  root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, still: true, waitsFor: waits ? () => (Array.isArray(d.text) ? !!files.font
    : atlas.ready && !!files.items && !(look.model && !blockModel(look.model))) : null, display: { outer, mid, inner }, materials, lookKey: lookKey(look) };
  return root;
}

// Where a display is within itself, eased from its last transformation to a new one, and turned to the camera as it asks.
const displayTurn = new THREE.Euler(0, 0, 0, 'YXZ');
function placeDisplay(root, look, s) {
  const { outer, mid, inner } = root.userData.display, d = look && look.display;
  if (!d || !Array.isArray(d.m) || d.m.length < 14) return;
  const st = s.display || (s.display = {}), key = d.m.join(), now = performance.now(); // (kept with its track, so new text doesn't start it over)
  const read = (m) => ({ t: new THREE.Vector3(m[0], m[1], m[2]), l: new THREE.Quaternion(m[3], m[4], m[5], m[6]).normalize(),
    s: new THREE.Vector3(m[7], m[8], m[9]), r: new THREE.Quaternion(m[10], m[11], m[12], m[13]).normalize() });
  if (st.key !== key) {
    const to = read(d.m);
    st.from = st.at || to; st.to = to; st.start = now; st.ms = st.at ? Math.min(d.d || 0, 1200) * 50 : 0; st.key = key;
  }
  const f = st.ms > 0 ? Math.min(1, (now - st.start) / st.ms) : 1;
  st.at = f >= 1 ? st.to : { t: st.from.t.clone().lerp(st.to.t, f), l: st.from.l.clone().slerp(st.to.l, f), s: st.from.s.clone().lerp(st.to.s, f), r: st.from.r.clone().slerp(st.to.r, f) };
  outer.position.copy(st.at.t); outer.quaternion.copy(st.at.l);
  // (a scale of nothing can't be turned back into one: as good as nothing instead)
  mid.scale.set(st.at.s.x || 1e-4, st.at.s.y || 1e-4, st.at.s.z || 1e-4); inner.quaternion.copy(st.at.r);
  displayTurn.setFromQuaternion(camera.quaternion, 'YXZ');
  root.rotation.set(d.b === 2 || d.b === 3 ? displayTurn.x : s.pitch * DEG, d.b === 1 || d.b === 3 ? displayTurn.y : -s.yaw * DEG, 0, 'YXZ');
}

// A text display's lines, broken where the game breaks them (Font.split: at the last space that fits, or in the word when none does).
function wrapText(segs, width) {
  const lines = [];
  let line = [], w = 0, space = -1; // line: [letter, color, flags]
  const push = (l) => { while (l.length && l.at(-1)[0] === ' ') l.pop(); lines.push(l); };
  const measure = (l) => l.reduce((n, [c, , f]) => n + glyphAdvance(c, f & 1), 0);
  for (const [text, color, flags = 0] of segs) {
    for (const c of String(text).replace(/[\ue000-\uf8ff]/g, '')) { // (a resource pack's own pictures aren't in the game's font)
      if (c === '\n') { push(line); line = []; w = 0; space = -1; continue; }
      if (c === ' ') space = line.length;
      line.push([c, color, flags]);
      w += glyphAdvance(c, flags & 1);
      if (w <= width || c === ' ' || line.length < 2) continue;
      const cut = space > 0 ? space : line.length - 1, rest = line.slice(space > 0 ? cut + 1 : cut);
      push(line.slice(0, cut));
      line = rest; w = measure(rest); space = -1;
    }
  }
  push(line);
  // letters that look the same together again, as drawText takes them
  return lines.map((l) => {
    const out = [];
    for (const [c, color, flags] of l) { const p = out.at(-1); if (p && p[1] === color && p[2] === flags) p[0] += c; else out.push([c, color, flags]); }
    return out;
  });
}
const TEXT_SCALE = 4, LINE_HEIGHT = 10;
function textDisplay(d) {
  const lines = wrapText(d.text, d.w > 0 ? d.w : 200).slice(0, 100);
  if (!lines.some((l) => l.length)) return null;
  const widths = lines.map(measureText), width = Math.max(1, ...widths), height = lines.length * LINE_HEIGHT - 1;
  const s = Math.max(1, Math.min(TEXT_SCALE, Math.floor(4096 / Math.max(width + 2, height + 2))));
  const c = document.createElement('canvas');
  c.width = (width + 2) * s; c.height = (height + 2) * s;
  const g = c.getContext('2d');
  // f: 1 shadow, 2 seen through walls, 4 the game's own background, 8 to the left, 16 to the right
  const bg = d.f & 4 ? 0x40000000 : d.bg | 0;
  if (bg >>> 24) { g.fillStyle = `rgba(${bg >> 16 & 255},${bg >> 8 & 255},${bg & 255},${(bg >>> 24) / 255})`; g.fillRect(0, 0, c.width - s, c.height - s); }
  // (the game draws text that's as good as clear, under 4 of 255, solid)
  const alpha = (d.o < 4 ? 255 : d.o) / 255;
  lines.forEach((l, i) => {
    const x = d.f & 8 ? 0 : d.f & 16 ? width - widths[i] : Math.floor(width / 2 - widths[i] / 2);
    if (l.length) drawText(g, l, x + 1, i * LINE_HEIGHT + 1, s, { shadow: !!(d.f & 1), alpha });
  });
  const texture = pixelTexture(c);
  texture.flipY = true; texture.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, alphaTest: 0.01, side: THREE.FrontSide, depthTest: !(d.f & 2) });
  material.userData.ownMap = true;
  const PX = 0.025; // blocks to a pixel of text
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry((width + 2) * PX, (height + 2) * PX), material);
  mesh.position.set(PX, (height + 1 - (height + 2) / 2) * PX, 0);
  mesh.renderOrder = 3;
  return mesh;
}

// ---------- vanilla entity models ----------
// The server reads Minecraft's own model definitions (LayerDefinitions.createRoots) out of the client jar and ships
// them as data. These functions rebuild ModelPart.Cube and PartPose exactly: same vertex order, same box UVs, parts
// posed with translate, then rotation Z*Y*X, then scale, in 1/16 block units, under the renderer's scale(-1, -1, 1)
// and translate(0, -1.501, 0).
const models = { url: null, data: null, geometry: new Map() };

async function loadModels(url) {
  if (!url || models.url === url) return;
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('models HTTP ' + response.status);
  models.data = await response.json();
  models.url = url;
  models.geometry.clear();
  for (const [key, root] of actorMeshes) { actorRoot.remove(root); disposeActor(root); actorMeshes.delete(key); }
}

// Faces as ModelPart.Cube builds them. Vertex indices: 0 (x0,y0,z0) 1 (x1,y0,z0) 2 (x1,y1,z0) 3 (x0,y1,z0)
// 4 (x0,y0,z1) 5 (x1,y0,z1) 6 (x1,y1,z1) 7 (x0,y1,z1). UV corners name the u/v stops below. Bit = visibleFaces mask.
const CUBE_FACES = [
  { bit: 1, v: [5, 4, 0, 1], uv: ['m', 'r', 'n', 's'] },   // down
  { bit: 2, v: [2, 3, 7, 6], uv: ['n', 's', 'o', 'r'] },   // up
  { bit: 16, v: [0, 4, 7, 3], uv: ['l', 's', 'm', 't'] },  // west
  { bit: 4, v: [1, 0, 3, 2], uv: ['m', 's', 'n', 't'] },   // north
  { bit: 32, v: [5, 1, 2, 6], uv: ['n', 's', 'p', 't'] },  // east
  { bit: 8, v: [4, 5, 6, 7], uv: ['p', 's', 'q', 't'] }    // south
];

// Outward normals per face in model space (ModelPart.Polygon: a mirrored cube negates x), for the entity lighting.
const CUBE_NORMALS = { 1: [0, -1, 0], 2: [0, 1, 0], 16: [-1, 0, 0], 4: [0, 0, -1], 32: [1, 0, 0], 8: [0, 0, 1] };
function cubeGeometry(cubes, tw, th) {
  const pos = [], uv = [], index = [], normal = [];
  for (const c of cubes) {
    const [ox, oy, oz, dx, dy, dz, tu0, tv0, gx, gy, gz, mirror, su, sv, mask] = c;
    const w = tw * (su || 1), h = th * (sv || 1);
    let x0 = ox - gx, x1 = ox + dx + gx;
    const y0 = oy - gy, y1 = oy + dy + gy, z0 = oz - gz, z1 = oz + dz + gz;
    if (mirror) { const t = x0; x0 = x1; x1 = t; }
    const corners = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const u = Math.trunc(tu0), v = Math.trunc(tv0);
    const stops = { l: u, m: u + dz, n: u + dz + dx, o: u + dz + dx + dx, p: u + dz + dx + dz, q: u + dz + dx + dz + dx, r: v, s: v + dz, t: v + dz + dy };
    for (const face of CUBE_FACES) {
      if (!(mask & face.bit)) continue;
      const u1 = stops[face.uv[0]], v1 = stops[face.uv[1]], u2 = stops[face.uv[2]], v2 = stops[face.uv[3]];
      // Polygon remaps its four vertices to (u2,v1) (u1,v1) (u1,v2) (u2,v2), and reverses them when mirrored.
      let quad = face.v.map((i, k) => ({ p: corners[i], t: [[u2, v1], [u1, v1], [u1, v2], [u2, v2]][k] }));
      if (mirror) quad = quad.reverse();
      const b = pos.length / 3;
      const n = CUBE_NORMALS[face.bit];
      for (const q of quad) { pos.push(q.p[0], q.p[1], q.p[2]); uv.push(q.t[0] / w, q.t[1] / h); normal.push(mirror ? -n[0] : n[0], n[1], n[2]); }
      index.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  geometry.userData.shared = true;
  return geometry;
}

// Vanilla entity lighting (Lighting.setupLevel): two fixed world-space lights, each 0.6 diffuse over 0.4 ambient and
// clamped to 1, so a mob's top is bright and its sides fall off the way they do in game. The light level where the
// mob stands (lightActor) multiplies on top through the material color.
const ENTITY_LIGHT_0 = new THREE.Vector3(0.2, 1, -0.7).normalize();
const ENTITY_LIGHT_1 = new THREE.Vector3(-0.2, 1, 0.7).normalize();
function shadeEntity(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.entityLight0 = { value: ENTITY_LIGHT_0 };
    shader.uniforms.entityLight1 = { value: ENTITY_LIGHT_1 };
    shader.vertexShader = 'varying vec3 vEntityN;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n  vEntityN = mat3(modelMatrix) * normal;');
    shader.fragmentShader = 'uniform vec3 entityLight0;\nuniform vec3 entityLight1;\nvarying vec3 vEntityN;\n' + shader.fragmentShader.replace('#include <opaque_fragment>',
      `float entityN = length(vEntityN);
  if (entityN > 0.001) {
    vec3 n = vEntityN / entityN;
    outgoingLight *= min(1.0, (max(0.0, dot(entityLight0, n)) + max(0.0, dot(entityLight1, n))) * 0.6 + 0.4);
  }
  #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'liveview-entity-light';
  return material;
}

function buildParts(layerKey, part, path, material, parts, tw, th) {
  const node = new THREE.Group();
  const [x, y, z, xr, yr, zr, xs, ys, zs] = part.pose;
  node.position.set(x, y, z);
  node.rotation.order = 'ZYX';
  node.rotation.set(xr, yr, zr);
  node.scale.set(xs || 1, ys || 1, zs || 1);
  if (part.cubes.length) {
    const key = layerKey + '/' + path;
    let geometry = models.geometry.get(key);
    if (!geometry) { geometry = cubeGeometry(part.cubes, tw, th); models.geometry.set(key, geometry); }
    node.add(new THREE.Mesh(geometry, material));
  }
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (name && !parts[name]) parts[name] = { node, base: [xr, yr, zr], pos: [x, y, z] };
  for (const [childName, child] of Object.entries(part.children)) {
    node.add(buildParts(layerKey, child, path + '/' + childName, material, parts, tw, th));
  }
  return node;
}

// place: the renderer's transform under the model. Living entities (the default) use LivingEntityRenderer's
// scale(-1, -1, 1) and translate(0, -1.501, 0); projectiles pass their own renderer's.
function modelActor(layerKey, texture, scale, place) {
  const layer = models.data && (models.data.layers[layerKey] || (layerKey.startsWith('wings#') && WINGS[layerKey.slice(6)]));
  if (!layer || !texture) return null;
  const material = shadeEntity(new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.1, side: THREE.DoubleSide }));
  if (SEE_THROUGH.has(layerKey)) material.transparent = true;
  const parts = {};
  const model = buildParts(layerKey, layer.root, '', material, parts, layer.tw, layer.th);
  const holder = new THREE.Group();
  const at = place || { y: 1.501 * scale, sx: -scale / 16, sy: -scale / 16, sz: scale / 16 };
  holder.position.set(0, at.y, at.z || 0);
  holder.rotation.y = at.turn || 0;
  holder.scale.set(at.sx, at.sy, at.sz);
  holder.add(model);
  const turn = new THREE.Group();
  turn.add(holder);
  return { turn, parts, material };
}

// Limb names used by vanilla's biped and quadruped models; setupAnim is Java code, so the swing is rebuilt from these.
const ZOMBIE_ARMS = new Set(['minecraft:zombie', 'minecraft:husk', 'minecraft:drowned', 'minecraft:zombie_villager', 'minecraft:giant', 'minecraft:zombified_piglin']);
function disposeActor(root) {
  if (root.userData && root.userData.shadow) dropShadow(root);
  root.traverse((node) => {
    if (node.geometry && !node.geometry.userData.shared && !node.userData.glint) node.geometry.dispose();
    if (node.material && !node.material.userData.shared) {
      if (node.material.map && (node.isSprite || node.material.userData.ownMap)) node.material.map.dispose();
      node.material.dispose();
    }
  });
}

function poseProjectile(root, s, dt) {
  const ud = root.userData, turn = ud.turn;
  switch (ud.projectile) {
    case 'arrow': case 'spit':
      turn.rotation.set(0, (s.yaw - 90) * DEG, s.pitch * DEG, 'YZX');
      turn.position.y = ud.projectile === 'spit' ? 0.15 : 0;
      break;
    case 'trident':
      turn.rotation.set(0, (s.yaw - 90) * DEG, (s.pitch + 90) * DEG, 'YZX');
      break;
    case 'skull': {
      // SkullModel.setupAnim: head yRot and xRot from the entity's rotation.
      const head = ud.parts.head;
      if (head) head.node.rotation.set(s.pitch * DEG, s.yaw * DEG, 0);
      break;
    }
    case 'bullet': {
      const age = ud.age = (ud.age || 0) + dt * 20;
      turn.position.y = 0.15;
      turn.rotation.set(Math.cos(age * 0.1) * Math.PI, Math.sin(age * 0.1) * Math.PI, Math.sin(age * 0.15) * 2 * Math.PI, 'YXZ');
      break;
    }
    default: break;
  }
}

// Trails the client spawns for flying projectiles each tick (AbstractArrow, SpectralArrow, AbstractHurtingProjectile,
// ShulkerBullet, EyeOfEnder, FireworkRocketEntity). Velocity comes from the played-back motion.
const TRAILS = {
  'minecraft:wither_skull': 'smoke', 'minecraft:fireball': 'smoke', 'minecraft:small_fireball': 'smoke', 'minecraft:dragon_fireball': 'breath',
  'minecraft:shulker_bullet': 'end_rod', 'minecraft:eye_of_ender': 'portal', 'minecraft:firework_rocket': 'firework',
  'minecraft:spectral_arrow': 'spectral', 'minecraft:arrow': 'arrow'
};
function projectileTrail(root, entity, s, dt) {
  const ud = root.userData;
  const kind = TRAILS[entity.type];
  const prev = ud.trailAt;
  ud.trailAt = { x: s.x, y: s.y, z: s.z };
  if (!kind || !prev || !mapVisible() || dt <= 0) return;
  const ticks = dt * 20;
  const vx = (s.x - prev.x) / ticks, vy = (s.y - prev.y) / ticks, vz = (s.z - prev.z) / ticks;
  const flying = vx * vx + vy * vy + vz * vz > 0.0004;
  ud.trail = (ud.trail || 0) + ticks;
  const look = entity.look || {};
  const h = Number.isFinite(entity.height) ? entity.height : 0.5, w = Number.isFinite(entity.width) ? entity.width : 0.5;
  while (ud.trail >= 1) {
    ud.trail -= 1;
    ud.trailTicks = (ud.trailTicks || 0) + 1;
    const x = s.x, y = s.y + h / 2, z = s.z;
    if (kind === 'arrow') {
      if (flying && ((look.foil || 0) & 64)) {
        for (let i = 0; i < 4; i++) spawnParticle('minecraft:crit', x + vx * i / 4, y + vy * i / 4, z + vz * i / 4, -vx, -vy + 0.2, -vz);
      }
      if (look.mainTint >= 0 && (flying || ud.trailTicks % 5 === 0)) {
        for (let i = 0; i < (flying ? 2 : 1); i++) {
          spawnParticle('minecraft:entity_effect', x + (Math.random() - 0.5) * w, s.y + Math.random() * h, z + (Math.random() - 0.5) * w, 0, 0, 0, { color: look.mainTint });
        }
      }
    } else if (!flying) {
      continue;
    } else if (kind === 'spectral') {
      spawnParticle('minecraft:instant_effect', x + (Math.random() - 0.5) * w, s.y + Math.random() * h, z + (Math.random() - 0.5) * w, 0, 0, 0);
    } else if (kind === 'smoke') {
      spawnParticle('minecraft:smoke', x, y, z, 0, 0, 0);
    } else if (kind === 'breath') {
      spawnParticle('minecraft:dragon_breath', x, y, z, 0, 0, 0);
    } else if (kind === 'end_rod') {
      spawnParticle('minecraft:end_rod', x - vx, y - vy + 0.15, z - vz, 0, 0, 0);
    } else if (kind === 'portal') {
      for (let i = 0; i < 4; i++) spawnParticle('minecraft:portal', x - vx * i / 4 + rand(-0.3, 0.3), y - vy * i / 4 - 0.5 + rand(-0.3, 0.3), z - vz * i / 4 + rand(-0.3, 0.3), vx, vy, vz);
    } else if (kind === 'firework') {
      spawnParticle('minecraft:firework', x, s.y, z, gauss() * 0.05, -vy * 0.5, gauss() * 0.05);
    }
  }
}

// Whether a player or mob is out of the picture: then it's only kept track of, not posed, lit or drawn. Generous, since a model can
// reach well out of its hitbox. frame() has turned the camera by now, but it moves after this: that's what the 4 is for.
const inPicture = new THREE.Frustum(), picture = new THREE.Matrix4(), aroundActor = new THREE.Sphere();
function outOfSight(root, s, width) {
  aroundActor.center.set(s.x, s.y + 1, s.z);
  aroundActor.radius = 4 + (width || 0.6) * 3;
  const out = !inPicture.intersectsSphere(aroundActor);
  root.userData.out = out;
  root.visible = !out && !root.userData.far;
  if (out && root.userData.shadow) root.userData.shadow.visible = false;
  return out;
}
function syncActors(dt) {
  camera.updateMatrixWorld();
  inPicture.setFromProjectionMatrix(picture.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const seen = new Set();
  glintUniforms.time.value = performance.now() / 1000;
  for (const player of players.values()) {
    if (player.dimension !== cameraDim || !Number.isFinite(player.x)) continue;
    const key = 'p:' + player.uuid;
    seen.add(key);
    let root = actorMeshes.get(key);
    const stale = root && (root.userData.skin !== (player.skin || '') || root.userData.skinModel !== (player.skinModel || '')
      || (!root.userData.hasTexture && atlas.ready));
    if (stale) { actorRoot.remove(root); disposeActor(root); root = null; }
    if (root && !root.userData.hasModel && models.data) { actorRoot.remove(root); disposeActor(root); root = null; }
    if (root && root.userData.lookKey !== undefined && root.userData.lookKey !== lookKey(player.look)) { actorRoot.remove(root); disposeActor(root); root = null; }
    if (!root) { root = buildPlayer(player); actorMeshes.set(key, root); actorRoot.add(root); }
    const look = player.look || {};
    const motion = look.motion || {};
    const s = ease(root, key, player, dt);
    root.position.set(s.x, s.y, s.z);
    if (root.userData.model && outOfSight(root, s, 0.6)) { swingProgress(root.userData, motion, dt); continue; }
    updateShadow(root, 'minecraft:player', 0.6, false, s.x, s.y, s.z, look.light);
    // In their own view you do not see their body, name tag or shadow, as in game.
    root.visible = !root.userData.far && !(following === player.uuid && followMode === 'first');
    if (!root.visible && root.userData.shadow) root.userData.shadow.visible = false;
    const pose = motion.pose || 'standing';
    const crouch = pose === 'crouching';
    if (root.userData.model) {
      const st = {
        limbPos: s.limbPos, limbAmt: pose === 'swimming' || pose === 'fall_flying' ? 0 : s.limbAmt, age: s.age,
        headYaw: 0, pitch: s.pitch * DEG, pose, crouch, riding: !!motion.riding,
        attack: swingProgress(root.userData, motion, dt), swingOff: !!root.userData.swingOff,
        main: look.main, off: look.off, using: typeof motion.using === 'number' ? motion.using : -1, useOff: !!motion.useOff
      };
      const turn = root.userData.turn;
      turn.rotation.set(0, (180 - s.yaw) * DEG, 0);
      turn.position.set(0, 0, 0);
      // PlayerRenderer.setupRotations: swimming and elytra flight tip the body forward, head first and face down, over the
      // first half second of it; sleeping lies it down.
      const flat = pose === 'swimming' || pose === 'fall_flying';
      const tip = root.userData.tip = !flat ? 0 : REWIND && DEMO.jumped() ? 1 : Math.min(1, (root.userData.tip ?? 1) + dt * 2);
      if (flat) {
        const over = pose === 'swimming' ? tip : tip * tip;
        const x = over * (-90 - s.pitch) * DEG, y = (180 - s.yaw) * DEG;
        turn.rotation.set(x, y, 0, 'YXZ');
        // a swimmer is drawn around their middle instead of their feet
        if (pose === 'swimming') turn.position.set(0, -1, 0.3).multiplyScalar(over).applyEuler(turn.rotation);
      } else if (pose === 'sleeping') {
        turn.rotation.set(0, (180 - s.yaw) * DEG, Math.PI / 2, 'YXZ');
        turn.position.set(0, 0.2, 0);
      }
      animateHumanoid(root.userData.model, st);
      moveWings(s, pose === 'fall_flying', crouch, dt, REWIND && DEMO.jumped());
      for (const extra of root.userData.extras || []) {
        if (!extra.turn) continue;
        if (extra.wings) poseWings(extra.wings, s, crouch); else animateHumanoid(extra.model, st);
        extra.turn.rotation.copy(turn.rotation);
        extra.turn.position.copy(turn.position);
      }
      lightActor(root, look.light);
      hurtTint(root, motion.hurt);
      const label = root.userData.label;
      if (label) {
        label.position.y = crouch ? 1.89 : pose === 'sleeping' || pose === 'swimming' ? 0.9 : 2.19;
        // Sneaking players' tags do not show through walls.
        if (label.userData.nameTag) label.userData.nameTag.through.visible = !crouch;
      }
      continue;
    }
    root.userData.walk += Math.min(s.limbAmt, 1) * dt * 8;
    const swing = Math.sin(root.userData.walk) * s.limbAmt * 0.9;
    const j = root.userData.joints;
    j.rightArm.rotation.x = swing; j.leftArm.rotation.x = -swing;
    j.rightLeg.rotation.x = -swing; j.leftLeg.rotation.x = swing;
    j.head.rotation.x = s.pitch * DEG;
    root.rotation.y = -s.yaw * DEG;
  }
  for (const entity of entities.values()) {
    if (entity.dimension !== cameraDim || !Number.isFinite(entity.x)) continue;
    const key = 'e:' + entity.id;
    seen.add(key);
    let root = actorMeshes.get(key);
    const wantsModel = !!(models.data && models.data.entities[entity.type]) || (entity.type === 'minecraft:item' && !!entity.item);
    if (root && ((!root.userData.hasTexture && atlas.ready && entityTexture(entity.type)) || (wantsModel && !root.userData.hasModel) || (root.userData.waits && atlas.ready && files.items) || root.userData.waitsFor?.() || root.userData.baby !== !!entity.baby
      || (root.userData.lookKey !== undefined && root.userData.lookKey !== lookKey(entity.look)))) {
      actorRoot.remove(root); disposeActor(root); root = null;
    }
    if (!root) { root = buildEntity(entity); actorMeshes.set(key, root); actorRoot.add(root); }
    const s = ease(root, key, entity, dt);
    root.position.set(s.x, s.y, s.z);
    // (what only has its own shape or trail to go by, such as displays and projectiles, is always drawn)
    if (root.userData.model && !root.userData.projectile && !root.userData.still && outOfSight(root, s, entity.width)) {
      swingProgress(root.userData, (entity.look && entity.look.motion) || {}, dt);
      continue;
    }
    updateShadow(root, entity.type, entity.width, !!entity.baby, s.x, s.y, s.z, entity.look && entity.look.light);
    const light = entity.look && entity.look.light;
    if (root.userData.projectile) {
      poseProjectile(root, s, dt);
      projectileTrail(root, entity, s, dt);
      lightActor(root, light);
      continue;
    }
    if (root.userData.cloud) { if (mapVisible()) cloudParticles(entity, dt); continue; }
    if (root.userData.still) {
      if (root.userData.bolt) {
        weather.flash = 1;
        const now = performance.now();
        if (now - root.userData.boltAt > 100) { root.userData.boltAt = now; jitterLightning(root); }
        continue;
      }
      if (root.userData.display) placeDisplay(root, entity.look, s);
      projectileTrail(root, entity, s, dt);
      lightActor(root, glowing(light, root.userData.glow));
      continue;
    }
    if (root.userData.bob !== undefined) {
      root.userData.bob += dt * 2;
      root.position.y += Math.sin(root.userData.bob) * 0.1 + 0.1 + (root.userData.spin ? 0.25 : 0.05);
      if (root.userData.spin) root.userData.spin.rotation.y = root.userData.bob / 2;
      if (root.userData.materials) lightActor(root, glowing(light, root.userData.glow));
      continue;
    }
    if (root.userData.model) {
      const body = s.yaw;
      const head = s.headYaw;
      let net = ((head - body) % 360 + 540) % 360 - 180;
      net = Math.max(-75, Math.min(75, net));
      const pitch = s.pitch * DEG;
      const motion = (entity.look && entity.look.motion) || {};
      const attack = swingProgress(root.userData, motion, dt);
      animateModel(root.userData.model, s.limbPos, s.limbAmt, net * DEG, pitch);
      if (attack > 0 && root.userData.model.parts.right_arm) root.userData.model.parts.right_arm.node.rotation.x -= Math.sin(attack * Math.PI) * 1.2;
      root.userData.turn.rotation.y = (180 - body) * DEG;
      if (entity.type === 'minecraft:end_crystal') turnCrystal(root.userData.model.parts, s.age);
      for (const extra of root.userData.extras || []) {
        if (!extra.turn) continue;
        if (!extra.wings) animateModel(extra.model, s.limbPos, s.limbAmt, net * DEG, pitch); // (a mob's stay folded)
        extra.turn.rotation.y = root.userData.turn.rotation.y;
      }
      lightActor(root, entity.look && entity.look.light);
      hurtTint(root, motion.hurt);
    } else {
      root.rotation.y = -s.yaw * DEG;
      lightActor(root, light);
    }
  }
  for (const [key, root] of actorMeshes) {
    if (!seen.has(key)) { actorRoot.remove(root); disposeActor(root); actorMeshes.delete(key); }
  }
  forgetTracks(seen);
}

// ---------- game files: item models, the default font, GUI textures, glint ----------
// The server resolves assets/*/items/*.json into item nodes and models (see ItemModels.java); this draws them the way
// the item renderer does: baked quads for block items, extruded sprites for builtin/generated items in hands and on
// the ground, flat sprites in slots, and the block-entity model for special renderers.
const DEG = Math.PI / 180;
const files = { items: null, images: new Map(), fontJson: null, font: null, ready: false };
const glintTexture = { item: null, armor: null };

function loadImage(url) {
  return new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = lvImg(url); });
}
// The mod hands assets to the relay one at a time, so a burst of several dozen can outlast the relay's wait and come
// back 504 (nothing is cached on a failure). A few at a time, each retried with a growing pause, all get through.
async function retrying(job, tries = 5) {
  for (let i = 0; ; i++) {
    try { return await job(); } catch (error) { if (i >= tries - 1) throw error; }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
}
async function pooled(jobs, size) {
  let next = 0;
  const worker = async () => { while (next < jobs.length) { const job = jobs[next++]; try { await job(); } catch (error) { /* kept going */ } } };
  await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, worker));
}
function fetchJson(url) {
  return fetch(url, { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
}
// What the screens and text need first: the font, then the container textures, then the rest.
const FILE_ORDER = ['font_json', 'font_ascii', 'font_accented', 'font_nonlatin', 'inventory', 'generic_54', 'shulker_box', 'dispenser', 'hopper', 'slot_helmet', 'slot_chestplate', 'slot_leggings', 'slot_boots', 'slot_shield'];
function fileRank(name) { const i = FILE_ORDER.indexOf(name); return name === 'items' ? -1 : i < 0 ? FILE_ORDER.length : i; }

async function loadFiles(meta) {
  const f = (meta && meta.files) || {};
  const jobs = [];
  if (f.items) jobs.push(['items', () => retrying(() => fetchJson(f.items)).then((j) => { files.items = j; })]);
  if (f.font_json) jobs.push(['font_json', () => retrying(() => fetchJson(f.font_json)).then((j) => { files.fontJson = j; })]);
  for (const [name, url] of Object.entries(f)) {
    if (typeof url === 'string' && url.endsWith('.png')) jobs.push([name, () => retrying(() => loadImage(url)).then((img) => files.images.set(name, img))]);
  }
  jobs.sort((a, b) => fileRank(a[0]) - fileRank(b[0]));
  await pooled(jobs.map(([, job]) => job), 4);
  buildFont();
  standIns.clear();
  // text drawn before the font arrived used stand-ins: draw it again in the game's font
  textCache.clear();
  redrawChat();
  const cross = files.images.get('crosshair');
  if (cross) {
    const el = stage.querySelector('.lv-cross');
    el.style.setProperty('--cross-img', 'url(' + cross.src + ')');
    el.classList.add('sprite');
  }
  for (const [key, name] of [['item', 'glint'], ['armor', 'glint_armor']]) {
    const img = files.images.get(name);
    if (!img) continue;
    const t = new THREE.Texture(img);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
    glintTexture[key] = t;
  }
  glintUniforms.tex.value = glintTexture.item;
  files.ready = true;
  iconCache.clear();
  textCache.clear();
  // Rebuild actors so held items and name tags use the game's models and font.
  for (const [key, root] of actorMeshes) { actorRoot.remove(root); disposeActor(root); actorMeshes.delete(key); }
  playerSig = '';
  schedulePaint();
  // an open inventory or container screen was drawn without the textures and font: draw it again with them
  if (screen) paintScreen();
}

// ---------- the default font (assets/minecraft/font/include/default.json bitmap providers) ----------
function buildFont() {
  const providers = (files.fontJson && files.fontJson.providers) || [];
  const names = { ascii: 'font_ascii', accented: 'font_accented', nonlatin_european: 'font_nonlatin' };
  const glyphs = new Map();
  for (const p of providers) {
    if (p.type !== 'bitmap' || !Array.isArray(p.chars) || !p.file) continue;
    const base = p.file.replace(/^minecraft:/, '').replace(/^font\//, '').replace(/\.png$/, '');
    const img = files.images.get(names[base]);
    if (!img) continue;
    const rows = p.chars.length, cols = [...p.chars[0]].length;
    const cw = img.width / cols, ch = img.height / rows;
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, img.width, img.height).data;
    const height = p.height || 8, ascent = p.ascent === undefined ? 7 : p.ascent;
    const scale = height / ch;
    p.chars.forEach((row, r) => {
      [...row].forEach((chr, col) => {
        if (chr === '\u0000' || glyphs.has(chr)) return;
        let w = 0;
        for (let x = cw - 1; x >= 0 && !w; x--) {
          for (let y = 0; y < ch; y++) {
            if (data[((r * ch + y) * img.width + col * cw + x) * 4 + 3] > 0) { w = x + 1; break; }
          }
        }
        glyphs.set(chr, { img: c, sx: col * cw, sy: r * ch, sw: cw, sh: ch, dw: cw * scale, dh: height, top: 7 - ascent, adv: Math.floor(0.5 + w * scale) + 1 });
      });
    });
  }
  glyphs.set(' ', { img: null, adv: 4 });
  files.font = glyphs.size > 1 ? glyphs : null;
}

const NAMED_COLORS = { 0: 0x000000, 1: 0x0000AA, 2: 0x00AA00, 3: 0x00AAAA, 4: 0xAA0000, 5: 0xAA00AA, 6: 0xFFAA00, 7: 0xAAAAAA, 8: 0x555555, 9: 0x5555FF, a: 0x55FF55, b: 0x55FFFF, c: 0xFF5555, d: 0xFF55FF, e: 0xFFFF55, f: 0xFFFFFF };
function glyphAdvance(chr, bold) {
  const g = files.font && files.font.get(chr);
  return (g ? g.adv : chr === ' ' && files.font ? 4 : standInAdvance(chr)) + (bold && chr !== ' ' ? 1 : 0);
}
// A character the game's bitmap fonts don't have (the game falls back to Unifont, which isn't sent): drawn in the
// browser's own fixed-width font. So is everything when the game's font isn't here (yet): each letter then has the same 5 pixels, about
// what the game's letters take, and only what's wider (Chinese, emoji) gets the room it needs.
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const STAND_IN_FONT = '8px ' + MONO;
const standIns = new Map();
function standInAdvance(chr) {
  if (!standIns.has(chr)) {
    const m = standInAdvance.ctx || (standInAdvance.ctx = document.createElement('canvas').getContext('2d'));
    m.font = STAND_IN_FONT;
    standIns.set(chr, Math.max(5, Math.ceil(m.measureText(chr).width)) + (files.font ? 1 : 0));
  }
  return standIns.get(chr);
}
function measureText(segs) {
  let w = 0;
  for (const [text, , flags] of segs) for (const chr of String(text)) w += glyphAdvance(chr, flags & 1);
  return w;
}
// Draws segments [[text, rgb or -1, flags]] at font pixel scale `s`; returns the advance in font pixels.
function drawText(ctx, segs, x, y, s, { shadow = true, color = 0xFFFFFF, alpha = 1 } = {}) {
  let pen = x;
  const tmp = drawText.tmp || (drawText.tmp = document.createElement('canvas'));
  for (const [text, segColor, flags = 0] of segs) {
    const rgb = segColor >= 0 ? segColor : color;
    const chars = [...String(text)];
    let w = 0;
    for (const chr of chars) w += glyphAdvance(chr, flags & 1);
    if (!w) continue;
    tmp.width = (w + 3) * s; tmp.height = 12 * s;
    const t = tmp.getContext('2d');
    t.imageSmoothingEnabled = false;
    let px = 0;
    for (let chr of chars) {
      if (flags & 16) chr = String.fromCharCode(33 + Math.floor(Math.random() * 90));
      const g = files.font && files.font.get(chr);
      const italic = flags & 2;
      const drawGlyph = (dx) => {
        if (g && g.img) {
          if (italic) t.setTransform(1, 0, -0.25, 1, 2 * s, 0);
          t.drawImage(g.img, g.sx, g.sy, g.sw, g.sh, (px + dx) * s, (g.top + 1) * s, g.dw * s, g.dh * s);
          t.setTransform(1, 0, 0, 1, 0, 0);
        } else if (chr !== ' ') {
          // on the bitmap glyphs' baseline (row 7 of 8), at the bitmap font's size
          t.fillStyle = '#fff'; t.font = (8 * s) + 'px ' + MONO; t.textBaseline = 'alphabetic';
          t.fillText(chr, (px + dx) * s, (files.font ? 8 : 7.4) * s); // (a little higher on its own, or a g's tail is cut off)
        }
      };
      drawGlyph(0);
      if (flags & 1) drawGlyph(1);
      px += glyphAdvance(chr, flags & 1);
    }
    t.fillStyle = '#fff';
    if (flags & 4) t.fillRect(0, 10 * s, w * s, s);
    if (flags & 8) t.fillRect(0, 4.5 * s, w * s, s);
    t.globalCompositeOperation = 'source-in';
    const paint = (c) => { t.fillStyle = 'rgb(' + (c >> 16 & 255) + ',' + (c >> 8 & 255) + ',' + (c & 255) + ')'; t.fillRect(0, 0, tmp.width, tmp.height); };
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = false;
    if (shadow) { paint((rgb & 0xFCFCFC) >> 2); ctx.drawImage(tmp, (pen + 1) * s, y * s); }
    paint(rgb);
    ctx.drawImage(tmp, pen * s, (y - 1) * s);
    ctx.restore();
    t.globalCompositeOperation = 'source-over';
    pen += w;
  }
  return pen - x;
}
const textCache = new Map();
// One line in a canvas at scale s. bg is a CSS color for the vanilla text background (name tags, chat).
function textCanvas(segs, s = 2, { shadow = true, bg = null, pad = 1, color = 0xFFFFFF } = {}) {
  const key = JSON.stringify(segs) + s + shadow + bg + pad + color;
  if (textCache.has(key)) return textCache.get(key);
  const w = measureText(segs);
  const c = document.createElement('canvas');
  c.width = (w + pad * 2 + 1) * s; c.height = (9 + pad * 2) * s;
  const ctx = c.getContext('2d');
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
  drawText(ctx, segs, pad, pad + 1, s, { shadow, color });
  if (textCache.size > 600) textCache.delete(textCache.keys().next().value);
  textCache.set(key, c);
  return c;
}
// A canvas from textCanvas is shared through its cache, and a DOM node has one parent: appending the cached one to a
// second slot would move it out of the first (every "64" but the last would vanish). Anything put into the page
// gets its own copy.
function textNode(segs, s, opts) {
  const src = textCanvas(segs, s, opts);
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}
const plain = (text, color = -1, flags = 0) => [[String(text), color, flags]];

// ---------- item models ----------
const ITEM_SHADE = [0.5, 1, 0.8, 0.8, 0.6, 0.6];
const itemEntry = (id) => files.items && files.items.items[id];
const itemModelData = (id) => files.items && id ? files.items.models[id] : null;

function tintFor(tints, index, color) {
  if (index < 0 || !tints || !tints[index]) return 0xFFFFFF;
  const [kind, value] = tints[index];
  if ((kind === 'dye' || kind === 'potion') && color >= 0) return color;
  return value >= 0 ? value : 0xFFFFFF;
}

function transformGroups(t) {
  const outer = new THREE.Group(), mid = new THREE.Group(), inner = new THREE.Group();
  outer.position.set(t[0], t[1], t[2]);
  outer.quaternion.set(t[3], t[4], t[5], t[6]).normalize();
  mid.scale.set(t[7] || 1e-4, t[8] || 1e-4, t[9] || 1e-4);
  inner.quaternion.set(t[10], t[11], t[12], t[13]).normalize();
  outer.add(mid); mid.add(inner);
  return { outer, inner };
}

function quadGeometry(quads, tints, color) {
  const pos = new Float32Array(quads.length * 12), uv = new Float32Array(quads.length * 8), col = new Float32Array(quads.length * 12);
  const index = [];
  quads.forEach((q, i) => {
    pos.set(q.slice(0, 12), i * 12);
    uv.set(q.slice(12, 20), i * 8);
    const c = tintFor(tints, q[20], color);
    const shade = q[22] && q[21] >= 0 ? ITEM_SHADE[q[21]] : 1;
    for (let v = 0; v < 4; v++) {
      col[i * 12 + v * 3] = (c >> 16 & 255) / 255 * shade;
      col[i * 12 + v * 3 + 1] = (c >> 8 & 255) / 255 * shade;
      col[i * 12 + v * 3 + 2] = (c & 255) / 255 * shade;
    }
    const b = i * 4;
    index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(index);
  return g;
}

const pixelCache = new Map();
function layerPixels(key) {
  if (pixelCache.has(key)) return pixelCache.get(key);
  const r = atlasRect(key);
  let out = null;
  if (r) {
    const h = Math.min(r.h, r.w);
    out = { r, w: r.w, h, data: atlas.canvas.getContext('2d', { willReadFrequently: true }).getImageData(r.u, r.v, r.w, h).data };
  }
  pixelCache.set(key, out);
  return out;
}

// builtin/generated: flat in the GUI; in hands and on the ground ItemModelGenerator extrudes each layer one pixel
// thick, with an edge face wherever an opaque pixel meets a transparent one.
function generatedGeometry(layers, tints, color, extrude) {
  const quads = [];
  const S = atlas.size;
  layers.forEach((key, layerIndex) => {
    const px = layerPixels(key);
    if (!px) return;
    const { r, w, h, data } = px;
    const u0 = r.u / S, v0 = r.v / S, u1 = (r.u + w) / S, v1 = (r.v + h) / S;
    const z0 = extrude ? 7.5 / 16 : 0.5 + layerIndex * 0.001, z1 = extrude ? 8.5 / 16 : 0.5 + layerIndex * 0.001;
    // south (front) and north (back)
    quads.push([0, 1, z1, 0, 0, z1, 1, 0, z1, 1, 1, z1, u0, v0, u0, v1, u1, v1, u1, v0, layerIndex, extrude ? 3 : -1, 1]);
    quads.push([1, 1, z0, 1, 0, z0, 0, 0, z0, 0, 1, z0, u1, v0, u1, v1, u0, v1, u0, v0, layerIndex, extrude ? 2 : -1, 1]);
    if (!extrude) return;
    const a = (x, y) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 0;
    const pw = 1 / w, ph = 1 / h;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!a(x, y)) continue;
        const X0 = x * pw, X1 = (x + 1) * pw, Y1 = 1 - y * ph, Y0 = 1 - (y + 1) * ph;
        const tu0 = (r.u + x + 0.1) / S, tu1 = (r.u + x + 0.9) / S, tv0 = (r.v + y + 0.1) / S, tv1 = (r.v + y + 0.9) / S;
        const uvs = [tu0, tv0, tu0, tv1, tu1, tv1, tu1, tv0];
        if (!a(x - 1, y)) quads.push([X0, Y1, z0, X0, Y0, z0, X0, Y0, z1, X0, Y1, z1, ...uvs, layerIndex, 4, 1]);
        if (!a(x + 1, y)) quads.push([X1, Y1, z1, X1, Y0, z1, X1, Y0, z0, X1, Y1, z0, ...uvs, layerIndex, 5, 1]);
        if (!a(x, y - 1)) quads.push([X0, Y1, z0, X0, Y1, z1, X1, Y1, z1, X1, Y1, z0, ...uvs, layerIndex, 1, 1]);
        if (!a(x, y + 1)) quads.push([X0, Y0, z1, X0, Y0, z0, X1, Y0, z0, X1, Y0, z1, ...uvs, layerIndex, 0, 1]);
      }
    }
  });
  const layerTints = layers.map((_, i) => [ 'c', tintFor(tints, i, color) ]);
  return quads.length ? quadGeometry(quads, layerTints, -1) : null;
}

function itemMaterial(gui) {
  const m = new THREE.MeshBasicMaterial({ map: atlas.texture, vertexColors: true, alphaTest: 0.1, side: THREE.DoubleSide });
  m.userData.item = true;
  if (gui) m.depthTest = true;
  return m;
}

// Where the game puts the items it draws with code (heads, shulker boxes, shields…) in their slot. From 26.1 the item files say
// it (node.t); before, only the game's code did, so these are 26.1's own numbers, laid out like node.t. Chests and pots need none.
const HALF_TURN_X = [1, 0, 0, 0], NO_TURN = [0, 0, 0, 1];
const HEAD_PLACE = [0.5, 0, 0.5, ...HALF_TURN_X, 1, 1, 1, ...NO_TURN];
const SPECIAL_PLACE = {
  'minecraft:head': HEAD_PLACE,
  'minecraft:player_head': HEAD_PLACE,
  'minecraft:shulker_box': [0.5, 1.4995, 0.5, ...HALF_TURN_X, 0.9995, 0.9995, 0.9995, ...NO_TURN],
  'minecraft:shield': [0, 0, 0, ...NO_TURN, 1, -1, -1, ...NO_TURN],
  'minecraft:trident': [0, 0, 0, ...NO_TURN, 1, -1, -1, ...NO_TURN],
  'minecraft:conduit': [0.5, 0.5, 0.5, ...NO_TURN, 1, 1, 1, ...NO_TURN],
};
// Before 1.21.9 a player's head is a head of kind "player", which the mod names no model for.
const PLAYER_HEAD = { type: 'minecraft:player_head', layer: 'minecraft:player_head#main', tex: 'minecraft:entity/player/wide/steve' };

// The skins heads in a slot show (skull or skullName, from the mod): drawn as Steve until theirs is here, and if it can't be had.
const headSkins = new Map(); // address -> texture, or null while it loads
function headSkin(slot) {
  const path = /^[0-9a-f]{16,80}$/.test(slot.skull || '') ? '/api/skull/' + slot.skull : /^[A-Za-z0-9_]{1,16}$/.test(slot.skullName || '') ? '/api/skin/' + slot.skullName : null;
  if (!path) return null;
  if (!headSkins.has(path)) {
    headSkins.set(path, null);
    loadImage((window.MCS?.base ?? window.MCS_HOME?.base ?? '') + path).then((img) => {
      const texture = pixelTexture(skinSheet(img));
      texture.userData.path = path;
      headSkins.set(path, texture);
      playerSig = '';
      if (screen) screen.sig = '';
      if (screen && screen.kind === 'container' && screen.view) paintScreen();
      schedulePaint();
    }).catch(() => { /* Steve, then */ });
  }
  return headSkins.get(path);
}

function buildNode(node, parent, opts, display, info) {
  if (!node) return false;
  let target = parent;
  const place = node.t || (node.s && SPECIAL_PLACE[node.s.type]);
  if (place) { const g = transformGroups(place); parent.add(g.outer); target = g.inner; }
  if (node.c) {
    let any = false;
    for (const child of node.c) any = buildNode(child, target, opts, display, info) || any;
    return any;
  }
  const model = itemModelData(node.m);
  if (model && !info.model) info.model = model;
  const s = node.s && node.s.type === 'minecraft:head' && !node.s.layer ? PLAYER_HEAD : node.s;
  if (s && s.layer && models.data && models.data.layers[s.layer]) {
    let built = false;
    for (const [layerKey, texKey] of [[s.layer, s.tex], [s.layer2, s.tex2]]) {
      const layer = layerKey && models.data.layers[layerKey];
      const tex = opts.skin && s.type === 'minecraft:player_head' ? { texture: opts.skin } : texKey && atlasTexture(texKey);
      if (!layer || !tex) continue;
      const material = new THREE.MeshBasicMaterial({ map: tex.texture, alphaTest: 0.1, side: THREE.DoubleSide });
      const holder = new THREE.Group();
      holder.scale.setScalar(1 / 16);
      holder.add(buildParts(layerKey, layer.root, '', material, {}, layer.tw, layer.th));
      target.add(holder);
      info.materials.push(material);
      holder.traverse((n) => { if (n.isMesh) info.meshes.push(n); });
      built = true;
    }
    if (built) return true;
  }
  if (!model) return false;
  let geometry = null;
  if (model.q && model.q.length) geometry = quadGeometry(model.q, node.tints, opts.color);
  else if (model.g) geometry = generatedGeometry(model.l || [], node.tints, opts.color, display !== 'gui');
  else if (model.p) geometry = generatedGeometry([model.p], null, -1, display !== 'gui');
  if (!geometry) return false;
  const material = itemMaterial(display === 'gui');
  const mesh = new THREE.Mesh(geometry, material);
  target.add(mesh);
  info.materials.push(material);
  info.meshes.push(mesh);
  if (model.g) info.generated = true;
  return true;
}

// The item as ItemRenderer draws it for one display context, centered like vanilla (display transform, then
// translate -0.5). opts: { color: stack tint or -1, foil }.
function buildItem(id, display, opts = {}) {
  const entry = itemEntry(id);
  if (!entry || !atlas.ready) return null;
  const node = display === 'gui' ? entry.gui : (entry.hand || entry.gui);
  const inner = new THREE.Group();
  const info = { model: null, materials: [], meshes: [], generated: false };
  if (!buildNode(node, inner, { color: opts.color === undefined ? -1 : opts.color, skin: opts.skin }, display, info)) return null;
  const d = info.model && info.model.d;
  const outer = new THREE.Group();
  let key = display, mirror = false;
  if (display === 'thirdperson_lefthand' && d && !d[display]) { key = 'thirdperson_righthand'; mirror = true; }
  const t = d && d[key];
  if (t) {
    outer.position.set((mirror ? -t[3] : t[3]) / 16, t[4] / 16, t[5] / 16);
    outer.rotation.set(t[0] * DEG, (mirror ? -t[1] : t[1]) * DEG, (mirror ? -t[2] : t[2]) * DEG, 'XYZ');
    outer.scale.set(t[6], t[7], t[8]);
  }
  inner.position.set(-0.5, -0.5, -0.5);
  outer.add(inner);
  if (opts.foil) addGlint(info.meshes);
  outer.userData.materials = info.materials;
  return outer;
}

// The enchantment glint: the game's glint texture scrolled across the surface and added on top. It samples the
// mesh's own texture and draws nothing where that is transparent, so it follows the item's shape (a sword, not its
// square) and wraps around armor and block items. Each mesh gets its own material for its texture; the glint
// texture and the clock are shared uniforms.
const glintUniforms = { tex: { value: null }, time: { value: 0 } };
const glintVertex = `
uniform float scale;
varying vec2 vGlint; varying vec2 vUv;
void main() {
  vUv = uv;
  vGlint = vec2(position.x + position.z * 0.7, position.y + position.z * 0.3) * scale;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const glintFragment = `
precision highp float;
uniform sampler2D tex; uniform sampler2D map; uniform float time; uniform float strength;
varying vec2 vGlint; varying vec2 vUv;
void main() {
  if (texture2D(map, vUv).a < 0.1) discard;
  float a = 0.1745;
  vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * vGlint;
  vec3 c = texture2D(tex, r + vec2(time * 0.125, 0.0)).rgb + texture2D(tex, vec2(r.x * 0.8, r.y * 1.2) - vec2(time * 0.09, 0.0)).rgb;
  gl_FragColor = vec4(c * strength, 1.0);
}`;
function glintMaterialFor(map, scale, strength = 0.5) {
  const m = new THREE.ShaderMaterial({
    uniforms: { tex: glintUniforms.tex, time: glintUniforms.time, map: { value: map }, scale: { value: scale }, strength: { value: strength } },
    vertexShader: glintVertex, fragmentShader: glintFragment,
    transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, side: THREE.DoubleSide
  });
  return m;
}
function addGlint(meshes, scale = 0.5) {
  if (!glintUniforms.tex.value) return;
  for (const mesh of meshes) {
    const map = mesh.material && mesh.material.map;
    if (!map) continue;
    const g = new THREE.Mesh(mesh.geometry, glintMaterialFor(map, scale));
    g.userData.glint = true;
    g.renderOrder = 5;
    mesh.add(g);
  }
}

function disposeItem(obj) {
  obj.traverse((n) => {
    if (n.geometry && !n.geometry.userData.shared && !n.userData.glint) n.geometry.dispose();
    if (n.material && !n.material.userData.shared) n.material.dispose();
  });
}

// ---------- slot icons: the GUI context rendered once per item and tint, then reused ----------
const ICON_PX = 64;
const iconCache = new Map();
let iconGL = null;
const iconScene = new THREE.Scene();
const iconCam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, -10, 10);
function itemIconCanvas(id, color = -1, skin = null) {
  if (!id || id === 'minecraft:air' || !atlas.ready) return null;
  const key = id + '|' + color + (skin ? '|' + skin.userData.path : '');
  if (iconCache.has(key)) return iconCache.get(key);
  let out = null;
  const obj = files.items ? buildItem(id, 'gui', { color, skin }) : null;
  if (obj) {
    try {
      if (!iconGL) {
        iconGL = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true });
        iconGL.setPixelRatio(1);
        iconGL.setSize(ICON_PX, ICON_PX, false);
        iconGL.outputColorSpace = THREE.LinearSRGBColorSpace;
        iconGL.setClearColor(0x000000, 0);
      }
      iconScene.add(obj);
      iconGL.clear();
      iconGL.render(iconScene, iconCam);
      iconScene.remove(obj);
      out = document.createElement('canvas');
      out.width = out.height = ICON_PX;
      out.getContext('2d').drawImage(iconGL.domElement, 0, 0);
    } catch (error) {
      out = null;
    }
    disposeItem(obj);
  }
  if (!out) {
    const rect = itemIcon(id);
    if (rect) {
      out = document.createElement('canvas');
      out.width = out.height = ICON_PX;
      const g = out.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(atlas.canvas, rect.u, rect.v, Math.min(rect.w, 16), Math.min(rect.h, 16), 0, 0, ICON_PX, ICON_PX);
    }
  }
  iconCache.set(key, out);
  return out;
}
const iconUrls = new WeakMap();
function iconUrl(canvasEl) {
  if (!iconUrls.has(canvasEl)) iconUrls.set(canvasEl, canvasEl.toDataURL());
  return iconUrls.get(canvasEl);
}

// ---------- slots, tooltips and container screens, at the game's own layout ----------
const GUI = 2;
let slotGlint = null; // the glint picture for slots, made once from the server's glint texture
function mcSlot(slot, x, y, { selected = false } = {}) {
  const el = document.createElement('div');
  el.className = 'mc-slot' + (selected ? ' sel' : '');
  el.style.left = (x * GUI) + 'px'; el.style.top = (y * GUI) + 'px';
  el.style.width = el.style.height = (16 * GUI) + 'px';
  if (!slot || !slot.count || slot.item === 'minecraft:air') return el;
  const icon = itemIconCanvas(slot.item, typeof slot.color === 'number' ? slot.color : -1, headSkin(slot));
  if (Array.isArray(slot.contents)) for (const inside of slot.contents) if (inside) headSkin(inside); // (here by the time it's hovered)
  if (icon) {
    const c = document.createElement('canvas');
    c.width = c.height = ICON_PX;
    c.getContext('2d').drawImage(icon, 0, 0);
    el.append(c);
    if (slot.foil && files.images.get('glint')) {
      // the game's shimmer, as the dashboard draws it (style.css .item-glint): its strength, size, turn and speed
      const g = document.createElement('div');
      g.className = 'item-glint on';
      const url = 'url(' + iconUrl(icon) + ')';
      g.style.webkitMaskImage = url; g.style.maskImage = url;
      slotGlint ??= 'url(' + glintPattern(files.images.get('glint')) + ')';
      g.style.setProperty('--glint', slotGlint);
      el.append(g);
    }
  } else {
    el.append(textNode(plain(prettyId(slot.item).slice(0, 3)), 1));
  }
  if (slot.maxDamage > 0 && slot.damage > 0) {
    // ItemStack.getBarWidth / getBarColor: 13 px, hue from red (0) to green (1/3).
    const f = Math.max(0, (slot.maxDamage - slot.damage) / slot.maxDamage);
    const bar = document.createElement('div');
    bar.className = 'dura';
    bar.style.left = (2 * GUI) + 'px'; bar.style.top = (13 * GUI) + 'px'; bar.style.width = (13 * GUI) + 'px'; bar.style.height = (2 * GUI) + 'px';
    const fill = document.createElement('i');
    fill.style.width = (Math.round(13 * f) * GUI) + 'px';
    fill.style.background = 'hsl(' + Math.round(f * 120) + ', 100%, 50%)';
    bar.append(fill);
    el.append(bar);
  }
  if (slot.count > 1) {
    const n = textNode(plain(String(slot.count)), GUI, { pad: 0 });
    n.style.cssText = 'position:absolute;inset:auto;right:' + (-1 * GUI) + 'px;bottom:' + (-2 * GUI) + 'px;width:' + (n.width) + 'px;height:' + n.height + 'px';
    el.append(n);
  }
  el.holds = slot;
  el.addEventListener('mouseenter', (e) => enterSlot(slot, el, e));
  el.addEventListener('mousemove', moveTooltip);
  el.addEventListener('mouseleave', () => { hideTip(); if (box && box.next && box.next.el === el) box.next = null; });
  // With controls on, a click in a screen moves the item instead (slotDown).
  if (hasContents(slot)) el.addEventListener('mousedown', (e) => { if (e.button === 0 && !(controlsOn && el.dataset.slot)) { e.preventDefault(); clickBox(slot, el); } });
  return el;
}

const tipEl = document.createElement('div');
tipEl.className = 'mc-tip';
tipEl.hidden = true;
document.body.append(tipEl);
function tooltipLines(slot) {
  if (Array.isArray(slot.tooltip) && slot.tooltip.length) return slot.tooltip;
  return [plain(slot.customName || prettyId(slot.item))];
}
// Vanilla tooltip: 0xF0100010 fill, a 1 px 0x505000FF -> 0x5028007F gradient frame, 10 px lines with 2 px after the
// name. Shulker boxes and bundles add a preview grid of what is inside.
function tooltipCanvas(slot) {
  const lines = tooltipLines(slot);
  let w = 0;
  for (const line of lines) w = Math.max(w, measureText(line));
  const contents = Array.isArray(slot.contents) ? slot.contents : [];
  const filled = contents.filter((c) => c && c.count > 0);
  const gridCols = 9, gridRows = filled.length ? Math.max(1, Math.ceil(Math.max(contents.length, filled.length) / 9)) : 0;
  const gridW = gridRows ? gridCols * 18 : 0;
  w = Math.max(w, gridW);
  const h = lines.length * 10 + (lines.length > 1 ? 2 : 0) - 2 + (gridRows ? gridRows * 18 + 4 : 0);
  const s = GUI;
  const c = document.createElement('canvas');
  c.width = (w + 8) * s; c.height = (h + 8) * s;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.fillStyle = 'rgba(16,0,16,0.94)';
  g.fillRect(1 * s, 0, (w + 6) * s, (h + 8) * s);
  g.fillRect(0, 1 * s, (w + 8) * s, (h + 6) * s);
  const grad = g.createLinearGradient(0, 2 * s, 0, (h + 6) * s);
  grad.addColorStop(0, 'rgba(80,0,255,0.31)'); grad.addColorStop(1, 'rgba(40,0,127,0.31)');
  g.fillStyle = grad;
  g.fillRect(1 * s, 1 * s, (w + 6) * s, s); g.fillRect(1 * s, (h + 6) * s, (w + 6) * s, s);
  g.fillRect(1 * s, 1 * s, s, (h + 6) * s); g.fillRect((w + 6) * s, 1 * s, s, (h + 6) * s);
  let y = 4;
  lines.forEach((line, i) => {
    drawText(g, line, 4, y + 1, s, { color: i === 0 ? 0xFFFFFF : 0xAAAAAA });
    y += 10 + (i === 0 && lines.length > 1 ? 2 : 0);
  });
  if (gridRows) {
    y += 2;
    c.gridAt = y; // (where the box preview puts what can be hovered: drawBox)
    const total = Math.max(contents.length, gridRows * 9);
    for (let i = 0; i < total; i++) {
      const sx = 4 + (i % 9) * 18, sy = y + Math.floor(i / 9) * 18;
      g.fillStyle = '#373737'; g.fillRect(sx * s, sy * s, 18 * s, 18 * s);
      g.fillStyle = '#ffffff'; g.fillRect((sx + 1) * s, (sy + 1) * s, 17 * s, 17 * s);
      g.fillStyle = '#8b8b8b'; g.fillRect((sx + 1) * s, (sy + 1) * s, 16 * s, 16 * s);
      const item = contents[i];
      if (!item || !item.count) continue;
      const icon = itemIconCanvas(item.item, typeof item.color === 'number' ? item.color : -1, headSkin(item));
      if (icon) g.drawImage(icon, (sx + 1) * s, (sy + 1) * s, 16 * s, 16 * s);
      if (item.count > 1) {
        const n = String(item.count);
        drawText(g, plain(n), sx + 18 - measureText(plain(n)), sy + 10, s);
      }
    }
  }
  return c;
}
let tipFor = null;
function showTooltip(slot, event) {
  if (screen && screen.hold) return;
  tipFor = slot;
  tipEl.replaceChildren(tooltipCanvas(slot));
  const host = document.fullscreenElement || document.body;
  if (tipEl.parentNode !== host) host.append(tipEl);
  tipEl.hidden = false;
  moveTooltip(event);
}
function moveTooltip(event) {
  if (tipEl.hidden || !tipEl.firstChild) return;
  const c = tipEl.firstChild;
  let x = event.clientX + 12 * 1, y = event.clientY - 12 * 1;
  if (x + c.width > window.innerWidth - 4) x = event.clientX - c.width - 12;
  if (y + c.height > window.innerHeight - 4) y = window.innerHeight - c.height - 4;
  tipEl.style.left = Math.max(4, x) + 'px';
  tipEl.style.top = Math.max(4, y) + 'px';
}
function hideTip() { tipFor = null; tipEl.hidden = true; }
function hideTooltip() { hideTip(); closeBox(); }

// A shulker box's or bundle's preview stands still beside the screen, so the mouse can go to it and hover what's inside.
// It stays while the mouse is on its slot, on the preview or on its way there, and a click pins it until the next click
// elsewhere or Esc. Slots crossed on the way wait (next): the one the mouse stops on is shown instead.
const BOX_WAIT_MS = 180;
const boxEl = document.createElement('div');
boxEl.className = 'mc-tip mc-box';
boxEl.hidden = true;
document.body.append(boxEl);
let box = null; // { slot, at: its slot's element, pinned, next: { slot, el } | null, timer, near }
function hasContents(slot) { return !!slot && Array.isArray(slot.contents) && slot.contents.some((c) => c && c.count > 0); }
function sameBox(el) { return !!box && (box.at === el || (!!el.dataset.slot && el.dataset.slot === box.at.dataset.slot)); }
function enterSlot(slot, el, event) {
  if (screen && screen.hold) return;
  if (sameBox(el)) return;
  if (box && !box.pinned) { box.next = { slot, el }; return; }
  if (!box && hasContents(slot)) openBox(slot, el);
  else showTooltip(slot, event);
}
function openBox(slot, el, pinned = false) {
  hideTooltip();
  box = { slot, at: el, pinned, next: null, timer: 0, near: 0 };
  const host = document.fullscreenElement || document.body;
  if (boxEl.parentNode !== host) host.append(boxEl);
  drawBox();
}
function drawBox() {
  const c = tooltipCanvas(box.slot);
  const cells = box.slot.contents.map((item, i) => {
    if (!item || !item.count) return null;
    const cell = document.createElement('div');
    cell.className = 'mc-slot';
    cell.style.left = ((5 + (i % 9) * 18) * GUI) + 'px'; cell.style.top = ((c.gridAt + 1 + Math.floor(i / 9) * 18) * GUI) + 'px';
    cell.style.width = cell.style.height = (16 * GUI) + 'px';
    cell.addEventListener('mouseenter', (e) => showTooltip(item, e));
    cell.addEventListener('mousemove', moveTooltip);
    cell.addEventListener('mouseleave', hideTip);
    return cell;
  });
  boxEl.replaceChildren(c, ...cells.filter(Boolean));
  boxEl.hidden = false;
  // Beside the whole screen, on the slot's side of it, so no other slot is covered; where there's no room, by the slot.
  const at = box.at.getBoundingClientRect(), panel = (box.at.closest('.mc-screen') || box.at).getBoundingClientRect();
  const fits = (x) => x >= 4 && x + c.width <= window.innerWidth - 4;
  const sides = [panel.right + 6, panel.left - 6 - c.width];
  if (at.left + at.right < panel.left + panel.right) sides.reverse();
  let x = [...sides, at.right + 2, at.left - 2 - c.width].find(fits), y = at.top - 12;
  if (x === undefined) {
    x = Math.min(at.left, window.innerWidth - c.width - 4);
    y = at.bottom + 2 + c.height <= window.innerHeight - 4 ? at.bottom + 2 : at.top - 2 - c.height;
  }
  boxEl.style.left = Math.max(4, x) + 'px';
  boxEl.style.top = Math.max(4, Math.min(y, window.innerHeight - c.height - 4)) + 'px';
}
function closeBox() {
  if (!box) return;
  clearTimeout(box.timer);
  box = null;
  boxEl.hidden = true;
  boxEl.replaceChildren();
}
function clickBox(slot, el) {
  if (!sameBox(el)) openBox(slot, el, true);
  else if (box.pinned) closeBox();
  else box.pinned = true;
}
// The mouse went somewhere else than the preview: put it away and show what the mouse is on now.
function leaveBox() {
  const next = box && box.next;
  hideTooltip();
  if (next && next.el.isConnected) enterSlot(next.slot, next.el, { clientX: pointerAt.x, clientY: pointerAt.y });
}
// The screen was drawn again: its slots are new elements, and the box may have changed, moved or gone.
function repaintBox() {
  if (tipFor && !boxEl.querySelector('.mc-slot:hover')) hideTip();
  if (!box) return;
  const key = box.at.dataset.slot;
  const el = key && !(screen && screen.hold) ? screenHost.querySelector('[data-slot="' + key + '"]') : null;
  if (!el || !hasContents(el.holds) || el.holds.item !== box.slot.item) { hideTooltip(); return; }
  const changed = JSON.stringify(el.holds) !== JSON.stringify(box.slot);
  box.at = el; box.slot = el.holds; box.next = null;
  if (changed) { hideTip(); drawBox(); }
}
document.addEventListener('mousemove', (event) => {
  if (!box || box.pinned) return;
  if (box.at.contains(event.target) || boxEl.contains(event.target)) { clearTimeout(box.timer); box.timer = 0; box.next = null; return; }
  const r = boxEl.getBoundingClientRect(), { clientX: x, clientY: y } = event;
  const far = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
  if (box.timer && far > box.near + 8) { leaveBox(); return; }
  if (box.timer && far > box.near - 3) return; // (not getting nearer: the wait runs out)
  clearTimeout(box.timer);
  box.near = far;
  box.timer = setTimeout(leaveBox, BOX_WAIT_MS);
});
boxEl.addEventListener('mousedown', (event) => { event.preventDefault(); if (box) box.pinned = true; });
boxEl.addEventListener('contextmenu', (event) => event.preventDefault());
document.addEventListener('mousedown', (event) => {
  if (!box || !box.pinned || boxEl.contains(event.target) || event.target === screenWrap) return;
  if (!sameBox(event.target.closest('.mc-slot') || boxEl)) closeBox();
}, true);

function screenBase(imgName, w, parts) {
  const el = document.createElement('div');
  el.className = 'mc-screen';
  const img = files.images.get(imgName);
  let height = 0;
  for (const [sy, sh] of parts) height += sh;
  el.style.width = (w * GUI) + 'px'; el.style.height = (height * GUI) + 'px';
  if (img) {
    const c = document.createElement('canvas');
    c.width = w; c.height = height;
    const g = c.getContext('2d');
    let y = 0;
    for (const [sy, sh] of parts) { g.drawImage(img, 0, sy, w, sh, 0, y, w, sh); y += sh; }
    c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;image-rendering:pixelated';
    el.append(c);
  } else {
    // The texture hasn't arrived (yet): the same panel in the game's GUI colors, slot frames added by framedSlots.
    const c = document.createElement('canvas');
    c.width = w; c.height = height;
    const g = c.getContext('2d');
    const px = (color, x, y, cw, ch) => { g.fillStyle = color; g.fillRect(x, y, cw, ch); };
    px('#000000', 3, 0, w - 6, 1); px('#000000', 0, 3, 1, height - 6); px('#000000', 3, height - 1, w - 6, 1); px('#000000', w - 1, 3, 1, height - 6);
    px('#000000', 1, 1, 2, 2); px('#000000', w - 3, 1, 2, 2); px('#000000', 1, height - 3, 2, 2); px('#000000', w - 3, height - 3, 2, 2);
    px('#c6c6c6', 1, 3, w - 2, height - 6); px('#c6c6c6', 3, 1, w - 6, height - 2);
    px('#ffffff', 3, 1, w - 6, 2); px('#ffffff', 1, 3, 2, height - 6); px('#ffffff', 3, 3, 1, 1);
    px('#555555', 3, height - 3, w - 6, 2); px('#555555', w - 3, 3, 2, height - 6); px('#555555', w - 4, height - 4, 1, 1);
    c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;image-rendering:pixelated';
    el.append(c);
    el.fallbackPanel = g;
  }
  return el;
}
// On the stand-in panel, each slot gets the game's slot frame: #373737 top-left, #FFFFFF bottom-right, #8B8B8B inside.
function framedSlots(el) {
  const g = el.fallbackPanel;
  if (!g) return el;
  for (const slot of el.querySelectorAll(':scope > .mc-slot')) {
    const x = parseFloat(slot.style.left) / GUI - 1, y = parseFloat(slot.style.top) / GUI - 1;
    g.fillStyle = '#373737'; g.fillRect(x, y, 17, 17);
    g.fillStyle = '#ffffff'; g.fillRect(x + 1, y + 1, 17, 17);
    g.fillStyle = '#8b8b8b'; g.fillRect(x + 1, y + 1, 16, 16);
  }
  return el;
}
// The outline sprite the game draws in an empty armor or off-hand slot (InventoryMenu's slot backgrounds).
function slotSprite(slotEl, name) {
  const img = files.images.get(name);
  if (!img || slotEl.querySelector('canvas')) return slotEl;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  c.className = 'slot-bg';
  slotEl.prepend(c);
  return slotEl;
}
function screenLabel(el, segs, x, y) {
  const c = textNode(segs, GUI, { shadow: false, pad: 0, color: 0x404040 });
  c.className = 'label';
  c.style.left = (x * GUI) + 'px'; c.style.top = ((y - 1) * GUI) + 'px';
  el.append(c);
}

// InventoryScreen: armor at (8, 8 + 18i), off hand (77, 62), main rows at (8 + 18c, 84 + 18r), hotbar at y 142.
// make(index, x, y, opts) draws one slot: read-only on the player page, editable over the world (editSlot).
function inventoryScreen(p, slotMap, make = (index, x, y, opts) => mcSlot(slotMap.get(index), x, y, opts)) {
  const el = screenBase('inventory', 176, [[0, 166]]);
  const armorSprites = ['slot_helmet', 'slot_chestplate', 'slot_leggings', 'slot_boots'];
  [39, 38, 37, 36].forEach((index, i) => el.append(slotSprite(make(index, 8, 8 + i * 18), armorSprites[i])));
  el.append(slotSprite(make(40, 77, 62), 'slot_shield'));
  for (let r = 0; r < 3; r++) for (let c = 0; c < 9; c++) el.append(make(9 + r * 9 + c, 8 + c * 18, 84 + r * 18));
  for (let c = 0; c < 9; c++) el.append(make(c, 8 + c * 18, 142, { selected: p && c === p.selectedSlot }));
  framedSlots(el);
  if (el.fallbackPanel) {
    // the doll's black window and the 2x2 crafting grid with its output, as in inventory.png
    const g = el.fallbackPanel;
    g.fillStyle = '#000000'; g.fillRect(25, 7, 51, 72);
    for (const [x, y] of [[98, 18], [116, 18], [98, 36], [116, 36], [154, 28]]) { g.fillStyle = '#373737'; g.fillRect(x - 1, y - 1, 17, 17); g.fillStyle = '#ffffff'; g.fillRect(x, y, 17, 17); g.fillStyle = '#8b8b8b'; g.fillRect(x, y, 16, 16); }
  }
  screenLabel(el, plain('Crafting'), 97, 8);
  const doll = dollCanvas(p);
  if (doll) { doll.className = 'doll'; doll.style.left = (26 * GUI) + 'px'; doll.style.top = (8 * GUI) + 'px'; doll.style.width = (49 * GUI) + 'px'; doll.style.height = (70 * GUI) + 'px'; el.append(doll); }
  return el;
}
// ContainerScreen for generic_54: the top rows, then the texture's bottom edge.
function chestScreen(titleSegs, rows, slotList, base = 0) {
  const el = screenBase('generic_54', 176, [[0, 17 + rows * 18], [215, 7]]);
  screenLabel(el, titleSegs, 8, 6);
  const map = new Map(slotList.map((s) => [s.slot, s]));
  for (let i = 0; i < rows * 9; i++) el.append(mcSlot(map.get(base + i), 8 + (i % 9) * 18, 18 + Math.floor(i / 9) * 18));
  return framedSlots(el);
}
// The vanilla container screens with the player's inventory underneath (ChestMenu, ShulkerBoxMenu, DispenserMenu, HopperMenu,
// FurnaceMenu and so on, and the ender chest's ChestMenu): main rows at invY, the hotbar 58 below. Slots move items (see slotDown).
// Which one goes by the block, since the mod's `kind` only knows a few. slots: where each is; centered: the title is in the middle.
const grid = (n, across, x, y) => Array.from({ length: n }, (_, i) => [x + (i % across) * 18, y + Math.floor(i / across) * 18]);
const FURNACE = { slots: [[56, 17], [56, 53], [116, 35]], centered: true };
const SCREENS = {
  shulker: { img: 'shulker_box', slots: grid(27, 9, 8, 18) },
  dispenser: { img: 'dispenser', slots: grid(9, 3, 62, 17), centered: true },
  hopper: { img: 'hopper', height: 133, slots: grid(5, 5, 44, 20) },
  crafter: { img: 'crafter', slots: grid(9, 3, 26, 17), centered: true, result: [134, 35] },
  furnace: { img: 'furnace', ...FURNACE }, blast_furnace: { img: 'blast_furnace', ...FURNACE }, smoker: { img: 'smoker', ...FURNACE },
  brewing_stand: { img: 'brewing_stand', slots: [[56, 51], [79, 58], [102, 51], [79, 17], [17, 17]], centered: true },
};
function screenOf(view) {
  const block = String(view.block || '').replace(/^minecraft:/, '');
  if (Object.hasOwn(SCREENS, block)) return SCREENS[block];
  if (Object.hasOwn(SCREENS, view.kind)) return SCREENS[view.kind];
  const n = (view.slots || []).length;
  // something with a few slots and no screen in the game (a jukebox, a shelf, a decorated pot): just those, in the middle
  if (view.kind === 'other' && n > 0 && n < 9) return { img: null, height: 133, slots: grid(n, n, 89 - n * 9, 20) };
  const rows = Math.max(1, Math.min(6, view.rows || Math.ceil(n / 9) || 3));
  return { img: 'generic_54', rows, slots: grid(rows * 9, 9, 8, 18) };
}
// The mod sends the pictures of the first few screens; the rest come from the game's own files the first time one's opened.
const askedScreens = new Set();
function wantScreen(name) {
  if (!name || files.images.has(name) || askedScreens.has(name) || !/^(furnace|blast_furnace|smoker|brewing_stand|crafter)$/.test(name)) return;
  askedScreens.add(name);
  loadImage('/api/mc/textures/gui/container/' + name + '.png').then((img) => { files.images.set(name, img); if (screen && screen.kind === 'container') paintScreen(); }, () => {});
}
function containerScreen(view) {
  const title = Array.isArray(view.title) && view.title.length ? view.title : plain(prettyId(view.block));
  // A chest the game fills when it's first opened: looking here never makes it decide, so there's nothing to show yet.
  if (view.unopened) return Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Not opened yet. The game decides what’s inside when a player first opens it.' });
  const like = screenOf(view), { img, rows } = like, height = like.height || 166;
  wantScreen(img);
  const invY = rows ? 31 + rows * 18 : height - 82;
  // with nobody's inventory under it, it's the top and then the texture's bottom edge
  const alone = !screen || !screen.player;
  const parts = rows ? [[0, 17 + rows * 18], alone ? [215, 7] : [126, 96]] : alone ? [[0, invY - 12], [height - 7, 7]] : [[0, height]];
  const el = screenBase(img, 176, parts);
  const seen = HOME && new Map((view.slots || []).map((s) => [s.slot, s]));
  like.slots.forEach(([x, y], i) => {
    const slot = HOME ? mcSlot(seen.get(i), x, y) : editSlot('c', i, x, y);
    slot.dataset.slot = 'c' + i;
    el.append(slot);
  });
  screenLabel(el, title, like.centered ? Math.floor((176 - measureText(title)) / 2) : 8, 6);
  if (like.result && el.fallbackPanel) el.append(mcSlot(null, ...like.result));
  if (!alone) playerRows(el, invY);
  return framedSlots(el);
}
// The ender chest is a three-row ChestMenu over the player's own inventory.
function enderScreen() {
  const el = screenBase('generic_54', 176, [[0, 17 + 3 * 18], [126, 96]]);
  for (let i = 0; i < 27; i++) el.append(editSlot('e', i, 8 + (i % 9) * 18, 18 + Math.floor(i / 9) * 18));
  screenLabel(el, plain('Ender Chest'), 8, 6);
  playerRows(el, 31 + 3 * 18);
  return framedSlots(el);
}
function playerRows(el, invY) {
  const p = players.get(screenOwner());
  screenLabel(el, plain((p && p.name) || 'Inventory'), 8, invY - 11);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 9; c++) el.append(editSlot('p', 9 + r * 9 + c, 8 + c * 18, invY + r * 18));
  for (let c = 0; c < 9; c++) el.append(editSlot('p', c, 8 + c * 18, invY + 58, { selected: p && c === p.selectedSlot }));
}

// ---------- moving items, the way the game's screens do ----------
// Nothing is ever held on the server. The stack on the cursor stays in its slot (drawn faded there) until a click puts
// it somewhere; each put is one container_move that the server checks against the slots as they are at that moment.
// So closing the screen, losing the connection or clicking on an out-of-date screen can make a move fail, but it can
// never lose or copy an item. Sides: 'c' the open block, 'p' the player's inventory, 'e' their ender chest.
const ENDER = 100; // ender chest slots travel in the inventory list from index 100
const PICK_AGAIN_MS = 300; // a second click this soon on the stack just picked up gathers matching items (double-click)
const PREDICT_MS = 3000;
// What the mod's container_move understands (its hello says). Before 2 it ignored exact counts, so a "put one down"
// would have moved the whole stack: editing waits for a mod that knows.
let itemMoves = 1;

function screenOwner() { return screen ? (screen.kind === 'container' ? screen.player : screen.uuid) : null; }
function ownerReady() { const u = screenOwner(); return !!u && inventoryUuid === u && !inventoryUnavailable; }
function filled(s) { return !!(s && s.count > 0 && s.item && s.item !== 'minecraft:air'); }
function stackKey(s) { return s.item + '|' + (s.customName || '') + '|' + (s.color ?? '') + '|' + (s.damage || 0) + '|' + (s.skull || s.skullName || '') + '|' + JSON.stringify(s.tooltip || '') + (s.foil ? 'f' : ''); }
function sameStack(a, b) { return filled(a) && filled(b) && stackKey(a) === stackKey(b); }
function withCount(s, n) { return s && n > 0 ? { ...s, count: n } : null; }
// The game's slot limit: the item's own stack size, and one in an armor slot.
function limitOf(side, index, s) { const max = (s && s.max) || 64; return side === 'p' && index >= 36 && index <= 39 ? Math.min(1, max) : max; }

// What the server last said is in a slot.
function serverSlot(side, index) {
  if (side === 'c') return screen.view ? screen.viewMap.get(index) || null : null;
  if (!ownerReady()) return null;
  return slots.get(side === 'e' ? ENDER + index : index) || null;
}
// What is in it once the moves sent so far land: the server's answer, or what a move on its way will leave there.
function realSlot(side, index) {
  const guess = screen.predict.get(side + index);
  return guess ? guess.slot : serverSlot(side, index);
}
function heldSlot() {
  const h = screen && screen.hold;
  if (!h) return null;
  const r = realSlot(h.side, h.index);
  return filled(r) && r.item === h.item ? r : null;
}
function heldCount() { const r = heldSlot(); return r ? Math.min(screen.hold.count, r.count) : 0; }

// A left-drag spreads the cursor evenly over the slots crossed; a right-drag puts one in each (the game's quick craft).
function dragPlan() {
  const d = screen.drag, h = screen.hold, src = heldSlot();
  if (!d || !src || d.keys.length < 2) return null;
  const held = heldCount();
  const targets = d.keys.map((k) => ({ side: k[0], index: Number(k.slice(1)) })).filter(({ side, index }) => {
    if (side === h.side && index === h.index) return true;
    const dst = realSlot(side, index);
    return !filled(dst) || (sameStack(dst, src) && dst.count < limitOf(side, index, src));
  }).slice(0, held);
  if (!targets.length) return null;
  const per = d.button === 'left' ? Math.floor(held / targets.length) : 1;
  const plan = new Map();
  for (const t of targets) {
    const dst = realSlot(t.side, t.index);
    const own = t.side === h.side && t.index === h.index;
    const room = own ? per : limitOf(t.side, t.index, src) - (filled(dst) ? dst.count : 0);
    const n = Math.max(0, Math.min(per, room));
    if (n) plan.set(t.side + t.index, { ...t, n, own });
  }
  return plan;
}

// One slot as this screen draws it: what's really there, less what's on the cursor, plus what a drag would add.
function shownSlot(side, index) {
  const r = realSlot(side, index);
  const h = screen.hold;
  const plan = screen.drag ? dragPlan() : null;
  const planned = plan && plan.get(side + index);
  if (h && h.side === side && h.index === index && filled(r)) {
    const left = r.count - heldCount() + (planned ? planned.n : 0);
    return left > 0 ? { slot: withCount(r, left), dragged: !!planned } : { slot: withCount(r, 1), faded: true };
  }
  if (planned) {
    const src = heldSlot();
    return { slot: withCount(src, (filled(r) ? r.count : 0) + planned.n), dragged: true };
  }
  return { slot: r };
}

function editSlot(side, index, x, y, opts = {}) {
  const shown = shownSlot(side, index);
  const el = mcSlot(shown.slot, x, y, opts);
  el.dataset.slot = side + index;
  if (shown.faded) el.classList.add('held-from');
  if (shown.dragged) el.classList.add('dragged');
  if (screen.drag && screen.drag.keys.includes(side + index)) el.classList.add('dragging');
  el.addEventListener('mousedown', (event) => { event.preventDefault(); screenWrap.focus({ preventScroll: true }); slotDown(side, index, event); });
  el.addEventListener('mouseenter', (event) => { screen.hover = { side, index }; slotEnter(side, index, event); });
  el.addEventListener('mouseleave', () => { if (screen && screen.hover && screen.hover.side === side && screen.hover.index === index) screen.hover = null; });
  el.addEventListener('contextmenu', (event) => event.preventDefault());
  screen.layout.push({ side, index });
  return el;
}

// Why a click can't move anything yet, said once per screen so a run of clicks doesn't stack toasts.
function canEdit(side) {
  let why = '';
  if (!controlsOn) why = 'Turn on controls to move items. Until then this screen only shows what is there.';
  else if (!socket || socket.readyState !== WebSocket.OPEN) why = 'Not connected to the server, so nothing can move.';
  else if (itemMoves < 2) why = 'Moving items needs the newer mcstats mod on the Minecraft server. Update it, then reopen this screen.';
  else if (side === 'c' && !screen.view) why = 'The container is still loading.';
  else if (side !== 'c' && !screenOwner()) why = 'Pick whose inventory to show first, in the bar above.';
  else if (side !== 'c' && !ownerReady()) why = inventoryUnavailable ? 'This inventory is hidden: the player left the server.' : 'The inventory is still loading.';
  if (!why) return true;
  if (screen.told !== why) { screen.told = why; toast(why, true); }
  return false;
}

function slotDown(side, index, event) {
  if (!screen || (event.button !== 0 && event.button !== 2)) return;
  const button = event.button === 2 ? 'right' : 'left';
  if (!controlsOn && button === 'left' && hasContents(realSlot(side, index))) return; // (the click pinned its preview: clickBox)
  if (!canEdit(side)) return;
  if (screen.hold && heldCount()) {
    // with a stack on the cursor the click happens on release, so a drag across slots can spread it instead
    screen.drag = { button, keys: [side + index] };
    paintScreen();
    return;
  }
  screen.hold = null;
  const r = realSlot(side, index);
  if (!filled(r)) return;
  if (event.shiftKey) { quickMove(side, index, r); return; }
  screen.hold = { side, index, item: r.item, count: button === 'right' ? Math.ceil(r.count / 2) : r.count, at: performance.now() };
  paintScreen();
}
function slotEnter(side, index, event) {
  const d = screen.drag;
  if (!d) return;
  if (!(event.buttons & (d.button === 'left' ? 1 : 2))) return;
  const key = side + index;
  if (d.keys.includes(key) || (side !== 'c' && !ownerReady())) return;
  d.keys.push(key);
  paintScreen();
}
document.addEventListener('mouseup', () => {
  if (!screen || !screen.drag) return;
  const d = screen.drag;
  const plan = dragPlan();
  screen.drag = null;
  if (plan && d.keys.length > 1) spread(plan);
  else clickHolding(d.keys[0][0], Number(d.keys[0].slice(1)), d.button);
  paintScreen();
});

// A click with a stack on the cursor: put it all (or one) down, put it back, gather more onto it, or swap.
function clickHolding(side, index, button) {
  const h = screen.hold, src = heldSlot(), held = heldCount();
  if (!h || !src || !held) { screen.hold = null; return; }
  if (side === h.side && index === h.index) {
    if (button === 'right') { h.count = held - 1; if (h.count <= 0) screen.hold = null; return; }
    if (performance.now() - h.at < PICK_AGAIN_MS) { gather(); return; }
    screen.hold = null; // back where it came from; it never left
    return;
  }
  const dst = realSlot(side, index);
  if (!filled(dst) || sameStack(dst, src)) {
    const room = limitOf(side, index, src) - (filled(dst) ? dst.count : 0);
    const n = Math.min(button === 'right' ? 1 : held, room);
    if (n > 0) put(side, index, n);
    return;
  }
  if (held < src.count) { toast('Only a whole stack can swap. Put the rest of this one down first.', true); return; }
  swap(side, index);
}

function put(side, index, n) {
  const h = screen.hold, src = heldSlot(), dst = realSlot(side, index);
  const id = sendMove({ from: h.side, fromSlot: h.index, to: side, toSlot: index, amount: 0, count: n, item: src.item }, () => {
    if (!screen) return;
    if (!screen.hold) screen.hold = { ...h, count: 0 };
    if (screen.hold.side === h.side && screen.hold.index === h.index) screen.hold.count += n;
  });
  if (!id) return;
  predict(id, h.side, h.index, withCount(src, src.count - n));
  predict(id, side, index, withCount(src, (filled(dst) ? dst.count : 0) + n));
  h.count -= n;
  if (h.count <= 0) screen.hold = null;
}
// The whole stack on the cursor trades places with another; the cursor then holds that one, as in the game.
function swap(side, index) {
  const h = screen.hold, src = heldSlot(), dst = realSlot(side, index);
  const id = sendMove({ from: h.side, fromSlot: h.index, to: side, toSlot: index, amount: 0, item: src.item }, () => { if (screen) screen.hold = null; });
  if (!id) return;
  predict(id, h.side, h.index, dst);
  predict(id, side, index, src);
  screen.hold = { side: h.side, index: h.index, item: dst.item, count: dst.count, at: 0 };
}
function spread(plan) {
  const h = screen.hold;
  for (const t of plan.values()) {
    if (t.own) { h.count -= t.n; continue; } // its share stays where it already is
    if (!screen.hold || !heldCount()) break;
    put(t.side, t.index, t.n);
  }
  if (screen.hold && screen.hold.count <= 0) screen.hold = null;
}
// Double-click: pull matching items from every slot on the screen onto the stack, up to a full stack.
function gather() {
  const h = screen.hold, src = heldSlot();
  let need = limitOf(h.side, h.index, src) - src.count;
  for (const pass of [false, true]) {
    for (const { side, index } of screen.layout) {
      if (need <= 0) break;
      if (side === h.side && index === h.index) continue;
      if (side !== 'c' && !ownerReady()) continue;
      const other = realSlot(side, index);
      if (!sameStack(other, src)) continue;
      if (!pass && other.count >= limitOf(side, index, other)) continue; // full stacks last, as the game does
      const n = Math.min(need, other.count);
      const id = sendMove({ from: side, fromSlot: index, to: h.side, toSlot: h.index, amount: 0, count: n, item: other.item });
      if (!id) return;
      const now = realSlot(h.side, h.index);
      predict(id, side, index, withCount(other, other.count - n));
      predict(id, h.side, h.index, withCount(now, now.count + n));
      h.count += n;
      need -= n;
    }
  }
  h.at = 0;
}
// Shift-click: to the other half of the screen, or inside a player's own inventory between hotbar, rows and armor.
function quickMove(side, index, r) {
  const to = screen.kind === 'inventory' ? 'p' : side === 'p' ? (screen.kind === 'ender' ? 'e' : 'c') : 'p';
  if (to !== 'c' && !canEdit(to)) return;
  sendMove({ from: side, fromSlot: index, to, toSlot: -1, amount: 0, item: r.item });
}
// The number keys and F over a slot: trade it with that hotbar slot, or the off hand.
function keySwap(target) {
  const at = screen && screen.hover;
  if (!at || screen.hold || !canEdit('p') || !canEdit(at.side)) return;
  if (at.side === 'p' && at.index === target) return;
  const a = realSlot(at.side, at.index), b = realSlot('p', target);
  if (!filled(a) && !filled(b)) return;
  const id = filled(a)
    ? sendMove({ from: at.side, fromSlot: at.index, to: 'p', toSlot: target, amount: 3, item: a.item })
    : sendMove({ from: 'p', fromSlot: target, to: at.side, toSlot: at.index, amount: 3, item: b.item });
  if (!id) return;
  predict(id, at.side, at.index, b);
  predict(id, 'p', target, a);
  paintScreen();
}

let moveSeq = 0;
const pendingMoves = new Map();
function sendMove(fields, undo) {
  if (!screen || !socket || socket.readyState !== WebSocket.OPEN) return 0;
  const id = ++moveSeq;
  const msg = { type: 'container_move', id, player: screenOwner() || '', ...fields };
  if (fields.from === 'c' || fields.to === 'c') {
    Object.assign(msg, { dimension: (screen.view && screen.view.dimension) || cameraDim, x: screen.at[0], y: screen.at[1], z: screen.at[2] });
  }
  socket.send(JSON.stringify(msg));
  pendingMoves.set(id, { keys: [], undo, screen });
  return id;
}
function predict(id, side, index, slot) {
  screen.predict.set(side + index, { slot: slot || null, id, acked: false, at: performance.now() });
  const p = pendingMoves.get(id);
  if (p) p.keys.push(side + index);
}
function onContainerResult(msg) {
  const p = pendingMoves.get(msg.id);
  pendingMoves.delete(msg.id);
  if (p && screen && p.screen === screen) {
    for (const key of p.keys) {
      const guess = screen.predict.get(key);
      if (!guess || guess.id !== msg.id) continue;
      if (msg.ok) guess.acked = true;
      else screen.predict.delete(key);
    }
    if (!msg.ok && p.undo) p.undo();
    if (!msg.ok) paintScreen();
  }
  if (msg.ok) return;
  if (msg.locked) { noteLocked(); return; }
  toast(msg.message || 'Could not move that item.', true);
}
// New contents from the server: guesses for moves it has finished give way to what it says, and a stack on the cursor
// whose slot was emptied or changed in game goes away (it was never anywhere but that slot).
function settleScreen(sides) {
  if (!screen || !screen.predict) return false;
  let changed = false;
  const now = performance.now();
  for (const [key, guess] of screen.predict) {
    if ((guess.acked && sides.includes(key[0])) || now - guess.at > PREDICT_MS) { screen.predict.delete(key); changed = true; }
  }
  if (screen.hold && !heldSlot()) {
    screen.hold = null;
    screen.drag = null;
    changed = true;
  }
  return changed;
}

// The stack on the cursor, drawn under the pointer like the game's carried item.
const heldEl = document.createElement('div');
heldEl.className = 'mc-held';
heldEl.hidden = true;
let pointerAt = { x: -100, y: -100 };
function paintHeld() {
  const src = screen ? heldSlot() : null;
  let n = src ? heldCount() : 0;
  if (n && screen.drag) {
    const plan = dragPlan();
    if (plan) for (const t of plan.values()) n -= t.n;
  }
  if (!src || n <= 0) { heldEl.hidden = true; heldEl.replaceChildren(); return; }
  const host = document.fullscreenElement || document.body;
  if (heldEl.parentNode !== host) host.append(heldEl);
  heldEl.replaceChildren(mcSlot(withCount(src, n), 0, 0));
  heldEl.hidden = false;
  placeHeld();
}
function placeHeld() {
  heldEl.style.left = (pointerAt.x - 8 * GUI) + 'px';
  heldEl.style.top = (pointerAt.y - 8 * GUI) + 'px';
}
document.addEventListener('mousemove', (event) => {
  pointerAt = { x: event.clientX, y: event.clientY };
  if (!heldEl.hidden) placeHeld();
});

// The keys a screen understands, shown under it and in the Keys panel. One list, so the two can't disagree.
const SCREEN_KEYS = [
  [['Click'], 'Pick up a stack. Click again to put it down.'],
  [['Right-click'], 'Pick up half. With a stack held, put down one.'],
  [['Drag'], 'With a stack held: spread it evenly. Right-drag puts one in each.'],
  [['Double-click'], 'Gather matching items onto the stack.'],
  [['Shift', 'Click'], 'Send to the other side.'],
  [['1', '–', '9'], 'Over a slot: swap it with that hotbar slot.'],
  [['F'], 'Over a slot: swap it with the off hand.'],
  [['Esc', 'inventory'], 'Close. A held stack is still in its slot.'],
];
function keysList(rows) {
  const dl = document.createElement('dl');
  for (const [caps, text] of rows) {
    const dt = document.createElement('dt');
    for (const cap of caps) dt.append(cap === '–' ? document.createTextNode('–') : Object.assign(document.createElement('kbd'), { textContent: cap === 'inventory' ? keyLabel('inventory') || '–' : cap }));
    dl.append(dt, Object.assign(document.createElement('dd'), { textContent: text }));
  }
  return dl;
}
let screenKeysOpen = false; // (until someone asks for them: Keys, in the bar)
try { screenKeysOpen = localStorage.getItem('liveview-screen-keys') === '1'; } catch (error) { screenKeysOpen = false; }

// Above the screen: whether clicks move things, and (for a block) whose inventory sits underneath.
function screenBar() {
  const bar = document.createElement('div');
  bar.className = 'screen-bar' + (screen.kind === 'container' ? ' of-block' : '');
  const mode = document.createElement('span');
  mode.className = 'screen-mode' + (controlsOn ? ' on' : '');
  mode.textContent = controlsOn ? 'Editing in game' : 'Looking only';
  bar.append(mode);
  if (DEMO) { demoScreenBar(bar); return bar; }
  if (!controlsOn) {
    const on = document.createElement('button');
    on.type = 'button'; on.className = 'btn'; on.textContent = 'Turn on controls';
    on.addEventListener('click', () => turnOnControls());
    bar.append(on);
  }
  if (screen.kind !== 'container') {
    const p = players.get(screen.uuid);
    const who = document.createElement('span');
    who.className = 'screen-who';
    who.textContent = (p ? p.name || p.uuid.slice(0, 8) : 'Player') + (screen.kind === 'ender' ? '’s ender chest' : '’s inventory');
    bar.append(who, otherScreenButton(), whoseButton());
  } else {
    const label = document.createElement('label');
    label.textContent = 'Show inventory';
    const select = document.createElement('select');
    select.append(new Option('Nobody’s', ''));
    for (const p of sortedPlayers()) select.append(new Option((p.name || p.uuid.slice(0, 8)) + (p.dimension !== cameraDim ? ' (' + dimName(p.dimension) + ')' : ''), p.uuid));
    select.value = screen.player || '';
    select.addEventListener('change', () => {
      screen.player = select.value || null;
      screen.hold = null; screen.drag = null; screen.told = '';
      for (const key of [...screen.predict.keys()]) if (key[0] !== 'c') screen.predict.delete(key);
      if (screen.player) subscribe(screen.player);
      paintScreen();
    });
    label.append(select);
    bar.append(label);
  }
  const keysBtn = document.createElement('button');
  keysBtn.type = 'button'; keysBtn.className = 'btn btn-quiet screen-keys-btn'; keysBtn.textContent = screenKeysOpen ? 'Hide keys' : 'Keys';
  keysBtn.setAttribute('aria-expanded', String(screenKeysOpen));
  keysBtn.addEventListener('click', () => {
    screenKeysOpen = !screenKeysOpen;
    try { localStorage.setItem('liveview-screen-keys', screenKeysOpen ? '1' : '0'); } catch (error) { /* per-viewer convenience */ }
    paintScreen();
  });
  bar.append(keysBtn);
  return bar;
}

// From a player's inventory to their ender chest, and back; and from one opened from an ender chest in the world, to someone else's.
function whoseButton() {
  const { at } = screen;
  if (screen.kind !== 'ender' || !at) return '';
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: 'Other players' });
  b.addEventListener('click', () => openEnderChest(at));
  return b;
}
function otherScreenButton() {
  const { uuid, kind, at } = screen;
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn', textContent: kind === 'ender' ? 'Inventory' : 'Ender chest' });
  b.addEventListener('click', () => openInventory(uuid, kind !== 'ender', at));
  return b;
}

// The landing page's: whose it is, their other screen, and following them, which starts from here.
function demoScreenBar(bar) {
  if (screen.kind === 'container') return;
  const { uuid, kind } = screen;
  const p = players.get(uuid);
  const button = (text, fn, cls = '') => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn' + cls, textContent: text });
    b.addEventListener('click', fn);
    bar.append(b);
  };
  bar.append(Object.assign(document.createElement('span'), { className: 'screen-who', textContent: (p ? p.name || 'Player' : 'Player') + (kind === 'ender' ? '’s ender chest' : '’s inventory') }));
  bar.append(otherScreenButton(), whoseButton());
  if (!HOME || HOME.may('follow')) button('Follow', () => { closeScreen(); startFollow(uuid); canvas.focus({ preventScroll: true }); }, ' btn-primary');
}

// The paper-doll player in the inventory screen, drawn with the same model as the world view.
const dollCache = new Map();
function dollCanvas(p) {
  if (!p || !models.data || !atlas.ready) return null;
  const key = p.uuid + '|' + (p.skin || '') + '|' + lookKey(p.look);
  if (dollCache.has(key)) {
    const cached = dollCache.get(key);
    const copy = document.createElement('canvas');
    copy.width = cached.width; copy.height = cached.height;
    copy.getContext('2d').drawImage(cached, 0, 0);
    return copy;
  }
  const root = buildPlayer({ ...p, name: '' });
  if (!root || !root.userData.turn) return null;
  if (root.userData.label) root.remove(root.userData.label);
  for (const child of [...root.children]) if (child.isSprite) root.remove(child);
  root.userData.turn.rotation.y = Math.PI - 0.35;
  for (const extra of root.userData.extras || []) if (extra.turn) extra.turn.rotation.y = root.userData.turn.rotation.y;
  if (!iconGL) itemIconCanvas('minecraft:stone');
  if (!iconGL) return null;
  const cam = new THREE.OrthographicCamera(-0.7, 0.7, 2.0, 0, -10, 10);
  const scene = new THREE.Scene();
  scene.add(root);
  iconGL.setSize(98, 140, false);
  iconGL.clear();
  iconGL.render(scene, cam);
  const c = document.createElement('canvas');
  c.width = 98; c.height = 140;
  c.getContext('2d').drawImage(iconGL.domElement, 0, 0);
  iconGL.setSize(ICON_PX, ICON_PX, false);
  scene.remove(root);
  disposeActor(root);
  if (dollCache.size > 32) dollCache.delete(dollCache.keys().next().value);
  dollCache.set(key, c);
  return dollCanvas(p);
}

// ---------- name tags: the game's font, 0.025 blocks per font pixel, the 25% black background ----------
// rank: { name, color }, a player's LuckPerms group, written before the name as servers do with a rank (rewinds only)
function nameSprite(text, rank = null) {
  const group = new THREE.Group();
  const segs = rank ? [...plain(`[${rank.name}] `, rank.color), ...plain(text)] : plain(text);
  if (rank) text = `[${rank.name}] ${text}`;
  const s = 4;
  const c = files.font ? textCanvas(segs, s, { shadow: false, bg: 'rgba(0,0,0,0.25)', pad: 1 }) : null;
  let canvasEl = c;
  if (!canvasEl) {
    canvasEl = document.createElement('canvas');
    const g = canvasEl.getContext('2d');
    g.font = '32px ' + MONO;
    canvasEl.width = Math.ceil(g.measureText(text).width) + 8; canvasEl.height = 40;
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, canvasEl.width, 40);
    g.font = '32px ' + MONO; g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 4, 22);
  }
  const texture = new THREE.CanvasTexture(canvasEl);
  texture.colorSpace = THREE.NoColorSpace;
  texture.magFilter = THREE.NearestFilter; texture.minFilter = THREE.NearestFilter; texture.generateMipmaps = false;
  const fontPx = canvasEl.height / (c ? s : 4);
  const w = canvasEl.width / canvasEl.height * fontPx * 0.025, h = fontPx * 0.025;
  // Vanilla draws the tag twice: faintly through walls, then normally where it is not hidden.
  const through = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true, opacity: 0.35 }));
  const solid = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: true, transparent: true }));
  through.renderOrder = 3; solid.renderOrder = 4;
  through.scale.set(w, h, 1); solid.scale.set(w, h, 1);
  group.add(through, solid);
  group.userData.nameTag = { through };
  return group;
}

// ---------- held items: ItemInHandLayer ----------
// After the arm's own pose: rotate X -90, Y 180, then translate (+-1/16, 0.125, -0.625) blocks, then the item's
// thirdperson display transform. Arm nodes here are in model pixels, so the hand group scales back to blocks.
function holdItems(built, look, extras) {
  if (!look) return;
  const hands = [[look.main, 'right_arm', 16, look.mainTint, 'thirdperson_righthand', 1], [look.off, 'left_arm', 32, look.offTint, 'thirdperson_lefthand', -1]];
  for (const [item, side, bit, tintValue, display, sign] of hands) {
    const arm = built.parts[side];
    if (!arm || !item || item === 'minecraft:air') continue;
    const obj = buildItem(item, display, { color: typeof tintValue === 'number' ? tintValue : -1, foil: !!((look.foil || 0) & bit) });
    if (obj) {
      const hand = new THREE.Group();
      hand.scale.setScalar(16);
      hand.rotation.set(-Math.PI / 2, Math.PI, 0, 'XYZ');
      const at = new THREE.Group();
      at.position.set(sign / 16, 0.125, -0.625);
      at.add(obj);
      hand.add(at);
      arm.node.add(hand);
      for (const m of obj.userData.materials || []) extras.push({ material: m });
      continue;
    }
    const iconKey = itemIconKey(item);
    const tex = iconKey ? atlasTexture(iconKey) : null;
    if (!tex) continue;
    const material = new THREE.MeshBasicMaterial({ map: tex.texture, alphaTest: 0.1, side: THREE.DoubleSide });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), material);
    plane.position.set(side === 'right_arm' ? -1 : 1, 10, -4.5);
    plane.rotation.set(0, Math.PI / 2, Math.PI);
    arm.node.add(plane);
    extras.push({ material });
  }
}

function addArmorGlint(piece) {
  if (!glintTexture.armor && !glintUniforms.tex.value) return;
  const meshes = [];
  piece.turn.traverse((n) => { if (n.isMesh && !n.userData.glint) meshes.push(n); });
  addGlint(meshes, 0.0625);
}

// ---------- smoothing and animation ----------
// Players and mobs arrive up to twenty times a second. Each keeps a short track of where it was, and is drawn a little behind
// real time, moving along a curve through those places (motion.js says how, and what makes it even). Mods from 2.27.0 say
// when each message is from, so it needn't be guessed from when it came.
// The walk cycle follows the played-back speed the way WalkAnimationState does (target min(1, distance * 4) per tick,
// lerp 0.4).
const tracks = new Map();
const streams = { p: new Stream(100), e: new Stream(100, 95, 420) };
const mounts = new Track(streams.e, 2); // what's ridden: its rider keeps to its time
let heardAt = { p: 0, e: 0 }; // the time of the message being read, for each
// A message of players' or mobs' places begins.
// (The first message, with everyone in it, says no time, whatever the mod: it's as old as the last one that did.)
function hear(kind, msg, all = false) {
  if (REWIND) return;
  const stream = streams[kind];
  if (all && stream.stamped && Number.isFinite(stream.time)) heardAt[kind] = stream.time;
  else heardAt[kind] = stream.hear(Number.isFinite(msg.t) ? msg.t : null, performance.now());
}
// Called whenever a player or entity sample lands (full snapshot or delta) with the merged object.
function recordSample(key, obj) {
  if (REWIND) return; // it knows where everyone will be next (DEMO.place)
  if (!obj || !Number.isFinite(obj.x) || !Number.isFinite(obj.y) || !Number.isFinite(obj.z)) return;
  let tr = tracks.get(key);
  // (what's far from the camera is only in every other message of mobs)
  if (!tr) tracks.set(key, tr = Object.assign(new Track(streams[key[0]], key[0] === 'e' ? 2 : 1), { limbPos: 0, limbAmt: 0, age: Math.random() * 100 }));
  tr.seen = performance.now();
  const yaw = Number(obj.yaw) || 0, head = Number.isFinite(obj.headYaw) ? obj.headYaw : yaw, pitch = Number(obj.pitch) || 0;
  const was = tr.raw, elsewhere = tr.dim !== undefined && tr.dim !== obj.dimension;
  tr.dim = obj.dimension;
  tr.with = key[0] === 'p' && obj.look?.motion?.riding ? mounts : null;
  if (was && !elsewhere && was.x === obj.x && was.y === obj.y && was.z === obj.z && was.yaw === yaw && was.head === head && was.pitch === pitch) return;
  tr.raw = { x: obj.x, y: obj.y, z: obj.z, yaw, head, pitch };
  tr.add(heardAt[key[0]], tr.raw, elsewhere);
}
function forgetTracks(seen) {
  const now = performance.now();
  for (const [key, tr] of tracks) if (!seen.has(key) && now - tr.seen > 3000) tracks.delete(key);
}
function ease(root, key, obj, dt) {
  let tr = tracks.get(key);
  if (!tr) { recordSample(key, obj); tr = tracks.get(key); }
  const p = REWIND ? DEMO.place(key) : tr && tr.play(performance.now());
  const s = root.userData.smooth || (root.userData.smooth = tr || { limbPos: 0, limbAmt: 0, age: 0 });
  if (tr && s !== tr) root.userData.smooth = tr;
  const st = tr || s;
  const x = p ? p.x : obj.x, y = p ? p.y : obj.y, z = p ? p.z : obj.z;
  const fresh = !Number.isFinite(st.x) || st.snap || (REWIND && DEMO.jumped());
  const px = fresh ? x : st.x, pz = fresh ? z : st.z, fell = fresh ? 0 : st.y - y, moved = Math.hypot(x - px, fell, z - pz);
  if (moved > 0.001) st.down = fell / moved; // how steeply they're falling, 1 is straight down: an elytra's wings go by it
  st.snap = false;
  st.x = x; st.y = y; st.z = z;
  st.yaw = p ? p.yaw : Number(obj.yaw) || 0;
  st.headYaw = p ? p.head : st.yaw;
  st.pitch = p ? p.pitch : Number(obj.pitch) || 0;
  const ticks = dt * 20;
  const perTick = ticks > 0 && !fresh ? Math.hypot(x - px, z - pz) / ticks : 0;
  const target = Math.min(1, perTick * 4);
  st.limbAmt += (target - st.limbAmt) * Math.min(1, 0.4 * ticks);
  st.limbPos += st.limbAmt * ticks;
  st.age += ticks;
  return st;
}

function animateModel(data, limbPos, limbAmt, headYaw, pitch) {
  const p = data.parts;
  const a = limbPos * 0.6662;
  const set = (name, x) => { const part = p[name]; if (part) part.node.rotation.x = part.base[0] + x; };
  set('right_leg', Math.cos(a) * 1.4 * limbAmt);
  set('left_leg', Math.cos(a + Math.PI) * 1.4 * limbAmt);
  set('right_hind_leg', Math.cos(a) * 1.4 * limbAmt);
  set('left_hind_leg', Math.cos(a + Math.PI) * 1.4 * limbAmt);
  set('right_front_leg', Math.cos(a + Math.PI) * 1.4 * limbAmt);
  set('left_front_leg', Math.cos(a) * 1.4 * limbAmt);
  const armDown = data.zombie ? -Math.PI / 2 : 0;
  if (p.right_arm) p.right_arm.node.rotation.x = p.right_arm.base[0] + armDown + Math.cos(a + Math.PI) * limbAmt * (data.zombie ? 0.1 : 1);
  if (p.left_arm) p.left_arm.node.rotation.x = p.left_arm.base[0] + armDown + Math.cos(a) * limbAmt * (data.zombie ? 0.1 : 1);
  if (p.head) {
    p.head.node.rotation.y = p.head.base[1] + headYaw;
    p.head.node.rotation.x = p.head.base[0] + pitch;
  }
}

const BOW_ITEMS = new Set(['minecraft:bow', 'minecraft:crossbow']);
const SPEAR_ITEMS = new Set(['minecraft:trident']);
// HumanoidModel.setupAnim for players: walk, idle arm bob, held-item and use poses, the attack swing, crouching
// (body tilt and the part offsets vanilla uses), riding.
function animateHumanoid(data, st) {
  const p = data.parts;
  const reset = (name) => {
    const part = p[name];
    if (!part) return null;
    part.node.rotation.set(part.base[0], part.base[1], part.base[2]);
    if (part.pos) part.node.position.set(part.pos[0], part.pos[1], part.pos[2]);
    return part.node;
  };
  const head = reset('head'), body = reset('body'), ra = reset('right_arm'), la = reset('left_arm'), rl = reset('right_leg'), ll = reset('left_leg');
  const a = st.limbPos * 0.6662, amt = st.limbAmt;
  if (head) { head.rotation.y = st.headYaw; head.rotation.x = st.pose === 'fall_flying' || st.pose === 'swimming' ? -Math.PI / 4 : st.pitch; }
  if (ra) { ra.rotation.x = Math.cos(a + Math.PI) * 2 * amt * 0.5; }
  if (la) { la.rotation.x = Math.cos(a) * 2 * amt * 0.5; }
  if (rl) { rl.rotation.x = Math.cos(a) * 1.4 * amt; }
  if (ll) { ll.rotation.x = Math.cos(a + Math.PI) * 1.4 * amt; }
  if (st.riding) {
    if (ra) ra.rotation.x += -Math.PI / 5;
    if (la) la.rotation.x += -Math.PI / 5;
    if (rl) { rl.rotation.x = -1.4137167; rl.rotation.y = Math.PI / 10; rl.rotation.z = 0.07853982; }
    if (ll) { ll.rotation.x = -1.4137167; ll.rotation.y = -Math.PI / 10; ll.rotation.z = -0.07853982; }
  }
  const headX = head ? head.rotation.x : 0, headY = head ? head.rotation.y : 0;
  const armPose = (arm, item, using, sign) => {
    if (!arm) return;
    if (!item || item === 'minecraft:air') return;
    if (using && BOW_ITEMS.has(item)) {
      if (ra) { ra.rotation.y = -0.1 + headY; ra.rotation.x = -Math.PI / 2 + headX; }
      if (la) { la.rotation.y = 0.1 + headY + 0.4; la.rotation.x = -Math.PI / 2 + headX; }
      return;
    }
    if (using && item === 'minecraft:shield') { arm.rotation.x = arm.rotation.x * 0.5 - 0.9424779; arm.rotation.y = sign * -Math.PI / 6; return; }
    if (using && SPEAR_ITEMS.has(item)) { arm.rotation.x = arm.rotation.x * 0.5 - Math.PI; arm.rotation.y = 0; return; }
    if (using) { arm.rotation.x = arm.rotation.x * 0.5 - Math.PI / 4; arm.rotation.y = sign * -Math.PI / 12; return; }
    arm.rotation.x = arm.rotation.x * 0.5 - Math.PI / 10;
  };
  armPose(ra, st.main, st.using >= 0 && !st.useOff, 1);
  armPose(la, st.off, st.using >= 0 && st.useOff, -1);
  // setupAttackAnimation
  const f = st.attack;
  if (f > 0 && body && ra && la) {
    const left = st.swingOff;
    const arm = left ? la : ra;
    body.rotation.y = Math.sin(Math.sqrt(f) * Math.PI * 2) * 0.2 * (left ? -1 : 1);
    ra.position.z = Math.sin(body.rotation.y) * 5; ra.position.x = -Math.cos(body.rotation.y) * 5;
    la.position.z = -Math.sin(body.rotation.y) * 5; la.position.x = Math.cos(body.rotation.y) * 5;
    ra.rotation.y += body.rotation.y; la.rotation.y += body.rotation.y; la.rotation.x += body.rotation.y;
    let g = 1 - f; g = g * g * g * g;
    const h = Math.sin((1 - g) * Math.PI);
    const k = Math.sin(f * Math.PI) * -(headX - 0.7) * 0.75;
    arm.rotation.x -= h * 1.2 + k;
    arm.rotation.y += body.rotation.y * 2;
    arm.rotation.z += Math.sin(f * Math.PI) * -0.4;
  }
  if (st.crouch) {
    if (body) { body.rotation.x = 0.5; body.position.y = 3.2; }
    if (ra) { ra.rotation.x += 0.4; ra.position.y = 5.2; }
    if (la) { la.rotation.x += 0.4; la.position.y = 5.2; }
    if (rl) { rl.position.z = 4; rl.position.y = 12.2; }
    if (ll) { ll.position.z = 4; ll.position.y = 12.2; }
    if (head) head.position.y = 4.2;
  }
  // AnimationUtils.bobArms
  if (ra) { ra.rotation.z += Math.cos(st.age * 0.09) * 0.05 + 0.05; ra.rotation.x += Math.sin(st.age * 0.067) * 0.05; }
  if (la) { la.rotation.z -= Math.cos(st.age * 0.09) * 0.05 + 0.05; la.rotation.x -= Math.sin(st.age * 0.067) * 0.05; }
}

// Swings come in sampled every other tick; play them out locally at 20 ticks a second over vanilla's 6 ticks.
function swingProgress(ud, motion, dt) {
  const swing = motion && typeof motion.swing === 'number' ? motion.swing : -1;
  if (swing >= 0 && (ud.lastSwing === undefined || ud.lastSwing < 0 || swing < ud.lastSwing)) {
    ud.swingT = swing;
    ud.swingOff = !!motion.swingOff;
  }
  ud.lastSwing = swing;
  if (ud.swingT === undefined || ud.swingT < 0) return 0;
  ud.swingT += dt * 20;
  if (ud.swingT >= 6) { ud.swingT = -1; return 0; }
  return ud.swingT / 6;
}

function hurtTint(root, hurt) {
  const materials = root.userData.materials;
  if (!materials || !hurt) return;
  for (const m of materials) if (m && m.color) m.color.multiply(new THREE.Color(1, 0.55, 0.55));
}

// ---------- entity shadows: EntityRenderDispatcher.renderShadow ----------
// The game's misc/shadow.png on the ground under each mob, fading out and shrinking as the entity rises (vanilla
// projects it onto the blocks up to about 6 blocks below; here it sits on the first surface below, found by a ray into
// the terrain meshes a few times a second).
const shadowRoot = new THREE.Group();
scene.add(shadowRoot);
let shadowTex = null;
function shadowTexture() {
  if (shadowTex) return shadowTex;
  const img = files.images.get('shadow');
  let source = img;
  if (!source) {
    source = document.createElement('canvas');
    source.width = source.height = 32;
    const g = source.getContext('2d');
    const grad = g.createRadialGradient(16, 16, 2, 16, 16, 16);
    grad.addColorStop(0, 'rgba(0,0,0,1)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  }
  const t = new THREE.Texture(source);
  t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  if (img) shadowTex = t;
  return t;
}
const shadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
shadowGeometry.userData.shared = true;
// EntityRenderer.shadowRadius for common shapes: 0.5 for players and most mobs, wider for big ones, small for items.
const SHADOW_RADIUS = { 'minecraft:item': 0.15, 'minecraft:experience_orb': 0.15, 'minecraft:chicken': 0.3, 'minecraft:bat': 0.25,
  'minecraft:silverfish': 0.3, 'minecraft:endermite': 0.3, 'minecraft:rabbit': 0.3, 'minecraft:ghast': 2.5, 'minecraft:happy_ghast': 2.5,
  'minecraft:ender_dragon': 0, 'minecraft:wither': 1.0, 'minecraft:iron_golem': 0.7, 'minecraft:ravager': 1.1, 'minecraft:warden': 0.9,
  'minecraft:sniffer': 1.0, 'minecraft:spider': 1.0, 'minecraft:cave_spider': 0.7, 'minecraft:horse': 0.75, 'minecraft:cow': 0.7,
  'minecraft:pig': 0.7, 'minecraft:sheep': 0.7, 'minecraft:slime': 0.25, 'minecraft:magma_cube': 0.25, 'minecraft:phantom': 0.75, 'minecraft:end_crystal': 0.5 };
const NO_SHADOW = new Set(['minecraft:area_effect_cloud', 'minecraft:marker', 'minecraft:interaction', 'minecraft:block_display',
  'minecraft:item_display', 'minecraft:text_display', 'minecraft:lightning_bolt', 'minecraft:arrow', 'minecraft:spectral_arrow',
  'minecraft:item_frame', 'minecraft:glow_item_frame', 'minecraft:painting', 'minecraft:leash_knot', 'minecraft:fishing_bobber',
  // Projectiles: their renderers keep EntityRenderer's default shadow radius of 0.
  'minecraft:trident', 'minecraft:wither_skull', 'minecraft:shulker_bullet', 'minecraft:llama_spit', 'minecraft:wind_charge',
  'minecraft:breeze_wind_charge', 'minecraft:snowball', 'minecraft:egg', 'minecraft:ender_pearl', 'minecraft:splash_potion',
  'minecraft:lingering_potion', 'minecraft:experience_bottle', 'minecraft:fireball', 'minecraft:small_fireball',
  'minecraft:dragon_fireball', 'minecraft:eye_of_ender', 'minecraft:firework_rocket']);
// The nearest ground up to 6.5 blocks below, for shadows, or null. From the sections' own lists of what faces up (as surfaceAt): asking
// three.js means going through every triangle around, for every mob, several times a second.
function groundBelow(x, y, z) {
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16), lx = x - cx * 16, lz = z - cz * 16, from = y + 0.25;
  let best = -Infinity;
  for (let sy = Math.floor(from / 16); sy >= Math.floor((from - 6.5) / 16) - 1; sy--) {
    const tops = sections.get(sectionKey(cx, sy, cz))?.tops;
    if (!tops) continue;
    for (let i = 0; i < tops.length; i += 5) {
      const top = sy * 16 + tops[i + 4];
      if (top > best && top <= from && lx >= tops[i] && lx <= tops[i + 2] && lz >= tops[i + 1] && lz <= tops[i + 3]) best = top;
    }
  }
  return best >= from - 6.5 ? best : null;
}
function shadowRadiusOf(type, width, baby) {
  let r = SHADOW_RADIUS[type];
  if (r !== undefined && type !== 'minecraft:wither') r *= actorSize(type, width);
  if (r === undefined) r = type === 'minecraft:player' ? 0.5 : Math.min(2.5, Math.max(0.2, (width || 0.6) * 0.8));
  return baby ? r * 0.5 : r;
}
function updateShadow(root, type, width, baby, x, y, z, light) {
  const ud = root.userData;
  if (NO_SHADOW.has(type) || !atlas.ready) return;
  let mesh = ud.shadow;
  if (!mesh) {
    const material = new THREE.MeshBasicMaterial({ map: shadowTexture(), color: 0x000000, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    material.alphaMap = null;
    mesh = new THREE.Mesh(shadowGeometry, material);
    mesh.renderOrder = 1;
    ud.shadow = mesh;
    shadowRoot.add(mesh);
  }
  const now = performance.now();
  if (!ud.groundAt || now - ud.groundAt > 300 || Math.abs((ud.groundFrom || 0) - y) > 0.3) {
    ud.groundAt = now;
    ud.groundFrom = y;
    ud.ground = groundBelow(x, y, z);
  }
  const radius = shadowRadiusOf(type, width, baby);
  if (ud.ground === null || ud.ground === undefined || radius <= 0) { mesh.visible = false; return; }
  const dy = Math.max(0, y - ud.ground);
  // Vanilla: opacity (1 - dy / 6) * 0.5 at full strength, dimmed in the dark.
  const sky = typeof light === 'number' ? Math.max(light >> 4, light & 15) / 15 : 1;
  const alpha = Math.max(0, (1 - dy / 6) * 0.5) * (fullbright ? 1 : 0.35 + 0.65 * sky);
  mesh.visible = alpha > 0.01;
  mesh.material.opacity = alpha;
  const size = radius * 2 * Math.max(0.4, 1 - dy / 12);
  mesh.scale.set(size, 1, size);
  mesh.position.set(x, ud.ground + 0.005, z);
}
function dropShadow(root) {
  const mesh = root.userData.shadow;
  if (!mesh) return;
  shadowRoot.remove(mesh);
  mesh.material.dispose();
  root.userData.shadow = null;
}

// ---------- splash potions and effect clouds ----------
function spawnPotionSplash(x, y, z, color, instant) {
  for (let i = 0; i < 8; i++) spawnParticle('minecraft:item', x, y, z, gauss() * 0.15, Math.random() * 0.2, gauss() * 0.15, { block: 'minecraft:splash_potion' });
  const r = (color >> 16 & 255) / 255, g = (color >> 8 & 255) / 255, b = (color & 255) / 255;
  const type = instant ? 'minecraft:instant_effect' : 'minecraft:effect';
  for (let i = 0; i < 100; i++) {
    const speed = Math.random() * 4;
    const angle = Math.random() * Math.PI * 2;
    const vx = Math.cos(angle) * speed * 0.1, vz = Math.sin(angle) * speed * 0.1, vy = 0.01 + Math.random() * 0.5 * 0.1;
    const shade = 0.75 + Math.random() * 0.25;
    spawnParticle(type, x + vx * 0.1, y + 0.3, z + vz * 0.1, vx, vy, vz, { color: (Math.round(r * shade * 255) << 16) | (Math.round(g * shade * 255) << 8) | Math.round(b * shade * 255) });
  }
}
function cloudParticles(entity, dt) {
  const look = entity.look || {};
  const radius = look.motion && look.motion.radius ? look.motion.radius : Math.max(0.5, (entity.width || 3) / 2);
  const n = Math.min(40, Math.ceil(Math.PI * radius * radius * dt * 3));
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * radius;
    spawnParticle('minecraft:entity_effect', entity.x + Math.cos(a) * d, entity.y, entity.z + Math.sin(a) * d, 0, 0.01, 0, { color: look.mainTint >= 0 ? look.mainTint : 0xffffff });
  }
}

// ---------- particles ----------
// Sprites come from the game's own particle definitions (assets/*/particles/*.json -> textures/particle), packed in the
// atlas. Server broadcasts arrive as "particles" messages and are unpacked the way the client unpacks the vanilla
// packet; block-break bursts and the client-only ambient effects (torches, fire, campfires, lava, portals) are made
// here. Behaviour per type is a small table modelled on the vanilla particle classes, in ticks (20 per second).
const PARTICLE_MAX = 4000;
const particlePool = [];
const sectionEmitters = new Map();
const particleGeometry = new THREE.BufferGeometry();
const pPos = new Float32Array(PARTICLE_MAX * 3), pSize = new Float32Array(PARTICLE_MAX), pRect = new Float32Array(PARTICLE_MAX * 4), pColor = new Float32Array(PARTICLE_MAX * 4);
particleGeometry.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
particleGeometry.setAttribute('psize', new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage));
particleGeometry.setAttribute('rect', new THREE.BufferAttribute(pRect, 4).setUsage(THREE.DynamicDrawUsage));
particleGeometry.setAttribute('pcolor', new THREE.BufferAttribute(pColor, 4).setUsage(THREE.DynamicDrawUsage));
particleGeometry.setDrawRange(0, 0);
particleGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
const particleMaterial = new THREE.ShaderMaterial({
  uniforms: { atlas: uniforms.atlas, atlasSize: uniforms.atlasSize, scale: { value: 400 }, fogColor: uniforms.fogColor, fogNear: uniforms.fogNear, fogFar: uniforms.fogFar },
  vertexShader: `
attribute float psize; attribute vec4 rect; attribute vec4 pcolor;
uniform float scale;
varying vec4 vRect; varying vec4 vColor; varying float vDepth;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = psize * scale / max(0.05, -mv.z);
  vRect = rect; vColor = pcolor; vDepth = -mv.z;
}`,
  fragmentShader: `
precision highp float;
uniform sampler2D atlas; uniform float atlasSize; uniform vec3 fogColor; uniform float fogNear; uniform float fogFar;
varying vec4 vRect; varying vec4 vColor; varying float vDepth;
void main() {
  vec2 px = vRect.xy + gl_PointCoord * vRect.zw;
  vec4 c = texture2D(atlas, px / atlasSize) * vColor;
  if (c.a < 0.1) discard;
  gl_FragColor = vec4(mix(c.rgb, fogColor, smoothstep(fogNear, fogFar, vDepth)), c.a);
}`,
  transparent: true, depthWrite: false
});
const particlePoints = new THREE.Points(particleGeometry, particleMaterial);
particlePoints.frustumCulled = false;
particlePoints.renderOrder = 2;
scene.add(particlePoints);
particlesReady = true;

const rand = (a, b) => a + Math.random() * (b - a);
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
// life in ticks, gravity (blocks/tick^2, negative rises), drag per tick, size in blocks, emissive ignores nothing yet.
const PARTICLE_TYPES = {
  // Sizes are full widths in blocks: twice vanilla's quadSize (SingleQuadParticle draws -quadSize..+quadSize).
  'minecraft:flame': { life: [8, 20], gravity: 0, drag: 0.96, size: [0.2, 0.3], shrink: true, bright: true },
  'minecraft:soul_fire_flame': { life: [8, 20], gravity: 0, drag: 0.96, size: [0.2, 0.3], shrink: true, bright: true },
  'minecraft:copper_fire_flame': { life: [8, 20], gravity: 0, drag: 0.96, size: [0.2, 0.3], shrink: true, bright: true },
  'minecraft:small_flame': { life: [8, 16], gravity: 0, drag: 0.96, size: [0.1, 0.15], shrink: true, bright: true },
  'minecraft:smoke': { life: [8, 16], gravity: -0.004, drag: 0.96, size: [0.15, 0.3], grow: true },
  'minecraft:large_smoke': { life: [10, 20], gravity: -0.004, drag: 0.96, size: [0.4, 0.75], grow: true },
  'minecraft:campfire_cosy_smoke': { life: [200, 280], gravity: -0.0035, drag: 0.98, size: [0.9, 1.4], fade: true },
  'minecraft:campfire_signal_smoke': { life: [280, 400], gravity: -0.0035, drag: 0.98, size: [0.9, 1.4], fade: true },
  'minecraft:lava': { life: [16, 32], gravity: 0.075, drag: 0.999, size: [0.15, 0.4], bright: true },
  'minecraft:portal': { life: [30, 50], gravity: 0, drag: 0.92, size: [0.1, 0.14], bright: true },
  'minecraft:reverse_portal': { life: [30, 50], gravity: 0, drag: 0.92, size: [0.1, 0.14], bright: true },
  'minecraft:end_rod': { life: [40, 70], gravity: 0, drag: 0.91, size: [0.15, 0.2], bright: true },
  'minecraft:crit': { life: [6, 10], gravity: 0.05, drag: 0.7, size: [0.15, 0.3] },
  'minecraft:enchanted_hit': { life: [6, 10], gravity: 0.05, drag: 0.7, size: [0.15, 0.3] },
  'minecraft:damage_indicator': { life: [12, 20], gravity: 0.04, drag: 0.9, size: [0.2, 0.3] },
  'minecraft:explosion': { life: [6, 10], gravity: 0, drag: 1, size: [1.6, 4.0] },
  'minecraft:poof': { life: [10, 20], gravity: -0.002, drag: 0.9, size: [0.2, 0.4] },
  'minecraft:cloud': { life: [10, 20], gravity: -0.002, drag: 0.96, size: [0.4, 0.75] },
  'minecraft:heart': { life: [16, 16], gravity: -0.01, drag: 0.86, size: [0.3, 0.3] },
  'minecraft:angry_villager': { life: [16, 16], gravity: -0.01, drag: 0.86, size: [0.3, 0.3] },
  'minecraft:happy_villager': { life: [16, 24], gravity: 0, drag: 0.9, size: [0.15, 0.3] },
  'minecraft:note': { life: [6, 6], gravity: 0, drag: 0.66, size: [0.3, 0.3] },
  'minecraft:dust': { life: [8, 40], gravity: -0.002, drag: 0.96, size: [0.15, 0.3] },
  'minecraft:entity_effect': { life: [8, 20], gravity: -0.004, drag: 0.96, size: [0.15, 0.3] },
  'minecraft:effect': { life: [8, 20], gravity: -0.004, drag: 0.96, size: [0.15, 0.3] },
  'minecraft:instant_effect': { life: [8, 20], gravity: -0.004, drag: 0.96, size: [0.15, 0.3] },
  'minecraft:witch': { life: [8, 20], gravity: -0.004, drag: 0.96, size: [0.15, 0.3] },
  'minecraft:sweep_attack': { life: [4, 4], gravity: 0, drag: 1, size: [2.0, 2.0] },
  'minecraft:splash': { life: [8, 16], gravity: 0.04, drag: 0.98, size: [0.15, 0.3] },
  'minecraft:bubble': { life: [8, 30], gravity: -0.002, drag: 0.85, size: [0.1, 0.2] },
  // WaterDropParticle (rain splashes), FireworkParticles.SparkParticle, DragonBreathParticle.
  'minecraft:rain': { life: [8, 40], gravity: 0.06, drag: 0.98, size: [0.1, 0.2], ground: true },
  'minecraft:firework': { life: [20, 40], gravity: 0.004, drag: 0.91, size: [0.1, 0.2], bright: true, shrink: true },
  'minecraft:dragon_breath': { life: [10, 20], gravity: 0, drag: 0.96, size: [0.15, 0.3], bright: true, fade: true },
  // TerrainParticle and BreakingItemParticle: quadSize halved, a quarter of the sprite.
  'minecraft:block': { life: [4, 20], gravity: 0.04, drag: 0.98, size: [0.1, 0.2], block: true },
  'liveview:block_break': { life: [4, 20], gravity: 0.04, drag: 0.98, size: [0.1, 0.2], block: true },
  'minecraft:item': { life: [4, 20], gravity: 0.04, drag: 0.98, size: [0.1, 0.2], block: true, item: true }
};
const DEFAULT_PARTICLE = { life: [10, 25], gravity: 0, drag: 0.96, size: [0.15, 0.3] };

function blockSprite(block) {
  if (!block || !atlas.ready) return null;
  const colon = block.indexOf(':');
  const ns = colon >= 0 ? block.slice(0, colon) : 'minecraft';
  const path = colon >= 0 ? block.slice(colon + 1) : block;
  for (const suffix of ['', '_side', '_top', '_front', '_still', '_0']) {
    const rect = atlasRect(ns + ':block/' + path + suffix);
    if (rect) return rect;
  }
  return null;
}

function spawnParticle(type, x, y, z, vx, vy, vz, extra) {
  if (particlePool.length >= PARTICLE_MAX || !atlas.ready) return;
  const def = PARTICLE_TYPES[type] || DEFAULT_PARTICLE;
  let frames = null, rect = null;
  if (def.block) {
    const sprite = def.item ? itemIcon((extra && extra.block) || '') : blockSprite(extra && extra.block);
    if (!sprite) return;
    const cell = Math.min(sprite.w, 16) / 4;
    rect = [sprite.u + Math.floor(Math.random() * 3) * cell, sprite.v + Math.floor(Math.random() * 3) * cell, cell, cell];
  } else {
    const names = atlas.meta.particles && atlas.meta.particles[type];
    if (!names || !names.length) return;
    frames = names.map((n) => atlasRect(n)).filter(Boolean);
    if (!frames.length) return;
  }
  let r = 1, g = 1, b = 1;
  if (extra && typeof extra.color === 'number' && extra.color >= 0) { r = (extra.color >> 16 & 255) / 255; g = (extra.color >> 8 & 255) / 255; b = (extra.color & 255) / 255; }
  if (def.block && !def.item) { r = g = b = 0.6; }
  if (type === 'minecraft:smoke' || type === 'minecraft:large_smoke') { const grey = rand(0.25, 0.35); r = g = b = grey; }
  // HugeExplosionParticle and ExplodeParticle (poof): a random grey per puff.
  if (type === 'minecraft:explosion') { const grey = rand(0.4, 1); r = g = b = grey; }
  if (type === 'minecraft:poof') { const grey = rand(0.7, 1); r = g = b = grey; }
  particlePool.push({ type, def, frames, rect, x, y, z, vx, vy, vz, age: 0, life: rand(def.life[0], def.life[1]), size: rand(def.size[0], def.size[1]), r, g, b,
    floor: extra && Number.isFinite(extra.floor) ? extra.floor : undefined });
}

// The client's unpacking of ClientboundLevelParticlesPacket: count 0 is one particle with velocity d * speed,
// otherwise count particles offset by gaussian * d with gaussian * speed velocity.
function spawnServerParticles(list) {
  if (!Array.isArray(list)) return;
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 11) continue;
    const [type, x, y, z, count, dx, dy, dz, speed, block, color] = row;
    const extra = { block, color };
    if (type === 'liveview:block_break') {
      // Vanilla's destroy effect: a 4x4x4 grid of block pieces flying out from the block's center.
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) {
        const ox = (i + 0.5) / 4, oy = (j + 0.5) / 4, oz = (k + 0.5) / 4;
        spawnParticle(type, x - 0.5 + ox, y - 0.5 + oy, z - 0.5 + oz, (ox - 0.5) * 0.2, (oy - 0.5) * 0.2 + 0.05, (oz - 0.5) * 0.2, extra);
      }
      continue;
    }
    if (type === 'liveview:potion_splash' || type === 'liveview:instant_splash') {
      spawnPotionSplash(x, y, z, typeof color === 'number' && color >= 0 ? color : 0x385dc6, type === 'liveview:instant_splash');
      continue;
    }
    if (type === 'minecraft:explosion_emitter') {
      for (let i = 0; i < 6; i++) spawnParticle('minecraft:explosion', x + gauss() * 2, y + gauss() * 2, z + gauss() * 2, 0, 0, 0, extra);
      continue;
    }
    if (type === 'liveview:explosion') {
      // ClientboundExplodePacket: the big emitter for power >= 2 that breaks blocks, else one explosion sprite, plus the
      // block particles (poof and smoke) thrown out across the blast radius.
      const power = speed || 4;
      if (power >= 2 && count) for (let i = 0; i < 6; i++) spawnParticle('minecraft:explosion', x + gauss() * 2, y + gauss() * 2, z + gauss() * 2, 0, 0, 0);
      else spawnParticle('minecraft:explosion', x, y, z, 0, 0, 0);
      for (let i = 0; i < Math.min(48, 6 * power); i++) {
        const ox = gauss() * power * 0.5, oy = gauss() * power * 0.5, oz = gauss() * power * 0.5;
        const len = Math.hypot(ox, oy, oz) || 1, v = rand(0.05, 0.2);
        spawnParticle(Math.random() < 0.5 ? 'minecraft:poof' : 'minecraft:smoke', x + ox, y + oy, z + oz, ox / len * v, oy / len * v, oz / len * v);
      }
      continue;
    }
    if (type === 'liveview:poof') {
      // LivingEntity.makePoofParticles: 20 poofs inside the hitbox (dx is the width, dy the height).
      for (let i = 0; i < 20; i++) {
        spawnParticle('minecraft:poof', x + (Math.random() * 2 - 1) * dx, y + Math.random() * dy, z + (Math.random() * 2 - 1) * dx, gauss() * 0.02, gauss() * 0.02, gauss() * 0.02);
      }
      continue;
    }
    if (type === 'liveview:item_break') {
      // Snowball and egg handleEntityEvent(3): eight item pieces.
      for (let i = 0; i < 8; i++) spawnParticle('minecraft:item', x, y, z, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08, extra);
      continue;
    }
    if (!count) { spawnParticle(type, x, y, z, dx * speed, dy * speed, dz * speed, extra); continue; }
    for (let i = 0; i < Math.min(count, 48); i++) {
      spawnParticle(type, x + gauss() * dx, y + gauss() * dy, z + gauss() * dz, gauss() * speed, gauss() * speed, gauss() * speed, extra);
    }
  }
}

// Client-only effects, at roughly the rate vanilla's animateTick produces them near the player.
const EMITTERS = {
  1: (x, y, z) => { if (Math.random() < 0.15) { spawnParticle('minecraft:smoke', x + 0.5, y + 0.7, z + 0.5, 0, 0, 0); spawnParticle('minecraft:flame', x + 0.5, y + 0.7, z + 0.5, 0, 0, 0); } },
  2: (x, y, z) => { if (Math.random() < 0.15) { spawnParticle('minecraft:smoke', x + 0.5, y + 0.7, z + 0.5, 0, 0, 0); spawnParticle('minecraft:soul_fire_flame', x + 0.5, y + 0.7, z + 0.5, 0, 0, 0); } },
  3: (x, y, z) => { if (Math.random() < 0.08) spawnParticle('minecraft:large_smoke', x + Math.random(), y + Math.random() * 0.5 + 0.5, z + Math.random(), 0, 0, 0); },
  4: (x, y, z) => { if (Math.random() < 0.08) spawnParticle('minecraft:large_smoke', x + Math.random(), y + Math.random() * 0.5 + 0.5, z + Math.random(), 0, 0, 0); },
  5: (x, y, z) => { if (Math.random() < 0.03) spawnParticle('minecraft:campfire_cosy_smoke', x + 0.5 + rand(-0.3, 0.3), y + 0.5, z + 0.5 + rand(-0.3, 0.3), 0, 0.07, 0); },
  6: (x, y, z) => { if (Math.random() < 0.003) spawnParticle('minecraft:lava', x + Math.random(), y + 1, z + Math.random(), rand(-0.05, 0.05), rand(0.15, 0.3), rand(-0.05, 0.05)); },
  7: (x, y, z) => { if (Math.random() < 0.25) spawnParticle('minecraft:portal', x + Math.random(), y + Math.random(), z + Math.random(), rand(-0.5, 0.5) * 0.5, rand(-0.5, 0.5) * 0.5, rand(-0.5, 0.5) * 0.5); },
  8: (x, y, z) => { if (Math.random() < 0.04) spawnParticle('minecraft:end_rod', x + 0.5 + rand(-0.2, 0.2), y + 0.5 + rand(-0.2, 0.2), z + 0.5 + rand(-0.2, 0.2), gauss() * 0.005, gauss() * 0.005, gauss() * 0.005); },
  9: (x, y, z) => { if (Math.random() < 0.1) spawnParticle('minecraft:small_flame', x + 0.5, y + 0.55, z + 0.5, 0, 0, 0); },
  10: (x, y, z) => { if (Math.random() < 0.05) spawnParticle('minecraft:smoke', x + 0.5, y + 1.05, z + 0.5, 0, 0, 0); }
};

function readEmitters(key, cx, sy, cz, data, offset) {
  if (data.byteLength < offset + 4) { sectionEmitters.delete(key); return; }
  const n = data.getUint32(offset);
  if (!n) { sectionEmitters.delete(key); return; }
  const list = [];
  for (let i = 0; i < n && offset + 4 + i * 4 + 4 <= data.byteLength; i++) {
    const at = offset + 4 + i * 4;
    list.push([cx * 16 + data.getUint8(at), sy * 16 + data.getUint8(at + 1), cz * 16 + data.getUint8(at + 2), data.getUint8(at + 3)]);
  }
  sectionEmitters.set(key, list);
}

let particleTicks = 0;
function updateParticles(dt) {
  if (!atlas.ready) { particleGeometry.setDrawRange(0, 0); return; }
  particleTicks += dt * 20;
  const p = camera.position;
  while (particleTicks >= 1) {
    particleTicks -= 1;
    for (const list of sectionEmitters.values()) {
      for (const [x, y, z, kind] of list) {
        const dx = x - p.x, dy = y - p.y, dz = z - p.z;
        if (dx * dx + dy * dy + dz * dz > 32 * 32) continue;
        const emit = EMITTERS[kind];
        if (emit) emit(x, y, z);
      }
    }
    for (let i = particlePool.length - 1; i >= 0; i--) {
      const q = particlePool[i];
      q.age++;
      if (q.age >= q.life) { particlePool[i] = particlePool[particlePool.length - 1]; particlePool.pop(); continue; }
      q.vy -= q.def.gravity;
      q.x += q.vx; q.y += q.vy; q.z += q.vz;
      if (q.def.ground && q.floor !== undefined && q.y < q.floor) { q.y = q.floor; q.vy = 0; q.vx *= 0.7; q.vz *= 0.7; }
      q.vx *= q.def.drag; q.vy *= q.def.drag; q.vz *= q.def.drag;
    }
  }
  const n = Math.min(particlePool.length, PARTICLE_MAX);
  // Particles take the world's light: the sky's at this time of day in the overworld, dim block light elsewhere
  // (glowing ones such as flames and portals stay full bright, as their getLightColor does in vanilla).
  const dim = lightTint(cameraDim === 'minecraft:overworld' ? 0xF0 : 0x09);
  for (let i = 0; i < n; i++) {
    const q = particlePool[i];
    const t = q.age / q.life;
    pPos[i * 3] = q.x; pPos[i * 3 + 1] = q.y; pPos[i * 3 + 2] = q.z;
    let size = q.size;
    if (q.def.shrink) size *= 1 - t * t * 0.5;
    if (q.def.grow) size *= 1 + t;
    pSize[i] = size;
    let rect = q.rect;
    if (!rect) {
      // setSpriteFromAge: frame = age * (frames - 1) / lifetime.
      const f = q.frames[Math.min(q.frames.length - 1, Math.floor(t * q.frames.length))];
      rect = [f.u, f.v, f.w, f.h];
    }
    pRect.set(rect, i * 4);
    const lit = q.def.bright ? 1 : 0;
    pColor[i * 4] = q.r * (lit || dim[0]); pColor[i * 4 + 1] = q.g * (lit || dim[1]); pColor[i * 4 + 2] = q.b * (lit || dim[2]);
    pColor[i * 4 + 3] = q.def.fade ? Math.min(1, (1 - t) * 1.5) : 1;
  }
  for (const name of ['position', 'psize', 'rect', 'pcolor']) particleGeometry.attributes[name].needsUpdate = true;
  particleGeometry.setDrawRange(0, n);
  const h = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
  particleMaterial.uniforms.scale.value = h / (2 * Math.tan(camera.fov * Math.PI / 360));
}

// ---------- sky: time of day, sun, moon, stars, clouds, rain, lightning ----------
// The server sends the overworld clock and its rain and thunder levels with the status (every 2 s); between polls
// the clock runs on at 20 ticks a second, and stops if two polls show the same time (advance_time is off).
const skyClock = { time: -1, at: 0, rate: 20, last: -1 };
const weather = { rain: 0, thunder: 0, rainTarget: 0, thunderTarget: 0, flash: 0 };
function syncSkyClock(status) {
  const t = Number(status && status.time);
  if (Number.isFinite(Number(status && status.rain))) weather.rainTarget = Math.max(0, Math.min(1, Number(status.rain)));
  if (Number.isFinite(Number(status && status.thunder))) weather.thunderTarget = Math.max(0, Math.min(1, Number(status.thunder)));
  if (!Number.isFinite(t) || t < 0) { skyClock.time = -1; return; }
  skyClock.rate = REWIND || (skyClock.last >= 0 && t === skyClock.last) ? 0 : 20;
  skyClock.last = t;
  skyClock.time = t;
  skyClock.at = performance.now();
}
function skyTime() {
  if (skyClock.time < 0) return -1;
  return skyClock.time + (performance.now() - skyClock.at) / 1000 * skyClock.rate;
}
// DimensionType.timeOfDay: 0 at noon, 0.5 at midnight, eased so days are a little longer than nights.
function celestialAngle(t) {
  const d = ((t / 24000 - 0.25) % 1 + 1) % 1;
  return (d * 2 + (0.5 - Math.cos(d * Math.PI) / 2)) / 3;
}
// ClientLevel.getSkyDarken(partial): the sky light factor the lightmap uses, 0.2 at night to 1 at noon.
function skyLevel(angle, rain, thunder) {
  let g = 1 - Math.max(0, Math.min(1, 1 - (Math.cos(angle * 2 * Math.PI) * 2 + 0.2)));
  g *= 1 - rain * 5 / 16;
  g *= 1 - thunder * 5 / 16;
  return g * 0.8 + 0.2;
}
// ClientLevel.getSkyColor / getCloudColor: brightness from the sun's height, then rain and thunder wash the colour grey.
function weatherWash(c, rain, thunder, rainMix, thunderMix) {
  const lum = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
  if (rain > 0) { const f = 1 - rain * rainMix, g = lum * 0.6; c.setRGB(c.r * f + g * (1 - f), c.g * f + g * (1 - f), c.b * f + g * (1 - f)); }
  if (thunder > 0) { const f = 1 - thunder * thunderMix, g = lum * 0.2; c.setRGB(c.r * f + g * (1 - f), c.g * f + g * (1 - f), c.b * f + g * (1 - f)); }
  return c;
}

const skyRoot = new THREE.Group();
scene.add(skyRoot);
const SKY_DISTANCE = 300;
function skyMaterial(map) {
  return new THREE.MeshBasicMaterial({ map, color: 0xffffff, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide });
}
function imageTexture(name) {
  const img = files.images.get(name);
  if (!img) return null;
  const t = pixelTexture(new THREE.Texture(img));
  t.flipY = true;
  t.needsUpdate = true;
  return t;
}
const sky = { sun: null, moon: null, moonPhase: -1, moonTextures: [], stars: null, clouds: null, rain: null, ready: false };
const skyPlane = new THREE.PlaneGeometry(1, 1);
skyPlane.userData.shared = true;

// Vanilla's 1500 stars: random directions, a small quad each, fading in at dusk (getStarBrightness).
function buildStars() {
  const pos = [];
  let seed = 10842;
  const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  while (pos.length < 1500 * 3) {
    const x = next() * 2 - 1, y = next() * 2 - 1, z = next() * 2 - 1;
    const len = Math.hypot(x, y, z);
    if (len < 0.01 || len >= 1) continue;
    pos.push(x / len * SKY_DISTANCE, y / len * SKY_DISTANCE, z / len * SKY_DISTANCE);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const points = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, depthTest: false, depthWrite: false,
    fog: false, blending: THREE.AdditiveBlending }));
  points.frustumCulled = false;
  points.renderOrder = -101;
  return points;
}

// Clouds: environment/clouds.png, one texel per 12 x 12 blocks, at y 192.33, drifting 0.03 blocks a tick toward -X
// (CloudRenderer), fading out toward the edge of the view.
const cloudVertex = `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const cloudFragment = `
precision highp float;
uniform sampler2D map; uniform float drift; uniform vec3 color; uniform vec3 eye; uniform float range; uniform float opacity;
varying vec3 vWorld;
void main() {
  vec2 cell = floor(vec2(vWorld.x + drift, vWorld.z) / 12.0);
  vec4 t = texture2D(map, (mod(cell, 256.0) + 0.5) / 256.0);
  if (t.a < 0.5) discard;
  float d = length(vWorld.xz - eye.xz);
  float a = opacity * (1.0 - smoothstep(range * 0.55, range, d));
  if (a < 0.01) discard;
  gl_FragColor = vec4(color, a);
}`;
function buildClouds() {
  const img = files.images.get('clouds');
  if (!img) return null;
  const t = pixelTexture(new THREE.Texture(img));
  const material = new THREE.ShaderMaterial({
    uniforms: { map: { value: t }, drift: { value: 0 }, color: { value: new THREE.Color(1, 1, 1) }, eye: { value: new THREE.Vector3() }, range: { value: 192 }, opacity: { value: 0.8 } },
    vertexShader: cloudVertex, fragmentShader: cloudFragment, transparent: true, depthWrite: false, side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

// Rain: WeatherEffectRenderer's columns, one camera-facing quad per block column within 10 blocks, from the column's
// surface (or 10 below the camera) to 10 above it, scrolling environment/rain.png down.
const RAIN_RADIUS = 10;
const RAIN_MAX = (2 * RAIN_RADIUS + 1) * (2 * RAIN_RADIUS + 1);
function buildRain() {
  const img = files.images.get('rain');
  if (!img) return null;
  const t = pixelTexture(new THREE.Texture(img));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_MAX * 12), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(RAIN_MAX * 8), 2).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(RAIN_MAX * 4), 1).setUsage(THREE.DynamicDrawUsage));
  g.setIndex(new THREE.BufferAttribute(quadIndices(RAIN_MAX).slice(), 1));
  g.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    uniforms: { map: { value: t }, color: { value: new THREE.Color(1, 1, 1) } },
    vertexShader: `attribute float alpha; varying vec2 vUv; varying float vAlpha;
void main() { vUv = uv; vAlpha = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `precision highp float; uniform sampler2D map; uniform vec3 color; varying vec2 vUv; varying float vAlpha;
void main() { vec4 c = texture2D(map, vUv); float a = c.a * vAlpha; if (a < 0.01) discard; gl_FragColor = vec4(c.rgb * color, a); }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}

function ensureSky() {
  if (sky.ready || !files.ready) return;
  const sunTex = imageTexture('sun');
  if (sunTex) { sky.sun = new THREE.Mesh(skyPlane, skyMaterial(sunTex)); sky.sun.renderOrder = -100; skyRoot.add(sky.sun); }
  for (let i = 0; i < 8; i++) sky.moonTextures.push(imageTexture('moon_' + i));
  if (sky.moonTextures.some(Boolean)) { sky.moon = new THREE.Mesh(skyPlane, skyMaterial(null)); sky.moon.renderOrder = -100; skyRoot.add(sky.moon); }
  sky.stars = buildStars();
  skyRoot.add(sky.stars);
  sky.clouds = buildClouds();
  if (sky.clouds) scene.add(sky.clouds);
  sky.rain = buildRain();
  if (sky.rain) scene.add(sky.rain);
  sky.ready = true;
}

const sunDir = new THREE.Vector3();
function updateSky(dt) {
  ensureSky();
  // The server's rain and thunder levels already ramp (0.01 a tick); this only smooths between the 2 s status polls.
  const step = dt * 0.5;
  weather.rain += Math.max(-step, Math.min(step, weather.rainTarget - weather.rain));
  weather.thunder += Math.max(-step, Math.min(step, weather.thunderTarget - weather.thunder));
  weather.flash = Math.max(0, weather.flash - dt * 6);
  const overworld = cameraDim === 'minecraft:overworld';
  const t = skyTime();
  const angle = t >= 0 ? celestialAngle(t) : 0;
  const rain = settings.weather ? weather.rain : 0, thunder = settings.weather ? weather.thunder : 0;
  sky.state = { known: t >= 0, angle, rain, thunder, level: t >= 0 ? skyLevel(angle, weather.rain, weather.thunder) : null };
  applyLighting();
  const eye = camera.position;
  const showSky = overworld && settings.sky && sky.ready;
  skyRoot.visible = showSky;
  if (showSky) {
    skyRoot.position.copy(eye);
    const theta = angle * 2 * Math.PI;
    // Sky rendering rotates Y by -90 and then X by the angle, so the sun rises in the east and sets in the west.
    sunDir.set(-Math.sin(theta), Math.cos(theta), 0);
    const clear = 1 - rain;
    if (sky.sun) {
      sky.sun.position.copy(sunDir).multiplyScalar(SKY_DISTANCE);
      sky.sun.scale.setScalar(SKY_DISTANCE * 0.3);
      sky.sun.lookAt(eye);
      sky.sun.material.color.setScalar(clear);
      sky.sun.visible = clear > 0.01;
    }
    if (sky.moon) {
      const phase = t >= 0 ? Math.floor(t / 24000) % 8 : 0;
      if (phase !== sky.moonPhase) {
        sky.moonPhase = phase;
        sky.moon.material.map = sky.moonTextures[phase] || sky.moonTextures.find(Boolean);
        sky.moon.material.needsUpdate = true;
      }
      sky.moon.position.copy(sunDir).multiplyScalar(-SKY_DISTANCE);
      sky.moon.scale.setScalar(SKY_DISTANCE * 0.2);
      sky.moon.lookAt(eye);
      sky.moon.material.color.setScalar(clear);
      sky.moon.visible = clear > 0.01;
    }
    if (sky.stars) {
      sky.stars.rotation.set(theta, -Math.PI / 2, 0, 'YXZ');
      const f = Math.max(0, Math.min(1, 1 - (Math.cos(theta) * 2 + 0.25)));
      const stars = f * f * 0.5 * clear;
      sky.stars.material.color.setScalar(stars);
      sky.stars.visible = stars > 0.01;
    }
  }
  if (sky.clouds) {
    sky.clouds.visible = overworld && settings.clouds;
    if (sky.clouds.visible) {
      const range = Math.max(160, (view.cameraChunkRadius || 8) * 16 * 1.5);
      const u = sky.clouds.material.uniforms;
      sky.clouds.position.set(eye.x, DEMO ? DEMO.cloudsAt() : 192.33, eye.z);
      sky.clouds.scale.set(range * 2, 1, range * 2);
      u.range.value = range;
      u.eye.value.copy(eye);
      u.drift.value = t >= 0 ? (t * 0.03) % 3072 : (performance.now() / 50 * 0.03) % 3072;
      const b = Math.max(0, Math.min(1, Math.cos(angle * 2 * Math.PI) * 2 + 0.5)) * 0.9 + 0.1;
      weatherWash(u.color.value.setRGB(b, b, b * 0.85 + 0.15 * b), rain, thunder, 0.95, 0.95);
      if (fullbright) u.color.value.setRGB(1, 1, 1);
    }
  }
  updateRain(dt, eye, overworld && rain > 0.01);
}

let rainTicks = 0;
function updateRain(dt, eye, raining) {
  const mesh = sky.rain;
  if (!mesh) return;
  mesh.visible = raining;
  if (!raining) { mesh.geometry.setDrawRange(0, 0); return; }
  const rain = settings.weather ? weather.rain : 0;
  const pos = mesh.geometry.attributes.position.array, uv = mesh.geometry.attributes.uv.array, alpha = mesh.geometry.attributes.alpha.array;
  const t = skyTime() >= 0 ? skyTime() : performance.now() / 50;
  const ex = Math.floor(eye.x), ez = Math.floor(eye.z), top = eye.y + RAIN_RADIUS, bottom = eye.y - RAIN_RADIUS;
  let n = 0;
  for (let dz = -RAIN_RADIUS; dz <= RAIN_RADIUS; dz++) {
    for (let dx = -RAIN_RADIUS; dx <= RAIN_RADIUS; dx++) {
      const d2 = dx * dx + dz * dz;
      if (d2 > RAIN_RADIUS * RAIN_RADIUS) continue;
      const x = ex + dx, z = ez + dz;
      const surface = surfaceAt(x + 0.5, z + 0.5);
      const y0 = Math.max(surface, bottom), y1 = top;
      if (y0 >= y1) continue;
      // The quad faces the camera across this column (half a block either side of its centre line).
      const cx = x + 0.5 - eye.x, cz = z + 0.5 - eye.z, len = Math.hypot(cx, cz) || 1;
      const ax = -cz / len * 0.5, az = cx / len * 0.5;
      const h = (Math.imul(x, Math.imul(x, 3121)) + Math.imul(x, 45238971) + Math.imul(z, Math.imul(z, 418711)) + Math.imul(z, 13761)) & 31;
      const speed = 3 + ((Math.imul(h + 7, 2654435761) >>> 0) % 1000) / 1000;
      // Only the fraction counts, since the texture repeats. The whole number grows with the world's age, and on an old world
      // it's too big for the GPU's 32-bit floats to hold the fraction too: each streak smeared into one solid blue line.
      const off = -(((t + h) / 32 * speed) % 1);
      const a = ((1 - d2 / (RAIN_RADIUS * RAIN_RADIUS)) * 0.5 + 0.5) * rain;
      const p = n * 12, q = n * 8, r = n * 4;
      const px = x + 0.5, pz = z + 0.5;
      pos.set([px - ax, y1, pz - az, px + ax, y1, pz + az, px + ax, y0, pz + az, px - ax, y0, pz - az], p);
      uv.set([0, y0 * 0.25 + off, 1, y0 * 0.25 + off, 1, y1 * 0.25 + off, 0, y1 * 0.25 + off], q);
      alpha[r] = alpha[r + 1] = alpha[r + 2] = alpha[r + 3] = a;
      n++;
    }
  }
  for (const name of ['position', 'uv', 'alpha']) mesh.geometry.attributes[name].needsUpdate = true;
  mesh.geometry.setDrawRange(0, n * 6);
  const lit = lightTint(0xF0);
  mesh.material.uniforms.color.value.setRGB(lit[0], lit[1], lit[2]);
  // Splashes where the rain lands (vanilla: 100 * rain^2 tries a tick within 10 blocks; fewer here).
  rainTicks += dt * 20;
  while (rainTicks >= 1) {
    rainTicks -= 1;
    const tries = Math.round(30 * rain * rain);
    for (let i = 0; i < tries; i++) {
      const x = ex + Math.floor(rand(-RAIN_RADIUS, RAIN_RADIUS + 1)), z = ez + Math.floor(rand(-RAIN_RADIUS, RAIN_RADIUS + 1));
      const surface = surfaceAt(x + 0.5, z + 0.5);
      if (!Number.isFinite(surface) || surface < bottom || surface > top) continue;
      const fx = x + Math.random(), fz = z + Math.random();
      spawnParticle('minecraft:rain', fx, surface + 0.1, fz, 0, 0.05, 0, { floor: surface + 0.02 });
    }
  }
}

// LightningBoltRenderer, simplified: a jagged column of crossed quads from 128 blocks up, re-jittered every couple of
// ticks, lighting up the sky while it lasts.
function buildLightning(entity) {
  const root = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.45, 0.45, 0.5), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending,
    depthWrite: false, fog: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.frustumCulled = false;
  root.add(mesh);
  root.userData = { kind: 'entity', id: entity.id, type: entity.type, baby: false, hasTexture: true, hasModel: true, still: true, bolt: mesh, boltAt: 0 };
  return root;
}
function jitterLightning(root) {
  const pos = [];
  let x = 0, z = 0;
  const pts = [];
  for (let i = 0; i <= 8; i++) { pts.push([x, i * 16, z]); x += rand(-5, 5); z += rand(-5, 5); }
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay, az] = pts[i], [bx, by, bz] = pts[i + 1];
    for (const w of [0.15, 0.35]) {
      pos.push(ax - w, ay, az, ax + w, ay, az, bx + w, by, bz, ax - w, ay, az, bx + w, by, bz, bx - w, by, bz);
      pos.push(ax, ay, az - w, ax, ay, az + w, bx, by, bz + w, ax, ay, az - w, bx, by, bz + w, bx, by, bz - w);
    }
  }
  const mesh = root.userData.bolt;
  mesh.geometry.dispose();
  mesh.geometry = new THREE.BufferGeometry();
  mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
}

// ---------- chests: block entities the server lists per section (ChestRenderer) ----------
// Each entry is a chest's position, kind (variant, single/left/right, facing) and the light in its cell. The model is
// the game's chest layer, block-local and y-up, turned by the facing (Direction.toYRot) about the block's centre; the
// lid and latch swing open (xRot -openness * 90 degrees, eased as 1 - (1 - t)^3) while you look inside.
const blockEntityRoot = new THREE.Group();
scene.add(blockEntityRoot);
// (a storage room has hundreds of chests, which stay where they are: only one that's new or whose lid moves is looked at again)
blockEntityRoot.updateMatrixWorld = () => {
  for (const chest of blockEntityRoot.children) if (chest.userData.moved) { chest.userData.moved = false; chest.updateMatrixWorld(true); }
};
const sectionChests = new Map();
const CHEST_TEXTURES = ['normal', 'trapped', 'ender', 'copper', 'copper_exposed', 'copper_weathered', 'copper_oxidized'];
const CHEST_LAYERS = ['minecraft:chest#main', 'minecraft:double_chest_left#main', 'minecraft:double_chest_right#main'];
const CHEST_YROT = [180, 0, 90, 270];
function dropChests(key) {
  const list = sectionChests.get(key);
  if (!list) return;
  for (const c of list) if (c.root) { blockEntityRoot.remove(c.root); disposeActor(c.root); }
  sectionChests.delete(key);
}
function readSpecials(key, cx, sy, cz, data, offset) {
  dropChests(key);
  if (data.byteLength < offset + 4) return;
  const n = data.getUint32(offset);
  const list = [];
  for (let i = 0; i < n && offset + 4 + i * 5 + 5 <= data.byteLength; i++) {
    const at = offset + 4 + i * 5;
    const kind = data.getUint8(at + 3) - 1;
    if (kind < 0 || kind >= CHEST_TEXTURES.length * 12) continue;
    list.push({ x: cx * 16 + data.getUint8(at), y: sy * 16 + data.getUint8(at + 1), z: cz * 16 + data.getUint8(at + 2),
      variant: Math.floor(kind / 12), type: Math.floor((kind % 12) / 4), facing: kind % 4, light: data.getUint8(at + 4), root: null, open: 0 });
  }
  if (list.length) sectionChests.set(key, list);
}
function buildChest(c) {
  const tex = atlasTexture('minecraft:entity/chest/' + CHEST_TEXTURES[c.variant] + ['', '_left', '_right'][c.type]);
  const built = tex ? modelActor(CHEST_LAYERS[c.type], tex.texture, 1, unflipped(1)) : null;
  if (!built) return false;
  built.turn.children[0].position.set(-0.5, 0, -0.5);
  built.turn.rotation.y = -CHEST_YROT[c.facing] * DEG;
  const root = new THREE.Group();
  root.add(built.turn);
  root.position.set(c.x + 0.5, c.y, c.z + 0.5);
  root.userData = { kind: 'chest', materials: [built.material], moved: true };
  c.root = root;
  c.parts = built.parts;
  blockEntityRoot.add(root);
  farAt = '';
  return true;
}
// The other half of a double chest, as { x, z }: to the right of the way it faces for the left half, to the left for the right one
// (ChestBlock.getConnectedDirection). Not just any half next to it: two double chests side by side are two.
const CHEST_OTHER = [[1, 0], [-1, 0], [0, -1], [0, 1]]; // of a left half facing north, south, west, east
function otherHalf(c) {
  if (!c.type) return null;
  const [dx, dz] = CHEST_OTHER[c.facing], way = c.type === 1 ? 1 : -1;
  return { x: c.x + dx * way, z: c.z + dz * way };
}
function chestAt(x, y, z) {
  return (sectionChests.get(sectionKey(Math.floor(x / 16), Math.floor(y / 16), Math.floor(z / 16))) || []).find((c) => c.x === x && c.y === y && c.z === z) || null;
}
function updateChests(dt) {
  if (!atlas.ready || !models.data) return;
  const looking = screen && screen.at; // (an ender chest too, while its players or one of theirs is up)
  // (in a rewind, the ones someone in it had open at the time too)
  const open = [...(looking ? [looking] : []), ...(REWIND ? DEMO.openChests() : [])];
  let builds = 0;
  for (const list of sectionChests.values()) {
    for (const c of list) {
      if (!c.root) {
        if (builds++ > 24 || !buildChest(c)) continue;
      }
      const lit = lightTint(c.light);
      if (c.lit !== lit) { c.lit = lit; lightActor(c.root, c.light); }
      // Open while its screen is up here; a double chest's other half opens with it.
      const other = open.length && c.type ? otherHalf(c) : null;
      const target = open.some((at) => at[1] === c.y && (at[0] === c.x && at[2] === c.z || (other && at[0] === other.x && at[2] === other.z))) ? 1 : 0;
      if (c.open === target && !c.dirty) continue;
      c.open = target > c.open ? Math.min(1, c.open + dt * 2) : Math.max(0, c.open - dt * 2);
      const angle = -(1 - Math.pow(1 - c.open, 3)) * Math.PI / 2;
      for (const name of ['lid', 'lock']) if (c.parts[name]) c.parts[name].node.rotation.x = angle;
      c.root.userData.moved = true;
    }
  }
}

// ---------- camera ----------
// Per-viewer camera settings, kept in this browser only.
// scroll: how much a notch of the wheel changes the fly speed, in percent. distance: the render distance in chunks; the server
// decides how far it sends (liveview_camera_chunks in the mod's config, 8 unless it's changed), so FAR is "all of it".
const FAR = 32;
const SETTINGS_DEFAULT = { speed: 12, sprint: 3.5, scroll: 5, sensitivity: 1, fov: 70, distance: FAR, invertY: false, sky: true, clouds: true, weather: true };
const SETTINGS_RANGE = { speed: [1, 100], sprint: [1, 10], scroll: [0, 25], sensitivity: [0.1, 3], fov: [30, 110], distance: [2, FAR] };
const settings = { ...SETTINGS_DEFAULT };
try {
  const saved = JSON.parse(localStorage.getItem('liveview-settings') || '{}');
  for (const [name, value] of Object.entries(saved || {})) {
    if (!(name in SETTINGS_DEFAULT) || typeof value !== typeof SETTINGS_DEFAULT[name]) continue;
    const r = SETTINGS_RANGE[name];
    settings[name] = r ? Math.min(r[1], Math.max(r[0], Number.isFinite(value) ? value : SETTINGS_DEFAULT[name])) : value;
  }
} catch (error) { /* per-viewer convenience */ }
function saveSettings() {
  try { localStorage.setItem('liveview-settings', JSON.stringify(settings)); } catch (error) { /* per-viewer convenience */ }
}
// The speed slider is logarithmic (1 to 100 blocks a second), so slow and fast flight both get room.
const speedFromSlider = (v) => Math.round(Math.pow(100, v / 100) * 10) / 10;
const sliderFromSpeed = (speed) => Math.round(Math.log(speed) / Math.log(100) * 100);
const settingsEl = $('settings');
// How far the world is drawn, in chunks. Only the Liveview tab has the setting: a demo or a rewind draws all it has.
const sentChunks = () => view.cameraChunkRadius || 8;
const drawnChunks = () => (DEMO ? sentChunks() : Math.min(settings.distance, sentChunks()));
function paintSettings() {
  $('set-scroll').value = settings.scroll;
  $('set-scroll-out').textContent = settings.scroll ? settings.scroll + '%' : 'Off';
  $('set-distance').max = sentChunks();
  $('set-distance').value = drawnChunks();
  $('set-distance-out').textContent = drawnChunks() + ' chunks';
  $('set-distance').title = 'This server sends up to ' + sentChunks() + ' chunks';
  $('set-speed').value = sliderFromSpeed(settings.speed);
  $('set-speed-out').textContent = settings.speed.toFixed(settings.speed < 10 ? 1 : 0) + ' blocks/s';
  $('set-sprint').value = settings.sprint;
  $('set-sprint-out').textContent = '\u00d7' + settings.sprint;
  $('set-sens').value = Math.round(settings.sensitivity * 100);
  $('set-sens-out').textContent = Math.round(settings.sensitivity * 100) + '%';
  $('set-fov').value = settings.fov;
  $('set-fov-out').textContent = settings.fov + '\u00b0';
  $('set-invert').checked = settings.invertY;
  $('set-sky').checked = settings.sky;
  $('set-clouds').checked = settings.clouds;
  $('set-weather').checked = settings.weather;
}
function applySettings() {
  if (fog.far !== drawnChunks() * 16) applySky();
  if (camera.fov !== settings.fov) { camera.fov = settings.fov; camera.updateProjectionMatrix(); }
  paintSettings();
  saveSettings();
}
function toggleSettings(open = settingsEl.hidden) {
  if (open) { toggleKeys(false); toggleSide(false); togglePlaces(false); } // (one at a time: they open in the same place)
  settingsEl.hidden = !open;
  $('settings-btn').setAttribute('aria-expanded', String(open));
  if (open) { if (document.pointerLockElement === canvas) document.exitPointerLock(); paintSettings(); }
}
$('settings-btn').addEventListener('click', () => toggleSettings());
settingsEl.addEventListener('submit', (event) => event.preventDefault());
settingsEl.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); toggleSettings(false); canvas.focus(); } });
settingsEl.addEventListener('input', (event) => {
  const id = event.target.id.replace(/^lv-/, '');
  if (id === 'set-speed') settings.speed = speedFromSlider(Number(event.target.value));
  else if (id === 'set-sprint') settings.sprint = Number(event.target.value);
  else if (id === 'set-scroll') settings.scroll = Number(event.target.value);
  else if (id === 'set-distance') settings.distance = Number(event.target.value) >= sentChunks() ? FAR : Number(event.target.value);
  else if (id === 'set-sens') settings.sensitivity = Number(event.target.value) / 100;
  else if (id === 'set-fov') settings.fov = Number(event.target.value);
  else if (id === 'set-invert') settings.invertY = event.target.checked;
  else if (id === 'set-sky') settings.sky = event.target.checked;
  else if (id === 'set-clouds') settings.clouds = event.target.checked;
  else if (id === 'set-weather') settings.weather = event.target.checked;
  applySettings();
});
$('settings-reset').addEventListener('click', () => { Object.assign(settings, SETTINGS_DEFAULT); applySettings(); });
camera.fov = settings.fov;
camera.updateProjectionMatrix();

// What's past the render distance isn't drawn: terrain and chests by chunk, when the camera enters another chunk or
// something new arrives (farAt = ''), and players and mobs as they move.
let farAt = '';
function hideFar() {
  const r = drawnChunks(), limited = r < sentChunks();
  const cx = Math.floor(camera.position.x / 16), cz = Math.floor(camera.position.z / 16);
  const at = limited ? cx + ',' + cz + ',' + r : 'all';
  if (at !== farAt) {
    farAt = at;
    const near = (o) => !limited || (Math.abs(Math.floor(o.position.x / 16) - cx) <= r && Math.abs(Math.floor(o.position.z / 16) - cz) <= r);
    for (const mesh of terrainRoot.children) mesh.visible = near(mesh);
    for (const chest of blockEntityRoot.children) chest.visible = near(chest);
  }
  for (const actor of actorRoot.children) {
    const far = limited && Math.hypot(actor.position.x - camera.position.x, actor.position.z - camera.position.z) > r * 16;
    if (far) {
      actor.visible = false;
      if (actor.userData.shadow) actor.userData.shadow.visible = false;
    } else if (actor.userData.far) actor.visible = true;
    actor.userData.far = far;
  }
}

// ---------- which key does what ----------
// The Keys panel's boxes can be clicked to change their key (Liveview tab only: the landing page and rewinds keep the usual
// ones, which their own words name). Keys that are held to fly go by where they are on the keyboard (event.code, left
// and right Shift or Ctrl alike), so W A S D sit together on any layout; the rest go by what they type (event.key).
// Only what differs from KEYS_DEFAULT is kept: on the mcstats account (/api/account/keys, src/accounts/account.js), with a
// copy in this browser for the start of the next visit and for anyone who isn't signed in to one.
const HELD = new Set(['forward', 'left', 'back', 'right', 'up', 'down', 'fast']);
const KEYS_DEFAULT = {
  forward: ['KeyW'], left: ['KeyA'], back: ['KeyS'], right: ['KeyD'], up: ['Space'], down: ['Shift'], fast: ['Control'],
  inventory: ['e'], players: ['m'], locations: ['l'], view: ['v'], chat: ['t', 'enter'], command: ['/'], fullscreen: ['f'],
};
const KEYS_NAME = {
  forward: 'Forward', left: 'Left', back: 'Back', right: 'Right', up: 'Up', down: 'Down', fast: 'Faster',
  inventory: 'Inventory', players: 'Players', locations: 'Locations', view: 'Switch the view', chat: 'Chat', command: 'Command', fullscreen: 'Fullscreen',
};
const binds = structuredClone(KEYS_DEFAULT); // action -> its keys; null where another action took one
const codeOf = (event) => event.code.replace(/^(Shift|Control|Alt)(Left|Right)$/, '$1');
const keyOf = (event) => (event.key === ' ' ? 'space' : event.key.toLowerCase());
const isKey = (event, action) => binds[action].includes(HELD.has(action) ? codeOf(event) : keyOf(event));

const keys = new Set(); // held down now, as codeOf says them
const held = (action) => binds[action].some((code) => keys.has(code));
// The system can take keys over halfway (a screenshot, with Cmd or the Windows key), and then it's never said that they were let go
// of. So nothing is held while one of those two is down, and what every later event says of Shift, Ctrl and Alt goes.
const MODIFIERS = { Shift: 'shiftKey', Control: 'ctrlKey', Alt: 'altKey' };
function checkKeys(event) {
  if (!keys.size) return;
  if (event.metaKey || event.key === 'Meta') { keys.clear(); return; }
  for (const code in MODIFIERS) if (!event[MODIFIERS[code]]) keys.delete(code);
}
for (const kind of ['keydown', 'keyup', 'mousemove', 'pointerdown', 'wheel']) document.addEventListener(kind, checkKeys, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) keys.clear(); });
let yaw = 0, pitch = -0.3;
let carried = false; // something other than flying put the camera where it is since it was last sent
let lastCameraSent = { t: 0, x: NaN, y: NaN, z: NaN, dim: '' };

// send: whether to say so now. A caller that moves the camera next says it once it's there: the mod takes one a tenth of a second
// at most, and would load the ground around where the camera was until the next.
function setCameraDimension(dim, send = true) {
  if (dim === cameraDim) return;
  keepSpot();
  cameraDim = dim;
  headed = null;
  paintDims();
  queueSection(async () => clearSections());
  clearSections();
  applySky();
  if (send) sendCamera(true);
}

// ---------- picking a dimension (the buttons over the view) ----------
// Each one keeps where the camera last was in it. The first time, the mod finds a place (2.34.0, mc/Arrivals.java): where the camera is,
// 8 blocks to 1, between the Overworld and the Nether, else that world's spawn, or the nearest land there is to see.
const spots = new Map(); // dimension -> { x, y, z, yaw, pitch }
let toldDims = null; // every dimension on the server, once the mod has said
let headed = null; // the one picked, while the mod looks for a place in it
const HEADED_MS = 12000;
function keepSpot() {
  if (!DEMO && cameraPlaced) spots.set(cameraDim, { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw, pitch });
}
function pickDimension(dim) {
  headed = null;
  if (dim === cameraDim) { paintDims(); return; }
  stopFollow();
  const spot = spots.get(dim), p = camera.position;
  if (spot) arriveAt(dim, spot, spot.yaw, spot.pitch);
  else if (toldDims && socket?.readyState === WebSocket.OPEN) {
    const going = headed = { dim };
    socket.send(JSON.stringify({ type: 'visit', dimension: dim, from: cameraDim, x: round(p.x), y: round(p.y), z: round(p.z) }));
    paintDims();
    setTimeout(() => { if (headed === going) guessSpot(dim); }, HEADED_MS);
  } else guessSpot(dim);
}
function arriveAt(dim, at, faceYaw, facePitch) {
  setCameraDimension(dim, false); // (first: it keeps which way the camera faced in the one it leaves)
  yaw = faceYaw; pitch = facePitch;
  velocity.set(0, 0, 0);
  teleportCamera(at.x, at.y, at.z, dim);
}
// With an older mod: beside a player who's there, else where its ground most likely is.
function guessSpot(dim) {
  const there = [...players.values()].find((p) => p.dimension === dim && Number.isFinite(p.x));
  if (there) { flyTo(there); return; }
  const { x, y, z } = camera.position, nether = 'minecraft:the_nether', over = 'minecraft:overworld';
  if (dim === 'minecraft:the_end') { arriveAt(dim, { x: 100.5, y: 50.6, z: 0.5 }, Math.PI / 2, 0); return; }
  const scale = dim === nether && cameraDim === over ? 1 / 8 : dim === over && cameraDim === nether ? 8 : 1;
  arriveAt(dim, { x: x * scale, y, z: z * scale }, yaw, pitch);
}
function onArrive(msg) {
  if (!headed || msg.dimension !== headed.dim) return; // it went somewhere else meanwhile
  headed = null;
  if (msg.empty || ![msg.x, msg.y, msg.z].every(Number.isFinite)) {
    toast('There’s nothing to see in ' + theDim(msg.dimension) + ' yet: nobody has been there.', true);
    paintDims();
    return;
  }
  arriveAt(msg.dimension, msg, Number.isFinite(msg.yaw) ? Math.PI - msg.yaw * DEG : yaw, -0.1);
}

function applySky() {
  const color = SKY[cameraDim] !== undefined ? SKY[cameraDim] : 0x223344;
  fog.color.setHex(color);
  scene.background = new THREE.Color(color);
  scene.fog.color.setHex(color);
  if (lightingReady) applyLighting();
  const far = drawnChunks() * 16;
  fog.near = far * 0.6; fog.far = far;
  scene.fog.near = fog.near; scene.fog.far = fog.far;
  for (const m of [opaqueMaterial, translucentMaterial]) { m.uniforms.fogNear.value = fog.near; m.uniforms.fogFar.value = fog.far; }
  // Far enough for the clouds at y 192 and the sky dome; the terrain still fogs out at its own radius.
  camera.far = Math.max(far * 1.6, 512);
  camera.updateProjectionMatrix();
}

function flyTo(player) {
  if (!player || !Number.isFinite(player.x)) return;
  stopFollow();
  setCameraDimension(player.dimension || cameraDim, false);
  const facing = (Number(player.yaw) || 0) * Math.PI / 180;
  const fx = -Math.sin(facing), fz = Math.cos(facing);
  camera.position.set(player.x - fx * 5, player.y + 3, player.z - fz * 5);
  if (solid()) { // not on the other side of a wall from them
    followEye.set(player.x, player.y + 1.62, player.z);
    followDir.copy(camera.position).sub(followEye);
    const want = followDir.length();
    camera.position.copy(followEye).addScaledVector(followDir.normalize(), clearDistance(followEye, followDir, want));
  }
  const dx = player.x - camera.position.x, dy = player.y + 1.4 - camera.position.y, dz = player.z - camera.position.z;
  yaw = Math.atan2(-dx, -dz);
  pitch = Math.atan2(dy, Math.hypot(dx, dz));
  cameraPlaced = true;
  sendCamera(true);
}

// The camera flew into a nether portal or an end portal: out of the other side, still flying the way it was, as a player walks on.
// Only when there is another side: the mod never makes one.
function onPortal(msg) {
  if (msg.from !== cameraDim || following) return; // it went somewhere else meanwhile
  if (msg.closed) { toast('This portal has no other side yet. A player has to go through it first.', true); return; }
  if (typeof msg.dimension !== 'string' || ![msg.x, msg.y, msg.z].every(Number.isFinite)) return;
  setCameraDimension(msg.dimension, false);
  if (Number.isFinite(msg.yaw)) { yaw = Math.PI - msg.yaw * DEG; pitch = 0; velocity.set(0, 0, 0); }
  else if (msg.turn) { yaw -= Math.PI / 2; velocity.set(-velocity.z, velocity.y, velocity.x); }
  camera.position.set(msg.x, msg.y, msg.z);
  movedTo.copy(camera.position); // (so that it keeps its speed)
  carried = true;
  cameraPlaced = true;
  sendCamera(true);
}

// Whether the world is on screen here, told to the mod (2.25.0; an older one takes no notice). While it isn't, on the
// player list, the log or the console, or in a tab nobody's looking at, the server reads and sends nothing for this camera.
let worldShown = true;
function tellView() {
  if (DEMO || !socket || socket.readyState !== WebSocket.OPEN) return;
  const world = mapVisible() && !document.hidden;
  if (world === worldShown) return;
  worldShown = world;
  socket.send(JSON.stringify({ type: 'view', world }));
  if (world) sendCamera(true);
}

function sendCamera(force) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const now = performance.now();
  const p = camera.position;
  const moved = Math.hypot(p.x - lastCameraSent.x, p.y - lastCameraSent.y, p.z - lastCameraSent.z);
  const due = force || lastCameraSent.dim !== cameraDim || (now - lastCameraSent.t >= 200 && (moved > 0.5 || !(moved >= 0))) || now - lastCameraSent.t >= 2000;
  if (!due) return;
  // where it flew from since the last one, if flying is all it did: the mod (2.30.0) looks for a portal on the way
  const from = !DEMO && !carried && !following && moved > 0 && lastCameraSent.dim === cameraDim && p.distanceToSquared(movedTo) < 1e-6 ? lastCameraSent : null;
  carried = false;
  lastCameraSent = { t: now, x: p.x, y: p.y, z: p.z, dim: cameraDim };
  lookAround();
  socket.send(JSON.stringify({
    type: 'camera', dimension: cameraDim,
    x: round(p.x), y: round(p.y), z: round(p.z),
    yaw: round(180 - yaw * 180 / Math.PI), pitch: round(-pitch * 180 / Math.PI),
    ...(from && { fx: round(from.x), fy: round(from.y), fz: round(from.z) })
  }));
}

const round = (value) => Math.round(value * 100) / 100;

// ---------- a finger instead of a mouse ----------
// On a phone or a tablet: drag the view to look around, and a stick in the corner to move, as fast as it's pushed. Forward is wherever
// the camera looks, up and down too, so the one stick goes everywhere. A tap opens a player or a chest, holding a finger on a block
// opens any other container (a right-click's job). They're there from the start where a finger is what there is, and from the first
// touch where there's a mouse as well.
const stick = { right: 0, forward: 0 }; // -1 to 1 each
let letGoStick = () => {}; // back to the middle
let bigButton = null; // fullscreen, by the other thumb
let lastPointer = 'mouse';
// The home page and a server's visitors scroll past the view with a finger on it until they've tapped it (style.css .touching).
const touching = (on) => stage.classList.toggle('touching', on);
const FULL_ICON = 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10', EXIT_ICON = 'M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5';
function useTouch() {
  if (stage.classList.contains('touch')) return;
  stage.classList.add('touch');
  const help = stage.querySelector('.lv-help');
  if (help) help.textContent = 'Drag to look around. Hold a block to open it.';
  const pad = document.createElement('div'), knob = document.createElement('i');
  pad.className = 'lv-pad';
  pad.setAttribute('aria-hidden', 'true'); // (keys do the same)
  pad.append(knob);
  let id = null;
  const put = (x, y) => { knob.style.transform = 'translate(' + x + 'px,' + y + 'px)'; };
  letGoStick = () => { id = null; pad.classList.remove('on'); put(0, 0); stick.right = stick.forward = 0; };
  const follow = (event) => {
    const r = pad.getBoundingClientRect(), reach = (r.height - knob.offsetHeight) / 2 - 2;
    let x = (event.clientX - r.left - r.width / 2) / reach, y = (event.clientY - r.top - r.height / 2) / reach;
    const far = Math.max(1, Math.hypot(x, y));
    x /= far; y /= far;
    put(x * reach, y * reach);
    // nothing right by the middle, and finer near it than at the edge
    const push = Math.hypot(x, y), pushed = push < 0.12 ? 0 : ((push - 0.12) / 0.88) ** 1.5 / push;
    stick.right = x * pushed; stick.forward = -y * pushed;
  };
  pad.addEventListener('pointerdown', (event) => {
    if (id !== null) return;
    event.preventDefault();
    id = event.pointerId;
    pad.setPointerCapture?.(id);
    pad.classList.add('on');
    touching(true);
    follow(event);
  });
  pad.addEventListener('pointermove', (event) => { if (event.pointerId === id) follow(event); });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(end, (event) => { if (event.pointerId === id) letGoStick(); });
  pad.addEventListener('contextmenu', (event) => event.preventDefault());
  stage.append(pad);
  if (REWIND) return; // (its fullscreen is in the bar under it)
  bigButton = document.createElement('button');
  bigButton.type = 'button';
  bigButton.className = 'btn lv-big';
  bigButton.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="' + FULL_ICON + '"/></svg>';
  bigButton.setAttribute('aria-label', 'Fullscreen');
  bigButton.addEventListener('click', toggleFullscreen);
  stage.append(bigButton);
}
if (matchMedia('(pointer: coarse)').matches) useTouch();
stage.addEventListener('pointerdown', (event) => { lastPointer = event.pointerType; if (event.pointerType === 'touch' && !stage.classList.contains('touch')) { useTouch(); redrawChat(); } }, { capture: true });
document.addEventListener('pointerdown', (event) => { if (!stage.contains(event.target)) touching(false); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) letGoStick(); });
// Without this the browser follows a tap with a mouse click in the same place, which would land on what the tap has just opened.
canvas.addEventListener('touchend', (event) => { if (event.cancelable) event.preventDefault(); }, { passive: false });

const HOLD_MS = 450;
let drag = null;
canvas.addEventListener('pointerdown', (event) => {
  if (document.pointerLockElement === canvas) return;
  if (event.pointerType === 'touch') {
    if (drag && drag.touch !== undefined) return; // a second finger on the view: the first is looking around
    const at = { clientX: event.clientX, clientY: event.clientY };
    const mine = drag = { x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY, moved: false, on: clickable(event), touch: event.pointerId };
    mine.hold = setTimeout(() => { if (drag === mine && !mine.moved) { mine.held = true; lookInside(at); } }, HOLD_MS);
    canvas.focus({ preventScroll: true });
    return;
  }
  // what was under the cursor as it went down: whoever it is may have walked on by the time the button is up
  drag = { x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY, at: performance.now(), moved: false, on: event.button === 0 ? clickable(event) : null };
  canvas.focus();
});
canvas.addEventListener('pointermove', (event) => {
  if (!drag || document.pointerLockElement === canvas || !(event.buttons & 1) || (drag.touch !== undefined && drag.touch !== event.pointerId)) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < (drag.touch === undefined ? 4 : 8)) return;
  drag.moved = true;
  drag.x = event.clientX; drag.y = event.clientY;
  yaw -= dx * 0.005 * settings.sensitivity;
  pitch = Math.max(-1.55, Math.min(1.55, pitch - dy * 0.005 * settings.sensitivity * (settings.invertY ? -1 : 1)));
});
for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, (event) => {
  if (!drag || drag.touch !== event.pointerId) return;
  const { hold, moved, held: opened, on } = drag;
  clearTimeout(hold);
  drag = null;
  if (end === 'pointercancel') return; // the page is being scrolled past it
  touching(true);
  if (!moved && !opened) openClicked(on);
});
canvas.addEventListener('click', (event) => {
  if (lastPointer === 'touch') return; // (it's been seen to, above)
  if (document.pointerLockElement === canvas) { openClicked(clickable(event)); return; }
  const from = drag;
  drag = null;
  // a quick click on a player or a chest is a click even if the hand slipped a little; anything else that moved looked around
  const slipped = from && from.moved && from.on && performance.now() - from.at < 400 && Math.hypot(event.clientX - from.x0, event.clientY - from.y0) < 16;
  if (from && from.moved && !slipped) return;
  // The click that takes hold of the view only does that, whatever chest is under the cursor: it's the one that comes back in after
  // Esc. Chests open with a click while flying, or a right-click.
  const on = (from && from.on) || clickable(event);
  if (!(on && on.at && canvas.requestPointerLock) && openClicked(on)) return;
  canvas.requestPointerLock?.();
});
document.addEventListener('pointerlockchange', () => {
  stage.classList.toggle('flying', document.pointerLockElement === canvas);
  if (document.pointerLockElement !== canvas) keys.clear();
});
document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  yaw -= event.movementX * 0.0025 * settings.sensitivity;
  pitch = Math.max(-1.55, Math.min(1.55, pitch - event.movementY * 0.0025 * settings.sensitivity * (settings.invertY ? -1 : 1)));
});
// Spectator mode's scroll wheel: each notch changes the fly speed by settings.scroll percent. A trackpad sends many small
// scrolls instead of notches, so each counts for its length, up to a notch.
let speedShownAt = 0;
canvas.addEventListener('wheel', (event) => {
  if (document.pointerLockElement !== canvas) return;
  event.preventDefault();
  if (!event.deltaY || !settings.scroll) return;
  const [lo, hi] = SETTINGS_RANGE.speed;
  const notch = event.deltaMode ? 1 : Math.min(1, Math.max(0.2, Math.abs(event.deltaY) / 100));
  const by = Math.pow(1 + settings.scroll / 100, event.deltaY < 0 ? notch : -notch);
  settings.speed = Math.round(Math.min(hi, Math.max(lo, settings.speed * by)) * 1000) / 1000;
  speedShownAt = performance.now();
  applySettings();
}, { passive: false });
document.addEventListener('keydown', (event) => {
  if (document.pointerLockElement !== canvas && document.activeElement !== canvas) return;
  if (chatOpen) return;
  if (!event.metaKey && event.key !== 'Meta') keys.add(codeOf(event));
  // (nor does a key that flies scroll the page, or save it with Ctrl held to go faster)
  if (event.code === 'Space' || (!event.metaKey && [...HELD].some((action) => isKey(event, action)))) event.preventDefault();
});
document.addEventListener('keyup', (event) => keys.delete(codeOf(event)));
window.addEventListener('blur', () => { keys.clear(); letGoStick(); });

const raycaster = new THREE.Raycaster();
// Points the raycaster at what's under the cursor, or under the crosshair while flying.
function aim(event) {
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  if (document.pointerLockElement === canvas) ndc.set(0, 0);
  raycaster.setFromCamera(ndc, camera);
}
// The player there, and how far away. Not one who isn't drawn: in first person the camera is inside the followed player's head.
// Someone who's only just missed counts too (loose): between their legs, or a few pixels beside them, which far away is all of them.
const PICK_SLACK = 6; // pixels
const pickBox = new THREE.Box3(), pickPoint = new THREE.Vector3();
function pick(event) {
  aim(event);
  const there = actorRoot.children.filter((a) => a.visible && !a.userData.far && a.userData.kind === 'player');
  for (const hit of raycaster.intersectObjects(there, true)) {
    let node = hit.object;
    while (node && !node.userData.kind) node = node.parent;
    if (node) return { uuid: node.userData.uuid, distance: hit.distance };
  }
  const perPixel = 2 * Math.tan(camera.fov * DEG / 2) / Math.max(1, canvas.clientHeight);
  let best = null;
  for (const { position: p, userData } of there) {
    const slack = PICK_SLACK * perPixel * p.distanceTo(camera.position);
    pickBox.min.set(p.x - 0.3 - slack, p.y - slack, p.z - 0.3 - slack);
    pickBox.max.set(p.x + 0.3 + slack, p.y + 1.8 + slack, p.z + 0.3 + slack);
    if (pickBox.containsPoint(camera.position) || !raycaster.ray.intersectBox(pickBox, pickPoint)) continue;
    const distance = pickPoint.distanceTo(camera.position);
    if (!best || distance < best.distance) best = { uuid: userData.uuid, distance, loose: true };
  }
  return best;
}
// What a left click opens: a player, or a chest in front of them. Other containers look like any block here, so those take a right-click.
function clickable(event) {
  const player = pick(event), block = pickBlock(event);
  if (block && block.chest && !(player && player.distance <= block.distance) && !(HOME && !HOME.may('chests'))) return { at: block.at };
  return player && !(player.loose && block && block.distance < player.distance) ? { uuid: player.uuid } : null;
}
function openClicked(hit) {
  if (!hit) return false;
  if (hit.uuid) openInventory(hit.uuid); else openContainerAt(...hit.at);
  return true;
}

// Flying as a spectator does (Player.travel while flying): each tick the keys push the velocity towards the fly speed,
// and what's left of the old speed fades. So the camera speeds up and glides to a stop instead of starting and
// stopping dead. The game keeps 91% of the sideways speed a tick and 60% of the up-down speed, which glides for a
// second or more; FLY_EASE keeps the feel at about twice the pace (the landing page's example, public/js/home/homelive.js,
// uses the same numbers). Worked out per frame (not per 50 ms tick) so it stays smooth at any frame rate;
// settings.speed is the top speed, as in the game (about 11 blocks a second).
const velocity = new THREE.Vector3();
const movedTo = new THREE.Vector3(NaN, NaN, NaN);
const FLY_EASE = { side: 0.8, up: 0.6 };
const UP_SPEED = 0.675; // up and down is about two thirds of the sideways speed, as in the game; sprinting is sideways only
// Visitors whose server's admins don't let them fly through blocks (solid.js). A section's faces are sorted for it the first time the camera
// is beside them. Where the ground is still on its way the camera waits for it, or it would be under it by the time it's there; not for
// long, since it may never come, and then not again until there's ground around it.
const solid = () => !!HOME && !HOME.may('through');
function wallsAt(cx, sy, cz) {
  const entry = sections.get(sectionKey(cx, sy, cz));
  if (!entry) return null;
  return entry.walls ??= wallsOf(entry.meshes.map((m) => ({ pos: m.geometry.attributes.position.array, tint: m.geometry.attributes.tint.array, through: m.material === translucentMaterial })));
}
const WAIT_GROUND_MS = 4000;
let groundWait = 0; // since when it has waited, or 0
function groundComing(step) {
  const p = camera.position;
  const bare = [[p.x, p.z], [p.x + step.x, p.z + step.z]].map((at) => at.map((v) => Math.floor(v / 16))).filter(([cx, cz]) => !columnSections.has(cx + ',' + cz));
  if (!bare.length) { groundWait = 0; return false; }
  if (!bare.some(([cx, cz]) => HOME.coming(cx, cz))) return false;
  groundWait ||= performance.now();
  return performance.now() - groundWait < WAIT_GROUND_MS;
}
const flown = new THREE.Vector3();
function moveSolid(dt) {
  flown.copy(velocity).multiplyScalar(dt);
  if (!flown.lengthSq()) return;
  if (groundComing(flown)) { velocity.set(0, 0, 0); return; }
  slide(camera.position, flown, wallsAt);
  for (const axis of ['x', 'y', 'z']) if (!flown[axis]) velocity[axis] = 0;
}
let byStick = false; // flown with the stick: up and down speed up and glide like sideways, so it goes straight where it's pointed
function move(dt) {
  // anything else that put the camera somewhere (go to, follow, /tp) also stopped it
  if (!(camera.position.distanceToSquared(movedTo) < 1e-6)) { velocity.set(0, 0, 0); carried = true; }
  const fast = held('fast') ? settings.sprint : 1;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  let ix = 0, iz = 0, iy = 0;
  if (held('forward')) { ix += fx; iz += fz; }
  if (held('back')) { ix -= fx; iz -= fz; }
  if (held('right')) { ix += rx; iz += rz; }
  if (held('left')) { ix -= rx; iz -= rz; }
  if (held('up')) iy += 1;
  if (held('down')) iy -= 1;
  const level = Math.cos(pitch) * stick.forward; // the stick's forward is where the camera looks, so some of it is up or down
  ix += fx * level + rx * stick.right;
  iz += fz * level + rz * stick.right;
  if (iy) byStick = false; else if (stick.forward || stick.right) byStick = true;
  const len = Math.max(1, Math.hypot(ix, iz)); // (a stick pushed halfway is half the speed)
  const top = settings.speed * fast;
  const targetX = ix / len * top, targetZ = iz / len * top;
  const targetY = iy * settings.speed * UP_SPEED + Math.sin(pitch) * stick.forward * top;
  const ticks = dt * 20;
  const keepH = Math.pow(FLY_EASE.side, ticks), keepV = byStick ? keepH : Math.pow(FLY_EASE.up, ticks);
  velocity.x = targetX + (velocity.x - targetX) * keepH;
  velocity.z = targetZ + (velocity.z - targetZ) * keepH;
  velocity.y = targetY + (velocity.y - targetY) * keepV;
  if (velocity.lengthSq() < 1e-6) velocity.set(0, 0, 0);
  if (solid()) moveSolid(dt); else camera.position.addScaledVector(velocity, dt);
  camera.position.y = Math.max(-2100, Math.min(2100, camera.position.y));
  HOME?.keepInside(camera.position, velocity);
  camera.rotation.set(pitch, yaw, 0);
  movedTo.copy(camera.position);
}

// The game's automatic GUI scale: the largest whole number that still leaves 320 x 240 scaled pixels on screen.
function guiScale(w, h) {
  const dpr = window.devicePixelRatio || 1;
  const fw = w * dpr, fh = h * dpr;
  let scale = 1;
  while (scale < 6 && fw / (scale + 1) >= 320 && fh / (scale + 1) >= 240) scale++;
  return scale / dpr;
}
function resize() {
  const rect = stage.getBoundingClientRect();
  const w = Math.max(1, Math.floor(rect.width)), h = Math.max(1, Math.floor(rect.height));
  stage.style.setProperty('--cross', (15 * guiScale(w, h)) + 'px');
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

// On a big screen with small pixels the graphics card may not keep up, however little else there is to do. Then the world is drawn a
// little less sharp, a step at a time, as long as that helps: if frames come no faster for it, what holds them up is something else (or
// the browser is saving power), and it's put back. Frames that are late while the ground is still coming in don't count.
const SHARP_MS = 1500, SLOW_FRAME = 21; // ms: under 48 frames a second
const fullSharp = () => Math.min(2, window.devicePixelRatio || 1);
const sharp = { ratio: fullSharp(), screen: fullSharp(), from: 0, frames: 0, last: 0, before: 0, done: false };
function setSharp(ratio) { sharp.ratio = ratio; renderer.setPixelRatio(ratio); }
function sharpness(now) {
  if (sharp.screen !== fullSharp()) { Object.assign(sharp, { screen: fullSharp(), before: 0, done: false }); setSharp(sharp.screen); } // moved to another screen, or zoomed
  if (sharp.done) return;
  const gap = now - sharp.last;
  sharp.last = now;
  if (!mapVisible() || document.hidden || gap > 250 || now - placingSince < 500) { sharp.from = now; sharp.frames = 0; return; }
  sharp.frames++;
  if (now - sharp.from < SHARP_MS) return;
  const each = (now - sharp.from) / sharp.frames;
  sharp.from = now; sharp.frames = 0;
  if (sharp.before && each > sharp.before * 0.9) { setSharp(Math.min(sharp.screen, sharp.ratio * 4 / 3)); sharp.done = true; return; }
  sharp.before = 0;
  if (each < SLOW_FRAME || sharp.ratio <= 1) return;
  sharp.before = each;
  setSharp(Math.max(1, sharp.ratio * 0.75));
}

let lastFrame = performance.now();
let hudAt = 0;
const lookedAt = { yaw: 0, pitch: 0, from: new THREE.Vector3() };
function frame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  // a rewind's own time: none while it's paused, a quarter of it in slow motion. The camera always moves in ours.
  const going = REWIND ? DEMO.dt(dt) : dt;
  if (yaw !== lookedAt.yaw || pitch !== lookedAt.pitch || !camera.position.equals(lookedAt.from)) {
    movedAt = now;
    lookedAt.yaw = yaw; lookedAt.pitch = pitch; lookedAt.from.copy(camera.position);
  }
  if (!following) camera.rotation.set(pitch, yaw, 0);
  // whoever's followed is put where they are first, and the camera after them: the other way round it trails a frame behind, and
  // they shake as the frames' lengths vary
  syncActors(going);
  if (following) updateFollow(dt);
  move(dt);
  sendCamera(false);
  dropLeft();
  hideFar();
  DEMO?.onFrame(dt);
  updateSky(going);
  updateChests(REWIND ? dt : going);
  updateParticles(going);
  animateAtlas(now);
  if (mapVisible()) { renderer.render(scene, camera); keepShaders(); }
  sharpness(now);
  if (now - hudAt > 250) {
    hudAt = now;
    const p = camera.position;
    hudPos.textContent = DEMO ? DEMO.placeName(p) : p.x.toFixed(1) + '  ' + p.y.toFixed(1) + '  ' + p.z.toFixed(1);
    hudMore.textContent = (HOME ? HOME.where(p, dimName(cameraDim)) : dimName(cameraDim)) + (now - speedShownAt < 2000 ? ', flying at ' + settings.speed.toFixed(settings.speed < 10 ? 1 : 0) + ' blocks a second' : '');
  }
  if (active) frameRequest = requestAnimationFrame(frame);
  else frameRequest = 0;
}
applySky();
// The loop only runs while the Liveview tab is the page being shown.
let frameRequest = 0;
function startFrames() {
  if (frameRequest) return;
  lastFrame = performance.now();
  frameRequest = requestAnimationFrame(frame);
}


// ---------- access: what stands between this account and the view ----------
// GET /api/liveview says whether the server is connected, whether Liveview is on there, which keys an operator
// has made, and whether this account has entered them. The gate card shows whichever of those is in the way.
// With nothing in the way, the view opens and connects.
const gate = $('gate'), gateTitle = $('gate-title'), gateText = $('gate-text'), gateForm = $('gate-form');
const gateKey = $('gate-key'), gateError = $('gate-error'), gateRetry = $('gate-retry'), gateEnter = $('gate-enter');
let access = null; // the last answer from /api/liveview
let opening = false;
let retryTimer = 0;
let retryDelay = 2000;
let lastStatus = null;

const code = (text) => Object.assign(document.createElement('code'), { textContent: text });
const para = (...kids) => { const p = document.createElement('p'); p.append(...kids); return p; };
// Numbered steps; each step is a list of strings and nodes.
const steps = (...items) => {
  const ol = document.createElement('ol');
  ol.className = 'lv-gate-steps';
  for (const item of items) { const li = document.createElement('li'); li.append(...item); ol.append(li); }
  return ol;
};
// The mod's settings file on the server: the Paper plugin keeps it in its plugin folder, the mods in config/.
const configFile = (a) => (a?.server?.edition === 'paper' ? 'plugins/mcstats/mcstats-chat.properties' : 'config/mcstats-chat.properties');
// After the connection is open, with a mod before 2.22.0 (a newer one goes by Admin → Roles alone): the key, or letting the account in by name. Shared by the cards that end in it.
const keySteps = [
  ['In game, as an operator (or from the server console), run ', code('/liveview key viewer'), '. The game shows the key once: click it to copy.'],
  ['Come back here and enter it. Or skip the key: the operator runs ', code('/liveview access viewer'), ' followed by your mcstats account’s email, and this page opens by itself.']
];
const keyStepsFor = (a) => {
  const [major, minor] = String(a?.server?.version || '').split('.').map(Number);
  return a?.server?.roles || major > 2 || (major === 2 && minor >= 22) ? [] : keySteps;
};
// What the card says for each thing that can be in the way. `text` is a list of strings and nodes, or a function
// of the last answer from /api/liveview that returns one.
const GATES = {
  checking: { title: 'Liveview', text: ['Checking the server…'] },
  forbidden: { title: 'This account can’t use Liveview', text: ['An owner or admin of this server can allow it on the dashboard, under Admin, then Roles.'] },
  signedOut: { title: 'Your login expired', text: ['Reload the page to sign in again.'] },
  unreachable: { title: 'The dashboard didn’t answer', text: ['This page tries again by itself.'], retry: true },
  offline: {
    title: 'The server isn’t connected',
    text: ['Liveview shows the world as it is right now, so it needs the Minecraft server running and connected to this dashboard. This page opens by itself when it’s back.'],
    retry: true
  },
  old: {
    title: 'The server’s mod is too old',
    text: (a) => ['Liveview needs version 2.0.0 or newer of the mcstats mod on the Minecraft server.' + (a?.server?.version ? ' It’s running ' + a.server.version + '.' : '')],
    retry: true
  },
  // web chat is off and the mod is older than 2.8.0, which only opens Liveview's connection along with web chat
  chatOff: {
    title: 'The server’s mod needs an update for Liveview',
    text: (a) => [
      para('Web chat is switched off on the server (', code('web_chat=false'), '), and ', a?.server?.version ? 'mod ' + a.server.version : 'this version of the mod', ' only opens Liveview’s connection along with web chat. Either:'),
      steps(['Update the mod to 2.8.0 or newer (the download is under Admin, then Mod and commands). Web chat can stay off.'],
        ['Or set ', code('web_chat=true'), ' in ', code(configFile(a)), '. Saved changes are picked up within a few seconds.'])
    ],
    retry: true
  },
  // not connected, web chat off, and a mod from 2.8.0, which connects for Liveview whenever liveview=true
  lvOff: {
    title: 'Liveview is switched off on the server',
    text: (a) => [
      para('The server is running mcstats ', a?.server?.version || 'mod', ', which works with web chat off, but Liveview itself is turned off in its settings, so it isn’t connected for Liveview. To turn it on:'),
      steps(['On the Minecraft server, open ', code(configFile(a)), ' and set ', code('liveview=true'), '. Saved changes are picked up within a few seconds, with no restart. Web chat can stay off.'], ...keyStepsFor(a)),
      para('If it already says ', code('liveview=true'), ', the mod couldn’t reach the dashboard: the server’s log says why, and says “Connected to the dashboard for Liveview” once it works.')
    ],
    retry: true
  },
  // connected, but liveview=false in the mod's config
  off: {
    title: 'Liveview is switched off on the server',
    text: (a) => [
      para('The server is connected, but Liveview is turned off in the mod’s settings. To turn it on:'),
      steps(['On the Minecraft server, open ', code(configFile(a)), ' and set ', code('liveview=true'), '. Saved changes are picked up within a few seconds, with no restart.'], ...keyStepsFor(a))
    ],
    retry: true
  },
  noKey: {
    title: 'No viewer key yet',
    text: [
      para('Liveview is on, but this version of the mod has the Minecraft server decide who may watch, and nobody has made a viewer key yet. Either update the mod to 2.22.0 or newer, which lets in everyone with the Liveview tick on Admin → Roles, or:'),
      steps(...keySteps)
    ],
    retry: true
  },
  key: {
    title: 'Enter the viewer key',
    text: ['With mod 2.22.0 or newer on the server, everyone with the Liveview tick on Admin → Roles gets straight in. The one it’s running is older and decides for itself: an operator gets the key in game with ', code('/liveview key viewer'), ' and you enter it once, or they let this account in themselves with ', code('/liveview access viewer'), ' and its email.'],
    form: true
  }
};
let gateKind = null;
let gateSaid = '';
function showGate(kind) {
  const g = GATES[kind];
  const text = typeof g.text === 'function' ? g.text(access) : g.text;
  // the same card isn't redrawn on every check unless what it says changed (a typed key and focus stay put)
  const said = kind + '|' + (access?.server?.version || '') + '|' + (access?.server?.edition || '');
  if (gateSaid !== said) {
    gateSaid = said;
    gateKind = kind;
    gateTitle.textContent = g.title;
    gateText.replaceChildren(...text);
    gateForm.hidden = !g.form;
    gateRetry.hidden = !g.retry;
    gateError.textContent = '';
  }
  gate.hidden = false;
  app.hidden = true;
  root.classList.add('lv-gated'); // the sections, the controls button and the status only make sense once the view is open
  if (g.form && active) setTimeout(() => gateKey.focus(), 0);
}

function gateFor(a) {
  if (a.forbidden) return 'forbidden';
  if (!a.server.linked) return a.server.lv_off ? 'lvOff' : a.server.chat_off ? 'chatOff' : 'offline';
  if (a.server.old) return 'old';
  if (!a.server.liveview) return 'off';
  // Someone the server already lets in (by a key, or by their account's email with /liveview access) watches, whether
  // or not a viewer key was ever made: the keys are only for letting more people in.
  if (a.view) return null;
  if (!a.server.keys.viewer) return 'noKey';
  return 'key';
}

async function fetchAccess() {
  const response = await fetch('/api/liveview', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (response.status === 401) return { signedOut: true };
  if (response.status === 403) return { forbidden: true };
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

// Finds out what's allowed, then shows the gate or the view. Safe to call again at any time.
async function openView() {
  if (DEMO || !active || opening) return;
  opening = true;
  clearTimeout(retryTimer);
  try {
    if (!access) showGate('checking');
    let next;
    try {
      next = await fetchAccess();
    } catch (error) {
      if (!socket) { showGate('unreachable'); retryLater(); }
      return;
    }
    if (next.signedOut || next.forbidden) kept?.forget().catch(() => {}); // nothing of the world stays with someone who can't see it
    if (next.signedOut) { showGate('signedOut'); return; }
    access = next.forbidden ? { forbidden: true } : next;
    $('places-save').hidden = !access.may_save;
    if (!placesEl.hidden) paintPlaces();
    const kind = gateFor(access);
    if (kind) {
      disconnect();
      showGate(kind);
      // the ones that can clear up by themselves are checked again now and then
      if (GATES[kind].retry) retryLater(15000);
      return;
    }
    gateKind = null;
    gateSaid = '';
    gate.hidden = true;
    app.hidden = false;
    root.classList.remove('lv-gated');
    route();
    resize();
    connect();
  } finally {
    opening = false;
  }
}

function retryLater(ms) {
  clearTimeout(retryTimer);
  const wait = ms || retryDelay;
  if (!ms) retryDelay = Math.min(15000, retryDelay * 2);
  retryTimer = setTimeout(() => { if (active && !document.hidden) openView(); }, wait);
}

gateRetry.addEventListener('click', () => openView());
const KEY_ERRORS = {
  wrong: 'That isn’t the key. Use the newest one: each time the command is run, the earlier key stops working.',
  limited: 'Too many tries. Wait a minute, then try again.',
  not_set: 'That key hasn’t been made yet.',
  off: 'The server has this turned off.',
  offline: 'The server isn’t connected right now.',
  locked: 'Enter the viewer key first.',
  not_allowed: 'This account isn’t allowed controls on the dashboard.'
};
// POST /api/liveview/unlock: the mod checks the key; the dashboard then remembers this account.
async function enterKey(level, key) {
  try {
    const response = await fetch('/api/liveview/unlock', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ level, key })
    });
    const r = await response.json().catch(() => ({}));
    if (response.ok && r.ok) return { ok: true, view: !!r.view, control: !!r.control };
    return { ok: false, message: KEY_ERRORS[r.reason] || 'The key could not be checked. Try again in a moment.' };
  } catch (error) {
    return { ok: false, message: 'The dashboard could not be reached.' };
  }
}
gateForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const key = gateKey.value.trim();
  if (!key) return;
  gateError.textContent = '';
  gateEnter.disabled = true;
  const r = await enterKey('viewer', key);
  gateEnter.disabled = false;
  if (!r.ok) { gateError.textContent = r.message; gateKey.select(); return; }
  gateKey.value = '';
  openView();
});

// ---------- connection ----------
function setStatus(text, state) {
  statusEl.textContent = text;
  statusPill.dataset.state = state || '';
}

function disconnect() {
  const ws = socket;
  socket = null;
  if (ws) { try { ws.close(1000, 'left'); } catch (error) { /* already closed */ } }
  failPending();
  setControls(false);
}

const utf8 = new TextDecoder();
// One message from the relay: frames for this page, each u8 kind (0 JSON, 1 a terrain section), u32 length, payload.
function readBatch(buffer) {
  const view = new DataView(buffer);
  let at = 0;
  while (at + 5 <= buffer.byteLength) {
    const kind = view.getUint8(at), length = view.getUint32(at + 1);
    at += 5;
    if (at + length > buffer.byteLength) break;
    if (kind === 1) {
      if (DEMO && !DEMO.takesTerrain()) { at += length; continue; }
      const frame = buffer.slice(at, at + length);
      const started = startInflate(frame);
      ground.came++;
      queueSection(() => handleFrame(frame, started));
    } else {
      let msg = null;
      try { msg = JSON.parse(utf8.decode(new Uint8Array(buffer, at, length))); } catch (error) { msg = null; }
      if (msg && typeof msg.type === 'string') onServerMessage(msg);
    }
    at += length;
  }
}

function connect() {
  if (socket || !active || !access || !access.view) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  setStatus('Connecting', 'wait');
  const ws = new WebSocket(proto + '//' + location.host + lvUrl('/api/liveview/ws'));
  socket = ws;
  ws.binaryType = 'arraybuffer';
  ws.addEventListener('close', (event) => {
    if (socket !== ws) return;
    socket = null;
    if (headed) { headed = null; paintDims(); }
    if (!kept) queueSection(async () => clearSections()); // (else what's kept here stays, until it's heard what has changed)
    failPending();
    setControls(false);
    if (!active) return;
    // its hours for the week are used up (src/usage/): trying again would only hear the same
    if (event.code === 4430) { setStatus('Liveview’s hours for this week are used up. See Admin → Usage.', 'off'); return; }
    setStatus(event.code === 4429 ? 'Too many pages are watching' : 'Reconnecting', 'wait');
    // the server may have gone, or the key may have been replaced: find out which before trying again
    retryLater();
  });
  ws.addEventListener('message', (event) => {
    if (socket !== ws) return;
    if (event.data instanceof ArrayBuffer) { readBatch(event.data); return; }
    // text is from the relay itself
    let msg;
    try { msg = JSON.parse(event.data); } catch (error) { return; }
    if (!msg) return;
    if (msg.type === 'relay' && msg.state === 'waiting') {
      setStatus('Waking the server', 'wait');
    } else if (msg.type === 'relay' && msg.state === 'up') {
      setStatus('Live', 'up');
      retryDelay = 2000;
      lastCameraSent = { t: 0, x: NaN, y: NaN, z: NaN, dim: '' };
      worldShown = true; // what the mod takes a new viewer to be doing
      for (const stream of Object.values(streams)) stream.begin();
      modKeeps = false;
      told = new Set();
      ws.send(JSON.stringify({ type: 'cache' }));
      // Ask for terrain right away rather than on the first rendered frame (a background tab may not render for a while).
      const first = [...players.values()].find((p) => Number.isFinite(p.x));
      if (!cameraPlaced && first) flyTo(first); else if (cameraPlaced) sendCamera(true);
      tellView();
      if (inventoryUuid) ws.send(JSON.stringify({ type: 'subscribe_inventory', uuid: inventoryUuid }));
      // controls that were on before a reconnect come back on; a page that has just opened starts with them off
      if (controlsWanted) armControls(true);
    } else if (msg.type === 'armed') {
      onArmed(msg);
    }
  });
}

// One message from the server mod.
function onServerMessage(msg) {
  if (msg.type === 'hello' && msg.view) {
    view = msg.view;
    DEMO?.onHello(msg);
    modKeeps = !!kept && Number(msg.keeps) >= 1;
    lookAround(true);
    itemMoves = Number(msg.itemMoves) || 1;
    applySky();
    paintSettings();
  } else if (msg.type === 'status') {
    lastStatus = msg;
    paintDims();
    syncSkyClock(msg);
    DEMO?.onStatus(msg);
    if (controlsOn && msg.control !== true) {
      // not switched off here: a new control key was made in game, or controls were turned off in the mod's settings
      controlsWanted = false;
      toast('The server switched controls off. You’re back to watching only.', true);
    }
    setCommandsOff(msg.commandsAllowed === false);
    setControls(msg.control === true);
    applyLighting();
    // Nobody online to start beside: start over the world spawn, looking a little down, rather than wherever
    // the camera's zero happens to be (often inside a hill).
    if (!cameraPlaced && !players.size) {
      const s = msg.spawn;
      if (s && Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z)) {
        if (s.dimension) setCameraDimension(s.dimension, false);
        camera.position.set(s.x + 0.5, s.y + 9, s.z + 12.5);
        yaw = 0; pitch = -0.45;
      }
      cameraPlaced = true;
      sendCamera(true);
    }
  } else if (msg.type === 'dimensions' && Array.isArray(msg.ids)) {
    toldDims = msg.ids.filter((id) => typeof id === 'string');
    for (const dim of spots.keys()) if (!toldDims.includes(dim)) spots.delete(dim); // a world made again under its name is another world
    paintDims();
  } else if (msg.type === 'arrive') {
    onArrive(msg);
  } else if (msg.type === 'atlas') {
    banner.hidden = true;
    queueSection(() => loadAtlas(msg).catch((error) => { terrainEl.textContent = 'The textures didn’t load'; showBanner('The game’s textures didn’t load (' + error.message + ').'); }));
  } else if (msg.type === 'assets_error') {
    terrainEl.textContent = 'Terrain is off';
    showNotice('Terrain is off: ' + (msg.message || 'the game’s textures are unavailable') + '.', 'Players and the log still update.');
  } else if (msg.type === 'window') {
    queueSection(async () => handleWindow(msg));
  } else if (msg.type === 'same') {
    queueSection(() => onSame(msg));
    return;
  } else if (msg.type === 'players' && Array.isArray(msg.players)) {
    players.clear();
    hear('p', msg, true);
    for (const player of msg.players) remember(player);
    // Only the first player list places the camera (next to whoever is online, else where it is). After that the
    // camera never moves on its own: players joining later do not pull it to them.
    if (!cameraPlaced) {
      const first = [...players.values()].find((p) => Number.isFinite(p.x));
      if (first) flyTo(first); // with nobody online, the status message that follows places it over the spawn
    }
  } else if (msg.type === 'player_deltas' && Array.isArray(msg.players)) {
    hear('p', msg);
    for (const delta of msg.players) merge(delta);
  } else if (msg.type === 'player_remove' && Array.isArray(msg.uuids)) {
    for (const uuid of msg.uuids) { DEMO?.onGone(players.get(uuid), following === uuid); players.delete(uuid); }
  } else if (msg.type === 'inventory' && typeof msg.uuid === 'string') {
    if (msg.uuid !== inventoryUuid) return;
    slots.clear(); slotsSaid = null;
    inventoryUnavailable = !!msg.unavailable;
    applySlots(msg.slots);
    if (settleScreen(['p', 'e'])) paintScreen();
  } else if (msg.type === 'inventory_delta' && typeof msg.uuid === 'string') {
    if (msg.uuid !== inventoryUuid) return;
    inventoryUnavailable = false;
    applySlots(msg.slots);
    if (settleScreen(['p', 'e'])) paintScreen();
  } else if (msg.type === 'entities' && Array.isArray(msg.entities)) {
    entities.clear();
    hear('e', msg, true);
    for (const entity of msg.entities) rememberEntity(entity);
    setThrottled(false);
  } else if (msg.type === 'entity_deltas') {
    hear('e', msg);
    if (Array.isArray(msg.entities)) for (const delta of msg.entities) mergeEntity(delta);
    if (Array.isArray(msg.removed)) for (const id of msg.removed) entities.delete(id);
    setThrottled(msg.throttled === true);
  } else if (msg.type === 'action') {
    const fresh = typeof msg.id !== 'number' || !seenActions.has(msg.id);
    addAction(msg);
    if (fresh) pushChat(chatSegmentsFor(msg), msg.time);
  } else if (msg.type === 'command_result') {
    onCommandResult(msg);
    return;
  } else if (msg.type === 'portal') {
    onPortal(msg);
    return;
  } else if (msg.type === 'container_result') {
    onContainerResult(msg);
  } else if (msg.type === 'container') {
    onContainer(msg);
    return;
  } else if (msg.type === 'particles') {
    if (mapVisible()) spawnServerParticles(msg.p);
    return;
  }
  schedulePaint();
}

function showBanner(text) { banner.textContent = text; banner.hidden = false; }
function showNotice(strong, rest) {
  const el = $('notice');
  el.replaceChildren(document.createTextNode(strong + ' '), Object.assign(document.createElement('span'), { textContent: rest || '' }));
  el.hidden = false;
}
function remember(player) { if (player && typeof player.uuid === 'string') { players.set(player.uuid, player); recordSample('p:' + player.uuid, player); } }
function rememberEntity(entity) { if (entity && typeof entity.id === 'number') { entities.set(entity.id, entity); recordSample('e:' + entity.id, entity); } }
function mergeEntity(delta) {
  if (!delta || typeof delta.id !== 'number') return;
  const current = entities.get(delta.id) || { id: delta.id };
  Object.assign(current, delta);
  entities.set(delta.id, current);
  recordSample('e:' + delta.id, current);
}
function merge(delta) {
  if (!delta || typeof delta.uuid !== 'string') return;
  const current = players.get(delta.uuid) || { uuid: delta.uuid };
  Object.assign(current, delta);
  players.set(delta.uuid, current);
  recordSample('p:' + delta.uuid, current);
}
function setThrottled(on) { throttleEl.hidden = !on; }
// What's in the slots, as text to compare: worked out again only when some have come (slot rows are replaced whole, never changed).
let slotsSaid = null;
function slotsSig() {
  return slotsSaid ??= [...slots.values()].map((x) => x.slot + x.item + x.count + (x.skull || x.skullName || '') + JSON.stringify(x.tooltip || '') + (x.foil ? 'f' : '')).join('|');
}
function applySlots(rows) {
  slotsSaid = null;
  if (!Array.isArray(rows)) return;
  for (const slot of rows) {
    if (!slot || typeof slot.slot !== 'number') continue;
    if (!slot.item || slot.item === 'minecraft:air' || slot.count === 0) slots.delete(slot.slot);
    else slots.set(slot.slot, slot);
  }
}

// ---------- routing ----------
// #/live (the world), #/live/players, #/live/player/<uuid>, #/live/log, #/live/console
const liveHash = (path) => '#/live' + (path ? '/' + path : '');
function route() {
  const parts = location.hash.replace(/^#\/live\/?/, '').split('/');
  let name = DEMO ? 'map' : parts[0] || 'map';
  if (name === 'player' && parts[1]) {
    subscribe(parts[1]);
  } else if (!['map', 'players', 'log', 'console'].includes(name)) {
    name = 'map';
  }
  currentView = name;
  if (name !== 'map' && screen) closeScreen();
  for (const section of root.querySelectorAll('[data-view]')) section.hidden = section.dataset.view !== name;
  const tab = name === 'player' ? 'players' : name;
  for (const link of root.querySelectorAll('[data-tab]')) link.setAttribute('aria-selected', String(link.dataset.tab === tab));
  if (name === 'log') { unseen = 0; paintBadge(); }
  if (name === 'map') requestAnimationFrame(resize);
  if (name === 'console' && controlsOn) $('cmd').focus();
  tellView();
  paintAll();
}

function subscribe(uuid) {
  if (inventoryUuid === uuid) return;
  selected = uuid;
  inventoryUuid = uuid;
  slots.clear(); slotsSaid = null;
  inventoryUnavailable = false;
  if (REWIND) DEMO.inventory(uuid);
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'subscribe_inventory', uuid }));
}

// Clicking a player in the 3D view or the map's list: follow them and load their inventory.
function selectPlayer(uuid) {
  subscribe(uuid);
  flyTo(players.get(uuid));
  schedulePaint();
}

// ---------- painting ----------
let paintQueued = false;
// Something arrives nearly every frame, and what's painted here is the lists and numbers around the world: a few times a second does. An
// open inventory is painted right away.
const PAINT_MS = 200;
let paintedAt = -Infinity;
function schedulePaint() {
  if (paintQueued) return;
  paintQueued = true;
  const wait = screen || currentView !== 'map' ? 0 : paintedAt + PAINT_MS - performance.now();
  const paint = () => requestAnimationFrame(() => { paintQueued = false; paintedAt = performance.now(); paintAll(); });
  if (wait > 0) setTimeout(paint, wait); else paint();
}
function paintAll() {
  if (DEMO) DEMO.paint(); else paintStats();
  paintSide(false);
  if (screen && screen.kind === 'whose') paintWhose();
  else if (screen && (screen.kind !== 'container' || screen.view)) {
    const sig = (atlas.ready ? atlas.url : '') + files.ready + inventoryUnavailable + controlsOn + slotsSig() + (players.get(screen.uuid || screen.player) || {}).selectedSlot;
    if (sig !== screen.sig) { screen.sig = sig; paintScreen(); }
  }
  if (currentView === 'map' && !DEMO) { paintPlayerTable($('map-players'), true); paintFeedMini(); }
  if (currentView === 'players') paintPlayerTable($('players-table'), false);
  if (currentView === 'player') paintPlayer();
  if (currentView === 'log') paintLog();
}

function setText(id, text) { const el = $(id); if (el.textContent !== text) el.textContent = text; }

function paintStats() {
  const online = players.size;
  setText('s-online', String(online));
  setText('s-online-c', online === 1 ? 'player on the server' : 'players on the server');
  setText('s-viewers-c', lastStatus && lastStatus.viewers === 1 ? 'page watching (this one)' : 'pages watching');
  let mobs = 0;
  for (const e of entities.values()) if (e.dimension === cameraDim) mobs++;
  setText('s-mobs', String(mobs));
  if (lastStatus) {
    setText('s-viewers', String(lastStatus.viewers));
    const mspt = Number(lastStatus.mspt);
    setText('s-mspt', mspt >= 0 ? mspt.toFixed(1) : '–');
    setText('s-mspt-c', mspt < 0 ? 'appears once the server has ticked' : mspt > 50 ? 'over 50, the server is lagging' : 'ms per tick, 50 is the limit');
  }
  setText('online-sub', online ? String(online) : '');
  setText('players-sub', online ? String(online) : '');
}

const DIM_NAMES = { 'minecraft:overworld': 'Overworld', 'minecraft:the_nether': 'Nether', 'minecraft:the_end': 'End' };
const dimName = (id) => DIM_NAMES[id] || (id || '').replace(/^minecraft:/, '').replace(/_/g, ' ');
const theDim = (id) => (id in DIM_NAMES ? 'the ' : '') + dimName(id);
const sortedPlayers = () => [...players.values()].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

// The rows are only made again when who's on changes. What changes as they play (where they are, their health) is written into the
// rows that are there: someone running changes it several times a second, and a row that's replaced under the mouse swallows the click.
const paintedTables = new Map(); // host -> { sig, cells: uuid -> its cells }
function fillPlayerRow(cells, p) {
  const say = (cell, text) => { if (cell && cell.textContent !== text) cell.textContent = text; };
  say(cells.where, dimName(p.dimension));
  say(cells.pos, [p.x, p.y, p.z].map((v) => Number.isFinite(v) ? Math.round(v) : '–').join(', '));
  say(cells.hp, Number.isFinite(p.health) ? (p.health / 2).toFixed(1) + ' ♥' : '–');
  say(cells.mode, cap(p.gameMode || '–'));
}
function paintPlayerTable(host, compact) {
  const rows = sortedPlayers();
  const sig = faceVersion + '|' + rows.map((p) => [p.uuid, p.name, p.skin].join(',')).join('|');
  const painted = paintedTables.get(host);
  if (painted && painted.sig === sig) {
    for (const p of rows) fillPlayerRow(painted.cells.get(p.uuid), p);
    return;
  }
  const made = new Map();
  paintedTables.set(host, { sig, cells: made });
  if (!rows.length) {
    host.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Nobody is online. Players appear here as soon as they join.' }));
    return;
  }
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  const columns = compact ? ['Player', 'Where', 'Health'] : ['Player', 'Where', 'Position', 'Health', 'Game mode'];
  for (const c of columns) {
    const th = document.createElement('th');
    th.textContent = c;
    if (c === 'Health') th.className = 'num';
    if (c === 'Position') th.className = 'num hide-sm';
    head.append(th);
  }
  const body = table.createTBody();
  for (const p of rows) {
    const tr = body.insertRow();
    tr.className = 'link';
    tr.tabIndex = 0;
    const open = () => {
      if (compact) selectPlayer(p.uuid);
      else location.hash = liveHash('player/' + p.uuid);
    };
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    const who = tr.insertCell();
    who.append(whoEl(p));
    if (compact) {
      const link = document.createElement('a');
      link.href = liveHash('player/' + p.uuid);
      link.textContent = 'Details';
      link.className = 'lv-details';
      link.addEventListener('click', (e) => e.stopPropagation());
      who.firstChild.append(link);
    }
    const cells = { where: tr.insertCell() };
    if (!compact) {
      cells.pos = tr.insertCell();
      cells.pos.className = 'num muted hide-sm';
    }
    cells.hp = tr.insertCell();
    cells.hp.className = 'num';
    if (!compact) cells.mode = tr.insertCell();
    fillPlayerRow(cells, p);
    made.set(p.uuid, cells);
  }
  host.replaceChildren(table);
}

function whoEl(p) {
  const wrap = document.createElement('div');
  wrap.className = 'pname';
  wrap.append(faceCanvas(p, 'lv-face'), Object.assign(document.createElement('span'), { className: 'lv-name', textContent: p.name || p.uuid.slice(0, 8) }));
  return wrap;
}

// Faces come from the real skin: the 8x8 face at (8, 8) with the hat layer at (40, 8) on top.
const skinImages = new Map();
let faceVersion = 0;
function skinImage(p) {
  const key = p && p.skin ? p.skin : defaultSkinKey(p);
  if (!key) return null;
  if (skinImages.has(key)) return skinImages.get(key);
  let image = null;
  if (p && p.skin) {
    image = new Image();
    image.onload = () => { faceVersion++; schedulePaint(); };
    image.src = lvImg(p.skin);
  } else if (atlas.ready) {
    const r = atlasRect(key);
    if (r) image = cropAtlas(r, 64, 64);
  }
  if (image) skinImages.set(key, image);
  return image;
}
function defaultSkinKey(p) {
  if (!atlas.ready || !atlas.meta.playerSkins) return null;
  return atlas.meta.playerSkins[p && p.skinModel === 'slim' ? 'slim' : 'wide'];
}
function drawFace(target, p) {
  const ctx = target.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, target.width, target.height);
  const img = skinImage(p);
  const ready = img && (img instanceof HTMLCanvasElement || (img.complete && img.naturalWidth));
  if (!ready) return;
  const s = target.width / 8;
  ctx.drawImage(img, 8, 8, 8, 8, 0, 0, 8 * s, 8 * s);
  ctx.drawImage(img, 40, 8, 8, 8, 0, 0, 8 * s, 8 * s);
}
function faceCanvas(p, className) {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 8;
  c.className = className;
  drawFace(c, p);
  return c;
}

function paintFeedMini() {
  const host = $('feed-mini');
  const recent = actions.slice(-9).reverse();
  const sig = recent.map((a) => a.id).join(',');
  if (host.dataset.sig === sig) return;
  host.dataset.sig = sig;
  if (!recent.length) { host.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Nothing has happened yet.' })); return; }
  host.replaceChildren(...recent.map((a) => {
    const row = document.createElement('div');
    row.className = 'lv-feed-row';
    const time = document.createElement('time');
    time.textContent = clock(a.time);
    const text = document.createElement('div');
    text.className = 'log-msg';
    text.textContent = describe(a);
    row.append(time, text);
    return row;
  }));
}

// ---------- action log ----------
let unseen = 0;
let logFilter = 'all';
const FILTERS = {
  all: () => true,
  chat: (a) => a.kind === 'chat',
  blocks: (a) => a.kind === 'block_break' || a.kind === 'block_place',
  combat: (a) => a.kind === 'attack' || a.kind === 'death',
  joins: (a) => a.kind === 'join' || a.kind === 'leave' || a.kind === 'dimension_change'
};
const KIND_LABEL = { chat: 'Chat', block_break: 'Broke', block_place: 'Placed', attack: 'Attack', death: 'Death', join: 'Joined', leave: 'Left', dimension_change: 'Travel', item_use: 'Used', system_message: 'Server' };

function addAction(msg) {
  if (typeof msg.id === 'number') {
    if (seenActions.has(msg.id)) return;
    seenActions.add(msg.id);
  }
  msg.time = typeof msg.time === 'number' ? msg.time : clockNow();
  actions.push(msg);
  if (actions.length > 1000) actions.splice(0, actions.length - 1000);
  if (currentView !== 'log' && (msg.kind === 'chat' || msg.kind === 'death')) { unseen++; paintBadge(); }
}
function paintBadge() {
  const badge = $('log-badge');
  badge.hidden = unseen === 0;
  badge.textContent = unseen > 99 ? '99+' : String(unseen);
}

function actorName(a) {
  const p = a.actor ? players.get(a.actor) : null;
  return p && p.name ? p.name : a.actor ? a.actor.slice(0, 8) : '';
}
function describe(a) {
  const who = actorName(a);
  const target = prettyId(a.target || '');
  switch (a.kind) {
    case 'chat': return (who ? who + ': ' : '') + (a.message || '');
    case 'block_break': return who + ' broke ' + target;
    case 'block_place': return who + ' placed ' + target;
    case 'attack': return who + ' attacked ' + (target || 'something');
    case 'item_use': return who + ' used ' + target;
    case 'death': return a.message || who + ' died';
    case 'join': return who + ' joined';
    case 'leave': return who + ' left';
    case 'dimension_change': return who + ' went to ' + dimName(a.target || a.dimension);
    default: return a.message || [who, target].filter(Boolean).join(' ');
  }
}

let logSig = '';
function paintLog() {
  const host = $('log-table');
  const rows = actions.filter(FILTERS[logFilter]).slice(-300).reverse();
  const sig = logFilter + rows.length + (rows[0] ? rows[0].id : '');
  if (sig === logSig && host.childElementCount) return;
  logSig = sig;
  if (!rows.length) {
    host.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty', textContent: logFilter === 'all' ? 'Nothing has happened since you opened this page.' : 'Nothing of this kind yet.' }));
    return;
  }
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const [label, cls] of [['Time', ''], ['What', ''], ['Detail', ''], ['Where', 'num hide-sm']]) {
    const th = document.createElement('th'); th.textContent = label; th.className = cls; head.append(th);
  }
  const body = table.createTBody();
  for (const a of rows) {
    const tr = body.insertRow();
    const t = tr.insertCell(); t.className = 'lv-time muted'; t.textContent = clock(a.time);
    const k = tr.insertCell();
    const kind = document.createElement('span');
    const group = a.kind === 'join' ? 'join' : a.kind === 'leave' ? 'leave' : a.kind;
    kind.className = 'lv-kind ' + group;
    kind.textContent = KIND_LABEL[a.kind] || cap(String(a.kind || 'event'));
    k.append(kind);
    const d = tr.insertCell(); d.className = 'log-msg'; d.textContent = describe(a);
    const w = tr.insertCell(); w.className = 'num muted hide-sm';
    w.textContent = typeof a.x === 'number' ? a.x + ', ' + a.y + ', ' + a.z : '';
  }
  host.replaceChildren(table);
}
for (const button of root.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => { logFilter = button.dataset.filter; paintFilters(); paintLog(); });
}
function paintFilters() {
  for (const button of root.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', String(button.dataset.filter === logFilter));
}
paintFilters();

// ---------- player page ----------
let playerSig = '';
function paintPlayer() {
  const p = selected ? players.get(selected) : null;
  if (!p) {
    setText('p-name', 'Player not online');
    setText('p-where', 'They left the server.');
    $('p-stats').hidden = true;
    $('p-inv').replaceChildren();
    $('p-ender').replaceChildren();
    return;
  }
  setText('p-name', p.name || p.uuid);
  setText('p-where', 'In the ' + dimName(p.dimension) + (p.gameMode ? ', ' + p.gameMode : ''));
  $('p-stats').hidden = false;
  $('p-stats').href = '#/player/' + p.uuid;
  drawFace($('p-face'), p);
  const hp = Number(p.health), max = Number(p.maxHealth) || 20;
  setText('p-health', Number.isFinite(hp) ? (hp / 2).toFixed(1) + ' / ' + (max / 2) : '–');
  $('p-health-bar').style.width = Number.isFinite(hp) ? Math.max(0, Math.min(100, hp / max * 100)) + '%' : '0';
  const food = Number(p.hunger);
  setText('p-food', Number.isFinite(food) ? food + ' / 20' : '–');
  $('p-food-bar').style.width = Number.isFinite(food) ? Math.max(0, Math.min(100, food / 20 * 100)) + '%' : '0';
  setText('p-mode', cap(p.gameMode || '–'));
  setText('p-held', p.heldItem && p.heldItem !== 'minecraft:air' ? 'Holding ' + prettyId(p.heldItem) : 'Holding nothing');
  setText('p-pos', [p.x, p.y, p.z].map((v) => Number.isFinite(v) ? Math.round(v) : '–').join(', '));
  setText('p-dim', dimName(p.dimension));
  for (const b of root.querySelectorAll('#lv-p-modes [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === p.gameMode));
  paintTpTargets(p);
  const sig = (atlas.ready ? atlas.url : '') + files.ready + inventoryUnavailable + p.selectedSlot + lookKey(p.look) + [...slots.values()].map((s) => s.slot + s.item + s.count + (s.skull || s.skullName || '') + JSON.stringify(s.tooltip || '') + (s.foil ? 'f' : '')).join('|');
  if (sig === playerSig && $('p-inv').childElementCount) return;
  playerSig = sig;
  paintInventory(p);
}

function paintTpTargets(p) {
  const select = $('p-tp-target');
  const others = sortedPlayers().filter((o) => o.uuid !== p.uuid);
  const sig = others.map((o) => o.uuid).join(',');
  if (select.dataset.sig === sig) return;
  select.dataset.sig = sig;
  const keep = select.value;
  select.replaceChildren(...(others.length ? others.map((o) => new Option('To ' + (o.name || o.uuid.slice(0, 8)), o.name || o.uuid)) : [new Option('No other players', '')]));
  if ([...select.options].some((o) => o.value === keep)) select.value = keep;
}

function paintInventory(p) {
  const host = $('p-inv');
  if (inventoryUnavailable) {
    host.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'This inventory is hidden: the player left the server.' }));
    $('p-ender').replaceChildren();
    return;
  }
  host.replaceChildren(inventoryScreen(p, slots));
  $('p-ender').replaceChildren(chestScreen(plain('Ender Chest'), 3, [...slots.values()], 100));
}

function itemIconKey(item) {
  if (!atlas.ready) return null;
  const colon = item.indexOf(':');
  const ns = colon >= 0 ? item.slice(0, colon) : 'minecraft';
  const path = colon >= 0 ? item.slice(colon + 1) : item;
  for (const key of [ns + ':item/' + path, ns + ':block/' + path, ns + ':block/' + path + '_front', ns + ':block/' + path + '_side']) {
    if (atlasRect(key)) return key;
  }
  return null;
}

function itemIcon(item) {
  if (!atlas.ready) return null;
  const colon = item.indexOf(':');
  const ns = colon >= 0 ? item.slice(0, colon) : 'minecraft';
  const path = colon >= 0 ? item.slice(colon + 1) : item;
  return atlasRect(ns + ':item/' + path) || atlasRect(ns + ':block/' + path) || atlasRect(ns + ':block/' + path + '_front') || atlasRect(ns + ':block/' + path + '_side');
}

function slotEl(index, ghost) {
  const el = document.createElement('div');
  el.className = 'slot';
  const slot = slots.get(index);
  const count = slot && slot.count ? slot.count : 0;
  if (!count) {
    if (ghost) el.append(Object.assign(document.createElement('span'), { className: 'ghost', textContent: ghost }));
    if (ghost) el.title = ghost + ': empty';
    return el;
  }
  el.title = (slot.customName ? '"' + slot.customName + '" ' : '') + prettyId(slot.item) + (count > 1 ? ' x' + count : '');
  if (slot.customName) el.classList.add('named');
  const rect = itemIcon(slot.item);
  if (rect) {
    const size = Math.min(rect.w, 16);
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    c.getContext('2d').drawImage(atlas.canvas, rect.u, rect.v, size, size, 0, 0, size, size);
    el.append(c);
  } else {
    el.append(Object.assign(document.createElement('span'), { className: 'txt', textContent: prettyId(slot.item) }));
  }
  if (count > 1) el.append(Object.assign(document.createElement('span'), { className: 'n', textContent: String(count) }));
  return el;
}

// ---------- controls: running commands and moving items ----------
// Watching never changes the world. Controls do, so they're a second step. The account enters the server's
// control key once (an operator makes it in game with /liveview key control); the dashboard remembers that.
// Even then controls are off each time this page opens, until they're switched on with the button at the top,
// and nothing here switches them on by itself: an action that needs them says so instead.
const controlPill = $('control-pill'), controlLabel = $('control-label');
let controlsOn = false;
let controlsWanted = false; // switched on in this visit, so a reconnect brings them back
// Whether the server takes console commands from here (liveview_commands in the mod's config, 2.35.0: off unless its owner
// turned them on). A mod from before that doesn't say, and takes them with controls on. Moving items needs only controls.
let commandsOff = false;
const COMMANDS_OFF = 'Console commands are off on this server. To allow them, set liveview_control=true and liveview_commands=true in the mod’s config file.';
function setCommandsOff(off) {
  if (commandsOff === off) return;
  commandsOff = off;
  root.classList.toggle('lv-commands-off', off); // swaps the console and the player buttons for a note
  sideSig = '';
  schedulePaint();
}
function setControls(on) {
  if (controlsOn === on && controlPill.dataset.init) return;
  controlPill.dataset.init = '1';
  controlsOn = on;
  controlPill.setAttribute('aria-pressed', String(on));
  controlLabel.textContent = on ? 'Controls on' : 'Watching only';
  controlPill.title = on
    ? 'What you do here changes the world. Click to go back to watching only.'
    : 'You’re only watching: nothing you do here changes the world. Click to turn on controls.';
  // everything that needs controls is shown or swapped for a note by this one class
  root.classList.toggle('lv-controls-on', on);
  sideSig = '';
  schedulePaint();
}
controlPill.addEventListener('click', async () => {
  if (controlsOn) {
    controlsWanted = false;
    await armControls(false);
    toast('Back to watching only.');
  } else {
    await turnOnControls();
  }
});
for (const button of root.querySelectorAll('[data-controls-on]')) button.addEventListener('click', () => turnOnControls());

// The relay answers { type: 'armed', on, reason? } to { type: 'arm', on }.
let armWaiters = [];
function armControls(on) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.resolve({ on: false, reason: 'offline' });
  socket.send(JSON.stringify({ type: 'arm', on }));
  return new Promise((resolve) => {
    armWaiters.push(resolve);
    setTimeout(() => resolve({ on: false, reason: 'offline' }), 6000);
  });
}
function onArmed(msg) {
  const waiters = armWaiters; armWaiters = [];
  for (const w of waiters) w({ on: msg.on === true, reason: msg.reason || null });
  if (msg.on !== true) controlsWanted = false;
  // the mod confirms with its next status message; this just makes the button answer at once
  if (lastStatus && lastStatus.controlAllowed === false) return;
  setControls(msg.on === true);
}

async function turnOnControls() {
  if (controlsOn) return true;
  if (!socket || socket.readyState !== WebSocket.OPEN) { toast('Not connected to the server yet.', true); return false; }
  // which keys exist, and whether this account has entered them, may have changed since the page opened
  try {
    const fresh = await fetchAccess();
    if (fresh && fresh.server) access = fresh;
  } catch (error) { /* what was known before will do */ }
  if (access && access.may_control === false) {
    toast('This account isn’t allowed controls. An owner or admin of this server can allow them under Admin, then Roles.', true);
    return false;
  }
  if (lastStatus && lastStatus.controlAllowed === false) {
    toast('Controls are off on this server. To allow them, set liveview_control=true in the mod’s config file.', true);
    return false;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!access.control && !(await askControlKey())) return false;
    const r = await armControls(true);
    if (r.on) {
      controlsWanted = true;
      toast(commandsOff ? 'Controls are on. Moving items now changes the world. Console commands are off on this server.' : 'Controls are on. Commands and item moves now change the world.');
      return true;
    }
    if (r.reason === 'not_allowed') { toast('This account isn’t allowed controls. An owner or admin of this server can allow them under Admin, then Roles.', true); return false; }
    if (r.reason !== 'locked') { toast('Controls couldn’t be turned on: the server didn’t answer.', true); return false; }
    access.control = false; // the control key was replaced since this account entered it
  }
  return false;
}

// The server refused something because controls aren't on there (say, the control key was just replaced).
function noteLocked() {
  controlsWanted = false;
  setControls(false);
  toast('Controls are off. Turn them on to change anything.', true);
}

const keyDialog = $('unlock');
let keyWaiters = [];
function askControlKey() {
  $('unlock-error').textContent = access && access.server && !access.server.keys.control
    ? 'No control key has been made yet. An operator runs /liveview key control in game first.' : '';
  if (!keyDialog.open) keyDialog.showModal();
  $('control-key').focus();
  return new Promise((resolve) => keyWaiters.push(resolve));
}
function finishKey(ok) {
  if (keyDialog.open) keyDialog.close();
  const waiters = keyWaiters; keyWaiters = [];
  for (const w of waiters) w(ok);
}
$('unlock-cancel').addEventListener('click', () => finishKey(false));
keyDialog.addEventListener('cancel', () => finishKey(false));
$('unlock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const field = $('control-key');
  const key = field.value.trim();
  if (!key) return;
  $('unlock-enter').disabled = true;
  const r = await enterKey('control', key);
  $('unlock-enter').disabled = false;
  if (!r.ok) { $('unlock-error').textContent = r.message; field.select(); return; }
  field.value = '';
  access.control = r.control;
  access.server.keys.control = true;
  if (!r.control) { $('unlock-error').textContent = 'The key was right, but the server has controls turned off.'; return; }
  finishKey(true);
});

// Commands travel over the view's own connection: { type: 'command', id, command } is answered with
// { type: 'command_result', id, ok, lines } (or locked: true when controls aren't on at the server).
let commandSeq = 0;
const commandWaiters = new Map();
function onCommandResult(msg) {
  const done = commandWaiters.get(msg.id);
  if (!done) return;
  commandWaiters.delete(msg.id);
  done(msg);
}
function failPending() {
  for (const done of commandWaiters.values()) done(null);
  commandWaiters.clear();
  const waiters = armWaiters; armWaiters = [];
  for (const w of waiters) w({ on: false, reason: 'offline' });
}

// Runs one command as the server console; returns { ok, lines } or null. Needs controls on: it never turns them on.
async function runCommand(command, { quiet = false } = {}) {
  if (commandsOff) { toast(COMMANDS_OFF, true); return null; }
  if (!controlsOn) { toast('That changes the world: turn on controls first.', true); return null; }
  if (!socket || socket.readyState !== WebSocket.OPEN) { toast('Not connected to the server.', true); return null; }
  const id = ++commandSeq;
  const result = await new Promise((resolve) => {
    commandWaiters.set(id, resolve);
    setTimeout(() => { if (commandWaiters.delete(id)) resolve(null); }, 15000);
    socket.send(JSON.stringify({ type: 'command', id, command }));
  });
  if (!result) { toast('The server didn’t answer.', true); return null; }
  if (result.locked) { noteLocked(); return null; }
  logConsole(command, result);
  if (!quiet) toast((result.lines && result.lines.length ? result.lines.join(' ') : result.ok ? 'Done.' : 'The command failed.'), !result.ok);
  return result;
}

// Player names are [A-Za-z0-9_]{3,16}; anything else is refused rather than quoted into a command.
function safeName(p) {
  const name = p && p.name;
  return name && /^[A-Za-z0-9_]{1,16}$/.test(name) ? name : null;
}

const confirmTimers = new WeakMap();
function confirmed(button, label) {
  if (button.classList.contains('armed')) {
    button.classList.remove('armed');
    button.textContent = button.dataset.label;
    clearTimeout(confirmTimers.get(button));
    return true;
  }
  button.dataset.label = button.textContent;
  button.classList.add('armed');
  button.textContent = label;
  confirmTimers.set(button, setTimeout(() => { button.classList.remove('armed'); button.textContent = button.dataset.label; }, 4000));
  return false;
}

for (const button of root.querySelectorAll('[data-act]')) {
  button.addEventListener('click', async () => {
    const p = selected ? players.get(selected) : null;
    const act = button.dataset.act;
    if (act === 'view') { location.hash = liveHash(''); selectPlayer(selected); return; }
    if (act === 'follow') { if (selected && players.has(selected)) { location.hash = liveHash(''); startFollow(selected, 'first'); } return; }
    if (act === 'items' || act === 'ender-items') {
      if (!selected || !players.has(selected)) { toast('This player is not online.', true); return; }
      const uuid = selected;
      location.hash = liveHash('');
      requestAnimationFrame(() => openInventory(uuid, act === 'ender-items'));
      return;
    }
    const name = safeName(p);
    if (!name) { toast('This player is not online.', true); return; }
    let command = null;
    if (act === 'tp-camera') {
      const c = camera.position;
      command = 'execute in ' + cameraDim + ' run tp ' + name + ' ' + c.x.toFixed(2) + ' ' + c.y.toFixed(2) + ' ' + c.z.toFixed(2);
    } else if (act === 'tp-player') {
      const target = $('p-tp-target').value;
      if (!/^[A-Za-z0-9_]{1,16}$/.test(target)) { toast('Pick another online player first.', true); return; }
      command = 'tp ' + name + ' ' + target;
    } else if (act === 'heal') command = 'effect give ' + name + ' minecraft:instant_health 1 10 true';
    else if (act === 'feed') command = 'effect give ' + name + ' minecraft:saturation 1 20 true';
    else if (act === 'clear-effects') command = 'effect clear ' + name;
    else if (act === 'kick') { if (!confirmed(button, 'Click again to kick')) return; command = 'kick ' + name + ' Kicked by an admin'; }
    else if (act === 'kill') { if (!confirmed(button, 'Click again to kill')) return; command = 'kill ' + name; }
    else if (act === 'clear-inv') { if (!confirmed(button, 'Click again to clear')) return; command = 'clear ' + name; }
    if (command) runCommand(command);
  });
}
for (const button of root.querySelectorAll('#lv-p-modes [data-mode]')) {
  button.addEventListener('click', () => {
    const name = safeName(selected ? players.get(selected) : null);
    if (!name) { toast('This player is not online.', true); return; }
    runCommand('gamemode ' + button.dataset.mode + ' ' + name);
  });
}

// ---------- console ----------
const cmdHistory = [];
let historyAt = 0;
function logConsole(command, result) {
  const out = $('console-out');
  if (out.firstElementChild && out.firstElementChild.classList.contains('lv-console-hint')) out.replaceChildren();
  out.append(Object.assign(document.createElement('div'), { className: 'lv-cmd', textContent: '/' + command }));
  const lines = result.lines && result.lines.length ? result.lines : [result.ok ? 'Done.' : 'The command failed.'];
  for (const line of lines) out.append(Object.assign(document.createElement('div'), { className: 'lv-out' + (result.ok ? '' : ' bad'), textContent: line }));
  while (out.childElementCount > 600) out.firstElementChild.remove();
  out.scrollTop = out.scrollHeight;
}
$('cmd-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('cmd');
  const command = input.value.trim().replace(/^\//, '');
  if (!command) return;
  cmdHistory.push(command);
  historyAt = cmdHistory.length;
  input.value = '';
  await runCommand(command, { quiet: true });
  input.focus();
});
$('cmd').addEventListener('keydown', (event) => {
  if (event.key === 'ArrowUp' && historyAt > 0) { historyAt--; event.target.value = cmdHistory[historyAt]; event.preventDefault(); }
  if (event.key === 'ArrowDown') { historyAt = Math.min(cmdHistory.length, historyAt + 1); event.target.value = cmdHistory[historyAt] || ''; event.preventDefault(); }
});

// ---------- in-world chat (T, Enter or /), like the game's chat HUD ----------
const chatLines = $('chat-lines'), chatForm = $('chat-form'), chatInput = $('chat-input');
const chatHistory = [];
let chatHistoryAt = 0;
let chatOpen = false;
// The game's chat HUD (ChatComponent): lines wrap at the chat width (320 GUI pixels), each line is 9 pixels tall
// with a half-black background across the whole chat width, the text starts 4 pixels in, and a line fades out
// over the last second of its 10 seconds. Closed, the last 10 lines show; open, up to 20 with the rest a scroll
// away. Lines are kept as text so they can be drawn again once the game's font has loaded, or the stage resizes.
const CHAT_WIDTH = 320, CHAT_ROW = 9, CHAT_SHOW_MS = 10000, CHAT_MAX = 100;
const chatEntries = []; // { segs, time }
let chatDrawnWidth = 0;
// CSS pixels to one of the chat's. Smaller on a phone, where it would cover much of the view: about 4/3, to a whole number of the
// screen's own pixels so the letters stay even.
const chatScale = () => {
  if (!stage.classList.contains('touch')) return GUI;
  const dpr = window.devicePixelRatio || 1;
  return Math.max(2, Math.round(dpr * 1.35)) / dpr;
};
// Only chat and the server's own messages: joins, leaves and deaths reach the chat as server messages too, so the
// events for them would print each one twice.
function chatSegmentsFor(a) {
  const line = Array.isArray(a.line) && a.line.length ? a.line : null;
  if (a.kind === 'chat') return line || [['<' + actorName(a) + '> ', -1, 0], [a.message || '', -1, 0]];
  if (a.kind === 'system_message') return line || (a.message ? legacyText(a.message) : null);
  return null;
}
// Text with § formatting codes (from older mods and plugins) as segments.
function legacyText(text) {
  const out = [];
  let color = -1, flags = 0, buf = '';
  const flush = () => { if (buf) out.push([buf, color, flags]); buf = ''; };
  for (let i = 0; i < text.length; i++) {
    const code = text[i] === '§' && i + 1 < text.length ? text[i + 1].toLowerCase() : null;
    if (code === null) { buf += text[i]; continue; }
    flush();
    i++;
    if (code in NAMED_COLORS) { color = NAMED_COLORS[code]; flags = 0; }
    else if (code === 'r') { color = -1; flags = 0; }
    else flags |= { l: 1, o: 2, n: 4, m: 8, k: 16 }[code] || 0;
  }
  flush();
  return out;
}
function chatWidth() {
  const w = stage.getBoundingClientRect().width;
  return Math.max(80, Math.min(CHAT_WIDTH, Math.floor((w - 8) / chatScale()) - 8));
}
// ComponentRenderUtils.wrapComponents: break at the last space that fits (the space goes), or mid-word if one word
// is wider than the chat.
function wrapSegs(segs, width) {
  const lines = [];
  let line = [], w = 0, lastSpace = -1;
  const adv = (c) => glyphAdvance(c[0], c[2] & 1);
  for (const [text, color, flags = 0] of segs) {
    for (const ch of String(text)) {
      if (ch === '\n') { lines.push(line); line = []; w = 0; lastSpace = -1; continue; }
      const c = [ch, color, flags];
      if (w + adv(c) > width && line.length) {
        if (lastSpace >= 0) { lines.push(line.slice(0, lastSpace)); line = line.slice(lastSpace + 1); }
        else { lines.push(line); line = []; }
        w = line.reduce((n, d) => n + adv(d), 0);
        lastSpace = -1;
        line.forEach((d, i) => { if (d[0] === ' ') lastSpace = i; });
        if (!line.length && ch === ' ') continue;
      }
      if (ch === ' ') lastSpace = line.length;
      line.push(c);
      w += adv(c);
    }
  }
  lines.push(line);
  return lines.map((chars) => {
    const out = [];
    for (const [ch, color, flags] of chars) {
      const last = out[out.length - 1];
      if (last && last[1] === color && last[2] === flags) last[0] += ch;
      else out.push([ch, color, flags]);
    }
    return out;
  });
}
// The time now by the server's clock where app.js has it: a device set an hour ahead would find every line long gone.
const clockNow = () => window.mcsNow?.() ?? Date.now();
function chatRow(segs, width, time) {
  const scale = chatScale(), s = scale === GUI ? 2 : Math.max(2, Math.round(scale * (window.devicePixelRatio || 1)));
  const c = document.createElement('canvas');
  c.width = (width + 8) * s; c.height = CHAT_ROW * s;
  drawText(c.getContext('2d'), segs, 4, 0, s, { shadow: true });
  c.style.width = (width + 8) * scale + 'px'; c.style.height = CHAT_ROW * scale + 'px';
  const age = clockNow() - time;
  if (age >= CHAT_SHOW_MS) c.classList.add('gone');
  else setTimeout(() => c.classList.add('gone'), Math.max(0, CHAT_SHOW_MS - 1000 - age));
  return c;
}
function rowsFor(entry, width) { return wrapSegs(entry.segs, width).map((segs) => chatRow(segs, width, entry.time)); }
// Everything again: after the font loads (lines drawn before it used a stand-in) or when the width changes.
function redrawChat() {
  const width = chatWidth();
  chatDrawnWidth = width;
  chatLines.replaceChildren(...chatEntries.flatMap((e) => rowsFor(e, width)));
  layoutChat();
}
function pushChat(segs, time = clockNow()) {
  if (!segs || !segs.length) return;
  const entry = { segs, time };
  chatEntries.push(entry);
  if (chatEntries.length > CHAT_MAX) { chatEntries.splice(0, chatEntries.length - CHAT_MAX); redrawChat(); return; }
  const width = chatWidth();
  if (width !== chatDrawnWidth) { redrawChat(); return; }
  chatLines.append(...rowsFor(entry, width));
  layoutChat();
}
function layoutChat() {
  const kids = [...chatLines.children];
  kids.forEach((c, i) => { c.hidden = !chatOpen && i < kids.length - 10; });
  if (chatOpen) chatLines.scrollTop = chatLines.scrollHeight;
}
let chatResizeTimer = 0;
new ResizeObserver(() => {
  clearTimeout(chatResizeTimer);
  chatResizeTimer = setTimeout(() => { if (chatEntries.length && chatWidth() !== chatDrawnWidth) redrawChat(); }, 150);
}).observe(stage);
function openChat(prefix = '') {
  if (DEMO && !DEMO.mayTalk()) return;
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  toggleSide(false); // (it would cover it)
  chatOpen = true;
  $('chat-btn').setAttribute('aria-expanded', 'true');
  chatLines.classList.add('open');
  chatForm.hidden = false;
  layoutChat();
  chatInput.value = prefix;
  paintCommand();
  chatHistoryAt = chatHistory.length;
  setTimeout(() => { chatInput.focus(); chatInput.setSelectionRange(prefix.length, prefix.length); }, 0);
}
function closeChat() {
  chatOpen = false;
  $('chat-btn').setAttribute('aria-expanded', 'false');
  chatLines.classList.remove('open');
  chatForm.hidden = true;
  layoutChat();
  canvas.focus();
}
// A command in the box is drawn as the game's own chat draws one: the command and its fixed words in white and grey, and what's
// filled in (numbers, players, coordinates, items) in the game's argument colors, in turn. The input's own text goes clear,
// and the same text in color lies right under it. The page doesn't have the server's list of commands, so which words are
// fixed ones goes by COMMAND_WORDS, the game's own common ones.
const COMMAND_WORDS = new Set(('run as at in positioned rotated facing align anchored if unless store on result success entity block blocks score data biome '
  + 'predicate storage bossbar set add remove query get give clear list reset enable operation objectives players modify merge append '
  + 'insert prepend from value grant revoke everything only through until title subtitle actionbar times day night noon midnight daytime gametime '
  + 'rain thunder destroy keep replace masked filtered force move normal outline hollow eyes feet join leave empty center damage buffer warning time').split(' '));
const ARG_COLORS = 5; // .lv-arg-0 … in style.css: aqua, yellow, green, light purple, gold
const COORDISH = /^([~^]-?\d*\.?\d*|-?\d+\.?\d*)$/;
// Words and the spaces between them; quotes, [selectors] and {data} stay whole.
function commandParts(text) {
  const out = [];
  let word = '', quote = '', depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ' && !quote && depth <= 0) {
      if (word) out.push(word);
      word = '';
      out.push(' ');
      continue;
    }
    word += ch;
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) word += text[++i];
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
  }
  if (word) out.push(word);
  return out;
}
// The text as [part, class]
function colorCommand(text) {
  const parts = commandParts(text);
  const words = parts.map((part, i) => i).filter((i) => parts[i] !== ' ');
  const out = parts.map((part) => [part, '']);
  let arg = 0, command = true;
  for (let n = 0; n < words.length; n++) {
    const i = words[n];
    if (command) { out[i][1] = 'lv-word-command'; command = false; continue; }
    if (COMMAND_WORDS.has(parts[i])) { out[i][1] = 'lv-word'; command = parts[i] === 'run'; continue; }
    const color = 'lv-arg-' + (arg++ % ARG_COLORS);
    out[i][1] = color;
    // x y z is one thing to the game, so it's one color
    if (COORDISH.test(parts[i]) && [1, 2].every((k) => COORDISH.test(parts[words[n + k]] ?? ''))) {
      out[words[n + 1]][1] = out[words[n + 2]][1] = color;
      n += 2;
    }
  }
  return out;
}
const chatColors = $('chat-colors');
function paintCommand() {
  if (DEMO) return; // (no commands there)
  const text = chatInput.value, command = text.startsWith('/');
  chatForm.classList.toggle('command', command);
  chatColors.replaceChildren(...(command ? colorCommand(text).map(([part, cls]) => Object.assign(document.createElement('span'), { textContent: part, className: cls })) : []));
  followCommand();
}
// a command longer than the box scrolls in the input, and the colors with it
const followCommand = () => { chatColors.scrollLeft = chatInput.scrollLeft; };
chatInput.addEventListener('input', paintCommand);
chatInput.addEventListener('scroll', followCommand);
chatInput.addEventListener('select', followCommand);
chatInput.addEventListener('keyup', followCommand);
chatInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); closeChat(); }
  else if (event.key === 'ArrowUp' && chatHistoryAt > 0) { chatHistoryAt--; chatInput.value = chatHistory[chatHistoryAt]; event.preventDefault(); }
  else if (event.key === 'ArrowDown') { chatHistoryAt = Math.min(chatHistory.length, chatHistoryAt + 1); chatInput.value = chatHistory[chatHistoryAt] || ''; event.preventDefault(); }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') paintCommand();
  event.stopPropagation();
});
chatForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = chatInput.value.trim();
  closeChat();
  if (!text) return;
  chatHistory.push(text);
  if (DEMO) { const wrong = await DEMO.say(text); if (wrong) pushChat(plain(wrong, 0xFF5555)); return; }
  if (text.startsWith('/')) await spectatorCommand(text.slice(1).trim());
  else await sendChat(text);
});
$('chat-btn').addEventListener('click', () => (chatOpen ? closeChat() : openChat('')));

// Plain text goes out as dashboard chat (the same as typing on the Chat log page: "[Web] <you> text"), which
// doesn't need controls: it's a message, not a command. On a network it goes to the server being watched.
async function sendChat(text) {
  try {
    const response = await fetch('/api/chat/send', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text, ...(lvBackend != null && { backend: lvBackend }) })
    });
    if (response.ok || response.status === 202) return;
    const r = await response.json().catch(() => ({}));
    pushChat(plain(r.error || 'The message was not sent.', 0xFF5555));
  } catch (error) {
    pushChat(plain('The message was not sent: the dashboard could not be reached.', 0xFF5555));
  }
}

// ---------- following a player: their own view (first person), or the game's two third-person views ----------
// The camera sits at the player's eyes (Entity.getEyeHeight per pose) and looks where they look, from the same
// smoothed position, yaw and pitch the world view draws them with. Behind and in front mirror the game's F5 views:
// 4 blocks back along (or ahead of) the view direction, pulled in when a block is in the way.
let following = null;
let followMode = 'first';
const FOLLOW_MODES = ['first', 'back', 'front'];
const FOLLOW_LABEL = { first: 'First person', back: 'Behind', front: 'In front' };
const followBar = $('follow-bar');
function startFollow(uuid, mode = 'first') {
  const target = players.get(uuid);
  if (!target || (HOME && !HOME.may('follow'))) return;
  following = uuid;
  followMode = mode;
  orbit.who = null;
  if (target.dimension && target.dimension !== cameraDim) setCameraDimension(target.dimension);
  cameraPlaced = true;
  paintFollowBar();
}
function stopFollow() {
  if (!following) return;
  following = null;
  paintFollowBar();
}
function cycleFollow() {
  if (!following) return;
  followMode = FOLLOW_MODES[(FOLLOW_MODES.indexOf(followMode) + 1) % FOLLOW_MODES.length];
  paintFollowBar();
}
function paintFollowBar() {
  followBar.hidden = !following;
  if (!following) return;
  const p = players.get(following);
  $('follow-name').textContent = p ? (p.name || p.uuid.slice(0, 8)) : '';
  for (const b of followBar.querySelectorAll('[data-follow]')) b.setAttribute('aria-pressed', String(b.dataset.follow === followMode));
}
for (const b of followBar.querySelectorAll('[data-follow]')) b.addEventListener('click', () => { followMode = b.dataset.follow; paintFollowBar(); canvas.focus(); });
$('follow-stop').addEventListener('click', () => { stopFollow(); canvas.focus(); });

const followRay = new THREE.Raycaster();
const followEye = new THREE.Vector3(), followDir = new THREE.Vector3();
function eyeHeight(pose) {
  if (pose === 'crouching') return 1.27;
  if (pose === 'swimming' || pose === 'fall_flying' || pose === 'spin_attack') return 0.4;
  if (pose === 'sleeping') return 0.2;
  return 1.62;
}
// Camera.getMaxZoom: how far the third-person camera can back away before a block is in the way.
function clearDistance(from, dir, want) {
  followRay.set(from, dir);
  followRay.far = want + 0.2;
  const near = terrainRoot.children.filter((m) => m.visible && m.material === opaqueMaterial
    && Math.abs(m.position.x + 8 - from.x) < 14 && Math.abs(m.position.y + 8 - from.y) < 14 && Math.abs(m.position.z + 8 - from.z) < 14);
  const hit = near.length ? followRay.intersectObjects(near, false)[0] : null;
  return hit ? Math.max(0.1, hit.distance - 0.2) : want;
}
// Behind and in front, the camera doesn't turn with the player's head: someone looking around would swing the whole world about.
// It comes round after them (TURN_S), stays a little above looking down (LOOK_DOWN), and only sways with how far up or
// down they look (SWAY). Their own view is theirs exactly.
const TURN_S = 0.3, SWAY_S = 0.45, SWAY = 0.18, LOOK_DOWN = 0.2;
const orbit = { who: null, mode: '', yaw: 0, pitch: 0, eye: 1.62, back: 4, x: 0, y: 0, z: 0 };
const toward = (dt, seconds) => 1 - Math.exp(-dt / seconds);
function updateFollow(dt) {
  const moving = ['forward', 'left', 'back', 'right', 'up', 'down'].some(held) || stick.forward || stick.right;
  const target = players.get(following);
  if (moving || !target) { stopFollow(); return; }
  if (target.dimension !== cameraDim) setCameraDimension(target.dimension);
  const root = actorMeshes.get('p:' + following);
  const sm = root && root.userData.smooth;
  const look = target.look || {};
  const pose = (look.motion && look.motion.pose) || 'standing';
  const Y = (sm ? sm.yaw : Number(target.yaw) || 0) * DEG, P = (sm ? sm.pitch : Number(target.pitch) || 0) * DEG;
  const x = sm ? sm.x : target.x, y = sm ? sm.y : target.y, z = sm ? sm.z : target.z;
  // someone else, another view, or somewhere else altogether: there at once
  const o = orbit, fresh = o.who !== following || o.mode !== followMode || Math.hypot(x - o.x, y - o.y, z - o.z) > 8 || (REWIND && DEMO.jumped());
  Object.assign(o, { who: following, mode: followMode, x, y, z });
  o.eye += (eyeHeight(pose) - o.eye) * (fresh ? 1 : toward(dt, 0.08));
  followEye.set(x, y + o.eye, z);
  if (followMode === 'first') {
    camera.position.copy(followEye);
    yaw = Math.PI - Y; pitch = -P;
  } else {
    const turn = Math.atan2(Math.sin(Y - o.yaw), Math.cos(Y - o.yaw));
    o.yaw += turn * (fresh ? 1 : toward(dt, TURN_S));
    o.pitch += (LOOK_DOWN + P * SWAY - o.pitch) * (fresh ? 1 : toward(dt, SWAY_S));
    // Minecraft's view vector: yaw 0 looks south (+Z), positive pitch looks down. In front is the same from the other side.
    const heading = o.yaw + (followMode === 'front' ? Math.PI : 0);
    followDir.set(-Math.sin(heading) * Math.cos(o.pitch), -Math.sin(o.pitch), Math.cos(heading) * Math.cos(o.pitch));
    const back = followDir.negate(), room = clearDistance(followEye, back, 4);
    o.back += (room - o.back) * (fresh || room < o.back ? 1 : toward(dt, 0.25)); // in at once when there's a wall, out again gently
    camera.position.copy(followEye).addScaledVector(back, o.back);
    yaw = Math.PI - heading; pitch = -o.pitch;
  }
  pitch = Math.max(-1.55, Math.min(1.55, pitch));
}

// ---------- commands as a spectator: /tp and /spectate move the camera, everything else runs at the camera ----------
const COORD = /^(~(-?(\d+\.?\d*|\.\d+))?|-?\d+\.?\d*)$/; // (a lone ~- or ~. isn't a number, and would put the camera nowhere)
function resolveCoord(token, base) {
  if (token.startsWith('~')) return base + (token.length > 1 ? Number(token.slice(1)) : 0);
  return Number(token);
}
function playerByName(name) {
  const lower = String(name).toLowerCase();
  return [...players.values()].find((p) => (p.name || '').toLowerCase() === lower) || null;
}
function cameraCoords() {
  const c = camera.position;
  return c.x.toFixed(2) + ' ' + c.y.toFixed(2) + ' ' + c.z.toFixed(2);
}
function teleportCamera(x, y, z, dim) {
  if (dim) setCameraDimension(dim, false);
  camera.position.set(x, y, z);
  cameraPlaced = true;
  stopFollow();
  sendCamera(true);
}
function self(token) { return token === '@s' || token === '@p'; }
async function spectatorCommand(command) {
  if (!command) return;
  pushChat(plain('/' + command, 0xAAAAAA));
  const parts = command.split(/\s+/);
  const verb = parts[0].toLowerCase().replace(/^minecraft:/, '');
  const args = parts.slice(1);
  if (verb === 'tp' || verb === 'teleport') {
    // /tp <x y z>, /tp @s <x y z>, /tp <player>, /tp @s <player>: move the camera.
    let rest = args;
    if (rest.length && self(rest[0]) && rest.length !== 1) rest = rest.slice(1);
    if (rest.length === 3 && rest.every((t) => COORD.test(t))) {
      const c = camera.position;
      teleportCamera(resolveCoord(rest[0], c.x), resolveCoord(rest[1], c.y), resolveCoord(rest[2], c.z));
      pushChat(plain('Teleported the camera to ' + cameraCoords()));
      return;
    }
    if (rest.length === 1 && !self(rest[0])) {
      const target = playerByName(rest[0]);
      if (target) { stopFollow(); flyTo(target); pushChat(plain('Teleported the camera to ' + target.name)); return; }
    }
    // /tp <player> @s: bring them to the camera.
    if (args.length === 2 && self(args[1])) {
      await serverCommand('tp ' + args[0] + ' ' + cameraCoords());
      return;
    }
  }
  if (verb === 'spectate') {
    const target = args[0] ? playerByName(args[0]) : null;
    if (!target) { stopFollow(); pushChat(plain('Stopped spectating')); return; }
    // Like /spectate in game: their own view. V switches to behind or in front.
    startFollow(target.uuid, 'first');
    pushChat(plain('Now seeing what ' + target.name + ' sees. ' + switchesView() + 'move or press Esc to stop.'));
    return;
  }
  if (verb === 'gamemode' && (args.length === 1 || (args[1] && self(args[1])))) {
    pushChat(plain('The web view is always a spectator.', 0xFF5555));
    return;
  }
  // Everything else runs as the console, positioned and rotated at the camera, so ~ ~ ~ and ^ ^ ^ mean "here".
  const replaced = parts.map((t) => self(t) ? cameraCoords() : t).join(' ');
  await serverCommand(replaced);
}
async function serverCommand(command) {
  const yawDeg = (180 - yaw * 180 / Math.PI).toFixed(1), pitchDeg = (-pitch * 180 / Math.PI).toFixed(1);
  const wrapped = 'execute in ' + cameraDim + ' positioned ' + cameraCoords() + ' rotated ' + yawDeg + ' ' + pitchDeg + ' run ' + command;
  if (commandsOff) { pushChat(plain(COMMANDS_OFF, 0xFF5555)); return; }
  if (!controlsOn) { pushChat(plain('That runs on the server, so it needs controls on (the button at the top of the page).', 0xFF5555)); return; }
  const result = await runCommand(wrapped, { quiet: true });
  if (!result) return;
  const lines = result.lines && result.lines.length ? result.lines : [result.ok ? 'Done.' : 'The command failed.'];
  for (const line of lines) pushChat(plain(line, result.ok ? -1 : 0xFF5555));
}

// ---------- the players menu: teleport, spectate, inventories, edit ----------
const side = $('side');
function toggleSide(open = side.hidden) {
  if (open) { toggleSettings(false); toggleKeys(false); togglePlaces(false); if (chatOpen) closeChat(); }
  side.hidden = !open;
  $('menu-btn').setAttribute('aria-expanded', String(open));
  if (open) { if (document.pointerLockElement === canvas) document.exitPointerLock(); paintSide(true); }
}
$('menu-btn').addEventListener('click', () => toggleSide());
$('side-close').addEventListener('click', () => toggleSide(false));
// Teleport the camera to typed coordinates. ~ works as in /tp (relative to the camera), and blank Y keeps the height.
$('goto-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const c = camera.position;
  const read = (id, base) => {
    const raw = $(id).value.trim();
    if (!raw) return base;
    if (!COORD.test(raw)) return NaN;
    return resolveCoord(raw, base);
  };
  const x = read('goto-x', NaN), y = read('goto-y', c.y), z = read('goto-z', NaN);
  if (![x, y, z].every(Number.isFinite)) { toast('Type numbers for X and Z (Y is optional, ~ means relative).', true); return; }
  const dim = $('goto-dim').value || '';
  teleportCamera(x, y, z, dim || undefined);
  toggleSide(false);
  toast('Teleported to ' + Math.floor(x) + ' ' + Math.floor(y) + ' ' + Math.floor(z) + (dim ? ' in ' + dimName(dim) : ''));
});
side.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); toggleSide(false); canvas.focus(); } });
$('goto-here').addEventListener('click', () => {
  const c = camera.position;
  $('goto-x').value = Math.floor(c.x); $('goto-y').value = Math.floor(c.y); $('goto-z').value = Math.floor(c.z);
  $('goto-dim').value = cameraDim;
});
// The coordinates in the corner are a button: click them and type where to go, as "x y z" (or "x z", which keeps the height;
// ~ works as in /tp, and a pasted /tp does too).
const hudForm = $('hud-form'), hudGo = $('hud-go');
function toggleHud(open) {
  hudForm.hidden = !open;
  hudPos.hidden = open;
  if (!open) return;
  const c = camera.position;
  hudGo.value = [c.x, c.y, c.z].map(Math.floor).join(' ');
  hudGo.focus();
  hudGo.select();
}
if (!DEMO) {
  hudPos.addEventListener('click', () => toggleHud(true));
  hudGo.addEventListener('blur', () => toggleHud(false));
  hudGo.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); toggleHud(false); canvas.focus(); }
  });
  hudForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const at = hudGo.value.trim().replace(/^\/?(tp|teleport)\s+/i, '').replace(/^@s\s+/, '').split(/[\s,]+/);
    if (at.length === 2) at.splice(1, 0, '~');
    if (at.length !== 3 || !at.every((t) => COORD.test(t))) { toast('Type X Y Z, like 100 64 -200 (or only X Z; ~ means from here).', true); return; }
    const c = camera.position;
    teleportCamera(resolveCoord(at[0], c.x), resolveCoord(at[1], c.y), resolveCoord(at[2], c.z));
    toggleHud(false);
    canvas.focus();
  });
}
let sideSig = '';
let sideFacts = new Map(); // uuid -> the small line under their name
const sideFact = (p) => [Number.isFinite(p.health) ? (p.health / 2).toFixed(1) + ' ♥' : '', cap(p.gameMode || ''), dimName(p.dimension),
  Number.isFinite(p.x) && !REWIND ? Math.floor(p.x) + ' ' + Math.floor(p.y) + ' ' + Math.floor(p.z) : ''].filter(Boolean).join(', ');
// One row per player. The first line of buttons only looks (it moves your camera or opens a screen); the second,
// which changes the player or the world, is only there while controls are on. As in the tables, where someone is and their health are
// written into the row that's there: made again as they walk, it would swallow clicks and forget a "Click again to kill".
function paintSide(force) {
  if (side.hidden) return;
  if (HOME) { DEMO.paintPlaces($('side-list'), force); return; }
  const rows = sortedPlayers();
  const tags = new Map(REWIND ? rows.map((p) => [p.uuid, DEMO.groupTag(p.uuid)]) : []);
  const sig = faceVersion + (controlsOn ? 'c' : 'w') + rows.map((p) => [p.uuid, p.name, p.skin, p.gameMode, tags.get(p.uuid)?.textContent || ''].join(',')).join('|');
  if (!force && sig === sideSig) {
    for (const p of rows) {
      const small = sideFacts.get(p.uuid), text = sideFact(p);
      if (small && small.textContent !== text) small.textContent = text;
    }
    return;
  }
  sideSig = sig;
  sideFacts = new Map();
  const list = $('side-list');
  if (!rows.length) { list.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Nobody is online.' })); return; }
  const button = (label, fn, cls) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.className = 'btn' + (cls ? ' ' + cls : '');
    b.addEventListener('click', () => fn(b));
    return b;
  };
  list.replaceChildren(...rows.map((p) => {
    const row = document.createElement('div');
    row.className = 'lv-who-row';
    const head = document.createElement('div');
    head.className = 'lv-who-head';
    const label = document.createElement('div');
    const small = Object.assign(document.createElement('small'), { textContent: sideFact(p) });
    sideFacts.set(p.uuid, small);
    label.append(Object.assign(document.createElement('span'), { className: 'lv-name', textContent: p.name || p.uuid.slice(0, 8) }), small);
    const tag = tags.get(p.uuid);
    if (tag) label.querySelector('.lv-name').after(tag);
    head.append(faceCanvas(p, 'lv-face'), label);
    const look = document.createElement('div');
    look.className = 'lv-acts';
    look.append(
      button('Go to', () => { stopFollow(); flyTo(players.get(p.uuid)); toggleSide(false); }, 'btn-primary'),
      button('Follow', () => { startFollow(p.uuid, 'first'); toggleSide(false); canvas.focus(); toast('Seeing what ' + p.name + ' sees. ' + switchesView() + 'move or press Esc to stop.'); }),
      button('Follow behind', () => { startFollow(p.uuid, 'back'); toggleSide(false); canvas.focus(); }),
      button('Inventory', () => openInventory(p.uuid)),
      button('Ender chest', () => openInventory(p.uuid, true)),
      ...(REWIND ? [] : [button('Details', () => { location.hash = liveHash('player/' + p.uuid); })]));
    row.append(head, look);
    const name = safeName(p);
    if (controlsOn && !commandsOff && name) {
      const act = document.createElement('div');
      act.className = 'lv-acts lv-acts-control';
      const modes = document.createElement('div');
      modes.className = 'seg';
      modes.setAttribute('role', 'group');
      modes.setAttribute('aria-label', 'Game mode');
      for (const mode of ['survival', 'creative', 'adventure', 'spectator']) {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = cap(mode);
        b.setAttribute('aria-pressed', String(p.gameMode === mode));
        b.addEventListener('click', () => runCommand('gamemode ' + mode + ' ' + name));
        modes.append(b);
      }
      act.append(modes,
        button('Bring here', () => runCommand('execute in ' + cameraDim + ' run tp ' + name + ' ' + cameraCoords())),
        button('Heal', () => runCommand('effect give ' + name + ' minecraft:instant_health 1 10 true')),
        button('Feed', () => runCommand('effect give ' + name + ' minecraft:saturation 1 20 true')),
        button('Clear effects', () => runCommand('effect clear ' + name)),
        button('Kill', (b) => { if (confirmed(b, 'Click again to kill')) runCommand('kill ' + name); }, 'lv-danger'),
        button('Kick', (b) => { if (confirmed(b, 'Click again to kick')) runCommand('kick ' + name + ' Kicked by an admin'); }, 'lv-danger'),
        button('Clear inventory', (b) => { if (confirmed(b, 'Click again to clear')) runCommand('clear ' + name); }, 'lv-danger'));
      row.append(act);
    }
    return row;
  }));
}

// ---------- the locations: the public ones and this account's own from Admin → Liveview, to jump to ----------
// (GET /api/liveview gives them, src/live/places.js. The landing page's own are in its side panel: homelivedemo.js.)
const placesEl = $('places');
function togglePlaces(open = placesEl.hidden) {
  if (DEMO) return;
  if (open) { toggleSettings(false); toggleKeys(false); toggleSide(false); paintPlaces(); }
  placesEl.hidden = !open;
  $('places-btn').setAttribute('aria-expanded', String(open));
  if (open && document.pointerLockElement === canvas) document.exitPointerLock();
}
function goToPlace(place) {
  togglePlaces(false);
  if (place.dimension) setCameraDimension(place.dimension, false); // (before it turns: which way it faced is kept with where it was)
  velocity.set(0, 0, 0);
  yaw = Math.PI - (place.yaw ?? 180) * Math.PI / 180;
  pitch = -(place.pitch ?? 5) * Math.PI / 180;
  teleportCamera(place.x, place.y + 1.6, place.z);
  canvas.focus({ preventScroll: true });
}
function paintPlaces() {
  const list = access?.places || [];
  $('places-list').replaceChildren(...(list.length ? list.map((p) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ld-place' });
    b.append(Object.assign(document.createElement('span'), { textContent: p.name }),
      Object.assign(document.createElement('small'), { textContent: [p.x, p.y, p.z].map(Math.floor).join(' ') + (p.dimension === 'minecraft:overworld' ? '' : ', ' + dimName(p.dimension)) }));
    b.addEventListener('click', () => goToPlace(p));
    return b;
  }) : [Object.assign(document.createElement('p'), { className: 'lv-keys-note', textContent: 'No locations yet.' + (access?.may_save ? ' Fly to a place worth coming back to and save it.' : '') })]));
}
if (!DEMO) {
  $('places-btn').addEventListener('click', () => togglePlaces());
  $('places-close').addEventListener('click', () => { togglePlaces(false); canvas.focus(); });
  placesEl.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.preventDefault(); togglePlaces(false); canvas.focus(); } });
  // Admin → Liveview opens with where the camera is filled in, for a name (app.js showLiveAdmin takes it)
  $('places-save').addEventListener('click', () => {
    const to2 = (n) => Math.round(n * 100) / 100, c = camera.position;
    const turn = 180 - yaw * 180 / Math.PI;
    const place = { x: to2(c.x), y: to2(c.y - 1.6), z: to2(c.z), dimension: cameraDim, yaw: Math.round((((turn + 180) % 360) + 360) % 360 - 180), pitch: Math.round(-pitch * 180 / Math.PI), ...(lvBackend && { backend: lvBackend }) };
    try { sessionStorage.setItem('mcs-lv-place', JSON.stringify(place)); } catch { /* typed there, then */ }
    location.hash = '#/admin/liveview';
  });
}

// ---------- game screens over the world: a player's inventory, an ender chest, a block container ----------
const screenWrap = $('screen-wrap'), screenHost = $('screen-host');
screenWrap.tabIndex = -1;
// { kind: 'inventory'|'ender'|'container'|'whose' (picking whose ender chest), uuid?, player?, view?, viewMap?, at?, hold, drag, hover, predict, layout }
let screen = null;
function newScreen(fields) {
  return { view: null, viewMap: new Map(), hold: null, drag: null, hover: null, predict: new Map(), layout: [], told: '', ...fields };
}
// Set when a screen took the mouse from someone flying: closing it gives the mouse back, as in the game.
let flyAgain = false;
function closeScreen() {
  if (screen && screen.kind === 'container' && socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'close_container' }));
  screen = null;
  screenWrap.hidden = true;
  screenHost.replaceChildren();
  hideTooltip();
  paintHeld();
  const fly = flyAgain;
  flyAgain = false;
  if (!mapVisible()) return;
  canvas.focus({ preventScroll: true });
  // a browser may refuse without a click; then a click on the view flies, as ever
  if (fly) try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* the same */ }
}
// Clicking off the screen: with a stack held, let go of it (it is still in its slot); otherwise close.
screenWrap.addEventListener('mousedown', (event) => {
  if (event.target !== screenWrap) return;
  event.preventDefault();
  if (box && box.pinned) { closeBox(); return; }
  if (screen && screen.hold) { screen.hold = null; screen.drag = null; paintScreen(); return; }
  closeScreen();
});
screenWrap.addEventListener('contextmenu', (event) => event.preventDefault());
function showScreen(fields) {
  if (screen && screen.kind === 'container' && fields.kind !== 'container' && socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'close_container' }));
  screen = newScreen(fields);
  if (!side.hidden) toggleSide(false);
}
// at: the ender chest in the world it was opened from, if one was
function openInventory(uuid, ender = false, at = null) {
  if (HOME && !HOME.may('inventories')) { // (the server's admins switched them off for visitors: Admin → Liveview)
    if (HOME.may('follow')) startFollow(uuid); else toast('Inventories are switched off here.', true);
    return;
  }
  subscribe(uuid);
  showScreen({ kind: ender ? 'ender' : 'inventory', uuid, at });
  paintScreen();
  screenWrap.focus({ preventScroll: true });
}
// An ender chest holds something else for everyone, so opening one asks whose to look in: everyone online, the nearest first.
function openEnderChest(at) {
  if (HOME && !HOME.may('inventories')) { toast('Inventories are switched off here.', true); return; }
  showScreen({ kind: 'whose', at, find: '' });
  paintScreen();
  (screenHost.querySelector('.lv-whose input, .lv-whose-list button') || screenWrap).focus({ preventScroll: true });
}
const WHOSE_FIND = 9; // with this many players there's a box to type a name in
function whoseRows() {
  const [x, y, z] = screen.at, find = screen.find.trim().toLowerCase();
  const far = (p) => (p.dimension === cameraDim && Number.isFinite(p.x) ? Math.hypot(p.x - x, p.y - y, p.z - z) : Infinity);
  return sortedPlayers().filter((p) => !find || String(p.name || '').toLowerCase().includes(find))
    .map((p) => ({ p, far: far(p) })).sort((a, b) => (a.far === b.far ? 0 : a.far - b.far));
}
function whosePanel() {
  const el = document.createElement('div');
  el.className = 'lv-whose';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Ender chest');
  const head = document.createElement('div');
  head.className = 'lv-pop-head';
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-quiet', textContent: 'Close', title: 'Close (Esc)' });
  close.addEventListener('click', closeScreen);
  head.append(Object.assign(document.createElement('h3'), { textContent: 'Ender chest' }), close);
  el.append(head, Object.assign(document.createElement('p'), { textContent: 'Pick a player to see theirs.' }));
  if (players.size >= WHOSE_FIND) {
    const input = Object.assign(document.createElement('input'), { type: 'text', placeholder: 'Find a player', autocomplete: 'off', spellcheck: false });
    input.setAttribute('aria-label', 'Find a player');
    input.addEventListener('input', () => { screen.find = input.value; paintWhose(); });
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); closeScreen(); }
      else if (event.key === 'Enter') { event.preventDefault(); el.querySelector('.lv-whose-list button')?.click(); }
    });
    el.append(input);
  }
  el.append(Object.assign(document.createElement('div'), { className: 'lv-whose-list' }));
  return el;
}
// The list again when who's on changed. How far everyone is only sorts it as it opens: rows that trade places get misclicked.
function paintWhose() {
  const list = screen.el && screen.el.querySelector('.lv-whose-list');
  if (!list) return;
  let rows = whoseRows();
  screen.order ??= rows.map(({ p }) => p.uuid);
  const place = (uuid) => { const i = screen.order.indexOf(uuid); return i < 0 ? Infinity : i; };
  rows = rows.sort((a, b) => (place(a.p.uuid) === place(b.p.uuid) ? 0 : place(a.p.uuid) - place(b.p.uuid)));
  const sig = faceVersion + screen.find + rows.map(({ p }) => p.uuid + p.name + p.dimension).join();
  if (screen.whoseSig === sig) return;
  screen.whoseSig = sig;
  const on = list.contains(document.activeElement) ? document.activeElement.dataset.uuid : null, { at } = screen;
  list.replaceChildren(...rows.map(({ p }) => {
    const b = Object.assign(document.createElement('button'), { type: 'button' });
    b.dataset.uuid = p.uuid;
    b.append(faceCanvas(p, 'lv-face'), Object.assign(document.createElement('span'), { className: 'lv-name', textContent: p.name || p.uuid.slice(0, 8) }));
    if (p.dimension && p.dimension !== cameraDim) b.append(Object.assign(document.createElement('small'), { textContent: dimName(p.dimension) }));
    b.addEventListener('click', () => openInventory(p.uuid, true, at));
    return b;
  }));
  if (!rows.length) list.append(Object.assign(document.createElement('div'), { className: 'empty', textContent: screen.find ? 'Nobody online has that name.' : REWIND ? 'Nobody is here.' : 'Nobody is online.' }));
  if (on) (list.querySelector('[data-uuid="' + CSS.escape(on) + '"]') || screenWrap).focus({ preventScroll: true });
}
function nearestPlayer(x, y, z) {
  let best = Infinity, uuid = null;
  for (const p of players.values()) {
    if (p.dimension !== cameraDim || !Number.isFinite(p.x)) continue;
    const d = Math.hypot(p.x - x, p.y - y, p.z - z);
    if (d < best) { best = d; uuid = p.uuid; }
  }
  return uuid;
}
function openContainerAt(x, y, z) {
  const chest = chestAt(x, y, z);
  if (chest && chest.variant === 2) { openEnderChest([x, y, z]); return; }
  if (REWIND) {
    const player = following && players.get(following) ? following : nearestPlayer(x, y, z);
    const view = DEMO.container(cameraDim, x, y, z, chest && otherHalf(chest));
    if (!view) { toast('Nothing to open there: only what holds items and was near the player can be opened.', true); return; }
    showScreen({ kind: 'container', at: [view.x, view.y, view.z], player });
    if (player) subscribe(player);
    onContainer(view);
    return;
  }
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  if (HOME && !HOME.may('chests')) { toast('Opening chests is switched off here.', true); return; }
  // (nobody's inventory is under it until one is picked in the bar above: screenBar)
  showScreen({ kind: 'container', at: [x, y, z], player: null });
  socket.send(JSON.stringify({ type: 'open_container', dimension: cameraDim, x, y, z }));
}
function paintScreen() {
  if (!screen) return;
  screen.layout = [];
  let el = null;
  if (screen.kind === 'whose') {
    if (!screen.el) {
      screen.el = whosePanel();
      screenHost.replaceChildren(screen.el);
      screenWrap.hidden = false;
      if (document.pointerLockElement === canvas) { flyAgain = true; document.exitPointerLock(); }
      hideTooltip();
      paintHeld();
    }
    paintWhose();
    return;
  }
  if (screen.kind === 'inventory' || screen.kind === 'ender') {
    const p = players.get(screen.uuid);
    if (inventoryUnavailable || !p) el = Object.assign(document.createElement('div'), { className: 'empty', textContent: REWIND ? 'What they carried wasn’t recorded: they were too far away.' : DEMO ? 'This player isn’t in this location any more.' : 'This inventory is hidden: the player left the server.' });
    else if (screen.kind === 'ender') el = enderScreen();
    else {
      el = inventoryScreen(p, slots, (index, x, y, opts) => editSlot('p', index, x, y, opts));
    }
  } else if (screen.view) {
    el = containerScreen(screen.view);
  }
  if (!el) return;
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'lv-screen-close'; close.textContent = '×'; close.title = 'Close (Esc)'; close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closeScreen);
  const parts = [];
  if (el.classList.contains('mc-screen')) {
    el.classList.toggle('editing', controlsOn);
    // The bar and the keys are kept while what they show is the same, so a repaint from new slot contents can't
    // swallow a click on them or close the player list while it's open.
    const p = players.get(screenOwner());
    const barSig = [screen.kind, controlsOn, screenKeysOpen, screen.player || '', p ? p.name : '', screen.kind === 'container' ? sortedPlayers().map((o) => o.uuid + o.name + o.dimension).join() : ''].join('|');
    if (!screen.bar || screen.barSig !== barSig) {
      screen.barSig = barSig;
      screen.bar = screenBar();
      close.className = 'btn btn-quiet'; close.textContent = 'Close'; close.removeAttribute('aria-label');
      screen.bar.append(close);
      screen.keys = null;
      if (screenKeysOpen && !DEMO) { // (they're all for moving items)
        screen.keys = document.createElement('div');
        screen.keys.className = 'screen-keys';
        screen.keys.append(keysList(SCREEN_KEYS));
      }
    }
    parts.push(screen.bar, el);
    if (screen.keys) parts.push(screen.keys);
  } else {
    el.append(close);
    parts.push(el);
  }
  // swap only the game screen when the bar and keys around it stay (moving them would close an open player list)
  if (screen.el && screen.el.parentNode === screenHost && parts.every((part) => part === el || part.parentNode === screenHost) && parts.length === screenHost.childElementCount) screen.el.replaceWith(el);
  else screenHost.replaceChildren(...parts);
  screen.el = el;
  screenWrap.hidden = false;
  // Only now that there's something to show: right-clicking a block that isn't a chest doesn't stop anyone flying.
  if (document.pointerLockElement === canvas) { flyAgain = true; document.exitPointerLock(); }
  repaintBox();
  paintHeld();
}
function onContainer(msg) {
  if (!screen || screen.kind !== 'container' || !screen.at) return;
  if (msg.x !== screen.at[0] || msg.y !== screen.at[1] || msg.z !== screen.at[2]) return;
  if (msg.missing) { toast('Nothing to open there: it isn’t a chest, barrel, furnace or anything else that holds items.', true); closeScreen(); return; }
  screen.view = msg;
  screen.viewMap = new Map((msg.slots || []).map((s) => [s.slot, s]));
  settleScreen(['c']);
  paintScreen();
}

// The block under the cursor or the crosshair, found in the terrain meshes, and how far away.
function pickBlock(event) {
  aim(event);
  raycaster.far = 64;
  const near = terrainRoot.children.filter((m) => m.visible && m.position.distanceTo(camera.position) < 90);
  const chests = blockEntityRoot.children.filter((m) => m.visible && m.position.distanceTo(camera.position) < 64);
  const hits = raycaster.intersectObjects(near, false).concat(raycaster.intersectObjects(chests, true)).sort((a, b) => a.distance - b.distance);
  raycaster.far = Infinity;
  if (!hits.length || !hits[0].face) return null;
  const hit = hits[0];
  // a chest is a model of its own (its latch even pokes out of its block): the block is where the model stands
  for (let node = hit.object; node; node = node.parent) {
    if (node.userData && node.userData.kind === 'chest') return { at: [Math.floor(node.position.x), Math.round(node.position.y), Math.floor(node.position.z)], distance: hit.distance, chest: true };
  }
  const normal = hit.face.normal.clone();
  const p = hit.point.clone().addScaledVector(normal, -0.01);
  return { at: [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)], distance: hit.distance };
}
// Right-click looks inside whatever is nearest there: a player's inventory, or a chest.
function lookInside(event) {
  const player = pick(event), block = pickBlock(event);
  if (player && !(block && block.distance < player.distance)) openInventory(player.uuid);
  else if (block) openContainerAt(...block.at);
}
canvas.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (document.pointerLockElement !== canvas && lastPointer !== 'touch') lookInside(event);
});
// While flying the mouse is locked to the view, and browsers don't send contextmenu then: only the button itself.
canvas.addEventListener('mousedown', (event) => {
  if (event.button !== 2 || document.pointerLockElement !== canvas) return;
  event.preventDefault();
  lookInside(event);
});

// ---------- fullscreen ----------
function toggleFullscreen() {
  if (REWIND) { DEMO.fullscreen(); return; } // with its timeline
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (isFilled()) fill(false);
  else if (!stage.requestFullscreen || document.fullscreenEnabled === false) fill(true);
  else stage.requestFullscreen({ navigationUI: 'hide' }).catch(() => fill(true));
}
// iPhones only let videos go fullscreen: there the view covers the whole page instead.
const isFilled = () => stage.classList.contains('filled');
function fill(on) {
  stage.classList.toggle('filled', on);
  document.documentElement.classList.toggle('lv-filled', on);
  fullChanged();
}
$('full-btn').addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', fullChanged);
function fullChanged() {
  const on = document.fullscreenElement === stage || isFilled();
  touching(on);
  if (bigButton) {
    bigButton.querySelector('path').setAttribute('d', on ? EXIT_ICON : FULL_ICON);
    bigButton.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen');
  }
  $('full-btn').lastElementChild.textContent = on ? 'Exit' : 'Fullscreen';
  const t = $('toast');
  (on ? stage : root).append(t);
  requestAnimationFrame(resize);
}

// Keys in the world view: T / Enter chat, / command, M players, F fullscreen, E inventory of the followed or nearest
// player (or what they've been changed to: binds), Esc closes. The full list is in the Keys panel (stats.html) and SCREEN_KEYS.
document.addEventListener('keydown', (event) => {
  if (!mapVisible() || chatOpen) return;
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
  if (inField || keyDialog.open) return;
  const inWorld = document.activeElement === canvas || document.pointerLockElement === canvas || stage.contains(document.activeElement) || document.fullscreenElement === stage;
  if (!inWorld) return;
  if (screen && !screenWrap.hidden) { screenKey(event); return; }
  // Enter and Space press the button they're on, as anywhere
  if ((event.key === 'Enter' || event.key === ' ') && document.activeElement?.tagName === 'BUTTON') return;
  if (event.key === 'Escape' && !side.hidden) { toggleSide(false); return; }
  if (event.key === 'Escape' && !placesEl.hidden && !DEMO) { togglePlaces(false); return; }
  if (event.key === 'Escape' && !settingsEl.hidden) { toggleSettings(false); return; }
  if (event.key === 'Escape' && !keysEl.hidden) { toggleKeys(false); return; }
  if (event.key === 'Escape' && following) { stopFollow(); return; }
  if (event.key === 'Escape' && isFilled()) { fill(false); return; }
  if (isKey(event, 'view') && following) { event.preventDefault(); cycleFollow(); return; }
  if (isKey(event, 'chat')) { event.preventDefault(); openChat(''); }
  else if (isKey(event, 'command') && !DEMO) { event.preventDefault(); openChat('/'); }
  else if (isKey(event, 'players')) { event.preventDefault(); toggleSide(); }
  else if (isKey(event, 'locations') && !DEMO) { event.preventDefault(); togglePlaces(); }
  else if (isKey(event, 'fullscreen')) { event.preventDefault(); toggleFullscreen(); }
  else if (isKey(event, 'inventory')) {
    event.preventDefault();
    const c = camera.position;
    const uuid = following && players.get(following) ? following : nearestPlayer(c.x, c.y, c.z);
    if (uuid) openInventory(uuid); else toast(REWIND ? 'Nobody is here to open an inventory for.' : DEMO ? 'Nobody is in this location to open an inventory for.' : 'Nobody is in this dimension to open an inventory for.', true);
  }
}, true);
// Keys while a screen is open go to it and nowhere else (no flying, no chat), as in the game.
function screenKey(event) {
  // picking whose ender chest: the page's own keys go through the list and press its buttons
  if (screen.kind === 'whose' && event.key !== 'Escape' && !isKey(event, 'inventory')) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const all = [...screenHost.querySelectorAll('.lv-whose-list button')], i = all.indexOf(document.activeElement);
      all[Math.max(0, Math.min(all.length - 1, i + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
      event.preventDefault();
    }
    event.stopPropagation();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  if (event.key === 'Escape' && box && box.pinned) { hideTooltip(); return; }
  if (event.key === 'Escape' || isKey(event, 'inventory')) { closeScreen(); return; }
  if (/^Digit[1-9]$/.test(event.code)) { keySwap(Number(event.code.slice(5)) - 1); return; }
  if (event.key === 'f' || event.key === 'F') keySwap(40);
}

// ---------- small things ----------
let toastTimer = 0;
function toast(text, bad) {
  const el = $('toast');
  el.textContent = text;
  el.className = 'toast lv-toast' + (bad ? ' toast-error' : '');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, bad ? 6000 : 3500);
}

// Day and night: the server sends the overworld's sky darkening (0 at noon, 11 at midnight). The client-side factor
// vanilla feeds its lightmap is roughly (1 - darken / 11) * 0.8 + 0.2, then * 0.95 + 0.05.
const DIM_LIGHT = { 'minecraft:the_nether': { ambient: 0.1, end: 0 }, 'minecraft:the_end': { ambient: 0, end: 1 } };
let fullbright = false;
try { fullbright = localStorage.getItem('liveview-fullbright') === '1'; } catch (error) { fullbright = false; }
const skyTint = new THREE.Color();
const FLASH_WHITE = new THREE.Color(1, 1, 1);
// Runs every frame: the sky factor follows the overworld clock and weather (or the server's integer darkening when the
// clock is unknown), and a lightning flash lights everything up for a moment, as skyFlashTime does in vanilla.
function applyLighting() {
  const st = sky.state;
  let level;
  if (st && st.level !== null) level = st.level;
  else {
    const darken = lastStatus && Number.isFinite(lastStatus.skyDarken) ? lastStatus.skyDarken : 0;
    level = (1 - Math.min(11, Math.max(0, darken)) / 11) * 0.8 + 0.2;
  }
  const overworld = cameraDim === 'minecraft:overworld';
  const flash = overworld && settings.weather ? weather.flash : 0;
  if (flash > 0) level += (1 - level) * flash * 0.9;
  const skyB = level * 0.95 + 0.05;
  const dim = DIM_LIGHT[cameraDim] || { ambient: 0, end: 0 };
  for (const m of [opaqueMaterial, translucentMaterial]) {
    m.uniforms.fullbright.value = fullbright ? 1 : 0;
    m.uniforms.skyBright.value = skyB;
    m.uniforms.ambient.value = dim.ambient;
    m.uniforms.endTint.value = dim.end;
  }
  // The overworld sky and fog follow the sun's height and the weather too, unless fullbright is on.
  const base = skyTint.setHex(SKY[cameraDim] !== undefined ? SKY[cameraDim] : 0x223344);
  if (!fullbright && overworld) {
    if (st && st.known) {
      base.multiplyScalar(Math.max(0.03, Math.min(1, Math.cos(st.angle * 2 * Math.PI) * 2 + 0.5)));
      weatherWash(base, st.rain, st.thunder, 0.75, 0.75);
    } else {
      base.multiplyScalar(Math.max(0.05, (skyB - 0.05) / 0.95));
    }
    if (flash > 0) base.lerp(FLASH_WHITE, flash * 0.4);
  }
  fog.color.copy(base);
  if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color();
  scene.background.copy(base);
  scene.fog.color.copy(base);
}
$('fullbright').setAttribute('aria-pressed', String(fullbright));
$('fullbright').addEventListener('click', () => {
  fullbright = !fullbright;
  $('fullbright').setAttribute('aria-pressed', String(fullbright));
  try { localStorage.setItem('liveview-fullbright', fullbright ? '1' : '0'); } catch (error) { /* per-viewer convenience */ }
  applyLighting();
});
lightingReady = true;
applyLighting();
Object.assign(debugState, { stats: () => ({ sections: sections.size, vertices: vertexTotal, ...ground }), pickBlock: (x, y) => pickBlock({ clientX: x, clientY: y }), openContainerAt: (x, y, z) => openContainerAt(x, y, z), materials: [opaqueMaterial, translucentMaterial], particles: () => particlePool.length, sections: () => sections.size,
  chat: (segs, time) => pushChat(segs, time), font: () => { buildFont(); textCache.clear(); redrawChat(); }, velocity,
  icon: itemIconCanvas, tooltip: tooltipCanvas, containerScreen, inventoryScreen, files, text: textCanvas, splash: spawnPotionSplash, camera,
  tracks, streams, entities, players, settings, weather, follow: () => [following, followMode], sky: () => sky.state, look: (y, p) => { yaw = y; pitch = p; } });

// The game's own three dimensions are always buttons. A server's others (worlds a plugin or datapack made) join them while they're few;
// more go in a menu beside them. An older mod doesn't list them: then it's those somebody has been seen in.
const DIM_BUTTONS = 3;
let dimsShown = '';
const seenDims = new Set();
function otherDims() {
  if (!toldDims) {
    for (const dim of [cameraDim, lastStatus?.spawn?.dimension, ...[...players.values()].map((p) => p.dimension), ...(access?.places || []).map((p) => p.dimension)]) if (dim) seenDims.add(dim);
  }
  return [...(toldDims || seenDims)].filter((id) => !(id in DIM_NAMES)).sort((a, b) => dimName(a).localeCompare(dimName(b), undefined, { numeric: true }));
}
function paintDims() {
  if (lightingReady) applyLighting();
  if (DEMO) return;
  const others = otherDims(), gone = Object.keys(DIM_NAMES).filter((id) => toldDims && !toldDims.includes(id));
  const more = $('dim-more'), sig = JSON.stringify([others, gone]);
  if (sig !== dimsShown) {
    dimsShown = sig;
    const seg = $('dims'), goto = $('goto-dim'), was = goto.value, few = others.length <= DIM_BUTTONS;
    for (const b of seg.querySelectorAll('[data-dim]')) if (b.dataset.dim in DIM_NAMES) b.hidden = gone.includes(b.dataset.dim); else b.remove();
    if (few) seg.append(...others.map((id) => { const b = Object.assign(document.createElement('button'), { type: 'button', textContent: dimName(id), title: id }); b.dataset.dim = id; return b; }));
    const options = () => others.map((id) => new Option(dimName(id), id));
    more.hidden = few;
    more.replaceChildren(Object.assign(new Option('Other worlds', ''), { disabled: true, hidden: true }), ...(few ? [] : options()));
    if (others.length > 10) more.dataset.search = 'Find a world'; else delete more.dataset.search;
    goto.replaceChildren(new Option('This dimension', ''), ...Object.keys(DIM_NAMES).filter((id) => !gone.includes(id)).map((id) => new Option(DIM_NAMES[id], id)), ...options());
    goto.value = [...goto.options].some((o) => o.value === was) ? was : '';
  }
  const on = headed?.dim ?? cameraDim;
  for (const b of $('dims').querySelectorAll('[data-dim]')) b.setAttribute('aria-pressed', String(b.dataset.dim === on));
  const inMenu = !more.hidden && others.includes(on);
  if (more.value !== (inMenu ? on : '')) more.value = inMenu ? on : '';
  more.classList.toggle('on', inMenu);
}
if (!DEMO) {
  $('dims').addEventListener('click', (event) => { const b = event.target.closest('[data-dim]'); if (b) pickDimension(b.dataset.dim); });
  $('dim-more').addEventListener('change', () => pickDimension($('dim-more').value));
}
paintDims();

// The logo is the game's own grass block side texture, once the atlas is in.
function onAtlasReady() {
  terrainEl.textContent = '';
  pixelCache.clear();
  const modelsReady = atlas.meta.models ? loadModels(atlas.meta.models).catch((error) => console.warn('liveview models', error)) : Promise.resolve();
  modelsReady.then(() => loadFiles(atlas.meta)).catch((error) => console.warn('liveview files', error));
  faceVersion++;
  playerSig = '';
  schedulePaint();
}

function prettyId(id) {
  if (!id) return '';
  const path = id.includes(':') ? id.slice(id.indexOf(':') + 1) : id;
  return path.split('_').map((w, i) => i === 0 ? cap(w) : w).join(' ');
}
function cap(text) { return text ? text.charAt(0).toUpperCase() + text.slice(1) : text; }
function clock(ms) {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function hash(text) {
  let value = 0;
  for (let i = 0; i < text.length; i++) value = (value * 31 + text.charCodeAt(i)) | 0;
  return value;
}

// ---------- the keys panel ----------
const keysEl = $('keys');
function toggleKeys(open = keysEl.hidden) {
  if (open) { toggleSettings(false); toggleSide(false); togglePlaces(false); }
  else stopAsking();
  keysEl.hidden = !open;
  $('keys-btn').setAttribute('aria-expanded', String(open));
  if (open && document.pointerLockElement === canvas) document.exitPointerLock();
}
$('keys-btn').addEventListener('click', () => toggleKeys());
$('keys-close').addEventListener('click', () => { toggleKeys(false); canvas.focus(); });

// What a key is called on its box
const KEY_LABELS = { Control: 'Ctrl', control: 'Ctrl', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→' };
let layout = null; // what each code types on this keyboard, where the browser says (Chrome and Edge)
function keyLabel(action, slot = 0) {
  const key = binds[action][slot];
  if (!key) return '';
  if (KEY_LABELS[key]) return KEY_LABELS[key];
  const text = HELD.has(action) ? layout?.get(key) || key.replace(/^(Key|Digit)(?=.$)/, '') : key;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
const switchesView = () => (keyLabel('view') ? keyLabel('view') + ' switches the view; ' : '');
const keysSaid = $('keys-said');
const KEYS_HINT = 'Click an outlined key to change it.';
function paintKeys() {
  $('keys-screen').replaceChildren(keysList(SCREEN_KEYS));
  if (DEMO) return;
  for (const b of keysEl.querySelectorAll('[data-bind]')) {
    const action = b.dataset.bind, label = keyLabel(action, Number(b.dataset.slot) || 0);
    const on = asking?.button === b;
    b.textContent = on ? 'Press a key' : label || 'Not set';
    b.classList.toggle('asking', on);
    b.classList.toggle('unset', !on && !label);
    b.setAttribute('aria-label', KEYS_NAME[action] + ': ' + (label || 'not set') + '. Change this key');
    b.title = KEYS_NAME[action] + ': click to change';
  }
  const said = (action, slot) => keyLabel(action, slot);
  const list = (...names) => { const have = names.filter(Boolean); return have.length ? ' (' + (have.length > 1 ? have.slice(0, -1).join(', ') + ' or ' + have.at(-1) : have[0]) + ')' : ''; };
  $('menu-btn').title = 'Players: go to them, follow them, open inventories' + list(said('players'));
  $('places-btn').title = 'Locations to jump to' + list(said('locations'));
  $('chat-btn').title = 'Chat and commands' + list(said('chat'), said('chat', 1), said('command'));
  $('full-btn').title = 'Fullscreen' + list(said('fullscreen'));
}

// Changing one: click its box, then press the new key. Esc, or a click anywhere else, leaves it as it was. If another
// action had the key, that one is left without and says so, so no key ever does two things.
let asking = null; // { action, slot, button }
let swallow = ''; // the key just taken: its keyup would press the box again (Space does, on a button)
function stopAsking() {
  if (!asking) return;
  asking = null;
  keysSaid.textContent = KEYS_HINT;
  paintKeys();
}
keysEl.addEventListener('click', (event) => {
  const button = event.target.closest('[data-bind]');
  if (!button || DEMO) return;
  if (asking?.button === button) { stopAsking(); return; }
  asking = { action: button.dataset.bind, slot: Number(button.dataset.slot) || 0, button };
  keysSaid.textContent = 'Press the new key for ' + KEYS_NAME[asking.action] + '. Esc cancels.';
  paintKeys();
});
// (on the window, before anything else hears the key)
window.addEventListener('pointerdown', (event) => { if (asking && !asking.button.contains(event.target)) stopAsking(); }, true);
window.addEventListener('keyup', (event) => { if (swallow && event.code === swallow) { swallow = ''; event.preventDefault(); } }, true);
window.addEventListener('keydown', (event) => {
  if (!asking) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat) return;
  swallow = event.code;
  if (event.key === 'Escape') { stopAsking(); return; }
  if (!event.code || /^(Tab|Meta|OS|CapsLock|NumLock|ScrollLock|Dead|Process|Unidentified|ContextMenu|AltGraph|Fn|F\d+)$/.test(event.key)) {
    keysSaid.textContent = 'That key can’t be used here. Press another, or Esc to cancel.';
    return;
  }
  const { action, slot } = asking;
  const lost = [];
  for (const other of Object.keys(binds)) {
    binds[other].forEach((key, i) => {
      if (!key || (other === action && i === slot) || key !== (HELD.has(other) ? codeOf(event) : keyOf(event))) return;
      binds[other][i] = null;
      if (other !== action && !binds[other].some(Boolean)) lost.push(KEYS_NAME[other]);
    });
  }
  binds[action][slot] = HELD.has(action) ? codeOf(event) : keyOf(event);
  asking = null;
  keys.clear();
  saveKeys(lost.length ? lost.join(' and ') + ' had that key and has none now.' : '');
  paintKeys();
}, true);

const KEYS_STORE = 'liveview-keys';
const changedKeys = () => Object.fromEntries(Object.entries(binds).filter(([action, list]) => list.join() !== KEYS_DEFAULT[action].join()));
// Kept keys -> binds: whatever isn't an action or a key is left at its default.
function useKeys(saved) {
  for (const [action, usual] of Object.entries(KEYS_DEFAULT)) {
    const list = saved && Array.isArray(saved[action]) ? saved[action] : usual;
    binds[action] = usual.map((key, i) => (list[i] === null || typeof list[i] === 'string' ? list[i] || null : key));
  }
  // a key someone had already given another action before Locations had one stays that action's
  if (!saved?.locations && Object.entries(binds).some(([action, list]) => action !== 'locations' && list.includes(binds.locations[0]))) binds.locations = [null];
  keys.clear();
  paintKeys();
}
let keysTouched = false; // changed on this page: the account's answer, if it's still coming, is older
let keysSaving = Promise.resolve();
const accountKeys = async (body) => {
  const response = await fetch('/api/account/keys', { credentials: 'same-origin', headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
};
function saveKeys(note) {
  keysTouched = true;
  const changed = changedKeys();
  try { localStorage.setItem(KEYS_STORE, JSON.stringify(changed)); } catch (error) { /* the account, then */ }
  const say = (text) => { if (!asking) keysSaid.textContent = (note ? note + ' ' : '') + text; };
  say('Saving…');
  keysSaving = keysSaving.then(() => accountKeys({ keys: changed })).then(() => say('Saved to your account.'), () => say('Saved in this browser only.'));
}
$('keys-reset').addEventListener('click', () => { stopAsking(); useKeys(null); saveKeys('Every key is back to its default.'); });
if (!DEMO) {
  let kept = null;
  try { kept = JSON.parse(localStorage.getItem(KEYS_STORE) || 'null'); } catch (error) { /* the usual ones */ }
  keysSaid.textContent = KEYS_HINT;
  useKeys(kept);
  // The account's own win. An account with none yet takes the ones set in this browser.
  accountKeys().then(({ keys: saved }) => {
    if (keysTouched) return;
    if (saved) {
      useKeys(saved);
      try { localStorage.setItem(KEYS_STORE, JSON.stringify(saved)); } catch (error) { /* asked for again next time */ }
    } else if (Object.keys(changedKeys()).length) accountKeys({ keys: changedKeys() }).catch(() => {});
  }).catch(() => {}); // nobody signed in, or no answer: this browser's
  navigator.keyboard?.getLayoutMap?.().then((map) => { layout = map; paintKeys(); }).catch(() => {});
} else paintKeys();

// ---------- shown and hidden by app.js ----------
// A view that's left open in a tab nobody is looking at would keep the server streaming to it, so the
// connection is dropped after a while and picked up again when the page is looked at.
const LEAVE_MS = 30_000; // on another page of the dashboard
const HIDDEN_MS = 120_000; // the browser tab is in the background
let leaveTimer = 0;
let hiddenTimer = 0;

// The Liveview tab was opened (or its address changed): show whatever the address asks for.
export function show() {
  clearTimeout(leaveTimer);
  const was = active;
  active = true;
  startFrames();
  if (!app.hidden) route();
  if (!was || !socket) openView();
  tellView();
}

// Another page of the dashboard was opened.
export function hide() {
  if (!active) return;
  active = false;
  clearTimeout(retryTimer);
  if (screen) closeScreen(); // (coming back is to the world, not to a chest someone left open)
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  if (document.fullscreenElement === stage) document.exitFullscreen().catch(() => {});
  if (isFilled()) fill(false);
  letGoStick();
  if (chatOpen) closeChat();
  hideTooltip();
  tellView();
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => { if (!active) disconnect(); }, LEAVE_MS);
}

document.addEventListener('visibilitychange', () => {
  if (DEMO) return; // it has its own (homelivedemo.js)
  tellView();
  clearTimeout(hiddenTimer);
  if (document.hidden) {
    hiddenTimer = setTimeout(() => { if (document.hidden) { disconnect(); setStatus('Paused', ''); } }, HIDDEN_MS);
  } else if (active && !socket) {
    openView();
  }
});

// How many chat messages and deaths arrived while the log wasn't being looked at, for the tab's badge.
export const unseenCount = () => unseen;

// What the landing page's Liveview (public/js/home/homelivedemo.js) works this with.
export const parts = DEMO && {
  THREE, scene, camera, canvas, players, sections, queueSection, dropSection, clearSections, loadAtlas, readBatch, pushChat, plain, toast, redrawChat,
  closeScreen, toggleSide, toggleKeys, stopFollow, applySky, sendCamera, setCameraDimension,
  // the socket to send looks to, or null while there's nobody to send them to
  use(ws) {
    socket = ws;
    lastCameraSent = { t: 0, x: NaN, y: NaN, z: NaN, dim: '' };
    if (!ws) failPending();
  },
  // nothing of the real server's is left: players, mobs, what was open, its time and weather
  alone() {
    cameraPlaced = true; // by the landing page, never by who's online
    stopFollow();
    if (screen) closeScreen();
    players.clear(); entities.clear(); slots.clear(); slotsSaid = null;
    inventoryUuid = null;
    lastStatus = null;
    Object.assign(weather, { rainTarget: 0, thunderTarget: 0 });
    skyClock.last = -1;
    skyClock.time = DEMO.TIME; skyClock.at = performance.now(); skyClock.rate = 0;
    applyLighting();
  },
  look(y, p) { yaw = y; pitch = p; velocity.set(0, 0, 0); },
  draw(on) {
    active = on;
    if (on) { app.hidden = false; route(); resize(); startFrames(); }
    else if (document.pointerLockElement === canvas) document.exitPointerLock();
  },
  entityCount: () => entities.size,
  following: () => following,
  // and a rewind (public/js/dashboard/rewind.js)
  ...(REWIND && {
    entities, slots, hermite, startInflate, handleFrame, onServerMessage, spawnServerParticles, startFollow, flyTo, toggleSide, subscribe, prettyId, uniforms,
    cameraDim: () => cameraDim, followMode: () => followMode, applySlots, paintSide, openInventory, openContainerAt,
    // a line of chat, as the game's chat showed it
    said(m) { pushChat(chatSegmentsFor(m)); },
    // a block on its own, where one stood (null until the textures are in, or for one with no item to draw it from)
    blockAt(block, x, y, z) {
      const made = buildItem(block, 'none');
      made?.position.set(x + 0.5, y + 0.5, z + 0.5);
      return made;
    },
    clearParticles() { particlePool.length = 0; },
    clearChat() { chatEntries.length = 0; chatLines.replaceChildren(); },
    // what an open screen shows has changed with the time
    repaint() {
      if (!screen) return;
      if (screen.kind === 'container' && screen.at) { const chest = chestAt(...screen.at), view = DEMO.container(cameraDim, ...screen.at, chest && otherHalf(chest)); if (view && view !== screen.view) onContainer(view); }
      schedulePaint();
    },
    setInventory(rows) { slots.clear(); slotsSaid = null; inventoryUnavailable = !rows; applySlots(rows || []); schedulePaint(); },
    // between two rewinds: everything of the last one goes; the textures, models and shaders stay for the next
    reset() {
      this.alone();
      toggleSide(false);
      queueSection(async () => clearSections());
      clearSections();
      for (const [key, root] of actorMeshes) { actorRoot.remove(root); disposeActor(root); actorMeshes.delete(key); }
      tracks.clear();
      actions.length = 0; seenActions.clear();
      this.clearParticles();
      this.clearChat();
    },
  }),
};
