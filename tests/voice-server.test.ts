// The voice server (server/voice.mjs) finds speech models and picks an engine. No helper is started.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let dir: string;
const env = { ...process.env };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-voice-'));
  vi.resetModules();
});
afterEach(() => {
  process.env = { ...env };
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A fake transcribe.cpp checkout (header with the scoring function) and a sparse model file of `mb` MB. */
function fakeCohere(models: Record<string, number>) {
  const t = path.join(dir, 'transcribe.cpp');
  fs.mkdirSync(path.join(t, 'include'), { recursive: true });
  fs.writeFileSync(path.join(t, 'include', 'transcribe.h'), 'int transcribe_score_phrases(void);');
  for (const [rel, mb] of Object.entries(models)) {
    const f = path.join(t, 'models', rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.closeSync(fs.openSync(f, 'w'));
    fs.truncateSync(f, mb * 1e6);
  }
  return t;
}

async function load(vars: Record<string, string>) {
  process.env.PENNY_WHISPER_DIR = path.join(dir, 'no-whisper');
  process.env.PENNY_TRANSCRIBE_DIR = path.join(dir, 'no-transcribe');
  delete process.env.PENNY_COHERE_MODELS;
  Object.assign(process.env, vars);
  // @ts-ignore -- plain ESM module
  const { createVoiceApi } = await import('../server/voice.mjs');
  return createVoiceApi() as { status: (o?: { warm?: boolean; model?: string }) => Promise<any> };
}

describe('voice status', () => {
  it('is unavailable, and says why, when there is no speech model', async () => {
    const api = await load({});
    const st = await api.status();
    expect(st.available).toBe(false);
    expect(st.engine).toBeNull();
    expect(st.reason).toMatch(/transcribe\.cpp/);
    expect(st.reason).toMatch(/whisper\.cpp/);
    expect(st.cohereNote).toMatch(/isn't set up/);
  });

  it('lists Cohere Transcribe 2 models, nano first, and runs on Cohere', async () => {
    const t = fakeCohere({
      'cohere-transcribe-2.0/cohere-transcribe-2.0-Q8_0.gguf': 2300,
      'cohere-transcribe-2.0-nano/cohere-transcribe-2.0-nano-Q8_0.gguf': 520,
      'cohere-transcribe-03-2026/cohere-transcribe-03-2026-Q8_0.gguf': 2400, // another architecture: not listed
      'other/whisper-thing.gguf': 300, // not Cohere: not listed
    });
    const api = await load({ PENNY_TRANSCRIBE_DIR: t });
    const st = await api.status();
    expect(st.available).toBe(true);
    expect(st.engine).toBe('cohere');
    expect(st.models.map((m: { file: string }) => m.file)).toEqual([
      'cohere-transcribe-2.0-nano/cohere-transcribe-2.0-nano-Q8_0.gguf',
      'cohere-transcribe-2.0/cohere-transcribe-2.0-Q8_0.gguf',
    ]);
    expect(st.models[0]).toMatchObject({ engine: 'cohere', mb: 520 });
    expect(st.models[0].path).toBeUndefined(); // paths stay on the server
    expect(st.cohereNote).toBeNull();
  });

  it('ignores a transcribe.cpp without the scoring patch', async () => {
    const t = fakeCohere({ 'cohere-transcribe-2.0-nano/cohere-transcribe-2.0-nano-Q8_0.gguf': 520 });
    fs.writeFileSync(path.join(t, 'include', 'transcribe.h'), 'int transcribe_run(void);');
    const api = await load({ PENNY_TRANSCRIBE_DIR: t, PENNY_COHERE_MODELS: path.join(t, 'models') });
    const st = await api.status();
    // The models are on disk, but there is no checkout to build the helper against.
    expect(st.transcribeDir).toBeNull();
    expect(st.models).toHaveLength(0);
    expect(st.available).toBe(false);
  });

  it('reads models from PENNY_COHERE_MODELS, and runs a model that is asked for by name', async () => {
    const t = fakeCohere({});
    const extra = path.join(dir, 'my-models');
    fs.mkdirSync(extra);
    for (const n of ['cohere-transcribe-2.0-nano-Q8_0.gguf', 'cohere-transcribe-2.0-nano-Q5_0.gguf']) {
      const f = path.join(extra, n);
      fs.closeSync(fs.openSync(f, 'w'));
      fs.truncateSync(f, 400e6);
    }
    const api = await load({ PENNY_TRANSCRIBE_DIR: t, PENNY_COHERE_MODELS: extra });
    const st = await api.status({ model: 'cohere-transcribe-2.0-nano-Q5_0.gguf' });
    expect(st.models.map((m: { file: string }) => m.file).sort()).toEqual(['cohere-transcribe-2.0-nano-Q5_0.gguf', 'cohere-transcribe-2.0-nano-Q8_0.gguf']);
    expect(st.available).toBe(true);
  });
});
