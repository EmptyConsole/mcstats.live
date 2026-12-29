import { describe, expect, it } from 'vitest';
import { call } from '../helpers.js';
import { PRESETS } from '../../src/accounts/roles.js';
import { MOD } from '../../src/mod/modinfo.gen.js';

// The Discord app's Terms of Service and Privacy Policy links point here (DISCORD.md, "Operator setup").
describe('the Terms of Service, Privacy Policy and Security page', () => {
  for (const [path, title] of [['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy'], ['/security', 'Security: Accounts, Permissions and Signed Updates']]) {
    it(`${path} is the site's own page, not a server`, async () => {
      const res = await call(path);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`<title>${title} · mcstats.live</title>`);
      expect(html).toContain('mailto:consoleempty@gmail.com');
    });
  }

  // Its table of roles and its config lines say what src/accounts/roles.js and the mod's config file say.
  it('/security has the roles’ real permissions and the config file’s real lines', async () => {
    const html = await (await call('/security')).text();
    const rows = Object.fromEntries([...html.matchAll(/<th scope="row">([^<]+)<\/th>(.*?)<\/tr>/g)].map((m) => [m[1], [...m[2].matchAll(/>(Yes|No)</g)].map((x) => x[1] === 'Yes')]));
    const roles = ['member', 'mod', 'admin', 'owner'];
    for (const [row, perm] of [['See stats and chat', 'chat'], ['Review players flagged for cheating', 'moderation'], ['Watch the world in Liveview', 'liveview'], ['Use Liveview controls', 'liveview_op'], ['Change settings and roles', 'admin']]) {
      expect(rows[row], row).toEqual(roles.map((r) => PRESETS[r][perm]));
    }
    for (const key of ['liveview_commands', 'liveview_control', 'auto_update']) {
      expect(html).toContain(`${key}=false`);
      expect(MOD.config_template).toMatch(new RegExp(`^${key}=`, 'm'));
    }
    // the page says all three are off to start with, in the config file
    expect(MOD.config_template).toMatch(/^auto_update=false$/m);
    expect(MOD.config_template).toMatch(/^liveview_commands=false$/m);
    expect(MOD.config_template).toMatch(/^liveview_control=false$/m);
    expect([...html.matchAll(/class="sec-state" data-on="(\w+)"/g)].map((m) => m[1])).toEqual(['false', 'false', 'false']);
  });

  it('every footer links to all three', async () => {
    for (const path of ['/', '/join', '/new', '/account', '/mod', '/security']) {
      const html = await (await call(path)).text();
      for (const to of ['/terms', '/privacy', '/security']) expect(html, path).toContain(`class="home-foot-by" href="${to}"`);
    }
  });

  it('the homepage links to both', async () => {
    const html = await (await call('/')).text();
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
  });
});
