// Puts the mod's jars where the site serves them: every mod/versions/<mc>/build/libs/mcstats-fabric-<version>+mc<mc>.jar
// (Fabric), mod/paper/<mc>/build/libs/mcstats-paper-<version>+mc<mc>.jar (Paper) and
// mod/forge/<mc>/build/libs/mcstats-forge-<version>+mc<mc>.jar (Forge) that `./gradlew build` made goes
// to public/downloads/ (served at /downloads/), they're signed with the release key (scripts/sign-release.mjs), then src/mod/modinfo.gen.js is
// written again so the dashboard lists them (scripts/mod-info.mjs). Older versions' jars already there stay, so
// admins can still pick them.
//   npm run build:mod     build every Minecraft version, then this
//   node scripts/mod-release.mjs     only this (after a build)
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = /^version=(.+)$/m.exec(readFileSync(join(root, 'mod/gradle.properties'), 'utf8'))[1].trim();
const out = join(root, 'public/downloads');
mkdirSync(out, { recursive: true });

const copied = [], missing = [];
for (const mc of readdirSync(join(root, 'mod/versions')).sort()) {
  if (!existsSync(join(root, 'mod/versions', mc, 'gradle.properties'))) continue;
  const file = `mcstats-fabric-${version}+mc${mc}.jar`;
  const from = join(root, 'mod/versions', mc, 'build/libs', file);
  if (existsSync(from)) { copyFileSync(from, join(out, file)); copied.push(file); } else missing.push(`${mc} (Fabric)`);
}
// the Paper plugin and the Forge mod: mod/<folder>/<mc>/build/libs/<prefix>-<version>+mc<mc>.jar
for (const [folder, prefix, name] of [['paper', 'mcstats-paper', 'Paper'], ['forge', 'mcstats-forge', 'Forge']]) {
  if (!existsSync(join(root, 'mod', folder))) continue;
  for (const mc of readdirSync(join(root, 'mod', folder)).sort()) {
    if (!existsSync(join(root, 'mod', folder, mc, 'gradle.properties'))) continue;
    const file = `${prefix}-${version}+mc${mc}.jar`;
    const from = join(root, 'mod', folder, mc, 'build/libs', file);
    if (existsSync(from)) { copyFileSync(from, join(out, file)); copied.push(file); } else missing.push(`${mc} (${name})`);
  }
}
console.log(`Copied ${copied.length} jar(s) to public/downloads:\n  ${copied.join('\n  ')}`);
if (missing.length) console.warn(`Not built (so not offered) for Minecraft ${missing.join(', ')}.`);
let signed = true;
try { execFileSync(process.execPath, [join(root, 'scripts/sign-release.mjs')], { stdio: 'inherit' }); } catch { signed = false; }
execFileSync(process.execPath, [join(root, 'scripts/mod-info.mjs')], { stdio: 'inherit' });
if (!signed) process.exit(1); // it said why
