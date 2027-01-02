// /internal/analytics and /internal/github: the site's own numbers, for those who run it (src/site/internal.js serves this file to
// nobody else).
// Everything comes from GET /api/site-analytics/data and is drawn here; the census of the servers is refreshed
// a batch at a time with POST /api/site-analytics/census. The GitHub tab is the other half: who has been
// committing to the repository, read from GitHub by the browser ("GitHub", below). Charts are drawn as SVG on the panel, as everywhere
// on the site (DESIGN.md, "Charts"): the accent for the main series, blue for a second one, a dashed line in
// --ink-2 for a baseline, gridlines in --grid and a tooltip on hover.
(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const SVG = 'http://www.w3.org/2000/svg';
  const main = $('#sa-main');

  // ---------- small helpers ----------
  const h = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat(Infinity).filter((x) => x != null && x !== false).map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : x)));
    return e;
  };
  const s = (tag, attrs = {}) => {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
    return e;
  };
  async function api(path, body) {
    const res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(out.error || `Something went wrong (HTTP ${res.status}).`);
      err.field = out.field;
      throw err;
    }
    return out;
  }
  const fmt = (n) => (n == null || Number.isNaN(n) ? '–' : Math.round(n).toLocaleString('en-US'));
  const pct = (n, of) => (of > 0 ? `${Math.round((n / of) * 1000) / 10}%` : '–');
  const plus = (n) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '±0');
  const store = {
    get(k, d) { try { return localStorage.getItem(`sa-${k}`) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(`sa-${k}`, v); } catch { /* fine */ } },
  };

  // ---------- days ----------
  const iso = (d) => d.toISOString().slice(0, 10);
  const addDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const addMonths = (day, n) => { const d = new Date(`${day.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return iso(d); };
  const weekStart = (day) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return iso(d); };
  const monthStart = (day) => `${day.slice(0, 7)}-01`;
  function daysFrom(from, to) {
    const out = [];
    for (let d = from; d <= to && out.length < 4000; d = addDays(d, 1)) out.push(d);
    return out;
  }
  const dayLabel = (day, long = false) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', long
    ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }
    : { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const monthLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  // the day of a moment (unix seconds) in the analytics' time zone, as the server counts it
  const tsDay = (ts) => {
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: D?.tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(new Date(ts * 1000)).map((x) => [x.type, x.value]));
      return `${p.year}-${p.month}-${p.day}`;
    } catch {
      return new Date(ts * 1000).toISOString().slice(0, 10);
    }
  };
  const ago = (ts) => {
    const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
    if (s < 90) return 'just now';
    if (s < 5400) return `${Math.round(s / 60)} min ago`;
    if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} days ago`;
  };

  // ---------- theme switch (as on the site's other pages) ----------
  const toggle = $('#theme-toggle');
  if (toggle) {
    const sync = () => toggle.setAttribute('aria-checked', String(document.documentElement.dataset.theme === 'dark'));
    sync();
    toggle.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('theme', next); } catch {}
      sync();
      redrawAll();
    });
  }

  // ---------- tooltip ----------
  const tip = h('div', { class: 'tooltip', role: 'status', hidden: true });
  document.body.append(tip);
  function showTip(x, y, content) {
    tip.replaceChildren(...[content].flat().filter((x) => x != null));
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = x + 14, top = y + 14;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > innerHeight - 8) top = y - r.height - 14;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${Math.max(8, top)}px`;
  }
  const hideTip = () => { tip.hidden = true; };
  const tipRow = (label, value, color, kind = 'bar') => h('div', { class: 'sa-tip-row' },
    h('span', {}, color ? h('i', { class: `sa-key ${kind}`, style: kind === 'dash' ? '' : `background:${color}` }) : null, label),
    h('b', { text: value }));

  // ---------- charts ----------
  // spec: { days: [labels], series: [{ label, color, values, kind: 'bar' | 'line' | 'step', dash }], tip(i) → nodes,
  //         height, short, xLabel(day), cap }. Bars stack in the order given; lines are drawn over them.
  // With a `cap` the axis never goes past it: a taller bar stops there, and the top label gets a “+”.
  const charts = new Set();
  const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
  // The axis for counts: whole steps of 1, 2 or 5 × 10ⁿ, three to five of them, the top at or above the data.
  function scaleFor(top) {
    if (!(top > 0)) return { max: 4, step: 1 };
    const raw = top / 4;
    const p = 10 ** Math.floor(Math.log10(raw));
    const step = Math.max(1, [1, 2, 5, 10].map((m) => m * p).find((x) => x >= raw));
    return { max: Math.max(step, Math.ceil(top / step) * step), step };
  }
  function chart(spec) {
    const box = h('div', { class: `sa-chart${spec.short ? ' short' : ''}` });
    const wrap = h('div', {}, spec.legend ?? legend(spec.series), box);
    const draw = () => drawChart(box, spec);
    box._draw = draw;
    // how much of each color is in it, for the page's pixels (internalpixels.js): all its bars, or where each line ends
    box.mcsMix = () => spec.series.filter((x) => !x.dash).map((x) => [x.color, x.kind === 'bar' ? x.values.reduce((a, v) => a + (v || 0), 0) : (x.raw ?? x.values).findLast((v) => v != null) ?? 0]);
    charts.add(box);
    new ResizeObserver(() => draw()).observe(box);
    return wrap;
  }
  function legend(series) {
    if (series.length < 2) return null;
    return h('div', { class: 'sa-legend' }, series.map((x) => h('span', {},
      h('i', { class: `sa-key${x.dash ? ' dash' : x.kind === 'bar' ? '' : ' line'}`, style: x.dash ? '' : `background:${x.color}` }), x.label)));
  }
  function redrawAll() {
    for (const c of charts) {
      if (!c.isConnected) charts.delete(c);
      else c._draw();
    }
  }
  function drawChart(box, spec) {
    const W = box.clientWidth;
    const H = box.clientHeight;
    if (!W || !H) return;
    const n = spec.days.length;
    const padL = 40, padR = 6, padT = 6, padB = 22;
    const pw = Math.max(10, W - padL - padR), ph = Math.max(10, H - padT - padB);
    const bars = spec.series.filter((x) => x.kind === 'bar');
    const lines = spec.series.filter((x) => x.kind !== 'bar');
    let top = 0;
    for (let i = 0; i < n; i++) {
      top = Math.max(top, bars.reduce((a, x) => a + (x.values[i] || 0), 0));
      for (const l of lines) top = Math.max(top, l.values[i] ?? 0);
    }
    let { max: yMax, step } = scaleFor(top);
    if (spec.percent) { yMax = 100; step = 25; }
    if (spec.cap && yMax > spec.cap) { yMax = spec.cap; step = scaleFor(spec.cap).step; }
    const over = top > yMax; // only when it's capped
    const y = (v) => padT + ph - (v / yMax) * ph;
    const band = pw / Math.max(1, n);
    const cx = (i) => padL + band * i + band / 2;
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': spec.label || '' });

    // grid and y labels
    for (let v = 0; v <= yMax + 1e-9; v += step) {
      const yy = Math.round(y(v)) + 0.5;
      svg.append(s('line', { x1: padL, x2: W - padR, y1: yy, y2: yy, stroke: v === 0 ? css('--axis') : css('--grid'), 'stroke-width': 1 }));
      const t = s('text', { x: padL - 6, y: yy + 3.5, 'text-anchor': 'end' });
      t.textContent = (v >= 10000 ? `${Math.round(v / 1000)}k` : v.toLocaleString('en-US')) + (over && v === yMax ? '+' : spec.percent ? '%' : '');
      svg.append(t);
    }
    // x labels: about one per 70px, on whole steps
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 70))));
    for (let i = 0; i < n; i += every) {
      const t = s('text', { x: cx(i), y: H - 6, 'text-anchor': 'middle' });
      t.textContent = (spec.xLabel || dayLabel)(spec.days[i]);
      svg.append(t);
    }
    // bars, stacked, with a 2px gap between neighbours when there's room
    const gap = band > 6 ? 2 : band > 3 ? 1 : 0;
    const bw = Math.max(1, band - gap);
    for (let i = 0; i < n; i++) {
      let base = 0;
      for (const b of bars) {
        const v = Math.min(b.values[i] || 0, yMax - base); // what fits under the cap
        if (v <= 0) continue;
        const y1 = y(base + v), y0 = y(base);
        svg.append(s('rect', { x: padL + band * i + gap / 2, y: y1, width: bw, height: Math.max(1, y0 - y1 - (base > 0 ? 2 : 0)), fill: b.color }));
        base += v;
      }
    }
    // areas, one on top of another: each from the one under it (base) up to its own line (values)
    for (const a of lines.filter((l) => l.kind === 'area')) {
      const xs = n === 1 ? [[padL, 0], [W - padR, 0]] : a.values.map((_, i) => [cx(i), i]).filter(([, i]) => a.values[i] != null);
      if (!xs.length || a.values[xs[0][1]] == null) continue;
      const at = (list) => list.map(([px, i, v]) => `${px},${y(v ?? a.values[i])}`).join('L');
      svg.append(s('path', { d: `M${at(xs)}L${at(xs.map(([px, i]) => [px, i, a.base[i]]).reverse())}Z`, fill: a.color, 'fill-opacity': 0.28 }));
    }
    // lines
    for (const l of lines) {
      let d = '';
      let prev = null;
      for (let i = 0; i < n; i++) {
        const v = l.values[i];
        if (v == null) { prev = null; continue; }
        const px = cx(i), py = y(v);
        if (prev == null) d += `M${n === 1 ? padL : px},${py}`;
        else if (l.kind === 'step') d += `H${px - band / 2}V${py}H${px}`;
        else d += `L${px},${py}`;
        if (n === 1) d += `H${W - padR}`;
        prev = v;
      }
      if (l.kind === 'step' && prev != null) d += `H${W - padR}`;
      if (d) svg.append(s('path', { d, fill: 'none', stroke: l.dash ? css('--ink-2') : l.color, 'stroke-width': 2, 'stroke-dasharray': l.dash ? '5 4' : null, 'stroke-linejoin': 'round' }));
    }
    // hover: a guide, the round markers on the lines, and the tooltip
    const guide = s('line', { y1: padT, y2: padT + ph, stroke: css('--axis'), 'stroke-width': 1, visibility: 'hidden' });
    const marks = lines.filter((l) => !l.dash).map((l) => s('circle', { r: 4, fill: l.color, stroke: css('--surface'), 'stroke-width': 2, visibility: 'hidden' }));
    svg.append(guide, ...marks);
    const hit = s('rect', { x: padL, y: 0, width: pw, height: H, fill: 'transparent' });
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(n - 1, Math.floor((ev.clientX - r.left - padL) / band)));
      guide.setAttribute('x1', cx(i)); guide.setAttribute('x2', cx(i)); guide.setAttribute('visibility', 'visible');
      lines.filter((l) => !l.dash).forEach((l, k) => {
        const v = l.values[i];
        marks[k].setAttribute('visibility', v == null ? 'hidden' : 'visible');
        if (v != null) { marks[k].setAttribute('cx', cx(i)); marks[k].setAttribute('cy', y(v)); }
      });
      showTip(ev.clientX, ev.clientY, spec.tip(i));
    };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', () => { hideTip(); guide.setAttribute('visibility', 'hidden'); marks.forEach((m) => m.setAttribute('visibility', 'hidden')); });
    svg.append(hit);
    box.replaceChildren(svg);
    if (spec.empty) box.append(h('div', { class: 'sa-empty', text: spec.empty }));
  }

  // Labelled horizontal bars: rows [{ label, small, value, alt, note }], each as a share of `of` (or of the largest).
  function hbars(rows, { of = null, showPct = true } = {}) {
    const max = Math.max(1, ...rows.map((r) => r.value || 0));
    const whole = of ?? rows.reduce((a, r) => a + (r.value || 0), 0);
    return h('div', { class: 'sa-hbars' }, rows.map((r) => [
      h('span', { class: 'l', title: r.title || null }, r.label, r.small ? h('small', { text: r.small }) : null),
      h('span', { class: 't' }, h('i', { class: `${r.value ? '' : 'zero'}${r.alt ? ' alt' : ''}`, style: `width:${((r.value || 0) / (of ?? max)) * 100}%` })),
      h('span', { class: 'v', text: fmt(r.value) }),
      showPct ? h('span', { class: 'p', text: pct(r.value || 0, whole) }) : h('span', {}),
      r.note ? h('span', { class: 'd', text: r.note }) : null,
    ]));
  }

  const tile = (label, value, sub, title, cls) => h('div', { class: cls ? `tile ${cls}` : 'tile', title: title || null },
    h('div', { class: 'tile-label', text: label }),
    h('div', { class: 'tile-value', text: value }),
    sub ? h('div', { class: 'tile-sub' }, sub) : null);
  const card = (title, sub, ...body) => h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: title }), sub ? h('div', { class: 'card-sub' }, sub) : null)),
    ...body);
  function seg(options, value, onPick, label) {
    const el = h('div', { class: 'seg', role: 'group', 'aria-label': label });
    for (const [v, text] of options) {
      el.append(h('button', { type: 'button', 'aria-pressed': String(String(v) === String(value)), text, onclick: () => onPick(v) }));
    }
    return el;
  }

  // ---------- state ----------
  let D = null;
  let loadedAt = 0;
  const RANGES = [['30', '30d'], ['90', '90d'], ['365', '1y'], ['all', 'All']];
  const view = {
    range: store.get('range', '90'),
    growth: { accounts: store.get('growth-accounts', 'total'), servers: store.get('growth-servers', 'total') },
    split: store.get('servers-split', '1') !== '0', // the Servers chart by whether they're active, and as shares of them all
    share: store.get('servers-share', '0') === '1',
    stack: String(store.get('servers-stack', '')).split(','), // bottom first (stackOrder)
    devices: store.get('devices', 'd'),
    theme: store.get('theme-period', 'm'),
    window: store.get('people-window', '30'),
    setup: store.get('setup-made', 'all'), // "Where setup stops": servers made in the last 7 or 30 days, or all
    tab: document.body.dataset.tab === 'github' ? 'github' : 'site', // which of the two pages this is
    commits: store.get('commits', 'd'),
    committed: store.get('committed', 'people'), // "Who committed": people or agents
    jars: false, // the list of downloads by jar, folded away until it's opened
  };
  let census = { running: false, text: '' };

  // counters: metric|day -> n
  let C = new Map();
  const cnt = (metric, day) => C.get(`${metric}|${day}`) || 0;
  let dlByDay = new Map(); // day -> { web, cli }
  let dlByFile = new Map(); // file -> { web, cli }
  let snapByDay = new Map();

  function index() {
    C = new Map(D.counts.map(([day, m, n]) => [`${m}|${day}`, n]));
    dlByDay = new Map();
    dlByFile = new Map();
    for (const [day, m, n] of D.downloads) {
      const [, kind, file] = m.split(':');
      const k = kind === 'web' ? 'web' : 'cli';
      if (!dlByDay.has(day)) dlByDay.set(day, { web: 0, cli: 0 });
      dlByDay.get(day)[k] += n;
      if (!dlByFile.has(file)) dlByFile.set(file, { web: 0, cli: 0 });
      dlByFile.get(file)[k] += n;
    }
    snapByDay = new Map(D.snapshots);
  }

  // The first day anything was recorded, for "All".
  function firstDay() {
    const firsts = [D.history.accounts[0]?.[0], D.history.servers[0]?.[0], D.counts[0]?.[0], D.downloads[0]?.[0], D.snapshots[0]?.[0]].filter(Boolean);
    return firsts.length ? firsts.sort()[0] : D.today;
  }
  function rangeDays() {
    // "All" from the first day anything was recorded (at least a week, so a new site still draws a chart)
    const from = view.range === 'all' ? [firstDay(), addDays(D.today, -6)].sort()[0] : addDays(D.today, -(Number(view.range) - 1));
    return daysFrom(from, D.today);
  }
  const rangeName = () => (view.range === 'all' ? 'all time' : view.range === '365' ? 'the last year' : `the last ${view.range} days`);

  // Totals by day from "new on day" pairs: values for each of `days`, counting everything before them too.
  function cumulative(pairs, days) {
    const out = [];
    let i = 0, total = 0;
    for (const day of days) {
      while (i < pairs.length && pairs[i][0] <= day) total += pairs[i++][1];
      out.push(total);
    }
    return out;
  }
  const newIn = (pairs, from) => pairs.filter(([d]) => d >= from).reduce((a, [, n]) => a + n, 0);

  // The baseline in force on a day: the latest one from on or before it (one with no date counts from the start).
  function baselineFn(metric) {
    const list = D.baselines.filter((b) => b.metric === metric)
      .map((b) => ({ ...b, k: b.from_day || '' }))
      .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.set_at - b.set_at));
    return (day) => {
      let v = null;
      for (const b of list) if (b.k <= day) v = b.value;
      return v;
    };
  }

  // People, estimated for one period: active accounts, plus devices that were never signed in, divided by how
  // many devices a signed-in person tends to use. Devices from browsers asking not to be tracked aren't in it.
  // Active accounts reach back before devices were counted (past sign-ins, directory-migrations/0007), and for the
  // current day, week and month the accounts' own last-seen days say exactly how many: the larger of the two.
  function people(kind, day) {
    const all = cnt(`dev:a:${kind}`, day);
    const signed = cnt(`dev:s:${kind}`, day);
    const anon = Math.max(0, all - signed);
    const current = day === D.periods[kind];
    const accounts = Math.max(cnt(`acct:${kind}`, day), current ? D.totals.accounts_active[kind] || 0 : 0);
    const perPerson = accounts > 0 && signed > 0 ? Math.max(1, signed / accounts) : 1;
    return { all, signed, anon, accounts, perPerson, est: accounts + anon / perPerson, dash: cnt(`dev:b:${kind}`, day), fresh: kind === 'd' ? cnt('dev:new', day) : null };
  }

  // The first day devices were counted (when this was deployed), or null before any were.
  function devSince() {
    let first = null;
    for (const [day, m] of D.counts) if (m === 'dev:a:d' && (!first || day < first)) first = day;
    return first;
  }
  // Whether device counting began partway through the period starting `day` (so its device numbers are low).
  function partial(kind, day) {
    const since = devSince();
    if (!since) return true;
    const end = kind === 'd' ? day : kind === 'w' ? addDays(day, 6) : addDays(addMonths(day, 1), -1);
    return since > day && since <= end ? since : since > end;
  }

  // The periods the People and Devices tiles can show. The last 7 and 30 days count each device once however many
  // of those days it visited, worked out from how long it had been away on each visit (gap:<a|s>:<days>,
  // src/site/siteanalytics.js). Days are the site analytics' time zone's, so "Today" rather than "the last 24 hours".
  const WINDOWS = [
    ['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'],
    ['w', 'This week'], ['m', 'This month'], ['lm', 'Last month'],
  ];
  const windowName = (w) => (WINDOWS.find(([k]) => k === w) || WINDOWS[2])[1];

  // Devices seen at least once from `from` to `to` (today unless given), counted from the away-gaps on the days from `covered` on: on each
  // of those days, the visits whose browser had been away long enough that its last visit was before `from`, so it
  // isn't counted twice in the window.
  function gapDevices(kind, from, covered, to = D.periods.d) {
    let total = 0;
    for (let day = covered; day <= to; day = addDays(day, 1)) {
      const j = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000);
      for (let g = j + 1; g <= 31; g++) total += cnt(`gap:${kind}:${g}`, day);
    }
    return total;
  }
  // The first day the away-gaps were counted, or null before any were.
  function gapSince() {
    let first = null;
    for (const [day, m] of D.counts) if (m.startsWith('gap:a:') && (!first || day < first)) first = day;
    return first;
  }
  // Devices seen from `from` to `to`, before the away-gaps were counted, from the day, week and month counters: the
  // span is covered with the biggest periods that fit (counting only from when devices were counted at all), and
  // their counts added up. A device seen in two of those periods is counted in both, so it's an estimate, a little
  // high. `pieces` says how many periods it took (1 means exact).
  function counterDevices(kind, from, to) {
    const since = devSince();
    if (!since || from > to) return { n: 0, pieces: 0 };
    let n = 0;
    let pieces = 0;
    let day = from < since ? since : from;
    while (day <= to) {
      const m = monthStart(day);
      const mEnd = addDays(addMonths(m, 1), -1);
      const w = weekStart(day);
      const wEnd = addDays(w, 6);
      const startOf = (p) => (p < since ? since : p);
      // a period still going (it ends after today) holds only the days up to today
      const endOf = (e) => (e > D.periods.d ? D.periods.d : e);
      if (startOf(m) === day && endOf(mEnd) <= to) { n += cnt(`dev:${kind}:m`, m); day = addDays(mEnd, 1); }
      else if (startOf(w) === day && endOf(wEnd) <= to) { n += cnt(`dev:${kind}:w`, w); day = addDays(wEnd, 1); }
      else { n += cnt(`dev:${kind}:d`, day); day = addDays(day, 1); }
      pieces += 1;
    }
    return { n, pieces };
  }
  // Devices seen in the last `n` days, today included: exact from the away-gaps once they cover the whole window;
  // until then (they began on the day of `gapSince`, partway through it, so they count from the next day) the days
  // before are filled in from the other counters. { n, estimated, exactFrom: the first day it's exact }.
  function rollingDevices(kind, n) {
    const from = addDays(D.periods.d, -(n - 1));
    const first = gapSince();
    const covered = first ? addDays(first, 1) : addDays(D.periods.d, 1);
    if (covered <= from) return { n: gapDevices(kind, from, from), estimated: false };
    const before = counterDevices(kind, from, addDays(covered, -1));
    return { n: before.n + gapDevices(kind, from, covered), estimated: before.pieces > 1, exactFrom: addDays(covered, n - 1) };
  }

  // People and devices for one of WINDOWS: what people() gives, plus `since` (the day counting began, when that's
  // inside the window, so its numbers are low), `estimated` and `exactFrom` (while the last 7 or 30 days are
  // partly filled in from other counters) and `about` (the window in words, for the tiles' notes).
  function peopleIn(w) {
    const P = D.periods;
    if (w === '1') return { ...people('d', P.d), since: partialDay('d', P.d), about: 'today' };
    if (w === 'w') return { ...people('w', P.w), since: partialDay('w', P.w), about: 'this week (since Monday)' };
    if (w === 'm') return { ...people('m', P.m), since: partialDay('m', P.m), about: 'this calendar month' };
    if (w === 'lm') { const m = addMonths(P.m, -1); return { ...people('m', m), since: partialDay('m', m), about: 'last calendar month' }; }
    const n = w === '7' ? 7 : 30;
    const a = rollingDevices('a', n);
    const s = rollingDevices('s', n);
    const all = a.n;
    const signed = Math.min(all, s.n);
    const anon = Math.max(0, all - signed);
    const accounts = D.totals.accounts_active[`r${n}`] || 0;
    const perPerson = accounts > 0 && signed > 0 ? Math.max(1, signed / accounts) : 1;
    const start = addDays(P.d, -(n - 1));
    const since = devSince();
    return {
      all, signed, anon, accounts, perPerson, est: accounts + anon / perPerson,
      since: !since || since > start ? since || P.d : null,
      estimated: a.estimated, exactFrom: a.exactFrom, about: `the last ${n} days`,
    };
  }
  // About how many people were seen in the 7 days ending with `to`, for the Growth tile. Devices are exact, from the away-gaps;
  // active accounts are what that day's snapshot said of its last 7 days. Null when either doesn't reach that far back.
  function weekSeen(to) {
    const from = addDays(to, -6);
    const first = gapSince();
    const accounts = snapByDay.get(to)?.accounts_active?.r7;
    if (!first || first >= from || accounts == null) return null;
    const all = gapDevices('a', from, from, to);
    const signed = Math.min(all, gapDevices('s', from, from, to));
    const perPerson = accounts > 0 && signed > 0 ? Math.max(1, signed / accounts) : 1;
    return Math.round(accounts + (all - signed) / perPerson);
  }
  // The day device counting began, when that's partway through the period (else null).
  function partialDay(kind, day) {
    const part = partial(kind, day);
    return typeof part === 'string' ? part : null;
  }

  // ---------- load ----------
  async function load() {
    try {
      if (view.tab === 'github') { // (needs only which day it is, and may be all this account has)
        D = await api('/api/site-analytics/days');
        render();
        return;
      }
      D = await api('/api/site-analytics/data');
      loadedAt = Date.now();
      index();
      render();
      const c = D.totals.census;
      // servers never asked, or the oldest answer more than 6 hours old: ask those now
      if (!census.running && (c.missing > 0 || (c.oldest && D.now - c.oldest > 6 * 3600))) runCensus(D.now - 6 * 3600, false);
      // or some that answered before they said everything the Growth section shows: ask everyone, once (one may not be able to answer)
      else if (!census.running && (D.totals.week.missing > 0 || D.totals.different.missing > 0) && !askedWeeks) { askedWeeks = true; runCensus(D.now, false); }
    } catch (err) {
      main.replaceChildren(card(view.tab === 'github' ? 'GitHub stats' : 'Site analytics', null, h('p', { class: 'sa-err', text: err.message })));
    }
  }

  let askedWeeks = false;
  // Asks the servers again, a batch per request, until every census is newer than `since`.
  async function runCensus(since, discordToo = true) {
    if (census.running) return;
    census = { running: true, text: 'Asking servers…' };
    paintCensus();
    let asked = 0;
    try {
      for (let k = 0; k < 200; k++) {
        const r = await api('/api/site-analytics/census', { since, discord: discordToo && k === 0 });
        asked += r.asked;
        census.text = `Asked ${fmt(asked)} server${asked === 1 ? '' : 's'}${r.left ? `, ${fmt(r.left)} to go` : ''}…`;
        paintCensus();
        if (!r.left || !r.asked || r.asked === r.failed) break;
      }
      census = { running: false, text: '' };
      await load();
    } catch (err) {
      census = { running: false, text: err.message };
      paintCensus();
    }
  }
  function paintCensus() {
    const el = $('#sa-census');
    if (el) el.replaceChildren(...censusLine());
  }
  function censusLine() {
    const c = D.totals.census;
    const btn = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Refresh', disabled: census.running || null,
      title: 'Ask every server for its numbers again', onclick: () => runCensus(Math.floor(D.now + (Date.now() - loadedAt) / 1000)) });
    if (census.text) return [h('span', { class: 'sa-progress', text: census.text }), census.running ? null : btn];
    const parts = [`Servers counted ${c.oldest ? ago(c.oldest) : 'never'}`];
    if (c.missing) parts.push(`${fmt(c.missing)} not yet`);
    if (c.failed) parts.push(`${fmt(c.failed)} didn’t answer`);
    return [h('span', { text: parts.join(' · ') }), btn];
  }

  // ---------- GitHub: the other half of the page ----------
  // Who has been committing to the repository and when. It's public, so this browser asks GitHub itself, with no
  // token: GitHub allows 60 requests an hour from one address, and one request reads 100 commits. What was read is
  // kept in this browser, so opening the page again only asks for the newest commits; once a week it reads them all
  // again, in case history was rewritten. A commit belongs to its author, and agents that commit as themselves are left
  // out; only "Who committed" set to Agents counts them, and the agents named as co-authors.
  const REPO = 'EmptyConsole/mcstats.live';
  const GH_PAGES = 40; // at most 4,000 commits in one go, to stay inside GitHub's hourly allowance
  const GH_FRESH = 5 * 60; // seconds a reading is good for without asking again
  const AGENT_LOGINS = new Set(['claude', 'cursoragent', 'copilot', 'codex', 'openai-codex', 'devin-ai-integration', 'google-labs-jules', 'gemini-code-assist']);
  const isAgent = (c) => {
    const login = (c.author?.login || '').toLowerCase();
    if (login) return c.author.type === 'Bot' || login.endsWith('[bot]') || AGENT_LOGINS.has(login);
    // no GitHub account behind the commit: go by the name and address it was made with
    const { name = '', email = '' } = c.commit.author || {};
    return /\[bot\]$|^(claude|cursor|copilot|codex|devin|gemini|jules)\b/i.test(name) || /@anthropic\.com$|@cursor\.com$/i.test(email);
  };
  // The agent a commit was made with: 'Claude', 'Cursor', 'Other' for any other agent, or '' when a person made it alone.
  // It's the author when an agent committed as itself, otherwise the first agent among the message's co-authors.
  const AGENT_SIGNS = [
    ['Claude', /^claude\b|@anthropic\.com$/i],
    ['Cursor', /^cursor(agent)?\b|@cursor\.com$/i],
  ];
  const CO_AGENT = /@(anthropic|cursor|openai)\.com$|\[bot\]@|\+(copilot|codex|devin-ai-integration|google-labs-jules|gemini-code-assist)@users\.noreply\.github\.com$/i;
  const agentOf = (c) => {
    const named = (...signs) => AGENT_SIGNS.find(([, re]) => signs.some((x) => x && re.test(x)))?.[0] || 'Other';
    if (isAgent(c)) return named(c.author?.login, c.commit.author?.name, c.commit.author?.email);
    for (const [, name, email] of (c.commit.message || '').matchAll(/^co-authored-by:\s*(.*?)\s*<([^>\n]+)>\s*$/gim)) {
      // by the address, as a person can be called Claude too
      if (CO_AGENT.test(email)) return named(name, email);
    }
    return '';
  };
  // { at, full, truncated, repo: { stars, forks }, commits: [[sha, who, written, committed, by an agent itself, agent used]] },
  // times in unix seconds
  let G = null;
  let gh = { running: false, error: '' };
  try {
    const kept = JSON.parse(store.get('github', 'null'));
    // one kept from before the agent used was noted is read again
    if (kept?.repo && Array.isArray(kept.commits) && kept.commits.every((c) => c.length === 6)) G = kept;
  } catch { /* read it again */ }

  async function ghGet(path) {
    const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (res.ok) return res;
    if ((res.status === 403 || res.status === 429) && res.headers.get('X-RateLimit-Remaining') === '0') {
      const min = Math.max(1, Math.ceil((Number(res.headers.get('X-RateLimit-Reset')) - Date.now() / 1000) / 60)) || 60;
      throw new Error(`GitHub allows 60 requests an hour from one address, and they’re used up. Try again in ${min} min.`);
    }
    throw new Error(`GitHub didn’t answer (HTTP ${res.status}).`);
  }

  async function loadGithub(force = false) {
    const t = Math.floor(Date.now() / 1000);
    if (gh.running || (!force && G && t - G.at < GH_FRESH)) return;
    gh = { running: true, error: '' };
    paintGh();
    try {
      const repo = await (await ghGet('')).json();
      const again = !G || t - G.full > 7 * 86400;
      // asked for again from three days before the newest one known: a commit can be pushed after a later one
      const since = again ? '' : `&since=${new Date((Math.max(0, ...G.commits.map((c) => c[3])) - 3 * 86400) * 1000).toISOString()}`;
      const secs = (d) => Math.floor(Date.parse(d) / 1000);
      const seen = new Map(again ? [] : G.commits.map((c) => [c[0], c]));
      let more = true;
      for (let page = 1; more && page <= GH_PAGES; page++) {
        const res = await ghGet(`/commits?per_page=100&page=${page}${since}`);
        for (const c of await res.json()) {
          const sha = c.sha.slice(0, 12);
          seen.set(sha, [sha, c.author?.login || c.commit.author.name, secs(c.commit.author.date), secs(c.commit.committer.date), isAgent(c) ? 1 : 0, agentOf(c)]);
        }
        more = /rel="next"/.test(res.headers.get('Link') || '');
      }
      G = {
        at: t, full: again ? t : G.full, truncated: again ? more : G.truncated,
        repo: { stars: repo.stargazers_count, forks: repo.forks_count },
        commits: [...seen.values()].sort((a, b) => a[2] - b[2]),
      };
      store.set('github', JSON.stringify(G));
      gh = { running: false, error: '' };
    } catch (err) {
      gh = { running: false, error: err instanceof TypeError ? 'Couldn’t reach GitHub.' : err.message };
    }
    if (view.tab === 'github' && D) render();
  }
  function paintGh() {
    const el = $('#sa-gh');
    if (el) el.replaceChildren(...ghLine().filter(Boolean));
  }
  function ghLine() {
    if (gh.running) return [h('span', { class: 'sa-progress', text: 'Reading commits from GitHub…' })];
    return [
      h('a', { href: `https://github.com/${REPO}`, target: '_blank', rel: 'noopener', text: REPO }),
      G ? h('span', { text: `read ${ago(G.at)}` }) : null,
      gh.error ? h('span', { class: 'sa-gh-err', text: gh.error }) : null,
      h('button', { type: 'button', class: 'btn btn-quiet', text: 'Refresh', title: 'Ask GitHub for the newest commits', onclick: () => loadGithub(true) }),
    ];
  }

  // Every commit with its day, hour and weekday in the analytics' time zone; `own` is one an agent made as itself.
  function ghCommits() {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: D.tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
    return G.commits.map(([, who, ts, , own, agent]) => {
      const p = Object.fromEntries(f.formatToParts(new Date(ts * 1000)).map((x) => [x.type, x.value]));
      const day = `${p.year}-${p.month}-${p.day}`;
      return { who, ts, own: !!own, agent, day, hour: Number(p.hour), weekday: (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7 };
    });
  }

  // Each person's own colour, by GitHub login, whatever range is picked. Anyone not named here is "Others", in grey:
  // more colours than these can't be told apart by everyone (DESIGN.md, "Site analytics").
  const GH_COLORS = { automagicle: 'var(--sa-orange)', ShyGuyGameDev: 'var(--sa-purple)', HFang1012: 'var(--sa-yellow)' };
  function ghPeople(all) {
    const people = Object.entries(GH_COLORS).filter(([who]) => all.some((c) => c.who === who))
      .map(([who, color]) => ({ label: who, color, has: (c) => c.who === who }));
    if (all.some((c) => !Object.hasOwn(GH_COLORS, c.who))) people.push({ label: 'Others', color: 'var(--muted)', has: (c) => !Object.hasOwn(GH_COLORS, c.who) });
    return people;
  }

  // The same for the agents commits were made with, with "Human" for those made without one. White, grey and black, whichever the
  // theme, so they're outlined (edge): one of them is always close to the panel's own color.
  const GH_AGENTS = [['Claude', 'Claude', '#fff'], ['Cursor', 'Cursor', '#8a8a8a'], ['Other', 'Other agents', 'var(--sa-2)'], ['', 'Human', '#000']];
  const ghAgents = (every) => GH_AGENTS.filter(([agent]) => every.some((c) => c.agent === agent))
    .map(([agent, label, color]) => ({ label, color, edge: true, has: (c) => c.agent === agent }));

  // A pie of rows [{ label, color, value, edge? }], clockwise from the top, with who's who, their number and share beside it.
  function pie(rows, label) {
    const whole = rows.reduce((a, r) => a + r.value, 0);
    const R = 80;
    const svg = s('svg', { viewBox: '-82 -82 164 164', role: 'img', 'aria-label': `${label}: ${rows.map((r) => `${r.label} ${pct(r.value, whole)}`).join(', ')}` });
    const at = (share) => `${R * Math.sin(share * 2 * Math.PI)},${-R * Math.cos(share * 2 * Math.PI)}`;
    let from = 0;
    for (const r of rows) {
      if (!r.value) continue;
      const share = r.value / whole;
      const slice = share === 1
        ? s('circle', { r: R, fill: r.color })
        : s('path', { d: `M0,0L${at(from)}A${R},${R} 0 ${share > 0.5 ? 1 : 0} 1 ${at(from + share)}Z`, fill: r.color, stroke: 'var(--surface)', 'stroke-width': 2, 'stroke-linejoin': 'round' });
      const show = (ev) => showTip(ev.clientX, ev.clientY, [tipRow(r.label, `${fmt(r.value)} · ${pct(r.value, whole)}`, r.color, r.edge ? 'edge' : undefined)]);
      slice.addEventListener('pointermove', show);
      slice.addEventListener('pointerdown', show);
      slice.addEventListener('pointerleave', hideTip);
      svg.append(slice);
      from += share;
    }
    if (rows.some((r) => r.edge)) svg.append(s('circle', { r: R + 0.5, fill: 'none', stroke: 'var(--muted)', 'stroke-width': 1, 'pointer-events': 'none' }));
    const box = h('div', { class: 'sa-pie' }, svg, h('table', { class: 'sa-table' }, h('tbody', {}, rows.map((r) => h('tr', {},
      h('td', {}, h('span', { class: 'sa-pie-who' }, h('i', { class: `sa-key${r.edge ? ' edge' : ''}`, style: `background:${r.color}` }), r.label)),
      h('td', { class: 'num', text: fmt(r.value) }), h('td', { class: 'num', text: pct(r.value, whole) }))))));
    box.mcsMix = () => rows.map((r) => [r.color, r.value]); // (as a chart's)
    return box;
  }

  function githubSection() {
    if (!G) return [card('Commits', null, h('p', { class: gh.error ? 'sa-err' : 'sa-note', text: gh.error || 'Reading commits from GitHub…' }))];
    const every = ghCommits();
    const all = every.filter((c) => !c.own); // by people
    if (!all.length) return [card('Commits', null, h('p', { class: 'sa-note', text: 'No commits yet.' }))];
    const first = all.reduce((a, c) => (c.day < a ? c.day : a), D.today);
    const from = view.range === 'all' ? [first, addDays(D.today, -6)].sort()[0] : addDays(D.today, -(Number(view.range) - 1));
    // to the last commit when that's later than today was when the page was opened
    const days = daysFrom(from, [D.today, all[all.length - 1].day].sort()[1]);
    const people = ghPeople(all);
    const mine = all.filter((c) => c.day >= from);
    const empty = mine.length ? null : 'No commits in this range.';

    // a stacked chart: each person's commits under each of `points`, where `of` says which one a commit falls under
    const stacked = (label, points, of, xLabel, when, { short = false, cap = 0 } = {}) => {
      const at = new Map(points.map((p, i) => [p, i]));
      const series = people.map((p) => ({ label: p.label, color: p.color, kind: 'bar', values: points.map(() => 0) }));
      for (const c of mine) series[people.findIndex((p) => p.has(c))].values[at.get(of(c))] += 1;
      return chart({
        label, days: points, series, xLabel, empty, short, cap,
        tip: (i) => [
          h('div', { class: 'sa-tip-day', text: when(points[i]) }),
          ...series.map((x) => tipRow(x.label, fmt(x.values[i]), x.color)),
          series.length > 1 ? tipRow('All', fmt(series.reduce((a, x) => a + x.values[i], 0)), null) : null,
        ].filter(Boolean),
      });
    };

    const perDay = new Map();
    for (const c of mine) perDay.set(c.day, (perDay.get(c.day) || 0) + 1);
    const best = [...perDay].sort((a, b) => b[1] - a[1])[0];
    const last = all[all.length - 1];
    const out = [h('div', { class: 'tiles sa-tiles' },
      tile('Commits', fmt(mine.length), `in ${rangeName()} · ${fmt(all.length)} all time`),
      tile('Busiest day', best ? fmt(best[1]) : '–', best ? `commits on ${dayLabel(best[0], true)}` : 'no commits in this range'),
      tile('Last commit', ago(last.ts), `by ${last.who}`),
      tile('Stars', fmt(G.repo.stars), `${fmt(G.repo.forks)} fork${G.repo.forks === 1 ? '' : 's'}`),
    )];

    const kind = view.commits;
    const bucket = { d: (d) => d, w: weekStart, m: monthStart }[kind] || ((d) => d);
    const name = (d) => (kind === 'w' ? `Week of ${dayLabel(d)}` : kind === 'm' ? monthLabel(d) : dayLabel(d, true));
    const over = card('Commits over time', 'By who wrote them', stacked('Commits over time', [...new Set(days.map(bucket))], (c) => bucket(c.day), kind === 'm' ? monthLabel : dayLabel, name,
      { cap: kind === 'd' ? 30 : 0 })); // so one very busy day doesn't flatten all the others
    $('.card-head', over).append(seg([['d', 'Days'], ['w', 'Weeks'], ['m', 'Months']], kind, (v) => { view.commits = v; store.set('commits', v); render(); }, 'Commits by'));
    out.push(over);

    const totals = people.map((p) => {
      const n = new Map();
      for (const c of all) if (p.has(c)) n.set(c.day, (n.get(c.day) || 0) + 1);
      return { label: p.label, color: p.color, kind: 'line', values: cumulative([...n].sort((a, b) => (a[0] < b[0] ? -1 : 1)), days) };
    });
    const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const hour = (x) => `${String(x).padStart(2, '0')}:00`;
    // by person, or by the agent used, where commits an agent made as itself count too
    const byAgent = view.committed === 'agents';
    const counted = byAgent ? every.filter((c) => c.day >= from) : mine;
    const who = card('Who committed', `${fmt(counted.length)} commits in ${rangeName()}`,
      counted.length ? pie((byAgent ? ghAgents(every) : people).map((p) => ({ label: p.label, color: p.color, edge: p.edge, value: counted.filter(p.has).length })), 'Who committed') : h('p', { class: 'sa-note', text: 'No commits in this range.' }));
    $('.card-head', who).append(seg([['people', 'People'], ['agents', 'Agents']], view.committed, (v) => { view.committed = v; store.set('committed', v); render(); }, 'Who committed, by'));
    out.push(h('div', { class: 'grid2' },
      who,
      card('Total commits', 'Added up, all time', chart({
        label: 'Total commits', days, series: totals,
        tip: (i) => [h('div', { class: 'sa-tip-day', text: dayLabel(days[i], true) }), ...totals.map((x) => tipRow(x.label, fmt(x.values[i]), x.color, 'line'))],
      })),
      card('Day of the week', `Commits in ${rangeName()}`, stacked('Commits by day of the week', WEEK.map((_, i) => i), (c) => c.weekday, (i) => WEEK[i].slice(0, 3), (i) => WEEK[i], { short: true })),
      card('Time of day', `When commits were made, in ${D.tz || 'UTC'} time`, stacked('Commits by hour', Array.from({ length: 24 }, (_, i) => i), (c) => c.hour, hour, (i) => `${hour(i)} to ${hour((i + 1) % 24)}`, { short: true }))));

    const agents = every.length - all.length;
    out.push(h('p', { class: 'sa-note' },
      'Commits on the main branch, by their author and the time they were written. Agents such as Claude are only counted in Who committed, under Agents',
      agents ? ` (${fmt(agents)} commit${agents === 1 ? '' : 's'} by agents themselves left out of the rest)` : '', '. ',
      G.truncated ? `Only the newest ${fmt(GH_PAGES * 100)} commits were read.` : ''));
    return out;
  }

  // ---------- page ----------
  function render() {
    hideTip();
    charts.clear();
    const github = view.tab === 'github';

    const head = h('div', { class: 'sa-head' },
      h('div', {},
        h('h1', { class: 'page-title', text: github ? 'GitHub stats' : 'Site analytics' }),
        h('div', { class: 'sa-head-sub' }, github ? h('span', { id: 'sa-gh' }, ghLine()) : h('span', { id: 'sa-census' }, censusLine()))),
      h('div', { class: 'sa-head-right' },
        seg(RANGES, view.range, (v) => { view.range = String(v); store.set('range', view.range); render(); }, 'Range')));

    if (github) {
      main.replaceChildren(head, ...githubSection());
      return;
    }
    const days = rangeDays();
    const from = days[0];
    main.replaceChildren(...[
      head,
      growthSection(days, from),
      peopleSection(days),
      accountsSection(),
      serversSection(),
      modSection(days, from),
      discordSection(days),
      trendsSection(days),
      settingsSection(),
      privacySection(),
    ].flat());
  }

  // ----- growth: accounts and servers, with their baselines -----
  function growthSection(days, from) {
    const T = D.totals;
    const pick = h('select', { class: 'adm-input', 'aria-label': 'People and devices for' }, WINDOWS.map(([v, text]) => h('option', { value: v, text })));
    pick.value = WINDOWS.some(([k]) => k === view.window) ? view.window : '30';
    pick.addEventListener('change', () => { view.window = pick.value; store.set('people-window', pick.value); render(); });
    const out = [h('div', { class: 'sa-section-row' }, h('h2', { class: 'sa-section', text: 'Growth' }),
      h('label', { class: 'sa-window' }, h('span', { text: 'People and devices for' }), pick))];
    out.push(h('p', { class: 'sa-note sa-lead' }, h('b', { text: 'These six boxes compare the last 7 days with the 7 days before those.' }),
      ' Players and servers are counted up to now, so their weeks start and end partway through a day. Page views, accounts and people are kept by the day, so theirs are the last 7 finished days, without today.'),
    h('div', { class: 'tiles sa-tiles two' },
      weekTile('Minecraft players seen', T.week.players, 'Players who were on a server in the 7 days, added up across servers (someone on two servers counts twice).'),
      differentTile(),
      weekTile('Active servers', T.week.servers, 'Servers with at least one player on in the 7 days.'),
      viewsTile(),
      accountsTile(),
      peopleTile()));
    const tiles = h('div', { class: 'tiles sa-tiles' });
    const p = peopleIn(view.window);
    const wName = windowName(view.window);
    for (const metric of ['accounts', 'servers']) {
      const total = T[metric];
      const base = baselineFn(metric)(D.today);
      const added = newIn(D.history[metric], from);
      tiles.append(tile(metric === 'accounts' ? 'Accounts, all time' : 'Servers, all time', fmt(total),
        [base != null ? h('b', { text: `${fmt(Math.max(0, total - base))} above baseline` }) : null, base != null ? ' · ' : '', `${plus(added)} in ${rangeName()}`],
        base != null ? `Baseline ${fmt(base)} (set below)` : null));
    }
    tiles.append(
      tile(`People, est. · ${wName}`, p.all || p.accounts ? `≈${fmt(p.est)}` : '–', [h('b', { text: `${fmt(p.accounts)} active accounts` }), ` + ${fmt(p.anon)} devices never signed in`],
        `Accounts active ${p.about} (from their sign-ins and visits), plus devices never signed in ${p.about}, divided by how many devices a signed-in person uses. See the table under People.`),
      tile(`Devices · ${wName}`, `${p.estimated ? '≈' : ''}${fmt(p.all)}`, [`${fmt(p.signed)} signed in`, p.since ? ` · counted since ${dayLabel(p.since)}` : '', p.estimated ? ` · estimated until ${dayLabel(p.exactFrom)}` : ''],
        `Browsers that opened any mcstats page ${p.about}, each counted once however often they came back. Browsers asking not to be tracked aren’t counted.`
        + (p.estimated ? ` Until ${dayLabel(p.exactFrom, true)} part of this window is from before devices were counted this way, so those days are added up from the daily, weekly and monthly counts: a device seen in two of those is counted twice, so it may be a little high.` : '')),
    );
    out.push(tiles);
    const grid = h('div', { class: 'grid2' });
    for (const metric of ['accounts', 'servers']) grid.append(growthCard(metric, days));
    out.push(grid,
      differentCard('Different Minecraft players, est.', 'Everyone servers have seen by each day, someone on several counted once', T.different.days, days),
      differentCard('Different Minecraft players, only mcstats.live, est.', 'The same without imported history (like Plan’s): only players mcstats saw itself, from the day it first did', T.different.own_days, days));
    return out;
  }

  // ----- the last 7 days against the 7 before -----
  // Every one of these tiles compares the last 7 days with the 7 days before those: up to now for what each server counts, and the last
  // 7 finished days for what's kept by the day, so a day that's only partway through is never set against a whole one.
  const noCompare = (name, title, why = 'nothing to compare with yet') => tile(name, '–', why, title);

  // Players or servers seen: { now, was }, as of each server's census.
  const weekTile = (name, week, title) => changeTile(name, week.now, week.was, '', null, title);

  // About how many different players those are (src/site/playersketch.js), once every server has sent its part.
  const DIFFERENT = 'someone on several servers counted once. An estimate, usually within 2%: servers send a summary that names nobody. Alt accounts count separately.';
  const waiting = (n) => `${fmt(n)} server${n === 1 ? '' : 's'} not counted yet`;
  function differentTile() {
    const d = D.totals.different;
    const title = `About how many different Minecraft players were on in the 7 days, ${DIFFERENT}`;
    if (d.missing) return noCompare('Different players, est.', title, waiting(d.missing));
    return changeTile('Different players, est.', d.d7, d.p7, '≈', null, title);
  }

  // Accounts used, from the snapshots of yesterday and 7 days before it (each written over every hour, so it ends up as the count when
  // that day ended).
  function accountsTile() {
    return dayTile('Accounts used', (to) => snapByDay.get(to)?.accounts_active?.r7, '', 'mcstats accounts that signed in or visited in the 7 days.');
  }
  // People, estimated.
  function peopleTile() {
    return dayTile('People, est.', weekSeen, '≈', 'Accounts active in the 7 days, plus devices never signed in, divided by how many devices a signed-in person uses.');
  }
  // One that's kept by the day: `of(day)` is the count for the 7 days ending with that day, or null.
  function dayTile(name, of, about, title) {
    const to = addDays(D.today, -1);
    const now = of(to);
    const was = of(addDays(to, -7));
    if (now == null || was == null) return noCompare(name, title, 'needs 14 days of counts');
    return changeTile(name, now, was, about, to, title);
  }

  // Pages the whole site served (Cloudflare's count, whose days are UTC).
  function viewsTile() {
    const v = D.page_views;
    const title = 'Pages served across the whole site in the 7 days. Counted by Cloudflare in UTC days, bots included. Moving between tabs on a server’s page isn’t another view.';
    if (!v) return noCompare('Page views', title, 'couldn’t be read from Cloudflare');
    const sum = (days) => days.reduce((a, n) => a + n, 0);
    return changeTile('Page views', sum(v.days.slice(7)), sum(v.days.slice(0, 7)), '', v.to, title);
  }

  // `now` is the last 7 days' count and `was` that of the 7 before. `to` is the last day counted, or null when it's up to now. The
  // percentage is green above 5%, red at 0 and below, and the ordinary ink in between.
  function changeTile(name, now, was, about, to, title) {
    if (!(was > 0)) return noCompare(name, title);
    // Up to now, each 7 days start and end at this time of day, so they touch 8 dates and share the one in the middle.
    const end = to || D.today;
    const span = (day) => `on ${dayLabel(addDays(day, to ? -6 : -7))} to ${dayLabel(day)}`;
    const [before, last] = [span(addDays(end, -7)), span(end)];
    const change = Math.round(((now - was) / was) * 1000) / 10;
    return tile(name, `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toLocaleString('en-US')}%`,
      [h('b', { text: plus(now - was) }), ` · ${about}${fmt(was)} ${before}, ${about}${fmt(now)} ${last}`],
      title, change > 5 ? 'sa-up' : change <= 0 ? 'sa-down' : null);
  }

  // What a server is on a day, as on Servers and limits and in its tags' colors.
  const STATES = { active: ['Active', () => css('--series-1')], unlinked: ['Never linked', () => css('--warning')], inactive: ['Inactive', () => '#f4511e'] };
  const stackOrder = () => [...new Set([...view.stack.filter((k) => Object.hasOwn(STATES, k)), ...Object.keys(STATES)])];

  // The Servers chart's own controls: the split, its shares, and the order it's stacked in.
  function splitControls(split, off) {
    const redraw = (focus) => { render(); if (focus) main.querySelector(`[data-split="${focus}"]:not(:disabled)`)?.focus({ preventScroll: true }); };
    const box = (key, name, text, disabled) => {
      const e = h('input', { type: 'checkbox', 'data-split': key, disabled });
      e.checked = view[key];
      e.addEventListener('change', () => { view[key] = e.checked; store.set(name, e.checked ? '1' : '0'); redraw(key); });
      return h('label', { class: 'adm-check', title: off ? 'Only with Total, not Above baseline' : null }, e, text);
    };
    const order = stackOrder();
    const move = (i, by) => {
      const next = [...order];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      view.stack = next;
      store.set('servers-stack', next.join(','));
      const id = order[i];
      redraw(`${id}:${i + by + by < 0 || i + by + by >= order.length ? -by : by}`);
    };
    const btn = (id, i, by) => h('button', { type: 'button', class: 'sa-move', 'data-split': `${id}:${by}`, disabled: i + by < 0 || i + by >= order.length, text: by < 0 ? '↓' : '↑',
      title: by < 0 ? 'Move down' : 'Move up', 'aria-label': `Move ${STATES[id][0]} ${by < 0 ? 'down' : 'up'} in the chart`, onclick: () => move(i, by) });
    return h('div', { class: 'sa-split' }, box('split', 'servers-split', 'Split by activity', off), box('share', 'servers-share', 'Show as 100%', off || !view.split),
      // top first, as they're drawn
      split ? h('div', { class: 'sa-legend' }, order.map((id, i) => h('span', {}, h('i', { class: 'sa-key', style: `background:${STATES[id][1]()}` }), STATES[id][0], btn(id, i, 1), btn(id, i, -1))).reverse()) : null);
  }

  function growthCard(metric, days) {
    const name = metric === 'accounts' ? 'Accounts' : 'Servers';
    const mode = view.growth[metric];
    const totals = cumulative(D.history[metric], days);
    const bf = baselineFn(metric);
    const base = days.map((d) => bf(d));
    const hasBase = base.some((v) => v != null);
    const newByDay = new Map(D.history[metric]);
    const above = totals.map((t, i) => (base[i] == null ? t : Math.max(0, t - base[i])));
    const series = mode === 'net' && hasBase
      ? [{ label: 'Above baseline', color: css('--series-1'), values: above, kind: 'line' }]
      : [{ label: 'Total', color: css('--series-1'), values: totals, kind: 'line' },
        ...(hasBase ? [{ label: 'Baseline', values: base, kind: 'step', dash: true }] : [])];
    // each day's servers by what they were: active is every linked one that hasn't gone quiet
    const net = mode === 'net' && hasBase, split = metric === 'servers' && view.split && !net, share = split && view.share;
    const counts = {};
    if (split) {
      const linked = cumulative(D.history.servers_linked, days), quiet = cumulative(D.history.servers_quiet, days);
      Object.assign(counts, { active: linked.map((v, i) => v - quiet[i]), unlinked: totals.map((v, i) => Math.max(0, v - linked[i])), inactive: quiet });
      let under = days.map(() => 0);
      const areas = stackOrder().map((id) => {
        const base = under;
        under = base.map((v, i) => v + (share ? (totals[i] ? (counts[id][i] / totals[i]) * 100 : 0) : counts[id][i]));
        // (no shares on a day with no servers)
        const values = share ? under.map((v, i) => (totals[i] ? v : null)) : under;
        return { label: STATES[id][0], color: STATES[id][1](), base, values, raw: counts[id], kind: 'area' };
      });
      series.splice(0, series.length, ...areas, ...(share ? [] : series.filter((x) => x.dash)));
    }
    const c = chart({
      label: `${name} over time${split ? `, split into active, never linked and inactive${share ? ', as shares of them all' : ''}` : ''}`, days, series, percent: share,
      legend: split ? (hasBase && !share ? h('div', { class: 'sa-legend' }, h('span', {}, h('i', { class: 'sa-key dash' }), 'Baseline')) : h('span')) : null,
      tip: (i) => [
        h('div', { class: 'sa-tip-day', text: dayLabel(days[i], true) }),
        ...(split ? stackOrder().reverse().map((id) => tipRow(STATES[id][0], `${fmt(counts[id][i])} (${pct(counts[id][i], totals[i])})`, STATES[id][1]())) : []),
        tipRow('Total', fmt(totals[i]), split ? null : css('--series-1'), 'line'),
        hasBase ? tipRow('Baseline', base[i] == null ? '–' : fmt(base[i]), null) : null,
        hasBase ? tipRow('Above baseline', base[i] == null ? '–' : fmt(totals[i] - base[i]), null) : null,
        tipRow(`New that day`, fmt(newByDay.get(days[i]) || 0), null),
      ],
    });
    const control = hasBase
      ? seg([['total', 'Total'], ['net', 'Above baseline']], mode, (v) => { view.growth[metric] = v; store.set(`growth-${metric}`, v); render(); }, `${name} chart`)
      : null;
    const el = card(name, mode === 'net' && hasBase ? 'Above the baseline you set' : hasBase ? 'Total, with your baseline dashed' : 'Total; set a baseline under Settings', metric === 'servers' ? splitControls(split, net) : null, c,
      split ? h('p', { class: 'sa-note' }, 'Inactive: linked, but its mod hasn’t been heard from for 7 days. Only the last time each was heard from is known, so one that went quiet and came back counts as active all along. Deleted servers aren’t in the past either.') : null);
    if (control) $('.card-head', el).append(control);
    return el;
  }

  // About how many different players there had been by each day, going by the day a server first saw them: `list` is
  // [[day, how many so far], …], a day for each that somebody new was seen on.
  function differentCard(name, sub, list, days) {
    const { missing } = D.totals.different;
    if (missing) return card(name, null, h('p', { class: 'sa-note', text: `${waiting(missing)}.` }));
    let i = 0, sofar = 0;
    const values = days.map((day) => {
      while (i < list.length && list[i][0] <= day) sofar = list[i++][1];
      return sofar;
    });
    return card(name, sub, chart({
      label: `${name}, over time`, days,
      series: [{ label: 'Total', color: css('--series-1'), values, kind: 'line' }],
      tip: (k) => [
        h('div', { class: 'sa-tip-day', text: dayLabel(days[k], true) }),
        tipRow('Total', `≈${fmt(values[k])}`, css('--series-1'), 'line'),
      ],
    }));
  }

  // ----- people and devices -----
  function peopleSection(days) {
    const out = [h('h2', { class: 'sa-section', text: 'People' })];
    const kind = view.devices;
    // the periods along the chart
    let points;
    if (kind === 'd') points = days;
    else if (kind === 'w') points = [...new Set(days.map(weekStart))];
    else points = [...new Set(days.map(monthStart))];
    const rows = points.map((d) => people(kind, d));
    const label = kind === 'd' ? (d) => dayLabel(d) : kind === 'w' ? (d) => dayLabel(d) : (d) => monthLabel(d);
    const anyData = rows.some((r) => r.all > 0 || r.accounts > 0);
    const c = chart({
      label: 'Devices', days: points, xLabel: label,
      series: [
        { label: 'Signed in', color: css('--series-1'), values: rows.map((r) => r.signed), kind: 'bar' },
        { label: 'Never signed in', color: css('--sa-2'), values: rows.map((r) => r.anon), kind: 'bar' },
        { label: 'People, est.', color: css('--ink-2'), values: rows.map((r) => (r.all || r.accounts ? r.est : null)), kind: 'line', dash: true },
      ],
      empty: anyData ? null : 'Nothing counted yet: devices are counted from the day this was deployed.',
      tip: (i) => {
        const r = rows[i];
        const when = kind === 'd' ? dayLabel(points[i], true) : kind === 'w' ? `Week of ${dayLabel(points[i])}` : monthLabel(points[i]);
        return [
          h('div', { class: 'sa-tip-day', text: when }),
          tipRow('Devices', fmt(r.all), null),
          tipRow('Signed in', fmt(r.signed), css('--series-1')),
          tipRow('Never signed in', fmt(r.anon), css('--sa-2')),
          r.fresh != null ? tipRow('New devices', fmt(r.fresh), null) : null,
          tipRow('Opened a dashboard', fmt(r.dash), null),
          tipRow('Active accounts', fmt(r.accounts), null),
          tipRow('People, est.', r.all || r.accounts ? `≈${fmt(r.est)}` : '–', null),
        ];
      },
    });
    const devCard = card('Devices', `Each browser once per day, week or month, in ${D.tz || 'UTC'} time`, c,
      h('p', { class: 'sa-note' }, 'Stacked: devices that were signed in at least once in the period, and the rest. The dashed line is the estimate of people.'));
    $('.card-head', devCard).append(seg([['d', 'Days'], ['w', 'Weeks'], ['m', 'Months']], kind, (v) => { view.devices = v; store.set('devices', v); render(); }, 'Devices by'));

    // the table: this and the last day, week and month
    const P = D.periods;
    const lines = [
      ['Today', 'd', P.d, true], ['Yesterday', 'd', addDays(P.d, -1)],
      ['This week', 'w', P.w, true], ['Last week', 'w', addDays(P.w, -7)],
      ['This month', 'm', P.m, true], ['Last month', 'm', addMonths(P.m, -1)],
    ];
    const table = h('table', { class: 'sa-table' },
      h('thead', {}, h('tr', {}, h('th', { text: 'Period' }), ...['Devices', 'Signed in', 'Never signed in', 'Active accounts', 'Devices per account', 'People, est.'].map((t) => h('th', { class: 'num', text: t })))),
      h('tbody', {}, lines.map(([name, k, day, now]) => {
        const r = people(k, day);
        const part = partial(k, day);
        return h('tr', { class: now ? 'sa-cur' : null },
          h('td', { title: part === true ? 'Devices weren’t counted yet' : part ? `Devices counted from ${dayLabel(part)} only` : null }, name, part ? h('span', { class: 'sa-mark', text: ' *' }) : null),
          h('td', { class: 'num', text: fmt(r.all) }), h('td', { class: 'num', text: fmt(r.signed) }), h('td', { class: 'num', text: fmt(r.anon) }),
          h('td', { class: 'num', text: fmt(r.accounts) }),
          h('td', { class: 'num', text: r.accounts && r.signed ? (Math.round(r.perPerson * 100) / 100).toFixed(2) : '–' }),
          h('td', { class: 'num est', text: r.all || r.accounts ? `≈${fmt(r.est)}` : '–' }));
      })));
    const estCard = card('People, estimated', 'Signed in or not', h('div', { class: 'sa-scroll' }, table),
      h('p', { class: 'sa-note' },
        h('b', { text: 'People ≈ active accounts + devices never signed in ÷ devices per account.' }),
        devSince() ? ` * Devices were only counted from ${dayLabel(devSince(), true)}, so those periods’ device numbers are low; active accounts go back further (from sign-ins). ` : ' ',
        'Active accounts are counted on the server: every signed-in visit, and before that, every sign-in on record. Devices are counted by each browser once per period, with no id; ',
        '“devices per account” is signed-in devices ÷ active accounts, taken as at least 1, and corrects for one person using a phone and a laptop. ',
        'Browsers with Do Not Track or Global Privacy Control, private windows (each one is a new device) and cleared storage make the device numbers a little off, the first two low and the others high.'));
    out.push(devCard, estCard, themeCard());
    return out;
  }

  // Light and dark: the theme devices saw mcstats in (dark unless they picked light with the switch), and what their
  // own system is set to, for one period. Each browser is counted once per period, with its first visit in it
  // (public/js/analytics/visit.js), so a switch made later that day shows up the next day.
  function themeCard() {
    const P = D.periods;
    const periods = [['d', P.d, 'Today'], ['w', P.w, 'This week'], ['m', P.m, 'This month'], ['lm', addMonths(P.m, -1), 'Last month']];
    const [, day, name] = periods.find(([k]) => k === view.theme) || periods[2];
    const f = view.theme === 'lm' ? 'm' : view.theme;
    const n = (key, v) => cnt(`${key}:${v}:${f}`, day);
    const site = { dark: n('theme', 'dark'), light: n('theme', 'light') };
    const os = { dark: n('os', 'dark'), light: n('os', 'light') };
    const counted = site.dark + site.light;
    let since = null;
    for (const [d, m] of D.counts) if (m.startsWith('theme:') && m.endsWith(':d') && (!since || d < since)) since = d;
    const unset = Math.max(0, counted - os.dark - os.light);
    const body = counted
      ? h('div', { class: 'sa-cols' },
        h('div', {}, h('div', { class: 'sa-sub-h', text: 'Theme on mcstats' }),
          hbars([
            { label: 'Dark', value: site.dark, small: 'the default' },
            { label: 'Light', value: site.light, alt: true, small: 'picked with the switch' },
          ], { of: counted })),
        h('div', {}, h('div', { class: 'sa-sub-h', text: 'Device’s own setting' }),
          hbars([
            { label: 'Dark', value: os.dark },
            { label: 'Light', value: os.light, alt: true },
            ...(unset ? [{ label: 'None', value: unset, small: 'no preference' }] : []),
          ], { of: counted })))
      : h('p', { class: 'sa-note', text: since ? `No devices counted ${name.toLowerCase()}.` : 'Nothing counted yet: light and dark are counted from the day this was deployed.' });
    const c = card('Light and dark', `${fmt(counted)} devices · ${name.toLowerCase()}`, body,
      h('p', { class: 'sa-note' },
        'Each browser once per period, with the theme it was showing on its first visit in it. The site is dark unless someone picks light, so “Light” is people who chose it; the device’s setting shows how many would get light if the site followed the system. ',
        since ? `Counted from ${dayLabel(since, true)}.` : ''));
    $('.card-head', c).append(seg(periods.map(([k, , t]) => [k, t]), view.theme, (v) => { view.theme = v; store.set('theme-period', v); render(); }, 'Light and dark for'));
    return c;
  }

  // ----- accounts: roles across servers -----
  function accountsSection() {
    const T = D.totals;
    const out = [h('h2', { class: 'sa-section', text: 'Accounts' })];
    const a = T.accounts_active;
    out.push(h('div', { class: 'tiles sa-tiles' },
      tile('Active today', fmt(a.d), `${pct(a.d, T.accounts)} of accounts`, `Accounts signed in and using the site today, in ${D.tz || 'UTC'} time.`),
      tile('Active this week', fmt(a.w), `${pct(a.w, T.accounts)} · since Monday`),
      tile('Active this month', fmt(a.m), `${pct(a.m, T.accounts)} · calendar month`),
      tile('Invited, no account', fmt(T.invited_no_account), 'members by email who haven’t made one', 'Emails added to a server (Roles, or invited on /new) with no mcstats account yet.'),
    ));
    const r = T.roles;
    const then = snapshotAgo(30);
    const delta = (k) => (then?.roles ? `${plus(r[k] - (then.roles[k] || 0))} since ${dayLabel(then.day)}` : null);
    const roleRows = [
      { label: 'Player only', small: 'member everywhere', value: r.member, note: delta('member') },
      { label: 'Admin only', small: 'admin wherever they’re in', value: r.admin, note: delta('admin') },
      { label: 'Owner only', small: 'owns every server they’re in', value: r.owner, note: delta('owner') },
      { label: 'Mixed', small: 'different roles on different servers', value: r.mixed, note: delta('mixed') },
      { label: 'In no server', small: 'an account, but no role anywhere', value: r.none, note: delta('none') },
    ];
    const spa = T.servers_per_account;
    const inSome = (spa['1'] || 0) + (spa['2'] || 0) + (spa['3+'] || 0);
    out.push(h('div', { class: 'grid2' },
      card('What accounts are', `Their roles across every server · ${fmt(T.accounts)} accounts`, hbars(roleRows, { of: T.accounts }),
        h('p', { class: 'sa-note' }, 'From the servers’ member lists as of the last census. An account with one role everywhere is that role; one that is, say, an owner on one server and a player on another is Mixed.')),
      card('Servers per account', `Of the ${fmt(inSome)} accounts in at least one server`,
        hbars([{ label: '1 server', value: spa['1'] }, { label: '2 servers', value: spa['2'] }, { label: '3 or more', value: spa['3+'] }], { of: inSome }),
        h('p', { class: 'sa-note' }, 'Membership only (a role on the server), not servers joined with a password or public ones looked at.'))));
    return out;
  }
  // The snapshot about `days` ago (the oldest one if there's nothing that old), or null with fewer than two.
  function snapshotAgo(days) {
    if (D.snapshots.length < 2) return null;
    const want = addDays(D.today, -days);
    let pick = D.snapshots[0];
    for (const sn of D.snapshots) if (sn[0] <= want) pick = sn;
    if (pick[0] === D.today) return null;
    return { day: pick[0], ...pick[1] };
  }

  // ----- servers -----
  // How far each server got in being linked (src/site/census.js setupStop).
  function setupCard() {
    const made = ['d7', 'd30'].includes(view.setup) ? view.setup : 'all';
    const S = D.totals.setup_stops[made];
    const rows = [
      { label: 'Didn’t get the mod', value: S.install, small: 'at “Download”' },
      { label: 'Got the mod', value: S.connect, small: 'command not run' },
      { label: 'Ran the command', value: S.key, small: 'nothing sent yet' },
      { label: 'Skipped linking', value: S.skipped, small: 'before 2027' },
      { label: 'Linked', value: S.connected, small: 'mod uploaded', alt: true },
    ];
    const known = rows.reduce((n, r) => n + r.value, 0);
    const c = card('Where setup stops', `How far linking got for each server · ${fmt(known)} server${known === 1 ? '' : 's'} made ${{ d7: 'in the last 7 days', d30: 'in the last 30 days', all: 'so far' }[made]}`,
      known ? hbars(rows, { of: known }) : h('p', { class: 'sa-note', text: 'No servers made in that time.' }),
      h('p', { class: 'sa-note' }, `The server and its page are made at step 2, so anyone who leaves before that isn’t here, nor is a server that was started over, closed or deleted. Someone who got the mod from Modrinth or GitHub counts as not having it until they run the command. Pages nobody links are deleted after 7 days, so they leave “All” then.${S.unknown ? ` ${fmt(S.unknown)} not counted yet.` : ''}`));
    $('.card-head', c).append(seg([['d7', '7d'], ['d30', '30d'], ['all', 'All']], made, (v) => { view.setup = v; store.set('setup-made', v); render(); }, 'Servers made in'));
    return c;
  }

  function serversSection() {
    const T = D.totals;
    const out = [h('h2', { class: 'sa-section', text: 'Servers' })];
    out.push(h('div', { class: 'tiles sa-tiles five' },
      tile('Active this week', fmt(T.servers_active_7d), `${pct(T.servers_active_7d, T.servers)} of servers`, 'The mod uploaded something, or a player was seen, in the last 7 days.'),
      tile('Players on now', fmt(T.online_now), `on ${fmt(T.servers_online_now)} server${T.servers_online_now === 1 ? '' : 's'}`),
      tile('Minecraft players', fmt(T.players.total), [h('b', { text: fmt(T.players.d7) }), ' played this week'], 'Players each server has seen, added up across servers (someone on two servers counts twice).'),
      tile('Different players, est.', T.different.missing ? '–' : `≈${fmt(T.different.total)}`,
        T.different.missing ? waiting(T.different.missing) : [h('b', { text: `≈${fmt(T.different.d7)}` }), ' played this week'],
        `About how many different Minecraft players there are across every server, ${DIFFERENT}`),
      tile('Chat lines', fmt(T.chat_7d), 'logged in the last 7 days'),
    ));
    const funnel = [
      { label: 'Created', value: T.servers },
      { label: 'Finished setup', value: T.servers_setup, small: 'went through /new' },
      { label: 'Mod connected', value: T.servers_uploaded, small: 'at least once' },
      { label: 'Active, 30 days', value: T.servers_active_30d },
      { label: 'Active, 7 days', value: T.servers_active_7d },
      { label: 'Active, 24 hours', value: T.servers_active_1d },
      { label: 'Players on now', value: T.servers_online_now },
    ];
    const counted = T.census.counted || 0;
    const facts = [
      { label: 'Public', value: T.servers_public },
      { label: 'Private', value: Math.max(0, counted - T.servers_public) },
      { label: 'Address set', value: T.servers_address, small: 'pinged every minute' },
      { label: 'Discord linked', value: T.servers_discord },
      { label: 'Paused', value: T.servers_paused },
    ];
    out.push(setupCard());
    out.push(h('div', { class: 'grid2' },
      card('From created to active', 'Each step out of every server made', hbars(funnel, { of: T.servers }),
        h('p', { class: 'sa-note' }, 'Active: the mod uploaded something, or a player was seen (by the mod or by pinging the server’s address), in that time. Finished setup counts servers whose owner reached the last step of /new, with or without the mod connected.')),
      card('What servers are like', `Of the ${fmt(counted)} counted`,
        hbars(facts, { of: counted }),
        h('div', { class: 'sa-sub-h', text: 'Members per server' }),
        hbars(Object.entries(T.members_per_server).map(([label, value]) => ({ label, value }))),
        h('div', { class: 'sa-sub-h', text: 'Minecraft players per server' }),
        hbars(Object.entries(T.players_per_server).map(([label, value]) => ({ label, value }))))));
    return out;
  }

  // ----- the mod -----
  function modSection(days, from) {
    const T = D.totals;
    const out = [h('h2', { class: 'sa-section', text: 'Mod' })];
    let total = { web: 0, cli: 0 }, inRange = 0;
    for (const v of dlByFile.values()) { total.web += v.web; total.cli += v.cli; }
    for (const [day, v] of dlByDay) if (day >= from) inRange += v.web + v.cli;
    const latest = D.mod.latest;
    const onLatest = T.mod_versions[latest] || 0;
    out.push(h('div', { class: 'tiles sa-tiles' },
      tile('Connected now', fmt(T.servers_mod_now), 'servers with the mod on', 'Its web chat connection is up, or it uploaded in the 10 minutes before the census.'),
      tile('Uploading this week', fmt(T.servers_mod_7d), `${fmt(T.servers_uploaded)} ever connected`),
      tile(`On ${latest}`, fmt(onLatest), `${pct(onLatest, T.servers_uploaded)} of servers with the mod`, 'The newest version, as each mod last said when it connected.'),
      tile('Downloads', fmt(total.web + total.cli), `${plus(inRange)} in ${rangeName()}`, 'From /downloads/ on this site: one per address and file a day. Counting started when this was deployed.'),
    ));
    const versions = Object.entries(T.mod_versions).sort((a, b) => cmpVersion(b[0], a[0]));
    const mcs = Object.entries(T.mc_versions).sort((a, b) => cmpVersion(b[0], a[0]));
    const dl = days.map((d) => dlByDay.get(d) || { web: 0, cli: 0 });
    const files = [...dlByFile.entries()].sort((a, b) => (b[1].web + b[1].cli) - (a[1].web + a[1].cli));
    const known = new Map(D.mod.files.map((f) => [f.file, f]));
    out.push(h('div', { class: 'grid2' },
      card('Versions in use', 'Servers that have connected the mod, by what it last said',
        versions.length ? hbars(versions.map(([v, n]) => ({ label: v, small: v === latest ? 'latest' : null, value: n, alt: v !== latest }))) : h('p', { class: 'sa-note', text: 'No server has connected the mod yet.' }),
        h('div', { class: 'sa-sub-h', text: 'Minecraft versions' }),
        mcs.length ? hbars(mcs.map(([v, n]) => ({ label: v, value: n }))) : h('p', { class: 'sa-note', text: 'None yet.' }),
        h('p', { class: 'sa-note', text: 'Mods from 2.3.0 say their Minecraft version; older ones show as unknown.' })),
      card('Downloads', `Of the mod’s jars, by day · ${fmt(total.web)} from browsers, ${fmt(total.cli)} from other tools`,
        chart({
          label: 'Mod downloads', days,
          series: [
            { label: 'Browser', color: css('--series-1'), values: dl.map((x) => x.web), kind: 'bar' },
            { label: 'Other (curl, wget…)', color: css('--sa-2'), values: dl.map((x) => x.cli), kind: 'bar' },
          ],
          empty: dl.some((x) => x.web || x.cli) ? null : 'No downloads in this range.',
          tip: (i) => [h('div', { class: 'sa-tip-day', text: dayLabel(days[i], true) }), tipRow('Browser', fmt(dl[i].web), css('--series-1')), tipRow('Other', fmt(dl[i].cli), css('--sa-2'))],
        }),
        files.length ? h('details', { class: 'sa-jars', open: view.jars, ontoggle: (ev) => { view.jars = ev.target.open; } },
          h('summary', { text: `Downloads by jar (${fmt(files.length)})` }),
          h('div', { class: 'sa-scroll sa-jars-list', tabindex: '0', role: 'region', 'aria-label': 'Downloads by jar' }, h('table', { class: 'sa-table' },
          h('thead', {}, h('tr', {}, h('th', { text: 'Jar' }), h('th', { class: 'num', text: 'Browser' }), h('th', { class: 'num', text: 'Other' }), h('th', { class: 'num', text: 'All' }))),
          h('tbody', {}, files.map(([f, v]) => h('tr', {},
            h('td', {}, known.get(f) ? `${known.get(f).version} · ${({ paper: 'Paper', forge: 'Forge' })[known.get(f).edition] || 'Fabric'} · Minecraft ${known.get(f).label}` : f),
            h('td', { class: 'num', text: fmt(v.web) }), h('td', { class: 'num', text: fmt(v.cli) }), h('td', { class: 'num', text: fmt(v.web + v.cli) }))))))) : null)));
    return out;
  }
  function cmpVersion(a, b) {
    const pa = String(a).split(/[.+-]/).map((x) => parseInt(x, 10)), pb = String(b).split(/[.+-]/).map((x) => parseInt(x, 10));
    if (Number.isNaN(pa[0])) return -1;
    if (Number.isNaN(pb[0])) return 1;
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  }

  // ----- Discord -----
  function discordSection(days) {
    const T = D.totals;
    const out = [h('h2', { class: 'sa-section', text: 'Discord bot' })];
    // the bot's own count, as Discord last said it: the latest day it was read
    const reads = D.counts.filter(([, m]) => m === 'discord:guilds');
    const last = reads[reads.length - 1];
    out.push(h('div', { class: 'tiles sa-tiles three' },
      tile('Discord servers', last ? fmt(last[2]) : '–', last ? `the bot is in, as of ${dayLabel(last[0])}` : D.discord_ready ? 'press Refresh to ask Discord' : 'the bot isn’t set up here',
        'Discord’s own count of the servers the bot has been added to (approximate_guild_count), linked to an mcstats server or not.'),
      tile('Linked to a server', fmt(T.discord.linked), last ? `${pct(T.discord.linked, last[2])} of them` : 'with /mcstats setup or Admin → Discord'),
      tile('Discord users linked', fmt(T.discord.players), 'to a Minecraft player'),
    ));
    const readByDay = new Map(reads.map(([d, , n]) => [d, n]));
    let lastRead = null;
    const bot = days.map((d) => { if (readByDay.has(d)) lastRead = readByDay.get(d); return lastRead; });
    // before the range starts, the most recent read before it
    if (bot[0] == null) {
      const before = reads.filter(([d]) => d < days[0]).pop();
      if (before) { let v = before[2]; for (let i = 0; i < bot.length && bot[i] == null; i++) bot[i] = v; }
    }
    const linked = cumulative(D.history.discord, days);
    const feeds = T.discord.feeds;
    out.push(h('div', { class: 'grid2' },
      card('Discord servers over time', null, chart({
        label: 'Discord servers', days,
        series: [
          { label: 'Bot is in', color: css('--series-1'), values: bot, kind: 'step' },
          { label: 'Linked to an mcstats server', color: css('--sa-2'), values: linked, kind: 'line' },
        ],
        tip: (i) => [h('div', { class: 'sa-tip-day', text: dayLabel(days[i], true) }), tipRow('Bot is in', bot[i] == null ? '–' : fmt(bot[i]), css('--series-1'), 'line'), tipRow('Linked', fmt(linked[i]), css('--sa-2'), 'line')],
      }), h('p', { class: 'sa-note', text: 'Linked counts the links there are now, by when each was made (an unlinked server drops out of the past too). The bot’s own count is read once an hour.' })),
      card('Feeds switched on', `Of the ${fmt(T.servers_discord)} linked servers`, hbars([
        { label: 'Live status', value: feeds.status || 0 },
        { label: 'Events', small: 'joins, deaths, advancements', value: feeds.events || 0 },
        { label: 'Chat bridge', value: feeds.chat || 0 },
        { label: 'Daily summary', value: feeds.digest || 0 },
      ], { of: T.servers_discord }))));
    return out;
  }

  // ----- trends from the daily snapshots -----
  function trendsSection(days) {
    const out = [h('h2', { class: 'sa-section', text: 'Trends' })];
    const have = D.snapshots.filter(([d]) => d >= days[0]);
    const since = D.snapshots[0]?.[0];
    if (D.snapshots.length < 2) {
      out.push(card('Day by day', null, h('p', { class: 'sa-note', text: `These charts fill in as days go by: one point a day, from ${since ? dayLabel(since, true) : 'today'}. Accounts, servers and Discord links above have their whole history already.` })));
      return out;
    }
    const by = new Map(have);
    const pts = days.filter((d) => d >= since);
    const val = (f) => pts.map((d) => (by.has(d) ? f(by.get(d)) : null));
    const small = (title, sub, f) => {
      const values = val(f);
      return card(title, sub, chart({
        label: title, days: pts, short: true,
        series: [{ label: title, color: css('--series-1'), values, kind: 'line' }],
        tip: (i) => [h('div', { class: 'sa-tip-day', text: dayLabel(pts[i], true) }), tipRow(title, values[i] == null ? 'not counted' : fmt(values[i]), null)],
      }));
    };
    out.push(h('div', { class: 'grid2' },
      small('Servers active this week', 'The mod uploaded or a player was seen, in the 7 days before', (x) => x.servers_active_7d),
      small('Minecraft players this week', 'Played in the 7 days before, all servers', (x) => x.players?.d7),
    ), h('div', { class: 'grid2' },
      small('Accounts active this month', 'Since the 1st, as of each day', (x) => x.accounts_active?.m),
      small('Servers with the mod connected', 'At the day’s last census', (x) => x.servers_mod_now),
    ));
    return out;
  }

  // ----- settings: baselines and who can see this page -----
  function settingsSection() {
    const out = [h('h2', { class: 'sa-section', text: 'Settings' })];
    const sup = D.me.super;
    const cols = h('div', { class: 'sa-cols' });
    for (const metric of ['accounts', 'servers']) cols.append(baselineEditor(metric, sup));
    out.push(card('Baselines', sup ? 'A line on the Growth charts, taken off for “above baseline”' : 'Set by the site’s super admins', cols,
      h('p', { class: 'sa-note' }, 'The baseline on a day is the latest one from on or before it; one with no date counts from the start. Use it for your own test accounts and servers, or the numbers at a launch, and set a new one when that changes.')));
    out.push(tzCard(sup));
    return out;
  }

  // ----- the time zone days are counted in: a region, then a place in it (as Admin → Server picks a server's) -----
  // "America/Argentina/Buenos_Aires" reads "America / Argentina / Buenos Aires".
  const tzLabel = (tz) => tz.replace(/_/g, ' ').replace(/\//g, ' / ');
  const tzRegion = (tz) => (tz.includes('/') ? tz.slice(0, tz.indexOf('/')) : 'UTC');
  function tzRegions(...also) {
    let all = [];
    try { all = Intl.supportedValuesOf('timeZone'); } catch { /* an old browser: just the ones given */ }
    const out = {};
    for (const tz of [...new Set([...all, ...also])].sort()) {
      if (tz !== 'UTC' && !tz.includes('/')) continue;
      (out[tzRegion(tz)] ||= []).push(tz);
    }
    out.UTC = ['UTC'];
    return out;
  }
  // the time there now and how far it is from UTC: { time: 'Fri 4:19 PM', offset: 'UTC−8' }, or null
  function tzNow(tz) {
    try {
      const now = new Date();
      const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(now);
      const gmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(now).find((x) => x.type === 'timeZoneName')?.value || 'GMT';
      return { time, offset: gmt.replace('GMT', 'UTC').replace('-', '−') };
    } catch {
      return null;
    }
  }
  const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };
  let tzDraft = null; // the zone picked and not saved yet
  function tzCard(sup) {
    const saved = D.tz || 'UTC';
    const there = (tz) => { const n = tzNow(tz); return n ? `It’s ${n.time} there now (${n.offset}).` : ''; };
    const who = D.tz_set ? ` Set by ${D.tz_set.by.split('@')[0]}, ${dayLabel(tsDay(D.tz_set.at))}.` : ' Never set, so UTC.';
    const note = 'A day starts at midnight there, for every count from now on. Days already counted stay as they were, so the day it changes can look short or long.';
    if (!sup) return card('Time zone', 'Set by the site’s super admins', h('p', {}, h('b', { text: tzLabel(saved) }), ` ${there(saved)}${who}`), h('p', { class: 'sa-note', text: note }));
    const pick = tzDraft ?? saved;
    const mine = browserTz();
    const regions = tzRegions(saved, pick, ...(mine ? [mine] : []));
    const region = tzRegion(pick);
    const select = (label, options, value, onPick) => {
      const box = h('select', { class: 'adm-input sa-tz-select', 'aria-label': label }, options.map(([v, text]) => h('option', { value: v, text })));
      box.value = value;
      box.addEventListener('change', () => onPick(box.value));
      return box;
    };
    const regionBox = select('Region', Object.keys(regions).map((r) => [r, r]), region, (r) => {
      // a new region starts at this browser's own place when it's in there, else its first
      tzDraft = mine && tzRegion(mine) === r ? mine : regions[r][0];
      render();
    });
    const placeBox = region === 'UTC' ? null : select('Place', regions[region].map((z) => [z, tzLabel(z.slice(region.length + 1))]), pick, (z) => { tzDraft = z; render(); });
    const useMine = mine && mine !== pick ? h('button', { type: 'button', class: 'btn btn-quiet', text: `Use mine (${tzLabel(mine)})`, onclick: () => { tzDraft = mine; render(); } }) : null;
    const err = h('p', { class: 'sa-err', hidden: true });
    const save = h('button', { type: 'button', class: 'btn btn-primary', text: 'Save', disabled: pick === saved || null, onclick: async () => {
      save.disabled = true;
      err.hidden = true;
      try {
        await api('/api/site-analytics/settings', { tz: pick });
        tzDraft = null;
        await load(); // today, and where the week and month start, may have moved
      } catch (e) {
        err.textContent = e.message; err.hidden = false; save.disabled = false;
      }
    } });
    return card('Time zone', 'The zone the days, weeks and months here are counted in',
      h('div', { class: 'sa-form sa-tz' }, regionBox, placeBox, useMine, save), err,
      h('p', { class: 'sa-note', text: `${there(pick)}${pick === saved ? who : ` Now ${tzLabel(saved)}.`} ${note}` }));
  }

  function baselineEditor(metric, sup) {
    const name = metric === 'accounts' ? 'Accounts' : 'Servers';
    const list = D.baselines.filter((b) => b.metric === metric);
    const now = baselineFn(metric)(D.today);
    const box = h('div', {},
      h('div', { class: 'sa-sub-h' }, `${name}: `, h('span', { class: 'sa-big', text: now == null ? 'none' : fmt(now) })),
      list.length ? h('ul', { class: 'sa-list' }, list.map((b) => h('li', {},
        h('span', { class: 'grow' }, h('b', { text: fmt(b.value) }), ` ${b.from_day ? `from ${dayLabel(b.from_day, true)}` : 'from the start'}`, b.note ? h('span', { class: 'meta', text: ` · ${b.note}` }) : null),
        h('span', { class: 'meta', text: `${b.set_by.split('@')[0]}, ${dayLabel(tsDay(b.set_at))}` }),
        sup ? h('button', { type: 'button', class: 'btn btn-quiet', text: 'Remove', onclick: async (ev) => {
          ev.target.disabled = true;
          try { D.baselines = (await api('/api/site-analytics/baselines', { remove: b.id })).baselines; render(); } catch (err) { ev.target.disabled = false; alert(err.message); }
        } }) : null))) : h('p', { class: 'sa-note', text: 'No baseline yet.' }));
    if (!sup) return box;
    const value = h('input', { class: 'adm-input', type: 'number', min: '0', step: '1', required: true, style: 'width:90px', value: String(D.totals[metric]) });
    const day = h('input', { class: 'adm-input', type: 'date', max: D.today, style: 'width:150px' });
    const note = h('input', { class: 'adm-input', type: 'text', maxlength: '120', placeholder: 'e.g. my test servers', style: 'width:170px' });
    const err = h('p', { class: 'sa-err', hidden: true });
    const form = h('form', { class: 'sa-form' },
      h('label', {}, 'Baseline', value),
      h('label', {}, 'From (empty: the start)', day),
      h('label', {}, 'Note', note),
      h('button', { type: 'submit', class: 'btn btn-primary', text: 'Set' }));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      err.hidden = true;
      const btn = $('button', form);
      btn.disabled = true;
      try {
        D.baselines = (await api('/api/site-analytics/baselines', { metric, value: Number(value.value), from_day: day.value || null, note: note.value })).baselines;
        render();
      } catch (e) {
        err.textContent = e.message; err.hidden = false; btn.disabled = false;
      }
    });
    box.append(form, err);
    return box;
  }

  function privacySection() {
    return [h('h2', { class: 'sa-section', text: 'How this is counted' }), h('section', { class: 'card sa-priv' },
      h('p', {}, h('b', { text: 'Devices' }), ': each browser keeps, in its own storage, the day, week and month it was last counted, and sends those back once a day. The site adds one to each period it is behind on. No id, cookie, address or browser details are stored, so devices can be counted but never told apart or followed. With it comes whether the page was light or dark and what the device is set to, counted the same way. Browsers with Do Not Track or Global Privacy Control are left out.'),
      h('p', {}, h('b', { text: 'Accounts' }), ': the last day each account used the site (a day, not a time). Roles across servers come from a census of each server’s members, which keeps keyed hashes of their emails, never the emails, matched against the accounts here and then forgotten.'),
      h('p', {}, h('b', { text: 'Servers, the mod and Discord' }), ': counts and version numbers from each server’s own objects, asked once an hour (Refresh asks now). No server names, player names or chat leave them. For the estimate of different players, each server sends a summary that names nobody and lists no players; put together, they say about how many different ones there are. Downloads are counted one per address and jar a day, with the address only ever as an unreadable rate-limit key.'),
      h('p', {}, 'Everything is aggregate. This page shows nothing about a single person or server that its owner couldn’t see on their own pages.'))];
  }

  load();
  if (view.tab === 'github') loadGithub();
})();
