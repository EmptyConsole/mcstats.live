// Wide mode: a server's pages go from edge to edge, with no margins beside them (data-wide on <html>; style.css, --page-w). Runs in
// the <head>, so the page is drawn at its width from the start.
//
// The top bar's button switches it, and is only there on a screen wide enough for margins. What's picked is kept in this browser tab
// (sessionStorage), on every page and server opened in it, until it's closed. Until something is picked it's as the signed-in account
// has it at /account (window.MCS.wide), which is off as it comes.
// A browser that goes fullscreen turns it on by itself, and leaving fullscreen puts it back. Liveview's own fullscreen is one part of
// the page, not the browser, so it changes nothing.
(() => {
  const root = document.documentElement;
  const KEY = 'mcs-wide', FULL_KEY = 'mcs-wide-full'; // '1' or '0': what was picked; '0': switched off while fullscreen
  const read = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };
  const keep = (k, v) => { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* not kept, then */ } };

  // Whether the browser itself is fullscreen. Browsers that don't say so have a window exactly the size of the screen then. Not on a touch
  // screen, where a browser can fill the screen all the time.
  const shown = matchMedia('(display-mode: fullscreen)'), mouse = matchMedia('(hover: hover) and (pointer: fine)');
  const isFull = () => mouse.matches && (shown.matches || (outerWidth === screen.width && outerHeight === screen.height && innerHeight > screen.height * 0.8));

  let full = isFull();
  if (!full) keep(FULL_KEY, null);
  const wanted = () => (full && read(FULL_KEY) !== '0') || (read(KEY) ?? (window.MCS?.wide ? '1' : '0')) === '1';

  let on = false, moving = 0;
  const button = () => document.getElementById('wide-btn');
  function show(smooth) {
    const was = on;
    on = wanted();
    button()?.setAttribute('aria-pressed', String(on));
    if (on === was) return;
    clearTimeout(moving);
    // (only while it changes: otherwise resizing the window would trail behind)
    root.toggleAttribute('data-wide-moving', smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches);
    root.toggleAttribute('data-wide', on);
    moving = setTimeout(() => {
      root.removeAttribute('data-wide-moving');
      window.dispatchEvent(new Event('mcs-wide-done'));
    }, 420);
    window.dispatchEvent(new Event('mcs-wide')); // (app.js draws the charts again as it goes)
  }
  show(false);

  // The size settles a moment after the browser says it changed, and a part of the page going fullscreen says so later still.
  let asked = 0;
  function look() {
    clearTimeout(asked);
    asked = setTimeout(() => {
      if (document.fullscreenElement || isFull() === full) return;
      full = !full;
      if (!full) keep(FULL_KEY, null);
      show(true);
    }, 150);
  }
  shown.addEventListener('change', look);
  addEventListener('resize', look);
  document.addEventListener('fullscreenchange', look);

  document.addEventListener('DOMContentLoaded', () => {
    button().setAttribute('aria-pressed', String(on));
    button().addEventListener('click', () => {
      keep(KEY, on ? '0' : '1');
      if (full) keep(FULL_KEY, on ? '0' : null);
      show(true);
    });
  });
})();
