// Feedback sounds, made on the fly with Web Audio (no sound files): paper crinkles when a card
// is picked up, a soft tap when a ball lands, a light tick for switches. Settings → Behavior turns
// them off and sets the volume.
//
// Levels are absolute. Each kind of sound has a loudness target (LEVEL, in dBFS: the RMS of its
// loudest 50 ms at full volume). CALIBRATION is the gain each kind needs to reach its target, measured
// by rendering it offline: `npm run sound-levels`. Change a sound's shape, then run that script and
// update its CALIBRATION value. A limiter on the output stops overlapping sounds from clipping.

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let noise: AudioBuffer | null = null;
let enabled = true;
let volume = 0.8;
const last = new Map<string, number>();

type Kind = 'crumple' | 'land' | 'trash' | 'bounce' | 'slide' | 'tick' | 'knock' | 'page' | 'undo' | 'done' | 'nope';

/** Loudness target of each kind at full volume, dBFS RMS over 50 ms. Main events loudest, small ones under them. */
export const LEVEL: Record<Kind, number> = {
  land: -14, trash: -14, knock: -16, done: -16, nope: -16,
  crumple: -20, bounce: -20, undo: -20,
  tick: -22, slide: -22, page: -22,
};

/** dB the raw shapes below need to reach LEVEL; from `npm run sound-levels`. */
export const CALIBRATION: Record<Kind, number> = {
  crumple: 48, land: 31.2, trash: 29.9, bounce: 43.5, slide: 51.1, tick: 42.4, knock: 30.2, page: 50.4, undo: 41.3, done: 35.1, nope: 32,
};

/** Where the sound being made goes: a gain set to its kind's level, made by `play`. */
let bus: GainNode | null = null;

export function setSoundEnabled(on: boolean) {
  enabled = on;
}

/** Volume 0..1 from the settings slider. Perceptual: amplitude goes with its square (80% ≈ −4 dB, 50% = −12 dB). */
export function setSoundVolume(v: number) {
  volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.8;
  if (out && ctx) out.gain.setTargetAtTime(volumeGain(volume), ctx.currentTime, 0.02);
}

export function volumeGain(v: number): number {
  return v * v;
}

function audio(): AudioContext | null {
  if (!enabled || typeof AudioContext === 'undefined') return null;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return null;
  create();
  if (ctx!.state === 'suspended') void ctx!.resume();
  return ctx;
}

/**
 * Start the audio engine while the app is idle. Creating it takes about 100 ms, which would
 * otherwise freeze whatever first makes a sound (often the first month change). It starts
 * suspended and resumes on the first sound, after a click or key press.
 */
export function warmSound() {
  if (typeof requestIdleCallback === 'undefined' || typeof AudioContext === 'undefined') return;
  requestIdleCallback(() => {
    if (enabled && !ctx) create();
  }, { timeout: 3000 });
}

function create() {
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createGain();
    out.gain.value = volumeGain(volume);
    // A limiter just under full scale. (Its built-in makeup gain is about +0.3 dB at this threshold.)
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -1;
    limit.knee.value = 0;
    limit.ratio.value = 20;
    limit.attack.value = 0.001;
    limit.release.value = 0.08;
    out.connect(limit).connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
}

/**
 * The context to make a sound of `kind` with, or null when sounds are off or one played too
 * recently: at most one sound per `group` every `ms`, so a burst of throws doesn't stack up.
 */
