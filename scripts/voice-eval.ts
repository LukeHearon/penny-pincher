// Voice evaluation: runs recorded clips (npm run recorder) through the app's real decision code
// (src/lib/voice.ts) with each engine's replies from a local server, and counts what the app would do.
//   npm run voice-eval -- voice/recordings/<session> [collect]
// "collect" (the default the first time) asks the server and saves the replies; without it the saved
// replies are reused, so the temperature and bias grid below runs offline. To recalibrate Cohere,
// collect with PENNY_COHERE_TEMP=1 PENNY_COHERE_BIAS=0 and read the grid (T = temperature, shift = bias).
// Uses a throwaway data folder; the real budgets are never touched.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildPhrases, decide, findWake, voiceTargets } from '../src/lib/voice';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(process.argv[2] ?? '');
const port = process.env.PORT || '5304';
const collect = process.argv[3] === 'collect';
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const binNames: string[] = manifest.filter((m: any) => m.kind === 'bin name').map((m: any) => m.text);
const targets = voiceTargets(binNames.map((n) => ({ id: n, name: n, groupId: 'g', budget: 0, kind: 'spend' })) as any, true);
const WAKE = 'sort to';
const H = { 'x-penny': '1', 'content-type': 'application/json' };
const RAW = path.join(os.tmpdir(), 'penny-voice-eval-raw.json');
const MODELS: Record<string, string> = { whisper: 'ggml-small.en.bin', cohere: 'cohere-transcribe-2.0-nano/cohere-transcribe-2.0-nano-Q8_0.gguf' };

function expected(m: any, mode: 'push' | 'cont'): string | null | undefined {
  const e = m.expect;
  if (e.type === 'split') return undefined;
  if (mode === 'push') {
    if (e.type === 'sort' && !e.keyword) return e.bin;
    if (e.type === 'command') return m.text === 'sort to trash' ? undefined : `cmd:${e.command}`;
    return undefined;
  }
  if (e.type === 'sort') return e.keyword ? e.bin : null;
  if (e.type === 'command') return e.keyword || e.command !== 'trash' ? `cmd:${e.command}` : null;
  if (e.type === 'nothing') return null;
  return undefined;
}

type Raw = Record<string, Record<string, Record<string, { r1: any; r2?: any }>>>; // engine -> mode -> file -> replies

async function collectAll(): Promise<Raw> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-e2e-'));
  const server = spawn('node', [path.join(root, 'server', 'index.mjs')], { env: { ...process.env, PENNY_DATA_DIR: tmp, PORT: port }, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));
  const raw: Raw = {};
  try {
    const call = async (model: string, file: string, body: object) => {
      const wav = fs.readFileSync(path.join(dir, file));
      const r = await fetch(`http://127.0.0.1:${port}/api/voice/recognize`, { method: 'POST', headers: H, body: JSON.stringify({ model, pcm: wav.subarray(44).toString('base64'), ...body }), signal: AbortSignal.timeout(90000) });
      const j = await r.json();
      if (!r.ok) throw new Error(JSON.stringify(j));
      return j;
    };
    for (const [engine, model] of Object.entries(MODELS)) {
      raw[engine] = {};
      for (const mode of ['push', 'cont'] as const) {
        raw[engine][mode] = {};
        const wake = mode === 'cont' ? WAKE : undefined;
        const set = buildPhrases(targets, wake);
        for (const m of manifest) {
          if (expected(m, mode) === undefined) continue;
          const r1 = await call(model, m.file, { phrases: set.phrases });
          const w = wake ? findWake(r1.text, wake) : null;
          const r2 = w && !w.end && w.lead ? await call(model, m.file, { phrases: set.phrases, lead: w.lead }) : undefined;
          raw[engine][mode][m.file] = { r1, r2 };
        }
        console.error(engine, mode, 'collected');
      }
    }
  } finally {
    server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  fs.writeFileSync(RAW, JSON.stringify(raw));
  return raw;
}

const temper = (r: any, T: number, bias: number) => ({ ...r, scores: r.scores.map((s: number) => s / T + bias), textLogprob: r.textLogprob == null ? null : r.textLogprob / T });

