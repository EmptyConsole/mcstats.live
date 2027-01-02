// The landing page (/): a real server, shown with the dashboard's own parts. The Worker puts what it needs on the page
// (window.MCS_HOME, src/site/home.js): a little of what anyone sees on that server's own pages. The pieces are:
//   the hero window   the Activity page: tiles, who's online, and the Players online chart with its range control
//   #players          one player's page (HOME_PLAYER in wrangler.jsonc); any other name leads to their page on the server
//   #chat             the server's chat log as it's said, and a message box for its own players: signed in to an mcstats
//                     account that's linked to a Minecraft player there
//   #more             busiest times, the week's top fighters and the death log
//   #liveview         the server's world, live (public/js/home/homedemo.js says which of the two there is to see)
// Each piece is built as public/js/dashboard/app.js builds the real one, with the dashboard's own classes
// (public/style.css); the function it follows is named beside it. What changes (who's on, the chat) is asked for again
// every few seconds while the page is looked at; the rest is as it was when the page opened, moving on by itself.
(() => {
  // The page always opens at the top (or at the section its address names): where it was scrolled to
  // isn't kept, so a refresh starts it over, examples and all.
  history.scrollRestoration = 'manual';
  if (performance.getEntriesByType('navigation')[0]?.type === 'reload') {
    const toTop = () => scrollTo({ top: 0, behavior: 'instant' });
    toTop();
    addEventListener('load', toTop, { once: true });
  }
  const $ = (id) => document.getElementById(id);
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const h = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat().filter((x) => x != null && x !== false));
    return e;
  };
  const sv = (tag, attrs = {}, ...kids) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.append(...kids);
    return e;
  };
  const icon = (paths, size = 16) => sv('svg', {
    width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  }, ...paths.map((d) => sv('path', { d })));
  const title = (s) => s.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const any = (list) => list[Math.floor(Math.random() * list.length)];

  /* ---------------- language ----------------
     The page is written in English. In another language (picked with the menu in the top bar, src/pages/lang.js) the
     Worker puts two dictionaries on the page ahead of this script: the dashboard's (public/i18n/<code>.js,
     window.MCS_I18N), for the words the example dashboard shares with the real one, and the landing page's own
     (public/i18n/home/<code>.js, window.MCS_HOME_I18N). Both are keyed by the English they replace, the landing
     page's own first; whatever neither has stays in English. L, Ln and num work as app.js's do. The Liveview example
     (public/js/home/homelive.js) stays in English, as Liveview does on a server's pages; so do the players' chat and the
     game's own messages. scripts/i18n-check.mjs says what a dictionary is missing. */
  const I18N = window.MCS_I18N?.strings ? window.MCS_I18N : null;
  const HOME_WORDS = window.MCS_HOME_I18N?.strings || {};
  const LOCALE = I18N?.locale || I18N?.lang || 'en-US';
  const pluralRules = new Intl.PluralRules(LOCALE);
  const word = (s) => HOME_WORDS[s] ?? I18N?.strings[s];
  const fillIn = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);
  const L = (s, vars) => {
    const to = word(s);
    return fillIn(typeof to === 'string' ? to : to?.other ?? s, vars);
  };
  const num = (n) => Number(n).toLocaleString(LOCALE);
  const Ln = (n, one, other, vars) => {
    const to = word(other);
    const s = typeof to === 'string' ? to : to ? (to[pluralRules.select(n)] ?? to.other) : n === 1 ? one : other;
    return fillIn(s, { n: num(n), ...vars });
  };
  // The page's own words (index.html), put in place before anything is drawn, as app.js does on a server's page.
  // A part marked data-l10n-skip is left as it is: the Liveview example, names, addresses.
  if (I18N) {
    const swap = (str) => {
      const key = str.trim().replace(/\s+/g, ' ');
      const to = key && word(key);
      return typeof to === 'string' ? str.replace(/^(\s*)[\s\S]*?(\s*)$/, (_m, a, b) => `${a}${to}${b}`) : null;
    };
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeName === 'SCRIPT' || n.nodeName === 'STYLE' || (n.nodeType === 1 && n.hasAttribute('data-l10n-skip'))
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) {
        const to = swap(n.nodeValue);
        if (to != null) n.nodeValue = to;
        continue;
      }
      for (const a of ['title', 'aria-label', 'placeholder', 'alt']) {
        const to = n.hasAttribute(a) ? swap(n.getAttribute(a)) : null;
        if (to != null) n.setAttribute(a, to);
      }
    }
  }
  // The language menu in the top bar: the visitor's own, for every page of the site (src/pages/lang.js). English is the
  // landing page's own, so picking it forgets the pick, and each server's page is in its own language again.
  {
    const pickLang = $('lang-pick');
    pickLang.setAttribute('aria-label', L('Language'));
    pickLang.value = [...pickLang.options].some((o) => o.value === document.documentElement.lang) ? document.documentElement.lang : 'en';
    pickLang.addEventListener('change', () => {
      window.mcstatsUI?.setLang(pickLang.value === 'en' ? null : pickLang.value);
      location.reload();
    });
  }

  // the same name always rolls the same numbers
  function rng(seed) {
    let s = 0;
    for (const c of seed) s = (s * 31 + c.charCodeAt(0)) >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
/* ---------------- the server ---------------- */

  // What the Worker put on the page, or null until it's been asked for ("first drawing", at the end).
  let D = window.MCS_HOME ?? null;
  const BASE = D?.base ?? '/plex-smp';
  // a player's own page on the server (without their uuid, the server's front page)
  const pageOf = (uuid) => `${BASE}#/${uuid ? `player/${uuid}` : ''}`;
  const known = new Map(); // lowercased name -> uuid
  const know = (name, uuid) => { if (name && uuid) known.set(name.toLowerCase(), uuid); };
  /* The colors names are in, as on the server's pages (app.js: writeTeamStyles, colorName): their team's or LuckPerms
     group's, when the server colors names by it, else the one the game gives them in chat. The Worker sends the teams
     and the players named here (src/stats/homesummary.js); looking further back on the chart asks for everyone's. */
  const teamRank = new Map(); // team id -> its place in the server's order
  const teamOf = new Map(); // lowercased name -> team id
  const chatHue = new Map(); // lowercased name -> the color of their name in chat
  function setTeams(list) {
    const ok = (list ?? []).filter(([id, c]) => /^[a-z0-9][a-z0-9-]{0,23}$/.test(id) && /^#[0-9a-f]{6}$/i.test(c));
    if (!ok.length) return;
    teamRank.clear();
    ok.forEach(([id], i) => teamRank.set(id, i));
    const vars = (pick) => ok.map((t) => `--team-${t[0]}:${pick(t)};`).join('');
    const light = vars((t) => t[1]), dark = vars((t) => (/^#[0-9a-f]{6}$/i.test(t[2] || '') ? t[2] : `color-mix(in oklab, ${t[1]} 62%, white)`));
    if (!$('team-styles')) document.head.append(h('style', { id: 'team-styles' }));
    $('team-styles').textContent = `:root{${light}}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${dark}}}:root[data-theme="dark"]{${dark}}`
      + ok.map(([id]) => `.team-${id}{color:var(--team-${id})}`).join('');
  }
  const putOnTeams = (of) => { for (const [name, id] of Object.entries(of ?? {})) teamOf.set(name.toLowerCase(), id); };
  const teamOfName = (name) => { const id = teamOf.get(String(name).toLowerCase()); return teamRank.has(id) ? id : null; };
  // a node with a player's name in it, in their color
  function colored(node, name) {
    const id = teamOfName(name), hue = chatHue.get(String(name).toLowerCase());
    for (const c of [...node.classList]) if (c === 'team' || c === 'mc' || c.startsWith('team-')) node.classList.remove(c);
    node.removeAttribute('style');
    if (id) node.classList.add('team', `team-${id}`);
    else if (hue) { node.classList.add('mc'); node.setAttribute('style', mcStyle(hue)); }
    return node;
  }
  let rosterAsked = null;
  const askRoster = () => { rosterAsked ??= fetch(`${BASE}/api/roster?season=${D.season}`).then((r) => (r.ok ? r.json() : null)).then((r) => {
    // (their teams, or on a server without teams their groups)
    const onTeams = (r?.players ?? []).filter((p) => p.team && teamRank.has(p.team));
    putOnTeams(Object.fromEntries(onTeams.length ? onTeams.map((p) => [p.ign, p.team]) : r?.members ?? []));
  }).catch(() => { rosterAsked = null; }); };
  const uuidOf = (name) => known.get(String(name).toLowerCase()) ?? null;

  /* ---------------- the clock ----------------
     Times are minutes from this morning's midnight where the visitor is (earlier days are negative), which is what
     the charts count in; T makes one from unix seconds. */

  const DAY = 1440;
  const MIDNIGHT = new Date();
  MIDNIGHT.setHours(0, 0, 0, 0);
  const T = (ts) => {
    const d = new Date(ts * 1000);
    return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - MIDNIGHT) / 86400000) * DAY + d.getHours() * 60 + d.getMinutes();
  };
  const now = () => T(Date.now() / 1000);
  const today = () => Math.floor(now() / DAY);
  let START = -90 * DAY; // the earliest the page has hours for
  const mod = (n, m) => ((n % m) + m) % m;
  // The players-online scale, a copy of onlineScale in app.js (which this page doesn't load).
  function onlineScale(vmax) {
    for (let decade = 10; ; decade *= 10) {
      for (const [m, per] of [[1, decade >= 100 ? 4 : 2], [1.5, 3], [2, 4], [3, 3], [4, 4], [6, 3], [8, 4]]) {
        const ymax = m * decade;
        if (vmax <= ymax * 1.1) return { ymax, ystep: ymax / per, ytop: ymax * 1.1 };
      }
    }
  }
  const at = (t) => new Date(MIDNIGHT.getFullYear(), MIDNIGHT.getMonth(), MIDNIGHT.getDate() + Math.floor(t / DAY), 0, mod(t, DAY));
  const hourOf = (t) => Math.floor(mod(t, DAY) / 60);
  const dowOf = (t) => at(t).getDay();
  // the days of the week as the page's language shortens them
  const DOWS = I18N ? [0, 1, 2, 3, 4, 5, 6].map((d) => new Intl.DateTimeFormat(LOCALE, { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + d)))
    : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // written as the dashboard writes them: "8:34 PM", "Nov 24", "9p", "1h 5m", "3h ago" (in another language, its way)
  const fmts = new Map();
  const fmt = (t, opts) => {
    const key = JSON.stringify(opts);
    if (!fmts.has(key)) fmts.set(key, new Intl.DateTimeFormat(LOCALE, opts));
    return fmts.get(key).format(at(t));
  };
  const clock = (t) => fmt(t, { hour: 'numeric', minute: '2-digit' });
  const hourFmt = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', timeZone: 'UTC' });
  // "3 PM" (short "3p") in English; elsewhere the hour as that language says it ("15 Uhr", short "15"), as app.js does
  const hourName = (hr, short) => (I18N ? (short ? String(hr) : hourFmt.format(Date.UTC(2000, 0, 1, hr)))
    : `${hr % 12 || 12}${hr < 12 ? (short ? 'a' : ' AM') : (short ? 'p' : ' PM')}`);
  const dur = (mins) => {
    const m = Math.round(mins);
    return m < 60 ? `${m}m` : m >= 6000 ? `${num(Math.floor(m / 60))}h` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
  };
  const relTime = new Intl.RelativeTimeFormat(LOCALE, { style: 'narrow' });
  const ago = (t) => {
    const m = now() - t;
    if (m < 3) return L('just now');
    if (I18N) return m < 60 ? relTime.format(-m, 'minute') : m < DAY ? relTime.format(-Math.round(m / 60), 'hour') : relTime.format(-Math.round(m / DAY), 'day');
    return m < 60 ? `${m}m ago` : m < DAY ? `${Math.round(m / 60)}h ago` : `${Math.round(m / DAY)}d ago`;
  };
  const fmtHours = (hrs) => (hrs >= 100 ? num(Math.round(hrs)) : hrs >= 10 ? num(Math.round(hrs)) : num(Number(hrs.toFixed(1))));
  // [start, end) cut into pieces that each fall inside one hour
  function eachHourChunk(start, end, fn) {
    for (let t = start; t < end;) {
      const next = Math.min(end, (Math.floor(t / 60) + 1) * 60);
      fn(t, next - t);
      t = next;
    }
  }
  /* ---------------- the players ---------------- */

  // Their face, by name, as the dashboard asks for it (app.js, headImg): a second service when the first doesn't answer.
  const head = (name, size, cls) => {
    const img = h('img', { alt: '', width: size, height: size, class: cls, loading: 'lazy', src: `https://minotar.net/helm/${encodeURIComponent(name)}/${size * 2}` });
    img.addEventListener('error', () => { img.src = `https://mc-heads.net/avatar/${encodeURIComponent(name)}/${size * 2}`; }, { once: true });
    return img;
  };

  // How many were on, minute by minute: the last day comes with the page, and the rest is asked for as the chart is
  // moved to it. sessions: who was on when, for the chart's tooltip.
  const minutes = new Map(); // minute -> how many
  let sessions = []; // [name, from, to]
  const have = []; // [from, to) stretches of minutes already here
  const covered = (from, to) => have.some(([a, b]) => a <= from && b >= to);
  // the Worker packs a run of numbers as { from (unix seconds), v: [one a step, null where nothing was recorded] }
  const unpack = ({ from, v }, step) => v.map((n, i) => [from + i * step, n]).filter(([, n]) => n != null);
  const addMinutes = (rows) => { for (const [ts, n] of rows) minutes.set(T(ts), n); };
  let hours = []; // [minute it began, the average on, the most at once]
  function addSessions(rows) {
    const seen = new Set(sessions.map((s) => s.join()));
    for (const [name, uuid, a, b] of rows) {
      know(name, uuid);
      const s = [name, T(a), T(b) + 1];
      if (!seen.has(s.join())) sessions.push(s);
    }
  }
  const asked = new Set();
  async function fetchMinutes(from, to) {
    const key = `${from}:${to}`;
    if (asked.has(key)) return;
    if (teamRank.size) askRoster();
    asked.add(key);
    const unix = (t) => Math.floor(at(t) / 1000), q = `from=${unix(from)}&to=${unix(to)}`;
    try {
      const [a, b] = await Promise.all(['snapshots', 'sessions'].map((k) => fetch(`${BASE}/api/${k}?${q}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))));
      addMinutes(a.rows.filter((r) => r[1]).map((r) => [r[0], r[2]]));
      addSessions(b.rows.map(([uuid, name, s, e]) => [name, uuid, s, e]));
      have.push([from, to]);
      if (!$('w-chart').matches(':hover')) drawTimeline();
    } catch { asked.delete(key); }
  }
  // names on at minute t (or at any point in the `len` minutes from t)
  const whoAt = (t, len = 1) => [...new Set(sessions.filter(([, a, b]) => a < t + len && b > t).map((s) => s[0]))];

  /* ---------------- tooltips (app.js: showTip, playerList, itemTip) ---------------- */

  const tip = h('div', { class: 'tooltip', role: 'tooltip', hidden: true });
  document.body.append(tip);
  // Clicking what a tooltip is for freezes it where it is, so it can be read; it stays until a click
  // anywhere else (or Escape).
  let tipPinned = false, tipSkipPin = false;
  const tipHeads = new Map(); // reused across redraws so heads don't blink while the pointer moves
  function playerList(names) {
    const list = h('div', { class: 'tip-players' });
    // a team at a time, in the server's order, then anyone on none; each in the order given
    const rank = (name) => teamRank.get(teamOfName(name)) ?? teamRank.size;
    names = names.map((name, i) => [rank(name), i, name]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    for (const name of names.slice(0, 10)) {
      if (!tipHeads.has(name)) tipHeads.set(name, head(name, 14));
      list.append(h('div', { class: 'tip-player' }, tipHeads.get(name), colored(h('span', { text: name }), name)));
    }
    if (names.length > 10) list.append(h('div', { class: 'tip-more', text: L('+{n} more', { n: num(names.length - 10) }) }));
    return list;
  }
  // rows: [{ value, label, color } | { players } | { node, adv }]
  function showTip(x, y, rows) {
    if (tipPinned) return;
    tip.replaceChildren(...rows.map((r) => (r.players ? playerList(r.players) : r.node ? r.node : h('div', { class: 'row' },
      r.color ? h('span', { class: 'key', style: `background:${r.color}` }) : null,
      r.value != null ? h('span', { class: 'tv', text: r.value }) : null,
      r.label ? h('span', { class: 'tl', text: r.label }) : null))));
    tip.classList.toggle('tip-item', rows.some((r) => r.node && !r.adv)); // an item's tooltip looks like the game's
    tip.classList.toggle('tip-adv', rows.some((r) => r.adv));
    tip.hidden = false;
    const w = tip.offsetWidth, ht = tip.offsetHeight;
    let left = x + 14, top = y - ht - 10;
    if (left + w > innerWidth - 8) left = x - w - 14;
    if (top < 8) top = y + 18;
    if (top + ht > innerHeight - 8) top = Math.max(8, innerHeight - ht - 8);
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${top}px`;
  }
  const hideTip = () => { if (!tipPinned) tip.hidden = true; };
  function closeTip() {
    tipPinned = false;
    tip.classList.remove('pinned');
    tip.hidden = true;
  }
  document.addEventListener('click', (e) => {
    const skip = tipSkipPin;
    tipSkipPin = false;
    if (skip || tipPinned || tip.hidden || tip.contains(e.target) || e.target.closest?.('a[href]')) return;
    tipPinned = true;
    tip.classList.add('pinned');
  });
  document.addEventListener('pointerdown', (e) => {
    if (!tipPinned || tip.contains(e.target)) return;
    closeTip();
    tipSkipPin = true;
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tipPinned) closeTip(); });
  // scrolling the page moves what it was for out from under it
  addEventListener('scroll', closeTip, { passive: true });
  function cellTips(root, selector, rowsOf) {
    const over = (e) => {
      const t = e.target.closest?.(selector);
      if (!t || !root.contains(t)) return hideTip();
      showTip(e.clientX, e.clientY, rowsOf(t));
    };
    root.addEventListener('pointermove', over);
    root.addEventListener('pointerdown', over);
    root.addEventListener('pointerleave', hideTip);
  }

  // A name in the game's color, as the dashboard shows them (app.js, mcStyle): exact on the light page
  // (pale ones get the game's text shadow), lightened where it needs it on the dark one.
  const lum = (rgb) => {
    const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const toHex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  function mcStyle(color) {
    const n = parseInt(color.slice(1), 16), rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    let dark = rgb;
    for (let k = 0; k <= 1 && contrast(lum(dark), 0.01) < 4; k += 0.05) dark = rgb.map((c) => c + (255 - c) * k);
    const shadow = contrast(lum(rgb), 0.96) < 2 ? `1px 1px 0 ${toHex(rgb.map((c) => c / 4))}` : 'none';
    return `--cl:${color};--cs:${shadow};--cd:${toHex(dark)}`;
  }
  const mc = (color, text) => h('span', { class: 'mc', style: mcStyle(color), text });
  // An item's tooltip as the game draws it: lines of { t, c?, i? } pieces. Hovering (or focusing, or
  // tapping) the node shows it.
  const itemTipNode = (lines) => h('div', { class: 'item-tip' }, ...lines.map((line, k) => h('div', { class: `it-line${k ? '' : ' it-name'}` },
    ...(line.length ? line.map((p) => h('span', { style: `${p.c ? `color:${p.c};` : ''}${p.i ? 'font-style:italic' : ''}`, text: p.t })) : [' ']))));
  function hoverTip(node, rows) {
    node.classList.add('has-tip');
    node.tabIndex = 0;
    const show = (e) => showTip(e.clientX, e.clientY, rows());
    node.addEventListener('pointerenter', show);
    node.addEventListener('pointermove', show);
    node.addEventListener('pointerleave', hideTip);
    node.addEventListener('focus', () => { const r = node.getBoundingClientRect(); showTip(r.left, r.top, rows()); });
    node.addEventListener('blur', hideTip);
    return node;
  }
  // A link to a player's page on the server.
  const playerLink = (name, uuid, attrs = {}, ...kids) => h('a', { href: pageOf(uuid ?? uuidOf(name)), ...attrs }, ...(kids.length ? kids : [name]));

  /* ---------------- items (app.js: bestWeapon, carriedWeapons, gearItemLook, mcRuns) ---------------- */

  const KINDS = ['mace', 'trident', 'sword', 'spear', 'axe', 'pickaxe', 'shovel', 'bow', 'crossbow', 'hoe'];
  const MATERIALS = ['netherite', 'diamond', 'iron', 'copper', 'stone', 'golden', 'wooden'];
  function weaponRank(it) {
    const kind = it ? KINDS.indexOf(it.id.split('_').pop()) : -1;
    if (kind < 0) return null;
    const mat = MATERIALS.indexOf(it.id.split('_')[0]);
    return kind * 100 + (mat < 0 ? 50 : mat * 2) + (it.glint ? 0 : 1);
  }
  const itemKey = (it) => JSON.stringify([it.id, it.name || '', !!it.glint, it.model || '']);
  // every weapon and tool they carry, best first, each once
  function carried(gear) {
    const seen = new Map();
    for (const it of [gear?.mainhand, gear?.offhand, ...(gear?.items || [])]) if (weaponRank(it) != null && !seen.has(itemKey(it))) seen.set(itemKey(it), it);
    return [...seen.values()].sort((a, b) => weaponRank(a) - weaponRank(b));
  }
  const runs = (line) => line.map((p) => (p.c ? mc(p.c, p.t) : p.t));
  // its name in the game's colors, and its tooltip as the server mod sent it
  const itemLook = (it) => {
    const lines = it.tip?.[0]?.length ? it.tip : [[{ t: it.name || title(it.id), c: it.glint ? '#55ffff' : '#ffffff', ...(it.name && { i: 1 }) }]];
    return { name: runs(lines[0]), tip: lines };
  };
  const itemTip = (node, lines) => hoverTip(node, () => [{ node: itemTipNode(lines) }]);

  /* ---------------- the hero window: the Activity page ---------------- */

  // A player badge (app.js, makeChip).
  function chip(p, fresh) {
    const node = playerLink(p.name, p.uuid, { class: `chip${fresh && !reduced() ? ' chip-enter' : ''}`, 'data-name': p.name },
      head(p.name, 24), h('span', { class: 'chip-name', text: p.name }), h('span', { class: 'since' }));
    markChip(node, p);
    // as just a head (Heads) it says who it is and since when on hover
    const name = node.querySelector('.chip-name'), since = node.querySelector('.since');
    const show = (x, y) => {
      if (node.closest('.chips.heads')) showTip(x, y, [{ node: h('div', { class: 'row' }, colored(h('span', { class: 'tv', text: name.textContent }), p.name), h('span', { class: `tl${node.classList.contains('afk') ? ' tip-afk' : ''}`, text: since.textContent })) }]);
    };
    for (const e of ['pointerenter', 'pointermove']) node.addEventListener(e, (ev) => show(ev.clientX, ev.clientY));
    node.addEventListener('focus', () => { const r = node.getBoundingClientRect(); show(r.left, r.top); });
    for (const e of ['pointerleave', 'blur', 'click']) node.addEventListener(e, hideTip);
    return node;
  }
  // The name's color, and since when they've been on, or that they're AFK (app.js, markChip).
  function markChip(node, p) {
    if (p.team) teamOf.set(p.name.toLowerCase(), p.team);
    colored(node.querySelector('.chip-name'), p.name);
    node.querySelector('.since').textContent = p.afk ? L('AFK') : L('since {time}', { time: clock(T(p.since)) });
    node.classList.toggle('afk', !!p.afk);
    const team = teamOfName(p.name);
    node.classList.toggle('shade', !!team);
    if (team) node.style.setProperty('--shade', `var(--team-${team})`); else node.style.removeProperty('--shade');
  }
  // Who's on as names or just heads: the viewer's own pick, the same one as on every server's page (app.js, applyHeads).
  {
    const pick = $('w-heads'), scroll = $('w-online-scroll'), KEY = 'mcs-heads';
    const fade = () => scroll.classList.toggle('lb-end', scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2);
    const apply = () => { $('w-chips').classList.toggle('heads', pick.checked); fade(); };
    try { pick.checked = localStorage.getItem(KEY) === '1'; } catch { /* private browsing */ }
    pick.addEventListener('change', () => {
      try { localStorage.setItem(KEY, pick.checked ? '1' : '0'); } catch { /* just this page, then */ }
      apply();
    });
    scroll.addEventListener('scroll', fade, { passive: true });
    new ResizeObserver(fade).observe($('w-chips'));
    apply();
  }
  // Keeps a row of badges in step with who's online: a new one pops in, one that left folds away.
  function syncChips(list, fresh) {
    const on = new Set(D.now.players.map((p) => p.name));
    for (const c of list.querySelectorAll('.chip:not(.leaving)')) {
      if (on.has(c.dataset.name)) continue;
      if (reduced()) { c.remove(); continue; }
      c.classList.add('leaving');
      c.style.width = `${c.offsetWidth}px`;
      c.classList.add('collapsing');
      requestAnimationFrame(() => c.classList.add('collapsed'));
      setTimeout(() => c.remove(), 260);
    }
    for (const p of D.now.players) {
      const there = list.querySelector(`.chip:not(.leaving)[data-name="${CSS.escape(p.name)}"]`);
      if (there) markChip(there, p); else list.append(chip(p, fresh));
    }
  }

  $('w-week-mode').addEventListener('change', () => renderTiles());
  const write = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; }; // (a number still counting up is left to it)
  function renderTiles() {
    if (!D) return;
    const n = D.now.online, t = now();
    write('w-online', num(n));
    write('w-live', D.now.up ? L('{n} online', { n: num(n) }) : L('Offline'));
    write('c-online-n', L('{n} online', { n: num(n) }));
    $('w-live').parentElement.dataset.state = D.now.up ? 'up' : 'down';
    write('w-slots', D.now.max ? L('of {n} slots', { n: num(D.now.max) }) : '');
    let peak = n;
    for (let m = today() * DAY; m <= t; m++) peak = Math.max(peak, minutes.get(m) ?? 0);
    write('w-peak', num(peak));
    // all time, or the last 7 days (app.js, renderTiles)
    const week = $('w-week-mode').value === '7d';
    write('w-week-label', week ? L('Played this week') : L('Total played'));
    write('w-week', fmtHours((week ? D.week_minutes : D.now.minutes) / 60));
    write('w-seen', num(D.now.seen));
  }

  /* the Players online chart's range (app.js: TL_PRESETS, resolveWindow, shiftWindow, windowLabel) */
  const PRESETS = [
    { v: '6h', count: 360, long: L('Last {n} hours', { n: num(6) }) },
    // Live it's the last 24 hours; stepping back pages through whole days, midnight to midnight.
    { v: '24h', count: DAY, long: L('Last {n} hours', { n: num(24) }) },
    { v: '7d', count: 7 * DAY, long: L('Last {n} days', { n: num(7) }) },
    { v: '30d', count: 30 * DAY, long: L('Last {n} days', { n: num(30) }) },
    { v: '90d', count: 90 * DAY, long: L('Last {n} days', { n: num(90) }) },
  ];
  // { count (minutes), end (null: up to now), preset, day (a whole day, when paging the 24h range) }
  let win = { count: DAY, end: null, preset: '24h' };
  const spanOf = (w) => (w.day != null ? [w.day * DAY, (w.day + 1) * DAY] : [(w.end ?? now()) - w.count, w.end ?? now()]);
  const isLive = (w) => w.day == null && w.end == null;
  function shiftWindow(w, dir) {
    if (w.preset === '24h' && (w.day != null || w.end == null)) {
      const day = w.day != null ? w.day + dir : dir < 0 ? today() - 1 : null;
      return day == null || day >= today() ? { count: DAY, end: null, preset: '24h' } : { count: DAY, end: null, preset: '24h', day };
    }
    const end = spanOf(w)[1] + dir * w.count;
    return { ...w, end: end >= now() - 2 ? null : end }; // within a couple of minutes of now counts as now
  }
  function windowLabel(w) {
    const p = PRESETS.find((x) => x.v === w.preset);
    if (isLive(w) && p) return p.long;
    const md = { month: 'short', day: 'numeric' }, hm = { hour: 'numeric', minute: '2-digit' };
    if (w.day != null) return fmt(w.day * DAY, md);
    const [from, to] = spanOf(w);
    if (isLive(w)) return `${fmt(from, { ...md, ...hm })} – ${L('now')}`;
    const sameDay = Math.floor(from / DAY) === Math.floor((to - 1) / DAY);
    return `${fmt(from, { ...md, ...hm })} – ${fmt(to, sameDay ? hm : { ...md, ...hm })}`;
  }

  // how far paging moved the time axis, in widths of the old range: -1 is a whole width earlier (app.js, pageShift)
  function pageShift(prev, w, dir) {
    if (!dir) return 0;
    const [a0, a1] = spanOf(prev), [b0] = spanOf(w);
    return Math.max(-1, Math.min(1, (b0 - a0) / (a1 - a0))) || dir;
  }
  let syncCtl = () => {}; // puts the range control in step with `win`, once the control's built

  // [calendar] [presets | Custom] [‹] [›] (app.js, rangeControl)
  {
    const host = $('w-ctl');
    let pop = null;
    // dir: which way an arrow stepped (the chart then scrolls that way), 0 for a range picked outright
    const set = (w, dir = 0) => {
      const shift = pageShift(win, w, dir);
      chartWaits = false;
      win = w;
      close();
      sync();
      drawTimeline(shift);
    };
    syncCtl = sync;
    const cal = h('button', { type: 'button', class: 'icon-btn', 'aria-label': L('Choose a date range'), title: L('Choose a date range'), onclick: () => toggle() },
      icon(['M2.5 4.5h11v9h-11z', 'M2.5 7.5h11', 'M5.5 2.5v3', 'M10.5 2.5v3']));
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': L('Time range') });
    const presets = PRESETS.map((p) => [p.v, seg.appendChild(h('button', { type: 'button', text: p.v, onclick: () => set({ count: p.count, end: null, preset: p.v }) }))]);
    const custom = seg.appendChild(h('button', { type: 'button', text: L('Custom'), hidden: true, onclick: () => toggle() }));
    const prev = h('button', { type: 'button', class: 'icon-btn', 'aria-label': L('Earlier'), title: L('Earlier'), onclick: () => set(shiftWindow(win, -1), -1) }, icon(['M10 3.5 5.5 8l4.5 4.5']));
    const next = h('button', { type: 'button', class: 'icon-btn', 'aria-label': L('Later'), title: L('Later'), onclick: () => set(shiftWindow(win, 1), 1) }, icon(['M6 3.5 10.5 8 6 12.5']));
    host.replaceChildren(cal, seg, prev, next);
    function sync() {
      for (const [v, b] of presets) b.setAttribute('aria-pressed', String(win.preset === v));
      custom.hidden = win.preset !== 'custom';
      custom.setAttribute('aria-pressed', String(win.preset === 'custom'));
      next.disabled = isLive(win);
      prev.disabled = spanOf(shiftWindow(win, -1))[0] < START; // the page only has the last 90 days
    }
    function close() {
      if (!pop) return;
      pop.remove();
      pop = null;
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key);
    }
    const outside = (e) => { if (!host.contains(e.target)) close(); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    // a time as a datetime-local input writes it, and back
    const two = (n) => String(n).padStart(2, '0');
    const local = (t) => { const d = at(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
    const parse = (v) => Math.round((new Date(v) - MIDNIGHT) / 60000);
    function toggle() {
      if (pop) return close();
      const [from, to] = spanOf(win);
      const field = (t) => h('input', { type: 'datetime-local', min: local(START), max: local(now()), value: local(Math.min(t, now())) });
      const fromIn = field(from), toIn = field(to);
      const error = h('div', { class: 'range-error', role: 'alert', hidden: true });
      pop = h('form', { class: 'range-pop', 'aria-label': L('Choose a date range') },
        h('label', {}, h('span', { text: L('From') }), fromIn), h('label', {}, h('span', { text: L('To') }), toIn), error,
        h('div', { class: 'range-actions' },
          h('button', { type: 'button', class: 'btn', text: L('Cancel'), onclick: close }), h('button', { type: 'submit', class: 'btn btn-primary', text: L('Apply') })));
      pop.addEventListener('submit', (e) => {
        e.preventDefault();
        const a = Math.max(START, parse(fromIn.value)), b = Math.min(now(), parse(toIn.value));
        const bad = !fromIn.value || !toIn.value ? L('Pick both a start and an end.') : b - a < 10 ? L('Pick a range of at least 10 minutes.') : null;
        if (bad) { error.textContent = bad; error.hidden = false; return; }
        set({ count: b - a, end: b >= now() - 1 ? null : b, preset: PRESETS.find((p) => p.count === b - a)?.v ?? 'custom' });
      });
      host.append(pop);
      fromIn.focus();
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', key);
    }
    sync();
    // the clock moves: what the arrows can do is checked again as it does
    setInterval(sync, 60000);
  }

  // Who was on, minute by minute; over ranges longer than six hours, with the hour's average as a
  // second line; over ranges longer than eight days, each hour's average and peak (app.js, loadTimeline).
  // slide: how far the time axis just moved, in widths (paging with the arrows): the chart scrolls there.
  // Until the chart has been scrolled to, it waits a few hours back, and rolls up to now as it arrives.
  const ROLL = 0.38; // of the range
  let chartWaits = !reduced();
  function drawTimeline(slide = 0, slideOpts) {
    let [from, to] = spanOf(win);
    if (chartWaits) { const back = Math.round((to - from) * ROLL); from -= back; to -= back; }
    $('w-label').textContent = windowLabel(win);
    const c1 = 'var(--series-1)', c2 = 'var(--series-2)', c3 = 'var(--series-3)';
    const key = (color, text) => h('span', {}, h('span', { class: 'key', style: `background:${color}` }), text);
    const lo = Math.max(START, from - 30), hi = Math.min(now() + 1, to + 31); // a little past each edge, for the average
    let opts;
    if (to - from <= 8 * DAY) {
      if (!covered(Math.max(START, from), Math.min(to, now() - 2))) fetchMinutes(Math.max(START, Math.floor(lo / 60) * 60), Math.min(Math.ceil(hi / 60) * 60, now()));
      const pts = [];
      for (let t = lo; t < hi; t++) if (minutes.has(t)) pts.push({ t, v: minutes.get(t) });
      const series = [{ name: L('online'), cls: '1', color: c1, area: true, pts }];
      const trend = to - from > 361;
      if (trend && pts.length) {
        // the average over the hour around each minute
        const avg = [];
        let a = 0, b = 0, sum = 0;
        for (const p of pts) {
          while (b < pts.length && pts[b].t <= p.t + 30) sum += pts[b++].v;
          while (pts[a].t < p.t - 30) sum -= pts[a++].v;
          avg.push({ t: p.t, v: sum / (b - a) });
        }
        series.push({ name: L('avg (1 hour)'), cls: '2', color: c2, pts: avg });
      }
      opts = {
        from, to, step: 1, series, whoAt: (t) => whoAt(t),
        fmtValue: (v) => (Number.isInteger(v) ? Ln(v, '{n} player', '{n} players') : num(Number(v.toFixed(1)))),
        fmtTime: (t) => fmt(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
      };
      $('w-legend').replaceChildren(...(trend ? [key(c1, L('Players online')), key(c2, L('Average online (1 hour)'))] : []));
    } else {
      // each hour's average and peak, which came with the page
      const near = hours.filter(([t]) => t >= lo - 60 && t < hi);
      const avg = near.map(([t, v]) => ({ t, v })), peak = near.map(([t, , v]) => ({ t, v }));
      opts = {
        from, to, step: 60, whoAt: (t) => whoAt(t, 60),
        series: [{ name: L('average'), cls: '1', color: c1, area: true, pts: avg }, { name: L('peak'), cls: '3', color: c3, pts: peak }],
        fmtValue: (v) => num(Number.isInteger(v) ? v : Number(v.toFixed(1))),
        fmtTime: (t) => `${fmt(t, { weekday: 'short', month: 'short', day: 'numeric' })}, ${hourName(hourOf(t))}`,
      };
      $('w-legend').replaceChildren(key(c1, L('Average online')), key(c3, L('Peak online')));
    }
    lineChart($('w-chart'), opts, slide, slideOpts);
  }

  // Paging with ‹ ›: the old drawing scrolls out as the new one scrolls in from the side it came from,
  // like one long strip behind the plot's edges, by exactly the time the range moved; the y-axis stays
  // where it is. Where the two cover the same time only the new one shows (app.js, slideIn).
  const SLIDE = { duration: 450, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' };
  let clips = 0;
  function slideIn(root, old, shift, opts = SLIDE) {
    const cur = root.firstElementChild;
    if (!old || !cur || !shift || reduced()) return;
    const W = root.clientWidth;
    Object.assign(old.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' });
    root.style.overflow = 'hidden';
    root.sliding = (root.sliding || 0) + 1;
    root.append(old);
    const oldBody = old.querySelector('.slide-clip > .slide'), curBody = cur.querySelector('.slide-clip > .slide');
    const box = root.plotBox, strip = !!(oldBody && curBody && box);
    const dist = strip ? Math.max(1, Math.max(280, W) - box.l - box.r) : W;
    const fade = !strip && Math.abs(shift) < 0.999;
    const made = [];
    if (strip) {
      const clip = (svg, node, x0, x1) => {
        const id = `w-slide-${++clips}`;
        const c = sv('clipPath', { id }, sv('rect', { x: x0, y: -50, width: Math.max(0, x1 - x0), height: 5000 }));
        svg.append(c);
        node.setAttribute('clip-path', `url(#${id})`);
        made.push([c, node]);
      };
      // both drawings stay inside the plot, and the old one shows only the time the new one doesn't cover
      for (const [svg, body] of [[old, oldBody], [cur, curBody]]) clip(svg, body.parentNode, box.l - 1, box.l + dist + 1);
      if (shift < 0) clip(old, oldBody, box.l + dist * (1 + shift), box.l + dist + 1);
      else clip(old, oldBody, box.l - 1, box.l + dist * shift);
    }
    // earlier (a negative shift) moves what's drawn to the right, like scrolling back along a timeline
    (strip ? oldBody : old).animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${-shift * dist}px)`, opacity: fade ? 0 : 1 }], opts);
    (strip ? curBody : cur).animate([{ transform: `translateX(${shift * dist}px)`, opacity: fade ? 0 : 1 }, { transform: 'translateX(0)', opacity: 1 }], opts).finished
      .catch(() => {})
      .finally(() => {
        old.remove();
        for (const [c, node] of made) { c.remove(); node.removeAttribute('clip-path'); }
        if (!--root.sliding) root.style.overflow = '';
      });
  }

  // The chart itself (app.js, drawLineChart). The y-axis is a group of its own, and everything that
  // moves with time (the hour labels, the lines, the crosshair) another, .slide, so paging can scroll it.
  // opts: { from, to, step, series: [{ name, cls, color, area, pts: [{ t, v }] }], fmtValue, fmtTime, whoAt(t) }
  function lineChart(root, opts, slide = 0, slideOpts) {
    const { from, to, step, series } = opts, pts0 = series[0].pts;
    const old = slide ? root.firstElementChild : null;
    if (root.matches(':hover')) hideTip(); // its tooltip is about a point that's being redrawn
    if (!pts0.some((p) => p.t >= from - step && p.t <= to + step)) {
      root.replaceChildren(h('div', { class: 'empty-chart', text: D ? L('No data in this range yet') : L('Loading') }));
      slideIn(root, old, slide, slideOpts);
      return;
    }
    const W = Math.max(280, root.clientWidth), H = root.clientHeight || 240;
    const m = { l: 30, r: 10, t: 10, b: 24 };
    root.plotBox = { l: m.l, r: m.r }; // for paging and pinch zoom
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    // the same scale as the dashboard's (onlineScale in app.js): 0-10, 0-15, 0-20, 0-30 … with 10% of
    // headroom above the top gridline, so a peak just past it doesn't double the scale
    let vmax = 0;
    for (const s of series) for (const p of s.pts) if (p.v > vmax && p.t >= from - step && p.t <= to + step) vmax = p.v;
    const { ymax, ystep, ytop } = onlineScale(vmax);
    const n2 = (v) => Math.round(v * 100) / 100;
    const x = (t) => n2(m.l + ((t - from) / (to - from)) * pw), y = (v) => n2(m.t + ph - (v / ytop) * ph);
    const text = (attrs, s) => { const t = sv('text', { class: 'axis-text', ...attrs }); t.textContent = s; return t; };
    const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': L('Players online over time') });
    const yaxis = sv('g', { class: 'yaxis' }), body = sv('g', { class: 'slide' });
    svg.append(yaxis, sv('g', { class: 'slide-clip' }, body)); // clipped to the plot while a slide is under way

    for (let v = 0; v <= ymax; v += ystep) {
      if (v > 0) yaxis.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'gridline' }));
      yaxis.append(text({ x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, num(v)));
    }
    yaxis.append(sv('line', { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), class: 'baseline' }));

    // x ticks: hours for short ranges, midnights for long ones; which get a label depends on the
    // clock, not on where the range starts, so they're the same ones as the chart is scrolled along
    const days = (to - from) / DAY;
    const apart = days <= 0.6 ? 60 : days <= 1.5 ? 180 : DAY;
    const every = Math.max(1, Math.ceil((to - from) / apart / Math.max(2, Math.floor(pw / 80))));
    for (let t = Math.ceil(from / 60) * 60; t < to; t += 60) {
      const hour = hourOf(t);
      if (!(days <= 0.6 || (days <= 1.5 ? hour % 3 === 0 : hour === 0)) || Math.round(t / apart) % every) continue;
      body.append(text({ x: x(t), y: H - 6, 'text-anchor': 'middle' },
        days <= 1.5 ? hourName(hour, false) : fmt(t, days <= 8 ? { weekday: 'short' } : { month: 'short', day: 'numeric' })));
    }

    // the lines, clipped to the plot (a little is drawn past each edge)
    const plot = sv('g', { 'clip-path': 'url(#w-chart-clip)' });
    body.append(sv('clipPath', { id: 'w-chart-clip' }, sv('rect', { x: m.l, y: 0, width: pw, height: m.t + ph + 1 })), plot);
    for (const s of series) {
      let line = '', area = '', first = null, last = null;
      const closeArea = () => { if (s.area && first) area += `L${x(last.t)},${y(0)}L${x(first.t)},${y(0)}Z`; };
      for (const p of s.pts) {
        const at2 = `${x(p.t)},${y(p.v)}`;
        if (!last || p.t - last.t > step * 2.5) { // a gap in the data breaks the line
          closeArea();
          line += `M${at2}`;
          if (s.area) area += `M${at2}`;
          first = p;
        } else {
          line += `L${at2}`;
          if (s.area) area += `L${at2}`;
        }
        last = p;
      }
      closeArea();
      if (s.area) plot.append(sv('path', { d: area, class: `area-${s.cls}` }));
      plot.append(sv('path', { d: line, class: `line-${s.cls}` }));
    }

    // crosshair and tooltip: the nearest point, each line's value there, the time, and who was on
    const cross = sv('line', { y1: m.t, y2: m.t + ph, class: 'crosshair', visibility: 'hidden' });
    const markers = series.map((s) => sv('circle', { r: 4, style: `fill:${s.color}`, class: 'marker', visibility: 'hidden' }));
    const hit = sv('rect', { x: m.l, y: 0, width: pw, height: H, fill: 'transparent' });
    body.append(cross, ...markers, hit);
    const move = (e) => {
      if (root.sliding) return;
      const t = from + ((e.clientX - svg.getBoundingClientRect().left - m.l) / pw) * (to - from);
      // the nearest point (nothing was recorded for some minutes, so it's looked for)
      let i = 0, j = pts0.length - 1;
      while (i < j) { const k = (i + j) >> 1; if (pts0[k].t < t) i = k + 1; else j = k; }
      if (i && t - pts0[i - 1].t < pts0[i].t - t) i--;
      const p = pts0[i], px = x(p.t);
      cross.setAttribute('x1', px);
      cross.setAttribute('x2', px);
      cross.setAttribute('visibility', 'visible');
      series.forEach((s, k) => {
        markers[k].setAttribute('cx', px);
        markers[k].setAttribute('cy', y(s.pts[i].v));
        markers[k].setAttribute('visibility', 'visible');
      });
      const rows = series.map((s) => ({ value: opts.fmtValue(s.pts[i].v), label: s.name, color: series.length > 1 ? s.color : null }));
      rows.push({ label: opts.fmtTime(p.t) });
      const who = opts.whoAt(p.t);
      if (who.length) rows.push({ players: who });
      showTip(e.clientX, e.clientY, rows);
    };
    const leave = () => {
      cross.setAttribute('visibility', 'hidden');
      for (const mk of markers) mk.setAttribute('visibility', 'hidden');
      hideTip();
    };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', leave);
    root.replaceChildren(svg);
    slideIn(root, old, slide, slideOpts);
  }

  // Pinch to zoom the chart's range around the point under the fingers, and scroll sideways to move
  // along it (app.js, pinchZoom): a trackpad pinch (Ctrl+wheel in most browsers, gesture events in
  // Safari), Ctrl+scroll with a mouse, or two fingers. Each step is worked out from where the gesture
  // started. What's on the page is drawn again each frame; minutes that aren't here yet are fetched and drawn when they come.
  {
    const root = $('w-chart');
    const MIN = 30, MAX = 90 * DAY;
    let g = null, idle = 0, raf = 0;
    const plotWidth = () => { const { l, r } = root.plotBox || { l: 0, r: 0 }; return [l, Math.max(1, root.clientWidth - l - r)]; };
    const begin = (clientX) => {
      if (g) return;
      const [from, to] = spanOf(win), [l, pw] = plotWidth();
      g = { from, to, f: Math.min(1, Math.max(0, (clientX - root.getBoundingClientRect().left - l) / pw)), scale: 1, shift: 0 };
      hideTip();
    };
    const span = () => Math.min(MAX, Math.max(MIN, (g.to - g.from) * g.scale));
    // the range the fingers ask for right now: never past now, nor before what the page has
    const wanted = () => {
      const at = g.from + g.f * (g.to - g.from), t = now();
      let from = at - g.f * span() + g.shift, to = from + span();
      if (to > t) { from -= to - t; to = t; }
      if (from < START && to < t) { to = Math.min(t, to + START - from); from = START; }
      return [from, to];
    };
    const apply = () => {
      raf = 0;
      if (!g) return;
      const [from, to] = wanted().map(Math.round);
      const count = to - from, end = to >= now() - 1 ? null : to;
      if (win.day == null && win.count === count && win.end === end) return;
      win = { count, end, preset: PRESETS.find((p) => p.count === count)?.v ?? 'custom' };
      syncCtl();
      drawTimeline();
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(apply); };
    const panBy = (px) => {
      const base = g.from + g.f * (g.to - g.from) - g.f * span(); // where the range starts unmoved
      g.shift += (px / plotWidth()[1]) * span();
      g.shift = wanted()[0] - base; // pushing past now or the start doesn't build up
      kick();
    };
    const zoomTo = (scale) => {
      const len = g.to - g.from;
      g.scale = Math.min(MAX / len, Math.max(MIN / len, scale));
      kick();
    };
    const end = () => { g = null; };

    root.addEventListener('wheel', (e) => {
      const sideways = !e.ctrlKey && (Math.abs(e.deltaX) > Math.abs(e.deltaY) || (e.shiftKey && e.deltaY));
      if (!e.ctrlKey && !sideways) return; // plain scrolling is the page's
      e.preventDefault();
      if (chartWaits || root.sliding) return;
      begin(e.clientX);
      if (sideways) panBy(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY);
      else zoomTo(g.scale * Math.exp(Math.max(-50, Math.min(50, e.deltaY)) * 0.01));
      clearTimeout(idle);
      idle = setTimeout(end, 300);
    }, { passive: false });
    root.addEventListener('gesturestart', (e) => { e.preventDefault(); begin(e.clientX); });
    root.addEventListener('gesturechange', (e) => { e.preventDefault(); if (g) zoomTo(1 / e.scale); });
    root.addEventListener('gestureend', (e) => { e.preventDefault(); end(); });
    let startDist = 0;
    const dist = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    root.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2) return;
      g = null;
      begin((e.touches[0].clientX + e.touches[1].clientX) / 2);
      startDist = dist(e.touches);
    }, { passive: true });
    root.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 2 || !g || !startDist) return;
      e.preventDefault();
      zoomTo(startDist / Math.max(1, dist(e.touches)));
    }, { passive: false });
    root.addEventListener('touchend', (e) => { if (e.touches.length < 2 && startDist) { startDist = 0; end(); } });
  }
  /* ---------------- a player's page (app.js: showPlayer and what it calls) ---------------- */

  let model = null, held = null;
  const durSecs = (secs) => dur(secs / 60);
  const date = (ts, more) => fmt(T(ts), { month: 'short', day: 'numeric', ...more });
  // Hour by weekday, like a week calendar: days across, hours running down (app.js, renderWeekGrid).
  // grid[dow][hour] = number; describe(value, label) -> tooltip rows
  function weekGrid(root, grid, describe) {
    const max = Math.max(0, ...grid.flat());
    const level = (v) => (v <= 0 || max <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
    const g = h('div', { class: 'weekgrid', role: 'img', 'aria-label': L('Activity by weekday and hour') }, h('span'), DOWS.map((d) => h('span', { class: 'dlabel', text: d })));
    for (let hr = 0; hr < 24; hr++) {
      g.append(h('span', { class: 'hlabel', text: hr % 3 ? '' : hourName(hr, true) }));
      for (let d = 0; d < 7; d++) g.append(h('span', { class: `wcell lv${level(grid[d][hr])}`, 'data-d': d, 'data-h': hr, style: `--d:${d};--h:${hr}` }));
    }
    const scale = h('div', { class: 'scale' }, h('span', { class: 'lbl', text: L('Less') }), [0, 1, 2, 3, 4].map((i) => h('span', { class: `sw lv${i}` })), h('span', { class: 'lbl', text: L('More') }));
    root.replaceChildren(g, scale);
    // the tooltips are attached once, and read whatever was drawn last
    const first = !root.week;
    root.week = { grid, describe };
    if (!first) return;
    cellTips(root, '.wcell', (c) => {
      const d = Number(c.dataset.d), hr = Number(c.dataset.h);
      return root.week.describe(root.week.grid[d][hr], `${DOWS[d]} ${hourName(hr)}–${hourName((hr + 1) % 24)}`);
    });
  }
  function renderProfile() {
    const p = D.player;
    $('players').hidden = !p;
    if (!p) return;
    const on = D.now.players.find((x) => x.uuid === p.uuid), ss = p.sessions, t = Date.now() / 1000;
    const last = ss.at(-1);
    if ($('p-head').dataset.name !== p.name) {
      $('p-head').replaceWith(Object.assign(head(p.name, 64, 'p-avatar'), { id: 'p-head' }));
      $('p-head').dataset.name = p.name;
    }
    $('p-name').replaceChildren(playerLink(p.name, p.uuid));
    $('p-name').dataset.team = teamOfName(p.name) ?? ''; // (for the page's pixels: homepixels.js)
    $('p-status').replaceChildren(...(on ? [h('span', { class: 'badge', text: L('Online') }), L('since {time}', { time: clock(T(on.since)) })]
      : last ? [L('Last seen {ago}', { ago: ago(T(last[1])) })] : []),
      ...(p.first_seen ? [` · ${L('first seen {date}', { date: date(p.first_seen, { year: 'numeric' }) })}`] : []));
    // a session runs to the last check that saw them, and one check more (app.js); the one they're in, to now
    const end = ([a, b]) => (on && a === last[0] ? Math.max(t, b) : b + p.poll);
    let total = 0, week = 0, longest = [0, 0];
    for (const s of ss) {
      const len = end(s) - s[0];
      total += len;
      week += Math.max(0, end(s) - Math.max(s[0], t - 7 * 86400));
      if (len > longest[0]) longest = [len, s[0]];
    }
    write('p-total', durSecs(total));
    write('p-total-sub', L('{time} in the last 7 days', { time: durSecs(week) }));
    write('p-sessions', num(ss.length));
    write('p-avg', ss.length ? `${L('avg')} ${durSecs(total / ss.length)}` : '');
    write('p-longest', durSecs(longest[0]));
    write('p-longest-sub', longest[1] ? date(longest[1], { year: 'numeric' }) : '');
    renderChatTile();
  }
  // Chat messages sent, all time or today (app.js, renderPlayerChatTile). Today's are counted since the visitor's midnight,
  // so they're only asked for when they're wanted.
  let chatToday = null;
  async function renderChatTile() {
    const c = D.player.chat;
    if ($('p-chat-mode').value === 'today') {
      chatToday ??= await fetch(`${BASE}/api/chat/player?uuid=${D.player.uuid}&today=${Math.floor(MIDNIGHT / 1000)}`).then((r) => r.json()).then((r) => r.today ?? 0).catch(() => null);
      $('p-chat').textContent = chatToday == null ? '–' : num(chatToday);
    } else write('p-chat', num(c.total));
    if (!c.start) return;
    const from = T(c.start / 1000);
    write('p-chat-sub', L('data starts {date}', { date: I18N ? fmt(from, { month: 'numeric', day: 'numeric', hour: 'numeric' })
      : `${fmt(from, { month: 'numeric', day: 'numeric' })} ${fmt(from, { hour: 'numeric' }).replace(/\s/g, '').toLowerCase()}` }));
  }
  $('p-chat-mode').addEventListener('change', () => { if (D) renderChatTile(); });

  // What ended a death no player caused: the creature if there was one, else how (app.js, naturalCause).
  const CAUSES = {
    melee: 'Slain', shot: 'Shot', explosion: 'Explosion', fall: 'Fall', fire: 'Fire', lava: 'Lava', drown: 'Drowning',
    void: 'The void', border: 'World border', magic: 'Magic', wither: 'Wither', sonic: 'Sonic boom', lightning: 'Lightning', crush: 'Crushed',
    suffocation: 'Suffocation', starve: 'Starvation', thorns: 'Thorns', freeze: 'Freezing', other: 'Other', unknown: 'Unknown',
  };
  const causeOf = (mob, cause) => (mob ? title(mob.replace(/^.*:/, '')) : L(CAUSES[cause] || 'Other'));
  const fmtKd = (p) => (p.kills + p.deaths === 0 ? '–' : (p.kills / Math.max(1, p.deaths)).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

  // Their kills and deaths, where that puts them among everyone, and who and what is behind them
  // (app.js, renderPlayerCombat; the list of their latest ones is left out here).
  function renderCombat() {
    const me = D.player?.fights;
    $('p-combat').closest('.card').hidden = !me;
    if (!me) return;
    const rank = (k) => (me[k] && me.of > 1 ? L('#{rank} of {n}', { rank: num(me[`${k}_rank`]), n: num(me.of) }) : '');
    const stat = (label, value, sub, cls = '') => h('div', { class: `pcb-stat ${cls}` },
      h('div', { class: 'pcb-label', text: label }), h('div', { class: 'pcb-value', text: value }), h('div', { class: 'pcb-sub', text: sub }));
    const person = ([who, n, uuid]) => h('li', {}, playerLink(who, uuid, { class: 'pcb-who' }, head(who, 16), colored(h('span', { text: who }), who)), h('span', { class: 'pcb-n', text: `×${num(n)}` }));
    const thing = ([mob, cause, n]) => h('li', {}, h('span', { class: 'pcb-who', text: causeOf(mob, cause) }), h('span', { class: 'pcb-n', text: `×${num(n)}` }));
    const list = (heading, items, render, none) => h('div', { class: 'pcb-list' }, h('h3', { text: heading }),
      items.length ? h('ul', { class: 'pcb-scroll', tabindex: '0' }, items.map(render)) : h('div', { class: 'muted pcb-none', text: none }));
    $('p-combat').replaceChildren(
      h('div', { class: 'pcb-stats' },
        stat(L('Kills'), num(me.kills), rank('kills'), 'kills'),
        stat(L('Deaths'), num(me.deaths), me.deaths ? L('{pvp} PvP · {other} other', { pvp: num(me.pvp), other: num(me.deaths - me.pvp) }) : '', 'deaths'),
        stat('K/D', fmtKd(me), me.kills ? L('#{rank} of {n}', { rank: num(me.kd_rank), n: num(me.of) }) : '')),
      h('div', { class: 'pcb-lists' },
        list(L('Killed most'), me.victims, person, L('No kills yet')),
        list(L('Killed by most'), me.killers, person, L('Never killed by a player')),
        list(L('Other deaths'), me.other, thing, L('None'))));
  }

  // Under the model: the weapon in their hand as the game styles it (hover for its tooltip), with a
  // list of everything else they carry next to it, and when it was reported (app.js, renderModelNote).
  function renderModelNote() {
    const gear = D.player.gear, all = carried(gear);
    held ??= gear?.display?.mainhand ?? all[0] ?? null;
    closeGearMenu();
    const toggle = all.length > 1 ? h('button', {
      type: 'button', class: 'p-gear-toggle', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
      title: L('All {n} weapons and tools they carry', { n: num(all.length) }), 'aria-label': L('All {n} weapons and tools they carry', { n: num(all.length) }),
      onclick: (e) => { e.stopPropagation(); if (gearMenu.hidden) openGearMenu(toggle, all); else closeGearMenu(); },
    }, h('span', { class: 'p-gear-count', text: all.length }), icon(['M4 6l4 4 4-4'], 12)) : null;
    const look = held && itemLook(held);
    $('p-model-note').replaceChildren(
      ...(held ? [h('div', { class: 'p-model-held' }, itemTip(h('span', { class: 'msg-item p-weapon' }, look.name), look.tip), toggle)] : []),
      h('div', { class: 'muted p-model-when', text: gear?.ts ? L('Gear updated {ago}', { ago: ago(T(gear.ts)) }) : L('No gear reported yet') }));
  }
  // The list of everything they carry, each in its game colors (hover for its tooltip); picking one
  // puts it in the model's hand (app.js, openGearMenu).
  const gearMenu = h('div', { class: 'gear-menu', role: 'menu', hidden: true });
  document.body.append(gearMenu);
  // scrolled to its end, it keeps the wheel to itself: the page scrolling on would close it (public/js/shared/ui.js)
  window.mcstatsUI?.holdScroll(gearMenu);
  function closeGearMenu() {
    if (gearMenu.hidden) return;
    gearMenu.hidden = true;
    document.querySelector('.p-gear-toggle[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
    hideTip();
  }
  function openGearMenu(toggle, all) {
    gearMenu.replaceChildren(h('div', { class: 'gear-menu-head', text: L('Weapons and tools they carry') }), ...all.map((it, i) => {
      const on = itemKey(it) === itemKey(held), look = itemLook(it);
      const row = h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(on), class: `gear-row${on ? ' picked' : ''}` },
        h('span', { class: 'gear-check' }, on ? icon(['M3.5 8.5l3 3 6-7'], 12) : null),
        h('span', { class: 'gear-name msg-item' }, look.name),
        h('span', { class: 'gear-sub muted', text: [it.name ? title(it.id) : '', i === 0 ? L('best') : ''].filter(Boolean).join(' · ') }));
      // its tooltip beside the list
      const show = () => { const r = row.getBoundingClientRect(); showTip(r.right + 4, r.top + 12, [{ node: itemTipNode(look.tip) }]); };
      row.addEventListener('pointerenter', show);
      row.addEventListener('focus', () => { if (row.matches(':focus-visible')) show(); else hideTip(); });
      row.addEventListener('pointerleave', hideTip);
      row.addEventListener('click', () => {
        held = it;
        closeGearMenu();
        renderModelNote();
        model?.setMainhand(it);
        $('p-model-note').querySelector('.p-gear-toggle')?.focus({ preventScroll: true });
      });
      return row;
    }));
    gearMenu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    const r = toggle.getBoundingClientRect(), { width, height } = gearMenu.getBoundingClientRect();
    gearMenu.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - width / 2, innerWidth - width - 8))}px`;
    gearMenu.style.top = `${r.bottom + 6 + height > innerHeight - 8 ? Math.max(8, r.top - height - 6) : r.bottom + 6}px`;
    (gearMenu.querySelector('.gear-row.picked') || gearMenu.querySelector('.gear-row'))?.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', (e) => {
    if (!gearMenu.hidden && !gearMenu.contains(e.target) && !e.target.closest('.p-gear-toggle')) closeGearMenu();
  });
  gearMenu.addEventListener('keydown', (e) => {
    const rows = [...gearMenu.querySelectorAll('.gear-row')], i = rows.indexOf(document.activeElement);
    if (e.key === 'Escape') { closeGearMenu(); $('p-model-note').querySelector('.p-gear-toggle')?.focus(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
    }
  });
  addEventListener('scroll', closeGearMenu, { passive: true });
  addEventListener('resize', closeGearMenu);
  // Everything player3d.js needs to draw them as the server mod last saw them (app.js, renderPlayerModel).
  const specOf = (p) => ({
    name: p.name, uuid: p.uuid.replace(/-/g, ''), own: p.gear?.skin || null, armor: p.gear?.armor || {},
    mainhand: held, offhand: p.gear?.display?.offhand ?? null,
  });

  /* their model (public/js/home/home3d.js, loaded as soon as the page is idle) */
  let loading = null;
  const load3d = () => (loading ??= import('/js/home/home3d.js'));
  const near = (el, fn, within = 1200) => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); fn(); } }, { rootMargin: `${within}px` });
    io.observe(el);
  };
  function wakeModel() {
    // Fetch the 3D code and every texture the model needs while the reader is still up top, so it's drawn the
    // moment it comes near (the WebGL scene itself still waits until then).
    (window.requestIdleCallback ?? ((f) => setTimeout(f, 200)))(() => { load3d().then((m) => m.warm(specOf(D.player))).catch(() => {}); });
    near($('profile'), async () => {
      try {
        const m = await load3d();
        model = m.mountPlayer($('p-model'));
        await model.show(specOf(D.player));
      } catch {
        $('p-model-card').hidden = true; // no WebGL, or the 3D code couldn't load
      }
      $('p-model').classList.remove('loading');
    });
  }

  /* ---------------- the chat log (app.js: renderChat, msgGroup, sysRow, richText) ---------------- */

  const SYS = {
    join: ['M7 4.5 10.5 8 7 11.5', 'M2.5 8h8', 'M9.5 2.5h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3'],
    leave: ['M10.5 4.5 14 8l-3.5 3.5', 'M6 8h8', 'M6.5 2.5h-3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3'],
    death: ['M3 7.2a5 5 0 0 1 10 0v2.3l-1.5 1v2.5h-7v-2.5L3 9.5z', 'M6.2 7.8h.01', 'M9.8 7.8h.01', 'M7 13v-1.5M9 13v-1.5'],
    advancement: ['M8 2.2l1.75 3.6 3.95.55-2.87 2.78.69 3.92L8 11.2l-3.52 1.85.69-3.92L2.3 6.35l3.95-.55z'],
    server: ['M8 2.2v5.3', 'M4.6 4.4a5 5 0 1 0 6.8 0'],
    system: ['M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z', 'M8 7.4v3.6', 'M8 5.1h.01'],
  };
  const SWORD = ['M13.5 2.5 10.6 3 4.9 8.7', 'M13.5 2.5 13 5.4 7.3 11.1', 'M3.4 7.2l5.4 5.4', 'M6.1 9.9 3.4 12.6', 'M2.7 13.3h.01'];
  const nameText = (m) => (m.display ? m.display.map((p) => p.t).join('') : m.name || 'Server');
  // a name as the game showed it, leading to that player's page
  function chatName(m) {
    if (m.via === 'admin') return h('span', { class: 'msg-name msg-admin', text: L('Admin') });
    const parts = m.display ? runs(m.display) : [m.name || 'Server'];
    const node = m.uuid ? playerLink(m.name, m.uuid, { class: 'msg-name' }, ...parts) : h('span', { class: 'msg-name' }, ...parts);
    // logged without the game's own styling: their group's color, as everywhere else
    return !m.display && m.name ? colored(node, m.name) : node;
  }
  const linkify = (text) => text.split(/(https?:\/\/[^\s<>"']+)/).map((s, i) => (i % 2 ? h('a', { href: s, target: '_blank', rel: 'noopener noreferrer nofollow', text: s }) : s));
  // An advancement named in a line: its tooltip says when it was earned.
  function advSpan(run, m) {
    const frame = /challenge/.test(m.text) ? 'challenge' : /goal/.test(m.text) ? 'goal' : 'task';
    const name = run.map((p) => p.t).join('').trim().replace(/^\[|\]$/g, '');
    return hoverTip(h('span', { class: 'msg-item' }, ...runs(run)), () => [{ adv: true, node: h('div', { class: `adv-tip done adv-${frame}` },
      h('div', { class: 'adv-tip-title', text: name }),
      h('div', { class: 'adv-tip-body' }, h('div', { class: 'adv-tip-when', text: `${frame === 'task' ? '' : `${frame === 'goal' ? L('Goal') : L('Challenge')} · `}${L('Earned {date}', { date: date(m.ts / 1000, { hour: 'numeric', minute: '2-digit' }) })}` }))) }]);
  }
  // A whole line as the game styles it: every player named in it is a link, and an item or an advancement keeps its
  // colors and has its tooltip. (Older mods don't mark the item: it's the [bracketed] part.)
  function richText(m) {
    const out = [], ps = m.rich;
    let from = -1, to = -1;
    if (!ps.some((p) => p.w) && (m.kind === 'death' || m.kind === 'advancement')) {
      from = ps.findIndex((p) => !p.p && p.t.trimStart().startsWith('['));
      to = from < 0 ? -1 : ps.findIndex((p, k) => k >= from && p.t.trimEnd().endsWith(']'));
      if (to < 0 || ps.slice(from, to + 1).some((p) => p.p)) from = to = -1;
    }
    const isItem = (k) => ps[k].w || (k >= from && k <= to);
    for (let i = 0; i < ps.length;) {
      const who = ps[i].p, run = [];
      if (who) {
        while (i < ps.length && ps[i].p === who) run.push(ps[i++]);
        out.push(playerLink(who, who === m.name ? m.uuid : null, { class: 'msg-name' }, ...runs(run)));
      } else if (isItem(i)) {
        while (i < ps.length && !ps[i].p && isItem(i)) run.push(ps[i++]);
        const lines = run.find((p) => p.i)?.i;
        const node = m.kind === 'advancement' ? advSpan(run, m) : h('span', { class: 'msg-item' }, ...runs(run));
        out.push(m.kind !== 'advancement' && Array.isArray(lines) ? itemTip(node, lines) : node);
      } else out.push(...runs([ps[i++]]));
    }
    return out;
  }
  const lineParts = (m) => (m.rich && m.kind !== 'join' && m.kind !== 'leave' ? richText(m)
    : m.name && m.text.startsWith(nameText(m)) ? [chatName(m), m.text.slice(nameText(m).length)]
    : m.name && m.text.startsWith(m.name) ? [chatName({ ...m, display: null }), m.text.slice(m.name.length)] : [m.text]);

  const log = $('c-log'), list = $('c-list');
  // the log moving under the pointer leaves a tooltip pointing at nothing
  log.addEventListener('scroll', () => { if (log.matches(':hover')) hideTip(); }, { passive: true });
  const TALK = ['chat', 'say'];
  // A run of messages from one player: head and name once, then their lines.
  function msgGroup(m) {
    const face = m.name && m.uuid ? head(m.name, 24, 'chat-head') : h('span', { class: 'logo chat-logo', style: 'width:24px;height:24px' });
    return h('div', { class: 'msg-group' },
      m.uuid ? playerLink(m.name, m.uuid, { class: 'msg-lead', tabindex: '-1', 'aria-hidden': 'true' }, face) : h('span', { class: 'msg-lead' }, face),
      h('div', { class: 'msg-body' }, h('div', { class: 'msg-meta' }, chatName(m),
        m.kind === 'say' ? h('span', { class: 'msg-tag', text: '/say' }) : null,
        m.via === 'web' ? h('span', { class: 'msg-tag', text: 'web' }) : m.via === 'discord' ? h('span', { class: 'msg-tag', text: 'discord' }) : null,
        h('time', { class: 'msg-time', text: clock(T(m.ts / 1000)) }))));
  }
  const chatLine = (m) => h('div', { class: 'msg-line' }, h('time', { class: 'msg-gutter', 'aria-hidden': 'true', text: clock(T(m.ts / 1000)).replace(/\s?[AP]M$/, '') }), ...linkify(m.text));
  const sysRow = (m) => h('div', { class: `msg-sys sys-${m.kind}` }, h('span', { class: 'msg-lead' }, icon(SYS[m.kind] || SYS.system, 14)),
    h('div', { class: 'sys-text' }, ...(m.kind === 'emote' ? [chatName(m), ' ', h('i', {}, ...linkify(m.text))] : lineParts(m))), h('time', { class: 'msg-time', text: clock(T(m.ts / 1000)) }));
  const dayName = (t) => {
    const d = Math.floor(t / DAY) - today();
    return d === 0 ? L('Today') : d === -1 ? L('Yesterday') : fmt(t, { weekday: 'short', month: 'short', day: 'numeric' });
  };
  const dayRow = (t, cls = '') => h('div', { class: `chat-day ${cls}`, role: 'separator' }, h('span', { text: dayName(t) }));
  // One more line at the end of the log: in the last group when it's the same player within five
  // minutes, else a group or a line of its own.
  let lastShown = null, group = null, newest = 0;
  function put(m, fresh) {
    know(m.name, m.uuid);
    const hue = m.name && m.display?.find((p) => p.c && p.t.includes(m.name));
    if (hue) chatHue.set(m.name.toLowerCase(), hue.c);
    const t = T(m.ts / 1000);
    if (!lastShown || Math.floor(T(lastShown.ts / 1000) / DAY) !== Math.floor(t / DAY)) { list.append(dayRow(t)); group = null; }
    let node;
    if (TALK.includes(m.kind)) {
      const opens = !group || lastShown.name !== m.name || lastShown.kind !== m.kind || lastShown.via !== m.via || m.ts - lastShown.ts > 300_000;
      if (opens) list.append((group = msgGroup(m)));
      node = group.lastChild.appendChild(chatLine(m));
      if (fresh && opens) node = group;
    } else {
      group = null;
      node = list.appendChild(sysRow(m));
    }
    if (fresh && !reduced()) node.classList.add('msg-new');
    lastShown = m;
    newest = Math.max(newest, m.id);
  }
  const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const toEnd = () => { log.scrollTop = log.scrollHeight; };
  function putNew(messages) {
    const fresh = messages.filter((m) => m.id > newest);
    if (!fresh.length) return;
    // follow new messages only when already at the bottom, so reading (or a tooltip) isn't pulled away
    const follow = atEnd();
    if (fresh.length === messages.length && newest) { list.replaceChildren(); lastShown = group = null; } // away for long: some are missing between
    for (const m of fresh) put(m, true);
    // a page left open for hours keeps the newest few hundred
    while (list.childElementCount > 400) list.firstChild.remove();
    if (follow) toEnd();
  }

  // who's online now: one row of badges under the message box, or folded into a floating count
  function setOnlineBar(open) {
    $('c-online').classList.toggle('collapsed', !open);
    $('c-online-pill').hidden = open;
  }
  $('c-online-close').addEventListener('click', () => setOnlineBar(false));
  $('c-online-pill').addEventListener('click', () => setOnlineBar(true));
  /* Talking: only as a player of their own on the server, so signed in to an mcstats account that's linked to one there
     (GET /api/site/home/me). For anyone else the box is a link to what's next, when the server lets players link themselves
     (D.now.linking); when it doesn't, it says what the box is for. The Liveview further down has the same box, and
     asks the same question (home.chat). */
  const input = $('c-input'), send = $('c-send'), cta = $('c-cta');
  let me = null;
  const linkAt = `${BASE}#/chat/link`;
  const signIn = `/account?${new URLSearchParams({ next: linkAt })}`;
  const says = () => {
    const state = me?.state ?? 'signed_out', server = D.name;
    if (state === 'ok') return { hint: L('Message {server} as {name}', { server, name: me.ign }) };
    if (state === 'offline') return { hint: L('The server isn’t connected right now') };
    if (state === 'blocked' || state === 'group') return { hint: L('This account can’t send messages') };
    if (!D.now.linking) return { hint: L('On your server, type here to chat in game'), log: true };
    return state === 'signed_out' ? { hint: L('Sign in, then link your account to chat'), to: signIn } : { hint: L('Link your account on {server} to chat', { server }), to: linkAt };
  };
  let said = '';
  function renderComposer() {
    const s = says(), can = me?.state === 'ok', link = me && (s.to || s.log);
    input.disabled = !can;
    input.placeholder = me ? s.hint : '';
    send.disabled = !can || !input.value.trim();
    input.hidden = send.hidden = !!link;
    cta.hidden = !link;
    const key = `${s.to ?? ''} ${s.hint}`;
    if (link && said !== key) {
      said = key;
      cta.replaceChildren(s.to ? h('a', { class: 'chat-cta', href: s.to }, h('span', { text: s.hint }), icon(['M6 3.5 10.5 8 6 12.5']))
        : h('div', { class: 'chat-cta off' }, h('span', { text: s.hint }), h('a', { href: `${BASE}#/chat`, text: L('{server}’s chat log', { server: D.name }) })));
    }
    $('c-me').replaceChildren(...(me?.ign ? [head(me.ign, 24)] : []));
  }
  async function askMe() {
    me = await fetch('/api/site/home/me', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) ?? { state: 'offline' };
    renderComposer();
    home.onChat?.(home.chat());
  }
  // -> null when it went, else what to tell them
  async function say(text) {
    if (text.startsWith('/')) return L('Commands don’t work here. Messages go to the game’s chat.');
    try {
      const res = await fetch('/api/site/home/say', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 403 || res.status === 503) askMe();
        return r.error || L('Couldn’t send it. Try again.');
      }
      setTimeout(refresh, 900); // it comes back through the server's own log
      return null;
    } catch { return L('Couldn’t send it. Try again.'); }
  }
  input.addEventListener('input', () => { send.disabled = !input.value.trim(); $('c-err').hidden = true; });
  $('c-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || input.disabled) return;
    input.value = '';
    send.disabled = true;
    toEnd();
    const err = await say(text);
    $('c-err').textContent = err ?? '';
    $('c-err').hidden = !err;
    if (err && !input.value) { input.value = text; send.disabled = false; } // given back to try again
  });

  /* ---------------- more ---------------- */

  // busiest times: the average number online in each hour of each weekday (app.js, renderServerWeekGrid)
  function renderBusiest() {
    const sum = Array.from({ length: 7 }, () => Array(24).fill(0)), n = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const [t, avg] of hours) {
      const d = dowOf(t), hr = hourOf(t);
      sum[d][hr] += avg;
      n[d][hr]++;
    }
    weekGrid($('m-week'), sum.map((row, d) => row.map((v, hr) => (n[d][hr] ? v / n[d][hr] : 0))),
      (v, label) => [{ value: Ln(Number(v.toFixed(1)), '{n} player', '{n} players'), label: L('avg') }, { label: `${label} · ${L('last 90 days')}` }]);
  }

  // the week's top fighters, by kills (app.js, renderCombatLeaderboard)
  function renderFights() {
    const top = Math.max(1, ...D.fights.map((p) => p.kills));
    if (!D.fights.length) return $('m-fights').replaceChildren(h('div', { class: 'muted', text: L('No fights in the last 7 days') }));
    $('m-fights').replaceChildren(h('table', { class: 'cb-table' },
      h('thead', {}, h('tr', {}, h('th'), h('th', { text: L('Player') }), h('th', { class: 'num sorted', text: L('Kills') }), h('th', { class: 'num', text: L('Deaths') }), h('th', { class: 'num', text: 'K/D' }))),
      h('tbody', {}, D.fights.map((p, i) => h('tr', { class: 'link', onclick: (e) => { if (!e.target.closest('a')) location.href = pageOf(p.uuid); } },
        h('td', { class: 'rank', text: num(i + 1) }),
        h('td', {}, h('div', { class: 'pname' }, head(p.name, 22), colored(playerLink(p.name, p.uuid), p.name)), h('div', { class: 'bar', style: `width:${Math.max(1, (p.kills / top) * 100)}%;--i:${i}` })),
        h('td', { class: 'num sorted', text: num(p.kills) }),
        h('td', { class: 'num', text: num(p.deaths), title: L('{pvp} by players · {other} other', { pvp: num(p.pvp), other: num(p.deaths - p.pvp) }) }),
        h('td', { class: 'num', text: fmtKd(p) }))))));
  }

  // the death log, newest first, as much of it as fits beside the other two (app.js, deathRow)
  function deathRow(m) {
    know(m.name, m.uuid);
    const text = m.imported ? (m.killer ? [h('b', { text: m.name }), ` · ${L('Killed by a player')}: `, h('b', { text: m.killer })] : [h('b', { text: m.name })])
      : m.rich ? richText(m) : lineParts(m);
    return h('div', { class: `dl-row${m.killer ? ' pvp' : ''}` },
      h('span', { class: 'dl-icon', title: m.killer ? L('Killed by a player') : causeOf(m.mob, m.cause) }, icon(m.killer ? SWORD : SYS.death, 14)),
      h('div', { class: 'dl-text' }, ...text), h('span', { class: 'dl-time dl-time-plain', text: m.time_unknown ? '' : clock(T(m.ts / 1000)) }));
  }
  function renderDeaths() {
    const rows = [];
    let day = null;
    for (const m of D.deaths) {
      const t = T(m.ts / 1000), d = Math.floor(t / DAY);
      if (d !== day) rows.push(dayRow(t, 'dl-day'));
      day = d;
      rows.push(deathRow(m));
    }
    $('m-deaths').replaceChildren(...(rows.length ? rows : [h('div', { class: 'muted', text: L('Nobody has died yet') })]));
  }

  /* ---------------- first drawing, and what changes while the page is open ---------------- */

  // For the Liveview further down (public/js/home/homedemo.js): the same server, names, chat and tooltips as the page around it.
  const home = {
    get data() { return D; },
    head, playerLink, lineParts, icon, clock: (ts) => clock(T(ts)), itemTip, hideTip, SYS,
    chat: () => ({ state: me?.state ?? 'signed_out', ign: me?.ign ?? null, hint: me ? says().hint : '' }),
    L, Ln, length: durSecs,
    say, onNow: null, onChat: null,
  };
  let started = false;
  function start() {
    if (started || !D) return;
    started = true;
    setTeams(D.teams);
    putOnTeams(D.team_of);
    hours = unpack(D.hours, 3600).map(([ts, avg], i) => [T(ts), avg, i]);
    { const peaks = unpack(D.peaks, 3600); for (const x of hours) x[2] = peaks[x[2]][1]; }
    if (hours.length) START = hours[0][0];
    addMinutes(unpack(D.minutes, 60));
    if (D.minutes.v.length) have.push([T(D.minutes.from), Infinity]);
    addSessions(D.sessions.map(([i, a, b]) => [...D.names[i], a, b]));
    for (const p of D.now.players) know(p.name, p.uuid);
    for (const m of D.now.chat) put(m);
    // (a line's names are only links once everyone in it is known, so the known ones first)
    syncChips($('w-chips'));
    syncChips($('c-chips'));
    renderTiles();
    drawTimeline();
    renderProfile();
    if (D.player) { renderCombat(); renderModelNote(); wakeModel(); }
    toEnd();
    renderBusiest();
    renderFights();
    renderDeaths();
    askMe();
    near($('liveview'), () => { import('/js/home/homedemo.js').then((m) => m.mount(home)).catch((err) => {
      console.error('Liveview:', err);
      $('ld-fail').hidden = false;
    }); }, 2200);
  }
  drawTimeline();
  if (D) start();
  else {
    (async () => {
      for (let wait = 2000; !D; wait = Math.min(60000, wait * 2)) {
        D = await fetch('/api/site/home').then((r) => (r.ok ? r.json() : null)).catch(() => null);
        document.documentElement.classList.toggle('home-nodata', !D); // nothing real to show yet, so nothing says it's real
        if (!D) {
          $('w-chart').replaceChildren(h('div', { class: 'empty-chart', text: L('The example server’s stats can’t be reached right now.') }));
          await new Promise((r) => { setTimeout(r, wait); });
        }
      }
      window.MCS_HOME = D;
      start();
    })();
  }

  // the chart is drawn to its box's width
  let wide = $('w-chart').clientWidth;
  new ResizeObserver(() => {
    const w = $('w-chart').clientWidth;
    if (w && w !== wide) { wide = w; drawTimeline(); }
  }).observe($('w-chart'));

  // Who's on and what's said, asked for again every few seconds while there's something of it on screen, now and then
  // while it's further down the page, and not at all in a tab nobody's looking at.
  let askedAt = Date.now(), asking = false, failed = 0;
  const watched = new Set();
  {
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) watched.add(e.target); else watched.delete(e.target); });
    for (const el of [document.querySelector('.home-shot'), $('chat'), $('liveview')]) io.observe(el);
  }
  async function refresh() {
    if (asking || !D) return;
    asking = true;
    askedAt = Date.now();
    try {
      const n = await fetch('/api/site/home/now').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
      failed = 0;
      const was = D.now;
      D.now = n;
      const t = T(n.now), who = new Set(n.players.map((p) => p.name));
      minutes.set(t, n.online);
      for (const p of n.players) {
        know(p.name, p.uuid);
        const s = sessions.find((x) => x[0] === p.name && x[2] >= t - 3);
        if (s) s[2] = t + 1; else sessions.push([p.name, T(p.since), t + 1]);
      }
      putNew(n.chat);
      syncChips($('w-chips'), true);
      syncChips($('c-chips'), true);
      renderTiles();
      // deaths go on top of the death log as they happen
      const fresh = n.chat.filter((m) => m.kind === 'death' && !D.deaths.some((d) => d.id >= m.id && !d.imported));
      if (fresh.length) { D.deaths = [...fresh.reverse(), ...D.deaths].slice(0, 20); renderDeaths(); }
      if (D.player && was.players.some((p) => p.uuid === D.player.uuid) !== n.players.some((p) => p.uuid === D.player.uuid)) {
        // the session that just ended runs to when they were last seen on
        const before = was.players.find((p) => p.uuid === D.player.uuid);
        if (before && !who.has(D.player.name)) D.player.sessions.at(-1)[1] = Math.max(D.player.sessions.at(-1)[1], n.now - D.player.poll);
        if (!before) D.player.sessions.push([n.players.find((p) => p.uuid === D.player.uuid).since, n.now]);
        renderProfile();
      }
      home.onNow?.(n);
    } catch { failed++; } finally { asking = false; }
  }
  setInterval(() => {
    if (document.hidden) return;
    const every = Math.min(60000, (watched.size ? 5000 : 30000) * 2 ** Math.min(4, failed));
    if (Date.now() - askedAt >= every) refresh();
  }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - askedAt > 5000) { refresh(); if (me?.state !== 'ok' && D) askMe(); } });
  // and the minutes pass: the live chart and the numbers that count time move on
  let minute = now();
  setInterval(() => {
    if (document.hidden || minute === now() || !D) return;
    minute = now();
    renderTiles();
    if (D.player) renderProfile();
    if (isLive(win) && !$('w-chart').matches(':hover')) drawTimeline();
  }, 5000);

  /* ---------------- scrolling ----------------
     The top bar's link for the section in view is marked by a line that slides from one link to the next.
     Each example comes up to meet the reader as it arrives: --p on it runs from 0 to 1 over that stretch
     (public/style.css, .home-motion), and the first time it's reached it does something of its own: the
     chart rolls up to now, numbers count up.
     A section's heading stays beside its example; when the next one comes for its place it's flicked away
     rather than pushed out at the speed of the page, and it springs back when the page is scrolled up again.
     The bar's height is measured, so what sticks stops under it. */
  {
    const top = document.querySelector('.top'), rootEl = document.documentElement;
    const measure = () => rootEl.style.setProperty('--top-h', `${top.offsetHeight}px`);
    new ResizeObserver(measure).observe(top);
    measure();
    const nav = document.querySelector('.home-nav');
    const links = [...nav.querySelectorAll('a[href^="#"]')].map((a) => [a, $(a.getAttribute('href').slice(1))]).filter(([, el]) => el);
    const line = nav.appendChild(h('i', { class: 'home-nav-line', 'aria-hidden': 'true' }));
    const hero = document.querySelector('.home-shot .home-window');
    const arriving = [...document.querySelectorAll('.home-fvis, .home-ftext, .home-live-head, #lv-demo > .lv-world, .home-end')];
    const heads = [...document.querySelectorAll('.home-ftext')];
    const wide = matchMedia('(min-width: 1001px)'); // narrower than this the headings sit above their examples and don't stick
    const motion = !reduced();
    rootEl.classList.toggle('home-motion', motion);
    const set = (el, name, v) => { const s = v.toFixed(3); if (el.dataset[name] !== s) { el.dataset[name] = s; el.style.setProperty(`--${name}`, s); } };
    const ease = (t) => 1 - (1 - t) ** 3;

    // the line under the current link: it slides (and stretches) to the next one; with none current it draws in to nothing
    let marked = null;
    const place = (a, width = a.offsetWidth) => {
      line.style.setProperty('--x', `${a.offsetLeft + (a.offsetWidth - width) / 2}px`);
      line.style.setProperty('--w', `${width}px`);
    };
    function mark(a) {
      if (a === marked) return;
      for (const [l] of links) l.setAttribute('aria-current', String(l === a));
      if (a && !marked) { // from nothing: it grows out of the middle of its link
        line.style.transition = 'none';
        place(a, 0);
        void line.offsetWidth;
        line.style.transition = '';
      }
      if (a) place(a); else if (marked) place(marked, 0);
      line.classList.toggle('on', !!a);
      marked = a;
    }
    // the bar holds what fits in this language at this width (public/style.css, .bar-tight): it's measured, since
    // the buttons and links are much longer in some languages than others
    const barLeft = document.querySelector('.top-left'), barRight = document.querySelector('.top-right');
    const fit = () => {
      top.classList.remove('bar-tight', 'bar-tighter');
      if (wide.matches) for (const c of ['bar-tight', 'bar-tighter']) if (barLeft.scrollWidth > barLeft.clientWidth) top.classList.add(c);
      // on a phone the buttons at the right go onto a second row when they don't fit, which makes their box taller than one
      if (!wide.matches && barRight.offsetHeight > 48) top.classList.add('bar-tight');
      if (marked) place(marked);
    };
    const fits = new ResizeObserver(fit);
    fits.observe(top);
    // the account's name takes Sign in's place once it's known (not the whole of .top-right, which fit itself resizes)
    for (const el of document.querySelectorAll('.top-right > .top-acct')) fits.observe(el);
    document.fonts?.ready.then(fit);

    let queued = false, lastY = scrollY, lastT = performance.now(), speed = 0;
    const update = () => {
      queued = false;
      const vh = innerHeight, y = scrollY, t = performance.now();
      if (t > lastT) speed = (y - lastY) / (t - lastT); // px a millisecond, down is positive
      lastY = y;
      lastT = t;
      // the section whose top has passed the middle of the window; none before the first or by the end of the page
      let current = null;
      for (const [a, el] of links) if (el.getBoundingClientRect().top < vh * 0.5) current = a;
      if (document.querySelector('.home-end').getBoundingClientRect().top < vh * 0.5) current = null;
      mark(current);
      if (!motion) return;
      set(hero, 'p', ease(Math.min(1, y / 300)));
      for (const el of arriving) {
        const r = el.getBoundingClientRect();
        if (r.top > vh * 1.2) { set(el, 'p', 0); continue; }
        set(el, 'p', ease(Math.max(0, Math.min(1, (vh - r.top) / (vh * 0.3)))));
      }
      // The headings that stick. `room` is how much of the section is left under a stuck heading: at 0 the
      // page would start pushing it up under the bar, so just before that it goes (.gone), all at once.
      // And one that has just come to rest under the bar carries on a little, by how fast it was going.
      const stickAt = top.offsetHeight + 22;
      for (const el of heads) {
        if (!wide.matches) { el.classList.remove('gone'); continue; }
        const room = el.parentElement.getBoundingClientRect().bottom - stickAt - el.offsetHeight;
        const gone = room < 30;
        if (gone !== el.classList.contains('gone')) el.classList.toggle('gone', gone);
        const stuck = !gone && el.parentElement.getBoundingClientRect().top < stickAt - 8;
        if (stuck && el.dataset.stuck !== '1' && speed > 0.35) {
          const far = Math.min(9, speed * 4.5);
          el.animate([{ transform: 'translateY(0)', easing: 'ease-out' }, { transform: `translateY(${-far}px)`, offset: 0.24, easing: 'ease-in-out' },
            { transform: `translateY(${far * 0.28}px)`, offset: 0.62, easing: 'ease-in-out' }, { transform: 'translateY(0)' }], { duration: 480, composite: 'add' });
        }
        el.dataset.stuck = stuck ? '1' : '0';
      }
    };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
    addEventListener('scroll', queue, { passive: true });
    addEventListener('resize', queue);
    update();

    /* what each example does the first time it's reached */
    const arrive = (el, fn, threshold = 0.4) => {
      const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); fn(); } }, { threshold });
      io.observe(el);
    };
    // The numbers written in an element count up to what they are: "182h" from 0h, "1,204" from 0. If
    // it's written again meanwhile (the minute passed, someone died), that stands and the counting stops.
    // (numbers are read and written the way the page's language writes them: "1,204", "1.204", "1 204")
    const parts = Object.fromEntries(new Intl.NumberFormat(LOCALE).formatToParts(12345.6).map((x) => [x.type, x.value]));
    const esc = (c) => (c || '').replace(/[\\^$.*+?()[\]{}|-]/g, '\\$&');
    const GROUP = parts.group || ',', DECIMAL = parts.decimal || '.';
    const NUMBER = new RegExp(`\\d(?:[\\d${esc(GROUP)}]*\\d)?(?:${esc(DECIMAL)}\\d+)?`, 'g');
    const roll = (el, ms = 900, wait = 0) => {
      const final = el.textContent;
      if (!/\d/.test(final) || el.childElementCount) return;
      const at = (k) => final.replace(NUMBER, (n) => {
        const [whole, frac = ''] = n.split(DECIMAL);
        const v = parseFloat(`${whole.split(GROUP).join('')}.${frac || 0}`) * k;
        return n.includes(GROUP) ? num(Math.round(v)) : v.toLocaleString(LOCALE, { useGrouping: false, minimumFractionDigits: frac.length, maximumFractionDigits: frac.length });
      });
      let shown = (el.textContent = at(0));
      const t0 = performance.now() + wait;
      const frame = (t) => {
        if (el.textContent !== shown) return;
        const e = Math.max(0, Math.min(1, (t - t0) / ms));
        el.textContent = shown = e >= 1 ? final : at(ease(e));
        if (e < 1) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    };
    const rollAll = (root, selector, gap = 70) => [...root.querySelectorAll(selector)].forEach((el, i) => roll(el, 900, i * gap));
    if (motion) {
      // the Activity page: its numbers count up and whoever's online pops in, then the chart rolls up to now
      const shot = document.querySelector('.home-shot');
      arrive(shot.querySelector('.tiles'), () => {
        rollAll(shot, '.tile-value');
        [...$('w-chips').children].forEach((c, i) => { c.style.animationDelay = `${120 + i * 70}ms`; c.classList.add('chip-enter'); });
      }, 0.6);
      arrive($('w-chart'), () => {
        chartWaits = false;
        drawTimeline(ROLL, { duration: 1400, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      }, 0.55);
      // a player's page: their numbers count up
      arrive($('profile'), () => {
        rollAll($('p-page'), '.tile-value, .pcb-value');
      }, 0.3);
      // the small cards drop in; the week fills in day by day, the table's bars grow
      const more = $('more');
      arrive(more, () => {
        more.classList.add('in');
        rollAll($('m-fights'), 'td.num', 40);
      }, 0.25);
    } else {
      $('more').classList.add('in');
    }
  }

  /* ---------------- a partner's cracked/premium tag ----------------
     Its card opens on hover or keyboard focus (public/style.css); a tap opens and closes it, since a phone has no
     hover, and leaving it or Escape closes it. */
  for (const tag of document.querySelectorAll('.home-partner-auth')) {
    const btn = tag.querySelector('.auth-tag-btn');
    btn.addEventListener('click', () => tag.classList.toggle('open'));
    btn.addEventListener('blur', () => tag.classList.remove('open'));
    btn.addEventListener('keydown', (e) => { if (e.key === 'Escape') { tag.classList.remove('open'); btn.blur(); } });
  }

  /* ---------------- copy on click ----------------
     The partner banner's addresses and the ways to reach us (the open spot under it) copy themselves when clicked,
     and a small "Copied" rises over the chip. The email chip is a mailto: link too, which does nothing in a browser
     with no mail app to hand it to, so the address is copied as well: it's on the clipboard either way. */
  {
    const copyText = (text) => {
      // the clipboard is asked straight away, while the click still counts as the person's own
      const asked = navigator.clipboard?.writeText(text);
      return (asked || Promise.reject(new Error('no clipboard'))).then(() => true, () => {
        // no clipboard access (an old browser, an insecure page): copy it from a field nobody sees
        const t = h('textarea', { readonly: true, 'aria-hidden': 'true', class: 'copy-scratch' });
        t.value = text;
        document.body.append(t);
        t.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch {}
        t.remove();
        return ok;
      });
    };
    const CHECK = 'M0 3h2v2H0zM2 5h2v2H2zM4 3h2v2H4zM6 1h2v2H6zM8 0h1v1H8z';
    // listened for on the whole page, so what the server status lookup adds later copies too
    const timers = new WeakMap();
    document.addEventListener('click', async (e) => {
      const chip = e.target.closest?.('[data-copy]');
      if (!chip) return;
      const ok = await copyText(chip.dataset.copy);
      chip.querySelector('.copied')?.remove();
      clearTimeout(timers.get(chip));
      const tip = h('span', { class: `copied${ok ? '' : ' copied-not'}`, role: 'status' },
        ok ? sv('svg', { width: 9, height: 7, viewBox: '0 0 9 7', 'shape-rendering': 'crispEdges', 'aria-hidden': 'true' }, sv('path', { d: CHECK, fill: 'currentColor' })) : null,
        ok ? L('Copied') : L('Select it to copy'));
      chip.append(tip);
      timers.set(chip, setTimeout(() => { tip.classList.add('out'); setTimeout(() => tip.remove(), 200); }, 1300));
    });
  }

  /* ---------------- server status ----------------
     Any Minecraft server, looked up live (GET /api/site/status, src/site/status.js, which asks api.mcstatus.io), shown
     with the dashboard's own parts: the Activity page's header (the server's icon, its name and description, here its
     address and message of the day in the game's colors, on the icon blown up behind it, as Admin → Layout & UI's
     "art" backdrop), its tiles, who's on as head chips, and the details. When the server has a public page on mcstats,
     what that page has recorded comes too (its /api/status and last week's /api/leaderboard, which anyone may read).
     /?server=<address>[&edition=bedrock]#status opens the page with that server looked up, and each lookup puts its own
     address there, so it can be shared. */
  {
    const form = $('st-form'), input = $('st-address'), out = $('st-out'), go = $('st-go');
    input.placeholder = 'play.example.net'; // an address, the same in every language
    let edition = 'java';
    const setEdition = (e) => {
      edition = e === 'bedrock' ? 'bedrock' : 'java';
      for (const b of form.querySelectorAll('[data-edition]')) b.setAttribute('aria-pressed', String(b.dataset.edition === edition));
    };
    for (const b of form.querySelectorAll('[data-edition]')) b.addEventListener('click', () => setEdition(b.dataset.edition));

    // The game's sixteen colors (ChatFormatting), by their § code.
    const COLORS = {
      0: '#000000', 1: '#0000aa', 2: '#00aa00', 3: '#00aaaa', 4: '#aa0000', 5: '#aa00aa', 6: '#ffaa00', 7: '#aaaaaa',
      8: '#555555', 9: '#5555ff', a: '#55ff55', b: '#55ffff', c: '#ff5555', d: '#ff55ff', e: '#ffff55', f: '#ffffff',
    };
    // A message of the day with § codes, as text in its colors. As in the game a color ends the styles before it and
    // §r goes back to the plain text; §x then six §-digits is a hex color (as BungeeCord and Paper write them).
    function motdText(raw) {
      const box = h('p', { class: 'about-desc st-motd', 'data-l10n-skip': true });
      const text = String(raw ?? '').replace(/\r/g, '');
      let st = {}, buf = '';
      const flush = () => {
        if (!buf) return;
        const css = [st.c && `color: ${st.c}`, st.b && 'font-weight: 700', st.i && 'font-style: italic',
          (st.u || st.s) && `text-decoration: ${st.u ? 'underline' : ''} ${st.s ? 'line-through' : ''}`].filter(Boolean).join('; ');
        box.append(css ? h('span', { style: css, text: buf }) : buf);
        buf = '';
      };
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch !== '§' || i + 1 >= text.length) { buf += ch; continue; }
        flush();
        const code = text[i + 1].toLowerCase();
        const hex = code === 'x' && /^(?:§[0-9a-f]){6}/i.exec(text.slice(i + 2));
        if (hex) { st = { c: `#${hex[0].replace(/§/g, '').toLowerCase()}` }; i += 13; continue; }
        i++;
        if (COLORS[code]) st = { c: COLORS[code] };
        else if (code === 'r') st = {};
        else if (code === 'l') st = { ...st, b: true };
        else if (code === 'o') st = { ...st, i: true };
        else if (code === 'n') st = { ...st, u: true };
        else if (code === 'm') st = { ...st, s: true };
      }
      flush();
      // servers pad their lines with spaces to center them in the game's list: here the lines start at the left
      for (const n of box.childNodes) if (n === box.firstChild || /\n$/.test(n.previousSibling?.textContent ?? '')) n.textContent = n.textContent.replace(/^ +/, '');
      return box;
    }

    // A player's face, cut from their skin as the dashboard does (head and hat layer).
    const faces = new Map();
    const faceOfName = (name, uuid) => {
      if (!faces.has(name)) faces.set(name, new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = c.height = 8;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8);
          ctx.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8);
          resolve(c.toDataURL());
        };
        img.onerror = () => resolve(null);
        img.src = `/api/site/skin/${encodeURIComponent(name)}${uuid ? `?uuid=${encodeURIComponent(uuid)}` : ''}`;
      }));
      return faces.get(name);
    };
    const NAME = /^[A-Za-z0-9_]{1,16}$/;
    const face = (name, uuid, size) => {
      const img = h('img', { alt: '', width: size, height: size, class: 'st-face' });
      if (NAME.test(name)) faceOfName(name, uuid).then((url) => { if (url) img.src = url; });
      return img;
    };
    // a player as a chip, as on the Activity page: their face and name (a link to their page, when there is one)
    const playerChip = (p, href, extra) => h(href ? 'a' : 'span', { class: 'chip', href, 'data-l10n-skip': true },
      face(p.name, p.uuid, 24), h('span', { class: 'chip-name', text: p.name }), extra ? h('span', { class: 'since', text: extra }) : null);

    // a long list (players, mods, plugins): the first few, and the rest a click away
    function shortList(box, items, first, make) {
      box.append(...items.slice(0, first).map(make));
      if (items.length <= first) return box;
      const more = h('button', { type: 'button', class: 'st-more', text: L('+{n} more', { n: num(items.length - first) }),
        onclick: () => { more.replaceWith(...items.slice(first).map(make)); } });
      box.append(more);
      return box;
    }
    const card = (title, sub, ...body) => h('section', { class: 'card st-card' },
      h('div', { class: 'card-head' }, h('div', { class: 'card-title' }, h('h2', { text: title }), sub != null ? h('span', { class: 'card-sub', text: sub }) : null)), ...body);
    const tile = (label, value, sub, opts = {}) => h('div', { class: 'tile' }, h('div', { class: 'tile-label', text: label }),
      h('div', { class: `tile-value${opts.small ? ' tile-value-sm st-clip' : ''}`, 'data-l10n-skip': opts.raw || null, title: opts.small ? value : null, text: value }),
      h('div', { class: 'tile-sub', 'data-l10n-skip': opts.rawSub || null, text: sub || '' }));
    const tiles = (...list) => {
      const t = h('div', { class: 'tiles st-tiles' }, ...list.filter(Boolean));
      t.style.setProperty('--n', t.children.length);
      return t;
    };

    // The header: the Activity page's, with the server's icon behind it. Without one from the ping, it's the one on its
    // mcstats page (slug), else the game's own picture for a server that has none, over the night sky.
    const NO_ICON = '/api/mc/textures/misc/unknown_server.png';
    function header(address, d, slug) {
      const state = !d ? 'paused' : d.online ? 'up' : 'down';
      const said = !d ? L('Pinging…') : d.online ? L('Online') : L('Offline');
      const hero = h('section', { class: 'card about-card st-hero', 'data-bg': d?.icon ? 'art' : 'night' },
        h('span', { class: 'about-art', 'aria-hidden': 'true' }),
        h('img', { class: 'about-icon', src: d?.icon ?? NO_ICON, alt: '', width: 128, height: 128 }),
        h('div', { class: 'about-text' },
          h('div', { class: 'st-hero-top' },
            h('span', { class: 'live', 'data-state': state }, h('span', { class: 'dot' }), h('span', { text: said })),
            d?.checked_at ? h('span', { class: 'st-checked', text: L('Checked at {time}', { time: new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' }).format(d.checked_at) }) }) : null),
          h('h3', { class: 'about-name', 'data-l10n-skip': true, text: address }),
          !d ? null : d.online ? motdText(d.motd.raw || d.motd.clean) : h('p', { class: 'about-desc', text: L('Can’t connect to server') })));
      if (d?.icon) hero.style.setProperty('--art', `url("${d.icon}")`);
      else if (slug) {
        const own = new Image();
        own.onload = () => {
          hero.querySelector('.about-icon').src = own.src;
          hero.dataset.bg = 'art';
          hero.style.setProperty('--art', `url("${own.src}")`);
        };
        own.src = `/${slug}/api/icon`;
      }
      return hero;
    }

    // whether it has a public page here: one line under the header
    function onMcstats(found) {
      const logo = h('span', { class: 'logo st-logo', 'aria-hidden': 'true' });
      const said = (template, node) => { const [a, b = ''] = template.split('{name}'); return [a, node, b]; };
      if (found.exact.length) {
        const s = found.exact[0];
        return h('div', { class: 'card st-mcstats st-mcstats-yes' }, logo,
          h('p', {}, ...said(L('{name} has a public page on mcstats.'), h('strong', { 'data-l10n-skip': true, text: s.name }))),
          h('a', { class: 'btn btn-primary', href: `/${s.slug}#/` }, L('View their stats')));
      }
      if (found.maybe.length) {
        const links = found.maybe.map((s) => h('a', { href: `/${s.slug}#/`, 'data-l10n-skip': true, text: s.name }));
        return h('div', { class: 'card st-mcstats' }, logo,
          h('p', {}, L('No mcstats page lists this address, but it might be one of these:'), ' ', ...links.flatMap((a, k) => (k ? [', ', a] : [a]))));
      }
      return h('div', { class: 'card st-mcstats' }, logo,
        h('p', {}, L('It isn’t on mcstats yet. If it’s your server, link it to keep track of its players, chat and fights.')),
        h('a', { class: 'btn', href: '/new' }, L('Link a new server')));
    }

    // What the ping says: the tiles, who's on, the details, mods and plugins.
    function pinged(d, address, slug) {
      const java = d.edition === 'java';
      const row = (label, ...value) => [h('dt', { text: label }), h('dd', {}, ...value)];
      const copyChip = (text) => h('button', { type: 'button', class: 'home-partner-chip st-copy', 'data-copy': text, title: L('Copy') }, h('code', { 'data-l10n-skip': true, text }));
      const raw = (text) => h('span', { 'data-l10n-skip': true, text });
      const defaultPort = java ? 25565 : 19132;
      const facts = h('dl', { class: 'st-facts' },
        ...row(L('Address'), copyChip(address)),
        ...(d.ip ? row(L('IP address'), copyChip(d.port && d.port !== defaultPort ? `${d.ip}:${d.port}` : d.ip)) : []),
        ...(d.port ? row(L('Port'), raw(String(d.port))) : []),
        ...(d.srv?.host ? row(L('SRV record'), raw(`${d.srv.host}:${d.srv.port}`)) : []),
        ...(d.version?.protocol != null ? row(L('Version'), raw(`${d.version.name || '–'} (${L('Protocol {n}', { n: d.version.protocol })})`)) : []),
        ...(java && d.software ? row(L('Software'), raw(d.software)) : []),
        ...(!java && d.gamemode ? row(L('Game mode'), raw(d.gamemode)) : []),
        ...(!java && d.edition_name ? row(L('Edition'), raw(d.edition_name)) : []),
        ...(d.server_id ? row(L('Server ID'), raw(d.server_id)) : []),
        ...(d.eula_blocked ? row(L('Blocked'), h('span', { class: 'st-blocked', text: L('Mojang has blocked this server for breaking the Minecraft EULA. Players can’t join it.') })) : []));
      const out = [];
      if (d.online) {
        out.push(tiles(
          tile(L('Online now'), num(d.players.online), L('of {n} slots', { n: num(d.players.max) })),
          tile(L('Version'), d.version?.name || '–', d.version?.protocol != null ? L('Protocol {n}', { n: d.version.protocol }) : '', { small: true, raw: true }),
          tile(L('Edition'), java ? 'Java' : 'Bedrock', java ? d.software : d.gamemode, { small: true, raw: true, rawSub: true }),
          java && (d.mods?.length || d.plugins?.length) ? tile(L('Mods and plugins'), num((d.mods?.length || 0) + (d.plugins?.length || 0)), '') : null,
          !java && d.gamemode ? tile(L('Game mode'), d.gamemode, '', { small: true, raw: true }) : null));
      }
      const cards = [];
      if (d.online) {
        // Many servers fill the list with lines of text (a nil uuid, words with spaces) for its hover box in the game:
        // only real players are shown
        const list = (d.players.list || []).filter((p) => NAME.test(p.name.replace(/^\./, '')) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(p.uuid || ''));
        cards.push(card(L('Players online'), `${num(d.players.online)} / ${num(d.players.max)}`, list.length
          ? shortList(h('div', { class: 'chips st-chips' }), list, 30, (p) => playerChip(p, slug ? `/${slug}#/player/${p.uuid}` : null))
          : h('p', { class: 'st-none', text: d.players.online ? L('The server doesn’t say who’s on.') : L('Nobody’s on right now.') })));
      }
      cards.push(card(L('Details'), null, facts));
      for (const [title, items] of [[L('Mods'), d.mods], [L('Plugins'), d.plugins]]) {
        if (!items?.length) continue;
        cards.push(card(title, num(items.length), shortList(h('ul', { class: 'st-list' }), items, 24,
          (x) => h('li', { 'data-l10n-skip': true }, x.name, x.version ? h('span', { class: 'st-ver', text: ` ${x.version}` }) : null))));
      }
      out.push(h('div', { class: 'st-cards' }, ...cards));
      return out;
    }

    // What its mcstats page has recorded, for a public server with this address: filled in once it's in.
    function recorded(s) {
      const box = h('div', { class: 'st-recorded' });
      const get = (path) => fetch(`/${s.slug}${path}`, { credentials: 'omit' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const week = Math.floor(Date.now() / 1000) - 7 * 86400;
      Promise.all([get('/api/status'), get(`/api/leaderboard?from=${week}`)]).then(([st, board]) => {
        if (!st) return;
        const auth = st.accounts === 'cracked' ? L('Cracked') : st.accounts === 'premium' ? L('Premium') : null;
        box.append(h('div', { class: 'st-sub-row' },
          h('h3', { class: 'st-sub' }, ...(!st.data_start ? [L('Recorded by mcstats')]
            : L('Recorded by mcstats since {date}', { date: '\u0000' }).split('\u0000').flatMap((part, k) => (k
              ? [h('span', { text: new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' }).format(st.data_start * 1000) }), part] : [part])))),
          h('a', { class: 'btn st-page', href: `/${s.slug}#/` }, L('View their page'), icon(['M6 3.5 10.5 8 6 12.5'], 14))),
          tiles(
            tile(L('Players seen'), num(st.players_total ?? 0), L('all time')),
            tile(L('Total played'), num(Math.round((st.played_minutes ?? 0) / 60)), L('player-hours')),
            tile(L('Most at once'), num(st.peak_ever ?? 0), L('players')),
            auth ? tile(L('Accounts'), auth, st.accounts === 'cracked' ? L('Anyone can join') : L('Paid accounts only'), { small: true }) : null));
        const top = (board?.players || []).slice(0, 10);
        if (top.length) {
          const hrs = (secs) => (secs >= 36000 ? num(Math.round(secs / 3600)) : num(Number((secs / 3600).toFixed(1))));
          box.append(card(L('Most played, last 7 days'), null, h('ol', { class: 'st-top' }, ...top.map((p, k) => h('li', {},
            h('span', { class: 'st-rank', text: num(k + 1) }), playerChip(p, `/${s.slug}#/player/${p.uuid}`),
            h('span', { class: 'st-hours', text: L('{n} h', { n: hrs(p.secs) }) }))))));
        }
      });
      return box;
    }

    let asking = 0;
    async function lookUp(raw) {
      const address = raw.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
      if (!address) {
        out.replaceChildren(h('p', { class: 'st-error', role: 'alert', text: L('Type a server’s address, like play.example.net.') }));
        input.focus();
        return;
      }
      const me = ++asking;
      history.replaceState(null, '', `/?server=${encodeURIComponent(address)}${edition === 'bedrock' ? '&edition=bedrock' : ''}#status`);
      go.disabled = true;
      out.replaceChildren(header(address, null));
      out.setAttribute('aria-busy', 'true');
      let res, body;
      try {
        res = await fetch(`/api/site/status?address=${encodeURIComponent(address)}&edition=${edition}`, { credentials: 'same-origin' });
        body = await res.json().catch(() => ({}));
      } catch {
        res = null;
      }
      if (me !== asking) return;
      go.disabled = false;
      out.removeAttribute('aria-busy');
      if (!res?.ok) {
        const why = !res ? L('Couldn’t reach mcstats. Check your connection and try again.')
          : res.status === 400 ? L('That isn’t a server address. It’s a host name or IP, like play.example.net, with :port if it needs one.')
          : res.status === 429 ? L('That’s a lot of checks. Wait a minute and try again.')
          : L('The status service didn’t answer. Try again in a minute.');
        out.replaceChildren(h('p', { class: 'st-error', role: 'alert', text: why }));
        return;
      }
      const d = body.status, mine = body.mcstats.exact[0];
      out.replaceChildren(header(body.address, d, mine?.slug), onMcstats(body.mcstats), ...pinged(d, body.address, mine?.slug), mine ? recorded(mine) : '');
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); lookUp(input.value); });
    for (const b of document.querySelectorAll('.st-try-btn')) {
      b.addEventListener('click', () => { input.value = b.dataset.address; setEdition(b.dataset.edition); lookUp(input.value); });
    }
    // opened with a server in its address
    const asked = new URLSearchParams(location.search);
    if (asked.get('server')) {
      input.value = asked.get('server');
      setEdition(asked.get('edition'));
      lookUp(input.value);
      // the page keeps itself at the top as it opens (above): this goes to the lookup once that's done
      addEventListener('load', () => requestAnimationFrame(() => {
        const bar = document.querySelector('.top')?.offsetHeight ?? 0;
        scrollTo({ top: $('st-title').getBoundingClientRect().top + scrollY - bar - 16, behavior: 'instant' });
      }), { once: true });
    }
  }
})();
