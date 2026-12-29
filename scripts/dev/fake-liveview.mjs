// Liveview for scripts/dev/fake-network.mjs: plays the part of the mod's Liveview (mod/PROTOCOL.md) for each made-up
// server of the test network, with a world of its own to watch. Nothing here is a real server's: every block is placed
// by the code below, the same way each run, like the landing page's example (public/js/home/homeworld.js), and about its size.
//
//   lobby      an island in the sea: a spawn plaza with a fountain, lamps, a row of everything that can be opened (chests side by
//              side, an ender chest, furnaces, …), and a portal to each of the other servers
//   survival   hills with caves under them, a lake, forests, a village with a farm, and a player's base
//   creative   a flat world of builds: a castle, a glass dome, a tower, pixel art, a street of houses
//   skyblock   islands in the void: the starting island, a cobblestone generator, and four players' islands
//
// What it does, as the mod does: says over each server's web chat link (src/live/link.js) that Liveview is on, checks the keys
// typed on the dashboard, and opens the Liveview socket (/api/ingest/liveview, src/live/liveview.js) when someone wants to
// watch. Over that socket it sends each page what the mod would: the texture atlas (the game's own textures, out of the
// client jar for MC_VERSION, downloaded once into node_modules/.cache), the terrain a section at a time around the
// page's camera (lit, greedy-meshed), the players (the simulator's, walking about on the server they're on), animals,
// the time of day, the action feed, inventories, and console commands for those with controls (time, weather, tp,
// say, list, summon, kill, setblock: they change the made-up world). FAKE_NO_COMMANDS=1 refuses those commands, as a server
// with liveview_commands=false does.
//
// The entity models file the mod pulls out of the game's code is written out by hand below (MODELS), for players and
// the five animals these worlds have. The atlas is drawn with sharp, which comes with wrangler (miniflare).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import sharp from 'sharp';

export const MC_VERSION = '26.2';
const CACHE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'node_modules', '.cache', 'mcstats-fake');
const DIM = 'minecraft:overworld';
const CAMERA_CHUNKS = 8;
const NO_COMMANDS = process.env.FAKE_NO_COMMANDS === '1';

/* ---------------- the game's textures ---------------- */

async function clientJar() {
  const file = path.join(CACHE, `client-${MC_VERSION}.jar`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(CACHE, { recursive: true });
    const manifest = await (await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')).json();
    const entry = manifest.versions.find((v) => v.id === MC_VERSION);
    if (!entry) throw new Error(`Minecraft ${MC_VERSION} isn't in Mojang's version list`);
    const meta = await (await fetch(entry.url)).json();
    console.log(`liveview: downloading the Minecraft ${MC_VERSION} client for its textures`);
    const bytes = Buffer.from(await (await fetch(meta.downloads.client.url)).arrayBuffer());
    fs.writeFileSync(file, bytes);
  }
  return fs.readFileSync(file);
}

// The zip's table of contents: name -> { method, size, local }.
function zipIndex(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('the client jar isn’t a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break;
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28), extra = buf.readUInt16LE(at + 30), comment = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    out.set(buf.toString('latin1', at + 46, at + 46 + nameLen), { method, size, local });
    at += 46 + nameLen + extra + comment;
  }
  return out;
}
function zipRead(buf, e) {
  const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
  const data = buf.subarray(start, start + e.size);
  return e.method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
}

/* ---------------- blocks ---------------- */

const GRASS = 0x91bd59, OAK = 0x77ab2f, BIRCH = 0x80a755, SPRUCE = 0x619961, WATER = 0x3f76e4, WHITE = 0xffffff;
// kind: cube (a full block), cross (two crossed panes: flowers, grass), crop (four panes in a #: wheat), torch, fluid
const BLOCKS = [{ name: 'air', kind: 'air', opaque: false, light: 0 }];
const ID = { air: 0 };
function block(name, faces, o = {}) {
  const f = !faces ? {} : typeof faces === 'string' ? { up: faces, down: faces, side: faces } : faces;
  ID[name] = BLOCKS.length;
  BLOCKS.push({ name, kind: 'cube', opaque: true, light: 0, item: name, ...o, faces: { up: f.up ?? f.side, down: f.down ?? f.side ?? f.up, north: f.north ?? f.side, south: f.south ?? f.side, east: f.east ?? f.side, west: f.west ?? f.side } });
}
const plant = (name, tex, o = {}) => block(name, tex, { kind: 'cross', opaque: false, solid: false, ...o });
block('grass_block', { up: 'grass_block_top', down: 'dirt', side: 'grass_block_side' }, { tintUp: GRASS, overlay: 'grass_block_side_overlay' });
for (const n of ['dirt', 'stone', 'cobblestone', 'mossy_cobblestone', 'stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks',
  'oak_planks', 'birch_planks', 'spruce_planks', 'dark_oak_planks', 'sand', 'gravel', 'bricks', 'smooth_stone', 'polished_andesite', 'andesite', 'granite',
  'diorite', 'polished_diorite', 'coal_ore', 'iron_ore', 'gold_block', 'diamond_block', 'emerald_block', 'obsidian', 'bedrock', 'snow', 'bookshelf',
  'terracotta', 'clay', 'mud_bricks', 'deepslate_bricks']) block(n, n);
block('bookshelf', { up: 'oak_planks', side: 'bookshelf' });
block('glowstone', 'glowstone', { light: 15 });
block('sea_lantern', 'sea_lantern', { light: 15 });
for (const w of ['oak', 'birch', 'spruce']) block(`${w}_log`, { up: `${w}_log_top`, down: `${w}_log_top`, side: `${w}_log` });
block('oak_leaves', 'oak_leaves', { opaque: false, cullSame: true, tintAll: OAK, dim: 1 });
block('birch_leaves', 'birch_leaves', { opaque: false, cullSame: true, tintAll: BIRCH, dim: 1 });
block('spruce_leaves', 'spruce_leaves', { opaque: false, cullSame: true, tintAll: SPRUCE, dim: 1 });
block('glass', 'glass', { opaque: false, cullSame: true });
block('ice', 'ice', { opaque: false, cullSame: true, dim: 1 });
block('sandstone', { up: 'sandstone_top', down: 'sandstone_bottom', side: 'sandstone' });
block('quartz_block', { up: 'quartz_block_top', down: 'quartz_block_bottom', side: 'quartz_block_side' });
block('quartz_pillar', { up: 'quartz_pillar_top', down: 'quartz_pillar_top', side: 'quartz_pillar' });
block('crafting_table', { up: 'crafting_table_top', down: 'oak_planks', side: 'crafting_table_side', north: 'crafting_table_front' });
block('furnace', { up: 'furnace_top', down: 'furnace_top', side: 'furnace_side', north: 'furnace_front' });
block('hay_block', { up: 'hay_block_top', down: 'hay_block_top', side: 'hay_block_side' });
block('pumpkin', { up: 'pumpkin_top', down: 'pumpkin_top', side: 'pumpkin_side' });
block('melon', { up: 'melon_top', down: 'melon_top', side: 'melon_side' });
block('farmland', { up: 'farmland_moist', down: 'dirt', side: 'dirt' });
block('dirt_path', { up: 'dirt_path_top', down: 'dirt', side: 'dirt_path_side' });
const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
for (const c of COLORS) for (const k of ['wool', 'concrete', 'terracotta']) block(`${c}_${k}`, `${c}_${k}`);
block('water', 'water_still', { kind: 'fluid', opaque: false, solid: false, cullSame: true, tintAll: WATER, dim: 1, item: 'water_bucket' });
block('lava', 'lava_still', { kind: 'fluid', opaque: false, solid: false, cullSame: true, light: 15, item: 'lava_bucket' });
block('nether_portal', 'nether_portal', { opaque: false, solid: false, cullSame: true, light: 11 });
plant('short_grass', 'short_grass', { tintAll: GRASS });
plant('fern', 'fern', { tintAll: GRASS });
for (const f of ['poppy', 'dandelion', 'oxeye_daisy', 'cornflower', 'allium', 'azure_bluet', 'blue_orchid', 'oak_sapling']) plant(f, f);
plant('sugar_cane', 'sugar_cane', { tintAll: GRASS });
plant('wheat', 'wheat_stage7', { kind: 'crop' });
// blocks with something in them (CONTAINERS below says how many slots); a chest has no faces, the page draws its model
for (const n of ['blast_furnace', 'smoker']) block(n, { up: `${n}_top`, down: `${n}_top`, side: `${n}_side`, south: `${n}_front` });
block('barrel', { up: 'barrel_top', down: 'barrel_bottom', side: 'barrel_side' });
block('dispenser', { up: 'furnace_top', down: 'furnace_top', side: 'furnace_side', south: 'dispenser_front' });
block('crafter', { up: 'crafter_top', down: 'crafter_bottom', side: 'crafter_north' });
block('jukebox', { up: 'jukebox_top', side: 'jukebox_side' });
block('hopper', 'hopper_outside');
block('brewing_stand', 'brewing_stand_base');
block('white_shulker_box', 'white_shulker_box');
for (const n of ['chest', 'ender_chest']) { block(n, null, { kind: 'chest', opaque: false, solid: false }); }
const CONTAINERS = { furnace: 3, blast_furnace: 3, smoker: 3, barrel: 27, dispenser: 9, crafter: 9, jukebox: 1, hopper: 5, brewing_stand: 5, white_shulker_box: 27, chest: 27 };
block('torch', 'torch', { kind: 'torch', opaque: false, solid: false, light: 14 });

const SOLID = BLOCKS.map((b) => b.kind === 'cube' && b.solid !== false);
const TEXTURES = new Set();
for (const b of BLOCKS) {
  if (b.faces) for (const t of Object.values(b.faces)) if (t) TEXTURES.add(`block/${t}`);
  if (b.overlay) TEXTURES.add(`block/${b.overlay}`);
}
// what players carry (the inventory panel looks up item/<id>, then block/<id>)
const ITEMS = ['diamond_pickaxe', 'iron_pickaxe', 'iron_sword', 'diamond_sword', 'bow', 'arrow', 'bread', 'cooked_beef', 'apple', 'golden_apple',
  'wheat', 'wheat_seeds', 'torch', 'oak_sapling', 'water_bucket', 'lava_bucket', 'bucket', 'ender_pearl', 'iron_ingot', 'diamond', 'emerald', 'coal',
  'shears', 'fishing_rod', 'compass', 'clock', 'map', 'stick', 'string', 'bone', 'cooked_chicken', 'melon_slice', 'pumpkin_pie', 'firework_rocket',
  'iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots', 'diamond_helmet', 'diamond_chestplate', 'diamond_leggings', 'diamond_boots', 'shield'];
for (const i of ITEMS) TEXTURES.add(`item/${i}`);
const MOBS = {
  'minecraft:cow': { tex: 'entity/cow/cow_temperate', w: 0.9, h: 1.4, health: 10 },
  'minecraft:pig': { tex: 'entity/pig/pig_temperate', w: 0.9, h: 0.9, health: 10 },
  'minecraft:sheep': { tex: 'entity/sheep/sheep', w: 0.9, h: 1.3, health: 8 },
  'minecraft:chicken': { tex: 'entity/chicken/chicken_temperate', w: 0.4, h: 0.7, health: 4 },
  'minecraft:zombie': { tex: 'entity/zombie/zombie', w: 0.6, h: 1.95, health: 20 },
};
for (const m of Object.values(MOBS)) TEXTURES.add(m.tex);
TEXTURES.add('entity/sheep/sheep_wool');
for (const t of ['normal', 'normal_left', 'normal_right', 'ender']) TEXTURES.add(`entity/chest/${t}`);
// what the mod sends of the game's screens; the page gets the rest (furnaces and so on) from /api/mc
const SCREENS = ['inventory', 'generic_54', 'shulker_box', 'dispenser', 'hopper'];

