// The world of the landing page's Liveview example (public/js/home/homelive.js): its blocks, the three places it's made
// of (the overworld round Birchwood's spawn, a stretch of the Nether, the End's main island), their light, and the
// meshes that draw them. Nothing here is a real server's: every block is placed by the code below, the same way
// each time.
//
// Textures are the game's own (/api/mc/textures/block/…, the ones src/pages/mcassets.js serves to the landing page),
// packed into one sheet the way Liveview packs its atlas: unpremultiplied pixels, nearest filtering, no colour
// conversion. A texture that doesn't load is a flat colour instead, so the world still draws. Blocks are drawn
// the way the game draws them: its face shading, smooth lighting and ambient occlusion, the biome colours of
// plains grass and each kind of leaves, and the shapes of torches, crops and lily pads.
//
// Each place is generated whole (blocks and light), all three in a worker while the textures load (makePlaces), since
// working them out takes long enough to be felt as the page standing still. Its meshes are made here a chunk at a time,
// nearest the camera first (Place.pump, called every frame by homelive.js), the way the game loads chunks: the
// overworld alone is 256 by 256 blocks, too much to mesh in one go.
//
// The places were designed smaller, and each still has that design in the middle: Place.shift is how far the
// design's coordinates moved, so homelive.js can keep naming spots (where each player spends their time) in them.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

/* ---------------- blocks ---------------- */

// The game's colours for plains grass, oak (and most) leaves, birch, spruce, water and lily pads
const GRASS = 0x91bd59, OAK = 0x77ab2f, BIRCH = 0x80a755, SPRUCE = 0x619961, WATER = 0x3f76e4, LILY = 0x208030;
// kind: solid (a full cube that hides what's behind it), cutout (a cube with holes: leaves, glass),
// cross (two crossed panes: flowers, grass), crop (four panes in a #: wheat), torch, flat (a lily pad on the water),
// fluid (water, lava), pane (the portal)
export const DEFS = [{ name: 'air', kind: 'air', light: 0 }];
export const B = { air: 0 };
function def(name, tex, o = {}) {
  const t = typeof tex === 'string' ? { top: tex, bottom: tex, side: tex } : tex;
  B[name] = DEFS.length;
  DEFS.push({ name, kind: 'solid', light: 0, ...t, ...o });
}
const col = (top, side = top, bottom = top) => ({ top, bottom, side });
def('grass', { top: 'grass_block_top', bottom: 'dirt', side: 'grass_side' }, { tintTop: GRASS, label: 'Grass Block' });
def('dirt', 'dirt');
def('coarse_dirt', 'coarse_dirt');
def('stone', 'stone');
def('andesite', 'andesite');
def('granite', 'granite');
def('diorite', 'diorite');
def('cobblestone', 'cobblestone');
def('mossy_cobblestone', 'mossy_cobblestone');
def('gravel', 'gravel');
def('sand', 'sand');
def('clay', 'clay');
def('snow', 'snow', { label: 'Snow Block' });
def('deepslate', col('deepslate_top', 'deepslate'));
def('bedrock', 'bedrock');
def('coal_ore', 'coal_ore');
def('iron_ore', 'iron_ore');
def('copper_ore', 'copper_ore');
def('diamond_ore', 'diamond_ore');
def('deepslate_diamond_ore', 'deepslate_diamond_ore');
def('oak_log', col('oak_log_top', 'oak_log'));
def('birch_log', col('birch_log_top', 'birch_log'));
def('spruce_log', col('spruce_log_top', 'spruce_log'));
def('oak_leaves', 'oak_leaves', { kind: 'cutout', tint: OAK, glow: 1.15 });
def('birch_leaves', 'birch_leaves', { kind: 'cutout', tint: BIRCH, glow: 1.15 });
def('spruce_leaves', 'spruce_leaves', { kind: 'cutout', tint: SPRUCE, glow: 1.15 });
def('oak_planks', 'oak_planks');
def('spruce_planks', 'spruce_planks');
def('stone_bricks', 'stone_bricks');
def('glass', 'glass', { kind: 'cutout' });
def('bookshelf', { top: 'oak_planks', bottom: 'oak_planks', side: 'bookshelf' });
def('crafting_table', { top: 'crafting_table_top', bottom: 'oak_planks', side: 'crafting_table_side', front: 'crafting_table_front' });
def('furnace', { top: 'furnace_top', bottom: 'furnace_top', side: 'furnace_side', front: 'furnace_front_on' }, { light: 13 });
def('barrel', col('barrel_top', 'barrel_side', 'barrel_bottom'));
def('farmland', { top: 'farmland_moist', bottom: 'dirt', side: 'dirt' });
def('path', { top: 'dirt_path_top', bottom: 'dirt', side: 'dirt_path_side' }, { label: 'Dirt Path' });
def('hay', col('hay_block_top', 'hay_block_side'), { label: 'Hay Bale' });
def('pumpkin', col('pumpkin_top', 'pumpkin_side'));
def('jack_o_lantern', { top: 'pumpkin_top', bottom: 'pumpkin_top', side: 'pumpkin_side', front: 'jack_o_lantern' }, { light: 15, label: 'Jack o’Lantern' });
def('obsidian', 'obsidian');
def('white_wool', 'white_wool');
def('water', 'water_still', { kind: 'fluid', tint: WATER });
def('wheat', 'wheat_stage7', { kind: 'crop', label: 'Wheat Crops' });
def('wheat_young', 'wheat_stage5', { kind: 'crop', label: 'Wheat Crops' });
def('poppy', 'poppy', { kind: 'cross' });
def('dandelion', 'dandelion', { kind: 'cross' });
def('cornflower', 'cornflower', { kind: 'cross' });
def('oxeye_daisy', 'oxeye_daisy', { kind: 'cross' });
def('azure_bluet', 'azure_bluet', { kind: 'cross' });
def('allium', 'allium', { kind: 'cross' });
def('short_grass', 'short_grass', { kind: 'cross', tint: GRASS });
def('fern', 'fern', { kind: 'cross', tint: GRASS });
def('tall_grass', 'tall_grass_bottom', { kind: 'cross', tint: GRASS });
def('tall_grass_top', 'tall_grass_top', { kind: 'cross', tint: GRASS, label: 'Tall Grass' });
def('sugar_cane', 'sugar_cane', { kind: 'cross', tint: GRASS });
def('lily_pad', 'lily_pad', { kind: 'flat', tint: LILY });
def('torch', 'torch', { kind: 'torch', light: 14 });
def('portal', 'nether_portal', { kind: 'pane', light: 11, label: 'Nether Portal' });
def('netherrack', 'netherrack');
def('nether_quartz_ore', 'nether_quartz_ore');
def('nether_gold_ore', 'nether_gold_ore');
def('soul_sand', 'soul_sand');
def('soul_soil', 'soul_soil');
def('basalt', col('basalt_top', 'basalt_side'));
def('blackstone', col('blackstone_top', 'blackstone'));
def('gilded_blackstone', 'gilded_blackstone');
def('polished_blackstone_bricks', 'polished_blackstone_bricks');
def('nether_bricks', 'nether_bricks');
def('red_nether_bricks', 'red_nether_bricks');
def('glowstone', 'glowstone', { light: 15 });
def('magma', 'magma', { light: 3, label: 'Magma Block' });
def('lava', 'lava_still', { kind: 'fluid', light: 15 });
def('crimson_stem', col('crimson_stem_top', 'crimson_stem'));
def('nether_wart_block', 'nether_wart_block');
def('crimson_nylium', { top: 'crimson_nylium', bottom: 'netherrack', side: 'crimson_nylium_side' });
def('crimson_roots', 'crimson_roots', { kind: 'cross' });
def('crimson_fungus', 'crimson_fungus', { kind: 'cross' });
def('weeping_vines', 'weeping_vines', { kind: 'cross' });
def('weeping_vines_plant', 'weeping_vines_plant', { kind: 'cross', label: 'Weeping Vines' });
def('shroomlight', 'shroomlight', { light: 15 });
def('end_stone', 'end_stone');
def('end_stone_bricks', 'end_stone_bricks');
def('purpur', 'purpur_block', { label: 'Purpur Block' });
def('purpur_pillar', col('purpur_pillar_top', 'purpur_block'));
// Under the overworld (underground below): the rest of the game's rock, its ores in deepslate, and its caves.
// Added at the end, so the ids above stay as they were.
def('tuff', 'tuff');
def('gold_ore', 'gold_ore');
def('redstone_ore', 'redstone_ore');
def('lapis_ore', 'lapis_ore', { label: 'Lapis Lazuli Ore' });
def('emerald_ore', 'emerald_ore');
def('deepslate_coal_ore', 'deepslate_coal_ore');
def('deepslate_iron_ore', 'deepslate_iron_ore');
def('deepslate_copper_ore', 'deepslate_copper_ore');
def('deepslate_gold_ore', 'deepslate_gold_ore');
def('deepslate_redstone_ore', 'deepslate_redstone_ore');
def('deepslate_lapis_ore', 'deepslate_lapis_ore', { label: 'Deepslate Lapis Lazuli Ore' });
def('dripstone_block', 'dripstone_block');
def('dripstone_down', 'pointed_dripstone_down_frustum', { kind: 'cross', label: 'Pointed Dripstone' });
def('dripstone_down_tip', 'pointed_dripstone_down_tip', { kind: 'cross', label: 'Pointed Dripstone' });
def('dripstone_up', 'pointed_dripstone_up_frustum', { kind: 'cross', label: 'Pointed Dripstone' });
def('dripstone_up_tip', 'pointed_dripstone_up_tip', { kind: 'cross', label: 'Pointed Dripstone' });
def('moss_block', 'moss_block');
def('cave_vines', 'cave_vines_plant', { kind: 'cross', label: 'Cave Vines' });
def('cave_vines_lit', 'cave_vines_lit', { kind: 'cross', light: 14, label: 'Cave Vines' });
def('amethyst_block', 'amethyst_block', { label: 'Block of Amethyst' });
def('budding_amethyst', 'budding_amethyst');
def('calcite', 'calcite');
def('smooth_basalt', 'smooth_basalt');
def('amethyst_cluster', 'amethyst_cluster', { kind: 'cross', light: 5 });
def('rail', 'rail', { kind: 'flat' });

const opaque = (id) => DEFS[id].kind === 'solid';
const plant = (id) => { const k = DEFS[id].kind; return k === 'cross' || k === 'crop' || k === 'torch' || k === 'flat'; };
export const blockName = (id) => DEFS[id].label || DEFS[id].name.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/* ---------------- the texture sheet ---------------- */

