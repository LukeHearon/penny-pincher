import { describe, expect, it } from 'vitest';
import { FRAME, RATE, Segmenter } from '../src/lib/vad';

/** Frames of quiet noise and a louder tone, by duration in ms. */
function audio(parts: [ms: number, loud: boolean][]): Float32Array[] {
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.002;
  const out: Float32Array[] = [];
  let t = 0;
  for (const [ms, loud] of parts) {
    for (let f = 0; f < ms / 30; f++) {
      const fr = new Float32Array(FRAME);
      for (let i = 0; i < FRAME; i++, t++) fr[i] = rnd() + (loud ? 0.2 * Math.sin((t * 2 * Math.PI * 220) / RATE) : 0);
      out.push(fr);
    }
  }
  return out;
}

const run = (frames: Float32Array[]) => {
  const seg = new Segmenter();
  return frames.flatMap((f) => seg.push(f)).map((u) => Math.round((u.pcm.length / RATE) * 1000));
};

describe('Segmenter', () => {
  it('cuts one utterance at a pause, with a little before and after', () => {
    const lens = run(audio([[900, false], [600, true], [1200, false]]));
    expect(lens).toHaveLength(1);
    expect(lens[0]).toBeGreaterThan(800);
    expect(lens[0]).toBeLessThan(1300);
  });

  it('drops clicks', () => {
    expect(run(audio([[900, false], [60, true], [1200, false]]))).toEqual([]);
  });

  it('splits two phrases with a pause between', () => {
    expect(run(audio([[900, false], [500, true], [900, false], [500, true], [900, false]]))).toHaveLength(2);
  });

  it('cuts long speech into overlapping windows', () => {
    const seg = new Segmenter();
    const us = audio([[900, false], [12000, true], [1000, false]]).flatMap((f) => seg.push(f));
    // 12.3 s with pre-roll: 0–7 s, 5–12 s, 10 s–end. Each repeats the last 2 s of the one before,
    // so nothing said across a cut is lost.
    expect(us.map((u) => u.cont)).toEqual([false, true, true]);
    const lens = us.map((u) => (u.pcm.length / RATE) * 1000);
    expect(Math.max(...lens)).toBeLessThanOrEqual(7100);
    expect(lens.reduce((a, b) => a + b, 0)).toBeGreaterThan(12300 + 2 * 1900);
  });
});

describe('Segmenter.tail', () => {
  it('gives the last part of the utterance in progress, and nothing between utterances', () => {
    const seg = new Segmenter();
    expect(seg.tail(1000)).toBeNull();
    for (const f of audio([[900, false], [2000, true]])) seg.push(f);
    expect(seg.speaking).toBe(true);
    const t = seg.tail(1000)!;
    expect(Math.round((t.length / RATE) * 1000)).toBeCloseTo(1000, -2);
    for (const f of audio([[1000, false]])) seg.push(f);
    expect(seg.tail(1000)).toBeNull();
  });
});

describe('Segmenter.tail trim', () => {
  it('leaves out the silence at the end when asked', () => {
    const seg = new Segmenter();
    for (const f of audio([[900, false], [1500, true], [450, false]])) seg.push(f);
    expect(seg.speaking).toBe(true);
    const full = seg.tail(5000)!;
    const trimmed = seg.tail(5000, true)!;
    expect(trimmed.length).toBeLessThan(full.length - RATE * 0.2);
  });
});