// The entity models file (mod/PROTOCOL.md: the mod reads these out of the game's code, which a script can't), written
// out by hand for what these worlds have: the game's own part names, pivots, boxes and texture corners (its
// PlayerModel, CowModel, PigModel, SheepModel and SheepFurModel, ChickenModel, ZombieModel), in its units, pixels
// with y down. Without it the page draws animals as boxes wrapped in their whole texture.
const P = (x = 0, y = 0, z = 0, xr = 0, yr = 0, zr = 0) => [x, y, z, xr, yr, zr, 1, 1, 1];
const C = (ox, oy, oz, dx, dy, dz, u, v, grow = 0, mirror = false) => [ox, oy, oz, dx, dy, dz, u, v, grow, grow, grow, mirror ? 1 : 0, 1, 1, 63];
const part = (pose, cubes = [], children = {}) => ({ pose, cubes, children });
const HALF_TURN = Math.PI / 2;
function humanoid(slim, layered) {
  const arm = slim ? 3 : 4, armY = slim ? 2.5 : 2;
  const over = (cube) => (layered ? cube : null);
  const kids = (name, cube) => (layered ? { [name]: part(P(), [cube]) } : {});
  return part(P(), [], {
    head: part(P(), [C(-4, -8, -4, 8, 8, 8, 0, 0)], { hat: part(P(), [C(-4, -8, -4, 8, 8, 8, 32, 0, 0.5)]) }),
    body: part(P(), [C(-4, 0, -2, 8, 12, 4, 16, 16)], kids('jacket', over(C(-4, 0, -2, 8, 12, 4, 16, 32, 0.25)))),
    right_arm: part(P(-5, armY, 0), [C(slim ? -2 : -3, -2, -2, arm, 12, 4, 40, 16)], kids('right_sleeve', C(slim ? -2 : -3, -2, -2, arm, 12, 4, 40, 32, 0.25))),
    left_arm: part(P(5, armY, 0), [C(-1, -2, -2, arm, 12, 4, 32, 48)], kids('left_sleeve', C(-1, -2, -2, arm, 12, 4, 48, 48, 0.25))),
    right_leg: part(P(-1.9, 12, 0), [C(-2, 0, -2, 4, 12, 4, 0, 16)], kids('right_pants', C(-2, 0, -2, 4, 12, 4, 0, 32, 0.25))),
    left_leg: part(P(1.9, 12, 0), [C(-2, 0, -2, 4, 12, 4, 16, 48)], kids('left_pants', C(-2, 0, -2, 4, 12, 4, 0, 48, 0.25))),
  });
}
function quadruped(head, body, leg, legY, [hx, hz, fz]) {
  return part(P(), [], {
    head, body,
    right_hind_leg: part(P(-hx, legY, hz), [leg]), left_hind_leg: part(P(hx, legY, hz), [leg]),
    right_front_leg: part(P(-hx, legY, fz), [leg]), left_front_leg: part(P(hx, legY, fz), [leg]),
  });
}
// ChestModel: a single one and the two halves of a double one
const chest = (x, w, lockX, lockW) => ({ tw: 64, th: 64, root: part(P(), [], {
  bottom: part(P(), [C(x, 0, 1, w, 10, 14, 0, 19)]),
  lid: part(P(0, 9, 1), [C(x, 0, 0, w, 5, 14, 0, 0)]),
  lock: part(P(0, 9, 1), [C(lockX, -2, 14, lockW, 4, 1, 0, 0)]),
}) });
const MODELS = {
  layers: {
    'minecraft:chest#main': chest(1, 14, 7, 2),
    'minecraft:double_chest_left#main': chest(0, 15, 0, 1),
    'minecraft:double_chest_right#main': chest(1, 15, 15, 1),
    'minecraft:player#main': { tw: 64, th: 64, root: humanoid(false, true) },
    'minecraft:player_slim#main': { tw: 64, th: 64, root: humanoid(true, true) },
    'minecraft:zombie#main': { tw: 64, th: 64, root: humanoid(false, false) },
    'minecraft:cow#main': { tw: 64, th: 64, root: quadruped(
      part(P(0, 4, -8), [C(-4, -4, -6, 8, 8, 6, 0, 0), C(-5, -5, -4, 1, 3, 1, 22, 0), C(4, -5, -4, 1, 3, 1, 22, 0)]),
      part(P(0, 5, 2, HALF_TURN), [C(-6, -10, -7, 12, 18, 10, 18, 4), C(-2, 2, -8, 4, 6, 1, 52, 0)]),
      C(-2, 0, -2, 4, 12, 4, 0, 16), 12, [4, 7, -5]) },
    'minecraft:pig#main': { tw: 64, th: 64, root: quadruped(
      part(P(0, 12, -6), [C(-4, -4, -8, 8, 8, 8, 0, 0), C(-2, 0, -9, 4, 3, 1, 16, 16)]),
      part(P(0, 11, 2, HALF_TURN), [C(-5, -10, -7, 10, 16, 8, 28, 8)]),
      C(-2, 0, -2, 4, 6, 4, 0, 16), 18, [3, 7, -5]) },
    'minecraft:sheep#main': { tw: 64, th: 32, root: quadruped(
      part(P(0, 6, -8), [C(-3, -4, -6, 6, 6, 8, 0, 0)]),
      part(P(0, 5, 2, HALF_TURN), [C(-4, -10, -7, 8, 16, 6, 28, 8)]),
      C(-2, 0, -2, 4, 12, 4, 0, 16), 12, [3, 7, -5]) },
    'minecraft:sheep#wool': { tw: 64, th: 32, root: quadruped(
      part(P(0, 6, -8), [C(-3, -4, -4, 6, 6, 6, 0, 0, 0.6)]),
      part(P(0, 5, 2, HALF_TURN), [C(-4, -10, -7, 8, 16, 6, 28, 8, 1.75)]),
      C(-2, 0, -2, 4, 6, 4, 0, 16, 0.5), 12, [3, 7, -5]) },
    'minecraft:chicken#main': { tw: 64, th: 32, root: part(P(), [], {
      head: part(P(0, 15, -4), [C(-2, -6, -2, 4, 6, 3, 0, 0)], {
        beak: part(P(), [C(-2, -4, -4, 4, 2, 2, 14, 0)]),
        red_thing: part(P(), [C(-1, -2, -3, 2, 2, 2, 14, 4)]),
      }),
      body: part(P(0, 16, 0, HALF_TURN), [C(-3, -4, -3, 6, 8, 6, 0, 9)]),
      right_leg: part(P(-2, 19, 1), [C(-1, 0, -3, 3, 5, 3, 26, 0)]),
      left_leg: part(P(1, 19, 1), [C(-1, 0, -3, 3, 5, 3, 26, 0)]),
      right_wing: part(P(-4, 13, 0), [C(0, 0, -3, 1, 4, 6, 24, 13)]),
      left_wing: part(P(4, 13, 0), [C(-1, 0, -3, 1, 4, 6, 24, 13)]),
    }) },
  },
  entities: {
    'minecraft:cow': { main: 'minecraft:cow#main' },
    'minecraft:pig': { main: 'minecraft:pig#main' },
    'minecraft:sheep': { main: 'minecraft:sheep#main', overlays: ['minecraft:sheep#wool'] },
    'minecraft:chicken': { main: 'minecraft:chicken#main' },
    'minecraft:zombie': { main: 'minecraft:zombie#main' },
  },
  player: { wide: 'minecraft:player#main', slim: 'minecraft:player_slim#main' },
};
TEXTURES.add('entity/player/wide/steve');
TEXTURES.add('entity/player/slim/alex');