// what a tile is when its texture didn't load
const FLAT = {
  grass_block_top: '#7fae55', grass_side: '#8a6a45', dirt: '#866043', coarse_dirt: '#77553b', stone: '#7d7d7d', andesite: '#888889', granite: '#956756',
  diorite: '#bcbcbc', cobblestone: '#7a7a7a', mossy_cobblestone: '#6f7d62', gravel: '#837f7e', sand: '#dbcfa3', clay: '#a0a6b3', snow: '#f9fefe',
  deepslate: '#4f4f52', bedrock: '#555', coal_ore: '#6d6d6d', iron_ore: '#8a7f77', copper_ore: '#7c7d70', diamond_ore: '#7c9a99',
  deepslate_diamond_ore: '#53706f', oak_log: '#6b5433', oak_log_top: '#b08e5a', birch_log: '#d7d3cb', birch_log_top: '#c0ae78', spruce_log: '#3b2610',
  spruce_log_top: '#6c5030', oak_leaves: '#9a9a9a', birch_leaves: '#9a9a9a', spruce_leaves: '#7e7e7e', oak_planks: '#a2824e', spruce_planks: '#72552f',
  stone_bricks: '#7a7a7a', glass: '#c7e3ea', bookshelf: '#8a6b3d', crafting_table_top: '#7b5a35', crafting_table_side: '#8a6b3d',
  crafting_table_front: '#8a6b3d', furnace_front_on: '#7a6a5a', furnace_side: '#6f6f6f', furnace_top: '#6a6a6a', barrel_top: '#8a6a40',
  barrel_side: '#7d5f36', barrel_bottom: '#7d5f36', farmland_moist: '#51331a', wheat_stage7: '#c9a640', wheat_stage5: '#8fa33a',
  dirt_path_top: '#94793f', dirt_path_side: '#866043', hay_block_side: '#b79a18', hay_block_top: '#b59d1e', pumpkin_side: '#c67616',
  pumpkin_top: '#b56c12', jack_o_lantern: '#d68a1e', obsidian: '#15101f', white_wool: '#e9ecec', water_still: '#bcbcbc', poppy: '#c62b23',
  dandelion: '#f5d43a', cornflower: '#4c6fd6', oxeye_daisy: '#d6e0e0', azure_bluet: '#a9c0e0', allium: '#b878e0', short_grass: '#a8a8a8',
  fern: '#9a9a9a', tall_grass_bottom: '#a8a8a8', tall_grass_top: '#a8a8a8', sugar_cane: '#aadb74', lily_pad: '#888', torch: '#f5c84a',
  nether_portal: '#7b2fd0', netherrack: '#6e3533', nether_quartz_ore: '#7d4b46', nether_gold_ore: '#7d5236', soul_sand: '#51402f',
  soul_soil: '#4b3a2f', basalt_side: '#4a4a50', basalt_top: '#515156', blackstone: '#2a2328', blackstone_top: '#2a2328',
  gilded_blackstone: '#3a2a20', polished_blackstone_bricks: '#302a30', nether_bricks: '#2d1619', red_nether_bricks: '#450709', glowstone: '#ab8654',
  magma: '#8e4517', lava_still: '#d4631a', crimson_stem: '#5c2d40', crimson_stem_top: '#70333f', nether_wart_block: '#730302',
  crimson_nylium: '#831f1f', crimson_nylium_side: '#782c2b', crimson_roots: '#7e0a1e', crimson_fungus: '#a12a2a', weeping_vines: '#7e0a10',
  weeping_vines_plant: '#7e0a10', shroomlight: '#f1924a', end_stone: '#dbde9e', end_stone_bricks: '#dae0a2', purpur_block: '#a97da9',
  purpur_pillar_top: '#aa7faa',
};
const ANIMATED = { water_still: 2, lava_still: 3, nether_portal: 1 }; // game ticks per frame
const TILE = 16, COLS = 16;

// Same decode Liveview uses for the game's atlas: no premultiplied alpha, no colour-space conversion,
// so a flower's transparent pixels stay transparent and a dark block keeps its real pixels.
const loadImage = async (url) => {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', imageOrientation: 'none' });
  } catch {
    return null;
  }
};

// -> { texture, uv(name) -> [col, row], tick(seconds) } once every texture is in (or has failed)
export async function loadAtlas() {
  const names = new Set();
  for (const d of DEFS) for (const k of ['top', 'bottom', 'side', 'front']) if (d[k]) names.add(d[k]);
  const list = [...names];
  const files = new Set(list.map((n) => (n === 'grass_side' ? 'grass_block_side' : n)));
  files.add('grass_block_side_overlay');
  const images = new Map(await Promise.all([...files].map(async (f) => [f, await loadImage(`/api/mc/textures/block/${f}.png`)])));
  const missing = [...images.values()].filter((img) => !img).length;

  const canvas = document.createElement('canvas');
  canvas.width = COLS * TILE;
  canvas.height = Math.ceil(list.length / COLS) * TILE;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  const where = new Map(list.map((n, i) => [n, [i % COLS, Math.floor(i / COLS)]]));
  const animated = [];

  const flat = (name, x, y) => {
    g.fillStyle = FLAT[name] || '#888';
    g.fillRect(x, y, TILE, TILE);
    // a little grain, so a flat tile still reads as a block
    for (let i = 0; i < 40; i++) {
      g.fillStyle = i % 2 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.06)';
      g.fillRect(x + ((i * 7) % TILE), y + ((i * 11 + (i >> 2)) % TILE), 1, 1);
    }
  };
  const draw = (name, frame = 0) => {
    const [cx, cy] = where.get(name), x = cx * TILE, y = cy * TILE;
    g.clearRect(x, y, TILE, TILE);
    const img = images.get(name === 'grass_side' ? 'grass_block_side' : name);
    if (!img) return flat(name, x, y);
    const frames = Math.max(1, Math.floor(img.height / img.width));
    g.drawImage(img, 0, (frame % frames) * img.width, img.width, img.width, x, y, TILE, TILE);
    if (name === 'grass_side') {
      // the grey fringe of grass over the dirt, in the grass's colour
      const over = images.get('grass_block_side_overlay');
      if (!over) return;
      const tmp = document.createElement('canvas');
      tmp.width = tmp.height = TILE;
      const t = tmp.getContext('2d');
      t.drawImage(over, 0, 0, TILE, TILE);
      t.globalCompositeOperation = 'multiply';
      t.fillStyle = `#${GRASS.toString(16).padStart(6, '0')}`;
      t.fillRect(0, 0, TILE, TILE);
      t.globalCompositeOperation = 'destination-in';
      t.drawImage(over, 0, 0, TILE, TILE);
      g.drawImage(tmp, x, y);
    }
  };
  for (const name of list) {
    draw(name);
    const img = images.get(name);
    if (ANIMATED[name] && img && img.height > img.width) animated.push({ name, every: ANIMATED[name] / 20, at: 0, frame: 0 });
  }

  // The canvas stays the texture, so water, lava and the portal can repaint a frame onto it.
  // flipY stays on, matching the UVs (v = 1 − canvas y): the top of a grass tile stays the top of the block.
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.premultiplyAlpha = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return {
    texture, missing, size: [canvas.width, canvas.height],
    uv: (name) => where.get(name),
    // water, lava and the portal move
    tick(dt) {
      let changed = false;
      for (const a of animated) {
        a.at += dt;
        if (a.at < a.every) continue;
        a.frame += Math.floor(a.at / a.every);
        a.at %= a.every;
        draw(a.name, a.frame);
        changed = true;
      }
      if (changed) texture.needsUpdate = true;
    },
  };
}

/* ---------------- a place: a box of blocks ---------------- */

