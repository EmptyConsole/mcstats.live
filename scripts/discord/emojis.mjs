// Writes brand/discord/emojis/<name>.png from Minecraft's own textures (src/discord/icons.js).
// Upload each file in the Discord Developer Portal → your application → Emoji, named exactly the
// file name without .png.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { iconNames, renderIcon } from '../../src/discord/icons.js';

const store = new Map();
globalThis.caches = {
  default: {
    async match(req) { return store.get(typeof req === 'string' ? req : req.url); },
    async put(req, res) { store.set(typeof req === 'string' ? req : req.url, res); },
  },
};

const dir = new URL('../../brand/discord/emojis/', import.meta.url);
await mkdir(dir, { recursive: true });
const names = iconNames();
const keep = new Set([...names.map((n) => `${n}.png`), 'UPLOAD.txt']);
for (const file of await readdir(dir)) {
  if (!keep.has(file)) await rm(new URL(file, dir));
}
for (const name of names) {
  const png = await renderIcon(name);
  if (!png) throw new Error(`no Minecraft texture for ${name}`);
  await writeFile(new URL(`${name}.png`, dir), png);
}
const list = [
  'These are Minecraft\'s own item textures, scaled up. Upload each PNG to',
  'Discord Developer Portal → your app → Emoji, named exactly as the file without .png.',
  '',
  ...names.map((n) => `${n}.png  →  :${n}:`),
  '',
].join('\n');
await writeFile(new URL('UPLOAD.txt', dir), list);
console.log(`Wrote ${names.length} Minecraft icons to brand/discord/emojis/.`);
