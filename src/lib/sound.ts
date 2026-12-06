// Quiet feedback sounds, made on the fly with Web Audio (no sound files): paper crinkles when a card
// is picked up, a soft tap when a ball lands, a light tick for switches. Meant to sit at the level of
// the system's own UI sounds, not a game's. Settings → Behavior turns them off.

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let noise: AudioBuffer | null = null;
let enabled = true;
const last = new Map<string, number>();

/** Overall level: everything is quiet. */
const MASTER = 0.5;

export function setSoundEnabled(on: boolean) {
  enabled = on;
}

function audio(): AudioContext | null {
  if (!enabled || typeof AudioContext === 'undefined') return null;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return null;
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createGain();
    out.gain.value = MASTER;
    out.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** At most one sound of a kind every `ms`: a burst of throws shouldn't stack up. */
function throttle(kind: string, ms: number): boolean {
  const now = performance.now();
  if (now - (last.get(kind) ?? -1e9) < ms) return false;
  last.set(kind, now);
  return true;
}

/** A short burst of filtered noise: the base of every paper sound. */
function burst(c: AudioContext, at: number, o: { freq: number; q?: number; dur: number; gain: number; type?: BiquadFilterType; sweepTo?: number }) {
  const src = c.createBufferSource();
  src.buffer = noise;
  const f = c.createBiquadFilter();
  f.type = o.type ?? 'bandpass';
  f.frequency.setValueAtTime(o.freq, at);
  if (o.sweepTo) f.frequency.exponentialRampToValueAtTime(o.sweepTo, at + o.dur);
  f.Q.value = o.q ?? 1;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(o.gain, at + Math.min(0.006, o.dur / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, at + o.dur);
  src.connect(f).connect(g).connect(out!);
  src.start(at, Math.random() * 0.8);
  src.stop(at + o.dur + 0.02);
}

/** A soft sine with a quick fade: the body of taps and chimes. */
function tone(c: AudioContext, at: number, o: { freq: number; to?: number; dur: number; gain: number; attack?: number; type?: OscillatorType }) {
  const osc = c.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, at);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, at + o.dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(o.gain, at + (o.attack ?? 0.004));
  g.gain.exponentialRampToValueAtTime(0.0001, at + o.dur);
  osc.connect(g).connect(out!);
  osc.start(at);
  osc.stop(at + o.dur + 0.02);
}

const vary = (x: number, by = 0.08) => x * (1 + (Math.random() * 2 - 1) * by);

export const sound = {
  /** A card is picked up and crumples: a few dry crackles. */
  crumple() {
    const c = audio();
    if (!c || !throttle('crumple', 120)) return;
    const t = c.currentTime;
    for (let i = 0; i < 5; i++) burst(c, t + i * 0.022 + Math.random() * 0.012, { freq: vary(2600, 0.3), q: 1.4, dur: 0.03, gain: 0.05 + Math.random() * 0.03 });
  },

  /** A paper ball lands in a bin (strength 0..1). */
  land(strength = 1) {
    const c = audio();
    if (!c || !throttle('land', 45)) return;
    const t = c.currentTime;
    const k = Math.max(0.2, Math.min(1, strength));
    tone(c, t, { freq: vary(150), to: 90, dur: 0.09, gain: 0.16 * k });
    burst(c, t, { freq: vary(1400), q: 0.9, dur: 0.06, gain: 0.07 * k });
  },

  /** A ball lands in the metal garbage can: the paper tap plus a faint ring. */
  trash() {
    const c = audio();
    if (!c || !throttle('land', 45)) return;
    const t = c.currentTime;
    tone(c, t, { freq: vary(120), to: 80, dur: 0.1, gain: 0.12 });
    burst(c, t, { freq: 1600, q: 0.9, dur: 0.05, gain: 0.05 });
    tone(c, t + 0.005, { freq: vary(1870, 0.02), dur: 0.35, gain: 0.018 });
    tone(c, t + 0.005, { freq: vary(2950, 0.02), dur: 0.22, gain: 0.01 });
  },

  /** A ball bounces on the board (strength 0..1). */
  bounce(strength = 0.5) {
    const c = audio();
    if (!c || !throttle('bounce', 30)) return;
    const k = Math.max(0.15, Math.min(1, strength));
    burst(c, c.currentTime, { freq: vary(1100, 0.2), q: 1.2, dur: 0.04, gain: 0.06 * k });
  },

  /** A card goes back to the hand, or onto the stack: a short slide. */
  slide() {
    const c = audio();
    if (!c || !throttle('slide', 80)) return;
    burst(c, c.currentTime, { freq: 900, sweepTo: 2400, q: 0.7, dur: 0.12, gain: 0.035 });
  },

  /** A switch or check box: a light tick. */
  tick(on = true) {
    const c = audio();
    if (!c || !throttle('tick', 25)) return;
    const t = c.currentTime;
    tone(c, t, { freq: on ? 1900 : 1500, dur: 0.025, gain: 0.05, attack: 0.001 });
    burst(c, t, { freq: 4000, q: 2, dur: 0.012, gain: 0.03 });
  },

  /** A bin is picked up or put down: a hollow plastic knock. */
  knock(down = true) {
    const c = audio();
    if (!c || !throttle('knock', 60)) return;
    const t = c.currentTime;
    tone(c, t, { freq: down ? 210 : 260, to: down ? 150 : 220, dur: 0.07, gain: down ? 0.14 : 0.06 });
    burst(c, t, { freq: 700, q: 1.5, dur: 0.035, gain: down ? 0.04 : 0.02 });
  },

  /** Month change: a page turn. */
  page(forward = true) {
    const c = audio();
    if (!c || !throttle('page', 90)) return;
    burst(c, c.currentTime, { freq: forward ? 1200 : 3000, sweepTo: forward ? 3000 : 1200, q: 0.6, dur: 0.14, gain: 0.03 });
  },

  /** Undo and redo: a soft swish backward or forward. */
  undo(back = true) {
    const c = audio();
    if (!c || !throttle('undo', 60)) return;
    const t = c.currentTime;
    burst(c, t, { freq: back ? 2600 : 900, sweepTo: back ? 700 : 2600, q: 0.8, dur: 0.11, gain: 0.04 });
    tone(c, t, { freq: back ? 660 : 520, to: back ? 520 : 660, dur: 0.09, gain: 0.025 });
  },

  /** Something finished well (an import, a split, others' changes arrived): two quiet glass notes. */
  done() {
    const c = audio();
    if (!c || !throttle('done', 250)) return;
    const t = c.currentTime;
    tone(c, t, { freq: 1046.5, dur: 0.5, gain: 0.03, attack: 0.008 });
    tone(c, t + 0.07, { freq: 1568, dur: 0.6, gain: 0.025, attack: 0.008 });
  },

  /** Something didn't work: one muted low note. */
  nope() {
    const c = audio();
    if (!c || !throttle('nope', 250)) return;
    const t = c.currentTime;
    tone(c, t, { freq: 233, dur: 0.18, gain: 0.08, type: 'triangle' });
  },
};

/** Ticks for every check box and switch in the app, without wiring each one. */
export function listenForTicks() {
  document.addEventListener(
    'change',
    (e) => {
      const el = e.target as HTMLInputElement | null;
      if (el?.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) sound.tick(el.checked);
    },
    true,
  );
}
