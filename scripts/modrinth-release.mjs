// Publishes the mod's releases on Modrinth (https://modrinth.com/mod/mcstats.live), as scripts/github-release.mjs does
// on GitHub: each version's entry from mod/CHANGELOG.md as its changelog, and its jars from public/downloads/.
// Modrinth wants every file of one of its versions to run on the same Minecraft versions and loaders (launchers and
// its own filters rely on it), so each jar is a Modrinth version of its own: 2.26.7's 42 jars are 42 versions,
// numbered like 2.26.7+fabric-1.21.10 and listed for every Minecraft version that jar says it runs on.
//   node scripts/modrinth-release.mjs              the version in mod/gradle.properties
//   node scripts/modrinth-release.mjs 2.26.7 2.9.4 those versions
//   node scripts/modrinth-release.mjs --new        what the Action runs: only the newest version that has jars, if
//                                                  it's newer than what Modrinth has (or the rest of it, if part is
//                                                  missing). Versions that came out in between are skipped
//   node scripts/modrinth-release.mjs --all        every version in mod/CHANGELOG.md that has jars
//   add --dry-run to print what it would publish, and publish nothing
// It needs MODRINTH_TOKEN, a Modrinth personal access token with "Read projects", "Read versions" and "Create versions"
// (modrinth.com/settings/pats: reading is how it sees the project while it is a draft and what it already has); the
// GitHub Action .github/workflows/modrinth.yml runs it with the repository's secret on every pushed tag v*.
// It's safe to run again: it reads which versions the project already has and uploads only the jars that are missing.
// A version that's up already gets its changelog again when its entry in mod/CHANGELOG.md has changed since (jars for
// another Minecraft version added to it, say). That needs the token to have "Write versions" too; without it, it says so.
// --all leaves changelogs alone.
// Modrinth gets only the newest version: when a newer one is out before an older one is up (Modrinth's daily limit, a
// failed run), the older one is dropped, not uploaded late. Order matters too: Modrinth dates a version by when it was
// uploaded, and launchers take the latest upload as the newest version, so an old version uploaded after a newer one
// would be offered as an "update" to it. On 2026-12-23 every version from 2.7.2 to 2.26.6 was left out this way
// (2.1.0 to 2.7.1 were up already). Naming an older version (or --all) still uploads it, out of order.
// Every jar from 2.35.0 has to be signed with the release key (scripts/sign-release.mjs). All of a version's jars are checked before
// the first is uploaded: if one has no good signature, none of them go up and the run fails.
// Where public/downloads/ isn't on disk (the Action checks out only what it needs), the jars come from git instead.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { isSigned, signatureProblems } from './sign-release.mjs';
import { zipEntry } from './zip.mjs';
import { compareGame, gameLabel, inRange } from '../src/mod/modupdate.js';

const PROJECT = 'mcstats.live';
const API = 'https://api.modrinth.com/v2';
// Modrinth asks every client to say who it is.
const UA = 'EmptyConsole/mcstats.live modrinth-release (https://github.com/EmptyConsole/mcstats.live)';
const REPO_MOD = 'https://github.com/EmptyConsole/mcstats.live/blob/main/mod/';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const downloads = join(root, 'public/downloads');

const dryRun = process.argv.includes('--dry-run');
const args = process.argv.slice(2).filter((a) => a !== '--dry-run');
const token = process.env.MODRINTH_TOKEN?.trim();
if (!token && !dryRun) {
  console.error('MODRINTH_TOKEN isn\'t set: make a personal access token with "Read projects", "Read versions" and "Create versions" at https://modrinth.com/settings/pats');
  process.exit(1);
}

