// The players of the made-up world the landing page's Liveview shows when the real server's can't be shown
// (public/js/home/homedemo.js says when): a little server called Birchwood SMP. homelive.js draws them and their world; this
// is who they are, what they wear and carry, and what they say to each other while someone watches.
const title = (s) => s.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const any = (list) => list[Math.floor(Math.random() * list.length)];

// skin: one of the game's nine default skins, [arm model, name], drawn from the game's own texture.
const PLAYERS = [
  { name: 'oakleaf', skin: ['wide', 'steve'] },
  { name: 'Pebble_', skin: ['slim', 'alex'] },
  { name: 'kestrel', skin: ['wide', 'kai'] },
  { name: 'minty', skin: ['slim', 'noor'] },
  { name: 'Saltwater', skin: ['wide', 'sunny'] },
  { name: 'nightowl_', skin: ['wide', 'zuri'] },
  { name: 'Brickhouse', skin: ['wide', 'efe'] },
  { name: 'dandelion', skin: ['slim', 'makena'] },
  { name: 'Quartzy', skin: ['slim', 'ari'] },
];
const skinPath = (p) => `entity/player/${p.skin[0]}/${p.skin[1]}`;

// Their face as the dashboard shows faces: the skin's 8×8 front of the head, with the hat layer on top.
const faceOf = (p) => (p.face ??= new Promise((resolve) => {
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8);
    ctx.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8);
    resolve(c.toDataURL());
  };
  img.onerror = () => resolve(null);
  img.src = `/api/mc/textures/${skinPath(p)}.png`;
}));
const head = (p, size, cls) => {
  const img = Object.assign(new Image(size, size), { alt: '', className: cls || '' });
  faceOf(p).then((url) => { if (url) img.src = url; });
  return img;
};