// The atlas and its meta, as the mod builds them (mod/PROTOCOL.md, Atlas), the players' skins, and how to find a texture.
export async function buildAssets() {
  const jar = await clientJar();
  const index = zipIndex(jar);
  const file = (name) => { const e = index.get(`assets/minecraft/${name}`); return e ? zipRead(jar, e) : null; };
  const images = [];
  for (const key of TEXTURES) {
    const bytes = file(`textures/${key}.png`);
    if (!bytes) continue;
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let anim = null;
    const mcmeta = file(`textures/${key}.png.mcmeta`);
    if (mcmeta && info.height > info.width) {
      const a = JSON.parse(mcmeta.toString('utf8')).animation || {};
      const frametime = Math.max(1, a.frametime || 1), count = Math.floor(info.height / info.width);
      const order = [];
      for (const f of a.frames || [...Array(count).keys()]) {
        const index = typeof f === 'number' ? f : f.index;
        const times = Math.max(1, Math.round((typeof f === 'object' && f.time ? f.time : frametime) / frametime));
        for (let k = 0; k < times; k++) order.push(index);
      }
      anim = { frametime, frames: order, frameCount: count, frameHeight: info.width };
    }
    let translucent = false;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0 && data[i] < 255) { translucent = true; break; }
    images.push({ key: `minecraft:${key}`, data, w: info.width, h: info.height, rectH: anim ? info.width : info.height, anim, translucent });
  }
  // packed in rows on a 16-pixel grid, tallest first, in the smallest square that holds them
  images.sort((a, b) => b.h - a.h || b.w - a.w);
  let size = 256;
  const place = () => {
    let x = 0, y = 0, row = 0;
    for (const im of images) {
      const w = Math.ceil(im.w / 16) * 16, h = Math.ceil(im.h / 16) * 16;
      if (x + w > size) { x = 0; y += row; row = 0; }
      if (y + h > size) return false;
      im.u = x; im.v = y; x += w; row = Math.max(row, h);
    }
    return true;
  };
  while (!place()) size *= 2;
  const pixels = Buffer.alloc(size * size * 4);
  const meta = { size, textures: {}, animations: [], translucent: [], entities: {}, playerSkins: { wide: 'minecraft:entity/player/wide/steve', slim: 'minecraft:entity/player/slim/alex' } };
  for (const im of images) {
    for (let row = 0; row < im.h; row++) im.data.copy(pixels, ((im.v + row) * size + im.u) * 4, row * im.w * 4, (row + 1) * im.w * 4);
    meta.textures[im.key] = { u: im.u, v: im.v, w: im.w, h: im.rectH };
    if (im.anim) meta.animations.push({ texture: im.key, ...im.anim });
    if (im.translucent) meta.translucent.push(im.key);
  }
  for (const [type, m] of Object.entries(MOBS)) if (meta.textures[`minecraft:${m.tex}`]) meta.entities[type] = `minecraft:${m.tex}`;
  const png = await sharp(pixels, { raw: { width: size, height: size, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
  const assets = new Map();
  const add = (bytes, ext, type) => { const name = `${createHash('sha256').update(bytes).digest('hex')}.${ext}`; assets.set(name, { bytes, type }); return name; };
  meta.models = `/api/liveview/assets/${add(Buffer.from(JSON.stringify(MODELS)), 'json', 'application/json')}`;
  meta.files = Object.fromEntries(SCREENS.map((n) => [n, `/api/liveview/assets/${add(file(`textures/gui/container/${n}.png`), 'png', 'image/png')}`]));
  const metaBytes = Buffer.from(JSON.stringify(meta));
  const atlas = { png: add(png, 'png', 'image/png'), meta: add(metaBytes, 'json', 'application/json'), size };
  // the game's nine default skins, wide and slim, to dress the players in
  const skins = [];
  for (const [name] of index) {
    const m = /^assets\/minecraft\/textures\/entity\/player\/(wide|slim)\/([a-z]+)\.png$/.exec(name);
    if (m) skins.push({ model: m[1], path: `/api/liveview/assets/${add(file(name.slice('assets/minecraft/'.length)), 'png', 'image/png')}` });
  }
  const tile = 16 / size;
  const uv = (tex) => { const r = meta.textures[`minecraft:block/${tex}`]; return r ? [r.u / size, r.v / size] : [0, 0]; };
  const faceUV = BLOCKS.map((b) => (b.faces ? Object.fromEntries(Object.entries(b.faces).map(([k, t]) => [k, uv(t)])) : null));
  const overlayUV = BLOCKS.map((b) => (b.overlay ? uv(b.overlay) : null));
  return { assets, atlas, skins, tile, faceUV, overlayUV, size, meta };
}

/* ---------------- worlds ---------------- */

const W = 256, H = 128, HALF = 128;
function mulberry(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hash2(x, z, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 982451653);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, z, seed) {
  const x0 = Math.floor(x), z0 = Math.floor(z), fx = x - x0, fz = z - z0;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(x0, z0, seed), b = hash2(x0 + 1, z0, seed), c = hash2(x0, z0 + 1, seed), d = hash2(x0 + 1, z0 + 1, seed);
  return (a + (b - a) * sx) * (1 - sz) + (c + (d - c) * sx) * sz;
}
const fbm = (x, z, seed, oct = 4) => { let s = 0, amp = 1, f = 1, n = 0; for (let i = 0; i < oct; i++) { s += noise(x * f, z * f, seed + i * 31) * amp; n += amp; amp /= 2; f *= 2; } return s / n; };

class World {
  constructor(name, seed) {
    this.name = name;
    this.rand = mulberry(seed);
    this.seed = seed;
    this.blocks = new Uint8Array(W * W * H);
    this.sky = new Uint8Array(W * W * H);
    this.blk = new Uint8Array(W * W * H);
    this.spawn = { x: 0.5, y: 70, z: 0.5 };
    this.mobs = [];
    this.chests = new Map(); // "x,y,z" -> { variant, type, facing }, as the mod's section frames have them
  }
  // facing: 0 north, 1 south, 2 west, 3 east; type: 0 single, 1 the left half of a double one, 2 the right
  chest(x, y, z, facing = 1, type = 0, ender = false) {
    this.set(x, y, z, ender ? 'ender_chest' : 'chest');
    this.chests.set(`${x},${y},${z}`, { variant: ender ? 2 : 0, type, facing });
  }
  // The block at a place as Liveview shows a container (mod/PROTOCOL.md, open_container), with a few things in it.
  container(x, y, z) {
    const block = BLOCKS[this.get(x, y, z)].name, c = this.chests.get(`${x},${y},${z}`), size = CONTAINERS[block];
    const at = { type: 'container', dimension: DIM, x, y, z };
    if (!size) return { ...at, block: 'minecraft:air', kind: 'other', title: [], rows: 0, slots: [], missing: true };
    const n = c?.type ? 54 : size, r = mulberry(x * 31 + z * 7 + y);
    const kind = block.endsWith('shulker_box') ? 'shulker' : block === 'dispenser' || block === 'crafter' ? 'dispenser' : block === 'hopper' ? 'hopper' : n % 9 ? 'other' : 'generic';
    const title = c?.type ? 'Large Chest' : block.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    return { ...at, block: `minecraft:${block}`, kind, title: [[title, -1, 0]], rows: kind === 'generic' ? n / 9 : 0, missing: false,
      slots: Array.from({ length: n }, (_, slot) => (r() < 0.5 && n > 9 ? { slot, item: 'minecraft:air', count: 0 } : { slot, item: `minecraft:${ITEMS[Math.floor(r() * ITEMS.length)]}`, count: 1 + Math.floor(r() * 9) })) };
  }
  idx(x, y, z) { return (y * W + (z + HALF)) * W + (x + HALF); }
  inside(x, y, z) { return x >= -HALF && x < HALF && z >= -HALF && z < HALF && y >= 0 && y < H; }
  get(x, y, z) { return this.inside(x, y, z) ? this.blocks[this.idx(x, y, z)] : 0; }
  set(x, y, z, b) { if (this.inside(x, y, z)) this.blocks[this.idx(x, y, z)] = typeof b === 'string' ? ID[b] : b; }
  fill(x0, y0, z0, x1, y1, z1, b) { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.set(x, y, z, b); }
  // the highest block something can stand on, or -1
  ground(x, z) {
    for (let y = H - 1; y >= 0; y--) { const b = this.get(x, y, z); if (BLOCKS[b].name.endsWith('leaves')) return -1; if (SOLID[b]) return y; } // nobody walks on treetops
    return -1;
  }
  // Sky light down each column, then both kinds of light spread the way the game spreads them (one less per block).
  light() {
    const { blocks, sky, blk } = this;
    sky.fill(0); blk.fill(0);
    const queue = new Int32Array(W * W * H);
    for (let z = 0; z < W; z++) for (let x = 0; x < W; x++) {
      let level = 15;
      for (let y = H - 1; y >= 0; y--) {
        const i = (y * W + z) * W + x, b = BLOCKS[blocks[i]];
        if (b.opaque) level = 0; else if (b.dim) level = Math.max(0, level - b.dim);
        sky[i] = level;
      }
    }
    const spread = (arr, seed) => {
      let head = 0, tail = 0;
      for (const i of seed) queue[tail++] = i;
      while (head < tail) {
        const i = queue[head++], level = arr[i];
        if (level <= 1) continue;
        const x = i % W, z = Math.floor(i / W) % W, y = Math.floor(i / (W * W));
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) {
          const nx = x + dx, ny = y + dy, nz = z + dz;
          if (nx < 0 || nx >= W || nz < 0 || nz >= W || ny < 0 || ny >= H) continue;
          const n = (ny * W + nz) * W + nx, b = BLOCKS[blocks[n]];
          if (b.opaque) continue;
          const next = level - 1 - (b.dim || 0);
          if (arr[n] < next) { arr[n] = next; if (tail < queue.length) queue[tail++] = n; }
        }
      }
    };
    const skySeed = [];
    for (let i = 0; i < sky.length; i++) {
      if (sky[i] < 2) continue;
      const x = i % W, z = Math.floor(i / W) % W, y = Math.floor(i / (W * W));
      // only where it has a darker, see-through neighbour to light
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nx >= W || nz < 0 || nz >= W) continue;
        const n = (y * W + nz) * W + nx;
        if (sky[n] < sky[i] - 1 && !BLOCKS[blocks[n]].opaque) { skySeed.push(i); break; }
      }
    }
    spread(sky, skySeed);
    const blkSeed = [];
    for (let i = 0; i < blocks.length; i++) { const l = BLOCKS[blocks[i]].light; if (l) { blk[i] = l; blkSeed.push(i); } }
    spread(blk, blkSeed);
  }
  // which sections have anything in them: "cx,sy,cz" keys
  sections() {
    const out = new Set();
    for (let y = 0; y < H; y++) for (let z = -HALF; z < HALF; z++) for (let x = -HALF; x < HALF; x++) {
      if (this.blocks[this.idx(x, y, z)]) out.add(`${x >> 4},${y >> 4},${z >> 4}`);
    }
    return out;
  }
  // spots someone could stand, to walk between
  walkable() {
    const spots = [];
    for (let z = -HALF + 2; z < HALF - 2; z += 2) for (let x = -HALF + 2; x < HALF - 2; x += 2) {
      const y = this.ground(x, z);
      if (y < 1 || y > H - 4) continue;
      if (this.get(x, y + 1, z) && !BLOCKS[this.get(x, y + 1, z)].kind.match(/cross|crop/)) continue;
      if (this.get(x, y + 2, z)) continue;
      spots.push({ x, y: y + 1, z });
    }
    return spots;
  }
}

/* ---- builders ---- */
function tree(w, x, y, z, kind = 'oak') {
  const r = w.rand, log = `${kind}_log`, leaves = `${kind}_leaves`;
  if (kind === 'spruce') {
    const h = 7 + Math.floor(r() * 4);
    for (let dy = 2; dy <= h; dy++) {
      const rad = dy === h ? 0 : Math.max(1, Math.round((h - dy) / 2.5)) - (dy % 2 ? 0 : 1);
      for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) if (Math.abs(dx) + Math.abs(dz) <= rad + 1 && !w.get(x + dx, y + dy, z + dz)) w.set(x + dx, y + dy, z + dz, leaves);
    }
    w.set(x, y + h + 1, z, leaves);
    w.fill(x, y, z, x, y + h - 1, z, log);
    return;
  }
  const h = 4 + Math.floor(r() * (kind === 'birch' ? 3 : 2));
  for (let dy = h - 3; dy <= h; dy++) {
    const rad = dy >= h - 1 ? 1 : 2;
    for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) {
      if (Math.abs(dx) === rad && Math.abs(dz) === rad && (dy === h || r() < 0.5)) continue;
      if (!w.get(x + dx, y + dy, z + dz)) w.set(x + dx, y + dy, z + dz, leaves);
    }
  }
  w.fill(x, y, z, x, y + h - 1, z, log);
}
// a small house: walls of `wall` with `frame` corners, glass windows, a door gap on the north, a stepped roof
function house(w, x0, z0, sx, sz, y, { wall = 'oak_planks', frame = 'oak_log', roof = 'spruce_planks', floor = 'oak_planks', base = 'cobblestone' } = {}) {
  const x1 = x0 + sx - 1, z1 = z0 + sz - 1;
  w.fill(x0, y - 1, z0, x1, y - 1, z1, base);
  w.fill(x0 + 1, y - 1, z0 + 1, x1 - 1, y - 1, z1 - 1, floor);
  for (let dy = 0; dy < 4; dy++) {
    for (let x = x0; x <= x1; x++) { w.set(x, y + dy, z0, wall); w.set(x, y + dy, z1, wall); }
    for (let z = z0; z <= z1; z++) { w.set(x0, y + dy, z, wall); w.set(x1, y + dy, z, wall); }
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) w.set(x, y + dy, z, frame);
  }
  for (let x = x0 + 2; x < x1 - 1; x += 2) { w.set(x, y + 1, z1, 'glass'); w.set(x, y + 1, z0, 'glass'); }
  for (let z = z0 + 2; z < z1 - 1; z += 2) { w.set(x0, y + 1, z, 'glass'); w.set(x1, y + 1, z, 'glass'); }
  const door = Math.floor((x0 + x1) / 2);
  w.set(door, y, z0, 'air'); w.set(door, y + 1, z0, 'air');
  w.set(door - 1, y + 2, z0 - 1, 'torch');
  for (let k = 0; k <= Math.ceil(sz / 2); k++) w.fill(x0 - 1, y + 4 + k, z0 - 1 + k, x1 + 1, y + 4 + k, z1 + 1 - k, roof);
  w.set(x0 + 1, y, z1 - 1, 'crafting_table'); w.set(x0 + 2, y, z1 - 1, 'furnace'); w.set(x1 - 1, y, z1 - 1, 'bookshelf');
}
const scatter = (w, x0, z0, x1, z1, chance, put) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) if (w.rand() < chance) put(x, z); };
const onGrass = (w, x, z, b) => { const y = w.ground(x, z); if (y > 0 && w.get(x, y, z) === ID.grass_block && !w.get(x, y + 1, z)) w.set(x, y + 1, z, b); };
const FLOWERS = ['poppy', 'dandelion', 'oxeye_daisy', 'cornflower', 'allium', 'azure_bluet'];

