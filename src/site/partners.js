// "Our partners" on the landing page, and the ones under the form on /join: which servers' banners are there, and in what order. The
// site's operators choose on /internals/servers and its Partners part (src/site/internal.js); it's server_limits.featured and
// position, and site_settings join_partners, in the DIRECTORY.
//
// Two were made by hand and are in public/index.html, each marked with its server's id (data-server): the Worker puts them in their
// place, or leaves one out when it isn't chosen any more. Their descriptions are the servers' own (Admin → Server), put in over the
// words in the page, which stay only where a server has none; their addresses, tags, art and links are the page's. Any other server's is made here, in the same shape, from what its admins have set as its name, icon,
// description and address (Admin → Server), with whether it's cracked or premium (src/stats/cracked.js). Only a public server's, since
// anyone can read it. The cracked/premium tags are off unless they're switched on for all the banners at once (site_settings partner_tags, '1' for on).
//
// The addresses on a banner are the page's (by hand) or the server's own, until someone sets others on the Partners part: a list for
// that server, kept in site_settings partner_ips:<server id>. Its links, beside “View their stats”, are the page's or none until they're
// set there too (partner_links:<server id>).
import { tenantStub } from '../core/tenantenv.js';

const KEEP_MS = 60_000;
// what /join says of the two made by hand, and the addresses their banners have in public/index.html (for the Partners part to start from); their addresses follow the DIRECTORY when it knows them
const HAND = [
  { id: '83bcd760c3c433c9', slug: 'wysterncraft', name: 'WysternCraft', icon: '/partners/wysterncraft.png',
    ips: [{ label: 'Java', address: 'play.wysterncraft.xyz' }, { label: 'Eagler', address: 'wss://play.wysterncraft.xyz' }],
    links: [{ label: 'See it on Eaglercraft', url: 'https://eaglercraft.com/servers/wysterncraft' }] },
  { id: '781d18e6a1dc8825', slug: 'plex-smp', name: 'PLEX SMP', icon: '/partners/plex-smp.png',
    ips: [{ label: 'Java', address: 'play.plexsmp.xyz' }, { label: 'Bedrock', address: 'bedrock.plexsmp.xyz' }], links: [] },
];
export const BY_HAND = HAND.map((s) => s.id);
export const ON_JOIN = 3; // how many /join shows at first; the rest are behind its “View more…”
export const JOIN_MAX = 12; // how many it may have in all
let kept = { at: 0, value: null };

// What a button on a banner says on hover, for the labels the home page's dictionaries have words for. Any other says "Copy the address".
// (scripts/i18n-check.mjs finds them by `title:`.)
const COPY = { java: { title: 'Copy the Java address' }, bedrock: { title: 'Copy the Bedrock address' }, eagler: { title: 'Copy the Eagler address' } };
const ANY = { title: 'Copy the address' };
const copyTitle = (label) => (Object.hasOwn(COPY, label.toLowerCase()) ? COPY[label.toLowerCase()] : ANY).title;
// Addresses saved before labels could be typed have one of four types instead: what each of those said.
const OLD_TYPES = { java: 'Java', bedrock: 'Bedrock', eagler: 'Eagler', both: 'Java & Bedrock' };
const labelled = ({ label, type, address }) => ({ label: label ?? OLD_TYPES[type] ?? '', address });
export const IPS_MAX = 6;
export const LABEL_MAX = 40;
export const IPS_KEY = 'partner_ips:';
// What was sent as a banner's addresses, tidied: { ips } or { error }. A label is any words, or none.
export function cleanIps(list) {
  if (!Array.isArray(list) || !list.every((x) => x && typeof x.label === 'string' && typeof x.address === 'string')) return { error: 'expected list: [{ label, address }]' };
  if (list.length > IPS_MAX) return { error: `A banner has room for ${IPS_MAX} addresses.` };
  const ips = list.map((x) => ({ label: x.label.trim().replace(/\s+/g, ' '), address: x.address.trim() }));
  for (const { label, address } of ips) {
    if (label.length > LABEL_MAX) return { error: `A label can be ${LABEL_MAX} characters at most.` };
    if (!address) return { error: 'Fill in every address, or remove the empty ones.' };
    if (address.length > 200) return { error: 'An address can be 200 characters at most.' };
    if (!/^(wss?:\/\/[^\s/<>"']+(\/[^\s<>"']*)?|[^\s/<>"']+)$/i.test(address)) return { error: `“${address}” isn’t a server address. Use one like play.example.com, play.example.com:25565 or wss://play.example.com.` };
  }
  return { ips };
}

