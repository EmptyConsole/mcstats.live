// The Google tag (GA4), for the few pages the Worker writes itself. The static pages in public/ carry the same lines
// right after <head>; change both together. track.js sends the events (docs/HOW-IT-WORKS.md, "Analytics events").
// Never loaded on a developer's machine (AGENTS.md): window.mcsDev is true there, and it also turns off track.js and
// visit.js.
export const GTAG = `<script>window.mcsDev = /^(localhost|127(\\.\\d+){3}|\\[::1\\]|0\\.0\\.0\\.0|10(\\.\\d+){3}|192\\.168(\\.\\d+){2}|172\\.(1[6-9]|2\\d|3[01])(\\.\\d+){2})$|\\.(localhost|test|local)$/.test(location.hostname);
window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);}
if (!mcsDev) { gtag('js', new Date()); document.head.appendChild(Object.assign(document.createElement('script'), { async: true, src: 'https://www.googletagmanager.com/gtm.js?id=GTM-P48FXVKN' })); }</script>
<script src="/js/analytics/track.js" defer></script>`;