// What they wear and carry.
// armor: head, chest, legs, feet as a material (or elytra), * when enchanted, #rrggbb for dyed leather.
// carry: the weapons and tools on them as [item, its custom name or null, ...enchantments].
const GEAR = {
  Pebble_: { armor: ['netherite*', 'netherite*', 'netherite*', 'netherite*'], trim: ['spire', 'amethyst'], off: 'totem_of_undying', carry: [
    ['netherite_sword', 'Excalibur', 'Sharpness V', 'Sweeping Edge III', 'Looting III', 'Unbreaking III', 'Mending'],
    ['netherite_axe', null, 'Sharpness V', 'Efficiency V', 'Unbreaking III', 'Mending'],
    ['netherite_pickaxe', null, 'Efficiency V', 'Fortune III', 'Unbreaking III', 'Mending']] },
  nightowl_: { armor: ['netherite*', 'netherite*', 'netherite*', 'netherite*'], trim: ['ward', 'gold'], off: 'totem_of_undying', carry: [
    ['netherite_spear', 'Stargazer', 'Sharpness V', 'Lunge III', 'Unbreaking III', 'Mending'],
    ['netherite_axe', null, 'Efficiency V', 'Unbreaking III', 'Mending'],
    ['netherite_pickaxe', null, 'Efficiency V', 'Silk Touch', 'Unbreaking III', 'Mending']] },
  // the flier: an elytra where a chestplate would be, rockets in the other hand, and a mace to land with
  kestrel: { armor: ['diamond*', 'elytra*', 'diamond*', 'diamond*'], trim: ['flow', 'copper'], off: 'firework_rocket', carry: [
    ['mace', 'Bonk', 'Density V', 'Wind Burst III', 'Unbreaking III', 'Mending'],
    ['diamond_sword', null, 'Sharpness V', 'Looting III', 'Unbreaking III', 'Mending'],
    ['diamond_pickaxe', null, 'Efficiency V', 'Unbreaking III', 'Mending']] },
  Saltwater: { armor: ['diamond*', 'diamond*', 'diamond*', 'diamond*'], trim: ['tide', 'lapis'], off: 'water_bucket', carry: [
    ['trident', 'Tidecaller', 'Riptide III', 'Impaling V', 'Unbreaking III', 'Mending'],
    ['diamond_sword', null, 'Sharpness IV', 'Unbreaking III'],
    ['diamond_pickaxe', null, 'Efficiency IV', 'Fortune III', 'Unbreaking III']] },
  Quartzy: { armor: ['diamond*', 'netherite*', 'diamond*', 'diamond*'], trim: ['coast', 'quartz'], off: 'shield', carry: [
    ['diamond_sword', null, 'Sharpness IV', 'Knockback II', 'Unbreaking III'],
    ['diamond_axe', null, 'Efficiency IV', 'Unbreaking III'],
    ['diamond_pickaxe', null, 'Efficiency IV', 'Fortune III', 'Unbreaking III']] },
  oakleaf: { armor: ['diamond*', 'diamond*', 'iron*', 'diamond'], trim: ['wild', 'emerald'], off: 'lava_bucket', carry: [
    ['diamond_sword', null, 'Sharpness III', 'Unbreaking II'],
    ['diamond_pickaxe', null, 'Efficiency IV', 'Unbreaking II'],
    ['iron_axe', null, 'Efficiency II']] },
  minty: { armor: ['iron*', 'diamond*', 'iron*', 'diamond*'], off: 'shield', carry: [
    ['diamond_sword', null, 'Smite IV', 'Unbreaking II'],
    ['iron_axe', null, 'Efficiency III'],
    ['iron_pickaxe', null, 'Efficiency III', 'Unbreaking II']] },
  dandelion: { armor: ['leather#f8c627', 'iron*', 'iron*', 'iron*'], off: 'shears', carry: [
    ['iron_sword', null, 'Sharpness II'],
    ['iron_pickaxe', null, 'Efficiency III', 'Fortune II'],
    ['iron_axe', null]] },
  Brickhouse: { armor: ['iron', 'iron*', 'iron', 'iron'], off: 'bread', carry: [
    ['iron_sword', null, 'Sharpness I'],
    ['iron_pickaxe', null, 'Efficiency II'],
    ['stone_axe', null]] },
};
const SLOTS = ['head', 'chest', 'legs', 'feet'], PIECES = ['helmet', 'chestplate', 'leggings', 'boots'];
// The best weapon they carry comes first: mace, then trident, sword, spear, axe, pickaxe; better material
// first (app.js, weaponRank). It's the one in the model's hand until another is picked.
const KINDS = ['mace', 'trident', 'sword', 'spear', 'axe', 'pickaxe'], MATERIALS = ['netherite', 'diamond', 'iron', 'copper', 'stone'];
const kindOf = (it) => it.id.split('_').pop();
const weaponRank = (it) => KINDS.indexOf(kindOf(it)) * 100 + MATERIALS.indexOf(it.id.split('_')[0]) * 2 + (it.glint ? 0 : 1);
// Items as the server mod reports them, which is what public/js/shared/player3d.js draws.
function gearOf(p) {
  if (p.gear) return p.gear;
  const g = GEAR[p.name], armor = {};
  g.armor.forEach((a, i) => {
    if (!a) return;
    const [, mat, shine, dye] = /^([a-z]+)(\*)?(#\w+)?$/.exec(a);
    // an elytra is worn where a chestplate would be: an item of its own, and it takes no trim
    if (mat === 'elytra') { armor[SLOTS[i]] = { id: 'elytra', asset: 'elytra', glint: !!shine, enchants: shine ? ['Unbreaking III', 'Mending'] : [] }; return; }
    armor[SLOTS[i]] = {
      id: `${mat}_${PIECES[i]}`, asset: mat, glint: !!shine,
      ...(dye && { dye: parseInt(dye.slice(1), 16) }),
      // a trim the same color as its armor would vanish, so the game uses a darker shade there
      ...(g.trim && { trim: { pattern: g.trim[0], palette: g.trim[1] === mat ? `${mat}_darker` : g.trim[1] } }),
    };
  });
  const carry = g.carry.map(([id, name, ...enchants]) => ({ id, name, enchants, glint: enchants.length > 0 }))
    .sort((a, b) => weaponRank(a) - weaponRank(b));
  const offhand = { id: g.off, ...(g.off === 'shield' && { special: 'shield' }), ...(g.off === 'firework_rocket' && { n: 37 }) };
  return (p.gear = { armor, carry, offhand });
}
const heldOf = (p) => gearOf(p).carry[0];
const specOf = (p) => ({ name: p.name, skin: { path: skinPath(p), slim: p.skin[0] === 'slim' }, armor: gearOf(p).armor, mainhand: heldOf(p), offhand: gearOf(p).offhand });

// An item's tooltip as the game draws it, in lines of { t, c?, i? } pieces.
const itemName = (it) => it.name || title(it.id);
const itemColor = (it) => (it.id === 'mace' ? '#ff55ff' : it.glint ? '#55ffff' : '#ffffff');
const TIERS = ['stone', 'iron', 'diamond', 'netherite'];
const HAND = { sword: [[5, 6, 7, 8], [1.6, 1.6, 1.6, 1.6]], axe: [[9, 9, 9, 10], [0.8, 0.9, 1, 1]], pickaxe: [[3, 4, 5, 6], [1.2, 1.2, 1.2, 1.2]], mace: [[6], [0.6]],
  trident: [[9], [1.1]], spear: [[2, 3, 4, 5], [1.33, 1.05, 0.95, 0.87]] };
function tipLines(it) {
  const stats = HAND[kindOf(it)], tier = stats && stats[0].length > 1 ? Math.max(0, TIERS.indexOf(it.id.split('_')[0])) : 0;
  const lines = [[{ t: itemName(it), c: itemColor(it), ...(it.name && { i: 1 }) }], ...it.enchants.map((e) => [{ t: e, c: '#aaaaaa' }])];
  if (stats) {
    lines.push([], [{ t: 'When in Main Hand:', c: '#aaaaaa' }],
      [{ t: ` ${stats[0][tier]} Attack Damage`, c: '#00aa00' }], [{ t: ` ${stats[1][tier]} Attack Speed`, c: '#00aa00' }]);
  }
  return lines;
}

const SAY = ['anyone want to do an end city run tonight', 'lol', 'brb dinner', 'there is a creeper on my roof AGAIN', 'trading hall finally done',
  'the mending villager restocked!!', 'come see the new beacon at spawn', 'finally got mending on my pick', 'anyone have spare ender pearls',
  'ok who keeps killing the cows', 'the ancient city is SO scary', 'wow the sunset', 'sleeping', 'zzz', 'who built the giant dirt tower', 'my villagers keep dying',
  'raid farm is running if anyone needs totems', 'the nether hub reaches the mansion now', 'who wants to go debris mining', 'gg'];
const REPLY = ['hey! o/', 'saw that in game, works!', 'hello website person', 'lol', 'hiii', 'nice', '👀'];
const DIE = ['was blown up by Creeper', 'fell from a high place', 'tried to swim in lava', 'was slain by Zombie'];

// Puts the made-up world on the page. home: what home.js shares (its tooltips); mount: homelive.js's.
export async function mountExample(home, mount) {
  const online = new Set(['Pebble_', 'kestrel', 'minty', 'Saltwater']);
  let world = null;
  const tell = (name, kind, text, more) => world?.event({ name, kind, text, ...more });
  const reply = () => setTimeout(() => tell(any([...online]), 'chat', any(REPLY)), 1000 + Math.random() * 1200);
  world = await mount({
    players: PLAYERS, online, specOf, gearOf, head, hideTip: home.hideTip,
    itemTip: (node, it) => home.itemTip(node, tipLines(it)),
    clock: () => home.clock(Date.now() / 1000),
    say: (text) => { tell('You', 'chat', text, { you: true }); reply(); },
    kill: (name) => tell(name, 'death', 'was killed'),
  });
  // somebody says something now and then, or meets an end
  setInterval(() => {
    if (document.hidden) return;
    if (Math.random() < 0.85) tell(any([...online]), 'chat', any(SAY));
    else tell(any([...online]), 'death', any(DIE));
  }, 6500);
  return world;
}