export const LINKS_MAX = 4;
export const LINKS_KEY = 'partner_links:';
// The same for its links: { links } or { error }. Only to a web page, and each says something. One typed without https:// gets it.
export function cleanLinks(list) {
  if (!Array.isArray(list) || !list.every((x) => x && typeof x.label === 'string' && typeof x.url === 'string')) return { error: 'expected links: [{ label, url }]' };
  if (list.length > LINKS_MAX) return { error: `A banner has room for ${LINKS_MAX} links.` };
  const links = [];
  for (const x of list) {
    const label = x.label.trim().replace(/\s+/g, ' '), typed = x.url.trim();
    if (!label || !typed) return { error: 'Fill in every link’s words and address, or remove the empty ones.' };
    if (label.length > LABEL_MAX) return { error: `A link’s words can be ${LABEL_MAX} characters at most.` };
    if (typed.length > 300) return { error: 'A link can be 300 characters at most.' };
    let url = null;
    try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`); } catch { /* said below */ }
    if (!url || !/^https?:$/.test(url.protocol) || !url.hostname.includes('.') || url.username || url.password || /\s/.test(typed)) return { error: `“${typed}” isn’t a web address. Use one like https://example.com/page.` };
    links.push({ label, url: url.href });
  }
  return { links };
}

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

// The addresses on a banner, each a button that copies it. Nothing when there are none.
const ipRow = (ips) => (ips.length ? `<div class="home-partner-ips">${ips.map(({ label, address }) => `<button type="button" class="home-partner-ip" data-copy="${esc(address)}" title="${copyTitle(label)}">${label && `<span data-l10n-skip>${esc(label)}</span>`}<code>${esc(address)}</code></button>`).join('')}</div>` : '');
// And its links, after “View their stats”.
const linkRow = (links) => links.map(({ label, url }) => `<a class="home-partner-more" href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>`).join('');
const ownIps = (its) => (its?.address ? [{ label: 'Java', address: its.address }] : []);

