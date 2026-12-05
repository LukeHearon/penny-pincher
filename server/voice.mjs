// Voice recognition for sorting by voice. Runs voice/build/penny-voice (built against a local
// whisper.cpp checkout) as a long-lived child process, one per model, and passes requests to it.
//   GET  /api/voice/status     is voice available, which models are there
//   POST /api/voice/recognize  {pcm: base64 16 kHz int16, phrases, prompt?, lead?, reuse?, model?}
// whisper.cpp is found at $PENNY_WHISPER_DIR, else ../whisper.cpp next to this project.
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const whisperDir = path.resolve(process.env.PENNY_WHISPER_DIR || path.join(root, '..', 'whisper.cpp'));
const modelsDir = path.join(whisperDir, 'models');
const source = path.join(root, 'voice', 'penny-voice.cpp');
const binary = path.join(root, 'voice', 'build', 'penny-voice');
const MODEL_FILE = /^ggml-[\w.-]+\.bin$/;
/** Preferred models, best first: small.en is accurate and fast enough on a laptop. */
const PREFERRED = ['ggml-small.en.bin', 'ggml-base.en.bin', 'ggml-small.bin', 'ggml-large-v3-turbo.bin', 'ggml-medium.en.bin'];
const IDLE_MS = 15 * 60 * 1000;

const mtime = (p) => fs.stat(p).then((s) => s.mtimeMs, () => 0);

async function listModels() {
  const names = await fs.readdir(modelsDir).catch(() => []);
  const out = [];
  for (const name of names) {
    if (!MODEL_FILE.test(name) || name.startsWith('ggml-for-tests') || name.includes('silero')) continue;
    const st = await fs.stat(path.join(modelsDir, name)).catch(() => null);
    // Models under 10 MB are test stubs.
    if (st && st.size > 10e6) out.push({ file: name, mb: Math.round(st.size / 1e6) });
  }
  const rank = (f) => {
    const i = PREFERRED.indexOf(f);
    return i < 0 ? PREFERRED.length : i;
  };
  return out.sort((a, b) => rank(a.file) - rank(b.file) || a.mb - b.mb);
}

let building = null;
/** Builds the helper when it's missing or older than its source. */
function ensureBinary() {
  if (building) return building;
  building = (async () => {
    if ((await mtime(binary)) >= (await mtime(source))) return;
    await new Promise((resolve, reject) =>
      execFile('sh', [path.join(root, 'voice', 'build.sh')], { env: { ...process.env, PENNY_WHISPER_DIR: whisperDir } }, (err, _out, stderr) =>
        err ? reject(new Error(`Couldn't build the voice helper: ${String(stderr || err.message).trim().split('\n').slice(-3).join(' ')}`)) : resolve(),
      ),
    );
  })().finally(() => {
    building = null;
  });
  return building;
}

/** One running helper: requests go to it one at a time. */
function startHelper(model) {
  const child = spawn(binary, [path.join(modelsDir, model), '4'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const waiting = [];
  let ready;
  const readyP = new Promise((resolve, reject) => (ready = { resolve, reject }));
  let gotReady = false;
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (!gotReady) {
        gotReady = true;
        if (msg.ready) ready.resolve();
        else ready.reject(new Error(msg.error || 'voice helper failed to start'));
      } else waiting.shift()?.resolve(msg);
    }
  });
  child.stderr.on('data', () => {});
  const fail = (e) => {
    if (!gotReady) ready.reject(e);
    for (const w of waiting.splice(0)) w.reject(e);
  };
  child.on('exit', (code) => fail(new Error(`voice helper stopped (${code})`)));
  child.on('error', fail);
  let chain = readyP;
  const h = {
    model,
    child,
    alive: () => child.exitCode === null && !child.killed,
    ask(req) {
      const run = chain.then(
        () =>
          new Promise((resolve, reject) => {
            waiting.push({ resolve, reject });
            child.stdin.write(`${JSON.stringify(req)}\n`);
          }),
      );
      chain = run.catch(() => {});
      return run;
    },
  };
  return h;
}

export function createVoiceApi() {
  let helper = null;
  let idle = null;

  async function getHelper(model) {
    if (helper && (helper.model !== model || !helper.alive())) {
      helper.child.kill();
      helper = null;
    }
    if (!helper) {
      await ensureBinary();
      helper = startHelper(model);
    }
    clearTimeout(idle);
    idle = setTimeout(() => {
      helper?.child.kill();
      helper = null;
    }, IDLE_MS);
    idle.unref?.();
    return helper;
  }

  async function status() {
    const models = await listModels();
    const built = (await mtime(path.join(whisperDir, 'build', 'src', 'libwhisper.dylib'))) || (await mtime(path.join(whisperDir, 'build', 'src', 'libwhisper.so')));
    let reason = null;
    if (!(await mtime(whisperDir))) reason = `whisper.cpp not found at ${whisperDir} (set PENNY_WHISPER_DIR)`;
    else if (!built) reason = `whisper.cpp in ${whisperDir} is not built`;
    else if (!models.length) reason = `No models in ${modelsDir} (run models/download-ggml-model.sh small.en)`;
    return { available: !reason, reason, models, whisperDir, running: helper?.alive() ? helper.model : null };
  }

  async function recognize(body) {
    const models = await listModels();
    const model = body.model && MODEL_FILE.test(body.model) && models.some((m) => m.file === body.model) ? body.model : models[0]?.file;
    if (!model) throw Object.assign(new Error('No whisper model available'), { status: 503 });
    const h = await getHelper(model);
    const seconds = body.pcm ? (body.pcm.length * 3) / 4 / 32000 : 0;
    const req = {
      id: Date.now(),
      pcm: body.reuse ? '' : String(body.pcm || ''),
      phrases: Array.isArray(body.phrases) ? body.phrases.map(String).slice(0, 2000) : [],
      prompt: typeof body.prompt === 'string' ? body.prompt.slice(0, 600) : '',
      lead: typeof body.lead === 'string' ? body.lead.slice(0, 300) : '',
      reuse: !!body.reuse,
      ...(typeof body.prune === 'number' ? { prune: body.prune } : {}),
      // A short clip doesn't need whisper's whole 30 s window: ~7.7 s is faster and works better.
      audioCtx: seconds <= 7 ? 384 : 0,
      // Short clips can't hold many words; a cap stops whisper's repetition loops early.
      maxTokens: Math.min(64, Math.ceil(seconds * 6) + 8),
    };
    const res = await h.ask(req);
    if (res.error) throw new Error(res.error);
    return { ...res, model };
  }

  return { status, recognize };
}
