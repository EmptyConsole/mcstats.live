// What's at a server's address until a Minecraft server is linked to it: no stats page, since there's nothing to show. Its owner
// is sent on to /new, which has the mod's download and the command (src/index.js); everyone else gets this. It says nothing of a
// private server, whose visitors never get this far.
import { GTAG } from './gtag.js';

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function unlinkedPage({ name, slug, signedIn, method }) {
  const next = `/account?${new URLSearchParams({ next: `/new?server=${slug}` })}`;
  const html = `<!doctype html><html lang="en" data-theme="dark"><head>${GTAG}<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(name)} · mcstats.live</title>
<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400..800&family=Jersey+15&display=swap">
<link rel="stylesheet" href="/style.css">
<script>try { if (localStorage.getItem('theme') === 'light') document.documentElement.dataset.theme = 'light'; } catch {}</script>
</head><body class="site"><main class="site-main"><section class="card site-card">
<h1 class="site-title">${esc(name)} isn’t linked yet</h1>
<p class="site-sub">Its stats will be here once its owner links their Minecraft server.</p>
<p class="site-sub">${signedIn ? 'Is this your server? Sign in with the account that made this page to link it.' : `Is this your server? <a href="${esc(next)}">Sign in to link it</a>.`}</p>
<p class="site-sub"><a href="/">What is mcstats.live?</a></p>
</section></main></body></html>`;
  return new Response(method === 'HEAD' ? null : html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}
