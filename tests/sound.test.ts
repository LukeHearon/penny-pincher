import { describe, expect, it } from 'vitest';
import { weightOf, volumeGain, LEVEL, CALIBRATION, HIT, hitStrength, paperHit, toUnits, voiceLimiter } from '../src/lib/sound';

describe('sound', () => {
  it('weighs amounts on a log scale', () => {
    expect(weightOf(0)).toBe(0);
    expect(weightOf(900)).toBeCloseTo(1 / 3, 2);
    expect(weightOf(-9900)).toBeCloseTo(2 / 3, 2);
    expect(weightOf(5_000_00)).toBe(1);
  });
  it('is silent where there is no audio (tests, servers)', () => {
    expect(() => paperHit(500, 1234, 'tote', 0.5)).not.toThrow();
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
  it('is silent for slow hits and grows with impact speed', () => {
    expect(hitStrength(0)).toBe(0);
    expect(hitStrength(HIT.min)).toBe(0);
    expect(hitStrength((HIT.min + HIT.full) / 2)).toBeCloseTo(0.5, 5);
    expect(hitStrength(HIT.full * 3)).toBe(1);
    // A ball resting on the pile reports gravity's pull for one step (1400/120 units/s).
    expect(hitStrength(1400 / 120)).toBe(0);
  });
  it('converts screen speeds by their gravity', () => {
    expect(toUnits(2300, 2300)).toBe(1400);
  });
  it('limits how many hits sound at once, letting firm ones through first', () => {
    const allow = voiceLimiter({ max: 4, window: 140, gap: 18, firm: 0.35 });
    // Thirty balls hitting in the same 100 ms.
    let n = 0;
    for (let i = 0; i < 30; i++) if (allow(i * 3, 0.9)) n++;
    expect(n).toBeLessThanOrEqual(4);
    expect(n).toBeGreaterThan(1);
    // Too soon after the last one.
    const b = voiceLimiter({ max: 4, window: 140, gap: 18, firm: 0.35 });
    expect(b(0, 1)).toBe(true);
    expect(b(5, 1)).toBe(false);
    expect(b(20, 1)).toBe(true);
    // Half full: a soft hit waits, a firm one plays.
    expect(b(40, 0.1)).toBe(false);
    expect(b(41, 0.8)).toBe(true);
    // The window frees up.
    expect(b(400, 0.1)).toBe(true);
  });
});
