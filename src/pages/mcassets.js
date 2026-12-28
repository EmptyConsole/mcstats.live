// Minecraft's own textures (armor, trims, items, blocks, particles, the advancements screen) and players'
// skins, for the 3D model and the advancement tree on player pages.
//
// Textures come straight out of the official game client for the server's version (MC_VERSION),
// downloaded from Mojang piece by piece: a .jar is a zip, so one ranged request reads its table of
// contents (cached) and another reads just the one file asked for. Nothing of Mojang's is kept in
// this repository, and only signed-in visitors can load them (they're under /api/), apart from the
// few the landing page's example players wear (serveHomeAsset below).

import { json } from '../core/util.js';

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const TEXTURE_RE = /^textures\/(item|block|painting|misc|particle|font|gui\/sprites\/advancements|gui\/advancements\/backgrounds|entity|entity\/(chest|bed|ghast|skeleton|zombie|creeper|piglin|enderdragon|decorated_pot|banner|shield|sheep|pig)|gui\/container|gui\/sprites\/container\/slot|gui\/sprites\/hud|gui\/sprites\/hud\/heart|entity\/player\/(wide|slim)|entity\/equipment\/humanoid(_leggings)?|entity\/equipment\/wings|trims\/entity\/humanoid(_leggings)?|trims\/items|trims\/color_palettes|environment|environment\/celestial|environment\/celestial\/moon)\/[a-z0-9_]{1,64}\.png$/;
const NAME_RE = /^[A-Za-z0-9_]{1,16}$/;
const WEEK = 7 * 86400;

const png = (body, maxAge, extra = {}) => new Response(body, {
  headers: { 'Content-Type': 'image/png', 'Cache-Control': `private, max-age=${maxAge}`, ...extra },
});

// Responses kept in Cloudflare's cache under a made-up address (the real request needs a login).
async function cached(key, maxAge, make) {
  const cache = caches.default;
  const req = new Request(`https://mcstats-cache.invalid/${key}`);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await make();
  if (res.ok) await cache.put(req, new Response(res.clone().body, { headers: { ...Object.fromEntries(res.headers), 'Cache-Control': `public, max-age=${maxAge}` } }));
  return res;
}

/* ---------- the client jar, read in pieces ---------- */

let jarUrl = null; // per isolate
let directory = null; // { version, bytes, text }

// A page asks for a hundred textures at once, and in an isolate that has just started none of them finds the jar's table of contents
// here yet. It's 3 MB, and as much again as text: each request loading its own filled the isolate's 128 MB, and all of them failed. So
// one loads it, and the rest wait until it's here. They look for it now and then rather than waiting on the first one's promise, which the
// runtime doesn't allow between requests (src/site/home.js says what happens). If the one loading it goes away (its page was closed),
// another takes over after `STUCK_MS`; if it fails, so do those who were waiting, and the next request tries again.
//   job: { at: since when someone's loading it, or 0; failed: when that last failed; why }
const LOOK_MS = 20, STUCK_MS = 5_000;
const jobs = { url: { at: 0, failed: 0 }, directory: { at: 0, failed: 0 } };
async function onlyOne(job, have, load) {
  const asked = Date.now();
  while (!have() && job.at && Date.now() - job.at < STUCK_MS) await new Promise((r) => { setTimeout(r, LOOK_MS); });
  if (have()) return have();
  if (job.failed > asked) throw new Error(job.why);
  const mine = job.at = Date.now();
  try {
    return await load();
  } catch (err) {
    Object.assign(job, { failed: Date.now(), why: err.message });
    throw err;
  } finally {
    if (job.at === mine) job.at = 0;
  }
}

const clientJar = (version) => onlyOne(jobs.url, () => jarUrl?.version === version && jarUrl.url, () => findJar(version));
async function findJar(version) {
  const manifest = await (await fetch(MANIFEST, { cf: { cacheTtl: 3600 } })).json();
  const entry = manifest.versions.find((v) => v.id === version);
  if (!entry) throw new Error(`Minecraft ${version} isn't in Mojang's version list`);
  const meta = await (await fetch(entry.url, { cf: { cacheTtl: 86400 } })).json();
  jarUrl = { version, url: meta.downloads.client.url };
  return jarUrl.url;
}

