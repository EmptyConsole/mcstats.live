// Our partners (src/moderation/partners.js): the same servers as on the landing page, with a partner's rewinds.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import page from '../../public/index.html?raw';
import { isPartner, PARTNERS } from '../../src/moderation/partners.js';
import { planOf } from '../../src/moderation/plan.js';
import { accountCookie, call, makeServer } from '../helpers.js';

describe('partners', () => {
  it('are the servers on the landing page, in its order', () => {
    const shown = [...page.matchAll(/class="home-partner-link" href="https:\/\/mcstats\.live\/([^#"]+)#\/">([^<]+)</g)].map(([, slug, name]) => ({ slug, name }));
    expect(PARTNERS.map(({ slug, name }) => ({ slug, name }))).toEqual(shown);
    for (const p of PARTNERS) expect(planOf({ TENANT: { id: p.id } })).toMatchObject({ partner: true, max: 120, record_max: 15 });
    for (const env of [{}, { TENANT: null }, { TENANT: { id: '0000000000000000' } }, { TENANT: { id: '0000000000000000', slug: 'plex-smp' } }]) expect(planOf(env).partner).toBe(false);
    expect(isPartner(undefined)).toBe(false);
  });

  describe('a server on the list', () => {
    let s;
    beforeAll(async () => { s = await makeServer('listed'); PARTNERS.push({ id: s.id, slug: s.slug, name: 'Listed' }); });
    afterAll(() => { PARTNERS.pop(); });

    it('has a partner’s rewinds without anyone switching them on, and they can’t be switched off', async () => {
      const get = async (path, cookie = s.cookie) => (await call(`/${s.slug}/api/${path}`, { cookie })).json();
      expect((await get('moderation')).plan).toMatchObject({ partner: true, max: 120, record_max: 15, keep_days: 30, cap: 500 });
      const operator = await accountCookie('operator@example.org');
      expect(await get('admin/server', operator)).toMatchObject({ partner: true, partner_listed: true });
      expect((await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: operator, body: { partner: false } })).status).toBe(409);
    });
  });
});