const hash2 = (x, z, seed) => {
  let h = (x * 374761393 + z * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const hash3 = (x, y, z, seed) => hash2(x + y * 131, z - y * 71, seed);
const smooth = (t) => t * t * (3 - 2 * t);
function noise(x, z, seed) {
  const x0 = Math.floor(x), z0 = Math.floor(z), fx = smooth(x - x0), fz = smooth(z - z0);
  const a = hash2(x0, z0, seed), b = hash2(x0 + 1, z0, seed), c = hash2(x0, z0 + 1, seed), d = hash2(x0 + 1, z0 + 1, seed);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const seq = (seed) => { let s = seed; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };
// Smooth 3D noise over a box (0 to 1, mostly near 0.5): random values on a lattice of cx × cy × cz blocks, blended
// between them. The lattice is made once, so reading it a few million times (caves, blobs of rock) stays quick.
function field(sx, sy, sz, cx, cy, cz, seed) {
  const nx = Math.ceil(sx / cx) + 2, ny = Math.ceil(sy / cy) + 2, nz = Math.ceil(sz / cz) + 2;
  const v = new Float32Array(nx * ny * nz);
  for (let i = 0; i < v.length; i++) v[i] = hash2(i, seed, seed);
  const at = (x, y, z) => {
    const fx = x / cx, fy = y / cy, fz = z / cz;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
    const tx = smooth(fx - x0), ty = smooth(fy - y0), tz = smooth(fz - z0);
    const i = (y0 * nz + z0) * nx + x0, j = i + nx * nz;
    const a = v[i] + (v[i + 1] - v[i]) * tx, b = v[i + nx] + (v[i + nx + 1] - v[i + nx]) * tx;
    const c = v[j] + (v[j + 1] - v[j]) * tx, d = v[j + nx] + (v[j + nx + 1] - v[j + nx]) * tx;
    const lo = a + (b - a) * tz, hi = c + (d - c) * tz;
    return lo + (hi - lo) * ty;
  };
  // A whole column at once (x and z fixed): blended across x and z once for each lattice height, then only up the
  // column, which is what the underground's loops need.
  const ys = new Float32Array(ny);
  at.column = (x, z, out) => {
    const fx = x / cx, fz = z / cz, x0 = Math.floor(fx), z0 = Math.floor(fz), tx = smooth(fx - x0), tz = smooth(fz - z0);
    for (let j = 0; j < ny; j++) {
      const i = (j * nz + z0) * nx + x0;
      const a = v[i] + (v[i + 1] - v[i]) * tx, b = v[i + nx] + (v[i + nx + 1] - v[i + nx]) * tx;
      ys[j] = a + (b - a) * tz;
    }
    for (let y = 0; y < out.length; y++) {
      const fy = y / cy, j = Math.floor(fy), t = smooth(fy - j);
      out[y] = ys[j] + (ys[j + 1] - ys[j]) * t;
    }
    return out;
  };
  return at;
}

class Place {
  constructor(sx, sy, sz, shift = 0) {
    this.sx = sx; this.sy = sy; this.sz = sz;
    this.shift = shift; // how far the place's design moved into the middle of the bigger box (homelive.js's spots are in the design)
    this.blocks = new Uint8Array(sx * sy * sz);
    this.ground = new Int16Array(sx * sz).fill(-1); // the block walked on in each column, -1 where nothing is
    this.blocked = new Uint8Array(sx * sz); // where nobody walks: water, trees, walls, crops
    this.barrels = [];
  }
  inside(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < this.sx && y < this.sy && z < this.sz; }
  get(x, y, z) { return this.inside(x, y, z) ? this.blocks[(y * this.sz + z) * this.sx + x] : 0; }
  set(x, y, z, id) { if (this.inside(x, y, z)) this.blocks[(y * this.sz + z) * this.sx + x] = id; }
  fill(x0, y0, z0, x1, y1, z1, id) {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.set(x, y, z, id);
  }
  block(x, z, on = 1) { if (x >= 0 && z >= 0 && x < this.sx && z < this.sz) this.blocked[z * this.sx + x] = on; }
  isBlocked(x, z) { return x < 0 || z < 0 || x >= this.sx || z >= this.sz || !!this.blocked[z * this.sx + x]; }
  blockRect(x0, z0, x1, z1) { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.block(x, z); }
  groundAt(x, z) { return x >= 0 && z >= 0 && x < this.sx && z < this.sz ? this.ground[z * this.sx + x] : -1; }
  // somewhere a player or a sheep can stand
  walkable(x, z) { return this.groundAt(x, z) >= 0 && !this.blocked[z * this.sx + x]; }
  // the top of the highest block in a column, for the camera
  top(x, z) {
    for (let y = this.sy - 1; y >= 0; y--) if (this.get(x, y, z)) return y + 1;
    return 0;
  }
  // The same place seen through its design's coordinates (shifted by s): what the parts drawn at the small size use.
  view(s) {
    const w = this;
    return {
      get: (x, y, z) => w.get(x + s, y, z + s), set: (x, y, z, id) => w.set(x + s, y, z + s, id),
      fill: (x0, y0, z0, x1, y1, z1, id) => w.fill(x0 + s, y0, z0 + s, x1 + s, y1, z1 + s, id),
      block: (x, z, on) => w.block(x + s, z + s, on), blockRect: (x0, z0, x1, z1) => w.blockRect(x0 + s, z0 + s, x1 + s, z1 + s),
      groundAt: (x, z) => w.groundAt(x + s, z + s),
      barrel: (b) => w.barrels.push({ ...b, x: b.x + s, z: b.z + s }),
    };
  }
}

/* ---------------- trees ---------------- */

function tree(w, x, z, y, kind, r) {
  if (kind === 'spruce') return spruce(w, x, z, y, r);
  const log = kind === 'birch' ? B.birch_log : B.oak_log, leaves = kind === 'birch' ? B.birch_leaves : B.oak_leaves;
  const tall = (kind === 'birch' ? 5 : 4) + Math.floor(r() * 2);
  const top = y + tall;
  for (let dy = -2; dy <= 1; dy++) {
    const wide = dy < 0 ? 2 : 1;
    for (let dz = -wide; dz <= wide; dz++) {
      for (let dx = -wide; dx <= wide; dx++) {
        const corner = Math.abs(dx) === wide && Math.abs(dz) === wide;
        if (corner && (dy === 1 || r() < 0.5)) continue;
        if (!w.get(x + dx, top + dy, z + dz)) w.set(x + dx, top + dy, z + dz, leaves);
      }
    }
  }
  for (let i = 0; i < tall; i++) w.set(x, y + i, z, log);
  w.block(x, z);
}
// the game's spruce: a tall trunk and rings of leaves that narrow to a point
function spruce(w, x, z, y, r) {
  const tall = 7 + Math.floor(r() * 4), bare = 1 + Math.floor(r() * 2);
  let wide = 0;
  for (let dy = tall + 1; dy >= bare; dy--) {
    const yy = y + dy;
    for (let dz = -wide; dz <= wide; dz++) {
      for (let dx = -wide; dx <= wide; dx++) {
        if (wide > 0 && Math.abs(dx) === wide && Math.abs(dz) === wide) continue;
        if (!w.get(x + dx, yy, z + dz)) w.set(x + dx, yy, z + dz, B.spruce_leaves);
      }
    }
    wide = dy > tall - 1 ? 1 : wide >= (dy > tall / 2 ? 2 : 3) ? 0 : wide + 1;
  }
  for (let i = 0; i < tall; i++) w.set(x, y + i, z, B.spruce_log);
  w.block(x, z);
}

/* ---------------- the overworld: Birchwood's spawn and the country round it ---------------- */

function overworld() {
  const N = 256, O = 88, w = new Place(N, 56, N, O), v = w.view(O);
  const WL = 11; // the sea level of the pond and the lake
  const POND = [18 + O, 59 + O, 9.5], HILL = [61 + O, 17 + O, 19];
  const PEAK = [206, 50, 44], LAKE = [48, 196, 31], MEADOW = [176, 196, 30];
  const flat = [[40 + O, 40 + O, 13], [57 + O, 47 + O, 7]]; // the village and the big oak: level ground
  const height = (x, z) => {
    let h = 15 + (noise(x / 21, z / 21, 3) - 0.5) * 6 + (noise(x / 8, z / 8, 9) - 0.5) * 2.4 + (noise(x / 64, z / 64, 12) - 0.5) * 8;
    const dh = Math.hypot(x - HILL[0], z - HILL[1]) / HILL[2];
    if (dh < 1) h += smooth(1 - dh) * 12;
    // the mountain in the north-east: a ridge of stone with snow on top
    const dk = Math.hypot(x - PEAK[0], (z - PEAK[1]) * 1.25) / PEAK[2];
    if (dk < 1) h += smooth(1 - dk) * 26 + (noise(x / 6, z / 6, 13) - 0.5) * 6 * smooth(1 - dk);
    for (const [fx, fz, fr] of flat) {
      const d = Math.hypot(x - fx, z - fz) / fr;
      if (d < 1.5) h += (14 - h) * smooth(clamp((1.5 - d) * 2, 0, 1));
    }
    h = Math.max(h, 12.4);
    const dp = Math.hypot(x - POND[0], z - POND[1]) / POND[2];
    if (dp < 1.25) h += (7.5 - h) * smooth(clamp((1.25 - dp) * 2.2, 0, 1));
    const dl = Math.hypot(x - LAKE[0], z - LAKE[1]) / LAKE[2] + (noise(x / 12, z / 12, 14) - 0.5) * 0.4;
    if (dl < 1.25) h += (5.5 - h) * smooth(clamp((1.25 - dl) * 2.2, 0, 1));
    return Math.round(Math.min(h, 47));
  };
  const taiga = (x, z) => Math.hypot(x - PEAK[0], z - PEAK[1]) < 96;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const g = height(x, z);
      const shore = g <= WL + 1, rocky = g >= 25 || (g >= 21 && hash2(x, z, 5) < 0.45), snowy = g >= 34 + hash2(x, z, 15) * 3;
      for (let y = 0; y <= g; y++) {
        let id;
        if (y === 0) id = B.bedrock;
        else if (y < 4) id = hash3(x, y, z, 21) < 0.022 ? B.deepslate_diamond_ore : B.deepslate;
        else if (y === g && snowy) id = B.snow;
        else if (y < g - 3 || rocky) {
          const r = hash3(x, y, z, 22), vein = noise(x / 5 + y * 0.37, z / 5 - y * 0.21, 23);
          id = r < 0.03 ? B.coal_ore : r < 0.05 ? B.iron_ore : r < 0.058 ? B.copper_ore : r < 0.064 && y < 9 ? B.diamond_ore
            : vein > 0.8 ? B.andesite : vein < 0.14 ? B.granite : vein > 0.74 && y > 20 ? B.diorite
              : rocky && r > 0.9 ? B.cobblestone : rocky && r > 0.86 ? B.gravel : B.stone;
        } else if (shore) id = y === g && g < WL - 2 ? (hash2(x, z, 6) < 0.3 ? B.gravel : hash2(x, z, 7) < 0.2 ? B.clay : B.sand) : B.sand;
        else if (y === g) id = taiga(x, z) && hash2(x, z, 8) < 0.1 ? B.coarse_dirt : B.grass;
        else id = B.dirt;
        w.set(x, y, z, id);
      }
      for (let y = g + 1; y <= WL; y++) w.set(x, y, z, B.water);
      w.ground[z * N + x] = g;
      if (g < WL) w.block(x, z);
    }
  }
  const G = 14; // the village's ground

  // the paths: a cross through the plaza, out to each door, the farm and the portal
  const path = (x0, z0, x1, z1) => {
    for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) if (v.get(x, v.groundAt(x, z), z) === B.grass) v.set(x, v.groundAt(x, z), z, B.path);
  };
  path(33, 40, 56, 41); path(40, 36, 41, 48); path(47, 39, 47, 40); path(36, 36, 39, 36); path(56, 42, 58, 46);

  // the oak house: cobble footing, plank walls, glass, a spruce roof; inside, what a base starts with
  const house = (x0, z0, x1, z1, wall, corner, door) => {
    v.fill(x0, G, z0, x1, G, z1, B.oak_planks);
    for (let y = G + 1; y <= G + 3; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const edgeX = x === x0 || x === x1, edgeZ = z === z0 || z === z1;
          if (!edgeX && !edgeZ) continue;
          const mid = (edgeZ && x > x0 + 1 && x < x1 - 1) || (edgeX && z > z0 + 1 && z < z1 - 1);
          v.set(x, y, z, edgeX && edgeZ ? corner : y === G + 1 ? B.cobblestone : y === G + 2 && mid ? B.glass : wall);
        }
      }
    }
    for (let k = 0; x0 - 1 + k <= x1 + 1 - k && z0 - 1 + k <= z1 + 1 - k; k++) {
      v.fill(x0 - 1 + k, G + 4 + k, z0 - 1 + k, x1 + 1 - k, G + 4 + k, z1 + 1 - k, B.spruce_planks);
      // hollow under the roof, so it's a room and not a block of wood
      if (k > 0 && x0 + k <= x1 - k && z0 + k <= z1 - k) v.fill(x0 + k, G + 3 + k, z0 + k, x1 - k, G + 3 + k, z1 - k, B.air);
    }
    v.set(door[0], G + 1, door[1], B.air);
    v.set(door[0], G + 2, door[1], B.air);
    v.blockRect(x0 - 1, z0 - 1, x1 + 1, z1 + 1);
  };
  house(44, 33, 50, 38, B.oak_planks, B.oak_log, [47, 38]);
  v.set(45, G + 1, 34, B.crafting_table); v.set(46, G + 1, 34, B.furnace); v.set(49, G + 1, 34, B.bookshelf); v.set(49, G + 2, 34, B.bookshelf);
  v.set(49, G + 1, 35, B.barrel); v.barrel({ x: 49, y: G + 1, z: 35, name: 'Pebble_’s barrel', kind: 'home' });
  v.set(45, G + 1, 36, B.torch);
  house(30, 34, 35, 38, B.stone_bricks, B.birch_log, [35, 36]);
  v.set(31, G + 1, 35, B.crafting_table); v.set(31, G + 1, 37, B.hay); v.set(32, G + 1, 36, B.torch);

  // the plaza: the community barrel everyone keeps taking from, and torches at its corners
  v.set(42, G + 1, 42, B.barrel); v.barrel({ x: 42, y: G + 1, z: 42, name: 'Community barrel', kind: 'community' });
  v.block(42, 42);
  for (const [x, z] of [[39, 39], [42, 39], [39, 42], [48, 42], [34, 39], [55, 43]]) { v.set(x, G + 1, z, B.torch); v.block(x, z); }

  // the farm: wheat either side of a channel (the far rows replanted later), hay, and the pumpkins nobody picked
  v.fill(29, G, 44, 37, G, 50, B.farmland);
  for (let x = 29; x <= 37; x++) for (let z = 44; z <= 50; z++) if (z === 47) v.set(x, G, z, B.water); else v.set(x, G + 1, z, z > 48 && x > 33 ? B.wheat_young : B.wheat);
  for (let x = 28; x <= 38; x++) for (const z of [43, 51]) v.set(x, G, z, B.oak_log);
  for (let z = 43; z <= 51; z++) for (const x of [28, 38]) v.set(x, G, z, B.oak_log);
  v.blockRect(29, 44, 37, 50);
  v.set(39, G + 1, 45, B.hay); v.set(39, G + 1, 46, B.hay); v.set(39, G + 2, 45, B.hay); v.block(39, 45); v.block(39, 46);
  v.set(27, G + 1, 47, B.pumpkin); v.set(27, G + 1, 45, B.jack_o_lantern); v.set(26, G + 1, 49, B.pumpkin);
  for (const [x, z] of [[27, 47], [27, 45], [26, 49]]) v.block(x, z);

  // the big oak, and the portal next to it
  for (let y = G + 1; y <= G + 10; y++) v.fill(53, y, 46, 54, y, 47, B.oak_log);
  for (let y = G + 7; y <= G + 14; y++) {
    const r = y < G + 9 ? 3.4 : y < G + 12 ? 5.3 : y < G + 14 ? 3.8 : 2.2;
    for (let z = 41; z <= 53; z++) for (let x = 48; x <= 60; x++) {
      if (Math.hypot(x - 54, z - 47) + hash3(x, y, z, 31) * 1.3 < r && !v.get(x, y, z)) v.set(x, y, z, B.oak_leaves);
    }
  }
  v.blockRect(53, 46, 54, 47);
  v.fill(58, G + 1, 49, 61, G + 5, 49, B.obsidian);
  v.fill(59, G + 2, 49, 60, G + 4, 49, B.portal);
  v.blockRect(58, 49, 61, 49);
  // where players walk into it, and where they come out (both sides of the frame)
  w.portal = { x: 59.9 + O, z: 48.2 + O, back: [59.9 + O, 47.2 + O], facing: 0, at: [59 + O, G + 2, 49 + O] };

  // a little digging on the hill: cobble, a torch, the ore someone hasn't mined yet
  for (const [x, z] of [[55, 22], [57, 24], [60, 26]]) {
    const g = v.groundAt(x, z);
    v.set(x, g, z, B.cobblestone); v.set(x, g + 1, z, B.torch); v.block(x, z);
  }
  for (const [x, z, id] of [[58, 21, B.coal_ore], [59, 21, B.coal_ore], [62, 23, B.iron_ore], [63, 22, B.iron_ore], [56, 19, B.mossy_cobblestone]]) v.set(x, v.groundAt(x, z), z, id);

  // Trees by what the land is: spruces under the mountain, a birch wood in the west, oaks and birches dotted over
  // the plains, none in the village, the farm or by the portal.
  const r = seq(12345);
  const taken = new Uint8Array(N * N);
  const near = (x, z, k) => { for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) if (taken[(z + dz) * N + x + dx]) return true; return false; };
  for (let z = 3; z < N - 3; z++) {
    for (let x = 3; x < N - 3; x++) {
      const conifer = taiga(x, z), birchWood = x < 84 && z < 168 && !conifer;
      const odds = conifer ? 0.05 : birchWood ? 0.045 : 0.008;
      if (hash2(x, z, 88) > odds) continue;
      const g = w.groundAt(x, z), top = w.get(x, g, z);
      if ((top !== B.grass && top !== B.coarse_dirt) || w.blocked[z * N + x] || w.get(x, g + 1, z) || g > 31) continue;
      if (Math.hypot(x - 40 - O, z - 40 - O) < 13 || Math.hypot(x - 56 - O, z - 47 - O) < 9 || (x > 24 + O && x < 42 + O && z > 40 + O && z < 54 + O)) continue;
      if (near(x, z, conifer ? 2 : 3)) continue;
      taken[z * N + x] = 1;
      tree(w, x, z, g + 1, conifer ? 'spruce' : birchWood ? (r() < 0.85 ? 'birch' : 'oak') : r() < 0.6 ? 'birch' : 'oak', r);
    }
  }
  // grass, ferns and flowers; a meadow of them in the south-east; sugar cane by the water, lily pads on it
  for (let z = 1; z < N - 1; z++) {
    for (let x = 1; x < N - 1; x++) {
      const g = w.groundAt(x, z), top = w.get(x, g, z);
      if (g < WL) {
        if (g < WL - 1 && hash2(x, z, 79) < 0.025 && !w.get(x, WL + 1, z)) w.set(x, WL + 1, z, B.lily_pad);
        continue;
      }
      if (w.get(x, g + 1, z)) continue;
      const wet = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => w.get(x + dx, g, z + dz) === B.water);
      if (wet && g === WL && (top === B.sand || top === B.grass) && hash2(x, z, 80) < 0.3) {
        const tall = 1 + Math.floor(hash2(x, z, 81) * 3);
        for (let i = 1; i <= tall; i++) w.set(x, g + i, z, B.sugar_cane);
        w.block(x, z);
        continue;
      }
      if (top !== B.grass) continue;
      const v2 = hash2(x, z, 77), meadow = Math.hypot(x - MEADOW[0], z - MEADOW[1]) < MEADOW[2] * (0.8 + noise(x / 9, z / 9, 82) * 0.4);
      if (meadow) {
        const f = [B.oxeye_daisy, B.azure_bluet, B.allium, B.poppy, B.dandelion, B.cornflower];
        if (v2 < 0.3) w.set(x, g + 1, z, f[Math.floor(noise(x / 4, z / 4, 83) * f.length * 0.999)]);
        else if (v2 < 0.42) { w.set(x, g + 1, z, B.tall_grass); w.set(x, g + 2, z, B.tall_grass_top); }
        else if (v2 < 0.6) w.set(x, g + 1, z, B.short_grass);
        continue;
      }
      if (taiga(x, z)) {
        if (v2 < 0.14) w.set(x, g + 1, z, B.fern);
        else if (v2 < 0.2) w.set(x, g + 1, z, B.short_grass);
        continue;
      }
      if (v2 < 0.11) w.set(x, g + 1, z, B.short_grass);
      else if (v2 < 0.125) { w.set(x, g + 1, z, B.tall_grass); w.set(x, g + 2, z, B.tall_grass_top); }
      else if (v2 < 0.137) w.set(x, g + 1, z, B.poppy);
      else if (v2 < 0.151) w.set(x, g + 1, z, B.dandelion);
      else if (v2 < 0.159) w.set(x, g + 1, z, B.cornflower);
      else if (v2 < 0.165) w.set(x, g + 1, z, B.oxeye_daisy);
    }
  }
  // everything above stands on DEEP more blocks of rock, with the game's caves and ores in it (underground below)
  const deep = underground(w, { peak: PEAK, mine: [20 + O, 46 + O] });
  return Object.assign(deep, {
    name: 'Overworld', sky: true, ambient: 0, fog: [96, 200], skyColor: 0x78a7ff, fogColor: 0xc0d8ff,
    origin: [88 - O, 50 - DEEP, -378 - O], // what the corner of the box is called in the game's coordinates
    spawn: [43.5 + O, 40.5 + O], centre: [42 + O, 17 + DEEP, 42 + O], orbit: [27, 13], camTop: 92 + DEEP, clouds: 66 + DEEP,
    portal: { ...w.portal, at: [w.portal.at[0], w.portal.at[1] + DEEP, w.portal.at[2]] },
  });
}

