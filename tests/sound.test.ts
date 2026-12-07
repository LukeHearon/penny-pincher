import { describe, expect, it } from 'vitest';
import { weightOf, sound, volumeGain, LEVEL, CALIBRATION } from '../src/lib/sound';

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
  it('maps the volume slider perceptually', () => {
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(1)).toBe(1);
    expect(20 * Math.log10(volumeGain(0.5))).toBeCloseTo(-12, 0);
  });
  it('has a level and a calibration for every kind', () => {
    expect(Object.keys(CALIBRATION).sort()).toEqual(Object.keys(LEVEL).sort());
    for (const db of Object.values(LEVEL)) expect(db).toBeLessThan(-6);
  });
});
