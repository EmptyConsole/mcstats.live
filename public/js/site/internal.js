// /internals/servers ("Servers and limits"), /internals/changelog and /internals/roles, for those who run the site (src/site/internal.js serves this file to
// nobody else, and says there what each address answers).
//
// Servers and limits: every server, its tier and what it has used of its limits this week (src/usage/limits.js), as its own object last
// said. That's all there is of a server here; its stats are on its own pages, for whoever may see those. Edit opens a server's row:
// its tier, limits of its own in place of the tier's, and whether its banner is on the home page.
// Its other parts: Servers (/internals/servers/all), when each was made, linked and last heard from, and whether it's being deleted;
// Partners (/internals/servers/partners), the order of the servers on the front page, whether they say cracked or premium, the addresses and links on their banners (Edit), and which are on /join;
// and Messages (/internals/servers/messages), an email to a server's owners, whose addresses are never shown (src/site/messages.js).
// Changelog: every commit to the repository, read from GitHub by this browser, with filters. A commit's lines in CHANGELOG.md open under it.
// Roles: which accounts may see which of the internal pages, and who may change servers, and temporary links to the rest. Super admins only.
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

  // on a phone the tabs scroll sideways: start with this page's in view
  $('#internal-tabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

  // ---------- servers and limits ----------
  // its two parts, under the page's title
  const parts = (now) => h('nav', { class: 'in-parts', 'aria-label': 'Servers and limits' },
    ...[['', 'Limits'], ['all', 'Servers'], ['partners', 'Partners'], ['messages', 'Messages']].map(([id, name]) => h('a', { href: `/internals/servers${id ? `/${id}` : ''}`, 'aria-current': now === id ? 'page' : null, text: name })));
  const NAMES = {
    cache: ['World caching', 'MB'], liveview: ['Liveview', 'hours'], views: ['Page visits', ''], chat: ['Chat log lines', ''], players: ['Hours played', ''], rewinds: ['Rewinds', ''],
  };
  const TIER = { basic: 'Basic', partner: 'Partner' };
  let D = null;
  const view = { q: '', show: 'all', who: 'all', sort: 'use', open: null };
  const limitOf = (s, k) => s.limits[k] ?? D.tiers[s.tier][k];
  // (null: only counted, with no limit)
  const part = (s, k) => { const used = s.used?.[k] ?? 0, of = limitOf(s, k); return of == null ? 0 : of > 0 ? used / of : 1; };
  // how close it is to the limit it's closest to
  const most = (s) => (s.used ? Math.max(...D.metrics.map((m) => part(s, m.id))) : -1);
  const levelOf = (p) => (p >= 1 ? 'over' : p >= 0.9 ? 'near' : '');

  function use(s, { id }) {
    const p = part(s, id), of = limitOf(s, id);
    return h('td', { class: 'in-use', 'data-level': s.used ? levelOf(p) : '', style: `--full:${s.used ? Math.min(100, p * 100) : 0}%`, title: of == null ? 'No limit' : s.used ? `${num(p * 100)}% of ${num(of)}${s.id && id in s.limits ? ' (its own limit)' : ''}` : 'Nothing said yet this week' },
      h('span', {}, `${s.used ? num(s.used[id] ?? 0) : '–'} / `, h('span', { class: id in s.limits ? 'own' : '', style: 'display:inline', text: of == null ? '∞' : num(of) })), h('i', { 'aria-hidden': 'true' }));
  }

  function editor(s, cols) {
    const tier = h('select', { class: 'adm-input' }, ...Object.entries(TIER).map(([v, t]) => h('option', { value: v, text: t })));
    tier.value = s.tier;
    const front = h('input', { type: 'checkbox' });
    front.checked = s.featured;
    front.disabled = !s.public && !s.featured;
    const fields = D.metrics.filter(({ id }) => D.tiers.basic[id] != null).map(({ id, stored }) => {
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
  const nameCell = (s, more = '') => h('td', { class: 'in-name' }, h('a', { href: `/${encodeURIComponent(s.slug)}` }, h('b', { text: s.name })),
    h('span', { class: 'meta' }, h('a', { href: `/${encodeURIComponent(s.slug)}`, tabindex: '-1', 'aria-hidden': 'true', text: `/${s.slug}` }), more));
  function rows() {
    const q = view.q.trim().toLowerCase();
    const list = D.servers.filter((s) => SHOW[view.show](s) && WHO[view.who](s) && (!q || `${s.name} ${s.slug}`.toLowerCase().includes(q)));
    list.sort(view.sort === 'use' ? (a, b) => most(b) - most(a) || a.name.localeCompare(b.name) : view.sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => b.created_at - a.created_at);
    const cols = D.metrics.length + 3;
    if (!list.length) return [h('tr', {}, h('td', { colspan: cols, class: 'sa-note', text: 'No servers match.' }))];
    return list.flatMap((s) => [h('tr', {},
      nameCell(s, ` · ${s.public ? 'public' : 'private'}`),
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
      parts(''),
      h('section', { class: 'card' },
        h('div', { class: 'in-tools' }, search, pick('Which servers', [['all', 'All servers'], ['partner', 'Partners'], ['basic', 'Basic'], ['near', '90% or more']], 'show'),
          pick('Public or private', [['all', 'Public and private'], ['public', 'Public'], ['private', 'Private']], 'who'),
          pick('Sorted by', [['use', 'Closest to a limit'], ['name', 'Name'], ['new', 'Newest']], 'sort')),
        h('div', { class: 'sa-scroll' }, h('table', { class: 'sa-table in-table' },
          h('thead', {}, h('tr', {}, h('th', { text: 'Server' }), h('th', { text: 'Tier' }), ...D.metrics.map((m) => h('th', { text: `${NAMES[m.id][0]}${NAMES[m.id][1] ? ` (${NAMES[m.id][1]})` : ''}` })), h('th', { 'aria-label': 'Edit' }))), body)),
        h('p', { class: 'sa-note' }, 'Servers send what they’ve used every ten minutes, and a quiet one within six hours. A limit in bold is the server’s own. When each was made and last heard from, and whether it’s being deleted, is under Servers. Private servers are listed too, but this is all there is of them here.')));
  }
  async function loadServers() {
    try { D = await api('/api/internal/servers'); renderServers(); } catch (e) { main.replaceChildren(card('Servers and limits', null, h('p', { class: 'sa-err', text: e.message }))); }
  }

  // ---------- servers: what there is to know of each but its limits ----------
  const list = { q: '', show: 'all', who: 'all', sort: 'new' };
  const dated = (ts) => new Date(ts * 1000).toLocaleDateString('en-US', { dateStyle: 'medium' });
  const timed = (ts) => new Date(ts * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  // Queued for deletion: its owners have had the first of the two emails (src/accounts/expiry.js)
  const queued = (s) => !!s.expiry?.first_email && !s.exempt;
  const unlinked = (s) => s.linked_at == null && !s.heard_at;
  const inactive = (s) => s.expiry?.kind === 'inactive' || (!unlinked(s) && !!s.heard_at && Date.now() / 1000 - s.heard_at > 7 * 86400);
  // [what its tag says, the tag's color, what that means]
  const activity = (s) => (unlinked(s) ? ['Never linked', 'warn', 'Its mod has never sent anything'] : inactive(s) ? ['Inactive', 'quiet', 'Its mod hasn’t been heard from for 7 days or more'] : ['Active', 'ok', 'Its mod was heard from in the last 7 days']);
  function deletion(s) {
    const x = s.expiry;
    if (s.exempt) return ['Exempt', '', 'Never deleted for being unused'];
    if (!x) return null;
    if (x.failed) return ['Unknown', '', 'The server didn’t answer. Refresh to ask again.'];
    if (x.kept) return ['Paused', '', 'Not deleted while it’s paused'];
    if (x.held) return ['On hold', '', 'No emails or deletion until the older servers are let through'];
    return queued(s) ? ['Queued', 'bad', 'Its owners have been emailed'] : ['Not yet', '', 'It will be queued when its first email goes out'];
  }
  const LIST = { all: () => true, active: (s) => !unlinked(s) && !inactive(s), unlinked, inactive, queued, exempt: (s) => s.exempt };
  // a date that has been, or (lighter, with "due") one that's to come
  const when = (ts, due) => h('td', { class: `in-date${due ? ' due' : ''}`, title: ts ? timed(ts) : null, text: !ts ? '–' : due ? (ts * 1000 <= Date.now() ? 'Within the hour' : `Due ${day(ts)}`) : dated(ts) });
  const tagCell = (t) => h('td', {}, t ? h('span', { class: `sa-tag ${t[1]}`, title: t[2], text: t[0] }) : '–');
  function listRows(err) {
    const q = list.q.trim().toLowerCase();
    const shown = D.servers.filter((s) => LIST[list.show](s) && WHO[list.who](s) && (!q || `${s.name} ${s.slug}`.toLowerCase().includes(q)));
    const end = (s) => (s.exempt || !s.expiry?.deletes_at ? Number.MAX_SAFE_INTEGER : s.expiry.deletes_at);
    const by = { new: (a, b) => b.created_at - a.created_at, old: (a, b) => a.created_at - b.created_at, name: () => 0, heard: (a, b) => (b.heard_at || 0) - (a.heard_at || 0), end: (a, b) => end(a) - end(b) };
    shown.sort((a, b) => by[list.sort](a, b) || a.name.localeCompare(b.name));
    if (!shown.length) return [h('tr', {}, h('td', { colspan: 12, class: 'sa-note', text: 'No servers match.' }))];
    return shown.map((s) => {
      const x = s.exempt || !s.expiry?.deletes_at ? null : s.expiry;
      const exempt = h('input', { type: 'checkbox', 'aria-label': `${s.name} is exempt from deletion`, disabled: !D.me.edit });
      exempt.checked = s.exempt;
      exempt.addEventListener('change', async () => {
        err.hidden = true;
        exempt.disabled = true;
        try {
          const r = await api('/api/internal/servers', { id: s.id, exempt: exempt.checked });
          D.servers = D.servers.map((o) => (o.id === s.id ? r.server : o));
          renderList(s.id);
        } catch (e) { exempt.checked = s.exempt; exempt.disabled = false; err.textContent = `${s.name}: ${e.message}`; err.hidden = false; }
      });
      exempt.dataset.id = s.id;
      return h('tr', {}, nameCell(s),
        h('td', { text: s.public ? 'Public' : 'Private' }),
        when(s.created_at), when(s.linked_at),
        h('td', { class: 'in-date', title: s.heard_at ? timed(s.heard_at) : null, text: s.heard_at ? ago(s.heard_at) : s.heard_at === 0 || unlinked(s) ? 'Never' : '–' }),
        h('td', { class: 'in-date', text: s.mod || '–' }),
        tagCell(activity(s)), tagCell(deletion(s)),
        x ? when(x.first_email || x.due, !x.first_email) : when(null), x ? when(x.last_email || x.deletes_at - 86400, !x.last_email) : when(null),
        h('td', { class: `in-date${queued(s) ? ' soon' : ' due'}`, title: x ? timed(x.deletes_at) : null, text: x ? day(x.deletes_at) : '–' }),
        h('td', { class: 'in-tick' }, exempt));
    });
  }
  function renderList(focus = null) {
    const err = h('p', { class: 'sa-err', role: 'alert', hidden: true });
    const body = h('tbody', {}, ...listRows(err));
    const again = () => body.replaceChildren(...listRows(err));
    const search = h('input', { class: 'adm-input', type: 'search', placeholder: 'Find a server', 'aria-label': 'Find a server', value: list.q });
    search.addEventListener('input', () => { list.q = search.value; again(); });
    const pick = (label, options, key) => {
      const e = h('select', { class: 'adm-input', 'aria-label': label, style: 'width:auto' }, ...options.map(([v, t]) => h('option', { value: v, text: t })));
      e.value = list[key];
      e.addEventListener('change', () => { list[key] = e.value; again(); });
      return e;
    };
    const n = (k) => D.servers.filter(LIST[k]).length;
    const going = D.servers.filter(queued), never = going.filter((s) => s.expiry.kind === 'unlinked').length;
    main.replaceChildren(
      head('Servers and limits', h('span', { text: `${D.servers.length} servers · ${n('active')} active · ${n('inactive')} inactive · ${n('unlinked')} never linked` }),
        h('span', { text: going.length ? `${going.length} queued for deletion: ${never} never linked, ${going.length - never} inactive` : 'None queued for deletion' }),
        h('button', { type: 'button', class: 'btn btn-quiet', text: 'Refresh', onclick: loadList })),
      parts('all'),
      h('section', { class: 'card' },
        h('div', { class: 'in-tools' }, search, pick('Which servers', [['all', 'All servers'], ['active', 'Active'], ['inactive', 'Inactive'], ['unlinked', 'Never linked'], ['queued', 'Queued for deletion'], ['exempt', 'Exempt from deletion']], 'show'),
          pick('Public or private', [['all', 'Public and private'], ['public', 'Public'], ['private', 'Private']], 'who'),
          pick('Sorted by', [['new', 'Newest'], ['old', 'Oldest'], ['name', 'Name'], ['heard', 'Last heard from'], ['end', 'Deleted soonest']], 'sort')), err,
        h('div', { class: 'sa-scroll' }, h('table', { class: 'sa-table in-table in-list' },
          h('thead', {}, h('tr', {}, ...['Server', 'Visibility', 'Created', 'Linked', 'Last heard from', 'Mod', 'Activity', 'Deletion', 'First email', 'Last email', 'Deleted on', 'Exempt'].map((t) => h('th', { text: t })))), body)),
        h('p', { class: 'sa-note' }, 'A server is queued for deletion once its owners have had the first of two emails: 2 days after it was made if it was never linked, or 23 days after its mod was last heard from. It’s off the queue as soon as its mod connects. Tick Exempt to keep a server for good. Hover over a date for the time.')));
    if (focus) main.querySelector(`.in-tick input[data-id="${focus}"]`)?.focus({ preventScroll: true });
  }
  async function loadList() {
    try { D = await api('/api/internal/servers'); renderList(); } catch (e) { main.replaceChildren(card('Servers', null, h('p', { class: 'sa-err', text: e.message }))); }
  }

  // ---------- messages ----------
  let M = null;
  const draft = { id: '', subject: '', body: '' }; // kept while the page is drawn again
  function renderMessages(said = '') {
    const servers = M.servers.map((s) => h('option', { value: s.id, text: `${s.name} (/${s.slug})${s.linked ? '' : ' · not linked'}` }));
    const to = h('select', { class: 'adm-input', 'data-search': 'Find a server', required: true }, h('option', { value: '', text: 'Pick a server' }), ...servers);
    const subject = h('input', { class: 'adm-input', maxlength: M.max.subject, required: true, value: draft.subject, autocomplete: 'off' });
    const text = h('textarea', { class: 'adm-input', maxlength: M.max.body, required: true, rows: '9' });
    to.value = draft.id;
    text.value = draft.body;
    const err = h('p', { class: 'sa-err', role: 'alert', hidden: true });
    const ok = h('p', { class: 'sa-note', role: 'status', hidden: !said, text: said });
    const fields = { id: to, subject, body: text };
    for (const [k, e] of Object.entries(fields)) e.addEventListener('input', () => { draft[k] = e.value; disarm(); });
    to.addEventListener('change', () => { draft.id = to.value; disarm(); });
    const send = h('button', { type: 'submit', class: 'btn btn-primary', text: 'Send' });
    const test = h('button', { type: 'button', class: 'btn', text: 'Send me a test' });
    // two clicks to send: an email can't be taken back
    let armed = false;
    const disarm = () => { armed = false; send.textContent = 'Send'; };
    const go = async (body) => {
      err.hidden = ok.hidden = true;
      send.disabled = test.disabled = true;
      try {
        const r = await api('/api/internal/messages', { ...draft, ...body });
        if (r.test) { ok.textContent = `A test went to ${M.me.email}.`; ok.hidden = false; return; }
        const name = M.servers.find((s) => s.id === draft.id)?.name;
        Object.assign(M, { messages: r.messages });
        Object.assign(draft, { id: '', subject: '', body: '' });
        renderMessages(`Sent to ${r.sent === 1 ? 'the owner' : `${r.sent} owners`} of ${name}.${r.sent < r.of ? ` ${r.of - r.sent} couldn’t be sent.` : ''}`);
      } catch (e) { err.textContent = e.message; err.hidden = false; } finally { send.disabled = test.disabled = false; disarm(); }
    };
    const form = h('form', { class: 'in-message' },
      h('label', {}, 'Server', to), h('label', {}, 'Subject', subject), h('label', {}, 'Message', text),
      h('div', { class: 'in-edit-row' }, send, test), err, ok);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!armed) { armed = true; send.textContent = `Email the owners of ${M.servers.find((s) => s.id === draft.id)?.name}?`; return; }
      go({});
    });
    test.addEventListener('click', () => { disarm(); if (form.reportValidity()) go({ test: true }); });
    const sent = M.messages.map((m) => h('details', { class: 'in-sent' },
      h('summary', {}, h('b', { text: m.subject }), h('span', { class: 'meta', text: `${m.name} · ${ago(m.sent_at)} · ${m.sent} owner${m.sent === 1 ? '' : 's'} · by ${m.sent_by}` })),
      h('p', { class: 'in-sent-body', text: m.body })));
    main.replaceChildren(
      head('Servers and limits', h('span', { text: 'Email the people who own a server, without seeing who they are.' })), parts('messages'),
      M.me.edit ? card('New message', 'from mcstats.live to the server’s owners', form,
        h('p', { class: 'sa-note' }, 'Their email addresses aren’t shown here or to anyone. If an owner replies, the reply goes to consoleempty@gmail.com and shows theirs; the email tells them so.')) : null,
      card('Sent', 'the last 50', ...(sent.length ? sent : [h('p', { class: 'sa-note', text: 'Nothing sent yet.' })])));
  }
  async function loadMessages() {
    try { M = await api('/api/internal/messages'); renderMessages(); } catch (e) { main.replaceChildren(card('Messages', null, h('p', { class: 'sa-err', text: e.message }))); }
  }

  // ---------- partners ----------
  let P = null;
  // What's on a partner's banner, in a box over the page: its addresses, each with a label (any words, or none), and its links, each
  // with its words. Saved together, only the list that was changed, so the other goes on following the server's own.
  function editBanner(s) {
    const err = h('p', { class: 'sa-err', role: 'alert', hidden: true });
    // a list of two boxes a row, and a button for another: { node, read() }
    const pairs = (items, { max, name, add: addText, of: [a, b] }) => {
      const rows = h('div', { class: 'in-ips' });
      const add = h('button', { type: 'button', class: 'btn btn-quiet', text: addText, onclick: () => { row().querySelector('input').focus(); } });
      const count = () => { add.disabled = rows.children.length >= max; rows.hidden = !rows.children.length; };
      const row = (it = {}) => {
        const box = (f, cls) => h('input', { class: `adm-input ${cls}`, type: 'text', 'aria-label': f.name, maxlength: f.max, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: f.eg, value: it[f.key] ?? '' });
        const line = h('div', { class: 'in-ip' }, box(a, 'in-ip-label'), box(b, 'in-ip-address'),
          h('button', { type: 'button', class: 'btn btn-quiet', text: '×', title: 'Remove', 'aria-label': `Remove this ${name}`, onclick: () => { line.remove(); count(); add.focus(); } }));
        rows.append(line);
        count();
        return line;
      };
      items.forEach(row);
      count();
      return { node: [rows, add], read: () => [...rows.children].map((r) => { const [x, y] = r.querySelectorAll('input'); return { [a.key]: x.value, [b.key]: y.value }; }) };
    };
    const ips = pairs(s.ips, { max: P.ips_max, name: 'address', add: 'Add an address',
      of: [{ key: 'label', name: 'Label', max: P.label_max, eg: 'Java' }, { key: 'address', name: 'Address', max: 200, eg: 'play.example.com' }] });
    const links = pairs(s.links, { max: P.links_max, name: 'link', add: 'Add a link',
      of: [{ key: 'label', name: 'What the link says', max: P.label_max, eg: 'See our website' }, { key: 'url', name: 'Where it goes', max: 300, eg: 'https://example.com' }] });
    const was = { ips: JSON.stringify(ips.read()), links: JSON.stringify(links.read()) };
    const save = async (banner) => {
      if (!Object.keys(banner).length) return dialog.close();
      const off = [...dialog.querySelectorAll('button, input')].filter((b) => !b.disabled);
      for (const b of off) b.disabled = true;
      err.hidden = true;
      try {
        P = await api('/api/internal/partners', { banner: { id: s.id, ...banner } });
        dialog.close();
        renderPartners('', `edit:${s.id}`);
      } catch (e) {
        for (const b of off) b.disabled = false;
        err.textContent = e.message;
        err.hidden = false;
      }
    };
    const changed = () => Object.fromEntries(Object.entries({ ips, links }).filter(([k, x]) => JSON.stringify(x.read()) !== was[k]).map(([k, x]) => [k, x.read()]));
    const reset = { ...(!s.ips_own && { ips: null }), ...(!s.links_own && { links: null }) };
    const dialog = h('dialog', { class: 'lv-dialog in-ips-dialog', 'aria-labelledby': 'in-ips-title' },
      h('form', { onsubmit: (ev) => { ev.preventDefault(); save(changed()); } },
        h('h2', { id: 'in-ips-title', text: `Edit ${s.name}’s banner` }),
        h('p', { text: 'Shown on the home page, in this order.' }),
        h('h3', { text: 'Addresses' }), ...ips.node,
        h('h3', { text: 'Links' }), h('p', { class: 'sa-note', text: 'Beside “View their stats”.' }), ...links.node, err,
        h('div', { class: 'in-ips-actions' }, h('button', { type: 'submit', class: 'btn btn-primary', text: 'Save' }), h('button', { type: 'button', class: 'btn btn-quiet', text: 'Cancel', onclick: () => dialog.close() }),
          Object.keys(reset).length ? h('button', { type: 'button', class: 'btn btn-quiet', text: 'Reset', title: 'Back to the addresses and links it had before they were changed here', onclick: () => save(reset) }) : null)));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }
  function renderPartners(said = '', focus = null) {
    const edit = P.me.edit;
    const err = h('p', { class: 'sa-err', role: 'alert', text: said, hidden: !said });
    // everything waits while one change is saved, so two clicks can't cross
    const send = async (body, then) => {
      for (const b of main.querySelectorAll('button, select, input')) b.disabled = true;
      try { P = await api('/api/internal/partners', body); renderPartners('', then); } catch (e) { renderPartners(e.message, then); }
    };
    // a list in its order, with buttons to move each one (and take it off, where that's done here)
    const list = (key, servers, off) => {
      const ids = servers.map((s) => s.id);
      const move = (i, by) => { const next = [...ids]; [next[i], next[i + by]] = [next[i + by], next[i]]; send({ [key]: next }, `${key}:${ids[i]}:${by}`); };
      const btn = (s, i, by) => h('button', { type: 'button', class: 'btn btn-quiet', text: by < 0 ? '↑' : '↓', title: by < 0 ? 'Move up' : 'Move down', 'aria-label': `Move ${s.name} ${by < 0 ? 'up' : 'down'}`,
        'data-at': `${key}:${s.id}:${by}`, disabled: i + by < 0 || i + by >= ids.length, onclick: () => move(i, by) });
      return h('ol', { class: 'sa-list in-order' }, ...servers.map((s, i) => h('li', {},
        h('span', { class: 'in-place', text: i + 1 }),
        h('span', { class: 'grow in-name' }, h('a', { href: `/${encodeURIComponent(s.slug)}` }, h('b', { text: s.name })), h('span', { class: 'meta', text: `/${s.slug}${s.public ? '' : ' · private now, so it isn’t shown'}` })),
        edit ? [btn(s, i, -1), btn(s, i, 1),
          s.ips ? h('button', { type: 'button', class: 'btn btn-quiet', text: 'Edit', 'aria-label': `Edit ${s.name}’s banner`, 'aria-haspopup': 'dialog', 'data-at': `edit:${s.id}`, onclick: () => editBanner(s) }) : null, off ? h('button', { type: 'button', class: 'btn btn-quiet', text: 'Remove', 'aria-label': `Remove ${s.name}`, onclick: () => send({ [key]: ids.filter((x) => x !== s.id) }) }) : null] : null)));
    };
    const joined = P.join.map((s) => s.id);
    const more = P.servers.filter((s) => !joined.includes(s.id));
    const pick = h('select', { class: 'adm-input', 'aria-label': 'Server to add' }, h('option', { value: '', text: 'Add a public server…' }), ...more.map((s) => h('option', { value: s.id, text: `${s.name} (/${s.slug})` })));
    pick.addEventListener('change', () => { if (pick.value) send({ join: [...joined, pick.value] }); });
    const tags = h('input', { type: 'checkbox', 'data-at': 'tags', disabled: !edit, onchange: () => send({ tags: tags.checked }, 'tags') });
    tags.checked = P.tags;
    main.replaceChildren(
      head('Servers and limits', h('span', { text: 'Which partners are shown, and in what order. The site follows within a minute.' })),
      parts('partners'), err,
      h('div', { class: 'grid2' },
        card('Front page', '“Our partners”', P.home.length ? list('home', P.home, false) : h('p', { class: 'sa-note', text: 'No partners are on the front page.' }),
          h('label', { class: 'adm-check', style: 'margin-top:10px' }, tags, 'Show cracked/premium locks'),
          h('p', { class: 'sa-note' }, 'To add or remove one, press Edit on its row in ', h('a', { href: '/internals/servers', text: 'Limits' }), '.')),
        card('View a linked server', '/join, under the form', P.join.length ? list('join', P.join, true) : h('p', { class: 'sa-note', text: 'No partners are shown there.' }),
          edit ? h('div', { class: 'in-tools in-add' }, joined.length < P.max ? pick : h('span', { class: 'sa-note', text: `${P.max} fit. Remove one to add another.` }),
            P.custom ? h('button', { type: 'button', class: 'btn btn-quiet', text: 'Use the front page’s', onclick: () => send({ join: null }) }) : null) : null,
          h('p', { class: 'sa-note', text: `The first ${P.first} show at once, the rest under “View more…”.${P.custom ? '' : ' These are the front page’s, until you change something here.'}` }))));
    // the button that was pressed keeps the focus, or the other one when its server can't go further
    if (focus) {
      const at = (f) => main.querySelector(`[data-at="${f}"]:not(:disabled)`);
      (at(focus) || at(focus.replace(/(-?)1$/, (m, minus) => (minus ? '1' : '-1'))))?.focus();
    }
  }
  async function loadPartners() {
    try { P = await api('/api/internal/partners'); renderPartners(); } catch (e) { main.replaceChildren(card('Partners', null, h('p', { class: 'sa-err', text: e.message }))); }
  }

  // ---------- changelog ----------
  // Every commit on main; those in a row by one person on one day share a panel. The repository is public, so this browser asks GitHub itself, with no token, as GitHub stats
  // does (site-analytics.js): 60 requests an hour from one address, 100 commits a request. What was read is kept in this browser, so
  // opening the page again only asks for the newest; once a week it reads them all again, in case history was rewritten.
  // What's picked is in the address, so a view can be linked to.
  const REPO = 'https://github.com/EmptyConsole/mcstats.live';
  const GH_API = 'https://api.github.com/repos/EmptyConsole/mcstats.live';
  const PARTS = [['all', 'Website, mod and bot'], ['website', 'Website'], ['mod', 'Mod'], ['discord', 'Discord bot']];
  const WHEN = [['all', 'All time'], ['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['pick', 'Pick dates…']];
  // each person's color, the same as on GitHub stats (GH_COLORS in site-analytics.js)
  const COLORS = { automagicle: 'var(--sa-orange)', ShyGuyGameDev: 'var(--sa-purple)', HFang1012: 'var(--sa-yellow)' };
  // The tags: [id, name, color, what in a message means it]. A commit can have several. Someone may have picked them here (Edit tags), and the
  // older ones were all gone through by hand; the rest get every one their first line mentions, in that order, or else the
  // first one the rest of the message does (src/site/changelogtags.js, which has the same ids). Two that start at the same place go by this
  // order, which is why "Admin → Liveview" is Liveview first. A new part of the site gets a line here and its id there.
  const TAGS = [
    ['internal', 'Internal pages', '#78859a', /site analytics|github stats|(the |site’s |site's )?internal pages|servers and limits|\/internals?\b|the changelog|google analytics/i],
    ['home', 'Home page', '#4aa8e8', /(the )?(home|front|landing) page|our partners|check any server/i], // the sky
    ['liveview', 'Liveview', '#19b5b8', /(admin → )?liveview|world caching|saved locations?|a location\b|cache (now|again)|following a player/i], // diamond
    ['moderation', 'Moderation', '#ee6c22', /(admin → )?moderation|rewinds?\b|anticheats?/i],
    ['analytics', 'Analytics', '#3f6fe0', /(admin → )?analytics|how far new players|new players\b|players gained|\bfunnel/i], // the charts' blue
    ['discord', 'Discord', '#5865f2', /(admin → )?discord|the bot\b|slash commands/i], // Discord's own
    ['extensions', 'Extensions and RPG', '#a855d8', /(admin → )?extensions?\b|add-ons?\b|mmocore|wystern\w*|\brpg\b|\beggs?\b|\bmoney\b|bount(y|ies)|professions?/i], // enchanting
    ['chat', 'Chat', '#e8c31c', /(admin → )?chat\b|web chat|whispers?\b/i], // the game's yellow join messages
    ['combat', 'Combat', '#dc3a34', /combat|deaths?\b|\bkills?\b/i],
    ['teams', 'Teams and seasons', '#cf45a8', /(admin → )?(teams?|seasons?)\b|by team|luckperms groups|guilds?\b|rosters?\b/i],
    ['networks', 'Networks', '#0c8277', /(admin → )?networks?\b|`?backend=/i], // ender pearls
    ['accounts', 'Accounts and roles', '#d98f1f', /(admin → )?roles?\b|your servers|join(ing a server| links?| page| password)|sign(ed|ing)?[ -]in|accounts?\b|\bemails?\b/i],
    ['security', 'Security', '#8c8f2b', /(the )?security page|\/security\b|signed (releases|updates)|privacy policy/i],
    ['setup', 'Setting up a server', '#7cc63f', /(setting up|linking|making) a server|link a server|the setup|\/new\b/i],
    ['players', 'Player pages', '#cf9a74', /player(['’]s)? (pages?|profiles?|model|card)|find a player|profiles?\b|character card|equipment|\bgear\b|\barmou?r\b|tooltips?\b|enchant\w*|advancements?|custom items|\bskins?\b/i],
    ['activity', 'Activity', '#22a866', /activity|players online|online now|who['’]s online|online (list|bar)|leaderboards?|busiest times|retention|\bafk\b|charts?\b|graphs?\b|heatmap|players seen|total played|this week vs/i],
    ['languages', 'Languages and time zones', '#a98fe0', /languages?\b|time zones?\b|translat\w*/i],
    ['mod', 'Mod', '#8f6644', /^mod \d|\bmod \d+\.\d+|the mod\b|\bjars?\b|config file|`\/mcstats|(^|\s)\/mcstats\b|\b(fabric|paper|forge)\b|mod updates?|update notices?|lag spikes/i], // dirt
    ['admin', 'Admin', '#a3405f', /\badmins?\b|layout & ui|usage limits?|performance/i],
    ['design', 'Look and feel', '#f08ab0', /\blogo\b|\bpixels\b|top bar|\bheader\b|\bfooter\b|\bcursor\b|design\.md|dark mode|light mode|wide mode/i],
    ['data', 'Import and export', '#5b8f8a', /(admin → )?(import|export)(ed|ing)? data|\bplan(['’]s)? (files?|history|database)/i],
    ['docs', 'Docs and code', '#a59d87', /^tests?\b|\bdocs\b|readme|agents\.md|agent notes|repo tidy-up/i], // paper
    ['seo', 'SEO', '#c96f4a', /\bseo\b|search engines?|sitemap|robots\.txt/i],
    ['merge', 'Merge', '#6f6a8c', /^merge (branch|origin|remote|pull)\b/i],
    ['fixes', 'Bug fixes', '#a9b82e', /\b(bug ?)?fix(es|ed)?\b|\bbugs\b|\bno longer\b|\bno more “?null|\bworks? again\b/i],
  ];
  const KINDS = ['merge', 'fixes']; // what kind of commit it is, not a part of the site: after the parts, and only from its first line
  const OTHER = 'other';
  const TAG_NAMES = new Map([...TAGS.map(([id, name]) => [id, name]), [OTHER, 'Everything else']]);
  const TAG_COLORS = new Map(TAGS.map(([id, , color]) => [id, color]));
  const tagStyle = (id) => (TAG_COLORS.has(id) ? `--tag:${TAG_COLORS.get(id)}` : null);
  const mentioned = (text) => TAGS.map(([id, , , re]) => [id, text.search(re)]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  function tagsOf(text) {
    const [title, ...rest] = text.split('\n'), all = mentioned(title), isKind = (t) => KINDS.includes(t);
    const kinds = KINDS.filter((t) => all.includes(t)), tags = all.filter((t) => !isKind(t));
    if (!tags.length) return [...mentioned(rest.join('\n')).filter((t) => !isKind(t)).slice(0, 1), ...kinds];
    return [...(tags[0] === 'internal' ? ['internal'] : tags), ...kinds]; // (the internal pages have charts, accounts and analytics of their own)
  }
  const BLANK = { q: '', when: 'all', from: '', to: '', part: 'all', tag: 'all', who: 'all' };
  let C = null, F = null; // the commits, newest first, and the filters
  let T = { edit: false, reviewed: {}, picked: {} }; // the tags picked here and gone through by hand
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysBack = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDay(d); };
  const longDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const weekday = (iso) => (iso === daysBack(0) ? 'Today' : iso === daysBack(1) ? 'Yesterday' : new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }));

  function readAddress() {
    const p = new URLSearchParams(location.search);
    F = {};
    for (const k of Object.keys(BLANK)) F[k] = p.get(k) || BLANK[k];
    if (!WHEN.some(([v]) => v === F.when)) F.when = 'all';
    if (!PARTS.some(([v]) => v === F.part)) F.part = 'all';
    if (F.tag === 'all' && p.has('area')) F.tag = p.get('area'); // (links from when a commit had one section)
    if (!TAG_NAMES.has(F.tag)) F.tag = 'all';
  }
  function addressOf(f) {
    const p = new URLSearchParams();
    for (const k of Object.keys(BLANK)) if (f[k] !== BLANK[k] && (f.when === 'pick' || (k !== 'from' && k !== 'to'))) p.set(k, f[k]);
    return `${location.pathname}${p.size ? `?${p}` : ''}`;
  }

  // The bit of Markdown the changelog uses: **bold**, `code` and links. Made as elements, never as HTML.
  function md(text) {
    const out = [], re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]*)\]\(([^)\s]*)\)/g;
    let at = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      out.push(text.slice(at, m.index));
      at = re.lastIndex;
      if (m[1] != null) out.push(h('b', {}, md(m[1])));
      else if (m[2] != null) out.push(h('code', { text: m[2] }));
      else {
        if (/^https:\/\//.test(m[4]) || /^[\w./#-]+$/.test(m[4])) out.push(h('a', { href: /^https:/.test(m[4]) ? m[4] : `${REPO}/blob/main/${m[4]}`, target: '_blank', rel: 'noopener' }, md(m[3])));
        else out.push(m[3]);
      }
    }
    out.push(text.slice(at));
    return out.filter((x) => x !== '');
  }

  async function gh(path) {
    let res;
    try { res = await fetch(`${GH_API}${path}`, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch { throw new Error('Couldn’t reach GitHub.'); }
    if (res.ok) return res;
    if ((res.status === 403 || res.status === 429) && res.headers.get('X-RateLimit-Remaining') === '0') {
      const min = Math.max(1, Math.ceil((Number(res.headers.get('X-RateLimit-Reset')) - Date.now() / 1000) / 60)) || 60;
      throw new Error(`GitHub allows 60 requests an hour from one address, and they’re used up. Try again in ${min} min.`);
    }
    throw new Error(`GitHub didn’t answer (HTTP ${res.status}).`);
  }
  async function ghCommits(query) {
    const out = [];
    for (let page = 1; page <= 25; page++) { // (at most 2,500 commits, to stay inside the hour's requests)
      const res = await gh(`/commits?per_page=100&page=${page}${query}`);
      out.push(...await res.json());
      if (!/rel="next"/.test(res.headers.get('Link') || '')) break;
    }
    return out;
  }
  // What's kept: { at, full, commits: [{ sha, who, ts, committed, text, notes }] }, times in unix seconds; `notes` is whether the
  // commit touched CHANGELOG.md. Returns it with `error` when GitHub couldn't be asked but there are commits from before.
  async function readCommits() {
    const KEY = 'mcs-internal-changelog', t = Math.floor(Date.now() / 1000);
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(KEY)); } catch {}
    if (!Array.isArray(kept?.commits) || !kept.commits.length) kept = null;
    if (kept && t - kept.at < 300) return kept;
    try {
      const again = !kept || t - kept.full > 7 * 86400;
      // from three days before the newest one known: a commit can be pushed after a later one
      const since = again ? '' : `&since=${new Date((Math.max(...kept.commits.map((c) => c.committed)) - 3 * 86400) * 1000).toISOString()}`;
      const [all, noted] = await Promise.all([ghCommits(since), ghCommits(`&path=CHANGELOG.md${since}`)]);
      const withNotes = new Set(noted.map((c) => c.sha)), secs = (d) => Math.floor(Date.parse(d) / 1000);
      const seen = new Map(again ? [] : kept.commits.map((c) => [c.sha, c]));
      for (const c of all) {
        seen.set(c.sha, {
          sha: c.sha, who: c.author?.login || c.commit.author.name, ts: secs(c.commit.author.date), committed: secs(c.commit.committer.date),
          // the message without the lines about who helped and which session it came from
          text: c.commit.message.split('\n').filter((l) => !/^(co-authored-by|signed-off-by|claude-session):/i.test(l)).join('\n').trim(), notes: withNotes.has(c.sha),
        });
      }
      kept = { at: t, full: again ? t : kept.full, commits: [...seen.values()].sort((a, b) => b.ts - a.ts) };
      try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch {}
      return kept;
    } catch (e) {
      if (!kept) throw e;
      return { ...kept, error: e.message };
    }
  }
  function commitOf(c) {
    const [title, ...rest] = c.text.split('\n');
    const version = /^Mod (\d+\.\d+\.\d+)\b/.exec(title)?.[1] || null;
    return tagged({
      ...c, title, version, date: isoDay(new Date(c.ts * 1000)),
      more: rest.join('\n').split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean),
    });
  }
  // Puts a commit's tags on it, and which of the site, the mod and the bot it's about, which can be more than one. A mod release is the mod's alone.
  function tagged(c) {
    c.tags = T.picked[c.sha] ?? T.reviewed[c.sha.slice(0, 7)] ?? tagsOf(c.text);
    const has = (t) => c.tags.includes(t), parts = c.tags.filter((t) => !KINDS.includes(t));
    c.part = [
      !c.version && (!parts.length || parts.some((t) => t !== 'mod' && t !== 'discord')) && 'website',
      (c.version || has('mod')) && 'mod',
      !c.version && has('discord') && 'discord',
    ].filter(Boolean);
    c.tag = c.tags.length ? c.tags : [OTHER]; // (what the filter goes by)
    return c;
  }

  // A commit's own bullets in CHANGELOG.md, from its diff of the file: the ones with a line it added or changed. One that was only
  // moved is on both sides of the diff, and is left out.
  function notesIn(patch) {
    const side = (sign) => {
      const out = [];
      let block = null;
      for (const line of patch.split('\n')) {
        if (line.startsWith('@@')) { block = null; continue; }
        if (line[0] !== sign && line[0] !== ' ') continue;
        const text = line.slice(1), bullet = /^\s*- (.*)$/.exec(text);
        if (!text.trim() || text.startsWith('#')) { block = null; continue; }
        if (bullet || !block) out.push(block = { text: '', touched: false });
        block.text = `${block.text} ${(bullet ? bullet[1] : text).trim()}`.trim();
        if (line[0] === sign) block.touched = true;
      }
      return out.filter((b) => b.touched && b.text !== 'Nothing yet.').map((b) => b.text);
    };
    const before = new Set(side('-'));
    return side('+').filter((t) => !before.has(t));
  }
  const notes = new Map(); // by commit, once opened
  async function openNotes(sha, into) {
    try {
      if (!notes.has(sha)) {
        into.replaceChildren(h('p', { class: 'sa-note', text: 'Reading from GitHub…' }));
        const file = (await (await gh(`/commits/${sha}`)).json()).files?.find((f) => f.filename === 'CHANGELOG.md');
        notes.set(sha, file?.patch ? notesIn(file.patch) : []);
      }
      const list = notes.get(sha);
      into.replaceChildren(list.length ? h('ul', { class: 'cl-items' }, ...list.map((t) => h('li', { class: /^\*\*Breaking:?\*\*/i.test(t) ? 'cl-breaking' : null }, h('div', { class: 'cl-text' }, md(t)))))
        : h('p', { class: 'sa-note', text: 'Nothing new to read here: it only moved or removed lines, or changed too many to show.' }));
    } catch (e) { into.replaceChildren(h('p', { class: 'sa-err', text: e.message })); }
  }

  // Whether a commit passes the filters, all but one if `but` names it (what that one's own menu counts by).
  function passes(c, but) {
    if (but !== 'when' && F.when !== 'all') {
      const from = F.when === 'pick' ? F.from : daysBack(F.when - 1), to = F.when === 'pick' ? F.to : '';
      if ((from && c.date < from) || (to && c.date > to)) return false;
    }
    for (const k of ['part', 'tag', 'who']) if (but !== k && F[k] !== 'all' && ![c[k]].flat().includes(F[k])) return false;
    const all = `${c.text} ${c.who} ${c.sha}`.toLowerCase();
    return F.q.toLowerCase().split(/\s+/).every((w) => all.includes(w));
  }
  const countBy = (key) => {
    const n = new Map();
    for (const c of C) if (passes(c, key)) for (const v of [c[key]].flat()) n.set(v, (n.get(v) || 0) + 1);
    return n;
  };

  function renderChangelog(error) {
    const list = h('div', { class: 'cl-list' }), count = h('span', { class: 'cl-count', role: 'status' });
    const clear = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Clear filters', onclick: () => { Object.assign(F, BLANK); save(); renderChangelog(error); $('.cl-tools input').focus(); } });
    const save = () => history.replaceState(null, '', addressOf(F));

    const menu = (key, label, options, find = null) => {
      const e = h('select', { class: 'adm-input', 'data-search': find });
      const fill = () => { e.replaceChildren(...options().map(([v, t, color]) => h('option', { value: v, text: t, 'data-tint': color }))); e.value = F[key]; };
      e.addEventListener('change', () => { F[key] = e.value; again(); });
      return { fill, field: h('label', {}, label, e) };
    };
    const withCount = (name, n) => `${name} (${n || 0})`;
    const people = [...new Set(C.map((c) => c.who))].sort((a, b) => a.localeCompare(b));
    if (F.who !== 'all' && !people.includes(F.who)) people.push(F.who);
    const menus = [
      menu('when', 'When', () => WHEN),
      menu('part', 'Website or mod', () => { const n = countBy('part'); return PARTS.map(([v, t]) => [v, v === 'all' ? t : withCount(t, n.get(v))]); }),
      menu('tag', 'Tag', () => { const n = countBy('tag'); return [['all', 'Every tag'], ...[...TAG_NAMES].filter(([id]) => n.get(id) || id === F.tag).map(([id, name]) => [id, withCount(name, n.get(id)), TAG_COLORS.get(id) ?? 'var(--muted)'])]; }, 'Find a tag'),
      menu('who', 'Who', () => { const n = countBy('who'); return [['all', 'Everyone'], ...people.map((p) => [p, withCount(p, n.get(p))])]; }),
    ];
    const search = h('input', { class: 'adm-input', type: 'search', placeholder: 'Words or a version', value: F.q });
    search.addEventListener('input', () => { F.q = search.value.trim(); again(); });
    const date = (key, label) => {
      const e = h('input', { class: 'adm-input', type: 'date', value: F[key], max: daysBack(0) });
      e.addEventListener('change', () => { F[key] = e.value; again(); });
      return h('label', {}, label, e);
    };
    const dates = h('div', { class: 'cl-dates' }, date('from', 'From'), date('to', 'To'));

    const link = (href, cls, text) => h('a', { class: cls, href, target: '_blank', rel: 'noopener', text });
    const versionLink = (v) => link(`${REPO}/releases/tag/v${v}`, 'sa-tag ok', `mod ${v}`);
    // one commit, in its panel
    function commit(c) {
      const into = h('div', { class: 'cl-notes' }), row = h('div', { class: 'cl-tags' });
      tagRow(c, row);
      return h('div', { class: 'cl-commit', id: c.sha.slice(0, 7) },
        h('h2', { text: c.title }),
        ...c.more.map((t) => h('p', { class: 'cl-text', text: t })),
        row,
        c.notes ? h('details', { ontoggle: (e) => { if (e.target.open) openNotes(c.sha, into); } }, h('summary', { text: 'Changelog notes' }), into) : null);
    }
    // its tags, each of which filters by it, with what else there is to say about it after them
    function tagRow(c, row, focus) {
      const edit = T.edit ? h('button', { type: 'button', class: 'cl-edit', text: 'Edit tags', 'aria-label': `Edit tags: ${c.title}`, onclick: () => tagEditor(c, row) }) : null;
      row.replaceChildren(...[
        ...c.tag.map((t) => h('button', {
          type: 'button', class: 'cl-tag', style: tagStyle(t), title: F.tag === t ? 'Every tag' : `Only ${TAG_NAMES.get(t)}`, text: TAG_NAMES.get(t),
          'aria-pressed': String(F.tag === t), onclick: () => { F.tag = F.tag === t ? 'all' : t; again(); },
        })),
        c.version ? versionLink(c.version) : null,
        link(`${REPO}/commit/${c.sha}`, 'cl-sha', c.sha.slice(0, 7)),
        h('span', { class: 'cl-sub', text: clock(c) }), edit].filter(Boolean));
      if (focus) edit?.focus();
    }
    // in the row's place while they're being picked: every tag there is, the ones it has pressed
    function tagEditor(c, row) {
      const picked = new Set(c.tags), err = h('p', { class: 'sa-err', role: 'alert' });
      const chips = TAGS.map(([id, name]) => h('button', {
        type: 'button', class: 'cl-tag', style: tagStyle(id), text: name, 'aria-pressed': String(picked.has(id)),
        onclick: (e) => { if (!picked.delete(id)) picked.add(id); e.currentTarget.setAttribute('aria-pressed', String(picked.has(id))); },
      }));
      const send = async (tags) => {
        for (const b of buttons) b.disabled = true;
        err.textContent = '';
        try {
          const saved = await api('/api/internal/changelog', { sha: c.sha, tags });
          if (saved.tags) T.picked[c.sha] = saved.tags; else delete T.picked[c.sha];
          tagged(c);
          tagRow(c, row, true);
          for (const m of menus) m.fill(); // (it stays in view even when the filter no longer matches, until the next change of one)
        } catch (e) { err.textContent = e.message; for (const b of buttons) b.disabled = false; }
      };
      const buttons = [
        h('button', { type: 'button', class: 'btn btn-primary', text: 'Save', onclick: () => send([...picked]) }),
        h('button', { type: 'button', class: 'btn btn-quiet', text: 'Cancel', onclick: () => tagRow(c, row, true) }),
        c.sha in T.picked ? h('button', { type: 'button', class: 'btn btn-quiet', text: 'Back to its first tags', onclick: () => send(null) }) : null,
      ].filter(Boolean);
      const box = h('div', { class: 'cl-editor', role: 'group', 'aria-label': `Tags of ${c.title}` }, h('div', { class: 'cl-tags' }, ...chips), h('div', { class: 'cl-save' }, ...buttons), err);
      box.addEventListener('keydown', (e) => { if (e.key === 'Escape') tagRow(c, row, true); });
      row.replaceChildren(box);
      chips[0].focus();
    }
    const clock = (c) => new Date(c.ts * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    // a panel: commits in a row by one person on one day, newest first
    function entry(run) {
      const c = run[0], versions = [...new Set(run.map((x) => x.version).filter(Boolean))]; // the mod versions made in it
      return h('article', { class: 'card cl-entry', style: `--who:${Object.hasOwn(COLORS, c.who) ? COLORS[c.who] : 'var(--muted)'}` },
        h('header', { class: 'cl-when' }, h('span', { class: 'cl-date', text: longDay(c.date) }), h('span', { class: 'cl-sub', text: weekday(c.date) }),
          h('span', { class: 'cl-who' }, h('i', { 'aria-hidden': 'true' }), c.who),
          versions.length ? h('span', { class: 'cl-versions' }, ...versions.map(versionLink)) : null),
        run.length > 1 ? h('span', { class: 'cl-many', text: `${run.length}x commits` }) : null,
        h('div', { class: 'cl-body' }, ...run.map(commit)));
    }
    function runs(commits) {
      const out = [];
      for (const c of commits) {
        const last = out.at(-1)?.[0];
        if (last && last.who === c.who && last.date === c.date) out.at(-1).push(c); else out.push([c]);
      }
      return out;
    }
    function draw() {
      const shown = C.filter((c) => passes(c)), days = new Set(shown.map((c) => c.date)).size;
      count.textContent = `${shown.length.toLocaleString('en-US')} commit${shown.length === 1 ? '' : 's'} on ${days} day${days === 1 ? '' : 's'}`;
      list.replaceChildren(...(shown.length ? runs(shown).map(entry) : [h('section', { class: 'card' }, h('p', { class: 'sa-note', style: 'margin:0', text: 'No commits match. Try a longer time or fewer filters.' }))]));
      dates.hidden = F.when !== 'pick';
      clear.hidden = Object.keys(BLANK).every((k) => F[k] === BLANK[k]);
      for (const m of menus) m.fill();
    }
    function again() { save(); draw(); }

    main.replaceChildren(
      head('Changelog', h('span', { text: `Every commit on GitHub · last one ${longDay(C[0].date)}` }), error ? h('span', { class: 'sa-err', text: error }) : null),
      h('section', { class: 'card cl-filters', 'aria-label': 'Filters' },
        h('div', { class: 'cl-tools' }, h('label', { class: 'cl-search' }, 'Search', search), ...menus.map((m) => m.field), dates),
        h('div', { class: 'cl-result' }, count, clear)),
      list);
    draw();
  }
  async function loadChangelog() {
    try {
      // (without the tags' own answer there are still the ones in the messages)
      const [{ commits, error: old }, tags] = await Promise.all([readCommits(), api('/api/internal/changelog').catch((e) => ({ error: e.message }))]);
      if (!tags.error) T = tags;
      const error = [old && `${old} These are the commits from last time.`, tags.error && `The tags couldn’t be read, so these are guesses: ${tags.error}`].filter(Boolean).join(' ');
      C = commits.map(commitOf);
      readAddress();
      renderChangelog(error);
      const jump = () => document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
      jump();
      addEventListener('popstate', () => { readAddress(); renderChangelog(error); jump(); });
    } catch (e) { main.replaceChildren(card('Changelog', null, h('p', { class: 'sa-err', text: e.message }))); }
  }

  // ---------- roles ----------
  const GRANTS = [['analytics', 'Site analytics'], ['performance', 'Performance'], ['github', 'GitHub stats'], ['servers', 'Servers and limits'], ['changelog', 'Changelog']];
  const EDIT = 'Edit Servers and limits';
  // a cell for each page, in order, with the one for changing servers right after the page it's about
  const cells = (page, edit) => GRANTS.flatMap((g) => (g[0] === 'servers' ? [page(g), edit()] : [page(g)]));
  // A temporary link: made when the button is clicked, and copied. Made once, so it keeps the time picked while the rest of the page is drawn again.
  const TIMES = [[5, '5 min'], [15, '15 min'], [60, '1 hr'], [180, '3 hr'], [360, '6 hr'], [720, '12 hr'], [1440, '24 hr'], [2880, '48 hr']];
  let linkCard = null;
  function linkMaker() {
    const time = h('select', { class: 'adm-input', 'aria-label': 'How long the link works' }, ...TIMES.map(([m, name]) => h('option', { value: m, text: name })));
    time.value = '60';
    const said = h('p', { class: 'sa-note', role: 'status', hidden: true });
    const err = h('p', { class: 'sa-err', role: 'alert', hidden: true });
    const field = h('input', { class: 'adm-input', readonly: true, hidden: true, 'aria-label': 'The link', style: 'width:100%;margin-top:10px', onfocus: () => field.select() });
    // the ones that work now, each with Revoke; one that runs out goes from the list by itself
    const list = h('div', {});
    let links = [];
    const left = (until) => {
      const m = Math.ceil((until - Date.now() / 1000) / 60);
      return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
    };
    const when = (ts) => new Date(ts * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const drawLinks = () => {
      links = links.filter((l) => l.until > Date.now() / 1000);
      const at = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
      list.replaceChildren(h('h3', { class: 'in-links-title', text: 'Active links' }), links.length ? h('div', { class: 'sa-scroll' }, h('table', { class: 'sa-table in-links' },
        h('thead', {}, h('tr', {}, ...['Made', 'By', 'Works until', 'Time left'].map((t) => h('th', { text: t })), h('th', { 'aria-label': 'Revoke' }))),
        h('tbody', {}, ...links.map((l) => h('tr', {}, h('td', { text: when(l.made_at) }), h('td', { text: l.by }), h('td', { text: when(l.until) }), h('td', { text: left(l.until) }),
          h('td', {}, h('button', { type: 'button', class: 'btn btn-quiet', text: 'Revoke', 'data-id': l.id, 'aria-label': `Revoke the link made ${when(l.made_at)}`, onclick: (ev) => revoke(l.id, ev.currentTarget) }))))))) : h('p', { class: 'sa-note', text: 'None right now.' }));
      if (at) [...list.querySelectorAll('button')].find((x) => x.dataset.id === at)?.focus();
    };
    const revoke = async (id, button) => {
      button.disabled = true;
      said.hidden = err.hidden = field.hidden = true;
      try {
        links = (await api('/api/internal/links', { revoke: id })).links;
        drawLinks();
        said.textContent = 'Revoked. Pages open from it close within seconds.';
        said.hidden = false;
      } catch (e) { button.disabled = false; err.textContent = e.message; err.hidden = false; }
    };
    api('/api/internal/links').then((r) => { links = r.links; drawLinks(); }, (e) => { err.textContent = e.message; err.hidden = false; });
    setInterval(() => { if (links.length) drawLinks(); }, 30_000);
    const b = h('button', { type: 'button', class: 'btn btn-primary', text: 'Copy link' });
    b.addEventListener('click', async () => {
      b.disabled = true;
      said.hidden = err.hidden = field.hidden = true;
      const made = api('/api/internal/links', { minutes: Number(time.value) });
      // the clipboard is asked straight away, with the link to come: Safari only allows it while the click still counts
      let copied;
      try {
        copied = navigator.clipboard.write([new ClipboardItem({ 'text/plain': made.then((r) => new Blob([r.url], { type: 'text/plain' })) })]).then(() => true, () => false);
      } catch { copied = Promise.resolve(false); }
      try {
        const r = await made;
        links = r.links;
        drawLinks();
        const ok = await copied || await Promise.resolve().then(() => navigator.clipboard.writeText(r.url)).then(() => true, () => false);
        const until = when(r.until);
        said.textContent = ok ? `Copied. It works until ${until}.` : `Your browser didn’t let it be copied, so copy it from here. It works until ${until}.`;
        said.hidden = false;
        if (!ok) { field.value = r.url; field.hidden = false; }
      } catch (e) { err.textContent = e.message; err.hidden = false; }
      b.disabled = false;
    });
    return card('Get a temporary link', 'shows every page but Roles, with no account needed', h('div', { class: 'in-tools in-add' }, b, time), said, field, err, list);
  }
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
      ...cells(([id, name]) => h('td', {}, tick(p.pages.includes(id), `${p.email}: ${name}`, (on) => send({ email: p.email, pages: on ? [...p.pages, id] : p.pages.filter((x) => x !== id), edit: p.edit }))),
        () => h('td', {}, tick(p.edit, `${p.email}: ${EDIT}`, (on) => send({ email: p.email, pages: p.pages, edit: on }), !p.pages.includes('servers')))),
      h('td', {}, h('button', { type: 'button', class: 'btn btn-quiet', text: 'Remove', 'aria-label': `Remove ${p.email}`, onclick: () => send({ email: p.email, remove: true }) }))));
    const supers = R.supers.map((e) => h('tr', {}, h('td', { class: 'in-name' }, h('b', { text: e }), h('span', { class: 'meta', text: 'super admin (SUPER_ADMIN_EMAIL)' })), h('td', { colspan: GRANTS.length + 2, class: 'sa-note', text: 'Everything, and this page' })));
    const email = h('input', { class: 'adm-input', type: 'email', required: true, placeholder: 'their account’s email', autocomplete: 'off', style: 'width:240px' });
    const picks = GRANTS.map(([id, name]) => ({ id, box: tick(false, name), name }));
    const edit = tick(false, EDIT, null, true);
    const servers = picks.find((p) => p.id === 'servers').box;
    servers.addEventListener('change', () => { edit.disabled = !servers.checked; if (!servers.checked) edit.checked = false; });
    const bad = h('p', { class: 'sa-err', role: 'alert', hidden: true });
    const form = h('form', { class: 'in-edit' }, h('div', { class: 'in-edit-row' }, h('label', {}, 'Email', email),
      ...cells(([id, name]) => h('label', { class: 'adm-check' }, picks.find((p) => p.id === id).box, name), () => h('label', { class: 'adm-check' }, edit, EDIT)), h('button', { type: 'submit', class: 'btn btn-primary', text: 'Add' })), bad);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      bad.hidden = true;
      send({ email: email.value, pages: picks.filter((p) => p.box.checked).map((p) => p.id), edit: edit.checked }, bad);
    });
    main.replaceChildren(head('Roles', h('span', { text: 'Who may see the internal pages, and change servers. Only super admins see this one.' })),
      card('Accounts', 'saved as you click', h('div', { class: 'sa-scroll' }, h('table', { class: 'sa-table in-roles' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Account' }), ...cells(([, n]) => h('th', { text: n }), () => h('th', { text: EDIT })), h('th', { 'aria-label': 'Remove' }))),
        h('tbody', {}, ...supers, ...people))), err),
      card('Add an account', 'they sign in to mcstats.live with this email', form), (linkCard ??= linkMaker()));
  }
  async function loadRoles() {
    try { R = await api('/api/internal/roles'); renderRoles(); } catch (e) { main.replaceChildren(card('Roles', null, h('p', { class: 'sa-err', text: e.message }))); }
  }

  ({ roles: loadRoles, changelog: loadChangelog })[document.body.dataset.tab]?.() ?? ({ all: loadList, partners: loadPartners, messages: loadMessages }[document.body.dataset.part] ?? loadServers)();
})();