/* ---------------- under the overworld ---------------- */

// The overworld above is drawn with its surface about 15 blocks over the bottom of its box. Here it's lifted DEEP
// blocks, onto rock made the way the game makes it: stone with blobs of andesite, granite, diorite, gravel and dirt,
// deepslate and tuff below the game's y 8 (fading in from y 8 to 0) over a ragged floor of bedrock; ores in veins,
// each at the heights the game puts it (diamonds and redstone deep, coal high, emeralds only in the mountain); and
// caves: big caverns and long winding tunnels that stay a few blocks under the ground, lava pooled at the bottom,
// some flooded (with walls of stone where the water stops, as the game's aquifers have), a dripstone cave and a lush
// cave with moss and glowing cave vines, two amethyst geodes, and a player's strip mine with rails and torches.
// Everything is from the same seeds, so the world is the same on every visit.
const DEEP = 48;
function underground(top, { peak, mine }) {
  const { sx, sz } = top, sy = top.sy + DEEP, layer = sx * sz;
  const w = new Place(sx, sy, sz, top.shift);
  w.blocks.set(top.blocks, DEEP * layer);
  w.blocked.set(top.blocked);
  for (let i = 0; i < layer; i++) w.ground[i] = top.ground[i] < 0 ? -1 : top.ground[i] + DEEP;
  w.barrels = top.barrels.map((b) => ({ ...b, y: b.y + DEEP }));
  const OY = 50 - DEEP; // the game's y at the bottom of the box
  const ROCK = new Set([B.stone, B.andesite, B.granite, B.diorite, B.deepslate, B.tuff]);
  const OLD = new Set([B.stone, B.andesite, B.granite, B.diorite, B.deepslate, B.bedrock, B.coal_ore, B.iron_ore, B.copper_ore,
    B.diamond_ore, B.deepslate_diamond_ore]);
  const blobA = field(sx, sy, sz, 7, 4, 7, 51), blobB = field(sx, sy, sz, 7, 4, 7, 52);

  // the rock: everything below the dirt (the old stone, with its ores, is made again here). Deepslate fades in over
  // the game's y 14 to 6 rather than 8 to 0, so the bottom of the box (the game's y 2) shows the deepslate layer.
  const { blocks } = w;
  const colA = new Float32Array(sy), colB = new Float32Array(sy);
  const rock = (x, y, z) => {
    if (y === 0 || (y < 5 && hash3(x, y, z, 31) * 5 < 5 - y)) return B.bedrock;
    const gy = y + OY, a = colA[y];
    if (gy < 6 || (gy < 14 && hash3(x, y, z, 32) * 8 < 14 - gy)) return a > 0.7 ? B.tuff : B.deepslate;
    if (a > 0.74) return B.andesite;
    if (a < 0.26) return B.granite;
    if (gy < 12) return B.stone;
    const b = colB[y];
    if (b > 0.75) return B.diorite;
    if (b < 0.25) return gy > 40 && b < 0.22 ? B.dirt : B.gravel;
    return B.stone;
  };
  const surface = new Int16Array(layer); // the ground's height in each column
  for (let z = 0; z < sz; z++) {
    for (let x = 0; x < sx; x++) {
      surface[z * sx + x] = w.ground[z * sx + x];
      blobA.column(x, z, colA);
      blobB.column(x, z, colB);
      for (let y = 0, at = z * sx + x; y < sy && (y < DEEP || OLD.has(blocks[at])); y++, at += layer) blocks[at] = rock(x, y, z);
    }
  }
  // ores, in veins: [ore, in deepslate, veins per 16 × 16 blocks, blocks in a vein, lowest and highest game y]
  const r = seq(901);
  const ORES = [
    [B.coal_ore, B.deepslate_coal_ore, 16, 12, 0, 130], [B.iron_ore, B.deepslate_iron_ore, 12, 8, -24, 80],
    [B.copper_ore, B.deepslate_copper_ore, 6, 10, -16, 112], [B.gold_ore, B.deepslate_gold_ore, 3, 8, -64, 32],
    [B.redstone_ore, B.deepslate_redstone_ore, 5, 7, -64, 15], [B.lapis_ore, B.deepslate_lapis_ore, 2.5, 6, -32, 32],
    [B.diamond_ore, B.deepslate_diamond_ore, 1.6, 5, -64, 16],
  ];
  const STEP = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const vein = (x, y, z, size, ore, deep) => {
    for (let k = 0; k < size; k++) {
      const s = w.get(x, y, z);
      if (ROCK.has(s)) w.set(x, y, z, s === B.deepslate || s === B.tuff ? deep : ore);
      const [dx, dy, dz] = STEP[Math.floor(r() * 6)];
      x += dx; y += dy; z += dz;
    }
  };
  for (const [ore, deep, per, size, lo, hi] of ORES) {
    const from = Math.max(lo, OY + 1) - OY, to = Math.min(hi, OY + sy) - OY;
    for (let i = Math.round(per * layer / 256); i > 0; i--) {
      vein(Math.floor(r() * sx), Math.floor(from + ((r() + r()) / 2) * (to - from)), Math.floor(r() * sz), size, ore, deep);
    }
  }
  for (let i = 0; i < 160; i++) { // emeralds: one at a time, in the mountain
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 40, x = Math.round(peak[0] + Math.cos(a) * d), z = Math.round(peak[1] + Math.sin(a) * d);
    const y = 6 + Math.floor(r() * Math.max(1, surface[z * sx + x] - 10));
    if (ROCK.has(w.get(x, y, z))) w.set(x, y, z, B.emerald_ore);
  }

  // caves: caverns where one noise is high (bigger the deeper they are), tunnels where two others are both near
  // their middle, never closer than 6 blocks to the ground (9 under water)
  const cheese = field(sx, sy, sz, 22, 11, 22, 61), tunA = field(sx, sy, sz, 18, 9, 18, 62), tunB = field(sx, sy, sz, 18, 9, 18, 63);
  const aquifer = field(sx, sy, sz, 44, 22, 44, 64);
  const FLOOD = 0.64, WATER_TOP = 34; // flooded where the aquifer noise is above FLOOD, up to this height
  const carved = new Uint8Array(sx * sy * sz);
  const colC = new Float32Array(sy), colTA = new Float32Array(sy), colTB = new Float32Array(sy), colQ = new Float32Array(sy);
  for (let z = 0; z < sz; z++) {
    for (let x = 0; x < sx; x++) {
      const g = surface[z * sx + x];
      if (g < 0) continue;
      const wet = w.get(x, g + 1, z) === B.water;
      const ceil = g - (wet ? 9 : 6);
      cheese.column(x, z, colC); tunA.column(x, z, colTA); tunB.column(x, z, colTB); aquifer.column(x, z, colQ);
      for (let y = 1, at = layer + z * sx + x; y <= ceil; y++, at += layer) {
        const gy = y + OY;
        let hole = colC[y] > 0.7 - 0.06 * clamp((30 - gy) / 30, 0, 1);
        if (!hole) {
          const a = colTA[y] - 0.5;
          if (a * a >= 0.0016) continue;
          const b = colTB[y] - 0.5;
          hole = a * a + b * b < 0.0016;
        }
        if (!hole) continue;
        const q = colQ[y];
        if (q > FLOOD - 0.02 && q <= FLOOD) continue; // the stone wall round a flooded part
        blocks[at] = q > FLOOD ? (y <= WATER_TOP ? B.water : 0) : y <= 6 ? B.lava : 0;
        carved[at] = 1;
      }
    }
  }

  // what grows in two of the caves: dripstone in one part of the map, moss and cave vines in another
  const drip = (x, z) => noise(x / 34, z / 34, 71) > 0.66, lush = (x, z) => noise(x / 34, z / 34, 72) > 0.67;
  const solid = (x, y, z) => DEFS[w.get(x, y, z)].kind === 'solid';
  for (let z = 1; z < sz - 1; z++) {
    for (let x = 1; x < sx - 1; x++) {
      const d = drip(x, z), l = !d && lush(x, z);
      if (!d && !l) continue;
      for (let y = 2, at = 2 * layer + z * sx + x; y < sy - 2; y++, at += layer) {
        if (!carved[at] || blocks[at] !== 0) continue;
        if (d) {
          for (const [dx, dy, dz] of STEP) if (ROCK.has(w.get(x + dx, y + dy, z + dz)) && hash3(x + dx, y + dy, z + dz, 73) < 0.8) w.set(x + dx, y + dy, z + dz, B.dripstone_block);
          const h = hash3(x, y, z, 74);
          if (solid(x, y + 1, z) && h < 0.2) { // hanging from the ceiling, 1 to 3 long
            const len = 1 + Math.floor(hash3(x, y, z, 75) * 3);
            let k = 0;
            while (k < len && w.get(x, y - k, z) === 0 && w.get(x, y - k - 1, z) === 0) k++;
            for (let i = 0; i < k; i++) w.set(x, y - i, z, i === k - 1 ? B.dripstone_down_tip : B.dripstone_down);
          } else if (solid(x, y - 1, z) && h > 0.86) { // rising from the floor, 1 or 2 high
            const len = 1 + Math.floor(hash3(x, y, z, 76) * 2);
            let k = 0;
            while (k < len && w.get(x, y + k, z) === 0 && w.get(x, y + k + 1, z) === 0) k++;
            for (let i = 0; i < k; i++) w.set(x, y + i, z, i === k - 1 ? B.dripstone_up_tip : B.dripstone_up);
          }
        } else {
          if (ROCK.has(w.get(x, y - 1, z))) w.set(x, y - 1, z, B.moss_block);
          if (ROCK.has(w.get(x, y + 1, z)) || w.get(x, y + 1, z) === B.moss_block) {
            w.set(x, y + 1, z, B.moss_block);
            if (hash3(x, y, z, 77) < 0.22) { // cave vines, some with glow berries
              const len = 1 + Math.floor(hash3(x, y, z, 78) * 5);
              for (let i = 0; i < len && w.get(x, y - i, z) === 0 && w.get(x, y - i - 1, z) === 0; i++) {
                w.set(x, y - i, z, hash3(x, y - i, z, 79) < 0.3 ? B.cave_vines_lit : B.cave_vines);
              }
            }
          }
        }
      }
    }
  }

  // two amethyst geodes: smooth basalt, calcite and amethyst round a hollow lined with clusters
  for (let n = 0; n < 2; n++) {
    const cx = 40 + Math.floor(r() * (sx - 80)), cz = 40 + Math.floor(r() * (sz - 80));
    const cy = 12 + Math.floor(r() * 12);
    for (let dy = -6; dy <= 6; dy++) for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) {
      const x = cx + dx, y = cy + dy, z = cz + dz;
      const d = Math.hypot(dx, dy * 1.1, dz) + (hash3(x, y, z, 81) - 0.5) * 0.7;
      if (d > 5.6 || !w.inside(x, y, z)) continue;
      w.set(x, y, z, d <= 2.7 ? 0 : d <= 3.7 ? (hash3(x, y, z, 82) < 0.12 ? B.budding_amethyst : B.amethyst_block) : d <= 4.6 ? B.calcite : B.smooth_basalt);
    }
    for (let dy = -3; dy <= 3; dy++) for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
      const x = cx + dx, y = cy + dy, z = cz + dz;
      if (w.get(x, y, z) === 0 && Math.hypot(dx, dy, dz) <= 2.8 && solid(x, y - 1, z) && hash3(x, y, z, 83) < 0.45) w.set(x, y, z, B.amethyst_cluster);
    }
  }

  // a player's strip mine at diamond level: a main tunnel two wide with a rail and a torch every 8 blocks, and a
  // branch off each side every 4 blocks; floors filled where it crosses a cave, water and lava walled off
  const [mx, mz] = mine, my = 11 - OY; // the game's y 11
  const dig = (x, y, z) => {
    for (const [dx, dy, dz] of STEP) {
      const id = w.get(x + dx, y + dy, z + dz);
      if (id === B.water || id === B.lava) w.set(x + dx, y + dy, z + dz, B.cobblestone);
    }
    w.set(x, y, z, 0);
  };
  const floor = (x, z) => { if (!solid(x, my - 1, z)) w.set(x, my - 1, z, B.cobblestone); };
  for (let x = mx; x < mx + 64; x++) {
    for (const z of [mz, mz + 1]) { floor(x, z); dig(x, my, z); dig(x, my + 1, z); }
    w.set(x, my, mz, B.rail);
    if ((x - mx) % 8 === 4) w.set(x, my, mz + 1, B.torch);
    if ((x - mx) % 4 === 2) {
      for (const [z0, dz] of [[mz - 1, -1], [mz + 2, 1]]) {
        for (let i = 0; i < 11; i++) { const z = z0 + i * dz; floor(x, z); dig(x, my, z); dig(x, my + 1, z); }
        w.set(x, my, z0 + 10 * dz, B.torch);
      }
    }
  }
  return w;
}

