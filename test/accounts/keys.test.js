// The Liveview keys an account has changed (/api/account/keys, src/accounts/account.js): kept per account, only ever its
// own, and only in the shape the page sends.
import { describe, expect, it } from 'vitest';
import { accountCookie, call } from '../helpers.js';

const get = async (cookie) => (await call('/api/account/keys', { cookie })).json();
const save = (cookie, keys, headers) => call('/api/account/keys', { method: 'POST', body: { keys }, cookie, headers });

describe('an account’s Liveview keys', () => {
  it('are kept, replaced and put back, each account’s its own', async () => {
    const a = await accountCookie('keys-a@example.org'), b = await accountCookie('keys-b@example.org');
    expect(await get(a)).toEqual({ keys: null });
    expect((await save(a, { forward: ['ArrowUp'], chat: ['y', null] })).status).toBe(200);
    expect(await get(a)).toEqual({ keys: { forward: ['ArrowUp'], chat: ['y', null] } });
    expect(await get(b)).toEqual({ keys: null });
    expect((await save(a, {})).status).toBe(200);
    expect(await get(a)).toEqual({ keys: null });
  });

  it('need an account, and have to be keys', async () => {
    expect((await call('/api/account/keys')).status).toBe(401);
    expect((await save(undefined, { forward: ['KeyW'] })).status).toBe(401);
    const a = await accountCookie('keys-c@example.org');
    for (const bad of [null, [], 'w', { forward: 'KeyW' }, { forward: [] }, { forward: [1] }, { forward: ['x'.repeat(21)] }, { 'a b': ['w'] }, { forward: ['a\nb'] }]) {
      expect((await save(a, bad)).status).toBe(400);
    }
    expect((await save(a, { forward: ['KeyW'] }, { Origin: 'https://evil.example' })).status).toBe(403);
    expect(await get(a)).toEqual({ keys: null });
  });
});
