// "Use wide mode by default" on /account (/api/account/wide, src/accounts/account.js): kept per account, and put on every server's
// page it opens (window.MCS.wide, src/index.js), so the page is drawn that wide from the start (public/js/dashboard/wide.js).
import { describe, expect, it } from 'vitest';
import { accountCookie, call, makeServer, viewerCookie } from '../helpers.js';

const save = (cookie, wide, headers) => call('/api/account/wide', { method: 'POST', body: { wide }, cookie, headers });
const me = async (cookie) => (await call('/api/account/me', { cookie })).json();
const onPage = async (s, cookie) => {
  const html = await (await call(`/${s.slug}`, { cookie })).text();
  return !!JSON.parse(/window\.MCS=(.*?);<\/script>/s.exec(html)[1]).wide;
};

describe('wide mode by default', () => {
  it('is off until the account switches it on, and only for that account', async () => {
    const s = await makeServer('wide-one');
    const other = await accountCookie('wide-other@example.org');
    expect((await me(s.cookie)).wide).toBe(false);
    expect(await onPage(s, s.cookie)).toBe(false);

    const on = await save(s.cookie, true);
    expect(on.status).toBe(200);
    expect(await on.json()).toEqual({ ok: true, wide: true });
    expect((await me(s.cookie)).wide).toBe(true);
    expect(await onPage(s, s.cookie)).toBe(true);
    // nobody else's, signed in or not
    expect((await me(other)).wide).toBe(false);
    expect(await onPage(s, await viewerCookie(s))).toBe(false);

    expect((await save(s.cookie, false)).status).toBe(200);
    expect(await onPage(s, s.cookie)).toBe(false);
  });

  it('needs an account, this site’s own page and a yes or no', async () => {
    const cookie = await accountCookie('wide-bad@example.org');
    expect((await save(undefined, true)).status).toBe(401);
    expect((await save(cookie, true, { Origin: 'https://evil.example' })).status).toBe(403);
    for (const bad of ['yes', 1, null]) expect((await save(cookie, bad)).status).toBe(400);
    expect((await me(cookie)).wide).toBe(false);
  });
});
