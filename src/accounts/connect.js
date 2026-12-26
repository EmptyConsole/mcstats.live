// Players connecting their mcstats account from in game (mod 2.3.0).
//
// In game, /mcstats connect (or Connect Account in the /mcstats menu) opens an anvil: the player types the
// email of their mcstats account and clicks the result. The mod sends it here over its web chat connection
// (src/live/link.js) as { type: 'account', id, action: 'connect', uuid, name, email }, and this side keeps it as a
// request (player_accounts, src/core/schema.js v5) and emails that address to say so.
//
// Typing an email proves nothing about it, so a request alone does nothing. It counts once someone signed in
// to the website with that email says yes, on the Chat log (POST /api/chat/connect): both sides have then
// shown who they are, the player in game and the account with its emailed code. From then on that account
// sends chat from the website as the player (src/live/link.js playerFor), and the admin page shows it on the
// player's profile. Either side can undo it: the player in game (action 'disconnect'), the account by saying
// no, an admin on Admin → Players.
//
// Only on a server that lets players link themselves (src/accounts/chatlink.js mayLink). An account that isn't a member
// of the server yet becomes one by saying yes.
//
//   action 'status'      -> { ok, email, confirmed }   what the player has (email null: nothing)
//   action 'connect'     -> { ok, email, confirmed: false, emailed } or { ok: false, error }
//   action 'disconnect'  -> { ok }
import { cleanEmail, EMAIL_RE } from './session.js';
import { sendEmail } from './email.js';
import { limit } from '../core/limiter.js';
import { UUID_RE } from '../core/util.js';
import { forgetPlayer } from './picture.js';
import { forgetLink, mayLink, playerElsewhere, readChatLink } from './chatlink.js';
import { forgetPerms, setRoleStmt } from './roles.js';

const IGN_RE = /^[A-Za-z0-9_.]{1,20}$/;
// a request waits this long for its yes
export const REQUEST_HOURS = 48;
// requests a player can make in a day (each one sends an email)
const TRIES_PER_DAY = 5;
// How many of those emails one address gets in a day, from every server together, and how many one server sends. The mod says who
// is asking, and anyone can make a server and hold its key, so neither can be counted by player. Past either, the
// request is there all the same and the account sees it on the Chat log; only the email isn't sent.
const MAILS_PER_ADDRESS = 5;
const MAILS_PER_SERVER = 200;
const NOT_HERE = 'Players can\'t link their own account on this server. An admin can link it for you on the website (Admin, Players).';
const now = () => Math.floor(Date.now() / 1000);
const today = () => Math.floor(Date.now() / 86_400_000);

// The player with this email confirmed, as { uuid, name } (their newest name on record), or null.
export async function connectedPlayer(db, email) {
  const e = cleanEmail(email);
  if (!e) return null;
  try {
    return await db.prepare(
      `SELECT a.uuid, COALESCE(p.name, a.name) AS name FROM player_accounts a LEFT JOIN players p ON p.uuid = a.uuid
       WHERE a.email = ? AND a.confirmed_at IS NOT NULL ORDER BY a.confirmed_at DESC LIMIT 1`
    ).bind(e).first();
  } catch {
    return null; // a database from before the table
  }
}

// A request waiting for this email's yes, as { uuid, name, requested_at }, or null.
export async function pendingFor(db, email) {
  const e = cleanEmail(email);
  if (!e) return null;
  try {
    return await db.prepare(
      `SELECT uuid, name, requested_at FROM player_accounts
       WHERE email = ? AND confirmed_at IS NULL AND requested_at > ? ORDER BY requested_at DESC LIMIT 1`
    ).bind(e, now() - REQUEST_HOURS * 3600).first();
  } catch {
    return null;
  }
}

// Every player's connected (or asked-for) email, for the admin page: [{ uuid, name, email, requested_at, confirmed_at }].
export async function connectedList(db) {
  try {
    return (await db.prepare(
      `SELECT a.uuid, COALESCE(p.name, a.name) AS name, a.email, a.requested_at, a.confirmed_at
       FROM player_accounts a LEFT JOIN players p ON p.uuid = a.uuid
       WHERE a.confirmed_at IS NOT NULL OR a.requested_at > ? ORDER BY name COLLATE NOCASE`
    ).bind(now() - REQUEST_HOURS * 3600).all()).results;
  } catch {
    return [];
  }
}

