// The WysternCraft Classes extension (public/extensions/wysternclasses/): a player's WysternClasses class from the mod's
// gear uploads (rpg.wysternclass, mod 2.12.0), kept with their gear for their page, the extension switching itself on,
// and who may read it.
import { describe, expect, it } from 'vitest';
import { call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';

const A = '00000000-0000-4000-8000-0000000000e1';
const admin = (s, body) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie: s.cookie, ...(body && { body }) });
const report = (ts, rpg) => ({ uuid: A, name: 'Ann', ts, armor: {}, items: [], ...(rpg && { rpg }) });
const gear = (key, players) => upload(key, null, { path: '/api/ingest/gear', body: { players } });
const page = async (s, cookie) => (await call(`/${s.slug}/api/player/${A}`, { cookie })).json();

describe('WysternCraft Classes', () => {
  it('the first report from a server with the plugin switches it on, and the class follows the uploads', async () => {
    const s = await makeServer('wc-a');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    const t0 = Date.now() - 600_000;

    // a report without the plugin doesn't switch it on
    await gear(key, [report(t0, { src: 'mmocore', level: 3 })]);
    expect((await (await admin(s)).json()).extensions).toEqual([]);

    // with it, but no class yet: on, and no class on their page
    await gear(key, [report(t0 + 60_000, { src: 'custom', wysternclass: '' })]);
    expect((await (await admin(s)).json()).extensions).toEqual(['wysternclasses']);
    expect((await page(s, viewer)).gear.wysternclass).toBeUndefined();

    // a class, its colour codes and control characters taken out
    await gear(key, [report(t0 + 120_000, { src: 'custom', wysternclass: '§bWar\u0007rior ' })]);
    expect((await page(s, viewer)).gear.wysternclass).toBe('Warrior');
    // a long one is cut short
    await gear(key, [report(t0 + 150_000, { src: 'custom', wysternclass: 'x'.repeat(80) })]);
    expect((await page(s, viewer)).gear.wysternclass).toBe('x'.repeat(48));
    // anything but text is ignored
    await gear(key, [report(t0 + 160_000, { src: 'custom', wysternclass: { name: 'Mage' } })]);
    expect((await page(s, viewer)).gear.wysternclass).toBeUndefined();

    // a class that's dropped goes with the next report
    await gear(key, [report(t0 + 180_000, { src: 'custom', wysternclass: 'Mage' })]);
    expect((await page(s, viewer)).gear.wysternclass).toBe('Mage');
    await gear(key, [report(t0 + 240_000, { src: 'custom', wysternclass: '' })]);
    expect((await page(s, viewer)).gear.wysternclass).toBeUndefined();

    // switched off by an admin: it stays off, and its script is gone from the page
    expect((await (await admin(s, { extensions: [] })).json()).extensions).toEqual([]);
    await gear(key, [report(Date.now(), { src: 'custom', wysternclass: 'Mage' })]);
    expect((await (await admin(s)).json()).extensions).toEqual([]);
    expect(await (await call(`/${s.slug}`, { cookie: viewer })).text()).not.toContain('/extensions/wysternclasses/');
  });

  it('its script is on the page only where it’s on, and strangers and other servers can’t read the class', async () => {
    const s = await makeServer('wc-b');
    const other = await makeServer('wc-c');
    const key = await newKey(s);
    await gear(key, [report(Date.now(), { src: 'custom', wysternclass: 'Rogue' })]);
    const viewer = await viewerCookie(s);
    expect(await (await call(`/${s.slug}`, { cookie: viewer })).text()).toContain('/extensions/wysternclasses/extension.js');
    expect(await (await call(`/${other.slug}`, { cookie: await viewerCookie(other) })).text()).not.toContain('/extensions/wysternclasses/');

    expect((await call(`/${s.slug}/api/player/${A}`)).status).toBe(401);
    expect((await call(`/${s.slug}/api/player/${A}`, { cookie: await viewerCookie(other) })).status).toBe(401);
    expect((await call(`/${other.slug}/api/player/${A}`, { cookie: await viewerCookie(other) })).status).toBe(404);
  });
});
