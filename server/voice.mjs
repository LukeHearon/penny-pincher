// Voice recognition for sorting by voice. Runs a helper as a long-lived child process and passes
// requests to it. Two engines speak the same protocol (voice/penny-voice.cpp, voice/penny-cohere.cpp):
//   cohere   Cohere Transcribe 2 through transcribe.cpp (voice/build/penny-cohere). Preferred.
//   whisper  whisper.cpp (voice/build/penny-voice).
//   GET  /api/voice/status[?warm=1]  is voice available, which models are there (warm: start the helper)
//   POST /api/voice/recognize        {pcm: base64 16 kHz int16, phrases, lead?, reuse?, noEnd?, textOnly?, model?}
// Folders: transcribe.cpp (with voice/transcribe-scoring.patch) is $PENNY_TRANSCRIBE_DIR, else ../transcribe.cpp
// next to this project; its Cohere models are in $PENNY_COHERE_MODELS or its models/ folder. whisper.cpp is
// $PENNY_WHISPER_DIR, else ../whisper.cpp. The model chosen decides the engine.
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const voiceDir = path.join(root, 'voice');
const whisperDir = path.resolve(process.env.PENNY_WHISPER_DIR || path.join(root, '..', 'whisper.cpp'));
const whisperModels = path.join(whisperDir, 'models');
const WHISPER_FILE = /^ggml-[\w.-]+\.bin$/;
/** Preferred whisper models, best first: small.en is accurate and fast enough on a laptop. */
const WHISPER_PREFERRED = ['ggml-small.en.bin', 'ggml-base.en.bin', 'ggml-small.bin', 'ggml-large-v3-turbo.bin', 'ggml-medium.en.bin'];
/** Cohere Transcribe 2 (the older 03-2026 model is another architecture and can't score phrases). */
const COHERE_FILE = /^cohere-transcribe-2[\w.-]*\.gguf$/;

const mtime = (p) => fs.stat(p).then((s) => s.mtimeMs, () => 0);
const readText = (p) => fs.readFile(p, 'utf8').catch(() => '');

// ---------- Finding things ----------

/** A transcribe.cpp checkout that has transcribe_score_phrases: the one named by the environment, else a neighbour folder. */
async function findTranscribeDir() {
  const candidates = process.env.PENNY_TRANSCRIBE_DIR ? [process.env.PENNY_TRANSCRIBE_DIR] : [path.join(root, '..', 'transcribe.cpp'), path.join(root, '..', 'transcribe.cpp-scoring')];
  for (const c of candidates) {
    const dir = path.resolve(c);
    if ((await readText(path.join(dir, 'include', 'transcribe.h'))).includes('transcribe_score_phrases')) return dir;
  }
  return null;
}

/** Folders that may hold Cohere GGUF files, each directly or one folder deep. */
async function cohereModelDirs(tdir) {
  if (process.env.PENNY_COHERE_MODELS) return process.env.PENNY_COHERE_MODELS.split(path.delimiter).map((d) => path.resolve(d));
  const dirs = [tdir && path.join(tdir, 'models')];
  if (!process.env.PENNY_TRANSCRIBE_DIR) dirs.push(path.join(root, '..', 'transcribe.cpp', 'models'));
  return [...new Set(dirs.filter(Boolean).map((d) => path.resolve(d)))];
}

async function listCohereModels(tdir) {
  const out = new Map();
  for (const dir of await cohereModelDirs(tdir)) {
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const entries = e.isDirectory() ? (await fs.readdir(path.join(dir, e.name)).catch(() => [])).map((f) => [`${e.name}/${f}`, f]) : [[e.name, e.name]];
      for (const [rel, base] of entries) {
        if (!COHERE_FILE.test(base) || out.has(rel)) continue;
        const abs = path.join(dir, rel);
        const st = await fs.stat(abs).catch(() => null);
        if (st?.isFile() && st.size > 50e6) out.set(rel, { file: rel, path: abs, mb: Math.round(st.size / 1e6), engine: 'cohere' });
      }
    }
  }
  // Nano first (lightweight, and the best fit), then the smaller quantization.
  const rank = (m) => (m.file.includes('nano') ? 0 : 1) * 1000 + m.mb;
  return [...out.values()].sort((a, b) => rank(a) - rank(b));
}

