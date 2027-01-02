// A player drawn in 3D the way the game draws them: their skin, the armor they wear (with trims,
// leather dye and the enchantment shimmer), their best weapon in the main hand and their egg in the
// off hand with its particle aura. The model turns a little toward the mouse, and the head follows
// it a bit more; dragging turns the model all the way round.
//
// Textures come from /api/mc/… (the game's own, for the server's version) and /api/skin/<name>. Custom items
// and armor (an RPG server's swords, hats and sets) come from the server's own resource pack: an item's `look`
// names pack files (/api/pack/<sha1>, src/stats/pack.js) for its pictures, its 3D model or its armor textures, and a
// player head's `skull` its skin (/api/skull/<id>).
// Loaded on demand by app.js: mountPlayer(container, { name, uuid?, own?, armor, mainhand?, offhand?, aura?, auraAlways?, signal? })
// -> { dispose() }. Items are as the server mod reports them (see src/stats/gear.js).

import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

// under this server's address: images don't go through public/js/dashboard/tenant.js's fetch
// The server whose textures these are: the one whose page this is, or the one the home page shows (src/site/home.js).
const BASE = () => window.MCS?.base ?? window.MCS_HOME?.base ?? '';
const TEX = (path) => `${BASE()}/api/mc/textures/${path}.png`;
const BASE_YAW = 0.42; // turned a little to show the weapon side
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- images ---------- */

const images = new Map();
function loadImage(url) {
  if (!images.has(url)) {
    images.set(url, new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    }));
  }
  return images.get(url);
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function pixelTexture(source) {
  const t = new THREE.CanvasTexture(source);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------- skin ---------- */

// The skin as the game prepares it: a 64×64 sheet whose base layer is fully opaque (only the outer
// layer has see-through pixels). Old 64×32 skins keep their size; their left limbs mirror the right.
// preset: one of the game's own skins ({ path: 'entity/player/slim/alex', slim: true }) instead of the player's.
// own: the skin the server itself gives them ({ hash, slim? }, from the mod's gear report, mod 2.13.0): what other
// players see, a skin plugin's included, so it comes before a lookup by name.
// Or the one they wear in Eaglercraft (mod 2.41.0, src/stats/eaglerskins.js): { own: <SHA-1>, slim? }, or { preset } for one of its
// built-in ones, which is drawn as the Steve or Alex it's made from.
const wornPreset = (n) => (n < 18 && n % 2 ? { path: 'entity/player/slim/alex', slim: true } : { path: 'entity/player/wide/steve' });
async function loadSkin(name, uuid, preset, own) {
  if (!preset && Number.isInteger(own?.preset)) preset = wornPreset(own.preset);
  let model = 'classic';
  let img = null;
  if (preset) {
    img = await loadImage(TEX(preset.path));
    model = preset.slim ? 'slim' : 'classic';
  } else if (/^[0-9a-f]{40}$/.test(own?.own) && (img = await loadImage(`${BASE()}/api/worn/${own.own}.png`))) {
    model = own.slim ? 'slim' : 'classic';
  } else if (own?.hash && /^[0-9a-f]{16,80}$/.test(own.hash)
    && (img = await loadImage(`${BASE()}/api/skull/${own.hash}`))) {
    model = own.slim ? 'slim' : 'classic';
  } else try {
    const res = await fetch(`${BASE()}/api/skin/${encodeURIComponent(name)}${uuid ? `?uuid=${uuid}` : ''}`);
    if (res.ok) {
      model = res.headers.get('X-Skin-Model') || 'unknown';
      const url = URL.createObjectURL(await res.blob());
      img = await loadImage(url);
    }
  } catch { /* the default skin below */ }
  if (!img || img.width !== 64 || (img.height !== 64 && img.height !== 32)) {
    img = await loadImage(TEX('entity/player/wide/steve'));
    model = 'classic';
  }
  return prepareSkin(img, model);
}

// A skin picture as the game prepares it once downloaded (see loadSkin); model is classic, slim or unknown. Player
// heads' skins go through it too, so an old skin's solid hat layer doesn't cover the face.
function prepareSkin(img, model = 'classic') {
  const c = canvas(64, img.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, 64, img.height);
  const px = data.data;
  const alpha = (x, y) => px[(y * 64 + x) * 4 + 3];
  const opaque = (x0, y0, x1, y1) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px[(y * 64 + x) * 4 + 3] = 255;
  };
  if (model === 'unknown') {
    // Slim skins leave the outer column of each arm's front empty.
    let empty = true;
    if (img.height === 64) for (let y = 20; y < 32 && empty; y++) if (alpha(54, y) || alpha(55, y)) empty = false;
    model = img.height === 64 && empty ? 'slim' : 'classic';
  }
  if (img.height === 32) {
    // The old "hat" trick: a hat layer with no see-through pixel at all is ignored.
    let solid = true;
    for (let y = 0; y < 16 && solid; y++) for (let x = 32; x < 64; x++) if (alpha(x, y) < 128) { solid = false; break; }
    if (solid) for (let y = 0; y < 16; y++) for (let x = 32; x < 64; x++) px[(y * 64 + x) * 4 + 3] = 0;
  }
  opaque(0, 0, 32, 16);
  opaque(0, 16, 64, 32);
  if (img.height === 64) opaque(16, 48, 48, 64);
  g.putImageData(data, 0, 0);
  return { canvas: c, slim: model === 'slim', legacy: img.height === 32 };
}

/* ---------- boxes with the game's texture layout ---------- */

// A w×h×d box textured like the game's model cubes: the net starts at (u, v) on a texW×texH sheet.
// inflate grows the box without changing its texture (outer layers, armor). mirror flips it left to
// right (left limbs drawn from the right limb's texture).
// Exported for the Liveview example's animals (public/js/home/homelive.js), whose textures use the same layout.
export function cube(w, h, d, u, v, texW, texH, inflate = 0, mirror = false) {
  const g = new THREE.BoxGeometry(w + inflate * 2, h + inflate * 2, d + inflate * 2);
  // Each face's corners are pulled a hair inside its pixels: exactly on a pixel border, the GPU can
  // sample the neighbouring pixel of the sheet, which shows as a thin line along the box's edges
  // (on armor and outer layers, even where they're see-through).
  const E = 0.02;
  const rect = (x1, y1, x2, y2) => {
    const l = (x1 + E) / texW, r = (x2 - E) / texW, t = 1 - (y1 + E) / texH, b = 1 - (y2 - E) / texH;
    return mirror ? [[r, t], [l, t], [r, b], [l, b]] : [[l, t], [r, t], [l, b], [r, b]]; // TL TR BL BR
  };
  const playerRight = rect(u, v + d, u + d, v + d + h);
  const front = rect(u + d, v + d, u + d + w, v + d + h);
  const playerLeft = rect(u + d + w, v + d, u + 2 * d + w, v + d + h);
  const back = rect(u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h);
  const top = rect(u + d, v, u + d + w, v + d);
  const b0 = rect(u + d + w, v, u + d + 2 * w, v + d);
  const bottom = [b0[2], b0[3], b0[0], b0[1]]; // drawn upside down
  // BoxGeometry's faces: +x, -x, +y, -y, +z (front), -z. The model faces +z, so its right is -x.
  const faces = mirror ? [playerRight, playerLeft, top, bottom, front, back] : [playerLeft, playerRight, top, bottom, front, back];
  const uv = g.attributes.uv;
  faces.forEach((f, i) => f.forEach(([s, t], k) => uv.setXY(i * 4 + k, s, t)));
  uv.needsUpdate = true;
  return g;
}

/* ---------- armor ---------- */