function lobby() {
  const w = new World('lobby', 11);
  const SEA = 62;
  for (let z = -HALF; z < HALF; z++) for (let x = -HALF; x < HALF; x++) {
    const d = Math.hypot(x, z) + (fbm(x / 24, z / 24, 3) - 0.5) * 18;
    const top = d < 64 ? 64 + Math.round((fbm(x / 30, z / 30, 5) - 0.5) * 3) : d < 72 ? 62 : Math.round(54 - (d - 72) / 10);
    w.set(x, 0, z, 'bedrock');
    for (let y = 1; y <= top; y++) w.set(x, y, z, y < top - 3 ? 'stone' : top <= 62 ? 'sand' : y === top ? 'grass_block' : 'dirt');
    for (let y = top + 1; y <= SEA; y++) w.set(x, y, z, 'water');
  }
  // the plaza
  for (let z = -16; z <= 16; z++) for (let x = -16; x <= 16; x++) {
    w.fill(x, 65, z, x, 70, z, 'air');
    w.set(x, 64, z, (Math.abs(x) + Math.abs(z)) % 6 < 3 ? 'polished_andesite' : 'smooth_stone');
    if (Math.max(Math.abs(x), Math.abs(z)) === 16) w.set(x, 64, z, 'stone_bricks');
  }
  // the fountain
  w.fill(-4, 64, -4, 4, 65, 4, 'stone_bricks'); w.fill(-3, 64, -3, 3, 65, 3, 'water'); w.fill(-3, 63, -3, 3, 63, 3, 'stone_bricks');
  w.fill(0, 64, 0, 0, 67, 0, 'quartz_pillar'); w.set(0, 68, 0, 'sea_lantern');
  // a row of everything that can be opened, on the plaza's south side: chests on their own and in twos, close together
  const row = 11;
  for (const x of [-12, -10, -8]) { w.chest(x, 65, row, 1, 2); w.chest(x + 1, 65, row, 1, 1); }
  w.chest(-6, 65, row); w.chest(-5, 65, row);
  w.chest(-3, 65, row, 1, 0, true);
  ['furnace', 'blast_furnace', 'smoker', 'brewing_stand', 'crafter', 'dispenser', 'hopper', 'barrel', 'white_shulker_box', 'jukebox'].forEach((b, i) => w.set(-1 + i, 65, row, b));
  // paths to four portals, each with its server's colour above it
  const portals = [[0, -40, 'lime', 'z'], [40, 0, 'yellow', 'x'], [0, 40, 'light_blue', 'z'], [-40, 0, 'red', 'x']];
  for (const [px, pz, color, axis] of portals) {
    const steps = Math.max(Math.abs(px), Math.abs(pz));
    for (let s = 16; s <= steps; s++) {
      const cx = Math.sign(px) * s, cz = Math.sign(pz) * s;
      for (let k = -2; k <= 2; k++) {
        const x = axis === 'z' ? cx + k : cx, z = axis === 'z' ? cz : cz + k;
        w.fill(x, 65, z, x, 70, z, 'air');
        w.set(x, 64, z, Math.abs(k) === 2 ? 'stone_bricks' : 'gravel');
      }
    }
    for (let a = -3; a <= 3; a++) for (let y = 64; y <= 70; y++) {
      const x = axis === 'z' ? px + a : px, z = axis === 'z' ? pz : pz + a;
      const edge = Math.abs(a) === 3 || y === 64 || y === 70;
      w.set(x, y, z, edge ? 'obsidian' : 'nether_portal');
    }
    for (let a = -3; a <= 3; a++) { const x = axis === 'z' ? px + a : px, z = axis === 'z' ? pz : pz + a; w.set(x, 71, z, `${color}_concrete`); }
  }
  // lamps round the plaza
  for (const [x, z] of [[-12, -12], [12, -12], [-12, 12], [12, 12], [-12, 0], [12, 0], [0, -12], [0, 12]]) { w.fill(x, 65, z, x, 67, z, 'stone_bricks'); w.set(x, 68, z, 'glowstone'); }
  // benches of flowers, trees and grass on the rest of the island
  for (let i = 0; i < 70; i++) {
    const a = w.rand() * Math.PI * 2, d = 22 + w.rand() * 36, x = Math.round(Math.cos(a) * d), z = Math.round(Math.sin(a) * d);
    if (Math.abs(x) <= 3 || Math.abs(z) <= 3) continue;
    const y = w.ground(x, z);
    if (w.get(x, y, z) === ID.grass_block) tree(w, x, y + 1, z, w.rand() < 0.4 ? 'birch' : 'oak');
  }
  scatter(w, -70, -70, 70, 70, 0.08, (x, z) => onGrass(w, x, z, w.rand() < 0.75 ? 'short_grass' : FLOWERS[Math.floor(w.rand() * FLOWERS.length)]));
  w.spawn = { x: 0.5, y: 65, z: -6.5 };
  w.mobs = [['minecraft:chicken', 4, 28]];
  return w;
}

function survival() {
  const w = new World('survival', 22);
  const SEA = 62;
  const height = (x, z) => {
    let h = 63 + (fbm(x / 70, z / 70, 1) - 0.45) * 30 + Math.max(0, fbm(x / 40, z / 40, 9) - 0.55) * 70;
    const lake = Math.hypot(x - 50, z + 40) / 26; // a lake to the north-east
    if (lake < 1) h = Math.min(h, 54 + lake * 10);
    const village = Math.max(Math.abs(x + 45), Math.abs(z - 40)); // flattened for the village
    if (village < 30) h = 66 + (h - 66) * Math.max(0, (village - 22) / 8);
    const base = Math.hypot(x - 45, z - 55); // and for the base
    if (base < 16) h = 68 + (h - 68) * Math.max(0, (base - 10) / 6);
    return Math.round(h);
  };
  for (let z = -HALF; z < HALF; z++) for (let x = -HALF; x < HALF; x++) {
    const top = height(x, z);
    const beach = top <= SEA + 1;
    const rocky = top > 80;
    w.set(x, 0, z, 'bedrock');
    for (let y = 1; y <= top; y++) {
      let b = 'stone';
      if (y > top - 4) b = beach ? (top < SEA - 2 ? 'gravel' : 'sand') : rocky ? 'stone' : y === top ? 'grass_block' : 'dirt';
      // caves, so that there's about as much to draw as in a real world
      if (y > 4 && y < top - 5 && Math.abs(noise(x / 13 + y / 8, z / 13, 71) - 0.5) < 0.09 && Math.abs(noise(x / 13, z / 13 + y / 8, 72) - 0.5) < 0.22) continue;
      if (b === 'stone' && w.rand() < 0.012) b = w.rand() < 0.6 ? 'coal_ore' : 'iron_ore';
      if (b === 'stone' && fbm(x / 12, y / 12 + z / 12, 40) > 0.7) b = 'andesite';
      w.set(x, y, z, b);
    }
    if (rocky && top > 92) w.set(x, top + 1, z, 'snow');
    for (let y = top + 1; y <= SEA; y++) w.set(x, y, z, 'water');
  }
  // forests: oak and birch in the lowlands, spruce up the hills
  for (let i = 0; i < 900; i++) {
    const x = Math.floor(w.rand() * (W - 8)) - HALF + 4, z = Math.floor(w.rand() * (W - 8)) - HALF + 4;
    if (Math.max(Math.abs(x + 45), Math.abs(z - 40)) < 32 || Math.hypot(x - 45, z - 55) < 18) continue;
    const dense = fbm(x / 50, z / 50, 77);
    if (w.rand() > (dense - 0.35) * 2) continue;
    const y = w.ground(x, z);
    if (w.get(x, y, z) !== ID.grass_block) continue;
    tree(w, x, y + 1, z, y > 74 ? 'spruce' : dense > 0.62 ? 'birch' : 'oak');
  }
  scatter(w, -HALF + 1, -HALF + 1, HALF - 2, HALF - 2, 0.1, (x, z) => onGrass(w, x, z, w.rand() < 0.85 ? (w.rand() < 0.85 ? 'short_grass' : 'fern') : FLOWERS[Math.floor(w.rand() * FLOWERS.length)]));
  // sugar cane round the lake
  for (let a = 0; a < Math.PI * 2; a += 0.09) {
    const x = Math.round(50 + Math.cos(a) * 27), z = Math.round(-40 + Math.sin(a) * 27), y = w.ground(x, z);
    if (w.rand() < 0.5 && [ID.grass_block, ID.sand, ID.dirt].includes(w.get(x, y, z))) for (let k = 1; k <= 1 + Math.floor(w.rand() * 3); k++) w.set(x, y + k, z, 'sugar_cane');
  }
  // the village: paths, houses, a farm with water, lamps
  const vy = 67;
  for (let z = 14; z <= 66; z++) for (let x = -71; x <= -19; x++) { w.fill(x, vy, z, x, vy + 12, z, 'air'); w.set(x, vy - 1, z, 'grass_block'); }
  for (let k = -71; k <= -19; k++) { w.set(k, vy - 1, 40, 'dirt_path'); w.set(k, vy - 1, 41, 'dirt_path'); }
  for (let k = 14; k <= 66; k++) { w.set(-45, vy - 1, k, 'dirt_path'); w.set(-46, vy - 1, k, 'dirt_path'); }
  house(w, -66, 22, 9, 7, vy, {});
  house(w, -36, 22, 8, 8, vy, { wall: 'birch_planks', frame: 'birch_log', roof: 'dark_oak_planks' });
  house(w, -66, 50, 7, 7, vy, { wall: 'cobblestone', frame: 'oak_log', roof: 'oak_planks' });
  house(w, -36, 52, 11, 8, vy, { wall: 'spruce_planks', frame: 'spruce_log', roof: 'dark_oak_planks', base: 'stone_bricks' });
  for (let z = 44; z <= 60; z++) for (let x = -58; x <= -50; x++) {
    if (x === -54) { w.set(x, vy - 1, z, 'water'); continue; }
    w.set(x, vy - 1, z, 'farmland'); w.set(x, vy, z, 'wheat');
  }
  w.fill(-59, vy - 1, 43, -49, vy - 1, 43, 'oak_log'); w.fill(-59, vy - 1, 61, -49, vy - 1, 61, 'oak_log');
  for (const [x, z] of [[-48, 36], [-43, 45], [-48, 47], [-43, 34]]) { w.fill(x, vy, z, x, vy + 2, z, 'oak_log'); w.set(x, vy + 3, z, 'glowstone'); }
  w.fill(-33, vy, 37, -31, vy, 39, 'hay_block'); w.set(-32, vy + 1, 38, 'hay_block');
  // a player's base: stone brick and spruce, with a tower
  const by = 69;
  for (let z = 47; z <= 63; z++) for (let x = 37; x <= 53; x++) { w.fill(x, by, z, x, by + 16, z, 'air'); w.set(x, by - 1, z, 'grass_block'); }
  house(w, 39, 50, 11, 9, by, { wall: 'stone_bricks', frame: 'spruce_log', roof: 'dark_oak_planks', floor: 'spruce_planks', base: 'stone_bricks' });
  for (let y = by; y <= by + 11; y++) for (let z = 58; z <= 61; z++) for (let x = 49; x <= 52; x++) {
    if (x === 49 || x === 52 || z === 58 || z === 61) w.set(x, y, z, y % 4 === 2 && (x === 52 || z === 61) ? 'glass' : 'mossy_stone_bricks');
  }
  for (let z = 57; z <= 62; z++) for (let x = 48; x <= 53; x++) if ((x + z) % 2 === 0 || x === 48 || x === 53 || z === 57 || z === 62) w.set(x, by + 12, z, 'stone_bricks');
  w.fill(49, by + 11, 58, 52, by + 11, 61, 'spruce_planks');
  w.set(50, by + 13, 59, 'torch');
  w.fill(41, by - 1, 64, 46, by - 1, 66, 'farmland'); w.fill(41, by, 64, 46, by, 66, 'wheat'); w.fill(41, by - 1, 65, 46, by - 1, 65, 'water');
  w.fill(41, by, 65, 46, by, 65, 'air');
  for (const [x, z] of [[38, 46], [44, 46], [54, 52], [54, 58]]) w.set(x, by, z, 'torch');
  w.spawn = { x: -45.5, y: vy, z: 38.5 };
  w.mobs = [['minecraft:cow', 8, 0], ['minecraft:sheep', 8, 0], ['minecraft:pig', 6, 0], ['minecraft:chicken', 6, -45]];
  return w;
}

// a pixel-art creeper face, 16 by 16 in concrete
const CREEPER = [
  'GGLGGGLGGLGGGLGG', 'GLGGLGGGGGGLGGLG', 'GGGGGGLGGLGGGGGG', 'GBBBBGGGGGGBBBBG', 'LBBBBGGLGGGBBBBL', 'GBBBBGGGGLGBBBBG', 'GBBBBGLGGGGBBBBG',
  'GGGGGBBBBBBGGGLG', 'GLGGGBBBBBBGGGGG', 'GGGBBBBBBBBBBGGG', 'GGLBBBBBBBBBBGLG', 'GGGBBBBBBBBBBGGG', 'GGGBBBBGGBBBBGGG', 'GLGBBBBGGBBBBGGL',
  'GGGGGGGGGGGGLGGG', 'GGLGGGGLGGGGGGGG'];
