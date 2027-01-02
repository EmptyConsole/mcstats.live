// Search engines (src/site/seo.js, public/robots.txt): what a crawler needs to see the site's own pages as people do.
import { describe, expect, it } from 'vitest';
import robots from '../../public/robots.txt?raw';
import { call, makeServer } from '../helpers.js';

describe('crawlers', () => {
  it('may load what /mod is drawn from, and nothing else of the site’s API', async () => {
    expect(robots).toMatch(/^Disallow: \/api\/$/m);
    expect(robots.match(/^Allow: \/api.*$/gm)).toEqual(['Allow: /api/site/mod']);
    // the file itself isn't a page to list
    const res = await call('/api/site/mod');
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
  });

  it('are told for good that a page has one address, without .html or a slash on the end', async () => {
    for (const [from, to] of [['/mod/', '/mod'], ['/mod.html', '/mod'], ['/join/', '/join'], ['/privacy.html', '/privacy'], ['/index.html', '/']]) {
      const res = await call(from);
      expect([res.status, res.headers.get('Location')], from).toEqual([301, to]);
    }
  });

  it('find the character set at the start of every page, and what the scripted ones are without running them', async () => {
    for (const p of ['/', '/mod', '/new', '/join', '/privacy', '/terms', '/security']) {
      expect(await (await call(p)).text(), p).toMatch(/<head>\s*<meta charset="utf-8">/);
    }
    for (const p of ['/mod', '/new', '/join']) expect(await (await call(p)).text(), p).toMatch(/<noscript>.*<h1/);
    const s = await makeServer('seo-charset');
    expect((await call(`/${s.slug}`, { cookie: s.cookie })).headers.get('Content-Type')).toBe('text/html; charset=utf-8');
  });
});
