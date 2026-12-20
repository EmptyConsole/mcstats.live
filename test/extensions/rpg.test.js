// The MMOCore extension's data (public/extensions/mmocore/server.js) and custom items from the server's resource pack (src/stats/pack.js): what the
// mod sends with its gear reports, what's kept, and who can read it.
import { describe, expect, it } from 'vitest';
import { call, idCookie, makeServer, newKey, upload, viewerCookie } from '../helpers.js';

const UUID = '00000000-0000-4000-8000-0000000000a1';
const hex = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
// the smallest PNG-looking file: the signature and an IHDR header is all the Worker checks
const png = (seed) => {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b[39] = seed;
  return b;
};

function report(ts, rpg, extra = {}) {
  return {
    players: [{
      uuid: UUID, name: 'Mage_Ann', ts,
      armor: { chest: { id: 'leather_chestplate', asset: 'mystic:robe', look: { wear: [{ layer: 'humanoid', tex: extra.wear, dye: true }] } } },
      mainhand: { id: 'stick', name: 'Ember Staff', mmo: { type: 'STAFF', id: 'EMBER_STAFF', tier: 'RARE' }, look: { layers: [extra.layer, 'mc:item/stick', 'bogus'], hand: 'handheld' } },
      items: [],
      rpg,
    }],
  };
}

const profile = (level, mining) => ({
  src: 'mmocore', level, exp: 120.5, next: 900, pct: 13.4,
  class: { id: 'MAGE', name: '§bMage', color: '#55FFFF', icon: 'minecraft:blaze_rod', max: 100 },
  mana_name: 'Mana', res: { health: 40, mana: 150, stamina: 100 },
  points: { skill: 2, attribute: 1 },
  attrs: [{ id: 'intelligence', name: 'Intelligence', v: 14, spent: 10, max: 40 }],
  profs: [{ id: 'mining', name: 'Mining', level: mining, pct: 40 }],
  stats: { max_mana: 150, magic_damage: 12.5, 'bad key!': 3 },
  skills: [{ slot: 1, id: 'FIREBALL', name: 'Fireball', level: 3 }],
  guild: { name: 'Dragons', tag: 'DRG' }, party: ['Alex'],
  extra: [{ label: 'Coins', value: '1,234' }],
  money: [
    { id: 'balance', name: 'Balance', v: level * 100.5, t: `${level * 100.5}` },
    { id: 'bank', name: 'Bank', v: 1000000, t: '1,000,000', bank: { account: '§6Gold Account', level: 3, limit: 5000000, space: 4000000, progress: 20, interest: '3h 12m', upgrade: 250000 } },
    { id: 'c1', name: 'Net worth', v: 5, total: false },
    { id: 'BAD ID', name: 'x', v: 1 },
  ],
  collections: {
    cats: [
      { id: 'mining', items: [{ id: 'diamond', name: '§bDiamond', l: 4, a: 1340, n: 2500, p: 53.6, m: 9 }, { id: 'coal', l: 9, a: 99999, m: 9 }, { id: 'Bad!', l: 1 }] },
      { id: 'farming', items: [{ id: 'wheat', l: 2, a: 300 + level, n: 500, p: 60, m: 9 }] },
    ],
    tiers: 15, started: 3, maxed: 1, total: 82, rank: 7,
  },
});

