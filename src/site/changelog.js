// CHANGELOG.md as data, for /internal/changelog (src/site/internal.js; public/js/site/internal.js draws it). The file is bundled into
// the Worker as it is (the "rules" in wrangler.jsonc), so the page always says what the live version's changelog says, with nothing
// to copy or regenerate.
//
//   GET /api/internal/changelog    { areas: [{ id, name }], entries: [entry] }, newest first
//     entry     { id, date, versions, note, who, sections: [{ title, part, items }] }: one person's day (or Unreleased, with no date)
//     item      { text, more: [text], area, breaking }: a bullet and the bullets under it, still in Markdown
//
// AGENTS.md ("Versions and the changelog") says how the file is written. The mod's own, mod/CHANGELOG.md, is src/mod/changelog.js's.
import FILE from '../../CHANGELOG.md';

// What a change is about. The file doesn't say, so it's the first of these a change mentions; two that start at the same place go by
// this order, which is why "Admin → Liveview" is Liveview and Admin comes last. A new part of the site gets a line here.
const AREAS = [
  ['internal', 'Internal pages', /site analytics|github stats|(the |site’s |site's )?internal pages|\/internal\b|the changelog|google analytics/i],
  ['home', 'Home page', /(the )?(home|front|landing) page|our partners|check any server|search engines/i],
  ['liveview', 'Liveview', /(admin → )?liveview|world caching|saved locations?|a location\b|cache (now|again)|following a player/i],
  ['moderation', 'Moderation', /(admin → )?moderation|rewinds?\b|anticheats?/i],
  ['analytics', 'Analytics', /(admin → )?analytics|how far new players|new players\b|players gained|\bfunnel/i],
  ['discord', 'Discord', /(admin → )?discord|the bot\b|slash commands/i],
  ['extensions', 'Extensions and RPG', /(admin → )?extensions?\b|add-ons?\b|mmocore|wystern\w*|\brpg\b|\beggs?\b|\bmoney\b|bount(y|ies)|professions?/i],
  ['chat', 'Chat', /(admin → )?chat\b|web chat|whispers?\b/i],
  ['combat', 'Combat', /combat|deaths?\b|\bkills?\b/i],
  ['teams', 'Teams and seasons', /(admin → )?(teams?|seasons?)\b|by team|luckperms groups|guilds?\b|rosters?\b/i],
  ['networks', 'Networks', /(admin → )?networks?\b|`?backend=/i],
  ['accounts', 'Accounts and roles', /(admin → )?roles?\b|your servers|join(ing a server| links?| page| password)|sign(ed|ing)?[ -]in|accounts?\b|\bemails?\b/i],
  ['setup', 'Setting up a server', /(setting up|linking|making) a server|the setup|\/new\b/i],
  ['players', 'Player pages', /player(['’]s)? (pages?|profiles?|model|card)|profiles?\b|character card|equipment|\bgear\b|\barmou?r\b|tooltips?\b|enchant\w*|advancements?|custom items|\bskins?\b/i],
  ['activity', 'Activity', /activity|players online|online now|who['’]s online|as online|online (list|bar)|leaderboards?|busiest times|retention|\bafk\b|charts?\b|graphs?\b|heatmap|players seen|total played|this week vs/i],
  ['languages', 'Languages and time zones', /languages?\b|time zones?\b|translat\w*/i],
  ['mod', 'The mod itself', /the mod\b|\bjars?\b|config file|`\/mcstats|\/mcstats\b|\b(fabric|paper|forge)\b|mod updates?|update notices?|lag spikes/i],
  ['admin', 'Admin', /admins?\b|layout & ui|usage limits?|performance/i],
];
const OTHER = 'other';

export function areaOf(text, fallback = OTHER) {
  const s = text.replace(/\(needs mod[^)]*\)|\]\([^)]*\)|\*\*/g, '');
  let best = fallback, at = Infinity;
  for (const [id, , re] of AREAS) {
    const i = s.search(re);
    if (i >= 0 && i < at) { best = id; at = i; }
  }
  return best;
}

function heading(text) {
  if (/^unreleased$/i.test(text)) return { id: 'unreleased', date: null, versions: [], note: null, who: null };
  const [date, ...rest] = text.split(' · ').map((s) => s.trim());
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return null;
  const versions = /^mod \d/.test(rest[0] || '') ? rest.shift().slice(4).split(/,\s*/) : [];
  // the name of whoever made the changes comes last; anything left before it is a note ("Paper plugin")
  const who = rest.pop() || null, note = rest.join(' · ') || null;
  return { id: `${date}${who ? `-${who.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}` : ''}`, date, versions, note, who };
}
// The file's Markdown as entries. Lines before the first heading that's a day say how the file is kept, and are left out.
export function parseChangelog(md) {
  const out = [];
  let entry = null, section = null, block = null;
  const open = (title) => {
    const part = /^mod\b/i.test(title) ? 'mod' : /^discord/i.test(title) ? 'discord' : title ? 'website' : null;
    section = { title, part, items: [] };
    entry.sections.push(section);
  };
  for (const line of md.split(/\r?\n/)) {
    const h = /^(##|###) (.+?)\s*$/.exec(line);
    if (h) {
      block = null;
      if (h[1] === '##') {
        const found = heading(h[2]);
        entry = found && { ...found, sections: [] };
        section = null;
        if (entry) out.push(entry);
      } else if (entry) open(h[2]);
      continue;
    }
    if (!entry) continue;
    if (!line.trim()) { if (block?.kind !== 'item') block = null; continue; }
    const bullet = /^(\s*)- (.*)$/.exec(line);
    if (bullet) {
      if (bullet[1] && block?.kind === 'item') { block.item.more.push(bullet[2]); continue; }
      if (!section) open('');
      block = { kind: 'item', item: { text: bullet[2], more: [] } };
      section.items.push(block.item);
    } else if (block?.kind === 'item' && /^\s/.test(line)) {
      const { item } = block;
      if (item.more.length) item.more[item.more.length - 1] += ` ${line.trim()}`; else item.text += ` ${line.trim()}`;
    } else if (block?.kind === 'text') block.item.text += ` ${line.trim()}`;
    else {
      if (!section) open('');
      block = { kind: 'text', item: { text: line.trim(), more: [] } };
      section.items.push(block.item);
    }
  }
  for (const e of out) {
    for (const s of e.sections) {
      s.items = s.items.filter((i) => i.text !== 'Nothing yet.').map(({ text, more }) => ({
        text, more, breaking: /^\*\*Breaking:?\*\*/i.test(text),
        area: areaOf([text, ...more].join(' '), areaOf(s.title === 'Website' || /^mod\b/i.test(s.title) ? '' : s.title, s.part === 'mod' ? 'mod' : OTHER)),
      }));
    }
    e.sections = e.sections.filter((s) => s.items.length);
  }
  return out.filter((e) => e.sections.length);
}

let made = null; // the files can't change while this version of the Worker runs
export function changelog() {
  if (!made) {
    made = { areas: [...AREAS.map(([id, name]) => ({ id, name })), { id: OTHER, name: 'Everything else' }], entries: parseChangelog(FILE) };
  }
  return made;
}
