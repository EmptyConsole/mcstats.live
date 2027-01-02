// /internals/performance: how the site is doing on Cloudflare, for those who run it (src/site/internal.js serves this file to nobody
// else). Everything it shows comes from one answer, /api/internal/performance (src/site/performance.js, which says what each figure is).
//
// From the top: how it is right now and what this month will cost; what one request or object may use, and whether that ran out in the
// last 24 hours; each of Workers Paid's monthly allowances, how much is used and where that's heading (open one for its history, and to pick the
// timeframe its rate is worked out from); how fast the site answered and
// what failed; when it was slow and what stood out then; and which part of the site, or which server, uses the most of an allowance.
(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const main = $('#sa-main');
  function build(e, attrs, kids) {
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
    return e;
  }
  const h = (tag, attrs, ...kids) => build(document.createElement(tag), attrs, kids);
  const sv = (tag, attrs, ...kids) => build(document.createElementNS('http://www.w3.org/2000/svg', tag), attrs, kids);
  const store = {
    get(k, or) { try { return localStorage.getItem(`performance-${k}`) || or; } catch { return or; } },
    set(k, v) { try { localStorage.setItem(`performance-${k}`, v); } catch {} },
  };

  // ---------- words and numbers ----------
  // 3,709,462,276 as 3.71B: three figures are enough to compare by
  const short = (n) => {
    const [by, unit] = n >= 999.5e6 ? [1e9, 'B'] : n >= 999.5e3 ? [1e6, 'M'] : n >= 9995 ? [1e3, 'k'] : [1, ''];
    const v = n / by;
    return `${v.toLocaleString('en-US', { maximumFractionDigits: by === 1 && v >= 100 ? 0 : v >= 100 ? 0 : v >= 10 ? 1 : 2 })}${unit}`;
  };
  const whole = (n) => Math.round(n).toLocaleString('en-US');
  const count = (n, one, many = `${one}s`) => `${whole(n)} ${Math.round(n) === 1 ? one : many}`;
  const money = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
  const time = (ms) => (ms == null ? '–' : ms >= 9950 ? `${Math.round(ms / 1000)} s` : ms >= 995 ? `${(ms / 1000).toFixed(1)} s` : ms >= 10 ? `${Math.round(ms)} ms` : `${Math.round(ms * 10) / 10} ms`);
  const percent = (x) => (x > 0 && x < 0.01 ? 'under 1%' : `${Math.round(x * 100)}%`);
  const share = (x) => (x > 0 && x < 0.0005 ? 'under 0.1%' : `${(x * 100).toFixed(1)}%`);
  const times = (x) => `${x >= 10 ? Math.round(x) : Math.round(x * 10) / 10}×`;
  const date = (ts, more) => new Date(ts * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...more });
  const utcDate = (ts) => date(ts, { timeZone: 'UTC' });
  const clock = (ts) => new Date(ts * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const ago = (ts) => { const m = Math.round((Date.now() / 1000 - ts) / 60); return m < 1 ? 'just now' : m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

  // Each allowance: what it is, whose, and its unit after a number
  const METERS = {
    do_reads: ['Rows read', 'Durable Objects', ''], do_writes: ['Rows written', 'Durable Objects', ''],
    do_duration: ['Time awake', 'Durable Objects', ' GB-s'], do_requests: ['Requests', 'Durable Objects', ''],
    do_storage: ['Data kept', 'Durable Objects', ' GB'], requests: ['Requests', 'Worker', ''], cpu: ['CPU time', 'Worker', ' ms'],
    d1_reads: ['Rows read', 'D1 databases', ''], d1_writes: ['Rows written', 'D1 databases', ''], d1_storage: ['Data kept', 'D1 databases', ' GB'],
    builds: ['Build minutes', 'Workers Builds', ' min'],
  };
  const amount = (id, n) => (METERS[id][2] === ' GB' && n > 0 && n < 0.1 ? `${short(n * 1000)} MB` : `${short(n)}${METERS[id][2]}`);
  // the ones that cost most first, then the fullest
  const byWorst = (a, b) => b.cost - a.cost || b.projected / b.included - a.projected / a.included;
  const nameOf = (id) => `${METERS[id][1]}: ${METERS[id][0].toLowerCase()}`;
  const PARTS = {
    Tenant: 'Servers’ stats', ServerLink: 'Mod connections', Presence: 'Who’s online', LiveRelay: 'Liveview', LiveCopy: 'Liveview’s world copies',
    RewindStore: 'Rewinds', DiscordRelay: 'Discord posts', DiscordGateway: 'Discord bot’s status', Limiter: 'Rate limits', Other: 'Other',
  };

  // ---------- the theme switch, as on the site's other pages ----------
  const toggle = $('#theme-toggle');
  const sync = () => toggle.setAttribute('aria-checked', String(document.documentElement.dataset.theme === 'dark'));
  sync();
  toggle.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch {}
    sync();
    for (const c of charts) c.draw();
  });
  $('#internal-tabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

  // ---------- tooltip ----------
  const tip = h('div', { class: 'tooltip', role: 'status', hidden: true });
  document.body.append(tip);
  function showTip(x, y, kids) {
    tip.replaceChildren(...kids.filter(Boolean));
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, x + 14 + r.width > innerWidth - 8 ? x - r.width - 14 : x + 14)}px`;
    tip.style.top = `${Math.max(8, y + 14 + r.height > innerHeight - 8 ? y - r.height - 14 : y + 14)}px`;
  }
  const hideTip = () => { tip.hidden = true; };
  const tipRow = (label, value, color, line) => h('div', { class: 'sa-tip-row' }, h('span', {}, color ? h('i', { class: `sa-key${line ? ' line' : ''}`, style: `background:${color}` }) : null, label), h('b', { text: value }));

  // ---------- charts ----------
  // spec: { n, kind: 'line' | 'bar', series: [{ label, color, values }], x(i) → its label, every (points between labels), y(v) → text,
  //         after(box, { L, w, T, ht, Y }): called once it's drawn, to put something over it,
//         tip(i) → nodes, bands: [[i, i]], ticks: [i], even: a value to draw a dashed line at, label (for screen readers) }
  const charts = new Set();
  function chart(spec) {
    const box = h('div', { class: `sa-chart${spec.short ? ' short' : ''}` });
    const c = { draw: () => box.isConnected && draw(box, spec) };
    // how much of each color is in it, for the page's pixels (internalpixels.js)
    box.mcsMix = () => spec.series.map((x) => [x.color, x.values.reduce((a, v) => a + (v || 0), 0)]);
    charts.add(c);
    new ResizeObserver(c.draw).observe(box);
    return box;
  }
  function draw(box, { n, kind, series, x, every, y: say, tip: tipOf, bands = [], ticks = [], even = null, label, after }) {
    const W = box.clientWidth, H = box.clientHeight;
    if (!W || !H) return;
    const L = 52, R = 6, T = 10, B = 22, w = Math.max(10, W - L - R), ht = Math.max(10, H - T - B);
    const top = Math.max(even || 0, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
    const raw = (top || 4) / 4, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw * 0.999);
    const max = Math.max(step, Math.ceil(top / step - 1e-9) * step), band = w / n;
    const Y = (v) => T + ht - (v / max) * ht, X = (i) => L + band * i + band / 2;
    const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label });
    for (const [a, b] of bands) svg.append(sv('rect', { x: L + band * a, y: T, width: Math.max(3, band * (b - a + 1)), height: ht, fill: 'var(--warning)', opacity: 0.16 }));
    for (let v = 0; v <= max * 1.0001; v += step) {
      const at = Math.round(Y(v)) + 0.5;
      svg.append(sv('line', { x1: L, x2: W - R, y1: at, y2: at, style: `stroke:var(${v ? '--grid' : '--axis'})` }), sv('text', { x: L - 7, y: at + 3.5, 'text-anchor': 'end', text: v ? say(v) : '0' }));
    }
    // a label every `every` points, counted back from the newest, and fewer of them where they wouldn't fit
    const skip = every * Math.max(1, Math.ceil(((n / every) * 62) / w));
    for (let i = n - 1; i >= 0; i -= skip) if (X(i) > L + 14) svg.append(sv('text', { x: Math.min(X(i), W - R - 18), y: H - 6, 'text-anchor': 'middle', text: x(i) }));
    for (const s of series) {
      if (kind === 'bar') {
        const gap = band > 6 ? 2 : band > 3 ? 1 : 0;
        s.values.forEach((v, i) => { if (v > 0) svg.append(sv('rect', { x: L + band * i + gap / 2, y: Math.min(Y(v), T + ht - 1), width: Math.max(1, band - gap), height: Math.max(1, T + ht - Y(v)), style: `fill:${s.color}` })); });
      } else {
        let d = '', on = false;
        s.values.forEach((v, i) => { if (v == null) { on = false; return; } d += `${on ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; on = true; });
        svg.append(sv('path', { d, fill: 'none', 'stroke-width': 2, 'stroke-linejoin': 'round', style: `stroke:${s.color}` }));
      }
    }
    if (even != null) svg.append(sv('line', { x1: L, x2: W - R, y1: Y(even), y2: Y(even), 'stroke-width': 2, 'stroke-dasharray': '5 4', style: 'stroke:var(--ink-2)' }));
    for (const i of ticks) svg.append(sv('rect', { x: L + band * i, y: T + ht - 8, width: 2, height: 8, style: 'fill:var(--ink-2)' }));
    const guide = sv('line', { y1: T, y2: T + ht, visibility: 'hidden', style: 'stroke:var(--axis)' });
    const dots = kind === 'line' ? series.map((s) => sv('circle', { r: 4, 'stroke-width': 2, visibility: 'hidden', style: `fill:${s.color};stroke:var(--surface)` })) : [];
    const hit = sv('rect', { x: L, y: 0, width: w, height: H, fill: 'transparent' });
    const move = (ev) => {
      const i = Math.max(0, Math.min(n - 1, Math.floor((ev.clientX - svg.getBoundingClientRect().left - L) / band)));
      guide.setAttribute('x1', X(i)); guide.setAttribute('x2', X(i)); guide.setAttribute('visibility', 'visible');
      dots.forEach((dot, k) => { const v = series[k].values[i]; dot.setAttribute('visibility', v == null ? 'hidden' : 'visible'); if (v != null) { dot.setAttribute('cx', X(i)); dot.setAttribute('cy', Y(v)); } });
      showTip(ev.clientX, ev.clientY, tipOf(i));
    };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', () => { hideTip(); for (const e of [guide, ...dots]) e.setAttribute('visibility', 'hidden'); });
    svg.append(guide, ...dots, hit);
    box.replaceChildren(svg);
    after?.(box, { L, w, T, ht, Y });
  }
  const legend = (...items) => h('div', { class: 'sa-legend' }, items.filter(Boolean).map(([kind, text, color]) => h('span', {}, h('i', { class: kind, style: color ? `background:${color}` : null }), text)));

  // ---------- pieces ----------
  const card = (title, sub, ...kids) => h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: title }), sub ? h('span', { class: 'card-sub', text: sub }) : null), kids);
  const dot = (state) => h('i', { class: 'pf-dot', 'data-s': state, 'aria-hidden': 'true' });
  const fig = (name, value, sub) => h('div', {}, h('dt', { text: name }), h('dd', {}, value, sub ? h('small', { text: sub }) : null));
  const seg = (label, options, value, pick) => h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(v === value), text, onclick: () => pick(v) })));
  function hbars(rows, id) {
    const max = Math.max(...rows.map((r) => r.n), 0) || 1, sum = rows.reduce((n, r) => n + r.n, 0) || 1;
    return h('div', { class: 'sa-hbars' }, rows.map((r) => [h('span', { class: 'l', title: r.name, text: r.name }), h('span', { class: 't' }, h('i', { style: `width:${(r.n / max) * 100}%` })),
      h('span', { class: 'v', text: amount(id, r.n) }), h('span', { class: 'p', text: percent(r.n / sum) })]));
  }

  // ---------- right now, and the month's bill ----------
  function nowCard({ now: n }) {
    const u = n.usual, part = n.requests ? n.failed / n.requests : 0;
    const title = { ok: 'Running well', warn: 'Some trouble', bad: 'In trouble', quiet: 'No requests' }[n.state];
    const slow = u.p95 && n.p95 >= u.p95 * 1.5, failing = part >= 0.005 && n.failed >= 5;
    const say = n.state === 'quiet' ? 'Nothing has asked the site for anything in the last hour. Either it’s down or Cloudflare’s numbers are late.'
      : [slow ? `The slowest requests take ${times(n.p95 / u.p95)} as long as usual. ` : 'Requests are answered as fast as usual. ', failing ? `${share(part)} of all requests failed in the last hour.` : n.failed ? `Only ${share(part)} of all requests failed.` : 'None failed in the last hour.'];
    return h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Right now' }), h('span', { class: 'card-sub', text: 'the last hour, against the last 7 days' })),
      h('div', { class: 'pf-big' }, dot(n.state), title), h('p', { class: 'pf-say' }, say),
      h('dl', { class: 'pf-figs' },
        fig('Requests a minute', short(n.requests / 60), `usually ${short(u.requests / 60)}`),
        fig('Typical answer', time(n.p50), `usually ${time(u.p50)}`),
        fig('Slowest 5%', time(n.p95), `usually ${time(u.p95)}`),
        fig('Failed', whole(n.failed), `usually ${whole(u.failed)} an hour`)));
  }
  function billCard({ month: m, meters, at }) {
    const length = m.to - m.from, done = Math.min(1, (at - m.from) / length), day = Math.min(Math.round(length / 86400), Math.floor((at - m.from) / 86400) + 1);
    const past = meters.filter((x) => x.state === 'will' || x.state === 'over'), extra = m.cost - m.price;
    const list = past.map((x) => nameOf(x.id)), names = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
    return h('section', { class: 'card pf-bill' }, h('div', { class: 'card-head' }, h('h2', { text: 'This month’s bill' }), h('span', { class: 'card-sub', text: 'an estimate, before tax' })),
      h('div', { class: 'pf-big' }, dot(past.length ? 'will' : meters.some((x) => x.state === 'tight') ? 'tight' : 'ok'), money(Math.round(m.cost * 100) / 100)),
      h('p', { class: 'pf-say' }, past.length ? [`${money(m.price)} for the plan and `, h('b', { text: money(Math.round(extra * 100) / 100) }), ` for going past what’s included. ${names} ${past.length === 1 ? 'goes' : 'go'} over.`] : `Just the plan: everything is heading to stay within what’s included.`,
        m.cost_fast > m.cost * 1.1 ? ` At the last 24 hours’ pace it would be ${money(Math.round(m.cost_fast * 100) / 100)}.` : null),
      h('div', { class: 'pf-month' }, h('span', { text: utcDate(m.from) }), h('b', { text: `Day ${day} of ${Math.round(length / 86400)}` }), h('span', { text: `resets ${utcDate(m.to)}` })),
      h('div', { class: 'pf-track', 'aria-hidden': 'true' }, h('i', { style: `width:${done * 100}%` })),
      m.billed ? null : h('p', { class: 'sa-note', text: 'The billing month couldn’t be read, so this goes by the calendar month. The token needs to read the account’s billing.' }));
  }

  // ---------- the last 24 hours' allowances: what one request or object may use, whatever is left of the month's ----------
  function dayCard({ limits: peaks, database }) {
    const mb = (n) => `${short(n / 1e6)} MB`;
    // `wrong`: it ran out, so its bar is full. Cloudflare doesn't say how much memory the Worker used (`used` is null), only when that failed.
    const row = (name, what, used, of, usedText, ofText, wrong, note) => { const s = wrong || (used != null && used >= of) ? 'bad' : used >= of * 0.8 ? 'warn' : 'ok';
      return h('div', { class: 'pf-limit', 'data-s': { bad: 'over', warn: 'tight', ok: 'ok' }[s] }, h('div', { class: 'name' }, name, h('small', { text: what })),
        used == null && !wrong ? h('div', { class: 'goes-to', style: 'grid-column:auto', text: usedText }) : h('div', { class: 'pf-bar', 'aria-hidden': 'true' }, h('i', { class: 'used', style: `width:${wrong ? 100 : Math.min(100, (used / of) * 100)}%` })),
        h('div', { class: 'of' }, used == null ? null : h('b', { text: usedText }), used == null ? ofText : ` of ${ofText}`),
        h('div', { class: 'pf-verdict' }, dot(s), wrong || { bad: 'At the limit', warn: 'Close', ok: 'Fine' }[s]),
        used == null && wrong ? h('div', { class: 'goes-to', text: usedText }) : note ? h('div', { class: 'goes-to', text: note }) : null); };
    return card('24h allowances', 'the most reached in the last 24 hours; past these, requests fail', h('div', { class: 'pf-limits' },
      row('Memory', 'the Worker', null, 128e6, peaks.worker_memory ? `${count(peaks.worker_memory, 'request')} failed because it was full. Many share one Worker’s memory at a time.` : 'No request failed because it was full.', '128 MB', peaks.worker_memory ? 'Ran out' : null),
      row('Memory', peaks.memory ? `shared by Durable Objects: ${PARTS[peaks.memory.part]}` : 'shared by Durable Objects', peaks.memory?.bytes || 0, 128e6, mb(peaks.memory?.bytes || 0), '128 MB', peaks.object_memory ? 'Ran out' : null,
        peaks.memory?.server ? `Highest at ${peaks.memory.server}. Several servers can share this memory.` : null),
      row('CPU in one request', 'the longest', peaks.cpu, 300_000, time(peaks.cpu), '5 min', peaks.out_of_cpu ? 'Ran out' : null),
      row('One D1 database', 'the biggest, now', database, 10e9, mb(database), '10 GB')));
  }

  // ---------- the month's allowances ----------
  function limitRow(m, done) {
    const full = (n) => Math.min(100, (n / m.included) * 100);
    const verdict = { ok: 'On track', tight: 'Close', will: m.runs_out ? `Runs out ${utcDate(m.runs_out)}` : 'Will go over', over: 'Used up' }[m.state];
    const heading = m.projected / m.included, more = m.fast / m.included;
    const has = m.stored ? m.latest : m.used; // what's kept doesn't add up over the month: there's only what there is now
    return h('div', { class: 'pf-limit', 'data-s': m.state },
      h('button', { type: 'button', class: 'name pf-open', 'aria-expanded': String(view.open.has(m.id)), 'aria-controls': `pf-history-${m.id}`, 'aria-label': `${nameOf(m.id)}, history`, onclick: () => toggleHistory(m.id) },
        h('span', {}, METERS[m.id][0], h('small', { text: METERS[m.id][1] })), sv('svg', { viewBox: '0 0 12 12', width: 12, height: 12, 'aria-hidden': 'true' }, sv('path', { d: 'M1 3h2v2h2v2h2V5h2V3h2v2H9v2H7v2H5V7H3V5H1z', fill: 'currentColor' }))),
      h('div', { class: 'pf-bar', 'aria-hidden': 'true' }, h('i', { class: 'goes', style: `width:${full(m.projected)}%` }), h('i', { class: 'used', style: `width:${full(has)}%` }), m.stored ? null : h('i', { class: 'even', style: `left:${done * 100}%` })),
      h('div', { class: 'of' }, h('b', { text: amount(m.id, has) }), ` of ${amount(m.id, m.included)}`),
      h('div', { class: 'pf-verdict' }, dot(m.state), verdict),
      h('div', { class: 'goes-to' }, m.stored ? 'Kept now. Heading for an average of ' : 'Heading for ', h('b', { text: amount(m.id, m.projected) }), ` (${heading >= 2 ? `${times(heading)} what’s included` : percent(heading)})`,
        m.stored ? ' over the month' : ` · ${amount(m.id, m.pace)} a day`, m.frame.set ? `, going by ${frameText(m.frame)}` : null,
        !m.stored && m.state !== 'ok' && m.fast > m.projected * 1.1 ? ` · ${more >= 2 ? times(more) : percent(more)} at the last 24 hours’ pace` : null,
        m.cost ? [' · ', h('b', { text: `+${money(Math.round(m.cost * 100) / 100)}` })] : null));
  }
  // ---------- an allowance's history, and the timeframe its rate is worked out from ----------
  const HOUR = 3600, BAR = 6; // hours to a bar: by the hour, a month of them would be too thin to see
  const moment = (ts) => `${date(ts)}, ${clock(ts).replace(':00', '')}`;
  const frameText = (f) => `${moment(f.from)} to ${f.live ? 'now' : moment(f.to)}`;
  const signed = (id, n) => `${n < 0 ? '−' : '+'}${amount(id, Math.abs(n))}`;
  let busy = false; // someone's picking a timeframe, or it's being saved: the page isn't drawn again meanwhile
  function toggleHistory(id) {
    const item = $(`[data-meter="${id}"]`), open = !view.open.has(id);
    if (open) view.open.add(id); else view.open.delete(id);
    $('.pf-open', item).setAttribute('aria-expanded', String(open));
    $('.pf-history', item)?.remove();
    if (open) item.append(history(D.meters.find((m) => m.id === id)));
  }
  const limitItem = (m, done) => h('div', { class: 'pf-item', 'data-meter': m.id }, limitRow(m, done), view.open.has(m.id) ? history(m) : null);

  function history(m) {
    const { id, stored } = m, { from: first, end, series } = D.hours, all = series[id], min = 3 * HOUR;
    const n = Math.ceil(all.length / BAR), last = first + all.length * HOUR;
    const bars = Array.from({ length: n }, (_, i) => { const part = all.slice(i * BAR, (i + 1) * BAR); return stored ? part.at(-1) : part.reduce((a, b) => a + b, 0); });
    // The share of what's included that was used, at the end of each hour: a running total that starts again with each billing month, a line
    // for each. What's kept doesn't add up, so its share is of what was there at the time.
    const shares = Array(n * BAR).fill(null), months = stored ? [first] : D.hours.starts;
    const lines = months.map((start, k) => {
      const values = Array(n * BAR).fill(null), until = Math.min(all.length, k + 1 < months.length ? (months[k + 1] - first) / HOUR : all.length);
      let sum = start < first ? D.hours.before[id] : 0;
      if (sum != null) for (let i = Math.max(0, Math.floor((start - first) / HOUR)); i < until; i++) { sum = stored ? all[i] : sum + all[i]; shares[i] = values[i] = (sum / m.included) * 100; }
      return { color: 'var(--series-1)', values };
    });
    const near = Math.max(...shares) >= 25; // (far below it, the line for all of it would flatten the rest)
    const portion = (v) => `${v.toLocaleString('en-US', v < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: v >= 10 ? 1 : 2 })}%`;
    let f = { ...m.frame }, saved = m.frame, wait = 0;
    const color = 'var(--series-1)';
    const say = h('p', { class: 'pf-rate' }), wrong = h('p', { class: 'sa-err', role: 'alert', hidden: true });
    const reset = h('button', { type: 'button', class: 'btn', text: 'Reset', title: stored ? 'Back to staying as it is now' : 'Back to the last 7 full days', onclick: () => save({ reset: true }) });
    // the rate of what's between the edges, while they're moved; where it's heading comes back from the server
    const rate = () => { const part = all.slice((f.from - first) / HOUR, (f.to - first) / HOUR); return stored ? (part.at(-1) - part[0]) / ((part.length - 1) / 24) : part.reduce((a, b) => a + b, 0) / (part.length / 24); };
    // two edges and what's outside them, over each of the two charts: moving one moves its twin
    const edges = (box) => ['from', 'to'].map((side) => h('button', {
      type: 'button', class: 'pf-edge', role: 'slider', 'aria-label': side === 'from' ? 'Start of the timeframe' : 'End of the timeframe', 'aria-orientation': 'horizontal',
      onkeydown: (ev) => {
        const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -24, PageUp: 24, Home: -1e6, End: 1e6 }[ev.key];
        if (!by) return;
        ev.preventDefault();
        hold();
        move(side, f[side] + by * (ev.shiftKey && Math.abs(by) === 1 ? 24 : 1) * HOUR);
        clearTimeout(wait);
        wait = setTimeout(commit, 700);
      },
      onpointerdown: (ev) => {
        if (ev.button) return;
        ev.preventDefault();
        const grip = ev.currentTarget;
        clearTimeout(wait);
        hold(); hideTip(); grip.focus({ preventScroll: true }); grip.setPointerCapture(ev.pointerId);
        const { at } = overs.find((o) => o.handles.includes(grip));
        const drag = (e) => { const r = $('svg', box()).getBoundingClientRect(); move(side, first + ((e.clientX - r.left - at.L) / at.w) * n * BAR * HOUR); };
        const drop = () => { grip.removeEventListener('pointermove', drag); commit(); };
        grip.addEventListener('pointermove', drag);
        grip.addEventListener('lostpointercapture', drop, { once: true });
      },
    }, h('i', {})));
    const hint = (text) => (D.me.pick ? text : '');
    const mean = h('div', { class: 'pf-mean' });
    const overs = [() => box, () => quota].map((of) => ({ handles: edges(of), dim: [h('div', { class: 'pf-out' }), h('div', { class: 'pf-out' })], at: null }));
    for (const o of overs) for (const e of o.handles) e.hidden = !D.me.pick; // (someone here by a temporary link only looks)
    const over = (o, ...more) => (b, where) => { const held = o.handles.find((e) => e === document.activeElement); o.at = where; b.append(...o.dim, ...more, ...o.handles); place(); held?.focus({ preventScroll: true }); };
    const hold = () => { busy = true; asked++; main.removeAttribute('aria-busy'); }; // (an answer on its way would draw over this)
    function move(side, t) {
      const [lo, hi] = side === 'from' ? [first, f.to - min] : [f.from + min, end];
      f = { ...f, set: true, [side]: Math.max(lo, Math.min(hi, Math.round(t / HOUR) * HOUR)) };
      f.live = f.to === end;
      place();
    }
    function place() {
      for (const { at, dim, handles } of overs) {
        if (!at) continue;
        const X = (t) => at.L + ((t - first) / (n * BAR * HOUR)) * at.w, a = X(f.from), b = X(f.to), on = f.set || !stored;
        const box_ = (e, x, w) => { e.style.left = `${x}px`; e.style.width = `${Math.max(0, w)}px`; e.style.top = `${at.T}px`; e.style.height = `${at.ht}px`; };
        box_(dim[0], at.L, a - at.L); box_(dim[1], b, at.L + at.w - b);
        for (const e of dim) e.hidden = !on;
        handles.forEach((e, i) => { e.style.left = `${i ? b : a}px`; e.style.top = `${at.T}px`; e.style.height = `${at.ht}px`; });
        mean.hidden = stored;
        if (!stored && at === overs[0].at) { mean.style.left = `${a}px`; mean.style.width = `${b - a}px`; mean.style.top = `${at.Y((rate() / 24) * BAR)}px`; }
      }
      for (const { handles } of overs) handles.forEach((e, i) => { const t = i ? f.to : f.from; for (const [k, v] of Object.entries({ min: first, max: end, now: t, text: i && f.live ? 'Now' : moment(t) })) e.setAttribute(`aria-value${k}`, v); });
      say.replaceChildren(...(stored && !f.set ? ['Expected to stay at ', h('b', { text: amount(id, m.latest) }), '. ', hint('Drag the edges to expect it to grow as it did in a timeframe.')]
        : [h('b', { text: stored ? `${signed(id, rate())} a day` : `${amount(id, rate())} a day` }), ` ${f.set ? `from ${frameText(f)}` : 'over the last 7 full days'}. `, f.set ? '' : hint('Drag the edges to go by another timeframe.')]));
      reset.hidden = !f.set || !D.me.pick;
    }
    function commit() {
      clearTimeout(wait);
      if (f.from === saved.from && f.to === saved.to && f.live === saved.live) { f = { ...saved }; place(); busy = false; return; }
      save({ from: f.from, to: f.live ? null : f.to });
    }
    async function save(what) {
      hold();
      clearTimeout(wait);
      wrong.hidden = true;
      const mine = asked, focused = document.activeElement === reset;
      try {
        const res = await fetch('/api/internal/performance', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ meter: id, ...what }) });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || `It wasn’t saved (HTTP ${res.status}).`);
        if (mine !== asked) return; // (an edge was moved again meanwhile: that one's answer counts)
        D.meters = out.meters; D.month = out.month;
        m = D.meters.find((x) => x.id === id);
        saved = m.frame; f = { ...saved };
        place();
        // only what the numbers are in is drawn again, so the edge that was moved stays in hand
        $('.pf-bill').replaceWith(billCard(D));
        $('.pf-limit', $(`[data-meter="${id}"]`)).replaceWith(limitRow(m, monthDone(D)));
        if (focused) overs[0].handles[0].focus({ preventScroll: true });
      } catch (e) {
        if (mine !== asked) return;
        f = { ...saved };
        place();
        wrong.textContent = e.message;
        wrong.hidden = false;
      }
      busy = false;
      if (view.range !== D.range) load(); // (another range was asked for just before)
    }
    const box = chart({
      n, kind: 'bar', every: 20, x: (i) => date(first + i * BAR * HOUR), y: (v) => amount(id, v), label: `${nameOf(id)} over the last 31 days`, series: [{ color, values: bars }],
      tip: (i) => { const a = first + i * BAR * HOUR, b = Math.min(a + BAR * HOUR, last); return [h('div', { class: 'sa-tip-day', text: `${date(a)}, ${clock(a)} – ${i === n - 1 ? 'now' : clock(b)}` }), tipRow(stored ? 'Kept' : 'Used', amount(id, bars[i]))]; },
      after: over(overs[0], mean),
    });
    const quota = chart({
      n: n * BAR, kind: 'line', every: 20 * BAR, x: (i) => date(first + i * HOUR), y: portion, label: `How much of ${nameOf(id)} was used, in percent, over the last 31 days`, series: lines, even: near ? 100 : null,
      ticks: months.filter((t) => t > first).map((t) => Math.floor((t - first) / HOUR)),
      tip: (i) => { const k = Math.min(i, all.length - 1), v = shares[k]; return [h('div', { class: 'sa-tip-day', text: k === all.length - 1 ? 'Now' : moment(first + (k + 1) * HOUR) }),
        v == null ? tipRow('Not known', '') : tipRow(stored ? 'Kept' : 'Used that month', portion(v), color, true), v == null ? null : tipRow('Of what’s included', `${amount(id, (v / 100) * m.included)} of ${amount(id, m.included)}`)]; },
      after: over(overs[1]),
    });
    place();
    return h('div', { class: 'pf-history', id: `pf-history-${id}` },
      legend(['sa-key', stored ? 'Kept' : `Used, every ${BAR} hours`, color], stored ? null : ['sa-key dash', 'Average in the timeframe']),
      box,
      legend(['sa-key line', stored ? 'Share of what’s included' : 'Share of what’s included, used so far each month', color], near ? ['sa-key dash', 'All of it'] : null, !stored && months.some((t) => t > first) ? ['pf-key ship', 'New month'] : null),
      quota, h('div', { class: 'pf-pick' }, say, reset), wrong);
  }

  const monthDone = ({ month: m, at }) => Math.min(1, (at - m.from) / (m.to - m.from));
  function limitsCard({ meters, month: m, at }) {
    const done = monthDone({ month: m, at }), all = [...meters].sort(byWorst);
    const small = all.filter((x) => x.state === 'ok' && x.projected < x.included * 0.1), main = all.filter((x) => !small.includes(x));
    return card('Monthly allowances', 'what Workers Paid includes, the costliest first; open one for its history',
      legend(['pf-key', 'Used'], ['pf-key goes', `By ${utcDate(m.to)}, at the last 7 days’ pace or a timeframe you pick`], ['pf-key even', 'How far the month is']),
      h('div', { class: 'pf-limits' }, main.map((x) => limitItem(x, done))),
      small.length ? h('details', { class: 'sa-jars', open: view.small, ontoggle: (ev) => { view.small = ev.target.open; } }, h('summary', { text: `${small.length} more, heading for under 10%` }), h('div', { class: 'pf-limits' }, small.map((x) => limitItem(x, done)))) : null,
      h('p', { class: 'sa-note' }, 'Past an allowance nothing stops: the extra is billed. Data kept is billed by its average over the month. Logs have an allowance too (50 GB), but Cloudflare only shows it in ',
        h('a', { href: 'https://dash.cloudflare.com/?to=/:account/billing/billable-usage', target: '_blank', rel: 'noopener', text: 'its own dashboard' }), '.'));
  }

  // ---------- speed and errors ----------
  const RANGES = [['24h', '24 hours'], ['7d', '7 days'], ['30d', '30 days']];
  const view = { range: RANGES.some(([v]) => v === store.get('range')) ? store.get('range') : '24h', meter: METERS[store.get('meter')] ? store.get('meter') : null, small: false, open: new Set() };
  const spellTime = (s) => { const same = new Date(s.from * 1000).toDateString() === new Date(s.to * 1000).toDateString(); return `${date(s.from)}, ${clock(s.from)} – ${same ? '' : `${date(s.to)}, `}${clock(s.to)}`; };
  const WHY = {
    memory: (w) => `The Worker ran out of memory (${count(w.n, 'request')})`, deploy: (w) => (w.n === 1 ? 'A new version went live' : `${w.n} new versions went live`),
    traffic: (w) => `${times(w.times)} the usual traffic`, part: (w) => `Slower part: ${PARTS[w.part] || w.part}, ${time(w.ms)}, usually ${time(w.was)}`,
    d1: (w) => `The directory database was slow: ${time(w.ms)}, usually ${time(w.was)}`, cpu: (w) => `Requests needed more CPU: ${time(w.ms)}, usually ${time(w.was)}`,
  };
  function speedSection(d) {
    const { points: ps, step, deploys, spells, from } = d.timeline, at = (t) => Math.floor((t - from) / step);
    const n = ps.length, shown = d.range === '24h' ? (i) => clock(ps[i].t).replace(':00', '') : (i) => date(ps[i].t);
    const minutes = ps.map((p) => Math.max(1, Math.min(step, d.at - p.t - 120) / 60)); // (the last point is still filling)
    const base = {
      n, x: shown, every: { '24h': 12, '7d': 24, '30d': 20 }[d.range],
      bands: spells.map((s) => [at(s.from), Math.min(n - 1, at(s.to) - 1)]),
    };
    const when = (i) => h('div', { class: 'sa-tip-day', text: `${date(ps[i].t)}, ${clock(ps[i].t)} – ${clock(ps[i].t + step)}` });
    const failed = ps.map((p) => Math.max(p.failed, p.pages));
    const shipped = new Map(deploys.map((x) => [at(x.t), x.n]));
    const blue = 'var(--sa-2)', green = 'var(--series-1)';
    return [
      h('div', { class: 'sa-section-row' }, h('h2', { class: 'sa-section', text: 'Speed and errors' }), seg('Time shown', RANGES, view.range, (v) => { view.range = v; store.set('range', v); load(); })),
      card('Time to answer', 'every request to the Worker, the mods’ included',
        legend(['sa-key line', 'Typical', green], ['sa-key line', 'Slowest 5%', blue], spells.length ? ['pf-key spell', 'Slow or failing'] : null, deploys.length ? ['pf-key ship', 'New version live'] : null),
        chart({ ...base, kind: 'line', ticks: [...shipped.keys()], y: time, label: `Time to answer over the last ${RANGES.find(([v]) => v === d.range)[1]}`,
          series: [{ color: green, values: ps.map((p) => p.p50) }, { color: blue, values: ps.map((p) => p.p95) }],
          tip: (i) => [when(i), tipRow('Typical', time(ps[i].p50), green, true), tipRow('Slowest 5%', time(ps[i].p95), blue, true), shipped.has(i) ? tipRow('New versions live', shipped.get(i)) : null] })),
      h('div', { class: 'grid2' },
        card('Requests', 'a minute', chart({ ...base, bands: [], kind: 'bar', short: true, y: short, label: 'Requests a minute', series: [{ color: green, values: ps.map((p, i) => p.requests / minutes[i]) }],
          tip: (i) => [when(i), tipRow('A minute', short(ps[i].requests / minutes[i])), tipRow('In all', whole(ps[i].requests))] })),
        card('Failed', failed.some(Boolean) ? `${whole(failed.reduce((a, b) => a + b, 0))} in all` : 'none', chart({ ...base, bands: [], kind: 'bar', short: true, y: short, label: 'Failed requests', series: [{ color: 'var(--critical)', values: failed }],
          tip: (i) => [when(i), tipRow('Failed', whole(failed[i])), ps[i].memory ? tipRow('Out of memory', whole(ps[i].memory)) : null, tipRow('Of all requests', share(ps[i].requests ? failed[i] / ps[i].requests : 0))] }))),
      h('div', { class: 'grid2' }, spellsCard(d), failedCard(d)),
    ];
  }
  function spellsCard({ timeline: { spells } }) {
    return card('Slow spells', spells.length ? 'newest first, with what stood out at the time' : null, spells.length
      ? h('ul', { class: 'pf-spells pf-more', tabindex: '0', 'aria-label': 'Slow spells' }, spells.map((s) => h('li', {}, h('div', { class: 'when' }, dot(s.p95 >= s.usual * 3 || s.failed >= s.requests * 0.02 ? 'bad' : 'warn'), spellTime(s)),
        h('p', { text: `${s.slow ? `The slowest 5% took ${time(s.p95)}, usually ${time(s.usual)}. ` : ''}${s.failed ? `${whole(s.failed)} of ${count(s.requests, 'request')} failed.` : ''}` }),
        s.why.length ? h('div', { class: 'why' }, s.why.map((w) => h('span', { class: 'sa-tag', text: WHY[w.what](w) }))) : h('p', { class: 'sa-note', style: 'margin-top:4px', text: 'Nothing else stood out.' }))))
      : h('p', { class: 'sa-note', text: 'None: the site answered as fast as usual all along, and next to nothing failed.' }));
  }
  function failedCard({ timeline: { paths } }) {
    return card('What failed', 'pages and files that got a 5xx, for visitors and mods', !paths ? h('p', { class: 'sa-note', text: 'Cloudflare didn’t give these. The token needs to read the zone’s analytics.' })
      : paths.length ? h('table', { class: 'sa-table' }, h('thead', {}, h('tr', {}, h('th', { text: 'Address' }), h('th', { class: 'num', text: 'Answer' }), h('th', { class: 'num', text: 'Times' }))),
        h('tbody', {}, paths.map((p) => h('tr', {}, h('td', { class: 'pf-path', text: p.path }), h('td', { class: 'num', text: p.status }), h('td', { class: 'num', text: whole(p.n) })))))
        : h('p', { class: 'sa-note', text: 'Nothing did.' }));
  }

  // ---------- what uses it ----------
  function usesSection(d) {
    const worst = [...d.meters].sort(byWorst)[0].id;
    const id = view.meter || worst, m = d.meters.find((x) => x.id === id), values = d.daily[id], n = values.length;
    const dayName = (i) => utcDate(Date.parse(`${d.days[i]}T00:00:00Z`) / 1000), length = Math.round((d.month.to - d.month.from) / 86400);
    const even = m.stored ? m.included : m.included / length, near = even <= Math.max(...values) * 4;
    const pick = h('select', { class: 'adm-input', 'aria-label': 'Allowance shown' }, Object.keys(METERS).map((k) => h('option', { value: k, text: nameOf(k) })));
    pick.value = id;
    pick.addEventListener('change', () => { view.meter = pick.value; store.set('meter', pick.value); render(); });
    const rows = (list, name) => { const all = list.map((x) => ({ name: name(x), n: x.use[id] || 0 })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n); return all.length > 9 ? [...all.slice(0, 8), { name: `${all.length - 8} more`, n: all.slice(8).reduce((s, x) => s + x.n, 0) }] : all; };
    const parts = rows(d.users.parts, (x) => PARTS[x.id] || x.id), servers = rows(d.users.servers, (x) => x.name || 'A deleted server');
    const color = 'var(--series-1)';
    return [
      h('div', { class: 'sa-section-row' }, h('h2', { class: 'sa-section', text: 'What uses it' }), h('label', { class: 'sa-window' }, 'Allowance', pick)),
      card(nameOf(id), m.stored ? 'kept each day' : 'each day, in UTC',
        legend(['sa-key', m.stored ? 'Kept' : 'Used', color], near ? ['sa-key dash', m.stored ? 'What’s included' : `What’s included, spread over the month: ${amount(id, even)} a day`] : null),
        chart({ n, kind: 'bar', every: 5, x: dayName, y: (v) => amount(id, v), even: near ? even : null, label: `${nameOf(id)}, by day`, series: [{ color, values }],
          tip: (i) => [h('div', { class: 'sa-tip-day', text: `${dayName(i)}${i === n - 1 ? ', so far' : ''}` }), tipRow(m.stored ? 'Kept' : 'Used', amount(id, values[i]))] })),
      parts.length || servers.length ? h('div', { class: 'grid2' },
        card('By part of the site', id === 'do_storage' ? 'now' : 'the last 7 days', hbars(parts, id)),
        card('By server', servers.length ? 'the last 7 days' : null, servers.length ? hbars(servers, id) : h('p', { class: 'sa-note', text: 'Cloudflare doesn’t say how much each server keeps.' }))) : null,
    ];
  }

  // ---------- the page ----------
  let D = null, asked = 0;
  function render() {
    charts.clear();
    hideTip();
    main.replaceChildren(...[
      h('div', { class: 'sa-head' }, h('div', {}, h('h1', { class: 'page-title', text: 'Performance' }), h('div', { class: 'sa-head-sub' }, h('span', { text: `Cloudflare’s own numbers for the site, from ${ago(D.at)}` }), h('button', { type: 'button', class: 'btn btn-quiet', text: 'Refresh', onclick: load })))),
      h('div', { class: 'pf-top' }, nowCard(D), billCard(D)), dayCard(D), limitsCard(D), speedSection(D), usesSection(D),
      h('p', { class: 'sa-note', text: 'Cloudflare estimates these from samples, a few minutes behind, so its bill can differ a little. Days are in UTC, as it bills; times of day are in your own time zone.' }),
    ].flat().filter(Boolean));
  }
  async function load() {
    const mine = ++asked;
    main.setAttribute('aria-busy', 'true');
    try {
      const res = await fetch(`/api/internal/performance?range=${view.range}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Something went wrong (HTTP ${res.status}).`);
      if (mine !== asked) return; // (another range was picked meanwhile)
      D = out;
      render();
    } catch (e) {
      if (mine !== asked) return;
      const said = h('p', { class: 'sa-err', role: 'alert' }, `${e.message} `, h('button', { type: 'button', class: 'btn', text: 'Try again', onclick: load }));
      if (D) { $('.pf-failed')?.remove(); view.range = D.range; render(); main.prepend(h('section', { class: 'card pf-failed' }, said)); } else main.replaceChildren(card('Performance', null, said));
    } finally { if (mine === asked) main.removeAttribute('aria-busy'); }
  }
  load();
  // kept fresh while someone's looking, but not while they're pointing at a chart
  setInterval(() => { if (D && !document.hidden && tip.hidden && !busy) load(); }, 120_000);
})();
