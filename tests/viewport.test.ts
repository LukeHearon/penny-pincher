import { describe, expect, it } from 'vitest';
import { isOnGrid, makeGrid, overlaps, type Box, type Camera } from '../src/lib/layout';
import { cameraFor, clampInto, dropNewItem, dropOnFloor, toBoard, visibleArea } from '../src/lib/viewport';

const bin = { w: 160, h: 150 };
const g = makeGrid(bin);
const W = 1200;
const H = 700;

/** n bins in rows of `per`, on the grid. */
function rows(n: number, per: number): Box[] {
  return Array.from({ length: n }, (_, i) => ({ x: (i % per) * g.w, y: Math.floor(i / per) * g.h, ...bin }));
}

const inside = (b: Box, a: Box) => b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1;

describe('drag feedback loop', () => {
  const boxes = rows(12, 6);
  const start = cameraFor(boxes, W, H, { maxZoom: 1.6 })!;
  // The pointer holds the bin at the board's right edge.
  const pointer = { x: W - 2, y: H / 2 };

  it('a frozen camera does not change scale while the dragged bin sits past the edge', () => {
    let cam: Camera = start;
    let held = toBoard(cam, pointer.x, pointer.y);
    for (let i = 0; i < 50; i++) {
      const dragged = { ...held, ...bin };
      cam = cameraFor([...boxes.slice(1), dragged], W, H, { maxZoom: 1.6, frozen: start })!;
      held = toBoard(cam, pointer.x, pointer.y);
    }
    expect(cam).toEqual(start);
    expect(held).toEqual(toBoard(start, pointer.x, pointer.y));
  });

  it('an unfrozen camera would run away (the bug the freeze prevents)', () => {
    let cam: Camera = start;
    let held = toBoard(cam, pointer.x, pointer.y);
    for (let i = 0; i < 50; i++) {
      cam = cameraFor([...boxes.slice(1), { ...held, ...bin }], W, H, { maxZoom: 1.6 })!;
      held = toBoard(cam, pointer.x, pointer.y);
    }
    expect(cam.s).toBeLessThan(start.s / 3);
  });

  it('one drop at the edge zooms out only enough to show it', () => {
    const others = boxes.slice(1);
    const view = visibleArea(start, W, H);
    const at = dropOnFloor(toBoard(start, pointer.x, pointer.y), bin, others, view, null);
    expect(others.some((o) => overlaps({ ...at, ...bin }, o))).toBe(false);
    const c = cameraFor([...others, { ...at, ...bin }], W, H, { maxZoom: 1.6 })!;
    expect(c.s).toBeGreaterThan(start.s * 0.6);
  });
});

describe('dropping on the floor', () => {
  const others = rows(11, 6);
  const view = visibleArea(cameraFor(others, W, H, { maxZoom: 1.6 })!, W, H);

  it('stays where it was put, however far from the other bins', () => {
    const far = { x: view.x + view.w - bin.w, y: view.y + view.h - bin.h };
    expect(dropOnFloor(far, bin, others, view, null)).toEqual(far);
    // Without a view (nothing to keep it on screen), anywhere at all.
    expect(dropOnFloor({ x: 9000, y: -4000 }, bin, others, null, null)).toEqual({ x: 9000, y: -4000 });
  });

  it('is taken as dropped at the floor\'s edge when let go past it (over the hand)', () => {
    const edge = { x: view.x + 40, y: view.y + view.h - bin.h };
    const at = dropOnFloor({ x: edge.x, y: edge.y + 300 }, bin, others, view, null);
    expect(others.some((o) => overlaps({ ...at, ...bin }, o))).toBe(false);
    // The nearest free spot to that edge: never far away, even when the floor in view is full.
    expect(Math.hypot(at.x - edge.x, at.y - edge.y)).toBeLessThan(bin.h * 1.5);
  });

  it('a full floor in view does not send it to a far free spot', () => {
    const full = rows(12, 6);
    const v = visibleArea(cameraFor(full, W, H, { maxZoom: 1.6 })!, W, H);
    const want = { x: 5 * g.w, y: 1 * g.h + 30 };
    const at = dropOnFloor(want, bin, full, v, g);
    expect(Math.hypot(at.x - want.x, at.y - want.y)).toBeLessThan(g.h * 1.5);
  });

  it('takes a free cell on the grid', () => {
    const at = dropOnFloor({ x: 10, y: 10 }, bin, others, view, g);
    expect(others.some((o) => overlaps({ ...at, ...bin }, o, 0))).toBe(false);
    expect(isOnGrid(at, bin, g)).toBe(true);
  });

  it('clamps a box into an area', () => {
    const a = { x: 0, y: 0, w: 500, h: 300 };
    expect(clampInto({ x: 900, y: -50 }, bin, a)).toEqual({ x: 340, y: 0 });
    expect(clampInto({ x: 20, y: 20 }, bin, a)).toEqual({ x: 20, y: 20 });
  });
});

describe('dropNewItem', () => {
  const open = null;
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
  it('lands on the floor in view, however far off it was dropped', () => {
    const view = { x: 0, y: 0, w: 600, h: 400 };
    const out = dropNewItem('new', { x: 5000, y: 3000 }, bin, { a: { x: 0, y: 0 } }, { a: bin }, view, null);
    expect(inside({ ...out.new, ...bin }, view)).toBe(true);
  });
});
