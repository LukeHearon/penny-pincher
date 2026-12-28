// Voice sorting engine: microphone → utterances → /api/voice/recognize → an action: sort the
// card (a bin or command), or split it ("half to groceries and half to rent"). The microphone stays
// open while voice is on, so push-to-talk keeps a short pre-roll and the first word isn't clipped.
// What to do with an action is up to whoever registers `onVoice`. When two bins fit about equally,
// the app asks "which one?" and the next reply (a few seconds, no keyword) picks between them.

import { create } from 'zustand';
import { useStore } from './store';
import { binLive } from './lib/budget';
import { SPLIT_WORD, buildPhrases, choiceTargets, decide, findWake, lastWords, pickPart, stripAnnotations, voiceTargets, type RecognizeResult, type VoiceSettings, type VoiceTarget } from './lib/voice';
import { amountLabel, parseSpokenSplit, type SplitSpec } from './lib/quicksplit';
import { FRAME, RATE, Segmenter, concat, pcmBase64 } from './lib/vad';
import { isApp } from './lib/backend';

export type VoiceStatus = 'off' | 'starting' | 'ready' | 'recording' | 'hearing' | 'thinking' | 'error';

export type VoiceAction =
  /** A bin id or `cmd:trash` / `cmd:skip` / `cmd:undo`. */
  | { kind: 'sort'; id: string }
  | { kind: 'split'; parts: { spec: SplitSpec; binId: string }[] };

/** What the bubble shows about the last utterance. */
export type HeardResult =
  | { type: 'sorted'; id: string; confidence: number; via: 'score' | 'text' }
  | { type: 'split'; parts: { amount: string; id: string }[] }
  | { type: 'ask'; ids: string[]; what?: string }
  | { type: 'armed' }
  | { type: 'miss'; best: string | null; confidence: number }
  | { type: 'error'; message: string };

export interface Heard {
  id: number;
  text: string;
  result: HeardResult;
  /** Label per target id. */
  labels: Record<string, string>;
  ms: number;
}

/** Waiting for "which one?" to be answered. */
interface Choice {
  ids: string[];
  until: number;
  apply: (id: string) => void;
}

interface VoiceStore {
  status: VoiceStatus;
  error: string | null;
  /** Requests waiting for the recognizer. */
  pending: number;
  heard: Heard | null;
  choice: Choice | null;
  /** The last few words the app thinks it heard, shown as a strip while you talk. */
  live: Live | null;
}

/** `base` counts the words that scrolled off, so a word keeps its React key while the strip moves. */
export interface Live {
  words: string[];
  base: number;
  at: number;
}

export const LIVE_WORDS = 8;

export const useVoice = create<VoiceStore>(() => ({ status: 'off', error: null, pending: 0, heard: null, choice: null, live: null }));

/**
 * Show what the recognizer thinks was said so far. Call it with the whole text of the current
 * utterance every time it changes (a streaming partial or the final text). Only the last
 * LIVE_WORDS words are kept.
 */
export function setLive(text: string) {
  const all = text.trim().split(/\s+/).filter(Boolean);
  if (!all.length) return useVoice.setState({ live: null });
  useVoice.setState({ live: { words: lastWords(text, LIVE_WORDS), base: Math.max(0, all.length - LIVE_WORDS), at: Date.now() } });
}

/** How long a "which one?" waits for its answer. */
const CHOICE_MS = 8000;

/** Mic level 0..1, outside React so the meter can update every frame without re-rendering. */
export const level = { value: 0, listeners: new Set<(v: number) => void>() };
const setLevel = (v: number) => {
  level.value = v;
  level.listeners.forEach((f) => f(v));
};

/** Does the action; returns an error message when it can't (no card selected, parts too big…). */
type Handler = (a: VoiceAction) => string | void;
let handler: Handler | null = null;
/** Register what to do with a recognized action. Returns an unregister function. */
export function onVoice(fn: Handler) {
  handler = fn;
  return () => {
    if (handler === fn) handler = null;
  };
}

