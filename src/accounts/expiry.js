// Pages nobody uses are deleted, after their owners have been told twice. Two kinds:
//
//   unlinked   the page was made, but no Minecraft server was ever linked to it. Its owners are emailed 48 hours after it was
//              made, and again a day before it's deleted, 7 days after it was made.
//   inactive   its mod hasn't been heard from: taken off the Minecraft server, or the server has been off all along. Emailed
//              after 23 days, and again a day before it's deleted, after 30.
//
// Any upload from the mod puts an end to it (Tenant.noteUpload clears EXPIRY). The server's own object knows when that was, so it's
// asked before every step and again as it deletes itself (Tenant.expire); the directory only says which servers to ask. Nothing is
// deleted until both emails have been sent: one that couldn't be is tried again the next hour, and the date moves with it.
//
// Servers that were due a reminder before there were any (site_settings expiry_from, set when this was added) are left alone, and
// say nothing of a deletion on their pages, until expiry_old lists their kind. Then they're all emailed on the next hourly run, and
// an unlinked one is deleted 5 days after that, or 7 after it was made if that's later. How: docs/HOW-IT-WORKS.md, Pages nobody uses.
//
// The hourly cron (src/index.js scheduled) runs sweepExpiring. What the pages say of it comes from expiryOf: /new and /servers
// (src/site/site.js, src/accounts/myservers.js), and the line at the top of an inactive server's own pages, for its admins.
import { REPLY_TO, sendEmail } from './email.js';
import { inactiveEmail, unlinkedEmail } from './expirymail.js';
import { deleteServer } from './closing.js';
import { setupCode } from './linking.js';
import { tenantStub } from '../core/tenantenv.js';

export const HOUR = 3600, DAY = 86400;
export const REMIND_AFTER = 48 * HOUR; // an unlinked page's first email, after it was made
export const UNLINKED_FOR = 7 * DAY;
export const UNLINKED_NOTICE = 5 * DAY; // and it always gets at least this long after that email
export const INACTIVE_FOR = 30 * DAY;
export const INACTIVE_NOTICE = 7 * DAY;
export const LAST_CALL = DAY; // the second email, before it's deleted
const SHOWN_AFTER = 7 * DAY; // an inactive server's admins are told on its pages from here on
const MAX_RUN = 200; // servers asked per run
const now = () => Math.floor(Date.now() / 1000);

// What a server's settings say about it, for expiryOf.
export function expiryFacts(s) {
  let expiry = null;
  try { expiry = JSON.parse(s.EXPIRY || 'null'); } catch { /* none */ }
  return {
    first: Number(s.FIRST_UPLOAD_AT) || null, last: Number(s.LAST_UPLOAD_AT) || Number(s.FIRST_UPLOAD_AT) || null,
    // kept: never deleted. Ticked on /internals/servers; until someone has said, only the server from before servers had their own is
    kept: s.EXPIRY_KEEP ? s.EXPIRY_KEEP === '1' : s.LEGACY === '1', paused: s.PAUSED === '1', tz: s.TZ_NAME || 'UTC', expiry,
  };
}

// Whether a Minecraft server was ever linked to it: until then there's no page to show (src/index.js).
export const isLinked = (settings) => !!settings.FIRST_UPLOAD_AT || settings.LEGACY === '1' || settings.PAUSED === '1';

// { from, old: [kinds] }: from when this applies by itself, and which of the servers due before that it applies to as well.
// Remembered for a minute. With no expiry_from (a database without the migration), nothing is ever due.
let kept = null;
export const forgetPolicy = () => { kept = null; };
export async function expiryPolicy(env) {
  if (kept && Date.now() - kept.at < 60_000) return kept.policy;
  const { results } = await env.DIRECTORY.prepare("SELECT key, value FROM site_settings WHERE key IN ('expiry_from', 'expiry_old')").all();
  const v = Object.fromEntries(results.map((r) => [r.key, r.value]));
  const policy = { from: Number(v.expiry_from) || Infinity, old: String(v.expiry_old || '').split(',').map((k) => k.trim()).filter(Boolean) };
  kept = { at: Date.now(), policy };
  return policy;
}

// Where a server is on the way to being deleted, or null when it isn't:
//   { kind, since, due, deletes_at, warned, last_call }
// since: when it was made, or its mod last heard from. due: when the first email goes. deletes_at: null while it's left alone.
export function expiryOf(facts, createdAt, policy, t = now()) {
  if (facts.kept || facts.paused) return null;
  const kind = facts.first ? 'inactive' : 'unlinked';
  const since = facts.first ? facts.last : createdAt;
  if (kind === 'inactive' && t - since < SHOWN_AFTER) return null;
  const [all, notice, until] = kind === 'inactive' ? [INACTIVE_FOR, INACTIVE_NOTICE, INACTIVE_FOR - INACTIVE_NOTICE] : [UNLINKED_FOR, UNLINKED_NOTICE, REMIND_AFTER];
  let due = since + until;
  // an unlinked page from before is one made before; an inactive one is one whose first email would have gone before
  const before = (kind === 'inactive' ? due : since) < policy.from;
  const e = facts.expiry?.kind === kind ? facts.expiry : null;
  if (!e && before && !policy.old.includes(kind)) return { kind, since, due: null, deletes_at: null, warned: false, last_call: false };
  if (before && kind === 'unlinked') due = since; // (one made in the 48 hours before is emailed with the rest)
  return { kind, since, due, deletes_at: e ? e.delete_at : Math.max(since + all, Math.max(t, due) + notice), warned: !!e, last_call: !!e?.final_at };
}

