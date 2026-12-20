// Admin → Import data and Export data (#/admin/import, #/admin/export): bringing in history Plan (Player Analytics)
// recorded, and downloading everything mcstats holds. app.js imports this the first time either page is opened (as it
// does public/js/dashboard/liveview.js) and calls showImport(root) or showExport(root). It uses app.js's helpers (el, LA, L, api,
// fmt, toast, …), which every script on the page shares.
//
// Import: the admin picks Plan's database file and it's read here, in the browser, with sql.js (SQLite compiled to
// WebAssembly). The file never leaves the computer: the rows mcstats can use are taken out of it and sent in chunks to
// /api/admin/import/plan/stage, then the server previews and imports them (src/admin/imports/plan.js). Plan's tables changed
// over its versions, so the file's own schema is read and the rows are taken out by whichever columns it has.
//
// Export: each thing chosen is read a page at a time from /api/admin/export/<item> (src/admin/export.js) and written into
// the file as it comes, with fflate's streaming ZIP for CSV and Excel, so a server with years of chat never has to be
// held in memory at once. Where the browser can save straight to disk (showSaveFilePicker) it does.

const SQLJS = 'https://cdn.jsdelivr.net/npm/sql.js@1.17.0/dist/';
const FFLATE = 'https://cdn.jsdelivr.net/npm/fflate@0.8.4/esm/browser.js';
const CHUNK = 5000; // rows per request: the most /api/admin/import/plan/stage takes (MAX_CHUNK in src/admin/imports/plan.js)
const IN_FLIGHT = 3; // requests sent at once, so a big file's millions of rows aren't waiting on one round trip at a time
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
  el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null), ...kids);
const note = (text, cls = '') => el('p', { class: `adm-note ${cls}`.trim(), text });
const btn = (text, onclick, { primary = false, danger = false, disabled = false, ...attrs } = {}) => {
  const b = el('button', { class: `btn${primary ? ' btn-primary' : ''}${danger ? ' adm-danger' : ''}`, type: 'button', text, ...attrs });
  b.disabled = !!disabled; // a property: el() would set the attribute, and disabled="false" still disables
  b.addEventListener('click', onclick);
  return b;
};
const code = (text) => el('code', { class: 'imp-code', text });
const day = (ts) => fmt(ts, { month: 'short', day: 'numeric', year: 'numeric' });
const hours = (secs) => num(Math.round(secs / 3600));

// A progress bar and the words beside it. set(done, total, text)
function progress() {
  const bar = el('div', { class: 'imp-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, el('span'));
  const text = el('span', { class: 'imp-bar-text', 'aria-live': 'polite' });
  const node = el('div', { class: 'imp-progress' }, bar, text);
  return {
    node,
    set(done, total, words) {
      const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
      bar.firstChild.style.width = `${pct}%`;
      bar.setAttribute('aria-valuenow', String(pct));
      text.textContent = words;
    },
  };
}

// Where the server's API is. On the dashboard it's '' (public/js/dashboard/tenant.js puts the server's path in front of /api/...);
// the /new wizard (public/js/site/site.js, its Import step) passes '/<slug>', since that page belongs to no server.
let BASE = '';

async function postJson(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body ?? {}),
  });
  const r = await res.json().catch(() => null);
  if (!res.ok) {
    const e = new Error(r?.message || r?.error || LA('The server answered {status}.', { status: res.status }));
    e.code = r?.error;
    throw e;
  }
  return r;
}

