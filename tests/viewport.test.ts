import { describe, expect, it } from 'vitest';
import { bounds, isOnGrid, makeGrid, overlaps, type Box, type Camera } from '../src/lib/layout';
import { cameraFor, clampInto, compactScale, dropInView, dropNewItem, keepInView, minScale, placeWindow, toBoard, viewSize } from '../src/lib/viewport';

const bin = { w: 160, h: 150 };
const g = makeGrid(bin);
const W = 1200;
const H = 700;

/** n bins in rows of `per`, on the grid. */
function rows(n: number, per: number): Box[] {
  return Array.from({ length: n }, (_, i) => ({ x: (i % per) * g.w, y: Math.floor(i / per) * g.h, ...bin }));
}

const inside = (b: Box, a: Box) => b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1;

describe('zoom limit', () => {
  it('lets the camera zoom out two rows past a tidy grid, and no further', () => {
    const s0 = compactScale(12, g, W, H);
    const min = minScale(12, g, W, H);
    expect(min).toBeLessThan(s0);
    // At the smallest scale the board shows exactly two more rows of cells.
    expect(H / min - H / s0).toBeCloseTo(2 * g.h);
  });

  it('never fits a camera below the smallest scale', () => {
    const min = minScale(12, g, W, H);
    const far = [...rows(11, 6), { x: 9000, y: 9000, ...bin }];
    const c = cameraFor(far, W, H, { maxZoom: 1.6, minScale: min })!;
    expect(c.s).toBe(min);
  });
});

describe('drag feedback loop', () => {
  const min = minScale(12, g, W, H);
  const boxes = rows(12, 6);
  const start = cameraFor(boxes, W, H, { maxZoom: 1.6, minScale: min })!;
  // The pointer holds the bin at the board's right edge.
  const pointer = { x: W - 2, y: H / 2 };

  it('a frozen camera does not change scale while the dragged bin sits past the edge', () => {
    let cam: Camera = start;
    let held = toBoard(cam, pointer.x, pointer.y);
    for (let i = 0; i < 50; i++) {
      const dragged = { ...held, ...bin };
      cam = cameraFor([...boxes.slice(1), dragged], W, H, { maxZoom: 1.6, minScale: min, frozen: start })!;
      held = toBoard(cam, pointer.x, pointer.y);
    }
    expect(cam).toEqual(start);
    expect(held).toEqual(toBoard(start, pointer.x, pointer.y));
  });

  it('an unfrozen camera would run away (the bug), but stops at the zoom limit', () => {
    let cam: Camera = start;
    let held = toBoard(cam, pointer.x, pointer.y);
    for (let i = 0; i < 50; i++) {
      cam = cameraFor([...boxes.slice(1), { ...held, ...bin }], W, H, { maxZoom: 1.6, minScale: min })!;
      held = toBoard(cam, pointer.x, pointer.y);
    }
    expect(cam.s).toBeLessThan(start.s);
    expect(cam.s).toBeGreaterThanOrEqual(min);
  });

  it('a drop far away lands where the camera can show it, and the refit stays within the limit', () => {
    const others = boxes.slice(1);
    const V = viewSize(min, W, H);
    const at = dropInView({ x: 5000, y: 3000 }, bin, others, V, null);
    const all = [...others, { ...at, ...bin }];
    expect(others.some((o) => overlaps({ ...at, ...bin }, o))).toBe(false);
    const c = cameraFor(all, W, H, { maxZoom: 1.6, minScale: min })!;
    expect(c.s).toBeGreaterThanOrEqual(min - 1e-9);
    // Every bin is on screen.
    const view = { ...toBoard(c, 0, 0), w: W / c.s, h: H / c.s };
    for (const b of all) expect(inside(b, view)).toBe(true);
    // And it went toward where it was dropped (down and right of the others).
    const ob = bounds(others)!;
    expect(at.x + bin.w).toBeGreaterThan(ob.x + ob.w);
  });

  it('a drop on the grid lands on a free cell inside the view', () => {
    const others = boxes.slice(1);
    const V = viewSize(min, W, H);
    const at = dropInView({ x: -4000, y: 200 }, bin, others, V, g);
    expect(others.some((o) => overlaps({ ...at, ...bin }, o, 0))).toBe(false);
    expect(Number.isInteger(at.x / g.w)).toBe(true);
    const area = placeWindow(bounds(others), { ...at, ...bin }, V);
    expect(inside({ ...at, ...bin }, area)).toBe(true);
  });

  it('a drop inside the view stays where it was put', () => {
    const others = boxes.slice(1);
    const at = dropInView({ x: 0, y: 2 * g.h }, bin, others, viewSize(min, W, H), null);
    expect(at).toEqual({ x: 0, y: 2 * g.h });
  });
});

