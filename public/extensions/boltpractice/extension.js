// The Bolt Practice Stats extension: Elo, wins, win streaks and K/D from Refine Development's Bolt, a practice plugin.
//
// With it switched on for a server (src/pages/extensions.js; it switches itself on the first time the mod reports Bolt's numbers),
//   - the Combat leaderboard can show Bolt's numbers, all time, instead of the death log's: Bolt's duels aren't ordinary kills, so they
//     never reach the chat or the death log. It opens on them when the practice server is the one on show
//
// The data is what the server mod sends with each player's gear (mod 2.40.0, Paper with PlaceholderAPI and Bolt; see server.js
// here). Only players who are online are read, so an offline player's numbers are from when they were last on.
(() => {
  let api, ago, archived, redrawCombatBoard, network;

  let data = null, loading = null;
  const boards = new Map(); // on a network with All servers showing: server -> its summary, null while it loads
  const load = () => (loading ??= api('/api/bolt/summary').then((d) => { data = d; boards.clear(); return d; }).finally(() => { loading = null; }));
  function boardData(server) {
    if (server == null) return data;
    if (!boards.has(server)) {
      boards.set(server, null);
      api(`/api/bolt/summary?backend=${encodeURIComponent(server)}`).then((d) => { boards.set(server, d); redrawCombatBoard(); }, () => boards.delete(server));
    }
    return boards.get(server);
  }
  const int = (v) => (Number.isFinite(v) ? v.toLocaleString() : '–');

  function combatBoard(server = null) {
    if (archived() || !data || !(data.players.length || data.servers.length)) return null;
    const from = boardData(server);
    const col = (key, label, hint) => ({ key, label, hint, first: -1, text: (p) => int(p[key]), title: (p) => (p.ts ? `as of ${ago(p.ts)}` : null) });
    const { on, picked } = network();
    return {
      label: 'Bolt',
      note: 'all time',
      title: 'Bolt’s own numbers: Elo, wins, win streaks and K/D, all time',
      servers: data.servers,
      loading: !from,
      first: !on || picked != null,
      sort: 'elo',
      players: (from?.players || []).map((p) => ({ ...p, kills: p.kills ?? 0, deaths: 0, kd: p.kdr ?? 0, active: p.wins > 0 || p.winstreak > 0 })),
      cols: [
        col('elo', 'Elo', 'Their global Elo'),
        col('wins', 'Wins', 'Matches won'),
        { ...col('ranked_wins', 'Ranked', 'Ranked matches won'), wide: true },
        col('winstreak', 'Streak', 'Matches won in a row now'),
        { ...col('kills', 'Kills', 'Kills in matches'), wide: true },
        { ...col('kd', 'K/D', 'Kills for every death in matches'), text: (p) => p.kd.toFixed(2) },
      ],
    };
  }

  (window.MCS_EXTENSIONS ||= []).push({
    id: 'boltpractice',
    setup(h) { ({ api, ago, archived, redrawCombatBoard, network } = h); },
    combatLoad({ refresh } = {}) { return data && !refresh ? data : load(); },
    combatBoard,
  });
})();
