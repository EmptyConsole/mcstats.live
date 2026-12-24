// "Our partners" on the landing page: which servers' banners are there. The site's operators choose on /internal/servers
// (src/site/internal.js; server_limits.featured in the DIRECTORY).
//
// Two were made by hand and are in public/index.html, each marked with its server's id (data-server): the Worker takes one away when
// it isn't chosen any more. Any other server's is made here, in the same shape, from what its admins have set as its name, icon,
// description and address (Admin → Server). Only a public server's, since anyone can read it.
import { tenantStub } from '../core/tenantenv.js';

const KEEP_MS = 60_000;
export const BY_HAND = ['83bcd760c3c433c9', '781d18e6a1dc8825'];
let kept = { at: 0, value: null };
export const forgetPartners = () => { kept = { at: 0, value: null }; };

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function banner(s) {
  const at = `/${encodeURIComponent(s.slug)}`, icon = s.icon_at ? `${at}/api/icon?v=${Number(s.icon_at)}` : '/icons/favicon-192.png';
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

// { gone: ids of the ones by hand that aren't to show, more: the others' banners }. When it can't be looked up, the page is as it comes.
async function homePartners(env) {
  if (kept.value && Date.now() - kept.at < KEEP_MS) return kept.value;
  try {
    const { results } = await env.DIRECTORY.prepare(
      'SELECT l.server_id AS id, l.featured, s.slug, s.name, s.public, s.closed_at FROM server_limits l LEFT JOIN servers s ON s.id = l.server_id WHERE l.featured = 1 OR l.server_id IN (?, ?) ORDER BY l.position'
    ).bind(...BY_HAND).all();
    const hidden = (r) => !r.featured || (r.slug && (!r.public || r.closed_at));
    const others = results.filter((r) => r.slug && !BY_HAND.includes(r.id) && !hidden(r));
    const more = await Promise.all(others.map(async (r) => {
      try {
        const own = await tenantStub(env, r.id).banner();
        return own ? banner({ ...r, ...own }) : '';
      } catch (err) {
        console.error(`partners: ${r.slug}:`, err.message);
        return '';
      }
    }));
    kept = { at: Date.now(), value: { gone: results.filter((r) => BY_HAND.includes(r.id) && hidden(r)).map((r) => r.id), more: more.join('') } };
  } catch (err) {
    console.error('partners:', err.message);
    kept = { at: Date.now(), value: kept.value || { gone: [], more: '' } };
  }
  return kept.value;
}

// Puts them on the landing page as it's sent (src/index.js homePage).
export async function withPartners(rw, env) {
  const { gone, more } = await homePartners(env);
  if (gone.length) rw = rw.on('article.home-partner[data-server]', { element(e) { if (gone.includes(e.getAttribute('data-server'))) e.remove(); } });
  return more ? rw.on('.home-partner-open', { element(e) { e.before(more, { html: true }); } }) : rw;
}
