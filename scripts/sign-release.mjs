// Signs the mod's released jars, so a server only ever updates itself to a jar that whoever holds the release key put out
// (mod/README.md → Signed releases). The mod has the public key built in (ReleaseKeys.java) and, from 2.35.0, refuses an
// update without a good signature, whatever the website tells it. The private key is never in the repository, on
// GitHub or on Cloudflare: it's a file on the three computers releases are made on, ~/.config/mcstats/release-key.pem
// (or wherever MCSTATS_RELEASE_KEY says).
//   node scripts/sign-release.mjs            sign the jars of the version in mod/gradle.properties
//                                            (npm run build:mod does this after copying them)
//   node scripts/sign-release.mjs --new-key  make a key, once; never replaces one that's there
// What's signed, with Ed25519, for each jar in public/downloads/: its name (so its version, edition and Minecraft version),
// size and SHA-256 (jarStatement). Also a SHA256SUMS list of them all, for people who download a jar by hand from GitHub.
// Both go in mod/signatures/<version>.json, which is committed: mod-info.mjs gives the jars' signatures to the site and
// github-release.mjs attaches the signed list. `mod-info.mjs --check` (npm test) fails if a signature is missing or wrong.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const KEY_FILE = process.env.MCSTATS_RELEASE_KEY || join(homedir(), '.config/mcstats/release-key.pem');
const JAVA = 'mod/src/main/java/dev/mcserverstats/chatlog/ReleaseKeys.java';
// The first version that's signed. Older ones have no signatures, and no mod that asks for one is ever sent to them.
const SIGNED_FROM = [2, 35, 0];

// The exact text that's signed for a jar; ReleaseKeys.java builds the same.
export const jarStatement = (file, { size, sha256 }) => `mcstats-jar-v1\n${file}\n${size}\n${sha256}\n`;
// The list for people, as `shasum -a 256 -c` reads it.
export const sums = (hashes) => Object.keys(hashes).sort().map((f) => `${hashes[f].sha256}  ${f}\n`).join('');

export const isSigned = (version) => {
  const v = version.split('.').map(Number);
  return (v[0] - SIGNED_FROM[0] || v[1] - SIGNED_FROM[1] || v[2] - SIGNED_FROM[2]) >= 0;
};
// The public keys the mod trusts, as ReleaseKeys.java has them (base64 of their DER form).
export const trustedKeys = () => [...readFileSync(join(root, JAVA), 'utf8').matchAll(/"(MCowBQYDK2VwAyEA[A-Za-z0-9+/=]+)"/g)].map((m) => m[1]);
const publicKey = (b64) => createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
const good = (text, sig, keys) => typeof sig === 'string' && keys.some((k) => verify(null, Buffer.from(text), publicKey(k), Buffer.from(sig, 'base64')));

// mod/signatures/<version>.json: { jars: { <file>: <base64> }, sums: <base64> }, or empty when there is none.
export function signatures(version) {
  const file = join(root, 'mod/signatures', `${version}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { jars: {}, sums: null };
}
// What's wrong with a version's signatures, given its jars' { file: { sha256, size } }: a list of lines, empty when all is well.
export function signatureProblems(version, hashes, sigs = signatures(version), keys = trustedKeys()) {
  if (!isSigned(version) || !Object.keys(hashes).length) return [];
  const out = Object.keys(hashes).filter((f) => !good(jarStatement(f, hashes[f]), sigs.jars[f], keys)).map((f) => `${f} has no good signature`);
  if (!good(sums(hashes), sigs.sums, keys)) out.push('the list of SHA-256s has no good signature');
  return out;
}

async function main() {
  if (process.argv.includes('--new-key')) {
    if (existsSync(KEY_FILE)) { console.error(`${KEY_FILE} is there already; it's never replaced.`); process.exit(1); }
    const pair = generateKeyPairSync('ed25519');
    mkdirSync(dirname(KEY_FILE), { recursive: true, mode: 0o700 });
    writeFileSync(KEY_FILE, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    console.log(`Made ${KEY_FILE}. Back it up somewhere safe and private: without it no server can update itself.\n`
      + `Its public key, for ${JAVA} (and mod/release-key.pub.pem):\n${pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`);
  } else {
    const version = /^version=(.+)$/m.exec(readFileSync(join(root, 'mod/gradle.properties'), 'utf8'))[1].trim();
    if (!existsSync(KEY_FILE)) {
      console.error(`Not signed: the release key isn't on this computer (${KEY_FILE}).\nmcstats ${version} can't be released without it: `
        + 'servers would refuse to update to it. Release from the computer that has it (mod/README.md → Signed releases).');
      process.exit(1);
    }
    const key = createPrivateKey(readFileSync(KEY_FILE));
    const mine = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
    if (!trustedKeys().includes(mine)) { console.error(`Not signed: ${KEY_FILE} isn't a key the mod trusts (${JAVA}).`); process.exit(1); }
    // imported here, since mod-info.mjs imports this file (which is also why main isn't awaited: each would wait for the other)
    const { downloads, hashes } = await import('./mod-info.mjs');
    const jars = hashes(version, downloads());
    if (!Object.keys(jars).length) { console.error(`No jars of ${version} in public/downloads/.`); process.exit(1); }
    const make = (text) => sign(null, Buffer.from(text), key).toString('base64');
    const out = { jars: Object.fromEntries(Object.keys(jars).sort().map((f) => [f, make(jarStatement(f, jars[f]))])), sums: make(sums(jars)) };
    mkdirSync(join(root, 'mod/signatures'), { recursive: true });
    writeFileSync(join(root, 'mod/signatures', `${version}.json`), JSON.stringify(out, null, 2) + '\n');
    console.log(`Signed ${Object.keys(jars).length} jar(s) of ${version}: mod/signatures/${version}.json`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
