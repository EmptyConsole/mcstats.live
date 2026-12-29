// Publishes the mod's releases on GitHub (github.com/EmptyConsole/mcstats.live/releases): one release per version, on its
// tag `v<version>`, with that version's entry from mod/CHANGELOG.md as the notes and its jars from public/downloads/
// attached, and from 2.35.0 a signed list of their SHA-256s (mcstats-X.Y.Z-SHA256SUMS and .sig, made by
// scripts/sign-release.mjs). The site's /downloads/ stays where servers and the dashboard get the mod; this is for people who look
// for it on GitHub. Uses the GitHub CLI (`gh`), signed in with write access to the repository.
//   node scripts/github-release.mjs              the version in mod/gradle.properties (after pushing its tag)
//   node scripts/github-release.mjs 2.15.1 2.9.4 those versions
//   node scripts/github-release.mjs --all        every version in mod/CHANGELOG.md
//   add --dry-run to print what it would publish, and publish nothing
// It's safe to run again: a release that's already there only gets the jars it's missing, and its
// notes again if its entry in mod/CHANGELOG.md has changed since (not with --all, which leaves notes alone). Only the newest version
// in the changelog is marked Latest. A version whose tag isn't on GitHub is skipped with a warning.
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { isSigned, signatureProblems, signatures, sums } from './sign-release.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const downloads = join(root, 'public/downloads');
const gh = (args, opts = {}) => execFileSync('gh', args, { cwd: root, encoding: 'utf8', ...opts });

