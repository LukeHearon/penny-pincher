// `npm start`: builds the UI if it's missing or out of date, then serves it plus the data API.
// Port comes from $PORT (default 5190). Data lives in ./data; $PENNY_DATA_DIR uses another folder,
// and then the default port is 5191 and 5190 is refused (serverPort in api.mjs).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, serverPort } from './api.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const PORT = serverPort(process.env);

function newestMtime(p) {
  let newest = 0;
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st) return 0;
  if (!st.isDirectory()) return st.mtimeMs;
  for (const e of fs.readdirSync(p)) newest = Math.max(newest, newestMtime(path.join(p, e)));
  return newest;
}

async function ensureBuilt() {
  const built = fs.statSync(path.join(dist, 'index.html'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const sources = Math.max(
    ...['src', 'public', 'index.html', 'vite.config.ts', 'package.json'].map((p) => newestMtime(path.join(root, p))),
  );
  if (built >= sources && !process.argv.includes('--build')) return;
  console.log(built ? 'Sources changed, rebuilding UI…' : 'Building UI (first run)…');
  const { build } = await import('vite');
  await build({ root, logLevel: 'warn', configFile: path.join(root, 'vite.config.ts') });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

async function serveStatic(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(dist, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(dist)) {
    res.writeHead(403).end();
    return;
  }
  let target = file;
  let st = await fsp.stat(target).catch(() => null);
  if (!st || st.isDirectory()) {
    target = path.join(dist, 'index.html');
    st = await fsp.stat(target).catch(() => null);
  }
  if (!st) {
    res.writeHead(500, { 'content-type': 'text/plain' }).end('UI not built. Run `npm run build`.');
    return;
  }
  const ext = path.extname(target);
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': target.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(target).pipe(res);
}

await ensureBuilt();
const api = createApi({ projectDir: root, envDataDir: process.env.PENNY_DATA_DIR });
const handler = (req, res) => api(req, res, () => serveStatic(req, res));

// Only listen on loopback: this is personal finance data.
const servers = [];
await new Promise((resolve, reject) => {
  const s = http.createServer(handler);
  s.once('error', reject);
  s.listen(PORT, '127.0.0.1', resolve);
  servers.push(s);
});
const s6 = http.createServer(handler);
s6.once('error', () => {}); // no IPv6 loopback: fine
s6.listen(PORT, '::1');
servers.push(s6);

console.log(`Penny Pincher running at http://localhost:${PORT}/`);
const stop = () => {
  servers.forEach((s) => s.close());
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