// Which boxes each armor piece covers. Helmet, chestplate and boots use the outer armor texture
// (layer "humanoid", grown by 1); leggings use the inner one ("humanoid_leggings", grown by 0.5).
const ARMOR = {
  head: { layer: 'humanoid', boxes: [['head', 8, 8, 8, 0, 0, 1], ['head', 8, 8, 8, 32, 0, 1.5]] },
  chest: { layer: 'humanoid', boxes: [['body', 8, 12, 4, 16, 16, 1], ['rightArm', 4, 12, 4, 40, 16, 1], ['leftArm', 4, 12, 4, 40, 16, 1, true]] },
  legs: { layer: 'humanoid_leggings', boxes: [['body', 8, 12, 4, 16, 16, 0.5], ['rightLeg', 4, 12, 4, 0, 16, 0.5], ['leftLeg', 4, 12, 4, 0, 16, 0.5, true]] },
  feet: { layer: 'humanoid', boxes: [['rightLeg', 4, 12, 4, 0, 16, 1], ['leftLeg', 4, 12, 4, 0, 16, 1, true]] },
};
const LEATHER_UNDYED = 0xa06540;
// the armor sets the game draws on players (an elytra or a pumpkin has none)
const BODY_ARMOR = new Set(['leather', 'chainmail', 'copper', 'iron', 'gold', 'diamond', 'netherite', 'turtle_scute']);
const ID_RE = /^[a-z0-9_]+$/;

// Trim patterns are drawn in eight grey keys (trim_palette.png); each material swaps them for its colors.
async function trimLayer(layer, trim) {
  if (!ID_RE.test(trim.pattern) || !ID_RE.test(trim.palette)) return null;
  const [pattern, keys, colors] = await Promise.all([
    loadImage(TEX(`trims/entity/${layer}/${trim.pattern}`)),
    loadImage(TEX('trims/color_palettes/trim_palette')),
    loadImage(TEX(`trims/color_palettes/${trim.palette}`)),
  ]);
  if (!pattern || !keys || !colors) return null;
  const read = (img) => {
    const c = canvas(img.width, img.height);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, img.width, img.height);
  };
  const k = read(keys).data, p = read(colors).data;
  const swap = new Map();
  for (let i = 0; i < keys.width; i++) swap.set((k[i * 4] << 16) | (k[i * 4 + 1] << 8) | k[i * 4 + 2], [p[i * 4], p[i * 4 + 1], p[i * 4 + 2]]);
  const out = read(pattern);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    let rgb = swap.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    if (!rgb) { // not one of the keys: the nearest by brightness
      let best = Infinity;
      for (let j = 0; j < keys.width; j++) {
        const diff = Math.abs(k[j * 4] - d[i]);
        if (diff < best) { best = diff; rgb = [p[j * 4], p[j * 4 + 1], p[j * 4 + 2]]; }
      }
    }
    [d[i], d[i + 1], d[i + 2]] = rgb;
  }
  const c = canvas(out.width, out.height);
  c.getContext('2d').putImageData(out, 0, 0);
  return c;
}

// A picture the server's resource pack names: the game's own ("mc:item/stick") or one of the pack's files.
const REF_RE = /^(mc:[a-z0-9_/]{1,96}|[0-9a-f]{40})$/;
const REF = (ref) => (ref.startsWith('mc:') ? TEX(ref.slice(3)) : `${BASE()}/api/pack/${ref}`);
const refImage = (ref) => (REF_RE.test(ref || '') ? loadImage(REF(ref)) : Promise.resolve(null));

// A picture multiplied by a color, as the game dyes leather (and any dyeable layer of a custom set).
function tinted(img, rgb) {
  const c = canvas(img.width, img.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height);
  const d = data.data;
  const [r, gr, b] = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
  for (let i = 0; i < d.length; i += 4) {
    d[i] = (d[i] * r) / 255;
    d[i + 1] = (d[i + 1] * gr) / 255;
    d[i + 2] = (d[i + 2] * b) / 255;
  }
  g.putImageData(data, 0, 0);
  return c;
}

// A custom armor piece's texture, from the server's resource pack: its layers for this part of the body,
// bottom first (a dyeable one in the item's dye), with its trim on top. A pack may draw armor at a higher
// resolution than the game's 64×32; it's kept, and the boxes read it by proportion.
async function customArmorTexture(item, layer) {
  const wear = (item.look?.wear || []).filter((w) => w.layer === layer);
  if (!wear.length) return null;
  const imgs = await Promise.all(wear.map((w) => refImage(w.tex)));
  const first = imgs.find(Boolean);
  if (!first) return null;
  const c = canvas(first.width, first.height);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  wear.forEach((w, i) => {
    const img = imgs[i];
    if (img) g.drawImage(w.dye && item.dye != null ? tinted(img, item.dye) : img, 0, 0, c.width, c.height);
  });
  if (item.trim) {
    const trim = await trimLayer(layer, item.trim);
    if (trim) g.drawImage(trim, 0, 0, c.width, c.height);
  }
  return c;
}