// Each changelog entry: `## <version> (<date>)` then its body, up to the next `## ` or `# ` (a day's heading) (as scripts/github-release.mjs).
const changelog = readFileSync(join(root, 'mod/CHANGELOG.md'), 'utf8');
const entries = new Map();
for (const m of changelog.matchAll(/^## (\d+\.\d+\.\d+) \((\d{4}-\d{2}-\d{2})\)\n([\s\S]*?)(?=^##? |(?![\s\S]))/gm)) {
  entries.set(m[1], { date: m[2], body: m[3].trim() });
}
const semver = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

const newOnly = args.includes('--new');

// The jars, from disk, or from git where public/downloads/ wasn't checked out (git fetches each one as it's read).
const fromDisk = existsSync(downloads) && readdirSync(downloads).some((f) => f.endsWith('.jar'));
const allJars = fromDisk
  ? readdirSync(downloads)
  : execFileSync('git', ['ls-tree', '--name-only', 'HEAD', 'public/downloads/'], { cwd: root, encoding: 'utf8' })
    .split('\n').map((p) => p.replace(/^public\/downloads\//, ''));
const readJar = (file) => fromDisk
  ? readFileSync(join(downloads, file))
  : execFileSync('git', ['cat-file', 'blob', `HEAD:public/downloads/${file}`], { cwd: root, maxBuffer: 1 << 30 });

// What each edition is called and which Modrinth loaders it's for. Fabric's jars were mcstats-chat-… up to 2.17.0.
// The Paper plugin runs on Paper and its forks (Purpur); it isn't marked for Folia, so it's not listed there.
const EDITIONS = {
  fabric: { name: 'Fabric', loaders: ['fabric'] },
  chat: { name: 'Fabric', loaders: ['fabric'], key: 'fabric' },
  paper: { name: 'Paper', loaders: ['paper', 'purpur'] },
  forge: { name: 'Forge', loaders: ['forge'] },
};

// A version's jars: { file, edition, built, number } with number the Modrinth version number, worked out from the file
// name alone so what's already there can be told without reading any jar. The very first jars (2.1.0, 2.2.0) have no
// +mc in their names and were for one Minecraft version only.
function jarsFor(version) {
  const re = new RegExp(`^mcstats-(fabric|chat|paper|forge)-${version.replace(/\./g, '\\.')}(?:\\+mc([\\d.]+))?\\.jar$`);
  return allJars.map((f) => [f, re.exec(f)]).filter(([, m]) => m).map(([file, m]) => {
    const edition = EDITIONS[m[1]].key ?? m[1];
    return { file, edition, built: m[2] ?? null, number: `${version}+${edition}${m[2] ? `-${m[2]}` : ''}` };
  }).sort((a, b) => a.edition.localeCompare(b.edition) || compareGame(a.built, b.built));
}

// The Minecraft range a jar says it runs on: a Fabric jar's fabric.mod.json, a Paper or Forge jar's mcstats.json.
function rangeOf(buf) {
  const fabric = zipEntry(buf, 'fabric.mod.json');
  if (fabric) return String(JSON.parse(fabric.toString('utf8')).depends?.minecraft ?? '');
  const info = zipEntry(buf, 'mcstats.json');
  return info ? String(JSON.parse(info.toString('utf8')).minecraft ?? '') : '';
}

// What's wrong with the signatures of a version's jars, all of them and not only those Modrinth is missing, since the signed
// list names every one: a list of lines, empty when all is well or the version is from before signing.
function unsigned(version, jars) {
  if (!isSigned(version)) return [];
  return signatureProblems(version, Object.fromEntries(jars.map(({ file }) => {
    const buf = readJar(file);
    return [file, { sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length }];
  })));
}

// The changelog for Modrinth: the day it came out (Modrinth shows the day a version was uploaded, which for an older
// version is later), then the entry, with links that are relative to mod/ made whole.
function changelogFor(version) {
  const { date, body } = entries.get(version);
  const text = body.replace(/\]\((?!https?:|#|mailto:)([^)]+)\)/g, (_, p) => `](${new URL(p, REPO_MOD).href})`);
  return `*Released ${date}.*\n\n` + text + '\n\n---\n\n' +
    `Every version's notes: [mod/CHANGELOG.md](${REPO_MOD}CHANGELOG.md). Setup: [mod/README.md](${REPO_MOD}README.md).\n`;
}

// A Modrinth API call. Waits out the rate limit (300 requests a minute) and retries a failure on Modrinth's side twice.
async function modrinth(path, init = {}, tries = 3) {
  const res = await fetch(API + path, { ...init, headers: { 'User-Agent': UA, ...(token ? { Authorization: token } : {}), ...init.headers } });
  if (res.status === 429 && tries > 0) {
    const wait = Number(res.headers.get('x-ratelimit-reset') || 10) + 1;
    console.log(`  rate limited, waiting ${wait} s`);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return modrinth(path, init, tries);
  }
  if (res.status >= 500 && tries > 1) {
    await new Promise((r) => setTimeout(r, 5000));
    return modrinth(path, init, tries - 1);
  }
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

// Modrinth's release versions of Minecraft (no snapshots), to turn a jar's range into the list Modrinth takes.
const gameVersions = (await modrinth('/tag/game_version')).filter((g) => g.version_type === 'release').map((g) => g.version);

let project = null;
const have = new Set();
const ids = new Map(); // Modrinth's id for each version number it has
if (token) {
  project = await modrinth(`/project/${encodeURIComponent(PROJECT)}`).catch((e) => {
    console.error(`Can't see the Modrinth project ${PROJECT} with this token (${e.message}).`);
    process.exit(1);
  });
  for (const v of await modrinth(`/project/${project.id}/version?include_changelog=false`)) { have.add(v.version_number); ids.set(v.version_number, v.id); }
} else console.log('No MODRINTH_TOKEN: listing every jar as if Modrinth had none.\n');

let versions;
if (args.includes('--all')) versions = [...entries.keys()].sort(semver);
else if (newOnly) {
  // The newest version with jars, unless Modrinth already has a newer one (its version numbers are
  // <version>+<edition>-<minecraft>). Nothing older: a version a newer one has overtaken is skipped for good.
  const onModrinth = [...have].map((n) => n.split('+')[0]).filter((v) => entries.has(v)).sort(semver).at(-1);
  const latest = [...entries.keys()].filter((v) => jarsFor(v).length).sort(semver).at(-1);
  versions = latest && (!onModrinth || semver(latest, onModrinth) >= 0) ? [latest] : [];
  if (!versions.length) console.log(`Nothing newer than ${onModrinth}, the newest on Modrinth.`);
}
else if (args.length) versions = [...args].sort(semver);
else versions = [/^version=(.+)$/m.exec(readFileSync(join(root, 'mod/gradle.properties'), 'utf8'))[1].trim()];

// Modrinth takes at most about 250 new versions a day from one account, and refuses the rest with "limit_reached". A
// release (42 jars) fits easily: when the limit is reached this stops, and the next run (the Action runs every 6 hours)
// carries on, with the newest version by then.
let uploaded = 0, failed = 0, limited = false;

// Gives a version's jars that are on Modrinth already the changelog as it is now, where it's another one.
const sameText = (a, b) => String(a ?? '').replace(/\r\n/g, '\n').trim() === b.trim();
async function updateChangelogs(version, jars) {
  const there = jars.filter((j) => ids.has(j.number)).map((j) => ids.get(j.number));
  if (!there.length) return;
  const notes = changelogFor(version);
  const old = (await modrinth(`/versions?ids=${encodeURIComponent(JSON.stringify(there))}`)).filter((v) => !sameText(v.changelog, notes));
  if (!old.length) return;
  if (dryRun) { console.log(`${version}: would update the changelog of ${old.length} jar(s).`); return; }
  let done = 0;
  try {
    for (const v of old) {
      await modrinth(`/version/${v.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changelog: notes }) });
      done++;
    }
    console.log(`${version}: updated the changelog of ${done} jar(s).`);
  } catch (e) {
    // only a warning: the jars matter more, and a run every 6 hours would fail each time
    const msg = `${version}: the changelog of ${old.length - done} jar(s) on Modrinth is out of date and couldn't be updated (${e.message}). The token needs "Write versions".`;
    console.log(process.env.GITHUB_ACTIONS ? `::warning title=Modrinth changelogs::${msg}` : msg);
  }
}

upload: for (const version of versions) {
  if (!entries.has(version)) { console.warn(`${version}: not in mod/CHANGELOG.md, skipped.`); continue; }
  const jars = jarsFor(version);
  if (!jars.length) { if (!args.includes('--all') && !newOnly) console.warn(`${version}: no jars in public/downloads/, skipped.`); continue; }
  if (!args.includes('--all')) await updateChangelogs(version, jars);
  const missing = jars.filter((j) => !have.has(j.number));
  if (!missing.length) { console.log(`${version}: on Modrinth already (${jars.length} jar(s)).`); continue; }
  const wrong = unsigned(version, jars);
  if (wrong.length) {
    const msg = `${version} isn't signed by the release key, so none of its jars were uploaded (AGENTS.md → Signing):`;
    console.error(`${process.env.GITHUB_ACTIONS ? '::error title=Unsigned mod release::' : ''}${msg}\n  ${wrong.join('\n  ')}`);
    failed += missing.length;
    continue;
  }
  if (isSigned(version)) console.log(`${version}: all ${jars.length} jar(s) are signed.`);
  const notes = changelogFor(version);
  if (dryRun) console.log(`=== ${version}\n${notes}`);
  for (const jar of missing) {
    const buf = readJar(jar.file);
    const range = rangeOf(buf) || jar.built;
    const games = gameVersions.filter((g) => inRange(g, range)).sort(compareGame);
    if (!games.length) { console.warn(`  ${jar.file}: Modrinth knows no Minecraft version in "${range}" yet, skipped.`); continue; }
    const ed = EDITIONS[jar.edition];
    const data = {
      project_id: project?.id ?? PROJECT,
      version_number: jar.number,
      name: `mcstats ${version} for ${ed.name} ${gameLabel(range)}`,
      changelog: notes,
      dependencies: [],
      game_versions: games,
      loaders: ed.loaders,
      version_type: 'release',
      featured: false,
      status: 'listed',
      file_parts: ['file'],
      primary_file: 'file',
    };
    if (dryRun) { console.log(`  ${jar.number}: ${jar.file} (${ed.loaders.join(', ')}; ${games.join(', ')})`); continue; }
    const form = new FormData();
    form.append('data', JSON.stringify(data));
    form.append('file', new Blob([buf], { type: 'application/java-archive' }), jar.file);
    try {
      await modrinth('/version', { method: 'POST', body: form }, 1);
      have.add(jar.number);
      uploaded++;
      console.log(`  ${jar.number}: uploaded (${games.join(', ')})`);
    } catch (e) {
      if (e.message.includes('"limit_reached"')) { limited = true; break upload; }
      failed++;
      console.error(`  ${jar.number}: ${e.message}`);
    }
  }
}
console.log(`\n${dryRun ? 'Dry run, nothing uploaded.' : `Uploaded ${uploaded} jar(s)${failed ? `, ${failed} failed` : ''}.`}`);
if (limited) {
  const left = versions.filter((v) => entries.has(v)).flatMap(jarsFor).filter((j) => !have.has(j.number)).length;
  const msg = `Modrinth's daily upload limit was reached with ${left} jar(s) still to go; the next run carries on.`;
  // a warning on the run's page in GitHub Actions, and plain text anywhere else
  console.log(process.env.GITHUB_ACTIONS ? `::warning title=Modrinth upload limit::${msg}` : msg);
}
if (failed) process.exit(1);
