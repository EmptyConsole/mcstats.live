// What the bot's messages look like (src/discord/render.js), without a server or Discord.
import { expect, it } from 'vitest';
import { helpEmbed } from '../../src/discord/render.js';

it('heads its messages with a plain mcstats.live: Discord shows an emoji’s code there, not the emoji', () => {
  const srv = { name: 'Test SMP', page: 'https://mcstats.test/test', season: 1, settings: {}, config: { share: {}, bridge: { say: 'off' } } };
  const e = helpEmbed(srv, new Proxy({}, { get: () => '<:mcstats:123456789012345678>' }));
  expect(e.author.name).toBe('mcstats.live');
  expect(e.author.icon_url).toContain('/sprite/mcstats.png');
});
