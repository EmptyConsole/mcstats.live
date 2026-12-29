// Telling admins about a newer mod (src/mod/modupdate.js), from mod/CHANGELOG.md (src/mod/changelog.js).
import { describe, expect, it } from 'vitest';
import { autoJar, compareGame, compareVersions, editionFromAgent, gameLabel, inRange, modJar, modUpdate, modUpdateMessage } from '../../src/mod/modupdate.js';
import { call, idCookie, makeServer, newKey, viewerCookie } from '../helpers.js';
import { MOD } from '../../src/mod/modinfo.gen.js';
import { parseChangelog } from '../../src/mod/changelog.js';
import { updatingItself } from '../../src/admin/admin.js';

const CHANGELOG = `# Changelog

## 1.2.0 (2026-01-03)

**Urgent:** Fixes the \`token\` being written to the log.

### Fixed

- **Token in the log.** The token was logged
  at every start.

## 1.1.0 (2026-01-02)

Something new.

### Added

- Deaths are sent.
- **Teams.** Colors.

## 1.0.0 (2026-01-01)

### Added

- First release.
`;

const mod = {
  version: '1.2.0', jar: 'mcstats-chat-1.2.0+mc26.2.jar', minecraft_built: '26.2', releases: parseChangelog(CHANGELOG),
  downloads: [
    { file: 'mcstats-chat-1.2.0+mc26.2.jar', version: '1.2.0', minecraft: '~26.2', label: '26.2.x' },
    { file: 'mcstats-chat-1.2.0+mc1.21.11.jar', version: '1.2.0', minecraft: '1.21.11', label: '1.21.11' },
    { file: 'mcstats-chat-1.2.0+mc1.21.10.jar', version: '1.2.0', minecraft: '>=1.21.9 <=1.21.10', label: '1.21.9–1.21.10' },
    { file: 'mcstats-chat-1.1.0.jar', version: '1.1.0', minecraft: '~26.2', label: '26.2.x' },
    { file: 'mcstats-paper-1.2.0+mc26.2.jar', edition: 'paper', version: '1.2.0', minecraft: '26.2', label: '26.2' },
    { file: 'mcstats-paper-1.2.0+mc1.21.11.jar', edition: 'paper', version: '1.2.0', minecraft: '1.21.11', label: '1.21.11' },
    { file: 'mcstats-forge-1.2.0+mc26.2.jar', edition: 'forge', version: '1.2.0', minecraft: '26.2', label: '26.2' },
    { file: 'mcstats-forge-1.2.0+mc1.21.8.jar', edition: 'forge', version: '1.2.0', minecraft: '>=1.21.6 <=1.21.8', label: '1.21.6–1.21.8' },
  ],
  paper: { jar: 'mcstats-paper-1.2.0+mc26.2.jar' },
  forge: { jar: 'mcstats-forge-1.2.0+mc26.2.jar' },
};

describe('changelog', () => {
  it('reads each release, its sections and whether it is urgent', () => {
    const [r12, r11] = mod.releases;
    expect(mod.releases.map((r) => r.version)).toEqual(['1.2.0', '1.1.0', '1.0.0']);
    expect(r12).toMatchObject({ date: '2026-01-03', urgent: true, urgent_why: 'Fixes the token being written to the log.' });
    expect(r12.changes).toEqual([{ section: 'Fixed', items: [{ title: 'Token in the log', text: 'The token was logged at every start.' }] }]);
    expect(r11).toMatchObject({ urgent: false, summary: 'Something new.' });
    expect(r11.changes[0].items).toEqual([{ title: null, text: 'Deaths are sent.' }, { title: 'Teams', text: 'Colors.' }]);
  });

  it('has an entry for the version being shipped', () => {
    expect(MOD.releases[0].version).toBe(MOD.version);
  });
});