/* ---------------- the Nether ---------------- */

function nether() {
  const N = 152, S = 52, w = new Place(N, 40, N, S), v = w.view(S);
  const LAVA = 6;
  const LAKE = [13 + S, 33 + S], FOREST = [36 + S, 34 + S, 26];
  const forest = (x, z) => Math.hypot(x - FOREST[0], z - FOREST[1]) < FOREST[2] * (0.85 + noise(x / 11, z / 11, 50) * 0.3);
  const valley = (x, z) => x < 40 + (noise(x / 13, z / 13, 51) - 0.5) * 14;
  const sea = (x) => smooth(clamp((x - 106) / 14, 0, 1)); // the lava sea in the east
  const ceiling = new Int16Array(N * N);
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const lake = Math.hypot(x - LAKE[0], z - LAKE[1]) / 12;
      let g = Math.round(8 + (noise(x / 9, z / 9, 41) - 0.5) * 5 + (noise(x / 4, z / 4, 42) - 0.5) * 1.6 + (noise(x / 30, z / 30, 52) - 0.5) * 6);
      if (lake < 1.3) g = Math.round(g + (3 - g) * smooth(clamp((1.3 - lake) * 2, 0, 1)));
      g = Math.round(g + (2 - g) * sea(x));
      if (Math.hypot(x - 28 - S, z - 22 - S) < 6) g = 8; // level ground round the portal
      g = Math.max(1, g);
      const crimson = forest(x, z) && g >= LAVA, soul = valley(x, z) && g >= LAVA;
      for (let y = 0; y <= g; y++) {
        const r = hash3(x, y, z, 43);
        let id = r < 0.03 ? B.nether_quartz_ore : r < 0.042 ? B.nether_gold_ore : B.netherrack;
        if (y === 0) id = B.bedrock;
        else if (soul && y >= g - 2) id = noise(x / 5, z / 5, 53) > 0.5 ? B.soul_soil : B.soul_sand;
        else if (y === g && crimson) id = B.crimson_nylium;
        else if (y === g && g === LAVA && r > 0.6) id = B.magma;
        else if (y >= g - 1 && !soul && !crimson && noise(x / 7, z / 7, 54) > 0.78) id = hash3(x, y, z, 55) < 0.08 ? B.gilded_blackstone : B.blackstone;
        w.set(x, y, z, id);
      }
      for (let y = g + 1; y <= LAVA; y++) w.set(x, y, z, B.lava);
      w.ground[z * N + x] = g;
      if (g < LAVA) w.block(x, z);
      // the roof, ragged, with glowstone hanging from it
      const c = Math.round(31 + (noise(x / 7, z / 7, 44) - 0.5) * 7 + (noise(x / 25, z / 25, 49) - 0.5) * 6);
      ceiling[z * N + x] = c;
      for (let y = c; y < w.sy; y++) w.set(x, y, z, B.netherrack);
      if (hash2(x, z, 45) < 0.03) for (let y = c - 1 - Math.floor(hash2(x, z, 46) * 4); y < c; y++) w.set(x, y, z, B.glowstone);
    }
  }
  // the glowstone hangs in clusters, not single threads
  for (let z = 1; z < N - 1; z++) for (let x = 1; x < N - 1; x++) {
    if (hash2(x, z, 45) >= 0.03) continue;
    const c = ceiling[z * N + x];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (hash2(x + dx, z + dz, 47) < 0.55) w.set(x + dx, c - 1, z + dz, B.glowstone);
  }
  // soul sand by the lake
  for (let z = 22 + S; z < 30 + S; z++) for (let x = 6 + S; x < 15 + S; x++) if (hash2(x, z, 47) < 0.7 && w.groundAt(x, z) >= LAVA) w.set(x, w.groundAt(x, z), z, B.soul_sand);
  // basalt columns across the soul sand valley
  for (let z = 2; z < N - 2; z++) for (let x = 2; x < 44; x++) {
    if (!valley(x, z) || hash2(x, z, 56) > 0.012) continue;
    const rad = hash2(x, z, 57) < 0.5 ? 0 : 1;
    for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) {
      const g = w.groundAt(x + dx, z + dz), c = ceiling[(z + dz) * N + x + dx];
      const tall = hash2(x, z, 58) < 0.4 ? c : g + 3 + Math.floor(hash2(x + dx, z + dz, 59) * 6);
      for (let y = g + 1; y < Math.min(tall, c); y++) w.set(x + dx, y, z + dz, B.basalt);
      w.block(x + dx, z + dz);
    }
  }
  // huge crimson fungi through the forest, roots and fungus on the nylium, weeping vines from the roof
  const r = seq(4242);
  const fungi = [[35 + S, 32 + S, 7], [40 + S, 37 + S, 5], [33 + S, 39 + S, 6], [41 + S, 30 + S, 4]];
  for (let i = 0; i < 400 && fungi.length < 34; i++) {
    const x = Math.round(FOREST[0] + (r() - 0.5) * FOREST[2] * 2), z = Math.round(FOREST[1] + (r() - 0.5) * FOREST[2] * 2);
    if (!forest(x, z) || w.get(x, w.groundAt(x, z), z) !== B.crimson_nylium) continue;
    if (fungi.some(([fx, fz]) => Math.abs(fx - x) < 5 && Math.abs(fz - z) < 5)) continue;
    fungi.push([x, z, 4 + Math.floor(r() * 5)]);
  }
  for (const [x, z, tall] of fungi) {
    const g = w.groundAt(x, z);
    for (let dy = 0; dy <= 2; dy++) {
      const wide = dy === 0 ? 2 : 1;
      for (let dz = -wide; dz <= wide; dz++) for (let dx = -wide; dx <= wide; dx++) {
        if (dy === 0 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
        w.set(x + dx, g + tall - 1 + dy, z + dz, hash3(x + dx, dy, z + dz, 48) < 0.12 ? B.shroomlight : B.nether_wart_block);
      }
    }
    for (let i = 1; i <= tall; i++) w.set(x, g + i, z, B.crimson_stem);
    w.block(x, z);
  }
  for (let z = 1; z < N - 1; z++) for (let x = 1; x < N - 1; x++) {
    if (!forest(x, z)) continue;
    const g = w.groundAt(x, z), k = hash2(x, z, 60);
    if (w.get(x, g, z) === B.crimson_nylium && !w.get(x, g + 1, z)) {
      if (k < 0.16) w.set(x, g + 1, z, B.crimson_roots);
      else if (k < 0.19) w.set(x, g + 1, z, B.crimson_fungus);
    }
    if (hash2(x, z, 61) < 0.06) {
      const c = ceiling[z * N + x], long = 2 + Math.floor(hash2(x, z, 62) * 6);
      for (let i = 1; i <= long && !w.get(x, c - i, z); i++) w.set(x, c - i, z, i === long ? B.weeping_vines : B.weeping_vines_plant);
    }
  }
  // a nether fortress bridge out over the lava sea, on pillars, to a room at its end
  const BY = 14, BZ = 62;
  for (let x = 92; x < N; x++) {
    w.fill(x, BY, BZ - 2, x, BY, BZ + 2, B.nether_bricks);
    if (x < 136) { w.set(x, BY + 1, BZ - 2, B.nether_bricks); w.set(x, BY + 1, BZ + 2, B.nether_bricks); }
    if (x % 14 === 0) for (let y = 1; y < BY; y++) w.fill(x, y, BZ - 2, x + 2, y, BZ + 2, B.nether_bricks);
  }
  w.fill(88, BY, BZ - 2, 92, BY, BZ + 2, B.nether_bricks);
  for (let y = w.groundAt(90, BZ) + 1; y < BY; y++) w.fill(88, y, BZ - 2, 91, y, BZ + 2, B.nether_bricks);
  const [rx0, rz0, rx1, rz1] = [136, BZ - 6, 148, BZ + 6];
  w.fill(rx0, BY, rz0, rx1, BY, rz1, B.nether_bricks);
  for (let y = BY + 1; y <= BY + 5; y++) for (let z = rz0; z <= rz1; z++) for (let x = rx0; x <= rx1; x++) {
    const wall = x === rx0 || x === rx1 || z === rz0 || z === rz1;
    w.set(x, y, z, !wall ? B.air : y === BY + 3 && (x + z) % 3 === 0 ? B.air : (x + z + y) % 7 === 0 ? B.red_nether_bricks : B.nether_bricks);
  }
  w.fill(rx0, BY + 6, rz0, rx1, BY + 6, rz1, B.nether_bricks);
  w.fill(rx0, BY + 1, BZ - 1, rx0, BY + 3, BZ + 1, B.air); // its doorway
  for (let y = 1; y < BY; y++) for (const [x, z] of [[rx0, rz0], [rx1, rz0], [rx0, rz1], [rx1, rz1]]) w.set(x, y, z, B.nether_bricks);
  // the portal, on a nether brick landing
  v.fill(25, 8, 20, 31, 8, 24, B.nether_bricks);
  v.fill(26, 9, 21, 29, 13, 21, B.obsidian);
  v.fill(27, 10, 21, 28, 12, 21, B.portal);
  v.fill(26, 9, 22, 29, 13, 24, B.air);
  v.fill(26, 9, 18, 29, 13, 20, B.air);
  v.blockRect(26, 21, 29, 21);
  w.portal = { x: 27.9 + S, z: 22.2 + S, back: [27.9 + S, 23.2 + S], facing: Math.PI, at: [27 + S, 10, 21 + S] };
  return Object.assign(w, {
    name: 'Nether', sky: false, ambient: 0.62, fog: [16, 84], skyColor: 0x330808, fogColor: 0x330808,
    origin: [-12 - S, 58, -52 - S], spawn: [28.5 + S, 23.5 + S], centre: [26 + S, 11, 27 + S], orbit: [15, 5], camTop: 30,
  });
}