const settings = (): VoiceSettings => useStore.getState().state.settings.voice;

// ---------- Microphone ----------

let ctx: AudioContext | null = null;
let stream: MediaStream | null = null;
let node: AudioWorkletNode | null = null;
let seg: Segmenter | null = null;
let pending = new Float32Array(0);
let pre: Float32Array[] = [];
let recording: Float32Array[] | null = null;
let armedUntil = 0;
let heardId = 0;
let keepAlive = 0;
/** The engine the helper runs on, from the last status. */
let engine: 'cohere' | 'whisper' | null = null;

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('penny-tap', Tap);
`;

// ---------- Live words ----------

/** A live transcript pass every so often, on the last few seconds only: the strip shows 8 words. Cohere takes ~60 ms a pass, whisper ~220 ms. */
const partialEvery = () => (engine === 'cohere' ? 350 : 600);
const PARTIAL_TAIL_MS = 5000;
let partialAt = 0;
let partialBusy = false;
/** Bumped when an utterance starts or ends, so a late reply for the old one is dropped. */
let partialGen = 0;

/**
 * Transcribe the tail of the utterance in progress and show it. One request at a time, and only
 * while no real command waits for the recognizer, so this never delays a sort. No bin names are
 * scored: it is a transcript only.
 */
function maybePartial(tail: () => Float32Array | null) {
  const now = performance.now();
  if (partialBusy || now - partialAt < partialEvery() || useVoice.getState().pending) return;
  const pcm = tail();
  if (!pcm || pcm.length < RATE * 0.5) return;
  partialAt = now;
  partialBusy = true;
  const gen = partialGen;
  ask({ pcm: pcmBase64(pcm), phrases: [], textOnly: true, model: settings().model })
    .then((r) => {
      if (gen === partialGen && r.noSpeech < 0.6 && r.text.trim()) setLive(r.text);
    })
    .catch(() => {})
    .finally(() => (partialBusy = false));
}

/** The old words stay until the first words of this utterance replace them, so a click or a cough doesn't blank the strip. */
function newUtterance() {
  partialGen++;
  partialAt = 0;
}

function onFrame(f: Float32Array) {
  const s = settings();
  if (s.mode === 'push') {
    pre.push(f);
    if (pre.length > 10) pre.shift();
    if (recording) {
      recording.push(f);
      if (recording.length > 500) pushEnd(); // 15 s is plenty
      const rec = recording;
      maybePartial(() => concat(rec.slice(-Math.round(PARTIAL_TAIL_MS / 30))));
    }
    let e = 0;
    for (let i = 0; i < f.length; i++) e += f[i] * f[i];
    setLevel(Math.min(1, Math.sqrt(e / f.length) * 8));
    return;
  }
  if (!seg) seg = new Segmenter();
  const was = seg.speaking;
  const done = seg.push(f);
  setLevel(seg.level);
  if (seg.speaking && !was) newUtterance();
  if (seg.speaking) maybePartial(() => seg?.tail(PARTIAL_TAIL_MS, true) ?? null);
  else if (was) partialGen++; // the utterance ended: its final text arrives from recognize()
  const st = useVoice.getState().status;
  const want = seg.speaking ? 'hearing' : useVoice.getState().pending ? 'thinking' : 'ready';
  if (st !== want && st !== 'error') useVoice.setState({ status: want });
  for (const u of done) void recognize(u.pcm, u.cont);
}

const NO_SERVER = 'Voice needs the local server (npm start).';

export interface VoiceModelInfo {
  file: string;
  mb: number;
  engine: 'cohere' | 'whisper';
}

export interface VoiceStatusInfo {
  available: boolean;
  reason?: string | null;
  models?: VoiceModelInfo[];
  /** The engine the chosen (or automatic) model runs on. */
  engine?: 'cohere' | 'whisper' | null;
  whisperDir?: string;
  transcribeDir?: string | null;
  /** Why Cohere isn't in use (not set up, or a model that failed to run), when it isn't. */
  cohereNote?: string | null;
  /** Desktop app: the download of its speech model. Missing where the app can't run voice. */
  setup?: { downloading: boolean; got: number; total: number; error: string | null } | null;
}

async function appInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return (await import('@tauri-apps/api/core')).invoke<T>(cmd, args);
}

export const downloadModel = () => appInvoke<void>('voice_download');
export const cancelDownload = () => appInvoke<void>('voice_download_cancel');

/**
 * The voice helper's status. `warm` also starts the helper (loading the model
 * takes a few seconds), and keeps it from stopping for being idle. In the desktop app, src-tauri/src/voice.rs answers.
 */
export async function voiceStatus(warm = false): Promise<VoiceStatusInfo> {
  try {
    if (isApp()) return await appInvoke<VoiceStatusInfo>('voice_status', { warm, model: settings().model || null });
    const q = new URLSearchParams();
    if (warm) q.set('warm', '1');
    if (settings().model) q.set('model', settings().model);
    const r = await fetch(`api/voice/status${q.size ? `?${q}` : ''}`, { cache: 'no-store', headers: { 'x-penny': '1' } });
    return r.ok ? await r.json() : { available: false, reason: NO_SERVER, models: [], whisperDir: '' };
  } catch (e) {
    if (isApp()) return { available: false, reason: String(e), models: [], whisperDir: '' };
    return { available: false, reason: NO_SERVER, models: [], whisperDir: '' };
  }
}

export async function startVoice() {
  if (ctx) return;
  useVoice.setState({ status: 'starting', error: null });
  try {
    // Starts the helper now, so the first utterance isn't slow.
    const st = await voiceStatus(true);
    if (!st.available) throw new Error(st.reason || 'Voice is not available');
    engine = st.engine ?? null;
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    // The browser resamples the microphone to 16 kHz for us.
    ctx = new AudioContext({ sampleRate: RATE });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    node = new AudioWorkletNode(ctx, 'penny-tap');
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const joined = new Float32Array(pending.length + e.data.length);
      joined.set(pending);
      joined.set(e.data, pending.length);
      let o = 0;
      for (; o + FRAME <= joined.length; o += FRAME) onFrame(joined.slice(o, o + FRAME));
      pending = joined.slice(o);
    };
    ctx.createMediaStreamSource(stream).connect(node);
    seg = null;
    useVoice.setState({ status: 'ready' });
    // The server stops an idle helper; while the mic is on, keep it loaded so a command after a long quiet spell isn't slow.
    keepAlive = window.setInterval(() => void voiceStatus(true), 4 * 60_000);
  } catch (e) {
    stopVoice();
    useVoice.setState({ status: 'error', error: (e as Error).message || String(e) });
  }
}

export function stopVoice() {
  window.clearInterval(keepAlive);
  node?.disconnect();
  stream?.getTracks().forEach((t) => t.stop());
  void ctx?.close().catch(() => {});
  ctx = null;
  stream = null;
  node = null;
  seg = null;
  recording = null;
  pre = [];
  setLevel(0);
  useVoice.setState((s) => ({ status: s.status === 'error' ? 'error' : 'off' }));
}

/** Push-to-talk: start keeping audio (with the last 300 ms before the press). */
export function pushStart() {
  if (!ctx || recording) return;
  recording = [...pre];
  newUtterance();
  useVoice.setState({ status: 'recording' });
}

export function pushEnd() {
  if (!recording) return;
  const frames = recording;
  recording = null;
  partialGen++;
  useVoice.setState({ status: useVoice.getState().pending ? 'thinking' : 'ready' });
  // Too short to be a word: a tap of the key.
  if (frames.length < 8) return;
  void recognize(concat(frames));
}

// ---------- Recognition ----------

async function askServer(body: object) {
  const res = await fetch('api/voice/recognize', { method: 'POST', headers: { 'content-type': 'application/json', 'x-penny': '1' }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error || res.statusText);
  return json;
}

async function ask(body: object): Promise<RecognizeResult & { ms?: { full: number; score: number } }> {
  const json = isApp() ? await appInvoke<any>('voice_recognize', { body }).catch((e) => Promise.reject(new Error(String(e)))) : await askServer(body);
  const raw = String(json.text ?? '');
  json.text = stripAnnotations(raw);
  json.silent = !!raw.trim() && !json.text;
  return json;
}

let queue: Promise<void> = Promise.resolve();

/** Utterances are handled in order, so "rent… groceries" sorts two cards. */
function recognize(pcm: Float32Array, cont = false): Promise<void> {
  useVoice.setState((s) => ({ pending: s.pending + 1, status: s.status === 'ready' ? 'thinking' : s.status }));
  const run = queue.then(() => recognizeNow(pcm, cont));
  queue = run.catch(() => {});
  return run
    .catch((e) => useVoice.setState({ error: (e as Error).message }))
    .finally(() =>
      useVoice.setState((s) => ({ pending: s.pending - 1, status: s.status === 'thinking' && s.pending <= 1 ? 'ready' : s.status })),
    );
}

/** What the previous window of the same long utterance did, so the overlap doesn't act twice. */
let lastPick: string | null = null;

function show(text: string, result: HeardResult, labels: Record<string, string>, t0: number) {
  setLive(text);
  useVoice.setState({ heard: { id: ++heardId, text: text.trim(), result, labels, ms: Math.round(performance.now() - t0) } });
}

function act(a: VoiceAction): string | null {
  if (!handler) return 'Voice works on the Sort tab';
  return handler(a) || null;
}

/** Ask "which one?"; the next utterance (or a click on a bubble chip) answers it. */
function ask_(ids: string[], apply: (id: string) => void) {
  useVoice.setState({ choice: { ids, until: performance.now() + CHOICE_MS, apply } });
}

/** Answer the pending "which one?" (from a click on the bubble). */
export function chooseVoice(id: string) {
  const c = useVoice.getState().choice;
  if (!c) return;
  useVoice.setState({ choice: null });
  c.apply(id);
}

async function recognizeNow(pcm: Float32Array, cont: boolean) {
  const t0 = performance.now();
  const s = settings();
  const app = useStore.getState();
  const month = app.ui.month;
  const bins = app.state.bins.filter((b) => !b.archived && binLive(b, month));
  const targets = voiceTargets(bins, s.commands);
  const labels = Object.fromEntries(targets.map((t) => [t.id, t.label]));
  const opts = { method: s.method, minConfidence: s.minConfidence };
  let reuse = false;
  const hear = (body: object) => {
    const r = ask({ ...body, model: s.model, ...(reuse ? { reuse: true } : { pcm: pcmBase64(pcm) }) });
    reuse = true;
    return r;
  };

  // Answering "which one?": only the confused bins, by any of their names or the words that differ.
  const choice = useVoice.getState().choice;
  if (choice) {
    useVoice.setState({ choice: null });
    if (performance.now() < choice.until) {
      const ct = choiceTargets(targets, choice.ids);
      const cset = buildPhrases(ct);
      const r = await hear({ phrases: cset.phrases });
      const d = decide(r, ct, cset, { ...opts, prior: 4 });
      if (d.id) {
        show(r.text, { type: 'sorted', id: d.id, confidence: d.confidence, via: d.via }, labels, t0);
        choice.apply(d.id);
        return;
      }
      // Not an answer: hear it as a new command.
    }
  }

  const armed = performance.now() < armedUntil;
  const wake = s.mode === 'continuous' && s.wake && !armed ? s.wakePhrase.trim() || undefined : undefined;
  const set = buildPhrases(targets, wake);
  let r = await hear({ phrases: set.phrases });
  if (r.silent) return; // "[typing]": no bubble, no action

  // A split: "half to groceries and half to rent". With a keyword, it starts with "split" or the keyword.
  const sp = parseSpokenSplit(r.text);
  if (sp && (!wake || sp.before.includes(SPLIT_WORD) || findWake(r.text, wake))) {
    if (cont && lastPick === 'split') return;
    lastPick = 'split';
    return splitByVoice(sp, r.text, targets, labels, t0, hear);
  }

  let text = r.text;
  let words: string | null | undefined;
  let armNext = false;
  const w = wake ? findWake(r.text, wake) : null;
  if (wake) {
    words = w ? w.after : null;
    if (w?.end) armNext = true;
    else if (w) {
      text = w.tail;
      // Words before the keyword: score the phrases where the keyword was said.
      if (w.lead) r = await hear({ lead: w.lead, phrases: set.phrases });
    }
  }
  if (armNext) armedUntil = performance.now() + 4000;
  else if (armed) armedUntil = 0;
  if (armNext) return show(r.text, { type: 'armed' }, labels, t0);

  const prior = s.mode === 'push' ? 4 : armed ? 3 : wake ? 2 : 0;
  const d = decide({ ...r, text }, targets, set, { ...opts, prior, words });
  const repeat = cont && d.id !== null && d.id === lastPick;
  lastPick = d.id;
  if (d.id) {
    if (repeat) return;
    const err = act({ kind: 'sort', id: d.id });
    return show(r.text, err ? { type: 'error', message: err } : { type: 'sorted', id: d.id, confidence: d.confidence, via: d.via }, labels, t0);
  }
  // Conversation that never mentioned the keyword isn't worth a bubble.
  const bareHit = targets.some((t) => t.bare) && d.ranking[0]?.id !== 'other';
  if (wake && !w && !bareHit) return;
  if (d.ambiguous.length > 1) {
    ask_(d.ambiguous, (id) => {
      const err = act({ kind: 'sort', id });
      if (err) show('', { type: 'error', message: err }, labels, performance.now());
    });
    return show(r.text, { type: 'ask', ids: d.ambiguous }, labels, t0);
  }
  show(r.text, { type: 'miss', best: d.ranking[0]?.id === 'other' ? null : d.best, confidence: d.confidence }, labels, t0);
}

/**
 * Each part's bin is scored where it was said: the words before it are forced first, and only the
 * last part ends the utterance. Unclear parts are asked about one at a time.
 */
async function splitByVoice(
  sp: NonNullable<ReturnType<typeof parseSpokenSplit>>,
  text: string,
  targets: VoiceTarget[],
  labels: Record<string, string>,
  t0: number,
  hear: (body: object) => Promise<RecognizeResult>,
) {
  const s = settings();
  const binTargets = targets.filter((t) => !t.id.startsWith('cmd:') || t.id === 'cmd:trash');
  const pset = buildPhrases(binTargets);
  const picks: (string | null)[] = [];
  const unclear: { i: number; ids: string[] }[] = [];
  for (const [i, spec] of sp.specs.entries()) {
    const [a, b] = spec.binWords!;
    const r = await hear({ lead: sp.words.slice(0, a).join(' '), phrases: pset.phrases, noEnd: b < sp.words.length });
    const p = pickPart(r.scores, binTargets, pset, spec.bin ?? '', s.minConfidence);
    picks.push(p.id);
    if (!p.id) unclear.push({ i, ids: p.ambiguous });
  }
  const finish = () => {
    const parts = sp.specs.map((spec, i) => ({ spec, binId: picks[i]! }));
    const err = act({ kind: 'split', parts });
    show(text, err ? { type: 'error', message: err } : { type: 'split', parts: parts.map((p) => ({ amount: amountLabel(p.spec.amount), id: p.binId })) }, labels, t0);
  };
  const next = () => {
    const u = unclear.shift();
    if (!u) return finish();
    ask_(u.ids, (id) => {
      picks[u.i] = id;
      next();
    });
    show(text, { type: 'ask', ids: u.ids, what: `${amountLabel(sp.specs[u.i].amount)} to “${sp.specs[u.i].bin}”` }, labels, t0);
  };
  next();
}

/** Hear one clip of 16 kHz audio as if it were spoken (for tests and tools). */
export function hearClip(pcm: Float32Array, cont = false): Promise<void> {
  return recognize(pcm, cont);
}
