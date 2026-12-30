// A server whose mod says record_chat=false (X-MCS-Record-Chat, mod 2.31.0): its page tells everyone, admins too, to leave out
// the Chat log (public/js/dashboard/app.js chatLogShown reads pages_off). test/live/pagesoff.test.js has the website's switches.
import { describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';
import { accountCookie, call, makeServer, newKey, ORIGIN, viewerCookie } from '../helpers.js';

const online = async (key, record, backend) => {
  const res = await SELF.fetch(`${ORIGIN}/api/ingest/online`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(record && { 'X-MCS-Record-Chat': record }), ...(backend && { 'X-MCS-Backend': backend }) },
    body: JSON.stringify({ players: [] }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
};
const page = async (s, cookie) => {
  const res = await call(`/${s.slug}`, { cookie });
  expect(res.status).toBe(200);
  return JSON.parse((await res.text()).match(/window\.MCS=(\{.*?\});<\/script>/s)[1]);
};

describe('a server that does not record chat', () => {
  it('says so on its page, to guests, members and admins, until it records again', async () => {
    const s = await makeServer('rec-off');
    const key = await newKey(s);
    const guest = await viewerCookie(s);
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'steve@example.org', role: 'member' } });
    const member = await accountCookie('steve@example.org');

    await online(key, 'on');
    expect(await page(s, guest)).not.toHaveProperty('pages_off.chat_log');

    await online(key, 'off');
    expect(await page(s, guest)).toMatchObject({ pages_off: { chat_log: ['mod'] }, admin: false });
    expect(await page(s, member)).toMatchObject({ pages_off: { chat_log: ['mod'] }, admin: false });
    // admins don't get it either
    expect(await page(s, s.cookie)).toMatchObject({ pages_off: { chat_log: ['mod'] }, admin: true });
    // what else reads the log (Liveview's recent activity) still gets joins and deaths
    expect((await call(`/${s.slug}/api/chat`, { cookie: guest })).status).toBe(200);

    await online(key, 'on');
    expect(await page(s, guest)).not.toHaveProperty('pages_off.chat_log');
    // and an older mod, which says nothing, counts as recording
    await online(key, 'off');
    await online(key, null);
    expect(await page(s, guest)).not.toHaveProperty('pages_off.chat_log');
  });

  it('on a network, only when every server has it off', async () => {
    const s = await makeServer('rec-net');
    const key = await newKey(s);
    const guest = await viewerCookie(s);
    await online(key, 'off', 'lobby');
    await online(key, 'on', 'survival');
    expect(await page(s, guest)).not.toHaveProperty('pages_off.chat_log');
    await online(key, 'off', 'survival');
    expect(await page(s, guest)).toMatchObject({ pages_off: { chat_log: ['mod'] } });
  });
});
