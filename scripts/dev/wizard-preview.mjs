// A preview of the /new wizard on a developer's machine: any of its five steps, without signing in or filling in the
// steps before it. Run it with the launch config "wizard-preview" (.claude/launch.json) or
// `node scripts/dev/wizard-preview.mjs`, then open http://localhost:8789/.
//
// It is dev-only and changes nothing the site serves: scripts/ is never deployed. It sits in front of the local
// `wrangler dev` (port 8787, started here if it isn't running) and passes every request through, adding the session
// cookie of a made-up account, wizard-preview@example.org, that it signs in in the LOCAL DIRECTORY database. The
// wizard runs against the real local Worker, on a throwaway server /wizprev owned by that account.
//
// The step is whatever the address says: /new?step=1 to /new?step=5, typed in the address bar or picked in the
// wizard's own step list (every step there is clickable in the preview). To get there it bends what the page is told,
// never the database: on step 1 the page is sent without the cookie, so it's signed out; on step 2 the account is
// said to have no servers, so the name form shows; on steps 3 to 5 /wizprev is said to be at that step, so the step
// list is ticked as it would be for a real owner there. Moving on with a step's Next button counts too. A bar at the
// bottom of /new has the same five steps, "Ready dialog" (the one shown on first finishing setup) and "Fresh server", which throws /wizprev away and makes it again (so step 4
// makes its first key, as it does for a real new server). The bar is put in by this script only; public/ is untouched.

import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PORT = 8789;
const UPSTREAM = 'http://localhost:8787';
const EMAIL = 'wizard-preview@example.org';
const SLUG = 'wizprev';

const b64url = (buf) => buf.toString('base64url');
const sql = (command) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'mcstats-directory', '--local', '--json', '--command', command], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });

// Is the local Worker up? If not, start it (its output goes to this script's).
async function upstreamUp() {
  try { await fetch(`${UPSTREAM}/robots.txt`); return true; } catch { return false; }
}
if (!(await upstreamUp())) {
  console.log('Starting wrangler dev on port 8787…');
  const child = spawn('npx', ['wrangler', 'dev', '--test-scheduled', '--port', '8787'], { cwd: ROOT, stdio: 'inherit' });
  process.on('exit', () => child.kill());
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { child.kill(); process.exit(0); });
  for (let i = 0; i < 120 && !(await upstreamUp()); i++) await new Promise((r) => setTimeout(r, 500));
}

// A fresh session for the preview account, in the local database only (the account is made if it isn't there).
const token = b64url(randomBytes(32));
const now = Math.floor(Date.now() / 1000);
sql(`INSERT INTO accounts (id, email, created_at) VALUES ('${b64url(randomBytes(12))}', '${EMAIL}', ${now}) ON CONFLICT(email) DO NOTHING;`
  + ` INSERT INTO sessions (token_hash, account_id, created_at, expires_at) SELECT '${createHash('sha256').update(token).digest('hex')}', id, ${now}, ${now + 30 * 86400} FROM accounts WHERE email = '${EMAIL}';`);
const COOKIE = `__Host-mcs=${token}`;

