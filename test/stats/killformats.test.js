// A server's own kill and death messages (src/stats/killformats.js): formats with placeholders that turn what a plugin says into deaths,
// from what the server itself says and nothing a player can send.
import { describe, expect, it } from 'vitest';
import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, chatEvent, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { cleanFormat, readOld } from '../../src/stats/killformats.js';
import { migrate } from '../../src/core/schema.js';

const KILL = '☠ {subject} was slain by {killer} using {weapon}';
const uuid = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const nobody = { kind: 'system', name: null, uuid: null };
const said = (text, extra) => chatEvent(text, { ...nobody, ...extra });
const act = (s, body, cookie = s.cookie) => call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie, body });
const state = async (s) => (await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json()).kill_formats;
const log = async (s) => (await (await call(`/${s.slug}/api/chat?limit=200`, { cookie: s.cookie })).json()).messages;
const combat = async (s) => {
  const d = await (await call(`/${s.slug}/api/combat`, { cookie: s.cookie })).json();
  return d.rows.map((r) => Object.fromEntries(d.cols.map((c, i) => [c, r[i]])));
};
const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));

// a server whose players are known, with a sword in Alex's hand
async function setup(slug) {
  const s = await makeServer(slug, { linked: false });
  const key = await newKey(s);
  const players = [{ uuid: uuid(1), name: 'Steve' }, { uuid: uuid(2), name: 'Alex' }, { uuid: uuid(3), name: '_xX_Builder_Xx' }];
  expect((await upload(key, null, { path: '/api/ingest/online', body: { players } })).status).toBe(200);
  await runInDurableObject(tenant(s), (_, ctx) => {
    for (const p of players) ctx.storage.sql.exec('INSERT OR IGNORE INTO players (uuid, name, first_seen) VALUES (?, ?, 1)', p.uuid, p.name);
  });
  const tip = [[{ t: 'Heavens Grace', c: '#ff55ff' }], [{ t: 'Sharpness V', c: '#aaaaaa' }]];
  const sword = { id: 'netherite_sword', name: 'ʜᴇᴀᴠᴇɴs ɢʀᴀᴄᴇ', glint: true, tip };
  const gear = { players: [{ name: 'Alex', uuid: uuid(2), ts: Date.now(), armor: {}, items: [sword] }] };
  expect((await upload(key, null, { path: '/api/ingest/gear', body: gear })).status).toBe(200);
  return { ...s, key, tip };
}

describe('what a format may be', () => {
  it('goes by its placeholders for whether it’s a kill or a death', () => {
    expect(cleanFormat({ format: KILL })).toEqual({ format: KILL, type: 'kill' });
    expect(cleanFormat({ format: ' ☠  {subject} fell ' })).toEqual({ format: '☠ {subject} fell', type: 'death' });
    expect(cleanFormat({ format: '{subject} was eaten by {killer}', type: 'death' })).toMatchObject({ type: 'death' });
  });
  it('says what’s wrong with one that can’t be read', () => {
    for (const [format, why, type] of [
      ['', /Write the message/], ['☠ {killer} did it', /\{subject\}/], ['{subject} {killer}', /between two/], ['☠ {subject} !', /not only placeholders/],
      ['{subject} met {subject}', /once/], ['{subject} met {player}', /\{player\} isn’t a placeholder/], ['{subject} fell over', /needs \{killer\}/, 'kill'],
      [`{subject} ${'a'.repeat(200)}`, /At most 200/], ['{subject} fell over', /a kill or a death/, 'draw'],
    ]) expect(cleanFormat({ format, type }), format).toMatch(why);
  });
});

