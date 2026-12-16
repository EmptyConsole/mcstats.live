// A preview of the /new wizard's later steps (Install the mod, Connect the mod, Share and finish) on a developer's
// machine, without signing in or filling in the first two steps. Run it with the launch config "wizard-preview"
// (.claude/launch.json) or `node scripts/wizard-preview.mjs`, then open http://localhost:8789/.
//
// It is dev-only and changes nothing the site serves: scripts/ is never deployed. It sits in front of the local
// `wrangler dev` (port 8787, started here if it isn't running) and passes every request through, adding the session
// cookie of a made-up account, wizard-preview@example.org, that it signs in in the LOCAL DIRECTORY database. The
// wizard runs against the real local Worker, on a throwaway server /wizprev owned by that account. On /new it adds a
// small bar at the bottom of the page: buttons for steps 3, 4 and 5, and "Fresh server", which throws /wizprev away and
// makes it again (so step 4 makes its first key, as it does for a real new server). The bar is put in by this script
// only; public/ is untouched.

import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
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

// The bar added to /new: jump to a step (raising the server's stored step first, since /new won't open a step past
// it) or start over with a fresh server.
const BAR = `
<div id="wizprev-bar" style="position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:9999;display:flex;gap:6px;align-items:center;padding:6px 8px;background:#111;color:#eee;border:1px solid #444;border-radius:2px;font:13px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.4)">
  <span style="opacity:.7;margin-right:4px">Preview:</span>
  <button data-step="3">Step 3</button><button data-step="4">Step 4</button><button data-step="5">Step 5</button>
  <button data-fresh style="margin-left:6px">Fresh server</button>
</div>
<style>#wizprev-bar button{font:inherit;background:#2a2a2a;color:#eee;border:1px solid #555;border-radius:2px;padding:4px 10px;cursor:pointer}#wizprev-bar button:hover{background:#3a3a3a}</style>
<script>
  document.getElementById('wizprev-bar').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    b.disabled = true;
    const step = b.dataset.step;
    await fetch('/__wizprev/' + (step ? 'step/' + step : 'fresh'), { method: 'POST' });
    location.assign('/new?server=${SLUG}' + (step ? '&step=' + step : ''));
  });
</script>`;

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    // the bar's own actions
    if (req.method === 'POST' && url.pathname.startsWith('/__wizprev/')) {
      const [, , what, n] = url.pathname.split('/');
      if (what === 'step') await api(`/api/site/servers/${SLUG}/step`, { step: Number(n) });
      if (what === 'fresh') {
        const gone = await api(`/api/site/servers/${SLUG}/discard`, {});
        if (gone.status !== 200) console.log(`Couldn’t throw /${SLUG} away: ${JSON.stringify(gone.body)}`);
        await ensureServer();
      }
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === '/') {
      res.writeHead(302, { Location: `/new?server=${SLUG}&step=3` }).end();
      return;
    }
    // everything else goes to the local Worker, as the preview account
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = { ...req.headers, cookie: COOKIE, host: 'localhost:8787' };
    if (headers.origin) headers.origin = UPSTREAM;
    delete headers['accept-encoding'];
    const up = await fetch(UPSTREAM + req.url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, redirect: 'manual' });
    const out = {};
    up.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'set-cookie', 'transfer-encoding'].includes(k)) out[k] = v.replaceAll(UPSTREAM, `http://localhost:${PORT}`); });
    let body = Buffer.from(await up.arrayBuffer());
    if (url.pathname === '/new' && (up.headers.get('content-type') || '').includes('text/html')) {
      body = Buffer.from(body.toString('utf8').replace('</body>', `${BAR}</body>`));
    }
    res.writeHead(up.status, out).end(body);
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'text/plain' }).end(`wizard preview: ${e.message}`);
  }
}).listen(PORT, () => console.log(`Wizard preview: http://localhost:${PORT}/ (signed in as ${EMAIL}, server /${SLUG})`));