// One armor piece's texture: its material, dyed if it's leather, with its trim on top; or the server's own
// set, from its resource pack.
async function armorTexture(item, layer) {
  if (item?.look?.wear) return customArmorTexture(item, layer);
  if (!BODY_ARMOR.has(item?.asset)) return null;
  const base = await loadImage(TEX(`entity/equipment/${layer}/${item.asset}`));
  if (!base) return null; // not worn on the body (elytra, a carved pumpkin…)
  const c = canvas(base.width, base.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(base, 0, 0);
  if (item.asset === 'leather') {
    const dye = item.dye ?? LEATHER_UNDYED;
    const data = g.getImageData(0, 0, c.width, c.height);
    const d = data.data;
    const [r, gr, b] = [(dye >> 16) & 255, (dye >> 8) & 255, dye & 255];
    for (let i = 0; i < d.length; i += 4) {
      d[i] = (d[i] * r) / 255;
      d[i + 1] = (d[i + 1] * gr) / 255;
      d[i + 2] = (d[i + 2] * b) / 255;
    }
    g.putImageData(data, 0, 0);
    const overlay = await loadImage(TEX(`entity/equipment/${layer}/leather_overlay`));
    if (overlay) g.drawImage(overlay, 0, 0);
  }
  if (item.trim) {
    const trim = await trimLayer(layer, item.trim);
    if (trim) g.drawImage(trim, 0, 0);
  }
  return c;
}

/* ---------- the enchantment shimmer ---------- */

let glintImage = null;
// The game's glint on a model (armor, a held item, a head): one layer of its glint texture, its coordinates scaled,
// turned 10° and drifting at the default Glint Speed (0.5: across in 27.5 s one way, 7.5 s the other), scaled by the
// default Glint Strength (0.75) and added to what's under it after the blend squares it (SRC_COLOR, ONE). The sum is
// made with the colors as they show (sRGB), as the game does: the glint texture is read as linear here, so it's
// turned back first, and the result goes straight into the picture.
const ARMOR_GLINT = new THREE.Vector2(0.16, 0.16); // the game's scale for armor's glint, over its whole texture
function glintMaterial(map, glint, scale) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, glint: { value: glint }, time: { value: 0 }, scale: { value: scale } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform sampler2D map; uniform sampler2D glint; uniform float time; uniform vec2 scale; varying vec2 vUv;
      void main() {
        if (texture2D(map, vUv).a < 0.5) discard;
        vec2 p = vUv * scale;
        vec2 q = vec2(p.x * 0.9848 - p.y * 0.1736, p.x * 0.1736 + p.y * 0.9848) + vec2(-time / 27.5, time / 7.5);
        vec3 c = 0.75 * pow(texture2D(glint, q).rgb, vec3(1.0 / 2.2));
        gl_FragColor = vec4(c * c, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/* ---------- held items ---------- */

// An item as the game holds it: its 16×16 picture given one pixel of thickness, with the edges of
// every pixel filled in, so it looks solid from any side.
function itemGeometry(img) {
  const n = img.width;
  const frameH = Math.min(img.height, n); // animated textures are a strip of frames; the first one
  const c = canvas(n, img.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const a = g.getImageData(0, 0, n, img.height).data;
  const solid = (x, y) => x >= 0 && y >= 0 && x < n && y < frameH && a[(y * n + x) * 4 + 3] > 127;
  const pos = [], nor = [], uv = [];
  const vTop = 1, vOf = (y) => 1 - y / img.height;
  const quad = (p, normal, uvs) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      pos.push(...p[i]);
      nor.push(...normal);
      uv.push(...uvs[i]);
    }
  };
  const h = n / 2;
  const X = (x) => x - h, Y = (y) => h - y;
  const vb = vOf(frameH);
  // front and back
  quad([[-h, -h, 0.5], [h, -h, 0.5], [h, h, 0.5], [-h, h, 0.5]], [0, 0, 1], [[0, vb], [1, vb], [1, vTop], [0, vTop]]);
  quad([[h, -h, -0.5], [-h, -h, -0.5], [-h, h, -0.5], [h, h, -0.5]], [0, 0, -1], [[1, vb], [0, vb], [0, vTop], [1, vTop]]);
  for (let y = 0; y < frameH; y++) {
    for (let x = 0; x < n; x++) {
      if (!solid(x, y)) continue;
      const cu = (x + 0.5) / n, cv = vOf(y + 0.5);
      const t = [[cu, cv], [cu, cv], [cu, cv], [cu, cv]];
      const x0 = X(x), x1 = X(x + 1), y0 = Y(y), y1 = Y(y + 1);
      if (!solid(x - 1, y)) quad([[x0, y1, -0.5], [x0, y1, 0.5], [x0, y0, 0.5], [x0, y0, -0.5]], [-1, 0, 0], t);
      if (!solid(x + 1, y)) quad([[x1, y1, 0.5], [x1, y1, -0.5], [x1, y0, -0.5], [x1, y0, 0.5]], [1, 0, 0], t);
      if (!solid(x, y - 1)) quad([[x0, y0, 0.5], [x1, y0, 0.5], [x1, y0, -0.5], [x0, y0, -0.5]], [0, 1, 0], t);
      if (!solid(x, y + 1)) quad([[x0, y1, -0.5], [x1, y1, -0.5], [x1, y1, 0.5], [x0, y1, 0.5]], [0, -1, 0], t);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return { geo, canvas: c, size: n };
}

// Where the game puts an item in a hand (third person). Its chain, from ItemInHandLayer and
// ItemTransform in the game's code, starting at the arm's joint with the arm's own turn applied:
//   turn -90° about x, 180° about y, move (±1, 2, -10) pixels to the hand,
//   then the item model's own "thirdperson" display: move, turn (x, then y, then z), scale,
//   and the item drawn as a 16-pixel square centred on that point, one pixel thick.
// The display values are the game's (models/item/generated.json, handheld.json, handheld_mace.json).
// For the left hand the game flips the display's x move and its y and z turns; handheld.json's own
// left-hand entry is already the flipped one, so both hands end up with the same turn.
const HELD = {
  generated: { rot: [0, 0, 0], move: [0, 3, 1], scale: 0.55 }, // eggs and other plain items: flat on the hand, face up
  handheld: { rot: [0, -90, 55], move: [0, 4, 0.5], scale: 0.85 }, // swords and tools: blade forward
  mace: { rot: [0, -90, 55], move: [0, 4, 1], scale: 1 },
  // spears are drawn in the hand from their own *_in_hand picture, long and thin (spear_in_hand.json)
  spear: { rot: [5, 270, -40], move: [0, 2, 2], scale: [1.7, 1.7, 0.85] },
};
const HANDHELD_RE = /_(sword|axe|pickaxe|shovel|hoe)$|^(stick|bone|blaze_rod|breeze_rod|fishing_rod|trident)$/;
const SPEAR_RE = /_spear$/;
const displayOf = (id) => (id === 'mace' ? HELD.mace : SPEAR_RE.test(id) ? HELD.spear : HANDHELD_RE.test(id) ? HELD.handheld : HELD.generated);

// A custom item's own way of being held (its model's display.thirdperson_righthand, from the server's
// resource pack), in the same form as HELD. For the left hand the game mirrors it.
function customDisplay(d, right) {
  if (!d) return null;
  const rot = d.rotation || [0, 0, 0], move = d.translation || [0, 0, 0];
  return {
    rot: right ? rot : [rot[0], -rot[1], -rot[2]],
    move: right ? move : [-move[0], move[1], move[2]],
    scale: d.scale || [1, 1, 1],
  };
}

// The game's model space has y pointing down and the player facing -z; here y is up and the
// player faces +z. Turning half way round the x axis takes one to the other.
const FROM_GAME = new THREE.Matrix4().makeScale(1, -1, -1);
const rad = (deg) => (deg * Math.PI) / 180;

// The item's place inside its arm (the arm's joint at the origin, in pixels). size: the picture's width.
function heldMatrix(display, right, size, slim) {
  const side = right ? 1 : -1;
  const m = new THREE.Matrix4().copy(FROM_GAME);
  const mul = (x) => m.multiply(x);
  const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
  if (slim) mul(T(0.5 * side, 0, 0)); // thinner arms hold things half a pixel further in
  mul(new THREE.Matrix4().makeRotationX(rad(-90)));
  mul(new THREE.Matrix4().makeRotationY(rad(180)));
  mul(T(side, 2, -10));
  mul(T(side * display.move[0], display.move[1], display.move[2]));
  mul(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rad(display.rot[0]), rad(display.rot[1]), rad(display.rot[2]), 'XYZ')));
  const [sx, sy, sz] = Array.isArray(display.scale) ? display.scale : [display.scale, display.scale, display.scale];
  // a bigger picture (the spears' 32×32 in-hand one) still fills the same 16-pixel square, but the
  // game keeps every item one pixel thick, so only the picture's width and height shrink to fit
  const k = 16 / size;
  mul(new THREE.Matrix4().makeScale(sx * k, sy * k, sz));
  return m;
}

// Where the game puts an item worn on the head that isn't armor or a head (a custom hat): from the head's
// joint, up 4 pixels to its middle, turned round and shrunk to 0.625, then the item model's own "head"
// display (CustomHeadLayer in the game's code). size: the picture's width, as for heldMatrix.
const HEAD_DEFAULT = { rotation: [0, 180, 0], translation: [0, 13, 7], scale: [1, 1, 1] }; // item/generated.json
function headMatrix(d, size) {
  const m = new THREE.Matrix4().makeTranslation(0, 4, 0);
  m.multiply(new THREE.Matrix4().makeScale(-0.625, 0.625, -0.625));
  const t = d.translation || [0, 0, 0], r = d.rotation || [0, 0, 0], sc = d.scale || [1, 1, 1];
  m.multiply(new THREE.Matrix4().makeTranslation(t[0], t[1], t[2]));
  m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rad(r[0]), rad(r[1]), rad(r[2]), 'XYZ')));
  const k = 16 / size;
  m.multiply(new THREE.Matrix4().makeScale(sc[0] * k, sc[1] * k, sc[2]));
  return m;
}

/* ---------- custom 3D items, from the server's resource pack ---------- */

