// /internal/servers/messages: an email from mcstats.live to a server's owners, written by someone who runs the site, without
// them learning who it goes to. The server's own object says who its owners are, this sends each their own email, and only how
// many there were comes back or is kept (server_messages in the DIRECTORY).
//
//   GET  /api/internal/messages   { me, servers: [{ id, slug, name, linked }], messages: [{ id, slug, name, subject, body, sent_by, sent_at, sent }] }
//   POST /api/internal/messages   { id, subject, body } to its owners, or { ..., test: true } to whoever is writing it, to see it first
//
// Sending takes what changing a server does (edit, on Servers and limits). An owner who replies shows their address: replies go to
// REPLY_TO, and the email says so.
import { operatorEmail } from '../accounts/expirymail.js';
import { sendEmail } from '../accounts/email.js';
import { limit, tooMany } from '../core/limiter.js';
import { tenantStub } from '../core/tenantenv.js';
import { json } from '../core/util.js';

export const MAX_SUBJECT = 120, MAX_BODY = 4000;
const REPLY_TO = 'consoleempty@gmail.com';
const SHOWN = 50;
const now = () => Math.floor(Date.now() / 1000);

export async function messages(env, me) {
  const [servers, sent] = await env.DIRECTORY.batch([
    env.DIRECTORY.prepare('SELECT id, slug, name, linked_at FROM servers WHERE closed_at IS NULL ORDER BY name COLLATE NOCASE, slug'),
    env.DIRECTORY.prepare(`SELECT m.id, s.slug, s.name, m.subject, m.body, m.sent_by, m.sent_at, m.sent FROM server_messages m JOIN servers s ON s.id = m.server_id
      ORDER BY m.sent_at DESC, m.id DESC LIMIT ?`).bind(SHOWN),
  ]);
  return {
    me: { email: me.email, edit: me.edit }, max: { subject: MAX_SUBJECT, body: MAX_BODY },
    servers: servers.results.map((s) => ({ id: s.id, slug: s.slug, name: s.name, linked: s.linked_at != null })), messages: sent.results,
  };
}

export async function sendMessage(env, me, b) {
  if (!me.edit) return json({ error: 'You can read what was sent, but not send messages.' }, 403);
  const row = await env.DIRECTORY.prepare('SELECT id, slug, name FROM servers WHERE id = ? AND closed_at IS NULL').bind(String(b.id || '')).first();
  if (!row) return json({ error: 'Pick a server. If you did, it’s gone: reload the page.', field: 'id' }, 404);
  const subject = typeof b.subject === 'string' ? b.subject.replace(/\s+/g, ' ').trim() : '';
  const text = typeof b.body === 'string' ? b.body.replace(/\r\n?/g, '\n').trim() : '';
  if (!subject || subject.length > MAX_SUBJECT) return json({ error: `The subject is 1 to ${MAX_SUBJECT} characters.`, field: 'subject' }, 400);
  if (!text || text.length > MAX_BODY) return json({ error: `The message is 1 to ${MAX_BODY} characters.`, field: 'body' }, 400);
  const origin = (env.SITE_ORIGIN || 'https://mcstats.live').replace(/\/+$/, '');
  const mail = { ...operatorEmail({ name: row.name, slug: row.slug, origin, subject, body: text }), replyTo: REPLY_TO };
  if (b.test === true) {
    return (await sendEmail(env, { to: me.email, ...mail })) ? json({ ok: true, test: true }) : json({ error: 'The email couldn’t be sent. Try again.' }, 502);
  }
  const few = await limit(env, [[`server-message:${row.id}`, 10, 86400]]);
  if (!few.ok) return tooMany(few.retry);
  const to = await tenantStub(env, row.id).ownerEmails();
  if (!to.length) return json({ error: 'None of this server’s owners has an mcstats account any more, so there’s nobody to email.' }, 409);
  let sent = 0;
  for (const email of to) if (await sendEmail(env, { to: email, ...mail })) sent += 1;
  if (!sent) return json({ error: 'The email couldn’t be sent. Try again.' }, 502);
  await env.DIRECTORY.prepare('INSERT INTO server_messages (server_id, subject, body, sent_by, sent_at, sent) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(row.id, subject, text, me.email, now(), sent).run();
  console.log(`internal: ${me.email} emailed the owners of ${row.slug} (${sent} of ${to.length})`);
  return json({ ok: true, sent, of: to.length, ...(await messages(env, me)) });
}