async function listWhisperModels() {
  const out = [];
  for (const name of await fs.readdir(whisperModels).catch(() => [])) {
    if (!WHISPER_FILE.test(name) || name.startsWith('ggml-for-tests') || name.includes('silero')) continue;
    const st = await fs.stat(path.join(whisperModels, name)).catch(() => null);
    // Models under 10 MB are test stubs.
    if (st && st.size > 10e6) out.push({ file: name, path: path.join(whisperModels, name), mb: Math.round(st.size / 1e6), engine: 'whisper' });
  }
  const rank = (f) => {
    const i = WHISPER_PREFERRED.indexOf(f);
    return i < 0 ? WHISPER_PREFERRED.length : i;
  };
  return out.sort((a, b) => rank(a.file) - rank(b.file) || a.mb - b.mb);
}

// ---------- Engines ----------

const ENGINES = {
  whisper: {
    binary: path.join(voiceDir, 'build', 'penny-voice'),
    source: path.join(voiceDir, 'penny-voice.cpp'),
    build: path.join(voiceDir, 'build.sh'),
    args: (model) => [model.path, '4'],
    idleMs: 15 * 60 * 1000,
  },
  cohere: {
    binary: path.join(voiceDir, 'build', 'penny-cohere'),
    source: path.join(voiceDir, 'penny-cohere.cpp'),
    build: path.join(voiceDir, 'build-cohere.sh'),
    args: (model) => [model.path],
    // Loading takes several seconds, so keep it for a long quiet spell.
    idleMs: 60 * 60 * 1000,
  },
};

const building = {};
/** Builds an engine's helper when it's missing or older than its source. */
function ensureBinary(engine, env) {
  const e = ENGINES[engine];
  if (building[engine]) return building[engine];
  building[engine] = (async () => {
    if ((await mtime(e.binary)) >= (await mtime(e.source))) return;
    await new Promise((resolve, reject) =>
      execFile('sh', [e.build], { env: { ...process.env, ...env } }, (err, _out, stderr) =>
        err ? reject(new Error(`Couldn't build the voice helper: ${String(stderr || err.message).trim().split('\n').slice(-3).join(' ')}`)) : resolve(),
      ),
    );
  })().finally(() => {
    building[engine] = null;
  });
  return building[engine];
}