/* ---------------- the End ---------------- */

function end() {
  const N = 152, S = 52, w = new Place(N, 60, N, S), v = w.view(S), C = 76;
  const island = (cx, cz, rad, top, depth, seed) => {
    for (let z = Math.max(0, Math.floor(cz - rad - 3)); z < Math.min(N, cz + rad + 3); z++) {
      for (let x = Math.max(0, Math.floor(cx - rad - 3)); x < Math.min(N, cx + rad + 3); x++) {
        const d = Math.hypot(x - cx, z - cz) / rad + (noise(x / 5, z / 5, seed) - 0.5) * 0.22;
        if (d >= 1) continue;
        const g = top + Math.round((noise(x / 10, z / 10, seed + 1) - 0.5) * 2.4);
        const under = Math.round(g - 2 - (1 - d * d) * depth);
        for (let y = Math.max(1, under); y <= g; y++) w.set(x, y, z, B.end_stone);
        w.ground[z * N + x] = g;
      }
    }
  };
  island(C, C, 62, 15, 14, 61);
  // a few small islands out in the void
  island(18, 22, 8, 22, 6, 63); island(134, 24, 6, 9, 5, 65); island(22, 132, 9, 26, 7, 67); island(138, 128, 5, 18, 4, 69);
  // the ten obsidian pillars, in a ring round the middle, a block of bedrock on each
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2, x = Math.round(C + Math.cos(a) * 40), z = Math.round(C + Math.sin(a) * 40);
    const rad = 2 + (i % 4) * 0.8, tall = 14 + ((i * 7) % 10) * 2.2;
    let topY = 0;
    for (let dz = -5; dz <= 5; dz++) for (let dx = -5; dx <= 5; dx++) {
      if (Math.hypot(dx, dz) > rad) continue;
      const g = w.groundAt(x + dx, z + dz);
      if (g < 0) continue;
      topY = Math.round(15 + tall);
      for (let y = g + 1; y <= topY; y++) w.set(x + dx, y, z + dz, B.obsidian);
      w.block(x + dx, z + dz);
    }
    if (topY) w.set(x, topY + 1, z, B.bedrock);
  }
  // the exit portal's bedrock fountain in the middle
  const g = 15;
  for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
    const d = Math.hypot(dx, dz);
    if (d > 3.4) continue;
    w.set(C + dx, g, C + dz, B.bedrock);
    if (d > 2.3) w.set(C + dx, g + 1, C + dz, B.bedrock);
    w.block(C + dx, C + dz);
  }
  for (let y = g + 1; y <= g + 4; y++) w.set(C, y, C, B.bedrock);
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) w.set(C + dx, g + 4, C + dz, B.torch);
  // the start of somebody's purpur build, off to the east
  v.fill(46, g, 22, 51, g, 27, B.end_stone_bricks);
  for (const [x, z] of [[46, 22], [51, 22], [46, 27], [51, 27]]) { for (let y = g + 1; y <= g + 4; y++) v.set(x, y, z, B.purpur_pillar); v.block(x, z); }
  v.fill(46, g + 5, 22, 51, g + 5, 27, B.purpur);
  v.fill(47, g + 5, 23, 50, g + 5, 26, B.air);
  for (let z = 22; z <= 27; z++) for (let x = 46; x <= 51; x++) w.ground[(z + S) * N + x + S] = g;
  return Object.assign(w, {
    name: 'The End', sky: false, ambient: 0.78, fog: [70, 180], skyColor: 0x0b0a10, fogColor: 0x0b0a10, endSky: true,
    origin: [-24 - S, 49, -24 - S], spawn: [24.5 + S, 30.5 + S], centre: [C, 22, C], orbit: [44, 18], camTop: 84,
  });
}

