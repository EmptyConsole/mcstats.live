// Admin → Moderation (#/admin/rewinds): the players flagged for cheating, each with a 3D recording of the moment, for the
// server's mods and admins to go through. app.js imports this the first time the page is opened (as it does
// admin-data.js) and calls showRewinds(root, id): the list, or with an id that rewind's own page. It uses app.js's helpers
// (el, LA, L, api, fmt, toast, …), which every script on the page shares. The recording is played by rewind.js, loaded only
// when one is opened.
//
// The server says what there is to see (src/moderation/moderation.js); a mod has this page and none of the rest of Admin.
// Everything the list has comes at once (a server keeps 500 at most), so searching and sorting it is done here, as you type.

const card = (title, sub, ...kids) => el('section', { class: 'card adm-card' },
  title ? el('div', { class: 'card-head' }, el('h2', { text: title }), sub ? el('span', { class: 'card-sub', text: sub }) : null) : null, ...kids);
const note = (text, cls = '') => el('p', { class: `adm-note ${cls}`.trim(), text });
const press = (seg, v) => { for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
const seg = (label, options, now, pick) => {
  const box = el('div', { class: 'seg', role: 'group', 'aria-label': label }, ...options.map(([v, text, title]) => {
    const b = el('button', { type: 'button', text, 'data-v': v, ...(title && { title }) });
    b.addEventListener('click', () => pick(v));
    return b;
  }));
  press(box, now);
  return box;
};
const dimension = (id) => ({ 'minecraft:overworld': LA('the Overworld'), 'minecraft:the_nether': LA('the Nether'), 'minecraft:the_end': LA('the End') }[id] || String(id || '').replace(/^.*:/, '').replace(/_/g, ' '));
// The server of a network it happened on, by the name the network's admins gave it (or its id, when it's hidden from the pages
// and they don't know its name). null on a single server.
const serverName = (r) => (isNetwork() ? bkOf(r.backend)?.name || r.backend || null : null);
const serverTag = (r) => bkTag(r.backend, { always: true }) ?? (serverName(r) ? el('span', { class: 'bk-tag', text: serverName(r) }) : null);
const pretty = (id) => { const s = String(id || '').replace(/^.*:/, '').replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
const length = (secs) => (secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : LA('{n} s', { n: secs }));

async function post(path, body) {
  const res = await fetch(`/api/moderation${path}`, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
  });
  const r = await res.json().catch(() => null);
  if (!res.ok) throw new Error(r?.error || LA('The server answered {status}.', { status: res.status }));
  return r;
}

// What someone was flagged for, in a line: "Grim: Reach", "Flagged by Alex: flying over spawn", "Recorded by Alex".
export function what(r) {
  if (r.kind === 'record') return LA('Recorded by {name}', { name: r.by || LA('a mod or admin') });
  if (r.kind === 'player' || r.kind === 'staff') return LA('Flagged by {name}', { name: r.by }) + (r.reason ? `: ${r.reason}` : '');
  return [r.source_name, r.check].filter(Boolean).join(': ');
}
const VERDICTS = { cheating: LA('Cheating'), clean: LA('Not cheating'), unsure: LA('Unsure') };
const verdictTag = (v) => (v ? el('span', { class: `rw-verdict rw-${v}`, text: VERDICTS[v] }) : null);

// A LuckPerms group as a tag beside a name, in its own colour (rewind.js has them too). Its name is the one the server
// gave it, or its id tidied up.
export const groupName = (g) => g.name || g.id.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export const groupTag = (g, title = LA('LuckPerms group: {id}', { id: g.id })) => el('span', { class: 'rw-group', title, style: g.color ? `--c:${g.color}` : null }, el('i'), el('bdi', { text: groupName(g) }));
const groupTags = (list) => (list?.length ? el('span', { class: 'rw-groups' }, ...list.map((g) => groupTag(g))) : null);

/* ---------- the list ---------- */

const PAGE = 60; // rows drawn at first, and added each time the list is scrolled near its end
const view = { data: null, at: 0, q: '', sort: 'new', show: 'open', type: '', limit: PAGE, top: 0 }; // top: how far down the list is scrolled
const SORTS = {
  new: [LA('Newest first'), (a, b) => b.at - a.at],
  old: [LA('Oldest first'), (a, b) => a.at - b.at],
  flags: [LA('Most flags'), (a, b) => b.flags - a.flags || b.at - a.at],
  vl: [LA('Highest violation level'), (a, b) => (b.vl ?? -1) - (a.vl ?? -1) || b.at - a.at],
  player: [LA('Player, A to Z'), (a, b) => a.name.localeCompare(b.name) || b.at - a.at],
  often: [LA('Flagged most often'), null], // by how many rewinds the player has: needs them all counted
  long: [LA('Longest'), (a, b) => (b.secs ?? 0) - (a.secs ?? 0) || b.at - a.at],
};
const SHOWS = {
  open: [LA('To review'), (r) => !r.verdict], done: [LA('Reviewed'), (r) => !!r.verdict], saved: [LA('Saved'), (r) => r.saved], all: [LA('All'), () => true],
};
const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// What a rewind can be filtered by: each check it was flagged for ("Reach", whichever anticheat said so; one rewind can have
// several), or that a player flagged them, or that someone recorded them. As values of the menu: "c:reach", "k:player".
const typesOf = (r) => (r.types ??= r.kind === 'record' ? ['k:record'] : r.kind === 'player' || r.kind === 'staff' ? ['k:player', ...checksOf(r)] : checksOf(r));
const checksOf = (r) => [...new Set((r.checks ?? [r.check]).filter(Boolean).map((c) => `c:${c.toLowerCase()}`))];

// (type: null to leave that filter out, for the counts beside the menu's choices)
function found(type = view.type) {
  const words = plain(view.q).split(/\s+/).filter(Boolean);
  const rows = view.data.rows.filter((r) => SHOWS[view.show][1](r) && (!type || typesOf(r).includes(type)) && words.every((w) => (r.words ??= plain([r.name, r.source_name, r.check, ...(r.checks || []), r.reason, r.by, r.kind, r.verdict && VERDICTS[r.verdict], r.backend, serverName(r), ...(r.groups || []).flatMap((g) => [g.id, groupName(g)])].join(' '))).includes(w)));
  if (view.sort === 'often') {
    const n = new Map();
    for (const r of view.data.rows) n.set(r.uuid, (n.get(r.uuid) || 0) + 1);
    return rows.sort((a, b) => n.get(b.uuid) - n.get(a.uuid) || a.name.localeCompare(b.name) || b.at - a.at);
  }
  return rows.sort(SORTS[view.sort][1]);
}

function row(r) {
  return el('a', { class: `rw-row${r.verdict ? ' rw-done' : ''}`, href: `#/admin/rewinds/${r.id}` },
    headImg(r.name, 32),
    el('span', { class: 'rw-who' }, el('span', { class: 'rw-name' }, el('strong', { text: r.name }), serverTag(r), groupTags(r.groups)), el('span', { class: 'rw-what', text: what(r), title: what(r) })),
    r.flags > 1 ? el('span', { class: 'rw-count', title: LAn(r.flags, '{n} flag', '{n} flags') }, el('b', { text: num(r.flags) }), ' ', LA('flags')) : el('span', { class: 'rw-count' }),
    el('span', { class: 'rw-tags' }, verdictTag(r.verdict), r.saved ? el('span', { class: 'an-tag', text: LA('Saved') }) : null,
      r.status === 'recording' ? el('span', { class: 'an-tag rw-live', text: LA('Recording') }) : r.status === 'none' ? el('span', { class: 'an-tag', text: LA('No recording') }) : null),
    el('span', { class: 'rw-when' }, el('span', { text: ago(r.at / 1000) }), el('span', { class: 'muted', text: r.secs ? length(r.secs) : '' })));
}

// Said in place of rows when there are none, with what to do about it.
function nothing() {
  const { mod, rows, settings } = view.data;
  if (view.q) return [LA('Nothing matches “{text}”.', { text: view.q })];
  if (view.type) return [LA('There are none here yet.')];
  if (rows.length) return [view.show === 'open' ? LA('Every rewind has been reviewed.') : LA('There are none here yet.')];
  if (mod.supported === false) {
    return [LA('Rewinds need version {needs} of the mod or newer, and this server runs {version}.', { needs: mod.needs, version: mod.version }) + ' ', el('a', { href: '#/admin/mod', text: LA('Update the mod') })];
  }
  if (!mod.version) return [LA('Rewinds come from the mod, which hasn’t connected yet.')];
  if (!settings.on) return [LA('Rewinds are switched off, so nobody is being recorded.')];
  return [LA('Nobody has been flagged yet. When the server’s anticheat flags someone, or a player uses /mcstats flag, the moment shows up here.')];
}

function listCard() {
  // the list scrolls in its own box, with more of it drawn as its end comes near
  const list = el('div', { class: 'rw-list', tabindex: '0', role: 'group', 'aria-label': LA('Rewinds') });
  let rows = [];
  const grow = () => {
    if (list.children.length >= rows.length || list.scrollTop + list.clientHeight < list.scrollHeight - 400) return;
    const from = view.limit;
    view.limit += PAGE;
    list.append(...rows.slice(from, view.limit).map(row));
  };
  list.addEventListener('scroll', () => { view.top = list.scrollTop; grow(); }, { passive: true });
  const search = el('input', { class: 'adm-input rw-search', type: 'search', placeholder: LA('Player, group, check, or who flagged them'), 'aria-label': LA('Search rewinds'), autocomplete: 'off', spellcheck: 'false' });
  search.value = view.q;
  search.addEventListener('input', () => { view.q = search.value.trim(); redraw(); });
  const sort = el('select', { class: 'adm-input', 'aria-label': LA('Sort by') }, ...Object.entries(SORTS).map(([v, [text]]) => el('option', { value: v, text })));
  sort.value = view.sort;
  sort.addEventListener('change', () => { view.sort = sort.value; redraw(); });
  const type = el('select', { class: 'adm-input', 'aria-label': LA('Type of violation'), 'data-search': LA('Find a type') });
  type.addEventListener('change', () => { view.type = type.value; redraw(); });
  // Every type there is a rewind of, most first, each with how many there are among what's shown and searched for now.
  const names = new Map();
  for (const r of view.data.rows) for (const c of [r.check, ...(r.checks ?? [])]) if (c && !names.has(`c:${c.toLowerCase()}`)) names.set(`c:${c.toLowerCase()}`, c);
  names.set('k:player', LA('Flagged by a player'));
  names.set('k:record', LA('Recorded by {name}', { name: LA('a mod or admin') }));
  const drawTypes = () => {
    const count = new Map(), here = found('');
    for (const r of view.data.rows) for (const t of typesOf(r)) count.set(t, count.get(t) ?? 0);
    for (const r of here) for (const t of typesOf(r)) count.set(t, count.get(t) + 1);
    if (view.type && !count.has(view.type)) view.type = '';
    const list = [...count].sort((a, b) => b[1] - a[1] || names.get(a[0]).localeCompare(names.get(b[0])));
    type.replaceChildren(el('option', { value: '', text: `${LA('Every violation')} (${num(here.length)})` }), ...list.map(([t, n]) => el('option', { value: t, text: `${names.get(t)} (${num(n)})` })));
    type.value = view.type;
  };
  const show = seg(LA('Which rewinds'), Object.entries(SHOWS).map(([v, [text]]) => [v, text]), view.show, (v) => { view.show = v; press(show, v); redraw(); });
  const redraw = () => { view.limit = PAGE; view.top = 0; draw(); list.scrollTop = 0; };
  function draw() {
    drawTypes();
    rows = found();
    for (const b of show.children) b.textContent = `${SHOWS[b.dataset.v][0]} ${num(view.data.rows.filter(SHOWS[b.dataset.v][1]).length)}`;
    list.replaceChildren(...(rows.length ? rows.slice(0, view.limit).map(row) : [el('div', { class: 'empty rw-empty' }, ...nothing())]));
  }
  draw();
  requestAnimationFrame(() => { list.scrollTop = view.top; }); // back from a rewind: where it was
  const { plan } = view.data;
  return card(LA('Rewinds'), LA('kept for {n} days, {max} at most; saved ones stay', { n: plan.keep_days, max: plan.cap }),
    el('div', { class: 'rw-tools' }, show, search, type, sort), list);
}

/* ---------- recording a player for minutes (partner servers) ---------- */

function recordCard(root) {
  const { plan, mod } = view.data;
  if (!plan.record_max) return null;
  const who = el('input', { class: 'adm-input', type: 'text', maxlength: '20', placeholder: LA('Player name'), 'aria-label': LA('Player name'), autocomplete: 'off', spellcheck: 'false' });
  const out = el('output', { class: 'rw-mins' });
  const mins = el('input', { type: 'range', min: '1', max: String(plan.record_max), value: '5', 'aria-label': LA('Minutes') });
  const say = () => { out.textContent = LAn(Number(mins.value), '{n} minute', '{n} minutes'); };
  mins.addEventListener('input', say);
  say();
  const go = el('button', { type: 'submit', class: 'btn btn-primary', text: LA('Record') });
  const form = el('form', { class: 'rw-record' }, who, el('label', { class: 'lv-range' }, el('span', { text: LA('For') }), out, mins), go);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const player = who.value.trim();
    if (!player) return who.focus();
    go.disabled = true;
    try {
      await post('/record', { player, minutes: Number(mins.value) });
      toast(LA('Recording {name}. It appears in the list, and can be watched once it’s over.', { name: player }), { ms: 5000 });
      setTimeout(() => refresh(root), 1500);
    } catch (err) { toast(err.message, { error: true, ms: 6000 }); }
    go.disabled = false;
  });
  const now = mod.recording.map((r) => {
    const stop = el('button', { type: 'button', class: 'btn', text: LA('Stop') });
    stop.addEventListener('click', async () => {
      stop.disabled = true;
      try { await post('/record', { stop: r.name }); setTimeout(() => refresh(root), 2500); } catch (err) { toast(err.message, { error: true, ms: 6000 }); stop.disabled = false; }
    });
    return el('div', { class: 'rw-now' }, headImg(r.name, 24), el('strong', { text: r.name }), el('span', { class: 'muted', text: LA('being recorded until {time}', { time: fmt(r.until / 1000, { hour: 'numeric', minute: '2-digit' }) }) }), stop);
  });
  // whoever's on, to pick from instead of typing
  const on = (livePresence()?.players || []).filter((p) => !mod.recording.some((r) => r.name === p.name)).slice(0, 24).map((p) => {
    const b = el('button', { type: 'button', class: 'rw-pick' }, headImg(p.name, 24), p.name);
    b.addEventListener('click', () => { who.value = p.name; mins.focus(); });
    return b;
  });
  return card(LA('Record a player'), LA('everything they do, for up to {n} minutes', { n: plan.record_max }), form, on.length ? el('div', { class: 'rw-picks' }, ...on) : null, ...now,
    note(LA('They aren’t told. In game, mods and admins can use /mcstats record <player> <minutes>.')));
}