function evaluate(raw: Raw, engine: string, mode: 'push' | 'cont', T: number, shift: number, notes?: string[]) {
  const wake = mode === 'cont' ? WAKE : undefined;
  const set = buildPhrases(targets, wake);
  let right = 0, wrong = 0, missed = 0, quiet = 0, falseTrig = 0;
  const posConf: number[] = [], negConf: number[] = [];
  for (const m of manifest) {
    const exp = expected(m, mode);
    const rec = raw[engine][mode][m.file];
    if (exp === undefined || !rec) continue;
    let r = temper(rec.r1, T, shift);
    let text: string = r.text;
    let words: string | null | undefined;
    let id: string | null = null;
    let conf = 0;
    const w = wake ? findWake(r.text, wake) : null;
    let armed = false;
    if (wake) {
      words = w ? w.after : null;
      if (w?.end) armed = true;
      else if (w) {
        text = w.tail;
        if (w.lead && rec.r2) r = temper(rec.r2, T, shift);
      }
    }
    if (!armed) {
      const prior = mode === 'push' ? 4 : wake ? 2 : 0;
      const d = decide({ ...r, text }, targets, set, { method: 'hybrid', minConfidence: 0.6, prior, words });
      id = d.id;
      conf = d.confidence;
    }
    (exp === null ? negConf : posConf).push(conf);
    if (exp === null) {
      if (id) { falseTrig++; notes?.push(`false trigger: "${m.text}" -> ${id} (${conf.toFixed(2)}) heard "${r.text}"`); } else quiet++;
    } else if (id === exp) right++;
    else if (id) { wrong++; notes?.push(`wrong: "${m.text}" -> ${id} heard "${r.text}"`); }
    else { missed++; notes?.push(`missed: "${m.text}" (conf ${conf.toFixed(2)}${armed ? ', armed' : ''}) heard "${r.text}"`); }
  }
  return { right, wrong, missed, quiet, falseTrig, posConf, negConf };
}

const raw: Raw = collect || !fs.existsSync(RAW) ? await collectAll() : JSON.parse(fs.readFileSync(RAW, 'utf8'));
const line = (name: string, T: number, shift: number) => {
  const a = evaluate(raw, name, 'push', T, shift), b = evaluate(raw, name, 'cont', T, shift);
  const bad = a.wrong + b.wrong + a.falseTrig + b.falseTrig;
  return { text: `${name} T=${T} shift=${shift}: push right ${a.right}/wrong ${a.wrong}/missed ${a.missed} | open right ${b.right}/wrong ${b.wrong}/missed ${b.missed}/false ${b.falseTrig} (nothing ${b.quiet + b.falseTrig})`, right: a.right + b.right, bad };
};
console.log(line('whisper', 1, 0).text);
console.log(line('cohere', 1, 0).text, '  <- as the app gets it');
console.log('--- cohere grid (right = both modes; bad = wrong bin + false triggers)');
const rows: { T: number; shift: number; right: number; bad: number; text: string }[] = [];
for (const T of [1, 2, 3, 4, 6, 8]) for (const shift of [0, 1, 2, 3, 4, 6, 8, 12]) rows.push({ T, shift, ...line('cohere', T, shift) });
rows.sort((x, y) => x.bad - y.bad || y.right - x.right);
for (const r of rows.slice(0, 14)) console.log(r.text);
console.log('--- margins (confidence of clips that should act: lowest 4; of clips that should not: highest 4), threshold 0.6');
for (const [T, shift] of [[2, 3], [3, 1], [3, 2], [4, 2], [4, 3], [3, 0]]) {
  const a = evaluate(raw, 'cohere', 'push', T, shift), b = evaluate(raw, 'cohere', 'cont', T, shift);
  const pos = [...a.posConf, ...b.posConf].sort((x, y) => x - y).slice(0, 4).map((x) => x.toFixed(2));
  const neg = [...b.negConf].sort((x, y) => y - x).slice(0, 4).map((x) => x.toFixed(2));
  console.log(`T=${T} shift=${shift}: act-low ${pos.join(' ')} | nothing-high ${neg.join(' ')}`);
}
const notes: string[] = [];
evaluate(raw, 'cohere', 'push', 3, 1, notes);
evaluate(raw, 'cohere', 'cont', 3, 1, notes);
console.log('cohere T=3 shift=1 misses:\n  ' + notes.join('\n  '));
const wn: string[] = [];
evaluate(raw, 'whisper', 'push', 1, 0, wn);
evaluate(raw, 'whisper', 'cont', 1, 0, wn);
console.log('whisper baseline:\n  ' + wn.join('\n  '));
process.exit(0);
