// The Bolt Practice Stats extension: Elo, wins, win streaks and K/D from Refine Development's Bolt, a practice plugin.
//
// With it switched on for a server (src/pages/extensions.js; it switches itself on the first time the mod reports Bolt's numbers),
//   - the Combat leaderboard can show Bolt's numbers, all time, instead of the death log's: Bolt's duels aren't ordinary kills, so they
//     never reach the chat or the death log. It opens on them when the practice server is the one on show
//   - a player's page gets a Practice card: all of Bolt's numbers for them, and where their Elo and wins rank
//
// The data is what the server mod sends with each player's gear (mod 2.40.0, Paper with PlaceholderAPI and Bolt; see server.js
// here). Only players who are online are read, so an offline player's numbers are from when they were last on.
(() => {
  let el, api, ago, archived, redrawCombatBoard, network, serverTag;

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

  /* ---------- a player's page: Practice ---------- */

  function playerSection(id, name) {
    if (id !== 'bolt' || archived()) return null;
    const head = (sub) => el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: 'Practice' }), el('span', { class: 'card-sub', text: sub })));
    const card = el('div', { class: 'bp-card' }, head('from Bolt'), el('div', { class: 'empty', text: 'Loading…' }));
    const hide = () => card.closest('section')?.setAttribute('hidden', '');
    const rank = (r) => (r ? `#${int(r[0])} of ${int(r[1])}` : '');
    const stat = (label, value, sub = '') => (value == null ? null : el('div', { class: 'pcb-stat' },
      el('div', { class: 'pcb-label', text: label }), el('div', { class: 'pcb-value', text: value }), el('div', { class: 'pcb-sub', text: sub })));
    const n = (v) => (v == null ? null : int(v));
    api(`/api/bolt/player?name=${encodeURIComponent(name)}`).then((d) => {
      if (!d.servers.length) { hide(); return; }
      const one = d.servers.length === 1;
      card.replaceChildren(head(one ? `all time · as of ${ago(d.servers[0].ts)}` : 'all time, on each server'), ...d.servers.map((s) => {
        const tag = s.backend ? serverTag(s.backend) : null;
        return el('div', { class: 'bp-server' },
          tag ? el('div', { class: 'bp-where' }, tag, one ? null : el('span', { class: 'muted', text: `as of ${ago(s.ts)}` })) : null,
          el('div', { class: 'pcb-stats bp-stats' }, ...[
            stat('Elo', n(s.elo), rank(s.ranks.elo)), stat('Wins', n(s.wins), rank(s.ranks.wins)),
            stat('Ranked wins', n(s.ranked_wins)), stat('Win streak', n(s.winstreak), 'now'),
            stat('Kills', n(s.kills)), stat('K/D', s.kdr == null ? null : s.kdr.toFixed(2)),
            stat('Tournaments won', n(s.tournament_wins)), stat('Events won', n(s.event_wins)),
          ].filter(Boolean)));
      }));
    }).catch(hide);
    return card;
  }

  (window.MCS_EXTENSIONS ||= []).push({
    id: 'boltpractice',
    setup(h) { ({ el, api, ago, archived, redrawCombatBoard, network, serverTag } = h); },
    combatLoad({ refresh } = {}) { return data && !refresh ? data : load(); },
    combatBoard,
    playerSection,
    // the section it adds, with its name, for Admin → Layout & UI (src/pages/extensions.js has the same for the Worker)
    //   [id, name, glyph, renamable, note, width]
    layout: {
      player: { after: 'extensionwide', sections: [['bolt', 'Practice (Bolt)', 'tiles', false, 'Their Elo, wins, win streak and K/D. Shows once the plugin has sent theirs (mod 2.40.0).', 'full']] },
    },
  });
})();
