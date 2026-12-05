// Tiny JSON/file API used by both `npm start` (server/index.mjs) and `npm run dev` (Vite plugin).
// The data directory holds any number of budgets:
//   data/budgets.json                    list of budgets and the last one opened
//   data/budgets/<id>/state.json         bins, income, rules, assignments, manual transactions...
//   data/budgets/<id>/statements/*.csv   imported statement files, exactly as imported (re-read on every load)
//   data/budgets/<id>/statements/.trash  removed statements
//   data/budgets/<id>/backups/           one copy of state.json per day (last 30 kept)
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createVoiceApi } from './voice.mjs';

const STATEMENT_EXT = /\.(csv|tsv|txt)$/i;
const MAX_BODY = 25 * 1024 * 1024;

function createBudgetApi({ dataDir }) {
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
        if (!body || typeof body !== 'object' || ![2, 3].includes(body.version)) return send(res, 400, { error: 'Bad state' });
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

const ID = /^[\w-]{1,64}$/;

/** Router for all budgets: /api/budgets (list, create, last opened) and /api/b/<id>/... per budget. */
export function createApi({ dataDir }) {
  const indexFile = path.join(dataDir, 'budgets.json');
  const budgetsDir = path.join(dataDir, 'budgets');
  const apis = new Map();
  const voice = createVoiceApi();
  const apiFor = (id) => {
    if (!apis.has(id)) apis.set(id, createBudgetApi({ dataDir: path.join(budgetsDir, id) }));
    return apis.get(id);
  };

  async function readIndex() {
    try {
      return JSON.parse(await fs.readFile(indexFile, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    // First run with this layout: adopt a single-budget data folder from before, if there is one.
    const index = { budgets: [], lastOpened: null };
    const legacyState = path.join(dataDir, 'state.json');
    const legacyStatements = path.join(dataDir, 'statements');
    const has = async (p) => !!(await fs.stat(p).catch(() => null));
    if ((await has(legacyState)) || (await has(legacyStatements))) {
      const dir = path.join(budgetsDir, 'main');
      await fs.mkdir(dir, { recursive: true });
      for (const name of ['state.json', 'statements', 'backups']) {
        if (await has(path.join(dataDir, name))) await fs.rename(path.join(dataDir, name), path.join(dir, name));
      }
      let name = 'Budget';
      try {
        name = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8')).name || name;
      } catch {
        /* no state yet */
      }
      index.budgets.push({ id: 'main', name, createdAt: Date.now() });
      index.lastOpened = 'main';
    }
    await writeIndex(index);
    return index;
  }

  async function writeIndex(index) {
    await fs.mkdir(dataDir, { recursive: true });
    const tmp = `${indexFile}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(index, null, 1));
    await fs.rename(tmp, indexFile);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  function send(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  return async function handle(req, res, next) {
    const url = new URL(req.url || '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return next ? next() : send(res, 404, { error: 'Not found' });
    try {
      const route = url.pathname.slice(5);
      if (route === 'voice/status' && req.method === 'GET') return send(res, 200, await voice.status());
      if (route === 'voice/recognize' && req.method === 'POST') {
        return send(res, 200, await voice.recognize(JSON.parse(await readBody(req))));
      }
      if (route === 'budgets' && req.method === 'GET') {
        return send(res, 200, { ...(await readIndex()), dataDir });
      }
      if (route === 'budgets' && req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        if (!body?.state || ![2, 3].includes(body.state.version)) return send(res, 400, { error: 'Bad state' });
        const index = await readIndex();
        const id = `b-${Date.now().toString(36)}`;
        const name = String(body.state.name || 'Budget');
        await fs.mkdir(path.join(budgetsDir, id), { recursive: true });
        await fs.writeFile(path.join(budgetsDir, id, 'state.json'), JSON.stringify(body.state, null, 1));
        index.budgets.push({ id, name, createdAt: Date.now() });
        index.lastOpened = id;
        await writeIndex(index);
        return send(res, 200, { id });
      }
      if (route === 'budgets/last' && req.method === 'PUT') {
        const { id } = JSON.parse(await readBody(req));
        const index = await readIndex();
        if (!index.budgets.some((b) => b.id === id)) return send(res, 404, { error: 'No such budget' });
        index.lastOpened = id;
        await writeIndex(index);
        return send(res, 200, { ok: true });
      }
      const m = route.match(/^b\/([^/]+)(\/.*)$/);
      if (m && ID.test(m[1])) {
        const index = await readIndex();
        const entry = index.budgets.find((b) => b.id === m[1]);
        if (!entry) return send(res, 404, { error: 'No such budget' });
        const api = apiFor(m[1]);
        // Keep the budget list's name in step with the budget's own.
        if (m[2] === '/state' && req.method === 'PUT') {
          const text = await readBody(req);
          const name = (() => {
            try {
              return JSON.parse(text).name;
            } catch {
              return null;
            }
          })();
          if (name && name !== entry.name) {
            entry.name = name;
            await writeIndex(index);
          }
          req.url = `/api${m[2]}${url.search}`;
          return api(Object.assign(req, { bodyText: text }), res);
        }
        req.url = `/api${m[2]}${url.search}`;
        return api(req, res);
      }
      return send(res, 404, { error: 'Not found' });
    } catch (e) {
      console.error('[penny-pincher api]', e);
      return send(res, e.status || 500, { error: String(e.message || e) });
    }
  };
}
