// The MMOCore extension: RPG servers' levels, classes, professions and stats on the dashboard.
//
// Made for servers built on MMOCore (and MMOItems), but it reads whatever the server's placeholders give, so it
// works with any classes, professions, attributes and stats a server has made. With it switched on for a server
// (src/pages/extensions.js, Admin → Server), the dashboard shows:
//   - on a player's page, under their name: their class and level (and guild); not the class while the WysternCraft
//     Classes extension is on, which shows its own there, and in place of MMOCore's on the Character card
//   - beside Combat, their character: level and how far to the next, class, health and mana (or whatever the
//     class calls it), unspent points, guild, party, quest, the server's own extra stats, and their equipment
//     as the game's inventory slots, custom items' tooltips included
//   - after it, the rest: professions, attributes, stats by kind, bound skills, and their level (or any
//     profession's) over time, with their milestones
//   - an RPG tab: the top levels (all or one class), how many play each class, the best at each profession,
//     guilds, and the latest level-ups (its admins can turn the tab off, and leave out guilds and parties)
// The data is what the server mod sends with each player's gear (mod 2.5.0, Paper with PlaceholderAPI; see
// server.js here): GET /api/rpg/player and /api/rpg/summary.
//
// Files here:
//   extension.js     this: registers the hooks with the dashboard (public/js/dashboard/app.js, "extensions")
//   extension.css    its styles
//   server.js    its part in the Worker: keeps the profiles the mod sends, and answers its routes (src/pages/extensions.js)
//
// No other server's page loads any of this.
(() => {
  // the dashboard's own helpers, handed over by setup()
  let arrangeLayout, rerenderNames;
  let el, icon, recall, remember, ago, BASE, api, fmt, headImg, shownName, teamName, playerLink, showTip, hideTip,
    setItemIcon, itemGlint, gearItemLook, itemTip, mcRuns, sv, nowSec;

  // How the server's admins set the extension up (Admin → Extensions, src/pages/extensions.js): the tab's name, how the RPG profile
  // opens, what's left out, which stats are key or hidden, and what stamina and stellium are called.
  const opts = () => window.MCS?.extension_options?.mmocore || {};
  const idList = (v) => String(v || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

  /* ---------- what stats are called and how they're grouped ---------- */

  // [label, group, '%' for a percentage]. A stat the server reads that isn't here goes under Other with its id
  // made readable. MANA in a label becomes what the player's class calls its mana.
  const STATS = {
    max_health: ['Max health', 'Resources'], max_mana: ['Max MANA', 'Resources'], max_stamina: ['Max stamina', 'Resources'],
    max_stellium: ['Max stellium', 'Resources'], health_regeneration: ['Health regen', 'Resources'],
    mana_regeneration: ['MANA regen', 'Resources'], stamina_regeneration: ['Stamina regen', 'Resources'],
    stellium_regeneration: ['Stellium regen', 'Resources'],
    attack_damage: ['Attack damage', 'Offense'], attack_speed: ['Attack speed', 'Offense'],
    critical_strike_chance: ['Crit chance', 'Offense', '%'], critical_strike_power: ['Crit power', 'Offense', '%'],
    skill_critical_strike_chance: ['Skill crit chance', 'Offense', '%'], skill_critical_strike_power: ['Skill crit power', 'Offense', '%'],
    physical_damage: ['Physical damage', 'Offense', '%'], magic_damage: ['Magic damage', 'Offense', '%'],
    projectile_damage: ['Projectile damage', 'Offense', '%'], weapon_damage: ['Weapon damage', 'Offense', '%'],
    skill_damage: ['Skill damage', 'Offense', '%'], undead_damage: ['Undead damage', 'Offense', '%'],
    pvp_damage: ['PvP damage', 'Offense', '%'], pve_damage: ['PvE damage', 'Offense', '%'],
    armor: ['Armor', 'Defense'], armor_toughness: ['Armor toughness', 'Defense'], defense: ['Defense', 'Defense'],
    knockback_resistance: ['Knockback resistance', 'Defense'], dodge_rating: ['Dodge', 'Defense', '%'],
    parry_rating: ['Parry', 'Defense', '%'], block_power: ['Block power', 'Defense', '%'], block_rating: ['Block chance', 'Defense', '%'],
    movement_speed: ['Movement speed', 'Utility'], cooldown_reduction: ['Cooldown reduction', 'Utility', '%'],
    additional_experience: ['Bonus experience', 'Utility', '%'], luck: ['Luck', 'Utility'],
  };
  const GROUPS = ['Offense', 'Defense', 'Resources', 'Utility', 'Other'];
  // shown even at nothing, so the list never looks empty for a new character
  const ALWAYS = new Set(['max_health', 'attack_damage', 'armor']);
  const words = (id) => String(id).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const manaWord = (p) => p?.mana_name || 'Mana';
  const statInfo = (id, p) => {
    const [label, group, unit] = STATS[id] || [words(id), 'Other'];
    return { label: label.replace('MANA', manaWord(p)).replace(/^(Max )?Stamina/i, (m, max) => `${max || ''}${opts().stamina || 'Stamina'}`)
      .replace(/^(Max )?Stellium/i, (m, max) => `${max || ''}${opts().stellium || 'Stellium'}`), group, unit: unit || '' };
  };

  /* ---------- colors ---------- */

  // Each profession, attribute and kind of stat keeps one color everywhere (its bars, its key, the RPG tab), from
  // the extension's palette (extension.css: the site's state and series colors plus a teal, a purple and a pink, each with
  // a lighter shade by night). The usual ones get a color that suits them; any other one is given one by its id,
  // so it's the same on every page.
  const PALETTE = ['var(--rpg-blue)', 'var(--rpg-green)', 'var(--rpg-amber)', 'var(--rpg-teal)', 'var(--rpg-orange)', 'var(--rpg-purple)', 'var(--rpg-pink)', 'var(--rpg-red)'];
  const KNOWN_COLORS = {
    prof: { mining: 'var(--rpg-blue)', woodcutting: 'var(--rpg-green)', farming: 'var(--rpg-amber)', fishing: 'var(--rpg-teal)', smithing: 'var(--rpg-orange)', alchemy: 'var(--rpg-purple)', enchanting: 'var(--rpg-pink)', combat: 'var(--rpg-red)' },
    attr: { strength: 'var(--rpg-red)', dexterity: 'var(--rpg-green)', intelligence: 'var(--rpg-blue)', vitality: 'var(--rpg-pink)', wisdom: 'var(--rpg-purple)', agility: 'var(--rpg-teal)', luck: 'var(--rpg-amber)' },
  };
  // a board whose bars take each row's own color (a class's, a profession's), as one swatch: a few of them in stripes
  const STRIPES = 'linear-gradient(90deg, var(--rpg-red) 0 25%, var(--rpg-amber) 0 50%, var(--rpg-teal) 0 75%, var(--rpg-purple) 0)';
  const GROUP_COLORS = { Offense: 'var(--rpg-red)', Defense: 'var(--rpg-blue)', Resources: 'var(--rpg-teal)', Utility: 'var(--rpg-amber)', Other: 'var(--muted)' };
  function colorOf(kind, id) {
    const known = KNOWN_COLORS[kind]?.[String(id).toLowerCase()];
    if (known) return known;
    let h = 0;
    for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }
  // a guild's badge: its tag in white on the guild's color, as on the Guilds board and wherever a player's guild shows
  const guildBadge = (g) => (g.tag ? el('span', { class: 'rpg-guild-tag', style: `--c:${colorOf('guild', g.name)}`, text: g.tag, title: g.name }) : null);
  // a class's own color (the game's, from its name) for its bars; gold for a class without one. Mixed a quarter of
  // the way to the text color, so a pale one (the game's aqua) still shows by day and a dark one by night.
  const classColor = (c) => (c?.color && /^#[0-9a-f]{6}$/i.test(c.color) ? `color-mix(in srgb, ${c.color} 75%, var(--ink))` : 'var(--rpg-amber)');

  /* ---------- money (mod 2.9.0: Vault's balance, Sky Banker's bank, the server owner's own currencies) ---------- */

  // Each currency keeps one color: the balance gold, the bank teal, the total green, any other from the palette.
  const MONEY_COLORS = { balance: 'var(--rpg-amber)', bank: 'var(--rpg-teal)', total: 'var(--rpg-green)' };
  const moneyColor = (id) => MONEY_COLORS[id] || colorOf('money', id);
  // what a currency is called: the admins' own name for the balance and the bank (Admin → Extensions), else the plugin's
  const moneyName = (id, given) => (id === 'balance' ? opts().balance || given || 'Balance'
    : id === 'bank' ? opts().bank || given || 'Bank' : id === 'total' ? 'Net worth' : given || words(id));
  const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
  // Cents for amounts shown together (a column, a card's currencies): none when (nearly) all of them are whole, else
  // two for every one, so a column never mixes 1,234 with 1,234.5 and 1,234.56.
  const centsFor = (vals) => {
    const xs = vals.filter(Number.isFinite);
    const whole = xs.filter((v) => Math.abs(v - Math.round(v)) < 0.005).length;
    return !xs.length || whole / xs.length >= 0.9 ? 0 : 2;
  };
  const exactNum = (v, dp) => Number(v).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });
  // whether a place shows amounts in full: its own choice (Admin → Extensions → Amounts → Choose for each place), else
  // the one for everywhere
  const fullIn = (place) => ((place && opts()[`format_${place}`]) || opts().format) === 'full';
  // An amount as the admins chose: their symbol before it, short (1.2M, exact below 10,000) or in full. full: true
  // always in full; place: where it is; dp: the cents of the amounts it's shown with (moneyCol), else its own.
  function money(v, { full, place, dp } = {}) {
    if (!Number.isFinite(v)) return '–';
    const a = Math.abs(v);
    const n = (full ?? fullIn(place)) || a < 10_000 ? exactNum(a, dp ?? centsFor([v])) : compact.format(a);
    return `${v < 0 ? '−' : ''}${opts().symbol || ''}${n}`;
  }
  // money() for a column of amounts in one place: every one with the same cents (its exact amount, full: true, has its own)
  const moneyCol = (vals, place) => { const dp = centsFor(vals); return (v, o = {}) => money(v, { place, ...(!o.full && { dp }), ...o }); };
  // the currencies a total adds up (one the plugin marks nototal, like a sum of its own, isn't)
  const inTotal = (c) => c.total !== false;

  const num = (v, max = 2) => (v == null ? '–' : Number(v).toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : max }));
  const statText = (v, unit) => `${num(v, 2)}${unit}`;
  const levelOf = (p) => (Number.isFinite(p?.level) ? p.level : null);
  const className = (c) => c?.name || (c?.id ? words(c.id) : null);
  // the class's name in its color (the dashboard makes game colors readable on either theme)
  const classRun = (c, fallback = '') => (c?.color ? mcRuns([{ t: className(c) || fallback, c: c.color }]) : [className(c) || fallback]);

  // A small picture of a game item (a class's icon), drawn from the game's own model.
  function itemIcon(id, size = 16, cls = 'rpg-ico') {
    const img = el('img', { class: cls, alt: '', width: size, height: size });
    if (id) setItemIcon(img, { id }); else img.hidden = true;
    return img;
  }

  // A bar that fills: how far to the next level, points spent of the most there can be.
  // color: what it fills with (a profession's, a class's); the accent without one.
  const meter = (frac, label, color) => el('div', { class: 'rpg-meter', role: 'img', 'aria-label': label || `${Math.round(frac * 100)}%`, style: color ? `--c:${color}` : null },
    el('i', { style: `width:${Math.max(0, Math.min(1, frac)) * 100}%` }));

  /* ---------- a player's profile: fetched once a minute at most, drawn from what's known meanwhile ---------- */

  const cache = new Map(); // name -> { data, at, load }: the last answer and when, and the fetch under way
  const FRESH = 50_000;
  function profileOf(name) {
    const c = cache.get(name);
    if (c?.load) return c.load;
    const load = api(`/api/rpg/player?name=${encodeURIComponent(name)}`)
      .catch(() => c?.data ?? null) // a failed refresh keeps what was shown
      .then((data) => { cache.set(name, { data, at: Date.now() }); return data; });
    cache.set(name, { ...c, load });
    return load;
  }
  // Draws into box now from what's known (if anything), and again when a newer answer differs; the page asks
  // the extension again on every refresh, and all three of its places share one fetch a minute. draw(data) returns
  // false when there's nothing to show: the box hides, and so does its card (or line) if nothing else is in it.
  function withProfile(box, name, draw) {
    const c = cache.get(name);
    let shown = null;
    const paint = (data) => {
      const key = JSON.stringify(data);
      if (key === shown) return;
      shown = key;
      box.hidden = draw(data) === false;
      // (once the page has put the box in its place, when this is the first drawing)
      queueMicrotask(() => {
        const holder = box.closest('.card, .p-badges');
        if (holder && box.parentElement) holder.hidden = ![...box.parentElement.children].some((n) => !n.hidden);
      });
    };
    if (c && 'data' in c) paint(c.data);
    if (!c || !('data' in c) || Date.now() - c.at > FRESH) profileOf(name).then((data) => { if (box.isConnected || shown === null) paint(data); });
  }

  /* ---------- under the name: class, level, guild ---------- */

  // The WysternCraft Classes extension, when it's on (its script is only on the page then): its class is shown instead
  // of MMOCore's, under the name and on the Character card, even for a player it has no class for (then there's none).
  const otherClasses = () => (window.MCS_EXTENSIONS || []).find((x) => x.id === 'wysternclasses') || null;

  function playerBadges(name) {
    const box = el('span', { class: 'rpg-badges' });
    withProfile(box, name, (data) => {
      const p = data?.rpg;
      const cls = otherClasses() ? null : p?.class;
      if (!p || (levelOf(p) == null && !cls)) return false;
      const parts = [];
      if (cls) parts.push(el('span', { class: 'rpg-badge rpg-badge-class' }, itemIcon(p.class.icon, 16), el('span', {}, ...classRun(p.class))));
      if (levelOf(p) != null) parts.push(el('span', { class: 'rpg-badge' }, el('span', { class: 'rpg-badge-k', text: 'Level' }), el('b', { text: num(p.level, 0) })));
      if (p.guild?.name) parts.push(el('span', { class: 'rpg-badge rpg-badge-guild', title: 'Guild' }, guildBadge(p.guild), el('span', { text: p.guild.name })));
      box.replaceChildren(...parts);
      return true;
    });
    return [box];
  }

  /* ---------- beside Combat: their character ---------- */

  const SLOTS = [['head', 'Head'], ['chest', 'Chest'], ['legs', 'Legs'], ['feet', 'Feet'], ['mainhand', 'Main hand'], ['offhand', 'Off hand']];
  const PACK = (ref) => (ref.startsWith('mc:') ? `${BASE}/api/mc/textures/${ref.slice(3)}.png` : `${BASE}/api/pack/${ref}`);
  const loadImage = (src) => new Promise((resolve) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = src; });

  // An item's picture for its slot: the pack's own (layers drawn over each other, the first frame of an
  // animated one), or the game's own model (dyed, trimmed, a player head in its skin).
  async function slotPicture(img, it) {
    if (it.look?.layers?.length) {
      const pics = (await Promise.all(it.look.layers.map((r) => loadImage(PACK(r))))).filter(Boolean);
      if (pics.length) {
        const n = pics[0].width;
        const c = Object.assign(document.createElement('canvas'), { width: n, height: n });
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = false;
        for (const p of pics) g.drawImage(p, 0, 0, p.width, p.width, 0, 0, n, n);
        img.src = c.toDataURL();
        return;
      }
    }
    // the game's own picture: leather in its dye, a trim in its material's colors, a player head in its skin (its own,
    // or the player it names, mod 2.13.0), as the game draws them in a slot
    setItemIcon(img, { id: it.id, model: it.model, dye: it.dye, trim: it.trim, skull: it.skull, skullName: it.skullName });
  }

  // Their equipment as the game's inventory slots, on the page's backdrop for game screens; each item's
  // tooltip on hover, as in game (MMOItems' stats and lore included, from mod 2.5.0).
  function equipment(gear) {
    if (!gear) return null;
    const items = SLOTS.map(([slot, label]) => [slot, label, slot === 'mainhand' || slot === 'offhand' ? gear[slot] : gear.armor?.[slot]]);
    if (!items.some(([, , it]) => it)) return null;
    return el('div', { class: 'rpg-equip', role: 'list', 'aria-label': 'Equipment' }, ...items.map(([slot, label, it]) => {
      const cell = el('div', { class: `rpg-slot${it ? '' : ' empty'}`, role: 'listitem', 'data-slot': slot, 'aria-label': it ? `${label}: ${gearItemLook(it, gear.styles).name.map((p) => p.t).join('')}` : `${label}: empty` });
      if (!it) return cell;
      const img = el('img', { alt: '', width: 32, height: 32 });
      slotPicture(img, it).catch(() => img.remove());
      cell.append(img);
      if (it.glint) cell.append(itemGlint(img));
      if (it.n > 1) cell.append(el('b', { class: 'rpg-slot-n', text: it.n }));
      const look = gearItemLook(it, gear.styles);
      itemTip(cell, look.tip, look.note);
      return cell;
    }));
  }

  // The class beside the level on the Character card: MMOCore's with its icon, or with the WysternCraft Classes extension
  // on, that plugin's class (in its cyan, no icon), or nothing when they have none there. MMOCore's class still gives
  // the level cap and the XP bar's colour, since the levels are MMOCore's.
  function classBlock(cls, gear) {
    const other = otherClasses();
    const text = other ? other.classText?.(gear) : cls && classRun(cls);
    if (!text) return null;
    return el('div', { class: 'rpg-class' }, other ? null : itemIcon(cls.icon, 32, 'rpg-class-ico'), el('div', {},
      el('div', { class: 'rpg-class-name' }, ...text),
      el('div', { class: 'rpg-class-sub', text: 'Class' })));
  }

  function characterCard(name, gear) {
    const box = el('div', { class: 'rpg-char' }, el('div', { class: 'empty', text: 'Loading…' }));
    withProfile(box, name, (data) => {
      const p = data?.rpg;
      if (!p) return false;
      const cls = p.class;
      const level = levelOf(p);
      const head = el('div', { class: 'card-head' },
        el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Character' }),
          el('span', { class: 'card-sub', text: `updated ${ago(p.ts)}` })));

      // the level, big, with how far to the next one
      const lvl = el('div', { class: 'rpg-level' },
        el('div', { class: 'rpg-level-n' },
          el('span', { class: 'rpg-level-k', text: 'Level' }),
          el('span', { class: 'rpg-level-v', text: level == null ? '–' : num(level, 0) }),
          cls?.max ? el('span', { class: 'rpg-level-max', text: `of ${num(cls.max, 0)}` }) : null),
        classBlock(cls, gear));
      const atMax = cls?.max && level >= cls.max;
      const xp = p.pct != null || p.next ? el('div', { class: 'rpg-xp' },
        meter(atMax ? 1 : (p.pct ?? (p.next ? p.exp / p.next : 0) * 100) / 100, atMax ? 'Highest level' : `${p.pct ?? 0}% to level ${(level ?? 0) + 1}`, classColor(cls)),
        el('div', { class: 'rpg-xp-text' },
          el('span', { text: atMax ? 'Highest level' : `${num(p.pct ?? (p.exp / p.next) * 100, 1)}% to level ${num((level ?? 0) + 1, 0)}` }),
          !atMax && p.next ? el('span', { class: 'muted', text: `${num(p.exp, 0)} / ${num(p.next, 0)} XP` }) : null)) : null;

      // the most of each resource they can have: health, then whatever their class calls mana
      const RES = [['health', 'Health', 'rpg-res-health'], ['mana', manaWord(p), 'rpg-res-mana'],
        ['stamina', opts().stamina || 'Stamina', 'rpg-res-stamina'], ['stellium', opts().stellium || 'Stellium', 'rpg-res-stellium']];
      const res = RES.filter(([k]) => p.res?.[k] > 0);
      const resBox = res.length ? el('div', { class: 'rpg-res' }, ...res.map(([k, label, c]) => el('div', { class: `rpg-res-cell ${c}` },
        el('span', { class: 'rpg-res-k' }, el('i'), label), el('span', { class: 'rpg-res-v', text: num(p.res[k], 1) })))) : null;

      // points not spent yet
      const POINTS = [['attribute', 'attribute'], ['skill', 'skill'], ['class', 'class'], ['skill_tree', 'skill tree'], ['reallocation', 'reallocation']];
      const unspent = POINTS.filter(([k]) => p.points?.[k] > 0);
      const facts = [];
      if (unspent.length) facts.push(['Unspent', el('span', { class: 'rpg-points' }, ...unspent.map(([k, label]) => el('span', { class: 'rpg-point' }, el('b', { text: num(p.points[k], 0) }), ` ${label}`)))]);
      if (p.guild?.name) facts.push(['Guild', el('span', { class: 'rpg-guild-fact' }, guildBadge(p.guild), p.guild.name)]);
      if (p.party?.length) {
        facts.push(['Party', el('span', { class: 'rpg-party' }, ...p.party.filter((n) => n.toLowerCase() !== name.toLowerCase()).map((n) =>
          el('span', { class: 'rpg-party-who' }, headImg(n, 16, { width: 16, height: 16 }), teamName(playerLink(el('a', { text: shownName(n) }), null, n), n))))]);
      }
      if (p.quest?.name && !opts().noquest) facts.push(['Quest', el('span', {}, p.quest.name, p.quest.objective ? el('span', { class: 'muted', text: ` · ${p.quest.objective}` }) : null, p.quest.progress && p.quest.progress !== '0' ? el('span', { class: 'muted', text: ` (${p.quest.progress})` }) : null)]);
      for (const x of p.extra || []) facts.push([x.label, el('span', { text: x.value })]);
      const factBox = facts.length ? el('dl', { class: 'rpg-facts' }, ...facts.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', {}, v)])) : null;

      const equip = opts().noequip ? null : equipment(gear);
      box.replaceChildren(head, lvl, ...[xp, resBox, factBox].filter(Boolean),
        ...(equip ? [el('div', { class: 'pc-section rpg-sub' }, 'Equipment'), equip] : []));
      return true;
    });
    return box;
  }

  /* ---------- their money: its own section on the player page (Admin → Layout & UI: "Money") ---------- */

  // Sky Banker's account: its tier, how full it is, when interest is next paid, what the next tier costs.
  function bankDetails(c) {
    const b = c.bank;
    const bankMoney = moneyCol([c.v, b.limit, b.space, b.upgrade], 'bank');
    const rows = [];
    if (b.account || b.level != null) {
      rows.push(el('div', { class: 'rpg-bank-tier' },
        b.account ? el('strong', { text: b.account }) : null,
        b.level != null ? el('span', { class: 'rpg-bank-lv', text: `Level ${num(b.level, 0)}${b.max ? ' · the highest' : ''}` }) : null));
    }
    if (b.limit) {
      const full = Math.max(0, Math.min(1, c.v / b.limit));
      rows.push(el('div', { class: 'rpg-bank-cap' },
        meter(full, `${Math.round(full * 100)}% full`, moneyColor(c.id)),
        el('div', { class: 'rpg-bank-cap-text' },
          el('span', {}, bankMoney(c.v, { full: true }), el('span', { class: 'muted', text: ` of ${bankMoney(b.limit, { full: true })}` })),
          el('span', { class: 'muted', text: b.space != null ? `${bankMoney(b.space)} of room left` : `${Math.round(full * 100)}% full` }))));
    }
    const facts = [];
    if (b.interest) facts.push(['Interest', /ready/i.test(b.interest) ? 'ready to collect' : `in ${b.interest}`]);
    if (b.max) facts.push(['Next tier', 'none: it’s the highest']);
    else if (b.upgrade != null) facts.push(['Next tier', `costs ${bankMoney(b.upgrade, { place: 'bankcost' })}`]);
    if (facts.length) rows.push(el('dl', { class: 'rpg-facts rpg-bank-facts' }, ...facts.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])));
    return el('div', { class: 'rpg-bank', style: `--c:${moneyColor(c.id)}` },
      el('div', { class: 'rpg-col-h' }, `${moneyName(c.id, c.name)} account`), ...rows);
  }

  // Their money over time, by the hour: a line (money goes up and down, not in steps), hover for the moment.
  function moneyChart(box, pts, color, label) {
    if (pts.length < 2) {
      box.replaceChildren(el('div', { class: 'empty rpg-chart-empty', text: 'Their money over time shows here once they’ve been on for a couple of hours.' }));
      return;
    }
    const W = Math.max(260, Math.floor(box.clientWidth || 520)), H = 132;
    const L = 52, R = 10, T = 10, B = 22;
    const t0 = pts[0][0], t1 = Math.max(pts.at(-1)[0], t0 + 3600);
    let lo = Math.min(0, ...pts.map(([, v]) => v)), hi = Math.max(...pts.map(([, v]) => v));
    if (hi === lo) hi = lo + 1;
    const x = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const svg = sv('svg', { class: 'rpg-chart', style: `--c:${color}`, width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${label} over time, from ${money(pts[0][1])} to ${money(pts.at(-1)[1])}` });
    for (const v of [lo, (lo + hi) / 2, hi]) {
      svg.append(sv('line', { class: 'rpg-grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
      const t = sv('text', { class: 'rpg-axis', x: L - 6, y: y(v) + 4, 'text-anchor': 'end' });
      t.textContent = money(v, { full: false });
      svg.append(t);
    }
    [t0, t1].forEach((t, i) => {
      const lab = sv('text', { class: 'rpg-axis', x: x(t), y: H - 5, 'text-anchor': i ? 'end' : 'start' });
      lab.textContent = fmt(t, { month: 'short', day: 'numeric' });
      svg.append(lab);
    });
    svg.append(sv('path', { class: 'rpg-line rpg-line-money', d: pts.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join('') }));
    const guide = sv('line', { class: 'rpg-guide', y1: T, y2: H - B, visibility: 'hidden' });
    svg.append(guide);
    svg.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const t = t0 + ((e.clientX - r.left - L) / (W - L - R)) * (t1 - t0);
      let k = 0;
      for (let i = 0; i < pts.length; i++) if (Math.abs(pts[i][0] - t) < Math.abs(pts[k][0] - t)) k = i;
      guide.setAttribute('x1', x(pts[k][0]));
      guide.setAttribute('x2', x(pts[k][0]));
      guide.setAttribute('visibility', 'visible');
      showTip(e.clientX, e.clientY, [{ value: money(pts[k][1], { full: true }), label }, { label: fmt(pts[k][0], { month: 'short', day: 'numeric', hour: 'numeric' }) }]);
    });
    svg.addEventListener('pointerleave', () => { guide.setAttribute('visibility', 'hidden'); hideTip(); });
    box.replaceChildren(svg);
  }

  let moneySeries = 'total';
  function moneySection(name) {
    const box = el('div', { class: 'rpg-money' });
    let redraw = null;
    withProfile(box, name, (data) => {
      const p = data?.rpg;
      const list = p?.money;
      if (!list?.length || opts().nomoney) return false;
      const counted = list.filter(inTotal);
      const total = counted.reduce((t, c) => t + c.v, 0);
      // the card's amounts read alike: all with cents, or none
      const cash = moneyCol([...list.map((c) => c.v), total], 'card');
      const ranks = data.ranks || {};
      const rank = (id) => (ranks[id] ? el('span', { class: 'rpg-cash-rank', title: `${ranks[id][0]} of ${ranks[id][1]} players with ${id === 'total' ? 'money' : 'some'}`, text: `#${num(ranks[id][0], 0)} of ${num(ranks[id][1], 0)}` }) : null);
      const block = (id, label, v, shown) => el('div', { class: `rpg-cash${id === 'total' ? ' rpg-cash-total' : ''}`, style: `--c:${moneyColor(id)}` },
        el('div', { class: 'rpg-cash-k' }, el('i', { class: 'rpg-key' }), label),
        el('div', { class: 'rpg-cash-v', title: shown ? `In game: ${shown}` : null, text: cash(v) }),
        el('div', { class: 'rpg-cash-sub' }, el('span', { text: cash(v, { full: true }) }), rank(id)));
      const blocks = [];
      if (counted.length > 1) blocks.push(block('total', moneyName('total'), total));
      for (const c of list) blocks.push(block(c.id, moneyName(c.id, c.name), c.v, c.t));
      const bank = list.find((c) => c.bank);

      // over time: the total, or any one currency
      const series = [...(counted.length > 1 ? [['total', moneyName('total')]] : []), ...list.map((c) => [c.id, moneyName(c.id, c.name)])];
      if (!series.some(([id]) => id === moneySeries)) moneySeries = series[0][0];
      const pick = el('select', { class: 'tile-select', 'aria-label': 'What the chart follows' },
        ...series.map(([id, label]) => { const o = el('option', { value: id, text: label }); o.selected = id === moneySeries; return o; }));
      const chartBox = el('div', { class: 'rpg-chart-box rpg-money-chart' });
      const draw = () => {
        const ids = new Set(counted.map((c) => c.id));
        const pts = (data.money || []).map(([h, m]) => [h, moneySeries === 'total'
          ? Object.entries(m).reduce((t, [k, v]) => t + (ids.has(k) ? v : 0), 0) : m[moneySeries]]).filter(([, v]) => Number.isFinite(v));
        moneyChart(chartBox, pts, moneyColor(moneySeries), series.find(([id]) => id === moneySeries)[1]);
      };
      pick.addEventListener('change', () => { moneySeries = pick.value; remember('rpgMoneySeries', moneySeries); draw(); });
      box.replaceChildren(
        el('div', { class: 'card-head' },
          el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Money' }),
            el('span', { class: 'card-sub', text: `as of ${p.ts ? ago(p.ts) : 'their last time on'}` }))),
        el('div', { class: `rpg-money-top${bank ? ' with-bank' : ''}` },
          el('div', { class: 'rpg-cashes' }, ...blocks),
          bank ? bankDetails(bank) : null),
        el('div', { class: 'rpg-money-over' },
          el('div', { class: 'rpg-col-h rpg-chart-h' }, pick, el('span', { text: 'over time' })),
          chartBox));
      requestAnimationFrame(draw);
      redraw = draw;
      return true;
    });
    let t = null;
    const onResize = () => {
      if (!box.isConnected) { removeEventListener('resize', onResize); return; }
      clearTimeout(t);
      t = setTimeout(() => redraw?.(), 150);
    };
    addEventListener('resize', onResize);
    return box;
  }

  /* ---------- collections (mod 2.9.0, from a collections plugin's placeholders): their own section ---------- */

  // The game's item for a collection, where its id isn't already one (Wystern Collections' ids); a collection of a
  // custom item has no picture, only its name.
  const COLL_ITEMS = { raw_fish: 'cod', raw_salmon: 'salmon', clownfish: 'tropical_fish', pork: 'porkchop', seeds: 'wheat_seeds',
    mushroom: 'red_mushroom', raw_chicken: 'chicken', raw_mutton: 'mutton', raw_rabbit: 'rabbit', melon: 'melon_slice' };
  const CAT_COLORS = { farming: 'var(--rpg-amber)', mining: 'var(--rpg-blue)', combat: 'var(--rpg-red)', foraging: 'var(--rpg-green)', fishing: 'var(--rpg-teal)' };
  const catColor = (id) => CAT_COLORS[id] || colorOf('cat', id);
  const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  const roman = (n) => { if (!Number.isInteger(n) || n <= 0) return '0'; let out = ''; for (const [v, r] of ROMAN) while (n >= v) { out += r; n -= v; } return out; };
  const collName = (it) => it.name || words(it.id);

  let collCat = null, collAll = false;
  function collectionCard(it, color) {
    const maxed = Number.isFinite(it.m) && it.l >= it.m;
    const img = el('img', { class: 'rpg-coll-ico', alt: '', width: 24, height: 24 });
    setItemIcon(img, { id: COLL_ITEMS[it.id] || it.id });
    const frac = maxed ? 1 : (it.p ?? (it.n ? (it.a / it.n) * 100 : 0)) / 100;
    return el('li', { class: `rpg-coll${maxed ? ' maxed' : ''}${!it.a ? ' none' : ''}`, style: `--c:${color}`,
      title: [`${collName(it)} ${roman(it.l)}`, maxed ? 'the highest level' : it.n ? `${num(it.a, 0)} of ${num(it.n, 0)} for level ${roman((it.l || 0) + 1)}` : null].filter(Boolean).join(': ') },
      img,
      el('div', { class: 'rpg-coll-main' },
        el('div', { class: 'rpg-coll-top' }, el('span', { class: 'rpg-coll-name', text: collName(it) }), el('span', { class: 'rpg-coll-lv', text: maxed ? 'MAX' : roman(it.l) })),
        meter(frac, maxed ? 'Highest level' : `${Math.round(frac * 100)}% to the next level`, color),
        el('div', { class: 'rpg-coll-sub' }, maxed ? `${num(it.a, 0)} collected` : it.n ? `${num(it.a, 0)} / ${num(it.n, 0)}` : `${num(it.a, 0)} collected`)));
  }
  function collectionsSection(name) {
    const box = el('div', { class: 'rpg-colls' });
    const render = (data) => {
      const c = data?.rpg?.collections;
      if (!c?.cats?.length || opts().nocollections) return false;
      if (!c.cats.some((cat) => cat.id === collCat)) collCat = c.cats[0].id;
      const cat = c.cats.find((x) => x.id === collCat);
      const color = catColor(cat.id);
      const started = (x) => x.a > 0 || x.l > 0;
      // started ones first, as the plugin lists them; the ones not started are a click away
      const begun = cat.items.filter(started), rest = cat.items.filter((x) => !started(x));
      const shown = collAll ? [...begun, ...rest] : begun;
      const tabs = el('div', { class: 'seg rpg-coll-tabs', role: 'group', 'aria-label': 'Category' }, ...c.cats.map((x) => {
        const b = el('button', { type: 'button', 'aria-pressed': String(x.id === collCat), style: `--c:${catColor(x.id)}` },
          el('i', { class: 'rpg-key' }), words(x.id), el('span', { class: 'rpg-coll-n', text: `${x.items.filter(started).length}/${x.items.length}` }));
        b.addEventListener('click', () => { collCat = x.id; collAll = false; remember('rpgCollCat', x.id); render(data); });
        return b;
      }));
      const tiers = Number.isFinite(c.tiers) ? c.tiers : c.cats.reduce((t, x) => t + x.items.reduce((u, it) => u + (it.l || 0), 0), 0);
      const all = c.cats.reduce((t, x) => t + x.items.length, 0);
      const sub = [`${num(tiers, 0)} tiers`, `${num(c.started ?? c.cats.reduce((t, x) => t + x.items.filter(started).length, 0), 0)} of ${num(c.total ?? all, 0)} started`,
        Number.isFinite(c.maxed) ? `${num(c.maxed, 0)} maxed` : null, Number.isFinite(c.rank) ? `#${num(c.rank, 0)} overall` : null].filter(Boolean).join(' · ');
      const more = rest.length ? el('button', { type: 'button', class: 'rpg-more rpg-coll-more' }, collAll ? 'Hide the ones not started' : `Show the ${rest.length} not started`) : null;
      more?.addEventListener('click', () => { collAll = !collAll; render(data); });
      box.replaceChildren(
        el('div', { class: 'card-head' },
          el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Collections' }), el('span', { class: 'card-sub', text: sub })),
          tabs),
        shown.length ? el('ul', { class: 'rpg-coll-grid' }, ...shown.map((it) => collectionCard(it, color)))
          : el('div', { class: 'empty', text: `Nothing collected in ${words(cat.id)} yet.` }),
        ...(more ? [more] : []));
      return true;
    };
    withProfile(box, name, render);
    return box;
  }

  /* ---------- after it: professions, attributes, stats, skills, and level over time ---------- */

  // Shown short at first (the top professions, the key stats, the last few milestones, a lower chart); "Show
  // more" opens the whole of it, and that's remembered.
  let expanded = false;
  const TOP_PROFS = 6, TOP_STATS = 8, TOP_MILESTONES = 4;
  // the stats that say most about a character, for the short list (the first ones they have, in this order)
  const KEY_STATS = ['attack_damage', 'max_health', 'max_mana', 'defense', 'armor', 'critical_strike_chance', 'critical_strike_power',
    'magic_damage', 'physical_damage', 'projectile_damage', 'skill_damage', 'weapon_damage', 'cooldown_reduction', 'dodge_rating', 'movement_speed'];

  // Above their professions: the average of them (as the RPG tab's Average profession level board has it), its bar
  // how far the average is to the next level (every profession's progress counted), set apart in the text color.
  function average(list) {
    if (list.length < 2) return null;
    const avg = list.reduce((t, x) => t + (x.level || 0), 0) / list.length;
    const exact = list.reduce((t, x) => t + (x.level || 0) + (x.pct ?? 0) / 100, 0) / list.length;
    const frac = exact - Math.floor(exact);
    const next = `${num(frac * 100, 1)}% of the way to an average of ${num(Math.floor(exact) + 1, 0)}`;
    return el('li', { class: 'rpg-row rpg-row-avg', style: '--c:var(--ink-2)', title: `The average level of their ${list.length} professions · ${next}` },
      el('div', { class: 'rpg-row-top' }, el('span', { class: 'rpg-row-name' }, el('i', { class: 'rpg-key' }), 'Average'),
        el('span', { class: 'rpg-row-v' }, el('span', { class: 'rpg-row-k', text: 'Lv' }), avg.toFixed(1))),
      meter(frac, next, 'var(--ink-2)'),
      expanded ? el('div', { class: 'rpg-row-sub', text: `of ${list.length} professions · ${next}` }) : null);
  }

  function professions(p) {
    if (!p.profs?.length) return null;
    const list = [...p.profs].sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || (b.pct ?? 0) - (a.pct ?? 0));
    const shown = expanded ? list : list.slice(0, TOP_PROFS);
    return el('div', { class: 'rpg-col' },
      el('div', { class: 'rpg-col-h' }, 'Professions',
        el('span', { class: 'rpg-col-n', text: [`total ${num(list.reduce((t, x) => t + (x.level || 0), 0), 0)}`, list.length > shown.length ? `top ${shown.length} of ${list.length}` : null].filter(Boolean).join(' · ') })),
      el('ul', { class: 'rpg-rows' }, average(list), ...shown.map((x) => {
        const c = colorOf('prof', x.id);
        const next = `${num(x.pct ?? 0, 1)}% to level ${num((x.level ?? 0) + 1, 0)}`;
        return el('li', { class: 'rpg-row', style: `--c:${c}`, title: x.next ? `${next} · ${num(x.exp, 0)} / ${num(x.next, 0)} XP` : next },
          el('div', { class: 'rpg-row-top' }, el('span', { class: 'rpg-row-name' }, el('i', { class: 'rpg-key' }), x.name || words(x.id)),
            el('span', { class: 'rpg-row-v' }, el('span', { class: 'rpg-row-k', text: 'Lv' }), num(x.level, 0))),
          meter((x.pct ?? 0) / 100, next, c),
          expanded ? el('div', { class: 'rpg-row-sub', text: next }) : null);
      })));
  }

  function attributes(p) {
    if (!p.attrs?.length) return null;
    return el('div', { class: 'rpg-col' },
      el('div', { class: 'rpg-col-h', text: 'Attributes' }),
      el('ul', { class: 'rpg-rows' }, ...p.attrs.map((a) => {
        const c = colorOf('attr', a.id);
        const bonus = a.v != null && a.spent != null ? a.v - a.spent : 0;
        const sub = [a.spent != null ? `${num(a.spent, 0)}${a.max ? ` of ${num(a.max, 0)}` : ''} points` : null, bonus > 0 ? `+${num(bonus)} from gear and more` : null].filter(Boolean).join(' · ');
        return el('li', { class: 'rpg-row', style: `--c:${c}`, title: sub || null },
          el('div', { class: 'rpg-row-top' }, el('span', { class: 'rpg-row-name' }, el('i', { class: 'rpg-key' }), a.name || words(a.id)),
            el('span', { class: 'rpg-row-v', text: num(a.v ?? a.spent, 1) })),
          a.max ? meter((a.spent ?? 0) / a.max, sub, c) : null,
          expanded && sub ? el('div', { class: 'rpg-row-sub', text: sub }) : null);
      })));
  }

  // Short: the key stats they have, in one list sorted by kind. Whole: every stat, by kind, each kind in its color.
  function stats(p) {
    const hidden = new Set(idList(opts().hidestats));
    const entries = Object.entries(p.stats || {}).filter(([id, v]) => !hidden.has(id) && (v !== 0 || ALWAYS.has(id)));
    if (!entries.length) return null;
    const row = ([id, v]) => {
      const info = statInfo(id, p);
      return [el('dt', {}, el('i', { class: 'rpg-key', style: `--c:${GROUP_COLORS[info.group]}` }), info.label), el('dd', { text: statText(v, info.unit) })];
    };
    if (!expanded) {
      const has = new Map(entries);
      // the admins' own key stats (Admin → Extensions) in their order, else the usual ones; then the rest to fill up
      const chosen = idList(opts().keystats);
      const order = chosen.length ? chosen : KEY_STATS;
      const key = [...new Set([...order.filter((id) => has.has(id)), ...(chosen.length ? [] : entries.map(([id]) => id))])].slice(0, chosen.length ? 24 : TOP_STATS);
      // shown by kind (Offense, Defense, …, as the whole list is), each kind's in the order picked
      const rank = (id) => GROUPS.indexOf(statInfo(id, p).group);
      key.sort((x, y) => rank(x) - rank(y));
      return el('div', { class: 'rpg-col rpg-col-stats' },
        el('div', { class: 'rpg-col-h' }, 'Stats', entries.length > key.length ? el('span', { class: 'rpg-col-n', text: `${key.length} of ${entries.length}` }) : null),
        el('dl', { class: 'rpg-stats' }, ...key.flatMap((id) => row([id, has.get(id)]))));
    }
    const groups = new Map(GROUPS.map((g) => [g, []]));
    for (const e of entries) groups.get(statInfo(e[0], p).group).push(e);
    return el('div', { class: 'rpg-col rpg-col-stats' },
      el('div', { class: 'rpg-col-h', text: 'Stats' }),
      el('div', { class: 'rpg-stat-groups' }, ...[...groups].filter(([, l]) => l.length).map(([g, l]) => el('div', { class: 'rpg-stat-group', style: `--c:${GROUP_COLORS[g]}` },
        el('div', { class: 'rpg-stat-gh', text: g }),
        el('dl', { class: 'rpg-stats' }, ...l.flatMap(row))))));
  }

  function skills(p) {
    if (!p.skills?.length) return null;
    return el('div', { class: 'rpg-skills-wrap' },
      el('div', { class: 'rpg-col-h', text: 'Skills bound' }),
      el('ol', { class: 'rpg-skills' }, ...p.skills.map((s, i) => el('li', { class: 'rpg-skill', style: `--c:${PALETTE[(s.slot ?? i + 1) % PALETTE.length]}` },
        s.slot != null ? el('span', { class: 'rpg-skill-slot', text: s.slot }) : null,
        el('span', { class: 'rpg-skill-name', text: s.name || words(s.id) }),
        s.level != null ? el('span', { class: 'rpg-skill-lv', text: `Lv ${num(s.level, 0)}` }) : null))));
  }

  // What changed, newest first, one line per update: a level or a new class, with the professions that went up
  // then under it (or the professions alone).
  function milestones(history, p) {
    const out = [];
    const profName = (id) => p.profs?.find((x) => x.id === id)?.name || words(id);
    for (let i = 1; i < history.length; i++) {
      const [ts, level, cls, profs] = history[i];
      const [, pl, pc, pp] = history[i - 1];
      const main = [];
      if (level != null && pl != null && level > pl) main.push(`Reached level ${num(level, 0)}`);
      if (cls && pc && cls !== pc) main.push(`Became ${p.class && (p.class.id === cls || p.class.name === cls) ? className(p.class) : words(cls)}`);
      const ups = Object.entries(profs || {}).filter(([k, v]) => Number.isInteger(pp?.[k]) && v > pp[k]).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${profName(k)} ${num(v, 0)}`);
      if (!main.length && !ups.length) continue;
      const top = Object.entries(profs || {}).filter(([k, v]) => Number.isInteger(pp?.[k]) && v > pp[k]).sort((a, b) => b[1] - a[1])[0];
      out.push(main.length ? { ts, text: main.join(' · '), sub: ups.join(' · '), main: true, color: classColor(p.class) }
        : { ts, text: ups.slice(0, 3).join(' · ') + (ups.length > 3 ? ` +${ups.length - 3} more` : ''), sub: ups.length > 3 ? ups.join(' · ') : '', color: colorOf('prof', top[0]) });
    }
    return out.reverse();
  }

  // Their level (or a profession's) over time: a step line, a square at each level-up, hover for the moment.
  // Lower while the section is short. Drawn in the class's color for their level, a profession's for it.
  function levelChart(box, history, series, p) {
    const pts = history.map(([ts, level, , profs]) => [ts, series === 'level' ? level : profs?.[series]]).filter(([, v]) => Number.isFinite(v));
    if (pts.length < 2) {
      box.replaceChildren(el('div', { class: 'empty rpg-chart-empty', text: pts.length
        ? `${series === 'level' ? 'Their level' : 'This profession'} is tracked from ${fmt(pts[0][0], { month: 'short', day: 'numeric' })}: the chart fills in as it goes up.`
        : 'Nothing tracked yet.' }));
      return;
    }
    const now = Math.max(nowSec(), pts.at(-1)[0]);
    const W = Math.max(280, Math.floor(box.clientWidth || 600)), H = expanded ? 190 : 132;
    const color = series === 'level' ? classColor(p.class) : colorOf('prof', series);
    const L = 36, R = 10, T = 10, B = 24;
    const t0 = pts[0][0], t1 = now;
    let lo = Math.min(...pts.map(([, v]) => v)), hi = Math.max(...pts.map(([, v]) => v));
    if (hi === lo) hi = lo + 1;
    const span = hi - lo;
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => span / s <= 4) || Math.ceil(span / 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const x = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const svg = sv('svg', { class: 'rpg-chart', style: `--c:${color}`, width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${series === 'level' ? 'Level' : words(series)} over time, from ${pts[0][1]} to ${pts.at(-1)[1]}` });
    for (let v = lo; v <= hi; v += step) {
      svg.append(sv('line', { class: 'rpg-grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
      const t = sv('text', { class: 'rpg-axis', x: L - 6, y: y(v) + 4, 'text-anchor': 'end' });
      t.textContent = num(v, 0);
      svg.append(t);
    }
    // a date at each end, and one in the middle when there's room
    const ticks = W > 480 ? [t0, (t0 + t1) / 2, t1] : [t0, t1];
    ticks.forEach((t, i) => {
      const lab = sv('text', { class: 'rpg-axis', x: x(t), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle' });
      lab.textContent = fmt(t, { month: 'short', day: 'numeric' });
      svg.append(lab);
    });
    let d = `M${x(pts[0][0])} ${y(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) d += `H${x(pts[i][0])}V${y(pts[i][1])}`;
    d += `H${x(now)}`;
    svg.append(sv('path', { class: 'rpg-line', d }));
    for (let i = 1; i < pts.length; i++) if (pts[i][1] !== pts[i - 1][1]) svg.append(sv('rect', { class: 'rpg-dot', x: x(pts[i][0]) - 2.5, y: y(pts[i][1]) - 2.5, width: 5, height: 5 }));
    const guide = sv('line', { class: 'rpg-guide', y1: T, y2: H - B, visibility: 'hidden' });
    svg.append(guide);
    const label = series === 'level' ? 'Level' : words(p.profs?.find((x2) => x2.id === series)?.name || series);
    const at = (e) => {
      const r = svg.getBoundingClientRect();
      const t = t0 + ((e.clientX - r.left - L) / (W - L - R)) * (t1 - t0);
      let k = 0;
      for (let i = 0; i < pts.length; i++) if (pts[i][0] <= t) k = i;
      const [ts, v] = pts[k];
      guide.setAttribute('x1', x(Math.max(t0, Math.min(t1, t))));
      guide.setAttribute('x2', x(Math.max(t0, Math.min(t1, t))));
      guide.setAttribute('visibility', 'visible');
      showTip(e.clientX, e.clientY, [{ value: num(v, 0), label }, { label: `since ${fmt(ts, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` }]);
    };
    svg.addEventListener('pointermove', at);
    svg.addEventListener('pointerleave', () => { guide.setAttribute('visibility', 'hidden'); hideTip(); });
    box.replaceChildren(svg);
  }

  let chartSeries = 'level';
  function detailsSection(name) {
    const box = el('div', { class: 'rpg-details' });
    let redraw = null, last = null;
    const render = (data) => {
      last = data;
      const p = data?.rpg;
      if (!p) return false;
      const attrCol = attributes(p);
      let sk = skills(p);
      // bound skills sit under the attributes (a shorter list than the others), or on their own without any
      if (sk && attrCol) { attrCol.append(sk); sk = null; }
      const cols = [professions(p), attrCol, stats(p)].filter(Boolean);
      const history = data.history || [];
      // the chart can follow their level or any profession they have
      const choices = [['level', 'Level'], ...(p.profs || []).map((x) => [x.id, x.name || words(x.id)])];
      if (!choices.some(([v]) => v === chartSeries)) chartSeries = 'level';
      const pick = el('select', { class: 'tile-select rpg-series', 'aria-label': 'What the chart follows' },
        ...choices.map(([v, t]) => { const o = el('option', { value: v, text: t }); o.selected = v === chartSeries; return o; }));
      const chartBox = el('div', { class: 'rpg-chart-box' });
      const draw = () => levelChart(chartBox, history, chartSeries, p);
      pick.addEventListener('change', () => { chartSeries = pick.value; remember('rpgSeries', chartSeries); draw(); });
      const ms = milestones(history, p);
      const msBox = el('div', { class: 'rpg-ms' },
        el('div', { class: 'rpg-col-h', text: 'Milestones' }),
        ms.length
          ? el('ul', { class: 'rpg-ms-list' }, ...ms.slice(0, expanded ? 8 : TOP_MILESTONES).map((m) => el('li', { class: m.main ? 'main' : '', title: m.sub || null, style: `--c:${m.color}` },
            el('i'), el('span', {}, el('span', { class: 'rpg-ms-text', text: m.text }), m.main && m.sub && expanded ? el('span', { class: 'rpg-ms-sub', text: m.sub }) : null),
            el('time', { class: 'muted', text: ago(m.ts) }))))
          : el('div', { class: 'muted rpg-ms-none', text: 'Level-ups show here as they happen.' }));
      const toggle = el('button', { type: 'button', class: 'rpg-more', 'aria-expanded': String(expanded) },
        expanded ? 'Show less' : 'Show more', icon([expanded ? 'M3.5 10 8 5.5 12.5 10' : 'M3.5 6 8 10.5 12.5 6'], 12));
      toggle.addEventListener('click', () => {
        expanded = !expanded;
        remember('rpgMore', expanded ? '1' : '0');
        render(last);
        box.querySelector('.rpg-more')?.focus({ preventScroll: true });
      });
      box.classList.toggle('rpg-short', !expanded);
      box.replaceChildren(
        el('div', { class: 'card-head' },
          el('div', { class: 'card-title' }, el('h2', { text: 'RPG profile' }),
            el('span', { class: 'card-sub', text: [className(p.class), levelOf(p) != null ? `level ${num(p.level, 0)}` : null].filter(Boolean).join(' · ') })),
          toggle),
        ...(cols.length ? [el('div', { class: `rpg-cols rpg-cols-${cols.length}` }, ...cols)] : []),
        ...(sk ? [sk] : []),
        el('div', { class: 'rpg-history' },
          el('div', { class: 'rpg-history-chart' },
            el('div', { class: 'rpg-col-h rpg-chart-h' }, pick, el('span', { text: 'over time' })),
            chartBox),
          msBox));
      // drawn once it's on the page, at its width
      requestAnimationFrame(draw);
      redraw = draw;
      return true;
    };
    withProfile(box, name, render);
    // redrawn to the new width when the window changes size
    let t = null;
    const onResize = () => {
      if (!box.isConnected) { removeEventListener('resize', onResize); return; }
      clearTimeout(t);
      t = setTimeout(() => redraw?.(), 150);
    };
    addEventListener('resize', onResize);
    return box;
  }

  /* ---------- the RPG tab ---------- */

  const st = { data: null, key: '', cls: 'all', guild: 'all', prof: null, q: '', sort: null, coll: 'tiers' };

  // Every board shows about ten and a half rows and scrolls in place past that, like the Activity leaderboard: the
  // part row fades into the card and a thin bar at the side says there are more (the .lb-scroll styles are shared).
  const ROWS_SHOWN = 10.6;
  // A server has thousands of players, so a board of all of them (make: one's row) draws the first hundred, and more as
  // you scroll down; box.fill(list) shows another list, like those a search finds.
  const BATCH = 100;
  const rowsBox = (table, list, make) => {
    const box = el('div', { class: 'rpg-rows' }, table, el('div', { class: 'lb-fade', 'aria-hidden': 'true' }));
    const tbody = table.tBodies[0];
    const grow = () => tbody.append(...list.slice(tbody.childElementCount, tbody.childElementCount + BATCH).map(make));
    box.fill = (l) => { list = l; tbody.replaceChildren(); grow(); };
    if (list) grow();
    box.addEventListener('scroll', () => {
      if (list && tbody.childElementCount < list.length && box.scrollTop + box.clientHeight > box.scrollHeight - 1500) grow();
      rowsFade(box);
    }, { passive: true });
    // measured whenever its table takes a new size: once on the page, on a narrower window, or drawn while hidden
    if (window.ResizeObserver) new ResizeObserver(() => box.isConnected && fitRows(box)).observe(table);
    return box;
  };
  // a column heading that goes onto two lines (and may be shortened) when its board is a third wide: the Guilds board
  const twoLines = (full, top, bottom) => (bottom ? [el('span', { class: 'th-one', text: full }), el('span', { class: 'th-two' }, top, el('br'), bottom)] : [full]);
  const splitOnce = (t) => { const i = t.indexOf(' '); return i < 0 ? [t, null] : [t.slice(0, i), t.slice(i + 1)]; };
  // a board whose columns may not fit (a narrow width in Admin → Layout & UI) scrolls left and right
  const wideX = (box) => { box.classList.add('rpg-wide-x'); return box; };
  // up to the Top levels board (when it's on the page), just under the top bar
  const toLevels = (root) => {
    const card = root.querySelector('[data-sec="levels"]');
    if (!card || card.hidden || card.classList.contains('lay-off')) return;
    const bar = document.querySelector('.top')?.getBoundingClientRect().height || 0;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: window.scrollY + card.getBoundingClientRect().top - bar - 12, behavior: smooth ? 'smooth' : 'auto' });
  };
  const rowsFade = (box) => box.classList.toggle('lb-end', box.scrollTop + box.clientHeight >= box.scrollHeight - 2);
  const fitRows = (box) => {
    const rows = [...box.querySelectorAll('tbody tr')].filter((tr) => !tr.hidden);
    const head = box.querySelector('thead');
    const rowH = rows[0]?.getBoundingClientRect().height || 0;
    const headH = head ? head.getBoundingClientRect().height : 0;
    const cap = headH + ROWS_SHOWN * rowH;
    const scrolls = rowH > 0 && headH + rows.length * rowH > cap + 1;
    box.classList.toggle('lb-scroll', scrolls);
    box.style.maxHeight = scrolls ? `${Math.ceil(cap)}px` : '';
    rowsFade(box);
  };

  const who = (n, uuid, size = 22) => el('span', { class: 'rpg-who' }, headImg(n, size, { width: size, height: size }),
    teamName(playerLink(el('a', { text: shownName(n) }), uuid, n), n));
  const tile = (label, value, sub, id) => el('div', { class: 'tile', 'data-tile': id },
    el('div', { class: 'tile-label', text: label }), el('div', { class: 'tile-value', text: value }), el('div', { class: 'tile-sub' }, sub || ''));
  const classTag = (id, size = 16) => {
    const c = st.data.classes[id];
    if (!c) return el('span', { class: 'muted', text: id ? words(id) : '–' });
    return el('span', { class: 'rpg-cls' }, itemIcon(c.icon, size), el('span', {}, ...classRun(c, words(id))));
  };

  // A whole row opens the player's page, like the Activity leaderboard's rows (the name itself still opens their card).
  const rowLink = (tr, uuid) => {
    if (!uuid) return tr;
    tr.classList.add('link');
    tr.dataset.uuid = uuid;
    tr.addEventListener('click', (e) => { if (!e.target.closest('a, button, select')) location.hash = `#/player/${uuid}`; });
    tr.addEventListener('pointerenter', () => prefetchPlayer(uuid));
    return tr;
  };

  function render(root) {
    if (!st.data) return;
    hideTip();
    const d = st.data;
    const players = d.players.filter((x) => x.level != null);
    const byLevel = [...players].sort((a, b) => b.level - a.level || (b.pct ?? 0) - (a.pct ?? 0) || a.name.localeCompare(b.name));
    const avg = players.length ? players.reduce((s, x) => s + x.level, 0) / players.length : null;
    const top = byLevel[0];
    const latest = Math.max(0, ...d.players.map((x) => x.ts));

    const bar = el('div', { class: 'combat-bar' }, el('div', { class: 'card-title' },
      el('h1', { class: 'page-title', text: opts().tab || 'RPG' }),
      el('span', { class: 'card-sub', text: latest ? `updated ${ago(latest)}` : 'nothing reported yet' })));
    // money: each player's total of the currencies that count towards one
    const curIds = Object.keys(d.money || {});
    const counted = curIds.filter((id) => d.money[id].total !== false);
    const totalOf = (x) => counted.reduce((t, id) => t + (Number.isFinite(x.money?.[id]) ? x.money[id] : 0), 0);
    const moneyed = d.players.filter((x) => x.money && Object.keys(x.money).length);
    const wealth = moneyed.reduce((t, x) => t + totalOf(x), 0);
    const richest = [...moneyed].sort((a, b) => totalOf(b) - totalOf(a))[0];
    const tiles = el('div', { class: 'tiles rpg-tiles', 'data-tiles': 'rpg' },
      tile('Characters', num(d.players.length, 0), 'players with a profile', 'chars'),
      tile('Average level', avg == null ? '–' : num(avg, 1), players.length ? `across ${num(players.length, 0)}` : '', 'avg'),
      tile('Highest level', top ? num(top.level, 0) : '–', top ? who(top.name, top.uuid, 16) : '', 'top'),
      tile('Levels gained', num(d.levels_7d || 0, 0), 'in the last 7 days', 'gained'),
      tile('Money in total', moneyed.length ? money(wealth, { place: 'tiles' }) : '–', moneyed.length ? `across ${num(moneyed.length, 0)} players` : 'no money reported yet', 'wealth'),
      tile('Richest', richest ? money(totalOf(richest), { place: 'tilerich' }) : '–', richest ? who(richest.name, richest.uuid, 16) : '', 'richestp'));

    if (!d.players.length) {
      root.replaceChildren(bar, el('section', { class: 'card' }, el('div', { class: 'empty rpg-none' },
        el('strong', { text: 'No RPG stats yet.' }), el('br'),
        'They come from the server’s mcstats plugin (2.5.0 or newer, on Paper) with PlaceholderAPI installed, as players are on.')));
      return;
    }

    const rerender = (fn) => () => { fn(); render(root); };

    /* the top levels, everyone or one class */
    const classIds = Object.keys(d.classes).sort((a, b) => players.filter((x) => x.class === b).length - players.filter((x) => x.class === a).length);
    if (st.cls !== 'all' && !classIds.includes(st.cls)) st.cls = 'all';
    // and one guild (picked here, or by clicking it on the Guilds board)
    const guildNames = [...new Set(d.players.map((x) => x.guild).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (st.guild !== 'all' && !guildNames.includes(st.guild)) st.guild = 'all';
    const listed = byLevel.filter((x) => (st.cls === 'all' || x.class === st.cls) && (st.guild === 'all' || x.guild === st.guild));
    const best = listed[0]?.level || 1;
    const tbody = el('tbody');
    const rankOf = new Map(listed.map((x, i) => [x, i + 1])); // kept when a search leaves others out
    const levelRow = (x) => rowLink(el('tr', {},
      el('td', { class: 'rank', text: String(rankOf.get(x)) }),
      el('td', {}, el('div', { class: 'pname' }, headImg(x.name, 22), teamName(playerLink(el('a', { text: shownName(x.name) }), x.uuid, x.name), x.name)),
        el('div', { class: 'bar rpg-bar', style: `width:${Math.max(1, (x.level / best) * 100)}%;--c:${classColor(d.classes[x.class])}` })),
      el('td', { class: 'hide-sm' }, x.class ? classTag(x.class) : el('span', { class: 'muted', text: '–' })),
      el('td', { class: 'num rpg-lv', text: num(x.level, 0) }),
      el('td', { class: 'num muted hide-sm', text: x.pct != null ? `${num(x.pct, 0)}%` : '' })), x.uuid);
    const clsPick = classIds.length > 1 ? el('select', { class: 'tile-select', 'aria-label': 'Which class' },
      el('option', { value: 'all', text: 'All classes' }),
      ...classIds.map((id) => { const o = el('option', { value: id, text: d.classes[id].name || words(id) }); o.selected = id === st.cls; return o; })) : null;
    clsPick?.addEventListener('change', rerender(() => { st.cls = clsPick.value; remember('rpgClass', st.cls); }));
    const guildPick = guildNames.length ? el('select', { class: 'tile-select', 'aria-label': 'Which guild' },
      el('option', { value: 'all', text: 'All guilds' }),
      ...guildNames.map((g) => { const o = el('option', { value: g, text: g }); o.selected = g === st.guild; return o; })) : null;
    guildPick?.addEventListener('change', rerender(() => { st.guild = guildPick.value; }));
    const levels = el('section', { class: 'card', 'data-sec': 'levels' },
      el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: 'Top levels' }), clsPick, guildPick)),
      listed.length
        ? rowsBox(el('table', { class: 'rpg-table' }, el('thead', {}, el('tr', {}, el('th', {}), el('th', { text: 'Player' }), el('th', { class: 'hide-sm', text: 'Class' }),
          el('th', { class: 'num', text: 'Level' }), el('th', { class: 'num hide-sm', text: 'Next' }))), tbody), listed, levelRow)
        : el('div', { class: 'empty', text: st.guild !== 'all' ? 'Nobody in this guild plays this class yet.' : 'Nobody plays this class yet.' }));
    // the search: names that match, from the whole list, keeping their ranks
    const find = el('input', { class: 'lb-search rpg-search', type: 'search', placeholder: 'Find a player', 'aria-label': 'Find a player in the top levels', autocomplete: 'off', spellcheck: 'false' });
    find.value = st.q;
    const none = el('div', { class: 'lb-none', hidden: '' });
    const filterLevels = () => {
      const q = st.q.trim().toLowerCase();
      const found = q ? listed.filter((x) => `${x.name} ${realName(x.name) || ''}`.toLowerCase().includes(q)) : listed;
      tbody.closest('.rpg-rows')?.fill(found);
      none.hidden = !q || found.length > 0;
      none.textContent = `Nobody here matches “${st.q.trim()}”.`;
      const box = tbody.closest('.rpg-rows');
      if (box?.isConnected) { box.scrollTop = 0; fitRows(box); }
    };
    find.addEventListener('input', () => { st.q = find.value; filterLevels(); });
    // beside the heading, as the Activity leaderboard's (the top bar's Find a player style)
    if (listed.length) {
      const box = el('label', { class: 'lb-find' });
      box.innerHTML = '<svg class="pfind-icon" viewBox="0 0 8 8" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor"><path d="M2 0h3v1H2zM1 1h1v1H1zM5 1h1v1H5zM0 2h1v3H0zM6 2h1v3H6zM1 5h1v1H1zM5 5h1v1H5zM2 6h3v1H2zM6 6h1v1H6zM7 7h1v1H7z"/></svg>';
      box.append(find);
      levels.querySelector('.card-title').append(box);
    }
    levels.append(none);
    if (st.q) filterLevels();

    /* how many play each class (clicking one shows its top levels) */
    const total = players.filter((x) => x.class).length || 1;
    const classCard = classIds.length ? el('section', { class: 'card', 'data-sec': 'classes' },
      el('div', { class: 'card-head' }, el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Classes' }),
        el('span', { class: 'card-sub', text: 'pick one to see its top levels' }))),
      el('div', { class: 'rpg-hbars' }, ...classIds.map((id) => {
        const n = players.filter((x) => x.class === id).length;
        const b = el('button', { type: 'button', class: 'rpg-hbar', 'aria-pressed': String(st.cls === id) },
          el('span', { class: 'rpg-hbar-name' }, classTag(id)),
          el('span', { class: 'rpg-hbar-n' }, num(n, 0), el('span', { class: 'muted', text: ` ${Math.round((n / total) * 100)}%` })),
          meter(n / total, `${n} of ${total}`, classColor(d.classes[id])));
        b.addEventListener('click', rerender(() => { st.cls = st.cls === id ? 'all' : id; remember('rpgClass', st.cls); }));
        return b;
      }))) : null;

    /* the best at each profession */
    const profIds = Object.keys(d.profs).sort((a, b) => (d.profs[a] || a).localeCompare(d.profs[b] || b));
    let profCard = null;
    if (profIds.length) {
      if (!profIds.includes(st.prof)) st.prof = profIds[0];
      const ranked = d.players.filter((x) => Number.isFinite(x.profs?.[st.prof])).sort((a, b) => b.profs[st.prof] - a.profs[st.prof] || a.name.localeCompare(b.name)).slice(0, 10);
      const pick = el('select', { class: 'tile-select', 'aria-label': 'Which profession' },
        ...profIds.map((id) => { const o = el('option', { value: id, text: d.profs[id] || words(id) }); o.selected = id === st.prof; return o; }));
      pick.addEventListener('change', rerender(() => { st.prof = pick.value; remember('rpgProf', st.prof); }));
      const topP = ranked[0]?.profs[st.prof] || 1;
      profCard = el('section', { class: 'card', 'data-sec': 'profs' },
        el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: 'Best at' }), pick)),
        ranked.length ? el('table', { class: 'rpg-table' }, el('tbody', {}, ...ranked.map((x, i) => rowLink(el('tr', {},
          el('td', { class: 'rank', text: String(i + 1) }),
          el('td', {}, el('div', { class: 'pname' }, headImg(x.name, 22), teamName(playerLink(el('a', { text: shownName(x.name) }), x.uuid, x.name), x.name)),
            el('div', { class: 'bar rpg-bar', style: `width:${Math.max(1, (x.profs[st.prof] / topP) * 100)}%;--c:${colorOf('prof', st.prof)}` })),
          el('td', { class: 'num rpg-lv', text: num(x.profs[st.prof], 0) })), x.uuid))))
          : el('div', { class: 'empty', text: 'Nobody has levels in it yet.' }));
    }

    /* the latest level-ups: one line per update, its professions under a level-up (or on their own) */
    const profText = (ups) => ups.map(([k, v]) => `${d.profs[k] || words(k)} ${num(v, 0)}`);
    const recentLine = (r) => {
      const main = [r.level ? `reached level ${num(r.level[1], 0)}` : null, r.class ? `became ${d.classes[r.class[1]]?.name || words(r.class[1])}` : null].filter(Boolean);
      const ups = profText(r.profs || []);
      if (main.length) return { text: main.join(', '), sub: ups.join(' · '), main: true, color: classColor(d.classes[r.class?.[1]] || d.classes[d.players.find((x) => x.name === r.name)?.class]) };
      return { text: `reached ${ups.slice(0, 2).join(', ')}${ups.length > 2 ? ` +${ups.length - 2}` : ''}`, sub: ups.length > 2 ? ups.join(' · ') : '', color: colorOf('prof', r.profs[0][0]) };
    };
    const recent = el('section', { class: 'card', 'data-sec': 'recent' },
      el('div', { class: 'card-head' }, el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Recent' }), el('span', { class: 'card-sub', text: 'levels, classes and professions' }))),
      d.recent.length
        ? el('ul', { class: 'rpg-recent' }, ...d.recent.slice(0, 12).map((r) => {
          const line = recentLine(r);
          return el('li', { class: line.main ? 'main' : '', title: line.sub || null, style: `--c:${line.color}` },
            el('i', { class: 'rpg-key' }), who(r.name, r.uuid, 16),
            el('span', { class: 'rpg-recent-what' }, el('span', { class: 'rpg-recent-text', text: line.text }), line.main && line.sub ? el('span', { class: 'rpg-recent-sub', text: line.sub }) : null),
            el('time', { class: 'muted', text: ago(r.ts) }));
        }))
        : el('div', { class: 'empty', text: 'Level-ups show here as they happen.' }));

    /* guilds */
    // each guild: its members (their heads), average and total level, and its money; a row shows its players in Top levels
    // and takes you up to it. At a narrow width the table scrolls sideways rather than spilling out of its card.
    const guildMoney = (g) => d.players.filter((x) => x.guild === g.name).reduce((t, x) => t + (x.money ? Object.entries(x.money).reduce((u, [id, v]) => u + (d.money?.[id]?.total === false ? 0 : v), 0) : 0), 0);
    const anyMoney = d.guilds?.some((g) => guildMoney(g) > 0);
    const guildCash = moneyCol((d.guilds || []).map(guildMoney), 'guilds');
    const guilds = d.guilds?.length ? el('section', { class: 'card', 'data-sec': 'guilds' },
      el('div', { class: 'card-head' }, el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Guilds' }),
        el('span', { class: 'card-sub', text: `${d.guilds.length} · pick one to see its members in Top levels` }))),
      wideX(rowsBox(el('table', { class: 'rpg-table rpg-guilds' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Guild' }), el('th', { class: 'num hide-sm' }, ...twoLines('Average level', 'Avg', 'level')),
          el('th', { class: 'num hide-sm' }, ...twoLines('Total level', 'Total', 'level')),
          anyMoney ? el('th', { class: 'num' }, ...twoLines(moneyName('total'), ...splitOnce(moneyName('total')))) : null)),
        el('tbody', {}, ...d.guilds.map((g) => {
          const members = d.players.filter((x) => x.guild === g.name);
          const tr = el('tr', { class: `rpg-guild-row${st.guild === g.name ? ' picked' : ''}`, tabindex: '0', title: `Show ${g.name}’s members in Top levels` },
            el('td', {}, el('div', { class: 'rpg-guild' },
              el('span', { class: 'rpg-guild-id' },
                g.tag ? el('span', { class: 'rpg-guild-tag', style: `--c:${colorOf('guild', g.name)}`, text: g.tag }) : el('i', { class: 'rpg-key', style: `--c:${colorOf('guild', g.name)}` }),
                el('strong', { text: g.name })),
              el('span', { class: 'rpg-guild-heads' }, ...members.slice(0, 6).map((x) => headImg(x.name, 14, { width: 14, height: 14, title: shownName(x.name) }))))),
            el('td', { class: 'num hide-sm', text: num(g.level, 0) }),
            el('td', { class: 'num hide-sm', text: num(members.reduce((t, x) => t + (x.level || 0), 0), 0) }),
            anyMoney ? el('td', { class: 'num rpg-cash-td', text: guildCash(guildMoney(g)) }) : null);
          const go = () => {
            st.guild = st.guild === g.name ? 'all' : g.name;
            render(root);
            if (st.guild === g.name) toLevels(root);
          };
          tr.addEventListener('click', go);
          tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
          return tr;
        })))))) : null;

    /* money: the richest, by any currency or all of them together, and a board for each currency on its own */
    const moneyBoards = [];
    if (curIds.length) {
      const cols = [...curIds, ...(counted.length > 1 ? ['total'] : [])];
      if (!cols.includes(st.sort)) st.sort = counted.length > 1 ? 'total' : cols[0];
      const val = (x, id) => (id === 'total' ? totalOf(x) : x.money?.[id]);
      const ranked = moneyed.filter((x) => Number.isFinite(val(x, st.sort))).sort((a, b) => val(b, st.sort) - val(a, st.sort) || a.name.localeCompare(b.name));
      const topV = Math.max(1, val(ranked[0] || {}, st.sort) || 1);
      // each column's amounts read alike
      const colCash = Object.fromEntries(cols.map((id) => [id, moneyCol(ranked.map((x) => val(x, id)), 'richest')]));
      const head = (id) => {
        const label = id === 'total' ? moneyName('total') : moneyName(id, d.money[id].name);
        const b = el('button', { type: 'button', class: 'rpg-sort', 'aria-pressed': String(id === st.sort), title: `Sort by ${label}` }, label);
        b.addEventListener('click', rerender(() => { st.sort = id; remember('rpgMoneySort', id); }));
        return el('th', { class: `num${id === st.sort ? ' sorted' : ''}` }, b);
      };
      const moneyRank = new Map(ranked.map((x, i) => [x, i + 1]));
      const moneyRow = (x) => rowLink(el('tr', {},
        el('td', { class: 'rank', text: String(moneyRank.get(x)) }),
        el('td', {}, el('div', { class: 'pname' }, headImg(x.name, 22), teamName(playerLink(el('a', { text: shownName(x.name) }), x.uuid, x.name), x.name)),
          el('div', { class: 'bar rpg-bar', style: `width:${Math.max(1, (val(x, st.sort) / topV) * 100)}%;--c:${moneyColor(st.sort)}` })),
        ...cols.map((id) => el('td', { class: `num rpg-cash-td${id === st.sort ? ' sorted' : ''}`, title: Number.isFinite(val(x, id)) ? colCash[id](val(x, id), { full: true }) : null, text: Number.isFinite(val(x, id)) ? colCash[id](val(x, id)) : '–' }))), x.uuid);
      const richCard = el('section', { class: 'card', 'data-sec': 'richest' },
        el('div', { class: 'card-head' }, el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Richest' }),
          el('span', { class: 'card-sub', text: 'click a column to sort by it' }))),
        ranked.length ? rowsBox(el('table', { class: 'rpg-table rpg-money-table' },
          el('thead', {}, el('tr', {}, el('th', {}), el('th', { text: 'Player' }), ...cols.map(head))), el('tbody')), ranked, moneyRow)
          : el('div', { class: 'empty', text: 'Nobody’s money has been reported yet.' }));
      moneyBoards.push(richCard);
      // one currency each, in the order the plugin sends them (money1 is the balance, money2 the bank…): to put side by side
      curIds.slice(0, 4).forEach((id, n) => {
        const one = moneyed.filter((x) => Number.isFinite(x.money?.[id])).sort((a, b) => b.money[id] - a.money[id] || a.name.localeCompare(b.name)).slice(0, 10);
        const best = Math.max(1, one[0]?.money[id] || 1);
        const boardCash = moneyCol(one.map((x) => x.money[id]), 'boards');
        moneyBoards.push(el('section', { class: 'card', 'data-sec': `money${n + 1}` },
          el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: moneyName(id, d.money[id].name) }),
            el('span', { class: 'card-sub', text: 'the top 10' }))),
          one.length ? el('table', { class: 'rpg-table' }, el('tbody', {}, ...one.map((x, i) => rowLink(el('tr', {},
            el('td', { class: 'rank', text: String(i + 1) }),
            el('td', {}, el('div', { class: 'pname' }, headImg(x.name, 22), teamName(playerLink(el('a', { text: shownName(x.name) }), x.uuid, x.name), x.name)),
              el('div', { class: 'bar rpg-bar', style: `width:${Math.max(1, (x.money[id] / best) * 100)}%;--c:${moneyColor(id)}` })),
            el('td', { class: 'num rpg-cash-td', title: boardCash(x.money[id], { full: true }), text: boardCash(x.money[id]) })), x.uuid))))
            : el('div', { class: 'empty', text: 'Nobody has any yet.' })));
      });
    }

    // a player's best profession (in its color) and their lowest, over every profession the server has (one not
    // started counts as 0); the boards show either, both or neither, as Admin → Layout & UI has it
    const profName = (id) => d.profs[id] || words(id);
    const bestLow = (x) => {
      if (!profIds.length) return [];
      const levels = profIds.map((id) => [id, x.profs?.[id] || 0]);
      const best = levels.reduce((m, l) => (l[1] > m[1] ? l : m));
      const low = levels.reduce((m, l) => (l[1] < m[1] ? l : m));
      return [el('span', { class: 'rpg-best rpg-hi', style: `--c:${colorOf('prof', best[0])}`, title: 'Their highest profession' }, el('i', { class: 'rpg-key' }), `${profName(best[0])} ${num(best[1], 0)}`),
        profIds.length > 1 && best[1] !== low[1] ? el('span', { class: 'rpg-best rpg-low', title: 'Their lowest profession' }, `lowest ${profName(low[0])} ${num(low[1], 0)}`) : null];
    };

    /* everyone's profession levels added up */
    const summed = d.players.filter((x) => Number.isFinite(x.profsum)).sort((a, b) => b.profsum - a.profsum || a.name.localeCompare(b.name)).slice(0, 10);
    const topSum = summed[0]?.profsum || 1;
    const profsumCard = summed.length ? el('section', { class: 'card', 'data-sec': 'profsum' },
      el('div', { class: 'card-head' }, el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Total profession level' }),
        el('span', { class: 'card-sub', text: `every profession’s level added up${profIds.length ? `, across ${profIds.length}` : ''}` }))),
      el('table', { class: 'rpg-table' }, el('tbody', {}, ...summed.map((x, i) => {
        // their best and lowest professions after the name (which show is Admin → Layout & UI's: `toggles` below)
        return rowLink(el('tr', {},
          el('td', { class: 'rank', text: String(i + 1) }),
          el('td', {}, el('div', { class: 'pname' }, headImg(x.name, 22), teamName(playerLink(el('a', { text: shownName(x.name) }), x.uuid, x.name), x.name), ...bestLow(x)),
          el('div', { class: 'bar rpg-bar', style: `width:${Math.max(1, (x.profsum / topSum) * 100)}%;--c:var(--rpg-purple)` })),
          el('td', { class: 'num rpg-lv', text: num(x.profsum, 0) })), x.uuid);
      })))) : null;

    /* everyone's profession levels averaged: the typical level of their professions, over every one the server has
       (one not started counts as nothing), with their best and their lowest so you can see how even they are */
    const profCount = profIds.length;
    const averaged = profCount ? d.players.filter((x) => Number.isFinite(x.profsum)).map((x) => ({ x, avg: x.profsum / profCount }))
      .sort((a, b) => b.avg - a.avg || a.x.name.localeCompare(b.x.name)).slice(0, 10) : [];
    const topAvg = averaged[0]?.avg || 1;
    const profavgCard = averaged.length ? el('section', { class: 'card', 'data-sec': 'profavg' },
      el('div', { class: 'card-head' }, el('div', { class: 'card-title card-title-stacked' }, el('h2', { text: 'Average profession level' }),
        el('span', { class: 'card-sub', text: `the average level of their ${profCount} professions` }))),
      el('table', { class: 'rpg-table' }, el('tbody', {}, ...averaged.map(({ x, avg }, i) => {
        return rowLink(el('tr', { title: `${num(x.profsum, 0)} levels across ${profCount} professions` },
          el('td', { class: 'rank', text: String(i + 1) }),
          el('td', {}, el('div', { class: 'pname' }, headImg(x.name, 22), teamName(playerLink(el('a', { text: shownName(x.name) }), x.uuid, x.name), x.name), ...bestLow(x)),
          el('div', { class: 'bar rpg-bar', style: `width:${Math.max(1, (avg / topAvg) * 100)}%;--c:var(--rpg-teal)` })),
          el('td', { class: 'num rpg-lv', text: avg < 100 ? avg.toFixed(1) : num(avg, 0) })), x.uuid);
      })))) : null;

    /* collections: who has the most of one collection, or the most tiers across all of them */
    let collCard = null;
    if (d.collections?.length) {
      const allColl = d.collections.flatMap((cat) => cat.items.map((it) => ({ ...it, cat: cat.id })));
      if (st.coll !== 'tiers' && !allColl.some((it) => it.id === st.coll)) st.coll = 'tiers';
      const pick = el('select', { class: 'tile-select', 'aria-label': 'Which collection' },
        (() => { const o = el('option', { value: 'tiers', text: 'Most tiers' }); o.selected = st.coll === 'tiers'; return o; })(),
        ...d.collections.map((cat) => el('optgroup', { label: words(cat.id) }, ...cat.items.map((it) => {
          const o = el('option', { value: it.id, text: it.name || words(it.id) });
          o.selected = it.id === st.coll;
          return o;
        }))));
      pick.addEventListener('change', rerender(() => { st.coll = pick.value; remember('rpgColl', st.coll); }));
      const val = (x) => (st.coll === 'tiers' ? x.tiers : x.coll?.[st.coll]);
      const ranked = d.players.filter((x) => Number.isFinite(val(x)) && val(x) > 0).sort((a, b) => val(b) - val(a) || a.name.localeCompare(b.name)).slice(0, 10);
      const color = st.coll === 'tiers' ? 'var(--rpg-amber)' : catColor(allColl.find((it) => it.id === st.coll)?.cat);
      const topC = val(ranked[0] || {}) || 1;
      collCard = el('section', { class: 'card', 'data-sec': 'collections' },
        el('div', { class: 'card-head' }, el('div', { class: 'card-title' }, el('h2', { text: 'Collections' }), pick)),
        ranked.length ? el('table', { class: 'rpg-table' }, el('tbody', {}, ...ranked.map((x, i) => rowLink(el('tr', {},
          el('td', { class: 'rank', text: String(i + 1) }),
          el('td', {}, el('div', { class: 'pname' }, headImg(x.name, 22), teamName(playerLink(el('a', { text: shownName(x.name) }), x.uuid, x.name), x.name)),
            el('div', { class: 'bar rpg-bar', style: `width:${Math.max(1, (val(x) / topC) * 100)}%;--c:${color}` })),
          el('td', { class: 'num rpg-lv', text: num(val(x), 0) })), x.uuid))))
          : el('div', { class: 'empty', text: 'Nobody has collected any yet.' }));
    }

    // every board is a block of Admin → Layout & UI's Profiles page: moved, sized, renamed or hidden there
    const lay = el('div', { class: 'lay rpg-lay', 'data-page': 'rpg' }, ...[levels, classCard, ...moneyBoards, profCard, recent, guilds, profsumCard, profavgCard, collCard].filter(Boolean));
    root.replaceChildren(bar, tiles, lay);
    arrangeLayout(lay);
  }

  async function show(root, { refresh = false } = {}) {
    if (!st.data && !refresh) {
      root.replaceChildren(el('div', { class: 'combat-bar' }, el('div', { class: 'card-title' }, el('h1', { class: 'page-title', text: opts().tab || 'RPG' }))),
        el('div', { class: 'card rpg-loading' }, el('div', { class: 'empty', text: 'Loading…' })));
    }
    const data = await api('/api/rpg/summary');
    const key = JSON.stringify(data);
    if (key === st.key && root.childElementCount && !root.querySelector('.rpg-loading')) return;
    st.key = key;
    st.data = {
      players: Array.isArray(data.players) ? data.players : [],
      classes: data.classes || {}, profs: data.profs || {}, recent: data.recent || [],
      guilds: data.guilds || null, levels_7d: data.levels_7d || 0, money: data.money || null, collections: data.collections || null,
    };
    render(root);
  }

  /* ---------- guild tags after players' names, wherever the dashboard draws them ---------- */

  // { lower-case name: { tag, guild } }, loaded once (and again each 10 minutes); the names are drawn again then.
  // Around the site: a badge in the guild's color after the name (unless the admins turned tags off). In the chat log
  // (where: 'chat'): only what the admins switched on there, the badge and/or the name in the guild's color.
  let tags = null, tagsAt = 0, tagsLoad = null;
  function nameTag(ign, where) {
    const chat = where === 'chat';
    if (opts().noguilds || (chat ? !opts().chatbadge && !opts().chatcolor : opts().notags)) return null;
    if ((!tags || Date.now() - tagsAt > 600_000) && !tagsLoad) {
      tagsLoad = api('/api/rpg/tags').then((d) => {
        const had = JSON.stringify(tags);
        tags = Object.fromEntries(Object.entries(d?.tags || {}).map(([n, t]) => [n.toLowerCase(), t]));
        tagsAt = Date.now();
        if (JSON.stringify(tags) !== had && Object.keys(tags).length) rerenderNames();
      }).catch(() => { tagsAt = Date.now(); tags ??= {}; }).finally(() => { tagsLoad = null; });
    }
    const t = tags?.[String(ign).toLowerCase()];
    if (!t) return null;
    const color = colorOf('guild', t.guild);
    return chat ? { text: opts().chatbadge ? t.tag : null, title: t.guild, color, tint: !!opts().chatcolor } : { text: t.tag, title: t.guild, color };
  }

  /* ---------- which weapon the 3D model holds ---------- */

  // An MMOItems weapon (the mod sends its type) comes before any of the game's own, whatever item it's made from
  // (sticks, hoes, paper): on an RPG server it's what they fight with. Lower is better; null leaves it to the page.
  const MMO_NOT_WEAPONS = new Set(['ARMOR', 'CONSUMABLE', 'MATERIAL', 'MISCELLANEOUS', 'GEM_STONE', 'SKIN', 'BLOCK', 'ACCESSORY']);
  const weaponRank = (it) => (it?.mmo && !MMO_NOT_WEAPONS.has(it.mmo.type) ? -1000 + (it.glint ? 0 : 1) : null);

  (window.MCS_EXTENSIONS ||= []).push({
    id: 'mmocore',
    setup(h) {
      ({ el, icon, recall, remember, ago, BASE, api, fmt, headImg, shownName, teamName, playerLink, showTip, hideTip,
        setItemIcon, itemGlint, gearItemLook, itemTip, mcRuns, sv, nowSec, arrangeLayout, rerenderNames } = h);
      st.cls = recall('rpgClass') || 'all';
      st.prof = recall('rpgProf') || null;
      st.sort = recall('rpgMoneySort') || null;
      st.coll = recall('rpgColl') || 'tiers';
      collCat = recall('rpgCollCat') || null;
      moneySeries = recall('rpgMoneySeries') || 'total';
      chartSeries = recall('rpgSeries') || 'level';
      // a visitor's own pick, else how the admins set it to open
      const mine = recall('rpgMore');
      expanded = mine ? mine === '1' : opts().profile === 'full';
    },
    playerBadges: (name) => playerBadges(name),
    playerCard: (name, gear) => characterCard(name, gear),
    playerDetails: (name) => detailsSection(name),
    // what those two are called in Admin → Layout & UI: [name, what it shows]
    layoutNames: {
      extension: ['Character', 'Their level and how far to the next, class, health and mana, unspent points, guild, party, quest and equipment slots. From the MMOCore RPG extension.'],
      extensionwide: ['RPG profile', 'Their professions, attributes, stats by kind and bound skills, and their level (or any profession’s) over time. From the MMOCore RPG extension.'],
    },
    playerSection: (id, name) => (id === 'money' ? moneySection(name) : id === 'collections' ? collectionsSection(name) : null),
    // its places in Admin → Layout & UI (src/pages/extensions.js has the same for the Worker): [id, name, glyph, renamable, note,
    // width, hidden at first]; tiles [id, name, hidden at first]
    layout: {
      player: { after: 'extension', sections: [['money', 'Money', 'tiles', false, 'Their balance, bank and other money, where they rank, and their money over time. Shows once the plugin sends money (mod 2.9.0).', 'wide']] },
      player2: { page: 'player', after: 'extensionwide', sections: [['collections', 'Collections', 'grid', false, 'Their collections by category: each one’s level, how far to the next, and what they’ve collected. Shows once the plugin sends collections (mod 2.9.0).', 'full']] },
      rpg: {
        own: true, href: '#/rpg', name: () => opts().tab || 'RPG',
        sections: [
          ['levels', 'Top levels', 'rows', true, null, 'wide'],
          ['classes', 'Classes', 'bars', true, null, 'narrow'],
          ['richest', 'Richest', 'rows', true, 'Everyone’s money, a column per currency and the total; click a column to sort by it.', 'wide'],
          ['recent', 'Recent', 'rows', true, null, 'narrow'],
          ['profs', 'Best at', 'rows', true, null, 'half'],
          ['guilds', 'Guilds', 'rows', true, null, 'half'],
          ['profsum', 'Total profession level', 'rows', true, 'Everyone’s profession levels added up, with their highest and (if you like) lowest profession.', 'half'],
          ['profavg', 'Average profession level', 'rows', true, 'The typical level of everyone’s professions: all of them added up and divided by how many the server has, with their highest and lowest, so you can see who’s good at everything.', 'half'],
          ['collections', 'Collections', 'rows', true, 'The top 10 for any one collection, or the most tiers across them all (mod 2.9.0, with a collections plugin).', 'half'],
          ['money1', `${moneyName('balance')} board`, 'rows', true, 'The top 10 by the first currency the plugin sends (the balance, or the bank on a server without Vault’s placeholders). Show two at half width to put them side by side.', 'half', true],
          ['money2', `${moneyName('bank')} board`, 'rows', true, 'The top 10 by the second currency (the bank, with Sky Banker).', 'half', true],
          ['money3', 'Third currency board', 'rows', true, 'The top 10 by the third currency, one of the server’s own (money_1 in the plugin’s mcstats-rpg.properties).', 'half', true],
          ['money4', 'Fourth currency board', 'rows', true, 'The top 10 by the fourth currency, if there is one.', 'half', true],
        ],
        // the boards whose bars can be given a color of their own in Admin → Layout & UI, each with what its bars are
        // on Auto (a background: a board colored by class, profession or currency shows stripes of a few)
        // what each board can show or leave out, there: [key, name, shown at first]
        toggles: {
          profsum: [['best', 'Highest profession', true], ['low', 'Lowest profession', false]],
          profavg: [['best', 'Highest profession', true], ['low', 'Lowest profession', true]],
        },
        accents: {
          levels: STRIPES, classes: STRIPES, richest: 'linear-gradient(90deg, var(--rpg-amber) 0 33%, var(--rpg-teal) 0 66%, var(--rpg-green) 0)',
          profs: STRIPES, profsum: 'var(--rpg-purple)', profavg: 'var(--rpg-teal)', collections: 'var(--rpg-amber)',
          money1: 'var(--rpg-amber)', money2: 'var(--rpg-teal)', money3: STRIPES, money4: STRIPES,
        },
        tiles: [['chars', 'Characters'], ['avg', 'Average level'], ['top', 'Highest level'], ['gained', 'Levels gained'], ['wealth', 'Money in total', true], ['richestp', 'Richest player', true]],
      },
    },
    weaponRank,
    nameTag,
    page: () => (opts().notab ? null : { id: 'rpg', title: opts().tab || 'RPG', show, names: render }),
  });
})();
