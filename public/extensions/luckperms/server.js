// The LuckPerms extension's part in the Worker (the rest is extension.js and extension.css here): players' groups for their
// pages. What the mod sends (mod 2.9.0: each online player's primary group, and the server's groups) is kept for
// every server by src/stats/online.js and src/stats/teamsync.js, which also make the groups the server's teams when an admin
// chooses that (Admin → Teams → "Teams come from"). Bundled into the Worker through src/pages/extensions.js, never served
// (public/.assetsignore).
//
//   GET /api/groups   { groups: [{ id, name?, weight?, color?, prefix? }], players: { name: group id } }

import { groupCatalog } from '../../../src/stats/teamsync.js';
import { canonName } from '../../../src/stats/aliases.js';
import { notHidden } from '../../../src/stats/hidden.js';
import { json } from '../../../src/core/util.js';

async function groups(env) {
  const db = env.DB;
  const [catalog, rows] = await Promise.all([
    groupCatalog(db),
    db.prepare(`SELECT ${canonName('name')} AS main, grp FROM player_groups WHERE grp IS NOT NULL AND ${notHidden(canonName('name'))} ORDER BY ts DESC LIMIT 5000`).all()
      .then((r) => r.results).catch(() => []),
  ]);
  const players = {};
  for (const r of rows) players[r.main] ??= r.grp; // newest first: a player's newest account's group
  return json({ groups: catalog, players });
}

export const routes = { '/api/groups': groups };
