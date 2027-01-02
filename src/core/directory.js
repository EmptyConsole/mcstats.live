// The directory (the DIRECTORY database): finds a server's object from its slug (web pages) or id (the
// mod's key). It holds no stats. See directory-migrations/0001_directory.sql.
import { randomHex } from '../accounts/session.js';

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
export const ID_RE = /^[0-9a-f]{16}$/;
// The site's own top-level paths (public/ and /api): a request for one of these is never a server's.
// Anything added to public/ without a dot in its address belongs here too.
export const SITE_PATHS = new Set(['api', 'new', 'join', 'account', 'servers', 'mod', 'stats', 'downloads', 'extensions', 'addons', 'index', 's', 'site-analytics', 'internal', 'internals', 'terms', 'privacy', 'security', 'trims', 'js', 'icons']);
// Words a server can't be called. Servers live at the top of the site (/<server>), so this is every page the
// site has, the ones it may well grow, and names that would mislead. A server made before a word was added
// here keeps working until the site really uses that address (only SITE_PATHS are routed away from servers).
export const RESERVED = new Set([
  ...SITE_PATHS,
  // signing in and accounts
  'auth', 'login', 'logout', 'signin', 'signout', 'signup', 'register', 'sso', 'oauth', 'callback', 'verify', 'confirm',
  'password', 'reset', 'recover', 'me', 'my', 'profile', 'user', 'users', 'member', 'members', 'settings', 'preferences',
  'notifications', 'inbox', 'messages', 'billing', 'payment', 'payments', 'checkout', 'subscribe', 'unsubscribe',
  'pricing', 'plans', 'premium', 'pro', 'upgrade', 'donate', 'sponsor', 'store', 'shop',
  // the site's own pages, now or later
  'home', 'index', 'app', 'apps', 'dashboard', 'server', 'create', 'edit', 'delete', 'remove', 'setup', 'onboarding',
  'welcome', 'start', 'invite', 'invites', 'link', 'links', 'go', 'open', 'share', 'embed', 'widget', 'widgets', 'badge',
  'explore', 'discover', 'browse', 'search', 'find', 'list', 'directory', 'top', 'popular', 'trending', 'featured', 'public', 'private',
  'player', 'players', 'team', 'teams', 'season', 'seasons', 'leaderboard', 'leaderboards', 'activity', 'combat', 'chat',
  'chatlog', 'liveview', 'live', 'map', 'maps', 'analytics', 'site-analytics', 'siteanalytics', 'roles', 'layout',
  'mods', 'plugin', 'plugins', 'addon', 'addons', 'extension', 'extensions', 'download', 'install', 'update', 'updates', 'release', 'releases', 'changelog', 'version', 'versions',
  'help', 'support', 'contact', 'feedback', 'faq', 'docs', 'doc', 'documentation', 'guide', 'guides', 'wiki', 'learn', 'tutorial', 'tutorials',
  'about', 'blog', 'news', 'press', 'jobs', 'careers', 'company', 'community', 'forum', 'forums', 'discord', 'status', 'roadmap',
  'legal', 'terms', 'tos', 'privacy', 'cookies', 'security', 'abuse', 'report', 'dmca', 'copyright', 'license', 'rules', 'guidelines',
  // how the site is built and run
  'www', 'web', 'site', 'static', 'assets', 'asset', 'public-assets', 'cdn', 'media', 'img', 'image', 'images', 'icon', 'icons', 'fonts', 'font',
  'css', 'js', 'script', 'scripts', 'style', 'styles', 'files', 'file', 'upload', 'uploads', 'data', 'export', 'import', 'backup',
  'admin', 'administrator', 'ops', 'operator', 'staff', 'mod-tools', 'moderator', 'internal', 'system', 'debug', 'dev', 'test', 'testing',
  'staging', 'beta', 'alpha', 'demo', 'example', 'sample', 'preview', 'health', 'healthz', 'ping', 'metrics', 'graphql', 'rest', 'rpc',
  'webhook', 'webhooks', 'hook', 'hooks', 'ws', 'socket', 'ingest', 'feed', 'rss', 'atom', 'sitemap', 'robots', 'favicon', 'manifest',
  'well-known', 'error', 'errors', 'not-found', '404', '500', 'offline', 'maintenance',
  // names that would mislead
  'mcstats', 'mcstats-live', 'official', 'minecraft', 'mojang', 'microsoft', 'root', 'null', 'undefined', 'true', 'false', 'none', 'nan',
  'anonymous', 'everyone', 'nobody', 'unknown', 'default', 'new-server',
]);
// /s1 … /s99 were the season archives before servers had their own addresses, and still lead to the first server's.
const OLD_SEASON_RE = /^s\d+$/;

export function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s_-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
}

export function slugProblem(slug) {
  if (!SLUG_RE.test(slug)) return 'The address is 3 to 32 lowercase letters, digits and dashes, and starts and ends with a letter or digit.';
  if (RESERVED.has(slug) || OLD_SEASON_RE.test(slug)) return 'That address is reserved. Pick another.';
  return null;
}

