// /internal/servers ("Servers and limits") and /internal/roles, for those who run the site (src/site/internal.js serves this file to
// nobody else, and says there what each address answers).
//
// Servers and limits: every server, its tier and what it has used of its limits this week (src/usage/limits.js), as its own object last
// said. That's all there is of a server here; its stats are on its own pages, for whoever may see those. Edit opens a server's row:
// its tier, limits of its own in place of the tier's, and whether its banner is on the home page.
// Roles: which accounts may see which of the internal pages, and who may change servers. Super admins only.
(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const main = $('#sa-main');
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
    e.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
    return e;
  };
  async function api(path, body) {
    const res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Something went wrong (HTTP ${res.status}).`);
    return out;
  }
  const num = (n) => (n < 10 && n % 1 ? Math.round(n * 10) / 10 : Math.round(n)).toLocaleString('en-US');
  const ago = (ts) => {
    const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
    return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
  };
  const day = (ts) => new Date(ts * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const card = (title, sub, ...kids) => h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: title }), sub ? h('span', { class: 'card-sub', text: sub }) : null), ...kids);
  const head = (title, ...sub) => h('div', { class: 'sa-head' }, h('div', {}, h('h1', { class: 'page-title', text: title }), h('div', { class: 'sa-head-sub' }, ...sub)));

  // ---------- theme switch (as on the site's other pages) ----------
  const toggle = $('#theme-toggle');
  const sync = () => toggle.setAttribute('aria-checked', String(document.documentElement.dataset.theme === 'dark'));
  sync();
  toggle.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch {}
    sync();
  });

  // ---------- servers and limits ----------
  const NAMES = {
    cache: ['World caching', 'MB'], liveview: ['Liveview', 'hours'], views: ['Page visits', ''], chat: ['Chat log lines', ''], players: ['Hours played', ''], rewinds: ['Rewinds', ''],
  };
  const TIER = { basic: 'Basic', partner: 'Partner' };
  let D = null;
  const view = { q: '', show: 'all', who: 'all', sort: 'use', open: null };
  const limitOf = (s, k) => s.limits[k] ?? D.tiers[s.tier][k];
  const part = (s, k) => { const used = s.used?.[k] ?? 0, of = limitOf(s, k); return of > 0 ? used / of : 1; };
  // how close it is to the limit it's closest to
  const most = (s) => (s.used ? Math.max(...D.metrics.map((m) => part(s, m.id))) : -1);
  const levelOf = (p) => (p >= 1 ? 'over' : p >= 0.9 ? 'near' : '');

  function use(s, { id }) {
    const p = part(s, id), of = limitOf(s, id);
    return h('td', { class: 'in-use', 'data-level': s.used ? levelOf(p) : '', style: `--full:${s.used ? Math.min(100, p * 100) : 0}%`, title: s.used ? `${num(p * 100)}% of ${num(of)}${s.id && id in s.limits ? ' (its own limit)' : ''}` : 'Nothing said yet this week' },
      h('span', {}, `${s.used ? num(s.used[id] ?? 0) : '–'} / `, h('span', { class: id in s.limits ? 'own' : '', style: 'display:inline', text: num(of) })), h('i', { 'aria-hidden': 'true' }));
  }

  function editor(s, cols) {
    const tier = h('select', { class: 'adm-input' }, ...Object.entries(TIER).map(([v, t]) => h('option', { value: v, text: t })));
    tier.value = s.tier;
    const front = h('input', { type: 'checkbox' });
    front.checked = s.featured;
    front.disabled = !s.public && !s.featured;
    const fields = D.metrics.map(({ id, stored }) => {
      const input = h('input', { class: 'adm-input', type: 'number', min: '0', step: '1', inputmode: 'numeric', value: s.limits[id] ?? '' });
      return { id, input, label: h('label', {}, `${NAMES[id][0]}${NAMES[id][1] ? `, ${NAMES[id][1]}` : ''}${stored ? '' : ' a week'}`, input) };
    });
    // an empty field is the tier's own limit, shown in it
    const hint = () => { for (const f of fields) f.input.placeholder = `${num(D.tiers[tier.value][f.id])} (${TIER[tier.value]})`; };
    tier.addEventListener('change', hint);
    hint();
    const err = h('p', { class: 'sa-err', role: 'alert', hidden: true });
    const save = h('button', { type: 'submit', class: 'btn btn-primary', text: 'Save' });
    const form = h('form', {},
      h('div', { class: 'in-edit-row' }, h('label', {}, 'Tier', tier),
        h('label', { class: 'adm-check' }, front, 'Shown under “Our partners” on the home page'), front.disabled ? h('span', { class: 'sa-note', style: 'margin:0', text: 'Only a public server can be.' }) : null),
      h('div', { class: 'in-edit-grid' }, ...fields.map((f) => f.label)),
      h('p', { class: 'sa-note' }, 'Leave a limit empty to use its tier’s. 0 switches that off for the server.'), err,
      h('div', { class: 'in-edit-row' }, save, h('button', { type: 'button', class: 'btn btn-quiet', text: 'Cancel', onclick: () => { view.open = null; renderServers(); } })));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      err.hidden = true;
      save.disabled = true;
      try {
        const r = await api('/api/internal/servers', { id: s.id, tier: tier.value, featured: front.checked, limits: Object.fromEntries(fields.map((f) => [f.id, f.input.value.trim() === '' ? null : Number(f.input.value)])) });
        D.servers = D.servers.map((x) => (x.id === s.id ? r.server : x));
        view.open = null;
        renderServers();
      } catch (e) { err.textContent = e.message; err.hidden = false; save.disabled = false; }
    });
    return h('tr', { class: 'in-edit' }, h('td', { colspan: cols }, form));
  }

  const SHOW = { all: () => true, partner: (s) => s.tier === 'partner', basic: (s) => s.tier === 'basic', near: (s) => most(s) >= 0.9 };
  const WHO = { all: () => true, public: (s) => s.public, private: (s) => !s.public };
  function rows() {
    const q = view.q.trim().toLowerCase();
    const list = D.servers.filter((s) => SHOW[view.show](s) && WHO[view.who](s) && (!q || `${s.name} ${s.slug}`.toLowerCase().includes(q)));
    list.sort(view.sort === 'use' ? (a, b) => most(b) - most(a) || a.name.localeCompare(b.name) : view.sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => b.created_at - a.created_at);
    const cols = D.metrics.length + 3;
    if (!list.length) return [h('tr', {}, h('td', { colspan: cols, class: 'sa-note', text: 'No servers match.' }))];
    return list.flatMap((s) => [h('tr', {},
      h('td', { class: 'in-name' }, h('a', { href: `/${encodeURIComponent(s.slug)}` }, h('b', { text: s.name })), h('span', { class: 'meta' }, h('a', { href: `/${encodeURIComponent(s.slug)}`, tabindex: '-1', 'aria-hidden': 'true', text: `/${s.slug}` }), ` · ${s.public ? 'public' : 'private'}${s.updated_at ? ` · ${ago(s.updated_at)}` : ''}`)),
      h('td', {}, h('span', { class: `sa-tag${s.tier === 'partner' ? ' ok' : ''}`, text: TIER[s.tier] }), s.featured ? h('span', { class: 'sa-tag', style: 'margin-left:4px', title: 'Shown under “Our partners” on the home page', text: 'Home page' }) : null),
      ...D.metrics.map((m) => use(s, m)),
      h('td', {}, D.me.edit ? h('button', { type: 'button', class: 'btn btn-quiet', text: 'Edit', 'aria-label': `Edit ${s.name}`, 'aria-expanded': String(view.open === s.id), onclick: () => { view.open = view.open === s.id ? null : s.id; renderServers(); } }) : null)),
      ...(view.open === s.id && D.me.edit ? [editor(s, cols)] : [])]);
  }
  function renderServers() {
    const body = h('tbody', {}, ...rows());
    const again = () => body.replaceChildren(...rows());
    const search = h('input', { class: 'adm-input', type: 'search', placeholder: 'Find a server', 'aria-label': 'Find a server', value: view.q });
    search.addEventListener('input', () => { view.q = search.value; again(); });
    const pick = (label, options, key) => {
      const e = h('select', { class: 'adm-input', 'aria-label': label, style: 'width:auto' }, ...options.map(([v, t]) => h('option', { value: v, text: t })));
      e.value = view[key];
      e.addEventListener('change', () => { view[key] = e.value; again(); });
      return e;
    };
    const near = D.servers.filter((s) => most(s) >= 0.9).length;
    main.replaceChildren(
      head('Servers and limits', h('span', { text: `${D.servers.length} servers · ${((n) => `${n} partner${n === 1 ? '' : 's'}`)(D.servers.filter((s) => s.tier === 'partner').length)} · ${near ? `${near} at 90% or more` : 'none near a limit'}` }),
        h('span', { text: `Week of ${day(D.week.from)}, resets ${day(D.week.resets)} at 00:00 UTC` }), h('button', { type: 'button', class: 'btn btn-quiet', text: 'Refresh', onclick: loadServers })),
      h('section', { class: 'card' },
        h('div', { class: 'in-tools' }, search, pick('Which servers', [['all', 'All servers'], ['partner', 'Partners'], ['basic', 'Basic'], ['near', '90% or more']], 'show'),
          pick('Public or private', [['all', 'Public and private'], ['public', 'Public'], ['private', 'Private']], 'who'),
          pick('Sorted by', [['use', 'Closest to a limit'], ['name', 'Name'], ['new', 'Newest']], 'sort')),
        h('div', { class: 'sa-scroll' }, h('table', { class: 'sa-table in-table' },
          h('thead', {}, h('tr', {}, h('th', { text: 'Server' }), h('th', { text: 'Tier' }), ...D.metrics.map((m) => h('th', { text: `${NAMES[m.id][0]}${NAMES[m.id][1] ? ` (${NAMES[m.id][1]})` : ''}` })), h('th', { 'aria-label': 'Edit' }))), body)),
        h('p', { class: 'sa-note' }, 'Servers send what they’ve used every ten minutes, and a quiet one within six hours. A limit in bold is the server’s own. Private servers are listed too, but this is all there is of them here.')));
  }
  async function loadServers() {
    try { D = await api('/api/internal/servers'); renderServers(); } catch (e) { main.replaceChildren(card('Servers and limits', null, h('p', { class: 'sa-err', text: e.message }))); }
  }

  // ---------- roles ----------
  const GRANTS = [['analytics', 'Site analytics'], ['github', 'GitHub stats'], ['servers', 'Servers and limits']];
  let R = null;
  function renderRoles(said = '') {
    const err = h('p', { class: 'sa-err', role: 'alert', text: said, hidden: !said });
    const send = async (body, box) => {
      try { R = await api('/api/internal/roles', body); renderRoles(); return true; } catch (e) {
        if (box) { box.textContent = e.message; box.hidden = false; } else renderRoles(e.message);
        return false;
      }
    };
    const tick = (on, label, onchange, disabled = false) => {
      const b = h('input', { type: 'checkbox', 'aria-label': label, disabled });
      b.checked = on;
      if (onchange) b.addEventListener('change', () => onchange(b.checked));
      return b;
    };
    const people = R.people.map((p) => h('tr', {},
      h('td', { class: 'in-name' }, h('b', { text: p.email }), h('span', { class: 'meta', text: `${p.has_account ? '' : 'no account yet · '}${p.added_by ? `added by ${p.added_by.split('@')[0]}, ` : ''}${day(p.added_at)}` })),
      ...GRANTS.map(([id, name]) => h('td', {}, tick(p.pages.includes(id), `${p.email}: ${name}`, (on) => send({ email: p.email, pages: on ? [...p.pages, id] : p.pages.filter((x) => x !== id), edit: p.edit })))),
      h('td', {}, tick(p.edit, `${p.email}: change servers’ tiers and limits`, (on) => send({ email: p.email, pages: p.pages, edit: on }), !p.pages.includes('servers'))),
      h('td', {}, h('button', { type: 'button', class: 'btn btn-quiet', text: 'Remove', 'aria-label': `Remove ${p.email}`, onclick: () => send({ email: p.email, remove: true }) }))));
    const supers = R.supers.map((e) => h('tr', {}, h('td', { class: 'in-name' }, h('b', { text: e }), h('span', { class: 'meta', text: 'super admin (SUPER_ADMIN_EMAIL)' })), h('td', { colspan: GRANTS.length + 2, class: 'sa-note', text: 'Everything, and this page' })));
    const email = h('input', { class: 'adm-input', type: 'email', required: true, placeholder: 'their account’s email', autocomplete: 'off', style: 'width:240px' });
    const picks = GRANTS.map(([id, name]) => ({ id, box: tick(false, name), name }));
    const edit = tick(false, 'May change servers', null, true);
    const servers = picks.find((p) => p.id === 'servers').box;
    servers.addEventListener('change', () => { edit.disabled = !servers.checked; if (!servers.checked) edit.checked = false; });
    const bad = h('p', { class: 'sa-err', role: 'alert', hidden: true });
    const form = h('form', { class: 'in-edit' }, h('div', { class: 'in-edit-row' }, h('label', {}, 'Email', email),
      ...picks.map((p) => h('label', { class: 'adm-check' }, p.box, p.name)), h('label', { class: 'adm-check' }, edit, 'May change servers'), h('button', { type: 'submit', class: 'btn btn-primary', text: 'Add' })), bad);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      bad.hidden = true;
      send({ email: email.value, pages: picks.filter((p) => p.box.checked).map((p) => p.id), edit: edit.checked }, bad);
    });
    main.replaceChildren(head('Roles', h('span', { text: 'Who may see the internal pages, and change servers. Only super admins see this one.' })),
      card('Accounts', 'saved as you click', h('div', { class: 'sa-scroll' }, h('table', { class: 'sa-table in-roles' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Account' }), ...GRANTS.map(([, n]) => h('th', { text: n })), h('th', { text: 'May change servers' }), h('th', { 'aria-label': 'Remove' }))),
        h('tbody', {}, ...supers, ...people))), err),
      card('Add an account', 'they sign in to mcstats.live with this email', form));
  }
  async function loadRoles() {
    try { R = await api('/api/internal/roles'); renderRoles(); } catch (e) { main.replaceChildren(card('Roles', null, h('p', { class: 'sa-err', text: e.message }))); }
  }

  if (document.body.dataset.tab === 'roles') loadRoles(); else loadServers();
})();
