// "Your servers" (public/js/site/site.js) names every role a server can give (src/accounts/roles.js): one it has no words for
// would show as "No access".
import { expect, it } from 'vitest';
import source from '../../public/js/site/site.js?raw';
import { ROLES } from '../../src/accounts/roles.js';

it('/servers has words for every role', () => {
  const list = source.match(/const ROLE = \{([\s\S]*?)\n  \};/)[1];
  const named = [...list.matchAll(/^\s+(\w+): \[/gm)].map((m) => m[1]);
  expect(named).toEqual(expect.arrayContaining(ROLES));
});
