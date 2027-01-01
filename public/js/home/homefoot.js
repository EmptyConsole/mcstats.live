// The bottom of the landing page: a slice straight down through a Minecraft world, drawn with the game's own
// textures (the few the landing page may load: src/pages/mcassets.js, FOOT_BLOCKS).
//
// Left of the portal it's the overworld: an oak and spruce wood, a pond, a wheat patch, a cabin whose ladder goes down
// into an old mineshaft, a dungeon, a dripstone cave with a lava pool (and the diamonds under it), a geode and a lush
// cave. On the hill, a lit portal, with the Nether creeping out round it; right of it the Nether: a crimson forest, a
// broken fortress bridge over the lava sea, a lavafall, a soul sand valley with a ghast, a warped forest.
//
// Everything is laid out from the portal (x = 0, overworld to the left, Nether to the right), so a phone still gets the
// portal and a wide screen gets more of both ends. One texel is one canvas pixel, scaled up crisply to 16 CSS pixels a
// block. Lighting is worked out the game's way (sky light and block light, one level less a block) and drawn smoothed.
// It only animates (water, lava, the portal, fire, particles, the ghast) while it's on screen, and not at all for
// anyone who asks for less motion, or where the page marks it data-still (/new, /account).

const T = 16; // texels a block, and canvas pixels a block
const ROWS = 20; // the scene's own rows, surface to bedrock; the sky over it is added to fit the call to action (extend)
const SIZE = 16; // CSS pixels a block

/* ---------------- textures ---------------- */

const BLOCKS = `grass_block_side dirt coarse_dirt rooted_dirt dirt_path_side stone cobblestone mossy_cobblestone andesite diorite granite tuff
gravel sand clay deepslate bedrock coal_ore iron_ore copper_ore gold_ore redstone_ore lapis_ore deepslate_iron_ore deepslate_gold_ore
deepslate_redstone_ore deepslate_lapis_ore deepslate_diamond_ore oak_log birch_log spruce_log oak_leaves birch_leaves spruce_leaves
oak_planks spruce_planks glass bookshelf crafting_table_front furnace_front_on furnace_side oak_door_top oak_door_bottom ladder torch rail cobweb spawner
poppy dandelion cornflower oxeye_daisy azure_bluet allium short_grass tall_grass_top tall_grass_bottom fern sugar_cane lily_pad seagrass
kelp_plant wheat_stage7 pumpkin_side hay_block_side red_mushroom brown_mushroom sweet_berry_bush_stage3 water_still water_flow lava_still
lava_flow dripstone_block pointed_dripstone_down_tip pointed_dripstone_down_frustum pointed_dripstone_up_tip pointed_dripstone_up_frustum
glow_lichen moss_block cave_vines_lit cave_vines_plant_lit cave_vines_plant amethyst_block budding_amethyst calcite smooth_basalt
amethyst_cluster large_amethyst_bud obsidian crying_obsidian nether_portal netherrack magma blackstone gilded_blackstone nether_quartz_ore nether_gold_ore
ancient_debris_side crimson_nylium_side crimson_stem nether_wart_block shroomlight weeping_vines weeping_vines_plant crimson_roots
crimson_fungus warped_nylium_side warped_stem warped_wart_block warped_roots warped_fungus twisting_vines twisting_vines_plant glowstone
soul_sand soul_soil soul_fire_0 bone_block_side basalt_side nether_bricks`.split(/\s+/);

// grey in the texture, coloured by the biome in the game
const GRASS = [145, 189, 89], OAK = [119, 171, 47], BIRCH = [128, 167, 85], SPRUCE = [97, 153, 97], WATER = [63, 118, 228];
const TINT = {
  short_grass: GRASS, tall_grass_top: GRASS, tall_grass_bottom: GRASS, fern: GRASS, oak_leaves: OAK, birch_leaves: BIRCH,
  spruce_leaves: SPRUCE, water_still: WATER, water_flow: WATER, lily_pad: [32, 128, 48],
};
// how long each frame of an animated texture shows, in ms (the game's frametime x 50)
const FRAME_MS = { water_still: 100, water_flow: 100, lava_still: 150, lava_flow: 100, nether_portal: 60, soul_fire_0: 50 };
// what a block looks like if its texture didn't load
const FLAT = {
  grass_block_side: '#6b8f3e', dirt: '#866043', stone: '#7d7d7d', deepslate: '#4d4d52', bedrock: '#3c3c3c', water_still: '#3f76e4',
  lava_still: '#d4631a', lava_flow: '#d4631a', netherrack: '#6e3533', oak_log: '#6b5433', oak_leaves: '#4f7d2a', obsidian: '#15101f',
  nether_portal: '#7b2fd0', glowstone: '#c9a35a', sand: '#dbcfa3', crimson_nylium_side: '#782c2b', nether_wart_block: '#730302',
  soul_sand: '#51402f', soul_soil: '#4a3a2e', nether_bricks: '#2d1619', shroomlight: '#f1924a', warped_wart_block: '#167e86',
};

// light the block gives off (the game's levels, 0 to 15)
const GLOW = {
  torch: 14, lava: 15, lava_still: 15, lava_flow: 15, glowstone: 15, shroomlight: 15, nether_portal: 11, cave_vines_lit: 14,
  soul_fire_0: 10, furnace_front_on: 13, crying_obsidian: 10, glow_lichen: 7, magma: 3, amethyst_cluster: 5, large_amethyst_bud: 4,
};
// the colour block light takes on near these, added over the darkness (the game's light is white; this is mood)
const HUE = {
  lava: [255, 120, 30, 0.2], lavafall: [255, 120, 30, 0.2], nether_portal: [150, 60, 255, 0.28], crying_obsidian: [140, 50, 255, 0.16],
  torch: [255, 190, 90, 0.16], furnace_front_on: [255, 160, 60, 0.12], glowstone: [255, 210, 130, 0.16], shroomlight: [255, 150, 70, 0.16],
  soul_fire_0: [80, 220, 255, 0.24], cave_vines_lit: [255, 190, 80, 0.12], amethyst_cluster: [190, 120, 255, 0.12],
};
// what light (and the eye) goes through: everything else is a full block
const CLEAR = new Set(`torch rail cobweb spawner glass ladder poppy dandelion cornflower oxeye_daisy azure_bluet allium short_grass
tall_grass_top tall_grass_bottom fern sugar_cane lily_pad seagrass kelp_plant wheat_stage7 red_mushroom brown_mushroom sweet_berry_bush_stage3
pointed_dripstone_down_tip pointed_dripstone_down_frustum pointed_dripstone_up_tip pointed_dripstone_up_frustum glow_lichen cave_vines_lit
cave_vines_plant_lit cave_vines_plant amethyst_cluster large_amethyst_bud nether_portal weeping_vines weeping_vines_plant crimson_roots
crimson_fungus warped_roots warped_fungus twisting_vines twisting_vines_plant soul_fire_0 fence nfence oak_door_top oak_door_bottom`.split(/\s+/));
const LEAFY = new Set(['oak_leaves', 'birch_leaves', 'spruce_leaves']);
const opaque = (b) => !!b && !CLEAR.has(b) && !LEAFY.has(b);

/* ---------------- trees ---------------- */

// A tree from the side, grown the way the game grows them: a trunk, and the leaves round the top of it in front of the
// trunk, which only shows where it goes into the bottom of the canopy. Oaks and birches have the game's shape: two
// rows of five under two of three, corners left off at random; a big oak is wider and rounder. Spruces are a cone of
// alternating wide and narrow layers; a giant spruce has a trunk two wide. Leaves only go where there's open sky.
function plantTree(at, x, s, kind, h, { wide = false } = {}) {
  const log = `${kind}_log`, leaves = `${kind}_leaves`, top = s - h, tw = wide ? 2 : 1;
  const open = (c) => c && !c.nether && c.air === 'sky' && (!c.fg || c.fg === log || CLEAR.has(c.fg));
  const leaf = (lx, lr, odds = 1) => { const c = at(lx, lr); if (open(c) && hash(lx, lr, 9 + x) < odds) c.fg = leaves; };
  const row = (r, w, corner, keepTrunk = false) => {
    for (let dx = -w; dx <= w + tw - 1; dx++) {
      if (keepTrunk && dx >= 0 && dx < tw) continue;
      leaf(x + dx, r, dx === -w || dx === w + tw - 1 ? corner : 1);
    }
  };
  for (let r = s - 1; r >= top; r--) for (let k = 0; k < tw; k++) { const c = at(x + k, r); if (c && !c.nether) c.fg = log; }
  if (kind === 'spruce') {
    const maxR = wide || h >= 11 ? 3 : 2, len = h - (wide ? 4 : 3);
    leaf(x, top - 1); if (wide) leaf(x + 1, top - 1);
    // a leaf, then layers that alternate wide and narrow, the wide ones widening on the way down
    for (let k = 0; k < len; k++) {
      const outer = Math.min(maxR, 1 + Math.ceil(((k + 1) * (maxR - 1)) / len));
      const w = k === 0 ? 1 : k % 2 ? outer : Math.max(1, outer - 1);
      row(top + k, w, w >= 2 ? 0.88 : 1, k === len - 1);
    }
  } else if (kind === 'oak' && h >= 7) {
    row(top - 1, 1, 0.6); row(top, 2, 0.6); row(top + 1, 3, 0.5); row(top + 2, 3, 0.7); row(top + 3, 2, 0.5, true);
  } else {
    row(top - 1, 1, 0.5); row(top, 1, 1); row(top + 1, 2, 0.8); row(top + 2, 2, 0.5, true);
  }
  for (let k = 0; k < tw; k++) { const g = at(x + k, s); if (g?.fg === 'grass_block_side') g.fg = 'dirt'; }
}

