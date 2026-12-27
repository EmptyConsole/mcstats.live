// Moderation: what the mod sends when someone's flagged, who may see it, and what each plan allows.
import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { accountCookie, call, idCookie, makeServer, newKey, ORIGIN, viewerCookie } from '../helpers.js';

const STEVE = { uuid: '00000000-0000-4000-8000-0000000000aa', name: 'Steve' };
let n = 0;
const rewindId = () => (++n).toString(16).padStart(16, '0');
const events = (key, list) => SELF.fetch(`${ORIGIN}/api/ingest/moderation`, {
  method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ events: list }),
});
const bytes = (key, path, body) => SELF.fetch(`${ORIGIN}/api/ingest/rewind/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body });
const started = (id, extra = {}) => ({
  t: 'start', id, at: Date.now(), kind: 'anticheat', player: STEVE, source: 'grim', source_name: 'Grim', check: 'Reach', detail: '3.4 blocks', vl: 4,
  dimension: 'minecraft:overworld', origin: [1200, 64, -3408], ctx: { ping: 41, health: 18.5, mode: 'survival', brand: 'vanilla' }, ...extra,
});
const ended = (id, extra = {}) => ({ t: 'end', id, start: Date.now() - 10_000, end: Date.now(), ok: true, ...extra });
async function rewind(key, extra = {}) {
  const id = rewindId();
  expect((await events(key, [started(id, extra)])).status).toBe(200);
  expect((await bytes(key, `part?id=${id}&n=0`, new Uint8Array([1, 2, 3]))).status).toBe(200);
  expect((await events(key, [ended(id)])).status).toBe(200);
  return id;
}
const api = (s, path, cookie, body) => call(`/${s.slug}/api/${path}`, { cookie, ...(body && { method: 'POST', body }) });

describe('moderation', () => {
  let a, b, key, other, operator;
  beforeAll(async () => {
    a = await makeServer('mod-a');
    b = await makeServer('mod-b');
    key = await newKey(a);
    other = await newKey(b);
    operator = await accountCookie('operator@example.org');
  });

  it('keeps a flag with its recording, and shows it without saying where it was', async () => {
    const id = await rewind(key);
    await events(key, [{ t: 'flag', id, at: Date.now(), source: 'grim', source_name: 'Grim', check: 'KillAura', vl: 9, n: 3 }]);
    const list = await (await api(a, 'moderation', a.cookie)).json();
    expect(list.rows.find((r) => r.id === id)).toMatchObject({ name: 'Steve', check: 'Reach', flags: 4, vl: 9, status: 'ready', saved: false });
    expect(list.rows.find((r) => r.id === id).checks.sort()).toEqual(['KillAura', 'Reach']); // what it can be filtered by
    expect(list.plan).toMatchObject({ partner: false, max: 10, record_max: 0, keep_days: 7 });
    expect(list.settings).toMatchObject({ before: 5, after: 5, coords_hidden: true });
    const res = await api(a, `moderation/rewind/${id}`, a.cookie);
    const raw = await res.text();
    const one = JSON.parse(raw);
    expect(one.list.map((f) => f.check)).toEqual(['Reach', 'KillAura']);
    expect(one).toMatchObject({ parts: 1, dimension: 'minecraft:overworld', coords_hidden: true, ctx: { ping: 41, brand: 'vanilla' } });
    expect(one.origin).toBeUndefined();
    expect(raw).not.toContain('3408');
    // the recording itself, byte for byte
    const part = await api(a, `moderation/part/${id}/0`, a.cookie);
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([1, 2, 3]);
    // coordinates only once the server stops hiding them
    expect((await api(a, 'moderation/settings', a.cookie, { coords_hidden: false })).status).toBe(200);
    expect((await (await api(a, `moderation/rewind/${id}`, a.cookie)).json()).origin).toEqual([1200, 64, -3408]);
    await api(a, 'moderation/settings', a.cookie, { coords_hidden: true });
  });

  it('tags a player with their LuckPerms groups, and says what those may do', async () => {
    const s = await makeServer('mod-lp'), k = await newKey(s);
    const uuid = '00000000-0000-4000-8000-0000000000cc', who = { player: { uuid, name: 'Ann' } };
    const online = (group) => SELF.fetch(`${ORIGIN}/api/ingest/online`, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ players: [{ uuid, name: 'Ann', group }], groups: [{ id: 'vip', name: 'VIP', color: '#ffaa00' }, { id: 'default' }] }) });
    const get = async (id) => (await api(s, `moderation/rewind/${id}`, s.cookie)).json();
    const inList = async (id) => (await (await api(s, 'moderation', s.cookie)).json()).rows.find((r) => r.id === id).groups;
    // before the server has said any group there's none, and then it's the one they're in now
    const early = await rewind(k, who);
    expect(await inList(early)).toEqual([]);
    expect(await get(early)).toMatchObject({ groups: [], perms: null });
    await online('vip');
    expect(await inList(early)).toEqual([{ id: 'vip', name: 'VIP', color: '#ffaa00' }]);
    expect(await get(early)).toMatchObject({ groups: [{ id: 'vip' }], groups_then: false, perms: null, perms_need: '2.28.0' });
    // an older mod: the primary group, kept as it was
    const old = await rewind(k, who);
    await online('default');
    expect(await inList(old)).toMatchObject([{ id: 'vip' }]);
    expect(await inList(early)).toEqual([{ id: 'default' }]);
    expect((await get(old)).groups_then).toBe(true);
    // a newer one: every group, and what they may do, with what they inherit after it
    const id = await rewind(k, { ...who, ctx: { ping: 1, groups: ['VIP', 'builder', 7, 'bad id'] } });
    const perms = (list) => events(k, [{ t: 'groups', groups: list }]);
    expect((await perms([{ id: 'vip', parents: ['default'], perms: [{ p: 'essentials.fly' }, { p: 'grim.exempt', no: true, in: 'world=nether' }, { p: 5 }] },
      { id: 'default', parents: ['vip'], perms: [{ p: 'essentials.home' }], more: 3 }, { id: 'admin', perms: [{ p: '*' }] }, null])).status).toBe(200);
    const one = await get(id);
    expect(one.groups).toEqual([{ id: 'vip', name: 'VIP', color: '#ffaa00' }, { id: 'builder' }]);
    expect(one.perms).toEqual([
      { id: 'vip', name: 'VIP', color: '#ffaa00', own: true, parents: ['default'], perms: [{ p: 'essentials.fly' }, { p: 'grim.exempt', no: true, in: 'world=nether' }] },
      { id: 'default', own: false, parents: ['vip'], perms: [{ p: 'essentials.home' }], more: 3 },
    ]);
    // everyone who was on then has their primary group, for the tags over their heads; nobody else's is sent
    expect(one.around).toEqual({});
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (t, state) => {
      const t0 = Math.floor(Date.now() / 1000);
      state.storage.sql.exec('INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', uuid, t0 - 600, t0);
    });
    expect((await get(id)).around).toEqual({ [uuid]: { id: 'default' } });
    // the next replaces all of it
    await perms([{ id: 'vip', perms: [] }]);
    expect((await get(id)).perms).toEqual([{ id: 'vip', name: 'VIP', color: '#ffaa00', own: true, parents: [], perms: [] }]);
    // and it's nobody else's to see
    expect([401, 403]).toContain((await api(s, `moderation/rewind/${id}`, await viewerCookie(s))).status);
  });

  it('is only for those who moderate this server', async () => {
    const id = await rewind(key);
    const member = await idCookie(a, 'member-mod@example.org');
    await api(a, 'admin/roles', a.cookie, { email: 'member-mod@example.org', role: 'member' });
    for (const cookie of [undefined, await viewerCookie(a), b.cookie, member]) {
      for (const path of ['moderation', `moderation/rewind/${id}`, `moderation/part/${id}/0`, 'admin/staff']) {
        expect([401, 403]).toContain((await api(a, path, cookie)).status);
      }
      expect([401, 403]).toContain((await api(a, `moderation/rewind/${id}`, cookie, { verdict: 'clean' })).status);
    }
    // another server's admin asking their own server for it finds nothing
    expect((await api(b, `moderation/rewind/${id}`, b.cookie)).status).toBe(404);
    expect((await api(b, `moderation/part/${id}/0`, b.cookie)).status).toBe(404);
    // and another server's key can't add to it
    expect((await bytes(other, `part?id=${id}&n=1`, new Uint8Array([9]))).status).toBe(409);
    expect((await bytes('mcs_nope', `part?id=${id}&n=1`, new Uint8Array([9]))).status).toBe(401);
  });

  it('lets a mod review, and nothing else', async () => {
    const id = await rewind(key);
    const mod = await idCookie(a, 'amod@example.org');
    expect((await api(a, 'admin/roles', a.cookie, { email: 'amod@example.org', role: 'mod' })).status).toBe(200);
    const me = await (await api(a, 'me', mod)).json();
    expect(me).toMatchObject({ admin: false, moderate: true, super: false, perms: { liveview: false, liveview_op: false, admin: false, moderation: true } });
    const r = await (await api(a, `moderation/rewind/${id}`, mod, { verdict: 'cheating', note: 'Hits through a wall at 0:04', saved: true })).json();
    expect(r).toMatchObject({ verdict: 'cheating', verdict_by: 'amod@example.org', note: 'Hits through a wall at 0:04', saved: true, expires: null, can: { run: false } });
    // who decided it: an admin can see whose account it was, another mod only that it was someone else
    const other = await idCookie(a, 'second@example.org');
    await api(a, 'admin/roles', a.cookie, { email: 'second@example.org', role: 'mod' });
    expect((await (await api(a, `moderation/rewind/${id}`, other)).json())).toMatchObject({ verdict: 'cheating', verdict_by: null });
    expect((await (await api(a, `moderation/rewind/${id}`, a.cookie)).json()).verdict_by).toBe('amod@example.org');
    expect((await api(a, `moderation/rewind/${id}`, mod, { delete: true })).status).toBe(403);
    expect((await api(a, 'moderation/settings', mod, { on: false })).status).toBe(403);
    for (const path of ['admin?season=1', 'admin/roles', 'admin/server', 'liveview', 'admin/staff']) expect((await api(a, path, mod)).status).toBe(403);
    expect((await api(a, `moderation/rewind/${id}`, a.cookie, { delete: true })).status).toBe(200);
    expect((await api(a, `moderation/part/${id}/0`, a.cookie)).status).toBe(404);
  });

  it('gives staff by Minecraft name Moderation once their account is connected, and only that', async () => {
    const jane = await idCookie(a, 'jane@example.org');
    await api(a, 'admin/roles', a.cookie, { email: 'jane@example.org', role: 'member' });
    expect((await api(a, 'moderation', jane)).status).toBe(403);
    const r = await (await api(a, 'admin/staff', a.cookie, { name: 'JaneMod', level: 'admin' })).json();
    expect(r.staff).toMatchObject([{ name: 'JaneMod', level: 'admin', account: false }]);
    const stub = env.TENANT.get(env.TENANT.idFromName(a.id));
    const connect = (kind) => runInDurableObject(stub, (t, state) => {
      const uuid = `00000000-0000-${kind}000-8000-0000000000bb`;
      state.storage.sql.exec('INSERT OR REPLACE INTO players (uuid, name, first_seen) VALUES (?, ?, 1)', uuid, 'JaneMod');
      state.storage.sql.exec('INSERT OR REPLACE INTO player_accounts (uuid, name, email, requested_at, confirmed_at) VALUES (?, ?, ?, 1, 1)', uuid, 'JaneMod', 'jane@example.org');
      return t.staffChanged();
    });
    await connect(4);
    expect(await (await api(a, 'me', jane)).json()).toMatchObject({ admin: false, moderate: true, perms: { staff: 'admin', liveview: false } });
    expect((await api(a, 'moderation', jane)).status).toBe(200);
    expect((await api(a, 'moderation/settings', jane, { tell: false })).status).toBe(200);
    expect((await api(a, 'admin/roles', jane)).status).toBe(403);
    expect((await api(a, 'liveview', jane)).status).toBe(403);
    // what the mod is told: the name, its uuid and the level; never an email
    const told = await stub.moderationForMod();
    expect(told).toMatchObject({ type: 'moderation', before: 5, after: 5, record_max: 0, tell: false, flag: { who: 'all', cooldown: 3600 } });
    expect(JSON.stringify(told)).not.toContain('@');
    await api(a, 'admin/staff', a.cookie, { name: 'janemod', level: null });
    expect((await api(a, 'moderation', jane)).status).toBe(403);
    expect((await api(a, 'admin/staff', a.cookie, { name: 'not a name', level: 'mod' })).status).toBe(400);
  });

  it('doesn’t take a name for someone on a cracked server’s website', async () => {
    const c = await makeServer('mod-e');
    const kim = await idCookie(c, 'kim@example.org');
    await api(c, 'admin/roles', c.cookie, { email: 'kim@example.org', role: 'member' });
    await api(c, 'admin/staff', c.cookie, { name: 'KimMod', level: 'mod' });
    const stub = env.TENANT.get(env.TENANT.idFromName(c.id));
    await runInDurableObject(stub, (t, state) => {
      const uuid = '00000000-0000-3000-8000-0000000000cc'; // an offline-mode uuid: made from the name alone
      state.storage.sql.exec('INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, 1)', uuid, 'KimMod');
      state.storage.sql.exec('INSERT INTO player_accounts (uuid, name, email, requested_at, confirmed_at) VALUES (?, ?, ?, 1, 1)', uuid, 'KimMod', 'kim@example.org');
      state.storage.sql.exec("DELETE FROM cache");
      return t.staffChanged();
    });
    expect((await api(c, 'moderation', kim)).status).toBe(403);
    expect((await stub.moderationForMod()).staff).toMatchObject([{ n: 'KimMod', l: 'mod' }]); // in game the name still counts
    await api(c, 'admin/roles', c.cookie, { email: 'kim@example.org', role: 'mod' });
    expect((await api(c, 'moderation', kim)).status).toBe(200);
  });

  it('keeps longer rewinds and recording players for partners, which only operators make', async () => {
    expect((await api(b, 'moderation/settings', b.cookie, { before: 10, after: 60 })).status).toBe(400);
    expect((await api(b, 'moderation/record', b.cookie, { player: 'Steve', minutes: 5 })).status).toBe(403);
    const id = rewindId();
    expect((await (await events(other, [started(id, { kind: 'record' })])).json()).refused).toEqual([id]);
    const tier = (tier, cookie = operator) => call('/api/internal/servers', { method: 'POST', cookie, body: { id: b.id, tier } });
    expect((await tier('partner', b.cookie)).status).toBe(403);
    expect((await tier('partner')).status).toBe(200);
    const s = await (await api(b, 'moderation/settings', b.cookie, { before: 0, after: 120 })).json();
    expect(s.settings).toMatchObject({ before: 0, after: 120 });
    expect((await api(b, 'moderation/settings', b.cookie, { before: 61, after: 60 })).status).toBe(400);
    expect((await api(b, 'moderation/record', b.cookie, { player: 'Steve', minutes: 16 })).status).toBe(400);
    expect((await api(b, 'moderation/record', b.cookie, { player: 'Steve', minutes: 15 })).status).toBe(503); // no mod connected here
    expect((await (await events(other, [started(id, { kind: 'record' })])).json()).refused).toEqual([]);
    // back to Basic: the setting stays but no longer counts
    await tier('basic');
    expect((await (await api(b, 'moderation', b.cookie)).json()).settings).toMatchObject({ before: 5, after: 5 });
  });

  it('holds a recording to its size, and counts a repeated piece once', async () => {
    const id = rewindId();
    await events(key, [started(id)]);
    const mb = new Uint8Array(1_400_000);
    for (let i = 0; i < 8; i++) expect((await bytes(key, `part?id=${id}&n=${i}`, mb)).status).toBe(200);
    expect((await bytes(key, `part?id=${id}&n=7`, mb)).status).toBe(200); // the same one again
    expect((await bytes(key, `part?id=${id}&n=8`, mb)).status).toBe(409); // past 12 MB
    expect((await bytes(key, `part?id=${id}&n=8`, new Uint8Array(1_600_000))).status).toBe(413);
    await events(key, [ended(id, { ok: false, why: 'too big' })]);
    expect((await bytes(key, `part?id=${id}&n=8`, new Uint8Array(3))).status).toBe(409); // it's over
  });

  it('keeps what rewinds are drawn with for as long as one needs it', async () => {
    const data = new TextEncoder().encode('{"textures":{}}');
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const name = `${hash}.json`;
    expect((await bytes(key, `asset?name=${name}`, data)).status).toBe(409); // nothing asked for it
    const [one, two] = [await rewind(key), await rewind(key)];
    const need = (id) => bytes(key, 'needs', JSON.stringify({ id, names: [name, 'nonsense'] })).then((r) => r.json());
    expect((await need(one)).missing).toEqual([name]);
    expect((await bytes(key, `asset?name=${name}`, new TextEncoder().encode('something else'))).status).toBe(400);
    expect((await bytes(key, `asset?name=${name}`, data)).status).toBe(200);
    expect((await need(two)).missing).toEqual([]);
    expect(await (await api(a, `moderation/assets/${name}`, a.cookie)).text()).toBe('{"textures":{}}');
    await api(a, `moderation/rewind/${one}`, a.cookie, { delete: true });
    expect((await api(a, `moderation/assets/${name}`, a.cookie)).status).toBe(200);
    await api(a, `moderation/rewind/${two}`, a.cookie, { delete: true });
    expect((await api(a, `moderation/assets/${name}`, a.cookie)).status).toBe(404);
  });

  it('lets go of old rewinds and of the oldest past the most it keeps, never of saved ones', async () => {
    const c = await makeServer('mod-c');
    const k = await newKey(c);
    const saved = await rewind(k), old = await rewind(k), fresh = await rewind(k);
    await api(c, `moderation/rewind/${saved}`, c.cookie, { saved: true });
    const stub = env.TENANT.get(env.TENANT.idFromName(c.id));
    await runInDurableObject(stub, (_t, state) => {
      state.storage.sql.exec('UPDATE rewinds SET at_ms = at_ms - 8 * 86400000 WHERE id IN (?, ?)', saved, old);
    });
    await events(k, Array.from({ length: 52 }, (_, i) => started(rewindId(), { at: Date.now() + 1000 + i })));
    const { rows } = await (await api(c, 'moderation', c.cookie)).json();
    expect(rows).toHaveLength(50);
    expect(rows.some((r) => r.id === saved)).toBe(true);
    expect(rows.some((r) => r.id === old || r.id === fresh)).toBe(false);
  });

  it('takes nothing while it’s switched off', async () => {
    const c = await makeServer('mod-d');
    const k = await newKey(c);
    await api(c, 'moderation/settings', c.cookie, { on: false });
    const id = rewindId();
    expect((await (await events(k, [started(id)])).json()).refused).toEqual([id]);
    expect((await bytes(k, `part?id=${id}&n=0`, new Uint8Array([1]))).status).toBe(409);
  });

  it('checks the lines it’s told to look for in the console', async () => {
    const set = (patterns) => api(a, 'moderation/settings', a.cookie, { patterns });
    expect((await set(['{player} failed {check} (x{vl})'])).status).toBe(200);
    for (const bad of [['{player}'], ['someone cheated'], ['{player} {player} failed'], [`{player} ${'x'.repeat(200)}`]]) expect((await set(bad)).status).toBe(400);
  });
});
