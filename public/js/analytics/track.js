// Events for Google Analytics (GA4), sent through the Google tag every page loads (docs/HOW-IT-WORKS.md, "Analytics events"). Each one says what kind of thing
// happened and where it started, never who: no email, no server's name or address, no file or key.
//
//   cta_click      a link to /join, /new, /account or /mod was clicked   cta, ui_location, from_page
//   contact_click  a way to reach us was clicked (Discord, email)       method ('discord', 'email'), ui_location, from_page
//   partner_click  something on a partner's banner was clicked          action ('stats', 'website', 'address'), ui_location, from_page
//   discord_add_click  "Add to Discord", on Admin → Discord              ui_location, from_page
//   usage_alert_click  the usage page was opened from a warning          ui_location, from_page
//   mod_download   a mod jar was clicked                                 loader, mc_version, mod_version, ui_location, from_page
//   login          signing in worked                                     method ('password', 'google')
//   sign_up        a new account was made                                method ('email_code', 'email_link', 'google')
//   password_reset an existing account set a new password                method
//   server_join    the join form let someone in                          method ('password', 'no_password')
//   server_create  a server was made on /new                             server_visibility
//
// The last five also carry the cta, ui_location and from_page of the last link clicked in this tab (or 'direct'), so
// a sign-up can be traced back to, say, the header's "Link a server" on the homepage.
//
// Nothing is sent from a developer's machine (window.mcsDev, AGENTS.md).
(() => {
  const w = window;
  w.dataLayer = w.dataLayer || [];
  // the Google tag reads gtag() commands (arguments objects) off the data layer, not plain { event } objects
  const gtag = w.gtag || function gtag() { w.dataLayer.push(arguments); };
  const KEY = 'mcs_from';

  const PAGES = { '/': 'home', '/join': 'join', '/new': 'new', '/account': 'account', '/servers': 'servers', '/mod': 'mod' };
  const pageType = () => (/^\/internals(\/|$)/.test(location.pathname) ? 'internal' : PAGES[location.pathname.replace(/\/+$/, '') || '/'] || 'server');

  // where on the page: a data-where on the element or around it, else the header, the footer, or the section's id
  const where = (el) => el.closest('[data-where]')?.dataset.where
    || (el.closest('header.top') && 'header') || (el.closest('footer') && 'footer')
    || el.closest('section[id]')?.id || 'page';

  const CTAS = { '/join': 'join', '/new': 'create', '/account': 'sign_in', '/mod': 'get_mod' };
  const ctaOf = (a) => {
    let u;
    try { u = new URL(a.href, location.href); } catch { return null; }
    if (u.origin !== location.origin) return null;
    if (/^\/downloads\/[^/]+\.jar$/i.test(u.pathname)) return 'download';
    return CTAS[u.pathname.replace(/\/+$/, '')] || null;
  };

  const push = (event, params) => new Promise((resolve) => {
    // a developer's machine (window.mcsDev, set in <head>) loads no Google tag and sends nothing
    if (w.mcsDev) return resolve();
    // resolves once the event is sent, or after a moment if the tag is blocked or slow, so a page can wait for it
    // before moving on without ever being held up
    const t = setTimeout(resolve, 800);
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v != null && v !== ''));
    gtag('event', event, { ...clean, event_callback: () => { clearTimeout(t); resolve(); }, event_timeout: 800 });
  });

  const lastFrom = () => {
    try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { return {}; }
  };

  document.addEventListener('click', (e) => {
    const a = e.target instanceof Element && e.target.closest('a[href]');
    const cta = a && ctaOf(a);
    if (!cta) return;
    const from = { cta, ui_location: where(a), from_page: pageType() };
    try { sessionStorage.setItem(KEY, JSON.stringify(from)); } catch { /* private mode: events just say 'direct' */ }
    if (cta === 'download') {
      push('mod_download', { ...from, loader: a.dataset.loader || null, mc_version: a.dataset.mc || null, mod_version: a.dataset.version || null });
    } else push('cta_click', from);
  }, true);

  // the other clicks worth knowing of, which lead nowhere that's a cta above: what was clicked -> the event and what it says
  const CLICKS = [
    ['.home-partner-chip', 'contact_click', (e) => ({ method: e.matches('[href^="mailto:"]') ? 'email' : 'discord' })],
    ['.home-partner-link, .home-partner-go, .join-partner', 'partner_click', () => ({ action: 'stats' })],
    ['.home-partner-more', 'partner_click', () => ({ action: 'website' })],
    ['.home-partner-ip', 'partner_click', () => ({ action: 'address' })],
    ['a[href^="/api/discord/install"]', 'discord_add_click', () => ({})],
    ['[data-track="usage_alert_click"]', 'usage_alert_click', () => ({})],
  ];
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    for (const [what, event, more] of CLICKS) {
      const hit = e.target.closest(what);
      if (hit) return void push(event, { ...more(hit), ui_location: where(hit), from_page: pageType() });
    }
  }, true);

  // for the pages' own code: await mcsTrack('login', { method: 'password' }) before navigating away
  w.mcsTrack = (event, params = {}) => {
    const f = lastFrom();
    return push(event, { cta: f.cta || 'direct', ui_location: f.ui_location || 'direct', from_page: f.from_page || 'direct', ...params });
  };

  // Back from signing in with Google: the Worker can't send the event itself, so it leaves a cookie for one page
  // (src/accounts/google.js, mcs_signed: 'google' or 'google-new'), which is read once and cleared.
  const signed = /(?:^|;\s*)mcs_signed=(google(?:-new)?)(?:;|$)/.exec(document.cookie)?.[1];
  if (signed) {
    document.cookie = 'mcs_signed=; Path=/; Max-Age=0; Secure; SameSite=Lax';
    w.mcsTrack(signed === 'google-new' ? 'sign_up' : 'login', { method: 'google' });
    // and the site's own count of signed-in visits (public/js/analytics/visit.js), once it has loaded
    addEventListener('load', () => w.mcstatsVisit?.signedIn());
  }
})();