const MAKE = { overworld, nether, end };
export const DIMS = ['overworld', 'nether', 'end'];

/* ---------------- light ---------------- */

// Sky light falls straight down and spreads sideways a block at a time; block light spreads from what
// glows. Both 0–15, as in the game.
function lightUp(w) {
  const { sx, sy, sz, blocks } = w, n = sx * sy * sz, layer = sx * sz;
  const sky = new Uint8Array(n), blk = new Uint8Array(n);
  const queue = new Int32Array(n);
  const idx = (x, y, z) => (y * sz + z) * sx + x;
  const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const spread = (arr, len) => {
    for (let i = 0; i < len; i++) {
      const at = queue[i], l = arr[at] - 1;
      if (l <= 0) continue;
      const x = at % sx, z = Math.floor(at / sx) % sz, y = Math.floor(at / layer);
      for (const [dx, dy, dz] of DIRS) {
        const nx = x + dx, ny = y + dy, nz = z + dz;
        if (nx < 0 || ny < 0 || nz < 0 || nx >= sx || ny >= sy || nz >= sz) continue;
        const to = idx(nx, ny, nz);
        if (opaque(blocks[to]) || arr[to] >= l) continue;
        arr[to] = l;
        if (len < queue.length) queue[len++] = to;
      }
    }
  };
  let len = 0;
  if (w.sky) {
    // clear: the lowest block of each column that still has the whole sky over it
    const clear = new Int16Array(layer).fill(sy);
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        let l = 15;
        for (let y = sy - 1; y >= 0 && l > 0; y--) {
          const at = idx(x, y, z), kind = DEFS[blocks[at]].kind;
          if (kind === 'solid') break;
          if (kind === 'cutout' && blocks[at] !== B.glass) l -= 1;
          else if (kind === 'fluid') l -= 2;
          if (l <= 0) break;
          sky[at] = l;
          if (l === 15) clear[z * sx + x] = y;
        }
      }
    }
    // Only light that has somewhere darker beside it needs to spread: where a column sees the sky lower down than
    // the one next to it (under overhangs and leaves, into doorways). Looking at every lit block instead would be
    // millions of steps on a world this size, for the same light.
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        const c = clear[z * sx + x];
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= sx || nz >= sz) continue;
          for (let y = c; y < clear[nz * sx + nx] && y < sy; y++) {
            const to = idx(nx, y, nz);
            if (!opaque(blocks[to]) && sky[to] < 14) queue[len++] = idx(x, y, z);
          }
        }
      }
    }
    spread(sky, len);
  }
  len = 0;
  const glow = Uint8Array.from(DEFS, (d) => d.light);
  for (let at = 0; at < n; at++) {
    const l = glow[blocks[at]];
    if (l) { blk[at] = l; queue[len++] = at; }
  }
  spread(blk, len);
  w.skyLight = sky; w.blockLight = blk;
}

/* ---------------- meshes ---------------- */

// each face: the way it looks, its four corners counter-clockwise from the bottom left as seen from outside,
// how bright the game draws that side, and which of the block's textures it wears
const FACES = [
  { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.6, tex: 'side' },
  { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.6, tex: 'side' },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1, tex: 'top' },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.5, tex: 'bottom' },
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.8, tex: 'side', front: true },
  { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.8, tex: 'side' },
];
const UVS = [[0, 1], [1, 1], [1, 0], [0, 0]];
const AO = [0.52, 0.7, 0.86, 1];
const CHUNK = 16;
const WHOLE = [0, 0, 16, 16]; // a texture's pixels used for a face: u0, v0, u1, v1 (v down from the top)

