// Whether a server is "cracked": whether players can join it without a paid Minecraft account. Shown as a tag
// beside the server's name at the top of its pages (public/js/dashboard/app.js "cracked or premium").
//
// It's read from the players themselves, not from the server's settings, so it needs no newer mod and is right
// behind a proxy. A server that checks accounts with Mojang (online mode) gives each player the UUID of their
// Mojang account, a random one (version 4). A server that doesn't (offline mode, "cracked") makes the UUID up
// from the name, so it's a name-based one (version 3). The server's own online-mode setting would mislead: behind
// Velocity or BungeeCord every server says "offline" while the proxy checks every account, and players arrive with
// their real UUIDs. Bedrock players through Geyser/Floodgate have UUIDs of their own (version 0) and count as
// neither.
//
// One player with a made-up UUID among the recent ones is enough to say cracked: a premium-only server can't have
// any. Recent means seen in the last 30 days, so a server that switched to online mode stops being called cracked
// a month on; a server nobody has played on for that long is judged by everyone it has seen.

import { cached } from '../core/cache.js';
import { notHidden } from './hidden.js';

const RECENT = 30 * 86400;

// 'cracked', 'premium', or null when there's nobody to tell by yet
export async function accountMode(db) {
  return cached(db, 'cracked1', 600, async () => {
    const count = (where, ...args) => db.prepare(
      `SELECT SUM(substr(p.uuid, 15, 1) = '3') AS offline, SUM(substr(p.uuid, 15, 1) = '4') AS premium
       FROM players p WHERE ${notHidden('p.name')} ${where}`
    ).bind(...args).first();
    let n = await count('AND EXISTS (SELECT 1 FROM sessions s WHERE s.uuid = p.uuid AND s.end_ts >= ?)', Math.floor(Date.now() / 1000) - RECENT);
    if (!n?.offline && !n?.premium) n = await count('');
    if (n?.offline > 0) return 'cracked';
    if (n?.premium > 0) return 'premium';
    return null;
  });
}
