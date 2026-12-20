// Reads the mod's versions and dependencies from mod/gradle.properties, mod/build.gradle and
// mod/src/fabric/resources/fabric.mod.json, and writes src/mod/modinfo.gen.js, which /new's "Install the mods"
// step shows. Run by wrangler before every build (wrangler.jsonc "build"); test/mod/modinfo.test.js checks the
// file is up to date.
//   node scripts/mod-info.mjs           write it
//   node scripts/mod-info.mjs --print   print what it would write
//   node scripts/mod-info.mjs --check   fail if src/mod/modinfo.gen.js isn't what it would write (npm test runs this)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseChangelog } from '../src/mod/changelog.js';
import { compareGame, gameLabel, rangeLow } from '../src/mod/modupdate.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const properties = (text) => Object.fromEntries(text.split('\n')
  .map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('='))
  .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));

// One file out of a zip (a jar): found through the central directory, stored or deflated.
export function zipEntry(buf, wanted) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) return null;
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(at) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    if (buf.toString('utf8', at + 46, at + 46 + nameLen) === wanted) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return method === 8 ? inflateRawSync(data) : method === 0 ? data : null;
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

// Every jar in public/downloads (what the site serves at /downloads/), with its edition ('fabric', the mod;
// 'paper', the plugin; or 'forge', the Forge mod), the mod version and the Minecraft versions it says it runs on
// (a Fabric jar's own fabric.mod.json, a Paper or Forge jar's mcstats.json), newest mod first, then newest
// Minecraft first. built: the Minecraft version it was compiled against, which its file name ends in.
export function downloads(dir = join(root, 'public/downloads')) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.jar') && !f.endsWith('-sources.jar')).sort()) {
    const buf = readFileSync(join(dir, file));
    const fabric = zipEntry(buf, 'fabric.mod.json');
    if (fabric) {
      const meta = JSON.parse(fabric.toString('utf8'));
      const minecraft = String(meta.depends?.minecraft ?? '');
      out.push({ file, edition: 'fabric', version: meta.version, minecraft, label: gameLabel(minecraft), java: meta.depends?.java ?? null, loader: meta.depends?.fabricloader ?? null });
      continue;
    }
    const info = zipEntry(buf, 'mcstats.json');
    if (!info) continue;
    const meta = JSON.parse(info.toString('utf8'));
    const minecraft = String(meta.minecraft ?? '');
    const edition = meta.edition === 'forge' ? 'forge' : 'paper';
    out.push({ file, edition, version: meta.version, minecraft, label: gameLabel(minecraft), java: meta.java ?? null, loader: null,
      built: meta.built ?? (/\+mc([\w.]+)\.jar$/.exec(file)?.[1] ?? null) });
  }
  const parts = (v) => String(v).split(/[.+-]/).map((x) => Number(x) || 0);
  const cmp = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
  return out.sort((a, b) => cmp(b.version, a.version) || compareGame(rangeLow(b.minecraft), rangeLow(a.minecraft)) || a.edition.localeCompare(b.edition));
}

// The SHA-256 and size of each jar of `version`, by file name: the mod checks a jar it downloads to update itself
// against these before putting it in place (src/mod/modupdate.js modUpdateMessage, the mod's AutoUpdater). Only the
// newest version's, as that's the only one a mod is ever sent to.
export function hashes(version, list = downloads(), dir = join(root, 'public/downloads')) {
  return Object.fromEntries(list.filter((d) => d.version === version).map((d) => {
    const buf = readFileSync(join(dir, d.file));
    return [d.file, { sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length }];
  }));
}

// Config.java's TEMPLATE text block, with its indentation taken off as Java does.
function configTemplate() {
  const java = read('mod/src/main/java/dev/mcserverstats/chatlog/Config.java');
  const m = /TEMPLATE = """\n([\s\S]*?)""";/.exec(java);
  if (!m) throw new Error('Config.java: TEMPLATE not found');
  const lines = m[1].split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)[0].length));
  return lines.map((l) => l.slice(indent)).join('\n').replace(/\s+$/, '') + '\n';
}

// Config.java's DEFAULT_URL: where the mod uploads when its file has no url= line.
function defaultUrl() {
  const m = /DEFAULT_URL = "([^"]+)";/.exec(read('mod/src/main/java/dev/mcserverstats/chatlog/Config.java'));
  if (!m) throw new Error('Config.java: DEFAULT_URL not found');
  return m[1];
}