export const newServerId = () => randomHex(8);

// slug -> { at, row } for a few seconds, per isolate: every API call on a page looks its server up.
const CACHE_MS = 5_000;
const cache = new Map();
export const forgetSlug = (slug) => cache.delete(slug);

const COLS = 'id, slug, name, join_salt, join_hash, join_iter, has_password, owner_email, created_at, closed_at, public, linked_at';

// A closed server (src/accounts/closing.js) is gone as far as the site goes: these answer null for it, so its pages,
// join link, mod key and Discord bot all stop at once. closed: true finds it anyway, for what must still see it
// (its address is held until it's deleted, so a new server can't take it).
const open = (row, closed) => (row && (closed || !row.closed_at) ? row : null);

export async function serverBySlug(env, slug, { fresh = false, closed = false } = {}) {
  if (!SLUG_RE.test(slug || '')) return null;
  const hit = cache.get(slug);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return open(hit.row, closed);
  const row = await env.DIRECTORY.prepare(`SELECT ${COLS} FROM servers WHERE slug = ?`).bind(slug).first();
  cache.set(slug, { at: Date.now(), row: row ?? null });
  if (cache.size > 1000) cache.delete(cache.keys().next().value);
  return open(row ?? null, closed);
}

// The servers a viewer might mean by what they typed on /join: any whose name is that (case and spaces at the ends
// aside), the public one first, then the one at that address. A private server's name needn't be unique, so this
// can be several; the join password picks the one. A public server's name is (publicNameTaken), so with no password
// there's at most one it can be. A few at most, so a common name can't make one join attempt check many passwords.
export const JOIN_MATCHES = 4;
export async function serversForJoin(env, typed) {
  const text = String(typed || '').trim().slice(0, 60);
  if (!text) return [];
  const bySlug = await serverBySlug(env, slugify(text), { fresh: true });
  const { results } = await env.DIRECTORY.prepare(
    `SELECT ${COLS} FROM servers WHERE lower(trim(name)) = lower(?) AND closed_at IS NULL ORDER BY public DESC, created_at LIMIT ?`
  ).bind(text, JOIN_MATCHES).all();
  // a name match comes before an address match: "Oak Hill" is the server called that, even if another's address is oak-hill
  const named = results.filter((r) => r.id !== bySlug?.id);
  const rows = bySlug && !results.some((r) => r.id === bySlug.id) ? [...named.slice(0, JOIN_MATCHES - 1), bySlug] : results;
  return rows.slice(0, JOIN_MATCHES);
}

// Whether another public server already has this name (case and spaces at the ends aside): with no password, /join
// finds a public server by its name alone, so no two of them may share one. Private servers may: their password
// tells them apart. -> the message to show, or null when the name is free.
export async function publicNameTaken(env, name, exceptId = '') {
  const text = String(name || '').trim().replace(/\s+/g, ' ');
  if (!text) return null;
  const hit = await env.DIRECTORY.prepare(
    'SELECT 1 FROM servers WHERE public = 1 AND closed_at IS NULL AND lower(trim(name)) = lower(?) AND id != ? LIMIT 1'
  ).bind(text, exceptId).first();
  return hit ? `Another public server is already called ${text}. Pick another name, or make this one private.` : null;
}

// The directory's copy of a server's PUBLIC setting (directory-migrations/0014_public_servers.sql).
export const setPublicFlag = (env, id, on) => env.DIRECTORY.prepare('UPDATE servers SET public = ? WHERE id = ?').bind(on ? 1 : 0, id);

export async function serverById(env, id, { closed = false } = {}) {
  if (!ID_RE.test(id || '')) return null;
  return open((await env.DIRECTORY.prepare(`SELECT ${COLS} FROM servers WHERE id = ?`).bind(id).first()) ?? null, closed);
}

// Everything the directory holds about a server, gone: for throwing away an unused one (/new's Start over) and
// deleting a closed one (src/accounts/closing.js). Its own objects are emptied by the caller.
export async function deleteServerRows(env, id) {
  await env.DIRECTORY.batch(['account_servers', 'wizard', 'api_keys', 'setup_codes', 'server_messages', 'discord_guilds', 'server_census', 'server_limits', 'server_usage', 'servers']
    .map((t) => env.DIRECTORY.prepare(`DELETE FROM ${t} WHERE ${t === 'servers' ? 'id' : 'server_id'} = ?`).bind(id)));
}

export async function serversOwnedBy(env, email) {
  const { results } = await env.DIRECTORY.prepare(
    `SELECT s.id, s.slug, s.name, s.created_at, s.linked_at, w.step FROM servers s LEFT JOIN wizard w ON w.server_id = s.id
     WHERE s.owner_email = ? AND s.closed_at IS NULL ORDER BY s.created_at`
  ).bind(email).all();
  return results;
}
