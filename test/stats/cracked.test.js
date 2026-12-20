// Cracked or premium (src/stats/cracked.js): /api/status says whether players need a paid Minecraft account to join, read
// from the UUIDs players joined with: a made-up, name-based one (version 3) means cracked, Mojang's (version 4)
// premium, a Bedrock player's (Floodgate, version 0) neither, and nobody yet means it can't say.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, makeServer, viewerCookie } from '../helpers.js';
import { poll } from '../../src/stats/poll.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const PREMIUM = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const OFFLINE = 'a2a1d2ab-0d6c-3b4e-9f2a-5c1d3a8f7e21';
const BEDROCK = '00000000-0000-0000-0009-01f4b3c2a1d0';
const T0 = Math.floor(Date.now() / 3600_000) * 3600 - 7200;

async function minute(server, ts, players) {
  await runInDurableObject(tenant(server), async (obj, state) => {
    state.storage.sql.exec(
      `INSERT INTO backend_online (backend, ts, players, stopping) VALUES ('', ?1, ?2, 0)
       ON CONFLICT(backend) DO UPDATE SET ts = excluded.ts, players = excluded.players, stopping = 0`,
      ts, JSON.stringify(players.map(([uuid, name]) => ({ uuid, name }))));
    await poll(obj.serverEnv(), ts);
    state.storage.sql.exec('DELETE FROM cache');
  });
}
const accounts = async (server, cookie) => {
  const res = await call(`/${server.slug}/api/status`, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()).accounts;
};

describe('cracked or premium', () => {
  it('says nothing until players have joined, then reads their accounts', async () => {
    const s = await makeServer('auth-mixed');
    const view = await viewerCookie(s);
    expect(await accounts(s, view)).toBe(null);
    // a Bedrock player alone says nothing either way
    await minute(s, T0, [[BEDROCK, '.Bedrock']]);
    expect(await accounts(s, view)).toBe(null);
    await minute(s, T0 + 60, [[BEDROCK, '.Bedrock'], [PREMIUM, 'Notch']]);
    expect(await accounts(s, view)).toBe('premium');
    // one player with a made-up UUID: a premium-only server couldn't have them
    await minute(s, T0 + 120, [[PREMIUM, 'Notch'], [OFFLINE, 'Guest']]);
    expect(await accounts(s, view)).toBe('cracked');
  });

  it('leaves out hidden players', async () => {
    const s = await makeServer('auth-hidden');
    const view = await viewerCookie(s);
    await minute(s, T0, [[PREMIUM, 'Notch'], [OFFLINE, 'Guest']]);
    expect(await accounts(s, view)).toBe('cracked');
    await runInDurableObject(tenant(s), (_o, state) => {
      state.storage.sql.exec("INSERT INTO hidden_players (name) VALUES ('Guest')");
      state.storage.sql.exec('DELETE FROM cache');
    });
    expect(await accounts(s, view)).toBe('premium');
  });
});