describe('MMOCore extension and custom items', () => {
  it('keeps each player’s RPG profile and a history of level-ups, read only where the extension is on', async () => {
    const s = await makeServer('rpg-a');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    const t = Date.now();
    expect((await upload(key, null, { path: '/api/ingest/gear', body: report(t - 120_000, profile(9, 3)) })).status).toBe(200);
    expect((await upload(key, null, { path: '/api/ingest/gear', body: report(t - 60_000, profile(9, 3)) })).status).toBe(200); // nothing changed
    expect((await upload(key, null, { path: '/api/ingest/gear', body: report(t, profile(10, 4)) })).status).toBe(200);

    // off: the routes aren't there
    expect((await call(`/${s.slug}/api/rpg/player?name=Mage_Ann`, { cookie: viewer })).status).toBe(404);
    expect((await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extensions: ['mmocore'] } })).status).toBe(200);

    const one = await (await call(`/${s.slug}/api/rpg/player?name=Mage_Ann`, { cookie: viewer })).json();
    expect(one.rpg).toMatchObject({ level: 10, class: { id: 'mage', name: 'Mage', color: '#55ffff', icon: 'blaze_rod' }, guild: { name: 'Dragons' } });
    expect(one.rpg.stats).toEqual({ max_mana: 150, magic_damage: 12.5 });
    expect(one.history.map((h) => h[1])).toEqual([9, 10]);
    expect(one.history[1][3]).toEqual({ mining: 4 });

    const all = await (await call(`/${s.slug}/api/rpg/summary`, { cookie: viewer })).json();
    expect(all.players).toEqual([expect.objectContaining({ name: 'Mage_Ann', level: 10, class: 'mage', guild: 'Dragons' })]);
    expect(all.classes.mage).toMatchObject({ name: 'Mage', icon: 'blaze_rod' });
    expect(all.recent).toEqual([expect.objectContaining({ name: 'Mage_Ann', level: [9, 10], profs: [['mining', 4]] })]);
    expect(all.guilds).toEqual([{ name: 'Dragons', tag: 'DRG', members: 1, level: 10 }]);
    // guild tags for after players' names
    expect((await (await call(`/${s.slug}/api/rpg/tags`, { cookie: viewer })).json()).tags).toEqual({ Mage_Ann: { tag: 'DRG', guild: 'Dragons' } });
    // money (mod 2.9.0): kept as sent, minus what doesn't check out; by the hour for their page, by player for the boards
    expect(one.rpg.money.map((c) => c.id)).toEqual(['balance', 'bank', 'c1']);
    expect(one.rpg.money[1].bank).toEqual({ account: 'Gold Account', level: 3, limit: 5000000, space: 4000000, progress: 20, interest: '3h 12m', upgrade: 250000 });
    expect(one.money.length).toBeGreaterThan(0);
    expect(one.money.at(-1)[1]).toEqual({ balance: 1005, bank: 1000000, c1: 5 });
    expect(all.players[0].money).toEqual({ balance: 1005, bank: 1000000, c1: 5 });
    expect(one.ranks).toEqual({ balance: [1, 1], bank: [1, 1], c1: [1, 1], total: [1, 1] });
    // collections (mod 2.9.0): kept as sent, minus what doesn't check out; amounts and tiers for the boards
    expect(one.rpg.collections.cats[0].items.map((x) => x.id)).toEqual(['diamond', 'coal']);
    expect(one.rpg.collections.cats[0].items[0]).toEqual({ id: 'diamond', name: 'Diamond', l: 4, a: 1340, n: 2500, p: 53.6, m: 9 });
    expect(one.rpg.collections).toMatchObject({ tiers: 15, maxed: 1, total: 82, rank: 7 });
    expect(all.players[0]).toMatchObject({ coll: { diamond: 1340, coal: 99999, wheat: 310 }, tiers: 15, profsum: 4 });
    expect(all.collections).toEqual([{ id: 'mining', items: [{ id: 'diamond', name: 'Diamond' }, { id: 'coal' }] }, { id: 'farming', items: [{ id: 'wheat' }] }]);
    expect(all.money).toEqual({ balance: { name: 'Balance' }, bank: { name: 'Bank' }, c1: { name: 'Net worth', total: false } });

    // its settings: text and choices are checked, and what's set reaches the page
    const set = async (o) => call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extension_options: { mmocore: o } } });
    for (const bad of [{ tab: 'x'.repeat(17) }, { profile: 'huge' }, { keystats: 'attack damage!' }, { stamina: 3 }, { noequip: 'yes' }]) expect((await set(bad)).status, JSON.stringify(bad)).toBe(400);
    const opts = (await (await set({ tab: '  Classes ', profile: 'full', keystats: 'magic_damage,  max_mana', noequip: true })).json()).extension_options;
    const val = (k) => opts.find((o) => o.extension === 'mmocore' && o.key === k).value;
    expect([val('tab'), val('profile'), val('keystats'), val('noequip'), val('stellium')]).toEqual(['Classes', 'full', 'magic_damage, max_mana', true, '']);
    expect(opts.find((o) => o.key === 'profile')).toMatchObject({ type: 'choice', section: 'Player pages', choices: [['short', 'Short'], ['full', 'Everything']] });
    expect(await (await call(`/${s.slug}`, { cookie: viewer })).text()).toContain('"tab":"Classes"');
    // how amounts read in each place: as Amounts (blank), short or full, in a fold under it, by page
    expect((await set({ format_card: 'huge' })).status).toBe(400);
    const placed = (await (await set({ format: 'short', format_card: 'full' })).json()).extension_options;
    expect(placed.find((o) => o.key === 'format_card')).toMatchObject({ under: 'format', page: 'player', value: 'full', choices: [['', 'Default'], ['short', 'Short'], ['full', 'Full']] });
    expect(placed.find((o) => o.key === 'format')).toMatchObject({ link: 'amounts' });
    expect(placed.find((o) => o.key === 'format_tiles').value).toBe('');

    // leaving out money takes it out of both
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extension_options: { mmocore: { nomoney: true } } } });
    const noMoney = await (await call(`/${s.slug}/api/rpg/player?name=Mage_Ann`, { cookie: viewer })).json();
    expect([noMoney.rpg.money, noMoney.money]).toEqual([undefined, []]);
    expect((await (await call(`/${s.slug}/api/rpg/summary`, { cookie: viewer })).json()).money).toBeUndefined();

    // guild tags off around the site: none sent, unless the chat log still wants them (its badge or its colors)
    const tagsNow = async () => (await (await call(`/${s.slug}/api/rpg/tags`, { cookie: viewer })).json()).tags;
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extension_options: { mmocore: { notags: true } } } });
    expect(await tagsNow()).toEqual({});
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extension_options: { mmocore: { notags: true, chatcolor: true } } } });
    expect(await tagsNow()).toEqual({ Mage_Ann: { tag: 'DRG', guild: 'Dragons' } });
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extension_options: { mmocore: { noguilds: true, chatbadge: true } } } });
    expect(await tagsNow()).toEqual({});

    // the options: no guilds anywhere, then no RPG tab
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extension_options: { mmocore: { noguilds: true } } } });
    expect((await (await call(`/${s.slug}/api/rpg/player?name=Mage_Ann`, { cookie: viewer })).json()).rpg.guild).toBeUndefined();
    expect((await (await call(`/${s.slug}/api/rpg/summary`, { cookie: viewer })).json()).guilds).toBeUndefined();
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extension_options: { mmocore: { notab: true } } } });
    expect((await call(`/${s.slug}/api/rpg/summary`, { cookie: viewer })).status).toBe(404);

    // not for another server
    const b = await makeServer('rpg-b');
    expect((await call(`/${s.slug}/api/rpg/player?name=Mage_Ann`, { cookie: await idCookie(b, b.owner) })).status).toBe(401);
  });

  it('asks for the resource pack’s files it doesn’t have, takes only files that match their name, and serves them', async () => {
    const s = await makeServer('rpg-pack');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    const layer = png(1), wear = png(2);
    const [layerKey, wearKey] = [await hex(layer), await hex(wear)];

    const res = await upload(key, null, { path: '/api/ingest/gear', body: report(Date.now(), null, { layer: layerKey, wear: wearKey }) });
    const first = await res.json();
    expect(first.need.sort()).toEqual([layerKey, wearKey].sort());

    // the look is kept without what didn't check out
    const player = await (await call(`/${s.slug}/api/player/${UUID}`, { cookie: viewer })).json();
    expect(player.gear.mainhand.look).toEqual({ layers: [layerKey, 'mc:item/stick'], hand: 'handheld' });
    expect(player.gear.mainhand.mmo).toEqual({ type: 'STAFF', id: 'EMBER_STAFF', tier: 'RARE' });
    expect(player.gear.armor.chest.look.wear).toEqual([{ layer: 'humanoid', tex: wearKey, dye: true }]);

    const model = new TextEncoder().encode(JSON.stringify({ elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { north: { texture: layerKey, uv: [0, 0, 16, 16] } } }], display: { head: { scale: [1.6, 1.6, 1.6] } } }));
    const put = await upload(key, null, {
      path: '/api/ingest/pack',
      body: { assets: [
        { key: layerKey, type: 'png', data: b64(layer) },
        { key: wearKey, type: 'png', data: b64(png(3)) }, // not the file its name says
        { key: await hex(model), type: 'json', data: b64(model) },
      ] },
    });
    expect(await put.json()).toEqual({ stored: 2, refused: 1 });
    const again = await (await upload(key, null, { path: '/api/ingest/gear', body: report(Date.now(), null, { layer: layerKey, wear: wearKey }) })).json();
    expect(again.need).toEqual([wearKey]);
    // a model it has asks for the textures it uses that didn't come with it
    const tex = png(4);
    const withTex = new TextEncoder().encode(JSON.stringify({ elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: await hex(tex) } } }] }));
    await upload(key, null, { path: '/api/ingest/pack', body: { assets: [{ key: await hex(withTex), type: 'json', data: b64(withTex) }] } });
    const body = report(Date.now(), null, { layer: layerKey, wear: wearKey });
    body.players[0].mainhand.look = { model: await hex(withTex) };
    expect((await (await upload(key, null, { path: '/api/ingest/gear', body })).json()).need.sort()).toEqual([wearKey, await hex(tex)].sort());

    const got = await call(`/${s.slug}/api/pack/${layerKey}`, { cookie: viewer });
    expect(got.status).toBe(200);
    expect(got.headers.get('Content-Type')).toBe('image/png');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(layer);
    const m = await (await call(`/${s.slug}/api/pack/${await hex(model)}`, { cookie: viewer })).json();
    expect(m.elements[0].faces.north.texture).toBe(layerKey);
    expect(m.display.head.scale).toEqual([1.6, 1.6, 1.6]);
    // only for those who can see the server
    expect((await call(`/${s.slug}/api/pack/${layerKey}`)).status).toBe(401);
    expect((await call(`/${s.slug}/api/pack/${'0'.repeat(40)}`, { cookie: viewer })).status).toBe(404);
  });
});