/* ---------- what gets recorded ---------- */

// The game's own checks, which every server has, and anything that isn't an anticheat's own hook.
const KNOWN = { vanilla: LA('Minecraft’s own checks'), command: LA('Flags from the console'), console: LA('Lines in the console') };
const SUPPORTED = 'Grim, Vulcan, Matrix, Spartan, Vacan, Themis, Intave, Polar, Karhu, Kauri, Verus, NoCheatPlus, LightAntiCheat, TotemGuard, AntiCheatAddition, Negativity, Sparky, GodsEye, AntiCheatReloaded, Praxic';

function settingsCard(root) {
  const { settings: s, plan, mod, sources } = view.data;
  const box = el('div', { class: 'srv-fields rw-fields' });
  const save = async (patch, undo) => {
    box.classList.add('adm-busy');
    try {
      const r = await post('/settings', patch);
      view.data.settings = r.settings;
      toast(r.told ? LA('Saved. The server has it already.') : LA('Saved. The server gets it when its mod next connects.'));
    } catch (err) { undo?.(); toast(LA('That wasn’t saved: {why}', { why: err.message }), { error: true, ms: 5000 }); }
    box.classList.remove('adm-busy');
  };
  const check = (key, text, hint) => {
    const input = el('input', { type: 'checkbox' });
    input.checked = s[key];
    input.addEventListener('change', () => save({ [key]: input.checked }, () => { input.checked = !input.checked; }));
    return el('div', { class: 'site-field' }, el('label', { class: 'adm-check adm-check-lg' }, input, ' ', text), hint ? el('span', { class: 'site-hint', text: hint }) : null);
  };

  // how much of it is before the flag and how much after: a line with the flag on it, on partner servers one to drag
  const words = el('strong', {});
  const strip = el('div', { class: 'rw-split', 'aria-hidden': 'true' }, el('i', {}), el('b', {}), el('u', {}));
  const paint = (b, a) => {
    words.textContent = LA('{before} s before the flag, {after} s after', { before: b, after: a });
    strip.style.setProperty('--b', b); strip.style.setProperty('--a', a); strip.style.setProperty('--rest', plan.max - b - a);
  };
  paint(s.before, s.after);
  const span = el('div', { class: 'site-field rw-span' }, el('span', { class: 'rw-label', text: LA('How much is saved') }), words, strip);
  if (plan.split) {
    const slide = (key, text) => {
      const out = el('output', { text: LA('{n} s', { n: s[key] }) });
      const input = el('input', { type: 'range', min: '0', max: String(plan.max), value: String(s[key]), 'aria-label': text });
      const other = key === 'before' ? 'after' : 'before';
      input.addEventListener('input', () => { // together they can't pass the most there is
        const now = { ...cur, [key]: Number(input.value) };
        now[other] = Math.max(now[key] ? 0 : 1, Math.min(now[other], plan.max - now[key]));
        Object.assign(cur, now);
        for (const [k, r] of Object.entries(parts)) { r.input.value = String(cur[k]); r.out.textContent = LA('{n} s', { n: cur[k] }); }
        paint(cur.before, cur.after);
      });
      input.addEventListener('change', () => save({ before: cur.before, after: cur.after }));
      parts[key] = { input, out };
      return el('label', { class: 'lv-range' }, el('span', { text }), out, input);
    };
    const cur = { before: s.before, after: s.after }, parts = {};
    span.append(slide('before', LA('Before the flag')), slide('after', LA('After it')), el('span', { class: 'site-hint', text: LA('Up to {n} seconds in all. The mod keeps the seconds before in memory for everyone who’s on; fewer is lighter for the server.', { n: plan.max }) }));
  } else span.append(el('span', { class: 'site-hint', text: LA('Partner servers can save up to 2 minutes, split however they like, and record a player for up to 15.') }));

  const who = el('select', { class: 'adm-input' }, el('option', { value: 'all', text: LA('Everyone, once an hour each') }), el('option', { value: 'staff', text: LA('Mods and admins only') }), el('option', { value: 'off', text: LA('Nobody') }));
  who.value = s.flag_who;
  who.addEventListener('change', () => save({ flag_who: who.value }));

  const all = new Map([...(mod.anticheats || []).map((a) => [a.id, a.name]), ...sources.filter((x) => !['player', 'staff', 'record'].includes(x.id)).map((x) => [x.id, KNOWN[x.id] || x.name || x.id]), ['vanilla', KNOWN.vanilla]]);
  const boxes = [...all].map(([id, name]) => {
    const input = el('input', { type: 'checkbox' });
    input.checked = !s.off.includes(id);
    input.addEventListener('change', () => save({ off: input.checked ? view.data.settings.off.filter((x) => x !== id) : [...view.data.settings.off, id] }, () => { input.checked = !input.checked; }));
    const n = sources.find((x) => x.id === id)?.n;
    return el('label', { class: 'adm-check' }, input, ' ', name, n ? el('span', { class: 'muted', text: ` ${LAn(n, '{n} flag', '{n} flags')}` }) : null);
  });
  const heard = (mod.anticheats || []).map((a) => a.name);

  const lines = el('textarea', { class: 'adm-input rw-patterns', rows: '3', spellcheck: 'false', placeholder: '{player} failed {check} (VL {vl})', 'aria-label': LA('Lines in the console') });
  lines.value = s.patterns.join('\n');
  lines.addEventListener('change', () => save({ patterns: lines.value.split('\n').map((x) => x.trim()).filter(Boolean) }));
  const other = el('details', { class: 'rw-other', ...(s.patterns.length && { open: '' }) }, el('summary', { text: LA('Another anticheat') }),
    note(LA('mcstats hears from these by itself: {list}.', { list: SUPPORTED })),
    note(LA('For any other, either have its config run this command when it punishes someone:')), el('code', { class: 'imp-code', text: 'mcstats flag <player> <check>' }),
    note(LA('or paste the line it prints in the console, with {player}, {check} and {vl} where those go. One a line, up to 5.', { player: '{player}', check: '{check}', vl: '{vl}' })), lines);

  box.append(check('on', LA('Record players who are flagged')), span,
    el('div', { class: 'site-field' }, el('span', { class: 'rw-label', text: LA('Whose flags make a rewind') }), el('div', { class: 'adm-checks' }, ...boxes),
      el('span', { class: 'site-hint', text: heard.length ? LA('Found on the server: {list}.', { list: heard.join(', ') }) : mod.linked && mod.supported ? LA('No anticheat was found on the server, so only the game’s own checks and players’ flags count.') : LA('Anticheats show here once the mod has connected.') }), other),
    el('label', { class: 'site-field' }, el('span', { class: 'rw-label', text: LA('Who can use /mcstats flag') }), who,
      el('span', { class: 'site-hint' }, LA('Mods and admins never have to wait.') + ' ', site.super ? el('a', { href: '#/admin/roles', text: LA('Choose them on Roles') }) : null)),
    check('coords_hidden', LA('Hide coordinates'), LA('Rewinds don’t say where in the world they happened, to anyone, so a mod can’t use them to find a base.')),
    check('tell', LA('Tell mods and admins who are on when someone is flagged'), LA('In chat, with a link to the rewind. The player who was flagged isn’t told.')));
  void root;
  return card(LA('What gets recorded'), LA('a change is saved at once'), box);
}