describe('mod update', () => {
  it('compares versions', () => {
    expect(compareVersions('1.9.0', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
    expect(compareVersions('dev', '2.0.0')).toBe(null);
  });

  it('is nothing for the newest version, a newer one or one it can’t tell', () => {
    for (const v of ['1.2.0', '1.3.0', 'dev', null]) expect(modUpdate(v, mod)).toBe(null);
  });

  it('lists the releases since, and is urgent if any of them is', () => {
    const u = modUpdate('1.0.0', mod);
    expect(u).toMatchObject({ current: '1.0.0', latest: '1.2.0', urgent: true, behind: 2, jar_url: '/downloads/mcstats-chat-1.2.0+mc26.2.jar' });
    // a server that said it runs 1.21.10 is pointed at the jar built for it
    expect(modUpdate('1.0.0', mod, '1.21.10').jar).toBe('mcstats-chat-1.2.0+mc1.21.10.jar');
    expect(u.urgent_why).toEqual(['1.2.0: Fixes the token being written to the log.']);
    expect(modUpdate('1.1.0', mod).releases.map((r) => r.version)).toEqual(['1.2.0']);
  });

  it('makes a small message for the mod', () => {
    const m = modUpdateMessage('0.0.1', 3);
    expect(m).toMatchObject({ type: 'update', current: '0.0.1', latest: MOD.version, jar: `/downloads/${MOD.jar}` });
    // the jar the site serves is a file it has
    expect(MOD.downloads.map((d) => d.file)).toContain(MOD.jar);
    expect(m.changes.length).toBeLessThanOrEqual(3);
    expect(JSON.stringify(modUpdateMessage('0.0.1')).length).toBeLessThan(8192); // the mod drops bigger messages
    expect(modUpdateMessage(MOD.version)).toBe(null);
  });
});

// Admin → Mod's switch: whether the mod may update itself (off unless switched on).
const selfUpdate = async (server, on) => {
  const res = await call(`/${server.slug}/api/admin/server`, { method: 'POST', cookie: server.cookie, body: { mod_auto_update: on } });
  expect(res.status).toBe(200);
};

describe('the mod updating itself (mod 2.14.0)', () => {
  const sha = 'a'.repeat(64);
  const withHashes = { ...mod, hashes: Object.fromEntries(mod.downloads.map((d) => [d.file, { sha256: sha, size: 1234 }])) };

  it('names only a jar of the newest version built for exactly that game and software', () => {
    expect(autoJar('26.2.1', 'fabric', withHashes)).toEqual({ jar: '/downloads/mcstats-chat-1.2.0+mc26.2.jar', sha256: sha, size: 1234 });
    expect(autoJar('1.21.10', 'fabric', withHashes)?.jar).toBe('/downloads/mcstats-chat-1.2.0+mc1.21.10.jar');
    expect(autoJar('1.21.11', 'paper', withHashes)?.jar).toBe('/downloads/mcstats-paper-1.2.0+mc1.21.11.jar');
    expect(autoJar('1.21.7', 'forge', withHashes)?.jar).toBe('/downloads/mcstats-forge-1.2.0+mc1.21.8.jar');
    // never a guess: modJar falls back to the default version's jar, this doesn't
    expect(autoJar('1.21.4', 'fabric', withHashes)).toBe(null);
    expect(autoJar('1.21.11', 'forge', withHashes)).toBe(null);
    expect(autoJar(null, 'fabric', withHashes)).toBe(null);
    expect(autoJar('26.2', null, withHashes)).toBe(null);
    // nor without a hash to check it against
    expect(autoJar('26.2', 'fabric', mod)).toBe(null);
  });

  it('has a hash for every jar of the version being shipped', () => {
    const now = MOD.downloads.filter((d) => d.version === MOD.version);
    expect(now.length).toBeGreaterThan(0);
    for (const d of now) expect(MOD.hashes[d.file]).toMatchObject({ sha256: expect.stringMatching(/^[0-9a-f]{64}$/), size: expect.any(Number) });
  });

  // A mod from 2.35.0 installs nothing without this (its ReleaseKeys, which checks the same text with the same key).
  it('offers each jar with the release key’s signature of its name, size and SHA-256', async () => {
    const der = Uint8Array.from(atob('MCowBQYDK2VwAyEAtLTQyMKkS3A0b1jvYklpsmlM9lYDg/xYeYPh7aU4/+c='), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('spki', der, 'Ed25519', false, ['verify']);
    const good = (sig, file, size, sha256) => crypto.subtle.verify('Ed25519', key, Uint8Array.from(atob(sig), (c) => c.charCodeAt(0)),
      new TextEncoder().encode(`mcstats-jar-v1\n${file}\n${size}\n${sha256}\n`));
    for (const edition of ['fabric', 'paper', 'forge']) {
      const { auto } = modUpdateMessage('2.14.0', 8, MOD.minecraft_built, edition, true);
      const file = auto.jar.replace('/downloads/', '');
      expect(await good(auto.sig, file, auto.size, auto.sha256)).toBe(true);
      expect(await good(auto.sig, file, auto.size, 'a'.repeat(64))).toBe(false);
      expect(await good(auto.sig, file.replace(MOD.version, '99.0.0'), auto.size, auto.sha256)).toBe(false);
    }
  });

  // The mod asks for the jar exactly as `auto.jar` names it ("+" and all) and doesn't follow redirects.
  it('serves the offered jar straight away, with no redirect, as the mod asks for it', async () => {
    const auto = autoJar(MOD.minecraft_built, 'fabric');
    expect(auto.jar).toContain('+');
    for (const path of [auto.jar, auto.jar.replaceAll('+', '%2B')]) {
      const res = await call(path, { headers: { 'User-Agent': `mcstats-chat/2.14.0 (Minecraft ${MOD.minecraft_built})` } });
      expect(res.status).toBe(200);
      const body = new Uint8Array(await res.arrayBuffer());
      const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', body))].map((b) => b.toString(16).padStart(2, '0')).join('');
      expect({ size: body.length, sha256: hex }).toEqual({ size: auto.size, sha256: auto.sha256 });
    }
  });

  it('is offered to the mod, and what it says shows on the admin page', async () => {
    const s = await makeServer('auto-update');
    const key = await newKey(s);
    await selfUpdate(s, true);
    const connect = async (version) => {
      const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': `mcstats-chat/${version} (Minecraft ${MOD.minecraft_built})` } });
      expect(res.status).toBe(101);
      const sock = res.webSocket;
      const got = [];
      sock.addEventListener('message', (e) => { try { got.push(JSON.parse(e.data)); } catch { /* pong */ } });
      sock.accept();
      for (let i = 0; i < 50 && !got.some((m) => m.type === 'web'); i++) await new Promise((r) => setTimeout(r, 10));
      return { sock, got };
    };
    const admin = async () => (await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json()).mod_update;
    const until = async (test) => {
      let a;
      for (let i = 0; i < 50; i++) { a = await admin(); if (test(a)) break; await new Promise((r) => setTimeout(r, 10)); }
      return a;
    };

    const { sock, got } = await connect('2.0.0');
    const update = got.find((m) => m.type === 'update');
    expect(update.auto).toEqual({ version: MOD.version, jar: `/downloads/${MOD.jar}`, ...MOD.hashes[MOD.jar] });
    expect((await admin()).auto).toBe(null);

    sock.send(JSON.stringify({ type: 'update_state', state: 'staged', version: MOD.version }));
    expect((await until((a) => a.auto)).auto).toEqual({ state: 'staged', version: MOD.version, error: null, note: null, restart: null });
    const me = await (await call(`/${s.slug}/api/me`, { cookie: s.cookie })).json();
    expect(me.mod_update.auto).toMatchObject({ state: 'staged' });

    // a failure says why; a state it doesn't know is ignored
    sock.send(JSON.stringify({ type: 'update_state', state: 'failed', version: MOD.version, error: 'the download timed out' }));
    expect((await until((a) => a.auto?.state === 'failed')).auto).toEqual({ state: 'failed', version: MOD.version, error: 'the download timed out', note: null, restart: null });
    // 2.15.0: waiting for a restart says why, and whether the mod restarts the server itself; or it's starting now
    sock.send(JSON.stringify({ type: 'update_state', state: 'staged', version: MOD.version, note: 'this update changes how mcstats hooks into the game, so it needs a restart', restart: 'when_empty' }));
    expect((await until((a) => a.auto?.state === 'staged')).auto).toEqual({
      state: 'staged', version: MOD.version, error: null, note: 'this update changes how mcstats hooks into the game, so it needs a restart', restart: 'when_empty',
    });
    sock.send(JSON.stringify({ type: 'update_state', state: 'live', version: MOD.version, restart: 'always' }));
    expect((await until((a) => a.auto?.state === 'live')).auto).toMatchObject({ state: 'live', restart: null, note: null });
    sock.send(JSON.stringify({ type: 'update_state', state: 'failed', version: MOD.version, error: 'the download timed out' }));
    await until((a) => a.auto?.state === 'failed');
    sock.send(JSON.stringify({ type: 'update_state', state: 'pwned', version: MOD.version }));
    await new Promise((r) => setTimeout(r, 50));
    expect((await admin()).auto.state).toBe('failed');
    sock.close();

    // what an older version said is forgotten once another one connects
    const again = await connect('2.1.0');
    expect((await until((a) => a.current === '2.1.0')).auto).toBe(null);
    again.sock.close();
  });

  // From 2.15.0 the mod updates itself within minutes of a release, so for 15 minutes admins aren't asked to.
  it('leaves a 2.15.0 or newer mod a few minutes to update itself', () => {
    const now = 1_000_000_000_000, min = 60_000;
    const u = modUpdate('2.15.0', MOD, MOD.minecraft_built, 'fabric');
    const link = {
      linked: true, linked_version: '2.15.0', minecraft: MOD.minecraft_built, edition: 'fabric', auto_update: null,
      update_offered: { version: MOD.version, at: now - 2 * min }, release_seen: { version: MOD.version, at: now - 3 * min }, closed_at: null,
    };
    const env = { MOD_AUTO_UPDATE: '1', LAST_UPLOAD_AT: String(Math.floor(now / 1000) - 20) };
    expect(updatingItself(env, link, u, now)).toBe(true);
    // never on a server that hasn't let the mod update itself: it isn't offered the jar
    expect(updatingItself({ ...env, MOD_AUTO_UPDATE: '' }, link, u, now)).toBe(false);
    // 15 minutes after it was offered, it's asked for as before
    expect(updatingItself(env, link, u, now + 14 * min)).toBe(false);
    // downloading or starting it now still waits; off, manual, failed or a restart needed say so at once
    for (const state of ['downloading', 'live']) expect(updatingItself(env, { ...link, auto_update: { state, version: MOD.version } }, u, now)).toBe(true);
    for (const state of ['off', 'manual', 'failed', 'staged']) expect(updatingItself(env, { ...link, auto_update: { state, version: MOD.version } }, u, now)).toBe(false);
    // older mods, a version that never opened the connection, and no jar for its game or software: never
    expect(updatingItself(env, { ...link, linked_version: '2.14.0' }, modUpdate('2.14.0', MOD, MOD.minecraft_built, 'fabric'), now)).toBe(false);
    expect(updatingItself(env, { ...link, linked_version: '2.13.0' }, u, now)).toBe(false);
    expect(updatingItself(env, { ...link, minecraft: '1.19.2' }, u, now)).toBe(false);
    expect(updatingItself(env, { ...link, edition: null }, u, now)).toBe(false);
    // connected since before the release (the offer not made yet): from when the release was first known
    expect(updatingItself(env, { ...link, update_offered: null }, u, now)).toBe(true);
    expect(updatingItself(env, { ...link, update_offered: null }, u, now + 13 * min)).toBe(false);
    // reconnecting: from when the connection closed; with the server off, until it starts and updates
    const down = { ...link, linked: false, update_offered: null, closed_at: now - min, release_seen: { version: MOD.version, at: now - 60 * min } };
    expect(updatingItself(env, down, u, now)).toBe(true);
    expect(updatingItself({ MOD_AUTO_UPDATE: '1', LAST_UPLOAD_AT: String(Math.floor(now / 1000) + 880) }, down, u, now + 15 * min)).toBe(false);
    expect(updatingItself({ MOD_AUTO_UPDATE: '1', LAST_UPLOAD_AT: String(Math.floor(now / 1000) - 3600) }, down, u, now + 15 * min)).toBe(true);
  });

  it('shows no update banner while a connected 2.15.0 mod updates itself', async () => {
    const s = await makeServer('auto-update-soon');
    const key = await newKey(s);
    await selfUpdate(s, true);
    const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': `mcstats-chat/2.15.0 (Minecraft ${MOD.minecraft_built})` } });
    expect(res.status).toBe(101);
    const sock = res.webSocket;
    const got = [];
    sock.addEventListener('message', (e) => { try { got.push(JSON.parse(e.data)); } catch { /* pong */ } });
    sock.accept();
    for (let i = 0; i < 50 && !got.some((m) => m.type === 'web'); i++) await new Promise((r) => setTimeout(r, 10));
    expect(got.find((m) => m.type === 'update').auto.version).toBe(MOD.version);
    const me = async () => (await (await call(`/${s.slug}/api/me`, { cookie: s.cookie })).json()).mod_update;
    expect((await me()).auto).toEqual({ state: 'soon', version: MOD.version });
    const adminPage = (await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json()).mod_update;
    expect(adminPage.auto).toEqual({ state: 'soon', version: MOD.version });
    // once it says it couldn't, the update is shown with why
    sock.send(JSON.stringify({ type: 'update_state', state: 'failed', version: MOD.version, error: 'the download timed out' }));
    let a;
    for (let i = 0; i < 50; i++) { a = await me(); if (a.auto?.state === 'failed') break; await new Promise((r) => setTimeout(r, 10)); }
    expect(a.auto).toMatchObject({ state: 'failed', error: 'the download timed out' });
    sock.close();
  });

  it('isn\'t offered when the game version has no jar of its own', async () => {
    const m = modUpdateMessage('0.0.1', 3, '1.19.2', 'fabric', true);
    expect(m.jar).toBeTruthy(); // the notice still links one to try
    expect(m.auto).toBeUndefined();
    expect(modUpdateMessage('0.0.1', 3, null, 'paper', true).auto).toBeUndefined();
  });

  it('isn\'t offered unless the server let the mod update itself', () => {
    expect(modUpdateMessage('0.0.1', 3, MOD.minecraft_built, 'fabric', true).auto).toBeTruthy();
    expect(modUpdateMessage('0.0.1', 3, MOD.minecraft_built, 'fabric').auto).toBeUndefined();
  });

  // Opt-in: a server's owners switch it on in Admin → Mod; until then the mod is told about the update but not
  // handed a jar, and a connected mod hears either way at once.
  it('is off until an owner or admin switches it on, and a connected mod hears at once', async () => {
    const s = await makeServer('auto-update-optin');
    const key = await newKey(s);
    const settings = (cookie, body) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie, body });
    expect(await (await settings(s.cookie)).json()).toMatchObject({ mod_auto_update: false });

    const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': `mcstats-chat/2.15.0 (Minecraft ${MOD.minecraft_built})` } });
    expect(res.status).toBe(101);
    const sock = res.webSocket;
    const got = [];
    sock.addEventListener('message', (e) => { try { got.push(JSON.parse(e.data)); } catch { /* pong */ } });
    sock.accept();
    const updates = () => got.filter((m) => m.type === 'update');
    const until = async (test) => { for (let i = 0; i < 50 && !test(); i++) await new Promise((r) => setTimeout(r, 10)); };
    await until(() => got.some((m) => m.type === 'web'));
    expect(updates()).toHaveLength(1);
    expect(updates()[0].auto).toBeUndefined();
    // the page asks for it by hand, with no grace period
    const page = async () => (await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json());
    expect(await page()).toMatchObject({ mod_auto_update: false, mod_update: { auto: null } });
    // something the mod said from before it was switched off is no reason not to ask
    sock.send(JSON.stringify({ type: 'update_state', state: 'failed', version: MOD.version, error: 'the download timed out' }));
    await new Promise((r) => setTimeout(r, 50));
    expect((await page()).mod_update.auto).toBe(null);

    // not for members, viewers or strangers
    const member = idCookie(s, 'optin-member@example.org');
    expect((await call(`/api/site/servers/${s.slug}/invite`, { method: 'POST', cookie: s.cookie, body: { email: 'optin-member@example.org', role: 'member' } })).status).toBe(200);
    expect((await settings(await member, { mod_auto_update: true })).status).toBe(403);
    expect((await settings(await viewerCookie(s), { mod_auto_update: true })).status).toBe(403);
    expect((await settings(null, { mod_auto_update: true })).status).toBe(401);
    expect(updates()).toHaveLength(1);

    // an admin switches it on: the connected mod is offered the jar now, and the page leaves it to it
    const admin = idCookie(s, 'optin-admin@example.org');
    expect((await call(`/api/site/servers/${s.slug}/invite`, { method: 'POST', cookie: s.cookie, body: { email: 'optin-admin@example.org', role: 'admin' } })).status).toBe(200);
    const on = await settings(await admin, { mod_auto_update: true });
    expect(on.status).toBe(200);
    expect(await on.json()).toMatchObject({ mod_auto_update: true, mod_told: true });
    await until(() => updates().length === 2);
    expect(updates()[1].auto).toMatchObject({ version: MOD.version, jar: expect.stringMatching(/^\/downloads\//) });
    expect(await page()).toMatchObject({ mod_auto_update: true, mod_update: { auto: { state: 'soon', version: MOD.version } } });

    // and off again: told the update without the jar, and asked for by hand at once
    expect(await (await settings(s.cookie, { mod_auto_update: false })).json()).toMatchObject({ mod_auto_update: false, mod_told: true });
    await until(() => updates().length === 3);
    expect(updates()[2].auto).toBeUndefined();
    expect((await page()).mod_update.auto).toBe(null);
    sock.close();
  });
});

describe('Minecraft versions', () => {
  it('compares them part by part', () => {
    expect(compareGame('1.21.11', '1.21.9')).toBe(1);
    expect(compareGame('26.1', '1.21.11')).toBe(1);
    expect(compareGame('26.2', '26.2.0')).toBe(0);
  });

  it('reads Fabric ranges', () => {
    expect(inRange('26.2.1', '~26.2')).toBe(true);
    expect(inRange('26.3', '~26.2')).toBe(false);
    expect(inRange('1.21.10', '>=1.21.9 <=1.21.10')).toBe(true);
    expect(inRange('1.21.11', '>=1.21.9 <=1.21.10')).toBe(false);
    expect(inRange('26.1.2', '>=26.1 <26.2')).toBe(true);
    expect(inRange('1.21.11', '1.21.11')).toBe(true);
    expect(inRange(null, '1.21.11')).toBe(false);
  });

  it('labels them as people say them', () => {
    expect(gameLabel('~26.2')).toBe('26.2.x');
    expect(gameLabel('>=26.1 <26.2')).toBe('26.1.x');
    expect(gameLabel('>=1.21.6 <=1.21.8')).toBe('1.21.6–1.21.8');
    expect(gameLabel('1.21.5')).toBe('1.21.5');
  });

  it('picks the jar for a server', () => {
    expect(modJar('1.21.11', null, mod).file).toBe('mcstats-chat-1.2.0+mc1.21.11.jar');
    expect(modJar(null, null, mod).file).toBe('mcstats-chat-1.2.0+mc26.2.jar'); // unknown: the default build
    expect(modJar('1.20.1', null, mod).file).toBe('mcstats-chat-1.2.0+mc26.2.jar'); // nothing built for it
    expect(modJar('26.2', '1.1.0', mod)).toMatchObject({ file: 'mcstats-chat-1.1.0.jar', url: '/downloads/mcstats-chat-1.1.0.jar' });
  });

  it('picks the Paper plugin for a Paper server, and never a Fabric jar for one', () => {
    expect(modJar('1.21.11', null, mod, 'paper').file).toBe('mcstats-paper-1.2.0+mc1.21.11.jar');
    expect(modJar('26.2', null, mod, 'paper').file).toBe('mcstats-paper-1.2.0+mc26.2.jar');
    expect(modJar(null, null, mod, 'paper').file).toBe('mcstats-paper-1.2.0+mc26.2.jar'); // unknown: the default build
    // no Paper build of 1.1.0: the plugin the site calls default, not a Fabric jar
    expect(modJar('26.2', '1.1.0', mod, 'paper')).toMatchObject({ file: 'mcstats-paper-1.2.0+mc26.2.jar', edition: 'paper' });
    // a Fabric server still never gets a Paper jar
    expect(modJar('1.21.11', null, mod, 'fabric').file).toBe('mcstats-chat-1.2.0+mc1.21.11.jar');
    expect(modUpdate('1.0.0', mod, '1.21.11', 'paper')).toMatchObject({ edition: 'paper', jar_url: '/downloads/mcstats-paper-1.2.0+mc1.21.11.jar' });
    expect(modUpdate('1.0.0', mod, '1.21.11')).toMatchObject({ edition: 'fabric', jar_url: '/downloads/mcstats-chat-1.2.0+mc1.21.11.jar' });
    expect(modUpdate('1.0.0', mod, '1.21.11', null)).toMatchObject({ edition: null, jar: null, jar_url: null, jars: { paper: { file: 'mcstats-paper-1.2.0+mc1.21.11.jar' } } });
  });

  it('picks the Forge mod for a Forge server, and never a Fabric or Paper jar for one', () => {
    expect(modJar('1.21.7', null, mod, 'forge').file).toBe('mcstats-forge-1.2.0+mc1.21.8.jar');
    expect(modJar('26.2', null, mod, 'forge').file).toBe('mcstats-forge-1.2.0+mc26.2.jar');
    expect(modJar('1.21.11', null, mod, 'forge')).toMatchObject({ file: 'mcstats-forge-1.2.0+mc26.2.jar', edition: 'forge' }); // none for it: the default
    expect(modJar('26.2', '1.1.0', mod, 'forge')).toMatchObject({ file: 'mcstats-forge-1.2.0+mc26.2.jar', edition: 'forge' });
    expect(modUpdate('1.0.0', mod, '1.21.6', 'forge')).toMatchObject({ edition: 'forge', jar_url: '/downloads/mcstats-forge-1.2.0+mc1.21.8.jar' });
  });

  it('tells the Paper plugin and the Forge mod from the Fabric mod by its User-Agent', () => {
    expect(editionFromAgent('mcstats-chat/2.6.0 (Minecraft 1.20.1) Forge')).toBe('forge');
    expect(editionFromAgent('mcstats-chat/2.4.0 (Minecraft 26.2) Paper')).toBe('paper');
    expect(editionFromAgent('mcstats-chat/2.4.0 (Minecraft 26.2)')).toBe('fabric');
    expect(editionFromAgent('mcstats-chat/1.2.0')).toBe('fabric');
    expect(editionFromAgent(null)).toBe('fabric');
  });
});

// Which software the status ping says a server runs (src/stats/poll.js), and which jar its admins are handed (src/admin/admin.js).
import { softwareFrom } from '../../src/stats/poll.js';
import { modEdition, modQuiet } from '../../src/admin/admin.js';

describe('the server software', () => {
  it('reads it from the status ping when the ping names it', () => {
    const ping = (name, extra = {}) => softwareFrom({ online: true, version: { name_clean: name }, ...extra });
    expect(ping('Paper 1.21.4')).toEqual({ edition: 'paper', name: 'Paper 1.21.4' });
    expect(ping('Purpur 1.21.1').edition).toBe('paper');
    expect(ping('Spigot 1.20.1').edition).toBe('paper');
    expect(ping('Forge 1.20.1').edition).toBe('forge');
    expect(ping('1.20.1', { mods: [{ name: 'minecraft' }, { name: 'forge' }] }).edition).toBe('forge');
    expect(ping('NeoForge 1.21.1').edition).toBeNull();
    expect(ping('Fabric 1.21.4').edition).toBe('fabric');
    expect(ping('Velocity 3.3.0 (Paper 1.21.4)').edition).toBeNull(); // a proxy: the mod is on the servers behind it
    expect(ping('1.21.4')).toEqual({ edition: null, name: '1.21.4' });
    expect(softwareFrom({ online: false })).toBeNull();
    expect(softwareFrom(null)).toBeNull();
  });

  it('trusts a connected mod first, then the ping, then what the mod last said', () => {
    const env = (p) => ({ PING_SOFTWARE: p ? JSON.stringify(p) : undefined });
    expect(modEdition(env({ edition: 'fabric', name: 'Fabric 1.21.4' }), { linked: true, edition: 'paper' })).toMatchObject({ edition: 'paper', from: 'mod' });
    expect(modEdition(env({ edition: 'paper', name: 'Paper 1.21.4' }), { linked: false, edition: 'fabric' })).toEqual({ edition: 'paper', from: 'ping', software: 'Paper 1.21.4' });
    expect(modEdition(env({ edition: null, name: '1.21.4' }), { linked: false, edition: 'forge' })).toMatchObject({ edition: 'forge', from: 'mod' });
    expect(modEdition(env(null), { linked: false, edition: null })).toEqual({ edition: null, from: null, software: null });
    expect(modEdition(env(null), null).edition).toBeNull();
  });

  it('says the mod has gone quiet when the server is up and nothing has come from it for a while', async () => {
    const now = Math.floor(Date.now() / 1000);
    const db = (snap) => ({ prepare: () => ({ first: async () => snap }) });
    const env = (last, snap) => ({ LAST_UPLOAD_AT: String(last), DB: db(snap), PING_SOFTWARE: JSON.stringify({ edition: 'paper', name: 'Paper 1.21.4' }) });
    const q = await modQuiet(env(now - 3600, { ts: now - 60, up: 1 }), { linked: false, minecraft: '1.21.11' });
    expect(q).toMatchObject({ since: now - 3600, edition: 'paper', from: 'ping', software: 'Paper 1.21.4' });
    expect(q.jars.paper.file).toMatch(/^mcstats-paper-/);
    expect(await modQuiet(env(now - 120, { ts: now - 60, up: 1 }), { linked: false })).toBeNull(); // heard from lately
    expect(await modQuiet(env(now - 3600, { ts: now - 60, up: 0 }), { linked: false })).toBeNull(); // the server is down too
    expect(await modQuiet(env(now - 3600, { ts: now - 3000, up: 1 }), { linked: false })).toBeNull(); // no recent check
    expect(await modQuiet(env(now - 3600, { ts: now - 60, up: 1 }), { linked: true })).toBeNull(); // connected now
    expect(await modQuiet({ DB: db({ ts: now, up: 1 }) }, null)).toBeNull(); // never uploaded
  });
});
