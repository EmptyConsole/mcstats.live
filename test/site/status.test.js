// The landing page's server status lookup (src/site/status.js): the ping is the status service's (faked here), and an
// address that belongs to a public mcstats server names it; a private or closed one is never named.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { call, makeServer } from '../helpers.js';
import { cleanAddress, nameOf } from '../../src/site/status.js';

const realFetch = globalThis.fetch;
afterEach(() => vi.unstubAllGlobals());

// the status service answers with this server, for whichever address
function fakeStatus(answer = {}) {
  const asked = [];
  vi.stubGlobal('fetch', async (u, init) => {
    const s = String(u?.url ?? u);
    if (!s.startsWith('https://api.mcstatus.io/')) return realFetch(u, init);
    asked.push(s);
    return Response.json({
      online: true, host: 'play.example.net', port: 25565, ip_address: '203.0.113.9', eula_blocked: false, retrieved_at: 1,
      version: { name_clean: '1.21.4', name_raw: '§61.21.4', protocol: 769 },
      players: { online: 2, max: 20, list: [{ uuid: '00000000-0000-4000-8000-000000000001', name_clean: 'Steve', name_raw: 'Steve' }] },
      motd: { raw: '§aHello §lworld', clean: 'Hello world' },
      icon: 'data:image/png;base64,AAAA', mods: [], plugins: [], software: 'Paper', srv_record: null,
      ...answer,
    });
  });
  return asked;
}

const settings = (s, patch) => call(`/api/site/servers/${s.slug}/settings`, { method: 'POST', cookie: s.cookie, body: patch });
const look = (address, edition = 'java') => call(`/api/site/status?address=${encodeURIComponent(address)}&edition=${edition}`);

describe('addresses', () => {
  it('are kept one way', () => {
    expect(cleanAddress('Play.Example.NET')).toBe('play.example.net');
    expect(cleanAddress('play.example.net:25565')).toBe('play.example.net');
    expect(cleanAddress('play.example.net:25566')).toBe('play.example.net:25566');
    expect(cleanAddress('https://play.example.net/')).toBe('play.example.net');
    expect(cleanAddress('play.example.net:19132', 'bedrock')).toBe('play.example.net');
    expect(cleanAddress('not an address')).toBe(null);
    expect(cleanAddress('a.b:99999')).toBe(null);
    expect(nameOf('play.wysterncraft.xyz')).toBe('wysterncraft');
    expect(nameOf('mc.wysterncraft.co.uk')).toBe('wysterncraft');
    expect(nameOf('203.0.113.9:25566')).toBe(null);
  });
});

