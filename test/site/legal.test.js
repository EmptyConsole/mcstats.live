import { describe, expect, it } from 'vitest';
import { call } from '../helpers.js';

// The Discord app's Terms of Service and Privacy Policy links point here (DISCORD.md, "Operator setup").
describe('the Terms of Service and Privacy Policy', () => {
  for (const [path, title] of [['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy']]) {
    it(`${path} is the site's own page, not a server`, async () => {
      const res = await call(path);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`<title>${title} · mcstats.live</title>`);
      expect(html).toContain('mailto:consoleempty@gmail.com');
    });
  }

  it('the homepage links to both', async () => {
    const html = await (await call('/')).text();
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
  });
});
