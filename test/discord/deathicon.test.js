// The icon beside a death in the Discord posts (src/discord/render.js, deathIcon).
import { expect, it } from 'vitest';
import { deathIcon } from '../../src/discord/render.js';

const em = new Proxy({}, { get: (_, name) => name });

it('a creeper’s kill has the creeper icon, and a player with the word in their name doesn’t', () => {
  expect(deathIcon(em, { mob: 'minecraft:creeper', text: 'Ann was blown up by Creeper' })).toBe('creeper');
  expect(deathIcon(em, { text: 'Ann was blown up by Creeper' })).toBe('creeper');
  expect(deathIcon(em, { cause: 'fall', text: 'xX_Creeper_Xx fell from a high place' })).toBe('feather');
  expect(deathIcon(em, { cause: 'lava', text: 'Creeper tried to swim in lava' })).toBe('lava');
  expect(deathIcon(em, { cause: 'player', killer: 'Creeper', text: 'Ann was slain by Creeper' })).toBe('sword');
});
