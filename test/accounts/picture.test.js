// Account pictures (src/accounts/picture.js): the letter by default, an uploaded picture (checked by its bytes, shown only to
// its account), Google's picture, the head of a player connected in game, and choosing between them.
import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { accountCookie, call, ORIGIN } from '../helpers.js';
import { imageType } from '../../src/accounts/picture.js';

// the smallest PNG there is: one transparent pixel
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const upload = (cookie, body, type = 'image/png', headers = {}) => fetchSelf('/api/account/picture/upload', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': type, Origin: ORIGIN, ...headers }, body });
const fetchSelf = async (path, init) => (await import('cloudflare:test')).SELF.fetch(`${ORIGIN}${path}`, init);
const pic = async (cookie) => (await call('/api/account/picture', { cookie })).json();
const me = async (cookie) => (await call('/api/account/me', { cookie })).json();

describe('account pictures', () => {
  it('knows a picture by its first bytes', () => {
    expect(imageType(PNG)).toBe('image/png');
    expect(imageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    expect(imageType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(imageType(new TextEncoder().encode('<svg onload=alert(1)>'))).toBe(null);
  });

  it('is the letter until there is something else, and an upload is chosen as it’s made', async () => {
    const a = await accountCookie('pic-a@example.org');
    expect((await me(a)).picture).toEqual({ kind: 'letter', letter: 'P' });
    expect((await pic(a)).choice).toBe('auto');

    // not an image, too big, from another site: refused
    expect((await upload(a, new TextEncoder().encode('<svg/>'), 'image/png')).status).toBe(415);
    expect((await upload(a, PNG, 'image/svg+xml')).status).toBe(415);
    expect((await upload(a, new Uint8Array(210 * 1024).fill(1), 'image/png')).status).toBe(413);
    expect((await upload(a, PNG, 'image/png', { Origin: 'https://evil.example' })).status).toBe(403);

    const res = await upload(a, PNG);
    expect(res.status).toBe(200);
    const after = await res.json();
    expect(after.choice).toBe('upload');
    expect(after.picture.kind).toBe('upload');
    const img = await call(after.picture.url, { cookie: a });
    expect(img.headers.get('Content-Type')).toBe('image/png');
    expect(img.headers.get('Cache-Control')).toContain('private');
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(PNG);
    // nobody else gets it, signed out or as another account
    expect((await call(after.picture.url)).status).toBe(404);
    const b = await accountCookie('pic-b@example.org');
    expect((await call(after.picture.url, { cookie: b })).status).toBe(404);

    // back to the letter by choice, then the upload goes and automatic is the letter again
    const letter = await (await call('/api/account/picture', { method: 'POST', cookie: a, body: { choice: 'letter' } })).json();
    expect(letter.picture.kind).toBe('letter');
    expect((await call('/api/account/picture', { method: 'POST', cookie: a, body: { choice: 'something' } })).status).toBe(400);
    await call('/api/account/picture', { method: 'POST', cookie: a, body: { choice: 'upload' } });
    const gone = await (await call('/api/account/picture/remove', { method: 'POST', cookie: a, body: {} })).json();
    expect(gone.choice).toBe('auto');
    expect(gone.picture.kind).toBe('letter');
  });

  it('uses Google’s picture, and a connected player’s head before it', async () => {
    const a = await accountCookie('pic-g@example.org');
    const acct = await env.DIRECTORY.prepare('SELECT id FROM accounts WHERE email = ?').bind('pic-g@example.org').first();
    await env.DIRECTORY.prepare("INSERT INTO account_logins (provider, subject, account_id, email, picture, created_at) VALUES ('google', 'pg1', ?, 'g@gmail.com', 'https://lh3.googleusercontent.com/a/x=s96-c', 0)").bind(acct.id).run();
    expect((await me(a)).picture.kind).toBe('google');
    // a player on some server (as src/accounts/picture.js notePlayer writes it)
    await env.DIRECTORY.prepare("INSERT INTO servers (id, slug, name, join_salt, join_hash, join_iter, owner_email, created_at) VALUES ('abcdef0123456789', 'pic-srv', 'Pic SMP', 'x', 'x', 1, 'o@example.org', 0)").run();
    await env.DIRECTORY.prepare("INSERT INTO account_players (account_id, server_id, uuid, name, updated_at) VALUES (?, 'abcdef0123456789', '0000000000004000800000000000abcd', 'Alex', 1)").bind(acct.id).run();
    const now = (await me(a)).picture;
    expect(now).toMatchObject({ kind: 'minecraft', name: 'Alex' });
    expect(now.url).toBe('/api/discord/head/0000000000004000800000000000abcd.png?n=Alex');
    const all = await pic(a);
    expect(all.options.map((o) => o.choice)).toEqual(['minecraft:0000000000004000800000000000abcd', 'google', 'letter']);
    expect(all.options[0].servers).toEqual(['Pic SMP']);
    // Google's, by choice
    const g = await (await call('/api/account/picture', { method: 'POST', cookie: a, body: { choice: 'google' } })).json();
    expect(g.picture.kind).toBe('google');
  });
});
