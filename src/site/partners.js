// "Our partners" on the landing page, and the first two of them under the form on /join: which servers' banners are there. The site's operators choose on /internal/servers
// (src/site/internal.js; server_limits.featured in the DIRECTORY).
//
// Two were made by hand and are in public/index.html, each marked with its server's id (data-server): the Worker takes one away when
// it isn't chosen any more. Any other server's is made here, in the same shape, from what its admins have set as its name, icon,
// description and address (Admin → Server). Only a public server's, since anyone can read it.
import { tenantStub } from '../core/tenantenv.js';

const KEEP_MS = 60_000;
// what /join says of the two made by hand; their addresses follow the DIRECTORY when it knows them
const HAND = [
  { id: '83bcd760c3c433c9', slug: 'wysterncraft', name: 'WysternCraft', icon: '/partners/wysterncraft.png' },
  { id: '781d18e6a1dc8825', slug: 'plex-smp', name: 'PLEX SMP', icon: '/partners/plex-smp.png' },
];
export const BY_HAND = HAND.map((s) => s.id);
const ON_JOIN = 2; // how many /join has room for
let kept = { at: 0, value: null };
export const forgetPartners = () => { kept = { at: 0, value: null }; };

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const pageOf = (s) => `/${encodeURIComponent(s.slug)}`;
const iconOf = (s) => s.icon || (s.icon_at ? `${pageOf(s)}/api/icon?v=${Number(s.icon_at)}` : '/icons/favicon-192.png');

function banner(s) {
  const at = pageOf(s), icon = iconOf(s);
  return `<article class="home-partner" data-server="${esc(s.id)}" style="--art: url('${icon}')">
        <span class="home-partner-art" aria-hidden="true"></span>
        <img class="home-partner-icon" src="${icon}" alt="" width="64" height="64">
        <div class="home-partner-text">
          <div class="home-partner-title"><h3 class="home-partner-name" data-l10n-skip><a class="home-partner-link" href="${at}#/">${esc(s.name)}</a></h3></div>
          ${s.about ? `<p class="home-partner-about" data-l10n-skip>${esc(s.about)}</p>` : ''}
          ${s.address ? `<div class="home-partner-ips"><button type="button" class="home-partner-ip" data-copy="${esc(s.address)}" title="Copy the Java address"><span data-l10n-skip>Java</span><code>${esc(s.address)}</code></button></div>` : ''}
          <div class="home-partner-actions"><a class="home-partner-go" href="${at}#/">View their stats</a></div>
        </div>
      </article>
      `;
}

// One on /join: its icon and name over the same art, the whole of it a link to the server's page.
function joinRow(s) {
  const icon = iconOf(s);
  return `<a class="join-partner" data-server="${esc(s.id)}" href="${pageOf(s)}#/" style="--art: url('${icon}')">
        <span class="join-partner-art" aria-hidden="true"></span>
        <img class="join-partner-icon" src="${icon}" alt="" width="40" height="40">
        <span class="join-partner-name">${esc(s.name)}</span>
        <svg class="join-partner-go" viewBox="0 0 6 10" width="12" height="20" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M0 0h2v2H0zM2 2h2v2H2zM4 4h2v2H4zM2 6h2v2H2zM0 8h2v2H0z"/></svg>
      </a>
      `;
}

const joinRows = (servers) => servers.slice(0, ON_JOIN).map(joinRow).join('');

// { gone: ids of the ones by hand that aren't to show, more: the others' banners, join: the rows on /join }. When it can't be looked up, the page is as it comes.
async function homePartners(env) {
  if (kept.value && Date.now() - kept.at < KEEP_MS) return kept.value;
  try {
    const { results } = await env.DIRECTORY.prepare(
      'SELECT l.server_id AS id, l.featured, s.slug, s.name, s.public, s.closed_at FROM server_limits l LEFT JOIN servers s ON s.id = l.server_id WHERE l.featured = 1 OR l.server_id IN (?, ?) ORDER BY l.position'
    ).bind(...BY_HAND).all();
    const hidden = (r) => !r.featured || (r.slug && (!r.public || r.closed_at));
    const others = results.filter((r) => r.slug && !BY_HAND.includes(r.id) && !hidden(r));
    const more = (await Promise.all(others.map(async (r) => {
      try {
        const own = await tenantStub(env, r.id).banner();
        return own ? { ...r, ...own } : null;
      } catch (err) {
        console.error(`partners: ${r.slug}:`, err.message);
        return null;
      }
    }))).filter(Boolean);
    const gone = results.filter((r) => BY_HAND.includes(r.id) && hidden(r)).map((r) => r.id);
    // in the landing page's order: the ones by hand first
    const hand = HAND.filter((s) => !gone.includes(s.id)).map((s) => ({ ...s, slug: results.find((r) => r.id === s.id)?.slug || s.slug }));
    kept = { at: Date.now(), value: { gone, more: more.map(banner).join(''), join: joinRows([...hand, ...more]) } };
  } catch (err) {
    console.error('partners:', err.message);
    kept = { at: Date.now(), value: kept.value || { gone: [], more: '', join: joinRows(HAND) } };
  }
  return kept.value;
}

// Puts them on the landing page as it's sent (src/index.js homePage).
export async function withPartners(rw, env) {
  const { gone, more } = await homePartners(env);
  if (gone.length) rw = rw.on('article.home-partner[data-server]', { element(e) { if (gone.includes(e.getAttribute('data-server'))) e.remove(); } });
  return more ? rw.on('.home-partner-open', { element(e) { e.before(more, { html: true }); } }) : rw;
}

// The first two on /join (src/index.js joinHtml); public/js/site/site.js keeps them under the form it draws.
export async function withJoinPartners(rw, env) {
  const { join } = await homePartners(env);
  return join ? rw.on('#site-main', { element(e) {
    e.append(`<section class="join-partners" id="join-partners" data-where="partners" aria-labelledby="join-partners-title">
      <h2 class="join-partners-title" id="join-partners-title">Or check out one of our partners:</h2>
      ${join}</section>`, { html: true });
  } }) : rw;
}
