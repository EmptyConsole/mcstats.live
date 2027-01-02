// The WysternCraft Fishing extension: the WysternFishing plugin's catches on players' pages.
//
// With it switched on for a server (src/pages/extensions.js; it switches itself on the first time the mod reports fishing), a
// player's page gets a Fishing card after Combat (Admin → Layout & UI can move, size or hide it):
//   - their catches, unique catches and sea creatures, each with their place on the server and how far they are from
//     #1 (a bar, and how many behind). Each is a button that picks what the rest of the card follows
//   - that count over time (the last 90 days, from what the mod has reported)
//   - the server's top fishers for it, as the plugin ranks them (everyone it counts, online or not), with them
//     highlighted, and their own row at the end when they're further down
// WysternFishing only reads players who are online, so an offline player's numbers are as of their last time on.
//
// The data is what the server mod sends with each player's gear (mod 2.11.0, Paper with PlaceholderAPI and
// WysternFishing; see server.js here): GET /api/fishing/player.
//
// Files here:
//   extension.js    this: registers the hooks with the dashboard (public/js/dashboard/app.js, "extensions")
//   extension.css   its styles
//   server.js       its part in the Worker: keeps what the mod sends, and answers its route
(() => {
  let el, api, ago, fmt, headImg, shownName, teamName, playerLink, showTip, hideTip, sv, archived, setItemIcon, remember, recall;

  // what each count is called, and the game item that stands for it
  const KINDS = {
    catches: { label: 'Catches', long: 'catches', item: 'cod', about: 'Everything they’ve caught' },
    unique: { label: 'Unique', long: 'unique catches', item: 'tropical_fish', about: 'Different things they’ve caught' },
    creatures: { label: 'Sea creatures', long: 'sea creatures', item: 'nautilus_shell', about: 'Sea creatures they’ve caught' },
  };
  const ORDER = ['catches', 'unique', 'creatures'];
  const HIST = { catches: 1, unique: 2, creatures: 3 }; // where each is in a history row [ts, catches, unique, creatures]

  const int = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString() : '–');
  const ordinal = (n) => `#${int(n)}`;
  let kind = 'catches'; // what the card follows (remembered once setup has recall)

  function itemIcon(id, size = 16) {
    const img = el('img', { class: 'wf-ico', alt: '', width: size, height: size });
    setItemIcon(img, { id });
    return img;
  }

  // their count over time: a step line (a count holds until it changes), running on to now
  function chart(box, pts, label) {
    if (pts.length < 2) {
      box.replaceChildren(el('div', { class: 'wf-chart-empty', text: `Their ${label} over time shows here once they’ve caught more while on.` }));
      return;
    }
    const W = Math.max(220, Math.floor(box.clientWidth || 420)), H = 132, T = 8, B = 16;
    const now = Math.floor((window.mcsNow?.() ?? Date.now()) / 1000);
    const t0 = pts[0][0], t1 = Math.max(now, pts.at(-1)[0], t0 + 3600);
    const lo = Math.min(...pts.map(([, v]) => v)), hi = Math.max(lo + 1, ...pts.map(([, v]) => v));
    const x = (t) => ((t - t0) / (t1 - t0)) * W;
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    let d = `M0 ${y(pts[0][1]).toFixed(1)}`;
    for (const [t, v] of pts.slice(1)) d += `H${x(t).toFixed(1)}V${y(v).toFixed(1)}`;
    d += `H${W}`;
    const svg = sv('svg', { class: 'wf-chart', width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Their ${label} over time, from ${int(pts[0][1])} to ${int(pts.at(-1)[1])}` });
    svg.append(sv('path', { class: 'wf-chart-fill', d: `${d}V${H - B}H0Z` }), sv('path', { class: 'wf-chart-line', d }));
    [[t0, 'start'], [t1, 'end']].forEach(([t, anchor]) => {
      const lab = sv('text', { class: 'wf-axis', x: anchor === 'start' ? 0 : W, y: H - 3, 'text-anchor': anchor });
      lab.textContent = t1 === now && anchor === 'end' ? 'now' : fmt(t, { month: 'short', day: 'numeric' });
      svg.append(lab);
    });
    const guide = sv('line', { class: 'wf-guide', y1: 0, y2: H - B, visibility: 'hidden' });
    svg.append(guide);
    svg.addEventListener('pointermove', (e) => {
      const t = t0 + ((e.clientX - svg.getBoundingClientRect().left) / W) * (t1 - t0);
      let k = 0;
      for (let i = 0; i < pts.length; i++) if (pts[i][0] <= t) k = i;
      guide.setAttribute('x1', x(t));
      guide.setAttribute('x2', x(t));
      guide.setAttribute('visibility', 'visible');
      showTip(e.clientX, e.clientY, [{ value: int(pts[k][1]), label }, { label: `from ${fmt(pts[k][0], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` }]);
    });
    svg.addEventListener('pointerleave', () => { guide.setAttribute('visibility', 'hidden'); hideTip(); });
    box.replaceChildren(svg);
  }

  function draw(box, name, d) {
    const f = d?.fishing;
    const card = box.closest('section');
    if (!f || archived() || !ORDER.some((k) => Number.isFinite(f[k]))) { card?.setAttribute('hidden', ''); return; }
    card?.removeAttribute('hidden');
    if (!Number.isFinite(f[kind])) kind = ORDER.find((k) => Number.isFinite(f[k]));
    const isMe = (n) => n.toLowerCase() === name.toLowerCase();

    // the three counts: each a button that picks what the chart and the top list follow
    const stat = (k) => {
      const info = KINDS[k];
      const v = f[k];
      const rank = f.rank?.[k];
      const best = d.top?.[k]?.[0];
      const leader = best && !isMe(best.name) ? best : null;
      const frac = leader && leader.value > 0 ? Math.min(1, (v || 0) / leader.value) : v > 0 ? 1 : 0;
      const sub = !Number.isFinite(v) ? 'not reported'
        : rank === 1 || (best && isMe(best.name)) ? 'top of the server'
          : leader ? `${int(Math.max(0, leader.value - v))} behind #1` : '';
      const btn = el('button', { type: 'button', class: `wf-stat${k === kind ? ' on' : ''}`, 'aria-pressed': String(k === kind),
        title: `${info.about}. Show ${info.long} below.` },
        el('span', { class: 'wf-stat-k' }, itemIcon(info.item, 16), el('span', { text: info.label })),
        el('span', { class: 'wf-stat-v', text: int(v) }),
        el('span', { class: 'wf-stat-rank', title: f.ranked?.[k] === 'site' ? 'Among the players the site has numbers for' : 'Their place on the server, as WysternFishing ranks it' },
          ...(rank ? [ordinal(rank), el('span', { class: 'wf-long', text: ' on the server' })] : ['unranked'])),
        el('span', { class: 'wf-meter', title: leader ? `${int(v)} of #1 ${leader.name}’s ${int(leader.value)}` : null }, el('i', { style: `width:${Math.round(frac * 100)}%` })),
        el('span', { class: 'wf-stat-sub', text: sub }));
      btn.addEventListener('click', () => {
        if (kind === k) return;
        kind = k;
        remember('wfKind', k);
        draw(box, name, d);
      });
      return btn;
    };

    // the top fishers for what's picked, them highlighted; their own row after, when they're further down
    const list = d.top?.[kind] || [];
    const max = list[0]?.value || 1;
    const row = (p, place, me) => el('li', { class: `wf-row${me ? ' me' : ''}` },
      el('span', { class: 'wf-rank', text: String(place) }),
      el('span', { class: 'wf-row-main' },
        el('span', { class: 'pname wf-who' }, headImg(p.name, 18), teamName(playerLink(el('a', { text: shownName(p.name) }), p.uuid || null, p.name), p.name)),
        el('span', { class: 'wf-bar', style: `width:${Math.max(2, (p.value / max) * 100)}%` })),
      el('span', { class: 'wf-val', text: int(p.value) }));
    const inList = list.some((p) => isMe(p.name));
    const rows = list.map((p, i) => row(p, i + 1, isMe(p.name)));
    // the list scrolls in place past about eight and a half rows, like the site's other leaderboards (rowsBox); their
    // own row, when they're further down, stays under it so it's always in sight
    const ownRow = !inList && Number.isFinite(f[kind]) && f.rank?.[kind] ? row({ name, value: f[kind], uuid: null }, f.rank[kind], true) : null;
    const scroller = rows.length ? rowsBox(el('ol', { class: 'wf-list' }, ...rows)) : null;
    const fromSite = d.from?.[kind] === 'site';
    const top = el('div', { class: 'wf-top' },
      el('h3', { class: 'wf-h3' }, `Top fishers · ${KINDS[kind].long}`),
      scroller || el('div', { class: 'empty wf-empty', text: 'Nobody ranked yet.' }),
      ownRow ? el('ol', { class: 'wf-list wf-own' }, ownRow) : null,
      fromSite && rows.length ? el('div', { class: 'wf-note', text: 'Among the players the site has heard from; the plugin’s own top list shows once the mod sends it.' }) : null);

    const chartBox = el('div', { class: 'wf-chart-box' });
    box.replaceChildren(
      el('div', { class: 'card-head' },
        el('div', { class: 'card-title' }, itemIcon('fishing_rod', 18), el('h2', { text: 'Fishing' }),
          el('span', { class: 'card-sub', text: f.ts ? `as of ${ago(f.ts)}` : '' }))),
      el('div', { class: 'wf-body' },
        el('div', { class: 'wf-main' },
          el('div', { class: 'wf-stats', role: 'group', 'aria-label': 'What the card shows' }, ...ORDER.map(stat)),
          el('h3', { class: 'wf-h3', text: `${KINDS[kind].label} over time` }),
          chartBox),
        top));
    const pts = (d.history || []).map((h) => [h[0], h[HIST[kind]]]).filter(([, v]) => Number.isFinite(v));
    requestAnimationFrame(() => chart(chartBox, pts, KINDS[kind].long));
  }

  // A list that shows about eight and a half rows and scrolls in place past that, as the Activity leaderboard and the
  // RPG boards do: the part row fades into the card, and a thin bar at the side says there are more (the shared
  // .lb-scroll and .lb-fade styles). Their own row, when it's in the list but below the fold, is scrolled into view.
  const ROWS_SHOWN = 8.6;
  function rowsBox(list) {
    const box = el('div', { class: 'wf-rows' }, list, el('div', { class: 'lb-fade', 'aria-hidden': 'true' }));
    const fade = () => box.classList.toggle('lb-end', box.scrollTop + box.clientHeight >= box.scrollHeight - 2);
    let placed = false;
    const fit = () => {
      if (!box.isConnected) return;
      const rows = [...list.children];
      const rowH = rows[0]?.getBoundingClientRect().height || 0;
      const cap = ROWS_SHOWN * rowH;
      const scrolls = rowH > 0 && rows.length * rowH > cap + 1;
      box.classList.toggle('lb-scroll', scrolls);
      box.style.maxHeight = scrolls ? `${Math.ceil(cap)}px` : '';
      const me = list.querySelector('.wf-row.me');
      if (scrolls && me && !placed) {
        placed = true;
        const below = me.offsetTop + me.offsetHeight - box.clientHeight;
        if (below > 0) box.scrollTop = below + rowH;
      }
      fade();
    };
    box.addEventListener('scroll', fade, { passive: true });
    // measured whenever the list takes a new size: once it's on the page, and on a narrower window
    if (window.ResizeObserver) new ResizeObserver(fit).observe(list);
    else requestAnimationFrame(fit);
    return box;
  }

  const cache = new Map(); // name -> the last answer
  function playerSection(id, name) {
    if (id !== 'fishing' || archived()) return null;
    const box = el('div', { class: 'wf-card' });
    const had = cache.get(name);
    if (had) draw(box, name, had);
    else box.append(el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: 'Fishing' }))), el('div', { class: 'empty', text: 'Loading…' }));
    api(`/api/fishing/player?name=${encodeURIComponent(name)}`)
      .then((d) => { cache.set(name, d); if (box.isConnected || !had) draw(box, name, d); })
      .catch(() => { if (!had) box.closest('section')?.setAttribute('hidden', ''); });
    // the chart was measured at the old width
    let t = null;
    const onResize = () => {
      if (!box.isConnected) { removeEventListener('resize', onResize); return; }
      clearTimeout(t);
      t = setTimeout(() => { const d = cache.get(name); if (d) draw(box, name, d); }, 150);
    };
    addEventListener('resize', onResize);
    return box;
  }

  (window.MCS_EXTENSIONS ||= []).push({
    id: 'wysternfishing',
    setup(h) {
      ({ el, api, ago, fmt, headImg, shownName, teamName, playerLink, showTip, hideTip, sv, archived, setItemIcon, remember, recall } = h);
      if (KINDS[recall('wfKind')]) kind = recall('wfKind');
    },
    playerSection,
    // its section, with its name, for Admin → Layout & UI (src/pages/extensions.js has the same for the Worker)
    //   [id, name, glyph, renamable, note, width]
    layout: {
      player: {
        after: 'wanted',
        sections: [['fishing', 'Fishing', 'card', false, 'Their catches, unique catches and sea creatures, where they rank, their catches over time and the server’s top fishers (WysternFishing). Shows once the plugin has sent theirs (mod 2.11.0).', 'full']],
      },
    },
  });
})();