function banner(s, tags) {
  const at = pageOf(s), icon = iconOf(s);
  return `<article class="home-partner" data-server="${esc(s.id)}" style="--art: url('${icon}')">
        <span class="home-partner-art" aria-hidden="true"></span>
        <img class="home-partner-icon" src="${icon}" alt="" width="64" height="64">
        <div class="home-partner-text">
          <div class="home-partner-title"><h3 class="home-partner-name" data-l10n-skip><a class="home-partner-link" href="${at}#/">${esc(s.name)}</a></h3>${tags ? authTag(s) : ''}</div>
          ${s.about ? `<p class="home-partner-about" data-l10n-skip>${esc(s.about)}</p>` : ''}
          ${ipRow(s.ips ?? ownIps(s))}
          <div class="home-partner-actions"><a class="home-partner-go" href="${at}#/">View their stats</a>${linkRow(s.links ?? [])}</div>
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

// The row an id stands for: { id, slug, name, public, closed_at }. One made by hand is known even where there's no such server (a
// developer's machine); its banner and icon are the ones made for it.
const handOf = (id) => HAND.find((s) => s.id === id);
const whole = (r) => (r.slug ? r : { ...r, ...handOf(r.id), public: 1, closed_at: null, unknown: true });
const shows = (r) => !!(r.slug && r.public && !r.closed_at);

// What's chosen, whether or not it can show: { home: rows in order, join: rows in order, custom, tags, ips, links }, ips and links being the ones set for banners, Maps by server id. /join has the
// landing page's until someone picks its own (site_settings join_partners, a JSON list of ids).
export async function chosenPartners(env) {
  const starting = (key) => env.DIRECTORY.prepare('SELECT key, value FROM site_settings WHERE substr(key, 1, ?1) = ?2').bind(key.length, key);
  const [home, picked, set, on, listed, linked] = (await env.DIRECTORY.batch([
    env.DIRECTORY.prepare(`SELECT l.server_id AS id, s.slug, s.name, s.public, s.closed_at FROM server_limits l LEFT JOIN servers s ON s.id = l.server_id
      WHERE l.featured = 1 ORDER BY l.position, l.server_id`),
    env.DIRECTORY.prepare(`SELECT j.value AS id, s.slug, s.name, s.public, s.closed_at
      FROM json_each((SELECT value FROM site_settings WHERE key = 'join_partners')) j LEFT JOIN servers s ON s.id = j.value ORDER BY j.key`),
    env.DIRECTORY.prepare("SELECT 1 FROM site_settings WHERE key = 'join_partners'"),
    env.DIRECTORY.prepare("SELECT 1 FROM site_settings WHERE key = 'partner_tags' AND value = '1'"),
    starting(IPS_KEY),
    starting(LINKS_KEY),
  ])).map((r) => r.results);
  const ips = new Map(listed.map((r) => [r.key.slice(IPS_KEY.length), JSON.parse(r.value).map(labelled)]));
  const links = new Map(linked.map((r) => [r.key.slice(LINKS_KEY.length), JSON.parse(r.value)]));
  const known = (list) => list.filter((r) => r.slug || handOf(r.id)).map(whole);
  const custom = set.length > 0, all = known(home);
  return { home: all, custom, tags: on.length > 0, ips, links, join: custom ? known(picked) : all.filter(shows).slice(0, JOIN_MAX) };
}

// The addresses each of these rows' banners has now, for the Partners part: [{ ips, own }], own: false once they're set there.
export const bannerIps = (env, rows, set) => Promise.all(rows.map(async (r) => {
  if (set.has(r.id)) return { ips: set.get(r.id), own: false };
  const hand = handOf(r.id);
  if (hand) return { ips: hand.ips, own: true };
  const its = await tenantStub(env, r.id).banner().catch((err) => { console.error(`partners: ${r.slug}:`, err.message); return null; });
  return { ips: ownIps(its), own: true };
}));

// And the links: [{ links, own }].
export const bannerLinks = (rows, set) => rows.map((r) => (set.has(r.id) ? { links: set.get(r.id), own: false } : { links: handOf(r.id)?.links ?? [], own: true }));

// { home: [{ id, html, about, ips, links }] in order (html is null for one made by hand: the page has it, and about, ips and links go in it), join: the links on /join, in order, tags: whether the
// cracked/premium tags show }. Null when it
// can't be looked up: the pages are then as they come, without the tags.
async function partners(env) {
  if (kept.value && Date.now() - kept.at < KEEP_MS) return kept.value;
  try {
    const { home, join, tags, ips, links } = await chosenPartners(env);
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
      // (one made by hand shows even when its server can't be asked, with the words it has in the page)
      if (hand) return [r.id, { ...hand, slug: r.slug, about: its?.about || '' }];
      return [r.id, its && { ...r, ...its }];
    })));
    const ready = (list) => list.map((r) => own.get(r.id)).filter(Boolean);
    kept = { at: Date.now(), value: {
      home: ready(home).map((s) => ({ id: s.id, html: handOf(s.id) ? null : banner({ ...s, ips: ips.get(s.id), links: links.get(s.id) }, tags), about: s.about, ips: ips.get(s.id), links: links.get(s.id) })),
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

// And without its cracked/premium tag, unless those are switched on.
const withoutTag = (html) => html.replace(/<span class="auth-tag home-partner-auth"[\s\S]*?<\/button>\s*<span class="auth-tip"[\s\S]*?<\/span><\/span>\s*<\/span>\s*/g, '');

// And with the addresses set for it, when there are any.
const withIps = (html, ips) => (ips ? html.replace(/<div class="home-partner-ips">[\s\S]*?<\/div>/, () => ipRow(ips)) : html);

// And with the links set for it.
const withLinks = (html, links) => (links ? html.replace(/(<div class="home-partner-actions">)([\s\S]*?)(<\/div>)/, (_, open, all, close) => open + all.replace(/\s*<a class="home-partner-more"[\s\S]*?<\/a>/g, '') + linkRow(links) + close) : html);

// The landing page's html with its banners in the chosen order (src/index.js homePage): the ones made by hand are lifted out of the
// page and put back in their places among the others.
export async function withPartners(html, env) {
  const chosen = await partners(env);
  if (!chosen) return withoutTag(html);
  const made = new Map();
  const rest = html.replace(/<article class="home-partner" data-server="([^"]+)"[\s\S]*?<\/article>\s*/g, (all, id) => { made.set(id, chosen.tags ? all : withoutTag(all)); return ''; });
  return rest.replace('<div class="home-partner-open">', (open) => chosen.home.map((s) => s.html ?? withLinks(withIps(withAbout(made.get(s.id) ?? '', s.about), s.ips), s.links)).join('') + open);
}

// The ones on /join (src/index.js joinHtml); public/js/site/site.js keeps them under the form it draws, and opens the rest.
export async function withJoinPartners(rw, env) {
  const join = (await partners(env))?.join ?? HAND.map(joinRow);
  const more = join.slice(ON_JOIN).join('');
  return join.length ? rw.on('#site-main', { element(e) {
    e.append(`<section class="join-partners" id="join-partners" data-where="partners" aria-labelledby="join-partners-title">
      <h2 class="join-partners-title" id="join-partners-title">Or check out one of our partners:</h2>
      ${join.slice(0, ON_JOIN).join('')}${more && `<div class="join-partners-rest" id="join-partners-rest" hidden>${more}</div>
      <button type="button" class="btn join-partners-more" aria-expanded="false" aria-controls="join-partners-rest">View more…</button>`}</section>`, { html: true });
  } }) : rw;
}
