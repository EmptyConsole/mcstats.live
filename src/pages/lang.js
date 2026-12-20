// The language a page is in. A visitor can pick their own with the language menu (in a server's footer, and in the
// landing page's top bar), which is kept in the site-wide cookie mcs-lang and wins everywhere. Without one, a server's
// pages are in the server's own setting (LANG), changed on Admin → Server, and the landing page is in English. It's
// read here when the page is served (src/index.js): the page's <html lang> says it, and the dictionary it needs,
// public/i18n/<code>.js (and for the landing page public/i18n/home/<code>.js too), is put on the page ahead of its
// script, which reads it as window.MCS_I18N (app.js "language"; home.js). English needs no dictionary: it's what the
// pages are written in.
//
// LANG: '' English (the default), 'auto' each viewer's own (their browser's languages, from Accept-Language, else
// English), or one of the codes in LANGS. The cookie: one of the codes in LANGS, en included.
//
// What's translated: the top bar, the Activity, player, chat log and combat pages, the admin pages, dates and numbers,
// and the landing page (all but its Liveview example). The admin pages' own words are a second dictionary,
// public/i18n/admin/<code>.js, put on the page only for a server's owners and admins. Liveview, extensions, the Discord
// bot and the site's other pages (/join, /new, …) stay in English.

// code → its name in its own language, in the order Admin → Server lists them
export const LANGS = {
  en: 'English',
  ar: 'العربية',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
  hi: 'हिन्दी',
  id: 'Bahasa Indonesia',
  it: 'Italiano',
  ja: '日本語',
  ko: '한국어',
  pl: 'Polski',
  'pt-BR': 'Português (Brasil)',
  ru: 'Русский',
  tr: 'Türkçe',
  uk: 'Українська',
  vi: 'Tiếng Việt',
  'zh-CN': '简体中文',
};

// the languages written right to left: their pages get <html dir="rtl">
export const RTL = ['ar'];

// '' , 'auto' or a code from what was sent (any case); null if it's none of them.
export function cleanLang(v) {
  const s = String(v ?? '').trim();
  if (s === '' || s === 'en') return '';
  if (s === 'auto') return 'auto';
  return Object.keys(LANGS).find((k) => k.toLowerCase() === s.toLowerCase()) ?? null;
}

// The language a browser asks for first that the site has, from its Accept-Language header ("pt-BR,pt;q=0.9,en;q=0.8").
// A tag matches a code exactly or by its language alone (es-MX → es, pt → pt-BR); nothing that matches is English.
export function fromAcceptLanguage(header) {
  const asked = String(header || '').split(',').map((part, i) => {
    const [tag, ...params] = part.trim().split(';');
    const q = Number(params.map((p) => p.trim()).find((p) => p.startsWith('q='))?.slice(2) ?? 1);
    return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, i };
  }).filter((x) => x.tag && x.tag !== '*' && x.q > 0).sort((a, b) => b.q - a.q || a.i - b.i);
  const codes = Object.keys(LANGS);
  for (const { tag } of asked) {
    // (Chinese as written in Taiwan, Hong Kong and Macau is Traditional: Simplified isn't the same language to its readers)
    const near = /^zh-(hant|tw|hk|mo)\b/.test(tag) ? undefined : codes.find((c) => c.toLowerCase().split('-')[0] === tag.split('-')[0]);
    const hit = codes.find((c) => c.toLowerCase() === tag) ?? near;
    if (hit) return hit;
  }
  return 'en';
}

// The cookie that keeps a visitor's own pick, for every page of the site (public/js/shared/ui.js, mcstatsUI.setLang, writes it).
export const LANG_COOKIE = 'mcs-lang';

// The language this visitor picked with the language menu, from its cookie: a code from LANGS (en included), or null
// when they haven't picked one (or it's something the site doesn't have).
export function pickedLang(request) {
  const raw = (request?.headers.get('Cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${LANG_COOKIE}=`));
  if (!raw) return null;
  let v = raw.slice(LANG_COOKIE.length + 1);
  try { v = decodeURIComponent(v); } catch { return null; }
  return Object.keys(LANGS).find((k) => k.toLowerCase() === v.trim().toLowerCase()) ?? null;
}

// The language a server's pages are in for someone who hasn't picked their own: its setting, or for 'auto' their
// browser's.
export function serverLangOf(settings, request) {
  const set = cleanLang(settings?.LANG) ?? '';
  if (set === 'auto') return fromAcceptLanguage(request?.headers.get('Accept-Language'));
  return set || 'en';
}

// The code a server's page is shown in, for this visitor: their own pick, else the server's.
export function langOf(settings, request) {
  return pickedLang(request) ?? serverLangOf(settings, request);
}

// The code the landing page (/) is shown in: the visitor's own pick, else English.
export const homeLangOf = (request) => pickedLang(request) ?? 'en';