// A dialog asking before something that can't be undone. -> true if they went ahead.
function ask(title, lines, go) {
  return new Promise((resolve) => {
    const dialog = el('dialog', { class: 'lv-dialog sea-dialog' });
    const cancel = el('button', { class: 'btn', type: 'button', text: LA('Cancel') });
    const submit = el('button', { class: 'btn btn-primary adm-danger', type: 'submit', text: go });
    const form = el('form', {}, el('h2', { text: title }), ...lines.map((text) => el('p', { text })), el('div', { class: 'range-actions' }, cancel, submit));
    dialog.append(form);
    let ok = false;
    cancel.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', (e) => { e.preventDefault(); ok = true; dialog.close(); });
    dialog.addEventListener('close', () => { dialog.remove(); resolve(ok); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/* ---------- Import data ---------- */

const imp = { state: null, file: null, plan: null, mapping: null, preview: null, busy: false, error: null, step: null, root: null, embedded: false };

// opts (the /new wizard's Import step): base, the server's path for its API; embedded, the Plan card's insides only,
// without the page's intro or the card around them, since the wizard's own panel is the card.
export async function showImport(root, opts = null) {
  if (opts) {
    BASE = opts.base ?? BASE;
    imp.embedded = !!opts.embedded;
  }
  imp.root = root;
  if (!imp.state || !imp.busy) {
    try {
      const r = await fetch(`${BASE}/api/admin/import`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error(LA('The server answered {status}.', { status: r.status }));
      imp.state = await r.json();
    } catch (e) {
      root.replaceChildren(el('div', { class: 'card empty', text: LA('The import page couldn’t load: {why}', { why: e.message }) }));
      return;
    }
  }
  renderImport(root);
}

function renderImport(root) {
  const s = imp.state;
  const cards = [];
  const intro = note(LA('Bring in history recorded before mcstats, from another plugin. Each source is its own card. Wherever mcstats was already keeping track, its own records are kept and the import’s are left out, so nothing is counted twice.'), 'adm-intro');

  // what's there now, and taking it out again
  const done = s.plan ? el('div', { class: 'imp-done', role: 'status' },
    el('b', { text: LA('Imported from Plan on {date}.', { date: day(Math.floor(s.plan.at / 1000)) }) }), ' ',
    s.plan.from ? LA('It covers {from} to {to}.', { from: day(Math.floor(s.plan.from / 1000)), to: day(Math.floor(s.plan.to / 1000)) }) : '',
    el('ul', { class: 'imp-nums' }, ...addedList(s.plan.added)),
    s.plan.file ? el('div', { class: 'imp-file' }, LA('From the file {file}', { file: '' }), el('span', { class: 'imp-name', text: s.plan.file })) : null,
    el('div', { class: 'imp-actions' }, btn(LA('Remove imported Plan data'), removePlan, { danger: true }))) : null;

  const about = note(LA('Plan records players, their sessions, PvP kills, deaths and who was online. Bring that in, and your charts and leaderboards reach back to before mcstats came. Plan doesn’t record chat, advancements or gear, so those stay as mcstats has them.'));
  if (imp.embedded) {
    root.replaceChildren(el('div', { class: 'imp-embedded' }, about, done, planSteps(), planUpload(root)));
    return;
  }
  cards.push(card(LA('Plan (Player Analytics)'), s.plan ? LA('Imported') : LA('Not imported'), about, done, planSteps(), planUpload(root)));
  root.replaceChildren(intro, ...cards);
}

const addedList = (a) => {
  if (!a) return [];
  const li = (text) => el('li', { text });
  return [
    li(LAn(a.players, '{n} player', '{n} players')),
    li(LA('{sessions} sessions, {hours} hours played', { sessions: num(a.sessions), hours: hours(a.playtime_secs) })),
    li(LA('{kills} PvP kills, {deaths} deaths in all', { kills: num(a.kills), deaths: num(a.deaths) })),
    li(LAn(a.mob_kills, '{n} mob kill', '{n} mob kills')),
    li(LAn(a.samples, '{n} minute of who was online', '{n} minutes of who was online')),
  ];
};

async function removePlan() {
  const ok = await ask(LA('Remove imported Plan data?'), [
    LA('Everything the Plan import added is taken out: its players, sessions, kills, deaths and who was online. mcstats’s own records stay as they are.'),
    LA('You can import the file again afterwards.'),
  ], LA('Remove it'));
  if (!ok) return;
  try {
    await postJson('/api/admin/import/plan/remove');
    toast(LA('Imported Plan data removed.'));
    imp.state = null;
    window.dispatchEvent(new Event('mcs-data-changed'));
    showImport(imp.root);
  } catch (e) {
    toast(LA('Not removed: {why}', { why: e.message }), { error: true, ms: 6000 });
  }
}

// How to get Plan's database out, for someone who isn't technical (checked against Plan's wiki: Commands,
// Database, Managing the database).
function planSteps() {
  const step = (title, ...kids) => el('li', {}, el('b', { text: title }), ' ', ...kids);
  const more = (summary, ...kids) => el('details', { class: 'imp-more' }, el('summary', { text: summary }), ...kids);
  return el('ol', { class: 'net-steps imp-steps' },
    step(LA('Find out which database Plan uses.'), ...LAparts('Open {file} on your server and look under {section}: {type} is the default, or it says MySQL.', { file: code('plugins/Plan/config.yml'), section: code('Database'), type: code('Type: SQLite') }),
      more(LA('On a network'), el('p', { text: LA('Plan on a proxy (Velocity or BungeeCord) always uses MySQL, and its file holds every server behind it. Make the copy there: it’s the one with the most history.') }))),
    step(LA('Make a safe copy with Plan’s backup command.'), ...LAparts('In the server console type {command} (or {slash} in game, as an operator). Plan writes a copy into the {folder} folder, with a name that starts {name} or {mysql} and ends {ext}.', {
      command: code('plan db backup'), slash: code('/plan db backup'), folder: code('plugins/Plan'), name: code('sqlite-backup-'), mysql: code('mysql-backup-'), ext: code('.db'),
    }),
    more(LA('More about the copy'),
      el('p', { text: LA('If you’ve removed Plan, put it back on long enough to run the backup.') }),
      el('p', { text: LA('Don’t download database.db itself while the server is running: a copy taken while Plan is writing to it can be broken. If the backup command isn’t there, stop the server first, then download database.db.') }),
      el('p', {}, ...LAparts('On a proxy the command starts with {velocity} on Plan 5.1 and newer ({old} on older versions).', { velocity: code('planproxy'), old: code('planbungee, planvelocity') }), ' ', code('planproxy db backup')),
      el('p', { text: LA('The copy is made in the background and can take a few minutes on a big server. Wait until Plan says it’s done before downloading it.') }))),
    step(LA('Download the file.'), ...LAparts('Use your host’s file manager, or an FTP program such as FileZilla, to download it from the {folder} folder to your computer.', { folder: code('plugins/Plan') })),
    step(LA('Drop it below.'), LA('It’s read here, in your browser. Only the stats taken out of it are sent to mcstats; the file itself never leaves your computer.')));
}

function planUpload(root) {
  const wrap = el('div', { class: 'imp-upload' });
  if (imp.busy && imp.step) { wrap.append(imp.step.node); return wrap; }
  const input = el('input', { type: 'file', accept: '.db,.sqlite,.sqlite3,application/vnd.sqlite3,application/x-sqlite3', class: 'imp-input', id: 'imp-file' });
  const drop = el('label', { class: 'imp-drop', for: 'imp-file' },
    el('span', { class: 'imp-drop-big', text: LA('Drop your Plan file here') }),
    el('span', { class: 'imp-drop-small' }, LA('or'), ' ', el('span', { class: 'imp-pick', text: LA('choose it on your computer') })));
  input.addEventListener('change', () => input.files[0] && readPlan(input.files[0], root));
  for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('imp-over'); });
  for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, () => drop.classList.remove('imp-over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) readPlan(f, root); });
  if (imp.error) wrap.append(el('div', { class: 'imp-error', role: 'alert' }, el('b', { text: imp.error.title }), ' ', imp.error.text));
  if (!imp.plan) wrap.append(input, drop);
  else wrap.append(planChoices(root));
  return wrap;
}

// sql.js, loaded the first time a file is picked
let sqlLoad = null;
function sqlJs() {
  sqlLoad ??= new Promise((resolve, reject) => {
    const s = el('script', { src: `${SQLJS}sql-wasm.js` });
    s.onload = () => window.initSqlJs({ locateFile: (f) => `${SQLJS}${f}` }).then(resolve, reject);
    s.onerror = () => reject(new Error('load'));
    document.head.append(s);
  }).catch((e) => { sqlLoad = null; throw e; });
  return sqlLoad;
}

const fail = (title, text) => { imp.error = { title, text }; imp.plan = null; };

async function readPlan(file, root) {
  imp.error = null;
  imp.preview = null;
  imp.file = file;
  imp.busy = true;
  imp.step = progress();
  imp.step.set(0, 1, LA('Reading {file}…', { file: file.name }));
  renderImport(root);
  try {
    if (file.size > 1.5 * 1024 ** 3) {
      fail(LA('This file is too big to read in a browser.'), LA('It’s over 1.5 GB. Ask us for help with it: there’s a link at the bottom of the page.'));
      return;
    }
    let SQL;
    try { SQL = await sqlJs(); } catch {
      fail(LA('The file reader didn’t load.'), LA('Check your connection, then choose the file again.'));
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(bytes.slice(0, 15)) !== 'SQLite format 3') {
      fail(LA('This isn’t a Plan database file.'), LA('Plan’s files end in .db. Make one with {command} (step 2) and choose that.', { command: 'plan db backup' }));
      return;
    }
    let db;
    try { db = new SQL.Database(bytes); } catch {
      fail(LA('This file couldn’t be opened.'), LA('It may have been copied while Plan was writing to it. Make a fresh copy with {command} and try again.', { command: 'plan db backup' }));
      return;
    }
    imp.plan = readSchema(db, file.name);
    if (imp.plan.error) { fail(imp.plan.error.title, imp.plan.error.text); db.close(); return; }
    imp.mapping = guessMapping(imp.plan.servers);
  } catch (e) {
    console.error(e);
    fail(LA('This file couldn’t be read.'), LA('If your browser ran out of memory, close other tabs and try again. ({why})', { why: e.message }));
  } finally {
    imp.busy = false;
    imp.step = null;
    renderImport(root);
  }
}

// The file's own tables and columns: which of Plan's layouts this is, and its servers. Sessions and kills were keyed
// by UUIDs in older Plan versions and by row ids in newer ones; some columns came later (death_cause, join addresses).
function readSchema(db, name) {
  const tables = new Set(db.exec("SELECT name FROM sqlite_master WHERE type = 'table'")[0]?.values.map((r) => r[0]) || []);
  if (!['plan_users', 'plan_sessions', 'plan_servers'].every((t) => tables.has(t))) {
    return { error: { title: LA('This isn’t a Plan database file.'), text: LA('It has none of Plan’s tables. Make a copy with {command} (step 2) and choose that file.', { command: 'plan db backup' }) } };
  }
  const cols = (t) => (tables.has(t) ? new Set(db.exec(`PRAGMA table_info(${t})`)[0]?.values.map((r) => r[1]) || []) : new Set());
  const c = { users: cols('plan_users'), sessions: cols('plan_sessions'), servers: cols('plan_servers'), kills: cols('plan_kills'), tps: cols('plan_tps'),
    nicks: cols('plan_nicknames'), info: cols('plan_user_info'), join: cols('plan_join_address') };
  const one = (q) => { try { return db.exec(q)[0]?.values[0]?.[0] ?? null; } catch { return null; } };
  const version = c.servers.has('plan_version') ? one('SELECT plan_version FROM plan_servers ORDER BY id DESC LIMIT 1') : null;
  const sessKey = c.sessions.has('user_id') && c.sessions.has('server_id') ? 'id' : c.sessions.has('uuid') && c.sessions.has('server_uuid') ? 'uuid' : null;
  const need = (set, list) => list.every((k) => set.has(k));
  if (!sessKey || !need(c.users, ['uuid', 'name', 'registered']) || !need(c.sessions, ['session_start', 'session_end']) || !need(c.servers, ['uuid', 'name'])) {
    return { error: { title: LA('mcstats can’t read this version of Plan’s database yet.'), text: LA('It’s from Plan {version}. Tell us at the link at the bottom of the page and we’ll add it.', { version: version || LA('(unknown version)') }) } };
  }
  const killKey = need(c.kills, ['killer_uuid', 'victim_uuid', 'date']) ? 'uuid' : need(c.kills, ['killer_id', 'victim_id', 'date']) ? 'id' : null;
  const serverIdCol = c.servers.has('id') ? 'id' : null;
  const proxy = c.servers.has('is_proxy') ? 'is_proxy' : null;
  const servers = db.exec(`SELECT ${serverIdCol || 'NULL'}, uuid, name, ${proxy || "CASE WHEN lower(name) IN ('bungeecord', 'velocity', 'proxy') THEN 1 ELSE 0 END"} FROM plan_servers`)[0]?.values || [];
  const plan = {
    db, file: name, version, sessKey, killKey, c,
    servers: servers.map(([id, uuid, sname, isProxy]) => ({ id, uuid, name: sname || uuid, proxy: !!isProxy, sessions: 0 })),
  };
  // how many sessions each server has, to tell the admin and to pick a single server's default
  for (const s of plan.servers) {
    s.sessions = Number(one(sessKey === 'id' ? `SELECT COUNT(*) FROM plan_sessions WHERE server_id = ${Number(s.id)}` : `SELECT COUNT(*) FROM plan_sessions WHERE server_uuid = '${String(s.uuid).replace(/'/g, "''")}'`)) || 0;
  }
  plan.users = Number(one('SELECT COUNT(*) FROM plan_users')) || 0;
  return plan;
}

// Plan's servers to this server's backends, by name (case, spaces, - and _ ignored); on a single server, the busiest one.
function guessMapping(servers) {
  const s = imp.state;
  const squash = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const map = new Map();
  if (s.network) {
    for (const p of servers) {
      if (p.proxy) { map.set(p.uuid, '*'); continue; }
      const b = s.backends.find((x) => squash(x.id) === squash(p.name) || squash(x.name) === squash(p.name))
        || s.backends.find((x) => squash(p.name).includes(squash(x.id)) || squash(x.id).includes(squash(p.name)));
      map.set(p.uuid, b ? b.id : null);
    }
  } else {
    const best = [...servers].sort((a, b) => b.sessions - a.sessions)[0];
    for (const p of servers) map.set(p.uuid, p === best ? '' : null);
  }
  return map;
}

function planChoices(root) {
  const p = imp.plan, s = imp.state;
  const head = el('div', { class: 'imp-file' }, el('b', { text: LA('Read') }), ' ', el('span', { class: 'imp-name', text: p.file }),
    p.version ? ` · ${LA('Plan {version}', { version: p.version })}` : '', ` · ${LAn(p.users, '{n} player', '{n} players')}`);
  const rows = [];
  if (s.network) {
    for (const sv of p.servers) {
      const pick = el('select', { class: 'adm-input', 'aria-label': LA('Where {name}’s data goes', { name: sv.name }) },
        ...(sv.proxy ? [el('option', { value: '*', text: LA('The whole network (who was online)') })] : s.backends.map((b) => el('option', { value: b.id, text: b.name }))),
        el('option', { value: '', text: LA('Don’t import') }));
      pick.value = imp.mapping.get(sv.uuid) ?? '';
      pick.addEventListener('change', () => { imp.mapping.set(sv.uuid, pick.value === '' ? null : pick.value); imp.preview = null; renderImport(root); });
      rows.push(el('tr', {}, el('td', {}, el('span', { class: 'imp-name', text: sv.name }), sv.proxy ? el('span', { class: 'muted', text: ` · ${LA('proxy')}` }) : null),
        el('td', { class: 'num', text: num(sv.sessions) }), el('td', {}, pick)));
    }
  } else {
    for (const sv of p.servers) {
      const radio = el('input', { type: 'radio', name: 'imp-server', value: sv.uuid });
      radio.checked = imp.mapping.get(sv.uuid) === '';
      radio.addEventListener('change', () => { for (const x of p.servers) imp.mapping.set(x.uuid, x.uuid === sv.uuid ? '' : null); imp.preview = null; renderImport(root); });
      rows.push(el('tr', {}, el('td', {}, el('label', { class: 'imp-radio' }, radio, el('span', { class: 'imp-name', text: sv.name }), sv.proxy ? el('span', { class: 'muted', text: ` · ${LA('proxy')}` }) : null)),
        el('td', { class: 'num', text: num(sv.sessions) })));
    }
  }
  const table = el('div', { class: 'an-scroll' }, el('table', { class: 'an-table imp-servers' },
    el('thead', {}, el('tr', {}, el('th', { text: LA('Plan’s server') }), el('th', { class: 'num', text: LA('Sessions') }), s.network ? el('th', { text: LA('Goes to') }) : null)),
    el('tbody', {}, ...rows)));
  const chosen = [...imp.mapping.values()].some((v) => v != null);
  const again = btn(LA('Choose another file'), () => { imp.plan?.db?.close(); imp.plan = null; imp.preview = null; renderImport(root); });
  const out = [head, note(s.network
    ? LA('Plan recorded these servers. Choose which of this network’s servers each one’s data goes to: the names were matched where they’re the same.')
    : LA('Plan recorded these servers. Pick the one this page is for.')), table];
  if (imp.preview) out.push(previewBox(root), el('div', { class: 'imp-actions' }, btn(LA('Import'), () => commitPlan(root), { primary: true }), btn(LA('Cancel'), () => cancelPlan(root))));
  else out.push(note(LA('Nothing is added to your dashboard until you press Import, after the preview.'), 'muted'),
    el('div', { class: 'imp-actions' }, btn(LA('Check what would be imported'), () => stagePlan(root), { primary: true, disabled: !chosen }), again));
  return el('div', { class: 'imp-choices' }, ...out);
}

function previewBox() {
  const v = imp.preview.preview;
  const k = v.skipped;
  const range = v.from ? LA('{from} to {to}', { from: day(Math.floor(v.from / 1000)), to: day(Math.floor(v.to / 1000)) }) : LA('Nothing left to import');
  const li = (text) => el('li', { text });
  const skipped = [
    k.sessions_dropped && LAn(k.sessions_dropped, '{n} session left out', '{n} sessions left out'),
    k.sessions_shortened && LAn(k.sessions_shortened, '{n} session shortened', '{n} sessions shortened'),
    k.secs_cut >= 60 && LA('{hours} hours of playtime', { hours: num(Math.round(k.secs_cut / 360) / 10) }),
    k.kills_dropped && LAn(k.kills_dropped, '{n} PvP kill', '{n} PvP kills'),
    k.samples_dropped && LAn(k.samples_dropped, '{n} minute of who was online', '{n} minutes of who was online'),
  ].filter(Boolean);
  const bad = Object.values(v.bad_rows || {}).reduce((a, b) => a + b, 0);
  return el('div', { class: 'imp-preview', role: 'status' },
    el('h3', { text: LA('What would be imported') }),
    el('p', {}, el('b', { text: range })),
    el('ul', { class: 'imp-nums' },
      li(LA('{players}, {known} of them already known to mcstats', { players: LAn(v.players, '{n} player', '{n} players'), known: num(v.players_known) })),
      li(LA('{sessions} sessions, {hours} hours played', { sessions: num(v.sessions), hours: hours(v.playtime_secs) })),
      li(LA('{kills} PvP kills, {deaths} deaths in all', { kills: num(v.kills), deaths: num(v.deaths) })),
      li(LAn(v.mob_kills, '{n} mob kill', '{n} mob kills')),
      li(LAn(v.samples, '{n} minute of who was online', '{n} minutes of who was online'))),
    skipped.length ? el('div', {}, el('p', { class: 'adm-note', text: LA('Left out because mcstats was already keeping track then:') }), el('ul', { class: 'imp-nums muted' }, ...skipped.map(li))) : null,
    bad ? note(LAn(bad, '{n} row in the file couldn’t be read and was skipped.', '{n} rows in the file couldn’t be read and were skipped.'), 'muted') : null,
    imp.preview.replaces ? note(LA('This replaces the Plan data imported on {date}.', { date: day(Math.floor(imp.preview.replaces.at / 1000)) })) : null,
    note(LA('Deaths and mob kills Plan only counted per session come in without their exact time, cause or mob: they show as Unknown.'), 'muted'));
}

// Plan's rows for the chosen servers, a kind at a time: [kind, count query, rows query, row -> array]. A server is
// named by its row id in newer Plan versions and by its UUID in older ones, so each table is read by whichever it has.
function planQueries() {
  const p = imp.plan, c = p.c;
  const pick = p.servers.filter((sv) => imp.mapping.get(sv.uuid) != null);
  const to = new Map(pick.map((sv) => [sv.uuid, imp.mapping.get(sv.uuid)]));
  const byId = new Map(p.servers.map((sv) => [String(sv.id), sv.uuid]));
  const ids = pick.map((sv) => Number(sv.id)).filter(Number.isFinite).join(',') || 'NULL';
  const uuids = pick.map((sv) => `'${String(sv.uuid).replace(/'/g, "''")}'`).join(',') || 'NULL';
  // "<table's server column> IN (…)" and the server's UUID back from a row's value
  // A table keyed by server id (sessions, tps, user info today) or by server UUID (kills today, everything in old
  // layouts). Kills can have both, from an old patch; the UUID is the one Plan still writes, so it's preferred.
  const byUuid = (prefix) => [`${prefix}server_uuid IN (${uuids})`, (v) => v];
  const byNum = (prefix) => [`${prefix}server_id IN (${ids})`, (v) => byId.get(String(v))];
  const by = (set, prefix = '', preferUuid = false) => (preferUuid && set.has('server_uuid')) || !set.has('server_id') ? byUuid(prefix) : byNum(prefix);
  const dest = (uuid) => { const b = to.get(uuid); return b === '*' ? ['', 1] : [b ?? null, 0]; };
  const num0 = (v) => (v == null ? 0 : Number(v) || 0);
  const out = [];
  const [sessWhere, sessServerOf] = by(c.sessions, 's.');
  const sessUser = p.sessKey === 'id' ? 'u.uuid' : 's.uuid';
  const sessJoin = p.sessKey === 'id' ? 'JOIN plan_users u ON u.id = s.user_id' : '';
  const sessServer = c.sessions.has('server_id') ? 's.server_id' : 's.server_uuid';
  const hasJoin = c.sessions.has('join_address_id') && c.join.has('join_address');
  // players: everyone with a session on a chosen server (their first join there, if Plan kept it per server)
  const infoUser = c.info.has('user_id') ? 'i.user_id = u.id' : c.info.has('uuid') ? 'i.uuid = u.uuid' : null;
  const reg = infoUser && c.info.has('registered') && (c.info.has('server_id') || c.info.has('server_uuid'))
    ? `COALESCE((SELECT MIN(i.registered) FROM plan_user_info i WHERE ${infoUser} AND ${by(c.info, 'i.')[0]}), u.registered)`
    : 'u.registered';
  const users = `FROM plan_users u WHERE u.uuid IN (SELECT ${sessUser} FROM plan_sessions s ${sessJoin} WHERE ${sessWhere})`;
  out.push(['users', `SELECT COUNT(*) ${users}`, `SELECT u.uuid, u.name, ${reg} ${users}`, (r) => r]);
  out.push(['sessions', `SELECT COUNT(*) FROM plan_sessions s WHERE ${sessWhere}`,
    `SELECT ${sessUser}, ${sessServer}, s.session_start, s.session_end, ${c.sessions.has('deaths') ? 's.deaths' : '0'}, ${c.sessions.has('mob_kills') ? 's.mob_kills' : '0'},
            ${c.sessions.has('afk_time') ? 's.afk_time' : '0'}, ${hasJoin ? '(SELECT j.join_address FROM plan_join_address j WHERE j.id = s.join_address_id)' : 'NULL'}
     FROM plan_sessions s ${sessJoin} WHERE ${sessWhere}`,
    ([u, sv, a, b, d, m, afk, host]) => { const [bk, proxy] = dest(sessServerOf(sv)); return [u, bk, proxy, num0(a), num0(b), num0(d), num0(m), num0(afk), host && host !== 'unknown' ? host : null]; }]);
  if (p.killKey && (c.kills.has('server_id') || c.kills.has('server_uuid'))) {
    const [kw, killServerOf] = by(c.kills, 'k.', true);
    const who = p.killKey === 'uuid' ? 'k.killer_uuid, k.victim_uuid'
      : '(SELECT uuid FROM plan_users WHERE id = k.killer_id), (SELECT uuid FROM plan_users WHERE id = k.victim_id)';
    out.push(['kills', `SELECT COUNT(*) FROM plan_kills k WHERE ${kw}`,
      `SELECT ${who}, ${c.kills.has('server_id') ? 'k.server_id' : 'k.server_uuid'}, k.date, ${c.kills.has('weapon') ? 'k.weapon' : 'NULL'}, ${c.kills.has('death_cause') ? 'k.death_cause' : 'NULL'}
       FROM plan_kills k WHERE ${kw}`,
      ([killer, victim, sv, ts, weapon, cause]) => [killer, victim, dest(killServerOf(sv))[0], num0(ts), weapon, cause]]);
  }
  if (c.tps.has('players_online') && c.tps.has('date') && (c.tps.has('server_id') || c.tps.has('server_uuid'))) {
    const [tw, tpsServerOf] = by(c.tps);
    const opt = (k) => (c.tps.has(k) ? k : 'NULL');
    out.push(['tps', `SELECT COUNT(*) FROM plan_tps WHERE ${tw}`,
      `SELECT ${c.tps.has('server_id') ? 'server_id' : 'server_uuid'}, date, players_online, ${opt('tps')}, ${opt('mspt_average')}, ${opt('ram_usage')}, ${opt('entities')}, ${opt('chunks_loaded')}
       FROM plan_tps WHERE ${tw}`,
      ([sv, ts, online, tps, mspt, ram, ent, ch]) => {
        const [bk, proxy] = dest(tpsServerOf(sv));
        const n = (v) => (v == null || Number(v) < 0 ? null : Number(v));
        return [bk, proxy, num0(ts), num0(online), n(tps), n(mspt), n(ram) == null ? null : Math.round(n(ram)), n(ent), n(ch)];
      }]);
  }
  if (need3(c.nicks, ['uuid', 'nickname'])) {
    out.push(['nicks', 'SELECT COUNT(*) FROM plan_nicknames', `SELECT uuid, nickname, ${c.nicks.has('last_used') ? 'last_used' : 'NULL'} FROM plan_nicknames`, (r) => r]);
  }
  return out;
}
const need3 = (set, list) => list.every((k) => set.has(k));

async function stagePlan(root) {
  const p = imp.plan;
  imp.busy = true;
  imp.error = null;
  imp.step = progress();
  renderImport(root);
  try {
    const qs = planQueries();
    const counts = qs.map(([, q]) => Number(p.db.exec(q)[0]?.values[0]?.[0]) || 0);
    const total = counts.reduce((a, b) => a + b, 0);
    let sent = 0;
    const say = () => imp.step.set(sent, total, LA('Sending {done} of {total} rows…', { done: num(sent), total: num(total) }));
    say();
    await postJson('/api/admin/import/plan/stage', { step: 'begin', info: {
      file: p.file, plan_version: p.version, layout: p.sessKey,
      servers: p.servers.map((sv) => ({ name: sv.name, uuid: sv.uuid, proxy: sv.proxy, backend: imp.mapping.get(sv.uuid) === '*' ? '' : imp.mapping.get(sv.uuid) ?? null })),
    } });
    // Chunks go a few at a time (the server takes them in any order); the first that fails stops the rest.
    const inFlight = new Set();
    let failed = null;
    const send = async (kind, rows) => {
      const req = postJson('/api/admin/import/plan/stage', { step: 'rows', kind, rows })
        .then(() => { sent += rows.length; say(); }, (e) => { failed ??= e; });
      inFlight.add(req);
      req.finally(() => inFlight.delete(req));
      while (inFlight.size >= IN_FLIGHT) await Promise.race(inFlight);
      // (the others are let finish first, so none lands after a retry has started the upload again)
      if (failed) { await Promise.all(inFlight); throw failed; }
    };
    for (const [kind, , q, shape] of qs) {
      const stmt = p.db.prepare(q);
      let batch = [];
      try {
        while (stmt.step()) {
          const row = shape(stmt.get());
          if (row) batch.push(row);
          if (batch.length >= CHUNK) { await send(kind, batch); batch = []; }
        }
        if (batch.length) await send(kind, batch);
      } finally { stmt.free(); }
    }
    await Promise.all(inFlight);
    if (failed) throw failed;
    imp.step.set(total, total, LA('Working out what would be imported…'));
    imp.preview = await postJson('/api/admin/import/plan/preview');
  } catch (e) {
    console.error(e);
    imp.error = { title: LA('That didn’t finish.'), text: LA('{why} Nothing was imported. Try again.', { why: e.message }) };
  } finally {
    imp.busy = false;
    imp.step = null;
    renderImport(root);
  }
}

async function commitPlan(root) {
  imp.busy = true;
  imp.step = progress();
  imp.step.set(1, 3, LA('Importing… this can take a few minutes for a big file.'));
  renderImport(root);
  try {
    const r = await postJson('/api/admin/import/plan/commit');
    toast(LA('Plan’s history is imported.'));
    imp.plan?.db?.close();
    Object.assign(imp, { plan: null, preview: null, state: null, error: null });
    window.dispatchEvent(new Event('mcs-data-changed'));
    imp.busy = false;
    imp.step = null;
    await showImport(root);
    return r;
  } catch (e) {
    imp.error = { title: LA('The import didn’t finish.'), text: LA('{why} Nothing was changed. Try again.', { why: e.message }) };
  } finally {
    imp.busy = false;
    imp.step = null;
    renderImport(root);
  }
}

async function cancelPlan(root) {
  await postJson('/api/admin/import/plan/cancel').catch(() => {});
  imp.preview = null;
  renderImport(root);
}

/* ---------- Export data ---------- */

const ITEMS = [
  [LA('Players'), [['players', LA('Players'), LA('names, UUIDs, first and last seen')]]],
  [LA('Playtime'), [
    ['playtime', LA('Total per player'), LA('hours and sessions')],
    ['playtime_days', LA('Hours per day'), LA('each player, each day')],
    ['sessions', LA('Sessions'), LA('when each began and ended, and the address used')],
    ['stints', LA('Time on each server'), LA('on a network')],
  ]],
  [LA('Combat'), [
    ['deaths', LA('Deaths and PvP kills'), LA('who, how, with what')],
    ['mob_kills', LA('Mob kills'), LA('per player')],
  ]],
  [LA('Chat log'), [['chat', LA('Chat log'), LA('including lines a moderator hid')]]],
  [LA('Advancements'), [['advancements', LA('Advancements'), LA('who earned what, and when')]]],
  [LA('Gear'), [['gear', LA('Gear'), LA('what each player last wore and carried')]]],
  [LA('Teams and roster'), [['teams', LA('Teams and roster'), LA('teams, players’ names, earlier teams')]]],
  [LA('Server activity'), [['activity', LA('Server activity'), LA('how many were online, each minute')]]],
];
const exp = { counts: null, chosen: null, scope: 'all', season: null, from: '', to: '', hidden: false, merge: true, format: 'csv', busy: false };

export async function showExport(root) {
  exp.chosen ??= new Set(ITEMS.flatMap(([, list]) => list.map(([id]) => id)).filter((id) => id !== 'stints' || (MCS.backends || []).length > 1));
  exp.season ??= CURRENT_SEASON;
  renderExport(root);
  loadCounts(root);
}

const range = () => {
  if (exp.scope === 'dates') {
    const at = (v, end) => (v ? Math.floor(new Date(`${v}T00:00:00`).getTime() / 1000) + (end ? 86400 : 0) : null);
    return { from: at(exp.from, false), to: at(exp.to, true) };
  }
  return { from: null, to: null };
};
const query = () => {
  const { from, to } = range();
  return `${from != null ? `&from=${from}` : ''}${to != null ? `&to=${to}` : ''}${exp.scope === 'season' ? `&scope=season&season=${exp.season}` : ''}&hidden=${exp.hidden ? 1 : 0}&merge=${exp.merge ? 1 : 0}`;
};

let countsFor = '';
async function loadCounts(root) {
  const q = query();
  if (countsFor === q && exp.counts) return;
  countsFor = q;
  exp.counts = null;
  try {
    const r = await fetch(`${BASE}/api/admin/export/counts?x=1${q}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    const body = await r.json();
    if (countsFor !== q) return;
    exp.counts = r.ok ? body.counts : null;
  } catch { exp.counts = null; }
  if (!exp.busy) renderExport(root);
}

function renderExport(root) {
  const network = (MCS.backends || []).length > 1;
  const about = (n) => (n == null ? '' : n === 0 ? LA('empty') : LAn(n, 'about {n} row', 'about {n} rows', { n: n >= 1000 ? `${num(Math.round(n / 1000))}k` : num(n) }));
  const boxes = [];
  const groups = ITEMS.map(([group, list]) => {
    const shown = list.filter(([id]) => id !== 'stints' || network);
    return el('fieldset', { class: 'exp-group' }, el('legend', { text: group }), ...shown.map(([id, name, hint]) => {
      const box = el('input', { type: 'checkbox', value: id });
      box.checked = exp.chosen.has(id);
      box.addEventListener('change', () => { if (box.checked) exp.chosen.add(id); else exp.chosen.delete(id); renderExport(root); });
      boxes.push(box);
      return el('label', { class: 'exp-item' }, box, el('span', { class: 'exp-name' }, el('b', { text: name }), ' ', el('span', { class: 'site-hint', text: hint })),
        el('span', { class: 'exp-count muted', text: exp.counts ? about(exp.counts[id]) : '…' }));
    }));
  });
  const all = btn(LA('Select all'), () => { for (const b of boxes) exp.chosen.add(b.value); renderExport(root); });
  const none = btn(LA('Clear'), () => { exp.chosen.clear(); renderExport(root); });
  const what = el('section', { class: 'card adm-card' },
    el('div', { class: 'card-head' }, el('h2', { text: LA('What to download') }), el('span', { class: 'exp-head-btns' }, all, none)),
    el('div', { class: 'exp-groups' }, ...groups));

  // filters
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': LA('Which time') }, ...[['all', LA('All time')], ...(CURRENT_SEASON > 1 ? [['season', LA('A season')]] : []), ['dates', LA('Dates')]].map(([v, text]) => {
    const b = el('button', { type: 'button', text, 'aria-pressed': String(exp.scope === v) });
    b.addEventListener('click', () => { exp.scope = v; renderExport(root); loadCounts(root); });
    return b;
  }));
  const when = [];
  if (exp.scope === 'season') {
    const pick = el('select', { class: 'adm-input', 'aria-label': L('Season') });
    for (let n = CURRENT_SEASON; n >= 1; n--) pick.append(el('option', { value: String(n), text: L('Season {n}', { n }) }));
    pick.value = String(exp.season);
    pick.addEventListener('change', () => { exp.season = Number(pick.value); loadCounts(root); });
    when.push(pick);
  }
  if (exp.scope === 'dates') {
    const date = (key, label) => {
      const i = el('input', { type: 'date', class: 'adm-input', value: exp[key], 'aria-label': label });
      i.addEventListener('change', () => { exp[key] = i.value; loadCounts(root); renderExport(root); });
      return el('label', { class: 'exp-date' }, el('span', { text: label }), i);
    };
    when.push(date('from', LA('From')), date('to', LA('To (including that day)')));
  }
  const check = (key, label, hint) => {
    const b = el('input', { type: 'checkbox' });
    b.checked = exp[key];
    b.addEventListener('change', () => { exp[key] = b.checked; loadCounts(root); });
    return el('label', { class: 'dsc-check' }, b, el('span', {}, el('b', { text: label }), ' ', el('span', { class: 'site-hint', text: hint })));
  };
  const badDates = exp.scope === 'dates' && exp.from && exp.to && exp.from > exp.to;
  const filters = card(LA('Filters'), null,
    el('div', { class: 'exp-when' }, seg, ...when),
    badDates ? el('p', { class: 'imp-error', role: 'alert', text: LA('The end date is before the start date. Pick an end on or after the start.') }) : null,
    check('hidden', LA('Include hidden players'), LA('Players hidden from the pages are left out unless this is on.')),
    check('merge', LA('Combine merged accounts'), LA('A player’s other accounts are shown as them, as the pages do.')),
    note(LA('Every row says where it came from: mcstats, or Plan for imported history. What an import couldn’t know is written as Unknown. Times are in the server’s time zone ({zone}).', { zone: serverTz }), 'muted'));

  // format
  const formats = [['csv', LA('CSV, in a ZIP'), LA('Opens in any spreadsheet. One file for each thing chosen.')],
    ['xlsx', LA('Excel'), LA('One sheet for each thing chosen.')], ['json', 'JSON', LA('One file, for programs and scripts.')]];
  const radios = el('div', { class: 'exp-formats', role: 'radiogroup', 'aria-label': LA('Format') }, ...formats.map(([v, name, hint], i) => {
    const r = el('input', { type: 'radio', name: 'exp-format', value: v });
    r.checked = exp.format === v;
    r.addEventListener('change', () => { exp.format = v; renderExport(root); });
    return el('label', { class: 'exp-format' }, r, el('span', {}, el('b', { text: name }), i === 0 ? el('span', { class: 'exp-default', text: LA('default') }) : null, el('br'), el('span', { class: 'site-hint', text: hint })));
  }));
  const go = btn(exp.busy ? LA('Downloading…') : LA('Download'), () => download(root), { primary: true, disabled: exp.busy || !exp.chosen.size || badDates });
  const bar = exp.bar?.node || null;
  const format = card(LA('Format'), null, radios, el('div', { class: 'imp-actions' }, go), bar,
    !exp.chosen.size ? note(LA('Choose at least one thing to download.'), 'muted') : null,
    note(LA('Never in an export: keys, passwords, sign-ins, permissions or anyone’s email address.'), 'muted'));
  root.replaceChildren(note(LA('Download everything mcstats holds for this server, imported history included, to keep a copy or use it elsewhere.'), 'adm-intro'), what, filters, format);
}

// Where the file goes: straight to disk where the browser allows it, else parts kept until the end.
async function sinkFor(name, type) {
  if (window.showSaveFilePicker) {
    try {
      const ext = name.slice(name.lastIndexOf('.'));
      const handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: name, accept: { [type]: [ext] } }] });
      const w = await handle.createWritable();
      return { write: (u8) => w.write(u8), close: () => w.close(), abort: () => w.abort?.() };
    } catch (e) {
      if (e?.name === 'AbortError') return null; // they closed the save box
    }
  }
  const parts = [];
  return {
    write: (u8) => { parts.push(u8); },
    close: () => {
      const url = URL.createObjectURL(new Blob(parts, { type }));
      const a = el('a', { href: url, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    abort: () => { parts.length = 0; },
  };
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: serverTz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const timeText = (() => {
  let f = null, z = null;
  return (sec) => {
    if (z !== serverTz) { f = new Intl.DateTimeFormat('en-CA', { timeZone: serverTz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }); z = serverTz; }
    return f.format(new Date(sec * 1000)).replace(',', '');
  };
})();
// A row's values as text and numbers for the file (times in the server's zone; "Unknown" as it comes).
const cells = (types, row) => row.map((v, i) => {
  if (v == null || v === '') return '';
  if (typeof v === 'string') return v;
  if (types[i] === 'time') return timeText(v);
  if (types[i] === 'time_ms') return timeText(v / 1000);
  return v;
});
const header = (cols, types) => cols.map((c, i) => (types[i]?.startsWith('time') ? `${c} (${serverTz})` : c));

const csvCell = (v) => { const s = String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const xmlText = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const colName = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
const XLSX_MAX = 1_048_576;

async function download(root) {
  const chosen = ITEMS.flatMap(([, list]) => list).filter(([id]) => exp.chosen.has(id));
  const slug = MCS.slug || 'server';
  const ext = { csv: 'zip', xlsx: 'xlsx', json: 'json' }[exp.format];
  const name = `${slug}-mcstats-export-${today()}.${ext}`;
  const type = { csv: 'application/zip', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', json: 'application/json' }[exp.format];
  const sink = await sinkFor(name, type);
  if (!sink) return;
  exp.busy = true;
  exp.bar = progress();
  renderExport(root);
  const total = chosen.reduce((n, [id]) => n + (exp.counts?.[id] ?? 0), 0);
  let done = 0;
  const say = (what) => exp.bar.set(done, Math.max(total, done), LA('{what}: {done} of about {total} rows', { what, done: num(done), total: num(Math.max(total, done)) }));
  const enc = new TextEncoder();
  let failed = null;
  try {
    let zip = null, pending = Promise.resolve();
    if (exp.format !== 'json') {
      const { Zip } = await import(FFLATE);
      zip = new Zip((err, chunk) => { if (err) failed = err; else if (chunk.length) pending = pending.then(() => sink.write(chunk)); });
    }
    const fflate = zip ? await import(FFLATE) : null;
    const file = (path) => { const f = new fflate.ZipDeflate(path, { level: 6 }); zip.add(f); return f; };
    const sheets = [];
    if (exp.format === 'json') await sink.write(enc.encode(`{"server":${JSON.stringify(slug)},"exported":${JSON.stringify(new Date().toISOString())},"time_zone":${JSON.stringify(serverTz)},"items":{`));
    for (const [k, [id, label]] of chosen.entries()) {
      let cursor = '', first = true, out = null, rowsIn = 0, part = 1, cols = null, types = null, any = false;
      const startSheet = () => {
        const base = label.replace(/[\\/?*[\]:]/g, ' ').slice(0, 26);
        const sheetName = part > 1 ? `${base} (${part})` : base;
        sheets.push(sheetName);
        out = file(`xl/worksheets/sheet${sheets.length}.xml`);
        out.push(enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`));
        rowsIn = 0;
      };
      const xlsxRow = (vals) => {
        if (rowsIn >= XLSX_MAX) { out.push(enc.encode('</sheetData></worksheet>'), true); part++; startSheet(); xlsxRow(header(cols, types)); }
        rowsIn++;
        out.push(enc.encode(`<row r="${rowsIn}">${vals.map((v, i) => (v === '' ? '' : typeof v === 'number'
          ? `<c r="${colName(i)}${rowsIn}"><v>${v}</v></c>`
          : `<c r="${colName(i)}${rowsIn}" t="inlineStr"><is><t xml:space="preserve">${xmlText(v)}</t></is></c>`)).join('')}</row>`));
      };
      if (exp.format === 'json') await sink.write(enc.encode(`${k ? ',' : ''}${JSON.stringify(id)}:[`));
      for (;;) {
        const r = await fetch(`${BASE}/api/admin/export/${id}?cursor=${encodeURIComponent(cursor)}${query()}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        const page = await r.json().catch(() => null);
        if (!r.ok || !page) throw new Error(page?.error || LA('The server answered {status}.', { status: r.status }));
        cols = page.cols; types = page.types;
        if (first) {
          if (exp.format === 'csv') { out = file(`${id}.csv`); out.push(enc.encode(`﻿${header(cols, types).map(csvCell).join(',')}\r\n`)); }
          if (exp.format === 'xlsx') { startSheet(); xlsxRow(header(cols, types)); }
          first = false;
        }
        if (exp.format === 'csv') out.push(enc.encode(page.rows.map((row) => `${cells(types, row).map(csvCell).join(',')}\r\n`).join('')));
        else if (exp.format === 'xlsx') for (const row of page.rows) xlsxRow(cells(types, row));
        else {
          const objs = page.rows.map((row) => { const vals = cells(types, row); return JSON.stringify(Object.fromEntries(cols.map((c, i) => [c, vals[i] === '' ? null : vals[i]]))); });
          if (objs.length) await sink.write(enc.encode(`${any ? ',' : ''}${objs.join(',')}`));
          if (objs.length) any = true;
        }
        done += page.rows.length;
        say(label);
        await pending;
        if (failed) throw failed;
        if (!page.next) break;
        cursor = page.next;
      }
      if (exp.format === 'csv') out.push(new Uint8Array(0), true);
      if (exp.format === 'xlsx') out.push(enc.encode('</sheetData></worksheet>'), true);
      if (exp.format === 'json') await sink.write(enc.encode(']'));
    }
    if (exp.format === 'xlsx') {
      const put = (path, text) => { const f = file(path); f.push(enc.encode(text), true); };
      const ns = 'http://schemas.openxmlformats.org';
      put('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
      put('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
      put('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets>${sheets.map((n, i) => `<sheet name="${xmlText(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
      put('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${ns}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`);
    }
    if (zip) { zip.end(); await pending; if (failed) throw failed; }
    if (exp.format === 'json') await sink.write(enc.encode('}}'));
    await sink.close();
    exp.bar.set(1, 1, LA('Done: {n} rows in {file}', { n: num(done), file: name }));
    toast(LA('Downloaded {file}.', { file: name }));
  } catch (e) {
    console.error(e);
    try { await sink.abort(); } catch { /* nothing to undo */ }
    exp.bar.set(0, 1, LA('The download stopped: {why} Try again; if it keeps stopping, choose fewer things at once.', { why: e.message }));
  } finally {
    exp.busy = false;
    renderExport(root);
  }
}
