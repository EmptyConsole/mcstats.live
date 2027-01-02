// "Our partners" on the landing page, and the ones under the form on /join: which servers' banners are there, and in what order. The
// site's operators choose on /internal/servers and its Partners part (src/site/internal.js); it's server_limits.featured and
// position, and site_settings join_partners, in the DIRECTORY.
//
// Two were made by hand and are in public/index.html, each marked with its server's id (data-server): the Worker puts them in their
// place, or leaves one out when it isn't chosen any more. Their descriptions are the servers' own (Admin → Server), put in over the
// words in the page, which stay only where a server has none; their addresses, tags, art and links are the page's. Any other server's is made here, in the same shape, from what its admins have set as its name, icon,
// description and address (Admin → Server), with whether it's cracked or premium (src/stats/cracked.js). Only a public server's, since
// anyone can read it. The cracked/premium tags are off unless they're switched on for all the banners at once (site_settings partner_tags, '1' for on).
// What's behind each, by hand or not, is what's behind the header of the server's own page (Admin → Layout & UI → Header backdrop): its
// icon blown up only where that's what its admins chose.
import { tenantStub } from '../core/tenantenv.js';
import { BANNER_BGS } from '../pages/layout.js';
import { lookOf } from '../pages/look.js';

const KEEP_MS = 60_000;
// what /join says of the two made by hand; their addresses follow the DIRECTORY when it knows them
const HAND = [
  { id: '83bcd760c3c433c9', slug: 'wysterncraft', name: 'WysternCraft', icon: '/partners/wysterncraft.png' },
  { id: '781d18e6a1dc8825', slug: 'plex-smp', name: 'PLEX SMP', icon: '/partners/plex-smp.png' },
];
export const BY_HAND = HAND.map((s) => s.id);
export const ON_JOIN = 3; // how many /join shows at first; the rest are behind its “View more…”
export const JOIN_MAX = 12; // how many it may have in all
let kept = { at: 0, value: null };
export const forgetPartners = () => { kept = { at: 0, value: null }; };

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const pageOf = (s) => `/${encodeURIComponent(s.slug)}`;
const iconOf = (s) => s.icon || (s.icon_at ? `${pageOf(s)}/api/icon?v=${Number(s.icon_at)}` : '/icons/favicon-192.png');

// The cracked/premium tag beside a name, the same as in the banners made by hand, word for word, so the page's translations fit it.
// Nothing for a server nobody can be told by yet.
const TAGS = {
  cracked: ['Cracked', 'Anyone can join, with or without a paid Minecraft account. Names aren’t checked with Mojang, so a name alone doesn’t prove who a player is.'],
  premium: ['Premium', 'Only paid Minecraft: Java Edition accounts can join. Mojang checks every player, so each name belongs to its owner.'],
};
function authTag(s) {
  const words = TAGS[s.accounts], tip = `auth-tip-${esc(s.id)}`;
  return words ? `<span class="auth-tag home-partner-auth" data-kind="${s.accounts}">
              <button type="button" class="auth-tag-btn" aria-describedby="${tip}"><span class="auth-lock" aria-hidden="true"></span><span class="auth-tag-text">${words[0]}</span></button>
              <span class="auth-tip" id="${tip}" role="tooltip"><strong>${words[0]} server</strong><span>${words[1]}</span></span>
            </span>` : '';
}

// The attributes that give a banner its server's own backdrop (public/style.css, by data-bg): 'art' the icon blown up, 'accent',
// 'night', or '' for plain. As on the server's page, the art needs an icon of its own.
function backdrop(s) {
  const bg = BANNER_BGS.includes(s.bg) && (s.bg !== 'art' || s.icon || s.icon_at) ? s.bg : '';
  const { accent } = lookOf({ ACCENT: s.accent });
  const style = bg === 'art' ? `--art: url('${iconOf(s)}')` : bg === 'accent' ? `--partner-accent: ${accent.startsWith('#') ? accent : `var(--accent-${accent})`}` : '';
  return `data-bg="${bg}"${style && ` style="${style}"`}`;
}

