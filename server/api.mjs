// Small file API used by both `npm start` (server/index.mjs) and `npm run dev` (Vite plugin).
// The app keeps all of its logic in the browser (src/lib/storage.ts); this only moves text files in
// and out of the data folder, plus the voice helper and a few settings for this computer.
//
//   GET    /api/local                  this computer's settings, its name, the data folder, whether
//                                       it's a test folder (PENNY_DATA_DIR)
//   PUT    /api/local                  change settings
//   GET    /api/fs/list?path=          entries of a folder in the data folder
//   GET    /api/fs/read?path=          a file's text (404 if missing)
//   PUT    /api/fs/write?path=         write a file (body = text)
//   POST   /api/fs/move?from=&to=      move a file
//   DELETE /api/fs/remove?path=        delete a file
//
// The server only listens on localhost. On top of that every request must carry `x-penny: 1` and a
// localhost Host header, so a web page from another site can't read or write the files.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createVoiceApi } from './voice.mjs';

const MAX_BODY = 25 * 1024 * 1024;

/** The port of the real app (the Tools launcher opens it) and the default for a test data folder. */
export const APP_PORT = 5190;
export const TEST_PORT = 5191;

/**
 * The port to listen on. A server with PENNY_DATA_DIR never takes the app's port: a browser tab
 * left open on the app would then read and write the test folder without any sign of it.
 * @param {Record<string, string | undefined>} env
 */
export function serverPort(env) {
  const asked = Number(env.PORT) || 0;
  if (!env.PENNY_DATA_DIR) return asked || APP_PORT;
  if (asked === APP_PORT) {
    throw new Error(`Port ${APP_PORT} belongs to the real app. With PENNY_DATA_DIR, use another port (the default is ${TEST_PORT}).`);
  }
  return asked || TEST_PORT;
}
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.localhost)(:\d+)?$/i;

/**
 * @param {{ projectDir: string, envDataDir?: string }} opts
 *   envDataDir (PENNY_DATA_DIR) is the data folder; otherwise it's data/ in the project.
 *   With PENNY_DATA_DIR, this computer's settings live in that folder too, so a test folder
 *   gets its own device id and sync settings and never touches the real ones.
 */
export function createApi({ projectDir, envDataDir }) {
  const configFile = envDataDir ? path.join(path.resolve(envDataDir), '.penny-local.json') : path.join(projectDir, '.penny-local.json');
  const voice = createVoiceApi();

  async function readConfig() {
    try {
      return JSON.parse(await fs.readFile(configFile, 'utf8'));
    } catch {
      return {};
    }
  }
  async function writeConfig(config) {
    await fs.mkdir(path.dirname(configFile), { recursive: true });
    await fs.writeFile(configFile, JSON.stringify(config, null, 1));
  }
  const dataDir = envDataDir ? path.resolve(envDataDir) : path.join(projectDir, 'data');
  async function info() {
    return { config: await readConfig(), host: os.hostname(), dataDir, testData: !!envDataDir };
  }

  /** An absolute path inside the root folder, or an error. */
  function inside(root, rel) {
    const clean = String(rel ?? '').replace(/\\/g, '/');
    if (clean.split('/').some((p) => p === '..') || path.isAbsolute(clean)) throw Object.assign(new Error('Bad path'), { status: 400 });
    const full = path.resolve(root, clean);
    if (full !== root && !full.startsWith(root + path.sep)) throw Object.assign(new Error('Bad path'), { status: 400 });
    return full;
  }

  async function writeFile(full, text) {
    await fs.mkdir(path.dirname(full), { recursive: true });
    const tmp = path.join(path.dirname(full), `.${path.basename(full)}.${process.pid}.tmp`);
    await fs.writeFile(tmp, text);
    await fs.rename(tmp, full);
  }

  function readBody(req) {
    if (typeof req.bodyText === 'string') return Promise.resolve(req.bodyText);
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error('Body too large'), { status: 413 }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  function send(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  async function fsRoute(op, url, req, res) {
    const q = (k) => inside(dataDir, url.searchParams.get(k));
    if (op === 'list' && req.method === 'GET') {
      const dir = q('path');
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch((e) => {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return [];
        throw e;
      });
      const out = [];
      for (const e of entries) {
        if (e.name.endsWith('.tmp')) continue;
        const st = await fs.stat(path.join(dir, e.name)).catch(() => null);
        if (st) out.push({ name: e.name, dir: st.isDirectory(), size: st.size, mtime: Math.round(st.mtimeMs) });
      }
      return send(res, 200, out);
    }
    if (op === 'read' && req.method === 'GET') {
      try {
        const text = await fs.readFile(q('path'), 'utf8');
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(text);
      } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'EISDIR') return send(res, 404, { error: 'Not found' });
        throw e;
      }
    }
    if (op === 'write' && req.method === 'PUT') {
      await writeFile(q('path'), await readBody(req));
      return send(res, 200, { ok: true });
    }
    if (op === 'move' && req.method === 'POST') {
      const to = q('to');
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.rename(q('from'), to);
      return send(res, 200, { ok: true });
    }
    if (op === 'remove' && req.method === 'DELETE') {
      await fs.rm(q('path'), { force: true });
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Not found' });
  }

  return async function handle(req, res, next) {
    const url = new URL(req.url || '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return next ? next() : send(res, 404, { error: 'Not found' });
    try {
      if (!LOCAL_HOST.test(req.headers.host || '') || req.headers['x-penny'] !== '1') return send(res, 403, { error: 'Forbidden' });
      const route = url.pathname.slice(5);
      if (route === 'voice/status' && req.method === 'GET') return send(res, 200, await voice.status({ warm: url.searchParams.get('warm') === '1', model: url.searchParams.get('model') || undefined }));
      if (route === 'voice/recognize' && req.method === 'POST') {
        return send(res, 200, await voice.recognize(JSON.parse(await readBody(req))));
      }
      if (route === 'local' && req.method === 'GET') return send(res, 200, await info());
      if (route === 'local' && req.method === 'PUT') {
        const patch = JSON.parse(await readBody(req));
        const config = { ...(await readConfig()) };
        for (const k of ['device', 'lastOpened', 'sync', 'amazon']) {
          if (!(k in patch)) continue;
          if (patch[k] === null) delete config[k];
          else if (typeof patch[k] === 'string' || (typeof patch[k] === 'object' && !Array.isArray(patch[k]))) config[k] = patch[k];
        }
        await writeConfig(config);
        return send(res, 200, await info());
      }
      const fsMatch = route.match(/^fs\/(\w+)$/);
      if (fsMatch) return await fsRoute(fsMatch[1], url, req, res);
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      console.error('[penny-pincher api]', e);
      return send(res, e.status || 500, { error: String(e.message || e) });
    }
  };
}