async function range(url, from, to) {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } });
  if (res.status !== 206) throw new Error(`ranged download failed (HTTP ${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

// The zip's central directory: every file's name, size and where it starts.
const centralDirectory = (version) => onlyOne(jobs.directory, () => directory?.version === version && directory, () => loadDirectory(version));
async function loadDirectory(version) {
  const res = await cached(`jar-dir/${version}`, 30 * 86400, async () => {
    const url = await clientJar(version);
    const tail = new Uint8Array(await (await fetch(url, { headers: { Range: 'bytes=-65558' } })).arrayBuffer());
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('not a zip');
    const size = u32(tail, eocd + 12), offset = u32(tail, eocd + 16);
    return new Response(await range(url, offset, offset + size - 1), { headers: { 'Content-Type': 'application/octet-stream' } });
  });
  const bytes = new Uint8Array(await res.arrayBuffer());
  // One character per byte, so a name's index in the text is its byte offset.
  directory = { version, bytes, text: new TextDecoder('latin1').decode(bytes) };
  return directory;
}

export async function readFromJar(version, name) {
  const dir = await centralDirectory(version);
  const { bytes, text } = dir;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const h = at - 46; // the entry's fixed-size header comes right before its name
    if (h < 0 || u32(bytes, h) !== 0x02014b50 || u16(bytes, h + 28) !== name.length) continue;
    const method = u16(bytes, h + 10), size = u32(bytes, h + 20), local = u32(bytes, h + 42);
    const url = await clientJar(version);
    let chunk = await range(url, local, local + 30 + name.length + 512 + size);
    const start = 30 + u16(chunk, 26) + u16(chunk, 28);
    if (start + size > chunk.length) chunk = await range(url, local, local + start + size);
    const data = chunk.subarray(start, start + size);
    if (method === 0) return data;
    if (method !== 8) throw new Error(`unsupported compression ${method}`);
    const out = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(out).arrayBuffer());
  }
  return null;
}

// GET /api/mc/textures/…png
export async function serveTexture(env, path) {
  if (!TEXTURE_RE.test(path)) return json({ error: 'not found' }, 404);
  const version = env.MC_VERSION || '26.2';
  try {
    const res = await cached(`mc/${version}/${path}`, 30 * 86400, async () => {
      const data = await readFromJar(version, `assets/minecraft/${path}`);
      return data ? png(data, WEEK) : json({ error: 'not found' }, 404);
    });
    return res.ok ? png(res.body, WEEK) : res;
  } catch (err) {
    console.error(`texture ${path}:`, err.message);
    return json({ error: 'texture unavailable' }, 502);
  }
}

// GET /api/mc/font.json: the game's default font, as the bitmap pictures it's drawn from and the characters in
// each (assets/minecraft/font/include/default.json; default.json itself before 1.20). The pictures are
// textures/font/*.png. Item tooltips on the dashboard are drawn with it (public/js/shared/mcfont.js), as the game draws them.
export async function serveFont(env) {
  const version = env.MC_VERSION || '26.2';
  try {
    const res = await cached(`mc-font/1/${version}`, 30 * 86400, async () => {
      const def = await jarJson(version, 'assets/minecraft/font/include/default.json')
        ?? await jarJson(version, 'assets/minecraft/font/default.json');
      const providers = (def?.providers || [])
        .filter((p) => p.type === 'bitmap' && typeof p.file === 'string' && Array.isArray(p.chars))
        .map(({ file, height, ascent, chars }) => ({ file: local(file).replace(/^font\//, '').replace(/\.png$/, ''), height, ascent, chars }))
        .filter((p) => /^[a-z0-9_]{1,64}$/.test(p.file));
      if (!providers.length) return json({ error: 'not found' }, 404);
      return new Response(JSON.stringify({ providers }), { headers: { 'Content-Type': 'application/json' } });
    });
    if (!res.ok) return res;
    return new Response(res.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `private, max-age=${WEEK}` } });
  } catch (err) {
    console.error('font:', err.message);
    return json({ error: 'font unavailable' }, 502);
  }
}

/* ---------- the landing page's example players ---------- */

// The landing page (/) has no server behind it, but its made-up players are drawn like real ones: in
// the game's default skins, armor and items (public/js/home/home3d.js). Just those few textures are served
// there, to anyone, at the same /api/mc/ addresses; everything else stays behind a server's sign-in.
const HOME_SKINS = 'steve|alex|ari|efe|kai|makena|noor|sunny|zuri';
const HOME_ARMOR = 'leather|chainmail|iron|gold|diamond|netherite';
const HOME_ITEMS = new Set([
  ...['leather', 'chainmail', 'iron', 'golden', 'diamond', 'netherite'].flatMap((m) => ['helmet', 'chestplate', 'leggings', 'boots'].map((p) => `${m}_${p}`)),
  ...['wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite'].flatMap((m) => ['sword', 'pickaxe', 'axe'].map((t) => `${m}_${t}`)),
  ...['wooden', 'stone', 'iron', 'golden', 'diamond', 'netherite'].map((m) => `${m}_spear`),
  'mace', 'trident', 'elytra', 'firework_rocket', 'apple', 'golden_apple', 'enchanted_golden_apple', 'totem_of_undying', 'ender_pearl', 'bread',
  'bucket', 'water_bucket', 'lava_bucket', 'shears',
  // what's in the pockets and barrels of the Liveview example (public/js/home/homelive.js)
  'arrow', 'bow', 'cooked_beef', 'cooked_porkchop', 'diamond', 'emerald', 'iron_ingot', 'gold_ingot', 'coal', 'stick', 'wheat',
  'wheat_seeds', 'fishing_rod', 'cod', 'flint_and_steel', 'blaze_rod', 'golden_carrot', 'redstone', 'ender_eye', 'map', 'compass', 'book',
  'netherite_scrap', 'shulker_shell', 'experience_bottle', 'netherite_ingot', 'gunpowder',
  // what each player in the Liveview example carries for what they do there: building, farming, mining, fishing
  'torch', 'cobblestone', 'stone', 'oak_planks', 'oak_log', 'birch_log', 'glass', 'stone_bricks', 'crafting_table', 'white_wool', 'bone_meal',
  'pumpkin', 'hay_block', 'carrot', 'potato', 'baked_potato', 'quartz', 'gold_nugget', 'netherrack', 'soul_sand', 'glowstone_dust', 'cooked_cod',
  'salmon', 'cooked_salmon', 'string', 'leather', 'lily_pad', 'purpur_block', 'end_stone', 'raw_iron', 'raw_copper', 'raw_gold', 'oak_sapling',
  'birch_sapling', 'iron_shovel', 'diamond_shovel', 'stone_shovel', 'iron_hoe', 'diamond_hoe', 'cooked_chicken', 'feather', 'name_tag', 'saddle',
]);
// The blocks of the Liveview example's little world: the overworld by the spawn, a corner of the Nether, an End island.
const HOME_BLOCKS = [
  'grass_block_top', 'grass_block_side', 'grass_block_side_overlay', 'dirt', 'stone', 'cobblestone', 'mossy_cobblestone', 'gravel', 'sand',
  'water_still', 'oak_log', 'oak_log_top', 'oak_leaves', 'birch_log', 'birch_log_top', 'birch_leaves', 'oak_planks', 'spruce_planks',
  'stone_bricks', 'glass', 'bookshelf', 'crafting_table_top', 'crafting_table_side', 'crafting_table_front', 'furnace_front_on', 'furnace_side',
  'furnace_top', 'barrel_top', 'barrel_side', 'barrel_bottom', 'farmland_moist', 'wheat_stage7', 'dirt_path_top', 'dirt_path_side', 'poppy',
  'dandelion', 'cornflower', 'short_grass', 'torch', 'coal_ore', 'iron_ore', 'diamond_ore', 'deepslate', 'deepslate_diamond_ore', 'obsidian',
  'nether_portal', 'hay_block_side', 'hay_block_top', 'pumpkin_side', 'pumpkin_top', 'jack_o_lantern', 'bedrock', 'white_wool',
  'netherrack', 'lava_still', 'glowstone', 'magma', 'nether_quartz_ore', 'nether_gold_ore', 'soul_sand', 'nether_bricks', 'crimson_stem',
  'crimson_stem_top', 'nether_wart_block', 'crimson_nylium', 'crimson_nylium_side', 'shroomlight',
  'end_stone', 'end_stone_bricks', 'purpur_block', 'purpur_pillar_top',
  // added when the example grew: the mountain, the spruce woods, the meadow, the farm's young wheat, the Nether's
  // valley and fortress, and the saplings in the players' pockets
  'snow', 'spruce_log_top', 'wheat_stage5', 'basalt_top', 'blackstone_top', 'red_nether_bricks', 'oak_sapling', 'birch_sapling',
  // the rock and caves under the overworld (the rest are the footer's: FOOT_BLOCKS)
  'deepslate_top', 'deepslate_copper_ore', 'emerald_ore',
].join('|');
// The blocks of the slice of a world along the bottom of the landing page (public/js/home/homefoot.js): a meadow, a cabin,
// caves, a mine and a geode, through a ruined portal into the Nether.
const FOOT_BLOCKS = [
  'coarse_dirt', 'rooted_dirt', 'andesite', 'diorite', 'granite', 'tuff', 'clay', 'cobbled_deepslate', 'copper_ore', 'gold_ore', 'redstone_ore',
  'lapis_ore', 'deepslate_iron_ore', 'deepslate_gold_ore', 'deepslate_redstone_ore', 'deepslate_lapis_ore', 'deepslate_coal_ore',
  'spruce_log', 'spruce_leaves', 'ladder', 'rail', 'cobweb', 'spawner', 'oxeye_daisy', 'azure_bluet', 'allium', 'tall_grass_top',
  'tall_grass_bottom', 'fern', 'sugar_cane', 'lily_pad', 'water_flow', 'lava_flow', 'dripstone_block', 'pointed_dripstone_down_tip',
  'pointed_dripstone_down_frustum', 'pointed_dripstone_up_tip', 'pointed_dripstone_up_frustum', 'glow_lichen', 'moss_block',
  'cave_vines_lit', 'cave_vines_plant_lit', 'cave_vines_plant', 'amethyst_block', 'budding_amethyst', 'calcite', 'smooth_basalt',
  'amethyst_cluster', 'large_amethyst_bud', 'crying_obsidian', 'gold_block', 'blackstone', 'gilded_blackstone', 'ancient_debris_side',
  'weeping_vines', 'weeping_vines_plant', 'crimson_roots', 'crimson_fungus', 'warped_nylium_side', 'warped_stem', 'warped_wart_block',
  'warped_roots', 'warped_fungus', 'twisting_vines', 'twisting_vines_plant', 'soul_soil', 'soul_fire_0', 'fire_0', 'bone_block_side',
  'basalt_side', 'nether_wart_stage2', 'seagrass', 'red_mushroom', 'brown_mushroom', 'sweet_berry_bush_stage3', 'lantern',
  'polished_blackstone_bricks', 'sandstone', 'oak_trapdoor', 'oak_door_top', 'oak_door_bottom', 'cobblestone', 'kelp_plant', 'iron_bars',
].join('|');
const HOME_TRIMS = 'coast|dune|eye|host|raiser|rib|sentry|shaper|silence|snout|spire|tide|vex|ward|wayfinder|wild|bolt|flow';
const HOME_PALETTES = 'trim_palette|(amethyst|copper|diamond|emerald|gold|iron|lapis|netherite|quartz|redstone|resin)(_darker)?';
const HOME_TEXTURE_RE = new RegExp(
  `^textures/(entity/player/(wide|slim)/(${HOME_SKINS})|entity/equipment/humanoid(_leggings)?/(${HOME_ARMOR}|leather_overlay)|misc/(enchanted_glint_(armor|item)|unknown_server)`
  + `|trims/entity/humanoid(_leggings)?/(${HOME_TRIMS})|trims/color_palettes/(${HOME_PALETTES})`
  + `|painting/[a-z0-9_]{1,64}` // the ones hanging where its Liveview looks
  + `|block/(flowering_)?azalea_leaves|block/(${HOME_BLOCKS})|block/(${FOOT_BLOCKS})|entity/ghast/ghast|entity/shield/shield_base_nopattern|entity/equipment/wings/elytra|environment/(clouds|end_sky|celestial/sun|celestial/moon/full_moon)`
  // the Liveview example's animals, its inventory screens (the game's own), and what's over the world when you follow someone
  + `|entity/sheep/sheep(_wool)?|entity/pig/pig_temperate|gui/container/(inventory|generic_54|furnace|blast_furnace|smoker|brewing_stand|crafter)|gui/sprites/container/slot/(helmet|chestplate|leggings|boots|shield)`
  + `|gui/sprites/hud/(hotbar|hotbar_selection|heart/(container|full|half)|food_(empty|full|half)|experience_bar_(background|progress)))\\.png$`);
const HOME_ITEM_TEXTURE_RE = /^textures\/item\/([a-z_]+?)(_overlay|_in_hand)?\.png$/;

// GET /api/mc/… outside any server: only what the landing page uses
export function serveHomeAsset(env, path) {
  const item = /^item\/([a-z_]+)\.json$/.exec(path);
  if (item) return HOME_ITEMS.has(item[1]) ? serveItem(env, path.slice(5)) : json({ error: 'not found' }, 404);
  const tex = HOME_ITEM_TEXTURE_RE.exec(path);
  if (HOME_TEXTURE_RE.test(path) || (tex && HOME_ITEMS.has(tex[1]))) return serveTexture(env, path);
  return json({ error: 'not found' }, 404);
}

/* ---------- how an item is drawn in the inventory ---------- */

const ITEM_RE = /^[a-z0-9_]{1,64}$/;
const local = (id) => String(id).replace(/^minecraft:/, '');
const GRASS = 0x7cbd6b; // the grass color the game uses for items

async function jarJson(version, path) {
  const data = await readFromJar(version, path);
  return data ? JSON.parse(new TextDecoder().decode(data)) : null;
}

// The models an item definition (assets/…/items/<id>.json) shows in an inventory slot, in order:
// [{ model, tints?, xf } | { special, base, xf }], xf being the transformations wrapped around it.
function guiModels(m, xf = []) {
  if (!m || typeof m !== 'object') return [];
  if (m.transformation) xf = [...xf, m.transformation];
  switch (local(m.type)) {
    case 'model': return [{ model: local(m.model), tints: m.tints, xf }];
    case 'special': return [{ special: { ...m.model, type: local(m.model?.type) }, base: local(m.base), xf }];
    case 'composite': return (m.models || []).flatMap((c) => guiModels(c, xf));
    case 'condition': return guiModels(m.on_false, xf);
    case 'range_dispatch': return guiModels(m.fallback ?? m.entries?.[0]?.model, xf);
    case 'select': {
      const gui = local(m.property) === 'display_context'
        && (m.cases || []).find((c) => [].concat(c.when).includes('gui'));
      return guiModels(gui ? gui.model : m.fallback ?? m.cases?.[0]?.model, xf);
    }
    default: return [];
  }
}

// A model with its parents folded in: { layers } for a flat item, or { elements, textures } for a
// 3D one, plus how it sits in an inventory slot (gui) and how it's lit (light: front or side).
async function resolveModel(version, id) {
  const out = { textures: {} };
  for (let depth = 0, at = id; at && depth < 10; depth++) {
    if (at === 'builtin/generated') { out.generated = true; break; }
    if (!/^[a-z0-9_/]{1,96}$/.test(at)) break;
    const m = await jarJson(version, `assets/minecraft/models/${at}.json`);
    if (!m) break;
    for (const [k, v] of Object.entries(m.textures || {})) if (!(k in out.textures)) out.textures[k] = v;
    out.elements ??= m.elements;
    out.gui ??= m.display?.gui;
    out.light ??= m.gui_light;
    at = m.parent ? local(m.parent) : null;
  }
  // A texture is a name, '#another' of the model's, or (from 26.x, glass and other see-through blocks) { sprite, force_translucent }.
  const tex = (v, depth = 0) => {
    if (v && typeof v === 'object') v = v.sprite;
    if (typeof v !== 'string') return null;
    return v.startsWith('#') && depth < 8 ? tex(out.textures[v.slice(1)], depth + 1) : local(v);
  };
  const textures = Object.fromEntries(Object.entries(out.textures).map(([k, v]) => [k, tex(v)]).filter(([, v]) => v));
  const base = { gui: out.gui, light: out.light === 'front' || out.generated ? 'front' : 'side' };
  if (out.generated || !out.elements) {
    const layers = [];
    for (let i = 0; textures[`layer${i}`]; i++) layers.push(textures[`layer${i}`]);
    return { ...base, layers };
  }
  return { ...base, elements: out.elements, textures };
}

const tintColor = (t) => {
  const v = local(t?.type) === 'grass' ? GRASS : local(t?.type) === 'constant' ? t.value : t?.default;
  return Number.isInteger(v) ? v & 0xffffff : 0xffffff;
};

// GET /api/mc/item/<id>.json: everything needed to draw the item as its inventory icon:
//   { gui: { rotation, translation, scale }, light, parts: [{ layers | elements + textures | special, tints, xf }] }
export async function serveItem(env, path) {
  const id = path.replace(/\.json$/, '');
  if (!ITEM_RE.test(id)) return json({ error: 'not found' }, 404);
  const version = env.MC_VERSION || '26.2';
  try {
    const res = await cached(`mc-item/3/${version}/${id}`, 30 * 86400, async () => {
      const def = await jarJson(version, `assets/minecraft/items/${id}.json`);
      if (!def) return json({ error: 'not found' }, 404);
      const parts = [];
      let gui, light;
      for (const p of guiModels(def.model).slice(0, 8)) {
        const m = await resolveModel(version, p.special ? p.base : p.model);
        gui ??= m.gui;
        light ??= m.light;
        const part = { xf: p.xf };
        if (p.special) part.special = p.special;
        else if (m.layers) part.layers = m.layers;
        else Object.assign(part, { elements: m.elements, textures: m.textures });
        if (p.tints) part.tints = p.tints.map(tintColor);
        // which layers take the item's dye (leather armor, leather horse armor, wolf armor…), so a dyed one can be drawn in its color
        const dyes = (p.tints || []).flatMap((t, i) => (local(t?.type) === 'dye' ? [i] : []));
        if (dyes.length) part.dyes = dyes;
        parts.push(part);
      }
      return new Response(JSON.stringify({ gui: gui ?? null, light: light ?? 'front', parts }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `private, max-age=${WEEK}` },
      });
    });
    if (!res.ok) return res;
    return new Response(res.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `private, max-age=${WEEK}` } });
  } catch (err) {
    console.error(`item ${id}:`, err.message);
    return json({ error: 'item unavailable' }, 502);
  }
}

/* ---------- skins ---------- */

// The Mojang profile id for a name: Mojang's two lookup services (each rate-limits on its own).
async function profileId(name) {
  for (const url of [
    `https://api.minecraftservices.com/minecraft/profile/lookup/name/${name}`,
    `https://api.mojang.com/users/profiles/minecraft/${name}`,
  ]) {
    const res = await fetch(url);
    if (res.status === 200) return (await res.json()).id;
    if (res.status === 404 || res.status === 204) return null;
  }
  return undefined; // couldn't tell
}