/* ---------------- noise, the same every time ---------------- */

function hash(x, y, s = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
function noise1(x, s) {
  const i = Math.floor(x), u = smooth(x - i);
  return hash(i, 0, s) * (1 - u) + hash(i + 1, 0, s) * u;
}
function noise2(x, y, s) {
  const i = Math.floor(x), j = Math.floor(y), u = smooth(x - i), v = smooth(y - j);
  const a = hash(i, j, s), b = hash(i + 1, j, s), c = hash(i, j + 1, s), d = hash(i + 1, j + 1, s);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
const pick = (list, h) => list[Math.floor(h * list.length) % list.length];

/* ---------------- the world ---------------- */

// Columns x0..x1 (0 is the portal's right edge). Each cell: fg (the block or plant), bg (the wall behind a cave or a
// room, drawn dark), fluid ('water' | 'lava' | 'lavafall'), surf (the top of a fluid), air ('sky' | 'haze'), hz (how
// thick the Nether's haze is), rot (an amethyst bud's facing), nether (no sky light).
function generate(x0, x1) {
  const W = x1 - x0 + 1;
  const cells = Array.from({ length: W * ROWS }, () => ({ fg: null, bg: null, fluid: null, surf: false, air: 'sky', hz: 0, rot: 0, nether: false }));
  const at = (x, r) => (x < x0 || x > x1 || r < 0 || r >= ROWS ? null : cells[r * W + (x - x0)]);
  const put = (x, r, fg, extra) => { const c = at(x, r); if (c) { c.fg = fg; if (extra) Object.assign(c, extra); } return c; };
  const solid = (x, r) => opaque(at(x, r)?.fg);
  const xs = []; for (let x = x0; x <= x1; x++) xs.push(x);

  // where the Nether starts, row by row: a ragged edge just right of the portal
  const seam = (r) => Math.round((noise1(r * 0.45, 11) - 0.5) * 3.4);
  const isNether = (x, r) => x > seam(r);

  /* ---- the overworld's ground ---- */
  const pondDepth = (x) => (x >= -46 && x <= -37 ? Math.max(0, Math.round(2.4 * Math.sin(Math.PI * (x + 46.5) / 10))) : 0);
  function surface(x) {
    if (x >= -7) return 6; // the hilltop, with the portal
    if (x >= -16) return 9 - Math.floor((x + 16) / 3); // up the hill
    if (x >= -47) return 9; // birches, the cabin, the farm, the pond: level
    return 9 + Math.round((noise1(x * 0.12, 3) - 0.5) * 2.4); // the woods roll a little
  }
  const deep = (x) => 15 + Math.round((noise1(x * 0.2, 4) - 0.5) * 2); // where deepslate starts
  const dirtTo = (x) => surface(x) + 2 + Math.round(noise1(x * 0.4, 5));
  function rock(x, r) {
    const d = deep(x);
    if (r >= ROWS - 1 || (r === ROWS - 2 && hash(x, r, 1) < 0.6) || (r === ROWS - 3 && hash(x, r, 1) < 0.2)) return 'bedrock';
    if (r >= d) {
      if (noise2(x * 0.25, r * 0.4, 31) > 0.74) return 'tuff';
      return 'deepslate';
    }
    for (const [name, s] of [['andesite', 32], ['diorite', 33], ['granite', 34], ['gravel', 35]]) if (noise2(x * 0.22, r * 0.35, s) > 0.8) return name;
    if (r <= dirtTo(x) + 2 && noise2(x * 0.3, r * 0.5, 36) > 0.82) return 'dirt';
    return 'stone';
  }
  function ore(x, r, base) {
    if (base !== 'stone' && base !== 'deepslate') return base;
    if (noise2(x * 0.6, r * 0.6, 21) < 0.8 || hash(x, r, 22) < 0.25) return base;
    const h = hash(Math.floor(x / 3), Math.floor(r / 3), 23);
    if (base === 'deepslate') return pick(['deepslate_redstone_ore', 'deepslate_redstone_ore', 'deepslate_iron_ore', 'deepslate_gold_ore', 'deepslate_lapis_ore', 'deepslate_redstone_ore'], h);
    if (r < 13) return pick(['coal_ore', 'coal_ore', 'coal_ore', 'copper_ore', 'copper_ore', 'iron_ore'], h);
    return pick(['iron_ore', 'iron_ore', 'coal_ore', 'lapis_ore', 'gold_ore', 'copper_ore'], h);
  }

  for (const x of xs) {
    const s = surface(x), dirt = dirtTo(x);
    for (let r = 0; r < ROWS; r++) {
      const c = at(x, r);
      if (isNether(x, r)) { c.nether = true; continue; }
      if (r < s) { c.out = true; continue; } // above ground: in daylight, whatever's built there

      if (r === s) c.fg = 'grass_block_side';
      else if (r <= dirt) c.fg = r === dirt && hash(x, r, 6) < 0.3 ? 'coarse_dirt' : 'dirt';
      else c.fg = ore(x, r, rock(x, r));
    }
  }
  // what a cave dug out of here shows behind it
  const wallOf = (x, r) => { const b = rock(x, r); return r <= dirtTo(x) ? 'dirt' : b === 'bedrock' ? 'deepslate' : /ore|gravel/.test(b) ? 'stone' : b; };
  const dig = (x, r) => { const c = at(x, r); if (c && !c.nether && c.fg !== 'bedrock') { c.fg = null; c.bg = wallOf(x, r); c.air = null; } };

  /* ---- caves, before anything is built in them ---- */
  // a dripstone cave under the hill, and the tunnel up to its mouth on the hillside
  for (const x of xs) {
    if (x < -15 || x > -1) continue;
    const top = 11 + Math.round((noise1(x * 0.5, 41) - 0.5) * 2) + (x <= -13 || x >= -3 ? 1 : 0);
    const bottom = 14 + Math.round(noise1(x * 0.6, 42)) - (x <= -14 || x >= -2 ? 1 : 0);
    for (let r = top; r <= bottom; r++) dig(x, r);
  }
  for (const [x, r] of [[-13, 8], [-13, 9], [-12, 9], [-12, 10], [-11, 10], [-11, 11], [-10, 11]]) dig(x, r);
  // a lava pool in its floor, the diamonds under it
  for (let x = -10; x <= -7; x++) {
    let floor = 11; while (floor < ROWS && !solid(x, floor)) floor++;
    for (let r = floor; r <= Math.min(floor + 1, 16); r++) { dig(x, r); Object.assign(at(x, r) || {}, { fluid: 'lava', surf: r === floor }); }
  }
  for (const [x, r] of [[-9, 17], [-8, 17], [-8, 16], [-10, 18]]) if (at(x, r)?.fg !== 'bedrock') put(x, r, 'deepslate_diamond_ore');
  // a lush cave under the woods
  for (const x of xs) for (let r = 10; r <= 14; r++) {
    if (((x + 62) / 6) ** 2 + ((r - 12) / 1.9) ** 2 + (noise2(x * 0.5, r * 0.5, 43) - 0.5) * 0.6 < 1) dig(x, r);
  }
  // wandering caves further out, where nothing else is
  for (const x of xs) {
    if (x > -68) continue;
    for (let r = 11; r <= 16; r++) if (noise2(x * 0.14, r * 0.32, 44) > 0.73) dig(x, r);
  }

  /* ---- the surface ---- */
  // the pond: water in a bowl of sand and clay, lily pads, seagrass and kelp, sugar cane on the bank
  for (let x = -47; x <= -36; x++) {
    const d = pondDepth(x);
    if (!at(x, 9) || at(x, 9).nether) continue;
    if (!d) { put(x, 9, 'sand'); put(x, 10, 'sand'); continue; }
    for (let r = 9; r < 9 + d; r++) put(x, r, null, { fluid: 'water', surf: r === 9, bg: null, air: null });
    put(x, 9 + d, hash(x, 2, 7) < 0.5 ? 'clay' : 'sand');
    put(x, 10 + d, d > 1 ? 'clay' : 'sand');
    const low = 8 + d;
    if (x === -41) { put(x, low, 'kelp_plant'); if (d > 2) put(x, low - 1, 'kelp_plant'); }
    else if (hash(x, 3, 7) < 0.5 && d > 1) put(x, low, 'seagrass');
    if (x === -43 || x === -38) at(x, 9).lily = true;
  }
  for (const x of [-47, -36]) for (let r = 6; r <= 8; r++) if (at(x, 9)?.fg === 'sand') put(x, r, 'sugar_cane');

  // the wheat patch: farmland round a water block
  for (let x = -35; x <= -32; x++) {
    if (!at(x, 9) || at(x, 9).nether) continue;
    if (x === -34) { put(x, 9, null, { fluid: 'water', surf: true, air: null }); continue; }
    put(x, 9, 'farmland'); put(x, 8, 'wheat_stage7');
  }
  put(-17, 8, 'pumpkin_side');
  put(-31, 9, 'dirt_path_side'); put(-30, 9, 'dirt_path_side');

  // the cabin, cut in half: log corners, a spruce roof and chimney, a door, a window, a ladder down to the mine
  {
    const L = -29, R = -23;
    for (let x = L - 1; x <= R + 1; x++) if (at(x, 10)) put(x, 10, 'cobblestone');
    for (let x = L; x <= R; x++) {
      put(x, 9, x === -25 ? 'ladder' : 'oak_planks', x === -25 ? { bg: 'oak_planks', air: null } : null);
      for (let r = 6; r <= 8; r++) put(x, r, x === L || x === R ? 'oak_log' : null, { bg: 'oak_planks', air: null });
      put(x, 5, 'oak_log');
    }
    for (const [r, from, to] of [[4, L - 1, R + 1], [3, L, R], [2, L + 1, R - 1]]) for (let x = from; x <= to; x++) put(x, r, 'spruce_planks');
    put(R - 1, 1, 'cobblestone'); put(R - 1, 0, 'cobblestone');
    put(L, 7, 'oak_door_top', { bg: 'oak_planks' }); put(L, 8, 'oak_door_bottom', { bg: 'oak_planks' });
    put(R, 7, 'glass', { bg: null, air: 'sky' });
    put(-28, 8, 'crafting_table_front'); put(-27, 8, 'furnace_front_on'); put(-25, 8, 'ladder');
    put(-24, 8, 'bookshelf'); put(-24, 7, 'bookshelf'); put(-26, 7, 'torch'); put(-25, 7, 'ladder');
  }

  // two birches by the cabin (the woods, which grow taller, are planted once the sky's height is known: extend)
  plantTree(at, -20, surface(-20), 'birch', 6);
  plantTree(at, -15, surface(-15), 'birch', 5);
  // flowers and grass on whatever grass is open to the sky
  const flowers = ['poppy', 'dandelion', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'allium', 'poppy', 'dandelion'];
  for (const x of xs) {
    const s = surface(x), g = at(x, s), above = at(x, s - 1);
    if (g?.fg !== 'grass_block_side' || !above || above.fg || above.nether) continue;
    const h = hash(x, 0, 13), woods = x < -47;
    if (h < 0.1) put(x, s - 1, pick(flowers, hash(x, 1, 13)));
    else if (h < 0.17 && at(x, s - 2) && !at(x, s - 2).fg && !at(x, s - 2).nether) { put(x, s - 1, 'tall_grass_bottom'); put(x, s - 2, 'tall_grass_top'); }
    else if (h < 0.42) put(x, s - 1, woods && hash(x, 2, 13) < 0.4 ? 'fern' : 'short_grass');
    else if (woods && h < 0.47) put(x, s - 1, pick(['red_mushroom', 'brown_mushroom', 'sweet_berry_bush_stage3'], hash(x, 3, 13)));
  }
  // the hilltop: the portal, and the Nether getting out round it
  for (let x = -6; x <= -3; x++) for (let r = 1; r <= 5; r++) {
    const frame = x === -6 || x === -3 || r === 1 || r === 5;
    put(x, r, frame ? 'obsidian' : 'nether_portal');
  }
  for (const x of [-7, -6, -5, -4, -3, -2, -1, 0, 1]) {
    for (let r = 6; r <= 10; r++) {
      const c = at(x, r);
      if (!c || c.nether || !c.fg) continue;
      const near = (x + 4.5) ** 2 / 9 + (r - 5.5) ** 2 / 6;
      if (hash(x, r, 14) > 1.15 - near * 0.35 && near < 3.4) continue;
      c.fg = hash(x, r, 15) < 0.12 ? 'magma' : hash(x, r, 15) < 0.2 ? 'blackstone' : 'netherrack';
    }
  }

  /* ---- what's built underground ---- */
  // the old mineshaft: fence posts under plank beams, a rail, cobwebs, and the cabin owner's torches by the ladder
  for (let x = -43; x <= -23; x++) {
    for (let r = 13; r <= 15; r++) dig(x, r);
    const post = (x + 43) % 4 === 0;
    if (post) { put(x, 14, 'fence'); put(x, 15, 'fence'); }
    else put(x, 15, 'rail');
    if (post) put(x, 13, 'oak_planks');
    else if (hash(x, 14, 16) < 0.22) put(x, 13, 'cobweb');
    if (!solid(x, 16)) put(x, 16, 'oak_planks');
  }
  for (let r = 10; r <= 12; r++) { dig(-25, r); put(-25, r, 'ladder'); }
  put(-26, 15, 'torch'); put(-30, 14, 'torch');
  // a dungeon: mossy cobblestone, a spawner, cobwebs
  for (let x = -22; x <= -16; x++) for (let r = 12; r <= 16; r++) {
    const edge = x === -22 || x === -16 || r === 12 || r === 16;
    if (edge) put(x, r, hash(x, r, 17) < (r === 16 ? 0.7 : 0.4) ? 'mossy_cobblestone' : 'cobblestone', { bg: null });
    else put(x, r, null, { bg: 'cobblestone', air: null });
  }
  put(-19, 15, 'spawner'); put(-21, 13, 'cobweb'); put(-17, 13, 'cobweb');
  // the geode: smooth basalt, calcite, amethyst, and buds growing into the hollow
  for (const x of xs) for (let r = 10; r <= ROWS - 3; r++) {
    const d = Math.hypot(x + 52, (r - 14) * 1.15) + (noise2(x * 0.7, r * 0.7, 45) - 0.5) * 0.5;
    if (d >= 4.1 || at(x, r)?.nether) continue;
    if (d < 1.7) put(x, r, null, { bg: 'amethyst_block', air: null });
    else put(x, r, d < 2.6 ? (hash(x, r, 18) < 0.25 ? 'budding_amethyst' : 'amethyst_block') : d < 3.4 ? 'calcite' : 'smooth_basalt', { bg: null });
  }

  /* ---- what grows in the caves ---- */
  for (const x of xs) for (let r = 1; r < ROWS - 1; r++) {
    const c = at(x, r);
    if (!c || c.nether || c.fg || c.fluid || c.air !== null || !c.bg) continue;
    const up = at(x, r - 1), down = at(x, r + 1);
    const lush = Math.abs(x + 62) <= 6 && r >= 10 && r <= 14, geode = c.bg === 'amethyst_block', h = hash(x, r, 19);
    if (geode) {
      // a bud on the block it grows from, pointing away from it
      const from = [[0, 1, 0], [0, -1, 2], [-1, 0, 1], [1, 0, 3]].find(([dx, dr]) => /amethyst/.test(at(x + dx, r + dr)?.fg || ''));
      if (from && h < 0.7) put(x, r, h < 0.35 ? 'amethyst_cluster' : 'large_amethyst_bud', { rot: from[2] });
      continue;
    }
    if (c.bg === 'cobblestone' || c.bg === 'oak_planks') continue;
    if (lush) {
      if (opaque(up?.fg) && h < 0.6) {
        if (up.fg !== 'bedrock') up.fg = hash(x, r, 20) < 0.5 ? 'moss_block' : 'rooted_dirt';
        const len = 1 + Math.floor(hash(x, r, 24) * 3);
        for (let k = 0; k < len; k++) { const v = at(x, r + k); if (!v || v.fg || v.air !== null || v.fluid) break; v.fg = k === len - 1 ? (hash(x, k, 25) < 0.6 ? 'cave_vines_lit' : 'cave_vines_plant') : (hash(x, k, 26) < 0.3 ? 'cave_vines_plant_lit' : 'cave_vines_plant'); }
      }
      if (opaque(down?.fg) && down.fg !== 'bedrock') down.fg = 'moss_block';
      continue;
    }
    const drip = x >= -15 && x <= -1;
    if (drip && opaque(up?.fg) && h < 0.45 && !down?.fluid) {
      up.fg = 'dripstone_block';
      const long = h < 0.2 && down && !down.fg && down.air === null && !opaque(at(x, r + 2)?.fg);
      if (long) { c.fg = 'pointed_dripstone_down_frustum'; down.fg = 'pointed_dripstone_down_tip'; } else c.fg = 'pointed_dripstone_down_tip';
      continue;
    }
    if (drip && opaque(down?.fg) && h > 0.75 && !c.fluid) {
      down.fg = 'dripstone_block';
      if (h > 0.9 && up && !up.fg && up.air === null) { c.fg = 'pointed_dripstone_up_frustum'; up.fg = 'pointed_dripstone_up_tip'; } else c.fg = 'pointed_dripstone_up_tip';
      continue;
    }
    if ((opaque(at(x - 1, r)?.fg) || opaque(at(x + 1, r)?.fg)) && hash(x, r, 27) < 0.16) c.fg = 'glow_lichen';
  }
  // a little pool in the lush cave
  for (const x of [-60, -59]) for (let r = 13; r >= 10; r--) { const c = at(x, r); if (c && !c.fg && c.air === null && opaque(at(x, r + 1)?.fg)) { at(x, r + 1).fg = 'clay'; c.fluid = 'water'; c.surf = true; break; } }

  /* ---- the Nether ---- */
  const ceiling = (x) => (x >= 3 && x <= 9 ? 1 : 1 + Math.round(noise1(x * 0.35, 51) * 2.2)) + (x <= 2 ? 2 - Math.max(0, x) : 0);
  const zone = (x) => {
    if (x <= 9) return 'crimson';
    if (x <= 22) return 'lava';
    if (x <= 34) return 'soul';
    if (x <= 48) return 'warped';
    return ['crimson', 'soul', 'warped'][Math.floor((x - 49) / 14) % 3];
  };
  const floorOf = (x) => {
    const z = zone(x);
    if (x === 10 || x === 23) return 12;
    if (z === 'lava') return 16;
    if (z === 'soul') return 11 + (noise1(x * 0.3, 52) > 0.62 ? -1 : 0);
    return 11 + (x > 48 ? Math.round((noise1(x * 0.2, 53) - 0.5) * 2) : 0);
  };
  const hazeEdge = (x, r) => Math.min(1, Math.max(0, (x - seam(r) + 0.4) / 2.2));
  for (const x of xs) {
    const top = ceiling(x), f = floorOf(x), z = zone(x);
    for (let r = 0; r < ROWS; r++) {
      const c = at(x, r);
      if (!c.nether) continue;
      c.air = null; c.fg = null; c.fluid = null; c.bg = null;
      if (r >= ROWS - 1 || (r === ROWS - 2 && hash(x, r, 1) < 0.6) || (r === ROWS - 3 && hash(x, r, 1) < 0.2)) { c.fg = 'bedrock'; continue; }
      if (r <= top || r >= f) {
        let b = 'netherrack';
        if (r === f) b = z === 'crimson' ? 'crimson_nylium_side' : z === 'warped' ? 'warped_nylium_side' : z === 'soul' ? (hash(x, r, 54) < 0.55 ? 'soul_soil' : 'soul_sand') : b;
        else if (z === 'soul' && r <= f + 1 && r > f) b = 'soul_soil';
        else if (z === 'lava' && r <= f + 1 && r >= f && hash(x, r, 55) < 0.45) b = 'magma';
        else if (noise2(x * 0.3, r * 0.4, 56) > 0.8) b = 'blackstone';
        else if (z === 'lava' && r === f + 1 && hash(x, r, 57) < 0.3) b = 'gravel';
        else if (hash(x, r, 58) < 0.05) b = 'nether_quartz_ore';
        else if (hash(x, r, 59) < 0.025) b = 'nether_gold_ore';
        else if (r >= ROWS - 4 && hash(x, r, 60) < 0.015) b = 'ancient_debris_side';
        c.fg = b;
        continue;
      }
      c.air = 'haze'; c.hz = hazeEdge(x, r);
      if (z === 'lava' && r >= 13) { c.fluid = 'lava'; c.surf = r === 13; }
    }
  }
  put(17, ROWS - 3, 'ancient_debris_side');
  // where the two meet, a few overworld blocks on the Nether's side and Nether blocks on the overworld's
  for (const x of xs) for (let r = 0; r < ROWS - 2; r++) {
    const c = at(x, r), d = x - seam(r);
    if (!opaque(c?.fg) || c.fg === 'bedrock') continue;
    if (c.nether && d <= 2 && hash(x, r, 61) < 0.3 - d * 0.1) c.fg = r < 12 ? 'dirt' : 'stone';
    if (!c.nether && d >= -3 && hash(x, r, 62) < 0.45 + d * 0.12) c.fg = hash(x, r, 63) < 0.15 ? 'magma' : 'netherrack';
    // right on the tear, a vein of obsidian, some of it crying
    if (Math.abs(d) <= 1 && r > 0 && hash(x, r, 72) < 0.22) c.fg = hash(x, r, 73) < 0.45 ? 'crying_obsidian' : 'obsidian';
  }
  // glowstone under the roof, vines hanging from it in the crimson forest
  for (const gx of [2, 11, 12, 22, 29, 38, 39]) {
    const top = ceiling(gx);
    if (!at(gx, top + 1)?.nether) continue;
    put(gx, top + 1, 'glowstone');
    if (hash(gx, 0, 64) < 0.6) put(gx, top + 2, 'glowstone');
  }
  for (const x of xs) {
    if (x < 1 || zone(x) !== 'crimson' && zone(x) !== 'warped') continue;
    const top = ceiling(x), c = at(x, top + 1);
    if (!c?.nether || c.fg || hash(x, 0, 65) > 0.45) continue;
    const len = 1 + Math.floor(hash(x, 1, 65) * 3);
    if (zone(x) === 'crimson') for (let k = 0; k < len; k++) put(x, top + 1 + k, k === len - 1 ? 'weeping_vines' : 'weeping_vines_plant');
  }
  // huge fungi
  const fungus = (x, kind) => {
    const f = floorOf(x), stem = `${kind}_stem`, wart = kind === 'crimson' ? 'nether_wart_block' : 'warped_wart_block';
    for (let r = f - 5; r < f; r++) put(x, r, stem);
    // a dome of wart, rounder at the top, with shroomlights in it and a ragged rim
    for (const [r, w] of [[f - 8, 1], [f - 7, 2], [f - 6, 3]]) for (let dx = -w; dx <= w; dx++) {
      if (Math.abs(dx) === w && w > 1 && hash(x + dx, r, 70) < 0.3) continue;
      if (r === f - 6 && dx === 0) { put(x, r, stem); continue; }
      if (!at(x + dx, r)?.nether) continue;
      put(x + dx, r, hash(x + dx, r, 66) < 0.14 ? 'shroomlight' : wart);
    }
    if (kind === 'crimson') for (const dx of [-3, -2, 2, 3]) {
      if (hash(x + dx, 0, 71) < 0.35 || !at(x + dx, f - 6)?.fg) continue;
      const len = 1 + Math.floor(hash(x + dx, 1, 71) * 3);
      for (let k = 0; k < len; k++) put(x + dx, f - 5 + k, k === len - 1 ? 'weeping_vines' : 'weeping_vines_plant');
    }
  };
  const ground = (x, list, odds) => { const f = floorOf(x), c = at(x, f - 1); if (c?.nether && !c.fg && hash(x, 0, 67) < odds) c.fg = pick(list, hash(x, 1, 67)); };
  for (const x of xs) {
    if (x < 1) continue;
    const z = zone(x);
    if ((x === 6 || (x > 48 && z === 'crimson' && hash(x, 0, 68) < 0.12)) && x > 3) fungus(x, 'crimson');
    else if (x === 41 || (x > 48 && z === 'warped' && hash(x, 0, 68) < 0.12)) fungus(x, 'warped');
    else if (z === 'crimson') ground(x, ['crimson_roots', 'crimson_roots', 'crimson_fungus'], 0.5);
    else if (z === 'warped') {
      if (hash(x, 3, 69) < 0.2) { const f = floorOf(x), len = 2 + Math.floor(hash(x, 4, 69) * 3); for (let k = 1; k <= len; k++) if (at(x, f - k)?.nether && !at(x, f - k).fg) put(x, f - k, k === len ? 'twisting_vines' : 'twisting_vines_plant'); }
      else ground(x, ['warped_roots', 'warped_roots', 'warped_fungus'], 0.5);
    }
  }
  // the fortress bridge, broken off over the lava, and a lavafall past its end
  for (let x = 9; x <= 18; x++) {
    if (x === 18) { put(x, 10, 'nether_bricks'); put(19, 11, 'nether_bricks'); break; }
    put(x, 10, 'nether_bricks'); put(x, 9, 'nfence');
  }
  for (const x of [13, 17]) for (let r = 11; r <= 15; r++) put(x, r, 'nether_bricks', { fluid: null });
  for (let r = ceiling(20) + 1; r < 13; r++) put(20, r, null, { fluid: 'lavafall' });
  // the soul sand valley: soul fire, a fossil, a basalt pillar
  for (const x of [25, 32]) { const f = floorOf(x); put(x, f, 'soul_soil'); put(x, f - 1, 'soul_fire_0'); }
  // a fossil half out of the sand: a spine and three ribs
  { const f = Math.max(floorOf(27), floorOf(29), floorOf(31));
    for (let x = 27; x <= 31; x++) { put(x, f - 3, 'bone_block_side'); for (let r = f - 2; r < floorOf(x); r++) if (x % 2) put(x, r, 'bone_block_side'); } }
  for (let r = ceiling(33) + 1; r < floorOf(33); r++) put(33, r, 'basalt_side');

  // the sky: nothing above ground on the overworld side, and what's left of the cells that aren't sky
  for (const c of cells) if (c.fg && opaque(c.fg) && c.air === 'sky') c.air = null;
  return { x0, x1, W, rows: ROWS, E: 0, cells, at, seam, ceiling, floorOf, zone, surface };
}

/* ---------------- the sky over it ---------------- */

// Puts E rows of sky over the scene, as tall as the call to action above the footer, which sits in it. The woods grow
// up into it on the left and the Nether's roof (bedrock over netherrack, as in the game) rises on the right, but
// neither comes into `clear`: the box round the heading, the line under it and the buttons, a block to spare.
function extend(base, E, clear) {
  const { x0, x1, W } = base, rows = base.rows + E;
  const sky = Array.from({ length: W * E }, () => ({ fg: null, bg: null, fluid: null, surf: false, air: 'sky', hz: 0, rot: 0, nether: false, out: true }));
  const cells = sky.concat(base.cells);
  const at = (x, r) => (x < x0 || x > x1 || r < 0 || r >= rows ? null : cells[r * W + (x - x0)]);
  const seam = (r) => base.seam(r - E);
  // how high something at x may reach: row 2 (a gap under the section above), or under the box if it's over it
  const reach = (from, to) => (clear && to >= clear.xa && from <= clear.xb ? clear.rb + 2 : 2);

  // The Nether grows up into the sky as a taller cavern, and the old roof under its new one opens into more haze.
  const NETHER_ROCK = new Set(['netherrack', 'blackstone', 'nether_quartz_ore', 'nether_gold_ore', 'glowstone', 'weeping_vines', 'weeping_vines_plant', 'magma', 'dirt', 'stone']);
  const haze = (c, x, r) => Object.assign(c, { fg: null, bg: null, fluid: null, air: 'haze', nether: true, out: false, hz: Math.min(1, Math.max(0, (x - seam(r) + 0.4) / 2.2)) });
  // The roof is flat, as the game's is: bedrock on top, thinning out over the next rows into netherrack. It starts
  // past the call to action with a ragged cut edge, a wall down to the old roof; left of that the old roof stays.
  const roofOf = new Map();
  const H = Math.min(E - 2, 7), start = Math.max(3, clear ? clear.xb + 2 : 3);
  const BEDROCK = [1, 0.8, 0.45, 0.15]; // how much of each row from the top is bedrock
  if (H >= 3) for (let x = Math.max(x0, start); x <= x1; x++) {
    const top = E - H, oldRoof = E + base.ceiling(x);
    roofOf.set(x, top + BEDROCK.length - 1);
    for (let r = top; r <= oldRoof + 2; r++) {
      const c = at(x, r);
      if (!c || x <= seam(r)) continue;
      const k = r - top, edge = start + (hash(0, r, 85) < 0.5 ? 1 : 0); // the cut edge, a block in or out row by row
      if (x < edge && k >= 1) continue;
      const crust = k < BEDROCK.length, wall = x <= edge && r <= oldRoof;
      if (crust || wall) {
        Object.assign(c, { out: false, air: null, nether: false, hz: 0, fluid: null, bg: null });
        c.fg = crust && hash(x, r, 81) < BEDROCK[k] ? 'bedrock'
          : noise2(x * 0.3, r * 0.4, 56) > 0.8 ? 'blackstone' : hash(x, r, 58) < 0.05 ? 'nether_quartz_ore' : 'netherrack';
      } else if (r < E || (c.nether && NETHER_ROCK.has(c.fg))) haze(c, x, r);
    }
    // the lavafall comes from the new roof
    if (x === 20) for (let r = top + BEDROCK.length; r < E + 13; r++) { const c = at(x, r); if (c?.nether && !c.fg) Object.assign(c, { fluid: 'lavafall' }); }
  }
  // glowstone and weeping vines under the new roof
  for (const [x, low] of roofOf) {
    const c = at(x, low + 1), h = hash(x, 0, 84);
    if (!c?.nether || c.fg || c.fluid) continue;
    if (h < 0.2) { c.fg = 'glowstone'; const b = at(x, low + 2); if (b?.nether && !b.fg && hash(x, 1, 84) < 0.6) b.fg = 'glowstone'; }
    else if (base.zone(x) === 'crimson' && h < 0.55) {
      const len = 1 + Math.floor(hash(x, 2, 84) * 4);
      for (let k = 0; k < len; k++) { const v = at(x, low + 1 + k); if (!v?.nether || v.fg) break; v.fg = k === len - 1 ? 'weeping_vines' : 'weeping_vines_plant'; }
    }
  }
  // where the ghast floats: halfway between the roof and the bridge, over the lava
  const roof15 = roofOf.get(15) ?? E + base.ceiling(15);
  const ghastRow = Math.max(roof15 + 1.2, (roof15 + E + 9) / 2 - 2.2);

  // the woods past the pond: spruces, giant spruces, oaks big and small, birches, as tall as there's room for
  for (let x = -49; x >= x0 - 1;) {
    const h0 = hash(x, 0, 82), s = base.surface(x) + E;
    const kind = h0 < 0.32 ? 'spruce' : h0 < 0.44 ? 'giant' : h0 < 0.74 ? 'oak' : 'birch';
    const R = kind === 'giant' || kind === 'spruce' ? 3 : kind === 'oak' ? 3 : 2, tw = kind === 'giant' ? 2 : 1;
    const want = kind === 'giant' ? 15 + Math.floor(hash(x, 1, 82) * 8) : kind === 'spruce' ? 9 + Math.floor(hash(x, 1, 82) * 6)
      : kind === 'oak' ? 5 + Math.floor(hash(x, 1, 82) * 4) : 7 + Math.floor(hash(x, 1, 82) * 3);
    const h = Math.min(want, s - reach(x - R, x + R + tw - 1) - 1);
    const ground = at(x, s)?.fg === 'grass_block_side' && (tw === 1 || at(x + 1, s)?.fg === 'grass_block_side');
    if (h >= 4 && ground) plantTree(at, x, s, kind === 'giant' ? 'spruce' : kind, h, { wide: kind === 'giant' });
    x -= R * 2 + tw + Math.floor(hash(x, 2, 82) * 3);
  }

  return { ...base, rows, E, cells, at, seam, ghastRow, ceiling: (x) => base.ceiling(x) + E, floorOf: (x) => base.floorOf(x) + E, surface: (x) => base.surface(x) + E };
}

/* ---------------- light ---------------- */

function light(world) {
  const { W, cells } = world, N = cells.length, ROWS = world.rows;
  const L = new Uint8Array(N);
  const glowOf = (c) => Math.max(GLOW[c.fg] || 0, c.fluid ? 15 : 0);
  for (let i = 0; i < N; i++) L[i] = cells[i].out && !cells[i].bg && !cells[i].nether ? 15 : glowOf(cells[i]);
  // sky light straight down each column until something stops it
  for (let x = 0; x < W; x++) {
    let lv = 15;
    for (let r = 0; r < ROWS; r++) {
      const c = cells[r * W + x];
      if (c.nether || opaque(c.fg)) break;
      if (LEAFY.has(c.fg) || c.fluid === 'water') lv -= 2;
      if (lv <= 0) break;
      L[r * W + x] = Math.max(L[r * W + x], lv);
    }
  }
  // then out from every lit cell, one level less a step; a full block takes more (that's the cut face going dark)
  const cost = (c) => (opaque(c.fg) ? 3 : LEAFY.has(c.fg) || c.fluid === 'water' ? 2 : 1);
  const buckets = Array.from({ length: 16 }, () => []);
  for (let i = 0; i < N; i++) if (L[i]) buckets[L[i]].push(i);
  for (let lv = 15; lv > 0; lv--) {
    for (const i of buckets[lv]) {
      if (L[i] !== lv) continue;
      const x = i % W, r = (i / W) | 0;
      for (const [dx, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nr = r + dr;
        if (nx < 0 || nx >= W || nr < 0 || nr >= ROWS) continue;
        const j = nr * W + nx, v = lv - cost(cells[j]);
        if (v > L[j]) { L[j] = v; buckets[v].push(j); }
      }
    }
  }
  return L;
}

/* ---------------- drawing ---------------- */

const loadImage = (src) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = src;
});

function tinted(img, [tr, tg, tb]) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) { p[i] = (p[i] * tr) / 255; p[i + 1] = (p[i + 1] * tg) / 255; p[i + 2] = (p[i + 2] * tb) / 255; }
  g.putImageData(d, 0, 0);
  return c;
}

