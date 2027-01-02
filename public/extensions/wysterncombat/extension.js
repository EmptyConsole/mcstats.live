// The WysternCraft Combat extension: bounties, kill streaks and the WysternKills plugin's own PvP numbers on the
// dashboard.
//
// With it switched on for a server (src/pages/extensions.js; it switches itself on the first time the mod reports bounties),
//   - the Combat page gets, between Teams and the chart:
//       Bounties now      tiles: what's on everyone's heads, the hottest streak, the most kills, PvP kills in all
//       Bounty board      everyone with a bounty, the most wanted first and largest
//       Kill streaks      who's on one now, then the best streaks seen (one list)
//       Bounty activity   bounties raised and claimed, streaks reached and ended, newest first (once there are any)
//       Bounty hunters    who has claimed the most (once anyone has)
//     and its chart's bars show the kills that claimed a bounty in gold (combatSeries)
//     (each a section Admin → Layout & UI can move, size, rename or hide)
//   - the Combat leaderboard can count WysternKills' kills, deaths, K/D, streaks and bounties (all time) instead of
//     the death log's for the range picked; the admins choose which it opens on, visitors can switch
//   - a player's page gets a Bounty card beside Combat: their bounty and place on the board, their bounty over time,
//     their streak, the plugin's K/D, the bounties they've claimed and their latest bounty news
// WysternKills counts all time and only reads players who are online, so these numbers ignore the range picked at the
// top of the Combat page, and an offline player's are as they were when they were last on.
//
// The data is what the server mod sends with each player's gear (mod 2.10.0, Paper with PlaceholderAPI and
// WysternKills; see server.js here): GET /api/pvp/summary and /api/pvp/player.
//
// Files here:
//   extension.js    this: registers the hooks with the dashboard (public/js/dashboard/app.js, "extensions")
//   extension.css   its styles
//   server.js       its part in the Worker: keeps what the mod sends, and answers its routes
(() => {
  let el, icon, api, ago, fmt, headImg, shownName, teamName, playerLink, showTip, hideTip, sv, archived, playerAt, prefetchPlayer, redrawCombatBoard;

  // How the server's admins set it up (Admin → Extensions): what the leaderboard opens on, the currency symbol, how
  // amounts read, and whether the feed shows.
  const opts = () => window.MCS?.extension_options?.wysterncombat || {};

  let data = null; // the last /api/pvp/summary
  let loading = null;
  const load = () => (loading ??= api('/api/pvp/summary').then((d) => { data = d; boards.clear(); return d; }).finally(() => { loading = null; }));
  // on a network with All servers showing, the leaderboard's numbers from one of them: server -> its summary, null while it loads
  const boards = new Map();
  function boardData(server) {
    if (server == null) return data;
    if (!boards.has(server)) {
      boards.set(server, null);
      api(`/api/pvp/summary?backend=${encodeURIComponent(server)}`).then((d) => { boards.set(server, d); redrawCombatBoard(); }, () => boards.delete(server));
    }
    return boards.get(server);
  }

  /* ---------- numbers ---------- */

  const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
  // Cents for amounts shown together (a column): none when (nearly) all of them are whole, else two for every one, so a
  // column never mixes 5,000 with 5,000.5 and 5,000.25.
  const centsFor = (vals) => {
    const xs = vals.filter(Number.isFinite);
    const whole = xs.filter((v) => Math.abs(v - Math.round(v)) < 0.005).length;
    return !xs.length || whole / xs.length >= 0.9 ? 0 : 2;
  };
  const exact = (v, dp) => Number(v).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
  // whether a place shows bounties in full: its own choice (Admin → Extensions → Amounts → Choose for each place), else
  // the one for everywhere
  const fullIn = (place) => ((place && opts()[`format_${place}`]) || opts().format) === 'full';
  const int = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString() : '–');
  const cur = (d = data) => (opts().symbol ? { pre: opts().symbol, suf: '' } : d?.currency || { pre: '$', suf: '' });
  // A bounty in the server's currency: short (5K; exact below 10,000) or in full, as the admins chose for its place.
  // full: true is always exact; dp: the cents of the amounts it's listed with (moneyCol), else its own.
  function money(v, { full, d, place, dp } = {}) {
    if (!Number.isFinite(v)) return '–';
    const { pre, suf } = cur(d);
    const n = (full ?? fullIn(place)) || v < 10_000 ? exact(v, dp ?? centsFor([v])) : compact.format(v);
    return `${pre}${n}${suf ? ` ${suf}` : ''}`;
  }
  // money() for a column of bounties in one place: every one with the same cents (its exact amount, full: true, has its own)
  const moneyCol = (vals, place) => { const dp = centsFor(vals); return (v, o = {}) => money(v, { place, ...(!o.full && { dp }), ...o }); };
  const kd = (p) => (Number.isFinite(p.kdr) ? p.kdr.toFixed(2) : p.kills || p.deaths ? (p.kills / Math.max(1, p.deaths)).toFixed(2) : '–');
  const plural = (n, one, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
  // when their numbers were read: an offline player's are from their last time on
  const asOf = (p) => (p.ts ? `as of ${ago(p.ts)}` : '');

  /* ---------- small pieces ---------- */

  // a flame, for kill streaks
  const FLAME = ['M8 1.8c.4 2.4 3.9 3.8 3.9 7.6A3.9 3.9 0 0 1 4.1 9.4c0-1.6.8-2.6 1.6-3.3.1 1.2.7 2 1.5 2.3C6.9 6.2 7.4 3.8 8 1.8z'];
  // a coin with a skull-ish face: a bounty
  const COIN = ['M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2z', 'M6 7h.01M10 7h.01', 'M6.4 10h3.2'];
  const SWORD = ['M13.5 2.5 10.6 3 4.9 8.7', 'M13.5 2.5 13 5.4 7.3 11.1', 'M3.4 7.2l5.4 5.4', 'M6.1 9.9 3.4 12.6'];
  const UP = ['M8 13V3.5', 'M3.8 7.5 8 3.2l4.2 4.3'];
  const DOWN = ['M8 3v9.5', 'M3.8 8.5 8 12.8l4.2-4.3'];

  const who = (name, uuid, size = 20) => el('span', { class: 'pname wk-who' }, headImg(name, size),
    teamName(playerLink(el('a', { text: shownName(name) }), uuid || null, name), name));
  const uuidOf = (name) => data?.players.find((p) => p.name.toLowerCase() === String(name).toLowerCase())?.uuid || null;
  const streakTag = (n, title) => (n > 0 ? el('span', { class: `wk-streak${n >= 10 ? ' hot' : ''}`, title: title || `On a ${n}-kill streak` }, icon(FLAME, 12), int(n)) : null);
  const head = (title, sub, ...extra) => el('div', { class: 'card-head' },
    el('div', { class: 'card-title' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null), ...extra);
  const none = (text) => el('div', { class: 'empty wk-empty', text });
  // a list that scrolls in place past about ten rows
  const scroller = (...kids) => el('div', { class: 'wk-scroll', tabindex: '0' }, ...kids);

  // A whole row (or the most wanted box) opens the player's page at its Combat card, like the Activity leaderboard's
  // rows open theirs; the name itself still opens their card. Enter does the same for the keyboard.
  const goes = (node, uuid) => {
    if (!uuid || !playerAt) return node;
    node.classList.add('wk-go');
    node.tabIndex = 0;
    node.title = node.title ? `${node.title}\nOpen their combat stats` : 'Open their combat stats';
    node.addEventListener('click', (e) => { if (!e.target.closest('a, button, select, input')) playerAt(uuid, 'combat'); });
    node.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === node) playerAt(uuid, 'combat'); });
    node.addEventListener('pointerenter', () => prefetchPlayer?.(uuid));
    return node;
  };

  const wanted = (d = data) => (d?.players || []).filter((p) => p.bounty > 0).sort((a, b) => b.bounty - a.bounty || a.name.localeCompare(b.name));

  /* ---------- the Combat page ---------- */

  function tile(label, value, sub, cls = '', title = null) {
    return el('div', { class: `wk-tile ${cls}` }, el('div', { class: 'tile-label', text: label }),
      el('div', { class: 'tile-value', text: value, ...(title && { title }) }), el('div', { class: 'tile-sub' }, ...[].concat(sub || '')));
  }

  function nowTiles() {
    // (the most wanted is the board's own headline, so it isn't a tile too)
    const list = wanted();
    const total = list.reduce((t, p) => t + p.bounty, 0);
    const hot = [...data.players].sort((a, b) => (b.streak || 0) - (a.streak || 0))[0];
    const best = [...data.players].sort((a, b) => (b.best || 0) - (a.best || 0))[0];
    const killer = [...data.players].sort((a, b) => (b.kills || 0) - (a.kills || 0) || (b.kdr || 0) - (a.kdr || 0))[0];
    const kills = data.players.reduce((t, p) => t + (p.kills || 0), 0);
    return el('div', { class: 'wk-tiles' },
      tile('On heads now', list.length ? money(total, { place: 'tiles' }) : '–', list.length ? `on ${plural(list.length, 'player')}` : 'no bounties right now', 'gold', money(total, { full: true })),
      hot?.streak > 0
        ? tile('Hottest streak', int(hot.streak), who(hot.name, hot.uuid, 16), 'flame')
        : tile('Best streak', best?.best ? int(best.best) : '–', best?.best ? who(best.name, best.uuid, 16) : 'no streaks yet', 'flame'),
      tile('Most kills', killer?.kills ? int(killer.kills) : '–', killer?.kills ? who(killer.name, killer.uuid, 16) : 'no kills yet', 'kills'),
      tile('PvP kills', int(kills), `by ${plural(data.players.filter((p) => p.kills > 0).length, 'player')}`));
  }

  function board() {
    const list = wanted();
    const sub = list.length ? `${plural(list.length, 'player')} with a bounty` : 'from WysternKills';
    if (!list.length) return el('div', {}, head('Bounty board', sub), none('Nobody has a bounty right now. They show up here as soon as one is placed.'));
    const [top, ...rest] = list;
    // the most wanted and the rest read alike
    const cash = moneyCol(list.map((p) => p.bounty), 'board');
    const most = goes(el('div', { class: 'wk-top' },
      headImg(top.name, 48, { class: 'wk-top-head' }),
      el('div', { class: 'wk-top-main' },
        el('div', { class: 'wk-top-tag' }, icon(COIN, 12), 'Most wanted'),
        el('div', { class: 'wk-top-name' }, teamName(playerLink(el('a', { text: shownName(top.name) }), top.uuid, top.name), top.name), streakTag(top.streak)),
        el('div', { class: 'wk-top-sub' }, [Number.isFinite(top.kills) ? plural(top.kills, 'kill') : null, `${kd(top)} K/D`, asOf(top)].filter(Boolean).join(' · '))),
      el('div', { class: 'wk-top-bounty', title: top.bounty_text ? `In game: ${top.bounty_text}` : cash(top.bounty, { full: true }), text: cash(top.bounty, { place: 'wanted' }) })), top.uuid);
    const max = top.bounty;
    const rows = rest.map((p, i) => goes(el('li', { class: 'wk-row', title: asOf(p) },
      el('span', { class: 'wk-rank', text: String(i + 2) }),
      el('div', { class: 'wk-row-main' },
        el('div', { class: 'wk-row-top' }, who(p.name, p.uuid, 20), streakTag(p.streak)),
        el('div', { class: 'bar wk-bar', style: `width:${Math.max(2, (p.bounty / max) * 100)}%` })),
      el('span', { class: 'wk-amount', title: p.bounty_text ? `In game: ${p.bounty_text}` : cash(p.bounty, { full: true }), text: cash(p.bounty) })), p.uuid));
    return el('div', {}, head('Bounty board', sub), most, rows.length ? scroller(el('ol', { class: 'wk-list' }, ...rows)) : null);
  }

  function streaks() {
    // one list: whoever's on a streak now, longest first, then the best ones seen from players not on one now (their
    // best in grey; for a streak now, its best is in the hover text, to keep names readable in a narrow column)
    const list = data.players.filter((p) => p.streak > 0 || p.best > 0)
      .sort((a, b) => (b.streak || 0) - (a.streak || 0) || (b.best || 0) - (a.best || 0) || a.name.localeCompare(b.name));
    if (!list.length) return el('div', {}, head('Kill streaks'), none('No kill streaks yet.'));
    const on = list.filter((p) => p.streak > 0).length;
    const row = (p, i) => goes(el('li', { class: `wk-row wk-row-tight${p.streak > 0 ? '' : ' wk-past'}` },
      el('span', { class: 'wk-rank', text: String(i + 1) }), who(p.name, p.uuid, 18),
      p.streak > 0
        ? el('span', { class: `wk-streak big${p.streak >= 10 ? ' hot' : ''}`, title: `On a ${p.streak}-kill streak now${p.best > p.streak ? ` (best ${int(p.best)})` : ''}` }, icon(FLAME, 13), int(p.streak))
        : el('span', { class: 'wk-best', title: 'The longest streak seen from them', text: `best ${int(p.best)}` })), p.uuid);
    return el('div', {},
      head('Kill streaks', on ? `${plural(on, 'player')} on one` : 'nobody on one right now'),
      scroller(el('ol', { class: 'wk-list' }, ...list.map(row))));
  }

  // One feed line: an icon, what happened (names linked), and when.
  // place: where it's shown, for how its amounts read ('feed' on the Combat page, 'cardfeed' on a player's card)
  function event(e, d = data, place = 'feed') {
    const name = (n) => teamName(playerLink(el('a', { class: 'wk-name', text: shownName(n) }), uuidOf(n), n), n);
    const amt = (v) => el('strong', { class: 'wk-gold', title: money(v, { full: true, d }), text: money(v, { d, place }) });
    let kind = e.kind, ic = COIN, parts;
    if (e.kind === 'claimed') {
      ic = SWORD;
      parts = e.by ? [name(e.by), ' claimed ', name(e.name), '’s ', amt(e.amount), ' bounty'] : [name(e.name), '’s ', amt(e.amount), ' bounty was claimed'];
    } else if (e.kind === 'raised') {
      ic = UP;
      parts = e.from > 0 ? [name(e.name), '’s bounty rose to ', amt(e.to), el('span', { class: 'muted', text: ` (+${money(e.to - e.from, { d, place })})` })]
        : ['A ', amt(e.to), ' bounty was put on ', name(e.name)];
    } else if (e.kind === 'lowered') {
      ic = DOWN;
      parts = e.to > 0 ? [name(e.name), '’s bounty dropped to ', amt(e.to)] : [name(e.name), '’s ', amt(e.from), ' bounty was taken off'];
    } else if (e.kind === 'streak') {
      ic = FLAME;
      parts = [name(e.name), ` is on a ${int(e.streak)}-kill streak`];
    } else if (e.kind === 'ended') {
      ic = FLAME;
      kind = 'ended';
      parts = e.by ? [name(e.by), ' ended ', name(e.name), `’s ${int(e.streak)}-kill streak`] : [name(e.name), `’s ${int(e.streak)}-kill streak ended`];
    } else return null;
    return el('li', { class: `wk-ev wk-ev-${kind}` },
      el('span', { class: 'wk-ev-icon' }, icon(ic, 13)),
      el('span', { class: 'wk-ev-text' }, ...parts),
      el('time', { class: 'wk-ev-time', title: fmt(e.ts, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), text: ago(e.ts) }));
  }

  function feed() {
    const rows = data.events.map((e) => event(e)).filter(Boolean);
    return el('div', {}, head('Bounty activity', rows.length ? 'newest first' : ''),
      rows.length ? scroller(el('ol', { class: 'wk-feed' }, ...rows)) : none('Bounties raised and claimed, and kill streaks, show up here as they happen.'));
  }

  function hunters() {
    const list = data.hunters;
    if (!list.length) return el('div', {}, head('Bounty hunters'), none('Nobody has claimed a bounty yet.'));
    const max = list[0].amount || 1;
    const cash = moneyCol(list.map((h) => h.amount), 'hunters');
    return el('div', {}, head('Bounty hunters', 'most bounty claimed'),
      scroller(el('ol', { class: 'wk-list' }, ...list.map((h, i) => goes(el('li', { class: 'wk-row' },
        el('span', { class: 'wk-rank', text: String(i + 1) }),
        el('div', { class: 'wk-row-main' },
          el('div', { class: 'wk-row-top' }, who(h.name, uuidOf(h.name), 20), el('span', { class: 'muted wk-count', text: `×${int(h.count)}` })),
          el('div', { class: 'bar wk-bar', style: `width:${Math.max(2, (h.amount / max) * 100)}%` })),
        el('span', { class: 'wk-amount', title: cash(h.amount, { full: true }), text: cash(h.amount) })), uuidOf(h.name))))));
  }

  // nothing at all reported yet: every section stays hidden (the extension is on, but no server mod has sent any)
  const ready = () => data && !archived() && data.players.length;
  function combatSection(id) {
    if (!ready()) return null;
    if (id === 'pvpnow') return nowTiles();
    if (id === 'bounties') return board();
    if (id === 'streaks') return streaks();
    // (the feed and the hunters only once there's something in them)
    if (id === 'bountyfeed') return opts().nofeed || !data.events.length ? null : feed();
    if (id === 'hunters') return opts().nofeed || !data.hunters.length ? null : hunters();
    return null;
  }

  // A part of their own in the Combat chart's bars: kills that claimed a bounty (the deaths the server found claims
  // for), in gold. Kills of either kind count here first, so they aren't counted again as PvP kills.
  function combatSeries() {
    if (!ready() || !data.claims?.length) return null;
    const claimed = new Set(data.claims);
    return [{ key: 'bounty', label: 'Bounty kills', color: 'var(--series-3)', is: (d) => claimed.has(d.id) }];
  }

  // The Combat leaderboard's other count: WysternKills' own, all time.
  function combatBoard(server = null) {
    if (!ready()) return null;
    const from = boardData(server);
    const players = from?.players || [];
    // the Bounty column's amounts read alike
    const boardCash = moneyCol(players.filter((p) => p.bounty > 0).map((p) => p.bounty), 'leaderboard');
    return {
      label: 'WysternKills',
      note: 'all time',
      title: 'WysternKills’ own PvP kills, deaths, K/D, streaks and bounties, all time',
      servers: data.servers,
      loading: !from,
      first: opts().board !== 'log',
      players: players.map((p) => ({
        name: p.name, kills: p.kills || 0, deaths: p.deaths || 0, kd: Number.isFinite(p.kdr) ? p.kdr : (p.kills || 0) / Math.max(1, p.deaths || 0),
        streak: p.streak || 0, best: p.best || 0, bounty: p.bounty || 0, bounty_text: p.bounty_text, ts: p.ts, active: p.bounty > 0 || p.streak > 0,
      })),
      cols: [
        { key: 'kills', label: 'Kills', first: -1, hint: 'Valid PvP kills, all time (WysternKills)', text: (p) => int(p.kills) },
        { key: 'deaths', label: 'Deaths', first: -1, hint: 'PvP deaths, all time (WysternKills)', text: (p) => int(p.deaths), bar: 'bar-deaths' },
        { key: 'kd', label: 'K/D', first: -1, hint: 'Kills for every PvP death (just the kills with no deaths)', text: (p) => (p.kills || p.deaths ? p.kd.toFixed(2) : '–') },
        { key: 'streak', label: 'Streak', first: -1, hint: 'Their kill streak now', text: (p) => (p.streak ? int(p.streak) : '–'), title: (p) => (p.best ? `Best seen: ${int(p.best)}` : null), bar: 'wk-bar-flame' },
        { key: 'bounty', label: 'Bounty', first: -1, hint: 'The bounty on their head', text: (p) => (p.bounty ? boardCash(p.bounty) : '–'), title: (p) => (p.bounty ? `${p.bounty_text ? `In game: ${p.bounty_text}` : boardCash(p.bounty, { full: true })} · ${asOf(p)}` : null), bar: 'wk-bar' },
      ],
    };
  }

  /* ---------- a player's page: the Bounty card ---------- */

  const mine = new Map(); // name -> { data } | { pending }
  function bountyChart(box, pts, d) {
    if (pts.length < 2) { box.replaceChildren(); box.hidden = true; return; }
    box.hidden = false;
    const W = Math.max(200, Math.floor(box.clientWidth || 260)), H = 64, T = 6, B = 6;
    const t0 = pts[0][0], t1 = Math.max(pts.at(-1)[0], nowTs(), t0 + 3600);
    const hi = Math.max(1, ...pts.map(([, v]) => v || 0));
    const x = (t) => ((t - t0) / (t1 - t0)) * W;
    const y = (v) => T + (1 - (v || 0) / hi) * (H - T - B);
    // a step line: a bounty holds until it changes, and runs on to now
    let dpath = `M0 ${y(pts[0][1]).toFixed(1)}`;
    for (const [t, v] of pts.slice(1)) dpath += `H${x(t).toFixed(1)}V${y(v).toFixed(1)}`;
    dpath += `H${W}`;
    const svg = sv('svg', { class: 'wk-chart', width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Their bounty over time, now ${money(pts.at(-1)[1], { d })}` });
    svg.append(sv('path', { class: 'wk-chart-fill', d: `${dpath}V${H}H0Z` }), sv('path', { class: 'wk-chart-line', d: dpath }));
    const guide = sv('line', { class: 'wk-chart-guide', y1: 0, y2: H, visibility: 'hidden' });
    svg.append(guide);
    svg.addEventListener('pointermove', (e) => {
      const t = t0 + ((e.clientX - svg.getBoundingClientRect().left) / W) * (t1 - t0);
      let k = 0;
      for (let i = 0; i < pts.length; i++) if (pts[i][0] <= t) k = i;
      guide.setAttribute('x1', x(t));
      guide.setAttribute('x2', x(t));
      guide.setAttribute('visibility', 'visible');
      showTip(e.clientX, e.clientY, [{ value: money(pts[k][1], { full: true, d }), label: 'bounty' }, { label: `from ${fmt(pts[k][0], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` }]);
    });
    svg.addEventListener('pointerleave', () => { guide.setAttribute('visibility', 'hidden'); hideTip(); });
    box.replaceChildren(svg);
  }
  const nowTs = () => Math.floor((window.mcsNow?.() ?? Date.now()) / 1000);

  function wantedCard(name, box) {
    const draw = (d) => {
      const p = d?.pvp;
      if (!p || archived()) { box.closest('section')?.setAttribute('hidden', ''); return; }
      box.closest('section')?.removeAttribute('hidden');
      const stat = (label, value, sub, cls = '') => el('div', { class: `pcb-stat ${cls}` },
        el('div', { class: 'pcb-label', text: label }), el('div', { class: 'pcb-value', text: value }), el('div', { class: 'pcb-sub', text: sub || '' }));
      const chart = el('div', { class: 'wk-chart-box' });
      const events = (d.events || []).slice(0, 4).map((e) => event(e, d, 'cardfeed')).filter(Boolean);
      box.replaceChildren(
        head('Bounty', asOf(p)),
        el('div', { class: `wk-mine${p.bounty > 0 ? ' on' : ''}` },
          el('div', { class: 'wk-mine-v', title: p.bounty_text ? `In game: ${p.bounty_text}` : money(p.bounty || 0, { full: true, d }), text: money(p.bounty > 0 ? p.bounty : 0, { d, place: 'card' }) }),
          el('div', { class: 'wk-mine-sub' }, d.place ? `#${int(d.place[0])} of ${int(d.place[1])} on the bounty board` : 'No bounty on them')),
        chart,
        el('div', { class: 'pcb-stats wk-stats' },
          stat('Streak', int(p.streak || 0), p.best ? `best ${int(p.best)}` : '', 'flame'),
          stat('PvP K/D', kd(p), `${int(p.kills || 0)} · ${int(p.deaths || 0)}`),
          stat('Claimed', d.hunted?.count ? money(d.hunted.amount, { d, place: 'claimed' }) : '–', d.hunted?.count ? plural(d.hunted.count, 'bounty', 'bounties') : 'none yet', 'gold')),
        ...(events.length ? [el('ol', { class: 'wk-feed wk-feed-mine' }, ...events)] : []));
      requestAnimationFrame(() => bountyChart(chart, (d.history || []).map(([t, b]) => [t, b]).filter(([, b]) => b != null), d));
    };
    const had = mine.get(name);
    if (had?.data) draw(had.data);
    else box.replaceChildren(head('Bounty'), el('div', { class: 'empty', text: 'Loading…' }));
    if (!had?.pending) {
      const pending = api(`/api/pvp/player?name=${encodeURIComponent(name)}`)
        .then((d) => { mine.set(name, { data: d }); if (box.isConnected) draw(d); })
        .catch(() => { mine.delete(name); if (box.isConnected && !had?.data) box.closest('section')?.setAttribute('hidden', ''); });
      mine.set(name, { ...had, pending });
      pending.finally(() => { const m = mine.get(name); if (m) delete m.pending; });
    }
  }

  function playerSection(id, name) {
    if (id !== 'wanted' || archived()) return null;
    const box = el('div', { class: 'wk-wanted' });
    wantedCard(name, box);
    return box;
  }

  (window.MCS_EXTENSIONS ||= []).push({
    id: 'wysterncombat',
    setup(h) {
      ({ el, icon, api, ago, fmt, headImg, shownName, teamName, playerLink, showTip, hideTip, sv, archived, playerAt, prefetchPlayer, redrawCombatBoard } = h);
    },
    combatLoad({ refresh } = {}) { return data && !refresh ? data : load(); },
    combatSection,
    combatBoard,
    combatSeries,
    playerSection,
    // the sections it adds, with their names, for Admin → Layout & UI (src/pages/extensions.js has the same for the Worker)
    //   [id, name, glyph, renamable, note, width, hidden at first?]
    layout: {
      combat: {
        after: 'score',
        sections: [
          ['pvpnow', 'Bounties now', 'tiles', false, 'What’s on everyone’s heads, the hottest streak, the most kills and every PvP kill (WysternKills).', 'full'],
          ['bounties', 'Bounty board', 'rows', false, 'Everyone with a bounty, the most wanted first.', 'wide'],
          ['streaks', 'Kill streaks', 'rows', false, 'Who’s on a streak now, and the best seen.', 'narrow'],
          ['bountyfeed', 'Bounty activity', 'rows', false, 'Bounties raised and claimed, streaks reached and ended. Not with “No bounty activity”.', 'half'],
          ['hunters', 'Bounty hunters', 'rows', false, 'Who has claimed the most bounty. Not with “No bounty activity”.', 'half'],
        ],
      },
      player: {
        after: 'combat',
        sections: [['wanted', 'Bounty', 'card', false, 'Their bounty, place on the board and bounty over time, streak and WysternKills K/D. Shows once the plugin has sent theirs (mod 2.10.0).', 'narrow']],
      },
    },
  });
})();