const vertexShader = `
attribute vec3 tint;
attribute vec2 light;
varying vec2 vUv;
varying vec3 vTint;
varying vec2 vLight;
varying float vDepth;
void main() {
  vUv = uv;
  vTint = tint;
  vLight = light;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
// Liveview's lightmap (public/js/dashboard/liveview.js): sky and block light each run through the game's curve, block
// light is warm, sky light goes blue at night, then the brightness lift. Without it, dark textures
// (obsidian, the portal) crush to black and a flower's few colours flatten into one. Fog is by distance,
// round the camera, as the game's is.
const fragmentShader = `
precision highp float;
uniform sampler2D atlas;
uniform vec3 fogColor;
uniform float fogNear;
uniform float fogFar;
uniform float day;
uniform float ambient;
uniform float fullbright;
uniform float alpha;
uniform float endTint;
varying vec2 vUv;
varying vec3 vTint;
varying vec2 vLight;
varying float vDepth;
float curve(float f) {
  float g = f / (4.0 - 3.0 * f);
  return g + ambient * (1.0 - g);
}
vec3 lightmap(vec2 l) {
  float sky = curve(l.x) * day;
  float blk = curve(l.y) * 1.5;
  vec3 c = vec3(blk, blk * ((blk * 0.6 + 0.4) * 0.6 + 0.4), blk * (blk * blk * 0.6 + 0.4));
  c += mix(vec3(day, day, 1.0), vec3(1.0), 0.35) * sky;
  if (endTint > 0.5) c = mix(c, vec3(0.99, 1.12, 1.0), 0.25);
  c = clamp(mix(c, vec3(0.75), 0.04), 0.0, 1.0);
  vec3 lifted = 1.0 - pow(1.0 - c, vec3(4.0));
  c = mix(c, lifted, 0.5);
  return clamp(mix(c, vec3(0.75), 0.04), 0.0, 1.0);
}
void main() {
  vec4 texel = texture2D(atlas, vUv);
  if (texel.a < (alpha >= 1.0 ? 0.5 : 0.004)) discard;
  vec3 lit = fullbright > 0.5 ? vec3(1.0) : lightmap(vLight);
  float fog = clamp((vDepth - fogNear) / (fogFar - fogNear), 0.0, 1.0);
  float a = alpha >= 1.0 ? 1.0 : alpha * max(texel.a, 0.75);
  gl_FragColor = vec4(mix(texel.rgb * vTint * lit, fogColor, fog), a);
}`;

const hex3 = (hex) => new THREE.Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);

// One set of uniforms for every place, so a change of light or fog is one write.
export function makeMaterials(atlas) {
  const uniforms = {
    atlas: { value: atlas.texture }, fogColor: { value: hex3(0xc0d8ff) }, fogNear: { value: 96 }, fogFar: { value: 200 },
    day: { value: 1 }, ambient: { value: 0 }, fullbright: { value: 0 }, alpha: { value: 1 }, endTint: { value: 0 },
  };
  // Full blocks are drawn from the front only, as the game draws them. So a camera inside rock (the demo is a
  // spectator, and flies through walls) sees past the backs of the faces round it and into the caves beyond,
  // instead of a shell of every cave wall seen from behind. Plants, torches, leaves and lava stay two-sided.
  const solid = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: THREE.FrontSide });
  const thin = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide });
  const clear = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, alpha: { value: 0.74 } }, vertexShader, fragmentShader, side: THREE.DoubleSide, transparent: true, depthWrite: false,
  });
  return { uniforms, solid, thin, clear, hex3 };
}

// name -> its Place: every block and its light, nothing drawn yet
function makePlace(name) {
  const w = MAKE[name]();
  w.id = name;
  lightUp(w);
  return w;
}

// The worker is this same file: asked for a place, it answers with it. Only its data crosses over, not its methods.
const NAME = 'homeworld';
if (typeof document === 'undefined' && globalThis.name === NAME) {
  for (const name of DIMS) {
    const w = { ...makePlace(name) };
    postMessage(w, Object.values(w).filter(ArrayBuffer.isView).map((a) => a.buffer));
  }
  postMessage(null);
}

// -> Map of name -> Place, made in a worker. Without one (it can't start, or stops part way) those missing are made by
// buildPlace when they're needed.
export function makePlaces() {
  return new Promise((done) => {
    const made = new Map();
    let worker = null;
    const end = () => { worker?.terminate(); done(made); };
    try {
      worker = new Worker(new URL('./homeworld.js', import.meta.url), { type: 'module', name: NAME });
      worker.onmessage = ({ data }) => { if (data) made.set(data.id, Object.assign(Object.create(Place.prototype), data)); else end(); };
      worker.onerror = worker.onmessageerror = (e) => { e.preventDefault?.(); end(); };
    } catch { end(); }
  });
}

// name, and those already made -> its Place with .group (empty to start with: pump fills it a chunk at a time) ready to add to a scene
export function buildPlace(name, made, atlas, mats) {
  const w = made.get(name) ?? makePlace(name);
  const { sx, sz } = w;
  w.group = new THREE.Group();
  w.cols = Math.ceil(sx / CHUNK);
  // every chunk, unmade: made by pump, nearest the camera first
  w.chunks = [];
  for (let cz = 0; cz < sz; cz += CHUNK) for (let cx = 0; cx < sx; cx += CHUNK) w.chunks.push({ cx, cz, group: null });
  w.left = w.chunks.length;
  // Make chunks for up to ms milliseconds, the nearest to (x, z) first. Returns how many were made.
  w.pump = (ms, x, z) => {
    if (!w.left) return 0;
    const until = performance.now() + ms;
    let made = 0;
    while (w.left && (made === 0 || performance.now() < until)) {
      let best = null, bestD = Infinity;
      for (const c of w.chunks) {
        if (c.group) continue;
        const d = Math.hypot(c.cx + CHUNK / 2 - x, c.cz + CHUNK / 2 - z);
        if (d < bestD) { best = c; bestD = d; }
      }
      best.group = meshChunk(w, best.cx, best.cz, atlas, mats);
      w.group.add(best.group);
      w.left--;
      made++;
    }
    return made;
  };
  // the chunk a spot is in, if it's made yet
  w.chunkAt = (x, z) => w.chunks[Math.floor(z / CHUNK) * w.cols + Math.floor(x / CHUNK)]?.group ?? null;
  return w;
}

function meshChunk(w, cx, cz, atlas, mats) {
  const { sx, sy, sz } = w;
  const [aw, ah] = atlas.size;
  const tintOf = (hex, k) => [((hex >> 16) & 255) / 255 * k, ((hex >> 8) & 255) / 255 * k, (hex & 255) / 255 * k];
  const lightAt = (x, y, z) => (w.inside(x, y, z)
    ? [w.skyLight[(y * sz + z) * sx + x] / 15, w.blockLight[(y * sz + z) * sx + x] / 15]
    : [w.sky && y >= 0 ? 1 : 0, 0]);
  const out = { solid: { p: [], u: [], t: [], l: [], i: [] }, thin: { p: [], u: [], t: [], l: [], i: [] }, clear: { p: [], u: [], t: [], l: [], i: [] } };
  // lights: one [sky, block] for the whole face, or one for each corner (smooth lighting)
  const quad = (buf, corners, texName, tint, shades, lights, rect = WHOLE) => {
    const [tx, ty] = atlas.uv(texName), base = buf.p.length / 3, e = 0.1; // kept off the tile's edge, so the one beside it never shows
    const per = Array.isArray(lights[0]);
    for (let k = 0; k < 4; k++) {
      buf.p.push(corners[k][0], corners[k][1], corners[k][2]);
      const px = tx * TILE + (UVS[k][0] ? rect[2] - e : rect[0] + e), py = ty * TILE + (UVS[k][1] ? rect[3] - e : rect[1] + e);
      buf.u.push(px / aw, 1 - py / ah);
      buf.t.push(tint[0] * shades[k], tint[1] * shades[k], tint[2] * shades[k]);
      const l = per ? lights[k] : lights;
      buf.l.push(l[0], l[1]);
    }
    // split along the brighter diagonal, so the shading in a corner doesn't streak
    const b = (k) => shades[k] * (per ? Math.max(lights[k][0], lights[k][1]) + 0.2 : 1);
    if (b(0) + b(2) >= b(1) + b(3)) buf.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else buf.i.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
  };
  const white = [1, 1, 1], ones = [1, 1, 1, 1];
  for (let y = 0; y < sy; y++) {
    for (let z = cz; z < Math.min(sz, cz + CHUNK); z++) {
      for (let x = cx; x < Math.min(sx, cx + CHUNK); x++) {
        const id = w.get(x, y, z);
        if (!id) continue;
        const d = DEFS[id];
        const here = d.light ? [lightAt(x, y, z)[0], 1] : lightAt(x, y, z);
        const t = d.tint ? tintOf(d.tint, 1) : white;
        if (d.kind === 'cross') {
          quad(out.thin, [[x, y, z], [x + 1, y, z + 1], [x + 1, y + 1, z + 1], [x, y + 1, z]], d.side, t, ones, here);
          quad(out.thin, [[x, y, z + 1], [x + 1, y, z], [x + 1, y + 1, z], [x, y + 1, z + 1]], d.side, t, ones, here);
          continue;
        }
        if (d.kind === 'crop') {
          // the game's crop model: four planes 4 pixels in from each side
          for (const k of [0.25, 0.75]) {
            quad(out.thin, [[x + k, y, z], [x + k, y, z + 1], [x + k, y + 1, z + 1], [x + k, y + 1, z]], d.side, t, ones, here);
            quad(out.thin, [[x, y, z + k], [x + 1, y, z + k], [x + 1, y + 1, z + k], [x, y + 1, z + k]], d.side, t, ones, here);
          }
          continue;
        }
        if (d.kind === 'torch') {
          // a stick two pixels square and ten tall, its flame on top: the middle of the torch texture
          const a = 7 / 16, b2 = 9 / 16, top = 10 / 16, side = [7, 6, 9, 16];
          quad(out.thin, [[x + a, y, z + b2], [x + b2, y, z + b2], [x + b2, y + top, z + b2], [x + a, y + top, z + b2]], d.side, white, ones, here, side);
          quad(out.thin, [[x + b2, y, z + a], [x + a, y, z + a], [x + a, y + top, z + a], [x + b2, y + top, z + a]], d.side, white, ones, here, side);
          quad(out.thin, [[x + b2, y, z + b2], [x + b2, y, z + a], [x + b2, y + top, z + a], [x + b2, y + top, z + b2]], d.side, white, ones, here, side);
          quad(out.thin, [[x + a, y, z + a], [x + a, y, z + b2], [x + a, y + top, z + b2], [x + a, y + top, z + a]], d.side, white, ones, here, side);
          quad(out.thin, [[x + a, y + top, z + b2], [x + b2, y + top, z + b2], [x + b2, y + top, z + a], [x + a, y + top, z + a]], d.side, white, ones, here, [7, 6, 9, 8]);
          continue;
        }
        if (d.kind === 'flat') {
          const k = 1 / 64; // a lily pad lies just over the water
          quad(out.thin, [[x, y + k, z + 1], [x + 1, y + k, z + 1], [x + 1, y + k, z], [x, y + k, z]], d.side, t, ones, here);
          continue;
        }
        if (d.kind === 'pane') {
          // the portal: a sheet four pixels thick across the middle of its frame
          for (const k of [6 / 16, 10 / 16]) quad(out.clear, [[x, y, z + k], [x + 1, y, z + k], [x + 1, y + 1, z + k], [x, y + 1, z + k]], d.side, white, ones, [1, 1]);
          continue;
        }
        const fluid = d.kind === 'fluid';
        const low = fluid && w.get(x, y + 1, z) !== id ? 0.875 : 1; // a fluid's surface sits a little under the block's top
        for (const f of FACES) {
          const nx = x + f.n[0], ny = y + f.n[1], nz = z + f.n[2];
          if (ny < 0) continue; // nobody sees the underside of the world
          const other = w.get(nx, ny, nz), od = DEFS[other];
          if (od.kind === 'solid') continue;
          if (other === id && (fluid || id === B.glass)) continue;
          if (other === id && d.kind === 'cutout' && f.n[0] + f.n[1] + f.n[2] < 0) continue; // between leaves, one side is enough
          if (fluid && od.kind === 'fluid') continue;
          const texName = f.front && d.front ? d.front : d[f.tex];
          const tintHex = d.tint ?? (f.tex === 'top' ? d.tintTop : null);
          const k = f.shade * (d.glow ?? 1); // leaves are drawn a little brighter than their texture, as the game's are
          const tint = tintHex != null ? tintOf(tintHex, k) : [k, k, k];
          const corners = f.c.map(([ox, oy, oz]) => [x + ox, y + (oy ? low : 0), z + oz]);
          // Smooth lighting and ambient occlusion, as the game does them: each corner takes the light of the four
          // blocks round it on the face's side (leaving out solid ones), and darkens with how boxed in it is.
          const axes = [0, 1, 2].filter((a) => !f.n[a]);
          const shades = [], lights = [];
          for (const [ox, oy, oz] of f.c) {
            const o = [ox, oy, oz], step = (a) => { const s = [0, 0, 0]; s[a] = o[a] ? 1 : -1; return s; };
            const [a1, a2] = axes.map(step);
            const s1 = opaque(w.get(nx + a1[0], ny + a1[1], nz + a1[2])), s2 = opaque(w.get(nx + a2[0], ny + a2[1], nz + a2[2]));
            const c = s1 && s2 ? true : opaque(w.get(nx + a1[0] + a2[0], ny + a1[1] + a2[1], nz + a1[2] + a2[2]));
            shades.push(fluid || d.kind === 'cutout' ? 1 : AO[s1 && s2 ? 0 : 3 - (s1 + s2 + c)]);
            let ls = 0, lb = 0, cnt = 0;
            const add = (px, py, pz) => { const l = lightAt(px, py, pz); ls += l[0]; lb += l[1]; cnt++; };
            add(nx, ny, nz);
            if (!s1) add(nx + a1[0], ny + a1[1], nz + a1[2]);
            if (!s2) add(nx + a2[0], ny + a2[1], nz + a2[2]);
            if (!c) add(nx + a1[0] + a2[0], ny + a1[1] + a2[1], nz + a1[2] + a2[2]);
            lights.push(d.light ? [ls / cnt, 1] : [ls / cnt, lb / cnt]);
          }
          const rect = f.tex === 'side' && low < 1 ? [0, 16 * (1 - low), 16, 16] : WHOLE;
          quad(fluid && id === B.water ? out.clear : d.kind === 'solid' ? out.solid : out.thin, corners, texName, tint, shades, lights, rect);
        }
      }
    }
  }
  const meshOf = (buf, material) => {
    if (!buf.i.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.p, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.u, 2));
    geo.setAttribute('tint', new THREE.Float32BufferAttribute(buf.t, 3));
    geo.setAttribute('light', new THREE.Float32BufferAttribute(buf.l, 2));
    geo.setIndex(buf.i);
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, material);
  };
  const chunk = new THREE.Group();
  const a = meshOf(out.solid, mats.solid), t = meshOf(out.thin, mats.thin), b = meshOf(out.clear, mats.clear);
  if (a) chunk.add(a);
  if (t) chunk.add(t);
  if (b) { b.renderOrder = 2; chunk.add(b); }
  chunk.userData.rise = 0; // homelive.js brings it up out of the ground
  return chunk;
}

// The first thing in the way of a ray, a block at a time: { x, y, z, id, dist } or null. Plants, fluids and
// the portal are looked through.
export function rayBlock(w, o, d, far = 120) {
  let x = Math.floor(o.x), y = Math.floor(o.y), z = Math.floor(o.z);
  const step = [Math.sign(d.x), Math.sign(d.y), Math.sign(d.z)];
  const delta = [Math.abs(1 / d.x), Math.abs(1 / d.y), Math.abs(1 / d.z)];
  const next = [
    d.x ? ((d.x > 0 ? x + 1 - o.x : o.x - x) * delta[0]) : Infinity,
    d.y ? ((d.y > 0 ? y + 1 - o.y : o.y - y) * delta[1]) : Infinity,
    d.z ? ((d.z > 0 ? z + 1 - o.z : o.z - z) * delta[2]) : Infinity,
  ];
  let dist = 0;
  for (let i = 0; i < 600 && dist < far; i++) {
    const id = w.get(x, y, z), kind = DEFS[id].kind;
    if (kind === 'solid' || kind === 'cutout') return { x, y, z, id, dist };
    const a = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : (next[1] < next[2] ? 1 : 2);
    dist = next[a];
    next[a] += delta[a];
    if (a === 0) x += step[0]; else if (a === 1) y += step[1]; else z += step[2];
  }
  return null;
}
export { plant };
