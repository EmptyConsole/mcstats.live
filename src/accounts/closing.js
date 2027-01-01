// Leaving a server, and what happens when nobody's left on it.
//
// Remove on "Your servers" (POST /api/site/mine/remove, src/accounts/myservers.js) is leaving: the account's role on the
// server goes, as well as the server going off its list. The server's own object decides what that means
// (Tenant.leave in src/core/tenant.js):
//   - someone else is still on it: it carries on without them. Its only owner can't leave others without one;
//     they make someone else an owner first (Admin → Roles).
//   - they're the last one: the page asks them to confirm (close), and the server closes.
//
// A closed server is gone from the site straight away: the directory's lookups skip it (src/core/directory.js), so its
// pages, join link, mod key and Discord bot stop, and the mod's open connections are dropped here. Its address
// stays taken for KEEP_SECONDS, while whoever closed it can undo that from /servers ("Keep it",
// POST /api/site/mine/reopen). After that the hourly cron (src/index.js scheduled) deletes it: its object is
// emptied and its directory rows go, and the address is free for a new server.
import { deleteServerRows, forgetSlug } from '../core/directory.js';
import { saveServer } from './myservers.js';
import { tenantStub } from '../core/tenantenv.js';
import { json } from '../core/util.js';

export const KEEP_DAYS = 7;
export const KEEP_SECONDS = KEEP_DAYS * 86400;
// servers deleted per hourly run, at most
const PURGE_BATCH = 20;
const now = () => Math.floor(Date.now() / 1000);

// Ends the mod's connections to a server that has just closed (its WebSockets would otherwise stay up).
async function dropSockets(env, serverId) {
  await Promise.all([env.LINK, env.LIVEVIEW].filter(Boolean).map((ns) => ns.get(ns.idFromName(serverId))
    .fetch('https://do/drop', { method: 'POST' })
    .catch((err) => console.error(`closing: dropping ${serverId}'s connections:`, err.message))));
}

// The account leaves the server `row` (a directory row, open). b.close: they've confirmed closing it, if they're
// the last one. Returns { status, body } for /api/site/mine/remove; the caller takes it off the account's list
// when body.ok is true.
export async function leaveServer(env, account, row, b) {
  const out = await tenantStub(env, row.id).leave(account.email, { close: b.close === true });
  if (out.error === 'only_owner') {
    return { status: 409, body: {
      error: 'You’re this server’s only owner, and other people are still on it. Make one of them an owner first (Admin → Roles on its page), then remove it.',
      reason: 'only_owner',
    } };
  }
  if (out.error === 'legacy') return { status: 409, body: { error: 'This server can’t be closed from here.', reason: 'legacy' } };
  // the last one: nothing has changed yet; the page asks them, and sends close: true if they mean it
  if (out.last) return { status: 200, body: { ok: false, confirm: 'close', name: row.name, slug: row.slug, deletes_at: now() + KEEP_SECONDS } };
  if (out.closed) {
    await env.DIRECTORY.prepare('UPDATE servers SET closed_at = ?, closed_by = ? WHERE id = ?').bind(out.closed_at, account.id, row.id).run();
    forgetSlug(row.slug);
    await dropSockets(env, row.id);
    console.log(`closing: ${row.slug} closed by its last person; deleted after ${new Date((out.closed_at + KEEP_SECONDS) * 1000).toISOString()}`);
    return { status: 200, body: { ok: true, closed: true, deletes_at: out.closed_at + KEEP_SECONDS } };
  }
  // the directory's owner is who /new's setup is for: it follows the server's own owners
  if (out.left && row.owner_email === account.email && out.owner) {
    await env.DIRECTORY.prepare('UPDATE servers SET owner_email = ? WHERE id = ?').bind(out.owner, row.id).run();
    forgetSlug(row.slug);
  }
  return { status: 200, body: { ok: true, left: !!out.left } };
}

// The servers this account closed that haven't been deleted yet: [{ slug, name, closed_at, deletes_at }].
export async function closingFor(env, account) {
  const { results } = await env.DIRECTORY.prepare(
    'SELECT slug, name, closed_at FROM servers WHERE closed_by = ? AND closed_at IS NOT NULL ORDER BY closed_at DESC'
  ).bind(account.id).all();
  return results.map((r) => ({ ...r, deletes_at: r.closed_at + KEEP_SECONDS }));
}

// "Keep it": the account that closed a server opens it again, with the role it had, and it's back on its list.
export async function reopenServer(env, account, slug) {
  const row = typeof slug === 'string' ? await env.DIRECTORY.prepare(
    'SELECT id, slug, owner_email FROM servers WHERE slug = ? AND closed_by = ? AND closed_at IS NOT NULL'
  ).bind(slug, account.id).first() : null;
  if (!row) return json({ error: 'That server isn’t one you closed, or it has already been deleted.' }, 404);
  const out = await tenantStub(env, row.id).reopen();
  const owner = out.role === 'owner' ? account.email : row.owner_email;
  await env.DIRECTORY.prepare('UPDATE servers SET closed_at = NULL, closed_by = NULL, owner_email = ? WHERE id = ?').bind(owner, row.id).run();
  forgetSlug(row.slug);
  await saveServer(env, account.id, row.id);
  console.log(`closing: ${row.slug} reopened`);
  return json({ ok: true });
}

// What's left of a server ({ id, slug }) whose own object has just been emptied: its connections, recordings and directory rows.
export async function deleteServer(env, r) {
  await dropSockets(env, r.id);
  if (env.REWINDS) await env.REWINDS.get(env.REWINDS.idFromName(r.id)).wipe(); // its recordings (src/moderation/store.js)
  await deleteServerRows(env, r.id);
  forgetSlug(r.slug);
}

// The hourly run: closed servers whose week is up are deleted, a batch at a time.
export async function purgeClosed(env) {
  const { results } = await env.DIRECTORY.prepare(
    'SELECT id, slug FROM servers WHERE closed_at IS NOT NULL AND closed_at <= ? ORDER BY closed_at LIMIT ?'
  ).bind(now() - KEEP_SECONDS, PURGE_BATCH).all();
  for (const r of results) {
    const out = await tenantStub(env, r.id).purgeClosed();
    // its own object says it's open (reopened while this ran): the directory catches up rather than deleting it
    if (out.error) {
      await env.DIRECTORY.prepare('UPDATE servers SET closed_at = NULL, closed_by = NULL WHERE id = ?').bind(r.id).run();
      continue;
    }
    await deleteServer(env, r);
    console.log(`closing: ${r.slug} deleted, a week after it closed; its address is free`);
  }
  return results.length;
}
