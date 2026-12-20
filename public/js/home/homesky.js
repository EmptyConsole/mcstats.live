// The game's sky, behind the top of a site page: the landing page's hero (public/index.html) and /join
// (public/join.html). Any .home-sky with a <canvas> in it gets one; the element it sits in is the "hero" the view is
// measured from (the horizon sits just under it), and public/style.css draws the day and night gradients behind.
//
// The clouds are the game's: one flat layer of see-through white slabs, laid out by the game's own cloud texture,
// seen from the ground and running off to the horizon, all drifting the same way. In the light theme it's day: a blue
// sky and the game's sun. In the dark theme it's night: the moon, stars, darker and thinner clouds, and now and then a
// spell of light rain over most of the sky. Switching themes turns the sky half way round: the sun sets as the moon
// rises and the wind races. The pointer only tilts the view a little. Drawn only while the hero is on screen.
// Its textures are the few src/pages/mcassets.js lets the site's pages load without a sign-in.
(() => {
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // the same name always rolls the same numbers (as in public/js/home/home.js)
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

  function mountSky(sky) {
    const hero = sky.parentElement;
    const cv = sky.querySelector('canvas');
    const ctx = cv.getContext('2d');
    const layer = document.createElement('canvas'); // the cloud layer, drawn solid, then laid on see-through
    const lg = layer.getContext('2d');
    const still = reduced();
    const r = rng('sky');
    let W = 0, H = 0, HH = 0, dpr = 1;
    const dark = () => {
      const m = getComputedStyle(document.body).backgroundColor.match(/\d+/g);
      return m ? (+m[0] + +m[1] + +m[2]) / 3 < 100 : false;
    };
    // The sky turns like the game's: the sun and the moon opposite each other on one big wheel. Day has
    // the sun up, night the moon; each switch turns the wheel half way round, always the same way, so
    // the sun sets on one side as the moon rises on the other. `turn` is the wheel's angle (0 day, π night).
    let turn = dark() ? Math.PI : 0, from = turn, to = turn, t0 = 0;
    const SPIN = 2.6; // seconds for half a turn
    // the sky starts in the right state, with no fade on load
    sky.style.transition = 'none';
    sky.classList.toggle('night', turn > 0);
    requestAnimationFrame(() => requestAnimationFrame(() => { sky.style.transition = ''; }));
    const ease = (t) => t * t * (3 - 2 * t);

    // The game's cloud layer (textures/environment/clouds.png): each opaque pixel is one cell of cloud,
    // 12 blocks square and 4 thick, and the picture repeats across the whole sky. Until the texture
    // arrives (or if it can't), a made-up pattern of blocky patches stands in.
    const wrap = (v, n) => ((v % n) + n) % n;
    const fallback = (() => {
      const n = 64, on = new Uint8Array(n * n);
      for (let k = 0; k < 46; k++) {
        const x0 = Math.floor(r() * n), y0 = Math.floor(r() * n), w = 2 + Math.floor(r() * 7), d = 1 + Math.floor(r() * 4);
        for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) on[wrap(y0 + y, n) * n + wrap(x0 + x, n)] = 1;
      }
      return { on: (x, y) => on[wrap(y, n) * n + wrap(x, n)] === 1 };
    })();
    let map = fallback;

    // What's seen from the ground: the slabs' undersides and the sides facing you (the game shades the
    // faces differently, and tints the whole layer darker at night). [underside, front, side] by day and by night.
    const SHADES = [[[232, 237, 245], [255, 255, 255], [245, 248, 252]], [[96, 108, 139], [128, 140, 172], [112, 124, 155]]];
    const mix = (i, m) => `rgb(${SHADES[0][i].map((v, k) => Math.round(v + (SHADES[1][i][k] - v) * m)).join(',')})`;

    // The view: you stand under the layer and look toward the horizon, which sits just under the hero.
    // A point X across, Y up and Z away lands at (cx + F·X/Z, HZ − F·Y/Z). Z = 1 is the top of the hero.
    let HZ = 0, F = 0, CELL = 0, drift = 0;
    const UP = 0.6; // the layer's height: a cell at the top of the hero looks 0.6 as deep as it's wide
    const FAR = 9; // how far the layer is drawn, in hero-top distances
    function view() {
      HH = hero.getBoundingClientRect().height; // the canvas runs on below the hero, where it fades out
      HZ = HH * 1.04;
      F = HZ / UP;
      CELL = Math.min(132, Math.max(72, W * 0.085)) / F; // a cell at the top of the hero is about this wide
    }
    function drawClouds(m, camX, camY) {
      const cx = W / 2 + camX, hz = HZ + camY, thick = CELL / 3;
      lg.setTransform(dpr, 0, 0, dpr, 0, 0);
      lg.clearRect(0, 0, W, H);
      const under = mix(0, m), front = mix(1, m), side = mix(2, m);
      const j0 = Math.max(1, Math.floor(0.45 / CELL)), j1 = Math.ceil(FAR / CELL);
      const shift = -drift; // the layer slides sideways: column i spans X from (i + shift)·CELL
      for (let j = j1; j >= j0; j--) { // far to near, so nearer slabs cover farther ones
        const zn = j * CELL, zf = zn + CELL;
        const yn = hz - (F * UP) / zn, yf = hz - (F * UP) / zf; // the underside's near and far edges
        if (yf < -2) break; // this row and every nearer one are above the hero
        const yt = hz - (F * (UP + thick)) / zn, ytf = hz - (F * (UP + thick)) / zf; // the top of the near face, and of the far one
        const half = ((W / 2 + Math.abs(camX) + 40) * zf) / F;
        const i0 = Math.floor(-half / CELL - shift) - 1, i1 = Math.ceil(half / CELL - shift) + 1;
        const pu = new Path2D(), pf = new Path2D(), ps = new Path2D();
        for (let i = i0; i <= i1; i++) {
          if (!map.on(i, j)) continue;
          let e = i;
          while (e < i1 && map.on(e + 1, j)) e++;
          const X0 = (i + shift) * CELL, X1 = (e + 1 + shift) * CELL;
          const an = cx + (F * X0) / zn, bn = cx + (F * X1) / zn, af = cx + (F * X0) / zf, bf = cx + (F * X1) / zf;
          pu.moveTo(an, yn); pu.lineTo(bn, yn); pu.lineTo(bf, yf); pu.lineTo(af, yf); pu.closePath();
          // the side facing the middle of the view shows, at either end of the run
          if (X0 > 0) { ps.moveTo(an, yn); ps.lineTo(an, yt); ps.lineTo(af, ytf); ps.lineTo(af, yf); ps.closePath(); }
          if (X1 < 0) { ps.moveTo(bn, yn); ps.lineTo(bn, yt); ps.lineTo(bf, ytf); ps.lineTo(bf, yf); ps.closePath(); }
          // the front face, where no slab stands in front of it
          for (let k = i; k <= e; k++) {
            if (map.on(k, j - 1)) continue;
            let q = k;
            while (q < e && !map.on(q + 1, j - 1)) q++;
            const fa = cx + (F * (k + shift) * CELL) / zn, fb = cx + (F * (q + 1 + shift) * CELL) / zn;
            pf.rect(fa, yt, fb - fa, yn - yt + 0.5);
            k = q;
          }
          i = e;
        }
        lg.fillStyle = side; lg.fill(ps);
        lg.fillStyle = under; lg.fill(pu);
        lg.fillStyle = front; lg.fill(pf);
      }
      // the layer thins into the distance, as the game's fog takes it
      lg.globalCompositeOperation = 'destination-in';
      const fog = lg.createLinearGradient(0, 0, 0, hz);
      fog.addColorStop(0, 'rgba(0,0,0,1)'); fog.addColorStop(0.5, 'rgba(0,0,0,0.9)'); fog.addColorStop(0.86, 'rgba(0,0,0,0)'); fog.addColorStop(1, 'rgba(0,0,0,0)');
      lg.fillStyle = fog;
      lg.fillRect(0, 0, W, H);
      lg.globalCompositeOperation = 'source-over';
      // see-through, and more so at night (as the game's are)
      ctx.globalAlpha = 0.8 - 0.2 * m;
      ctx.drawImage(layer, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    // It rains some of the time: a spell of rain over most of the sky's width, then a longer dry one.
    // Each spell falls somewhere else, comes on and eases off over a few seconds, and drifts with the wind.
    const drops = [], stars = [];
    const RAIN = [16, 24], DRY = [22, 34], EASE = 3; // seconds
    const span = ([a, b]) => a + r() * (b - a);
    const spell = { wet: false, left: 5, len: 5, x: 0.5, w: 0.8 }; // the first rain starts soon after the page opens

    function resize() {
      const rect = cv.getBoundingClientRect();
      dpr = Math.min(devicePixelRatio || 1, 2);
      const first = !W;
      W = rect.width; H = rect.height;
      for (const c of [cv, layer]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      view();
      if (first) {
        for (let i = 0; i < 90; i++) stars.push({ x: r(), y: r() * 0.7, s: r() < 0.2 ? 2 : 1, p: r() * 6 });
      }
    }

    // The game's sun and full moon: 32-pixel pictures on black that the game adds onto the sky as light.
    // Here the canvas is see-through over the CSS sky, so each is turned once into a picture whose
    // brightness is its opacity, which looks the same over any sky.
    const glow = (src) => {
      const out = { ready: false, img: document.createElement('canvas') };
      const img = new Image();
      img.onload = () => {
        const c = out.img;
        c.width = img.width; c.height = img.height;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const data = g.getImageData(0, 0, c.width, c.height), d = data.data;
        for (let i = 0; i < d.length; i += 4) {
          const a = Math.max(d[i], d[i + 1], d[i + 2]);
          if (a) { d[i] = (d[i] * 255) / a; d[i + 1] = (d[i + 1] * 255) / a; d[i + 2] = (d[i + 2] * 255) / a; }
          d[i + 3] = (a * d[i + 3]) / 255;
        }
        g.putImageData(data, 0, 0);
        // cropped to what shows (the picture is mostly empty around the disc)
        let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
        for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
          if (d[(y * c.width + x) * 4 + 3] > 24) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        }
        if (x1 >= 0) {
          const crop = document.createElement('canvas');
          crop.width = x1 - x0 + 1; crop.height = y1 - y0 + 1;
          crop.getContext('2d').drawImage(c, x0, y0, crop.width, crop.height, 0, 0, crop.width, crop.height);
          out.img = crop;
        }
        out.ready = true;
      };
      img.src = src;
      return out;
    };
    const sun = glow('/api/mc/textures/environment/celestial/sun.png');
    const moon = glow('/api/mc/textures/environment/celestial/moon/full_moon.png');
    function body(o, x, y, size, halo, alpha) {
      if (!o.ready || alpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      const g = ctx.createRadialGradient(x, y, size * 0.3, x, y, size * 1.6); // a soft glow around it
      g.addColorStop(0, halo);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - size * 1.6, y - size * 1.6, size * 3.2, size * 3.2);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(o.img, Math.round(x - size / 2), Math.round(y - size / 2), size, size);
      ctx.restore();
    }

    // the pointer only tilts the view a little; it never moves the clouds
    const ptr = { x: 0.5, y: 0.5, in: false };
    const par = { x: 0, y: 0 };
    addEventListener('pointermove', (e) => {
      const b = hero.getBoundingClientRect();
      ptr.in = e.clientY >= b.top && e.clientY <= b.bottom;
      if (ptr.in) { ptr.x = (e.clientX - b.left) / b.width; ptr.y = (e.clientY - b.top) / b.height; }
    }, { passive: true });

    const WIND = 0.14; // cells a second: a cell at the top of the hero crosses about 12px a second
    let last = 0, raf = 0, on = false;
    function frame(t) {
      const dt = Math.min(0.05, (t - (last || t)) / 1000);
      last = t;
      // a theme switch starts half a turn of the wheel
      const night = dark();
      if ((Math.round(to / Math.PI) % 2 === 1) !== night) { from = turn; to += Math.PI; t0 = t; }
      let p = 1;
      if (turn !== to) {
        p = still ? 1 : Math.min(1, (t - t0) / 1000 / SPIN);
        turn = p >= 1 ? to : from + (to - from) * ease(p);
      }
      sky.classList.toggle('night', night);
      const m = (1 - Math.cos(turn)) / 2; // 0 day … 1 night, for colors, stars and rain
      const rush = turn !== to ? 1 + 24 * Math.sin(Math.PI * p) : 1; // the wind races while the sky turns
      par.x += ((ptr.in ? ptr.x - 0.5 : 0) - par.x) * Math.min(1, dt * 3);
      par.y += ((ptr.in ? ptr.y - 0.5 : 0) - par.y) * Math.min(1, dt * 3);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // stars come out at night
      if (m > 0.01) {
        ctx.fillStyle = '#e8ecff';
        for (const s of stars) {
          ctx.globalAlpha = m * (0.35 + 0.35 * Math.sin(t / 900 + s.p));
          ctx.fillRect(Math.round(s.x * W - par.x * 6), Math.round(s.y * H - par.y * 3), s.s, s.s);
        }
        ctx.globalAlpha = 1;
      }
      // the sun and moon on their wheel, behind the clouds as in the game: up at the top right, and
      // going down to the right as the other comes up from the left
      const big = Math.round(Math.min(180, Math.max(110, W * 0.13)));
      const sx = par.x * -4, sy = par.y * -2;
      const R = Math.max(W * 0.5, HH * 1.15), UPR = 0.55; // the wheel, and how far right of the top "up" is
      const wx = W / 2, wy = HH * 0.22 + R * Math.cos(UPR);
      const at = (a) => [wx + R * Math.sin(a) + sx, wy - R * Math.cos(a) + sy];
      const [sunX, sunY] = at(UPR + turn), [moonX, moonY] = at(UPR + turn + Math.PI);
      if (sunY < H + big) body(sun, sunX, sunY, big * 1.15, 'rgba(255,240,170,0.45)', 1 - m * 0.3);
      if (moonY < H + big) body(moon, moonX, moonY, big, 'rgba(190,205,255,0.28)', 0.7 + m * 0.3);

      const wind = still ? 0 : WIND * rush * dt;
      drift += wind;
      drawClouds(m, par.x * -16, par.y * -6);

      // a light rain at night, in spells
      spell.left -= dt;
      if (spell.left <= 0) {
        spell.wet = !spell.wet;
        spell.len = spell.left = span(spell.wet ? RAIN : DRY);
        if (spell.wet) { spell.w = 0.7 + r() * 0.2; spell.x = spell.w / 2 + r() * (1 - spell.w); } // 70 to 90% of the width
      }
      if (spell.wet && !still && m > 0.01) {
        spell.x += (wind * CELL * F * 0.3) / W; // the rain moves with the clouds overhead
        const strength = Math.min(1, (spell.len - spell.left) / EASE, spell.left / EASE);
        let due = m * strength * dt * spell.w * W * 0.085; // drops this frame: about 85 a second per 1000px of rain
        for (; due > 0; due--) {
          if (due < 1 && r() > due) break;
          drops.push({ x: (spell.x + (r() - 0.5) * spell.w) * W, y: -10 - r() * 30, vy: 360 + r() * 140, k: 0.6 + r() * 0.5 });
        }
      }
      ctx.fillStyle = '#7f9be0';
      for (let i = drops.length - 1; i >= 0; i--) {
        const d = drops[i];
        d.y += d.vy * dt;
        if (d.y > H - 6) { // a splash: two specks
          ctx.globalAlpha = 0.5 * m;
          ctx.fillRect(d.x - 3, H - 8, 2, 2); ctx.fillRect(d.x + 2, H - 9, 2, 2);
          drops.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = 0.55 * m;
        ctx.fillRect(Math.round(d.x), Math.round(d.y), 1.5, Math.round(6 * d.k + 4));
      }
      ctx.globalAlpha = 1;
      raf = on && !document.hidden ? requestAnimationFrame(frame) : 0;
    }
    const wake = () => { if (!raf && on && !document.hidden && W) { last = 0; raf = requestAnimationFrame(frame); } };
    new IntersectionObserver(([e]) => { on = e.isIntersecting; wake(); }).observe(hero);
    document.addEventListener('visibilitychange', wake);
    new ResizeObserver(() => { if (W) { resize(); wake(); } }).observe(cv);
    // a theme switch wakes the sky even if nothing else would
    new MutationObserver(wake).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // the clouds wait (briefly) for the game's cloud texture, so they're laid out by it from the start
    const tex = new Image();
    const start = () => { if (!W) resize(); wake(); };
    tex.onload = () => {
      const c = document.createElement('canvas');
      c.width = tex.width; c.height = tex.height;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(tex, 0, 0);
      const px = g.getImageData(0, 0, tex.width, tex.height).data;
      map = { on: (x, y) => px[(wrap(y, tex.height) * tex.width + wrap(x, tex.width)) * 4 + 3] > 0 }; // the texture tiles, as the game's sky does
      start();
    };
    tex.onerror = start;
    tex.src = '/api/mc/textures/environment/clouds.png';
    setTimeout(start, 1500);
  }

  for (const sky of document.querySelectorAll('.home-sky')) if (sky.querySelector('canvas')) mountSky(sky);
})();
