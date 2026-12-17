import { describe, expect, it } from 'vitest';
import { PEEL_MAX, PEEL_TEAR, peelTarget, peelTears, springSettled, stepSpring, type Spring } from '../src/lib/peel';

describe('peel', () => {
  it('bends more the further it is pulled, up to the tear', () => {
    expect(peelTarget(0)).toBe(0);
    expect(peelTarget(-10)).toBe(0);
    expect(peelTarget(10)).toBeLessThan(peelTarget(20));
    expect(peelTarget(PEEL_TEAR)).toBeCloseTo(PEEL_MAX);
    expect(peelTarget(PEEL_TEAR * 3)).toBeCloseTo(PEEL_MAX);
    // Quick at first: half the pull is more than half the bend.
    expect(peelTarget(PEEL_TEAR / 2)).toBeGreaterThan(PEEL_MAX / 2);
  });

  it('tears off past the threshold', () => {
    expect(peelTears(PEEL_TEAR - 1)).toBe(false);
    expect(peelTears(PEEL_TEAR)).toBe(true);
  });

  it('springs back flat with a small overshoot, and settles', () => {
    let s: Spring = { x: 60, v: 0 };
    let min = Infinity;
    let t = 0;
    while (!springSettled(s, 0) && t < 3) {
      s = stepSpring(s, 0, 1 / 60);
      min = Math.min(min, s.x);
      t += 1 / 60;
    }
    expect(t).toBeLessThan(1.5);
    expect(min).toBeLessThan(0);
    expect(min).toBeGreaterThan(-20);
  });

  it('is stable on a slow frame', () => {
    const s = stepSpring({ x: 100, v: 0 }, 0, 0.5);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(Math.abs(s.x)).toBeLessThan(100);
  });
});
