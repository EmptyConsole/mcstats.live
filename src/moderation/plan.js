// What a server gets of Moderation, by its plan: how long a rewind may be, how long rewinds are kept, and whether
// its staff can record a player for minutes. A server is on the free plan unless it's one of our partners (partners.js, the
// ones on the landing page) or the site's operators gave it the same (Admin → Server, PARTNER in its settings;
// src/core/tenant.js setPartner).
//
// Its own choices within that are the MODERATION setting (JSON, cleanSettings below), changed on Admin → Moderation.
// Both are pushed to the mod over its web chat connection (src/live/link.js), which does the recording, and checked
// again here when a recording comes in.

import { isPartner } from './partners.js';

const MB = 1024 * 1024;

export const FREE = {
  partner: false,
  max: 10, // seconds a rewind may be
  split: false, // whether the time before and after the flag can be changed
  record_max: 0, // minutes staff may record a player for; 0: they can't
  keep_days: 7,
  cap: 50, // rewinds kept at once; past it the oldest unsaved go first
  saved_cap: 40,
  bytes: 12 * MB, // the most one may take up
  at_once: 2, // recordings the mod makes at a time
};
export const PARTNER = {
  partner: true, max: 120, split: true, record_max: 15, keep_days: 30, cap: 500, saved_cap: 450, bytes: 64 * MB, at_once: 6,
};
// env: the server's (src/core/tenantenv.js), which says which server it is
export const planOf = (env) => (env?.PARTNER === '1' || isPartner(env?.TENANT?.id) ? PARTNER : FREE);

export const FLAG_WHO = ['all', 'staff', 'off'];
export const FLAG_COOLDOWN = 3600; // seconds between one player's /mcstats flags; mods and admins have none
const MAX_PATTERNS = 5;
export const SOURCE_RE = /^[a-z0-9_-]{1,32}$/;

// A line the server's console prints when its anticheat flags someone, for one mcstats doesn't know:
// "{player} failed {check}". It has to say who, and enough else that it can't match every line.
export function cleanPattern(v) {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!s) return '';
  if (s.length > 160 || (s.match(/\{player\}/g) || []).length !== 1 || (s.match(/\{check\}/g) || []).length > 1 || (s.match(/\{vl\}/g) || []).length > 1) return null;
  return s.replace(/\{(?:player|check|vl)\}/g, '').replace(/[^\p{L}\p{N}]/gu, '').length >= 4 ? s : null;
}

// The server's choices, made whole: whatever's missing or out of its plan's range is as it comes.
export function settingsOf(env) {
  const plan = planOf(env);
  let s = {};
  try { s = JSON.parse(env.MODERATION || '{}') || {}; } catch { /* as it comes */ }
  const int = (v, d, lo, hi) => (Number.isInteger(v) ? Math.max(lo, Math.min(hi, v)) : d);
  let before = 5, after = 5;
  if (plan.split) {
    before = int(s.before, 5, 0, plan.max);
    after = int(s.after, 5, 0, plan.max);
    if (before + after > plan.max) after = plan.max - before;
    if (before + after < 1) after = 1;
  }
  return {
    on: s.on !== false,
    before, after,
    coords_hidden: s.coords_hidden !== false,
    flag_who: FLAG_WHO.includes(s.flag_who) ? s.flag_who : 'all',
    tell: s.tell !== false, // mods and admins on the server hear when someone is flagged
    off: Array.isArray(s.off) ? s.off.filter((x) => SOURCE_RE.test(x)).slice(0, 40) : [], // sources that don't record
    patterns: Array.isArray(s.patterns) ? s.patterns.map(cleanPattern).filter(Boolean).slice(0, MAX_PATTERNS) : [],
  };
}

// A change to them: { settings } to keep, or { error }.
export function changeSettings(env, patch) {
  const plan = planOf(env), now = settingsOf(env);
  const next = { ...now };
  const seconds = (v) => Number.isInteger(v) && v >= 0 && v <= plan.max;
  for (const k of ['on', 'coords_hidden', 'tell']) {
    if (patch[k] === undefined) continue;
    if (typeof patch[k] !== 'boolean') return { error: `expected ${k}: true or false` };
    next[k] = patch[k];
  }
  if (patch.before !== undefined || patch.after !== undefined) {
    const before = patch.before ?? now.before, after = patch.after ?? now.after;
    if (!plan.split) return { error: 'A free server’s rewinds are 5 seconds before the flag and 5 after. Partner servers can change that.' };
    if (!seconds(before) || !seconds(after) || before + after < 1 || before + after > plan.max) return { error: `A rewind is 1 to ${plan.max} seconds in all.` };
    Object.assign(next, { before, after });
  }
  if (patch.flag_who !== undefined) {
    if (!FLAG_WHO.includes(patch.flag_who)) return { error: 'Everyone, only mods and admins, or nobody can use /mcstats flag.' };
    next.flag_who = patch.flag_who;
  }
  if (patch.off !== undefined) {
    if (!Array.isArray(patch.off) || patch.off.length > 40 || !patch.off.every((x) => typeof x === 'string' && SOURCE_RE.test(x))) return { error: 'That isn’t a list of anticheats.' };
    next.off = [...new Set(patch.off)];
  }
  if (patch.patterns !== undefined) {
    const list = Array.isArray(patch.patterns) ? patch.patterns.map(cleanPattern) : null;
    if (!list || list.length > MAX_PATTERNS || list.includes(null)) return { error: 'Each line needs {player} where the name goes and a few words around it, like “{player} failed {check}”.' };
    next.patterns = list.filter(Boolean);
  }
  return { settings: next };
}

// What the mod is told (src/live/link.js): the settings above, its limits, and who the staff are.
export function forMod(env, staff) {
  const plan = planOf(env), s = settingsOf(env);
  return {
    type: 'moderation', v: 1, on: s.on, before: s.before, after: s.after, max: plan.max, record_max: plan.record_max,
    bytes: plan.bytes, at_once: plan.at_once, flag: { who: s.flag_who, cooldown: FLAG_COOLDOWN }, tell: s.tell, off: s.off, patterns: s.patterns,
    staff: staff.map((x) => ({ n: x.name, u: x.uuid ?? null, l: x.level })),
  };
}
