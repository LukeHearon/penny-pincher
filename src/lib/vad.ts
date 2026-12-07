// Speech detection for continuous listening: cuts a 16 kHz microphone stream into utterances at
// pauses. Energy based, with a noise floor that follows the room. A long utterance is cut into
// windows that overlap, so a keyword said across a cut is still whole in the next window.

export const RATE = 16000;
export const FRAME = 480; // 30 ms

export interface SegmenterOptions {
  /** Audio kept from before speech starts, so the first word isn't clipped. */
  preRollMs: number;
  /** Silence that ends an utterance. */
  hangMs: number;
  /** Shorter bursts (a click, a cough) are dropped. */
  minMs: number;
  /** Longer speech is cut into windows of this length… */
  maxMs: number;
  /** …each starting this much before the previous one ended. */
  overlapMs: number;
  /** Speech starts this many dB above the noise floor, and continues while above stopDb. */
  startDb: number;
  stopDb: number;
}

export const DEFAULT_SEGMENTER: SegmenterOptions = {
  preRollMs: 300,
  hangMs: 500,
  minMs: 250,
  maxMs: 7000,
  overlapMs: 2000,
  startDb: 11,
  stopDb: 6,
};

const frames = (ms: number) => Math.max(1, Math.round(ms / 30));

export function frameDb(f: Float32Array): number {
  let s = 0;
  for (let i = 0; i < f.length; i++) s += f[i] * f[i];
  return 10 * Math.log10(s / f.length + 1e-10);
}

export function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((a, c) => a + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export interface Utterance {
  pcm: Float32Array;
  /** This window continues the previous one (long speech cut into overlapping windows). */
  cont: boolean;
}

export class Segmenter {
  private o: SegmenterOptions;
  private floor: number | null = null;
  private pre: Float32Array[] = [];
  private cur: Float32Array[] | null = null;
  private loud = 0;
  private quiet = 0;
  private voiced = 0;
  private cont = false;
  /** True while inside an utterance. */
  speaking = false;
  /** 0..1, loudness above the noise floor, for a level meter. */
  level = 0;

  constructor(opts: Partial<SegmenterOptions> = {}) {
    this.o = { ...DEFAULT_SEGMENTER, ...opts };
  }

  /** Feed one 30 ms frame; returns any utterances that just finished. */
  push(f: Float32Array): Utterance[] {
    const o = this.o;
    const db = frameDb(f);
    if (this.floor === null) this.floor = db;
    const above = db - this.floor;
    this.level = Math.max(0, Math.min(1, above / 30));
    const out: Utterance[] = [];

    if (!this.cur) {
      // Follow the room: fall fast, rise slowly.
      this.floor = db < this.floor ? this.floor * 0.7 + db * 0.3 : this.floor + (db - this.floor) * 0.01;
      this.pre.push(f);
      if (this.pre.length > frames(o.preRollMs)) this.pre.shift();
      this.loud = above > o.startDb ? this.loud + 1 : 0;
      if (this.loud >= 3) {
        this.cur = [...this.pre];
        this.pre = [];
        this.voiced = this.loud;
        this.quiet = 0;
        this.speaking = true;
      }
      return out;
    }

    this.cur.push(f);
    if (above > o.stopDb) {
      this.quiet = 0;
      this.voiced++;
    } else this.quiet++;

    if (this.quiet >= frames(o.hangMs)) {
      // Keep a little of the trailing silence.
      const keep = this.cur.length - this.quiet + frames(200);
      if (this.voiced >= frames(o.minMs)) out.push({ pcm: concat(this.cur.slice(0, keep)), cont: this.cont });
      this.reset();
    } else if (this.cur.length >= frames(o.maxMs)) {
      out.push({ pcm: concat(this.cur), cont: this.cont });
      this.cur = this.cur.slice(-frames(o.overlapMs));
      // Only new speech after the overlap makes the next window worth sending.
      this.voiced = 0;
      this.cont = true;
    }
    return out;
  }

  /**
   * The last `ms` of the utterance in progress (for a live transcript), or null between utterances.
   * `trim` leaves out the silence that has built up at the end: whisper invents words from it.
   */
  tail(ms: number, trim = false): Float32Array | null {
    if (!this.cur) return null;
    const end = trim ? this.cur.length - Math.max(0, this.quiet - frames(150)) : this.cur.length;
    return concat(this.cur.slice(Math.max(0, end - frames(ms)), end));
  }

  private reset() {
    this.cur = null;
    this.pre = [];
    this.loud = 0;
    this.quiet = 0;
    this.voiced = 0;
    this.cont = false;
    this.speaking = false;
  }
}

/** 16-bit little-endian PCM, base64: what /api/voice/recognize takes. */
export function pcmBase64(pcm: Float32Array): string {
  const bytes = new Uint8Array(pcm.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm.length; i++) view.setInt16(i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
