// What a server's Tenant tells its other objects as the mod's uploads come in (src/core/tenant.js, t.live), and when it needn't.
// Every call from one Durable Object to another is a billed request, and a busy network uploads several times a second, so
// only what someone would notice goes out:
//
//   list()    who's online, to Presence (src/live/presence.js): at once when it changed, and otherwise every other list, which is
//             often enough for pages to know it's current (they stop trusting one after ONLINE_FRESH_SECONDS). Not at all while no
//             page is open: Presence reads the lists that were stored when one opens (its catchUp).
//   chat()    newly logged chat, to Presence, with the lines themselves, so no page has to ask for them. Joins, leaves and server
//             lines go at once. The rest goes at most every CHAT_EVERY_MS, and not at all while no page is open.
//   linked()  whether the mod's web chat connection is up, asked of its ServerLink (src/live/link.js) at most once a minute
//             while it is, and with every list while it isn't, so the mod soon hears that it's back.
//
// All of it is kept in memory only. What's forgotten when the object starts again costs a request, or a page the few seconds until it asks.
import { linkStatus, webChatOff } from './link.js';
import { tellPresence } from './presence.js';
import { readChat } from '../stats/chat.js';
import { chatSeason, currentSeason, seasonFor } from '../stats/seasons.js';
import { sha256Hex } from '../accounts/session.js';

const LIST_EVERY_MS = 35_000; // (the mod sends its list every 20 seconds: every other one)
const CHAT_EVERY_MS = 3_000;
const LINK_EVERY_MS = 55_000;
const OPENING_MS = 15_000; // a page that's connecting may not be among those Presence counts yet
const MAX_LINES = 200; // a page asks for more than this itself
const MAX_CHARS = 200_000;

export class LiveTeller {
  constructor(tenant) {
    this.t = tenant;
    this.pages = null; // how many pages are open, as Presence last said; null: not known
    this.openedAt = 0;
    this.lists = new Map(); // backend -> { key, at } of the last list passed on
    this.links = new Map(); // backend -> { linked, at }
    this.from = null; // the newest chat line before those that haven't been passed on; null: there are none
    this.sentAt = 0;
    this.timer = 0;
  }

  // A page is about to connect to Presence (src/core/tenant.js gate).
  opening() {
    this.pages = null;
    this.openedAt = Date.now();
  }

  async tell(env, path, body) {
    const reply = await tellPresence(env, path, body);
    this.pages = !reply || !Number.isInteger(reply.pages) || (reply.pages === 0 && Date.now() - this.openedAt < OPENING_MS) ? null : reply.pages;
    return !!reply;
  }

  // body: { backend, players, stopping }, as Presence takes it.
  async list(env, body) {
    if (this.pages === 0) return;
    const key = JSON.stringify([body.players, body.stopping]), now = Date.now(), was = this.lists.get(body.backend);
    if (was?.key === key && now - was.at < LIST_EVERY_MS) return;
    this.lists.set(body.backend, { key, at: now });
    if (!(await this.tell(env, '/report', body))) this.lists.delete(body.backend);
  }

  newest() {
    return this.t.ctx.storage.sql.exec('SELECT MAX(id) AS id FROM chat').one().id ?? 0;
  }

  // Lines were stored after `from` (newest() before them). moves: the joins, leaves and server lines among them.
  async chat(env, from, moves) {
    if (!moves.length && (this.pages === 0 || (this.from == null && this.newest() === from))) return;
    this.from ??= from;
    const wait = this.sentAt + CHAT_EVERY_MS - Date.now();
    if (moves.length || wait <= 0) await this.send(env, moves);
    else this.timer ||= setTimeout(() => this.t.ctx.waitUntil(this.send(this.t.serverEnv()).catch((err) => console.error('live chat:', err.message))), wait);
  }

  async send(env, moves = []) {
    clearTimeout(this.timer);
    this.timer = 0;
    const from = this.from;
    this.from = null;
    this.sentAt = Date.now();
    if (from == null) return;
    // a line can move the live list wrongly (one sent late): the mod's next list goes out whatever it says, and puts it right
    if (moves.length) this.lists.clear();
    const chat = this.pages === 0 ? null : await this.lines(env, from);
    await this.tell(env, '/events', { events: moves, chat, access: chat && await this.access() });
  }

  // The lines after `from`, just as GET /api/chat?since_id= gives them to a page (so without those the rules hide), with the
  // season they're in and where they start. Null when there's too much to push: pages ask for it.
  async lines(env, from) {
    const n = currentSeason(env), url = new URL(`https://tenant/api/chat?season=${n}&since_id=${from}&limit=${MAX_LINES}`);
    const season = seasonFor(env, url);
    if (!season) return null;
    const body = await (await readChat(env, url, chatSeason(env, season))).json();
    const chat = { season: n, from, ...body };
    return body.more_after || JSON.stringify(chat).length > MAX_CHARS ? null : chat;
  }

  // Changes whenever who may look at this server might have: its visibility, its password (ACCESS_AT, src/core/tenant.js
  // accessChanged) or anyone's role. Chat is only pushed to pages that connected under the one there is now; the others
  // ask for it, which checks who they are again.
  async access() {
    const { PUBLIC, CLOSED_AT, ACCESS_AT } = this.t.settings;
    const people = this.t.ctx.storage.sql.exec('SELECT email, role, view FROM user_perms ORDER BY email').toArray();
    return (await sha256Hex(JSON.stringify([PUBLIC, CLOSED_AT, ACCESS_AT, people]))).slice(0, 16);
  }

  // Whether this upload's backend has its web chat connection: true, false, or null when it couldn't be asked.
  async linked(env) {
    const backend = env.BACKEND || '', was = this.links.get(backend), now = Date.now();
    // (a mod with web chat off may never open one, so there's nothing to hurry for)
    if (was && now - was.at < LINK_EVERY_MS && (was.linked || webChatOff(env))) return was.linked;
    const status = await linkStatus(env, backend);
    if (!status) return null;
    // what the connection has been through lately, where the logs show it (this object's own don't always)
    if (!status.linked || status.log?.some((e) => e.ago <= 60)) console.log('web chat link:', JSON.stringify(status));
    this.links.set(backend, { linked: !!status.linked, at: now });
    return !!status.linked;
  }
}
