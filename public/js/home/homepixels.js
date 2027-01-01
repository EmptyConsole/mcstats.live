// The landing page's pixels (public/js/shared/particles.js): what color a click on its empty background gives off, and a drag leaves
// behind it. Green unless the part of the page it's in has a better one. Most go by height alone, so the empty sides of the page
// match what's between them: the sky's blue, the colors of who's online, each partner's own art.
(() => {
  if (!window.mcsPixels) return;
  const { start, vivid, boxes } = window.mcsPixels;
  const $ = (sel) => document.querySelector(sel);

  const SKY = ['#3b82e0', '#3b82e0', '#5598e7', '#5598e7', '#8fc0ff', '#2a5fc4'];
  const FIGHTS = ['#dc4343', '#dc4343', '#e5534b', '#ea6a33', '#b32d2d'];
  const DEATHS = ['#b32d2d', '#b32d2d', '#8e1b1b', '#dc4343', '#d8cfae']; // (and a little bone)
  const WORLD = ['#6aa84f', '#6aa84f', '#4f8a34', '#8a6242', '#5598e7']; // grass, dirt and sky, as in the view
  const OVERWORLD = ['#6aa84f', '#6aa84f', '#4f8a34', '#8a6242', '#8a6242'];
  const PORTAL = ['#8a3dff', '#8a3dff', '#c48bff', '#6a1fd6'];
  const NETHER = ['#c12a2a', '#c12a2a', '#8e1b1b', '#ff7a1a', '#ffb43a'];
  // By the partner's id: the colors of its art (public/partners/), the ones there's most of named most.
  const PARTNERS = {
    // WysternCraft: a peach and orange sunset, and a bit of the castle's purple
    '83bcd760c3c433c9': ['#fa9149', '#fa9149', '#f5938c', '#f7b48a', '#f7b48a', '#feb044', '#8d6ab4'],
    // PLEX SMP: old paper, a little of the brown it's edged and written in, and a little purple
    '781d18e6a1dc8825': ['#f7db9e', '#f7db9e', '#f7db9e', '#fdeebd', '#fdeebd', '#fdeebd', '#f5e1af', '#f5e1af', '#ecd08c', '#ecd08c', '#ae966a', '#8c724d', '#7d55c7'],
  };

  // is that height within it?
  const level = (n, y, above = 0) => { const r = n?.getBoundingClientRect(); return !!r?.height && y >= r.top - above && y < r.bottom; };

  start((target, x, y) => {
    const hero = $('#hero');
    if (target.closest('.top')) return hero.getBoundingClientRect().bottom > y ? SKY : []; // over the sky, until it's scrolled past
    if (level(hero, y)) return SKY;

    // the example's window: its bar, its numbers and who's online, then the chart, in its key's colors
    if (level($('#activity'), y)) {
      const chart = $('#w-chart').closest('.card');
      return level(chart, y) ? vivid('#w-legend .key', 'backgroundColor') : vivid('#w-chips .chip:not(.leaving) .chip-name');
    }
    if (level($('#players'), y)) {
      if (level($('.pcombat-card'), y)) return FIGHTS;
      const team = $('#p-name').dataset.team;
      return team ? [getComputedStyle(document.documentElement).getPropertyValue(`--team-${team}`).trim()] : [];
    }
    if (level($('#chat'), y)) return vivid('#c-chips .chip:not(.leaving) .chip-name');
    if (level($('#more'), y)) {
      return boxes(target, x, y, '#more .card', (card) => (card.querySelector('#m-fights') ? FIGHTS : card.querySelector('#m-deaths') ? DEATHS : []));
    }
    if (level($('#liveview'), y)) return WORLD;
    for (const p of document.querySelectorAll('#partners [data-server]')) if (level(p, y, 13)) return PARTNERS[p.dataset.server] || [];

    // the world at the bottom: the overworld, the portal in the middle of it, the Nether (homefoot.js says where that starts)
    const foot = $('.home-foot-world');
    if (foot && y >= foot.getBoundingClientRect().top) {
      const tear = Number(foot.dataset.nether);
      if (!tear || x < tear - 110) return OVERWORLD;
      return x < tear ? PORTAL : NETHER;
    }
    return [];
  });
})();
