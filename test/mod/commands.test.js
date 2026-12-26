// Admin → Mod and commands (src/mod/commands.js): which /mcstats commands are switched off, who may change that,
// what the mod is told over its connection, and what the server's pages are told.
import { describe, expect, it } from 'vitest';
import { accountCookie, call, makeServer, newKey, viewerCookie } from '../helpers.js';
import { modVersionOf } from '../../src/mod/commands.js';
import { MOD } from '../../src/mod/modinfo.gen.js';

const settings = (server, cookie, body) => call(`/${server.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, body });
const invite = async (server, email, role) => {
  expect((await call(`/api/site/servers/${server.slug}/invite`, { method: 'POST', cookie: server.cookie, body: { email, role } })).status).toBe(200);
  return accountCookie(email);
};
// What the page is told about its server (window.MCS, src/index.js).
const pageConfig = async (server, cookie) => JSON.parse((await (await call(`/${server.slug}`, { cookie })).text()).match(/window\.MCS=(\{.*?\});<\/script>/)[1]);
// The mod's web chat connection, with everything it's sent kept in order.
async function modSocket(server, agent = 'mcstats-chat/2.4.0 (Minecraft 26.2)') {
  const key = await newKey(server);
  const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': agent } });
  expect(res.status).toBe(101);
  const got = [];
  let wake = null;
  res.webSocket.addEventListener('message', (e) => {
    try { got.push(JSON.parse(e.data)); } catch { /* pong */ }
    wake?.();
  });
  res.webSocket.accept();
  const next = async (type) => {
    for (let i = 0; i < 200; i++) {
      const at = got.findIndex((m) => m.type === type);
      if (at >= 0) return got.splice(at, 1)[0];
      await new Promise((resolve) => { wake = resolve; setTimeout(resolve, 10); });
    }
    throw new Error(`no ${type} message from the dashboard`);
  };
  return { sock: res.webSocket, next };
}

describe('switching /mcstats commands off', () => {
  it('starts with every command on and the Activity box closed', async () => {
    const a = await makeServer('cmd-start');
    const owner = await accountCookie(a.owner);
    expect((await (await settings(a, owner)).json()).commands).toEqual({ off: [], fold: true });
    expect((await pageConfig(a, owner)).commands).toEqual({ off: [], fold: true });
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: owner })).json();
    // supported: null until a mod has connected and said its version
    expect(state.commands).toEqual({ off: [], fold: true, needs: '2.4.0', supported: null });
  });

  it('an admin switches commands off and on; members and viewers can’t', async () => {
    const a = await makeServer('cmd-admin');
    const helper = await invite(a, 'helper@example.org', 'admin');
    const off = await settings(a, helper, { commands_off: ['top', 'connect'] });
    expect(off.status).toBe(200);
    // kept in the mod's own order, whatever order they were sent in
    expect((await off.json()).commands).toEqual({ off: ['top', 'connect'], fold: true });
    expect((await (await settings(a, helper, { commands_off: ['reset', 'view', 'top'] })).json()).commands.off).toEqual(['view', 'top', 'reset']);
    // every page of the server is told, so the Activity list leaves them out
    expect((await pageConfig(a, await viewerCookie(a))).commands.off).toEqual(['view', 'top', 'reset']);
    expect((await (await settings(a, helper, { commands_off: [] })).json()).commands.off).toEqual([]);

    // help can't be switched off, and neither can something that isn't a command
    for (const bad of [['help'], ['top', 'nonsense'], 'top', [3], { top: true }]) {
      const res = await settings(a, helper, { commands_off: bad });
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect((await res.json()).field).toBe('commands_off');
    }
    expect((await (await settings(a, helper)).json()).commands.off).toEqual([]);

    const member = await invite(a, 'member@example.org', 'member');
    expect((await settings(a, member, { commands_off: ['top'] })).status).toBe(403);
    expect((await settings(a, await viewerCookie(a), { commands_off: ['top'] })).status).toBe(403);
    const b = await makeServer('cmd-admin-b');
    expect((await settings(a, await accountCookie(b.owner), { commands_off: ['top'] })).status).toBe(401);
    expect((await (await settings(a, helper)).json()).commands.off).toEqual([]);
  });

  it('the Activity box can be set to start open, and closed again', async () => {
    const a = await makeServer('cmd-fold');
    const owner = await accountCookie(a.owner);
    expect((await (await settings(a, owner, { commands_fold: false })).json()).commands).toEqual({ off: [], fold: false });
    expect((await pageConfig(a, owner)).commands.fold).toBe(false);
    // it doesn't touch which commands are off, and the other way round
    expect((await (await settings(a, owner, { commands_off: ['link'] })).json()).commands).toEqual({ off: ['link'], fold: false });
    expect((await (await settings(a, owner, { commands_fold: true })).json()).commands).toEqual({ off: ['link'], fold: true });
  });

  it('one server’s choice is its own', async () => {
    const a = await makeServer('cmd-own-a');
    const b = await makeServer('cmd-own-b');
    expect((await settings(a, await accountCookie(a.owner), { commands_off: ['profile'], commands_fold: false })).status).toBe(200);
    expect((await (await settings(b, await accountCookie(b.owner))).json()).commands).toEqual({ off: [], fold: true });
  });
});

describe('the commands the server’s mod has', () => {
  const upload = async (server, version, backend) => {
    const res = await call('/api/ingest/online', { method: 'POST', headers: { Authorization: `Bearer ${server.key}`, 'User-Agent': `mcstats-chat/${version} (Minecraft 26.2)`, ...(backend && { 'X-MCS-Backend': backend }) }, body: { players: [] } });
    expect(res.status).toBe(200);
  };
  it('follow the version its uploads say, on the pages and for admins', async () => {
    const a = await makeServer('cmd-version');
    a.key = await newKey(a);
    const commands = async () => (await pageConfig(a, await viewerCookie(a))).commands;
    expect(await commands()).toEqual({ off: [], fold: true }); // not known yet
    await upload(a, '2.2.0');
    expect(await commands()).toEqual({ off: [], fold: true, gone: ['connect', 'disconnect', 'flag', 'record'], page: false });
    await upload(a, '2.31.0');
    expect(await commands()).toMatchObject({ gone: [], page: false });
    await upload(a, '2.32.0');
    expect(await commands()).toMatchObject({ gone: [], page: true });
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: await accountCookie(a.owner) })).json();
    expect(state.commands).toMatchObject({ gone: [], page: true });
  });

  it('are the oldest mod’s on a network, but for one that stopped uploading long ago', () => {
    const of = (v) => modVersionOf({ MOD_VERSIONS: JSON.stringify(v) });
    expect(of({ lobby: ['2.32.0', 100], survival: ['2.9.4', 99] })).toBe('2.9.4');
    expect(of({ lobby: ['2.32.0', 100], old: ['2.2.0', 80] })).toBe('2.32.0');
    expect(of({})).toBe(null);
    expect(modVersionOf({})).toBe(null);
  });
});

describe('what the mod hears', () => {
  it('is told when it connects, and again the moment an admin changes it', async () => {
    const a = await makeServer('cmd-mod');
    const owner = await accountCookie(a.owner);
    // nothing connected yet: saved all the same, and the answer says the mod wasn't told
    const before = await (await settings(a, owner, { commands_off: ['particle'] })).json();
    expect(before.commands_told).toBe(false);

    const mod = await modSocket(a);
    expect(await mod.next('hello')).toMatchObject({ type: 'hello', commands_off: ['particle'] });
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: owner })).json();
    expect(state.commands).toMatchObject({ off: ['particle'], supported: true });

    const changed = await (await settings(a, owner, { commands_off: ['particle', 'stats'] })).json();
    expect(changed.commands_told).toBe(true);
    expect(await mod.next('commands')).toEqual({ type: 'commands', off: ['stats', 'particle'] });
    // saving the same list again, or something else, tells it nothing
    const same = await (await settings(a, owner, { commands_off: ['stats', 'particle'], commands_fold: false })).json();
    expect(same.commands_told).toBeUndefined();
    expect((await (await settings(a, owner, { commands_off: [] })).json()).commands_told).toBe(true);
    expect(await mod.next('commands')).toEqual({ type: 'commands', off: [] });
    mod.sock.close();
  });

  it('an older mod is marked as not able to', async () => {
    const a = await makeServer('cmd-old');
    const owner = await accountCookie(a.owner);
    const mod = await modSocket(a, 'mcstats-chat/2.3.0 (Minecraft 26.2)');
    // it's sent the list like any other; it just ignores it
    expect(await mod.next('hello')).toMatchObject({ commands_off: [] });
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: owner })).json();
    expect(state.commands.supported).toBe(false);
    mod.sock.close();
  });
});

// The Fabric mod and the Paper plugin connect the same way; the plugin's User-Agent ends in "Paper".
describe('which edition the server runs', () => {
  it('remembers the Paper plugin and offers Paper jars for it', async () => {
    const a = await makeServer('ed-paper');
    const owner = await accountCookie(a.owner);
    const mod = await modSocket(a, 'mcstats-chat/2.3.0 (Minecraft 1.21.11) Paper');
    // an older version than the newest, so it's told about the update: with the Paper jar for its Minecraft
    const update = await mod.next('update');
    expect(update.jar).toMatch(/^\/downloads\/mcstats-paper-[\d.]+\+mc1\.21\.11\.jar$/);
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: owner })).json();
    expect(state.link.edition).toBe('paper');
    expect(state.mod).toMatchObject({ server_edition: 'paper', server_minecraft: '1.21.11' });
    expect(state.mod.suggested).toMatch(/^mcstats-paper-/);
    expect(state.mod_update).toMatchObject({ edition: 'paper', jar: expect.stringMatching(/^mcstats-paper-/) });
    mod.sock.close();
  });

  it('goes by the version of the mod that uploads, when it no longer connects for web chat or Liveview', async () => {
    const a = await makeServer('ed-agent');
    const owner = await accountCookie(a.owner);
    const old = await modSocket(a, 'mcstats-chat/2.6.0 (Minecraft 1.21.11) Paper');
    await old.next('hello');
    old.sock.close();
    await new Promise((r) => setTimeout(r, 50));
    // the update: web chat and Liveview off, so it only uploads
    const key = await newKey(a);
    const up = await call('/api/ingest/online', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'User-Agent': `mcstats-chat/${MOD.version} (Minecraft 1.21.11) Paper` }, body: { players: [] } });
    expect(up.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: owner })).json();
    expect(state.link.last_version).toBe(MOD.version);
    expect(state.mod_update).toBeNull();
  });

  // The bug this guards: the uploads' User-Agent is only "mcstats-chat/x.y.z", and it used to be read as Fabric,
  // so a Paper server was told to download the Fabric jar, which doesn't load on Paper.
  it('keeps the Paper plugin as Paper when its uploads, which name no edition, come in', async () => {
    const a = await makeServer('ed-keep');
    const owner = await accountCookie(a.owner);
    const mod = await modSocket(a, 'mcstats-chat/2.3.0 (Minecraft 1.21.11) Paper');
    await mod.next('hello');
    mod.sock.close();
    await new Promise((r) => setTimeout(r, 50));
    const key = await newKey(a);
    const up = await call('/api/ingest/online', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'mcstats-chat/2.3.0' }, body: { players: [] } });
    expect(up.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: owner })).json();
    expect(state.link.edition).toBe('paper');
    expect(state.mod_update).toMatchObject({ edition: 'paper', jar: expect.stringMatching(/^mcstats-paper-/) });
    const me = await (await call(`/${a.slug}/api/me`, { cookie: owner })).json();
    expect(me.mod_update).toMatchObject({ edition: 'paper', from: 'mod', jar: expect.stringMatching(/^mcstats-paper-/) });
  });

  it('asks rather than guessing when nothing has said which software the server runs', async () => {
    const a = await makeServer('ed-unknown');
    const owner = await accountCookie(a.owner);
    const key = await newKey(a);
    await call('/api/ingest/online', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'mcstats-chat/2.3.0' }, body: { players: [] } });
    await new Promise((r) => setTimeout(r, 50));
    const me = await (await call(`/${a.slug}/api/me`, { cookie: owner })).json();
    expect(me.mod_update).toMatchObject({ current: '2.3.0', edition: null, jar: null, jar_url: null });
    expect(Object.keys(me.mod_update.jars).sort()).toEqual(['fabric', 'forge', 'paper']);
    expect(me.mod_update.jars.paper.file).toMatch(/^mcstats-paper-/);
    expect(me.mod_update.jars.forge.file).toMatch(/^mcstats-forge-/);
    expect(me.mod_update.jars.fabric.file).toMatch(/^mcstats-fabric-/);
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: owner })).json();
    expect(state.mod.server_edition).toBeNull();
    expect(state.mod.suggested).toBeNull();
    // and it's for admins only
    const viewer = await viewerCookie(a);
    expect((await (await call(`/${a.slug}/api/me`, { cookie: viewer })).json().catch(() => ({}))).mod_update ?? null).toBeNull();
  });

  it('learns the edition from a 2.9.4 mod\'s uploads alone, for a server whose mod never connects', async () => {
    const a = await makeServer('ed-upload');
    const owner = await accountCookie(a.owner);
    const key = await newKey(a);
    await call('/api/ingest/online', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'mcstats-chat/2.3.0 (Minecraft 1.20.1) Forge' }, body: { players: [] } });
    await new Promise((r) => setTimeout(r, 50));
    const me = await (await call(`/${a.slug}/api/me`, { cookie: owner })).json();
    expect(me.mod_update).toMatchObject({ edition: 'forge', from: 'mod', jar: expect.stringMatching(/^mcstats-forge-.*mc1\.20\.1/) });
  });

  it('takes a mod that says nothing more for the Fabric mod', async () => {
    const a = await makeServer('ed-fabric');
    const owner = await accountCookie(a.owner);
    const mod = await modSocket(a, 'mcstats-chat/2.3.0 (Minecraft 1.21.11)');
    expect((await mod.next('update')).jar).toMatch(/^\/downloads\/mcstats-fabric-[\d.]+\+mc1\.21\.11\.jar$/);
    const state = await (await call(`/${a.slug}/api/admin?season=1`, { cookie: owner })).json();
    expect(state.link.edition).toBe('fabric');
    expect(state.mod.suggested).toMatch(/^mcstats-fabric-/);
    mod.sock.close();
  });
});
