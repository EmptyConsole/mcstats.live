// The Liveview tab for a server's visitors: whoever may see its pages and hasn't been let into Liveview itself, once the server's
// admins switched that on (Admin → Liveview; window.MCS.live_visitors). app.js loads this when the tab is opened.
//
// What they see is what the landing page shows of its server, and it's the same code (public/js/home/homelivedemo.js): the public
// locations, live for eight at a time and a copy of the world for the rest (GET /api/visit, src/live/demo.js). Here is what that
// needs from the page around it: who's on, what was just said and happened, and saying something oneself.
//
// Liveview itself is in English. What's around it is in the page's language, whose words for this are the landing page's.
import { mountDemo } from '/js/home/homelivedemo.js';

const NET_KEY = 'mcs-lv-backend:' + (window.MCS?.slug || ''); // as Liveview itself keeps it (liveview.js)
const NOW_MS = 5_000;

// tools: app.js's own { api, el, L, Ln, headImg, playerLink, lineParts, dur, clock, online() -> [{ name, uuid, start_ts }], shown() }.
// Returns false when there's nothing to see yet.
export async function mountVisit(host, tools) {
  const { api, el } = tools, server = window.MCS.name;
  const worlds = window.MCS.live_visitors || [];
  let backend = worlds[0] ?? '';
  try { const kept = localStorage.getItem(NET_KEY); if (worlds.includes(kept)) backend = kept; } catch { /* the first, then */ }
  const state = await api(`/api/visit${backend ? `?backend=${encodeURIComponent(backend)}` : ''}`);
  let pick = null;
  if (worlds.length > 1) {
    const names = new Map((window.MCS.backends || []).map((b) => [b.id, b.name]));
    pick = el('select', { class: 'bk-pick', 'aria-label': 'Server' }, ...worlds.map((id) => el('option', { value: id, text: names.get(id) || id || server })));
    pick.value = backend;
    pick.addEventListener('change', () => {
      try { localStorage.setItem(NET_KEY, pick.value); } catch { /* this page only */ }
      location.reload(); // one world is drawn on a page
    });
  }
  const head = el('div', { class: 'adm-top lv-top' }, el('h1', { class: 'page-title adm-title', text: 'Liveview' }), pick ? el('div', { class: 'lv-bar' }, el('label', { class: 'bk-pick-wrap' }, pick)) : null);
  if (!state.places?.length) {
    host.replaceChildren(head, el('div', { class: 'card lv-gate' }, el('h2', { text: 'Nothing to see right now' }),
      el('div', { class: 'lv-gate-text', text: `${server} isn’t connected, and there’s no copy of its world yet. Open this tab again later.` })));
    return false;
  }

  const words = await dictionary();
  const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  const L = (text, vars = {}) => (typeof words?.[text] === 'string' ? fill(words[text], vars) : tools.L(text, vars));
  const Ln = (n, one, many, vars = {}) => {
    const forms = words?.[many];
    if (!forms || typeof forms !== 'object') return tools.Ln(n, one, many, vars);
    return fill(forms[new Intl.PluralRules(window.MCS_I18N.lang).select(n)] ?? forms.other, { n, ...vars });
  };

  let me = null;
  const askMe = async () => { me = await api('/api/chat/me').catch(() => null); };
  const can = () => {
    if (me?.linked && (me.ign || me.admin)) return { state: 'ok', hint: L('Message {server} as {name}', { server, name: me.admin ? 'Admin' : me.ign }) };
    const why = !me || me.refused === 'signed_out' || (!me.email && !me.ign) ? L('To talk here, sign in to an mcstats account that’s linked to your Minecraft player on {server}.', { server })
      : me.refused === 'not_member' ? L('Your account isn’t part of {server} yet. Open its page, press Sign in, then link your Minecraft player.', { server })
        : me.refused || me.blocked ? L('An admin of {server} has turned chat off for this account.', { server })
          : !me.ign && !me.admin ? L('Your account isn’t linked to a Minecraft player on {server} yet. Its chat page says how.', { server }) : '';
    return { state: 'no', hint: L('The server isn’t connected right now'), why };
  };

  const latest = await api('/api/chat?limit=30').catch(() => ({ messages: [], max_id: 0 }));
  let maxId = latest.max_id ?? 0, feed = latest.messages.filter(happened);
  const seconds = () => Date.now() / 1000;
  const now = (chat) => {
    const players = tools.online().map((p) => ({ name: p.name, uuid: p.uuid, since: p.start_ts ?? seconds() }));
    return { online: players.length, players, feed, chat, now: seconds() };
  };
  const home = {
    api: '/api/visit', backend, L, Ln,
    data: { name: server, base: '', now: now(latest.messages) },
    head: (name, size) => tools.headImg(name, size), length: tools.dur, clock: tools.clock, lineParts: tools.lineParts,
    playerLink: (name, uuid) => tools.playerLink(el('a', { text: name }), uuid, name),
    chat: can, onNow: null,
    // -> what went wrong, or null
    async say(text) {
      if (text.startsWith('/')) return L('Commands don’t work here. Messages go to the game’s chat.');
      try {
        const res = await fetch('/api/chat/send', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ text }) });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) { askMe(); return r.error || L('Couldn’t send it. Try again.'); }
        setTimeout(refresh, 900); // it comes back through the server's own log
        return null;
      } catch { return L('Couldn’t send it. Try again.'); }
    },
  };
  let asking = false;
  async function refresh() {
    if (asking || document.hidden || !tools.shown()) return;
    asking = true;
    try {
      const r = await api(`/api/chat?since_id=${maxId}&limit=100`);
      maxId = Math.max(maxId, r.max_id ?? 0);
      feed = [...feed, ...r.messages.filter(happened)].slice(-30);
      home.data.now = now(r.messages);
      home.onNow?.(home.data.now);
    } catch { /* asked again in a moment */ } finally { asking = false; }
  }

  host.replaceChildren(head, el('div', { id: 'lv-demo' }));
  askMe();
  await mountDemo(home, state);
  setInterval(refresh, NOW_MS);
  setInterval(() => { if (tools.shown() && !document.hidden) askMe(); }, 60_000);
  return true;
}

// what goes under "Recent activity": all but talk
const happened = (m) => m.kind !== 'chat' && m.kind !== 'say';

// The landing page's own words in this page's language (public/i18n/home/<code>.js), or null when it's in English.
function dictionary() {
  const lang = window.MCS_I18N?.lang;
  if (!lang || lang === 'en') return null;
  return new Promise((done) => {
    const s = document.createElement('script');
    s.src = `/i18n/home/${lang}.js`;
    s.onload = () => done(window.MCS_HOME_I18N?.strings ?? null);
    s.onerror = () => done(null);
    document.head.append(s);
  });
}
