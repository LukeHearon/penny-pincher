import { expect, test, vi } from 'vitest';
import { whenIdle } from '../src/lib/idle';

test('whenIdle runs the work with a short slice where requestIdleCallback is missing (WebKit)', () => {
  vi.useFakeTimers();
  try {
    expect(typeof (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback).toBe('undefined');
    let left = -1;
    whenIdle((d) => (left = d.timeRemaining()));
    expect(left).toBe(-1);
    vi.advanceTimersByTime(100);
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(8);
  } finally {
    vi.useRealTimers();
  }
});
