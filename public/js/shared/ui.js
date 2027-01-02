// Pieces every page shares, loaded before the page's own script (site.js, app.js):
//
//   Dropdowns  Every <select> on the site is drawn as the site's own control: a button in the site's frame and
//              a list in its pixel style. The <select> stays in the page, hidden, and stays what everything else
//              reads and writes: .value, its options and its "change" event work as before, so code that makes
//              or changes a select needs nothing new. A select with data-native, multiple or size > 1 is left be.
//              An option with data-short shows that on the button instead of its whole label ("EN" for English).
//              An option with data-hint shows that under its label in the list: what picking it does.
//              An option with data-color has a square of that color before its label in the list, and one with data-count
//              that number after it, on the button too (how many are on each of a network's servers).
//              An option with data-tint is a box of that color in the list (the changelog's tags).
//              A select with data-search has a search box at the top of its list, for long lists (time zones): what's
//              typed narrows the list to the options whose label has every word typed, in any order. data-none is what it says
//              when nothing does, for a page in another language.
//   Language   mcstatsUI.setLang(code): keeps the visitor's own language (the menus in a server's footer and the
//              landing page's top bar) in the site-wide cookie the Worker reads (src/pages/lang.js), or forgets it (null).
//   Mod jars   mcstatsUI.modDownload(downloads, { suggested, latest, edition }): the mod's download, as on /mod,
//              with a Minecraft version and a mod version to pick (used by /mod, /new and the admin pages).
//              mcstatsUI.editionChoice(initial, onChange): Fabric, Paper or Forge, the three editions of the mod, as
//              cards to pick from; the pick is remembered in this browser (mcstatsUI.savedEdition()).
(() => {
  const SKIP = (sel) => sel.multiple || sel.size > 1 || sel.hasAttribute('data-native');
  const buttons = new WeakMap(); // select → its button
  let open = null; // { sel, btn, list, items, active }

  // ---------- keeping the button in step with its select ----------
  // Code sets .value and .selectedIndex directly (no event), so those setters say so too.
  for (const prop of ['value', 'selectedIndex']) {
    const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
    Object.defineProperty(HTMLSelectElement.prototype, prop, {
      ...d,
      set(v) { d.set.call(this, v); if (buttons.has(this)) sync(this); },
    });
  }
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;

  function label(opt) { return opt ? (opt.label || opt.textContent || '').trim() : ''; }
  function sync(sel) {
    const btn = buttons.get(sel);
    if (!btn) return;
    const opt = sel.options[sel.selectedIndex];
    btn.firstChild.textContent = opt?.dataset.short || label(opt) || ' ';
    let count = btn.querySelector('.mc-select-count');
    if (opt?.dataset.count) {
      if (!count) btn.append(count = Object.assign(document.createElement('span'), { className: 'mc-select-count' }));
      count.textContent = opt.dataset.count;
    } else count?.remove();
    btn.disabled = sel.disabled;
    btn.hidden = sel.hidden;
    btn.className = ['mc-select', ...[...sel.classList].filter((c) => c !== 'mc-select-native')].join(' ');
    btn.style.cssText = sel.style.cssText;
    const aria = sel.getAttribute('aria-label');
    if (aria) btn.setAttribute('aria-label', aria); else btn.removeAttribute('aria-label');
    if (sel.title) btn.title = sel.title;
    if (open && open.sel === sel) render();
  }

  function enhance(sel) {
    if (buttons.has(sel)) { // moved: its button goes with it
      const b = buttons.get(sel);
      if (sel.nextSibling !== b) sel.after(b);
      return;
    }
    if (SKIP(sel)) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.append(document.createElement('span'));
    btn.firstChild.className = 'mc-select-text';
    // a <label for> points at the select: send it on to the button
    if (sel.id) {
      for (const l of document.querySelectorAll(`label[for="${CSS.escape(sel.id)}"]`)) {
        if (!l.id) l.id = `${sel.id}-label`;
        btn.setAttribute('aria-labelledby', l.id);
      }
    }
    buttons.set(sel, btn);
    sel.classList.add('mc-select-native');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    sel.after(btn);
    sel.addEventListener('focus', () => btn.focus());
    sel.addEventListener('change', () => sync(sel));
    new MutationObserver(() => sync(sel)).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'class', 'style', 'aria-label', 'title', 'label', 'selected', 'data-count', 'data-color'] });
    btn.addEventListener('click', () => (open && open.sel === sel ? close() : show(sel)));
    btn.addEventListener('keydown', (e) => onKey(e, sel));
    sync(sel);
  }

  // Selects come and go with the pages: each one is enhanced as it arrives, and its button leaves with it.
  function scan(root) {
    if (root.nodeType !== 1) return;
    if (root.tagName === 'SELECT') enhance(root);
    else for (const s of root.querySelectorAll('select')) enhance(s);
  }
  function unscan(root) {
    if (root.nodeType !== 1) return;
    const sels = root.tagName === 'SELECT' ? [root] : [...root.querySelectorAll('select')];
    for (const s of sels) {
      const btn = buttons.get(s);
      if (!btn || s.isConnected) continue;
      if (btn.isConnected && btn.parentNode !== root) btn.remove();
      if (open && open.sel === s) close();
    }
  }
  new MutationObserver((records) => {
    for (const r of records) {
      for (const n of r.removedNodes) unscan(n);
      for (const n of r.addedNodes) scan(n);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  if (document.body) scan(document.body);
  else document.addEventListener('DOMContentLoaded', () => scan(document.body));

  // ---------- the list ----------
  function show(sel) {
    close();
    const btn = buttons.get(sel);
    if (!btn || btn.disabled || !sel.options.length) return;
    const list = document.createElement('div');
    list.className = 'mc-select-list';
    list.setAttribute('role', 'listbox');
    list.id = `mc-select-list-${Math.random().toString(36).slice(2, 8)}`;
    // keep focus on the button (or the search box)
    list.addEventListener('mousedown', (e) => { if (!e.target.closest('.mc-select-search')) e.preventDefault(); });
    holdScroll(list);
    (document.fullscreenElement || document.body).append(list);
    open = { sel, btn, list, items: [], active: sel.selectedIndex, search: null };
    if (sel.hasAttribute('data-search')) {
      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'mc-select-search';
      search.placeholder = sel.dataset.search || 'Search';
      search.setAttribute('aria-label', sel.dataset.search || 'Search');
      search.setAttribute('aria-controls', list.id);
      search.autocomplete = 'off';
      search.spellcheck = false;
      search.addEventListener('input', () => { open.active = -1; render(); place(); }); // placed again: a shorter list stays by its button
      search.addEventListener('keydown', (e) => onKey(e, sel));
      open.search = search;
    }
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-controls', list.id);
    render();
    place();
    activate(open.active, true); // now that the list has its height: what's picked is in view
    open.search?.focus({ preventScroll: true }); // focusing mustn't scroll the page, which closes the list
  }
  // Does an option's label have every word typed in the search box? (A zone's underscores count as spaces.)
  function matches(opt, words) {
    const text = `${label(opt)} ${opt.value}`.toLowerCase().replace(/_/g, ' ');
    return words.every((w) => text.includes(w));
  }
  function render() {
    const { sel, list, search } = open;
    const items = [];
    const words = search ? search.value.toLowerCase().replace(/_/g, ' ').split(/\s+/).filter(Boolean) : [];
    // emptied, but the search box stays put: taken out and put back, it would lose the focus and what's being typed
    for (const c of [...list.children]) if (c !== search) c.remove();
    if (search && !search.isConnected) list.append(search);
    let group = null;
    [...sel.options].forEach((opt, i) => {
      if (opt.hidden || (words.length && !matches(opt, words))) return;
      const g = opt.parentElement.tagName === 'OPTGROUP' ? opt.parentElement : null;
      if (g && g !== group) list.append(Object.assign(document.createElement('div'), { className: 'mc-select-group', textContent: g.label }));
      group = g;
      const item = document.createElement('div');
      item.className = 'mc-select-option';
      item.id = `${list.id}-${i}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(i === sel.selectedIndex));
      item.textContent = label(opt) || ' ';
      if (opt.dataset.color) { item.classList.add('has-color'); item.style.setProperty('--sw', opt.dataset.color); }
      if (opt.dataset.tint) { item.classList.add('has-tint'); item.style.setProperty('--tint', opt.dataset.tint); }
      if (opt.dataset.count) item.append(Object.assign(document.createElement('span'), { className: 'mc-select-count', textContent: opt.dataset.count }));
      if (opt.dataset.hint) item.append(Object.assign(document.createElement('div'), { className: 'mc-select-hint', textContent: opt.dataset.hint }));
      if (opt.disabled || (g && g.disabled)) item.setAttribute('aria-disabled', 'true');
      else {
        item.addEventListener('click', () => pick(i));
        item.addEventListener('mousemove', () => { if (open.active !== i) activate(i, false); });
      }
      item.dataset.i = i;
      items.push(item);
      list.append(item);
    });
    if (search && !items.length) list.append(Object.assign(document.createElement('div'), { className: 'mc-select-none', textContent: sel.dataset.none || 'Nothing matches.' }));
    open.items = items;
    // the highlighted option: the one picked if it's still listed, else the first that is
    const shown = items.filter((x) => x.getAttribute('aria-disabled') !== 'true').map((x) => Number(x.dataset.i));
    if (search && !shown.includes(open.active)) open.active = shown[0] ?? -1;
    activate(open.active, true);
  }
  function place() {
    const { btn, list } = open;
    const r = btn.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    list.style.minWidth = `${Math.round(r.width)}px`;
    list.style.maxHeight = '';
    const h = list.offsetHeight, w = list.offsetWidth;
    const below = vh - r.bottom - 8, above = r.top - 8;
    const down = h <= below || below >= above;
    list.style.maxHeight = `${Math.max(120, Math.min(320, down ? below : above) - 6)}px`;
    list.style.top = `${Math.round(down ? r.bottom + 6 : r.top - Math.min(h, list.offsetHeight) - 6)}px`;
    list.style.left = `${Math.round(Math.max(8, Math.min(r.left, vw - w - 8)))}px`;
  }
  function activate(i, scroll) {
    if (!open) return;
    open.active = i;
    let el = null;
    for (const item of open.items) {
      const on = Number(item.dataset.i) === i;
      item.classList.toggle('active', on);
      if (on) el = item;
    }
    if (el) {
      (open.search || open.btn).setAttribute('aria-activedescendant', el.id);
      if (scroll) el.scrollIntoView({ block: 'nearest' });
    }
  }
  function close() {
    if (!open) return;
    open.list.remove();
    open.btn.setAttribute('aria-expanded', 'false');
    open.btn.removeAttribute('aria-activedescendant');
    open.btn.removeAttribute('aria-controls');
    open = null;
  }
  function pick(i) {
    if (!open) return;
    const { sel, btn } = open;
    close();
    btn.focus();
    if (i === sel.selectedIndex) return;
    valueSetter.call(sel, sel.options[i].value);
    sel.selectedIndex = i; // same value on two options: the one picked
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    sync(sel);
  }

  // ---------- keys: as a native select does ----------
  let typed = '', typedAt = 0;
  function enabled(sel) { return [...sel.options].map((o, i) => (o.disabled || o.hidden || o.parentElement.disabled ? -1 : i)).filter((i) => i >= 0); }
  function onKey(e, sel) {
    const isOpen = open && open.sel === sel;
    // typing in a list's search box: the arrows, Enter, Escape and Tab move through what it lists; the rest is typing
    if (isOpen && open.search && e.target === open.search) {
      const ok = open.items.filter((x) => x.getAttribute('aria-disabled') !== 'true').map((x) => Number(x.dataset.i));
      const at = ok.indexOf(open.active);
      const to = (d) => ok[Math.max(0, Math.min(ok.length - 1, (at < 0 ? -1 : at) + d))];
      let handled = true;
      switch (e.key) {
        case 'ArrowDown': if (ok.length) activate(to(1), true); break;
        case 'ArrowUp': if (ok.length) activate(to(-1), true); break;
        case 'PageDown': if (ok.length) activate(to(8), true); break;
        case 'PageUp': if (ok.length) activate(to(-8), true); break;
        case 'Enter': if (open.active >= 0) pick(open.active); break;
        case 'Escape': { const b = open.btn; close(); b.focus(); break; }
        case 'Tab': close(); handled = false; break;
        default: handled = false;
      }
      if (handled) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    const ok = enabled(sel);
    if (!ok.length) return;
    const cur = isOpen ? open.active : sel.selectedIndex;
    const step = (d) => { const at = ok.indexOf(cur); return ok[Math.max(0, Math.min(ok.length - 1, (at < 0 ? (d > 0 ? -1 : ok.length) : at) + d))]; };
    const go = (i) => { if (isOpen) activate(i, true); else if (i !== sel.selectedIndex) { show(sel); pick(i); } };
    let handled = true;
    switch (e.key) {
      case 'ArrowDown': if (!isOpen && e.altKey) show(sel); else go(step(1)); break;
      case 'ArrowUp': go(step(-1)); break;
      case 'Home': go(ok[0]); break;
      case 'End': go(ok[ok.length - 1]); break;
      case 'PageDown': go(step(8)); break;
      case 'PageUp': go(step(-8)); break;
      case 'Enter': case ' ': if (isOpen) pick(open.active); else show(sel); break;
      case 'Escape': if (isOpen) close(); else handled = false; break;
      case 'Tab': if (isOpen) close(); handled = false; break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const now = Date.now();
          typed = now - typedAt > 700 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
          typedAt = now;
          const from = ok.indexOf(cur);
          const order = [...ok.slice(from + (typed.length === 1 ? 1 : 0)), ...ok.slice(0, from + (typed.length === 1 ? 1 : 0))];
          const hit = order.find((i) => label(sel.options[i]).toLowerCase().startsWith(typed));
          if (hit !== undefined) go(hit);
        } else handled = false;
    }
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }

  // A list (or any popup that scrolls) keeps the wheel and a finger to itself: scrolled to its end, it doesn't hand the
  // rest on to the page behind it. Browsers' overscroll-behavior: contain doesn't always manage that (a trackpad's
  // momentum, Safari), and the page scrolling would close the very list being read. Also mcstatsUI.holdScroll.
  function holdScroll(el) {
    const stuck = (dy) => (el.scrollHeight <= el.clientHeight + 1)
      || (dy < 0 && el.scrollTop <= 0) || (dy > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1);
    el.addEventListener('wheel', (e) => { if (!e.ctrlKey && e.deltaY && stuck(e.deltaY)) e.preventDefault(); }, { passive: false });
    let y = null;
    el.addEventListener('touchstart', (e) => { y = e.touches.length === 1 ? e.touches[0].clientY : null; }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (y == null || e.touches.length !== 1) return;
      const dy = y - e.touches[0].clientY; // above 0: scrolling on down the list
      y = e.touches[0].clientY;
      if (dy && stuck(dy) && e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  // Clicking elsewhere, scrolling the page or resizing it closes the list.
  document.addEventListener('mousedown', (e) => { if (open && !open.list.contains(e.target) && !open.btn.contains(e.target)) close(); }, true);
  window.addEventListener('scroll', (e) => { if (open && !open.list.contains(e.target)) close(); }, true);
  window.addEventListener('resize', () => close());
  document.addEventListener('fullscreenchange', () => close());

  // ---------- the mod's download ----------
  function make(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) (k === 'class' ? (n.className = v) : k === 'text' ? (n.textContent = v) : n.setAttribute(k, v));
    n.append(...kids.filter((k) => k != null));
    return n;
  }
  // ---------- the three editions: the Fabric mod, the Paper plugin and the Forge mod ----------
  const EDITIONS = {
    fabric: { name: 'Fabric', title: 'Fabric', kind: 'Fabric mod', text: 'A Fabric server. Its mods go in a mods folder.' },
    paper: { name: 'Paper', title: 'Paper', kind: 'Paper plugin', text: 'A plugin server (Paper, or a fork of it like Purpur). Its plugins go in a plugins folder.' },
    forge: { name: 'Forge', title: 'Forge', kind: 'Forge mod', text: 'A Forge server. Its mods go in a mods folder too, and it was installed with Forge’s installer.' },
  };
  const EDITION_KEY = 'mcstats-edition';
  const editionOf = (d) => (EDITIONS[d?.edition] ? d.edition : 'fabric');
  function savedEdition() {
    try { const e = localStorage.getItem(EDITION_KEY); return EDITIONS[e] ? e : null; } catch { return null; }
  }
  // initial: 'fabric', 'paper', 'forge', or null for nothing picked yet. onChange(edition) runs on each pick.
  function editionChoice(initial, onChange) {
    const group = make('div', { class: 'wiz-vis mod-edition', role: 'radiogroup', 'aria-label': 'What the Minecraft server runs' });
    const name = `edition-${Math.random().toString(36).slice(2, 8)}`;
    for (const [value, e] of Object.entries(EDITIONS)) {
      const radio = make('input', { type: 'radio', name, value, class: 'wiz-vis-radio' });
      radio.checked = value === initial;
      radio.addEventListener('change', () => {
        try { localStorage.setItem(EDITION_KEY, value); } catch {}
        onChange(value);
      });
      group.append(make('label', { class: 'wiz-vis-opt' }, radio, make('span', { class: 'wiz-vis-title', text: e.title }), make('span', { class: 'wiz-vis-text', text: e.text })));
    }
    return group;
  }

  // downloads: every jar the site has (scripts/mod-info.mjs), newest mod first. suggested: the file to start on.
  // edition: only that edition's jars ('fabric', 'paper' or 'forge'); the jars from before Paper are Fabric's.
  // newest: only the newest version, so there's only the Minecraft version to pick (/new).
  // oldWarning: say, in red under the button, when the version picked isn't the newest (the site's pages).
  function modDownload(downloads, { suggested = null, latest = null, fallback = null, edition = 'fabric', oldWarning = false, newest = false } = {}) {
    const list = (downloads || []).filter((d) => editionOf(d) === edition && (!newest || d.version === latest));
    const ed = EDITIONS[edition] || EDITIONS.fabric;
    if (!list.length) {
      return fallback ? make('div', { class: 'mod-get' }, make('a', { class: 'btn btn-primary site-go', href: fallback.url, download: fallback.file, text: `Download mcstats for ${ed.name}` })) : make('p', { class: 'site-hint', text: 'No jars are on this site yet.' });
    }
    const labels = [...new Set(list.map((d) => d.label))];
    const start = list.find((d) => d.file === suggested) || list[0];
    const game = make('select', { 'aria-label': 'Minecraft version' }, ...labels.map((l) => make('option', { value: l, text: `Minecraft ${l}` })));
    const ver = make('select', { 'aria-label': 'Mod version' });
    const link = make('a', { class: 'btn btn-primary site-go' });
    const hint = make('span', { class: 'site-hint' });
    const old = make('p', { class: 'site-err mod-dl-old', hidden: true });
    game.value = start.label;
    const fill = (keep) => {
      const here = list.filter((d) => d.label === game.value);
      ver.replaceChildren(...here.map((d) => make('option', { value: d.file, text: `${d.version}${d.version === latest ? ' (newest)' : ''}` })));
      ver.value = here.some((d) => d.file === keep) ? keep : here[0].file;
    };
    const show = () => {
      const d = list.find((x) => x.file === ver.value);
      link.href = `/downloads/${encodeURIComponent(d.file)}`;
      link.setAttribute('download', d.file);
      Object.assign(link.dataset, { loader: edition, mc: d.label, version: d.version }); // for the mod_download event (track.js)
      link.textContent = `Download mcstats ${d.version} for ${ed.name}`;
      hint.textContent = [d.file, `Minecraft ${d.label}`, ed.kind, 'server side', d.java && `Java ${d.java.replace('>=', '')}+`].filter(Boolean).join(' · ');
      old.hidden = !oldWarning || !latest || d.version === latest;
      if (!old.hidden) old.textContent = list.some((x) => x.label === d.label && x.version === latest)
        ? `This isn’t the newest version: ${latest} is. Older versions miss fixes and features, so use one only if you need it.`
        : `This isn’t the newest version: ${latest} isn’t made for Minecraft ${d.label}, so this is the newest for it. It misses fixes and features ${latest} has.`;
    };
    game.addEventListener('change', () => { fill(null); show(); });
    ver.addEventListener('change', show);
    fill(start.file);
    show();
    return make('div', { class: 'mod-dl' },
      make('div', { class: 'mod-dl-picks' },
        make('label', { class: 'mod-dl-field' }, make('span', { class: 'site-label', text: newest ? 'Your server’s Minecraft version' : 'Minecraft' }), game),
        newest ? '' : make('label', { class: 'mod-dl-field' }, make('span', { class: 'site-label', text: 'Mod version' }), ver)),
      make('div', { class: 'mod-get' }, link, hint), old);
  }

  // The visitor's own language, for every page of the site, a year at a time; null forgets it, so each page is in its
  // own language again (a server's setting, or English). Whoever calls this loads the page again.
  function setLang(code) {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = code
      ? `mcs-lang=${encodeURIComponent(code)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
      : `mcs-lang=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  }

  window.mcstatsUI = { setLang, holdScroll, modDownload, editionChoice, savedEdition, EDITIONS, enhance, sync };
})();
