// The changelog: that CHANGELOG.md's headings are kept as AGENTS.md says, and who may see /internal/changelog, which lists the commits.
import { beforeAll, describe, expect, it } from 'vitest';
import FULL from '../../CHANGELOG.md?raw';
import { accountCookie, call } from '../helpers.js';

let op;
beforeAll(async () => { op = await accountCookie('operator@example.org'); });

it('every day in CHANGELOG.md ends with a GitHub username, a person’s', () => {
  const days = [...FULL.matchAll(/^## (\d{4}-\d\d-\d\d.*)$/gm)].map((m) => m[1]);
  expect(days.length).toBeGreaterThan(0);
  for (const d of days) {
    const [, ...rest] = d.split(' · '), who = rest.pop() || '';
    expect(who, d).toMatch(/^[A-Za-z0-9-]+$/); // (not the names they commit as, which can have spaces)
    expect(['ShyGuy', 'Fang Hai Sen'], d).not.toContain(who);
    expect(who, d).not.toMatch(/claude|cursor|copilot|codex/i);
  }
});

describe('the page', () => {
  it('is only for those given it', async () => {
    const helper = await accountCookie('reader@example.org');
    const see = async () => [(await call('/internal/changelog', { cookie: helper })).status, (await call('/js/site/internal.js', { cookie: helper })).status];
    const grant = (body) => call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'reader@example.org', ...body } });
    expect(await see()).toEqual([403, 403]);
    await grant({ pages: ['github'] });
    expect(await see()).toEqual([403, 403]);
    expect((await grant({ pages: ['changelog'] })).status).toBe(200);
    expect(await see()).toEqual([200, 200]);
    expect((await call('/api/internal/servers', { cookie: helper })).status).toBe(403);
    await grant({ remove: true });
    expect(await see()).toEqual([403, 403]);
  });
});
