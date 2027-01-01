// Whether the Chat log asks before an admin's message goes to every server of a network at once (src/live/link.js sendWebChat).
// It does, until someone says otherwise: each admin for themselves ("Do not warn me again" in the question, or Admin → Chat and
// deaths), kept with their permissions (user_perms.broadcast_ask, NULL until they pick), or one of them for every admin of the
// server, which is the BROADCAST_ASK setting ('0' when it doesn't ask) and puts everyone's own pick back to that.
import { json } from '../core/util.js';
import { shownBackends } from '../stats/backends.js';

// Whether this account is asked.
export async function broadcastAsk(env, email) {
  const own = email ? await env.DB.prepare('SELECT broadcast_ask AS ask FROM user_perms WHERE email = ?').bind(email.toLowerCase()).first('ask') : null;
  return own == null ? env.BROADCAST_ASK !== '0' : !!own;
}

// What Admin → Chat and deaths shows, on a network only: { ask }, or null.
export const broadcastState = async (env, email) => ((await shownBackends(env.DB)).length > 1 ? { ask: await broadcastAsk(env, email) } : null);

// POST /api/chat/broadcast-ask { ask: true | false, all?: true }: for this account, or with all for every admin. Admins only.
export async function setBroadcastAsk(request, env, url, who) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'forbidden' }, 403);
  if (!who.email || !who.perms?.admin) return json({ error: 'forbidden' }, 403);
  let b;
  try { b = JSON.parse((await request.text()).slice(0, 256)); } catch { return json({ error: 'bad json' }, 400); }
  if (typeof b?.ask !== 'boolean') return json({ error: 'expected { ask: true | false }' }, 400);
  if (b.all === true) {
    const out = await env.TENANT_SELF.updateSettings({ BROADCAST_ASK: b.ask ? '' : '0' });
    if (out?.error) return json({ error: out.error }, 400);
    await env.DB.prepare('UPDATE user_perms SET broadcast_ask = NULL WHERE broadcast_ask IS NOT NULL').run();
  } else {
    await env.DB.prepare('UPDATE user_perms SET broadcast_ask = ? WHERE email = ?').bind(b.ask ? 1 : 0, who.email.toLowerCase()).run();
  }
  return json({ ok: true, ask: b.ask });
}