function banner(s, tags) {
  const at = pageOf(s), icon = iconOf(s);
  return `<article class="home-partner" data-server="${esc(s.id)}" ${backdrop(s)}>
        <span class="home-partner-art" aria-hidden="true"></span>
        <img class="home-partner-icon" src="${icon}" alt="" width="64" height="64">
        <div class="home-partner-text">
          <div class="home-partner-title"><h3 class="home-partner-name" data-l10n-skip><a class="home-partner-link" href="${at}#/">${esc(s.name)}</a></h3>${tags ? authTag(s) : ''}</div>
          ${s.about ? `<p class="home-partner-about" data-l10n-skip>${esc(s.about)}</p>` : ''}
          ${s.address ? `<div class="home-partner-ips"><button type="button" class="home-partner-ip" data-copy="${esc(s.address)}" title="Copy the Java address"><span data-l10n-skip>Java</span><code>${esc(s.address)}</code></button></div>` : ''}
          <div class="home-partner-actions"><a class="home-partner-go" href="${at}#/">View their stats</a></div>
        </div>
      </article>
      `;
}

// One on /join: its icon and name over the same backdrop, the whole of it a link to the server's page.
function joinRow(s) {
  const icon = iconOf(s);
  return `<a class="join-partner" data-server="${esc(s.id)}" href="${pageOf(s)}#/" ${backdrop(s)}>
        <span class="join-partner-art" aria-hidden="true"></span>
        <img class="join-partner-icon" src="${icon}" alt="" width="40" height="40">
        <span class="join-partner-name">${esc(s.name)}</span>
        <svg class="join-partner-go" viewBox="0 0 6 10" width="12" height="20" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true"><path d="M0 0h2v2H0zM2 2h2v2H2zM4 4h2v2H4zM2 6h2v2H2zM0 8h2v2H0z"/></svg>
      </a>
      `;
}

// The row an id stands for: { id, slug, name, public, closed_at }. One made by hand is known even where there's no such server (a
// developer's machine); its banner and icon are the ones made for it.
const handOf = (id) => HAND.find((s) => s.id === id);
const whole = (r) => (r.slug ? r : { ...r, ...handOf(r.id), public: 1, closed_at: null, unknown: true });
const shows = (r) => !!(r.slug && r.public && !r.closed_at);

// What's chosen, whether or not it can show: { home: rows in order, join: rows in order, custom, tags }. /join has the
// landing page's until someone picks its own (site_settings join_partners, a JSON list of ids).
export async function chosenPartners(env) {
  const [home, picked, set, on] = (await env.DIRECTORY.batch([
    env.DIRECTORY.prepare(`SELECT l.server_id AS id, s.slug, s.name, s.public, s.closed_at FROM server_limits l LEFT JOIN servers s ON s.id = l.server_id
      WHERE l.featured = 1 ORDER BY l.position, l.server_id`),
    env.DIRECTORY.prepare(`SELECT j.value AS id, s.slug, s.name, s.public, s.closed_at
      FROM json_each((SELECT value FROM site_settings WHERE key = 'join_partners')) j LEFT JOIN servers s ON s.id = j.value ORDER BY j.key`),
    env.DIRECTORY.prepare("SELECT 1 FROM site_settings WHERE key = 'join_partners'"),
    env.DIRECTORY.prepare("SELECT 1 FROM site_settings WHERE key = 'partner_tags' AND value = '1'"),
  ])).map((r) => r.results);
  const known = (list) => list.filter((r) => r.slug || handOf(r.id)).map(whole);
  const custom = set.length > 0, all = known(home);
  return { home: all, custom, tags: on.length > 0, join: custom ? known(picked) : all.filter(shows).slice(0, JOIN_MAX) };
}

