// Players' skins on the dashboard: the skin the server itself gives a player and the name a worn player head carries
// (mod 2.13.0, src/stats/gear.js), and /api/skin/<name> for an offline-mode server, whose uuids mean nothing to Mojang
// (src/pages/mcassets.js).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';

const UUID = '00000000-0000-4000-8000-0000000000b1';
const HASH = '9d2e80355eed693e3f0485893ef04ff6a507f3aab33f2bedb48cef56e30f67d0';

function report(extra) {
  return {
    players: [{
      uuid: UUID, name: 'Skinny', ts: Date.now(), items: [],
      armor: { chest: { id: 'leather_chestplate', asset: 'leather', dye: 0x3366ff, trim: { pattern: 'coast', palette: 'diamond' } } },
      ...extra,
    }],
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('skins', () => {
  it('keeps the skin the server gives a player and the name a worn head carries, and nothing malformed', async () => {
    const s = await makeServer('skins-a');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    const res = await upload(key, null, {
      path: '/api/ingest/gear',
      body: report({
        skin: { hash: HASH, slim: true },
        armor: { head: { id: 'player_head', skullName: 'Notch' }, feet: { id: 'leather_boots', skullName: 'Notch' } },
      }),
    });
    expect(res.status).toBe(200);
    const { gear } = await (await call(`/${s.slug}/api/player/${UUID}`, { cookie: viewer })).json();
    expect(gear.skin).toEqual({ hash: HASH, slim: true });
    expect(gear.armor.head).toEqual({ id: 'player_head', skullName: 'Notch' });
    expect(gear.armor.feet.skullName).toBeUndefined(); // only a player head names a player

    // a head with its own skin keeps that; a bad hash or name is dropped
    await upload(key, null, {
      path: '/api/ingest/gear',
      body: report({ skin: { hash: 'not a hash' }, armor: { head: { id: 'player_head', skull: HASH, skullName: 'Notch' } } }),
    });
    const again = (await (await call(`/${s.slug}/api/player/${UUID}`, { cookie: viewer })).json()).gear;
    expect(again.skin).toBeUndefined();
    expect(again.armor.head).toEqual({ id: 'player_head', skull: HASH });
    await upload(key, null, { path: '/api/ingest/gear', body: report({ armor: { head: { id: 'player_head', skullName: 'no spaces allowed' } } }) });
    expect((await (await call(`/${s.slug}/api/player/${UUID}`, { cookie: viewer })).json()).gear.armor.head).toEqual({ id: 'player_head' });
  });

  it('looks an offline-mode player’s skin up by name, never asking a mirror by their made-up uuid', async () => {
    const s = await makeServer('skins-b');
    const viewer = await viewerCookie(s);
    const offline = '8d2e68c48c453ac2851c7e11b253db29'; // version 3: made from the name by an offline-mode server
    const real = 'fdd7e43803d344baa70ebfff0df8f2d1';
    const skin = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const asked = [];
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      asked.push(url);
      if (url.endsWith('/lookup/name/Offline_Ollie')) return Response.json({ id: real, name: 'Offline_Ollie' });
      if (url === `https://sessionserver.mojang.com/session/minecraft/profile/${real}`) {
        const textures = btoa(JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc', metadata: { model: 'slim' } } } }));
        return Response.json({ id: real, properties: [{ name: 'textures', value: textures }] });
      }
      if (url === 'https://textures.minecraft.net/texture/abc') return new Response(skin, { headers: { 'Content-Type': 'image/png' } });
      if (/sessionserver|crafatar|mc-heads|minotar/.test(url)) return new Response('', { status: 429 });
      return inner(input, init);
    });
    const res = await call(`/${s.slug}/api/skin/Offline_Ollie?uuid=${offline}`, { cookie: viewer });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Skin-Model')).toBe('slim');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(skin);
    expect(asked.some((u) => u.includes(offline))).toBe(false);
  });
});
