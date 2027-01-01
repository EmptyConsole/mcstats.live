// What's at a server's address until a Minecraft server is linked to it: no stats page, since there's nothing to show. Its admins
// get the server's own top bar, with linking it as the one tab. Under it its owner has /new's Link step (linkPage: public/js/site/site.js
// draws it, and says own), and its other admins, who can't use /new's API, a shorter list with the command. Everyone else is told
// it isn't linked yet. It says nothing of a private server, whose visitors never get this far.
import { GTAG } from './gtag.js';

const HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-MCS-Unlinked': '1' };
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const tabs = (name, slug) => `<div class="top-id">
<a class="home-link" href="/" title="Back to mcstats.live" aria-label="Back to mcstats.live"><span class="logo" aria-hidden="true"></span></a>
<a class="brand" href="/${esc(slug)}" title="${esc(name)}"><span>${esc(name)}</span></a>
<div class="live unlinked" title="Not linked"><span class="dot"></span><span>Not linked</span></div></div>
<nav class="tabs" aria-label="Pages"><a href="/${esc(slug)}" aria-current="page">Link mcstats.live mod</a></nav>`;
const bar = (name, slug) => `<header class="top"><div class="top-left">${tabs(name, slug)}</div>
<div class="top-right"><a class="btn btn-quiet" href="/servers">Your servers</a></div></header>`;

// Once it's linked, this address is the server's page: the header below is gone, and the page opens it by itself.
const WATCH = `<script>setInterval(async () => {
  if (document.hidden) return;
  try { const r = await fetch(location.href, { method: 'HEAD', cache: 'no-store' }); if (r.ok && !r.headers.has('X-MCS-Unlinked')) location.reload(); } catch {}
}, 5000);
document.getElementById('copy').addEventListener('click', async (e) => {
  try { await navigator.clipboard.writeText(document.getElementById('command').textContent); e.target.textContent = 'Copied'; } catch { getSelection().selectAllChildren(document.getElementById('command')); }
});</script>`;

// For its owner. html: /new's page.
export function linkPage({ name, slug, html }) {
  const gone = { element(e) { e.remove(); } };
  const res = new HTMLRewriter()
    .on('title', { element(e) { e.setInnerContent(`${name} · mcstats.live`); } })
    .on('link[rel="canonical"]', gone).on('meta[name="description"]', gone)
    .on('head', { element(e) { e.append('<meta name="robots" content="noindex">', { html: true }); } })
    .on('body', { element(e) { e.setAttribute('data-server', slug); } })
    .on('.top-left', { element(e) { e.setInnerContent(tabs(name, slug), { html: true }); } })
    .transform(html);
  return new Response(res.body, { headers: HEADERS });
}

// command: the setup command, for its admins only; null for everyone else.
export function unlinkedPage({ name, slug, signedIn, method, command = null }) {
  const next = `/account?${new URLSearchParams({ next: `/new?server=${slug}` })}`;
  const html = `<!doctype html><html lang="en" data-theme="dark"><head>${GTAG}<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(name)} · mcstats.live</title>
<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400..800&family=Jersey+15&display=swap">
<link rel="stylesheet" href="/style.css">
<script>try { if (localStorage.getItem('theme') === 'light') document.documentElement.dataset.theme = 'light'; } catch {}</script>
</head><body class="site">${command ? bar(name, slug) : ''}<main class="site-main"><section class="card site-card">
${command ? `<h1 class="site-title">Link your Minecraft server</h1>
<p class="site-sub">${esc(name)}’s page opens once its Minecraft server is linked.</p>
<ol class="site-sub">
<li><a href="/mod">Download the mod</a> for your server’s software and Minecraft version.</li>
<li>Put it in the server’s <b>mods</b> folder (<b>plugins</b> on Paper) and restart the server.</li>
<li>Run this in the server console, or in game as an operator:</li>
</ol>
<div class="wiz-command"><code id="command">${esc(command)}</code><button type="button" class="btn btn-primary" id="copy">Copy</button></div>
<p class="site-sub" style="margin-top:14px">This page moves on by itself once it’s linked. Don’t share the command, since it links a server to this page.</p>${WATCH}` : `<h1 class="site-title">${esc(name)} isn’t linked yet</h1>
<p class="site-sub">Its stats will be here once its owner links their Minecraft server.</p>
<p class="site-sub">${signedIn ? 'Is this your server? Sign in with the account that made this page to link it.' : `Is this your server? <a href="${esc(next)}">Sign in to link it</a>.`}</p>
<p class="site-sub"><a href="/">What is mcstats.live?</a></p>`}
</section></main></body></html>`;
  return new Response(method === 'HEAD' ? null : html, { headers: HEADERS });
}