// GET /api/skin/<name>[?uuid=…]: the player's current skin. A Mojang account's uuid (from the server mod) saves a
// lookup; any other uuid is an offline-mode one (a server that doesn't check accounts makes them from the name), so
// the skin is looked up by name. X-Skin-Model is slim (3-pixel arms), classic, or unknown (when it had to come
// from minotar.net because Mojang was busy). Players without a skin of their own get the default one.
// The game's default skin, for players without one of their own (or not known to Mojang).
async function defaultSkin(env) {
  const data = await readFromJar(env.MC_VERSION || '26.2', 'assets/minecraft/textures/entity/player/wide/steve.png');
  return data ? png(data, 3600, { 'X-Skin-Model': 'classic', 'X-Skin-Default': '1' }) : json({ error: 'no skin' }, 404);
}

// Mirrors of Mojang's skins, asked by uuid when Mojang itself is busy (its session server rate-limits
// Cloudflare's shared addresses). Asking by uuid means a busy Mojang can never hand back someone else's skin.
const SKIN_MIRRORS = [
  (id) => `https://crafatar.com/skins/${id}`,
  (id) => `https://mc-heads.net/skin/${id}`,
  (id) => `https://minotar.net/skin/${id}`,
];

async function fetchPng(url) {
  try {
    const res = await fetch(url);
    if (res.ok && (res.headers.get('Content-Type') || '').startsWith('image/png')) return res;
  } catch (err) {
    console.error(`skin mirror ${url}:`, err.message);
  }
  return null;
}