/** One running helper: requests go to it one at a time. */
function startHelper(model) {
  const e = ENGINES[model.engine];
  const child = spawn(e.binary, e.args(model), { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const waiting = [];
  let ready;
  const readyP = new Promise((resolve, reject) => (ready = { resolve, reject }));
  readyP.catch(() => {});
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
  const fail = (err) => {
    if (!gotReady) ready.reject(err);
    for (const w of waiting.splice(0)) w.reject(err);
  };
  child.on('exit', (code) => fail(new Error(`voice helper stopped (${code})`)));
  child.on('error', fail);
  const startTimer = setTimeout(() => fail(new Error('voice helper did not start in time')), 180_000);
  startTimer.unref?.();
  readyP.finally(() => clearTimeout(startTimer)).catch(() => {});
  let chain = readyP;
  return {
    model,
    child,
    ready: readyP,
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
}

/** How long a model that failed to run is left alone before it is tried again. */
const RETRY_MS = 5 * 60 * 1000;

export function createVoiceApi() {
  let helper = null;
  let idle = null;
  /** model file -> { until, message }: a model that failed to run is left alone for a while. */
  const failed = new Map();
  let cached = null;

  /** Models that can run now, best first, and the reasons the others can't. Looked up at most every 5 s. */
  async function inventory() {
    if (cached && Date.now() - cached.at < 5000) return cached.value;
    const value = await scan();
    cached = { at: Date.now(), value };
    return value;
  }

  async function scan() {
    const tdir = await findTranscribeDir();
    const cohere = tdir ? await listCohereModels(tdir) : [];
    const whisperBuilt = (await mtime(path.join(whisperDir, 'build', 'src', 'libwhisper.dylib'))) || (await mtime(path.join(whisperDir, 'build', 'src', 'libwhisper.so')));
    const whisper = whisperBuilt ? await listWhisperModels() : [];
    const reasons = [];
    if (!cohere.length) reasons.push(tdir ? `no Cohere Transcribe 2 model (.gguf) in ${(await cohereModelDirs(tdir)).join(' or ')}` : 'no transcribe.cpp with scoring found (see voice/build-cohere.sh)');
    if (!whisper.length) reasons.push(!(await mtime(whisperDir)) ? `whisper.cpp not found at ${whisperDir}` : `whisper.cpp in ${whisperDir} is not built or has no model`);
    return { tdir, models: [...cohere, ...whisper], reasons, cohereMissing: cohere.length ? null : reasons[0] };
  }

  async function getHelper(model, tdir) {
    if (helper && (helper.model.file !== model.file || !helper.alive())) {
      helper.child.kill();
      helper = null;
    }
    if (!helper) {
      await ensureBinary(model.engine, model.engine === 'cohere' ? { PENNY_TRANSCRIBE_DIR: tdir } : { PENNY_WHISPER_DIR: whisperDir });
      helper = startHelper(model);
    }
    clearTimeout(idle);
    idle = setTimeout(() => {
      helper?.child.kill();
      helper = null;
    }, ENGINES[model.engine].idleMs);
    idle.unref?.();
    return helper;
  }

  /** The model asked for if it exists, else the best one. */
  function pick(models, wanted) {
    return models.find((m) => m.file === wanted) ?? models[0];
  }

  async function status({ warm = false, model: wanted } = {}) {
    const inv = await inventory();
    const models = inv.models.map(({ file, mb, engine }) => ({ file, mb, engine }));
    const chosen = pick(inv.models, wanted);
    const reason = chosen ? null : `Voice needs a speech model: ${inv.reasons.join('; ')}`;
    if (warm && chosen) void getHelper(chosen, inv.tdir).catch(() => {});
    return {
      available: !!chosen,
      reason,
      models,
      engine: chosen?.engine ?? null,
      whisperDir,
      transcribeDir: inv.tdir,
      running: helper?.alive() ? helper.model.file : null,
      // Why Cohere isn't being used, for the settings panel: not set up, or a model that failed to run.
      cohereNote: [...failed].filter(([, f]) => f.until > Date.now()).map(([file, f]) => `${file}: ${f.message}`)[0] ?? (inv.models.some((m) => m.engine === 'cohere') ? null : `Cohere isn't set up: ${inv.cohereMissing} (see the README, Voice)`),
    };
  }

  async function recognize(body) {
    const inv = await inventory();
    const asked = body.model && inv.models.some((m) => m.file === body.model);
    // Models that just failed to run wait a while, unless one was asked for by name.
    const usable = asked ? inv.models : inv.models.filter((m) => (failed.get(m.file)?.until ?? 0) < Date.now());
    const model = pick(usable.length ? usable : inv.models, body.model);
    if (!model) throw Object.assign(new Error('No speech model available'), { status: 503 });
    const seconds = body.pcm ? (body.pcm.length * 3) / 4 / 32000 : 0;
    const req = {
      id: Date.now(),
      pcm: body.reuse ? '' : String(body.pcm || ''),
      phrases: Array.isArray(body.phrases) ? body.phrases.map(String).slice(0, 2000) : [],
      lead: typeof body.lead === 'string' ? body.lead.slice(0, 300) : '',
      reuse: !!body.reuse,
      noEnd: !!body.noEnd,
      textOnly: !!body.textOnly,
      ...(typeof body.prune === 'number' ? { prune: body.prune } : {}),
      // Whisper only: a short clip doesn't need its whole 30 s window (~7.7 s is faster and works better),
      // and a token cap stops its repetition loops on short clips.
      audioCtx: seconds <= 7 ? 384 : 0,
      maxTokens: Math.min(64, Math.ceil(seconds * 6) + 8),
    };
    // A helper that can't start or dies (a model that won't load, a failed build) falls back to the other
    // engine, unless a model was asked for by name. A request the helper refused ("audio too short") doesn't.
    const order = asked ? [model] : [model, ...usable.filter((m) => m.engine !== model.engine).slice(0, 1)];
    let failure;
    for (const m of order) {
      let res;
      try {
        res = await (await getHelper(m, inv.tdir)).ask(req);
      } catch (e) {
        failure = e;
        failed.set(m.file, { until: Date.now() + RETRY_MS, message: String(e.message || e).slice(0, 200) });
        helper?.child.kill();
        helper = null;
        continue;
      }
      if (res.error) throw new Error(res.error);
      return { ...res, model: m.file, engine: m.engine };
    }
    throw failure;
  }

  return { status, recognize };
}
