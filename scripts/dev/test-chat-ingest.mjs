// Sends one test message to the dashboard exactly the way the server mod does, using a
// mcstats-chat.properties file, and says what went wrong if it doesn't get through.
//
//   node scripts/dev/test-chat-ingest.mjs                 # reads ./mcstats-chat.properties
//   node scripts/dev/test-chat-ingest.mjs path/to/file    # or another copy (e.g. the server's)
//   node scripts/dev/test-chat-ingest.mjs --check         # checks the keys without storing anything
//
// Secrets are never printed; only their length and first/last characters.

import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const check = args.includes('--check');
const file = args.find((a) => !a.startsWith('--')) || 'mcstats-chat.properties';

let raw;
try {
  raw = readFileSync(file, 'utf8');
} catch (e) {
  console.error(`Can't read ${file}: ${e.message}`);
  process.exit(1);
}

// Roughly how Java's Properties reads it (good enough for this file: no line continuations).
const problems = [];
if (raw.startsWith('﻿')) {
  problems.push('the file starts with a byte-order mark; mod 1.0.0 then misreads the first key (1.0.1 copes)');
  raw = raw.slice(1);
}
if (raw.includes('\r')) problems.push('the file has Windows line endings (harmless)');
const props = {};
for (const line of raw.split(/\r?\n/)) {
  const t = line.replace(/^\s+/, '');
  if (!t || t[0] === '#' || t[0] === '!') continue;
  const m = t.match(/^([^=:\s]+)\s*[=:\s]\s*(.*)$/);
  if (m) props[m[1]] = m[2].trim();
  else props[t.trim()] = '';
}

const mask = (v) => (!v ? '(blank)' : v.length <= 8 ? `(${v.length} chars)` : `${v.slice(0, 4)}…${v.slice(-4)} (${v.length} chars)`);
// The keys the mod reads (2.6.2). access_client_id / access_client_secret were for the old dashboard behind
// Cloudflare Access; the mod ignores them now, so they're only pointed out.
const known = ['url', 'token', 'system_messages', 'web_chat', 'liveview', 'liveview_control', 'liveview_commands', 'liveview_camera_chunks',
  'liveview_player_chunks', 'liveview_entity_blocks', 'liveview_client_jar', 'resource_pack'];
for (const k of Object.keys(props)) {
  if (k === 'access_client_id' || k === 'access_client_secret') problems.push(`${k} isn't used any more; it can go`);
  else if (!known.includes(k)) problems.push(`unknown key "${k}" (typo?)`);
}
for (const k of ['url', 'token']) {
  const v = props[k] || '';
  if (/^["'].*["']$/.test(v)) problems.push(`${k} is wrapped in quotes; the quotes become part of the value`);
  if (/[^\x21-\x7e]/.test(v)) problems.push(`${k} contains spaces or unusual characters (bad paste?)`);
}
// Like the mod: no url= line (or a blank one) means mcstats.live.
const url = props.url || 'https://mcstats.live/api/ingest/chat';
const token = props.token || '';
if (!/\/api\/ingest\/chat\/?$/.test(url)) problems.push('url should end in /api/ingest/chat (or delete the line)');
if (token && !token.startsWith('mcs_')) problems.push('token should start with mcs_');

console.log(`File: ${file}`);
console.log(`  url    ${props.url ? url.replace(/^(https?:\/\/)[^/]+/, '$1<host>') : '(none: mcstats.live)'}`);
console.log(`  token  ${mask(token)}`);
for (const p of problems) console.log(`  ! ${p}`);
if (!token) {
  console.error('\ntoken is required; the mod sends nothing without it.');
  process.exit(1);
}

const events = check ? [] : [{
  id: `test-${randomBytes(6).toString('hex')}`,
  ts: Date.now(),
  kind: 'server',
  text: 'Test message from scripts/dev/test-chat-ingest.mjs',
}];
const headers = {
  'Content-Type': 'application/json',
  Authorization: `Bearer ${token}`,
  'User-Agent': 'mcstats-chat/test-script',
};

let res, body;
try {
  // The mod's HTTP client doesn't follow redirects either.
  res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ events }), redirect: 'manual' });
  body = await res.text();
} catch (e) {
  console.error(`\nCouldn't reach the dashboard: ${e.cause?.code || e.cause?.message || e.message}`);
  process.exit(1);
}

const s = res.status;
console.log(`\nHTTP ${s}`);
const verdict =
  s >= 200 && s < 300
    ? check
      ? 'OK: the token is accepted. Nothing was stored.'
      : `OK: stored ${body}. A "Test message" line should now be on the Chat log page.`
    : s === 401 ? 'The token isn\'t a server\'s key (check token=, or make a new key on the setup page).'
    : s === 503 ? 'The dashboard isn\'t taking uploads right now; try again shortly.'
    : s === 404 ? 'Wrong url: it should end in /api/ingest/chat (or delete the url= line).'
    : s === 400 ? `The dashboard rejected the data: ${body.slice(0, 200)}`
    : `Unexpected answer: ${body.slice(0, 200)}`;
console.log(verdict);
process.exit(s >= 200 && s < 300 ? 0 : 1);
