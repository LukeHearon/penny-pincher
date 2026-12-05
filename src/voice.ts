// Voice sorting engine: microphone → utterances → /api/voice/recognize → a bin or command.
// The microphone stays open while voice is on, so push-to-talk keeps a short pre-roll and the
// first word isn't clipped. What to do with a decision is up to whoever registers `onVoice`.

import { create } from 'zustand';
import { useStore } from './store';
import { binLive } from './lib/budget';
import { buildPhrases, decide, findWake, transcriptPrompt, voiceTargets, type Decision, type RecognizeResult, type VoiceSettings } from './lib/voice';
import { FRAME, RATE, Segmenter, concat, pcmBase64 } from './lib/vad';

export type VoiceStatus = 'off' | 'starting' | 'ready' | 'recording' | 'hearing' | 'thinking' | 'error';

export interface Heard {
  id: number;
  text: string;
  decision: Decision;
  /** Label per target id, for the feedback bubble. */
  labels: Record<string, string>;
  /** The keyword ended the utterance: the next one may be just a bin name. */
  armed?: boolean;
  ms: number;
}

interface VoiceStore {
  status: VoiceStatus;
  error: string | null;
  /** Requests waiting for the recognizer. */
  pending: number;
  heard: Heard | null;
}

export const useVoice = create<VoiceStore>(() => ({ status: 'off', error: null, pending: 0, heard: null }));

/** Mic level 0..1, outside React so the meter can update every frame without re-rendering. */
export const level = { value: 0, listeners: new Set<(v: number) => void>() };
const setLevel = (v: number) => {
  level.value = v;
  level.listeners.forEach((f) => f(v));
};

let handler: ((id: string) => void) | null = null;
/** Register what to do with a recognized bin id or `cmd:*`. Returns an unregister function. */
export function onVoice(fn: (id: string) => void) {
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

function onFrame(f: Float32Array) {
  const s = settings();
  if (s.mode === 'push') {
    pre.push(f);
    if (pre.length > 10) pre.shift();
    if (recording) {
      recording.push(f);
      if (recording.length > 500) pushEnd(); // 15 s is plenty
    }
    let e = 0;
    for (let i = 0; i < f.length; i++) e += f[i] * f[i];
    setLevel(Math.min(1, Math.sqrt(e / f.length) * 8));
    return;
  }
  if (!seg) seg = new Segmenter();
  const done = seg.push(f);
  setLevel(seg.level);
  const st = useVoice.getState().status;
  const want = seg.speaking ? 'hearing' : useVoice.getState().pending ? 'thinking' : 'ready';
  if (st !== want && st !== 'error') useVoice.setState({ status: want });
  for (const u of done) void recognize(u.pcm, u.cont);
}

export async function startVoice() {
  if (ctx) return;
  useVoice.setState({ status: 'starting', error: null });
  try {
    const st = await fetch('api/voice/status', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { available: false, reason: 'Voice needs the local server (npm start).' }));
    if (!st.available) throw new Error(st.reason || 'Voice is not available');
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
    // Load the model now, so the first utterance isn't slow.
    void fetch('api/voice/recognize', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pcm: '', phrases: [], model: settings().model }) }).catch(() => {});
  } catch (e) {
    stopVoice();
    useVoice.setState({ status: 'error', error: (e as Error).message || String(e) });
  }
}

export function stopVoice() {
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
  useVoice.setState({ status: 'recording' });
}

export function pushEnd() {
  if (!recording) return;
  const frames = recording;
  recording = null;
  useVoice.setState({ status: useVoice.getState().pending ? 'thinking' : 'ready' });
  // Too short to be a word: a tap of the key.
  if (frames.length < 8) return;
  void recognize(concat(frames));
}

// ---------- Recognition ----------

async function ask(body: object): Promise<RecognizeResult & { ms?: { full: number; score: number } }> {
  const res = await fetch('api/voice/recognize', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error || res.statusText);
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

/** What the previous window of the same long utterance picked, so the overlap doesn't act twice. */
let lastPick: string | null = null;

async function recognizeNow(pcm: Float32Array, cont: boolean) {
  const t0 = performance.now();
  const s = settings();
  const app = useStore.getState();
  const month = app.ui.month;
  const bins = app.state.bins.filter((b) => !b.archived && binLive(b, month));
  const targets = voiceTargets(bins, s.commands);
  const armed = performance.now() < armedUntil;
  const wake = s.mode === 'continuous' && s.wake && !armed ? s.wakePhrase.trim() || undefined : undefined;
  const set = buildPhrases(targets, wake);
  // Priming with bin names helps spelling but makes whisper repeat the list, so only text matching uses it.
  const prompt = s.method === 'transcript' ? transcriptPrompt(targets) : '';
  let r = await ask({ pcm: pcmBase64(pcm), phrases: set.phrases, prompt, model: s.model });
  let text = r.text;
  let words: string | null | undefined;
  let armNext = false;
  if (wake) {
    const w = findWake(r.text, wake);
    words = w ? w.after : null;
    if (w?.end) armNext = true;
    else if (w) {
      text = w.tail;
      // Words before the keyword: score the phrases where the keyword was said.
      if (w.lead) r = await ask({ reuse: true, lead: w.lead, phrases: set.phrases, model: s.model });
    }
  }
  if (armNext) armedUntil = performance.now() + 4000;
  else if (armed) armedUntil = 0;
  const prior = s.mode === 'push' ? 4 : armed ? 3 : wake ? 2 : 0;
  const decision = decide({ ...r, text }, targets, set, { method: s.method, minConfidence: s.minConfidence, prior, words });
  const labels = Object.fromEntries(targets.map((t) => [t.id, t.label]));
  // Conversation that never mentioned the keyword isn't worth a bubble.
  const quiet = !!wake && !armNext && !findWake(r.text, wake) && !decision.id;
  if (!quiet) {
    useVoice.setState({
      heard: { id: ++heardId, text: r.text.trim(), decision: armNext ? { ...decision, id: null } : decision, labels, armed: armNext, ms: Math.round(performance.now() - t0) },
    });
  }
  const repeat = cont && decision.id === lastPick;
  lastPick = decision.id;
  if (decision.id && !armNext && !repeat) handler?.(decision.id);
}
