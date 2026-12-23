// Closing "Need something custom?" on the chat log (/api/account/reach, src/accounts/account.js): kept per account, so one
// admin closing it leaves it there for a server's others, and only in the shape the page sends.
import { describe, expect, it } from 'vitest';
import { accountCookie, call } from '../helpers.js';

const DAY = 86400_000;
const get = async (cookie) => (await call('/api/account/reach', { cookie })).json();
const save = (cookie, closed, headers) => call('/api/account/reach', { method: 'POST', body: { closed }, cookie, headers });

describe('closing “Need something custom?”', () => {
  it('is kept for the account that did it, and no other', async () => {
    const a = await accountCookie('reach-a@example.org'), b = await accountCookie('reach-b@example.org');
    expect(await get(a)).toEqual({ closed: null });
    const first = { n: 1, due: Date.now() + DAY }, second = { n: 2, due: Date.now() + 7 * DAY };
    expect((await save(a, first)).status).toBe(200);
    expect(await get(a)).toEqual({ closed: first });
    expect(await get(b)).toEqual({ closed: null });
    expect((await save(a, second)).status).toBe(200);
    expect(await get(a)).toEqual({ closed: second });
  });

  it('needs an account, and has to be a closing', async () => {
    const good = { n: 1, due: Date.now() + DAY };
    expect((await call('/api/account/reach')).status).toBe(401);
    expect((await save(undefined, good)).status).toBe(401);
    const a = await accountCookie('reach-c@example.org');
    for (const bad of [null, [], 'x', {}, { n: 0, due: good.due }, { n: 1.5, due: good.due }, { n: 1, due: 'soon' }, { n: 1, due: Date.now() + 30 * DAY }]) {
      expect((await save(a, bad)).status).toBe(400);
    }
    expect((await save(a, good, { Origin: 'https://evil.example' })).status).toBe(403);
    expect(await get(a)).toEqual({ closed: null });
  });
});
