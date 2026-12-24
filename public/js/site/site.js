// The site's own pages: the landing page (/), joining a server (/join), making one (/new) and the mcstats
// account (/account), the account's own list of servers (/servers) and the mod's own page (/mod). Which one this is comes from <body data-page>. Talks to /api/site/* (src/site/site.js) and
// /api/account/* (src/accounts/account.js).
(() => {
  const page = document.body.dataset.page;
  const $ = (s, root = document) => root.querySelector(s);

  // ---- small helpers ----
  const h = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat().filter((x) => x != null && x !== false));
    return e;
  };
  async function api(path, body, { method } = {}) {
    const res = await fetch(path, {
      method: method || (body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(out.error || `Something went wrong (HTTP ${res.status}).`);
      err.status = res.status;
      err.field = out.field;
      throw err;
    }
    // just signed in: the site analytics counts this browser as signed in today (public/js/analytics/visit.js)
    if (path === '/api/account/login' || path === '/api/account/password') window.mcstatsVisit?.signedIn();
    return out;
  }
  const errorLine = () => h('p', { class: 'site-err', role: 'alert', hidden: true });
  const say = (line, msg) => { line.textContent = msg || ''; line.hidden = !msg; };
  const field = (label, input, note) => h('label', { class: 'site-field' }, h('span', { class: 'site-label', text: label }), input, note ? h('span', { class: 'site-hint', text: note }) : null);
  const input = (attrs) => h('input', { class: 'adm-input site-input', ...attrs });
  async function busy(btn, fn) {
    btn.disabled = true;
    try { return await fn(); } finally { btn.disabled = false; }
  }
  // /new's steps (STEPS there, src/site/site.js STEPS): a server's saved step reaching the last one means setup is done
  const SETUP_STEPS = 7;

  function copyButton(getText, label = 'Copy') {
    const b = h('button', { type: 'button', class: 'btn', text: label });
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(getText());
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Select and copy it';
      }
      setTimeout(() => { b.textContent = label; }, 2000);
    });
    return b;
  }
  const fmtTime = (ts) => new Date(ts * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

  // ---- theme switch (same as the stats page: dark by default, a choice is remembered) ----
  const toggle = $('#theme-toggle');
  if (toggle) {
    const sync = () => toggle.setAttribute('aria-checked', String(document.documentElement.dataset.theme === 'dark'));
    sync();
    toggle.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      const apply = () => {
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem('theme', next); } catch {}
        sync();
      };
      // the whole page cross-fades into the other theme (the home page's sky plays its own sunset or sunrise)
      if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply);
      else apply();
    });
  }

  const params = new URLSearchParams(location.search);
  const main = $('#site-main');

  // Who's signed in, their picture, and whether Google sign-in is set up: asked once per page, shared by the top
  // bar and the forms. Asked again (meAgain) after something changes them.
  let meP = null;
  const meNow = () => (meP ||= api('/api/account/me').catch(() => ({ email: null, picture: null, google: false })));
  const meAgain = () => { meP = null; return meNow(); };

  // An account's picture (src/accounts/picture.js): an image (a Minecraft head drawn pixel-sharp), or the first letter of its email.
  function pictureEl(pic, email, cls = 'acct-pic') {
    if (pic?.url) {
      const img = h('img', { class: `${cls}${pic.kind === 'minecraft' ? ' mc' : ''}`, src: pic.url, alt: '', decoding: 'async' });
      // a picture that won't load (Google's gone, say) leaves the letter behind
      img.addEventListener('error', () => {
        img.parentElement?.classList.remove('has-pic');
        img.replaceWith(h('span', { class: `${cls} letter`, text: (String(email || '').trim().charAt(0) || '?').toUpperCase() }));
      }, { once: true });
      return img;
    }
    return h('span', { class: `${cls} letter`, text: pic?.letter || (String(email || '').trim().charAt(0) || '?').toUpperCase() });
  }

  // "Continue with Google" (src/accounts/google.js): a plain link to the Worker, which sends the browser on to Google.
  const GOOGLE_G = '<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.96 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3 2.33C4.67 5.16 6.66 3.58 9 3.58z"/></svg>';
  const KEY_SVG = '<svg viewBox="0 0 18 12" aria-hidden="true" shape-rendering="crispEdges"><path d="M0 2h8v8H0zM2 4v4h4V4zM8 4h10v2H8zM12 6h2v2h-2zM16 6h2v4h-2z"/></svg>';
  const keyIcon = () => { const k = h('span', { class: 'acct-way-key', 'aria-hidden': 'true' }); k.innerHTML = KEY_SVG; return k; };
  function googleButton(href, text = 'Continue with Google') {
    const a = h('a', { class: 'btn g-btn', href }, h('span', { class: 'g-logo' }), h('span', { text }));
    a.querySelector('.g-logo').innerHTML = GOOGLE_G;
    return a;
  }
  const googleStart = (next, link = false) => {
    const q = new URLSearchParams({ ...(next && { next }), ...(link && { link: '1' }) });
    return `/api/account/google/start${q.size ? `?${q}` : ''}`;
  };

  // What came back from Google's screen (src/accounts/google.js puts it in ?google=), said in words. Taken off the address.
  const GOOGLE_SAYS = {
    linked: ['ok', 'Google is linked. You can sign in with it from now on.'],
    expired: ['err', 'That Google sign-in took too long, or was started in another tab. Try again.'],
    cancelled: ['err', 'Google sign-in was cancelled.'],
    failed: ['err', 'Google didn’t sign you in. Try again in a minute.'],
    busy: ['err', 'Too many tries. Wait a few minutes and try again.'],
    unverified: ['err', 'Google says that account’s email address isn’t verified, so it can’t be used for an mcstats.live account. Sign in with your email instead.'],
    other_google: ['err', 'The mcstats.live account with that email is linked to a different Google account. Sign in with that Google account, or with your password.'],
    taken: ['err', 'That Google account is already linked to another mcstats.live account. Sign in with it to use that account, or remove Google from it first.'],
  };
  const googleSaid = (() => {
    const said = GOOGLE_SAYS[params.get('google')] || null;
    if (params.has('google')) {
      const clean = new URL(location.href);
      clean.searchParams.delete('google');
      history.replaceState(null, '', clean);
    }
    return said;
  })();
  const googleNote = () => (googleSaid ? h('p', { class: `${googleSaid[0] === 'ok' ? 'site-ok' : 'site-err'} auth-note`, role: googleSaid[0] === 'ok' ? 'status' : 'alert', text: googleSaid[1] }) : null);

  // The link in a code email (src/accounts/email.js) leads to /account and ends in #email=…&code=…. Taken off the address at once, so
  // it isn't left in the history or copied along with the page's address. -> { email, code } or null
  const emailed = (() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    const email = hash.get('email'), code = hash.get('code');
    if (!email || !/^\d{8}$/.test(code || '')) return null;
    history.replaceState(null, '', location.pathname + location.search);
    return { email, code };
  })();

  // ---------------- /join ----------------
  // One form: the server's name (or its address) and, for a private server, its password. With no password it's a
  // public server, found by its name (no two public servers share one: src/core/directory.js publicNameTaken), or a private
  // one the signed-in account is a member of; with a password, the private server it's the password of (src/site/site.js
  // /join), a name before an address. If that finds nothing, the server at that address is asked whether this browser
  // may look already (joined with the password before: GET /<server>/api/can-view in src/index.js, as that cookie is
  // only sent there); if so it goes straight there. A private server and one that doesn't exist answer the same, so the form never says which private servers there are,
  // and nothing here shows a server's address. Sent here with ?server= (a private server's own address, a "join
  // again" link, the link an owner shares), the name is filled in and the password field has the focus.
  function joinPage() {
    const slugOf = (v) => v.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s_-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 32);

    // sent here by a join link that didn't let them in (src/accounts/joinlink.js): say so, once; the password still works
    const linkNote = {
      gone: 'That join link doesn’t work any more. Ask whoever sent it for a new one, or join with the server’s name and password.',
      wait: 'That join link was opened too many times from here. Wait a few minutes and open it again, or join with the server’s name and password.',
    }[params.get('link')];
    if (linkNote) {
      // gone from the address, so a reload or a shared address doesn't repeat it
      const clean = new URL(location.href);
      clean.searchParams.delete('link');
      history.replaceState(null, '', clean);
    }

    const given = params.get('server') || '';
    // Back: to the page before if it was one of ours, else home
    const cameFrom = (() => {
      try { return document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1; } catch { return false; }
    })();
    const back = h('a', { class: 'btn join-back', href: '/' }, h('span', { class: 'join-back-arrow', 'aria-hidden': 'true' }), h('span', { text: cameFrom ? 'Back' : 'Home' }));
    back.firstChild.innerHTML = '<svg width="10" height="10" viewBox="0 0 5 5" shape-rendering="crispEdges" fill="currentColor"><path d="M2 0h1v1H2zM1 1h1v1H1zM0 2h5v1H0zM1 3h1v1H1zM2 4h1v1H2z"/></svg>';
    back.addEventListener('click', (e) => { if (cameFrom) { e.preventDefault(); history.back(); } });

    // whether this browser can see the server at that address already: its address if so
    async function canView(slug) {
      if (!slug) return null;
      try {
        const res = await fetch(`/${encodeURIComponent(slug)}/api/can-view`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        return res.ok ? localPath((await res.json()).url) : null;
      } catch {
        return null;
      }
    }

    const err = errorLine();
    // the name doubles as the username a password manager files the password under
    const name = input({ name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'next', value: given });
    const pass = input({ name: 'password', type: 'password', autocomplete: 'current-password', enterkeyhint: 'go' });
    const go = h('button', { type: 'submit', class: 'btn btn-primary site-go', text: 'View stats' });
    const passField = h('label', { class: 'site-field' },
      h('span', { class: 'site-label', text: 'Password' }),
      h('span', { class: 'site-hint join-pass-note', text: 'Public servers have no password: leave it empty.' }),
      pass);
    const form = h('form', { class: 'site-form', novalidate: true }, field('Server name', name), passField, go, err);
    name.addEventListener('input', () => say(err, ''));
    pass.addEventListener('input', () => say(err, ''));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const typed = name.value.trim();
      if (!typed) { say(err, 'Type the name of the server you want to see.'); name.focus(); return; }
      say(err, '');
      busy(go, async () => {
        go.textContent = 'Checking…';
        try {
          const r = await api('/api/site/join', { server: typed, password: pass.value });
          await window.mcsTrack?.('server_join', { method: pass.value ? 'password' : 'no_password' });
          location.assign(localPath(r.url) || '/');
        } catch (x) {
          // let in already at that address (joined with its password before, from this browser): no password needed
          const open = x.status === 401 && await canView(slugOf(typed));
          if (open) {
            await window.mcsTrack?.('server_join', { method: 'no_password' });
            location.assign(open);
            return;
          }
          go.textContent = 'View stats';
          say(err, x.message);
          if (x.field === 'password' && pass.value) pass.select();
          else (pass.value ? name : pass).focus();
        }
      });
    });

    // members (an invited admin, say) get in with their mcstats account instead of the password
    const members = h('p', { class: 'site-hint site-more', hidden: true }, 'Did the owner add you by email? ',
      h('a', { href: `/account?${new URLSearchParams({ next: `/join${given ? `?${new URLSearchParams({ server: given })}` : ''}` })}`, text: 'Sign in to your mcstats account' }),
      ', then type the server’s name here with no password.');
    meNow().then((me) => { members.hidden = !!me.email; });

    const card = h('section', { class: 'card site-card join-card' },
      h('h1', { class: 'site-title', text: 'View a linked server' }),
      linkNote ? h('p', { class: 'site-err join-note', role: 'alert', text: linkNote }) : null,
      h('p', { class: 'site-sub', text: 'Type the server’s name to see its players, chat and fights. Have a join link? Just open it.' }),
      form, members);
    main.replaceChildren(h('div', { class: 'join-stage' }, back, card));
    (given ? pass : name).focus();
    // sent here with a server's address: if this browser can see it after all (a member, say), it goes on in
    if (given) canView(slugOf(given)).then((open) => { if (open && !pass.value) location.replace(open); });
  }

  // ---------------- signing in to an mcstats account (/account, and the first step of /new) ----------------

  // A page of this site to go on to after signing in (never another site's address).
  const localPath = (v) => (typeof v === 'string' && /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%#]{0,200}$/.test(v) ? v : null);

  // The forms: sign in with a password; or prove the email with a code and choose a password, which is both
  // how an account is made and how a forgotten password is replaced. done(email) runs once signed in.
  //   next   where the link in the code email should lead on to
  //   start  { email, code } from that link: opens on choosing a password
  //   fixed  an email that's signed in already (an account made with Google): only "set a password" for it
  //   to     the name of the server `next` is a page of, as a promise: the button then says "Continue to <name>"
  // Signing in and making an account also offer Google, when the site has it set up (src/accounts/google.js).
  const MISMATCH = 'The two passwords aren’t the same.';
  function authForms({ next, start, done, fixed, to = null }) {
    const goesTo = (btn) => { to?.then((name) => { if (name && !btn.disabled) btn.textContent = `Continue to ${name}`; }); return btn; };
    const err = errorLine();
    const box = h('div', { class: 'auth' });
    let address = fixed || start?.email || '';
    // filled in once /api/account/me says whether Google is set up
    const google = h('div', { class: 'auth-google', hidden: true });
    meNow().then((me) => {
      if (!me.google || fixed) return;
      google.replaceChildren(googleButton(googleStart(next || (page === 'account' ? null : location.pathname + location.search))),
        h('p', { class: 'auth-or' }, h('span', { text: 'or with your email' })));
      google.hidden = false;
    });

    const passwordField = (auto) => {
      const pw = input({ type: 'password', autocomplete: auto, required: true, minlength: auto === 'new-password' ? '8' : null, maxlength: '200' });
      const show = h('input', { type: 'checkbox' });
      show.addEventListener('change', () => { pw.type = show.checked ? 'text' : 'password'; });
      return { pw, show: h('label', { class: 'site-check auth-show' }, show, 'Show password') };
    };
    const link = (text, fn) => h('button', { type: 'button', class: 'auth-link', text, onclick: () => { say(err, ''); fn(); } });
    const draw = (title, form, ...links) => {
      const withGoogle = !fixed && !form.dataset.noGoogle;
      box.replaceChildren(...[title && h('h2', { class: 'site-h2 auth-title', text: title }), withGoogle && google, form, err,
        links.length && h('p', { class: 'auth-links' }, ...links)].filter(Boolean));
      const first = [...form.querySelectorAll('input')].find((i) => !i.value && !i.readOnly && i.type !== 'checkbox');
      if (first) first.focus();
    };
    const submit = (form, btn, fn) => form.addEventListener('submit', (e) => {
      e.preventDefault();
      say(err, '');
      busy(btn, async () => {
        try { await fn(); } catch (x) { say(err, x.message); }
      });
    });

    function signIn() {
      const email = input({ type: 'email', name: 'email', autocomplete: 'username', required: true, value: address });
      const { pw, show } = passwordField('current-password');
      const go = goesTo(h('button', { type: 'submit', class: 'btn btn-primary site-go', text: 'Sign in' }));
      const form = h('form', { class: 'site-form' }, field('Email', email), field('Password', pw), show, go);
      email.addEventListener('input', () => { address = email.value; });
      submit(form, go, async () => {
        const r = await api('/api/account/login', { email: email.value, password: pw.value }).catch((x) => { pw.select(); throw x; });
        await window.mcsTrack?.('login', { method: 'password' });
        await done(r.email);
      });
      draw(null, form, link('Create an account', () => askCode('create')), link('Forgot password?', () => askCode('forgot')));
    }

    // what: 'create' | 'forgot' | 'set'. The same thing happens every way; only the words differ.
    function askCode(what) {
      const email = input({ type: 'email', name: 'email', autocomplete: 'username', required: true, value: address, readonly: !!fixed });
      const go = h('button', { type: 'submit', class: fixed ? 'btn site-go' : 'btn btn-primary site-go', text: 'Email me a code' });
      const form = h('form', { class: 'site-form' },
        field('Email', email, what === 'create' ? 'We’ll email a code, to check the address is yours.' : 'We’ll email a code that lets you set a new password.'), go);
      if (what !== 'create') form.dataset.noGoogle = '1';
      submit(form, go, async () => {
        await api('/api/account/code', { email: email.value, ...(next && { next }) });
        address = email.value.trim();
        choose(what);
      });
      if (fixed) return draw(null, form);
      draw(what === 'create' ? 'Create an account' : 'Forgot password', form, link('Back to sign in', signIn));
    }

    function choose(what, code = '') {
      const email = input({ type: 'email', name: 'email', autocomplete: 'username', readonly: true, value: address });
      const codeIn = input({ name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9 ]{8,9}', maxlength: '9', placeholder: '12345678', required: true, value: code });
      const { pw, show } = passwordField('new-password');
      // typed twice, so a slip of the finger isn't the password
      const again = input({ type: 'password', autocomplete: 'new-password', required: true, maxlength: '200' });
      show.querySelector('input').addEventListener('change', () => { again.type = pw.type; });
      const go = h('button', { type: 'submit', class: 'btn btn-primary site-go', text: what === 'create' ? 'Create account' : what === 'set' ? 'Set password' : 'Save and sign in' });
      const form = h('form', { class: 'site-form', 'data-no-google': what === 'create' ? null : '1' },
        field('Email', email),
        field('The 8-digit code we emailed you', codeIn, code ? null : 'Or open the link in the email. Both work for 10 minutes.'),
        field(what === 'create' ? 'Choose a password' : 'New password', pw, 'At least 8 characters. A few words in a row is a good one.'),
        field('The password again', again), show, go);
      submit(form, go, async () => {
        if (pw.value !== again.value) { again.select(); throw new Error(MISMATCH); }
        const r = await api('/api/account/password', { email: address, code: codeIn.value, password: pw.value, confirm: again.value })
          .catch((x) => { (x.field === 'code' ? codeIn : x.field === 'confirm' ? again : pw).select(); throw x; });
        await window.mcsTrack?.(r.created ? 'sign_up' : 'password_reset', { method: what === 'link' ? 'email_link' : 'email_code' });
        await done(r.email);
      });
      if (fixed) return draw(null, form, link('Send a new code', () => askCode('set')));
      draw(what === 'create' ? 'Create an account' : what === 'forgot' ? 'Forgot password' : null, form,
        link('Send a new code', () => askCode(what === 'link' ? 'forgot' : what)), link('Back to sign in', signIn));
    }

    if (fixed) askCode('set');
    else if (start) choose('link', start.code);
    else signIn();
    return box;
  }

  async function accountPage() {
    const next = localPath(params.get('next'));
    const me = emailed ? { email: null } : await meNow();
    // the server they're on their way to, if this browser may see it: its name comes from the site, never from the link
    const toSlug = next?.match(/^\/([a-z0-9-]{3,32})(?=[/?#]|$)/)?.[1];
    const to = toSlug && !me.email
      ? fetch(`/${toSlug}/api/can-view`, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).then((r) => r?.name || null).catch(() => null) : null;
    if (!me.email) {
      main.replaceChildren(h('section', { class: 'card site-card' },
        h('h1', { class: 'site-title', text: emailed ? 'Choose a password' : 'Sign in' }),
        h('p', { class: 'site-sub', text: emailed ? `For the mcstats account of ${emailed.email}.` : 'One mcstats account for every server you’re part of, and for making your own.' }),
        googleNote(),
        authForms({ next, start: emailed, to, done: () => location.assign(next || '/account') })));
      return;
    }
    if (next && !googleSaid) { location.replace(next); return; }

    const [site, pic] = await Promise.all([
      api('/api/site/me').catch(() => ({ servers: [] })),
      api('/api/account/picture').catch(() => null),
    ]);
    const made = (site.servers || []).map((s) => h('li', {},
      h('a', { href: `/${s.slug}`, text: s.name }), ' · ', h('a', { class: 'site-hint', href: `/new?server=${s.slug}`, text: s.step < SETUP_STEPS ? `finish setting up (step ${s.step} of ${SETUP_STEPS})` : 'setup' })));

    const out = (path, text) => h('button', { type: 'button', class: 'btn', text, onclick: async () => { await api(path, {}).catch(() => {}); location.assign('/'); } });
    const face = h('div', { class: 'acct-face' }, pictureEl(me.picture, me.email, 'acct-face-pic'));

    main.replaceChildren(h('section', { class: 'card site-card acct-page' },
      h('div', { class: 'acct-head' }, face, h('div', {},
        h('h1', { class: 'site-title', text: 'Your account' }),
        h('p', { class: 'site-sub', text: `Signed in as ${me.email}` }))),
      googleNote(),
      h('h2', { class: 'site-h2', text: 'Your servers' }),
      h('p', { class: 'site-sub', text: 'Every server you’ve made, joined or added, with who’s on and your role in each.' }),
      h('div', { class: 'site-row' }, h('a', { class: 'btn btn-primary', href: '/servers', text: 'Open your servers' }),
        h('a', { class: 'btn', href: '/new?fresh=1', text: 'Link a server' }), h('a', { class: 'btn', href: '/join', text: 'View a linked server' })),
      made.length ? h('h2', { class: 'site-h2', text: 'Setting up the ones you made' }) : null,
      made.length ? h('ul', { class: 'wiz-mine' }, made) : null,
      linkSection(),
      pic ? pictureSection(me, pic, (p) => { face.replaceChildren(pictureEl(p, me.email, 'acct-face-pic')); markAccount(me.email, p); }) : null,
      h('h2', { class: 'site-h2', text: 'Ways to sign in' }),
      signInWays(me, pic),
      h('h2', { class: 'site-h2', text: 'Sign out' }),
      h('p', { class: 'site-sub', text: '“Everywhere” also signs out your other browsers and devices.' }),
      h('div', { class: 'site-row' }, out('/api/account/logout', 'Sign out'), out('/api/account/logout-all', 'Sign out everywhere'))));
  }

  // The Minecraft player this account is on each of its servers, and the ones it can link one on: linking is done on that
  // server's own Chat log, which this leads to (src/accounts/chatlink.js).
  function linkSection() {
    const box = h('div', {}, h('p', { class: 'site-hint', text: 'Loading…' }));
    api('/api/site/mine').then(({ servers }) => {
      const rows = servers.filter((s) => s.player || s.linking);
      const row = (s) => h('li', { class: 'acct-way' },
        s.player ? h('img', { class: 'acct-link-head', src: `/api/discord/head/${s.player.uuid.replace(/-/g, '')}.png?${new URLSearchParams({ n: s.player.name })}`, alt: '', width: '28', height: '28' }) : null,
        h('span', { class: 'acct-way-text' }, h('b', { text: s.name }), h('span', { class: 'site-hint', text: s.player ? `Linked as ${s.player.name}` : 'Not linked yet' })),
        h('a', { class: s.player ? 'btn' : 'btn btn-primary', href: `/${s.slug}#/chat${s.player ? '' : '/link'}`, text: s.player ? 'Open its chat' : 'Link your player' }));
      box.replaceChildren(rows.length ? h('ul', { class: 'acct-ways acct-links' }, rows.map(row))
        : h('p', { class: 'site-hint', text: 'None of your servers let players link themselves yet. Their admins can switch that on, on Admin → Chat and deaths.' }));
    }).catch(() => box.replaceChildren(h('p', { class: 'site-hint', text: 'Your servers couldn’t be read just now.' })));
    return h('div', { id: 'link' }, h('h2', { class: 'site-h2', text: 'Your Minecraft player' }),
      h('p', { class: 'site-sub', text: 'Link your Minecraft account on a server, and you can chat in its game from this site.' }), box);
  }

  // The account's picture (src/accounts/picture.js): one tile per choice, Automatic first, then upload or remove one.
  // changed(picture) redraws the picture at the top of the page and in the bar.
  function pictureSection(me, first, changed) {
    const box = h('div', { class: 'pic-box' });
    const err = errorLine();
    let state = first;
    const LABEL = { google: 'Google', upload: 'Uploaded', letter: 'Letter' };

    const choose = (choice) => busyAll(() => api('/api/account/picture', { choice }));
    // every tile and button waits while one change is on its way
    async function busyAll(fn) {
      say(err, '');
      for (const b of box.querySelectorAll('button')) b.disabled = true;
      try {
        state = await fn();
        changed(state.picture);
      } catch (x) {
        say(err, x.message);
      }
      draw();
    }

    function tile(choice, pic, label, sub) {
      const on = state.choice === choice;
      return h('button', { type: 'button', class: 'pic-opt', role: 'radio', 'aria-checked': String(on), title: sub || label, onclick: () => { if (!on) choose(choice); } },
        h('span', { class: 'pic-slot' }, pictureEl(pic, me.email, 'pic-img')),
        h('span', { class: 'pic-name', text: label }),
        sub ? h('span', { class: 'pic-sub', text: sub }) : null);
    }

    // made square and small here (256×256 at most), so what's sent is a few KB whatever was picked
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true });
    file.addEventListener('change', () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      busyAll(async () => {
        const blob = await squareImage(f, state.max_upload || 200 * 1024);
        const res = await fetch('/api/account/picture/upload', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': blob.type, Accept: 'application/json' }, body: blob });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `The picture couldn’t be saved (HTTP ${res.status}).`);
        return body;
      });
    });

    function draw() {
      const heads = state.options.filter((o) => o.kind === 'minecraft');
      const auto = tile('auto', state.choice === 'auto' ? state.picture : autoPicture(state), 'Automatic', heads.length ? 'Minecraft head' : state.google.picture ? 'Google picture'
        : state.options.some((o) => o.kind === 'upload') ? 'Your upload' : 'First letter');
      const tiles = state.options.map((o) => tile(o.choice, o, o.kind === 'minecraft' ? o.name : LABEL[o.kind],
        o.kind === 'minecraft' ? `on ${o.servers.join(', ')}` : null));
      const uploaded = state.options.some((o) => o.kind === 'upload');
      box.replaceChildren(
        h('div', { class: 'pic-grid', role: 'radiogroup', 'aria-label': 'Account picture' }, auto, ...tiles),
        h('div', { class: 'site-row' },
          h('button', { type: 'button', class: 'btn', text: uploaded ? 'Upload another' : 'Upload a picture', onclick: () => file.click() }),
          uploaded ? h('button', { type: 'button', class: 'btn btn-quiet', text: 'Remove the uploaded one', onclick: () => busyAll(() => api('/api/account/picture/remove', {})) }) : null,
          file),
        err,
        ...(heads.length ? [] : [h('p', { class: 'site-hint pic-hint' },
          'To use your Minecraft head, connect your player: on a server that has mcstats, type ', h('code', { text: '/mcstats connect' }),
          ' in game and enter this email, then click Connect above that server’s Chat log on this site.')]));
    }
    draw();
    return h('div', {}, h('h2', { class: 'site-h2', text: 'Picture' }),
      h('p', { class: 'site-sub', text: 'Shown at the top of every page, only to you. Automatic uses your Minecraft head when you’ve connected a player, then your Google picture.' }),
      box);
  }

  // What Automatic would show, from the options (the server says it when Automatic is the choice).
  function autoPicture(state) {
    return state.options.find((o) => o.kind === 'minecraft') || state.options.find((o) => o.kind === 'google')
      || state.options.find((o) => o.kind === 'upload') || state.options.find((o) => o.kind === 'letter');
  }

  // A picked image, cropped to its middle square and made 256×256 (or smaller, if it was): WebP where the browser
  // can make it, else PNG, else JPEG if that's still too big.
  async function squareImage(f, max) {
    if (f.size > 20 * 1024 * 1024) throw new Error('That file is too big. Pick a picture under 20 MB.');
    let bmp;
    try { bmp = await createImageBitmap(f); } catch { throw new Error('That file isn’t a picture this browser can open.'); }
    const side = Math.min(bmp.width, bmp.height);
    const size = Math.min(256, side);
    const canvas = h('canvas', { width: size, height: size });
    const g = canvas.getContext('2d');
    // a small picture (pixel art, a skin's face) stays sharp instead of blurring
    g.imageSmoothingEnabled = side > size * 2;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
    bmp.close?.();
    const make = (type, q) => new Promise((ok) => canvas.toBlob(ok, type, q));
    for (const [type, q] of [['image/webp', 0.9], ['image/png'], ['image/jpeg', 0.85], ['image/jpeg', 0.7]]) {
      const blob = await make(type, q);
      // a browser that can't make WebP makes a PNG instead, which is fine
      if (blob && blob.size <= max && /^image\/(png|webp|jpeg)$/.test(blob.type)) return blob;
    }
    throw new Error('That picture couldn’t be made small enough. Try another.');
  }

  // Google and the password: link or remove Google, change the password, or set one (an account made with Google).
  function signInWays(me, pic) {
    const box = h('div', { class: 'acct-ways' });
    const hasPassword = pic ? pic.password : true;
    const g = pic?.google;

    if (g?.linked || g?.ready) {
      const err = errorLine();
      const row = h('div', { class: 'acct-way' },
        h('span', { class: 'g-logo', 'aria-hidden': 'true' }),
        h('div', { class: 'acct-way-text' },
          h('b', { text: 'Google' }),
          h('span', { class: 'site-hint', text: g.linked ? (g.email ? `Signed in with ${g.email}` : 'Linked') : 'Not linked' })));
      row.querySelector('.g-logo').innerHTML = GOOGLE_G;
      if (g.linked) {
        const unlink = h('button', { type: 'button', class: 'btn', text: 'Remove' });
        if (!hasPassword) {
          unlink.disabled = true;
          unlink.title = 'Set a password first, so you can still sign in without Google.';
        }
        unlink.addEventListener('click', () => {
          if (!confirm('Remove Google from your account? You’ll sign in with your email and password.')) return;
          busy(unlink, async () => {
            try {
              await api('/api/account/google/unlink', {});
              location.reload();
            } catch (x) { say(err, x.message); }
          });
        });
        row.append(unlink);
      } else if (g.ready) {
        row.append(googleButton(googleStart('/account', true), 'Link Google'));
      }
      box.append(row, err);
    }

    if (!hasPassword) {
      // no password: set one with an emailed code (the same as "Forgot password", which proves the address again)
      box.append(h('div', { class: 'acct-way' },
        keyIcon(),
        h('div', { class: 'acct-way-text' }, h('b', { text: 'Password' }), h('span', { class: 'site-hint', text: 'None yet. You sign in with Google.' }))));
      const setBtn = h('button', { type: 'button', class: 'btn', text: 'Set a password' });
      const holder = h('div', { class: 'acct-set' }, h('p', { class: 'site-sub', text: 'Set one to sign in with your email too, and to be able to remove Google later.' }), setBtn);
      setBtn.addEventListener('click', () => holder.replaceChildren(authForms({ fixed: me.email, done: () => location.reload() })));
      box.append(holder);
      return box;
    }

    const err = errorLine();
    const ok = h('p', { class: 'site-ok', role: 'status', hidden: true, text: 'Password changed. Your other devices were signed out.' });
    const user = input({ type: 'email', autocomplete: 'username', readonly: true, value: me.email, hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
    const current = input({ type: 'password', autocomplete: 'current-password', required: true, maxlength: '200' });
    const fresh = input({ type: 'password', autocomplete: 'new-password', required: true, minlength: '8', maxlength: '200' });
    const again = input({ type: 'password', autocomplete: 'new-password', required: true, maxlength: '200' });
    const save = h('button', { type: 'submit', class: 'btn', text: 'Change password' });
    const change = h('form', { class: 'site-form' }, user, field('Current password', current), field('New password', fresh, 'At least 8 characters.'),
      field('The new password again', again), save, err, ok);
    change.addEventListener('submit', (e) => {
      e.preventDefault();
      say(err, '');
      ok.hidden = true;
      if (fresh.value !== again.value) { say(err, MISMATCH); again.select(); return; }
      busy(save, async () => {
        try {
          await api('/api/account/change', { current: current.value, password: fresh.value, confirm: again.value });
          current.value = fresh.value = again.value = '';
          ok.hidden = false;
        } catch (x) {
          say(err, x.message);
          (x.field === 'current' ? current : x.field === 'confirm' ? again : fresh).select();
        }
      });
    });
    box.append(h('div', { class: 'acct-way' },
      keyIcon(),
      h('div', { class: 'acct-way-text' }, h('b', { text: 'Password' }), h('span', { class: 'site-hint', text: 'Your email and password' }))),
    h('details', { class: 'site-more acct-change' }, h('summary', { text: 'Change password' }), change));
    return box;
  }

  // ---------------- /servers: the account's own list ----------------
  // Each row: the server (a link to it), your role there, who's on now, and Remove, the one you went into last
  // first. Remove is leaving the server (src/accounts/closing.js): the last one on it is asked first, since that closes it
  // and it's deleted a week later; until then it's under "Closing", with Keep it. Who's on is asked for again
  // every minute.
  const ROLE = {
    owner: ['Owner', 'You made this server.'],
    admin: ['Admin', 'You can use its Admin page.'],
    member: ['Member', 'Signed in here: you can chat from the website.'],
    super: ['Site admin', 'You run mcstats.live, so you can do everything here.'],
    viewer: ['Joined', 'You joined with the server’s password. Sign in on its page to chat.'],
    visitor: ['Visitor', 'A public server you added. Sign in on its page to chat.'],
    none: ['No access', 'You can’t see this server right now.'],
  };
  const roleOf = (s) => (s.role && ROLE[s.role] ? s.role : s.super ? 'super' : s.access === false ? 'none' : s.viewer ? 'viewer' : s.public ? 'visitor' : 'none');
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  // the same player heads the stats page uses (minotar, then mc-heads if that fails), drawn at a whole multiple
  const playerHead = (name) => {
    const img = h('img', { class: 'my-head', src: `https://minotar.net/helm/${encodeURIComponent(name)}/32`, alt: '', width: '16', height: '16', loading: 'lazy', title: name });
    img.addEventListener('error', () => { if (!img.dataset.retry) { img.dataset.retry = '1'; img.src = `https://mc-heads.net/avatar/${encodeURIComponent(name)}/32`; } });
    return img;
  };

  function onlineCell(s) {
    if (s.access == null) return h('div', { class: 'my-online' }, h('span', { class: 'my-status' }, h('span', { class: 'my-dot' }), 'Couldn’t load it'));
    if (!s.access) {
      return h('div', { class: 'my-online' },
        h('span', { class: 'my-status' }, h('span', { class: 'my-dot' }), 'Can’t see it now'),
        h('a', { class: 'my-again', href: `/join?server=${encodeURIComponent(s.slug)}`, text: 'Join again' }));
    }
    const text = s.status === 'up' ? (s.online ? `${s.online}${s.max ? ` / ${s.max}` : ''} online` : 'Nobody on')
      : s.status === 'down' ? 'Offline' : s.status === 'paused' ? 'Paused' : 'No status yet';
    const title = s.status === 'unknown' ? 'The server hasn’t been checked lately: it has no address set, or the mod isn’t sending.' : null;
    const heads = (s.players || []).map(playerHead);
    return h('div', { class: 'my-online' },
      h('span', { class: 'my-status', title, 'data-state': s.status }, h('span', { class: 'my-dot' }), text),
      heads.length ? h('span', { class: 'my-heads', 'aria-label': `On now: ${s.players.join(', ')}${s.more ? ` and ${plural(s.more, 'other', 'others')}` : ''}` },
        ...heads, s.more ? h('span', { class: 'my-more', text: `+${s.more}` }) : null) : null);
  }

  // "3 hours ago", "2 days ago": when a server was last opened, roughly
  const ago = (ts) => {
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 3600) return 'just now';
    if (s < 86400) return plural(Math.floor(s / 3600), 'hour', 'hours') + ' ago';
    if (s < 60 * 86400) return plural(Math.floor(s / 86400), 'day', 'days') + ' ago';
    return plural(Math.floor(s / (30 * 86400)), 'month', 'months') + ' ago';
  };
  const dayOf = (ts) => new Date(ts * 1000).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  async function serversPage() {
    const me = emailed ? { email: null } : await meNow();
    if (!me.email) {
      main.replaceChildren(h('section', { class: 'card site-card' },
        h('h1', { class: 'site-title', text: 'Your servers' }),
        h('p', { class: 'site-sub', text: 'Sign in to see the servers you’ve made, joined or added, all in one place.' }),
        authForms({ next: '/servers', start: emailed, done: () => location.assign('/servers') })));
      return;
    }
    const err = errorLine();
    const list = h('ol', { class: 'my-list', 'aria-label': 'Your servers' });
    const empty = h('div', { class: 'my-empty', hidden: true },
      h('p', { class: 'site-sub', text: 'Nothing here yet. Servers you make or join show up by themselves, and every server’s page has a Save button at the top.' }));
    // the servers you closed, until they're deleted
    const closingList = h('ol', { class: 'my-list', 'aria-label': 'Servers you closed' });
    const closing = h('div', { class: 'my-closing', hidden: true },
      h('p', { class: 'site-label', text: 'Closing' }), closingList);
    const rows = new Map(); // slug -> { li, name, meta, online, remove }

    // ---- one row ----
    function fill(r, s) {
      const role = roleOf(s);
      r.name.textContent = s.name;
      r.name.href = `/${s.slug}`;
      // (replaceChildren writes a null out as text, so the parts that may be missing are filtered first)
      r.meta.replaceChildren(...[
        h('span', { class: `my-role my-role-${role}`, text: ROLE[role][0], title: ROLE[role][1] }),
        h('span', { class: 'my-slug', text: `/${s.slug}` }),
        s.opened_at ? h('span', { text: `Opened ${ago(s.opened_at)}` }) : null,
        s.owner && s.step != null && s.step < SETUP_STEPS ? h('a', { class: 'my-setup', href: `/new?server=${encodeURIComponent(s.slug)}`, text: `Finish setting up (step ${s.step} of ${SETUP_STEPS})` }) : null,
        s.owner && s.step >= SETUP_STEPS ? h('a', { class: 'my-setup', href: `/new?server=${encodeURIComponent(s.slug)}&step=${SETUP_STEPS}`, text: 'Setup' }) : null,
      ].filter(Boolean));
      const cell = onlineCell(s);
      r.online.replaceWith(cell);
      r.online = cell;
      // what Remove does depends on who you are there: with a role, it's leaving
      const leaves = !!s.role;
      r.remove.title = leaves ? `Leave ${s.name}: you stop being ${s.role === 'owner' ? 'an owner' : `a${s.role === 'admin' ? 'n admin' : ' member'}`} there, and it comes off this list` : 'Take it off this list';
      r.remove.setAttribute('aria-label', leaves ? `Leave ${s.name}` : `Remove ${s.name} from your servers`);
    }

    function makeRow(s) {
      const li = h('li', { class: 'my-row', 'data-slug': s.slug });
      const name = h('a', { class: 'my-name' });
      const meta = h('div', { class: 'my-meta' });
      const online = h('div', { class: 'my-online' });
      // two clicks: the first asks, in red, for a few seconds
      const remove = h('button', { type: 'button', class: 'btn btn-quiet my-remove', text: 'Remove' });
      let armed = 0;
      const disarm = () => { clearTimeout(armed); armed = 0; remove.classList.remove('armed'); remove.textContent = 'Remove'; };
      const gone = () => {
        const next = li.nextElementSibling?.querySelector('.my-remove') || li.previousElementSibling?.querySelector('.my-remove');
        li.remove();
        rows.delete(s.slug);
        empty.hidden = rows.size > 0;
        next?.focus();
      };
      remove.addEventListener('click', async () => {
        if (!armed) {
          remove.classList.add('armed');
          remove.textContent = 'Remove?';
          armed = setTimeout(disarm, 3000);
          return;
        }
        disarm();
        remove.disabled = true;
        say(err, '');
        try {
          let r = await api('/api/site/mine/remove', { server: s.slug });
          // the last one on it: removing it closes the server, so they're asked first
          if (r.confirm === 'close') {
            const sure = confirm(`You’re the last person on ${r.name}.\n\n`
              + `Removing it will disconnect the server: its page, join link and mod key stop working now, and the Discord bot stops answering for it.\n\n`
              + `On ${dayOf(r.deletes_at)} it’s deleted for good, with everything it recorded (playtime, chat, deaths…), and the address /${r.slug} is free for someone else. Until then you can undo this here.\n\n`
              + `Remove it and disconnect the server?`);
            if (!sure) { remove.disabled = false; remove.focus(); return; }
            r = await api('/api/site/mine/remove', { server: s.slug, close: true });
          }
          gone();
          if (r.closed) load();
        } catch (x) {
          say(err, x.message);
          remove.disabled = false;
        }
      });
      li.append(h('div', { class: 'my-main' }, name, meta), online, remove);
      const r = { li, name, meta, online, remove };
      fill(r, s);
      return r;
    }

    function closingRow(c) {
      const keep = h('button', { type: 'button', class: 'btn my-remove', text: 'Keep it', title: `Open ${c.name} again, as you were` });
      keep.addEventListener('click', async () => {
        keep.disabled = true;
        say(err, '');
        try {
          await api('/api/site/mine/reopen', { server: c.slug });
          await load();
        } catch (x) {
          say(err, x.message);
          keep.disabled = false;
        }
      });
      return h('li', { class: 'my-row' },
        h('div', { class: 'my-main' },
          h('span', { class: 'my-name', text: c.name }),
          h('div', { class: 'my-meta' },
            h('span', { class: 'my-slug', text: `/${c.slug}` }),
            h('span', { class: 'my-gone', text: `Disconnected. Deleted on ${dayOf(c.deletes_at)}` }))),
        keep);
    }

    // ---- loading, and again every minute for who's on ----
    async function load() {
      let r;
      try {
        r = await api('/api/site/mine');
      } catch (x) {
        say(err, x.message);
        return;
      }
      const seen = new Set();
      for (const s of r.servers) {
        seen.add(s.slug);
        const row = rows.get(s.slug);
        if (row) fill(row, s);
        else rows.set(s.slug, makeRow(s));
      }
      for (const [slug, row] of rows) if (!seen.has(slug)) { row.li.remove(); rows.delete(slug); }
      // the one opened last first, as the server sends them
      for (const s of r.servers) list.append(rows.get(s.slug).li);
      empty.hidden = rows.size > 0;
      closingList.replaceChildren(...(r.closing || []).map(closingRow));
      closing.hidden = !(r.closing || []).length;
    }

    main.replaceChildren(h('section', { class: 'card site-card my-page' },
      h('h1', { class: 'site-title', text: 'Your servers' }),
      h('p', { class: 'site-sub', text: 'The servers you’ve made, joined or added, the one you opened last at the top.' }),
      list, empty, closing, err,
      h('p', { class: 'site-hint my-note' },
        'Removing a server means leaving it: you stop being its owner, admin or member, and it comes off this list. ',
        'A server you only joined with its password, or a public one you added, just comes off the list. ',
        'If you’re the only owner, make someone else an owner first. ',
        h('b', { text: 'If you’re the last person on a server, removing it disconnects the server' }),
        ': it stops working at once, and it’s deleted 7 days later, freeing its address. You can undo that here until then.'),
      h('div', { class: 'site-row' }, h('a', { class: 'btn', href: '/join', text: 'View a linked server' }), h('a', { class: 'btn', href: '/new?fresh=1', text: 'Link a server' }))));
    await load();
    setInterval(() => { if (!document.hidden) load(); }, 60_000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  }

  // ---------------- /new ----------------
  // Setup is seven steps. Connecting the mod and seeing its first upload are one step (the mod uploads within about 20 s
  // of the key being saved, with nobody on the server). Then two optional ones most owners skip: bringing in history
  // from Plan, and the network step (one Minecraft server); the last step is sharing the page plus the optional settings.
  const STEPS = ['Your account', 'Name the server', 'Install the mod', 'Connect the mod', 'Import', 'Network', 'Share and finish'];
  const LAST = STEPS.length;
  const W = { me: null, server: null, view: 1, key: null, mod: null, poll: null, waitingSince: null };

  function stepper() {
    const current = W.server ? W.server.step : (W.me?.email ? 2 : 1);
    return h('ol', { class: 'wiz-steps', 'aria-label': 'Steps' }, STEPS.map((label, i) => {
      const n = i + 1;
      const done = n < current || (n === LAST && current >= LAST);
      const can = W.server ? n >= 3 && n <= Math.min(current, LAST) : n === W.view;
      const state = n === W.view ? 'now' : done ? 'done' : 'todo';
      const mark = h('span', { class: 'wiz-n', text: state === 'done' ? '' : String(n) }); // done: a pixel check, drawn in CSS
      const inner = can && n !== W.view
        ? h('button', { type: 'button', class: 'wiz-step-btn', onclick: () => show(n) }, mark, label)
        : h('span', { class: 'wiz-step-btn' }, mark, label);
      return h('li', { class: `wiz-step ${state}`, 'aria-current': n === W.view ? 'step' : null }, inner);
    }));
  }

  function frame(title, sub, ...body) {
    main.replaceChildren(
      h('div', { class: 'wiz' },
        h('nav', { class: 'wiz-nav' }, stepper(), startOver(), W.me?.email ? accountLine() : null),
        h('section', { class: 'card site-card wiz-panel' },
          h('h1', { class: 'site-title', text: title }),
          sub ? h('p', { class: 'site-sub', text: sub }) : null,
          ...body)));
    // not a choice's radio (Fabric, Paper or Forge): focused, it would look picked before anything is
    const first = main.querySelector('.wiz-panel input:not([type=radio]), .wiz-panel select, .wiz-panel textarea');
    if (first && !first.readOnly) first.focus();
  }

  // Start over: while the server being set up has never sent anything, it can be thrown away (its name and
  // address are free again) and setup begins again at naming one. The first click asks; the second does it.
  function startOver() {
    const s = W.server;
    if (!s?.info || s.info.first_upload_at || s.info.legacy) return null;
    const btn = h('button', { type: 'button', class: 'btn btn-quiet wiz-over', text: 'Start over' });
    const note = h('p', { class: 'site-hint wiz-over-note', hidden: true });
    let armed = null;
    btn.addEventListener('click', async () => {
      if (!armed) {
        btn.textContent = `Yes, throw away ${s.name}`;
        btn.classList.add('armed');
        note.textContent = `This deletes ${s.name} and frees ${location.host}/${s.slug}. You’ll start again from naming a server.`;
        note.hidden = false;
        armed = setTimeout(() => {
          armed = null;
          btn.textContent = 'Start over';
          btn.classList.remove('armed');
          note.hidden = true;
        }, 6000);
        return;
      }
      clearTimeout(armed);
      btn.disabled = true;
      try {
        await api(`/api/site/servers/${s.slug}/discard`, {});
      } catch (e) {
        note.textContent = e.message || 'It couldn’t be thrown away. Try again.';
        btn.disabled = false;
        return;
      }
      W.server = null;
      W.key = null;
      W.me = await api('/api/site/me').catch(() => W.me);
      const url = new URL(location.href);
      url.search = '?fresh=1';
      history.replaceState(null, '', url);
      show(2);
    });
    return h('div', { class: 'wiz-over-box' }, btn, note);
  }

  function accountLine() {
    const out = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Sign out' });
    out.addEventListener('click', async () => { await api('/api/account/logout', {}); location.assign('/new'); });
    const mine = (W.me.servers || []).map((s) => h('li', {}, h('a', { href: `/new?server=${s.slug}`, text: s.name }), s.step < LAST ? h('span', { class: 'site-hint', text: ` · step ${s.step} of ${LAST}` }) : null));
    return h('div', { class: 'wiz-account' },
      h('p', { class: 'site-hint', text: `Signed in as ${W.me.email}` }),
      mine.length ? h('div', {}, h('p', { class: 'site-label', text: 'Your servers' }), h('ul', { class: 'wiz-mine' }, mine),
        mine.length < W.me.max ? h('a', { href: '/new?fresh=1', class: 'site-hint', text: '+ Make another' }) : null) : null,
      out);
  }

  async function refreshServer() {
    W.server = await api(`/api/site/servers/${W.server.slug}`);
    return W.server;
  }

  async function show(n) {
    clearInterval(W.poll);
    W.poll = null;
    W.view = n;
    if (W.server && n >= 3 && W.server.step < n) await api(`/api/site/servers/${W.server.slug}/step`, { step: n }).then((s) => { W.server = s; });
    const mine = W.server && W.me?.servers?.find((x) => x.slug === W.server.slug);
    if (mine && W.server.step) mine.step = W.server.step; // the sidebar's "step n of 7" keeps up
    const url = new URL(location.href);
    if (W.server) url.searchParams.set('server', W.server.slug);
    url.searchParams.set('step', String(n));
    url.searchParams.delete('fresh');
    history.replaceState(null, '', url);
    ({ 1: stepEmail, 2: stepName, 3: stepInstall, 4: stepConnect, 5: stepImport, 6: stepNetwork, 7: stepFinish })[n]();
  }
  const next = (n) => h('button', { type: 'button', class: 'btn btn-primary site-go', text: 'Next', onclick: () => show(n) });

  function stepEmail() {
    frame('Link a server', 'First, sign in to your mcstats.live account, or create an account. You’ll be the server page’s owner.',
      authForms({ next: '/new', done: async () => { W.me = await api('/api/site/me'); markAccount(W.me.email, (await meAgain()).picture); show(2); } }));
  }

  // Who can see the stats: a pair of choices, the picked one greyer with a green line under it.
  function visibilityChoice(initial, onChange) {
    const group = h('div', { class: 'wiz-vis', role: 'radiogroup', 'aria-label': 'Who can see the stats' });
    const opt = (value, title, text) => {
      const radio = h('input', { type: 'radio', name: 'visibility', value, class: 'wiz-vis-radio' });
      radio.checked = value === initial;
      radio.addEventListener('change', () => onChange(value));
      return h('label', { class: 'wiz-vis-opt' }, radio, h('span', { class: 'wiz-vis-title', text: title }), h('span', { class: 'wiz-vis-text', text }));
    };
    group.append(
      opt('private', 'Private', 'Players need the join password to see the stats.'),
      opt('public', 'Public', 'Anyone with the address can see the stats. Chatting and admin still need a sign-in.'));
    return group;
  }

  function stepName() {
    if (W.server) return show(3);
    if (W.me.servers.length >= W.me.max && !W.me.super) {
      return frame('Name the server', null, h('p', { class: 'site-sub', text: `You have ${W.me.max} servers, which is as many as one person can have.` }));
    }
    const err = errorLine();
    const name = input({ required: true, maxlength: '60', autocomplete: 'off' });
    const slug = h('input', { class: 'wiz-url-input', required: true, maxlength: '32', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'wiz-slug-status' });
    const status = h('span', { class: 'wiz-slug-status', id: 'wiz-slug-status', 'aria-live': 'polite' });
    const pass = input({ type: 'password', minlength: '8', autocomplete: 'new-password' });
    const confirm = input({ type: 'password', minlength: '8', autocomplete: 'new-password' });
    let visibility = 'public'; // everything starts on: a new server is public unless its owner picks private
    let slugTouched = false;
    let free = null; // the last answer: { slug, ok, error }
    const slugify = (v) => v.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s_-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 32);

    // ask whether the address is free, a moment after typing stops
    let timer = 0, asked = 0;
    const checkSlug = () => {
      clearTimeout(timer);
      free = null;
      const v = slug.value;
      if (!v) { status.className = 'wiz-slug-status'; status.textContent = 'Players open the stats at this address.'; return; }
      status.className = 'wiz-slug-status';
      status.textContent = 'Checking…';
      timer = setTimeout(async () => {
        const n = ++asked;
        try {
          const r = await api(`/api/site/slug?name=${encodeURIComponent(v)}`);
          if (n !== asked) return;
          free = r;
          if (r.slug !== v) slug.value = r.slug;
          status.className = `wiz-slug-status ${r.ok ? 'ok' : 'bad'}`;
          status.textContent = r.ok ? `${location.host}/${r.slug} is free.` : r.error;
        } catch (x) {
          if (n === asked) { status.className = 'wiz-slug-status bad'; status.textContent = x.message; }
        }
      }, 350);
    };
    name.addEventListener('input', () => { if (!slugTouched) { slug.value = slugify(name.value); checkSlug(); } });
    slug.addEventListener('input', () => {
      slugTouched = true;
      const at = slug.selectionStart;
      slug.value = slug.value.toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '');
      slug.setSelectionRange(at, at);
      checkSlug();
    });
    checkSlug();

    const passBox = h('div', { class: 'site-form wiz-pass' },
      field('Join password', pass, 'Players type it once to see the stats. At least 8 characters.'),
      field('The password again', confirm));
    const publicNote = h('p', { class: 'site-hint wiz-pass-note', hidden: true, text: 'No password needed. If you make it private later, you’ll set one then.' });
    const syncVis = (v) => {
      visibility = v;
      passBox.hidden = v === 'public';
      publicNote.hidden = v !== 'public';
      pass.required = confirm.required = v === 'private';
    };
    syncVis(visibility);

    // a brand-new Minecraft server starts its stats with its first season; one that's been running for a while has a
    // past mcstats never saw, so its leaderboard says where the data starts when a range reaches back before it
    const fresh = h('input', { type: 'checkbox' });
    const freshBox = h('label', { class: 'site-field site-check wiz-fresh' }, fresh,
      h('span', {}, h('strong', { text: 'This is a new server' }),
        h('span', { class: 'site-hint', text: ' Nobody has played on it yet. Leave this off for a server that’s been running, and its leaderboards say when mcstats started counting.' })));
    const go = h('button', { type: 'submit', class: 'btn btn-primary site-go', text: 'Make the server' });
    const fields = { name, slug, password: pass, confirm };
    const form = h('form', { class: 'site-form' },
      field('Display name', name, 'Shown on its pages, e.g. “Egg SMP”.'),
      h('label', { class: 'site-field' }, h('span', { class: 'site-label', text: 'Address' }),
        h('span', { class: 'wiz-url' }, h('span', { class: 'wiz-url-host', text: `${location.host}/` }), slug), status),
      h('fieldset', { class: 'site-field wiz-fieldset' }, h('legend', { class: 'site-label', text: 'Who can see the stats' }), visibilityChoice(visibility, syncVis)),
      passBox, publicNote,
      freshBox,
      go, err);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      say(err, '');
      if (free && !free.ok && free.slug === slug.value) { say(err, free.error); slug.focus(); return; }
      if (visibility === 'private' && pass.value !== confirm.value) { say(err, 'The two passwords aren’t the same.'); confirm.focus(); return; }
      busy(go, async () => {
        try {
          const body = { name: name.value, slug: slug.value, visibility, ...(fresh.checked && { fresh: true }) };
          // the server's times are shown in the zone of whoever makes it (changed on its Admin → Server page)
          try { body.tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* the Worker falls back */ }
          if (visibility === 'private') Object.assign(body, { password: pass.value, confirm: confirm.value });
          const r = await api('/api/site/servers', body);
          window.mcsTrack?.('server_create', { server_visibility: visibility });
          W.me = await api('/api/site/me');
          W.server = { slug: r.server.slug };
          await refreshServer();
          show(3);
        } catch (x) {
          say(err, x.message);
          if (x.field === 'slug') checkSlug();
          fields[x.field]?.focus();
        }
      });
    });
    frame('Name the server', 'Pick its address and who can see it. You can change who can see it later.', form);
  }

  // The mod's download: pick the Minecraft version the server runs, then the mod version (public/js/shared/ui.js), of the
  // edition the server needs (the Fabric mod, the Paper plugin or the Forge mod).
  function modPicker(m, edition) {
    const own = edition !== 'fabric' ? m[edition] : null;
    const fallback = own ? { url: own.jar_url, file: own.jar } : { url: m.jar_url, file: m.jar };
    return window.mcstatsUI.modDownload(m.downloads, { suggested: own ? own.jar : m.jar, latest: m.version, fallback, edition, oldWarning: true });
  }

  // Which edition the page starts on: the last one picked in this browser, or none (the owner picks).
  W.edition = window.mcstatsUI.savedEdition();
  const configFile = (m, edition) => (edition !== 'fabric' ? m?.[edition]?.config_file : m?.config_file) || m?.config_file;

  // "What does the server run?": the three editions as cards, with how to tell them apart. onPick(edition).
  function editionPick(onPick) {
    return h('div', { class: 'mod-edition-pick' },
      h('p', { class: 'site-label', text: 'What does your Minecraft server run?' }),
      window.mcstatsUI.editionChoice(W.edition, (e) => { W.edition = e; onPick(e); }),
      h('details', { class: 'mod-unsure' }, h('summary', { text: 'Not sure what server software?' }), h('p', { class: 'site-hint' }, 'Look in the server’s folder (or its hosting panel’s file manager): a ', h('code', { text: 'plugins' }),
        ' folder means Paper; a ', h('code', { text: 'mods' }), ' folder means Fabric or Forge, and the server’s log says which as it starts (and Forge’s folder has a ',
        h('code', { text: 'libraries/net/minecraftforge' }), ' folder). Vanilla, Spigot, Bukkit, NeoForge and Folia servers aren’t supported.')));
  }

  // Which Java each Minecraft version needs (the jars ask for the same: Java 17 up to 1.20.4).
  const JAVA = 'Java 17 or newer for 1.20.1 to 1.20.4, Java 21 or newer for 1.20.5 to 1.21.11, Java 25 or newer for 26.x.';

  // What the server needs and where the jar goes, read from the mod itself (/api/site/mod), for one edition, as /mod
  // lists it: four numbered steps. /new's install step is shorter (wizardInstall, below).
  function installList(m, edition = 'fabric') {
    const item = (title, ...body) => h('li', { class: 'wiz-check' },
      h('div', { class: 'wiz-check-head mod-head' }, h('span', { text: title })),
      h('div', { class: 'wiz-check-body' }, ...body));
    const code = (t) => h('code', { text: t });
    const list = (labels) => labels.map((l, i, all) => [code(l), i < all.length - 1 ? ', ' : '']).flat();
    const built = (e) => {
      const mine = (m.downloads || []).filter((d) => ((d.edition === 'paper' || d.edition === 'forge') ? d.edition : 'fabric') === e);
      const newest = mine.filter((d) => d.version === m.version);
      return [...new Set((newest.length ? newest : mine).map((d) => d.label))];
    };
    // It starts with the download, whose picker already says which Minecraft and Java versions each jar is for, so
    // the Minecraft step (mc) is left out.
    const steps = (mc, others, download, place) => h('ol', { class: 'wiz-checks mod-steps' }, download, ...others, place);
    if (edition === 'paper') {
      const p = m.paper || {};
      const versions = built('paper');
      return steps(
        item('Minecraft (Java Edition)',
          h('p', {}, 'The plugin is built for ', versions.length ? list(versions) : list(p.minecraft || []), '. Each jar runs only on the versions it’s built for, so pick the one the server runs when you download it below (the server’s log says which if it’s wrong). ', JAVA)), [
        item('A Paper server',
          h('p', {}, 'It’s a Paper plugin: get Paper from ', h('a', { href: p.server_url || 'https://papermc.io/downloads/paper', target: '_blank', rel: 'noopener', text: 'papermc.io' }), ', or switch the server to Paper in its hosting panel. Forks of Paper such as Purpur usually work too, but only Paper itself is tested. It doesn’t run on Spigot, Bukkit or Folia.')),
        item('No other plugins needed',
          h('p', {}, 'Everything it uses comes with Paper.'))],
        item(`The mcstats plugin ${m.version}`, modPicker(m, 'paper')),
        item('Put it in the server’s plugins folder, and restart',
          h('p', {}, 'Copy the jar into the ', code('plugins/'), ' folder of the ', h('strong', { text: 'server' }), ' (next to its ', code('server.properties'), '), then restart the server. Players don’t install anything.'),
          h('p', {}, 'On its first start the plugin makes ', code(p.config_file || 'plugins/mcstats/mcstats-chat.properties'), '; setting up your server’s page fills it in.'),
          h('p', { class: 'site-hint' }, 'It does everything the Fabric mod does, with three small differences: mobs near a Liveview camera can still despawn when no player is close; Liveview shows particles like hearts and crits only near players (explosions, block breaks and splashes show anywhere); and a message another plugin sends to every player one by one is logged only while two or more players are on.')));
    }
    if (edition === 'forge') {
      const f = m.forge || {};
      const versions = built('forge');
      return steps(
        item('Minecraft (Java Edition)',
          h('p', {}, 'The mod is built for ', versions.length ? list(versions) : list(f.minecraft || []), '. Each jar runs only on the versions it’s built for, so pick the one the server runs when you download it below. ', JAVA)), [
        item('A Forge server',
          h('p', {}, 'It’s a Forge mod: install the server with Forge’s installer from ', h('a', { href: f.server_url || 'https://files.minecraftforge.net/', target: '_blank', rel: 'noopener', text: 'files.minecraftforge.net' }),
            ' (', f.forge_built ? ['the mod is built with Forge ', code(f.forge_built), '; '] : '', 'any Forge for that Minecraft version works), or switch the server to Forge in its hosting panel. It doesn’t run on NeoForge.')),
        item('No other mods needed',
          h('p', {}, 'Everything it uses comes with Forge.'))],
        item(`The mcstats mod ${m.version} for Forge`, modPicker(m, 'forge')),
        item('Put it in the server’s mods folder, and restart',
          h('p', {}, 'Copy the jar into the ', code('mods/'), ' folder of the ', h('strong', { text: 'server' }), ' (next to its ', code('server.properties'), '), then restart the server. Players don’t install anything, and players without it can join.'),
          h('p', {}, 'On its first start the mod makes ', code(f.config_file || 'config/mcstats-chat.properties'), '; setting up your server’s page fills it in.'),
          h('p', { class: 'site-hint' }, 'It does everything the Fabric mod does. It only runs on a server: in single player it stays off.')));
    }
    const extra = Object.entries(m.other_depends || {});
    return steps(
      item('Minecraft (Java Edition)',
        h('p', {}, 'The mod is built for ', (m.downloads?.length ? built('fabric') : [m.minecraft_built]).map((l, i, all) => [code(l), i < all.length - 1 ? ', ' : '']).flat(), '. Pick the one the server runs when you download it below. ', JAVA)), [
      item('Fabric Loader',
        h('p', {}, 'The server needs the Fabric mod loader (the mod is built with ', code(m.loader_built), '; any recent one works). Install it with the ', h('a', { href: m.loader_installer, target: '_blank', rel: 'noopener', text: 'official Fabric server installer' }), '. Many hosting panels can switch a server to Fabric for you.')),
      item('Fabric API: not needed',
        h('p', {}, 'The pieces of Fabric API the mod uses (', code(m.fabric_api.version), ') are built into its jar. If the server has Fabric API already, that’s fine too.')),
      extra.length ? item('Other mods it needs', h('ul', {}, extra.map(([k, v]) => h('li', {}, code(k), ' ', code(String(v)))))) : null].filter(Boolean),
      item(`The mcstats mod ${m.version}`, modPicker(m, 'fabric')),
      item('Put it in the server’s mods folder, and restart',
        h('p', {}, 'Copy the jar into the ', code('mods/'), ' folder of the ', h('strong', { text: 'server' }), ' (next to its ', code('server.properties'), '), then restart the server. Players don’t install anything.'),
        h('p', {}, 'On its first start the mod makes ', code(m.config_file), '; setting up your server’s page fills it in.')));
  }

  // The edition question, then that edition's steps under it (redrawn on each pick): list(m, edition) draws them.
  function installFor(m, list, after = null) {
    const steps = h('div', { class: 'mod-edition-steps', 'aria-live': 'polite' });
    const fill = (e) => {
      steps.replaceChildren(...(e ? [list(m, e), ...(after ? [after(e)] : [])] : [h('p', { class: 'site-hint mod-edition-wait', text: 'Pick one to see what to download and where it goes.' })]));
    };
    fill(W.edition);
    return [editionPick(fill), steps];
  }

  // /new's install step, kept to what someone setting up a server has to do: download the jar, put it in the folder
  // and restart. The edition was just picked, so the server's software isn't a step of its own, only a line for a
  // server that isn't on it yet; what the mod doesn't need (Fabric API, other mods) isn't listed at all. /mod has the
  // longer version for anyone reading up on it.
  function wizardInstall(m, edition) {
    const code = (t) => h('code', { text: t });
    const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener', text });
    const paper = edition === 'paper';
    const folder = paper ? 'plugins/' : 'mods/';
    const extra = edition === 'fabric' ? Object.entries(m.other_depends || {}) : [];
    const notYet = paper
      ? ['Not on Paper yet? Get it from ', link(m.paper?.server_url || 'https://papermc.io/downloads/paper', 'papermc.io'), ' or switch to it in your hosting panel. Forks like Purpur work too.']
      : edition === 'forge'
        ? ['Not on Forge yet? Use the installer from ', link(m.forge?.server_url || 'https://files.minecraftforge.net/', 'files.minecraftforge.net'), ' or switch to it in your hosting panel. NeoForge isn’t supported.']
        : ['Not on Fabric yet? Use the ', link(m.loader_installer, 'Fabric server installer'), ' or switch to it in your hosting panel. Fabric API isn’t needed: what the mod uses is built in.'];
    const item = (title, ...body) => h('li', { class: 'wiz-check' },
      h('div', { class: 'wiz-check-head mod-head' }, h('span', { text: title })),
      h('div', { class: 'wiz-check-body' }, ...body));
    return h('ol', { class: 'wiz-checks mod-steps' },
      item('Download it', modPicker(m, edition)),
      item(`Put it in the server’s ${folder} folder, and restart`,
        h('p', {}, 'Copy the jar into ', code(folder), ' on the ', h('strong', { text: 'server' }), ' (next to ', code('server.properties'), '), then restart it. ',
          'It makes ', code(configFile(m, edition) || 'config/mcstats-chat.properties'), ' as it starts; the next step fills that in.'),
        extra.length ? h('p', {}, 'It also needs ', ...extra.map(([k, v], i) => [i ? ', ' : '', code(`${k} ${v}`)]).flat(), '.') : null,
        h('p', { class: 'site-hint' }, ...notYet)));
  }

  async function stepInstall() {
    W.mod ||= await api('/api/site/mod');
    frame('Install the mod', 'It goes on the Minecraft server. Players don’t install anything.',
      ...installFor(W.mod, wizardInstall, () => next(4)));
  }

  // ---------------- /mod: the mod by itself, for whoever came looking for it ----------------
  async function modPage() {
    const m = await api('/api/site/mod');
    const me = await api('/api/site/me').catch(() => ({ servers: [] }));
    const mine = (me.servers || []).map((s) => h('li', {}, h('a', { href: `/new?server=${s.slug}&step=4`, text: s.name }), h('span', { class: 'site-hint', text: ' · make or replace its key' })));
    main.replaceChildren(h('section', { class: 'card site-card mod-page' },
      h('h1', { class: 'site-title', text: 'The mcstats mod' }),
      h('p', { class: 'site-sub', text: 'It runs on the Minecraft server and sends what happens to the server’s mcstats.live page. It comes as a Fabric mod, a Paper plugin and a Forge mod, Minecraft 1.20.1+. Players don’t install anything.' }),
      h('h2', { class: 'site-h2', text: 'Installing it' }),
      ...installFor(m, installList),
      h('h2', { class: 'site-h2', text: 'Connecting it' }),
      h('p', { class: 'site-sub', text: 'The mod needs your server’s key to know where to send things. You get the key, and the file to put it in, when you set up the server’s page.' }),
      mine.length ? h('ul', { class: 'wiz-mine' }, mine) : null,
      h('div', { class: 'site-row' }, h('a', { class: 'btn', href: mine.length ? '/new?fresh=1' : '/new', text: 'Link a server' }))));
  }

  // Where the config file is: for the edition picked on the install step, or both when none was picked.
  function whereConfig(r) {
    const files = r.config_files || {};
    if (W.edition && files[W.edition]) return [h('code', { text: files[W.edition] })];
    if (files.fabric && files.paper) return [h('code', { text: files.fabric }), ' (Fabric or Forge) or ', h('code', { text: files.paper }), ' (Paper)'];
    return [h('code', { text: r.config_file })];
  }

  // Connect the mod: the key, put in the mod's file, and its first upload watched for, all on one page. A server that
  // has never had a key gets one as the page opens, so the first thing here is the file to paste. The mod uploads
  // who's online about a second after it reads the key and every 20 s after that, with nobody on the server, so the
  // status below usually turns green within a minute; nobody has to join or chat.
  async function stepConnect() {
    const s = W.server;
    const err = errorLine();
    const out = h('div', { class: 'wiz-key' });
    const make = h('button', { type: 'button', class: W.key ? 'btn btn-quiet' : 'btn btn-primary', text: s.info.key_created_at ? 'Make a new key' : 'Make the key' });
    // where the mod is told to upload (the site's main address, whichever one this page is open at)
    W.mod ||= await api('/api/site/mod').catch(() => null);
    const upload = W.mod?.ingest_url || `${location.origin}/api/ingest/chat`;
    const status = h('div', { class: 'wiz-wait', 'aria-live': 'polite', hidden: true });
    const tips = h('div', { class: 'wiz-tips', hidden: true },
      h('p', { class: 'site-label', text: 'Nothing yet? Check:' }),
      h('ul', {},
        h('li', {}, h('strong', { text: 'The server is running. ' }), 'The mod sends its first upload by itself while the server is up; nobody needs to be on it.'),
        h('li', {}, h('strong', { text: 'The key. ' }), 'The ', h('code', { text: 'token=' }), ' line must be the whole key, starting ', h('code', { text: 'mcs_' }), ', from the last time you made one. The server’s log says “the token isn’t this server’s key” if not.'),
        h('li', {}, h('strong', { text: 'The url. ' }), ...(upload === W.mod?.default_url
          ? ['The file doesn’t need one. If it has a ', h('code', { text: 'url=' }), ' line, delete it (or make it ', h('code', { text: upload }), ').']
          : ['It must be ', h('code', { text: upload }), '.'])),
        h('li', {}, h('strong', { text: 'The mod loaded. ' }), 'Look in the server log, just after it starts, for “mcstats”. ', ...(W.edition === 'paper'
          ? ['If it isn’t there, the jar isn’t in ', h('code', { text: 'plugins/' }), ', or the server isn’t on Paper. If the log says the jar is for another version, download the one for the version the server runs.']
          : W.edition === 'fabric' || W.edition === 'forge'
            ? ['If it isn’t there, the jar isn’t in ', h('code', { text: 'mods/' }), `, the server isn’t on ${W.edition === 'forge' ? 'Forge' : 'Fabric'} (the Fabric and Forge jars are different), or its Minecraft or Java version is wrong.`]
            : ['If it isn’t there, the jar isn’t in ', h('code', { text: 'mods/' }), ' (Fabric or Forge) or ', h('code', { text: 'plugins/' }), ' (Paper), or it’s the wrong edition, or its Minecraft or Java version is wrong.'])),
        h('li', {}, h('strong', { text: 'Outgoing HTTPS. ' }), 'Some hosts block connections from the server to the internet. It needs to reach ', h('code', { text: new URL(upload).host }), ' on port 443.')));
    const go = next(5);
    const skip = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Skip for now', onclick: () => show(5) });
    const draw = () => {
      const i = W.server.info;
      const keyed = W.key || i.key_created_at;
      status.hidden = !keyed && !i.first_upload_at;
      if (i.first_upload_at) {
        status.className = 'wiz-wait ok';
        status.replaceChildren(h('span', { class: 'wiz-dot' }), h('span', { text: `Connected. The first upload arrived ${fmtTime(i.first_upload_at)}.` }));
        go.hidden = false;
        skip.hidden = true;
        tips.hidden = true;
        clearInterval(W.poll);
        W.poll = null;
      } else {
        status.className = 'wiz-wait';
        status.replaceChildren(h('span', { class: 'wiz-dot' }), h('span', { text: 'Waiting for your server’s first upload… It usually comes within a minute of the key being saved in the file.' }));
        go.hidden = true;
        skip.hidden = false;
        tips.hidden = !keyed || Date.now() - (W.waitingSince || Date.now()) < 90_000;
      }
    };
    // checks every 5 s for the first upload, from when there's a key to wait on
    const watch = () => {
      if (W.poll || W.server.info.first_upload_at) return;
      W.waitingSince ||= Date.now();
      W.poll = setInterval(async () => {
        try { await refreshServer(); draw(); } catch { /* try again */ }
      }, 5000);
    };
    const shown = (r) => {
      W.key = r;
      const area = h('textarea', { class: 'adm-input wiz-config', readonly: true, rows: '12', spellcheck: 'false' });
      area.value = r.config;
      area.rows = 8;
      const copyFile = copyButton(() => r.config, 'Copy the file');
      copyFile.classList.add('btn-primary');
      out.replaceChildren(
        h('p', {}, 'Open ', ...whereConfig(r), ' on the Minecraft server, replace everything in it with this, and save. The mod picks it up within a few seconds; no restart needed.'),
        area, h('div', { class: 'site-row' }, copyFile),
        h('details', { class: 'site-more wiz-justkey' }, h('summary', { text: 'Only the key' }),
          h('p', { class: 'site-hint' }, 'To set just the ', h('code', { text: 'token=' }), ' line instead. The key is shown only now: once it’s in the file it’s saved there, and if it’s lost you can make a new one.'),
          h('div', { class: 'wiz-keyline' }, h('code', { class: 'wiz-keytext', text: r.key }), copyButton(() => r.key, 'Copy key'))));
    };
    make.addEventListener('click', () => {
      if (s.info.key_created_at && !confirm('Make a new key? The old key stops working at once, so the server stops uploading until you put the new one in.')) return;
      say(err, '');
      busy(make, async () => {
        try {
          const r = await api(`/api/site/servers/${s.slug}/key`, {});
          W.server = r.state;
          W.waitingSince = Date.now();
          shown(r);
          make.textContent = 'Make a new key';
          make.className = 'btn btn-quiet';
          draw();
          watch();
        } catch (x) { say(err, x.message); }
      });
    });
    // a key made earlier isn't shown again: making a new one (which stops the old one) shows the file again
    const before = !W.key && s.info.key_created_at
      ? h('p', { class: 'site-sub', text: `A key was made ${fmtTime(s.info.key_created_at)}, and it isn’t shown again. If it’s already in the mod’s file, wait here for the first upload; if not, make a new one (the old one stops working at once).` })
      : null;
    if (W.key) shown(W.key);
    frame('Connect the mod', 'Your server’s key goes in the mod’s file, so the site knows the uploads are yours. This page turns green when the first one arrives.',
      before, before ? h('div', { class: 'site-row' }, make) : null, out, err, status, tips,
      h('div', { class: 'site-row' }, go, skip, before ? null : make));
    draw();
    if (W.key || s.info.key_created_at) watch();
    else make.click(); // never had a key: make it now, rather than asking for a click that has only one answer
  }

  // Import: optional, for an owner who ran Plan (Player Analytics) before mcstats. It opens on a plain question whose
  // biggest button skips it; saying yes shows the same importer as Admin → Import data (public/js/dashboard/admin-data.js,
  // src/admin/imports/plan.js), loaded only then, talking to this server's API (/<server>/api/admin/import) as the owner
  // signed in here. The file is read in the browser and nothing is added until the owner presses Import after the
  // preview. It can be done (or undone) later on the Admin page.
  let importer = null;
  function importerHelpers() {
    // admin-data.js is written for the dashboard and uses its helpers (public/js/dashboard/app.js); these pages are in English,
    // so plain versions do: the same element maker as here, words with their {placeholders} filled in, the browser's
    // own number and date formats, and a status line in place of the dashboard's toasts.
    const fill = (t, vars) => (vars ? t.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : t);
    const num = (n) => Number(n || 0).toLocaleString('en-US');
    Object.assign(window, {
      el: h,
      LA: fill,
      LAn: (n, one, other, vars) => fill(n === 1 ? one : other, { n: num(n), ...vars }),
      LAparts: (t, vars) => t.split(/(\{\w+\})/).map((part) => { const k = /^\{(\w+)\}$/.exec(part)?.[1]; return k && k in vars ? vars[k] : part; }).filter((x) => x !== ''),
      num,
      fmt: (ts, opts) => new Intl.DateTimeFormat('en-US', opts).format(new Date(ts * 1000)),
      toast: (text, opts) => { const line = $('.wiz-import-status'); if (line) { line.className = `wiz-import-status ${opts?.error ? 'site-err' : 'site-ok'}`; line.textContent = text; line.hidden = false; } },
    });
  }
  async function stepImport() {
    const s = W.server;
    const later = 'You can do this later on your server’s Admin page, under Import data, and take it out again there.';
    const skipTo = (text, cls) => h('button', { type: 'button', class: cls, text, onclick: () => { W.importing = false; show(6); } });
    const optional = h('p', { class: 'wiz-optional' }, h('strong', { text: 'This step is optional. ' }), 'Skipping it changes nothing: your stats start from today.');

    if (!W.importing) {
      const yes = h('button', { type: 'button', class: 'btn', text: 'Yes, import from Plan', onclick: () => { W.importing = true; stepImport(); } });
      frame('Bring in your old stats?', 'If your server ran Plan (Player Analytics) before mcstats, its history can come with you, so your charts and leaderboards start from back then.',
        optional,
        h('div', { class: 'wiz-net-choice' },
          h('div', { class: 'site-row' }, skipTo('Skip: I don’t use Plan', 'btn btn-primary site-go'), yes),
          h('p', { class: 'site-hint', text: later })));
      return;
    }

    const panel = h('div', { class: 'wiz-import' }, h('p', { class: 'site-hint', text: 'Loading the importer…' }));
    const status = h('p', { class: 'wiz-import-status', role: 'status', hidden: true });
    frame('Import your Plan history', 'Follow the steps below to make a copy of Plan’s database and drop it here. You’ll see what would be added before anything is.',
      optional,
      h('p', { class: 'site-hint wiz-import-net', text: 'Running several servers behind Velocity or BungeeCord? Set up your network on the next step first, then import from the Admin page, so each server’s history goes to the right one.' }),
      panel, status,
      h('div', { class: 'site-row wiz-import-go' }, h('button', { type: 'button', class: 'btn btn-primary site-go', text: 'Next', onclick: () => show(6) }), skipTo('Skip this step', 'btn btn-quiet')),
      h('p', { class: 'site-hint', text: later }));
    try {
      importerHelpers();
      importer ??= import('/js/dashboard/admin-data.js');
      const mod = await importer;
      if (W.view !== 5) return; // they moved on while it loaded
      await mod.showImport(panel, { base: `/${encodeURIComponent(s.slug)}`, embedded: true });
    } catch {
      importer = null;
      panel.replaceChildren(h('p', { class: 'site-err', role: 'alert', text: 'The importer couldn’t load. Check your connection and try again, or skip this step and import later from the Admin page.' }));
    }
  }

  // Network: for an owner whose page will cover several Minecraft servers that players move between (a lobby,
  // survival, creative…, behind Velocity or BungeeCord; src/stats/backends.js). Most have one server, so it opens on a
  // plain question whose biggest button skips it. Saying yes explains it in three lines, names the server connected
  // on the last step (it keeps its key, and shows as "Main" until named), and makes each other server a key of its
  // own with its name in it: one file to paste on that server, nothing to edit in it. It's the same API as
  // Admin → Network (/<server>/api/admin/network, as the owner signed in here), where all of it can be changed later.
  // A server already sending as part of a network goes straight to the list.
  async function stepNetwork() {
    const s = W.server;
    const base = `/${encodeURIComponent(s.slug)}/api/admin/network`;
    const err = errorLine();
    let st = null;
    try { st = await api(base); } catch (x) { say(err, x.message); }
    W.mod ||= await api('/api/site/mod').catch(() => null);
    const shown = () => (st?.backends || []).filter((b) => !b.hidden);
    const skipTo = (text, cls) => h('button', { type: 'button', class: cls, text, onclick: () => { W.network = false; show(LAST); } });

    if (!W.network && shown().length < 2) {
      const yes = h('button', { type: 'button', class: 'btn', text: 'Yes, set up a network', onclick: () => { W.network = true; stepNetwork(); } });
      frame('More than one Minecraft server?', 'If your players move between several servers, such as a lobby, survival and creative linked by Velocity or BungeeCord, they can all share this one page.',
        h('div', { class: 'wiz-net-choice' },
          h('div', { class: 'site-row' }, skipTo('Skip: I have one server', 'btn btn-primary site-go'), yes),
          h('p', { class: 'site-hint', text: 'Most servers skip this. Nothing changes if you do, and you can set up a network later on the Admin page, under Network.' })),
        err);
      return;
    }
    W.network = true;

    const code = (text) => h('code', { text });
    const files = W.mod ? { fabric: W.mod.config_file, paper: W.mod.paper?.config_file, forge: W.mod.forge?.config_file } : {};
    const where = () => whereConfig({ config_file: st?.config_file || W.mod?.config_file || 'config/mcstats-chat.properties', config_files: files });
    // a name as typed ("Survival 2") -> the id the mod and the key use ("survival-2")
    const idOf = (v) => v.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
    W.netFiles ||= {}; // id -> the file made for it on this visit (a key is only ever shown once)

    // the server connected on the last step: no name in its file, so it's named here
    const first = (st?.backends || []).find((b) => b.id === '');
    const mainName = input({ value: first && first.name !== 'Main' ? first.name : '', placeholder: 'Lobby', maxlength: '32' });
    const mainSave = h('button', { type: 'submit', class: 'btn', text: 'Save' });
    const mainOk = h('span', { class: 'site-ok', role: 'status', hidden: true, text: 'Saved.' });
    const mainErr = errorLine();
    const mainForm = h('form', { class: 'site-form' },
      field('Its name', h('div', { class: 'site-inline' }, mainName, mainSave, mainOk),
        'Such as Lobby or Hub: what the page calls it. It keeps the key you put in on the last step.'), mainErr);
    mainForm.addEventListener('submit', (e) => {
      e.preventDefault();
      say(mainErr, '');
      mainOk.hidden = true;
      busy(mainSave, async () => {
        try {
          // no name, and it hasn't sent anything yet: it's "Main" already
          if (mainName.value.trim() || (st?.backends || []).some((b) => b.id === '')) st = await api(base, { action: 'rename', id: '', name: mainName.value.trim() });
          mainOk.hidden = false;
          draw();
        } catch (x) { say(mainErr, x.message); }
      });
    });

    // the other servers: each one added makes its key at once, and its file shows under it
    const list = h('ul', { class: 'wiz-net-list' });
    const fileFor = (b, config) => {
      const area = h('textarea', { class: 'adm-input wiz-config', readonly: true, rows: '7', spellcheck: 'false' });
      area.value = config;
      const copy = copyButton(() => config, 'Copy the file');
      copy.classList.add('btn-primary');
      const save = h('a', { class: 'btn', text: 'Download it', download: 'mcstats-chat.properties',
        href: URL.createObjectURL(new Blob([config], { type: 'text/plain' })) });
      return h('div', { class: 'wiz-net-file' },
        h('p', {}, 'On the ', h('strong', { text: b.name }), ' server: install the mod as on step 3, open ', ...where(),
          ', replace everything in it with this, and save. No restart needed.'),
        area, h('div', { class: 'site-row' }, copy, save),
        h('p', { class: 'site-hint', text: 'This file is shown only now. If it’s lost, make a new one: the old one stops working.' }));
    };
    const stateOf = (b) => (b.up ? ['ok', `Connected · ${b.online} on`] : b.heard_at ? ['', 'Not sending right now'] : ['', 'Waiting for its first upload…']);
    const row = (b) => {
      const [cls, text] = stateOf(b);
      const remake = h('button', { type: 'button', class: 'btn btn-quiet', text: W.netFiles[b.id] ? 'Hide the file' : 'Make a new file' });
      remake.addEventListener('click', () => {
        if (W.netFiles[b.id]) { delete W.netFiles[b.id]; draw(); return; }
        if (b.key && !confirm(`Make a new file for ${b.name}? The one made before stops working at once.`)) return;
        busy(remake, async () => {
          try {
            const r = await api(base, { action: 'key', id: b.id });
            st = r;
            W.netFiles[b.id] = r.config;
            draw();
          } catch (x) { say(err, x.message); }
        });
      });
      const drop = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Remove' });
      drop.addEventListener('click', () => {
        if (!confirm(`Remove ${b.name}? Its key stops working. What it sent stays on the page.`)) return;
        busy(drop, async () => {
          try {
            st = await api(base, { action: 'forget', id: b.id });
            delete W.netFiles[b.id];
            draw();
          } catch (x) { say(err, x.message); }
        });
      });
      return h('li', { class: 'wiz-net-row' },
        h('div', { class: 'wiz-net-head' },
          h('span', { class: 'wiz-net-swatch', style: `background:${b.color}`, 'aria-hidden': 'true' }),
          h('strong', { text: b.name }),
          h('span', { class: `wiz-net-state ${cls}`, 'data-state': b.id }, h('span', { class: 'wiz-dot' }), h('span', { text })),
          h('span', { class: 'wiz-net-acts' }, remake, drop)),
        W.netFiles[b.id] ? fileFor(b, W.netFiles[b.id]) : null);
    };
    const others = () => shown().filter((b) => b.id !== '');
    function draw() {
      const rows = others();
      list.replaceChildren(...(rows.length ? rows.map(row)
        : [h('li', { class: 'site-hint wiz-net-none', text: 'None yet. Add each of your other servers below.' })]));
      go.hidden = !rows.length;
      skip.textContent = rows.length ? 'Skip the rest' : 'Skip: I have one server after all';
    }
    // the dots keep up without redrawing (a file being selected or copied stays as it is)
    const update = () => {
      for (const b of others()) {
        const dot = list.querySelector(`[data-state="${CSS.escape(b.id)}"]`);
        if (!dot) continue;
        const [cls, text] = stateOf(b);
        dot.className = `wiz-net-state ${cls}`;
        dot.lastChild.textContent = text;
      }
    };

    const addName = input({ placeholder: 'Survival', maxlength: '32', autocomplete: 'off' });
    const addGo = h('button', { type: 'submit', class: 'btn', text: 'Add and make its file' });
    const addErr = errorLine();
    const addForm = h('form', { class: 'site-form' },
      field('Add a server', h('div', { class: 'site-inline' }, addName, addGo), 'Its name, such as Survival, Creative or Skyblock. Add each one this way.'), addErr);
    addForm.addEventListener('submit', (e) => {
      e.preventDefault();
      say(addErr, '');
      const name = addName.value.trim();
      const id = idOf(name);
      if (!id) { say(addErr, 'Type a name with at least one letter or digit.'); addName.focus(); return; }
      if (id === 'main' || (st?.backends || []).some((b) => b.id === id)) { say(addErr, `There’s already a server called ${name}.`); addName.focus(); return; }
      busy(addGo, async () => {
        try {
          const r = await api(base, { action: 'key', id });
          W.netFiles[id] = r.config;
          st = await api(base, { action: 'rename', id, name });
          addName.value = '';
          draw();
        } catch (x) { say(addErr, x.message); }
      });
    });

    const go = h('button', { type: 'button', class: 'btn btn-primary site-go', text: 'Next', onclick: () => show(LAST) });
    const skip = skipTo('', 'btn btn-quiet');
    frame('Set up your network', 'One page for all your Minecraft servers. Here’s how it works:',
      h('ol', { class: 'wiz-list wiz-net-how' },
        h('li', {}, h('strong', { text: 'Each server runs the mod. ' }), 'Install it on every server of the network, the same way as on step 3.'),
        h('li', {}, h('strong', { text: 'Each server gets its own file. ' }), 'Add your servers below and put each one’s file on it. The file already says which server it is, so there’s nothing to edit in it.'),
        h('li', {}, h('strong', { text: 'Everything is counted together. ' }), 'Playtime, chat and deaths count across every server, and moving between them doesn’t end a session. The page shows where each thing happened, with a menu to look at one server at a time.')),
      h('h2', { class: 'site-h2', text: 'The server you just connected' }),
      mainForm,
      h('h2', { class: 'site-h2', text: 'Your other servers' }),
      list, addForm, err,
      h('div', { class: 'site-row' }, go, skip),
      h('p', { class: 'site-hint', text: 'You can change all of this later on the Admin page, under Network: names, colours and keys.' }));
    draw();
    W.poll = setInterval(async () => {
      if (document.hidden) return;
      try { st = await api(base); update(); } catch { /* try again */ }
    }, 5000);
  }

  // The last step: the server is set up. It says how players get in (the address, or a join link for a private
  // server) with the button to open it, then the settings that can wait (also changeable later, from “Your servers”).
  // The time zone, as a dropdown with a search box (public/js/shared/ui.js, data-search): every zone the browser knows, under
  // its region, each with how far it is from UTC now. The button shows the whole name ("Europe / London").
  const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
  function zoneSelect(value) {
    let all = [];
    try { all = Intl.supportedValuesOf('timeZone'); } catch { /* an old browser: just the one given, and UTC */ }
    const zones = [...new Set([...all, value, 'UTC'])].filter((z) => z === 'UTC' || z.includes('/')).sort();
    const offset = (z) => {
      try {
        const gmt = new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName')?.value || 'GMT';
        return gmt.replace('GMT', 'UTC').replace('-', '−');
      } catch { return ''; }
    };
    const nice = (z) => z.replace(/_/g, ' ').replace(/\//g, ' / ');
    const groups = new Map();
    for (const z of zones) {
      const region = z.includes('/') ? z.slice(0, z.indexOf('/')) : 'UTC';
      if (!groups.has(region)) groups.set(region, h('optgroup', { label: region }));
      const place = z.includes('/') ? nice(z.slice(z.indexOf('/') + 1)) : 'UTC';
      const off = offset(z);
      groups.get(region).append(h('option', { value: z, 'data-short': nice(z), text: off && z !== 'UTC' ? `${place} · ${off}` : place }));
    }
    const sel = h('select', { class: 'adm-input', 'data-search': 'Search time zones' }, ...groups.values());
    sel.value = zones.includes(value) ? value : 'UTC';
    return sel;
  }

  function stepFinish() {
    const s = W.server;
    const set = s.info.settings || {};
    const err = errorLine();
    const ok = h('p', { class: 'site-ok', role: 'status', hidden: !W.saved, text: 'Saved.' });
    W.saved = false;
    // The name and who can see the stats were chosen on step 2, so they aren't asked again here (both stay on the
    // Admin page).
    const address = input({ value: s.info.mc_server || '', placeholder: 'play.example.com or 1.2.3.4:25565', autocapitalize: 'none', spellcheck: 'false' });
    const tz = zoneSelect(set.TZ_NAME || browserZone());
    const save = h('button', { type: 'submit', class: 'btn btn-primary', text: 'Save' });
    const form = h('form', { class: 'site-form' },
      field('Server address', address, 'The site pings it once a minute for its player limit, and to cover moments the mod can’t report.'),
      field('Time zone', tz, 'Times on the server’s pages are shown in it. Search by city or region.'),
      h('div', { class: 'site-row' }, save), err, ok);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      say(err, '');
      ok.hidden = true;
      busy(save, async () => {
        try {
          W.server = await api(`/api/site/servers/${s.slug}/settings`, { MC_SERVER: address.value, TZ_NAME: tz.value });
          W.saved = true;
          stepFinish();
        } catch (x) { say(err, x.message); }
      });
    });

    const iErr = errorLine();
    const iOk = h('p', { class: 'site-ok', role: 'status', hidden: true });
    const iEmail = input({ type: 'email', autocomplete: 'off', placeholder: 'friend@example.org' });
    const iRole = h('select', { class: 'adm-input' }, h('option', { value: 'admin', text: 'Admin' }), h('option', { value: 'member', text: 'Member' }));
    const iGo = h('button', { type: 'submit', class: 'btn', text: 'Invite' });
    const invite = h('form', { class: 'site-form' },
      h('div', { class: 'site-inline' }, iEmail, iRole, iGo),
      h('span', { class: 'site-hint', text: 'They get an email, and sign in to mcstats.live with that address (making an account if they don’t have one). Admins can use the Admin page; you can change anyone’s access later on its Roles tab.' }),
      iErr, iOk);
    invite.addEventListener('submit', (e) => {
      e.preventDefault();
      say(iErr, '');
      iOk.hidden = true;
      busy(iGo, async () => {
        try {
          await api(`/api/site/servers/${s.slug}/invite`, { email: iEmail.value, role: iRole.value });
          iOk.textContent = `Invited ${iEmail.value}.`;
          iOk.hidden = false;
          iEmail.value = '';
        } catch (x) { say(iErr, x.message); }
      });
    });

    // Web chat and Liveview are switched on and off in the mod's own file on the Minecraft server, not here, so
    // this says where that file is and which line does what. The file is named for the edition picked earlier.
    const code = (text) => h('code', { text });
    const PAPER_FILE = 'plugins/mcstats/mcstats-chat.properties', MOD_FILE = 'config/mcstats-chat.properties';
    const file = W.edition === 'paper' ? [code(PAPER_FILE)]
      : W.edition === 'fabric' || W.edition === 'forge' ? [code(MOD_FILE)]
      : [code(PAPER_FILE), ' (Paper) or ', code(MOD_FILE), ' (Fabric and Forge)'];
    const live = h('div', {},
      h('p', { class: 'site-sub' }, 'Both are on from the start. To turn one off, open ', ...file,
        ' on the Minecraft server, change its line from ', code('true'), ' to ', code('false'),
        ' and save. The mod notices within a few seconds, with no restart, and updating the mod keeps what you set.'),
      h('ul', { class: 'wiz-list' },
        h('li', {}, h('strong', { text: 'Web chat ' }), code('web_chat'), ': people on your server’s page can send messages into the game, where they show as ',
          code('[Web] Name: message'), '. Who may send is on the Admin page, under Roles.'),
        h('li', {}, h('strong', { text: 'Liveview ' }), code('liveview'), ': owners and admins can watch the world in 3D from the Liveview tab. Who may is on the Admin page, under Roles.'),
        h('li', {}, h('strong', { text: 'Liveview controls ' }), code('liveview_control'), ': owners and admins can run console commands and move items in chests from the website. Under Roles, leave Liveview controls ticked only for people you’d make an operator.')));

    const head = shareParts();
    frame(`${s.name} is set up`, s.info.first_upload_at ? 'Its stats fill in as things happen on the server.' : 'Its stats fill in once the mod’s first upload arrives (the Connect the mod step).',
      ...head,
      h('h2', { class: 'site-h2 wiz-optional', text: 'Optional settings' }),
      h('p', { class: 'site-sub', text: 'None of this is needed now. All of it, and teams, players’ real names and chat rules, can be changed later on the server’s Admin page.' }),
      form,
      // what's worth knowing but not deciding now, folded away so the page ends at the button
      h('details', { class: 'site-more wiz-fold' }, h('summary', { text: 'Invite admins' }), invite),
      h('details', { class: 'site-more wiz-fold' }, h('summary', { text: 'Web chat and Liveview' }), live),
      h('div', { class: 'site-row' }, openButton('btn site-go')));
  }

  // Opens the server's page (and marks setup finished, src/site/site.js /open).
  function openButton(cls = 'btn btn-primary site-go') {
    const open = h('button', { type: 'button', class: cls, text: 'Open my server' });
    open.addEventListener('click', () => busy(open, async () => {
      const r = await api(`/api/site/servers/${W.server.slug}/open`, {});
      location.assign(r.url);
    }));
    return open;
  }

  // How players get in, for the last step: the address for a public server; for a private one, a join link (or
  // the server's name and password).
  function shareParts() {
    const s = W.server;
    const open = openButton('btn btn-primary'); // the same size as the Copy beside it
    const head = [h('p', {}, 'Its address: ', h('a', { href: s.url, text: s.url }))];
    const area = h('textarea', { class: 'adm-input wiz-config', readonly: true, rows: '3' });

    // public: the address is all anyone needs
    if (s.info.public) {
      area.value = `See our server’s stats on mcstats.live: ${s.url}`;
      return [...head,
        h('p', { class: 'site-sub', text: 'It’s public: anyone with the address can see the stats.' }),
        h('p', { class: 'site-label', text: 'Send this to your players:' }),
        area, h('div', { class: 'site-row' }, copyButton(() => area.value, 'Copy'), open)];
    }

    // private: a join link lets players straight in; without one they type the server's name and its password
    const err = errorLine();
    const setLink = (btn, on) => busy(btn, async () => {
      say(err, '');
      try {
        W.server = await api(`/api/site/servers/${s.slug}/joinlink`, { on });
        stepFinish();
      } catch (x) { say(err, x.message); }
    });
    const linkButton = (text, on, cls = 'btn') => {
      const b = h('button', { type: 'button', class: cls, text });
      b.addEventListener('click', () => setLink(b, on));
      return b;
    };
    if (s.join_link) {
      area.value = `See our server’s stats on mcstats.live: ${s.join_link}`;
      area.rows = 2;
      return [...head,
        h('p', { class: 'site-sub', text: 'It’s private: players get in with the join link, or with the server’s name and join password.' }),
        h('p', { class: 'site-label', text: 'Send this to your players:' }),
        area,
        h('p', { class: 'site-hint', text: 'The link lets in anyone who opens it, with nothing to type, so send it only to your players. If it gets out, make a new link: the old one stops working. You can do both later too, on the server’s Admin page, under Server.' }),
        err,
        h('div', { class: 'site-row' }, copyButton(() => area.value, 'Copy'), linkButton('New link', true), linkButton('Turn off the link', false, 'btn btn-quiet'), open)];
    }
    area.value = `See our server’s stats on mcstats.live: ${location.origin}/join?server=${s.slug}\nServer name: ${s.slug}\nPassword: (ask me)`;
    return [...head,
      h('p', { class: 'site-sub', text: 'It’s private: players need the join password to see the stats.' }),
      h('p', { class: 'site-label', text: 'The easy way: a join link' }),
      h('p', { class: 'site-hint', text: 'One link to send your players. Opening it lets them straight in: no server name or password to type.' }),
      h('div', { class: 'site-row' }, linkButton('Create a join link', true, 'btn btn-primary')),
      err,
      h('p', { class: 'site-label wiz-or', text: 'Or send this, with the password:' }),
      area, h('div', { class: 'site-row' }, copyButton(() => area.value, 'Copy'), open)];
  }

  async function newPage() {
    W.me = await api('/api/site/me').catch(() => ({ email: null, servers: [] }));
    if (!W.me.email) return show(1);
    const want = params.get('server');
    const pick = want ? W.me.servers.find((x) => x.slug === want) : (!params.has('fresh') && W.me.servers.find((x) => x.step < LAST));
    if (pick || (want && W.me.super)) {
      W.server = { slug: pick?.slug || want };
      try {
        await refreshServer();
      } catch {
        W.server = null;
        return show(2);
      }
      const asked = Number(params.get('step'));
      return show(asked >= 3 && asked <= Math.min(LAST, W.server.step) ? asked : Math.max(3, Math.min(LAST, W.server.step)));
    }
    show(2);
  }

  // The top bar says who's signed in, on every one of these pages: their picture (src/accounts/picture.js: a Minecraft head,
  // their Google picture, one they uploaded, or the first letter of their email) in a square (the whole address is
  // its tooltip), a link to /account. Beside it, "Your servers": a link to /servers that
  // opens a list of them when pointed at or focused, each one a link straight to that server.
  // Its words are in the landing page's language when it's in one (src/pages/lang.js; public/js/home/home.js puts the rest of the page
  // in place); the site's other pages are in English. scripts/i18n-check.mjs checks what TL says.
  const TL = (s, vars) => {
    const to = window.MCS_HOME_I18N?.strings[s] ?? window.MCS_I18N?.strings[s];
    const out = typeof to === 'string' ? to : to?.other ?? s;
    return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : out;
  };
  const acct = h('a', { class: 'btn btn-quiet acct-btn top-acct', href: '/account', hidden: true });
  const chevron = () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({ class: 'top-chev', width: '9', height: '6', viewBox: '0 0 9 6', 'aria-hidden': 'true', 'shape-rendering': 'crispEdges', fill: 'currentColor' })) svg.setAttribute(k, v);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M0 0h9v2H0zM1 2h7v1H1zM2 3h5v1H2zM3 4h3v1H3zM4 5h1v1H4z');
    svg.append(path);
    return svg;
  };
  const mineLabel = h('span');
  const mineLink = h('a', { class: 'top-link top-mine', href: '/servers', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-current': page === 'servers' ? 'page' : null }, mineLabel, chevron());
  const mineList = h('div', { class: 'top-drop', role: 'menu', 'aria-label': TL('Your servers') });
  window.mcstatsUI?.holdScroll(mineList); // a long list scrolled to its end doesn't scroll the page on (public/js/shared/ui.js)
  const mine = h('div', { class: 'top-menu top-acct', hidden: true }, mineLink, mineList);
  // (ahead of the light/dark switch, or of the group it's in with the language menu, on the landing page)
  (toggle?.closest('.top-prefs') ?? toggle)?.before(mine, acct);
  // the list: asked for the first time the menu opens, and again if that was over a minute ago
  let mineAt = 0, mineOpen = false, mineTimer = 0;
  const mineRow = (sv) => {
    const state = sv.access === false || sv.access == null ? 'none' : sv.status;
    const what = state === 'up' ? (sv.online ? TL('{n} online', { n: sv.online }) : TL('Nobody on')) : state === 'down' ? TL('Offline') : state === 'paused' ? TL('Paused') : '';
    return h('a', { class: 'top-drop-row', role: 'menuitem', href: sv.access === false ? `/join?server=${encodeURIComponent(sv.slug)}` : `/${sv.slug}` },
      h('span', { class: 'my-dot', 'data-state': state }), h('span', { class: 'top-drop-name', text: sv.name || sv.slug }),
      what ? h('span', { class: 'top-drop-what', text: what }) : null);
  };
  const drawMine = (servers) => mineList.replaceChildren(
    ...(servers == null ? [h('p', { class: 'top-drop-note', text: TL('Loading…') })]
      : servers.length ? servers.map(mineRow)
        : [h('p', { class: 'top-drop-note', text: TL('No servers yet. Join one or create your own, and it shows up here.') })]),
    h('a', { class: 'top-drop-all', role: 'menuitem', href: '/servers', text: servers?.length ? TL('Manage your servers') : TL('Open your servers') }));
  drawMine(null);
  const openMine = (on) => {
    clearTimeout(mineTimer);
    if (on === mineOpen) return;
    mineOpen = on;
    mine.classList.toggle('open', on);
    mineLink.setAttribute('aria-expanded', String(on));
    if (on && Date.now() - mineAt > 60000) {
      mineAt = Date.now();
      api('/api/site/mine').then((r) => drawMine(r.servers || []), () => { mineAt = 0; drawMine([]); });
    }
  };
  // a moment's grace on the way out, so crossing the gap to the list doesn't close it
  mine.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') openMine(true); });
  mine.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') { clearTimeout(mineTimer); mineTimer = setTimeout(() => openMine(false), 160); } });
  mine.addEventListener('focusin', () => openMine(true));
  mine.addEventListener('focusout', (e) => { if (!mine.contains(e.relatedTarget)) openMine(false); });
  mine.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mineOpen) { openMine(false); mineLink.blur(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...mineList.querySelectorAll('a')];
    if (!items.length) return;
    e.preventDefault();
    openMine(true);
    const i = items.indexOf(document.activeElement);
    (items[e.key === 'ArrowDown' ? Math.min(items.length - 1, i + 1) : i - 1] ?? mineLink).focus();
  });
  function markAccount(email, picture = null) {
    const small = matchMedia('(max-width: 640px)').matches;
    mine.hidden = !email;
    mineLabel.textContent = small ? TL('Servers') : TL('Your servers');
    acct.className = email ? `acct-btn acct-me top-acct${picture?.url ? ' has-pic' : ''}` : 'btn btn-quiet acct-btn top-acct';
    if (email) acct.replaceChildren(pictureEl(picture, email));
    else acct.textContent = TL('Sign in');
    acct.title = email ? TL('Signed in as {email}', { email }) : '';
    if (email) acct.setAttribute('aria-label', TL('Account: {email}', { email }));
    else acct.removeAttribute('aria-label');
    acct.hidden = page === 'account' && !email;
  }
  meNow().then((me) => markAccount(me.email, me.picture));
  const fail = (x) => main.replaceChildren(h('section', { class: 'card site-card' }, h('p', { class: 'site-err', text: x.message })));

  if (page === 'join') joinPage();
  else if (page === 'account') accountPage().catch(fail);
  else if (page === 'new') newPage().catch(fail);
  else if (page === 'mod') modPage().catch(fail);
  else if (page === 'servers') serversPage().catch(fail);
})();
