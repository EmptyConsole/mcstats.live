// Checks the dashboard's dictionaries (public/i18n/<code>.js, src/pages/lang.js): every English text the page asks for
// in a language — L() and Ln() in public/js/dashboard/app.js, T() in public/js/dashboard/tenant.js, the few it says through L() from its own lists (presets, chart
// series, death causes, the in-game commands) and the words in public/stats.html outside the admin pages and
// Liveview — is in each one, nothing is left there that's no longer asked for, and the {placeholders} match.
// The admin pages' words (LA() and LAn() in app.js, and the admin page's own HTML) the same way against their own
// dictionaries (public/i18n/admin/<code>.js), which may leave out what the dashboard's already has.
// Run by npm test; exits 1 and lists what's wrong.
//   node scripts/i18n-check.mjs
import fs from 'fs';
import { LANGS } from '../src/pages/lang.js';
// (and what app.js loads when it's opened: admin-data.js, the Import and Export data pages, and moderation.js and
// rewind.js, the Moderation page and its player, which say theirs the same way)
const app = ['app', 'admin-data', 'moderation', 'rewind'].map((f) => fs.readFileSync(`public/js/dashboard/${f}.js`, 'utf8')).join('');
const unq = (s) => s.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
const keys = new Map(); // English text -> null, or [one, other] for a count (Ln)
for (const m of app.matchAll(/\bL(?:parts)?\('((?:[^'\\]|\\.)*)'/g)) keys.set(unq(m[1]), null);
// the top bar's Save and Sign in (public/js/dashboard/tenant.js), through its own T()
for (const m of fs.readFileSync('public/js/dashboard/tenant.js', 'utf8').matchAll(/\bT\('((?:[^'\\]|\\.)*)'/g)) keys.set(unq(m[1]), null);
for (const m of app.matchAll(/\bLn\([^,]+,\s*'((?:[^'\\]|\\.)*)',\s*'((?:[^'\\]|\\.)*)'/g)) keys.set(unq(m[2]), [unq(m[1]), unq(m[2])]);
// said through L() from data, not literals
const dyn = [
  'Last {n} hours', 'Last {n} days', 'Final {n} hours', 'Final {n} days', 'Today', 'Final day', 'All time', 'All',
  'online', 'avg (1 hour)', 'average', 'peak', 'Online', 'Chat', 'Names', 'Heads',
  'Chat message', 'Died', 'Advancement',
  'Player', 'Kills', 'Deaths', 'Sort by name', 'Players they killed', 'Every time they died, to a player or not', 'Kills for every death',
];
for (const k of dyn) if (!keys.has(k)) keys.set(k, null);
for (const m of app.matchAll(/^  \['\/mcstats[^']*', '((?:[^'\\]|\\.)*)'/gm)) keys.set(unq(m[1]), null);
const causes = app.match(/const CAUSE_LABELS = \{([\s\S]*?)\};/)[1];
for (const m of causes.matchAll(/: '([^']*)'/g)) keys.set(m[1], null);
// the page's own HTML, without the admin pages and Liveview (not translated yet)
let h = fs.readFileSync('public/stats.html', 'utf8');
const cut = (id) => {
  const a = h.indexOf(`<section id="${id}"`);
  let i = a, depth = 0;
  const re = /<(\/?)section\b/g; re.lastIndex = a;
  for (let m; (m = re.exec(h));) { depth += m[1] ? -1 : 1; if (!depth) { i = re.lastIndex; break; } }
  h = h.slice(0, a) + h.slice(h.indexOf('>', i) + 1);
};
const adminHtml = (() => { const a = h.indexOf('<section id="view-admin"'); return h.slice(a, h.indexOf('<section id="view-live"', a)); })();
cut('view-admin'); cut('view-live');
h = h.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
h = h.slice(h.indexOf('<body'));
const ent = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const html = new Set();
for (const m of h.matchAll(/>([^<]+)</g)) { const k = ent(m[1].trim().replace(/\s+/g, ' ')); if (/[A-Za-z]{2}/.test(k)) html.add(k); }
for (const m of h.matchAll(/\s(title|aria-label|placeholder|alt)="([^"]*)"/g)) { const k = ent(m[2].trim()); if (/[A-Za-z]{2}/.test(k)) html.add(k); }
for (const k of ['mcstats', 'IGN', 'PvP', 'Liveview']) html.delete(k);
for (const k of html) if (!keys.has(k)) keys.set(k, null);
const out = [...keys].map(([k, p]) => (p ? { k, one: p[0] } : { k }));
// every dictionary: what it's missing, what it has that nothing asks for any more, and {placeholders} that don't match
let bad = 0;
// every language Admin → Server offers has its dictionary, and each says which language it is
for (const code of Object.keys(LANGS).filter((c) => c !== 'en')) if (!fs.existsSync(`public/i18n/${code}.js`)) { bad++; console.log(`${code}: offered in src/pages/lang.js but public/i18n/${code}.js is missing`); }
const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
for (const file of fs.readdirSync('public/i18n').filter((f) => f.endsWith('.js'))) {
  const window = {};
  new Function('window', fs.readFileSync(`public/i18n/${file}`, 'utf8'))(window);
  const dict = window.MCS_I18N.strings;
  if (`${window.MCS_I18N.lang}.js` !== file || !LANGS[window.MCS_I18N.lang]) { bad++; console.log(`${file}: says it's '${window.MCS_I18N.lang}', which isn't its name or isn't in src/pages/lang.js`); }
  const missing = out.filter((x) => !(x.k in dict)).map((x) => x.k);
  const extra = Object.keys(dict).filter((k) => !keys.has(k));
  const wrong = out.filter((x) => x.k in dict).flatMap((x) => { const v = dict[x.k]; const forms = typeof v === 'string' ? [v] : x.one ? Object.values(v) : [null]; return forms.filter((f) => f == null || holes(f).split(',').some((h) => h && !holes(x.k).split(',').includes(h))).map(() => x.k); });
  for (const [what, list] of [['missing', missing], ['not used', extra], ['placeholders', wrong]]) if (list.length) { bad++; console.log(`${file} ${what} (${list.length}):`); for (const k of list) console.log(`  ${JSON.stringify(k)}`); }
}

// The landing page (/): the words in public/index.html (all but what's marked data-l10n-skip: the Liveview example,
// names, addresses) and L() and Ln() in public/js/home/home.js and what it loads for the Liveview. Each language has them in its landing page dictionary
// (public/i18n/home/<code>.js) or, for the words it shares with the dashboard, in the dashboard's.
const homeJs = ['home/home', 'home/homedemo', 'home/homelivedemo', 'dashboard/visit'].map((f) => fs.readFileSync(`public/js/${f}.js`, 'utf8')).join('\n'); // (the notes and boxes around the Liveview, not the view itself)
const homeKeys = new Map();
for (const m of homeJs.matchAll(/\bL\('((?:[^'\\]|\\.)*)'/g)) homeKeys.set(unq(m[1]), null);
for (const m of homeJs.matchAll(/\bLn\([^,]+,\s*'((?:[^'\\]|\\.)*)',\s*'((?:[^'\\]|\\.)*)'/g)) homeKeys.set(unq(m[2]), [unq(m[1]), unq(m[2])]);
// and the top bar's words public/js/site/site.js says through TL (signed in or not), in the landing page's language
for (const m of fs.readFileSync('public/js/site/site.js', 'utf8').matchAll(/\bTL\('((?:[^'\\]|\\.)*)'/g)) homeKeys.set(unq(m[1]), null);
let page = fs.readFileSync('public/index.html', 'utf8');
// the language menu lists every language src/pages/lang.js has, each by its own name
const menu = /<select id="lang-pick"[^>]*>([\s\S]*?)<\/select>/.exec(page)?.[1] ?? '';
const listed = [...menu.matchAll(/<option value="([^"]+)"[^>]*>([^<]*)<\/option>/g)].map((m) => `${m[1]}=${m[2]}`).join('|');
if (listed !== Object.entries(LANGS).map(([c, n]) => `${c}=${n}`).join('|')) { bad++; console.log('public/index.html: the language menu (#lang-pick) doesn\'t list src/pages/lang.js\'s LANGS, in order, by their own names'); }
page = page.slice(page.indexOf('<body')).replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<code>[\s\S]*?<\/code>/g, '');
for (let m; (m = /<(\w+)\b[^>]*\sdata-l10n-skip\b[^>]*>/.exec(page));) {
  const re = new RegExp(`<(/?)${m[1]}\\b[^>]*>`, 'g');
  re.lastIndex = m.index;
  let depth = 0, end = page.length;
  for (let x; (x = re.exec(page));) { depth += x[1] ? -1 : 1; if (!depth) { end = re.lastIndex; break; } }
  page = page.slice(0, m.index) + page.slice(end);
}
for (const m of page.matchAll(/>([^<]+)</g)) { const k = ent(m[1].trim().replace(/\s+/g, ' ')); if (/[A-Za-z]{2}/.test(k)) homeKeys.set(k, null); }
for (const m of page.matchAll(/\s(title|aria-label|placeholder|alt)="([^"]*)"/g)) { const k = ent(m[2].trim()); if (/[A-Za-z]{2}/.test(k)) homeKeys.set(k, null); }
// (and what an address on a partner's banner says on hover, which the Worker writes)
for (const m of fs.readFileSync('src/site/partners.js', 'utf8').matchAll(/\btitle: '([^']+)'/g)) homeKeys.set(m[1], null);
const homeOut = [...homeKeys].map(([k, p]) => (p ? { k, one: p[0] } : { k }));
for (const code of Object.keys(LANGS).filter((c) => c !== 'en')) {
  const file = `public/i18n/home/${code}.js`;
  if (!fs.existsSync(file)) { bad++; console.log(`${code}: offered in src/pages/lang.js but ${file} is missing`); continue; }
  const window = {};
  new Function('window', fs.readFileSync(`public/i18n/${code}.js`, 'utf8'))(window);
  new Function('window', fs.readFileSync(file, 'utf8'))(window);
  const dash = window.MCS_I18N.strings, own = window.MCS_HOME_I18N?.strings ?? {};
  if (window.MCS_HOME_I18N?.lang !== code) { bad++; console.log(`${file}: says it's '${window.MCS_HOME_I18N?.lang}', not '${code}'`); }
  const either = (k) => (k in own ? own[k] : dash[k]);
  const missing = homeOut.filter((x) => either(x.k) === undefined).map((x) => x.k);
  const extra = Object.keys(own).filter((k) => !homeKeys.has(k));
  const wrong = homeOut.filter((x) => either(x.k) !== undefined).flatMap((x) => { const v = either(x.k); const forms = typeof v === 'string' ? [v] : x.one ? Object.values(v) : [v.other ?? null]; return forms.filter((f) => f == null || holes(f).split(',').some((h) => h && !holes(x.k).split(',').includes(h))).map(() => x.k); });
  for (const [what, list] of [['missing', missing], ['not used', extra], ['placeholders', wrong]]) if (list.length) { bad++; console.log(`${file} ${what} (${list.length}):`); for (const k of list) console.log(`  ${JSON.stringify(k)}`); }
}

// The admin pages: LA() and LAn() in public/js/dashboard/app.js, the few said through LA() from data (Discord's setups, from
// src/discord/store.js), and the admin page's HTML in public/stats.html. Each language has them in its admin
// dictionary or, for the words it shares with the dashboard, in the dashboard's.
const adminKeys = new Map();
for (const m of app.matchAll(/\bLA(?:parts)?\('((?:[^'\\]|\\.)*)'/g)) adminKeys.set(unq(m[1]), null);
for (const m of app.matchAll(/\bLAn\([^,]+,\s*'((?:[^'\\]|\\.)*)',\s*'((?:[^'\\]|\\.)*)'/g)) adminKeys.set(unq(m[2]), [unq(m[1]), unq(m[2])]);
for (const m of fs.readFileSync('src/discord/store.js', 'utf8').matchAll(/^\s+\w+: \{ label: '([^']+)'/gm)) adminKeys.set(m[1], null);
{
  const a = adminHtml.replace(/<!--[\s\S]*?-->/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
  for (const m of a.matchAll(/>([^<]+)</g)) { const k = ent(m[1].trim().replace(/\s+/g, ' ')); if (/[A-Za-z]{2}/.test(k)) adminKeys.set(k, null); }
  for (const m of a.matchAll(/\s(title|aria-label|placeholder|alt)="([^"]*)"/g)) { const k = ent(m[2].trim()); if (/[A-Za-z]{2}/.test(k)) adminKeys.set(k, null); }
}
for (const k of ['Discord', 'Liveview']) adminKeys.delete(k);
const adminOut = [...adminKeys].map(([k, p]) => (p ? { k, one: p[0] } : { k }));
for (const code of Object.keys(LANGS).filter((c) => c !== 'en')) {
  const file = `public/i18n/admin/${code}.js`;
  if (!fs.existsSync(file)) { bad++; console.log(`${code}: offered in src/pages/lang.js but ${file} is missing`); continue; }
  const window = {};
  new Function('window', fs.readFileSync(`public/i18n/${code}.js`, 'utf8'))(window);
  new Function('window', fs.readFileSync(file, 'utf8'))(window);
  const dash = window.MCS_I18N.strings, own = window.MCS_ADMIN_I18N?.strings ?? {};
  if (window.MCS_ADMIN_I18N?.lang !== code) { bad++; console.log(`${file}: says it's '${window.MCS_ADMIN_I18N?.lang}', not '${code}'`); }
  const either = (k) => (k in own ? own[k] : dash[k]);
  const missing = adminOut.filter((x) => either(x.k) === undefined).map((x) => x.k);
  const extra = Object.keys(own).filter((k) => !adminKeys.has(k));
  const wrong = adminOut.filter((x) => either(x.k) !== undefined).flatMap((x) => { const v = either(x.k); const forms = typeof v === 'string' ? [v] : x.one ? Object.values(v) : [v.other ?? null]; return forms.filter((f) => f == null || holes(f).split(',').some((h) => h && !holes(x.k).split(',').includes(h))).map(() => x.k); });
  for (const [what, list] of [['missing', missing], ['not used', extra], ['placeholders', wrong]]) if (list.length) { bad++; console.log(`${file} ${what} (${list.length}):`); for (const k of list) console.log(`  ${JSON.stringify(k)}`); }
}

if (bad) process.exit(1);
console.log(`${out.length} strings, ${out.filter((x) => x.one).length} of them counts; the landing page ${homeOut.length}; the admin pages ${adminOut.length}`);
