// Admin → Discord (GET/POST /<server>/api/admin/discord). Answered by the Worker (src/index.js) rather than the
// server's own object, because it talks to Discord and to the directory.
//
//   GET                                   everything the section shows (below)
//   POST { action: 'code' }               owners and admins: a link code for /mcstats setup (15 minutes, used once)
//   POST { action: 'unlink' }             owners and admins: unlink the Discord server
//   POST { action: 'share', share }       owners and admins: what may go to Discord at all
//   POST { action: 'bridge', bridge }     owners and admins: who may /say ({ say: 'off' | 'linked' | 'anyone' })
//   POST { action: 'commands', commands } admins: commands on or off, answers seen by everyone or only the asker
//   POST { action: 'channel', channel_id, setting }   admins: gives a channel one of the four settings (store.js PRESETS);
//                                         make: true instead of channel_id has the bot make the channel
//   POST { action: 'channel.options', channel_id, feed, options }   admins: which events, or the daily summary's hour
//   POST { action: 'channel.remove', channel_id }   admins: the bot stops posting there
//   POST { action: 'resume' }             admins: starts posting again after Discord refused the bot
//   POST { action: 'test' }               admins: a test post in each channel
//   POST { action: 'player.unlink', discord_id }   admins: a Discord user no longer counts as their player
import { json } from '../core/util.js';
import { canManage, loadPerms } from '../accounts/roles.js';
import { linkStatus } from '../live/link.js';
import { discordReady, isSnowflake } from './api.js';
import { openServer } from './server.js';
import { FEEDS, getChannels, MAX_CHANNELS, newCode, playersLinked, PRESETS, setConfig, setFeedOptions, unlinkPlayer, CODE_MINUTES } from './store.js';
import { guildInfo, makeChannel, removeChannel, setChannel, unlink } from './setup.js';
import { relayOf } from './relay.js';
import { setBroken } from './store.js';

const MAX_BODY = 16 * 1024;

export async function discordAdmin(request, env, url, row, stub, who, origin) {
  const g = await stub.gate(who);
  if (!g.who?.email) return json({ error: 'unauthorized' }, 401);
  const srv = await openServer(env, row, origin);
  const perms = await loadPerms(srv.env, { email: g.who.email });
  if (!perms.admin && !perms.super) return json({ error: 'forbidden' }, 403);
  const owner = canManage(perms); // owners and admins (src/accounts/roles.js)

  if (request.method === 'GET') return json(await state(env, srv, owner));
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const o = request.headers.get('Origin');
  if (o && o !== url.origin) return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'too large' }, 413);
  let b;
  try { b = JSON.parse(raw); } catch { return json({ error: 'bad json' }, 400); }
  const ownersOnly = () => json({ error: 'Only the server’s owners and admins can change that.' }, 403);
  const needLink = () => json({ error: 'Link a Discord server first.' }, 409);

  switch (b?.action) {
    case 'code': {
      if (!owner) return ownersOnly();
      const code = await newCode(srv.db, g.who.email);
      return json({ ok: true, code, minutes: CODE_MINUTES, command: `/mcstats setup server:${row.slug} code:${code}` });
    }
    case 'unlink': {
      if (!owner) return ownersOnly();
      if (!srv.link) return needLink();
      await unlink(env, srv);
      console.log(`discord: ${g.who.email} unlinked ${row.slug}`);
      break;
    }
    case 'share':
    case 'bridge': {
      if (!owner) return ownersOnly();
      await setConfig(srv.db, { [b.action]: b[b.action] || {} });
      await relayOf(env, row.id).changed();
      break;
    }
    case 'commands':
      await setConfig(srv.db, { commands: b.commands || {} });
      break;
    case 'channel': {
      if (!srv.link) return needLink();
      let id = b.channel_id;
      if (b.make === true) {
        const have = await getChannels(srv.db);
        if (have.length >= MAX_CHANNELS) return json({ error: `The bot can be set up in ${MAX_CHANNELS} channels at most. Remove one first.` }, 400);
        // checked before the channel is made, so a setting that can't be used doesn't leave an empty one behind
        if (b.setting === 'bridge' && !srv.config.share.chat) return json({ error: 'Chat isn’t shared with Discord.' }, 400);
        const made = await makeChannel(env, srv.link.guild_id, b.setting);
        if (made.error) return json({ error: made.error }, 409);
        id = made.channel_id;
      }
      const out = await setChannel(env, srv, id, b.setting);
      if (out.error) return json({ error: out.error }, 400);
      return json({ ...(await state(env, await openServer(env, row, origin), owner)), notes: out.notes });
    }
    case 'channel.options': {
      if (!isSnowflake(b.channel_id) || !FEEDS.includes(b.feed)) return json({ error: 'bad channel' }, 400);
      await setFeedOptions(srv.db, b.feed, b.channel_id, b.options);
      await relayOf(env, row.id).changed();
      break;
    }
    case 'channel.remove': {
      if (!isSnowflake(b.channel_id)) return json({ error: 'bad channel' }, 400);
      await removeChannel(env, srv, b.channel_id);
      break;
    }
    case 'resume': {
      if (!srv.link) return needLink();
      await setBroken(srv.db, null);
      await relayOf(env, row.id).changed();
      break;
    }
    case 'test': {
      if (!srv.link) return needLink();
      return json({ ok: true, ...(await relayOf(env, row.id).sendTest()) });
    }
    case 'player.unlink': {
      if (!isSnowflake(b.discord_id)) return json({ error: 'bad id' }, 400);
      await unlinkPlayer(srv.db, b.discord_id);
      break;
    }
    default:
      return json({ error: 'unknown action' }, 400);
  }
  return json(await state(env, await openServer(env, row, origin), owner));
}

async function state(env, srv, owner) {
  const ready = discordReady(env);
  const base = {
    ready, can_install: ready && !!env.DISCORD_CLIENT_SECRET, owner,
    install_url: `/api/discord/install?server=${encodeURIComponent(srv.row.slug)}`,
    public: srv.isPublic, has_mod: srv.hasMod, has_join_link: !!srv.settings.JOIN_LINK,
    config: srv.config,
    presets: Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, { label: p.label, feeds: p.feeds, needs: p.needs }])),
    max_channels: MAX_CHANNELS,
    link: null,
  };
  if (!srv.link) return base;
  const [channels, info, relay, mod, players] = await Promise.all([
    getChannels(srv.db),
    ready ? guildInfo(env, srv.link.guild_id) : { error: 'not set up' },
    relayOf(env, srv.row.id).state().catch(() => null),
    linkStatus(srv.env),
    playersLinked(srv.db),
  ]);
  return {
    ...base,
    link: { ...srv.link, linked_by: owner ? srv.link.linked_by : null, guild_name: info.guild?.name ?? srv.link.guild_name },
    guild: info.error ? { error: info.error } : { channels: info.channels, can_make_channels: info.can_make_channels },
    channels, relay, mod: { linked: !!mod?.linked, off: !!mod?.off, version: mod?.version ?? mod?.last_version ?? null },
    players,
  };
}
