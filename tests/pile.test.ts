import { describe, expect, test } from 'vitest';
import { BIN_VMAX, DT, VMAX, dropIn, getWorld, moveBin, onHit, onSpill, pickUpBin, putDownBin, returnSpot, step, syncWorld, type World } from '../src/pile';
import { HIT } from '../src/lib/sound';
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

describe('pile: moving a bin', () => {
  const items = (n: number, tag: string) => Array.from({ length: n }, (_, i) => ({ id: `${tag}${i}`, amount: 500 + ((i * 7919) % 40000) }));
  const speed = (b: { x: number; y: number; z: number; px: number; py: number; pz: number }) => Math.hypot(b.x - b.px, b.y - b.py, b.z - b.pz) / DT;

  /** Run a world for `seconds` at `fps`, the bin's velocity given by `vel(t)` (null: put down). */
  function run(w: World, seconds: number, fps: number, vel: (t: number) => { x: number; y: number } | null, each?: () => void) {
    const frames = Math.round(seconds * fps);
    let down = !w.held;
    for (let f = 0; f < frames; f++) {
      const v = vel(f / fps);
      if (v && !w.held) pickUpBin(w.key);
      if (v) moveBin(w.key, v);
      else if (!down) putDownBin(w.key);
      down = !v;
      step(w, 1 / fps);
      each?.();
    }
  }

  test('balls stay within a speed limit however hard the bin is shaken', () => {
    syncWorld('shake', items(24, 's'), TOTE);
    const w = getWorld('shake')!;
    let max = 0;
    let maxOut = 0;
    const off = onSpill((_w, _b, v) => (maxOut = Math.max(maxOut, Math.hypot(v.x, v.y, v.z))));
    // A pointer stutter: the bin reverses at an absurd speed every frame.
    run(w, 2, 60, (t) => ({ x: Math.round(t * 60) % 2 ? 9000 : -9000, y: 3000 }), () => {
      for (const b of w.bodies.values()) max = Math.max(max, speed(b));
    });
    off();
    expect(max).toBeLessThanOrEqual(VMAX * 1.25);
    expect(maxOut).toBeLessThanOrEqual(VMAX + BIN_VMAX);
  });

  test('a single ball slides in a jerked bin but never leaves the floor by much', () => {
    syncWorld('one', [{ id: 'x', amount: 4000 }], TOTE);
    const w = getWorld('one')!;
    run(w, 1, 60, () => null); // it drops in and settles
    const start = { ...w.bodies.get('x')! };
    let top = 0;
    run(w, 1.5, 60, (t) => (t < 0.4 ? { x: 700, y: 0 } : t < 0.8 ? { x: -700, y: 0 } : null), () => {
      top = Math.max(top, w.bodies.get('x')!.z);
    });
    const b = w.bodies.get('x')!;
    expect(Math.abs(b.x - start.x)).toBeGreaterThan(5);
    expect(top).toBeLessThan(TOTE.rim);
    expect(w.out.size).toBe(0);
  });

  test('a gently moved bin carries a ball along without it sliding', () => {
    syncWorld('gentle', [{ id: 'g', amount: 4000 }], TOTE);
    const w = getWorld('gentle')!;
    run(w, 1, 60, () => null);
    const x0 = w.bodies.get('g')!.x;
    // Speeding up to 200 units/s over a second: well under the floor's grip.
    run(w, 1, 60, (t) => ({ x: 200 * t, y: 0 }));
    expect(Math.abs(w.bodies.get('g')!.x - x0)).toBeLessThan(1);
  });

  for (const [name, m] of [
    ['tote', TOTE],
    ['can', CAN],
  ] as const) {
    test(`${name}: spilled balls that come back land inside and stay in`, () => {
      const key = `spill-${name}`;
      syncWorld(key, items(name === 'can' ? 40 : 30, `p${name}`), m);
      const w = getWorld(key)!;
      const spilled: string[] = [];
      const off = onSpill((ww, b) => ww === w && spilled.push(b.id));
      // Swing the bin back and forth hard: some balls fly out.
      run(w, 1.5, 60, (t) => ({ x: Math.floor(t * 4) % 2 ? -BIN_VMAX : BIN_VMAX, y: 0 }));
      expect(spilled.length).toBeGreaterThan(0);
      const first = new Set(spilled);
      // They come back while the bin is still being swung, and after it's put down.
      for (const id of first) dropIn(key, id);
      run(w, 1, 60, (t) => ({ x: Math.floor(t * 4) % 2 ? BIN_VMAX : -BIN_VMAX, y: 0 }));
      run(w, 3, 60, () => null);
      off();
      for (const id of first) {
        expect(spilled.filter((s) => s === id)).toHaveLength(1);
        const b = w.bodies.get(id)!;
        expect(b).toBeDefined();
        expect(Math.abs(b.x - m.topW / 2)).toBeLessThan(m.topW / 2 + b.r);
        expect(Math.abs(b.y - m.topD / 2)).toBeLessThan(m.topD / 2 + b.r);
      }
    });
  }

  test('the return spot is over the floor', () => {
    for (const m of [TOTE, CAN])
      for (let i = 0; i < 50; i++) {
        const s = returnSpot(m, `r${i}`, 10);
        expect(Math.abs(s.x - m.topW / 2)).toBeLessThanOrEqual(m.floorW / 2 - 10 + 1e-9);
        expect(Math.abs(s.y - m.topD / 2)).toBeLessThanOrEqual(m.floorD / 2 - 10 + 1e-9);
        expect(s.z).toBeGreaterThan(m.rim);
      }
  });

  test('the same at 30 fps and at 144 fps', () => {
    const out: Record<number, { x: number; y: number; z: number }[]> = {};
    for (const fps of [30, 144]) {
      const key = `fps${fps}`;
      syncWorld(key, items(8, 'f'), TOTE);
      const w = getWorld(key)!;
      run(w, 2.5, fps, (t) => (t < 0.5 ? { x: 600, y: -200 } : t < 1 ? { x: -300, y: 0 } : null));
      out[fps] = [...w.bodies.values()].map((b) => ({ x: b.x, y: b.y, z: b.z }));
    }
    const a = out[30];
    const b = out[144];
    expect(a.length).toBe(b.length);
    const mean = (ps: typeof a, k: 'x' | 'y' | 'z') => ps.reduce((s, p) => s + p[k], 0) / ps.length;
    for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(mean(a, k) - mean(b, k))).toBeLessThan(2);
  });

  test('balls report hits: a dropped ball hits hard, a resting pile is silent', () => {
    const hits: number[] = [];
    const off = onHit((w, _b, s) => w.key === 'hits' && hits.push(s));
    syncWorld('hits', items(5, 'h'), TOTE);
    const w = getWorld('hits')!;
    for (let f = 0; f < 120; f++) step(w, 1 / 60);
    hits.length = 0;
    for (let f = 0; f < 60; f++) step(w, 1 / 60);
    expect(Math.max(0, ...hits)).toBeLessThan(HIT.min);
    // A new ball drops in from above the rim.
    syncWorld('hits', [...items(5, 'h'), { id: 'new', amount: 3000 }], TOTE);
    for (let f = 0; f < 60; f++) step(w, 1 / 60);
    off();
    expect(Math.max(...hits)).toBeGreaterThan(HIT.full * 0.5);
  });
});