describe('keeping a saved layout in view', () => {
  const min = minScale(12, g, W, H);
  const V = viewSize(min, W, H);

  it('leaves a layout that fits alone', () => {
    const items = rows(12, 6).map((b, i) => ({ key: `b${i}`, pos: { x: b.x, y: b.y }, size: bin }));
    const out = keepInView(items, V, null);
    for (const it of items) expect(out.get(it.key)).toEqual(it.pos);
  });

  it('pulls far-off bins back next to the rest, without overlaps', () => {
    const items = rows(10, 6).map((b, i) => ({ key: `b${i}`, pos: { x: b.x, y: b.y }, size: bin }));
    items.push({ key: 'far', pos: { x: 20000, y: 400 }, size: bin }, { key: 'up', pos: { x: 300, y: -9000 }, size: bin });
    const out = keepInView(items, V, null);
    for (const it of items.slice(0, 10)) expect(out.get(it.key)).toEqual(it.pos);
    const boxes = items.map((it) => ({ ...out.get(it.key)!, ...it.size }));
    const b = bounds(boxes)!;
    expect(b.w).toBeLessThanOrEqual(V.w + 1);
    expect(b.h).toBeLessThanOrEqual(V.h + 1);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j], 0), `${i} ${j}`).toBe(false);
  });
});

describe('helpers', () => {
  it('clamps a box into an area', () => {
    const a = { x: 0, y: 0, w: 500, h: 300 };
    expect(clampInto({ x: 900, y: -50 }, bin, a)).toEqual({ x: 340, y: 0 });
    expect(clampInto({ x: 20, y: 20 }, bin, a)).toEqual({ x: 20, y: 20 });
  });

  it('places the window around what must stay, leaning toward the drop', () => {
    const keep = { x: 0, y: 0, w: 400, h: 200 };
    const w = placeWindow(keep, { x: 2000, y: 0, ...bin }, { w: 1000, h: 600 });
    expect(w.x).toBe(0);
    expect(inside(keep, w)).toBe(true);
    const left = placeWindow(keep, { x: -2000, y: 0, ...bin }, { w: 1000, h: 600 });
    expect(left.x).toBe(-600);
  });
});

describe('dropNewItem', () => {
  const open = { w: Infinity, h: Infinity };
  it('puts a new bin under the pointer, held by the middle of its body', () => {
    const out = dropNewItem('new', { x: 200, y: 150 }, bin, {}, {}, open, null);
    expect(out.new).toEqual({ x: 200 - bin.w / 2, y: 150 - bin.h * 0.6 });
  });
  it('keeps every other item where it is and moves off one in the way', () => {
    const all = { a: { x: 120, y: 60 } };
    const out = dropNewItem('new', { x: 200, y: 150 }, bin, all, { a: bin }, open, null);
    expect(out.a).toEqual(all.a);
    expect(overlaps({ ...out.new, ...bin }, { ...all.a, ...bin })).toBe(false);
  });
  it('takes a free cell with the grid on', () => {
    const out = dropNewItem('new', { x: 200, y: 150 }, bin, { a: { x: 0, y: 0 } }, { a: bin }, open, g);
    expect(isOnGrid(out.new, bin, g)).toBe(true);
    expect(out.new).not.toEqual({ x: 0, y: 0 });
  });
  it('lands where the camera can show it, however far off it was dropped', () => {
    const V = { w: 600, h: 400 };
    const out = dropNewItem('new', { x: 5000, y: 3000 }, bin, { a: { x: 0, y: 0 } }, { a: bin }, V, null);
    const b = bounds([{ ...out.a, ...bin }, { ...out.new, ...bin }])!;
    expect(b.w).toBeLessThanOrEqual(V.w + 0.5);
    expect(b.h).toBeLessThanOrEqual(V.h + 0.5);
  });
});