function creative() {
  const w = new World('creative', 33);
  const G = 4;
  for (let z = -HALF; z < HALF; z++) for (let x = -HALF; x < HALF; x++) {
    w.set(x, 0, z, 'bedrock'); w.fill(x, 1, z, x, G - 1, z, 'dirt'); w.set(x, G, z, 'grass_block');
  }
  // roads
  for (let k = -HALF; k < HALF; k++) for (let d = -3; d <= 3; d++) {
    const road = Math.abs(d) === 3 ? 'light_gray_concrete' : d === 0 && k % 6 < 3 ? 'white_concrete' : 'gray_concrete';
    w.set(k, G, d, road); w.set(d, G, k, road);
  }
  const y = G + 1;
  // the castle, south-west
  const [cx0, cz0, cx1, cz1] = [-90, -90, -50, -50];
  for (let yy = y; yy < y + 10; yy++) for (let z = cz0; z <= cz1; z++) for (let x = cx0; x <= cx1; x++) {
    if (x === cx0 || x === cx1 || z === cz0 || z === cz1) w.set(x, yy, z, w.rand() < 0.15 ? 'mossy_stone_bricks' : w.rand() < 0.1 ? 'cracked_stone_bricks' : 'stone_bricks');
  }
  for (let z = cz0; z <= cz1; z++) for (let x = cx0; x <= cx1; x++) if ((x === cx0 || x === cx1 || z === cz0 || z === cz1) && (x + z) % 2 === 0) w.set(x, y + 10, z, 'stone_bricks');
  for (const [tx, tz] of [[cx0, cz0], [cx1, cz0], [cx0, cz1], [cx1, cz1]]) {
    for (let yy = y; yy < y + 16; yy++) for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) if (Math.abs(dx) === 3 || Math.abs(dz) === 3) w.set(tx + dx, yy, tz + dz, 'stone_bricks');
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) if ((Math.abs(dx) === 3 || Math.abs(dz) === 3) && (dx + dz) % 2 === 0) w.set(tx + dx, y + 16, tz + dz, 'stone_bricks');
    w.fill(tx - 2, y + 15, tz - 2, tx + 2, y + 15, tz + 2, 'spruce_planks');
    w.set(tx, y + 16, tz, 'glowstone');
  }
  w.fill(-72, y, cz1, -68, y + 5, cz1, 'air');
  w.fill(-76, y, -76, -64, y + 18, -64, 'stone_bricks'); w.fill(-75, y, -75, -65, y + 17, -65, 'air');
  for (let yy = y + 3; yy < y + 17; yy += 4) for (const [x, z] of [[-70, -76], [-70, -64], [-76, -70], [-64, -70]]) w.set(x, yy, z, 'glass');
  w.fill(-77, y + 19, -77, -63, y + 19, -63, 'dark_oak_planks'); w.fill(-75, y + 20, -75, -65, y + 20, -65, 'dark_oak_planks'); w.fill(-73, y + 21, -73, -67, y + 21, -67, 'dark_oak_planks');
  w.fill(-71, y + 22, -71, -69, y + 22, -69, 'gold_block');
  // the creeper wall, north-east
  for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) {
    const ch = CREEPER[r][c];
    w.set(40 + c, y + 15 - r, -80, ch === 'B' ? 'black_concrete' : ch === 'L' ? 'lime_concrete' : 'green_concrete');
  }
  w.fill(39, y, -81, 56, y + 16, -81, 'white_concrete');
  // the glass dome with a garden in it, south-east
  const [dx0, dz0, R] = [70, 70, 14];
  for (let yy = 0; yy <= R; yy++) for (let z = -R; z <= R; z++) for (let x = -R; x <= R; x++) {
    const d = Math.hypot(x, yy, z);
    if (d <= R && d > R - 1) w.set(dx0 + x, y + yy, dz0 + z, 'glass');
  }
  for (let z = -R + 1; z < R; z++) for (let x = -R + 1; x < R; x++) if (Math.hypot(x, z) < R - 1) w.set(dx0 + x, G, dz0 + z, (x + z) % 7 === 0 ? 'water' : 'grass_block');
  tree(w, dx0, y, dz0, 'oak'); tree(w, dx0 + 6, y, dz0 - 4, 'birch'); tree(w, dx0 - 5, y, dz0 + 5, 'oak');
  scatter(w, dx0 - R + 2, dz0 - R + 2, dx0 + R - 2, dz0 + R - 2, 0.35, (x, z) => { if (Math.hypot(x - dx0, z - dz0) < R - 2) onGrass(w, x, z, FLOWERS[Math.floor(w.rand() * FLOWERS.length)]); });
  // the tower: quartz and glass, by the crossroads
  const [tx, tz] = [12, -20];
  for (let yy = y; yy < y + 70 && yy < H - 2; yy++) for (let z = tz; z <= tz + 8; z++) for (let x = tx; x <= tx + 8; x++) {
    const edge = x === tx || x === tx + 8 || z === tz || z === tz + 8;
    if (!edge) continue;
    const corner = (x === tx || x === tx + 8) && (z === tz || z === tz + 8);
    w.set(x, yy, z, corner ? 'quartz_pillar' : (yy - y) % 5 === 0 ? 'quartz_block' : 'glass');
  }
  for (let yy = y + 5; yy < y + 70 && yy < H - 2; yy += 5) w.fill(tx + 1, yy, tz + 1, tx + 7, yy, tz + 7, 'quartz_block');
  w.set(tx + 4, Math.min(y + 70, H - 2), tz + 4, 'sea_lantern');
  // a street of houses in terracotta
  const shades = ['orange', 'yellow', 'light_blue', 'pink', 'lime', 'cyan', 'red'];
  shades.forEach((c, i) => {
    const x0 = -95 + i * 12, z0 = 20;
    house(w, x0, z0, 9, 9, y, { wall: `${c}_terracotta`, frame: 'white_concrete', roof: i % 2 ? 'dark_oak_planks' : 'bricks', floor: 'oak_planks', base: 'smooth_stone' });
  });
  // a rainbow of wool
  COLORS.slice(0, 12).forEach((c, i) => {
    for (let a = 0; a <= 180; a += 2) {
      const r = 28 - i, rad = a * Math.PI / 180;
      w.set(Math.round(-40 + Math.cos(rad) * r), y + Math.round(Math.sin(rad) * r), 90, `${c}_wool`);
    }
  });
  // lamps along the roads
  for (let k = -120; k <= 120; k += 16) for (const [x, z] of [[k, 5], [5, k]]) { if (w.get(x, y, z)) continue; w.fill(x, y, z, x, y + 3, z, 'polished_andesite'); w.set(x, y + 4, z, 'sea_lantern'); }
  w.spawn = { x: 0.5, y: y, z: 0.5 };
  w.mobs = [['minecraft:sheep', 5, 70]];
  return w;
}

function island(w, cx, y, cz, r, { top = 'grass_block', under = 'dirt', depth = 1.6 } = {}) {
  for (let z = -r - 2; z <= r + 2; z++) for (let x = -r - 2; x <= r + 2; x++) {
    const d = Math.hypot(x, z) + (noise((cx + x) / 4, (cz + z) / 4, 61) - 0.5) * 2.5;
    if (d > r) continue;
    const down = Math.round((r - d) * depth + 1 + noise((cx + x) / 3, (cz + z) / 3, 62) * 2);
    for (let k = 0; k < down; k++) w.set(cx + x, y - k, cz + z, k === 0 ? top : k < 3 ? under : 'stone');
  }
}
function skyblock() {
  const w = new World('skyblock', 44);
  const y = 64;
  // the starting island: an L of dirt and grass, its tree, bedrock under it
  for (let z = 0; z < 6; z++) for (let x = 0; x < 6; x++) {
    if (x >= 3 && z >= 3) continue;
    for (let k = 0; k < 3; k++) w.set(x - 3, y - k, z - 3, k === 0 ? 'grass_block' : 'dirt');
  }
  w.set(-2, y - 3, -2, 'bedrock');
  tree(w, -3, y + 1, 1, 'oak');
  // the cobblestone generator beside it
  w.fill(-1, y - 1, -7, 3, y - 1, -5, 'cobblestone');
  w.set(-1, y, -6, 'water'); w.set(0, y, -6, 'air'); w.set(1, y, -6, 'cobblestone'); w.set(2, y, -6, 'lava');
  for (const x of [-1, 0, 1, 2]) { w.set(x, y, -7, 'cobblestone'); w.set(x, y, -5, 'cobblestone'); }
  w.set(-2, y, -6, 'cobblestone'); w.set(3, y, -6, 'cobblestone');
  w.fill(-4, y - 1, -6, -2, y - 1, -4, 'cobblestone');
  // four players' islands
  const builds = [
    [40, 28, 9, () => { // a farm with a greenhouse
      w.fill(36, y, 24, 44, y, 32, 'farmland'); w.fill(36, y + 1, 24, 44, y + 1, 32, 'wheat'); w.fill(40, y, 24, 40, y, 32, 'water'); w.fill(40, y + 1, 24, 40, y + 1, 32, 'air');
      for (let yy = y + 1; yy <= y + 5; yy++) for (let z = 22; z <= 34; z++) for (const x of [34, 46]) w.set(x, yy, z, 'glass');
      for (let yy = y + 1; yy <= y + 5; yy++) for (let x = 34; x <= 46; x++) for (const z of [22, 34]) w.set(x, yy, z, 'glass');
      w.fill(34, y + 6, 22, 46, y + 6, 34, 'glass'); w.set(40, y + 1, 22, 'air'); w.set(40, y + 2, 22, 'air');
      w.fill(36, y + 1, 33, 39, y + 1, 33, 'melon'); w.fill(41, y + 1, 33, 44, y + 1, 33, 'pumpkin');
    }],
    [-48, 22, 8, () => { house(w, -52, 18, 8, 7, y + 1, { wall: 'spruce_planks', frame: 'spruce_log', roof: 'dark_oak_planks' }); tree(w, -42, y + 1, 26, 'birch'); }],
    [18, -58, 10, () => { // a cobblestone tower and a spruce
      for (let yy = y + 1; yy <= y + 14; yy++) for (let z = -62; z <= -58; z++) for (let x = 14; x <= 18; x++) if (x === 14 || x === 18 || z === -62 || z === -58) w.set(x, yy, z, yy % 5 === 0 ? 'glass' : 'cobblestone');
      w.fill(14, y + 15, -62, 18, y + 15, -58, 'stone_bricks'); w.set(16, y + 16, -60, 'glowstone');
      tree(w, 24, y + 1, -54, 'spruce');
    }],
    [-40, -48, 7, () => { w.fill(-43, y + 1, -51, -37, y + 1, -45, 'oak_planks'); w.fill(-43, y + 1, -51, -43, y + 3, -45, 'oak_log'); house(w, -43, -51, 7, 7, y + 2, { wall: 'oak_planks', roof: 'spruce_planks', base: 'oak_planks' }); }],
  ];
  for (const [x, z, r, build] of builds) {
    island(w, x, y, z, r);
    build();
  }
  // bridges of cobblestone towards two of them, as players do
  for (let k = 3; k <= 33; k++) w.set(k, y, Math.round(k * 0.75), 'cobblestone');
  for (let k = 4; k <= 40; k++) w.set(-k, y, Math.round(k * 0.45), 'oak_planks');
  scatter(w, -60, -70, 60, 50, 0.08, (x, z) => onGrass(w, x, z, w.rand() < 0.7 ? 'short_grass' : FLOWERS[Math.floor(w.rand() * FLOWERS.length)]));
  for (const [x, z] of [[0, 0], [40, 28], [-48, 22]]) { const g = w.ground(x + 2, z + 2); if (g > 0) w.set(x + 2, g + 1, z + 2, 'torch'); }
  w.spawn = { x: -1.5, y: y + 1, z: -1.5 };
  w.mobs = [['minecraft:cow', 2, 40], ['minecraft:chicken', 3, -48]];
  return w;
}

export function makeWorlds() {
  const worlds = { lobby: lobby(), survival: survival(), creative: creative(), skyblock: skyblock() };
  for (const w of Object.values(worlds)) w.light();
  return worlds;
}

/* ---------------- meshes ---------------- */

// Each face: its normal, then the four corners of a w × h rectangle on it (counter-clockwise seen from outside,
// corner 0 at the texture's top left) as functions of the face's plane and the rectangle's extent.
// a: the axis the face looks along; the rectangle runs over the other two (i along `ia`, j along `ja`).
const FACES = [
  { name: 'up', d: [0, 1, 0], ia: 0, ja: 2 },
  { name: 'down', d: [0, -1, 0], ia: 0, ja: 2 },
  { name: 'north', d: [0, 0, -1], ia: 0, ja: 1 },
  { name: 'south', d: [0, 0, 1], ia: 0, ja: 1 },
  { name: 'west', d: [-1, 0, 0], ia: 2, ja: 1 },
  { name: 'east', d: [1, 0, 0], ia: 2, ja: 1 },
];
// corners of a face covering [i0,i1] × [j0,j1] on the plane at `p` (local to the section): [x, y, z, uSteps, vSteps]
function corners(face, p, i0, i1, j0, j1) {
  const wi = i1 - i0, hj = j1 - j0;
  switch (face) {
    case 'up': return [[i0, p, j0, 0, 0], [i0, p, j1, 0, hj], [i1, p, j1, wi, hj], [i1, p, j0, wi, 0]];
    case 'down': return [[i0, p, j1, 0, 0], [i0, p, j0, 0, hj], [i1, p, j0, wi, hj], [i1, p, j1, wi, 0]];
    case 'north': return [[i1, j1, p, 0, 0], [i1, j0, p, 0, hj], [i0, j0, p, wi, hj], [i0, j1, p, wi, 0]];
    case 'south': return [[i0, j1, p, 0, 0], [i0, j0, p, 0, hj], [i1, j0, p, wi, hj], [i1, j1, p, wi, 0]];
    case 'west': return [[p, j1, i0, 0, 0], [p, j0, i0, 0, hj], [p, j0, i1, wi, hj], [p, j1, i1, wi, 0]];
    case 'east': return [[p, j1, i1, 0, 0], [p, j0, i1, 0, hj], [p, j0, i0, wi, hj], [p, j1, i0, wi, 0]];
  }
}

