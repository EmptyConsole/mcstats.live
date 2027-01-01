// Linking a Minecraft server to its page: the setup code an owner sees on /new, and the mod trading it for a key.
//
// The owner types /mcstats setup <code> on their Minecraft server (mod 2.39.0). The mod sends the code here
// (POST /api/ingest/setup), gets a key back and writes it in its own config file, so nobody copies a key or edits a file.
//
// Nothing about it can be lost. The code is worked out from SESSION_SECRET, the server and a number (setup_codes.n), so the
// page shows the same one each time, and using it doesn't use it up:
//   - until the server is linked (its mod has sent something: servers.linked_at), it works for as long as the page exists
//   - after that it goes on working for LINKED_FOR, for the other servers of a network, and then its owner can make another
// Each Minecraft server that uses it gets a key of its own, so linking a second one doesn't stop the first.
import { newApiKey, keyServer, sessionReady, setupHash, sha256Hex } from './session.js';
import { tenantStub } from '../core/tenantenv.js';
import { ipKey, limit, peek, tooMany } from '../core/limiter.js';
import { json } from '../core/util.js';
import { cleanBackend } from '../stats/backends.js';

export const LINKED_FOR = 86400;
// Letters and digits that can't be taken for each other, and no vowels, so a code never spells anything.
const ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ23456789';
const LENGTH = 8;
const now = () => Math.floor(Date.now() / 1000);
// wrong codes one address may send in ten minutes (hosts put many servers behind one address, so right ones aren't counted)
const MISSES = [30, 600];

// "k7pm 2qxr", "K7PM-2QXR" -> "K7PM2QXR"; null when it can't be a code.
export function cleanCode(v) {
  const s = String(v ?? '').toUpperCase().replace(/[\s-]/g, '');
  return s.length === LENGTH && [...s].every((c) => ALPHABET.includes(c)) ? s : null;
}
const shown = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

// The code for a server and its number, and the hash it's looked up by.
async function derive(env, serverId, n) {
  let code = '';
  for (let round = 0; code.length < LENGTH; round++) {
    const hex = await setupHash(env, `code:${serverId}:${n}:${round}`);
    for (let i = 0; i < hex.length && code.length < LENGTH; i += 2) {
      const b = parseInt(hex.slice(i, i + 2), 16);
      if (b < 252) code += ALPHABET[b % ALPHABET.length]; // (252 = 9 × 28: every character is as likely as any other)
    }
  }
  return { code, hash: await setupHash(env, `find:${code}`) };
}

const works = (row, linkedAt, t) => linkedAt == null || Math.max(linkedAt, row.made_at) + LINKED_FOR > t;

// The code to show a server's owner: { code, command, until, used_at }, or null when it's linked and its code has run out.
// until: when it stops working, null while the server isn't linked. fresh: a new code, and the one before stops working.
export async function setupCode(env, server, { fresh = false } = {}) {
  const db = env.DIRECTORY, t = now();
  const linkedAt = server.linked_at ?? null;
  let row = await db.prepare('SELECT n, code_hash, made_at, used_at FROM setup_codes WHERE server_id = ?').bind(server.id).first();
  if (row && !fresh && !works(row, linkedAt, t)) return null;
  if (!row && linkedAt != null && !fresh) return null;
  let n = row ? row.n + (fresh ? 1 : 0) : 1;
  let d = await derive(env, server.id, n);
  // (the hash is another one too if SESSION_SECRET was changed: the code is then the one the page shows now)
  for (let i = 0; !row || fresh || row.code_hash !== d.hash; i++) {
    try {
      await db.prepare(
        `INSERT INTO setup_codes (server_id, n, code_hash, made_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (server_id) DO UPDATE SET n = excluded.n, code_hash = excluded.code_hash, made_at = excluded.made_at, used_at = NULL`
      ).bind(server.id, n, d.hash, t).run();
      row = { n, code_hash: d.hash, made_at: t, used_at: null };
      break;
    } catch (err) {
      if (i >= 4 || !/UNIQUE/i.test(String(err?.message))) throw err;
      d = await derive(env, server.id, ++n); // another server's code came out the same: the next one
    }
  }
  const code = shown(d.code);
  return { code, command: `/mcstats setup ${code}`, until: linkedAt == null ? null : Math.max(linkedAt, row.made_at) + LINKED_FOR, used_at: row.used_at };
}

// POST /api/ingest/setup { code, backend? }, from the mod -> { key, name, page, backend }.
// backend: which of a network's servers it is. Authorization: the key the mod had before, if any, which the new one replaces.
// Answers in words the mod shows whoever typed the command. page(row): the address of the server's pages.
export async function redeemCode(request, env, page) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!sessionReady(env)) return json({ error: 'mcstats.live isn’t taking setup codes right now. Try again in a few minutes.' }, 503);
  let b = null;
  try {
    const raw = await request.text();
    b = raw.length <= 1024 ? JSON.parse(raw) : null;
  } catch { /* not JSON */ }
  if (!b || typeof b !== 'object') return json({ error: 'bad json' }, 400);
  const missed = `setup-miss:${await ipKey(env, request)}`;
  const few = await peek(env, missed, ...MISSES);
  if (!few.ok) return tooMany(few.retry);

  const backend = cleanBackend(b.backend);
  if (backend == null) return json({ error: 'A server’s name is 1 to 24 lowercase letters, digits, _ or -, like survival or lobby-1.', reason: 'backend' }, 400);
  const code = cleanCode(b.code);
  const row = code && await env.DIRECTORY.prepare(
    `SELECT s.id, s.slug, s.name, s.linked_at, c.made_at FROM setup_codes c JOIN servers s ON s.id = c.server_id
     WHERE c.code_hash = ? AND s.closed_at IS NULL`
  ).bind(await setupHash(env, `find:${code}`)).first();
  if (!row || !works(row, row.linked_at, now())) {
    await limit(env, [[missed, ...MISSES]]);
    return json({ error: row ? 'That code has run out. Get a new one from your server’s setup page on mcstats.live.' : 'That isn’t one of our codes. Copy the whole command from your server’s setup page on mcstats.live.', reason: 'code' }, 404);
  }

  const auth = request.headers.get('Authorization') || '';
  const old = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const key = newApiKey(row.id);
  const keyHash = await sha256Hex(key);
  const out = await tenantStub(env, row.id).addKey({ keyHash, backend, old: keyServer(old) === row.id ? await sha256Hex(old) : null });
  if (out.error) return json({ error: out.error, reason: 'backend' }, 409);
  const t = now();
  await env.DIRECTORY.batch([
    env.DIRECTORY.prepare('INSERT INTO api_keys (server_id, key_hash, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(server_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at').bind(row.id, keyHash, t),
    env.DIRECTORY.prepare('UPDATE setup_codes SET used_at = ? WHERE server_id = ?').bind(t, row.id),
  ]);
  console.log(`linking: a Minecraft server used the code for ${row.slug}${out.backend ? ` as ${out.backend}` : ''}`);
  return json({ key, name: row.name, page: page(row), backend: out.backend });
}