describe('the status lookup', () => {
  it('answers what the server says, trimmed to what the page shows', async () => {
    const asked = fakeStatus();
    const res = await look('Shown.Example.net:25565');
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(asked).toEqual(['https://api.mcstatus.io/v2/status/java/shown.example.net']);
    expect(out.address).toBe('shown.example.net');
    expect(out.status).toMatchObject({ online: true, players: { online: 2, max: 20, list: [{ name: 'Steve' }] }, version: { name: '1.21.4' }, software: 'Paper' });
    expect(out.status.motd.raw).toBe('§aHello §lworld');
    expect(out.mcstats).toEqual({ exact: [], maybe: [] });
  });

  it('refuses what isn’t an address, and doesn’t ask the status service', async () => {
    const asked = fakeStatus();
    const res = await look('<script>');
    expect(res.status).toBe(400);
    expect(asked).toEqual([]);
  });

  it('says when the status service is down', async () => {
    vi.stubGlobal('fetch', async (u, init) => (/mcstatus\.io|mcsrvstat\.us/.test(String(u?.url ?? u)) ? new Response('', { status: 503 }) : realFetch(u, init)));
    expect((await look('down.example.net')).status).toBe(502);
  });

  // both services, each answering as told
  const services = (first, second) => {
    const asked = [];
    vi.stubGlobal('fetch', async (u, init) => {
      const s = String(u?.url ?? u);
      const from = s.includes('mcstatus.io') ? first : s.includes('mcsrvstat.us') ? second : null;
      if (!from) return realFetch(u, init);
      asked.push(s);
      return typeof from === 'number' ? new Response('', { status: from }) : Response.json(from);
    });
    return asked;
  };
  const ICON = 'data:image/png;base64,QUJD';

  it('asks a second service before saying a server is offline, or when the first is busy', async () => {
    const up = {
      online: true, ip: '203.0.113.5', port: 25565, hostname: 'mc.second.example.net', version: '1.21.4', protocol: { version: 769, name: '1.21.4' },
      icon: ICON, software: 'Velocity', motd: { raw: ['§aOne', 'Two'], clean: ['One', 'Two'] }, debug: { srv: true, cachetime: 5 },
      players: { online: 7, max: 100, list: [{ name: 'Alex', uuid: '00000000-0000-4000-8000-000000000002' }] },
    };
    for (const [address, first] of [['second.example.net', { online: false, host: 'second.example.net' }], ['busy.example.net', 429]]) {
      const asked = services(first, up);
      const { status } = await (await look(address)).json();
      expect(asked).toHaveLength(2);
      expect(status).toMatchObject({
        online: true, host: address, icon: ICON, motd: { raw: '§aOne\nTwo' }, version: { name: '1.21.4', protocol: 769 }, checked_at: 5000,
        players: { online: 7, max: 100, list: [{ name: 'Alex' }] }, srv: { host: 'mc.second.example.net', port: 25565 },
      });
    }
    services({ online: false, host: 'gone.example.net' }, { online: false });
    expect((await (await look('gone.example.net')).json()).status).toMatchObject({ online: false, icon: null });
  });

  it('keeps the picture of a server that went offline', async () => {
    fakeStatus({ icon: `data:image/png;base64,\nQUJD` }); // (some send it over several lines)
    expect((await (await look('kept.example.net')).json()).status.icon).toBe(ICON);
    await caches.default.delete('https://status.cache.mcstats/java/kept.example.net');
    services({ online: false, host: 'kept.example.net' }, { online: false });
    expect((await (await look('kept.example.net')).json()).status).toMatchObject({ online: false, icon: ICON });
  });

  it('names a public mcstats server with that address, and not a private one', async () => {
    fakeStatus();
    const a = await makeServer('status-pub');
    expect((await settings(a, { PUBLIC: '1', MC_SERVER: 'Play.Statuspub.net:25565' })).status).toBe(200);
    const row = await env.DIRECTORY.prepare('SELECT address, public FROM servers WHERE id = ?').bind(a.id).first();
    expect(row).toEqual({ address: 'play.statuspub.net', public: 1 });
    let out = await (await look('play.statuspub.net')).json();
    expect(out.mcstats.exact).toEqual([{ slug: 'status-pub', name: 'Server status-pub' }]);

    // made private: not named any more, by address or by name
    expect((await settings(a, { PUBLIC: '' })).status).toBe(200);
    out = await (await look('play.statuspub.net')).json();
    expect(out.mcstats).toEqual({ exact: [], maybe: [] });
  });

  it('suggests a public server whose name matches the address’s, when none has the address', async () => {
    fakeStatus();
    const a = await makeServer('craftopia');
    expect((await settings(a, { PUBLIC: '1' })).status).toBe(200);
    const out = await (await look('mc.craftopia.org')).json();
    expect(out.mcstats).toEqual({ exact: [], maybe: [{ slug: 'craftopia', name: 'Server craftopia' }] });
  });

  it('never names a closed server', async () => {
    fakeStatus();
    const a = await makeServer('status-closed');
    await settings(a, { PUBLIC: '1', MC_SERVER: 'play.statusclosed.net' });
    await env.DIRECTORY.prepare('UPDATE servers SET closed_at = ? WHERE id = ?').bind(Math.floor(Date.now() / 1000), a.id).run();
    const out = await (await look('play.statusclosed.net')).json();
    expect(out.mcstats).toEqual({ exact: [], maybe: [] });
  });
});

describe('players’ skins for the lookup', () => {
  it('refuse what isn’t a player name, without asking anyone', async () => {
    const asked = fakeStatus();
    expect((await call('/api/site/skin/not%20a%20name')).status).toBe(400);
    expect((await call('/api/site/skin/..%2F..%2Fx')).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

