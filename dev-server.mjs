// Local server: the static page + the /api functions (same files Vercel runs) + a scan every minute.
// node dev-server.mjs   (port 3408; reads .env.local if present)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(root, '.env.local');
if (fs.existsSync(envFile)) for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const PORT = Number(process.env.PORT || 3408);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.css': 'text/css' };
const PUBLIC_DIRS = ['img', 'data'];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^a-z0-9-]/gi, '');
      const file = path.join(root, 'api', name + '.js');
      if (!fs.existsSync(file)) { res.statusCode = 404; return res.end('not found'); }
      const mod = await import(pathToFileURL(file).href);
      return await mod.default(req, res);
    }
    // only the page and its public folders are served (never lib/, api/, .state/, .env.local)
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const top = rel.split('/')[0];
    const allowed = rel === 'index.html' || rel === 'favicon.png' || rel === 'apple-touch-icon.png' || PUBLIC_DIRS.includes(top);
    const file = path.join(root, rel);
    if (!allowed || !file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('cache-control', 'no-cache');
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e); if (!res.headersSent) { res.statusCode = 500; res.end('error'); }
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`Prelisted on http://localhost:${PORT}`));

// the scanner, every minute
const { loadState, saveState } = await import('./lib/store.js');
const { scan } = await import('./lib/scan.js');
let busy = false;
async function tick() {
  if (busy) return; busy = true;
  try {
    const state = await loadState();
    const out = await scan(state, { budgetMs: 40000, maxWindows: 80, log: m => console.log('[signal]', m) });
    await saveState(state);
    console.log(`[scan] ${new Date().toISOString()} blocks ${out.blocks} · mints ${out.mints} · listed ${out.listed} · pools ${out.pools} · lastBlock ${state.lastBlock}/${state.head}${out.errors.length ? ' · ' + out.errors.join(' | ') : ''}`);
  } catch (e) { console.error('[scan] failed', e.message); }
  busy = false;
}
if (!process.env.NO_SCAN) { tick(); setInterval(tick, 60_000); }