// Each changelog entry: `## <version> (<date>)` then its body, up to the next `## ` or `# ` (a day's heading).
const changelog = readFileSync(join(root, 'mod/CHANGELOG.md'), 'utf8');
const entries = new Map();
for (const m of changelog.matchAll(/^## (\d+\.\d+\.\d+) \((\d{4}-\d{2}-\d{2})\)\n([\s\S]*?)(?=^##? |(?![\s\S]))/gm)) {
  entries.set(m[1], { date: m[2], body: m[3].trim() });
}
const semver = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
const newest = [...entries.keys()].sort(semver).at(-1);

const dryRun = process.argv.includes('--dry-run');
const args = process.argv.slice(2).filter((a) => a !== '--dry-run');
let versions;
if (args.includes('--all')) versions = [...entries.keys()].sort(semver);
else if (args.length) versions = args;
else versions = [/^version=(.+)$/m.exec(readFileSync(join(root, 'mod/gradle.properties'), 'utf8'))[1].trim()];

const remoteTags = new Set(gh(['api', 'repos/{owner}/{repo}/tags', '--paginate', '--jq', '.[].name']).split('\n').filter(Boolean));
const existing = new Set(gh(['release', 'list', '--limit', '1000', '--json', 'tagName', '--jq', '.[].tagName']).split('\n').filter(Boolean));

// Edition names, in the order the notes list them, from the jar's prefix. Fabric's jars were mcstats-chat-… up to
// 2.17.0 and are mcstats-fabric-… from 2.17.1.
const EDITIONS = [['mcstats-fabric', 'Fabric'], ['mcstats-chat', 'Fabric'], ['mcstats-paper', 'Paper'], ['mcstats-forge', 'Forge']];

function jarsFor(version) {
  // mcstats-fabric-2.17.1+mc1.21.11.jar, before that mcstats-chat-2.15.1+mc1.21.11.jar, and the first jars' plain
  // mcstats-chat-2.1.0.jar
  const re = new RegExp(`^mcstats-(fabric|chat|paper|forge)-${version.replace(/\./g, '\\.')}(\\+mc[\\d.]+)?\\.jar$`);
  return existsSync(downloads) ? readdirSync(downloads).filter((f) => re.test(f)).sort() : [];
}

function notesFor(version, jars) {
  const { body } = entries.get(version);
  const lines = [body, '', '---', ''];
  if (!jars.length) {
    lines.push('No jars are kept for this version. Download the latest one from [mcstats.live](https://mcstats.live) or the [latest release](https://github.com/EmptyConsole/mcstats.live/releases/latest).');
  } else {
    const kinds = [...new Set(EDITIONS.filter(([p]) => jars.some((j) => j.startsWith(p + '-'))).map(([, n]) => n))];
    const fabric = jars.some((j) => j.startsWith('mcstats-fabric-')) ? 'mcstats-fabric' : 'mcstats-chat';
    lines.push(`**Which jar:** ${kinds.length > 1 ? 'pick your server\'s software' : kinds[0] + ' only'}` +
      (jars.some((j) => j.includes('+mc')) ? ', then the jar ending in your Minecraft version (`+mc1.21.11` is for 1.21.11).' : '.'));
    if (kinds.length > 1) lines.push('', `- \`${fabric}-…\` Fabric, in \`mods/\``, ...(kinds.includes('Paper') ? ['- `mcstats-paper-…` Paper (and its forks), in `plugins/`'] : []), ...(kinds.includes('Forge') ? ['- `mcstats-forge-…` Forge, in `mods/`'] : []));
    if (isSigned(version)) lines.push('', `**Signed:** \`mcstats-${version}-SHA256SUMS\` lists every jar's SHA-256, signed with the mcstats release key. [How to check a jar](https://github.com/EmptyConsole/mcstats.live/blob/main/mod/README.md#signed-releases-2350).`);
    lines.push('', 'Setup is in [mod/README.md](https://github.com/EmptyConsole/mcstats.live/blob/main/mod/README.md). Your server\'s page on [mcstats.live](https://mcstats.live) has the same jars and its key.');
  }
  return lines.join('\n') + '\n';
}

// The signed list of a version's jars, written to `dir`: [names of the two files], or none for versions from before signing.
function signedList(version, jars, dir) {
  if (!isSigned(version) || !jars.length) return [];
  const hashes = Object.fromEntries(jars.map((f) => {
    const buf = readFileSync(join(downloads, f));
    return [f, { sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length }];
  }));
  const wrong = signatureProblems(version, hashes);
  if (wrong.length) throw new Error(`${version} isn't signed (node scripts/sign-release.mjs):\n  ${wrong.join('\n  ')}`);
  const name = `mcstats-${version}-SHA256SUMS`;
  writeFileSync(join(dir, name), sums(hashes));
  writeFileSync(join(dir, `${name}.sig`), Buffer.from(signatures(version).sums, 'base64'));
  return [name, `${name}.sig`];
}

const tmp = mkdtempSync(join(tmpdir(), 'mcstats-release-'));
try {
  for (const version of versions) {
    const tag = `v${version}`;
    if (!entries.has(version)) { console.warn(`${version}: not in mod/CHANGELOG.md, skipped.`); continue; }
    if (!remoteTags.has(tag)) { console.warn(`${version}: tag ${tag} isn't on GitHub (git push origin ${tag}), skipped.`); continue; }
    const jars = jarsFor(version);
    const list = signedList(version, jars, tmp);
    const files = [...jars, ...list];
    const paths = [...jars.map((j) => join(downloads, j)), ...list.map((f) => join(tmp, f))];
    if (existing.has(tag)) {
      const have = new Set(gh(['release', 'view', tag, '--json', 'assets', '--jq', '.assets[].name']).split('\n').filter(Boolean));
      const missing = paths.filter((_, i) => !have.has(files[i]));
      if (missing.length && !dryRun) gh(['release', 'upload', tag, ...missing], { stdio: 'inherit' });
      console.log(`${version}: already released${missing.length ? `, ${dryRun ? 'would add' : 'added'} ${missing.length} file(s)` : ''}.`);
      const notes = notesFor(version, jars);
      const now = gh(['release', 'view', tag, '--json', 'body', '--jq', '.body']).replace(/\r\n/g, '\n');
      if (!args.includes('--all') && now.trim() !== notes.trim()) {
        if (!dryRun) {
          const file = join(tmp, `${version}.md`);
          writeFileSync(file, notes);
          gh(['release', 'edit', tag, '--notes-file', file], { stdio: 'inherit' });
        }
        console.log(`${version}: ${dryRun ? 'would update' : 'updated'} its notes.`);
      }
      continue;
    }
    if (dryRun) { console.log(`=== ${tag} (${jars.length} jar(s))${version === newest ? ' Latest' : ''}\n${notesFor(version, jars)}`); continue; }
    const notes = join(tmp, `${version}.md`);
    writeFileSync(notes, notesFor(version, jars));
    gh(['release', 'create', tag, ...paths, '--verify-tag', '--title', `Mod ${version}`, '--notes-file', notes,
      `--latest=${version === newest}`], { stdio: 'inherit' });
    console.log(`${version}: released with ${jars.length} jar(s).`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