async function loadTextures() {
  const tex = new Map();
  await Promise.all(BLOCKS.map(async (n) => {
    const img = await loadImage(`/api/mc/textures/block/${n}.png`);
    if (img) tex.set(n, TINT[n] ? tinted(img, TINT[n]) : img);
  }));
  const ghast = await loadImage('/api/mc/textures/entity/ghast/ghast.png');
  return { tex, ghast, missing: BLOCKS.length - tex.size };
}

export function mountFoot(root) {
  const canvas = root.querySelector('canvas');
  const g = canvas.getContext('2d');
  const lightCanvas = document.createElement('canvas');
  const lg = lightCanvas.getContext('2d');
  const base = document.createElement('canvas');
  const bg = base.getContext('2d');
  const glow = document.createElement('canvas');
  const gg = glow.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const calm = () => reduced.matches || root.hasAttribute('data-still'); // /new and /account keep it a still picture
  let textures = null, world = null, anim = [], emit = null, parts = [], seamCol = 0, raf = 0, shown = false, lastDraw = 0, lastKey = '';
  const foot = root.closest('footer') || root.parentElement;
  const cta = document.querySelector('.home-end');

  const draw = (ctx, name, x, y, { frame = 0, crop = 0, quad = 0, sy = 0 } = {}) => {
    const img = textures.tex.get(name);
    if (!img) { ctx.fillStyle = FLAT[name] || '#6a6a6a'; ctx.fillRect(x, y + sy, T, T - sy); return; }
    const w = img.width, n = Math.max(1, Math.floor(img.height / w));
    if (w === T) ctx.drawImage(img, 0, (frame % n) * w + sy, T, T - sy, x, y + sy, T, T - sy);
    else ctx.drawImage(img, (quad & 1) * T, (frame % n) * w + ((quad >> 1) & 1) * T + sy, T, T - sy, x, y + sy, T, T - sy); // the 32-pixel flowing textures, a quarter at a time
  };
  // a fence post with its rails reaching towards the fence beside it
  const fence = (ctx, name, x, y, left, right) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 6, y, 4, T);
    if (left) { ctx.rect(x, y + 1, 6, 3); ctx.rect(x, y + 7, 6, 3); }
    if (right) { ctx.rect(x + 10, y + 1, 6, 3); ctx.rect(x + 10, y + 7, 6, 3); }
    ctx.clip();
    draw(ctx, name, x, y);
    ctx.restore();
  };
  // a rail seen from the side: the steel over its ties
  const rail = (ctx, x, y) => {
    ctx.fillStyle = '#5b4026';
    for (const tx of [1, 6, 11]) ctx.fillRect(x + tx, y + 14, 3, 2);
    ctx.fillStyle = '#9c9c9c'; ctx.fillRect(x, y + 13, T, 1);
    ctx.fillStyle = '#6b6b6b'; ctx.fillRect(x, y + 14, T, 1);
  };

  // The call to action above the footer stands in the scene: its heading in the sky, its buttons and last line low
  // enough to come in front of the tops of things (the page's stylesheet puts a scrim of page colour behind it). Here:
  // how many rows of sky go over the scene so that works out, which column the portal goes in (just right of the
  // buttons, so it isn't hidden behind them), and the box round the words and buttons, in blocks from the world's top
  // left, which the woods and the Nether's roof stay out of.
  const OVERLAP = 5; // rows of the scene's top the call to action comes down over, on a screen wide enough to have room beside it
  function shape() {
    const width = root.clientWidth || window.innerWidth, cols = Math.ceil(width / SIZE) + 1;
    let seamCol = Math.round(cols * (cols < 40 ? 0.6 : 0.62));
    if (!cta) return { cols, seamCol, E: 0, clear: null, key: '0' };
    const wide = cols >= 48;
    const left = root.getBoundingClientRect().left;
    let xa = Infinity, xb = -Infinity, low = -Infinity, bottom = 0;
    for (const el of cta.children) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lower = el.classList.contains('home-ctas') || el.classList.contains('home-modline');
      for (const r of range.getClientRects()) {
        if (!r.width) continue;
        xa = Math.min(xa, r.left - left); xb = Math.max(xb, r.right - left);
        if (lower) low = Math.max(low, r.right - left + 28); // a button's padding past its words
      }
      bottom = Math.max(bottom, el.offsetTop + el.offsetHeight);
    }
    // the portal's frame starts 6 columns left of the tear: keep it clear of the buttons and the line under them
    if (wide && low > -Infinity) seamCol = Math.min(cols - 12, Math.max(seamCol, Math.ceil(low / SIZE) + 8));
    const E = Math.max(0, Math.ceil((cta.offsetHeight - (wide ? OVERLAP * SIZE : 0)) / SIZE));
    if (xa > xb) return { cols, seamCol, E, clear: null, key: `${E}:${seamCol}` };
    const x0 = -seamCol;
    const clear = { xa: Math.floor(xa / SIZE) - 2 + x0, xb: Math.ceil(xb / SIZE) + 1 + x0, rb: Math.ceil(bottom / SIZE) };
    return { cols, seamCol, E, clear, key: `${E}:${seamCol}:${clear.xa}:${clear.xb}:${clear.rb}` };
  }
  function build() {
    const sh = shape();
    lastKey = `${sh.cols}/${sh.key}`;
    seamCol = sh.seamCol;
    world = extend(generate(-seamCol, sh.cols - seamCol - 1), sh.E, sh.clear);
    const { W, cells, at, E } = world, ROWS = world.rows;
    // the footer comes up under the call to action, which then stands in the scene
    foot.style.marginTop = cta ? `-${cta.offsetHeight}px` : '';
    root.style.height = `${ROWS * SIZE}px`;
    root.dataset.nether = String(seamCol * SIZE); // where the Nether starts, for the page's pixels (homepixels.js)
    canvas.width = base.width = W * T; canvas.height = base.height = ROWS * T;
    canvas.style.width = `${W * SIZE}px`; canvas.style.height = `${ROWS * SIZE}px`;
    lightCanvas.width = W; lightCanvas.height = ROWS;
    anim = [];
    bg.clearRect(0, 0, base.width, base.height);
    bg.imageSmoothingEnabled = false;

    // the Nether's haze: dark red, warmer down by the lava, thin where it meets the overworld
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.air !== 'haze' && !(c.nether && c.fluid)) continue;
      const x = (i % W) * T, r = (i / W) | 0, y = r * T;
      const k = Math.max(0, r - E) / (ROWS - E), wx = (i % W) + world.x0;
      // purple where the Nether tears through, its own dark red a block or two in
      const p = c.nether && c.fluid ? 0 : Math.max(0, 1 - c.hz) ** 0.7;
      bg.fillStyle = `rgba(${Math.round((52 + k * 50) * (1 - p) + 70 * p)}, ${Math.round((12 + k * 10) * (1 - p) + 22 * p)}, ${Math.round((10 + k * 4) * (1 - p) + 120 * p)}, ${c.nether && c.fluid ? 1 : Math.max(c.hz, 0.35)})`;
      bg.fillRect(x, y, T, T);
      // pillars and ledges further off in the haze, a shade darker, a few texels at a time so their edges stay blocky
      for (let sy = 0; sy < T; sy += 4) for (let sx = 0; sx < T; sx += 4) {
        const n = noise2((wx * T + sx) / 40, (r * T + sy) / 26, 74) * 0.7 + noise2((wx * T + sx) / 14, (r * T + sy) / 14, 75) * 0.3;
        if (n > 0.62) { bg.fillStyle = `rgba(20, 2, 2, ${(0.22 + (n - 0.62) * 0.8) * c.hz})`; bg.fillRect(x + sx, y + sy, 4, 4); }
      }
    }
    // How deep each leaf is inside its canopy: 1 on the edge, more the further in. Leaves stand in open sky, so the
    // light gives them all full daylight; this shades the inner ones instead, as the leaves round them would. The
    // trunk counts as canopy, so the leaves either side of it aren't taken for an edge.
    const canopy = (c) => !!c && (LEAFY.has(c.fg) || (c.out && /_log$/.test(c.fg || '')));
    const depth = new Uint8Array(cells.length);
    let edge = [];
    for (let i = 0; i < cells.length; i++) {
      if (!LEAFY.has(cells[i].fg)) continue;
      const col = i % W, r = (i / W) | 0;
      const inside = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dr]) => col + dx >= 0 && col + dx < W && canopy(cells[(r + dr) * W + col + dx]));
      if (!inside) { depth[i] = 1; edge.push(i); }
    }
    for (let d = 1; edge.length && d < 4; d++) {
      const next = [];
      for (const i of edge) {
        const col = i % W, r = (i / W) | 0;
        for (const [dx, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (col + dx < 0 || col + dx >= W) continue;
          const j = (r + dr) * W + col + dx;
          if (j >= 0 && j < cells.length && !depth[j] && LEAFY.has(cells[j].fg)) { depth[j] = d + 1; next.push(j); }
        }
      }
      edge = next;
    }
    for (let i = 0; i < cells.length; i++) if (LEAFY.has(cells[i].fg) && !depth[i]) depth[i] = 4;
    // The shade itself: a little for each step in, and a little for each leaf overhead (the light comes from the
    // sky), one pixel a block. It's drawn up to size smoothed, so it fades across the canopy rather than stepping
    // block by block, and only where there are leaves.
    const shadeMap = document.createElement('canvas');
    shadeMap.width = W; shadeMap.height = ROWS;
    const sm = shadeMap.getContext('2d'), sImg = sm.createImageData(W, ROWS);
    let anyLeaf = false;
    for (let col = 0; col < W; col++) {
      let above = 0;
      for (let r = 0; r < ROWS; r++) {
        const i = r * W + col;
        if (!LEAFY.has(cells[i].fg)) { if (!canopy(cells[i])) above = 0; continue; }
        anyLeaf = true;
        const a = Math.min(0.26, 0.07 * (depth[i] - 1) + 0.025 * above);
        sImg.data[i * 4 + 3] = Math.round(a * 255);
        above++;
      }
    }
    sm.putImageData(sImg, 0, 0);

    for (let i = 0; i < cells.length; i++) {
      const c = cells[i], col = i % W, r = (i / W) | 0, x = col * T, y = r * T, wx = col + world.x0;
      if (c.bg) {
        draw(bg, c.bg, x, y);
        bg.fillStyle = 'rgba(0, 0, 0, 0.45)';
        bg.fillRect(x, y, T, T);
      }
      if (c.fluid === 'water' && !c.bg && !c.nether) { bg.fillStyle = '#1b3570'; bg.fillRect(x, y + (c.surf ? 2 : 0), T, T - (c.surf ? 2 : 0)); }
      if (!c.fg) { if (c.fluid) anim.push({ i, x, y, wx, r, c }); continue; }
      if (FRAME_MS[c.fg] || c.fluid) { anim.push({ i, x, y, wx, r, c }); continue; }
      // leaves the way the game's fast graphics draws them: the gaps filled with a darker green, so a canopy reads solid
      if (LEAFY.has(c.fg) && TINT[c.fg]) { const [lr, lgr, lb] = TINT[c.fg]; bg.fillStyle = `rgb(${lr * 0.42 | 0}, ${lgr * 0.42 | 0}, ${lb * 0.42 | 0})`; bg.fillRect(x, y, T, T); }
      if (c.fg === 'fence' || c.fg === 'nfence') {
        const name = c.fg === 'fence' ? 'oak_planks' : 'nether_bricks', same = (dx) => at(wx + dx, r)?.fg === c.fg;
        fence(bg, name, x, y, same(-1), same(1));
      } else if (c.fg === 'rail') rail(bg, x, y);
      else if (c.fg === 'farmland') { draw(bg, 'dirt', x, y, { sy: 1 }); bg.fillStyle = 'rgba(40, 22, 8, 0.35)'; bg.fillRect(x, y + 1, T, 2); }
      else if (c.rot) {
        bg.save(); bg.translate(x + T / 2, y + T / 2); bg.rotate((c.rot * Math.PI) / 2); draw(bg, c.fg, -T / 2, -T / 2); bg.restore();
      } else draw(bg, c.fg, x, y);
    }
    if (anyLeaf) {
      // smoothed up to size, then cut to the leaves' own blocks so none of it falls on the sky or the trunk
      const shade = document.createElement('canvas');
      shade.width = base.width; shade.height = base.height;
      const sg = shade.getContext('2d');
      sg.imageSmoothingEnabled = true; sg.imageSmoothingQuality = 'high';
      sg.drawImage(shadeMap, 0, 0, shade.width, shade.height);
      sg.globalCompositeOperation = 'destination-in';
      sg.fillStyle = '#000';
      for (let i = 0; i < cells.length; i++) if (LEAFY.has(cells[i].fg)) sg.fillRect((i % W) * T, ((i / W) | 0) * T, T, T);
      bg.drawImage(shade, 0, 0);
    }

    // the light: one pixel a block, darkest where nothing reaches, smoothed when it's drawn up to size
    const L = light(world), img = lg.createImageData(W, ROWS);
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (c.air === 'sky' && !c.fg && !c.fluid) continue;
      const floor = c.air === 'haze' ? 0.7 : c.nether ? 0.46 : 0.4;
      const lit = floor + (1 - floor) * Math.pow(L[i] / 15, 1.4);
      img.data[i * 4 + 3] = Math.round((1 - lit) * 255);
    }
    lg.putImageData(img, 0, 0);

    // coloured glow round lava, the portal, fire and lamps, added on top (the overworld's sky gets a little too)
    glow.width = canvas.width; glow.height = canvas.height;
    gg.clearRect(0, 0, glow.width, glow.height);
    gg.globalCompositeOperation = 'lighter';
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i], hue = c.air === 'haze' && c.hz < 1 && !c.fg ? [150, 70, 255, 0.07] : HUE[c.fluid === 'lavafall' ? 'lavafall' : c.fluid === 'lava' ? 'lava' : c.fg];
      if (!hue || (c.fluid === 'lava' && !c.surf && hash(i, 0, 76) < 0.6)) continue;
      const [cr, cg, cb, a] = hue, cx = (i % W) * T + 8, cy = ((i / W) | 0) * T + 8, rad = T * 3;
      const grad = gg.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${a})`);
      grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      gg.fillStyle = grad;
      gg.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    gg.globalCompositeOperation = 'source-over';

    // where the particles come from
    const cellsWhere = (test) => { const out = []; for (let i = 0; i < cells.length; i++) if (test(cells[i], i)) out.push([(i % W) * T, ((i / W) | 0) * T]); return out; };
    const portal = cellsWhere((c) => c.fg === 'nether_portal');
    const seamCells = [];
    for (let r = E; r < ROWS - 4; r++) { const sx = world.seam(r) - world.x0; if (sx >= 0 && sx < W) seamCells.push([sx * T, r * T]); } // not up in the call to action's sky
    // chimney smoke, unless the chimney's under the call to action (it would drift up behind its words)
    const under = sh.clear && -24 >= sh.clear.xa && -24 <= sh.clear.xb && E <= sh.clear.rb + 2;
    const chimney = at(-24, E) && !under ? [[(-24 - world.x0) * T + 8, E * T]] : [];
    emit = {
      portal: portal.concat(seamCells),
      chimney,
      lava: cellsWhere((c) => c.fluid === 'lava' && c.surf),
      drips: cellsWhere((c) => c.fg === 'pointed_dripstone_down_tip'),
      spores: cellsWhere((c, i) => c.air === 'haze' && c.hz > 0.9 && world.zone((i % W) + world.x0) === 'crimson'),
      warped: cellsWhere((c, i) => c.air === 'haze' && c.hz > 0.9 && world.zone((i % W) + world.x0) === 'warped'),
      ash: cellsWhere((c, i) => c.air === 'haze' && world.zone((i % W) + world.x0) === 'soul'),
      flames: cellsWhere((c) => c.fg === 'spawner' || c.fg === 'soul_fire_0'),
    };
    parts = [];
    // the ghast drifts over the lava sea, above the bridge, if that much of the Nether is on screen
    emit.ghast = world.x1 >= 18 && textures.ghast ? { x: (14.5 - world.x0) * T, y: Math.round(world.ghastRow * T) } : null;
    render(performance.now());
  }

  const COLORS = {
    portal: ['#c48bff', '#8a3dff', '#e2c4ff', '#6a1fd6'], lava: ['#ffb43a', '#ff7a1a', '#ffd76a'], spores: ['#c12a2a', '#e04040', '#8e1b1b'],
    warped: ['#2ad4c4', '#6ff2e2', '#1a9e94'], ash: ['#8a8a8a', '#bdbdbd', '#666'], flame: ['#ffcf4a', '#ff8a1a', '#fff1a0'], soul: ['#7fe8ff', '#3cc7e6'],
    smoke: ['#bdbdbd', '#a0a0a0', '#d6d6d6'], drip: ['#4a7bd6'],
  };
  const spawn = (list, n, make) => { for (let k = 0; k < n; k++) { if (!list?.length) return; const [x, y] = list[Math.floor(Math.random() * list.length)]; parts.push(make(x, y)); } };
  const chance = (p, dt) => Math.random() < p * dt;
  function step(dt) {
    if (!emit) return;
    if (chance(18, dt)) spawn(emit.portal, 1, (x, y) => ({ x: x + Math.random() * T, y: y + Math.random() * T, vx: (Math.random() - 0.5) * 6, vy: -2 - Math.random() * 6, life: 0, max: 1 + Math.random() * 1.5, c: COLORS.portal[Math.floor(Math.random() * 4)], s: 1 }));
    if (chance(3, dt)) spawn(emit.chimney, 1, (x, y) => ({ x: x + (Math.random() - 0.5) * 4, y, vx: 1.5 + Math.random() * 2, vy: -5 - Math.random() * 3, life: 0, max: 2.5, c: COLORS.smoke[Math.floor(Math.random() * 3)], s: 2, grow: 1 }));
    if (chance(1.5, dt)) spawn(emit.lava, 1, (x, y) => ({ x: x + Math.random() * T, y: y + 3, vx: (Math.random() - 0.5) * 12, vy: -18 - Math.random() * 14, g: 50, life: 0, max: 1.2, c: COLORS.lava[Math.floor(Math.random() * 3)], s: 1 }));
    if (chance(0.5, dt)) spawn(emit.drips, 1, (x, y) => ({ x: x + 8, y: y + 15, vx: 0, vy: 0, g: 70, life: 0, max: 1.4, c: COLORS.drip[0], s: 1, hold: 0.6 }));
    if (chance(3, dt)) spawn(emit.spores, 1, (x, y) => ({ x: x + Math.random() * T, y: y + Math.random() * T, vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 2, life: 0, max: 3, c: COLORS.spores[Math.floor(Math.random() * 3)], s: 1 }));
    if (chance(3, dt)) spawn(emit.warped, 1, (x, y) => ({ x: x + Math.random() * T, y: y + Math.random() * T, vx: (Math.random() - 0.5) * 3, vy: -1 - Math.random() * 2, life: 0, max: 3, c: COLORS.warped[Math.floor(Math.random() * 3)], s: 1 }));
    if (chance(3, dt)) spawn(emit.ash, 1, (x, y) => ({ x: x + Math.random() * T, y: y + Math.random() * T, vx: 3 + Math.random() * 3, vy: 0.5 + Math.random() * 1.5, life: 0, max: 3, c: COLORS.ash[Math.floor(Math.random() * 3)], s: 1 }));
    if (chance(4, dt)) spawn(emit.flames, 1, (x, y) => ({ x: x + 3 + Math.random() * 10, y: y + 6 + Math.random() * 8, vx: 0, vy: -4 - Math.random() * 3, life: 0, max: 0.7, c: (world.at(x / T + world.x0, y / T)?.fg === 'soul_fire_0' ? COLORS.soul : COLORS.flame)[Math.floor(Math.random() * 2)], s: 1 }));
    for (const p of parts) {
      p.life += dt;
      if (p.hold && p.life < p.hold) continue;
      p.vy += (p.g || 0) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.hold && p.y > 0) { const c = world.at(Math.floor(p.x / T) + world.x0, Math.floor(p.y / T)); if (c && (opaque(c.fg) || c.fluid)) p.life = p.max; }
    }
    parts = parts.filter((p) => p.life < p.max && p.y > -4 && p.y < canvas.height);
    if (parts.length > 260) parts.splice(0, parts.length - 260);
  }

  function ghast(t) {
    const gh = emit?.ghast, img = textures.ghast;
    if (!gh || !img) return;
    const s = img.width / 64; // the texture may be drawn at twice the game's size
    const x = Math.round(gh.x + Math.sin(t * 0.21) * 14), y = Math.round(gh.y + Math.sin(t * 0.9) * 4);
    g.drawImage(img, 16 * s, 16 * s, 16 * s, 16 * s, x, y, 32, 32); // its face, two blocks across
    // tentacles hanging under it, swaying a little
    for (const [k, tx, len] of [[0, 3, 10], [1, 10, 14], [2, 18, 8], [3, 25, 12]]) {
      for (let j = 0; j < len; j += 2) {
        const sway = Math.round(Math.sin(t * 2.1 + k * 1.7) * (j / len) * 3);
        g.drawImage(img, 2 * s, (2 + (j / 2) % 7) * s, 2 * s, s, x + tx + sway, y + 32 + j, 4, 2);
      }
    }
  }

  function render(now) {
    if (!world || !textures) return;
    const t = now / 1000, still = calm();
    g.globalCompositeOperation = 'source-over';
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(base, 0, 0);
    for (const a of anim) {
      const { c, x, y, wx, r } = a;
      if (c.fg && c.fluid) draw(g, c.fg, x, y); // a plant under the water
      if (c.fluid === 'water') draw(g, 'water_still', x, y, { frame: still ? 0 : Math.floor(now / FRAME_MS.water_still), sy: c.surf ? 2 : 0 });
      if (c.lily) { const lily = textures.tex.get('lily_pad'); if (lily) g.drawImage(lily, 0, 3, T, 10, x + 1, y + 1, T - 2, 2); } // seen edge on, flat on the water
      else if (c.fluid === 'lava') draw(g, 'lava_still', x, y, { frame: still ? 0 : Math.floor(now / FRAME_MS.lava_still), sy: c.surf ? 2 : 0 });
      else if (c.fluid === 'lavafall') draw(g, 'lava_flow', x, y, { frame: still ? 0 : Math.floor(now / FRAME_MS.lava_flow), quad: (wx & 1) | ((r & 1) << 1) });
      else if (FRAME_MS[c.fg]) draw(g, c.fg, x, y, { frame: still ? 0 : Math.floor(now / FRAME_MS[c.fg]) });
    }
    if (!still) ghast(t);
    else ghast(0);
    // the light over all of it, only where something's drawn (the overworld's sky stays the page)
    g.globalCompositeOperation = 'source-atop';
    g.imageSmoothingEnabled = true;
    g.drawImage(lightCanvas, 0, 0, lightCanvas.width, lightCanvas.height, 0, 0, canvas.width, canvas.height);
    g.globalCompositeOperation = 'lighter';
    g.drawImage(glow, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.imageSmoothingEnabled = false;
    for (const p of parts) {
      g.globalAlpha = Math.max(0, Math.min(1, 1 - p.life / p.max) * 1.4);
      const s = p.s + (p.grow ? Math.floor(p.life * 1.2) : 0);
      g.fillStyle = p.c;
      g.fillRect(Math.round(p.x), Math.round(p.y), s, s);
    }
    g.globalAlpha = 1;
  }

  function frame(now) {
    raf = shown && !document.hidden && !calm() ? requestAnimationFrame(frame) : 0;
    if (now - lastDraw < 30) return; // about 30 frames a second is plenty for this
    const dt = Math.min(0.1, (now - lastDraw) / 1000);
    lastDraw = now;
    step(dt);
    render(now);
  }
  const wake = () => { if (!raf && shown && !document.hidden && !calm() && textures) { lastDraw = performance.now(); raf = requestAnimationFrame(frame); } };

  let started = false;
  async function start() {
    if (started) return;
    started = true;
    textures = await loadTextures();
    if (textures.missing > BLOCKS.length / 2) { root.classList.add('foot-off'); return; }
    root.classList.add('foot-ready'); // first: the section above takes its in-the-sky shape, which build() measures
    build();
    wake();
  }
  new IntersectionObserver(([e]) => { if (e.isIntersecting) start(); }, { rootMargin: '900px 0px' }).observe(root);
  new IntersectionObserver(([e]) => { shown = e.isIntersecting; wake(); }).observe(root);
  document.addEventListener('visibilitychange', wake);
  reduced.addEventListener?.('change', () => { if (textures) render(performance.now()); wake(); });
  // a new width, or the call to action wrapping differently: lay it out again
  let resizeTimer = 0;
  const relayout = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!textures || textures.missing > BLOCKS.length / 2) return;
      const sh = shape();
      if (`${sh.cols}/${sh.key}` !== lastKey) build();
    }, 150);
  });
  relayout.observe(root);
  if (cta) relayout.observe(cta);
  document.fonts?.ready.then(() => { if (textures && world) build(); });

  // for looking at it from the browser's console
  window.homeFootDebug = { get world() { return world; }, get parts() { return parts; }, render: () => render(performance.now()) };
}

const host = document.querySelector('.home-foot-world');
if (host) mountFoot(host);