// { home: [{ id, html, about, backdrop }] in order (html is null for one made by hand: the page has it, and about and backdrop go in it), join: the links on /join, in order, tags: whether the
// cracked/premium tags show }. Null when it
// can't be looked up: the pages are then as they come, without the tags.
async function partners(env) {
  if (kept.value && Date.now() - kept.at < KEEP_MS) return kept.value;
  try {
    const { home, join, tags } = await chosenPartners(env);
    const on = [...new Map([...home, ...join].filter(shows).map((r) => [r.id, r])).values()];
    // what its admins have set as its icon, description and address, from its own object
    const own = new Map(await Promise.all(on.map(async (r) => {
      const hand = handOf(r.id);
      let its = null;
      try {
        if (!r.unknown) its = await tenantStub(env, r.id).banner();
      } catch (err) {
        console.error(`partners: ${r.slug}:`, err.message);
      }
      // (one made by hand shows even when its server can't be asked, with the words and the art it has in the page)
      if (hand) return [r.id, { ...hand, slug: r.slug, about: its?.about || '', bg: its ? its.bg : 'art', accent: its?.accent }];
      return [r.id, its && { ...r, ...its }];
    })));
    const ready = (list) => list.map((r) => own.get(r.id)).filter(Boolean);
    kept = { at: Date.now(), value: {
      home: ready(home).map((s) => ({ id: s.id, html: handOf(s.id) ? null : banner(s, tags), about: s.about, backdrop: backdrop(s) })),
      join: ready(join).map(joinRow),
      tags,
    } };
  } catch (err) {
    console.error('partners:', err.message);
    kept = { at: Date.now(), value: kept.value };
  }
  return kept.value;
}

// A banner made by hand, with its server's own description in place of the one in the page.
const withAbout = (html, about) => (about ? html.replace(/(<p class="home-partner-about"[^>]*>)[\s\S]*?(<\/p>)/, (_, open, close) => open + esc(about) + close) : html);

// With its server's own backdrop in place of the page's art.
const withBackdrop = (html, attrs) => html.replace(/^(<article class="home-partner" data-server="[^"]+")[^>]*>/, (_, open) => `${open} ${attrs}>`);

// And without its cracked/premium tag, unless those are switched on.
const withoutTag = (html) => html.replace(/<span class="auth-tag home-partner-auth"[\s\S]*?<\/button>\s*<span class="auth-tip"[\s\S]*?<\/span><\/span>\s*<\/span>\s*/g, '');

// The landing page's html with its banners in the chosen order (src/index.js homePage): the ones made by hand are lifted out of the
// page and put back in their places among the others.
export async function withPartners(html, env) {
  const chosen = await partners(env);
  if (!chosen) return withoutTag(html);
  const made = new Map();
  const rest = html.replace(/<article class="home-partner" data-server="([^"]+)"[\s\S]*?<\/article>\s*/g, (all, id) => { made.set(id, chosen.tags ? all : withoutTag(all)); return ''; });
  return rest.replace('<div class="home-partner-open">', (open) => chosen.home.map((s) => s.html ?? withBackdrop(withAbout(made.get(s.id) ?? '', s.about), s.backdrop)).join('') + open);
}

// The ones on /join (src/index.js joinHtml); public/js/site/site.js keeps them under the form it draws, and opens the rest.
export async function withJoinPartners(rw, env) {
  const join = (await partners(env))?.join ?? HAND.map((s) => joinRow({ ...s, bg: 'art' }));
  const more = join.slice(ON_JOIN).join('');
  return join.length ? rw.on('#site-main', { element(e) {
    e.append(`<section class="join-partners" id="join-partners" data-where="partners" aria-labelledby="join-partners-title">
      <h2 class="join-partners-title" id="join-partners-title">Or check out one of our partners:</h2>
      ${join.slice(0, ON_JOIN).join('')}${more && `<div class="join-partners-rest" id="join-partners-rest" hidden>${more}</div>
      <button type="button" class="btn join-partners-more" aria-expanded="false" aria-controls="join-partners-rest">View more…</button>`}</section>`, { html: true });
  } }) : rw;
}
