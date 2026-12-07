// Quick recorder for voice test clips. Run: node voice/recorder/server.mjs, then open
// http://localhost:5195/. The page cues phrases; each clip is saved as a 16 kHz mono WAV in
// voice/recordings/<session>/ with a manifest.json that says what each clip should do.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '..', 'recordings');
const PORT = Number(process.env.PORT) || 5195;
const SAFE = /^[\w.-]{1,120}$/;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(await fs.readFile(path.join(here, 'index.html')));
    }
    if (req.method === 'POST' && url.pathname === '/save') {
      // A custom header makes a cross-site page ask permission first, which it won't get.
      if (req.headers['x-recorder'] !== '1') throw Object.assign(new Error('forbidden'), { status: 403 });
      const session = url.searchParams.get('session') || '';
      const file = url.searchParams.get('file') || '';
      if (!SAFE.test(session) || session.startsWith('.') || !SAFE.test(file) || !file.endsWith('.wav')) {
        throw Object.assign(new Error('bad name'), { status: 400 });
      }
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 20e6) throw Object.assign(new Error('too big'), { status: 413 });
        chunks.push(c);
      }
      const dir = path.join(out, session);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, file), Buffer.concat(chunks));
      // The manifest is one entry per file; recording a cue again replaces its entry.
      const mpath = path.join(dir, 'manifest.json');
      let manifest = [];
      try {
        manifest = JSON.parse(await fs.readFile(mpath, 'utf8'));
      } catch {}
      let meta = {};
      try {
        meta = JSON.parse(decodeURIComponent(String(req.headers['x-meta'] || '{}')));
      } catch {}
      manifest = manifest.filter((m) => m.file !== file);
      manifest.push({ file, ...meta, seconds: Math.round(((size - 44) / 32000) * 100) / 100 });
      manifest.sort((a, b) => a.file.localeCompare(b.file));
      await fs.writeFile(mpath, JSON.stringify(manifest, null, 2));
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, dir }));
    }
    res.writeHead(404).end('not found');
  } catch (e) {
    res.writeHead(e.status || 500, { 'content-type': 'text/plain' }).end(String(e.message || e));
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Recorder: http://localhost:${PORT}/   clips go to ${out}`));