// A model made of boxes, as the game reads them (src/stats/pack.js has the shape): each box from..to in the
// model's 16-pixel cube, perhaps turned about one axis, each face a part of a picture. Built centred on the
// cube's middle, y up and the model's south (+z) facing out, like itemGeometry. -> a group, or null.
const models = new Map();
const loadModel = (ref) => {
  if (!/^[0-9a-f]{40}$/.test(ref || '')) return Promise.resolve(null);
  if (!models.has(ref)) models.set(ref, fetch(`${BASE()}/api/pack/${ref}`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return models.get(ref);
};
const FACE_CORNERS = { // top-left, top-right, bottom-right, bottom-left, as seen from outside
  north: (a, b) => [[b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], a[2]], [b[0], a[1], a[2]]],
  south: (a, b) => [[a[0], b[1], b[2]], [b[0], b[1], b[2]], [b[0], a[1], b[2]], [a[0], a[1], b[2]]],
  east: (a, b) => [[b[0], b[1], b[2]], [b[0], b[1], a[2]], [b[0], a[1], a[2]], [b[0], a[1], b[2]]],
  west: (a, b) => [[a[0], b[1], a[2]], [a[0], b[1], b[2]], [a[0], a[1], b[2]], [a[0], a[1], a[2]]],
  up: (a, b) => [[a[0], b[1], a[2]], [b[0], b[1], a[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]],
  down: (a, b) => [[a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], a[1], a[2]], [a[0], a[1], a[2]]],
};
const FACE_NORMAL = { north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] };
// the part of the picture a face shows when the model doesn't say (the game's own defaults)
const FACE_UV = {
  north: (a, b) => [16 - b[0], 16 - b[1], 16 - a[0], 16 - a[1]], south: (a, b) => [a[0], 16 - b[1], b[0], 16 - a[1]],
  east: (a, b) => [16 - b[2], 16 - b[1], 16 - a[2], 16 - a[1]], west: (a, b) => [a[2], 16 - b[1], b[2], 16 - a[1]],
  up: (a, b) => [a[0], a[2], b[0], b[2]], down: (a, b) => [a[0], 16 - b[2], b[0], 16 - a[2]],
};
async function elementsGroup(model, material) {
  const els = Array.isArray(model?.elements) ? model.elements.slice(0, 512) : [];
  const refs = [...new Set(els.flatMap((e) => Object.values(e.faces || {}).map((f) => f.texture)))].filter((r) => REF_RE.test(r || ''));
  const imgs = new Map(await Promise.all(refs.map(async (r) => [r, await refImage(r)])));
  const byTex = new Map(); // ref -> { pos, nor, uv }
  for (const e of els) {
    const a = e.from, b = e.to;
    const rot = e.rotation;
    let turn = null;
    if (rot && rot.angle) {
      const ax = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[rot.axis];
      const q = new THREE.Matrix4().makeRotationAxis(ax, rad(rot.angle));
      const o = rot.origin;
      // rescale: stretched across the other two axes so the box keeps its width once turned
      const k = rot.rescale ? 1 / Math.cos(rad(Math.abs(rot.angle))) : 1;
      const sc = new THREE.Matrix4().makeScale(rot.axis === 'x' ? 1 : k, rot.axis === 'y' ? 1 : k, rot.axis === 'z' ? 1 : k);
      turn = new THREE.Matrix4().makeTranslation(o[0], o[1], o[2]).multiply(q).multiply(sc).multiply(new THREE.Matrix4().makeTranslation(-o[0], -o[1], -o[2]));
    }
    for (const [side, f] of Object.entries(e.faces || {})) {
      const img = imgs.get(f.texture);
      if (!img || !FACE_CORNERS[side]) continue;
      if (!byTex.has(f.texture)) byTex.set(f.texture, { pos: [], nor: [], uv: [], img });
      const out = byTex.get(f.texture);
      const corners = FACE_CORNERS[side](a, b).map((c) => {
        const v = new THREE.Vector3(...c);
        if (turn) v.applyMatrix4(turn);
        return [v.x - 8, v.y - 8, v.z - 8];
      });
      const n = new THREE.Vector3(...FACE_NORMAL[side]);
      if (turn) n.transformDirection(turn);
      const [u1, v1, u2, v2] = Array.isArray(f.uv) ? f.uv : FACE_UV[side](a, b);
      // an animated picture is a strip of frames: the first one
      const frame = Math.min(1, img.width / img.height);
      const at = (u, v) => [u / 16, 1 - (v / 16) * frame];
      let uvs = [at(u1, v1), at(u2, v1), at(u2, v2), at(u1, v2)];
      const k = ((f.rotation || 0) / 90) % 4;
      if (k) uvs = uvs.map((_, i) => uvs[(i - k + 4) % 4]);
      for (const i of [0, 3, 2, 0, 2, 1]) { // two triangles, wound to face outward
        out.pos.push(...corners[i]);
        out.nor.push(n.x, n.y, n.z);
        out.uv.push(...uvs[i]);
      }
    }
  }
  if (!byTex.size) return null;
  const group = new THREE.Group();
  for (const { pos, nor, uv, img } of byTex.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    group.add(material(img, geo));
  }
  return group;
}

// A custom flat item's picture: its layers drawn over each other (layer0 at the bottom).
async function layeredImage(layers) {
  const imgs = (await Promise.all((layers || []).map(refImage))).filter(Boolean);
  if (!imgs.length) return null;
  if (imgs.length === 1) return imgs[0];
  const n = imgs[0].width, h = imgs[0].height;
  const c = canvas(n, h);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  for (const img of imgs) g.drawImage(img, 0, 0, n, h);
  return c;
}

/* ---------- particles around the player ---------- */

// A particle aura around the model while it holds something in the off hand, as Egg SMP shows around
// a player holding their egg (core/Aura.java in the egg mod; the Egg SMP extension, public/extensions/eggsmp/,
// asks for it). spec.aura is its look: [r, g, b, r2, g2, b2, accent particle], the main color, the accent
// color and the name of an accent particle below. Every game tick (20 a second), with spin counting 0 to 15:
//   - a small dust speck in the main color somewhere around the body,
//   - a main-color speck on a ring 0.72 blocks out, a sixteenth of a turn further round each tick
//     and rising from 0.25 to 1.3 blocks,
//   - an accent-color speck opposite it, sinking from 1.3 to 0.25,
//   - and when spin is 0, two of the accent particle at shoulder height.

const frames = (name, n, down = true) => Array.from({ length: n }, (_, i) => `${name}_${down ? n - 1 - i : i}`);
const GENERIC = frames('generic', 8); // big to small, as dust and smoke shrink away
// The accent particles, near enough to the game's: pictures (played through over its life, or one
// picked at random), size in blocks, life in ticks, how it drifts (blocks per tick), and its tint.
const ACCENT = {
  end_rod: { tex: frames('glitter', 8), size: 0.11, life: [40, 60], vy: -0.004, spread: 0.02, fade: true },
  happy_villager: { tex: ['glint'], size: 0.09, life: [16, 24], vy: 0, spread: 0.004 },
  composter: { tex: ['glint'], size: 0.09, life: [16, 24], vy: 0.004, spread: 0.004 },
  enchant: { tex: 'abcdefghijklmnopqrstuvwxyz'.split('').map((l) => `sga_${l}`), pick: true, size: 0.1, life: [30, 40], vy: -0.012, spread: 0.02, tint: [0.75, 0.8, 1] },
  nautilus: { tex: ['nautilus'], size: 0.1, life: [30, 40], vy: -0.012, spread: 0.02 },
  small_gust: { tex: frames('small_gust', 7, false), size: 0.28, life: [12, 16], vy: 0, spread: 0 },
  flame: { tex: ['flame'], size: 0.12, life: [14, 22], vy: 0.006, spread: 0.004, shrink: true },
  crimson_spore: { tex: ['generic_0'], size: 0.07, life: [40, 70], vy: -0.006, spread: 0.012, tint: [0.9, 0.4, 0.5] },
  sculk_soul: { tex: frames('sculk_soul', 11, false), size: 0.16, life: [22, 30], vy: 0.02, spread: 0.004 },
  smoke: { tex: GENERIC, size: 0.14, life: [10, 30], vy: 0.012, spread: 0.006, tint: [0.2, 0.2, 0.2] },
  crit: { tex: ['critical_hit'], size: 0.1, life: [8, 14], vy: -0.004, spread: 0.02, shrink: true },
  firework: { tex: frames('spark', 8), size: 0.1, life: [30, 46], vy: -0.004, spread: 0.02, fade: true },
  portal: { tex: GENERIC, pick: true, size: 0.1, life: [30, 40], vy: 0.008, spread: 0.02, tint: [0.75, 0.25, 0.95], shrink: true },
  electric_spark: { tex: ['glow'], size: 0.08, life: [6, 12], vy: 0, spread: 0.02, tint: [1, 0.9, 0.5] },
  heart: { tex: ['heart'], size: 0.18, life: [16, 16], vy: 0.012, spread: 0.002 },
  ash: { tex: ['generic_0'], size: 0.06, life: [30, 60], vy: -0.01, spread: 0.008, tint: [0.25, 0.25, 0.25] },
  snowflake: { tex: GENERIC, size: 0.1, life: [20, 40], vy: -0.008, spread: 0.01, tint: [0.92, 0.98, 1] },
};
const BLOCK = 16 / 0.9375; // the game draws players a touch smaller than their model: this many pixels to a block
const gauss = () => { // roughly a normal spread, like the game's
  let t = 0;
  for (let i = 0; i < 4; i++) t += Math.random();
  return (t - 2) * 1.73;
};