export function modInfo() {
  const props = properties(read('mod/gradle.properties'));
  // one jar per folder in mod/versions/ (target.gradle); the default one is the version gradle.properties names
  const target = properties(read(`mod/versions/${props.minecraft_version}/gradle.properties`));
  const gradle = read('mod/target.gradle');
  const mod = JSON.parse(read('mod/src/fabric/resources/fabric.mod.json'));
  const archive = /archivesName\s*=\s*'([^']+)'/.exec(gradle)?.[1] ?? 'mcstats-fabric';
  const bundled = /fabricApiModules\s*=\s*\[([^\]]+)\]/.exec(gradle);
  const modules = bundled ? [...bundled[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];
  const depends = mod.depends || {};
  const others = Object.fromEntries(Object.entries(depends).filter(([k]) => !['fabricloader', 'minecraft', 'java'].includes(k)));
  const files = downloads();
  // the newest version's jar for the default Minecraft version, as built (target.gradle: <version>+mc<folder>)
  const jar = files.find((d) => d.edition === 'fabric' && d.version === props.version && d.file.includes(`+mc${props.minecraft_version}.jar`))?.file
    ?? `${archive}-${props.version}+mc${props.minecraft_version}.jar`;
  // the Paper plugin and the Forge mod: one jar per Minecraft version group (mod/paper/<mc>/, mod/forge/<mc>/)
  const built = (folder) => {
    const dir = join(root, folder);
    return existsSync(dir) ? readdirSync(dir).filter((d) => existsSync(join(dir, d, 'gradle.properties')))
      .map((d) => properties(read(`${folder}/${d}/gradle.properties`))) : [];
  };
  const paperBuilt = built('mod/paper');
  const forgeBuilt = built('mod/forge');
  const jarFor = (edition, prefix) => files.find((d) => d.edition === edition && d.version === props.version && d.file.includes(`+mc${props.minecraft_version}.jar`))?.file
    ?? `${prefix}-${props.version}+mc${props.minecraft_version}.jar`;
  const paperJar = jarFor('paper', 'mcstats-paper');
  const forgeJar = jarFor('forge', 'mcstats-forge');
  return {
    id: mod.id,
    name: mod.name,
    version: props.version,
    jar,
    environment: mod.environment,
    minecraft: target.minecraft_range,
    minecraft_built: props.minecraft_version,
    loader: `>=${target.loader_min}`,
    loader_built: props.loader_version,
    java: `>=${target.java_version}`,
    // every jar the site has, for picking one by Minecraft version and mod version (src/mod/modupdate.js modJar)
    downloads: files,
    // the newest version's jars' SHA-256 and size, for the mod updating itself (src/mod/modupdate.js modUpdateMessage)
    hashes: hashes(props.version, files),
    // Fabric API: only the pieces the mod uses, built into its own jar (build.gradle `include`), so the
    // server needn't install Fabric API. Listed in case the owner has it already.
    fabric_api: { version: props.fabric_api_version, bundled: modules.length > 0, modules },
    other_depends: others,
    config_file: 'config/mcstats-chat.properties',
    // The same mod as a Paper plugin (mod/src/paper): everything above but Fabric's loader and API. Its jars are
    // in `downloads` with edition 'paper'; each runs on the Minecraft versions its mcstats.json names.
    paper: {
      jar: paperJar,
      minecraft: paperBuilt.map((p) => p.minecraft_version).sort(compareGame),
      java: `>=${paperBuilt.find((p) => p.minecraft_version === props.minecraft_version)?.java_version ?? target.java_version}`,
      config_file: 'plugins/mcstats/mcstats-chat.properties',
    },
    // And as a Forge mod (mod/src/forge, built by mod/forge/): its jars are in `downloads` with edition 'forge'.
    forge: {
      jar: forgeJar,
      minecraft: forgeBuilt.map((p) => p.minecraft_version).sort(compareGame),
      forge_built: forgeBuilt.find((p) => p.minecraft_version === props.minecraft_version)?.forge_version ?? null,
      java: `>=${forgeBuilt.find((p) => p.minecraft_version === props.minecraft_version)?.java_version ?? target.java_version}`,
      config_file: 'config/mcstats-chat.properties',
    },
    // The file the mod writes on its first start (Config.java TEMPLATE), so /new can show it filled in.
    config_template: configTemplate(),
    // Where it uploads without a url= line, so the site only writes one into a config for another address.
    default_url: defaultUrl(),
    // mod/CHANGELOG.md, for telling admins what a newer version brings (src/mod/modupdate.js)
    releases: parseChangelog(read('mod/CHANGELOG.md')),
  };
}