// name may be null for callers that only have a uuid (the Discord bot's faces): then there's no fallback by name.
export async function serveSkin(env, name, uuid) {
  if (name != null && !NAME_RE.test(name)) return json({ error: 'bad name' }, 400);
  // Mojang's accounts have version-4 (random) uuids; an offline-mode server's are version 3 (from the name), and
  // Mojang and the mirrors know nothing of those: asked by one, a mirror answers with its default skin.
  const known = /^[0-9a-f]{12}4[0-9a-f]{19}$/.test(uuid || '') ? uuid : null;
  if (!known && name == null) return /^[0-9a-f]{32}$/.test(uuid || '') ? defaultSkin(env) : json({ error: 'bad uuid' }, 400);
  try {
    // skin3/: entries under skin2/ may hold a mirror's default skin, asked for by an offline-mode uuid
    const res = await cached(`skin3/${known || name.toLowerCase()}`, 3600, async () => {
      const id = known ?? await profileId(name);
      if (id === null) return defaultSkin(env);
      if (id) {
        const profile = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${id}`);
        if (profile.status === 200) {
          const prop = (await profile.json()).properties?.find((p) => p.name === 'textures');
          const skin = prop && JSON.parse(atob(prop.value)).textures?.SKIN;
          if (!skin?.url) return defaultSkin(env);
          const image = await fetch(skin.url.replace(/^http:/, 'https:'));
          if (image.ok) return png(image.body, 3600, { 'X-Skin-Model': skin.metadata?.model === 'slim' ? 'slim' : 'classic' });
        } else if ((profile.status === 204 || profile.status === 404) && name == null) {
          return defaultSkin(env); // not a Mojang account (an offline-mode uuid), and no name to try
        } else if (profile.status !== 204 && profile.status !== 404) {
          // Mojang is busy: ask a mirror by the same uuid
          for (const mirror of SKIN_MIRRORS) {
            const image = await fetchPng(mirror(id));
            if (image) return png(image.body, 3600, { 'X-Skin-Model': 'unknown' });
          }
        }
      }
      if (name == null) return json({ error: 'skin unavailable' }, 502);
      const image = await fetchPng(`https://minotar.net/skin/${name}`);
      if (!image) return json({ error: 'skin unavailable' }, 502);
      return png(image.body, 3600, { 'X-Skin-Model': 'unknown' });
    });
    return res.ok ? png(res.body, 3600, { 'X-Skin-Model': res.headers.get('X-Skin-Model') || 'unknown' }) : res;
  } catch (err) {
    console.error(`skin ${name}:`, err.message);
    return json({ error: 'skin unavailable' }, 502);
  }
}