describe('kills and deaths in a server’s own words', () => {
  it('reads what the server says as a kill, with its weapon, and counts it', async () => {
    const s = await setup('kf-kill');
    expect((await act(s, { action: 'format.add', format: KILL })).status).toBe(200);
    const text = '☠ _xX_Builder_Xx was slain by alex using [heavens grace]';
    expect((await upload(s.key, [said(text)])).status).toBe(200);
    const [m] = await log(s);
    expect(m).toMatchObject({ kind: 'death', text, name: '_xX_Builder_Xx', uuid: uuid(3), killer: 'Alex' });
    expect(m.rich.map((p) => p.t).join('')).toBe(text);
    expect(m.rich.filter((p) => p.p)).toEqual([{ t: '_xX_Builder_Xx', p: '_xX_Builder_Xx' }, { t: 'alex', p: 'Alex' }]);
    // the weapon as the killer's profile has it, whatever letters its name is in
    expect(m.rich.filter((p) => p.w)).toEqual([{ t: '[', c: '#ff55ff', w: 1, i: s.tip }, { t: 'heavens grace', c: '#ff55ff', w: 1 }, { t: ']', c: '#ff55ff', w: 1 }]);
    expect(await combat(s)).toMatchObject([{ victim: '_xX_Builder_Xx', killer: 'Alex', cause: 'melee', weapon: 'heavens grace', item: 'netherite_sword' }]);
    expect(await state(s)).toMatchObject([{ format: KILL, type: 'kill', matches: 1, reading: false }]);
  });

  it('a weapon that wasn’t found is filled in when its killer next carries it', async () => {
    const s = await setup('kf-late');
    await act(s, { action: 'format.add', format: KILL });
    const text = '☠ Steve was slain by Alex using [Eclipse]';
    await upload(s.key, [said(text)]);
    const weapon = async () => (await log(s))[0].rich.filter((p) => p.w);
    expect(await weapon()).toEqual([{ t: '[', w: 1 }, { t: 'Eclipse', w: 1 }, { t: ']', w: 1 }]);
    const tip = [[{ t: 'Eclipse', c: '#55ffff' }], [{ t: 'Looting III' }]];
    const carry = (name, n) => upload(s.key, null, { path: '/api/ingest/gear', body: { players: [{ name, uuid: uuid(n), ts: Date.now() + 1000, armor: {}, mainhand: { id: 'netherite_axe', name: 'Eclipse', tip } }] } });
    await carry('Steve', 1); // (not theirs)
    expect((await weapon())[0].i).toBeUndefined();
    expect((await carry('Alex', 2)).status).toBe(200);
    expect(await weapon()).toEqual([{ t: '[', c: '#55ffff', w: 1, i: tip }, { t: 'Eclipse', c: '#55ffff', w: 1 }, { t: ']', c: '#55ffff', w: 1 }]);
    expect((await log(s))[0]).toMatchObject({ text, killer: 'Alex' });
    expect(await combat(s)).toMatchObject([{ weapon: 'Eclipse', item: 'netherite_axe' }]);
  });

  it('never reads what a player sends', async () => {
    const s = await setup('kf-fake');
    await act(s, { action: 'format.add', format: KILL });
    await act(s, { action: 'format.add', format: '{subject} was beaten by {killer}' });
    const fake = '☠ Steve was slain by Alex using [heavens grace]';
    await upload(s.key, [
      ...['chat', 'say', 'emote', 'server'].map((kind) => chatEvent(fake, { kind })),
      chatEvent(fake, { via: 'web' }), said(fake, { via: 'discord' }), said(fake, { via: 'admin' }),
      // what a chat plugin says for a player has more on the line than the format
      said(`Steve: ${fake}`), said(`${fake} lol`), said('Steve » Steve was beaten by Alex'), said('<Steve> Steve was beaten by Alex'),
    ]);
    expect((await log(s)).filter((m) => m.kind === 'death')).toEqual([]);
    expect(await combat(s)).toEqual([]);
  });

  it('a creature’s kill is a death, and a line that names nobody known is left alone', async () => {
    const s = await setup('kf-mob');
    await act(s, { action: 'format.add', format: '☠ {subject} was slain by {killer}' });
    await act(s, { action: 'format.add', format: KILL });
    await act(s, { action: 'format.add', format: '☠ {subject} ran out of hearts.' });
    await upload(s.key, [
      said('☠ Steve was slain by Zombie Villager'), said('☠\uFE0F Alex was slain by Steve using Bow'), said('☠ Alex ran out of hearts.'),
      said('☠ Steve was slain by Steve'), said('☠ Nobody_Here was slain by Alex'), said('☠ Steve was slain by ??? the 3rd'), said('☠ Steve is gone for 7 days.'),
    ]);
    expect((await combat(s)).map((d) => [d.victim, d.killer, d.mob, d.weapon])).toEqual([
      ['Steve', null, 'zombie_villager', null], ['Alex', 'Steve', null, 'Bow'], ['Alex', null, null, null], ['Steve', null, null, null]]);
    expect((await log(s)).filter((m) => m.kind === 'system').map((m) => m.text)).toEqual([
      '☠ Nobody_Here was slain by Alex', '☠ Steve was slain by ??? the 3rd', '☠ Steve is gone for 7 days.']);
  });

  it('a death the game says too is counted once, whichever comes first', async () => {
    const s = await setup('kf-twice');
    await act(s, { action: 'format.add', format: KILL });
    const game = (ts) => chatEvent('Steve was slain by Alex', { kind: 'death', ts, rich: [{ t: 'Steve', p: 'Steve' }, { t: ' was slain by ' }, { t: 'Alex', p: 'Alex' }] });
    const plugin = (ts) => said('☠ Steve was slain by Alex using Bow', { ts });
    const now = Date.now() - 60_000;
    await upload(s.key, [plugin(now), game(now + 100)]); // in one upload
    await upload(s.key, [game(now + 10_000)]);
    await upload(s.key, [plugin(now + 10_500)]); // the game first
    await upload(s.key, [plugin(now + 20_000)]);
    expect((await combat(s)).length).toBe(3);
    await upload(s.key, [game(now + 20_500)]); // the plugin first
    expect((await combat(s)).length).toBe(3);
    expect((await log(s)).filter((m) => m.kind === 'system').length).toBe(3);
    await upload(s.key, [plugin(now + 40_000)]); // and one of its own
    expect((await combat(s)).length).toBe(4);
  });

  it('goes back over the log, and taking the format away puts the lines back', async () => {
    const s = await setup('kf-old');
    const text = '☠ Steve was slain by Alex using [heavens grace]';
    await upload(s.key, [said(text), said('☠ Steve fell over'), chatEvent(text)]);
    expect(await combat(s)).toEqual([]);
    expect(await (await act(s, { action: 'format.add', format: KILL })).json()).toMatchObject({ ok: true, read: 1, more: false });
    expect((await combat(s)).length).toBe(1);
    expect((await log(s)).map((m) => m.kind)).toEqual(['death', 'system', 'chat']);
    const [f] = await state(s);
    expect(await (await act(s, { action: 'format.delete', id: f.id })).json()).toMatchObject({ ok: true, back: 1 });
    expect(await combat(s)).toEqual([]);
    expect((await log(s))[0]).toMatchObject({ kind: 'system', text, name: null, uuid: null, rich: null });
    expect(await state(s)).toEqual([]);
  });

  it('a long log is read a part at a time, every minute', async () => {
    const s = await setup('kf-long');
    await runInDurableObject(tenant(s), (_, ctx) => {
      const sql = ctx.storage.sql;
      for (const id of [5, 300_000, 900_000, 5_000_000]) sql.exec("INSERT INTO chat (id, event_id, ts_ms, kind, text, backend) VALUES (?, ?, ?, 'system', '☠ Steve was slain by Alex using Bow', '')", id, `old-${id}`, Date.now() - 1_000_000 + id);
    });
    await runInDurableObject(tenant(s), async (o, ctx) => {
      ctx.storage.sql.exec("INSERT INTO kill_formats (format, type, created_at, todo) VALUES (?, 'kill', 1, 5000000)", KILL);
      expect(await readOld(o.db, { lines: 1, parts: 2, most: 10 })).toEqual({ read: 2, more: true });
    });
    expect(await state(s)).toMatchObject([{ matches: 2, reading: true }]);
    await runDurableObjectAlarm(tenant(s));
    expect(await state(s)).toMatchObject([{ matches: 4, reading: false }]);
    expect((await combat(s)).length).toBe(4);
  });

  it('is for the server’s admins', async () => {
    const s = await setup('kf-who');
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'kf-member@example.org', role: 'member' } });
    for (const cookie of [await accountCookie('kf-member@example.org'), await viewerCookie(s)]) {
      expect((await act(s, { action: 'format.add', format: KILL }, cookie)).status).toBe(403);
      expect((await act(s, { action: 'format.delete', id: 1 }, cookie)).status).toBe(403);
    }
    expect((await act(s, { action: 'format.add', format: '{subject}' })).status).toBe(400);
    expect((await act(s, { action: 'format.add', format: KILL })).status).toBe(200);
    expect((await act(s, { action: 'format.add', format: KILL })).status).toBe(400); // there already
  });

  it('one network has its first put in, which goes through its log', async () => {
    for (const [slug, has] of [['pcsmp', 1], ['kf-other', 0]]) {
      const s = await setup(slug);
      await runInDurableObject(tenant(s), (_, ctx) => {
        const sql = ctx.storage.sql;
        sql.exec('DELETE FROM kill_formats');
        sql.exec("UPDATE _meta SET value = '32' WHERE key = 'schema_version'");
        migrate(ctx.storage);
        migrate(ctx.storage);
      });
      expect((await state(s)).map((f) => [f.format, f.type])).toEqual(has ? expect.arrayContaining([[KILL, 'kill'], ['☠ {subject} was slain by {killer}', 'kill'], ['☠ {subject} drowned', 'death']]) : []);
      if (!has) continue;
      expect((await state(s)).length).toBe(27);
      // each of its messages is read by the wording meant for it, and its "out of hearts" line isn't a second death
      const lines = [
        ['was slain by Alex', 'Alex'], ['was slain by Alex using [heavens grace]', 'Alex', 'heavens grace'], ['was slain by Piglin Brute', null, null, 'piglin_brute'],
        ['was smashed by Alex with [ᴠᴏʟᴛᴀɢᴇ]', 'Alex', 'ᴠᴏʟᴛᴀɢᴇ'], ['was blown up by NotSeenYet', 'NotSeenYet'], ['tried to swim in lava to escape Alex', 'Alex'],
        ['tried to swim in lava'], ['hit the ground too hard while trying to escape Enderman', null, null, 'enderman'], ['was killed by [Intentional Game Design]'],
        ['was doomed to fall'], ['was skewered by a falling stalactite'],
      ];
      await upload(s.key, [...lines.map(([t]) => said(`☠ Steve ${t}`)), said('☠ Steve ran out of hearts and is gone for 7 days.')]);
      const rows = await runInDurableObject(tenant(s), (_, ctx) => ctx.storage.sql.exec(
        'SELECT c.text, d.killer, d.weapon, d.mob FROM deaths d JOIN chat c ON c.id = d.id').toArray());
      expect(new Map(rows.map((r) => [r.text, [r.killer, r.weapon, r.mob]])))
        .toEqual(new Map(lines.map(([t, k = null, w = null, m = null]) => [`☠ Steve ${t}`, [k, w, m]])));
    }
  });
});
