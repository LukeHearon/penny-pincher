import { describe, expect, it } from 'vitest';
import { weightOf, sound } from '../src/lib/sound';

describe('sound', () => {
  it('weighs amounts on a log scale', () => {
    expect(weightOf(0)).toBe(0);
    expect(weightOf(900)).toBeCloseTo(1 / 3, 2);
    expect(weightOf(-9900)).toBeCloseTo(2 / 3, 2);
    expect(weightOf(5_000_00)).toBe(1);
  });
  it('is silent where there is no audio (tests, servers)', () => {
    expect(() => sound.land(1234, 0.5)).not.toThrow();
  });
});
