import { describe, expect, test } from 'vitest';
import { getWorld, step, syncWorld } from '../src/pile';
import { CAN, TOTE } from '../src/scene/view';

describe('pile', () => {
  for (const [name, m] of [
    ['can', CAN],
    ['tote', TOTE],
  ] as const) {
    test(`${name}: a pile comes to rest, so its bin stops redrawing`, () => {
      const key = `rest-${name}`;
      syncWorld(key, Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, amount: 900 + i * 1311 })), m);
      const w = getWorld(key)!;
      let last = -1;
      for (let f = 0; f < 60 * 5; f++) if (step(w, 1 / 60)) last = f;
      expect(last).toBeLessThan(60 * 3);
    });
  }

  test('a sleeping pile wakes when a ball is added', () => {
    const key = 'wake';
    syncWorld(key, [{ id: 'a', amount: 1000 }], TOTE);
    const w = getWorld(key)!;
    for (let f = 0; f < 60 * 5; f++) step(w, 1 / 60);
    expect(step(w, 1 / 60)).toBe(false);
    syncWorld(key, [{ id: 'a', amount: 1000 }, { id: 'b', amount: 2000 }], TOTE);
    expect(step(w, 1 / 60)).toBe(true);
  });
});
