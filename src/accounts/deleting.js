// Deleting an mcstats account: "Delete account" on /account (POST /api/account/delete, src/accounts/account.js).
//
// Deleting it leaves every server the account is on, by the same rules as Remove on "Your servers"
// (src/accounts/closing.js), then deletes the account itself:
//   - the only owner of a server with other people on it can't: they make someone else an owner first.
//   - a server they're the last person on closes, and is deleted a week later. With the account gone nobody can undo
//     that, so the page names those servers and sends back the ones the person agreed to (close).
// Every server is asked first, before anything changes, so a refusal leaves everything as it was. The account goes last:
// if something fails on the way, it's still there to try again with.
//
// What a server recorded about a player (playtime, chat, deaths) is that server's and stays. What tied it to the account
// goes: the role, the linked player, and the email on its page views.
import { KEEP_SECONDS, leaveServer } from './closing.js';
import { emailTag } from './session.js';
import { tenantStub } from '../core/tenantenv.js';

const names = (list) => list.map((r) => r.name).join(', ');

// Every open server that may know this account: on its list now or before, its own, one it's linked to a player on, or
// one whose last census (src/site/census.js) had it as a member.
async function serversOf(env, account) {
  const { results } = await env.DIRECTORY.prepare(
    `SELECT id, slug, name, owner_email FROM servers WHERE closed_at IS NULL AND (owner_email = ?2 OR id IN (
       SELECT server_id FROM account_servers WHERE account_id = ?1
       UNION SELECT server_id FROM account_players WHERE account_id = ?1
       UNION SELECT server_id FROM player_links WHERE account_id = ?1
       UNION SELECT server_id FROM server_census WHERE instr(data, ?3) > 0)) ORDER BY name`
  ).bind(account.id, account.email, await emailTag(env, account.email)).all();
  return results;
}

// b: { confirm?: true, close?: [slugs] }. Returns { status, body }; the account is gone when body.ok is true. Without
// confirm, or when a server would close that isn't in close, nothing changes and the answer says what would happen:
// { ok: false, confirm: 'delete', closes: [{ slug, name }], deletes_at }.
export async function deleteAccount(env, account, b) {
  const servers = await serversOf(env, account);
  const checks = await Promise.all(servers.map((r) => tenantStub(env, r.id).leave(account.email, { check: true })));
  const having = (test) => servers.filter((r, i) => test(checks[i]));

  const stuck = having((c) => c.error === 'only_owner');
  if (stuck.length) {
    return { status: 409, body: {
      error: `You’re the only owner of ${names(stuck)}, and other people are still on ${stuck.length === 1 ? 'it' : 'them'}. Make someone else an owner first (Admin → Roles on the server’s page), then delete your account.`,
      reason: 'only_owner',
    } };
  }
  const legacy = having((c) => c.error === 'legacy');
  if (legacy.length) return { status: 409, body: { error: `You’re the last person on ${names(legacy)}, which can’t be closed from here.`, reason: 'legacy' } };

  const closes = having((c) => c.last).map(({ slug, name }) => ({ slug, name }));
  const agreed = Array.isArray(b.close) ? b.close : [];
  if (b.confirm !== true || !closes.every((s) => agreed.includes(s.slug))) {
    return { status: 200, body: { ok: false, confirm: 'delete', closes, deletes_at: Math.floor(Date.now() / 1000) + KEEP_SECONDS } };
  }

  for (const r of servers) {
    const out = await leaveServer(env, account, r, { close: closes.some((s) => s.slug === r.slug) });
    // someone joined or left since it was asked
    if (out.body.ok !== true) return { status: 409, body: { error: `Your account wasn’t deleted, because something changed on ${r.name}. Try again.`, reason: 'changed' } };
    await tenantStub(env, r.id).forgetAccount(account.email);
  }

  const db = env.DIRECTORY;
  const byId = ['sessions', 'account_servers', 'account_players', 'player_links', 'account_logins', 'account_pictures'];
  const byEmail = ['login_codes', 'internal_access', 'internal_links', 'site_viewers'];
  // all or nothing, and the account itself after everything that points to it
  await db.batch([
    ...byId.map((t) => db.prepare(`DELETE FROM ${t} WHERE account_id = ?`).bind(account.id)),
    ...byEmail.map((t) => db.prepare(`DELETE FROM ${t} WHERE email = ?`).bind(account.email)),
    db.prepare('DELETE FROM accounts WHERE id = ?').bind(account.id),
  ]);
  console.log(`account: ${account.id} deleted, ${closes.length} of its ${servers.length} servers closed`);
  return { status: 200, body: { ok: true } };
}