// The aura around the model. Positions are in blocks (feet at the origin, the game's axes turned to
// the scene's); tick() is one game tick, draw(part) places the sprites between ticks.
async function makeAura(scene, look, keep) {
  const [r, g, b, r2, g2, b2, accentName] = look;
  const accent = ACCENT[accentName] || ACCENT.end_rod;
  const names = [...new Set([...GENERIC, ...accent.tex])];
  const textures = new Map();
  await Promise.all(names.map(async (n) => {
    const img = await loadImage(TEX(`particle/${n}`));
    if (img) textures.set(n, keep(pixelTexture(img)));
  }));
  if (!textures.has('generic_0')) return null; // no particle pictures (an older Worker): no aura
  const group = new THREE.Group();
  scene.add(group);
  const live = [];
  const spare = [];
  let n = 0;

  const spawn = (p) => {
    const sprite = spare.pop() || new THREE.Sprite(keep(new THREE.SpriteMaterial({ transparent: true, alphaTest: 0.05, depthWrite: false })));
    sprite.material.color.setRGB(p.color[0], p.color[1], p.color[2], THREE.SRGBColorSpace);
    sprite.material.opacity = 1;
    group.add(sprite);
    live.push({ age: 0, px: p.x, py: p.y, pz: p.z, ...p, sprite });
  };
  // A dust speck, as the game makes one: slightly varied color, a size and life that follow its
  // scale, a slow drift that soon stops.
  const dust = (x, y, z, cr, cg, cb, scale) => {
    const f = Math.random() * 0.4 + 0.6;
    const shade = () => (Math.random() * 0.2 + 0.8) * f;
    spawn({
      x, y, z, tex: GENERIC, color: [cr * shade(), cg * shade(), cb * shade()],
      vx: gauss() * 0.004, vy: 0.01 + gauss() * 0.004, vz: gauss() * 0.004, drag: 0.96,
      size: 0.1 * (Math.random() * 0.5 + 0.5) * 2 * 0.75 * scale * 2,
      life: Math.max(1, Math.floor((8 / (Math.random() * 0.8 + 0.2)) * scale)), grow: true,
    });
  };
  const ring = (yawDeg, y, radius) => { // the game's "rotated <yaw> 0, forward <radius>"
    const a = rad(yawDeg);
    return [-Math.sin(a) * radius, y, Math.cos(a) * radius];
  };

  return {
    tick() {
      for (let i = live.length - 1; i >= 0; i--) {
        const p = live[i];
        p.px = p.x; p.py = p.y; p.pz = p.z;
        if (++p.age >= p.life) {
          group.remove(p.sprite);
          spare.push(p.sprite);
          live.splice(i, 1);
          continue;
        }
        p.x += p.vx; p.y += p.vy; p.z += p.vz;
        p.vx *= p.drag; p.vy *= p.drag; p.vz *= p.drag;
      }
      const spin = n++ % 16;
      dust(gauss() * 0.18, 0.75 + gauss() * 0.28, gauss() * 0.18, r, g, b, 0.45);
      dust(...ring(spin * 22.5, 0.25 + 0.07 * spin, 0.72), r, g, b, 0.7);
      dust(...ring(spin * 22.5 + 180, 1.3 - 0.07 * spin, 0.72), r2, g2, b2, 0.55);
      if (spin === 0) {
        for (let k = 0; k < 2; k++) {
          const [x, y, z] = ring(90, 1.05, 0.85);
          const life = accent.life[0] + Math.floor(Math.random() * (accent.life[1] - accent.life[0] + 1));
          spawn({
            x: x + gauss() * 0.08, y: y + gauss() * 0.08, z: z + gauss() * 0.08,
            tex: accent.pick ? [accent.tex[Math.floor(Math.random() * accent.tex.length)]] : accent.tex,
            color: accent.tint || [1, 1, 1], size: accent.size * (0.8 + Math.random() * 0.4), life,
            vx: gauss() * accent.spread, vy: accent.vy + gauss() * accent.spread * 0.5, vz: gauss() * accent.spread, drag: 0.96,
            fade: accent.fade, shrink: accent.shrink,
          });
        }
      }
    },
    // part: how far into the current tick (0 to 1)
    draw(part) {
      for (const p of live) {
        const t = (p.age + part) / p.life;
        const tex = textures.get(p.tex[Math.min(p.tex.length - 1, Math.floor(t * p.tex.length))]) || textures.get('generic_0');
        if (p.sprite.material.map !== tex) {
          p.sprite.material.map = tex;
          p.sprite.material.needsUpdate = true;
        }
        let size = p.size * BLOCK;
        if (p.grow) size *= Math.min(1, t * 32);
        if (p.shrink) size *= 1 - t * 0.6;
        if (p.fade) p.sprite.material.opacity = t > 0.5 ? Math.max(0, 1 - (t - 0.5) * 2) : 1;
        p.sprite.scale.set(size, size, 1);
        p.sprite.position.set(
          (p.px + (p.x - p.px) * part) * BLOCK, (p.py + (p.y - p.py) * part) * BLOCK, (p.pz + (p.z - p.pz) * part) * BLOCK);
      }
    },
    clear() {
      for (const p of live) group.remove(p.sprite);
      live.length = 0;
    },
  };
}

/* ---------- the model ---------- */

