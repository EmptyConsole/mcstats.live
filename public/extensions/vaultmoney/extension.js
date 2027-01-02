// The Vault Money extension: who has the most money on each server, from Vault.
//
// With it switched on for a server (src/pages/extensions.js; only by an admin, never by itself),
//   - the Activity page gets a Most money board: on a network one server's at a time, with a button for each, since money on one
//     isn't money on another; and, where the owner has named currencies of their own, a button for each of those
//   - a player's page gets a Money card: what they have, and where that ranks them, on each server
//
// The data is what the server mod sends with each player's gear (mod 2.9.0, Paper with PlaceholderAPI's Vault expansion; see
// server.js here). Only players who are online are read, so an offline player's money is as it was when they were last on.
(() => {
  let el, api, ago, archived, topTable, serverSwitch, serverTag, recall, remember;
  const opts = () => window.MCS?.extension_options?.vaultmoney || {};

  const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
  // Cents for amounts shown together: none when (nearly) all of them are whole, else two for every one.
  const centsFor = (vals) => (!vals.length || vals.filter((v) => Math.abs(v - Math.round(v)) < 0.005).length / vals.length >= 0.9 ? 0 : 2);
  // An amount with the admins' symbol: short (1.2M, exact below 10,000) or in full. The symbol is only the balance's: a currency
  // of the owner's own isn't dollars.
  function money(v, id, { full = opts().format === 'full', dp = centsFor([v]) } = {}) {
    const a = Math.abs(v);
    const n = full || a < 10_000 ? a.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp }) : compact.format(a);
    return `${v < 0 ? '−' : ''}${id === 'balance' ? opts().symbol ?? '' : ''}${n}`;
  }
  const called = (c) => (c.id === 'balance' ? opts().balance || c.name : c.name);
  const head = (title, sub) => el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: title }), sub));

  /* ---------- the Activity page: Most money ---------- */

  let box = null, servers = null, parts = null;
  let currency = null; // the one picked (kept in this browser), else the first
  const kept = new Map(); // server ('*': the page's) -> { at, d }
  async function load(server) {
    const had = kept.get(server);
    if (had && Date.now() - had.at < 110_000) return had.d;
    const d = await api(`/api/money/top${server === '*' ? '' : `?backend=${encodeURIComponent(server)}`}`);
    kept.set(server, { at: Date.now(), d });
    return d;
  }
  async function draw() {
    const all = await load('*');
    servers.sync(new Set(all.servers.length > 1 ? all.servers : []), { total: false });
    const mode = servers.mode();
    const d = mode === '*' ? all : await load(mode);
    if (servers.mode() !== mode) return; // (another was picked meanwhile)
    const card = box.closest('section');
    if (card) card.hidden = !d.players.length && mode === '*';
    const cur = d.currencies.find((c) => c.id === currency) || d.currencies[0];
    if (!cur) return;
    parts.pick.hidden = d.currencies.length < 2;
    parts.pick.replaceChildren(...d.currencies.map((c) => el('button', { type: 'button', 'data-v': c.id, 'aria-pressed': String(c === cur), text: called(c) })));
    const rows = d.players.filter((p) => Number.isFinite(p.v[cur.id])).map((p) => ({ ...p, amount: p.v[cur.id] })).sort((a, b) => b.amount - a.amount);
    const dp = centsFor(rows.map((p) => p.amount));
    const only = mode === '*' && all.servers.length === 1 ? serverTag(all.servers[0]) : null;
    parts.sub.replaceChildren(...[only, `${rows.length.toLocaleString()} ${rows.length === 1 ? 'player' : 'players'}`].filter(Boolean));
    topTable(parts.list, rows, [{ key: 'amount', label: called(cur), bar: 'vm-bar', text: (p) => money(p.amount, cur.id, { dp }),
      title: (p) => `${money(p.amount, cur.id, { full: true })}${p.ts ? ` as of ${ago(p.ts)}` : ''}` }]);
  }
  function homeSection(id) {
    if (id !== 'mostmoney' || archived()) return null;
    if (!box) {
      currency = recall('vaultCurrency');
      parts = { sub: el('span', { class: 'card-sub vm-sub' }), list: el('div', { class: 'cb-leaderboard' }),
        pick: el('div', { class: 'seg seg-wrap', role: 'group', 'aria-label': 'Which currency', hidden: '' }),
        which: el('div', { class: 'seg seg-wrap', role: 'group', 'aria-label': 'Which server', hidden: '' }) };
      servers = serverSwitch(parts.which, 'vaultServer', () => draw().catch(() => {}));
      parts.pick.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        currency = b.dataset.v;
        remember('vaultCurrency', currency);
        draw().catch(() => {});
      });
      box = el('div', { class: 'vm-board' }, head('Most money', parts.sub),
        el('div', { class: 'seg-row seg-row-start' }, parts.which), el('div', { class: 'seg-row seg-row-start' }, parts.pick), parts.list);
    }
    const first = !box.isConnected;
    draw().catch(() => { const card = box.closest('section'); if (card && first) card.hidden = true; });
    return box;
  }

  /* ---------- a player's page: Money ---------- */

  function playerSection(id, name) {
    if (id !== 'vaultmoney' || archived()) return null;
    const card = el('div', { class: 'vm-card' }, head('Money'), el('div', { class: 'empty', text: 'Loading…' }));
    const hide = () => card.closest('section')?.setAttribute('hidden', '');
    api(`/api/money/player?name=${encodeURIComponent(name)}`).then((d) => {
      if (!d.servers.length) { hide(); return; }
      const one = d.servers.length === 1;
      const dp = centsFor(d.servers.flatMap((s) => s.money.map((c) => c.v)));
      card.replaceChildren(
        head('Money', el('span', { class: 'card-sub', text: one ? `as of ${ago(d.servers[0].ts)}` : 'on each server' })),
        ...d.servers.map((s) => el('div', { class: 'vm-server' },
          s.backend && serverTag(s.backend) ? el('div', { class: 'vm-where' }, serverTag(s.backend), one ? null : el('span', { class: 'muted', text: `as of ${ago(s.ts)}` })) : null,
          el('div', { class: 'vm-list' }, ...s.money.map((c) => el('div', { class: 'vm-cash' },
            el('div', { class: 'pcb-label', text: called(c) }),
            el('div', { class: 'vm-amount', title: money(c.v, c.id, { full: true }), text: money(c.v, c.id, { dp }) }),
            el('div', { class: 'pcb-sub', text: `#${s.ranks[c.id][0].toLocaleString()} of ${s.ranks[c.id][1].toLocaleString()}` })))))));
    }).catch(hide);
    return card;
  }

  (window.MCS_EXTENSIONS ||= []).push({
    id: 'vaultmoney',
    setup(h) { ({ el, api, ago, archived, topTable, serverSwitch, serverTag, recall, remember } = h); },
    homeSection,
    playerSection,
    // the sections it adds, with their names, for Admin → Layout & UI (src/pages/extensions.js has the same for the Worker)
    //   [id, name, glyph, renamable, note, width]
    layout: {
      home: { after: 'blocks', sections: [['mostmoney', 'Most money', 'rows', false, 'The richest players on each server (Vault).', 'half']] },
      player: { after: 'combat', sections: [['vaultmoney', 'Money (Vault)', 'card', false, 'What they have and where it ranks them, on each server.', 'narrow']] },
    },
  });
})();