export function makeMesher(world, A) {
  const { tile, faceUV, overlayUV } = A;
  const cache = new Map();
  const tintRGB = (c) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
  function mesh(cx, sy, cz) {
    const key = `${cx},${sy},${cz}`;
    if (cache.has(key)) return cache.get(key);
    const verts = [];
    const emitters = [], chests = [];
    const quad = (cs, u0, v0, us, vs, tint, sky, blk) => {
      const [r, g, b] = tintRGB(tint);
      for (const [x, y, z, a, c] of cs) verts.push(x, y, z, u0 + a * us, v0 + c * vs, r, g, b, sky, blk);
    };
    const X = cx * 16, Y = sy * 16, Z = cz * 16;
    const at = (x, y, z) => world.get(X + x, Y + y, Z + z);
    const lightAt = (x, y, z) => {
      const wx = X + x, wy = Y + y, wz = Z + z;
      if (wy >= H) return [15, 0];
      if (!world.inside(wx, wy, wz)) return [15, 0];
      const i = world.idx(wx, wy, wz);
      return [world.sky[i], world.blk[i]];
    };
    // the face of block b (at x,y,z) towards its neighbour n: drawn?
    const shows = (b, n) => {
      const nb = BLOCKS[n];
      if (nb.opaque) return false;
      if (BLOCKS[b].cullSame && n === b) return false;
      if (BLOCKS[b].kind === 'fluid' && nb.kind === 'fluid') return false;
      return true;
    };
    // the full-block faces, merged into rectangles where texture, tint and light agree
    for (const f of FACES) {
      const [dx, dy, dz] = f.d;
      const axis = dx ? 0 : dy ? 1 : 2;
      for (let layer = 0; layer < 16; layer++) {
        for (const pass of ['base', 'overlay']) {
          const mask = new Array(256).fill(0);
          let any = false;
          for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
            const c = [0, 0, 0];
            c[axis] = layer; c[f.ia] = i; c[f.ja] = j;
            const id = at(c[0], c[1], c[2]);
            const b = BLOCKS[id];
            if (b.kind !== 'cube' && b.kind !== 'fluid') continue;
            if (pass === 'overlay' && (!b.overlay || f.name === 'up' || f.name === 'down')) continue;
            const n = at(c[0] + dx, c[1] + dy, c[2] + dz);
            if (!shows(id, n)) continue;
            // a fluid's surface sits a little low where nothing of it is above
            const low = b.kind === 'fluid' && BLOCKS[at(c[0], c[1] + 1, c[2])].kind !== 'fluid' ? 1 : 0;
            if (low && f.name !== 'up' && f.name !== 'down' && n && BLOCKS[n].kind === 'fluid') continue;
            const [sky, blk] = lightAt(c[0] + dx, c[1] + dy, c[2] + dz);
            const tint = pass === 'overlay' ? GRASS : (f.name === 'up' && b.tintUp) || b.tintAll || WHITE;
            // A face drawn in two layers (grass's side and its overlay) is never merged, as the mod does: both layers then
            // have the same corners, so they can't fight over which is in front and flicker.
            const alone = b.overlay && f.name !== 'up' && f.name !== 'down' ? `|${i},${j}` : '';
            mask[j * 16 + i] = { k: `${id}|${pass}|${tint}|${sky}|${blk}|${low}${alone}`, id, pass, tint, sky, blk, low };
            any = true;
          }
          if (!any) continue;
          for (let j = 0; j < 16; j++) for (let i = 0; i < 16;) {
            const m = mask[j * 16 + i];
            if (!m) { i++; continue; }
            let w = 1;
            while (i + w < 16 && mask[j * 16 + i + w] && mask[j * 16 + i + w].k === m.k) w++;
            let h = 1;
            grow: while (j + h < 16) {
              for (let k = 0; k < w; k++) { const o = mask[(j + h) * 16 + i + k]; if (!o || o.k !== m.k) break grow; }
              h++;
            }
            for (let hh = 0; hh < h; hh++) for (let k = 0; k < w; k++) mask[(j + hh) * 16 + i + k] = 0;
            const positive = dx + dy + dz > 0;
            let p = layer + (positive ? 1 : 0);
            if (m.low && f.name === 'up') p = layer + 0.875;
            let j1 = j + h;
            if (m.low && f.ja === 1) j1 = j + h - 0.125;
            const cs = corners(f.name, p, i, i + w, j, j1);
            const [u0, v0] = m.pass === 'overlay' ? overlayUV[m.id] : faceUV[m.id][f.name];
            quad(cs, u0, v0, tile, tile, m.tint, m.sky, m.blk);
            i += w;
          }
        }
      }
    }
    // plants, crops and torches, one at a time
    for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const id = at(x, y, z), b = BLOCKS[id];
      if (b.kind === 'chest') {
        const c = world.chests.get(`${X + x},${Y + y},${Z + z}`), [cs, cb] = lightAt(x, y, z);
        if (c) chests.push(x, y, z, 1 + c.variant * 12 + c.type * 4 + c.facing, (cs << 4) | cb);
        continue;
      }
      if (b.kind === 'air' || b.kind === 'cube' || b.kind === 'fluid') continue;
      const [sky, blk] = lightAt(x, y, z);
      const [u0, v0] = faceUV[id].north;
      const tint = b.tintAll || WHITE;
      const pane = (ax, az, bx, bz, h = 1) => {
        const front = [[ax, y + h, az, 0, 0], [ax, y, az, 0, 1], [bx, y, bz, 1, 1], [bx, y + h, bz, 1, 0]];
        const back = [[bx, y + h, bz, 0, 0], [bx, y, bz, 0, 1], [ax, y, az, 1, 1], [ax, y + h, az, 1, 0]];
        quad(front, u0, v0, tile, tile, tint, sky, blk);
        quad(back, u0, v0, tile, tile, tint, sky, blk);
      };
      if (b.kind === 'cross') {
        const lo = 0.1464, hi = 0.8536;
        pane(x + lo, z + lo, x + hi, z + hi);
        pane(x + lo, z + hi, x + hi, z + lo);
      } else if (b.kind === 'crop') {
        for (const o of [0.25, 0.75]) { pane(x + o, z, x + o, z + 1); pane(x, z + o, x + 1, z + o); }
      } else if (b.kind === 'torch') {
        // the game's torch: a stick 2 pixels square and 10 high; its sides are the texture's middle columns from row 6
        // down, its top the 2 by 2 pixels at (7, 6). A corner's steps are in blocks, so one tile per block is right.
        const a = 7 / 16, c = 9 / 16, top = 10 / 16, px = tile / 16;
        for (const f of FACES) {
          if (f.name === 'down') continue;
          const cs = f.name === 'up'
            ? corners('up', y + top, x + a, x + c, z + a, z + c)
            : corners(f.name, { north: z + a, south: z + c, west: x + a, east: x + c }[f.name], ...(f.ia === 0 ? [x + a, x + c] : [z + a, z + c]), y, y + top);
          quad(cs, u0 + 7 * px, v0 + 6 * px, tile, tile, tint, sky, blk);
        }
        emitters.push(x, y, z, 1);
      }
    }
    for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) if (at(x, y, z) === ID.lava && !at(x, y + 1, z)) emitters.push(x, y, z, 6);
    // the payload: vertex count, the vertices (10 little-endian floats each), the emitters, the chests
    const count = verts.length / 10;
    const body = Buffer.alloc(4 + verts.length * 4 + 4 + emitters.length + 4 + chests.length);
    body.writeUInt32BE(count, 0);
    new Float32Array(body.buffer, body.byteOffset + 4, verts.length).set(verts);
    let o = 4 + verts.length * 4;
    body.writeUInt32BE(emitters.length / 4, o); o += 4;
    for (const e of emitters) body[o++] = e;
    body.writeUInt32BE(chests.length / 5, o); o += 4;
    for (const c of chests) body[o++] = c;
    const dim = Buffer.from(DIM);
    const head = Buffer.alloc(16 + dim.length);
    head[0] = 1; head[1] = 1 | 2 | 4; // zlib, lit, little-endian vertices
    head.writeInt32BE(cx, 2); head.writeInt32BE(cz, 6); head.writeInt32BE(sy, 10); head.writeUInt16BE(dim.length, 14); dim.copy(head, 16);
    const frame = Buffer.concat([head, zlib.deflateSync(body, { level: 6 })]);
    cache.set(key, frame);
    return frame;
  }
  return { mesh, forget: (key) => cache.delete(key) };
}

/* ---------------- the mod's side of Liveview ---------------- */

const KEY_ID = (key) => createHash('sha256').update(key).digest('hex').slice(0, 16);
const json = (o) => Buffer.from(JSON.stringify(o));
const frame = (kind, payload) => { const h = Buffer.alloc(5); h[0] = kind; h.writeUInt32BE(payload.length, 1); return Buffer.concat([h, payload]); };
const BUDGET = 700_000; // bytes per page per 50 ms batch
const MAX_SECTIONS = 24; // sections per page per batch

// Time of day as the game counts it (24000 ticks, 20 a second), and how dark the sky is (Level.getSkyDarken, 0 to 11).
function skyDarken(time, rain) {
  const t = ((time % 24000) + 24000) % 24000;
  let f = ((t / 24000) - 0.25 + 1) % 1; // the celestial angle, roughly
  f = f + ((1 - (Math.cos(f * Math.PI) + 1) / 2) - f) / 3;
  let light = 1 - (Math.cos(f * Math.PI * 2) * 2 + 0.5);
  light = Math.min(1, Math.max(0, light));
  light = 1 - light;
  light *= 1 - rain * 5 / 16;
  return Math.round((1 - light) * 11);
}

