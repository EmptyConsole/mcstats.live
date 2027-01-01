// The square "pixel" particles, on a server's pages and the landing page. Loaded before the page's own script, which has:
//
//   mcsPixels.fx                  spark (one), burst (a few over a box), for the page's own effects
//   mcsPixels.start(colorsFor)    a click on empty background gives off a few, and dragging the mouse leaves a trail of them.
//                                 colorsFor(element, x, y) says their colors there, as CSS colors (one named more often is seen
//                                 more often); an empty list is the accent's. Each is given in many shades.
//   mcsPixels.vivid(what, prop)   the colors elements (or a selector's) really have, without the grays: a list for colorsFor
//   mcsPixels.boxes(target, x, y, sel, colorsOf)   colorsOf(box) for the box (sel) that's there. Beside the boxes, for the nearest one at
//                                 that height that isn't just the accent's color; the gaps between them go with the nearer one.
//
// Nobody whose device asks for less motion gets any.
(() => {
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Square "pixel" particles drawn on one full-screen canvas that only runs while particles exist.
  const fx = (() => {
    const cv = document.createElement('canvas');
    cv.className = 'fx-canvas';
    cv.setAttribute('aria-hidden', 'true');
    document.body.append(cv);
    const ctx = cv.getContext('2d');
    let parts = [], raf = 0, last = 0, dpr = 1;
    const resize = () => {
      dpr = window.devicePixelRatio || 1;
      cv.width = Math.round(window.innerWidth * dpr);
      cv.height = Math.round(window.innerHeight * dpr);
    };
    resize();
    window.addEventListener('resize', resize);
    const rand = (a, b) => a + Math.random() * (b - a);

    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, cv.width, cv.height);
      parts = parts.filter((p) => now - p.born < p.life);
      for (const p of parts) {
        p.vx *= 1 - 2 * dt;
        p.vy = p.vy * (1 - 2 * dt) + p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const age = (now - p.born) / p.life;
        const twinkle = p.twinkle ? 0.55 + 0.45 * Math.sin(now / 45 + p.phase) : 1;
        ctx.globalAlpha = Math.max(0, (1 - age * age) * twinkle);
        ctx.fillStyle = p.color;
        const s = Math.max(1, Math.round(p.size * dpr));
        ctx.fillRect(Math.round(p.x * dpr), Math.round(p.y * dpr), s, s);
      }
      ctx.globalAlpha = 1;
      raf = parts.length ? requestAnimationFrame(frame) : 0;
      if (!raf) cv.style.zIndex = '';
    }

    const api = {
      // Until they're gone, the particles are over the top bar rather than under it.
      raise() { cv.style.zIndex = '51'; },
      count: () => parts.length,
      // One particle at viewport coordinates (x, y). Ranges are [min, max].
      spark(x, y, { colors, vx = [-20, 20], vy = [-40, -10], g = 0, life = [500, 900], size = [2, 3] }) {
        if (reducedMotion()) return;
        parts.push({
          x, y, vx: rand(...vx), vy: rand(...vy), g,
          born: performance.now(), life: rand(...life), size: Math.round(rand(...size)),
          color: colors[Math.floor(Math.random() * colors.length)],
          twinkle: Math.random() < 0.6, phase: Math.random() * 6.28,
        });
        if (!raf) {
          last = performance.now();
          raf = requestAnimationFrame(frame);
        }
      },
      burst(rect, { count = 16, ...opts }) {
        for (let i = 0; i < count; i++) {
          api.spark(rect.left + Math.random() * rect.width, rect.top + Math.random() * rect.height, opts);
        }
      },
    };
    return api;
  })();

  // any CSS colour -> [r, g, b], as the browser paints it
  const dot = document.createElement('canvas');
  dot.width = dot.height = 1;
  const dotCtx = dot.getContext('2d', { willReadFrequently: true });
  const rgbOf = (css) => {
    dotCtx.clearRect(0, 0, 1, 1);
    dotCtx.fillStyle = '#808080'; // (what's left if it can't read the next one)
    dotCtx.fillStyle = css;
    dotCtx.fillRect(0, 0, 1, 1);
    return [...dotCtx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };

  const vivid = (what, prop = 'color') => [...(typeof what === 'string' ? document.querySelectorAll(what) : what)]
    .map((n) => getComputedStyle(n)[prop]).filter((css) => { const c = rgbOf(css); return Math.max(...c) - Math.min(...c) > 40; });

  const boxes = (target, x, y, sel, colorsOf) => {
    const own = target.closest(sel);
    if (own) return colorsOf(own);
    if (target.closest('.top, footer, dialog, [role="dialog"]')) return [];
    const near = [...document.querySelectorAll(sel)].map((n, i) => {
      const r = n.getBoundingClientRect();
      return { n, i, shown: r.height && r.width, above: Math.max(r.top - y, y - r.bottom, 0), aside: Math.max(r.left - x, x - r.right, 0) };
    }).filter((b) => b.shown && b.above <= 8).sort((a, b) => a.above - b.above || a.aside - b.aside || b.i - a.i); // (one inside another first)
    const plain = String(rgbOf(getComputedStyle(document.documentElement).getPropertyValue('--series-1').trim()));
    for (const { n } of near) {
      const list = colorsOf(n);
      if (list.some((css) => String(rgbOf(css)) !== plain)) return list;
    }
    return [];
  };

  // A click on the page's empty background, one that does nothing, gives off a few pixels.
  function start(colorsFor) {
    const CLICKABLE = 'a, button, input, select, textarea, label, summary, option, img, canvas:not([aria-hidden="true"] *), video, iframe, [contenteditable], [role="button"], [role="option"], [role="slider"], .tooltip, .toast, .lv-stage, .rw-stage, .ld-stage';
    const MOST = 600; // particles at once, however fast someone clicks
    // one shade of a colour: the same hue, more or less saturated, lighter or darker (more darker ones by day, lighter ones by night)
    const shade = ([r, g, b], dark) => {
      const [x, y, z] = [r / 255, g / 255, b / 255];
      const hi = Math.max(x, y, z), lo = Math.min(x, y, z), d = hi - lo, l = (hi + lo) / 2;
      const h = !d ? 0 : hi === x ? ((y - z) / d + 6) % 6 : hi === y ? (z - x) / d + 2 : (x - y) / d + 4;
      const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
      const by = dark ? -0.08 + Math.random() * 0.26 : -0.16 + Math.random() * 0.24;
      return `hsl(${Math.round(h * 60)} ${Math.round(100 * Math.min(1, s * (0.65 + Math.random() * 0.6)))}% ${Math.round(100 * Math.min(0.9, Math.max(0.15, l + by)))}%)`;
    };
    const isDark = () => getComputedStyle(document.documentElement).colorScheme === 'dark';
    const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--series-1').trim();
    // what the page says for there, in no order, as [r, g, b]
    const colorsAt = (target, x, y) => {
      const list = colorsFor(target, x, y);
      // (each with its own random number: a random comparison would leave the first ones near the front)
      return (list.length ? list : [accent()]).map((css) => [Math.random(), rgbOf(css)]).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
    };
    // is there a word of this element's own right there?
    const onText = (target, x, y) => target instanceof SVGTextContentElement || [...target.childNodes].some((n) => {
      if (n.nodeType !== 3 || !n.data.trim()) return false;
      const range = document.createRange();
      range.selectNodeContents(n);
      return [...range.getClientRects()].some((r) => x >= r.left - 3 && x <= r.right + 3 && y >= r.top && y <= r.bottom);
    });
    // Whether a press changed the page (closed a menu, kept a tooltip, picked something), whoever it was that listened for it: what
    // opens, closes, comes or goes from the moment it's pressed until the click is over. Setting something to what it is isn't a change.
    let down = null, did = false;
    const note = (list) => { did ||= list.some((r) => (r.type === 'childList' ? r.addedNodes.length + r.removedNodes.length > 0 : r.target.getAttribute(r.attributeName) !== r.oldValue)); };
    const seen = new MutationObserver(note);
    window.addEventListener('pointerdown', (e) => {
      seen.disconnect();
      did = false;
      down = e.isPrimary && e.button === 0 && !e.target.closest(CLICKABLE) ? [e.clientX, e.clientY] : null;
      if (down) seen.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['hidden', 'class', 'open', 'aria-expanded', 'aria-pressed', 'aria-selected'] });
    }, true);
    window.addEventListener('pointercancel', () => { seen.disconnect(); down = null; }, true);
    // Clicks in quick succession each give off their own: without this the browser takes them for a double click, and selects
    // whatever words are nearest.
    window.addEventListener('mousedown', (e) => { if (down && e.detail > 1 && !onText(e.target, e.clientX, e.clientY)) e.preventDefault(); });
    // (on the window, so everything else on the page has had the click first)
    window.addEventListener('click', (e) => {
      note(seen.takeRecords());
      seen.disconnect();
      const from = down, t = e.target, x = e.clientX, y = e.clientY;
      down = null;
      if (!from || did || !e.detail || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || reducedMotion()) return;
      if (Math.hypot(x - from[0], y - from[1]) > 4 || !(t instanceof Element) || t.closest(CLICKABLE)) return; // dragged, or let go elsewhere
      if (!['auto', 'default'].includes(getComputedStyle(t).cursor) || onText(t, x, y)) return;
      if (fx.count() > MOST) return;
      const dark = isDark();
      const base = colorsAt(t, x, y);
      if (t.closest('.top')) fx.raise();
      const n = 14, turn = Math.random() * 6.28;
      for (let i = 0; i < n; i++) {
        // all the way round, unevenly, a little more up than down, then drifting down as they fade
        const a = turn + ((i + Math.random() * 0.9) / n) * 6.28, v = 48 + Math.random() * 112;
        const vx = Math.cos(a) * v, vy = Math.sin(a) * v - 18;
        fx.spark(x - 1 + Math.cos(a) * 4, y - 1 + Math.sin(a) * 4, { colors: [shade(base[i % base.length], dark)], vx: [vx, vx], vy: [vy, vy], g: 90, life: [380, 850], size: [2, 4] });
      }
    });

    // Dragging the mouse leaves a thin trail of them behind it, over anything at all: words being selected, a chart being moved, a
    // link being carried off. Only the 3D views are left alone, where dragging looks around, and a finger, whose drag scrolls.
    const GAP = 9; // pixels of the way between one and the next
    let trail = null; // { x, y: where the last one was left, on: it's a drag by now, dark }
    window.addEventListener('pointerdown', (e) => {
      trail = e.pointerType !== 'touch' && e.isPrimary && e.button === 0 && !e.target.closest('.lv-stage, .rw-stage, .ld-stage, .p-model-canvas') && !reducedMotion()
        ? { x: e.clientX, y: e.clientY, on: false, dark: isDark() } : null;
    }, true);
    const follow = (e) => {
      if (!trail || !(e.target instanceof Element)) return;
      const { x, y } = trail, dx = e.clientX - x, dy = e.clientY - y, far = Math.hypot(dx, dy);
      if (far < (trail.on ? GAP : 5)) return;
      trail.on = true;
      if (trail.over !== e.target || !trail.base || Math.abs(trail.baseY - e.clientY) > 40) Object.assign(trail, { over: e.target, baseY: e.clientY, base: colorsAt(e.target, e.clientX, e.clientY) });
      const base = trail.base;
      if (e.target.closest('.top')) fx.raise();
      const n = Math.min(40, Math.max(1, Math.floor(far / GAP))); // (a fast mouse is only heard from now and then: fill in the way between)
      for (let i = 1; i <= n && fx.count() <= MOST; i++) {
        const by = () => (Math.random() - 0.5) * 6;
        fx.spark(x + (dx * i) / n + by(), y + (dy * i) / n + by(), {
          colors: [shade(base[Math.floor(Math.random() * base.length)], trail.dark)], vx: [-22, 22], vy: [-28, 12], g: 60, life: [300, 750], size: [2, 3],
        });
      }
      trail.x = e.clientX;
      trail.y = e.clientY;
    };
    window.addEventListener('pointermove', (e) => { if (e.buttons & 1) follow(e); else trail = null; }, true);
    // (a link or picture the browser itself is dragging: it says so with these instead)
    window.addEventListener('dragover', follow, true);
    for (const type of ['pointerup', 'dragend', 'drop', 'blur']) window.addEventListener(type, () => { trail = null; }, true);
  }

  window.mcsPixels = { fx, start, vivid, boxes };
})();