// Calls the local Worker's API as the preview account.
const api = (path, body) => fetch(UPSTREAM + path, {
  method: body === undefined ? 'GET' : 'POST',
  headers: { Cookie: COOKIE, Origin: UPSTREAM, Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

// Makes /wizprev for the preview account if it doesn't have it (public, so there's no password to choose).
async function ensureServer() {
  const me = await api('/api/site/me');
  if (me.body.servers?.some((s) => s.slug === SLUG)) return;
  const made = await api('/api/site/servers', { name: 'Wizard Preview', slug: SLUG, visibility: 'public', fresh: true });
  if (made.status !== 200) throw new Error(`Couldn’t make /${SLUG}: ${made.status} ${JSON.stringify(made.body)}`);
}
await ensureServer();

// The step the page is shown at (set when /new loads, and by a step's Next button), 1 to 5.
let view = 3;

// What the page is told about /wizprev: its step is the one being previewed, and on step 2 there are no servers.
function bend(path, data) {
  if (path === '/api/site/me' && view === 2) return { ...data, servers: [] };
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      if (x.slug === SLUG && 'step' in x) x.step = view;
      Object.values(x).forEach(walk);
    }
  };
  walk(data);
  return data;
}

// The bar added to /new, and every step in the wizard's own list made a link to that step.
const BAR = `
<div id="wizprev-bar" style="position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:9999;display:flex;gap:6px;align-items:center;padding:6px 8px;background:#111;color:#eee;border:1px solid #444;border-radius:2px;font:13px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.4)">
  <span style="opacity:.7;margin-right:4px">Preview step:</span>
  <button data-step="1">1</button><button data-step="2">2</button><button data-step="3">3</button><button data-step="4">4</button><button data-step="5">5</button>
  <button data-ready>Ready dialog</button>
  <button data-fresh style="margin-left:6px">Fresh server</button>
</div>
<style>#wizprev-bar button{font:inherit;background:#2a2a2a;color:#eee;border:1px solid #555;border-radius:2px;padding:4px 10px;cursor:pointer}#wizprev-bar button:hover{background:#3a3a3a}#wizprev-bar button.on{background:#eee;color:#111}.wiz-steps .wiz-step{cursor:pointer}</style>
<script>
  const go = (n) => location.assign('/new?server=${SLUG}&step=' + n);
  const bar = document.getElementById('wizprev-bar');
  const mark = () => { const n = new URLSearchParams(location.search).get('step'); bar.querySelectorAll('[data-step]').forEach((b) => b.classList.toggle('on', b.dataset.step === n)); };
  mark();
  new MutationObserver(mark).observe(document.querySelector('main') || document.body, { childList: true, subtree: true });
  bar.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.step) return go(b.dataset.step);
    if ('ready' in b.dataset) return location.assign('/new?server=${SLUG}&step=4#ready');
    b.disabled = true;
    await fetch('/__wizprev/fresh', { method: 'POST' });
    go(3);
  });
  // Ready dialog: shown on moving to the last step for the first time, so this opens step 4 and moves on from it
  if (location.hash === '#ready') {
    history.replaceState(null, '', location.pathname + location.search);
    const t = setInterval(() => {
      const on = [...document.querySelectorAll('.wiz-panel .site-row button')].find((x) => !x.hidden && /^(Next|Skip for now)$/.test(x.textContent));
      if (on) { clearInterval(t); on.click(); }
    }, 100);
  }
  // the wizard's step list: any step, done or not yet, opens that step
  document.addEventListener('click', (e) => {
    const li = e.target.closest('.wiz-steps .wiz-step');
    if (!li) return;
    e.preventDefault();
    e.stopPropagation();
    go([...li.parentNode.children].indexOf(li) + 1);
  }, true);
</script>`;

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    // Fresh server: /wizprev thrown away and made again
    if (req.method === 'POST' && url.pathname === '/__wizprev/fresh') {
      const gone = await api(`/api/site/servers/${SLUG}/discard`, {});
      if (gone.status !== 200) console.log(`Couldn’t throw /${SLUG} away: ${JSON.stringify(gone.body)}`);
      await ensureServer();
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === '/new') view = Math.max(1, Math.min(5, Number(url.searchParams.get('step')) || 3));
    if (url.pathname === '/') {
      res.writeHead(302, { Location: `/new?server=${SLUG}&step=3` }).end();
      return;
    }
    // everything else goes to the local Worker, as the preview account
    const chunks = [];
    for await (const c of req) chunks.push(c);
    // a step's Next button: the page moves on, and so does what it's told
    if (req.method === 'POST' && url.pathname === `/api/site/servers/${SLUG}/step`) {
      try { view = Math.max(3, Math.min(5, Number(JSON.parse(Buffer.concat(chunks)).step) || view)); } catch { /* keep it */ }
    }
    const headers = { ...req.headers, host: 'localhost:8787' };
    if (view === 1) delete headers.cookie; // step 1: signed out
    else headers.cookie = COOKIE;
    if (headers.origin) headers.origin = UPSTREAM;
    delete headers['accept-encoding'];
    delete headers['if-none-match'];
    delete headers['if-modified-since'];
    const up = await fetch(UPSTREAM + req.url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, redirect: 'manual' });
    const out = {};
    up.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'set-cookie', 'transfer-encoding'].includes(k)) out[k] = v.replaceAll(UPSTREAM, `http://localhost:${PORT}`); });
    // never cached, so an edit to public/ shows on an ordinary reload
    out['cache-control'] = 'no-store';
    delete out.etag;
    delete out['last-modified'];
    let body = Buffer.from(await up.arrayBuffer());
    if (url.pathname.startsWith('/api/site/') && (up.headers.get('content-type') || '').includes('json')) {
      try { body = Buffer.from(JSON.stringify(bend(url.pathname, JSON.parse(body.toString('utf8'))))); } catch { /* not JSON after all */ }
    }
    if (url.pathname === '/new' && (up.headers.get('content-type') || '').includes('text/html')) {
      body = Buffer.from(body.toString('utf8').replace('</body>', `${BAR}</body>`));
    }
    res.writeHead(up.status, out).end(body);
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'text/plain' }).end(`wizard preview: ${e.message}`);
  }
}).listen(PORT, () => console.log(`Wizard preview: http://localhost:${PORT}/ (signed in as ${EMAIL}, server /${SLUG})`));
