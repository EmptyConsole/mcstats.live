// The internal pages' pixels (public/js/shared/particles.js): what color a click on their empty background gives off, and a drag
// leaves behind it. Green, unless what's there has colors of its own:
//
//   Changelog      whoever's box is at that height, in their color, in the page's empty sides too
//   GitHub stats   a chart's people (or agents), as much of each as there is in it
//   Performance    an allowance at that height that's close or going over, in its bar's yellow or red; a box
//                  that says how things are (Right now, This month's bill), in the color it says it in; failures, in red
//   Any chart      green and blue in even parts, where it has both
//
// The page's empty sides go by height: they're the colors of the box beside them.
//
// Nothing here is private: it only reads the page it's on.
(() => {
  if (!window.mcsPixels) return;
  const { start, vivid, boxes } = window.mcsPixels;
  const level = (n, y) => { const r = n.getBoundingClientRect(); return r.height > 0 && y >= r.top && y < r.bottom; };
  // a color as a page's script gives it ("var(--sa-orange)"), as it is in this theme
  const probe = document.createElement('i');
  const real = (css) => { probe.style.color = css; document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; };

  // [[color, how much]] as a list with each color in it as often as its share, out of 100
  const inParts = (mix) => {
    const whole = mix.reduce((n, [, v]) => n + v, 0);
    return whole > 0 ? mix.flatMap(([css, v]) => Array(Math.round((v / whole) * 100)).fill(real(css))) : [];
  };

  start((target, x, y) => {
    if (target.closest('.top')) return [];
    const entries = [...document.querySelectorAll('.cl-entry')];
    if (entries.length) {
      // (the gap under a box goes with it)
      const i = entries.findLastIndex((n) => n.getBoundingClientRect().top <= y);
      if (i < 0 || (i === entries.length - 1 && !level(entries[i], y))) return [];
      const who = getComputedStyle(entries[i]).getPropertyValue('--who').trim();
      return who ? [real(who)] : [];
    }

    return boxes(target, x, y, 'main .card', (card) => {
      const row = [...card.querySelectorAll('.pf-limit')].find((n) => level(n, y));
      if (row) return [real(getComputedStyle(row).getPropertyValue('--use').trim())];
      // a box that says how things are (Right now, This month's bill), or one slow spell in a list: its square's color
      const state = target.closest('.pf-spells li')?.querySelector('.pf-dot') ?? card.querySelector('.pf-big .pf-dot');
      if (state) return vivid([state], 'backgroundColor');

      // what the charts here show (site-analytics.js and performance.js leave it on them): by how much on GitHub stats, where the
      // colors are people; elsewhere each color once, so a chart that's nearly all one of them still has both
      const mix = [...card.querySelectorAll('.sa-chart, .sa-pie')].flatMap((n) => n.mcsMix?.() ?? []).filter(([, v]) => v > 0);
      if (location.pathname.endsWith('/github')) return inParts(mix);
      const bars = [...card.querySelectorAll('.sa-hbars .t i:not(.zero)')].map((n) => getComputedStyle(n).backgroundColor);
      return [...new Set([...mix.map(([css]) => real(css)), ...bars])];
    });
  });
})();
