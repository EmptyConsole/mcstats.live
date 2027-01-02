// Search engines. The site's own pages are indexed (titles, descriptions and canonical addresses are in public/*.html,
// robots.txt next to them); a server's pages are not, unless it's public and its owner said yes in Admin → Server →
// Who can see it (INDEXABLE, and servers.indexable in the directory for the sitemap).
//
//   GET /sitemap.xml   the site's pages, then every server that may be indexed

const SITE = ['/', '/mod', '/new', '/join', '/privacy', '/terms', '/security'];

export const indexable = (settings) => settings.PUBLIC === '1' && settings.INDEXABLE === '1';

const origin = (env, url) => (env.SITE_ORIGIN || url.origin).replace(/\/+$/, '');

// The address a server's page is indexed under: always the site's own domain, without the query string.
export const canonicalOf = (env, url) => `${origin(env, url)}${url.pathname.replace(/\/+$/, '') || '/'}`;

// What only search engines read on the page of a server that may be indexed: its address, its description, and the same
// as structured data (schema.org), which says the page is about a Minecraft server. Nothing here that the page doesn't show.
export function serverHead(env, url, { name, title, description, image }) {
  const at = canonicalOf(env, url);
  const attr = (v) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  const data = {
    '@context': 'https://schema.org', '@type': 'WebPage', '@id': at, url: at, name: title, description,
    isPartOf: { '@id': `${origin(env, url)}/#website` },
    about: { '@type': 'GameServer', name, game: { '@type': 'VideoGame', name: 'Minecraft' }, ...(image && { image }) },
  };
  return `<link rel="canonical" href="${attr(at)}"><meta name="description" content="${attr(description)}"><meta property="og:url" content="${attr(at)}">`
    // (a name or description can't end the script early)
    + `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

// The same page for a crawler (or a person) without JavaScript, who would otherwise find only empty headings: app.js writes everything on it.
export function serverText({ name, description }) {
  const text = (v) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<noscript><section class="card site-card"><h1 class="site-title">${text(name)}: Minecraft server stats</h1><p class="site-sub">${text(description)}</p>`
    + '<p class="site-sub">This page needs JavaScript. <a href="/">What mcstats.live is</a></p></section></noscript>';
}

export async function sitemap(env, url) {
  const base = origin(env, url);
  // (a server that isn't linked yet has no page to list; a closed server keeps its row for a week, in case whoever closed it changes their mind: src/accounts/closing.js)
  const { results } = await env.DIRECTORY.prepare('SELECT slug FROM servers WHERE indexable = 1 AND closed_at IS NULL AND linked_at IS NOT NULL ORDER BY created_at').all();
  const locs = [...SITE.map((p) => base + p), ...results.map((r) => `${base}/${r.slug}`)];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
    locs.map((l) => `  <url><loc>${l.replace(/&/g, '&amp;')}</loc></url>\n`).join('')}</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