// The player's model on its own, with no scene or renderer: their skin, armor and held items, built
// exactly as on their page. Also used by the landing page's little world (public/js/home/home3d.js).
// keep(x) is given everything that needs disposing. -> { root, parts, glints, held, hasWeapon, hasEgg, itemHolder }
// root has the feet at the origin, faces +z, one unit per skin pixel; glints' time uniforms move the shimmer.
export async function buildModel(spec, keep, cancelled = () => spec.signal?.aborted) {
  const glints = [];
  const [skin, glintImg] = await Promise.all([
    loadSkin(spec.name, spec.uuid, spec.skin, spec.own),
    glintImage ??= loadImage(TEX('misc/enchanted_glint_armor')),
  ]);
  const glintTex = glintImg ? keep(pixelTexture(glintImg)) : null;
  if (glintTex) {
    glintTex.wrapS = glintTex.wrapT = THREE.RepeatWrapping;
    glintTex.magFilter = glintTex.minFilter = THREE.LinearFilter;
  }

  const material = (map) => keep(new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide }));
  const mesh = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(keep(geo), mat);
    m.position.set(x, y, z);
    return m;
  };

  // Body parts, each turning around its joint: feet at y = 0, facing +z.
  const root = new THREE.Group();
  const part = (x, y, z) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    root.add(g);
    return g;
  };
  const armW = skin.slim ? 3 : 4;
  const armY = skin.slim ? 21.5 : 22;
  const parts = {
    head: part(0, 24, 0),
    body: part(0, 24, 0),
    rightArm: part(-5, armY, 0),
    leftArm: part(5, armY, 0),
    rightLeg: part(-1.9, 12, 0),
    leftLeg: part(1.9, 12, 0),
  };
  // where each part's box sits from its joint (armor arms are 4 wide even on slim models)
  const offset = {
    head: [0, 4, 0], body: [0, -6, 0], rightLeg: [0, -6, 0], leftLeg: [0, -6, 0],
    rightArm: [skin.slim ? -0.5 : -1, -4, 0], leftArm: [skin.slim ? 0.5 : 1, -4, 0],
  };
  const armorOffset = { ...offset, rightArm: [-1, -4, 0], leftArm: [1, -4, 0] };

  const skinMat = material(keep(pixelTexture(skin.canvas)));
  const H = skin.legacy ? 32 : 64;
  // Neighbouring limbs overlap (the legs are 3.8 apart but 4 wide, armor wider still), so their
  // front and back faces would share a plane and flicker where they cross. Each part is grown by a
  // hair more than the one it overlaps, so one is always clearly in front.
  const NUDGE = { body: 0, rightArm: 0.03, leftArm: 0.03, rightLeg: 0.015, leftLeg: 0, head: 0 };
  const add = (name, w, h, d, u, v, inflate = 0, mirror = false, mat = skinMat, texW = 64, texH = H) => {
    const [x, y, z] = (mat === skinMat ? offset : armorOffset)[name];
    const m = mesh(cube(w, h, d, u, v, texW, texH, inflate + NUDGE[name], mirror), mat, x, y, z);
    parts[name].add(m);
    return m;
  };

  add('head', 8, 8, 8, 0, 0);
  add('head', 8, 8, 8, 32, 0, 0.5);
  add('body', 8, 12, 4, 16, 16);
  add('rightArm', armW, 12, 4, 40, 16);
  add('rightLeg', 4, 12, 4, 0, 16);
  if (skin.legacy) {
    add('leftArm', armW, 12, 4, 40, 16, 0, true);
    add('leftLeg', 4, 12, 4, 0, 16, 0, true);
  } else {
    add('body', 8, 12, 4, 16, 32, 0.25);
    add('rightArm', armW, 12, 4, 40, 32, 0.25);
    add('rightLeg', 4, 12, 4, 0, 32, 0.25);
    add('leftArm', armW, 12, 4, 32, 48);
    add('leftArm', armW, 12, 4, 48, 48, 0.25);
    add('leftLeg', 4, 12, 4, 16, 48);
    add('leftLeg', 4, 12, 4, 0, 48, 0.25);
  }

  // Armor
  await Promise.all(Object.entries(ARMOR).map(async ([slot, { layer, boxes }]) => {
    const item = spec.armor?.[slot];
    const c = item && await armorTexture(item, layer);
    if (!c || cancelled()) return;
    const tex = keep(pixelTexture(c));
    const mat = material(tex);
    const gmat = item.glint && glintTex ? keep(glintMaterial(tex, glintTex, ARMOR_GLINT)) : null;
    if (gmat) glints.push(gmat);
    for (const [name, w, h, d, u, v, inflate, mirror] of boxes) {
      // (a pack's armor drawn bigger than 64×32 is read by proportion: the boxes are laid out on a 64-wide sheet)
      const m = add(name, w, h, d, u, v, inflate, mirror, mat, 64, (64 * c.height) / c.width);
      m.userData.slot = slot; // for pick(): which piece the pointer is on
      if (gmat) {
        const shine = new THREE.Mesh(m.geometry, gmat);
        shine.position.copy(m.position);
        parts[name].add(shine);
      }
    }
  }));

  // An elytra in the chest slot: the two folded wings on the back, as the game's ElytraModel has them
  // at rest. Each is a 10×20×2 box (grown by 1) hung from its shoulder and overlapping the other,
  // tipped 15° away from the back and 15° outward, two pixels behind the body. The game's model has y
  // down and faces -z; here y is up and the front is +z, which is a half turn about x.
  const chest = spec.armor?.chest;
  if (chest && (chest.asset || chest.id) === 'elytra') {
    const img = await loadImage(TEX('entity/equipment/wings/elytra'));
    if (img && !cancelled()) {
      const tex = keep(pixelTexture(img));
      const mat = material(tex);
      const gmat = chest.glint && glintTex ? keep(glintMaterial(tex, glintTex, ARMOR_GLINT)) : null;
      if (gmat) glints.push(gmat);
      const TILT = Math.PI / 12;
      for (const side of [1, -1]) { // their left wing, then the right (the same picture, mirrored)
        const wing = new THREE.Group();
        wing.position.set(side * 5, 0, -2);
        wing.rotation.set(TILT, 0, side * TILT, 'ZYX');
        const m = mesh(cube(10, 20, 2, 22, 0, img.width, img.height, 1, side < 0), mat, side * -5, -10, -1);
        m.userData.slot = 'chest';
        wing.add(m);
        if (gmat) {
          const shine = new THREE.Mesh(m.geometry, gmat);
          shine.position.copy(m.position);
          wing.add(shine);
        }
        parts.body.add(wing);
      }
    }
  }

  // Held items: the weapon in the main (right) hand, the egg in the off (left) hand, placed exactly
  // as the game places them (see HELD above).
  // The item drawn in a hand, as a group of its own (not yet in the hand), or null.
  // An item from the server's resource pack drawn in 3D (a custom sword, staff or hat): its boxes, each
  // texture its own material. -> a group in the model's 16-pixel space, centred.
  const modelGroup = (model) => elementsGroup(model, (img, geo) => {
    const tex = keep(pixelTexture(img));
    return new THREE.Mesh(keep(geo), material(tex));
  });
  // A custom item's picture or model, ready to place: { node, size, display, glintTex? }, or null.
  const customItem = async (item, ctx) => {
    const look = item?.look;
    if (!look) return null;
    if (look.model) {
      const model = await loadModel(look.model);
      const node = model && await modelGroup(model);
      if (!node) return null;
      return { node, size: 16, display: look.display?.[ctx] || model.display?.[ctx] || null, solid: true };
    }
    if (look.layers?.length) {
      const img = await layeredImage(look.layers);
      if (!img) return null;
      const { geo, canvas: c, size } = itemGeometry(img);
      const tex = keep(pixelTexture(c));
      const node = new THREE.Mesh(keep(geo), material(tex));
      return { node, size, display: look.display?.[ctx] || null, hand: look.hand, tex, geo };
    }
    return null;
  };
  // A block as an item: the game's own block model (/api/mc/item/<id>.json, its boxes and textures), in the shape
  // customItem gives. null for a flat item.
  const blockItem = async (item) => {
    const id = ID_RE.test(item?.model || '') ? item.model : item?.id;
    if (!ID_RE.test(id || '')) return null;
    const def = await fetch(`${BASE()}/api/mc/item/${id}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const part = def?.parts?.find((p) => p.elements);
    if (!part) return null;
    const ref = (t) => (part.textures?.[String(t).replace(/^#/, '')] ? `mc:${part.textures[String(t).replace(/^#/, '')]}` : null);
    const elements = part.elements.map((e) => ({
      ...e, faces: Object.fromEntries(Object.entries(e.faces || {}).map(([side, f]) => [side, { ...f, texture: ref(f.texture) }])),
    }));
    const node = await modelGroup({ elements });
    return node ? { node, size: 16, display: null, solid: true } : null;
  };
  const itemHolder = async (item, arm) => {
    if (item?.special === 'shield') return shieldHolder(item, arm);
    const right = arm === 'rightArm';
    // from the server's resource pack: how it's held is its own (its display), else as the game holds
    // pictures of its kind (handheld for swords and tools)
    const custom = await customItem(item, 'thirdperson_righthand');
    if (cancelled()) return null;
    if (custom) {
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      const display = customDisplay(custom.display, right)
        || (custom.solid ? HELD.generated : custom.hand === 'handheld' || custom.hand === 'rod' ? HELD.handheld : HELD.generated);
      holder.matrix.copy(heldMatrix(display, right, custom.size, skin.slim));
      holder.add(custom.node);
      if (item.glint && glintTex && custom.tex) {
        const gmat = keep(glintMaterial(custom.tex, glintTex, new THREE.Vector2(0.5, 0.5)));
        glints.push(gmat);
        holder.userData.glint = gmat;
        holder.add(new THREE.Mesh(custom.geo, gmat));
      }
      return holder;
    }
    // an item drawn as another (a custom model the pack would draw, sent without its look): the item it's made from
    const id = item && (ID_RE.test(item.model || '') ? item.model : item.id);
    if (!id || !ID_RE.test(id)) return null;
    // a few items are drawn from a block's picture (leaves), given as texture: 'block/…'
    const path = typeof item.texture === 'string' && /^(item|block)\/[a-z0-9_]+$/.test(item.texture) ? item.texture
      : SPEAR_RE.test(id) ? `item/${id}_in_hand` : `item/${id}`;
    const img = await loadImage(TEX(path));
    if (!img || cancelled()) return null;
    const { geo, canvas: c, size } = itemGeometry(img);
    const tex = keep(pixelTexture(c));
    const mat = material(tex);
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    holder.matrix.copy(heldMatrix(displayOf(id), right, size, skin.slim));
    holder.add(new THREE.Mesh(keep(geo), mat));
    if (item.glint && glintTex) {
      const gmat = keep(glintMaterial(tex, glintTex, new THREE.Vector2(0.5, 0.5)));
      glints.push(gmat);
      holder.userData.glint = gmat;
      holder.add(new THREE.Mesh(geo, gmat));
    }
    return holder;
  };
  // The shield: its own little model (a 12×22×1 board and a 2×6×6 handle on a 64×64 sheet), held
  // upright beside the hand with its face forward, roughly as the game shows it in third person.
  const shieldHolder = async (item, arm) => {
    const img = await loadImage(TEX('entity/shield/shield_base_nopattern'));
    if (!img || cancelled()) return null;
    const tex = keep(pixelTexture(img));
    const mat = material(tex);
    const holder = new THREE.Group();
    const side = arm === 'rightArm' ? -1 : 1;
    const board = new THREE.Mesh(keep(cube(12, 22, 1, 0, 0, 64, 64)), mat);
    const handle = new THREE.Mesh(keep(cube(2, 6, 6, 26, 0, 64, 64)), mat);
    board.position.set(0, 0, 4);
    handle.position.set(0, 0, 0.5);
    holder.add(board, handle);
    if (item.glint && glintTex) {
      const gmat = keep(glintMaterial(tex, glintTex, new THREE.Vector2(2, 2)));
      glints.push(gmat);
      holder.userData.glint = gmat;
      const shine = new THREE.Mesh(board.geometry, gmat);
      shine.position.copy(board.position);
      holder.add(shine);
    }
    holder.position.set(side * 1, -9, 0);
    holder.rotation.set(Math.PI / 10, side * 0.15, 0);
    return holder;
  };
  // On the head, something that isn't armor: a player's or mob's head (a skin's head on a box a little bigger
  // than the player's own, as the game draws a worn skull), or a custom hat from the resource pack, placed
  // by its own "head" display.
  const hat = spec.armor?.head;
  if (hat && !hat.look?.wear && !BODY_ARMOR.has(hat.asset)) {
    const SKULLS = {
      skeleton_skull: ['entity/skeleton/skeleton', 64, 32], wither_skeleton_skull: ['entity/skeleton/wither_skeleton', 64, 32],
      zombie_head: ['entity/zombie/zombie', 64, 64], creeper_head: ['entity/creeper/creeper', 64, 32],
    };
    let skullImg = null, skullH = 64;
    if (hat.skull && /^[0-9a-f]{16,80}$/.test(hat.skull)) skullImg = await loadImage(`${BASE()}/api/skull/${hat.skull}`);
    // a head that only names its player: the game looks the name up, and so does this
    else if (hat.id === 'player_head' && /^[A-Za-z0-9_]{1,16}$/.test(hat.skullName || '')) {
      skullImg = await loadImage(`${BASE()}/api/skin/${hat.skullName}`) ?? await loadImage(TEX('entity/player/wide/steve'));
    } else if (hat.id === 'player_head' && !hat.look) skullImg = await loadImage(TEX('entity/player/wide/steve'));
    else if (SKULLS[hat.id]) { skullImg = await loadImage(TEX(SKULLS[hat.id][0])); skullH = SKULLS[hat.id][2]; }
    // a skin (not a mob's texture) as the game prepares it: an old one's solid hat layer left out
    if (skullImg && (hat.skull || hat.skullName) && skullImg.width === 64 && (skullImg.height === 64 || skullImg.height === 32)) skullImg = prepareSkin(skullImg).canvas;
    if (skullImg && !cancelled()) {
      const mat = material(keep(pixelTexture(skullImg)));
      const h = skullImg.height === 32 ? 32 : skullH;
      for (const [u, inflate] of [[0, 0.75], [32, 1.05]]) {
        const m = mesh(cube(8, 8, 8, u, 0, 64, h, inflate), mat, 0, 4, 0);
        m.userData.slot = 'head';
        parts.head.add(m);
      }
    } else if (!cancelled()) {
      // a custom hat from the resource pack, or a block worn as one (a sea lantern, a carved pumpkin): the game's own model
      const custom = hat.look ? await customItem(hat, 'head') : await blockItem(hat);
      if (custom && !cancelled()) {
        const holder = new THREE.Group();
        holder.matrixAutoUpdate = false;
        holder.matrix.copy(headMatrix(custom.display || (custom.solid ? { rotation: [0, 180, 0] } : HEAD_DEFAULT), custom.size));
        holder.add(custom.node);
        holder.traverse((o) => { o.userData.slot = 'head'; });
        parts.head.add(holder);
      }
    }
  }

  const held = {}; // arm -> its holder
  const holdItem = async (item, arm) => {
    const holder = await itemHolder(item, arm);
    if (!holder) return false;
    holder.traverse((o) => { o.userData.slot = arm === 'rightArm' ? 'mainhand' : 'offhand'; });
    parts[arm].add(holder);
    held[arm] = holder;
    return true;
  };
  const [hasWeapon, hasEgg] = await Promise.all([
    holdItem(spec.mainhand, 'rightArm'),
    holdItem(spec.offhand, 'leftArm'),
  ]);
  return { root, parts, glints, held, hasWeapon, hasEgg, itemHolder };
}

export async function mountPlayer(container, spec) {
  const disposables = [];
  const keep = (x) => (disposables.push(x), x);
  let disposed = false;
  const cancelled = () => disposed || spec.signal?.aborted;

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(-0.6, 1, 0.9);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  fill.position.set(0.8, 0.2, -0.6);
  scene.add(fill);

  const { root, parts, glints, held, hasEgg, itemHolder, ...built } = await buildModel(spec, keep, cancelled);
  let { hasWeapon } = built;
  scene.add(root);

  // The egg's particles, only while the egg is in the hand and things may move.
  const auraLook = Array.isArray(spec.aura) && spec.aura.length === 7 ? spec.aura : null;
  const aura = (hasEgg || spec.auraAlways) && auraLook && !reducedMotion() ? await makeAura(scene, auraLook, keep) : null;

  if (cancelled()) {
    for (const d of disposables) d.dispose?.();
    return { dispose() {} };
  }

  /* ---------- drawing ---------- */

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'p-model-canvas';
  container.append(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(26, 1, 1, 400);
  camera.position.set(0, 19, 86);
  camera.lookAt(0, 16.5, 0);
  const resize = () => {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // keep the whole player in view however narrow the box is
    camera.fov = w / h < 0.62 ? 2 * Math.atan(Math.tan((26 * Math.PI) / 360) * (0.62 / (w / h))) * (180 / Math.PI) : 26;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera); // resizing clears the canvas; don't wait a frame to redraw
    wake();
  };

  // Turning toward the pointer
  const target = { yaw: BASE_YAW, headYaw: 0, headPitch: 0 };
  const now = { yaw: BASE_YAW, headYaw: 0, headPitch: 0 };
  const onPointer = (e) => {
    if (drag) return; // while dragging, the drag alone turns the model
    const r = renderer.domElement.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height * 0.22; // around the head
    const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / (innerWidth * 0.5)));
    const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / (innerHeight * 0.5)));
    target.yaw = BASE_YAW + nx * 0.45;
    target.headYaw = nx * 0.5;
    target.headPitch = ny * 0.45;
    wake();
  };
  const onLeave = (e) => {
    if (e.relatedTarget) return;
    Object.assign(target, { yaw: BASE_YAW, headYaw: 0, headPitch: 0 });
    wake();
  };
  addEventListener('pointermove', onPointer, { passive: true });
  document.addEventListener('pointerout', onLeave);

  // Dragging turns the model all the way round, on top of the small turn toward the pointer. It
  // keeps a little momentum on release, then a moment later turns back to face the front by itself
  // (a double click does that at once).
  const canvas = renderer.domElement;
  const TURN = 0.012; // radians per pixel dragged: about half a turn across the card
  const SETTLE_MS = 2500; // how long a turned model stays turned before facing front again
  let spin = 0, spinSpeed = 0, spinHome = false, drag = null, settle = 0;
  const onDown = (e) => {
    if (e.button) return;
    drag = { id: e.pointerId, x: e.clientX, t: performance.now() };
    spinSpeed = 0;
    spinHome = false;
    clearTimeout(settle);
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    canvas.classList.add('dragging');
    e.preventDefault(); // no text selection while dragging
  };
  const onDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const t = performance.now(), d = (e.clientX - drag.x) * TURN;
    spin += d;
    const v = d / Math.max(0.004, (t - drag.t) / 1000);
    spinSpeed = spinSpeed * 0.6 + v * 0.4;
    drag.x = e.clientX;
    drag.t = t;
    wake();
  };
  const onUp = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (performance.now() - drag.t > 80 || reducedMotion()) spinSpeed = 0; // held still before letting go
    spinSpeed = Math.max(-12, Math.min(12, spinSpeed));
    drag = null;
    canvas.classList.remove('dragging');
    clearTimeout(settle);
    settle = setTimeout(() => { if (!drag && !disposed) onHome(); }, SETTLE_MS);
    wake();
  };
  const onHome = () => {
    spin = Math.atan2(Math.sin(spin), Math.cos(spin)); // the short way round
    spinSpeed = 0;
    spinHome = true;
    wake();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onDrag);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('dblclick', onHome);

  // The game's standing pose: an arm holding something is raised a tenth of a half turn, and both
  // sway gently.
  const HOLD = Math.PI / 10;
  const pose = (t) => {
    const sway = reducedMotion() ? 0 : 1;
    const z = (Math.cos(t * 1.8) * 0.05 + 0.05) * sway;
    const x = Math.sin(t * 1.34) * 0.05 * sway;
    parts.rightArm.rotation.set((hasWeapon ? -HOLD : 0) + x, 0, -z);
    parts.leftArm.rotation.set((hasEgg ? -HOLD : 0) - x, 0, z);
    root.rotation.y = now.yaw + spin;
    // the head looks at the pointer only as far as the model faces it
    const facing = Math.max(0, Math.cos(spin));
    parts.head.rotation.set(now.headPitch * facing, now.headYaw * facing, 0, 'YXZ');
  };

  let frame = 0, visible = true, last = performance.now(), auraTime = 0;
  const loop = (ms) => {
    frame = 0;
    const dt = Math.min(0.1, (ms - last) / 1000);
    last = ms;
    const k = 1 - Math.exp(-dt * 6);
    let moving = false;
    for (const key of ['yaw', 'headYaw', 'headPitch']) {
      now[key] += (target[key] - now[key]) * k;
      if (Math.abs(target[key] - now[key]) > 0.001) moving = true;
    }
    if (!drag && spinSpeed) {
      spin += spinSpeed * dt;
      spinSpeed *= Math.exp(-dt * 4);
      if (Math.abs(spinSpeed) < 0.02) spinSpeed = 0; else moving = true;
    }
    if (spinHome) {
      spin *= 1 - k;
      if (Math.abs(spin) < 0.001) { spin = 0; spinHome = false; } else moving = true;
    }
    if (drag) moving = true;
    const t = ms / 1000;
    for (const g of glints) g.uniforms.time.value = t;
    if (aura) {
      // the game's 20 ticks a second; after a pause (a hidden tab) start again rather than catch up
      auraTime += dt * 20;
      if (auraTime > 40) { aura.clear(); auraTime = 1; }
      for (; auraTime >= 1; auraTime -= 1) aura.tick();
      aura.draw(auraTime);
    }
    pose(t);
    renderer.render(scene, camera);
    if (visible && !document.hidden && (moving || !reducedMotion() || glints.length || aura)) frame = requestAnimationFrame(loop);
  };
  function wake() {
    if (!frame && visible && !document.hidden && !disposed) {
      last = performance.now();
      frame = requestAnimationFrame(loop);
    }
  }
  const seen = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    wake();
  });
  seen.observe(container);
  const sized = new ResizeObserver(resize);
  sized.observe(container);
  const onVisibility = () => wake();
  document.addEventListener('visibilitychange', onVisibility);
  resize();
  pose(0);
  renderer.render(scene, camera);

  let swapping = 0;
  const ray = new THREE.Raycaster();
  return {
    // The armor slot or hand ('head' … 'feet', 'mainhand', 'offhand') under a point on the page, or
    // null: whatever the pointer meets first, so skin in front of a piece hides it.
    pick(x, y) {
      const r = canvas.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
      ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
      const hit = ray.intersectObject(root, true).find((h) => !(h.object.material instanceof THREE.ShaderMaterial));
      return hit?.object.userData.slot ?? null;
    },
    // Puts another item in their right hand (or none), without building the rest again.
    async setMainhand(item) {
      const mine = ++swapping;
      const holder = item ? await itemHolder(item, 'rightArm') : null;
      if (mine !== swapping || disposed) return;
      const old = held.rightArm;
      if (old) {
        parts.rightArm.remove(old);
        if (old.userData.glint) glints.splice(glints.indexOf(old.userData.glint), 1);
      }
      held.rightArm = holder;
      holder?.traverse((o) => { o.userData.slot = 'mainhand'; });
      if (holder) parts.rightArm.add(holder);
      hasWeapon = !!holder;
      pose(performance.now() / 1000);
      renderer.render(scene, camera);
      wake();
    },
    dispose() {
      disposed = true;
      clearTimeout(settle);
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', onPointer);
      document.removeEventListener('pointerout', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      seen.disconnect();
      sized.disconnect();
      for (const d of disposables) d.dispose?.();
      renderer.dispose();
      // give the WebGL context back now rather than whenever it's collected: a page that swaps models (the landing
      // page's player picker) would otherwise pile them up until the browser drops its oldest, the Liveview example's
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
