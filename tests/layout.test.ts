import { describe, expect, it } from 'vitest';
import { bounds, fitCamera, freeSpot, isOnGrid, makeGrid, overlaps, placeAll, snapAll, snapPos } from '../src/lib/layout';

const bin = { w: 160, h: 150 };
const can = { w: 160, h: 170 };
const g = makeGrid(bin);

describe('grid', () => {
  it('snaps a bin to the nearest cell', () => {
    expect(snapPos({ x: 180, y: 160 }, bin, g)).toEqual({ x: g.w, y: g.h });
    expect(snapPos({ x: 70, y: -60 }, bin, g)).toEqual({ x: 0, y: 0 });
  });

  it('stands a taller item on the cell floor', () => {
    const p = snapPos({ x: 2, y: -18 }, can, g);
    expect(p).toEqual({ x: 0, y: bin.h - can.h });
    expect(p.y + can.h).toBe(bin.h);
  });

  it('knows when an item is on the grid', () => {
    expect(isOnGrid({ x: g.w * 2, y: g.h }, bin, g)).toBe(true);
    expect(isOnGrid({ x: g.w * 2 + 3, y: g.h }, bin, g)).toBe(false);
  });
});

describe('freeSpot', () => {
  it('takes the wanted cell when it is free', () => {
    expect(freeSpot({ x: 5, y: 5 }, bin, [], g)).toEqual({ x: 0, y: 0 });
  });

  it('moves to the nearest free cell when taken', () => {
    const p = freeSpot({ x: 10, y: 0 }, bin, [{ x: 0, y: 0, ...bin }], g);
    expect(overlaps({ ...p, ...bin }, { x: 0, y: 0, ...bin }, 0)).toBe(false);
    expect(Math.abs(p.x) + Math.abs(p.y)).toBeLessThanOrEqual(g.h);
  });

  it('off the grid, slides just clear of the other bin', () => {
    const p = freeSpot({ x: 100, y: 0 }, bin, [{ x: 0, y: 0, ...bin }], null);
    expect(overlaps({ ...p, ...bin }, { x: 0, y: 0, ...bin })).toBe(false);
    expect(Math.hypot(p.x - 100, p.y)).toBeLessThan(120);
  });
});

describe('snapAll', () => {
  it('puts every item in its own cell', () => {
    const items = [
      { key: 'a', pos: { x: 3, y: 4 }, size: bin },
      { key: 'b', pos: { x: 20, y: 10 }, size: bin },
      { key: 'c', pos: { x: 400, y: 2 }, size: can },
    ];
    const out = snapAll(items, g);
    const boxes = items.map((i) => ({ ...out.get(i.key)!, ...i.size }));
    for (const [i, b] of boxes.entries()) {
      expect(isOnGrid(b, items[i].size, g)).toBe(true);
      for (const o of boxes.slice(i + 1)) expect(overlaps(b, o, 0)).toBe(false);
    }
  });
});

describe('snapAll rows', () => {
  it('keeps rows and columns when the bins start off the grid', () => {
    // Two rows, a little farther apart than the grid, starting halfway into a cell.
    const items = [
      { key: 'a', pos: { x: 90, y: 59 }, size: bin },
      { key: 'b', pos: { x: 270, y: 59 }, size: bin },
      { key: 'c', pos: { x: 90, y: 233 }, size: bin },
    ];
    const out = snapAll(items, g);
    expect(out.get('a')).toEqual({ x: 0, y: 0 });
    expect(out.get('b')).toEqual({ x: g.w, y: 0 });
    expect(out.get('c')).toEqual({ x: 0, y: g.h });
  });
});

describe('placeAll', () => {
  it('keeps saved spots and puts a new bin next to its category', () => {
    const out = placeAll(
      [
        { key: 'a', size: bin, pos: { x: 0, y: 0 }, group: 'g1' },
        { key: 'b', size: bin, pos: { x: 0, y: 600 }, group: 'g2' },
        { key: 'n', size: bin, group: 'g1' },
      ],
      g,
    );
    expect(out.get('a')).toEqual({ x: 0, y: 0 });
    expect(out.get('n')).toEqual({ x: g.w, y: 0 });
  });
});

describe('fitCamera', () => {
  it('fits and centres the bins', () => {
    const b = bounds([
      { x: 0, y: 0, ...bin },
      { x: 500, y: 300, ...bin },
    ])!;
    const frame = { top: 0, right: 0, bottom: 0, left: 0 };
    const cam = fitCamera(b, 1320, 900, Infinity, frame);
    expect(cam.s).toBeCloseTo(2);
    expect(cam.tx + b.x * cam.s).toBeCloseTo(0);
    expect(cam.ty + (b.y + b.h) * cam.s).toBeCloseTo(900);
    expect(fitCamera(b, 1320, 900, 1.6, frame).s).toBe(1.6);
  });
});