// What a page is told about it (never more than its admins may know).
export const expiryShown = (x) => x && { kind: x.kind, since: x.since, deletes_at: x.deletes_at, last_call: x.last_call };

// What the people who run the site are told (/internals/servers): that, and when each email went or goes. held: left alone until
// expiry_old says otherwise. kept: it's never deleted, however long it's quiet.
export function expiryReport(facts, createdAt, policy, t = now()) {
  if (facts.kept || facts.paused) return { kept: true };
  const x = expiryOf(facts, createdAt, policy, t);
  if (!x) return null;
  const e = x.warned ? facts.expiry : null;
  return { kind: x.kind, since: x.since, held: x.deletes_at == null, due: x.due, deletes_at: x.deletes_at, first_email: e?.warned_at ?? null, last_email: e?.final_at ?? null };
}

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

// The hourly run. t: when it is (tests say).
export async function sweepExpiring(env, t = now()) {
  forgetPolicy();
  const policy = await expiryPolicy(env);
  const { results } = await env.DIRECTORY.prepare(
    `SELECT s.id, s.slug, s.name, s.owner_email, s.created_at, s.linked_at FROM servers s LEFT JOIN server_census c ON c.server_id = s.id
     WHERE s.closed_at IS NULL AND (
       (s.linked_at IS NULL AND CASE WHEN s.created_at < ?3 THEN ?4 ELSE s.created_at <= ?1 END)
       OR (s.linked_at IS NOT NULL AND MAX(s.linked_at, COALESCE(json_extract(c.data, '$.last_upload_at'), 0)) <= ?2))
     ORDER BY s.created_at LIMIT ?5`
  ).bind(t - REMIND_AFTER, t - (INACTIVE_FOR - INACTIVE_NOTICE), Number.isFinite(policy.from) ? policy.from : 2 ** 52, policy.old.includes('unlinked') ? 1 : 0, MAX_RUN).all();
  const did = { asked: results.length, warned: 0, last: 0, deleted: 0 };
  // one at a time: there are few, and the email service takes two a second
  for (const row of results) {
    try {
      const what = await one(env, row, policy, t);
      if (what) did[what] += 1;
    } catch (err) {
      console.error(`expiry: ${row.slug}:`, err.message);
    }
  }
  if (did.warned || did.last || did.deleted) console.log(`expiry: ${JSON.stringify(did)}`);
  return did;
}

async function one(env, row, policy, t) {
  const stub = tenantStub(env, row.id);
  const facts = await stub.expiryFacts();
  if (facts.expired) { // emptied on an earlier run that couldn't finish
    await deleteServer(env, row);
    return 'deleted';
  }
  const x = expiryOf(facts, row.created_at, policy, t);
  if (!x || x.deletes_at == null || t < x.due) return null;
  const e = facts.expiry?.kind === x.kind ? facts.expiry : null;
  const mark = { kind: x.kind, last: facts.last };
  if (!e) {
    if (!(await tell(env, stub, row, facts, x, false))) return null;
    return (await stub.setExpiry({ ...mark, warned_at: t, delete_at: x.deletes_at })).ok ? 'warned' : null;
  }
  if (!e.final_at) {
    if (t < e.delete_at - LAST_CALL) return null;
    const delete_at = Math.max(e.delete_at, t + LAST_CALL); // (a whole day after this email, however late it is)
    if (!(await tell(env, stub, row, facts, { ...x, deletes_at: delete_at }, true))) return null;
    return (await stub.setExpiry({ ...e, ...mark, delete_at, final_at: t })).ok ? 'last' : null;
  }
  if (t < e.delete_at) return null;
  if ((await stub.expire(t)).error) return null;
  await deleteServer(env, row);
  console.log(`expiry: ${row.slug} deleted: ${x.kind === 'unlinked' ? 'never linked' : 'its mod wasn’t heard from for 30 days'}; its address is free`);
  return 'deleted';
}

// Emails its owners. True when one of them was sent, or there's nobody with an account to tell.
async function tell(env, stub, row, facts, x, last) {
  const to = await stub.ownerEmails();
  if (!to.length) return true;
  const origin = (env.SITE_ORIGIN || 'https://mcstats.live').replace(/\/+$/, '');
  const about = { name: row.name, slug: row.slug, origin, deletes_at: x.deletes_at, since: x.since, tz: facts.tz, last };
  const mail = x.kind === 'unlinked' ? unlinkedEmail({ ...about, code: await setupCode(env, row) }) : inactiveEmail(about);
  let sent = 0;
  for (const email of to) {
    if (await sendEmail(env, { to: email, ...mail, replyTo: REPLY_TO })) sent += 1;
    if (env.EMAIL_DEV_LOG !== '1') await pause(600);
  }
  console.log(`expiry: ${row.slug} ${x.kind}${last ? ', last call' : ''}: emailed ${sent} of ${to.length}`);
  return sent > 0;
}
