// The mod's /mcstats commands, and which of them a server's admins have switched off (Admin → Mod and commands).
//
// Two settings, kept in the server's Tenant object:
//   COMMANDS_OFF   the ids switched off, separated by commas ('' when every command is on)
//   COMMANDS_FOLD  '0' when the In-game commands box on the Activity page starts open; anything else, closed
//
// The mod is told which are off when its web chat connection opens (the hello's commands_off) and again
// whenever the list changes ({ type: 'commands', off }): src/live/link.js. It takes those commands away in game
// (they stop working, and leave tab completion, /mcstats help and the menus). That needs mod 2.4.0; an older
// mod ignores the list and keeps every command.
//
// The ids are the mod's (McstatsCommands.java) and the page's (public/js/dashboard/app.js MC_COMMANDS); keep the three in step.
// /mcstats help isn't here: it can't be switched off.
import { compareVersions } from './modupdate.js';

export const COMMAND_IDS = ['view', 'profile', 'stats', 'top', 'link', 'connect', 'disconnect', 'particle', 'reset', 'flag', 'record'];
export const COMMANDS_MOD = '2.4.0'; // the first mod that takes switched-off commands away
// The first mod with each of the later commands: the pages leave out the ones a server's mod is too old for.
const SINCE = { connect: '2.3.0', disconnect: '2.3.0', flag: '2.26.0', record: '2.26.0' };
// The first where 'link' is typed /mcstats page. It was /mcstats link, which now asks whether you meant page or connect.
const PAGE_MOD = '2.32.0';

// A list of ids (an array, or the setting's comma-separated text) as the setting keeps it; null if it isn't one.
export function cleanCommandsOff(v) {
  const list = Array.isArray(v) ? v : String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (list.some((id) => typeof id !== 'string' || !COMMAND_IDS.includes(id))) return null;
  return COMMAND_IDS.filter((id) => list.includes(id)).join(',');
}

export const commandsOff = (settings) => (cleanCommandsOff(settings?.COMMANDS_OFF) || '').split(',').filter(Boolean);

// The oldest mod the server runs now, by what its uploads said (MOD_VERSIONS, src/core/tenant.js noteAgent), or null when
// none has said. On a network that's across its backends, but for ones that stopped uploading long before the others.
const STALE = 7; // days
export function modVersionOf(settings) {
  let seen;
  try { seen = Object.values(JSON.parse(settings?.MOD_VERSIONS || '{}')); } catch { return null; }
  const last = Math.max(0, ...seen.map(([, day]) => day));
  return seen.filter(([v, day]) => day >= last - STALE && compareVersions(v, v) === 0).map(([v]) => v).sort(compareVersions)[0] ?? null;
}

// What the pages are told: { off: [ids], fold }, and once the mod's version is known, gone: the ids it's too old for, and
// page: whether it has /mcstats page (else it's /mcstats link).
export function commandsOf(settings) {
  const mod = modVersionOf(settings);
  return {
    off: commandsOff(settings), fold: settings?.COMMANDS_FOLD !== '0',
    ...(mod && { gone: COMMAND_IDS.filter((id) => SINCE[id] && compareVersions(mod, SINCE[id]) < 0), page: compareVersions(mod, PAGE_MOD) >= 0 }),
  };
}

// Whether the server's mod is new enough to take commands away: null when its version isn't known yet.
export const commandsSupported = (version) => (version ? compareVersions(version, COMMANDS_MOD) >= 0 : null);
