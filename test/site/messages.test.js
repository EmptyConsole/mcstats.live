// /internals/servers/messages (src/site/messages.js): emailing a server's owners without seeing who they are.
import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountCookie, call, makeServer } from '../helpers.js';

const OPERATOR = 'operator@example.org';
let mails = [];
beforeEach(() => {
  mails = [];
  vi.spyOn(console, 'log').mockImplementation((m) => { const x = /^email to (\S+): (.*)\n([\s\S]*)/.exec(String(m)); if (x) mails.push({ to: x[1], subject: x[2], text: x[3] }); });
});
afterEach(() => vi.restoreAllMocks());
const send = (cookie, body) => call('/api/internal/messages', { method: 'POST', cookie, body });

describe('a message to a server’s owners', () => {
  it('goes to each of them, and nothing says who they are', async () => {
    const s = await makeServer('msg-one', { owner: 'secret-owner@example.org' });
    await call(`/api/site/servers/${s.slug}/invite`, { method: 'POST', cookie: s.cookie, body: { email: 'msg-admin@example.org', role: 'admin' } });
    await accountCookie('msg-admin@example.org');
    mails = [];
    const op = await accountCookie(OPERATOR);
    const list = await call('/api/internal/messages', { cookie: op });
    const before = await list.text();
    expect(before).toContain('msg-one');
    const res = await send(op, { id: s.id, subject: 'About your\nserver', body: 'Hello!\n\n<b>Hi</b>' });
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await res.text();
    expect(JSON.parse(after)).toMatchObject({ ok: true, sent: 1, of: 1, messages: [{ slug: 'msg-one', subject: 'About your server', sent: 1, sent_by: OPERATOR }] });
    for (const text of [before, after]) expect(text).not.toContain('secret-owner');
    expect(mails.map((m) => m.to)).toEqual(['secret-owner@example.org']); // owners, not its admins
    expect(mails[0].subject).toBe('About your server');
    expect(mails[0].text).toContain('can’t see your email address');
    expect(JSON.stringify((await env.DIRECTORY.prepare('SELECT * FROM server_messages').all()).results)).not.toContain('secret-owner');
  });

  it('can be tried on yourself first', async () => {
    const s = await makeServer('msg-test');
    const res = await send(await accountCookie(OPERATOR), { id: s.id, subject: 'Hi', body: 'Text', test: true });
    expect(await res.json()).toEqual({ ok: true, test: true });
    expect(mails.map((m) => m.to)).toEqual([OPERATOR]);
    expect(await env.DIRECTORY.prepare('SELECT COUNT(*) AS n FROM server_messages WHERE server_id = ?').bind(s.id).first('n')).toBe(0);
  });

  it('takes the right to change servers, and a subject and a message', async () => {
    const s = await makeServer('msg-who');
    const op = await accountCookie(OPERATOR);
    const good = { id: s.id, subject: 'Hi', body: 'Text' };
    expect((await send(null, good)).status).toBe(403);
    expect((await send(s.cookie, good)).status).toBe(403);
    await call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'msg-reader@example.org', pages: ['servers'], edit: false } });
    const reader = await accountCookie('msg-reader@example.org');
    expect((await call('/api/internal/messages', { cookie: reader })).status).toBe(200);
    expect((await send(reader, good)).status).toBe(403);
    await call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'msg-reader@example.org', pages: ['analytics'], edit: false } });
    expect((await call('/api/internal/messages', { cookie: reader })).status).toBe(403);
    for (const [b, field, status] of [[{ ...good, id: 'x' }, 'id', 404], [{ ...good, subject: ' ' }, 'subject', 400], [{ ...good, subject: 'x'.repeat(121) }, 'subject', 400], [{ ...good, body: '' }, 'body', 400], [{ ...good, body: 'x'.repeat(4001) }, 'body', 400]]) {
      const res = await send(op, b);
      expect(res.status).toBe(status);
      expect((await res.json()).field).toBe(field);
    }
    expect(mails).toEqual([]);
  });
});