/* ---------- one rewind ---------- */

let open = null; // the player on the page: { seek, destroy }
export function leave() { open?.destroy(); open = null; }

const fact = (name, value) => (value == null || value === '' ? null : [el('dt', { text: name }), el('dd', {}, el('bdi', {}, value))]);
const facts = (...rows) => el('dl', { class: 'rw-facts' }, ...rows.filter(Boolean).flat());

function headline(d) {
  const when = fmt(d.at / 1000, { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const server = serverName(d), place = dimension(d.dimension);
  const where = server ? LA('{place}, in {server}', { place, server }) : place; // "in the Overworld, in Survival"
  const parts = [];
  if (d.kind === 'record') parts.push(LA('{by} recorded {name} on {when}, in {where}.', { by: d.by || LA('a mod or admin'), name: d.name, when, where }));
  else if (d.kind === 'anticheat') parts.push(d.flags > 1 ? LA('{source} flagged {name} for {check} on {when}, in {where}, and {n} times in all.', { source: d.source_name, name: d.name, check: d.check, when, where, n: num(d.flags) })
    : LA('{source} flagged {name} for {check} on {when}, in {where}.', { source: d.source_name, name: d.name, check: d.check, when, where }));
  else parts.push(LA('{by} flagged {name} on {when}, in {where}.', { by: d.by, name: d.name, when, where }));
  if (d.reason) parts.push(LA('They wrote: “{text}”', { text: d.reason }));
  // (without a name for whoever recorded them, the line would start with a small letter)
  return d.by || d.kind !== 'record' ? parts.join(' ') : parts.join(' ').replace(/^\p{Ll}/u, (x) => x.toUpperCase());
}

function reviewCard(root, d) {
  const say = el('span', { class: 'site-hint' });
  const redo = (r) => { Object.assign(d, r); paint(); const known = view.data?.rows.find((x) => x.id === d.id); if (known) Object.assign(known, { verdict: d.verdict, saved: d.saved, noted: !!d.note }); };
  const send = async (body) => { try { redo(await post(`/rewind/${d.id}`, body)); return true; } catch (err) { toast(err.message, { error: true, ms: 6000 }); return false; } };
  const choice = seg(LA('Were they cheating?'), Object.entries(VERDICTS), d.verdict, (v) => send({ verdict: d.verdict === v ? null : v }));
  choice.classList.add('rw-choice');
  const text = el('textarea', { class: 'adm-input', rows: '3', maxlength: '1000', placeholder: LA('What you saw, for the other mods'), 'aria-label': LA('Note') });
  text.value = d.note || '';
  const keep = el('button', { type: 'button', class: 'btn', text: LA('Save the note') });
  keep.hidden = true;
  text.addEventListener('input', () => { keep.hidden = text.value.trim() === (d.note || ''); });
  keep.addEventListener('click', async () => { if (await send({ note: text.value })) { keep.hidden = true; toast(LA('Note saved')); } });
  const save = el('input', { type: 'checkbox' });
  save.addEventListener('change', async () => { if (!(await send({ saved: save.checked }))) save.checked = d.saved; });
  let sure = 0;
  const del = d.can.run ? el('button', { type: 'button', class: 'btn btn-quiet rw-delete', text: LA('Delete') }) : null;
  del?.addEventListener('click', async () => {
    if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = LA('Click again to delete it for good'); sure = setTimeout(() => { del.classList.remove('armed'); del.textContent = LA('Delete'); }, 4000); return; }
    clearTimeout(sure);
    if (await post(`/rewind/${d.id}`, { delete: true }).then(() => true, (err) => { toast(err.message, { error: true }); return false; })) { view.data = null; toast(LA('Rewind deleted')); location.hash = '#/admin/rewinds'; }
  });
  function paint() {
    press(choice, d.verdict);
    save.checked = d.saved;
    say.textContent = d.verdict ? `${d.verdict_by || LA('Another mod')}, ${ago(d.verdict_at / 1000)}` : LA('Only mods and admins see this. The player isn’t told, and nothing happens to them.');
    left.textContent = d.saved ? LA('Kept until someone deletes it') : LA('Otherwise it’s deleted on {day}', { day: fmt(d.expires / 1000, { month: 'long', day: 'numeric' }) });
  }
  const left = el('span', { class: 'site-hint' });
  paint();
  return card(LA('Were they cheating?'), null, choice, say, text, keep,
    el('div', { class: 'rw-keep' }, el('label', { class: 'adm-check adm-check-lg' }, save, ' ', LA('Save this rewind')), left, del));
}

function flagsCard(d) {
  // (from the flag that made it; in a recording someone started, from its beginning, as its clock counts)
  const secs = (t) => { const s = (t - d.at) / 1000; return d.kind === 'record' ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : `${s < -0.05 ? '−' : '+'}${Math.abs(s).toFixed(1)}s`; };
  if (!d.list.length) return null;
  return card(LA('Flags'), LA('click one to go to it'), el('div', { class: 'rw-flags' }, ...d.list.map((f) => {
    const can = open && d.parts > 0 && f.at <= d.end + 500;
    const b = el(can ? 'button' : 'div', { class: 'rw-flagrow', ...(can && { type: 'button' }) },
      el('span', { class: 'rw-t', text: secs(f.at) }),
      el('span', { class: 'rw-who' }, el('strong', { text: f.by ? LA('Flagged by {name}', { name: f.by }) : [f.source_name, f.check].filter(Boolean).join(': ') }), f.detail ? el('span', { class: 'rw-what', text: f.detail, title: f.detail }) : null),
      f.n > 1 ? el('span', { class: 'rw-count' }, el('b', { text: `${num(f.n)}×` })) : null,
      f.vl != null ? el('span', { class: 'rw-count', title: LA('Violation level') }, `VL ${num(f.vl)}`) : null);
    if (can) b.addEventListener('click', () => open.seek(f.at - d.at - 500));
    return b;
  })));
}

function sideCard(d, proof) {
  const c = d.ctx, tps = c.mspt != null ? Math.min(20, 1000 / Math.max(50, c.mspt)) : null;
  const seen = proof ? facts(
    fact(LA('Furthest hit'), proof.reach ? LA('{n} blocks', { n: proof.reach.toFixed(1) }) : null),
    fact(LA('Fastest clicking'), proof.clicks.length ? LA('{n} a second', { n: Math.max(...proof.clicks.map((t) => proof.clicks.filter((x) => x > t - 1000 && x <= t).length)) }) : null),
    fact(LA('Sharpest turn'), `${Math.round(proof.sharpest)}°`),
    fact(LA('Fastest'), LA('{n} blocks/s', { n: proof.fastest.toFixed(1) }))) : null;
  return card(LA('At the time'), null, seen, facts(
    fact('Ping', c.ping != null ? `${num(c.ping)} ms` : null),
    fact(LA('Server'), tps != null ? `${tps.toFixed(tps < 19.95 ? 1 : 0)} TPS, ${c.mspt} ms` : null),
    fact(LA('Health'), c.health != null ? `${num(c.health)} / ${num(c.max_health ?? 20)}` : null),
    fact(LA('Food'), c.food != null ? `${num(c.food)} / 20` : null),
    fact(LA('Game mode'), pretty(c.mode)), fact(LA('Holding'), c.held && c.held !== 'minecraft:air' ? pretty(c.held) : null),
    fact(LA('Client'), c.brand), fact(LA('Players on'), c.online != null ? num(c.online) : null),
    // (their own place when it was made, once the recording is in; until then the corner it's measured from, a few blocks off)
    fact(LA('Where'), d.origin ? `${d.origin.map((v, i) => Math.floor(v + (proof?.place?.[i] ?? 0))).join(' ')}, ${dimension(d.dimension)}` : `${dimension(d.dimension).replace(/^./, (x) => x.toUpperCase())}${d.coords_hidden ? `, ${LA('coordinates hidden')}` : ''}`),
    fact(LA('Backend'), serverName(d) ?? d.backend)));
}

function playerCard(d) {
  const p = d.player;
  return card(LA('The player'), null, facts(
    fact(LA('First seen'), p.first_seen ? fmt(p.first_seen, { month: 'short', day: 'numeric', year: 'numeric' }) : null),
    fact(LA('Time played'), p.secs ? dur(p.secs) : null), fact(LA('Other rewinds'), num(d.earlier.length))),
  d.earlier.length ? el('div', { class: 'rw-earlier' }, ...d.earlier.map((r) => el('a', { href: `#/admin/rewinds/${r.id}` }, el('span', { text: r.kind === 'record' ? LA('Recording') : r.check || LA('Flagged by a player') }), verdictTag(r.verdict), el('span', { class: 'muted', text: ago(r.at / 1000) })))) : null);
}

// What their LuckPerms groups may do, each group's own permissions and then those of the groups it inherits from. A fly or
// bypass permission is often the whole answer to a flag.
function permsCard(d) {
  if (!d.groups?.length) return null;
  const title = LA('What their group can do');
  if (!d.perms) {
    return card(title, null, groupTags(d.groups), note(d.perms_need ? LA('To see each group’s LuckPerms permissions here, update the mod to version {needs} or newer.', { needs: d.perms_need })
      : LA('The server hasn’t sent this group’s permissions.')));
  }
  const rows = [], none = el('p', { class: 'adm-note', text: LA('No permission matches.'), hidden: '' });
  const parts = d.perms.map((g) => {
    const list = [...g.perms].sort((a, b) => (b.p === '*') - (a.p === '*') || a.p.localeCompare(b.p)).map((x) => {
      const li = el('li', { class: x.no ? 'rw-denied' : '' }, el('code', { text: x.p }), x.p === '*' ? el('span', { text: LA('everything') }) : null,
        x.no ? el('span', { text: LA('denied') }) : null, x.in ? el('span', { text: LA('only in {where}', { where: x.in }) }) : null);
      rows.push({ li, words: plain(`${x.p} ${x.in || ''}`) });
      return li;
    });
    const n = g.perms.length + (g.more || 0);
    return el('section', {}, el('h3', {}, groupTag(g), el('span', { class: 'card-sub', text: [g.own ? null : LA('inherited'), n ? LAn(n, '{n} permission', '{n} permissions') : LA('no permissions of its own')].filter(Boolean).join(', ') })),
      list.length ? el('ul', { dir: 'ltr' }, ...list) : null, g.more ? note(LA('and {n} more', { n: num(g.more) })) : null);
  });
  const search = rows.length > 12 ? el('input', { class: 'adm-input', type: 'search', placeholder: LA('Find a permission, like fly'), 'aria-label': LA('Find a permission'), autocomplete: 'off', spellcheck: 'false' }) : null;
  search?.addEventListener('input', () => {
    const q = plain(search.value.trim());
    for (const r of rows) r.li.hidden = !r.words.includes(q);
    for (const p of parts) p.hidden = !!q && !p.querySelector('li:not([hidden])');
    none.hidden = rows.some((r) => !r.li.hidden);
  });
  return card(title, LA('LuckPerms permissions, as they are now'), search, el('div', { class: 'rw-perms', tabindex: '0', role: 'region', 'aria-label': title }, ...parts, none));
}

function chatCard(d) {
  if (!d.chat.length) return null;
  return card(LA('Chat around then'), null, el('div', { class: 'rw-chat' }, ...d.chat.map((m) => el('div', { class: m.name === d.name ? 'rw-them' : '' }, el('time', { text: fmt(m.at / 1000, { hour: 'numeric', minute: '2-digit', second: '2-digit' }) }), el('strong', { text: m.name || '' }), ' ', m.text))));
}

async function showOne(root, id) {
  root.replaceChildren(el('div', { class: 'card empty', text: L('Loading…') }));
  let d;
  try { d = await api(`/api/moderation/rewind/${id}`); } catch {
    root.replaceChildren(el('a', { class: 'back', href: '#/admin/rewinds', text: LA('← All rewinds') }), el('div', { class: 'card empty', text: LA('That rewind is gone: it was deleted, or its time was up.') }));
    return;
  }
  if (location.hash !== `#/admin/rewinds/${id}`) return;
  document.title = `${d.name} · ${LA('Moderation')} · ${SITE}`;
  const host = el('div', { class: 'rw-host' }), left = el('div', { class: 'rw-col' }), right = el('div', { class: 'rw-col' });
  root.replaceChildren(el('a', { class: 'back', href: '#/admin/rewinds', text: LA('← All rewinds') }),
    el('header', { class: 'rw-top' }, headImg(d.name, 64), el('div', {}, el('div', { class: 'rw-title' }, el('h1', {}, el('a', { href: `#/player/${d.uuid}`, text: d.name, title: LA('Their page') })), groupTags(d.groups)), el('p', { text: headline(d) }))),
    host, el('div', { class: 'rw-cols' }, left, right));
  const perms = permsCard(d); // (made once: what's typed in its search stays when the recording is in)
  const rest = (proof) => {
    left.replaceChildren(...[reviewCard(root, d), flagsCard(d), chatCard(d)].filter(Boolean));
    right.replaceChildren(...[sideCard(d, proof), perms, playerCard(d)].filter(Boolean));
  };
  rest(null);
  if (!d.parts) {
    host.replaceChildren(el('div', { class: 'card empty rw-none', text: d.status === 'recording' ? LA('This is still being recorded or sent. It can be watched in a moment.') : LA('There’s no recording of this one. {why}', { why: d.why || '' }) }));
    if (d.status === 'recording') setTimeout(() => { if (location.hash === `#/admin/rewinds/${id}`) showOne(root, id).catch(() => {}); }, 4000);
    return;
  }
  const { mountRewind } = await import('/js/dashboard/rewind.js');
  if (location.hash !== `#/admin/rewinds/${id}`) return;
  const made = mountRewind(host, d);
  open = { seek() {}, destroy: () => made.then((m) => m.destroy()) }; // left before it has loaded
  const player = await made;
  if (location.hash !== `#/admin/rewinds/${id}`) return player.destroy();
  open = player;
  rest(player.evidence ?? null);
}

/* ---------- in and out ---------- */

async function refresh(root) {
  if (location.hash !== '#/admin/rewinds') return;
  view.data = await api('/api/moderation');
  view.at = Date.now();
  drawList(root);
}

function drawList(root) {
  root.replaceChildren(...[listCard(), recordCard(root), view.data.can.run ? settingsCard(root) : null].filter(Boolean));
}

let beat = 0;
export async function showRewinds(root, id = null) {
  leave();
  clearInterval(beat);
  if (id) return showOne(root, id);
  if (view.data) drawList(root); // what's known at once, then as it is now
  await refresh(root);
  // new flags come in by themselves, while nobody's in the middle of typing or changing something
  beat = setInterval(() => {
    if (location.hash !== '#/admin/rewinds') return clearInterval(beat);
    if (!document.hidden && !root.contains(document.activeElement)) refresh(root).catch(() => {});
  }, 15_000);
}
