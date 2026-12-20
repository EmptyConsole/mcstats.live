// The landing page (/): an example server, Birchwood SMP, shown with the dashboard's own parts.
// Nothing here talks to the server. The players, their sessions, gear, fights and chat are made up
// below, and every number on the page is worked out from them, so the pieces agree with each other:
// who the chart's tooltip lists, a player's page, the fights table. The pieces are:
//   the hero window   the Activity page: tiles, who's online (a player joins or leaves now and then),
//                     and the Players online chart with its range control
//   #players          a player's page; pick another player, or click a name anywhere on the page
//                     for their card and its View profile button
//   #chat             the chat log, and a message box that "sends" and gets a reply
//   #more             busiest times, the fights table, and the join form
// Each piece is built as public/js/dashboard/app.js builds the real one, with the dashboard's own classes
// (public/style.css); the function it follows is named beside it.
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

  /* ---------------- the example's clock ----------------
     Times are minutes from this morning's midnight (earlier days are negative). It's evening on the
     example server when the page opens, whatever the time really is, and its clock runs from there. */

  const DAY = 1440;
  const OPENED = Date.now();
  const now = () => 20 * 60 + 34 + Math.floor((Date.now() - OPENED) / 60000);
  const today = () => Math.floor(now() / DAY);
  const SEASON_DAYS = 91;
  const START = -SEASON_DAYS * DAY; // the server's first day
  const MIDNIGHT = new Date();
  MIDNIGHT.setHours(0, 0, 0, 0);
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

  // skin: one of the game's nine default skins, [arm model, name], drawn from the game's own texture.
  // plays: how likely they're on on a weekday and at the weekend, the hour they usually start, and for
  // how many minutes. today: this day's sessions as [start, end]; no end means they're on now.
  const PLAYERS = [
    { name: 'oakleaf', skin: ['wide', 'steve'], plays: [0.6, 0.85, 18, 95], today: [[1030, 1078]] },
    { name: 'Pebble_', skin: ['slim', 'alex'], plays: [0.9, 0.95, 17, 165], today: [[1008]] },
    { name: 'kestrel', skin: ['wide', 'kai'], plays: [0.75, 0.9, 18, 130], today: [[1022]] },
    { name: 'minty', skin: ['slim', 'noor'], plays: [0.55, 0.8, 18, 85], today: [[1015]] },
    { name: 'Saltwater', skin: ['wide', 'sunny'], plays: [0.65, 0.85, 20, 100], today: [[1212]] },
    { name: 'nightowl_', skin: ['wide', 'zuri'], plays: [0.7, 0.85, 21, 150], today: [[8, 97]] },
    { name: 'Brickhouse', skin: ['wide', 'efe'], plays: [0.35, 0.75, 15, 75], today: [[790, 868]] },
    { name: 'dandelion', skin: ['slim', 'makena'], plays: [0.45, 0.7, 17, 70], today: [[1040, 1114]] },
    { name: 'Quartzy', skin: ['slim', 'ari'], plays: [0.5, 0.8, 16, 95], today: [[925, 1052]] },
  ];
  const byName = new Map(PLAYERS.map((p) => [p.name, p]));
  const skinPath = (p) => `entity/player/${p.skin[0]}/${p.skin[1]}`;

  // Their face as the dashboard shows faces: the skin's 8×8 front of the head, with the hat layer on top.
  const faceOf = (p) => (p.face ??= new Promise((resolve) => {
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
    img.src = `/api/mc/textures/${skinPath(p)}.png`;
  }));
  const head = (p, size, cls) => {
    const img = h('img', { alt: '', width: size, height: size, class: cls });
    faceOf(p).then((url) => { if (url) img.src = url; });
    return img;
  };

  // Every session since the server's first day, oldest first: [start, end], end null while they're on.
  // Past days are rolled from their habits; today's are written out above, to match the chat log.
  function sessionsOf(p) {
    if (p.sessions) return p.sessions;
    const r = rng(`${p.name}:plays`), out = [];
    const [weekday, weekend, hour, mins] = p.plays;
    for (let d = -(SEASON_DAYS - 1 - Math.floor(r() * 6)); d < 0; d++) {
      const dow = dowOf(d * DAY), free = dow === 0 || dow === 6;
      if (r() > (free || dow === 5 ? weekend : weekday)) continue;
      const start = d * DAY + hour * 60 + Math.round((r() - 0.5) * 140);
      // at the weekend, sometimes an afternoon sitting as well
      if (free && r() < 0.4) {
        const a = start - 220 - Math.round(r() * 110);
        out.push([a, a + 25 + Math.round(r() * 70)]);
      }
      const end = Math.min(start + Math.round(mins * (0.35 + r() * 1.3)), -10); // never into today's
      if (end > start) out.push([start, end]);
    }
    out.push(...p.today.map(([a, b]) => [a, b ?? null]));
    return (p.sessions = out);
  }
  let live = null; // the Liveview example, once it's loaded: live.event(a line of the chat log)
  const online = new Set(PLAYERS.filter((p) => sessionsOf(p).at(-1)[1] === null).map((p) => p.name));
  const playedBetween = (p, from, to) => sessionsOf(p).reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b ?? now(), to) - Math.max(a, from)), 0);
  // how many were on in each minute from..to (to itself isn't counted)
  function counts(from, to) {
    const d = new Int16Array(to - from + 1);
    for (const p of PLAYERS) {
      for (const [a, b] of sessionsOf(p)) {
        const s = Math.max(a, from), e = Math.min(b ?? Infinity, to);
        if (e > s) { d[s - from]++; d[e - from]--; }
      }
    }
    let n = 0;
    return Array.from({ length: to - from }, (_, i) => (n += d[i]));
  }
  // names on at minute t (or at any point in the `len` minutes from t)
  const whoAt = (t, len = 1) => PLAYERS.filter((p) => sessionsOf(p).some(([a, b]) => a < t + len && (b ?? Infinity) > t)).map((p) => p.name);

  /* ---------------- tooltips (app.js: showTip, playerList, itemTip) ---------------- */

  const tip = h('div', { class: 'tooltip', role: 'tooltip', hidden: true });
  document.body.append(tip);
  // Clicking what a tooltip is for freezes it where it is, so it can be read; it stays until a click
  // anywhere else (or Escape).
  let tipPinned = false, tipSkipPin = false;
  const tipHeads = new Map(); // reused across redraws so heads don't blink while the pointer moves
  function playerList(names) {
    const list = h('div', { class: 'tip-players' });
    for (const name of names.slice(0, 10)) {
      if (!tipHeads.has(name)) tipHeads.set(name, head(byName.get(name), 14));
      list.append(h('div', { class: 'tip-player' }, tipHeads.get(name), h('span', { text: name })));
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
  function mc(color, text) {
    const n = parseInt(color.slice(1), 16), rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    let dark = rgb;
    for (let k = 0; k <= 1 && contrast(lum(dark), 0.01) < 4; k += 0.05) dark = rgb.map((c) => c + (255 - c) * k);
    const shadow = contrast(lum(rgb), 0.96) < 2 ? `1px 1px 0 ${toHex(rgb.map((c) => c / 4))}` : 'none';
    return h('span', { class: 'mc', style: `--cl:${color};--cs:${shadow};--cd:${toHex(dark)}`, text });
  }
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

  /* ---------------- what they wear and carry ----------------
     The server is three months in, so nobody is in leather any more, and each player's gear fits how far
     along they are (stage). 1: iron with a first diamond piece or two, lightly enchanted. 2: enchanted
     diamond with a trim, and a weapon of their own. 3: the end game: netherite or an elytra, everything
     enchanted, a named weapon, a totem. Their advancements, deaths and chat further down go by the same stage.
     armor: head, chest, legs, feet as a material (or elytra), * when enchanted, #rrggbb for dyed leather.
     carry: the weapons and tools on them as [item, its custom name or null, ...enchantments]. */

  const GEAR = {
    Pebble_: { stage: 3, armor: ['netherite*', 'netherite*', 'netherite*', 'netherite*'], trim: ['spire', 'amethyst'], off: 'totem_of_undying', carry: [
      ['netherite_sword', 'Excalibur', 'Sharpness V', 'Sweeping Edge III', 'Looting III', 'Unbreaking III', 'Mending'],
      ['netherite_axe', null, 'Sharpness V', 'Efficiency V', 'Unbreaking III', 'Mending'],
      ['netherite_pickaxe', null, 'Efficiency V', 'Fortune III', 'Unbreaking III', 'Mending']] },
    nightowl_: { stage: 3, armor: ['netherite*', 'netherite*', 'netherite*', 'netherite*'], trim: ['ward', 'gold'], off: 'totem_of_undying', carry: [
      ['netherite_spear', 'Stargazer', 'Sharpness V', 'Lunge III', 'Unbreaking III', 'Mending'],
      ['netherite_axe', null, 'Efficiency V', 'Unbreaking III', 'Mending'],
      ['netherite_pickaxe', null, 'Efficiency V', 'Silk Touch', 'Unbreaking III', 'Mending']] },
    // the flier: an elytra where a chestplate would be, rockets in the other hand, and a mace to land with
    kestrel: { stage: 3, armor: ['diamond*', 'elytra*', 'diamond*', 'diamond*'], trim: ['flow', 'copper'], off: 'firework_rocket', carry: [
      ['mace', 'Bonk', 'Density V', 'Wind Burst III', 'Unbreaking III', 'Mending'],
      ['diamond_sword', null, 'Sharpness V', 'Looting III', 'Unbreaking III', 'Mending'],
      ['diamond_pickaxe', null, 'Efficiency V', 'Unbreaking III', 'Mending']] },
    Saltwater: { stage: 2, armor: ['diamond*', 'diamond*', 'diamond*', 'diamond*'], trim: ['tide', 'lapis'], off: 'water_bucket', carry: [
      ['trident', 'Tidecaller', 'Riptide III', 'Impaling V', 'Unbreaking III', 'Mending'],
      ['diamond_sword', null, 'Sharpness IV', 'Unbreaking III'],
      ['diamond_pickaxe', null, 'Efficiency IV', 'Fortune III', 'Unbreaking III']] },
    Quartzy: { stage: 2, armor: ['diamond*', 'netherite*', 'diamond*', 'diamond*'], trim: ['coast', 'quartz'], off: 'shield', carry: [
      ['diamond_sword', null, 'Sharpness IV', 'Knockback II', 'Unbreaking III'],
      ['diamond_axe', null, 'Efficiency IV', 'Unbreaking III'],
      ['diamond_pickaxe', null, 'Efficiency IV', 'Fortune III', 'Unbreaking III']] },
    oakleaf: { stage: 2, armor: ['diamond*', 'diamond*', 'iron*', 'diamond'], trim: ['wild', 'emerald'], off: 'lava_bucket', carry: [
      ['diamond_sword', null, 'Sharpness III', 'Unbreaking II'],
      ['diamond_pickaxe', null, 'Efficiency IV', 'Unbreaking II'],
      ['iron_axe', null, 'Efficiency II']] },
    minty: { stage: 1, armor: ['iron*', 'diamond*', 'iron*', 'diamond*'], off: 'shield', carry: [
      ['diamond_sword', null, 'Smite IV', 'Unbreaking II'],
      ['iron_axe', null, 'Efficiency III'],
      ['iron_pickaxe', null, 'Efficiency III', 'Unbreaking II']] },
    dandelion: { stage: 1, armor: ['leather#f8c627', 'iron*', 'iron*', 'iron*'], off: 'shears', carry: [
      ['iron_sword', null, 'Sharpness II'],
      ['iron_pickaxe', null, 'Efficiency III', 'Fortune II'],
      ['iron_axe', null]] },
    Brickhouse: { stage: 1, armor: ['iron', 'iron*', 'iron', 'iron'], off: 'bread', carry: [
      ['iron_sword', null, 'Sharpness I'],
      ['iron_pickaxe', null, 'Efficiency II'],
      ['stone_axe', null]] },
  };
  const stageOf = (name) => GEAR[name].stage;
  const flies = (name) => GEAR[name].armor[1]?.startsWith('elytra');
  const SLOTS = ['head', 'chest', 'legs', 'feet'], PIECES = ['helmet', 'chestplate', 'leggings', 'boots'];
  // The best weapon they carry comes first: mace, then trident, sword, spear, axe, pickaxe; better material
  // first (app.js, weaponRank). It's the one in the model's hand until another is picked.
  const KINDS = ['mace', 'trident', 'sword', 'spear', 'axe', 'pickaxe'], MATERIALS = ['netherite', 'diamond', 'iron', 'copper', 'stone'];
  const kindOf = (it) => it.id.split('_').pop();
  const weaponRank = (it) => KINDS.indexOf(kindOf(it)) * 100 + MATERIALS.indexOf(it.id.split('_')[0]) * 2 + (it.glint ? 0 : 1);
  // Items as the server mod reports them, which is what public/js/shared/player3d.js draws.
  function gearOf(p) {
    if (p.gear) return p.gear;
    const g = GEAR[p.name], armor = {};
    g.armor.forEach((a, i) => {
      if (!a) return;
      const [, mat, shine, dye] = /^([a-z]+)(\*)?(#\w+)?$/.exec(a);
      // an elytra is worn where a chestplate would be: an item of its own, and it takes no trim
      if (mat === 'elytra') { armor[SLOTS[i]] = { id: 'elytra', asset: 'elytra', glint: !!shine, enchants: shine ? ['Unbreaking III', 'Mending'] : [] }; return; }
      armor[SLOTS[i]] = {
        id: `${mat}_${PIECES[i]}`, asset: mat, glint: !!shine,
        ...(dye && { dye: parseInt(dye.slice(1), 16) }),
        // a trim the same color as its armor would vanish, so the game uses a darker shade there
        ...(g.trim && { trim: { pattern: g.trim[0], palette: g.trim[1] === mat ? `${mat}_darker` : g.trim[1] } }),
      };
    });
    const carry = g.carry.map(([id, name, ...enchants]) => ({ id, name, enchants, glint: enchants.length > 0 }))
      .sort((a, b) => weaponRank(a) - weaponRank(b));
    const offhand = { id: g.off, ...(g.off === 'shield' && { special: 'shield' }), ...(g.off === 'firework_rocket' && { n: 37 }) };
    return (p.gear = { armor, carry, offhand });
  }
  const picked = new Map(); // player -> the weapon picked from the list under their model
  const heldOf = (p) => picked.get(p.name) ?? gearOf(p).carry[0];
  const specOf = (p) => ({ name: p.name, skin: { path: skinPath(p), slim: p.skin[0] === 'slim' }, armor: gearOf(p).armor, mainhand: heldOf(p), offhand: gearOf(p).offhand });

  // Its name in the game's colors (aqua when enchanted, magenta for the mace) and its tooltip as the
  // game draws it: the name (slanted when it's a custom one), the enchantments in grey, then what it
  // does in the main hand, in green.
  const itemName = (it) => it.name || title(it.id);
  const itemColor = (it) => (it.id === 'mace' ? '#ff55ff' : it.glint ? '#55ffff' : '#ffffff');
  const TIERS = ['stone', 'iron', 'diamond', 'netherite'];
  const HAND = { sword: [[5, 6, 7, 8], [1.6, 1.6, 1.6, 1.6]], axe: [[9, 9, 9, 10], [0.8, 0.9, 1, 1]], pickaxe: [[3, 4, 5, 6], [1.2, 1.2, 1.2, 1.2]], mace: [[6], [0.6]],
    trident: [[9], [1.1]], spear: [[2, 3, 4, 5], [1.33, 1.05, 0.95, 0.87]] };
  function tipLines(it) {
    const stats = HAND[kindOf(it)], tier = stats && stats[0].length > 1 ? Math.max(0, TIERS.indexOf(it.id.split('_')[0])) : 0;
    const lines = [[{ t: itemName(it), c: itemColor(it), ...(it.name && { i: 1 }) }], ...it.enchants.map((e) => [{ t: e, c: '#aaaaaa' }])];
    if (stats) {
      lines.push([], [{ t: 'When in Main Hand:', c: '#aaaaaa' }],
        [{ t: ` ${stats[0][tier]} Attack Damage`, c: '#00aa00' }], [{ t: ` ${stats[1][tier]} Attack Speed`, c: '#00aa00' }]);
    }
    return lines;
  }
  const itemTip = (node, it) => hoverTip(node, () => [{ node: itemTipNode(tipLines(it)) }]);

  /* ---------------- fights ---------------- */

  // What kills players besides each other: [what the dashboard calls it, the game's death message].
  const MOB_DEATHS = [
    ['Creeper', 'was blown up by Creeper'], ['Fall', 'fell from a high place'], ['Wither Skeleton', 'was slain by Wither Skeleton'],
    ['Enderman', 'was slain by Enderman'], ['Lava', 'tried to swim in lava'], ['Warden', 'was obliterated by a sonically-charged shriek whilst trying to escape Warden'],
    ['Piglin Brute', 'was slain by Piglin Brute'], ['Void', 'fell out of the world'], ['Wither', 'withered away'], ['Ghast', 'was fireballed by Ghast'],
    ['Shulker', 'was shot by Shulker'], ['Blaze', 'was fireballed by Blaze'], ['Breeze', 'was shot by Breeze'], ['Fall', 'hit the ground too hard'],
    ['Skeleton', 'was shot by Skeleton'], ['Witch', 'was killed by Witch using magic'], ['Drowned', 'was impaled by Drowned'], ['Vindicator', 'was slain by Vindicator'],
    ['Evoker', 'was killed by Evoker using magic'], ['Pillager', 'was shot by Pillager'], ['Hoglin', 'was slain by Hoglin'], ['Guardian', 'was slain by Guardian'],
    ['Ender Dragon', 'was slain by Ender Dragon'], ['Fireworks', 'went off with a bang'], ['Anvil', 'was squashed by a falling anvil'],
    ['Lava', 'discovered the floor was lava'], ['Fire', 'burned to death'], ['Drowning', 'drowned'], ['Zombie', 'was slain by Zombie'],
    ['Lightning', 'was struck by lightning'], ['Suffocation', 'suffocated in a wall'], ['Freezing', 'was frozen to death'], ['Bee', 'was stung to death'],
    ['Cactus', 'was pricked to death'], ['Sweet Berry Bush', 'was poked to death by a sweet berry bush'],
    ['Elytra', 'experienced kinetic energy'], // only whoever flies
  ];
  const diesOf = (name) => MOB_DEATHS.filter(([cause]) => cause !== 'Elytra' || flies(name));
  // Every death this season, oldest first: { who, by (the player who did it), cause (anything else) }.
  // Before today: who killed whom how often (the better geared win more), and each one's deaths to the
  // world: fewer for those further along, and the kind their days bring (the flier's crashes, the End's void).
  const DEATHS = [];
  for (const [by, who, n] of [['Pebble_', 'kestrel', 3], ['Pebble_', 'nightowl_', 3], ['Pebble_', 'Saltwater', 2], ['Pebble_', 'Quartzy', 2],
    ['nightowl_', 'Pebble_', 3], ['nightowl_', 'kestrel', 3], ['nightowl_', 'Saltwater', 2], ['nightowl_', 'Quartzy', 1],
    ['kestrel', 'Pebble_', 2], ['kestrel', 'nightowl_', 3], ['kestrel', 'Saltwater', 2], ['kestrel', 'minty', 1], ['kestrel', 'oakleaf', 1],
    ['Saltwater', 'kestrel', 2], ['Saltwater', 'Quartzy', 2], ['Saltwater', 'oakleaf', 1], ['Quartzy', 'Saltwater', 1], ['Quartzy', 'minty', 1],
    ['oakleaf', 'minty', 1], ['minty', 'oakleaf', 1], ['minty', 'dandelion', 1]]) {
    for (let i = 0; i < n; i++) DEATHS.push({ who, by });
  }
  const USUAL = { kestrel: ['Elytra', 'Elytra', 'Fall'], nightowl_: ['Void', 'Shulker', 'Enderman'], Pebble_: ['Wither', 'Warden'],
    Saltwater: ['Drowned', 'Guardian'], oakleaf: ['Lava', 'Piglin Brute'], Quartzy: ['Wither Skeleton'] };
  for (const p of PLAYERS) {
    const r = rng(`${p.name}:deaths`), list = diesOf(p.name).slice(0, 23);
    for (const cause of USUAL[p.name] ?? []) DEATHS.push({ who: p.name, cause });
    const n = [0, 6, 3, 1][stageOf(p.name)] + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) DEATHS.push({ who: p.name, cause: list[Math.floor(r() * list.length)][0] });
  }
  // everyone's kills and deaths (app.js, combatPlayers)
  const fighters = () => PLAYERS.map((p) => {
    const kills = DEATHS.filter((d) => d.by === p.name).length, mine = DEATHS.filter((d) => d.who === p.name);
    return { name: p.name, kills, deaths: mine.length, pvpDeaths: mine.filter((d) => d.by).length, kd: kills / Math.max(1, mine.length) };
  });
  const fmtKd = (p) => (p.kills + p.deaths === 0 ? '–' : p.kd.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

  /* ---------------- the hero window: the Activity page ---------------- */

  // A player badge (app.js, makeChip). Clicking one opens their card.
  function chip(p, fresh) {
    return h('a', { class: `chip${fresh && !reduced() ? ' chip-enter' : ''}`, href: '#players', 'data-name': p.name, 'data-card': p.name },
      head(p, 24), h('span', { class: 'chip-name', text: p.name }), h('span', { class: 'since', text: L('since {time}', { time: clock(sessionsOf(p).at(-1)[0]) }) }));
  }
  // Keeps a row of badges in step with who's online: a new one pops in, one that left folds away.
  function syncChips(list, fresh) {
    for (const c of list.querySelectorAll('.chip:not(.leaving)')) {
      if (online.has(c.dataset.name)) continue;
      if (reduced()) { c.remove(); continue; }
      c.classList.add('leaving');
      c.style.width = `${c.offsetWidth}px`;
      c.classList.add('collapsing');
      requestAnimationFrame(() => c.classList.add('collapsed'));
      setTimeout(() => c.remove(), 260);
    }
    for (const name of online) {
      if (!list.querySelector(`.chip:not(.leaving)[data-name="${CSS.escape(name)}"]`)) list.append(chip(byName.get(name), fresh));
    }
  }

  $('w-week-mode').addEventListener('change', () => renderTiles());
  function renderTiles() {
    const n = online.size, t = now();
    $('w-online').textContent = num(n);
    $('w-live').textContent = L('{n} online', { n: num(n) });
    $('c-online-n').textContent = L('{n} online', { n: num(n) });
    $('w-peak').textContent = num(Math.max(n, ...counts(today() * DAY, t + 1)));
    // all time, or the last 7 days (app.js, renderTiles)
    const week = $('w-week-mode').value === '7d';
    $('w-week-label').textContent = week ? L('Played this week') : L('Total played');
    $('w-week').textContent = fmtHours(PLAYERS.reduce((sum, p) => sum + playedBetween(p, week ? t - 7 * DAY : START, t), 0) / 60);
    $('w-seen').textContent = num(PLAYERS.length);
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
      prev.disabled = spanOf(shiftWindow(win, -1))[0] < START; // nothing was recorded before the first day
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
    const each = hi > lo ? counts(lo, hi) : [];
    let opts;
    if (to - from <= 8 * DAY) {
      const pts = each.map((v, i) => ({ t: lo + i, v }));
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
      const avg = [], peak = [];
      for (let t = Math.ceil(lo / 60) * 60; t < hi; t += 60) {
        const hour = each.slice(t - lo, t - lo + 60);
        avg.push({ t, v: hour.reduce((x, y) => x + y, 0) / hour.length });
        peak.push({ t, v: Math.max(...hour) });
      }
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
      root.replaceChildren(h('div', { class: 'empty-chart', text: L('No data in this range yet') }));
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
      const i = Math.max(0, Math.min(pts0.length - 1, Math.round((t - pts0[0].t) / step)));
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
  // started. Everything's already on the page here, so the chart is simply drawn again each frame.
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
    // the range the fingers ask for right now: never past now, nor before the server's first day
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

  const FEATURED = ['Pebble_', 'kestrel', 'Saltwater', 'Brickhouse']; // netherite and a sword, an elytra and a mace, a trident, iron
  let current = FEATURED[0];
  let three = null, model = null;

  // Little bars, one per hour, with the hour labels under them as text (app.js, hourBars).
  // A full bar is fullAt minutes, or the biggest bar.
  function hourBars(bars, labels, aria, H, fullAt = null) {
    const W = 240, slot = W / bars.length, max = fullAt ?? Math.max(10, ...bars.map((b) => b.v));
    const svg = sv('svg', { width: '100%', height: H, viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'pc-graph', role: 'img', 'aria-label': aria });
    bars.forEach((b, i) => {
      const bh = Math.max(b.v > 0.5 ? 2 : 1, (b.v / max) * H);
      svg.append(sv('rect', { x: i * slot + 1, y: H - bh, width: slot - 2, height: bh, class: `pc-bar${b.now ? ' now' : ''}${b.v <= 0.5 ? ' zero' : ''}`, 'data-i': i }));
    });
    cellTips(svg, '.pc-bar', (bar) => bars[bar.dataset.i].tip);
    return h('div', { class: 'pc-hours' }, svg, h('div', { class: 'pc-axis' }, ...labels.map(([f, s]) => h('span', { style: `left:${f * 100}%`, text: s }))));
  }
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
  // minutes online in each hour of each weekday
  function weekOf(players) {
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const p of players) {
      for (const [a, b] of sessionsOf(p)) eachHourChunk(a, b ?? now(), (t, mins) => { grid[dowOf(t)][hourOf(t)] += mins; });
    }
    return grid;
  }

  const chatsOf = (p) => { // messages they've sent: before today (made up), and in today's log
    p.chatBase ??= Math.round(40 + rng(`${p.name}:chat`)() * 500);
    const sent = LOG.filter((m) => m.kind === 'chat' && m.name === p.name).length;
    return { total: p.chatBase + sent, today: sent };
  };

  function renderProfile() {
    const p = byName.get(current), sessions = sessionsOf(p), t = now();
    const on = online.has(p.name), last = sessions.at(-1), first = sessions[0][0];
    $('p-head').replaceWith(Object.assign(head(p, 64, 'p-avatar'), { id: 'p-head' }));
    $('p-name').textContent = p.name;
    $('p-status').replaceChildren(...(on ? [h('span', { class: 'badge', text: L('Online') }), L('since {time}', { time: clock(last[0]) })] : [L('Last seen {ago}', { ago: ago(last[1]) })]),
      ` · ${L('first seen {date}', { date: fmt(first, { month: 'short', day: 'numeric', year: 'numeric' }) })}`);

    let total = 0, longest = [0, 0];
    for (const [a, b] of sessions) {
      const len = (b ?? t) - a;
      total += len;
      if (len > longest[0]) longest = [len, a];
    }
    $('p-total').textContent = dur(total);
    $('p-total-sub').textContent = L('{time} in the last 7 days', { time: dur(playedBetween(p, t - 7 * DAY, t)) });
    $('p-sessions').textContent = num(sessions.length);
    $('p-avg').textContent = `${L('avg')} ${dur(total / sessions.length)}`;
    $('p-longest').textContent = dur(longest[0]);
    $('p-longest-sub').textContent = fmt(longest[1], { month: 'short', day: 'numeric', year: 'numeric' });
    renderChatTile();
    renderCombat();
  }
  // Chat messages sent, all time or today (app.js, renderPlayerChatTile)
  function renderChatTile() {
    const c = chatsOf(byName.get(current));
    $('p-chat').textContent = num($('p-chat-mode').value === 'today' ? c.today : c.total);
    const from = START + 16 * 60; // the chat mod went in on the first afternoon
    $('p-chat-sub').textContent = L('data starts {date}', { date: I18N ? fmt(from, { month: 'numeric', day: 'numeric', hour: 'numeric' })
      : `${fmt(from, { month: 'numeric', day: 'numeric' })} ${fmt(from, { hour: 'numeric' }).replace(/\s/g, '').toLowerCase()}` });
  }
  $('p-chat-mode').addEventListener('change', renderChatTile);

  // Their kills and deaths, where that puts them among everyone, and who and what is behind them
  // (app.js, renderPlayerCombat; the list of their latest ones is left out here).
  function renderCombat() {
    const everyone = fighters().filter((f) => f.kills + f.deaths > 0), me = everyone.find((f) => f.name === current);
    const rank = (k) => (!me[k] || everyone.length < 2 ? '' : L('#{rank} of {n}', { rank: num(1 + everyone.filter((f) => f[k] > me[k]).length), n: num(everyone.length) }));
    const stat = (label, value, sub, cls = '') => h('div', { class: `pcb-stat ${cls}` },
      h('div', { class: 'pcb-label', text: label }), h('div', { class: 'pcb-value', text: value }), h('div', { class: 'pcb-sub', text: sub }));
    const tally = (list, keyOf) => {
      const n = new Map();
      for (const d of list) n.set(keyOf(d), (n.get(keyOf(d)) || 0) + 1);
      return [...n].sort((a, b) => b[1] - a[1]);
    };
    const person = ([who, n]) => h('li', {},
      h('a', { class: 'pcb-who', href: '#players', 'data-card': who }, head(byName.get(who), 16), h('span', { text: who })), h('span', { class: 'pcb-n', text: `×${n}` }));
    const thing = ([what, n]) => h('li', {}, h('span', { class: 'pcb-who', text: L(what) }), h('span', { class: 'pcb-n', text: `×${n}` }));
    const list = (heading, items, render, none) => h('div', { class: 'pcb-list' }, h('h3', { text: heading }),
      items.length ? h('ul', { class: 'pcb-scroll', tabindex: '0' }, items.map(render)) : h('div', { class: 'muted pcb-none', text: none }));
    const mine = DEATHS.filter((d) => d.who === current);
    $('p-combat').replaceChildren(
      h('div', { class: 'pcb-stats' },
        stat(L('Kills'), num(me.kills), rank('kills'), 'kills'),
        stat(L('Deaths'), num(me.deaths), me.deaths ? L('{pvp} PvP · {other} other', { pvp: num(me.pvpDeaths), other: num(me.deaths - me.pvpDeaths) }) : '', 'deaths'),
        stat('K/D', fmtKd(me), rank('kd'))),
      h('div', { class: 'pcb-lists' },
        list(L('Killed most'), tally(DEATHS.filter((d) => d.by === current), (d) => d.who), person, L('No kills yet')),
        list(L('Killed by most'), tally(mine.filter((d) => d.by), (d) => d.by), person, L('Never killed by a player')),
        list(L('Other deaths'), tally(mine.filter((d) => !d.by), (d) => d.cause), thing, L('None'))));
  }

  // Under the model: the weapon in their hand as the game styles it (hover for its tooltip), with a
  // list of everything else they carry next to it, and when it was reported (app.js, renderModelNote).
  function renderModelNote() {
    const p = byName.get(current), all = gearOf(p).carry, held = heldOf(p);
    closeGearMenu();
    const toggle = h('button', {
      type: 'button', class: 'p-gear-toggle', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
      title: L('All {n} weapons and tools they carry', { n: num(all.length) }), 'aria-label': L('All {n} weapons and tools they carry', { n: num(all.length) }),
      onclick: (e) => { e.stopPropagation(); if (gearMenu.hidden) openGearMenu(toggle, p); else closeGearMenu(); },
    }, h('span', { class: 'p-gear-count', text: all.length }), icon(['M4 6l4 4 4-4'], 12));
    const on = online.has(p.name);
    $('p-model-note').replaceChildren(
      h('div', { class: 'p-model-held' }, itemTip(h('span', { class: 'msg-item p-weapon' }, mc(itemColor(held), itemName(held))), held), toggle),
      h('div', { class: 'muted p-model-when', text: L('Gear updated {ago}', { ago: on ? L('just now') : ago(sessionsOf(p).at(-1)[1]) }) }));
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
  function openGearMenu(toggle, p) {
    const held = heldOf(p);
    gearMenu.replaceChildren(h('div', { class: 'gear-menu-head', text: L('Weapons and tools they carry') }), ...gearOf(p).carry.map((it, i) => {
      const on = it === held;
      const row = h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(on), class: `gear-row${on ? ' picked' : ''}` },
        h('span', { class: 'gear-check' }, on ? icon(['M3.5 8.5l3 3 6-7'], 12) : null),
        h('span', { class: 'gear-name msg-item' }, mc(itemColor(it), itemName(it))),
        h('span', { class: 'gear-sub muted', text: [it.name ? title(it.id) : '', i === 0 ? L('best') : ''].filter(Boolean).join(' · ') }));
      // its tooltip beside the list
      const show = () => { const r = row.getBoundingClientRect(); showTip(r.right + 4, r.top + 12, [{ node: itemTipNode(tipLines(it)) }]); };
      row.addEventListener('pointerenter', show);
      row.addEventListener('focus', () => { if (row.matches(':focus-visible')) show(); else hideTip(); });
      row.addEventListener('pointerleave', hideTip);
      row.addEventListener('click', () => {
        picked.set(p.name, it);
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

  // a badge per player with a page: the featured four, then everyone who joins while the page is open
  const pick = $('p-pick');
  function addPick(n) {
    if (pick.querySelector(`[data-name="${CSS.escape(n)}"]`)) return;
    const p = byName.get(n);
    pick.append(h('button', { type: 'button', class: 'chip', 'aria-pressed': String(n === current), 'data-name': n, onclick: () => showPlayer(n, false) }, head(p, 24), n));
    setTimeout(() => { if (three) three.warm(specOf(p)); }); // its model is ready before it's picked
  }
  for (const n of FEATURED) addPick(n);
  function showPlayer(name, scroll = true) {
    current = name;
    addPick(name);
    renderProfile();
    renderModelNote();
    model?.show(specOf(byName.get(name)));
    for (const b of pick.children) b.setAttribute('aria-pressed', String(b.dataset.name === name));
    const page = $('p-page');
    if (!reduced()) {
      page.classList.remove('home-swap');
      void page.offsetWidth;
      page.classList.add('home-swap');
    }
    if (scroll) $('players').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  }

  /* their model (public/js/home/home3d.js, loaded as soon as the page is idle) */
  let loading = null;
  const load3d = () => (loading ??= import('/js/home/home3d.js').then((m) => { three = m; return m; }));
  const near = (el, fn, within = 1200) => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); fn(); } }, { rootMargin: `${within}px` });
    io.observe(el);
  };
  // Fetch the 3D code and every texture the first models need while the reader is still up top, so the
  // models are drawn the moment they come near (the WebGL scenes themselves still wait until then).
  (window.requestIdleCallback ?? ((f) => setTimeout(f, 200)))(() => {
    load3d().then((m) => { for (const p of PLAYERS) m.warm(specOf(p)); }).catch(() => {});
  });
  near($('profile'), async () => {
    try {
      const m = await load3d();
      model = m.mountPlayer($('p-model'));
      await model.show(specOf(byName.get(current)));
    } catch {
      $('p-model-card').hidden = true; // no WebGL, or the library couldn't load: the page does without it
    }
    $('p-model').classList.remove('loading');
  });

  /* ---------------- the chat log (app.js: renderChat, msgGroup, sysRow) ---------------- */

  // [minutes into today, who, kind, text, and for a death who or what did it]
  // kind: chat | join | leave | death | advancement
  const LOG = [
    [1022, 'kestrel', 'join', 'joined the game'],
    [1024, 'Pebble_', 'chat', 'wither fight at the arena in 5'],
    [1025, 'Pebble_', 'chat', 'bring milk and a spare totem'],
    [1025, 'minty', 'chat', 'omw, my first one'],
    [1029, 'minty', 'advancement', 'has made the advancement [Withering Heights]'],
    [1030, 'oakleaf', 'join', 'joined the game'],
    [1034, 'minty', 'death', 'withered away', 'Wither'],
    [1034, 'minty', 'chat', 'ok so the milk was not optional'],
    [1038, 'Pebble_', 'advancement', 'has reached the goal [Beaconator]'],
    [1039, 'kestrel', 'chat', 'gg!! next star is mine'],
    [1040, 'dandelion', 'join', 'joined the game'],
    [1051, 'oakleaf', 'death', 'tried to swim in lava to escape Piglin Brute', 'Lava'],
    [1052, 'dandelion', 'chat', 'rip oak'],
    [1052, 'oakleaf', 'chat', 'the bastion wins again 😭'],
    [1052, 'Quartzy', 'leave', 'left the game'],
    [1060, 'oakleaf', 'advancement', 'has made the advancement [War Pigs]'],
    [1061, 'oakleaf', 'chat', 'got the upgrade template though'],
    [1078, 'oakleaf', 'leave', 'left the game'],
    [1085, 'dandelion', 'advancement', 'has made the advancement [Hidden in the Depths]'],
    [1086, 'dandelion', 'chat', 'two ancient debris in one tnt blast'],
    [1086, 'Pebble_', 'chat', 'coords?? 👀'],
    [1087, 'dandelion', 'chat', 'nope'],
    [1114, 'dandelion', 'leave', 'left the game'],
    [1132, 'kestrel', 'death', 'experienced kinetic energy', 'Elytra'],
    [1133, 'kestrel', 'chat', 'that mountain was not there yesterday'],
    [1180, 'kestrel', 'death', 'was slain by Pebble_ using [Excalibur]', 'Pebble_'],
    [1181, 'kestrel', 'chat', 'that was an accident right'],
    [1181, 'Pebble_', 'chat', 'absolutely'],
    [1187, 'Pebble_', 'death', 'was smashed by kestrel with [Bonk]', 'kestrel'],
    [1187, 'kestrel', 'chat', 'also an accident'],
    [1212, 'Saltwater', 'join', 'joined the game'],
    [1216, 'minty', 'chat', 'which portal goes to the bastion'],
    [1219, 'Saltwater', 'chat', 'the one next to the big oak'],
    [1222, 'minty', 'advancement', 'has made the advancement [Those Were the Days]'],
    [1226, 'Saltwater', 'death', 'hit the ground too hard', 'Fall'],
    [1227, 'Saltwater', 'chat', 'riptide in the rain, 10/10 until the landing'],
  ].map(([t, name, kind, text, cause]) => ({ t, name, kind, text, cause }));
  const died = (m) => DEATHS.push(byName.has(m.cause) ? { who: m.name, by: m.cause } : { who: m.name, cause: m.cause });
  LOG.filter((m) => m.kind === 'death').forEach(died);

  const SYS = {
    join: ['M7 4.5 10.5 8 7 11.5', 'M2.5 8h8', 'M9.5 2.5h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3'],
    leave: ['M10.5 4.5 14 8l-3.5 3.5', 'M6 8h8', 'M6.5 2.5h-3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3'],
    death: ['M3 7.2a5 5 0 0 1 10 0v2.3l-1.5 1v2.5h-7v-2.5L3 9.5z', 'M6.2 7.8h.01', 'M9.8 7.8h.01', 'M7 13v-1.5M9 13v-1.5'],
    advancement: ['M8 2.2l1.75 3.6 3.95.55-2.87 2.78.69 3.92L8 11.2l-3.52 1.85.69-3.92L2.3 6.35l3.95-.55z'],
  };
  // a name opens that player's card
  const nameLink = (name) => (byName.has(name)
    ? h('a', { class: 'msg-name', href: '#players', 'data-card': name, text: name })
    : h('span', { class: 'msg-name', text: name }));

  const log = $('c-log'), list = $('c-list');
  // the log moving under the pointer leaves a tooltip pointing at nothing
  log.addEventListener('scroll', () => { if (log.matches(':hover')) hideTip(); }, { passive: true });
  // A run of messages from one player: head and name once, then their lines.
  function msgGroup(m) {
    const p = byName.get(m.name);
    return h('div', { class: 'msg-group' },
      p ? h('a', { class: 'msg-lead', href: '#players', tabindex: '-1', 'aria-hidden': 'true', 'data-card': m.name }, head(p, 24, 'chat-head'))
        : h('span', { class: 'msg-lead' }, h('span', { class: 'logo chat-logo', style: 'width:24px;height:24px' })),
      h('div', { class: 'msg-body' }, h('div', { class: 'msg-meta' },
        m.you ? h('span', { class: 'msg-name msg-admin', text: L('You') }) : nameLink(m.name),
        m.you ? h('span', { class: 'msg-tag', text: 'web', title: L('Sent from this dashboard') }) : null,
        h('time', { class: 'msg-time', text: clock(m.t) }))));
  }
  const chatLine = (m) => h('div', { class: 'msg-line' }, h('time', { class: 'msg-gutter', 'aria-hidden': 'true', text: clock(m.t).replace(/\s?[AP]M$/, '') }), m.text);
  // Joins, leaves, deaths and advancements: one line each. A [bracketed] name is the advancement, or
  // the named weapon a kill was made with, in the game's colors; pointing at it shows its tooltip.
  function sysRow(m) {
    const body = h('div', { class: 'sys-text' }, nameLink(m.name), ' ');
    // every other player named in it is a link as well
    const rest = (text) => text.split(new RegExp(`\\b(${PLAYERS.map((p) => p.name).join('|')})(?![\\w])`)).map((s) => (byName.has(s) ? nameLink(s) : s));
    const br = /^(.*?)\[(.+?)\](.*)$/.exec(m.text);
    if (br && m.kind === 'advancement') {
      const a = ADV_BY_TITLE.get(br[2]) ?? { frame: 'task', title: br[2], desc: '' };
      const span = hoverTip(h('span', { class: 'msg-item' }, mc(a.frame === 'challenge' ? '#aa00aa' : '#55ff55', `[${br[2]}]`)), () => [{ adv: true, node: h('div', { class: `adv-tip done adv-${a.frame}` },
        h('div', { class: 'adv-tip-title', text: a.title }),
        h('div', { class: 'adv-tip-body' },
          a.desc ? h('div', { class: 'adv-tip-desc', text: a.desc }) : null,
          h('div', { class: 'adv-tip-when', text: `${a.frame === 'task' ? '' : `${a.frame === 'goal' ? L('Goal') : L('Challenge')} · `}${L('Earned {date}', { date: fmt(m.t, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}` }))) }]);
      body.append(br[1], span, br[3]);
    } else if (br) {
      const it = gearOf(byName.get(m.cause)).carry.find((c) => c.name === br[2]);
      body.append(...rest(br[1]), itemTip(h('span', { class: 'msg-item' }, mc(itemColor(it), `[${br[2]}]`)), it), br[3]);
    } else body.append(...rest(m.text));
    return h('div', { class: `msg-sys sys-${m.kind}` }, h('span', { class: 'msg-lead' }, icon(SYS[m.kind], 14)), body, h('time', { class: 'msg-time', text: clock(m.t) }));
  }
  // One more line at the end of the log: in the last group when it's the same player within five
  // minutes, else a group or a line of its own.
  let lastShown = null, group = null;
  function put(m, fresh) {
    let node;
    if (m.kind === 'chat') {
      const opens = !group || lastShown.kind !== 'chat' || lastShown.name !== m.name || m.t - lastShown.t > 5;
      if (opens) list.append((group = msgGroup(m)));
      node = group.lastChild.appendChild(chatLine(m));
      if (fresh && opens) node = group;
    } else {
      group = null;
      node = list.appendChild(sysRow(m));
    }
    if (fresh && !reduced()) node.classList.add('msg-new');
    lastShown = m;
  }
  function add(m) {
    // follow new messages only when already at the bottom, so reading (or a tooltip) isn't pulled away
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    m.t = now();
    LOG.push(m);
    put(m, true);
    if (m.kind === 'death') { died(m); renderFights(); }
    if (m.name === current && (m.kind === 'death' || m.kind === 'chat')) { renderChatTile(); renderCombat(); }
    else if (m.cause === current) renderCombat();
    if (atEnd || m.you) log.scrollTop = log.scrollHeight;
    live?.event(m); // the Liveview example further down shows it happen
  }

  // The server keeps going while the page is open: whoever's online talks, fights, dies and earns
  // advancements every few seconds. Some chat is a short back-and-forth between two or three players.
  // Kills name the killer, who's online too. {a} {b} {c} are other online players, {x} {y} {z} coordinates.
  const CHAT = [
    'anyone want to do an end city run tonight', 'who took the rockets from the community barrel', 'lol', 'brb dinner', 'back', 'nice base {a}',
    'can someone help me with the wither', 'gg', 'there is a creeper on my roof AGAIN', 'trading hall finally done',
    'the mending villager restocked!!', 'who left the nether portal unlit', 'i have a shulker of iron if anyone needs',
    'come see the new beacon at spawn', 'is the server lagging or is it me', 'finally got mending on my pick',
    'anyone have spare ender pearls', 'ok who keeps killing the cows', 'the ancient city is SO scary',
    'ominous trial chamber near spawn, who is in', 'i hear a warden', 'wow the sunset', 'shield up shield up',
    'selling a stack of rockets for 3 diamonds', 'buying netherite scrap, paying well', 'free golden carrots at spawn, help yourselves',
    'base is at {x} {y} {z} if anyone wants to visit', 'phantoms are back, someone sleep pls', 'sleeping', 'zzz',
    'whos up for a pvp tournament at 9', 'just tamed a wolf, his name is Biscuit', 'raid farm is running if anyone needs totems', 'need 2 more wither skulls',
    'the iron farm is broken again', 'who built the giant dirt tower', '{a} that was you wasnt it', 'my house is on fire help',
    'found a mansion at {x} {z}', 'anyone seen my horse', 'cherry grove at {x} {z}, its beautiful', 'brb mom', 'afk 5 min',
    'dragon respawn tonight, bring beds', 'the nether hub reaches the mansion now', 'who wants to go debris mining',
    'note to self: do not punch the iron golem', 'my villagers keep dying', 'goodnight everyone', 'morning all',
    'new world record: 3 deaths in 2 minutes', 'please stop stealing from the community barrel', 'does anyone know a good gold farm design',
    'emergency: i am in the nether with no fire res', 'bastion at {x} {z}, bring gold', 'my creeper farm makes so much gunpowder lol',
    'anyone got a spare silence trim', 'the guardian farm is finally afk-able', 'who has a silk touch pick i can borrow',
  ];
  const REPLY = ['same', 'lol', 'omw', 'where?', 'nice!!', 'no way', 'haha', 'ill help', 'not me', 'ok', 'coming', 'gg',
    'wait for me', 'what', 'lmaooo', 'big if true', 'rip', 'on it', 'ty', 'sus', '👀', 'brb', 'k', 'pics or it didnt happen', 'lets gooo'];
  // short conversations, said in turn by two or three players ([speaker 0/1/2, text])
  const TALKS = [
    [[0, 'anyone have a spare netherite upgrade template'], [1, 'yeah i have one'], [0, 'can i have it'], [1, 'for 7 diamonds, they dont grow on trees']],
    [[0, 'who placed tnt next to my base'], [1, 'wasnt me'], [2, 'wasnt me either'], [0, '...']],
    [[0, 'wanna trade 10 emeralds for a mending book?'], [1, 'deal'], [0, 'meet at the trading hall']],
    [[0, 'whats the fastest way to the end portal'], [1, 'nether hub, purple line'], [0, 'thanks!!'], [2, 'bring slow falling']],
    [[0, 'the warden just chased me for 5 minutes'], [1, 'did you survive'], [0, 'barely'], [2, 'skill issue']],
    [[0, 'coords for the ancient city?'], [1, '{x} {z}'], [0, 'omw']],
    [[0, 'found 4 ancient debris'], [1, 'share??'], [0, 'no'], [1, 'rude']],
    [[0, 'server restart soon?'], [1, 'idk ask the admin'], [2, 'maybe in an hour']],
    [[0, 'who wants to build a castle together'], [1, 'me!'], [2, 'me too'], [0, 'meet at spawn in 10']],
    [[0, 'lost a full shulker to the void'], [1, 'f'], [2, 'f'], [0, 'thanks for the support']],
    [[0, 'gold farm finally works'], [1, 'rates?'], [0, 'enough to never mine gold again'], [1, 'nice!']],
    [[0, 'can someone sleep, its night'], [1, 'sleeping'], [2, 'sleeping']],
    [[0, 'a baby zombie just took half my hearts'], [1, 'classic'], [2, 'they are the worst']],
    [[0, 'anyone want to clear an ocean monument'], [1, 'what do we need'], [0, 'water breathing and milk'], [1, 'im in']],
    [[0, 'who has shulker shells to spare'], [1, 'how many'], [0, 'like 6'], [1, 'check the barrel at spawn']],
  ];
  // Killed by another player. The game names the weapon only when it has a name of its own, and says
  // how by the kind of weapon: smashed with a mace, impaled on a trident, speared.
  const PVP = ['was slain by {a}', 'was slain by {a}', 'was shot by {a}', 'was knocked into the void by {a}', 'was doomed to fall by {a}',
    'walked into fire while fighting {a}', 'drowned while trying to escape {a}'];
  function killedBy(a) {
    const it = gearOf(byName.get(a)).carry[0], kind = kindOf(it);
    if (!it.name || Math.random() < 0.3) return any(PVP).replace('{a}', a);
    return kind === 'mace' ? `was smashed by ${a} with [${it.name}]` : kind === 'trident' ? `was impaled by ${a} with [${it.name}]`
      : kind === 'spear' ? `was speared by ${a} using [${it.name}]` : `was slain by ${a} using [${it.name}]`;
  }
  // [frame, title, what it's for, from which stage, up to which]: the game's own advancements (frame: task,
  // goal or challenge). While the page is open a player earns only ones that fit how far along they are:
  // nobody in netherite mines their first diamond.
  const ADVANCEMENTS = [
    ['task', 'Into Fire', 'Relieve a Blaze of its rod', 1, 1], ['task', 'Eye Spy', 'Follow an Eye of Ender', 1, 1],
    ['task', 'Crafting a New Look', 'Craft a trimmed armor at a Smithing Table', 1, 1],
    ['task', 'Those Were the Days', 'Enter a Bastion Remnant', 1, 2], ['task', 'War Pigs', 'Loot a Chest in a Bastion Remnant', 1, 2],
    ['task', 'Hidden in the Depths', 'Obtain Ancient Debris', 1, 2], ['goal', 'Free the End', 'Good luck', 1, 2],
    ['task', 'Withering Heights', 'Summon the Wither', 1, 2], ['task', 'Spooky Scary Skeleton', "Obtain a Wither Skeleton's skull", 1, 2],
    ['task', 'Remote Getaway', 'Escape the island', 2, 2], ['goal', 'The City at the End of the Game', 'Go on in, what could happen?', 2, 2],
    ['goal', "Sky's the Limit", 'Find Elytra', 2, 2], ['challenge', 'Cover Me in Debris', 'Get a full suit of Netherite armor', 2, 2],
    ['task', 'Bring Home the Beacon', 'Construct and place a Beacon', 2, 2],
    ['task', 'Great View From Up Here', 'Levitate up 50 blocks from the attacks of a Shulker', 2, 3],
    ['goal', 'You Need a Mint', "Collect Dragon's Breath in a Glass Bottle", 2, 3], ['goal', 'Revaulting', 'Unlock an Ominous Vault with an Ominous Trial Key', 2, 3],
    ['challenge', 'Blowback', 'Kill a Breeze with a deflected Breeze-shot Wind Charge', 2, 3],
    ['challenge', 'A Furious Cocktail', 'Have every potion effect applied at the same time', 2, 3],
    ['goal', 'Beaconator', 'Bring a Beacon to full power', 3, 3], ['goal', 'The End... Again...', 'Respawn the Ender Dragon', 3, 3],
    ['goal', 'The Next Generation', 'Hold the Dragon Egg', 3, 3], ['goal', 'Postmortal', 'Use a Totem of Undying to cheat death', 'totem_of_undying'],
    ['challenge', 'How Did We Get Here?', 'Have every effect applied at the same time', 3, 3],
    ['challenge', 'Adventuring Time', 'Discover every biome', 3, 3], ['challenge', 'Monsters Hunted', 'Kill one of every hostile monster', 3, 3],
    ['challenge', 'Smithing with Style', 'Apply these smithing templates at least once: Spire, Snout, Rib, Ward, Silence, Vex, Tide, Wayfinder', 3, 3],
    ['challenge', 'Serious Dedication', 'Use a Netherite Ingot to upgrade a Hoe, and then reevaluate your life choices', 3, 3],
    // any time
    ['challenge', 'Sniper Duel', 'Kill a Skeleton from at least 50 meters away'], ['challenge', 'Bullseye', 'Hit the bullseye of a Target block from at least 30 meters away'],
    ['task', "Who's the Pillager Now?", 'Give a Pillager a taste of their own medicine'], ['challenge', 'Arbalistic', 'Kill five unique mobs with one crossbow shot'],
    ['task', 'Sticky Situation', 'Jump into a Honey Block to break your fall'], ['task', 'Total Beelocation', 'Move a Bee Nest, with 3 Bees inside, using Silk Touch'],
    ['task', 'Sneak 100', 'Sneak near a Sculk Sensor or Warden to prevent it from detecting you'], ['task', 'It Spreads', 'Kill a mob near a Sculk Catalyst'],
    ['task', 'Minecraft: Trial(s) Edition', 'Step foot in a Trial Chamber'], ['task', 'Under Lock and Key', 'Unlock a Vault with a Trial Key'],
    ['task', 'Who Needs Rockets?', 'Use a Wind Charge to launch yourself upward 8 blocks'],
    ['task', 'Respecting the Remnants', 'Brush a Suspicious block to obtain a Pottery Sherd'], ['task', 'Smells Interesting', 'Obtain a Sniffer Egg'],
    ['task', 'Crafters Crafting Crafters', 'Be near a Crafter when it crafts a Crafter'], ['task', 'The Power of Books', 'Read the power signal of a Chiseled Bookshelf using a Comparator'],
    ['task', 'Country Lode, Take Me Home', 'Use a Compass on a Lodestone'], ['task', 'Star Trader', 'Trade with a Villager at the build height limit'],
    ['task', 'Caves & Cliffs', 'Free fall from the top of the world (build limit) to the bottom of the world and survive'],
    ['task', 'Feels Like Home', 'Take a Strider for a loooong ride on a lava lake in the Overworld'],
    ['goal', 'Zombie Doctor', 'Weaken and then cure a Zombie Villager'], ['challenge', 'Two by Two', 'Breed all the animals!'],
    ['challenge', 'Hero of the Village', 'Successfully defend a village from a raid'], ['challenge', 'Return to Sender', 'Destroy a Ghast with a fireball'],
    ['challenge', 'Subspace Bubble', 'Use the Nether to travel 7 km in the Overworld'],
    ['challenge', 'Uneasy Alliance', 'Rescue a Ghast from the Nether, bring it safely home to the Overworld... and then kill it'],
    ['challenge', 'Over-Overkill', 'Deal 50 hearts of damage in a single hit using the Mace', 'mace'],
  ];
  // (an item in place of the stages: only whoever has it on them)
  const earns = (name) => ADVANCEMENTS.filter(([, , , lo = 1, hi = 3]) => (typeof lo === 'string'
    ? GEAR[name].off === lo || GEAR[name].carry.some(([id]) => id === lo) : lo <= stageOf(name) && stageOf(name) <= hi));
  const ADV_BY_TITLE = new Map(ADVANCEMENTS.map(([frame, name, desc]) => [name, { frame, title: name, desc }]));
  const ADV_WORDS = { task: 'has made the advancement', goal: 'has reached the goal', challenge: 'has completed the challenge' };

  const coord = () => String(Math.round((Math.random() - 0.5) * 4000));
  // fills in {a} {b} {c} (other players) and {x} {y} {z} (coordinates)
  const fill = (text, others) => text
    .replace(/\{([abc])\}/g, (_, k) => others['abc'.indexOf(k)] ?? others[0] ?? 'someone')
    .replace('{x}', coord()).replace('{y}', String(Math.round(Math.random() * 120) - 20)).replace('{z}', coord());
  const later = (ms, f) => setTimeout(f, ms);
  function happen() {
    const on = [...online];
    if (!on.length) return;
    const who = any(on), roll = Math.random();
    const others = on.filter((n) => n !== who).sort(() => Math.random() - 0.5);
    if (roll < 0.25 && others.length) {
      // a conversation
      const talk = any(TALKS), cast = [who, ...others];
      talk.forEach(([i, text], k) => later(k * (1400 + Math.random() * 900), () => {
        const name = cast[i] ?? cast[k % cast.length];
        add({ kind: 'chat', name, text: fill(text, cast.filter((n) => n !== name)) });
      }));
    } else if (roll < 0.68) {
      add({ kind: 'chat', name: who, text: fill(any(CHAT), others) });
      if (others.length && Math.random() < 0.5) later(1200 + Math.random() * 1500, () => add({ kind: 'chat', name: others[0], text: any(REPLY) }));
    } else if (roll < 0.82) {
      if (others.length && Math.random() < 0.35) add({ kind: 'death', name: who, text: killedBy(others[0]), cause: others[0] });
      else { const [cause, text] = any(diesOf(who)); add({ kind: 'death', name: who, text, cause }); }
      if (Math.random() < 0.35) later(1500, () => add({ kind: 'chat', name: Math.random() < 0.5 ? who : (others[0] ?? who), text: any(['rip', 'NOOO', 'my stuff!!', 'f', 'lol', 'gg', 'not again', 'how', '💀']) }));
    } else {
      const [frame, name] = any(earns(who));
      add({ kind: 'advancement', name: who, text: `${ADV_WORDS[frame]} [${name}]` });
      if (others.length && Math.random() < 0.4) later(1300, () => add({ kind: 'chat', name: others[0], text: any(['gg!', 'congrats', 'nice', 'finally lol', 'lets go!', 'gg ' + who]) }));
    }
  }
  (function tick() {
    setTimeout(() => { if (!document.hidden) happen(); tick(); }, 3500 + Math.random() * 3500);
  })();

  // who's online now: one row of badges under the message box, or folded into a floating count
  function setOnlineBar(open) {
    $('c-online').classList.toggle('collapsed', !open);
    $('c-online-pill').hidden = open;
  }
  $('c-online-close').addEventListener('click', () => setOnlineBar(false));
  $('c-online-pill').addEventListener('click', () => setOnlineBar(true));

  // you write from the page, and someone in game answers
  const input = $('c-input');
  const send = $('c-send');
  input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
  // Replies to what you write, by what it's about (first match wins), and sometimes a second player
  // chimes in. {n} is the one answering.
  const ANSWERS = [
    [/^(hi|hey|hello|yo|sup|hiya|howdy|heyo|hai)\b/i, ['hey! o/', 'hiii', 'yo!', 'hello from the overworld', 'hey whats up', 'o/', 'hi!! are you on the website?', 'heyyy']],
    [/\b(bye|cya|goodnight|gn|later|see ya)\b/i, ['bye!', 'cya!', 'gn!', 'see you tomorrow', 'night!', 'byeee']],
    [/\b(thanks|thank you|ty|thx)\b/i, ['np!', 'anytime', 'no problem', 'youre welcome :)', 'np np']],
    [/\b(diamond|diamonds)\b/i, ['diamonds?? where', 'i have a stack somewhere lol', 'check y -58, thats where i found mine', 'trade you 3 for some rockets', 'no diamonds for you']],
    [/\b(help|stuck|lost|dying)\b/i, ['omw!', 'where are you?', 'send coords', 'coming, hold on', 'cant right now sorry', 'type your coords']],
    [/\b(coords|where|location)\b/i, ['{x} {y} {z}', 'near spawn', 'by the big oak', 'in the nether, under the fortress', 'not telling 😏']],
    [/\b(creeper|zombie|skeleton|warden|enderman)\b/i, ['RUN', 'lol good luck', 'they got me earlier too', 'shield up!', 'i hate those']],
    [/\b(build|base|house|castle)\b/i, ['show me!', 'my base is better', 'need help building?', 'ooh nice', 'is it made of dirt again']],
    [/\b(lol|lmao|haha|xd|lmfao)\b/i, ['lol', 'haha', 'lmaooo', '😂', 'xD']],
    [/\b(gg|wp|nice|cool|awesome|wow)\b/i, ['gg', 'ty!', 'right?!', 'ikr', 'thanks :D']],
    [/\b(come|join|online|play)\b/i, ['im on rn!', 'join us at spawn', 'maybe later', 'already on', 'cant right now, homework']],
    [/\b(website|site|web|page|browser)\b/i, ['wait you can type from the website??', 'this website is so cool', 'the stats page knows how long i was afk lol', 'how do i get on the site']],
    [/\b(who|you)\b.*\?$/i, ['its me, {n}', 'just a player', 'idk who are YOU', 'a legend']],
    [/\?$/, ['no idea tbh', 'yes', 'nope', 'maybe?', 'ask {a}', 'good question', 'probably', 'idk ask the admin']],
    [/./, ['saw that in game, works!', 'who is that lol', 'hiii', 'come online we need help with the farm', 'ok!', 'lol', 'true', 'nice',
      'hello website person', 'cool', 'agreed', 'what', 'real', 'say that again but in game', 'ok but why', '👍', 'noted']],
  ];
  const CHIME = ['lol', 'same', 'true', 'haha', '+1', 'what {n} said', 'wait whos typing from the site', 'hi website!'];
  $('c-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    send.disabled = true;
    sayFromPage(text);
  });
  // a message from the page (the box above, or the chat in the Liveview example), and whoever answers it
  function sayFromPage(text) {
    add({ kind: 'chat', name: 'You', you: true, text });
    const on = [...online];
    if (!on.length) return;
    const who = any(on), others = on.filter((n) => n !== who);
    const [, options] = ANSWERS.find(([re]) => re.test(text));
    const reply = fill(any(options), others).replace('{n}', who);
    later(900 + Math.random() * 900, () => add({ kind: 'chat', name: who, text: reply }));
    if (others.length && Math.random() < 0.45) later(2400 + Math.random() * 1200, () => add({ kind: 'chat', name: others[0], text: any(CHIME).replace('{n}', who) }));
  }

  /* ---------------- Liveview (public/js/home/homelive.js): the same players, walking about a little world ----------------
     Loaded when the section comes near: from two screens away, so building the world is over before the
     examples just above it arrive and do their own moving. It's told every line the chat log gets, so who's
     online, what's said and who dies are the same there as everywhere else on the page. */
  near($('liveview'), async () => {
    try {
      const m = await import('/js/home/homelive.js');
      live = await m.mount({
        players: PLAYERS, online, specOf, gearOf, head, itemTip, hideTip,
        clock: () => clock(now()),
        say: sayFromPage,
        // /kill in the example, with controls on
        kill: (name) => add({ kind: 'death', name, text: 'was killed', cause: 'Command' }),
      });
    } catch {
      $('ld-fail').hidden = false;
      $('ld-terrain').textContent = '';
    }
  }, 2200);

  /* ---------------- a player's card: click a name or a badge anywhere (app.js: openCard, renderCard) ---------------- */

  const pcard = h('div', { class: 'pcard', role: 'dialog', 'aria-label': L('Player'), hidden: true });
  document.body.append(pcard);
  let cardFor = null;
  const pcStat = (value, label) => h('div', { class: 'pc-stat' }, h('div', { class: 'pc-value', text: value }), h('div', { class: 'pc-label', text: label }));
  function openCard(a) {
    if (cardFor === a && !pcard.hidden) return closeCard();
    hideTip();
    cardFor = a;
    const p = byName.get(a.dataset.card), t = now(), last = sessionsOf(p).at(-1), sent = chatsOf(p).today;
    // minutes online in each of the last 24 hours, oldest first, ending with the hour now (app.js, last24Hours)
    const first = (Math.floor(t / 60) - 23) * 60, mins = Array(24).fill(0);
    for (const [s, e] of sessionsOf(p)) {
      if ((e ?? t) > first) eachHourChunk(Math.max(s, first), e ?? t, (from, n) => { mins[Math.floor((from - first) / 60)] += n; });
    }
    const bars = mins.map((v, i) => {
      const hr = hourOf(first + i * 60);
      return {
        v, now: i === 23,
        tip: [{ value: v < 0.5 ? L('Not on') : L('{n} min', { n: num(Math.round(v)) }) },
          { label: `${i === 23 ? L('This hour') : fmt(first + i * 60, { weekday: 'short' })}, ${hourName(hr)}–${hourName((hr + 1) % 24)}` }],
      };
    });
    const labels = [];
    for (let i = 0; i < 20; i++) {
      const hr = hourOf(first + i * 60);
      if (hr % 6 === 0) labels.push([i / 24, hourName(hr, true)]);
    }
    labels.push([1, L('now')]);
    pcard.replaceChildren(
      h('div', { class: 'pc-head' }, head(p, 48, 'pc-avatar'), h('div', { class: 'pc-who' },
        h('div', { class: 'pc-name', text: p.name }),
        h('div', { class: 'pc-status' }, last[1] == null ? [h('span', { class: 'pc-dot' }), `${L('Online')} ${L('since {time}', { time: clock(last[0]) })}`] : L('Last seen {ago}', { ago: ago(last[1]) })))),
      h('div', { class: 'pc-stats' },
        pcStat(num(sent), Ln(sent, 'message today', 'messages today')),
        pcStat(dur(playedBetween(p, today() * DAY, t)), L('played today')),
        pcStat(dur(playedBetween(p, t - 7 * DAY, t)), L('last 7 days'))),
      h('div', { class: 'pc-section', text: L('Past 24 hours') }),
      hourBars(bars, labels, L('Time online in each of the last 24 hours'), 40, 60), // a full bar is the whole hour
      h('a', { class: 'pc-open', href: '#players', onclick: () => { closeCard(); showPlayer(p.name); } }, L('View profile')));
    pcard.hidden = false;
    if (!reduced()) pcard.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 140, easing: 'ease-out' });
    // under what was clicked, or above it when there's no room
    const r = a.getBoundingClientRect(), w = pcard.offsetWidth, ht = pcard.offsetHeight;
    pcard.style.left = `${Math.min(Math.max(8, r.left), innerWidth - w - 8)}px`;
    pcard.style.top = `${r.bottom + 6 + ht > innerHeight - 8 ? Math.max(8, r.top - ht - 6) : r.bottom + 6}px`;
  }
  function closeCard() {
    pcard.hidden = true;
    cardFor = null;
    hideTip();
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('[data-card]');
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openCard(a);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!pcard.hidden && !pcard.contains(e.target) && !e.target.closest?.('[data-card]')) closeCard();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pcard.hidden) closeCard(); });
  addEventListener('scroll', () => { if (!pcard.hidden) closeCard(); }, { passive: true }); // the page, not the chat log
  addEventListener('resize', () => { if (!pcard.hidden) closeCard(); });

  /* ---------------- more ---------------- */

  // busiest times: the average number online in each hour of each weekday (app.js, renderServerWeekGrid)
  function renderBusiest() {
    const happened = Array(7).fill(0); // how many of each weekday there have been
    for (let d = -SEASON_DAYS; d <= today(); d++) happened[dowOf(d * DAY)]++;
    weekGrid($('m-week'), weekOf(PLAYERS).map((row, d) => row.map((v) => v / 60 / happened[d])),
      (v, label) => [{ value: L('{n} players', { n: num(Number(v.toFixed(1))) }), label: L('avg') }, { label: `${label} · ${L('last 90 days')}` }]);
  }

  // the Combat page's leaderboard: click a heading to sort by it (app.js, renderCombatLeaderboard)
  const COLS = [
    { key: 'name', label: L('Player'), first: 1, hint: L('Sort by name') },
    { key: 'kills', label: L('Kills'), first: -1, hint: L('Players they killed') },
    { key: 'deaths', label: L('Deaths'), first: -1, hint: L('Every time they died, to a player or not') },
    { key: 'kd', label: 'K/D', first: -1, hint: L('Kills for every death') },
  ];
  let sort = { key: 'kills', dir: -1 };
  function renderFights() {
    const { key, dir } = sort;
    const players = fighters().sort((a, b) => (key === 'name' ? dir * a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      : dir * (a[key] - b[key]) || b.kills - a.kills || a.deaths - b.deaths));
    // the bar under each name is the column it's sorted by
    const barKey = key === 'name' ? 'kills' : key;
    const top = Math.max(...players.map((p) => p[barKey]), 0) || 1;
    const arrow = (d) => sv('svg', { width: 10, height: 12, viewBox: '0 0 10 12', 'aria-hidden': 'true', class: 'sort-arrow' },
      sv('path', { d: 'M2 4.5 5 1.5l3 3', class: d > 0 ? 'on' : '' }), sv('path', { d: 'M2 7.5l3 3 3-3', class: d < 0 ? 'on' : '' }));
    const heads = COLS.map((c) => {
      const on = c.key === key;
      return h('th', { class: `sortable${c.key === 'name' ? '' : ' num'}${on ? ' sorted' : ''}`, 'aria-sort': on ? (dir < 0 ? 'descending' : 'ascending') : 'none' },
        h('button', { type: 'button', title: on ? `${c.hint} ${L('(click to reverse)')}` : c.hint, onclick: () => { sort = on ? { key, dir: -dir } : { key: c.key, dir: c.first }; renderFights(); } },
          h('span', { text: c.label }), arrow(on ? dir : 0)));
    });
    const cell = (k, text, tip2) => h('td', { class: `num${k === key ? ' sorted' : ''}${text === '0' ? ' zero' : ''}`, text, title: tip2 });
    $('m-fights').replaceChildren(h('table', { class: 'cb-table' },
      h('thead', {}, h('tr', {}, h('th'), heads)),
      h('tbody', {}, players.map((p, i) => h('tr', { class: 'link', onclick: () => showPlayer(p.name) },
        h('td', { class: 'rank', text: num(i + 1) }),
        h('td', { class: key === 'name' ? 'sorted' : '' },
          h('div', { class: 'pname' }, head(byName.get(p.name), 22), h('a', { href: '#players', text: p.name })),
          h('div', { class: `bar${barKey === 'deaths' ? ' bar-deaths' : ''}`, style: `width:${Math.max(1, (p[barKey] / top) * 100)}%;--i:${i}` })),
        cell('kills', num(p.kills)),
        cell('deaths', num(p.deaths), L('{pvp} by players · {other} other', { pvp: num(p.pvpDeaths), other: num(p.deaths - p.pvpDeaths) })),
        cell('kd', fmtKd(p), `${Ln(p.kills, '{n} kill', '{n} kills')} ÷ ${Ln(p.deaths, '{n} death', '{n} deaths')}`))))));
  }

  /* ---------------- first drawing, and what changes while the page is open ---------------- */

  syncChips($('w-chips'));
  syncChips($('c-chips'));
  renderTiles();
  drawTimeline();
  renderProfile();
  renderModelNote();
  list.append(h('div', { class: 'chat-day', role: 'separator' }, h('span', { text: L('Today') })));
  for (const m of LOG) put(m);
  log.scrollTop = log.scrollHeight;
  renderBusiest();
  renderFights();

  // the chart is drawn to its box's width
  let wide = $('w-chart').clientWidth;
  new ResizeObserver(() => {
    const w = $('w-chart').clientWidth;
    if (w && w !== wide) { wide = w; drawTimeline(); }
  }).observe($('w-chart'));

  // now and then someone joins or leaves, as on a real server
  setInterval(() => {
    if (document.hidden) return;
    const off = PLAYERS.filter((p) => !online.has(p.name));
    const join = online.size <= 3 || (online.size < 6 && Math.random() < 0.5);
    const name = join ? any(off).name : any([...online]);
    if (join) {
      sessionsOf(byName.get(name)).push([now(), null]);
      online.add(name);
      addPick(name); // whoever joins gets a page too
    } else {
      sessionsOf(byName.get(name)).at(-1)[1] = now();
      online.delete(name);
    }
    add({ kind: join ? 'join' : 'leave', name, text: join ? 'joined the game' : 'left the game' });
    syncChips($('w-chips'), true);
    syncChips($('c-chips'), true);
    renderTiles();
    if (isLive(win)) drawTimeline();
    if (name === current) { renderProfile(); renderModelNote(); }
  }, 30000); // not often: the log is mostly what players do
  // and the minutes pass: the live chart and the numbers that count time move on
  let minute = now();
  setInterval(() => {
    if (document.hidden || minute === now()) return;
    minute = now();
    renderTiles();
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
    addEventListener('resize', () => { if (marked) place(marked); });
    document.fonts?.ready.then(() => { if (marked) place(marked); });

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
      // the small cards drop in; the week fills in day by day, the table's bars grow, the password is typed
      const more = $('more');
      arrive(more, () => {
        more.classList.add('in');
        rollAll($('m-fights'), 'td.num', 40);
        const pass = document.querySelector('.home-pass'), dots = pass.firstChild, all = dots.data;
        dots.data = '';
        [...all].forEach((_, i) => setTimeout(() => { dots.data = all.slice(0, i + 1); }, 700 + i * 110));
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

    // The header: the Activity page's, with the server's icon behind it (or the night sky without one).
    function header(address, d) {
      const state = !d ? 'paused' : d.online ? 'up' : 'down';
      const said = !d ? L('Pinging…') : d.online ? L('Online') : L('Offline');
      const hero = h('section', { class: 'card about-card st-hero', 'data-bg': d?.icon ? 'art' : 'night' },
        h('span', { class: 'about-art', 'aria-hidden': 'true' }),
        d?.icon ? h('img', { class: 'about-icon', src: d.icon, alt: '', width: 128, height: 128 }) : h('span', { class: 'about-icon st-icon-none', 'aria-hidden': 'true' }),
        h('div', { class: 'about-text' },
          h('div', { class: 'st-hero-top' },
            h('span', { class: 'live', 'data-state': state }, h('span', { class: 'dot' }), h('span', { text: said })),
            d?.checked_at ? h('span', { class: 'st-checked', text: L('Checked at {time}', { time: new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' }).format(d.checked_at) }) }) : null),
          h('h3', { class: 'about-name', 'data-l10n-skip': true, text: address }),
          !d ? null : d.online ? motdText(d.motd.raw || d.motd.clean) : h('p', { class: 'about-desc', text: L('Can’t connect to server') })));
      if (d?.icon) hero.style.setProperty('--art', `url("${d.icon}")`);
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
        box.append(
          h('h3', { class: 'st-sub' }, ...(!st.data_start ? [L('Recorded by mcstats')]
            : L('Recorded by mcstats since {date}', { date: '\u0000' }).split('\u0000').flatMap((part, k) => (k
              ? [h('span', { text: new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' }).format(st.data_start * 1000) }), part] : [part])))),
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
      out.replaceChildren(header(body.address, d), onMcstats(body.mcstats), ...pinged(d, body.address, mine?.slug), mine ? recorded(mine) : '');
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