// One made-up server's Liveview: its world, the players on it (from the simulator), animals, and the pages watching.
class Server {
  constructor(lv, backend, world) {
    this.lv = lv; this.backend = backend; this.world = world;
    this.mesher = makeMesher(world, lv.A);
    this.sections = world.sections();
    this.spots = world.walkable();
    this.time = 1000 + Math.floor(Math.random() * 4000);
    this.rain = 0;
    this.ws = null; this.closeTimer = null;
    this.viewers = new Map(); // v -> { email, armed, cam, sent: Set, pending: [], queue: [], inv }
    this.actors = new Map(); // uuid -> { p, x, y, z, yaw, pitch, target, wait, skin }
    this.mobs = new Map(); // id -> { type, x, y, z, yaw, target, wait }
    this.nextMob = 1;
    this.actionId = 1;
    for (const [type, count, x0] of world.mobs) for (let i = 0; i < count; i++) this.spawnMob(type, x0);
  }
  near(x, z, r) { const c = this.spots.filter((s) => Math.abs(s.x - x) <= r && Math.abs(s.z - z) <= r); return c.length ? c[Math.floor(Math.random() * c.length)] : null; }
  spawnMob(type, x0 = 0, at = null) {
    const s = at || this.near(x0 + (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, 40) || this.spots[Math.floor(Math.random() * this.spots.length)];
    if (!s) return null;
    const id = this.nextMob++;
    this.mobs.set(id, { id, type, x: s.x + 0.5, y: s.y, z: s.z + 0.5, yaw: Math.random() * 360, target: null, wait: Math.random() * 10 });
    return id;
  }
  // the players the simulator has on this server now
  syncPlayers(onHere) {
    let changed = false;
    for (const p of onHere) {
      if (this.actors.has(p.uuid)) continue;
      const s = this.near(this.world.spawn.x, this.world.spawn.z, 12) || { x: this.world.spawn.x, y: this.world.spawn.y, z: this.world.spawn.z };
      const skin = this.lv.A.skins[PLAYER_INDEX(p) % this.lv.A.skins.length];
      this.actors.set(p.uuid, { p, x: s.x + 0.5, y: s.y, z: s.z + 0.5, yaw: Math.random() * 360, pitch: 0, target: null, wait: 2, skin, health: 20, food: 20, slot: 0 });
      changed = true;
    }
    for (const uuid of [...this.actors.keys()]) if (!onHere.some((p) => p.uuid === uuid)) { this.actors.delete(uuid); changed = true; this.toAll({ type: 'player_remove', uuids: [uuid] }); }
    if (changed) this.toAll(this.playersMessage());
  }
  sample(a) {
    const held = HELD[this.backend][PLAYER_INDEX(a.p) % HELD[this.backend].length];
    return {
      uuid: a.p.uuid, name: a.p.name, dimension: DIM, x: a.x, y: a.y, z: a.z, yaw: a.yaw, pitch: a.pitch,
      health: a.health, maxHealth: 20, hunger: a.food, saturation: 5, gameMode: this.backend === 'creative' ? 'creative' : this.backend === 'lobby' ? 'adventure' : 'survival',
      selectedSlot: a.slot, heldItem: `minecraft:${held}`, armor: this.backend === 'survival' ? ['minecraft:iron_boots', 'minecraft:iron_leggings', 'minecraft:iron_chestplate', 'minecraft:air'] : ['minecraft:air', 'minecraft:air', 'minecraft:air', 'minecraft:air'],
      skin: a.skin.path, skinModel: a.skin.model,
    };
  }
  playersMessage() { return { type: 'players', players: [...this.actors.values()].map((a) => this.sample(a)) }; }
  entitiesMessage() {
    return { type: 'entities', entities: [...this.mobs.values()].map((m) => ({ id: m.id, uuid: null, type: m.type, dimension: DIM, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, headYaw: m.yaw, health: MOBS[m.type].health, width: MOBS[m.type].w, height: MOBS[m.type].h, baby: false })) };
  }
  status(v) {
    const day = skyDarken(this.time, this.rain);
    const s = this.world.spawn;
    return { type: 'status', viewers: this.viewers.size, droppedDeltas: 0, atlasReady: true, control: !!v.armed, controlAllowed: true, commandsAllowed: !NO_COMMANDS, mspt: Math.round((6 + Math.random() * 5) * 10) / 10,
      skyDarken: day, time: Math.floor(this.time), rain: this.rain, thunder: 0, spawn: { dimension: DIM, x: Math.floor(s.x), y: Math.floor(s.y), z: Math.floor(s.z) } };
  }
  send(v, msg) { v.pending.push(frame(0, json(msg))); }
  toAll(msg) { for (const v of this.viewers.values()) this.send(v, msg); }
  action(kind, p, message = '', extra = {}) {
    const a = p ? this.actors.get(p.uuid) : null;
    const where = a || this.world.spawn;
    this.toAll({ type: 'action', id: this.actionId++, time: Date.now(), kind, actor: p?.uuid ?? null, dimension: DIM, x: Math.floor(where.x), y: Math.floor(where.y), z: Math.floor(where.z), target: null, message, ...extra });
  }

  // ---- the socket to the relay ----
  open() {
    clearTimeout(this.closeTimer);
    if (this.ws && this.ws.readyState <= 1) return;
    const url = `${this.lv.urlBase.replace(/^http/, 'ws')}/api/ingest/liveview`;
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${this.lv.key}`, 'User-Agent': this.lv.agent, 'X-MCS-Backend': this.backend } });
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    const ping = setInterval(() => { try { ws.send('ping'); } catch { /* closed */ } }, 30_000);
    ws.addEventListener('open', () => console.log(`liveview ${this.backend}: connected`));
    ws.addEventListener('message', (e) => { if (typeof e.data === 'string') this.fromRelay(e.data); });
    ws.addEventListener('close', () => { clearInterval(ping); if (this.ws === ws) this.ws = null; this.viewers.clear(); });
    ws.addEventListener('error', () => {});
  }
  fromRelay(text) {
    if (text === 'pong') return;
    const kind = text[0];
    if (kind === 'o') {
      const m = JSON.parse(text.slice(1));
      if (!this.lv.access[String(m.who).toLowerCase()]) { this.ws.send(`x${JSON.stringify({ v: m.v, code: 'denied' })}`); return; }
      const v = { v: m.v, email: m.who, armed: false, cam: null, sent: new Set(), pending: [], queue: [], inv: null, statusAt: 0 };
      this.viewers.set(m.v, v);
      this.send(v, { type: 'hello', protocol: 1, itemMoves: 2, serverTime: Date.now(), view: { cameraChunkRadius: CAMERA_CHUNKS, playerChunkRadius: 2, entityRadiusBlocks: 64 } });
      this.send(v, this.playersMessage());
      this.send(v, this.entitiesMessage());
      this.send(v, this.status(v));
      this.send(v, { type: 'atlas', url: `/api/liveview/assets/${this.lv.A.atlas.png}`, meta: `/api/liveview/assets/${this.lv.A.atlas.meta}`, size: this.lv.A.atlas.size });
      clearTimeout(this.closeTimer);
    } else if (kind === 'g') {
      this.viewers.delete(Number(text.slice(1)));
      // closes a minute after the last page leaves, as the mod does
      if (!this.viewers.size) this.closeTimer = setTimeout(() => { try { this.ws?.close(1000, 'nobody watching'); } catch { /* gone */ } }, 60_000);
    } else if (kind === 'c') {
      const m = JSON.parse(text.slice(1));
      const v = this.viewers.get(m.v);
      if (v) { v.armed = m.on === true && this.lv.access[v.email.toLowerCase()] === 'control'; this.send(v, this.status(v)); }
    } else if (kind === 'm') {
      const sp = text.indexOf(' ');
      const v = this.viewers.get(Number(text.slice(1, sp)));
      let m;
      try { m = JSON.parse(text.slice(sp + 1)); } catch { return; }
      if (v && m && typeof m.type === 'string') this.fromPage(v, m);
    } else if (kind === 'a') {
      const m = JSON.parse(text.slice(1));
      this.sendAsset(m.id, m.name);
    }
  }
  sendAsset(id, name) {
    const a = this.lv.A.assets.get(name);
    const type = Buffer.from(a?.type || '');
    const piece = (flags, bytes) => {
      const h = Buffer.alloc(8 + type.length);
      h[0] = 2; h.writeUInt32BE(id, 1); h[5] = flags; h.writeUInt16BE(type.length, 6); type.copy(h, 8);
      this.ws.send(Buffer.concat([h, bytes]));
    };
    if (!a) return piece(2, Buffer.alloc(0));
    const STEP = 256 * 1024;
    for (let at = 0; at < a.bytes.length; at += STEP) piece(at + STEP >= a.bytes.length ? 1 : 0, a.bytes.subarray(at, at + STEP));
  }
  fromPage(v, m) {
    if (m.type === 'camera' && typeof m.x === 'number' && typeof m.z === 'number') {
      v.cam = { x: m.x, y: m.y, z: m.z };
      this.window(v);
    } else if (m.type === 'subscribe_inventory') {
      v.inv = m.uuid;
      const a = this.actors.get(m.uuid);
      this.send(v, a ? { type: 'inventory', uuid: m.uuid, slots: inventoryOf(this.backend, a.p) } : { type: 'inventory', uuid: m.uuid, slots: [], unavailable: true });
    } else if (m.type === 'unsubscribe_inventory') {
      v.inv = null;
    } else if (m.type === 'command') {
      if (v.armed && NO_COMMANDS) { this.send(v, { type: 'command_result', id: m.id, ok: false, lines: ['Console commands are off on this server. To allow them, set liveview_commands=true in mcstats-chat.properties.'] }); return; }
      const out = v.armed ? this.command(String(m.command || ''), v) : null;
      this.send(v, out ? { type: 'command_result', id: m.id, ok: out.ok, lines: out.lines } : { type: 'command_result', id: m.id, ok: false, locked: true, lines: [] });
    } else if (m.type === 'open_container') {
      this.send(v, this.world.container(m.x, m.y, m.z));
    } else if (m.type === 'container_move') {
      this.send(v, { type: 'container_result', id: m.id, ok: false, message: 'Nothing can be moved on this test server.', ...(v.armed ? {} : { locked: true }) });
    }
  }
  // the sections in view of this page's camera, nearest first: what it lacks is queued, what it's left behind is removed
  window(v) {
    const ccx = Math.floor(v.cam.x / 16), ccz = Math.floor(v.cam.z / 16), r = CAMERA_CHUNKS;
    const want = [];
    for (const key of this.sections) {
      const [cx, sy, cz] = key.split(',').map(Number);
      const dx = cx - ccx, dz = cz - ccz;
      if (dx * dx + dz * dz > r * r + r) continue;
      want.push([dx * dx + dz * dz + Math.abs(sy * 16 - v.cam.y) / 64, key]);
    }
    want.sort((a, b) => a[0] - b[0]);
    const keys = new Set(want.map(([, k]) => k));
    const remove = [...v.sent].filter((k) => !keys.has(k));
    for (const k of remove) v.sent.delete(k);
    if (remove.length) this.send(v, { type: 'window', dimension: DIM, add: [], remove: remove.map(sec) });
    v.queue = want.map(([, k]) => k).filter((k) => !v.sent.has(k));
  }
  // a block changed: every page that has its section gets it again
  changed(x, y, z) {
    const key = `${x >> 4},${y >> 4},${z >> 4}`;
    for (const k of [key, `${(x + 1) >> 4},${y >> 4},${z >> 4}`, `${(x - 1) >> 4},${y >> 4},${z >> 4}`, `${x >> 4},${y >> 4},${(z + 1) >> 4}`, `${x >> 4},${y >> 4},${(z - 1) >> 4}`, `${x >> 4},${(y + 1) >> 4},${z >> 4}`, `${x >> 4},${(y - 1) >> 4},${z >> 4}`]) this.mesher.forget(k);
    this.sections.add(key);
    for (const v of this.viewers.values()) {
      for (const k of new Set([key, `${(x + 1) >> 4},${y >> 4},${z >> 4}`, `${(x - 1) >> 4},${y >> 4},${z >> 4}`, `${x >> 4},${y >> 4},${(z + 1) >> 4}`, `${x >> 4},${y >> 4},${(z - 1) >> 4}`])) {
        if (v.sent.has(k)) { v.sent.delete(k); if (!v.queue.includes(k)) v.queue.unshift(k); }
      }
      if (v.cam && !v.sent.has(key) && !v.queue.includes(key)) v.queue.unshift(key);
    }
  }
  // the light around a changed block, done again for its neighbourhood (cheaply: the whole world's light is a second's work)
  relight() { clearTimeout(this.relightTimer); this.relightTimer = setTimeout(() => { this.world.light(); for (const k of this.sections) this.mesher.forget(k); for (const v of this.viewers.values()) { for (const k of v.sent) if (!v.queue.includes(k)) v.queue.push(k); v.sent.clear(); } }, 3000); }

  // ---- console commands, for pages with controls on ----
  command(text, v) {
    const [cmd, ...a] = text.replace(/^\//, '').trim().split(/\s+/);
    const say = (ok, ...lines) => ({ ok, lines });
    const find = (name) => [...this.actors.values()].find((x) => x.p.name.toLowerCase() === String(name).toLowerCase());
    switch (cmd) {
      case 'time': {
        const named = { day: 1000, noon: 6000, sunset: 12000, night: 13000, midnight: 18000, sunrise: 23000 };
        const n = a[0] === 'set' ? (named[a[1]] ?? Number(a[1])) : a[0] === 'add' ? this.time + Number(a[1]) : NaN;
        if (a[0] === 'query') return say(true, `The time is ${Math.floor(this.time % 24000)}`);
        if (!Number.isFinite(n)) return say(false, 'Usage: time set <day|noon|night|midnight|ticks> or time add <ticks>');
        this.time = n; for (const x of this.viewers.values()) this.send(x, this.status(x));
        return say(true, `Set the time to ${Math.floor(n % 24000)}`);
      }
      case 'weather': {
        if (!['clear', 'rain', 'thunder'].includes(a[0])) return say(false, 'Usage: weather <clear|rain|thunder>');
        this.rain = a[0] === 'clear' ? 0 : 1;
        for (const x of this.viewers.values()) this.send(x, this.status(x));
        return say(true, a[0] === 'clear' ? 'Set the weather to clear' : a[0] === 'rain' ? 'Set the weather to rain' : 'Set the weather to rain & thunder');
      }
      case 'list': {
        const names = [...this.actors.values()].map((x) => x.p.name);
        return say(true, `There are ${names.length} of a max of 100 players online: ${names.join(', ')}`);
      }
      case 'say': {
        const msg = a.join(' ');
        if (!msg) return say(false, 'Usage: say <message>');
        this.action('system_message', null, `[Server] ${msg}`);
        return say(true, `[Server] ${msg}`);
      }
      case 'tp': case 'teleport': {
        const who = find(a[0]);
        if (!who) return say(false, 'No player was found');
        const to = a.length >= 4 ? a.slice(1, 4).map(Number) : (find(a[1]) ? [find(a[1]).x, find(a[1]).y, find(a[1]).z] : null);
        if (!to || to.some((n) => !Number.isFinite(n))) return say(false, 'Usage: tp <player> <x> <y> <z> or tp <player> <player>');
        [who.x, who.y, who.z] = to; who.target = null; who.wait = 6;
        return say(true, `Teleported ${who.p.name} to ${to.map((n) => n.toFixed(1)).join(', ')}`);
      }
      case 'summon': {
        const type = a[0]?.includes(':') ? a[0] : `minecraft:${a[0]}`;
        if (!MOBS[type]) return say(false, `Can only summon ${Object.keys(MOBS).map((t) => t.slice(10)).join(', ')} here`);
        const at = a.length >= 4 ? { x: Number(a[1]), y: Number(a[2]), z: Number(a[3]) } : v.cam ? { x: v.cam.x, y: this.world.ground(Math.floor(v.cam.x), Math.floor(v.cam.z)) + 1, z: v.cam.z } : null;
        if (!at || !Number.isFinite(at.x)) return say(false, 'Usage: summon <type> <x> <y> <z>');
        const id = this.spawnMob(type, 0, at);
        // a new one goes out as a delta with every field: an `entities` message is the whole set, and would drop the rest
        this.toAll({ type: 'entity_deltas', entities: this.entitiesMessage().entities.filter((e) => e.id === id), removed: [] });
        return say(true, `Summoned new ${type.slice(10).replace(/^./, (c) => c.toUpperCase())}`);
      }
      case 'kill': {
        const n = this.mobs.size;
        const removed = [...this.mobs.keys()];
        this.mobs.clear();
        this.toAll({ type: 'entity_deltas', entities: [], removed });
        return say(true, `Killed ${n} entities`);
      }
      case 'setblock': {
        const [x, y, z] = a.slice(0, 3).map(Number);
        const name = String(a[3] || '').replace(/^minecraft:/, '');
        if (![x, y, z].every(Number.isFinite) || !(name in ID)) return say(false, 'Usage: setblock <x> <y> <z> <block> (a block this test world has, like stone or glowstone)');
        if (!this.world.inside(x, y, z)) return say(false, 'That position is out of this world');
        this.world.set(x, y, z, name); this.changed(x, y, z); this.relight();
        return say(true, `Changed the block at ${x}, ${y}, ${z}`);
      }
      case 'help': return say(true, 'This test server knows: time, weather, list, say, tp, summon, kill, setblock');
      default: return say(false, `Unknown or incomplete command: ${cmd}. This test server knows time, weather, list, say, tp, summon, kill and setblock.`);
    }
  }

  // ---- every 50 ms: walking, and what each page is sent ----
  tick(dt, sendDeltas) {
    this.time += dt * 20;
    const moved = [];
    const step = (a, speed, range) => {
      if (a.wait > 0) { a.wait -= dt; return false; }
      if (!a.target) {
        a.target = this.near(a.x, a.z, range);
        if (!a.target) { a.wait = 3; return false; }
      }
      const dx = a.target.x + 0.5 - a.x, dz = a.target.z + 0.5 - a.z, d = Math.hypot(dx, dz);
      if (d < 0.3) { a.target = null; a.wait = 1 + Math.random() * 6; return true; }
      const s = Math.min(d, speed * dt);
      const nx = a.x + dx / d * s, nz = a.z + dz / d * s;
      const g = this.world.ground(Math.floor(nx), Math.floor(nz));
      if (g < 0 || Math.abs(g + 1 - a.y) > 1.2) { a.target = null; a.wait = 0.5; return false; } // a drop or a wall: somewhere else
      a.x = nx; a.z = nz; a.y = g + 1;
      a.yaw = (Math.atan2(-dx, dz) * 180) / Math.PI;
      return true;
    };
    for (const a of this.actors.values()) if (step(a, 4.3, 14)) moved.push(a);
    const mobMoved = [];
    for (const m of this.mobs.values()) if (step(m, 1.2, 6)) mobMoved.push(m);
    if (sendDeltas && this.viewers.size) {
      if (moved.length) this.toAll({ type: 'player_deltas', players: moved.map((a) => ({ uuid: a.p.uuid, x: a.x, y: a.y, z: a.z, yaw: a.yaw, pitch: a.pitch })) });
      if (mobMoved.length) this.toAll({ type: 'entity_deltas', entities: mobMoved.map((m) => ({ id: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, headYaw: m.yaw })), removed: [] });
    }
    if (!this.ws || this.ws.readyState !== 1 || !this.viewers.size) return;
    const now = Date.now();
    const parts = [];
    for (const v of this.viewers.values()) {
      if (now - v.statusAt > 2000) { v.statusAt = now; this.send(v, this.status(v)); }
      let bytes = v.pending.reduce((n, b) => n + b.length, 0);
      const out = v.pending; v.pending = [];
      if (v.cam && v.queue.length) {
        const add = [], frames = [];
        while (v.queue.length && add.length < MAX_SECTIONS && bytes < BUDGET) {
          const key = v.queue.shift();
          const [cx, sy, cz] = key.split(',').map(Number);
          const f = this.mesher.mesh(cx, sy, cz);
          add.push(sec(key)); frames.push(frame(1, f)); v.sent.add(key); bytes += f.length;
        }
        if (add.length) out.push(frame(0, json({ type: 'window', dimension: DIM, add, remove: [] })), ...frames);
      }
      if (!out.length) continue;
      const body = Buffer.concat(out);
      const h = Buffer.alloc(6); h.writeUInt16BE(v.v, 0); h.writeUInt32BE(body.length, 2);
      parts.push(h, body);
    }
    if (parts.length && this.ws.bufferedAmount < 8 * 1024 * 1024) this.ws.send(Buffer.concat([Buffer.from([1]), ...parts]));
  }
}
const sec = (key) => { const [cx, sy, cz] = key.split(',').map(Number); return { cx, cz, sy }; };
const PLAYER_INDEX = (p) => { let h = 0; for (const c of p.name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const HELD = {
  lobby: ['compass', 'air', 'clock', 'air'], survival: ['diamond_pickaxe', 'iron_sword', 'bread', 'torch', 'bow', 'iron_pickaxe', 'fishing_rod'],
  creative: ['stone_bricks', 'glass', 'quartz_block', 'oak_planks', 'white_concrete'], skyblock: ['iron_pickaxe', 'bucket', 'wheat_seeds', 'cobblestone', 'oak_sapling'],
};
function inventoryOf(backend, p) {
  const r = mulberry(PLAYER_INDEX(p));
  const list = {
    lobby: [['compass', 1], ['clock', 1], ['map', 1]],
    survival: [['diamond_pickaxe', 1], ['iron_sword', 1], ['bow', 1], ['arrow', 37], ['bread', 23], ['cooked_beef', 12], ['torch', 54], ['oak_log', 31], ['cobblestone', 64], ['iron_ingot', 9], ['coal', 21], ['diamond', 3], ['shield', 1], ['ender_pearl', 4], ['golden_apple', 2]],
    creative: [['stone_bricks', 64], ['glass', 64], ['quartz_block', 64], ['oak_planks', 64], ['white_concrete', 64], ['glowstone', 64], ['sea_lantern', 64], ['oak_log', 64], ['torch', 64]],
    skyblock: [['iron_pickaxe', 1], ['bucket', 1], ['lava_bucket', 1], ['water_bucket', 1], ['cobblestone', 64], ['wheat_seeds', 18], ['wheat', 9], ['oak_sapling', 3], ['melon_slice', 14], ['bone', 6], ['dirt', 22]],
  }[backend];
  const slots = list.map(([item, count], i) => ({ slot: i < 9 ? i : 9 + (i - 9) * 2, item: `minecraft:${item}`, count: count > 1 ? Math.max(1, Math.round(count * (0.5 + r() / 2))) : 1 }));
  if (backend === 'survival') slots.push({ slot: 36, item: 'minecraft:iron_boots', count: 1 }, { slot: 37, item: 'minecraft:iron_leggings', count: 1 }, { slot: 38, item: 'minecraft:iron_chestplate', count: 1 });
  // shulker boxes side by side, to try their preview with (Liveview's box preview, liveview.js)
  for (const [slot, item, n] of [[26, 'firework_rocket', 24], [34, 'diamond', 5], [35, 'oak_log', 27]]) {
    const at = slots.findIndex((x) => x.slot === slot);
    if (at >= 0) slots.splice(at, 1);
    slots.push({ slot, item: 'minecraft:purple_shulker_box', count: 1, contents: Array.from({ length: 27 }, (_, i) => (i < n ? { slot: i, item: `minecraft:${item}`, count: 64 } : { slot: i, item: 'minecraft:air', count: 0 })) });
  }
  // their ender chest, in the slots from 100 on
  for (let i = 0; i < 27; i++) if (r() < 0.4) slots.push({ slot: 100 + i, item: `minecraft:${ITEMS[Math.floor(r() * ITEMS.length)]}`, count: 1 + Math.floor(r() * 16) });
  return slots;
}

// Liveview for every server of the network. key: the server's mod key; access: { email: 'viewer' | 'control' } for the
// accounts let in from the start; keys: { viewer, control }, the keys typed on the dashboard that let anyone else in.
export async function startLiveview({ urlBase, key, agent, backends, access = {}, keys }) {
  console.log('liveview: building the worlds and the texture atlas');
  const A = await buildAssets();
  const worlds = makeWorlds();
  const lv = { urlBase, key, agent, A, access: { ...access }, keys, servers: new Map(), links: new Map() };
  for (const b of backends) lv.servers.set(b, new Server(lv, b, worlds[b]));
  let n = 0;
  setInterval(() => { n++; for (const s of lv.servers.values()) s.tick(0.05, n % 2 === 0); }, 50); // movement 10 times a second, as the mod samples it
  const info = () => ({ type: 'liveview', protocol: 1, enabled: true, control: true, viewer_key: KEY_ID(keys.viewer), control_key: KEY_ID(keys.control), access: lv.access });
  console.log(`liveview: ready. Watching needs one of ${Object.keys(lv.access).join(', ') || 'nobody yet'}, or the viewer key "${keys.viewer}" (controls: "${keys.control}")`);
  return {
    // what to say about Liveview when a web chat link opens
    hello(backend, ws) { lv.links.set(backend, ws); ws.send(JSON.stringify(info())); },
    // a message on a web chat link; true when it was Liveview's
    onLink(backend, ws, m) {
      if (m.type === 'liveview_open') { lv.servers.get(backend)?.open(); return true; }
      if (m.type === 'liveview_key') {
        const right = keys[m.level] && m.key === keys[m.level];
        if (right) {
          const email = String(m.who || '').toLowerCase();
          if (m.level === 'control' || lv.access[email] !== 'control') lv.access[email] = m.level;
          for (const l of lv.links.values()) { try { l.send(JSON.stringify(info())); } catch { /* closed */ } }
        }
        ws.send(JSON.stringify(right ? { type: 'ack', id: m.id, ok: true, key_id: KEY_ID(keys[m.level]) } : { type: 'ack', id: m.id, ok: false, error: 'wrong' }));
        return true;
      }
      return false;
    },
    // who's on each server now (the simulator's players), and what happens there
    players(backend, list) { lv.servers.get(backend)?.syncPlayers(list); },
    event(backend, kind, p, text) {
      const s = lv.servers.get(backend);
      if (!s) return;
      const k = { join: 'join', leave: 'leave', chat: 'chat', death: 'death' }[kind];
      if (!k) return;
      s.action(k, p, k === 'chat' || k === 'death' ? text : '');
      // the game also says these in chat, in yellow (joins and leaves) or white (deaths)
      if (k === 'join' || k === 'leave') s.action('system_message', null, `§e${p.name} ${k === 'join' ? 'joined' : 'left'} the game`);
      if (k === 'death') s.action('system_message', null, text);
    },
  };
}