// ---------- the shell and the core (mod 2.15.0, mod/README.md → Updating itself) ----------
// The shell (the shell package, the Fabric, Paper and Forge code, the mixins) stays as the server started it, while a
// newer core can take over (Shell.live). So the shell may never name one of the core's classes (it would keep that
// version's for good), and a core only takes over from a shell with the same Shell.API: any change to the shell
// package needs either a new Shell.API (the core depends on it) or an entry in mod/shell-api.txt saying it doesn't.
const SHELL_DIR = 'mod/src/main/java/dev/mcserverstats/shell';
const SHELL_CODE = [SHELL_DIR, 'mod/src/fabric', 'mod/src/paper', 'mod/src/forge', 'mod/src/mixin'];
const CORE_NAME = /\bdev\.mcserverstats\.(?:chatlog|compat|liveview)\.(?!mixin\b|mc\.mixin\b)[\w.]*/g;
const javaFiles = (dir) => {
  const out = [];
  const walk = (d) => { for (const f of readdirSync(join(root, d), { withFileTypes: true })) { if (f.isDirectory()) walk(`${d}/${f.name}`); else if (f.name.endsWith('.java')) out.push(`${d}/${f.name}`); } };
  if (existsSync(join(root, dir))) walk(dir);
  return out.sort();
};
// Each place the shell names a core class ("file: name"), comments aside ("//$$" lines are code, for other versions).
// A name in a string is allowed: that's how Shell finds the core (CORE_MAIN), through whichever loader it's given.
export function shellReachesCore() {
  const found = [];
  for (const file of SHELL_CODE.flatMap(javaFiles)) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/\/\/(?!\$\$).*$/, '')).join('\n').replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
    for (const m of code.matchAll(CORE_NAME)) found.push(`${file}: ${m[0]}`);
  }
  return found;
}
// Shell.API and a hash of the shell package, as mod/shell-api.txt records them ("<api> <sha256>").
export function shellApi() {
  const api = Number(/static final int API = (\d+);/.exec(read(`${SHELL_DIR}/Shell.java`))?.[1]);
  const hash = createHash('sha256');
  for (const f of javaFiles(SHELL_DIR)) hash.update(`${f}\n${read(f)}\n`);
  return { api, sha256: hash.digest('hex') };
}

const text = `// Written by scripts/mod-info.mjs from mod/ — don't edit; run \`node scripts/mod-info.mjs\`.\nexport const MOD = ${JSON.stringify(modInfo(), null, 2)};\n`;
if (process.argv.includes('--print')) process.stdout.write(text);
else if (process.argv.includes('--accept-shell')) {
  // the shell package changed in a way no core depends on (or Shell.API was just bumped): record it
  const { api, sha256 } = shellApi();
  writeFileSync(join(root, 'mod/shell-api.txt'), `${api} ${sha256}\n`);
  console.log(`mod/shell-api.txt: Shell.API ${api}`);
}
else if (process.argv.includes('--check')) {
  if (readFileSync(join(root, 'src/mod/modinfo.gen.js'), 'utf8') !== text) {
    console.error('src/mod/modinfo.gen.js is out of date: run node scripts/mod-info.mjs');
    process.exit(1);
  }
  const reach = shellReachesCore();
  if (reach.length) {
    console.error(`The shell names the core's classes, which a newer core couldn't replace. Go through Shell.core() instead:\n  ${reach.join('\n  ')}`);
    process.exit(1);
  }
  const now = shellApi();
  const [api, sha256] = (existsSync(join(root, 'mod/shell-api.txt')) ? read('mod/shell-api.txt') : '').trim().split(/\s+/);
  if (Number(api) !== now.api || sha256 !== now.sha256) {
    console.error(`The shell package (${SHELL_DIR}) changed since mod/shell-api.txt was written. If the core depends on the change, `
      + 'bump Shell.API (a jar with another API waits for a restart instead of taking over); either way, then run '
      + 'node scripts/mod-info.mjs --accept-shell');
    process.exit(1);
  }
}
// only when it changed: `wrangler dev` runs this on every build and rebuilds when the file is touched
else if (import.meta.url === `file://${process.argv[1]}`) {
  let old = null;
  try { old = readFileSync(join(root, 'src/mod/modinfo.gen.js'), 'utf8'); } catch {}
  if (old !== text) writeFileSync(join(root, 'src/mod/modinfo.gen.js'), text);
}
export { text as MOD_INFO_TEXT };