// One message from the mod. page: this server's pages ("https://…/<slug>/"), for the email's link.
export async function accountRequest(env, m, page) {
  const db = env.DB;
  const uuid = typeof m.uuid === 'string' && UUID_RE.test(m.uuid) ? m.uuid.toLowerCase() : null;
  const name = typeof m.name === 'string' && IGN_RE.test(m.name) ? m.name : null;
  if (!uuid || !name) return { ok: false, error: 'bad message' };
  const row = await db.prepare('SELECT email, confirmed_at, requested_at, tries, tries_day FROM player_accounts WHERE uuid = ?').bind(uuid).first();
  const live = row && (row.confirmed_at || row.requested_at > now() - REQUEST_HOURS * 3600) ? row : null;

  if (m.action === 'status') return { ok: true, email: live?.email ?? null, confirmed: !!live?.confirmed_at };

  if (m.action === 'disconnect') {
    await db.prepare('DELETE FROM player_accounts WHERE uuid = ?').bind(uuid).run();
    if (live?.confirmed_at) await Promise.all([forgetPlayer(env, uuid), forgetLink(env, uuid)]);
    return { ok: true, had: live?.email ?? null };
  }

  if (m.action !== 'connect') return { ok: false, error: 'bad message' };
  if (!(await mayLink(db, uuid, name))) return { ok: false, error: NOT_HERE };
  const email = cleanEmail(m.email);
  if (!EMAIL_RE.test(email) || email.length > 120) return { ok: false, error: `${String(m.email).slice(0, 60)} isn't an email address` };
  if (live?.confirmed_at && live.email.toLowerCase() === email) return { ok: false, error: `You're already connected to ${email}.` };
  const tries = row && row.tries_day === today() ? row.tries : 0;
  if (tries >= TRIES_PER_DAY) return { ok: false, error: 'You have asked too many times today. Try again tomorrow.' };

  // a new request replaces what the player had, a connected email too: the new one counts once it's confirmed
  await db.prepare(
    `INSERT INTO player_accounts (uuid, name, email, requested_at, confirmed_at, tries, tries_day) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6)
     ON CONFLICT(uuid) DO UPDATE SET name = ?2, email = ?3, requested_at = ?4, confirmed_at = NULL, tries = ?5, tries_day = ?6`
  ).bind(uuid, name, email, now(), tries + 1, today()).run();
  // the email connected before isn't any more, so that account's picture stops being this player
  if (live?.confirmed_at) await Promise.all([forgetPlayer(env, uuid), forgetLink(env, uuid)]);

  // (from the database: this runs in the server's web chat connection, whose env has its id but not its name)
  const named = await db.prepare("SELECT value FROM settings WHERE key = 'NAME'").first();
  const server = named?.value || 'the Minecraft server';
  const where = page ? `${page.replace(/\/$/, '')}#/chat` : null;
  const mail = await limit(env, [
    [`connect-mail:${env.TENANT?.id}`, MAILS_PER_SERVER, 86400], [`connect-mail-to:${email}`, MAILS_PER_ADDRESS, 86400],
  ]).catch(() => ({ ok: false }));
  if (!mail.ok) console.log(`connect: no email sent for ${env.TENANT?.id}, too many today`);
  const emailed = mail.ok && await sendEmail(env, {
    to: email,
    subject: `${name} wants to connect your mcstats.live account`,
    text: `${name} asked on ${server} to connect this email to their Minecraft player.\n\n`
      + (where ? `To say yes, sign in to mcstats.live with this email and open\n\n    ${where}\n\nthen click Connect above the chat box. ` : 'To say yes, sign in to mcstats.live with this email, open the server’s Chat log and click Connect. ')
      + `Once connected, chat you send from the website shows in game as ${name}.\n\n`
      + `If that wasn't you, ignore this email: nothing is connected unless you say yes, and the request ends in ${REQUEST_HOURS} hours.\n`,
  }).catch(() => false);
  return { ok: true, email, confirmed: false, emailed: !!emailed, page: where };
}

// The account asking became someone here by linking a player: a member, if it wasn't one.
async function joinIn(env, who) {
  if (who.email) return;
  const email = cleanEmail(who.account);
  await setRoleStmt(env.DB, email, 'member', 'linked').run();
  forgetPerms(env, email);
}

// POST /api/chat/connect { accept: true | false }: the signed-in account answers the request made for its email.
// { elsewhere: true } instead: it chats as the player it's linked to on another server, where that's allowed. Being a
// member is all that takes (src/live/link.js playerFor looks the player up each time).
export async function answerConnect(env, who, { accept, elsewhere }) {
  const db = env.DB;
  const email = who.email ?? who.account;
  if (elsewhere) {
    const p = await playerElsewhere(env, email, await readChatLink(db));
    if (!p) return { status: 404, body: { error: 'This account has no player from another server that can chat here. Link one on this server instead.' } };
    await joinIn(env, who);
    return { status: 200, body: { ok: true, connected: p.name } };
  }
  const pending = await pendingFor(db, email);
  if (!pending) return { status: 404, body: { error: 'No player has asked to connect this account (or the request has ended).' } };
  if (!accept) {
    await db.prepare('DELETE FROM player_accounts WHERE uuid = ? AND confirmed_at IS NULL').bind(pending.uuid).run();
    return { status: 200, body: { ok: true, connected: null } };
  }
  // (it may have been switched off since they asked)
  if (!(await mayLink(db, pending.uuid, pending.name))) return { status: 403, body: { error: 'Players can’t link their own account on this server any more. An admin can link it on Admin → Players.' } };
  // one player per email: connecting this one lets go of any other
  await db.batch([
    db.prepare('DELETE FROM player_accounts WHERE email = ? AND uuid != ?').bind(cleanEmail(email), pending.uuid),
    db.prepare('UPDATE player_accounts SET confirmed_at = ? WHERE uuid = ?').bind(now(), pending.uuid),
  ]);
  await joinIn(env, who);
  return { status: 200, body: { ok: true, connected: pending.name } };
}

// Admin → Players: an admin takes a player's connection away.
export async function disconnectPlayer(db, uuid) {
  if (typeof uuid !== 'string' || !UUID_RE.test(uuid)) return false;
  await db.prepare('DELETE FROM player_accounts WHERE uuid = ?').bind(uuid.toLowerCase()).run();
  return true;
}