function play(kind: Kind, ms: number, group: string = kind): AudioContext | null {
  if (volume <= 0) return null;
  const c = audio();
  if (!c) return null;
  const now = performance.now();
  if (now - (last.get(group) ?? -1e9) < ms) return null;
  last.set(group, now);
  bus = c.createGain();
  bus.gain.value = 10 ** ((LEVEL[kind] + CALIBRATION[kind]) / 20);
  bus.connect(out!);
  return c;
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
  src.connect(f).connect(g).connect(bus!);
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
  osc.connect(g).connect(bus!);
  osc.start(at);
  osc.stop(at + o.dur + 0.02);
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
/** x, nudged up or down by up to `by` (a fraction). No two plays sound quite the same. */
const vary = (x: number, by = 0.08) => x * (1 + rand(-by, by));
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * How heavy an amount feels, 0..1 on a log scale: about 0.33 at $9, 0.67 at $99, 1 from $999 up.
 * The same scale as the ball sizes (pile.ts radiusFor), so a big ball sounds big.
 */
export function weightOf(cents: number): number {
  return clamp01(Math.log10(Math.abs(cents) / 100 + 1) / 3);
}

/** Paper crackles: `n` dry snaps spread over `span` seconds, each a little different. */
function crackles(c: AudioContext, at: number, n: number, span: number, o: { freq: number; gain: number }) {
  for (let i = 0; i < n; i++) {
    const t = at + (span * i) / n + rand(0, span / n);
    burst(c, t, { freq: vary(o.freq, 0.35), q: rand(0.9, 2.2), dur: rand(0.015, 0.04), gain: o.gain * rand(0.5, 1.2) });
  }
}

export const sound = {
  /** A card is picked up and crumples. Bigger amounts are bigger sheets: more, lower crackles. */
  crumple(cents = 0) {
    const c = play('crumple', 120);
    if (!c) return;
    const w = weightOf(cents);
    crackles(c, c.currentTime, Math.round(rand(4, 6) + w * 4), 0.09 + w * 0.08, { freq: 3000 - w * 1100, gain: 0.05 + w * 0.02 });
  },

  /**
   * A paper ball lands in a bin. A bigger amount lands lower and firmer. An empty bin answers with
   * its hollow plastic floor; a full one muffles the tap (the ball lands on other paper).
   */
  land(cents: number, fill = 0) {
    const c = play('land', 45);
    if (!c) return;
    const t = c.currentTime;
    const w = weightOf(cents);
    const f = clamp01(fill);
    const k = 0.45 + w * 0.55;
    // The thump of the ball.
    const base = vary(185 - w * 85, 0.07);
    tone(c, t, { freq: base, to: base * rand(0.55, 0.65), dur: 0.07 + w * 0.06, gain: 0.15 * k * (1 - f * 0.35) });
    // The paper itself: brighter for small balls, duller on a full pile.
    burst(c, t + rand(0, 0.004), { freq: vary(1700 - w * 500 - f * 500, 0.15), q: rand(0.7, 1.1), dur: rand(0.045, 0.07), gain: 0.07 * k });
    // An empty tote rings a little.
    if (f < 0.4) tone(c, t + 0.002, { freq: vary(310 - w * 60, 0.05), dur: 0.12, gain: 0.03 * (1 - f / 0.4) * k });
    // A few settling crinkles for bigger balls.
    if (w > 0.4) crackles(c, t + 0.03, Math.round(w * 3), 0.08, { freq: 2200, gain: 0.025 * w });
  },

  /** A ball lands in the metal garbage can: a paper tap and a faint ring, heavier for bigger amounts. */
  trash(cents = 0) {
    const c = play('trash', 45, 'land');
    if (!c) return;
    const t = c.currentTime;
    const w = weightOf(cents);
    tone(c, t, { freq: vary(135 - w * 45), to: 75, dur: 0.08 + w * 0.05, gain: 0.08 + w * 0.06 });
    burst(c, t, { freq: vary(1600, 0.15), q: 0.9, dur: 0.05, gain: 0.05 });
    // Two inharmonic partials of a thin metal can; their ratio drifts a little each time.
    const ring = vary(1870 - w * 300, 0.04);
    tone(c, t + 0.005, { freq: ring, dur: rand(0.28, 0.4), gain: 0.012 + w * 0.012 });
    tone(c, t + 0.005, { freq: ring * rand(1.55, 1.62), dur: rand(0.16, 0.24), gain: 0.007 + w * 0.006 });
  },

  /** A ball bounces on the board. `strength` 0..1 from how fast it hit; bigger balls sound lower. */
  bounce(strength = 0.5, cents = 0) {
    const c = play('bounce', 30);
    if (!c) return;
    const k = Math.max(0.15, clamp01(strength));
    const w = weightOf(cents);
    burst(c, c.currentTime, { freq: vary(1300 - w * 600, 0.2), q: rand(0.9, 1.5), dur: rand(0.03, 0.05), gain: 0.06 * k });
    if (k > 0.5) tone(c, c.currentTime, { freq: vary(220 - w * 80), dur: 0.05, gain: 0.04 * k });
  },

  /** A card goes back to the hand, or onto the stack: a short slide. */
  slide() {
    const c = play('slide', 80);
    if (!c) return;
    burst(c, c.currentTime, { freq: vary(900, 0.15), sweepTo: vary(2400, 0.15), q: rand(0.6, 0.9), dur: rand(0.1, 0.14), gain: 0.035 });
  },

  /** A switch or check box: a light tick. */
  tick(on = true) {
    const c = play('tick', 25);
    if (!c) return;
    const t = c.currentTime;
    tone(c, t, { freq: vary(on ? 1900 : 1500, 0.02), dur: 0.025, gain: 0.05, attack: 0.001 });
    burst(c, t, { freq: vary(4000, 0.1), q: 2, dur: 0.012, gain: 0.03 });
  },

  /** A bin is picked up or put down: a hollow plastic knock, deeper when the bin is full. */
  knock(down = true, fill = 0) {
    const c = play('knock', 60);
    if (!c) return;
    const t = c.currentTime;
    const f = clamp01(fill);
    const base = vary((down ? 220 : 270) - f * 70, 0.05);
    tone(c, t, { freq: base, to: base * 0.72, dur: 0.07 + f * 0.04, gain: (down ? 0.13 : 0.06) * (0.8 + f * 0.4) });
    burst(c, t, { freq: vary(700, 0.1), q: 1.5, dur: 0.035, gain: down ? 0.04 : 0.02 });
    // The paper inside shifts.
    if (f > 0.05) crackles(c, t + 0.02, Math.round(2 + f * 4), 0.1, { freq: 2000, gain: 0.02 + f * 0.02 });
  },

  /** Month change: a page turn. */
  page(forward = true) {
    const c = play('page', 90);
    if (!c) return;
    const lo = vary(1200, 0.1);
    const hi = vary(3000, 0.1);
    burst(c, c.currentTime, { freq: forward ? lo : hi, sweepTo: forward ? hi : lo, q: rand(0.5, 0.7), dur: rand(0.12, 0.16), gain: 0.03 });
  },

  /** Undo and redo: a soft swish backward or forward. */
  undo(back = true) {
    const c = play('undo', 60);
    if (!c) return;
    const t = c.currentTime;
    const hi = vary(2600, 0.08);
    const lo = vary(800, 0.08);
    burst(c, t, { freq: back ? hi : lo, sweepTo: back ? lo : hi, q: 0.8, dur: rand(0.1, 0.12), gain: 0.04 });
    tone(c, t, { freq: back ? 660 : 520, to: back ? 520 : 660, dur: 0.09, gain: 0.025 });
  },

  /** Something finished well (an import, a split, others' changes arrived): two quiet glass notes. */
  done() {
    const c = play('done', 250);
    if (!c) return;
    const t = c.currentTime;
    // A fifth or a sixth up, so it doesn't feel like the same alert each time.
    const root = 1046.5;
    tone(c, t, { freq: root, dur: 0.5, gain: 0.03, attack: 0.008 });
    tone(c, t + rand(0.06, 0.08), { freq: root * (Math.random() < 0.5 ? 1.5 : 1.682), dur: 0.6, gain: 0.025, attack: 0.008 });
  },

  /** Something didn't work: one muted low note. */
  nope() {
    const c = play('nope', 250);
    if (!c) return;
    tone(c, c.currentTime, { freq: vary(233, 0.02), dur: 0.18, gain: 0.08, type: 'triangle' });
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
