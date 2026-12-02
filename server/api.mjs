// Tiny JSON/file API used by both `npm start` (server/index.mjs) and `npm run dev` (Vite plugin).
// Everything lives under the data directory:
//   data/state.json         bins, budgets, rules, assignments, manual transactions...
//   data/statements/*.csv   imported statement files, exactly as imported (re-read on every load)
//   data/statements/.trash  removed statements
//   data/backups/           one copy of state.json per day (last 30 kept)
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const STATEMENT_EXT = /\.(csv|tsv|txt)$/i;
const MAX_BODY = 25 * 1024 * 1024;

export function createApi({ dataDir }) {
  const stmtDir = path.join(dataDir, 'statements');
  const trashDir = path.join(stmtDir, '.trash');
  const backupDir = path.join(dataDir, 'backups');
  const stateFile = path.join(dataDir, 'state.json');
  // Cheap and idempotent, so the folders come back even if someone deletes data/ while running.
  const ensure = () =>
    Promise.all([
      fs.mkdir(stmtDir, { recursive: true }),
      fs.mkdir(trashDir, { recursive: true }),
      fs.mkdir(backupDir, { recursive: true }),
    ]);

  async function listStatements() {
    await ensure();
    const names = (await fs.readdir(stmtDir, { withFileTypes: true }))
      .filter((d) => d.isFile() && !d.name.startsWith('.') && STATEMENT_EXT.test(d.name))
      .map((d) => d.name)
      .sort();
    return Promise.all(
      names.map(async (name) => {
        const p = path.join(stmtDir, name);
        const [text, st] = await Promise.all([fs.readFile(p, 'utf8'), fs.stat(p)]);
        return { name, text, size: st.size, mtime: Math.round(st.mtimeMs) };
      }),
    );
  }

  async function readState() {
    try {
      return JSON.parse(await fs.readFile(stateFile, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }

  async function writeState(json) {
    await ensure();
    // Daily backup of the previous state before overwriting.
    try {
      const day = new Date().toISOString().slice(0, 10);
      const backup = path.join(backupDir, `state-${day}.json`);
      await fs.access(backup).catch(async () => {
        await fs.copyFile(stateFile, backup).catch(() => {});
        const old = (await fs.readdir(backupDir)).filter((n) => n.startsWith('state-')).sort();
        for (const n of old.slice(0, Math.max(0, old.length - 30))) await fs.unlink(path.join(backupDir, n)).catch(() => {});
      });
    } catch {
      /* backups are best-effort */
    }
    const tmp = `${stateFile}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(json, null, 1));
    await fs.rename(tmp, stateFile);
  }

  function safeName(raw) {
    let name = path.basename(String(raw || 'statement.csv')).replace(/[^\w.\-() ]+/g, '_').trim();
    if (!name || name.startsWith('.')) name = `statement${name}`;
    if (!STATEMENT_EXT.test(name)) name += '.csv';
    return name;
  }

  const hash = (text) => crypto.createHash('sha1').update(text.replace(/\r\n/g, '\n').trim()).digest('hex');

  async function saveStatement(rawName, text) {
    await ensure();
    const existing = await listStatements();
    const h = hash(text);
    const same = existing.find((f) => hash(f.text) === h);
    if (same) return { name: same.name, existed: true };
    let name = safeName(rawName);
    const taken = new Set(existing.map((f) => f.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) {
      const ext = path.extname(name);
      const stem = name.slice(0, -ext.length);
      let i = 2;
      while (taken.has(`${stem} (${i})${ext}`.toLowerCase())) i++;
      name = `${stem} (${i})${ext}`;
    }
    await fs.writeFile(path.join(stmtDir, name), text);
    return { name, existed: false };
  }

  async function removeStatement(rawName) {
    await ensure();
    const name = path.basename(rawName);
    const from = path.join(stmtDir, name);
    await fs.rename(from, path.join(trashDir, `${Date.now()}-${name}`));
  }

  function readBody(req) {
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
    const json = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(json);
  }

  return async function handle(req, res, next) {
    const url = new URL(req.url || '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return next ? next() : send(res, 404, { error: 'Not found' });
    try {
      const route = url.pathname.slice(5);
      if (route === 'state' && req.method === 'GET') {
        const [state, statements] = await Promise.all([readState(), listStatements()]);
        return send(res, 200, { state, statements, dataDir });
      }
      if (route === 'state' && (req.method === 'PUT' || req.method === 'POST')) {
        const body = JSON.parse(await readBody(req));
        if (!body || typeof body !== 'object' || body.version !== 2) return send(res, 400, { error: 'Bad state' });
        await writeState(body);
        return send(res, 200, { ok: true });
      }
      if (route === 'statements' && req.method === 'GET') {
        return send(res, 200, { statements: await listStatements() });
      }
      if (route === 'statements' && req.method === 'POST') {
        const text = await readBody(req);
        if (!text.trim()) return send(res, 400, { error: 'Empty file' });
        return send(res, 200, await saveStatement(url.searchParams.get('name'), text));
      }
      if (route.startsWith('statements/') && req.method === 'DELETE') {
        await removeStatement(decodeURIComponent(route.slice('statements/'.length)));
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      console.error('[penny-pincher api]', e);
      return send(res, e.status || 500, { error: String(e.message || e) });
    }
  };
}
