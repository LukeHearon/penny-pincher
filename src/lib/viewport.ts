import type { BinPos } from './types';
import { FRAME, bounds, fitCamera, freeSpot, type Box, type Camera, type Grid, type Size } from './layout';

/**
 * How far the free-layout camera may zoom out, and keeping every bin where it can see.
 *
 * The camera fits itself to the bins. If it could zoom out without limit, a bin dragged past the
 * edge would make it zoom out, which drags the bin further, which zooms out again. So the camera
 * holds still during a drag, it never zooms out past `minScale`, and a bin that ends up outside
 * the area the camera can show is moved back into it.
 */

type Frame = typeof FRAME;

/** The largest scale at which n cells, packed in a tidy grid of any column count, fit in W × H. */
export function compactScale(n: number, cell: Size, W: number, H: number, maxZoom = Infinity, frame: Frame = FRAME): number {
  let best = 0;
  const count = Math.max(1, n);
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const s = Math.min(W / (cols * cell.w + frame.left + frame.right), H / (rows * cell.h + frame.top + frame.bottom));
    if (s > best) best = s;
  }
  return Math.min(best, maxZoom);
}

/**
 * The smallest scale the camera may use: the tidy fit of n cells, zoomed out by `rows` more rows
 * of cells over the board's height.
 */
export function minScale(n: number, cell: Size, W: number, H: number, maxZoom = Infinity, rows = 2, frame: Frame = FRAME): number {
  const s0 = compactScale(n, cell, W, H, maxZoom, frame);
  return H / (H / s0 + rows * cell.h);
}

/** How much of the board (in board units, frame taken off) the camera shows at scale s. */
export function viewSize(s: number, W: number, H: number, frame: Frame = FRAME): Size {
  return { w: Math.max(0, W / s - frame.left - frame.right), h: Math.max(0, H / s - frame.top - frame.bottom) };
}

/** The camera for the bins: frozen while one is dragged, so the pointer maps to the same board point. */
export function cameraFor(
  boxes: Box[],
  W: number,
  H: number,
  opts: { maxZoom: number; minScale: number; frozen?: Camera | null },
): Camera | null {
  if (opts.frozen) return { ...opts.frozen };
  const b = bounds(boxes);
  if (!b || !W || !H) return null;
  return fitCamera(b, W, H, opts.maxZoom, FRAME, opts.minScale);
}

/** The board point under a screen point (px from the board's top-left). */
export function toBoard(c: Camera, x: number, y: number): BinPos {
  return { x: (x - c.tx) / c.s, y: (y - c.ty) / c.s };
}

/**
 * Where to put a window of size V: around `keep` if it fits, and as close as it can get to also
 * holding `want`. If `keep` doesn't fit, centred on it.
 */
export function placeWindow(keep: Box | null, want: Box | null, V: Size): Box {
  const axis = (k0: number, k1: number, w0: number, w1: number, v: number): number => {
    if (k1 - k0 > v) return (k0 + k1) / 2 - v / 2;
    const lo = k1 - v;
    const hi = k0;
    const mid = (Math.min(k0, w0) + Math.max(k1, w1)) / 2 - v / 2;
    return Math.min(hi, Math.max(lo, mid));
  };
  const k = keep ?? want;
  if (!k) return { x: 0, y: 0, ...V };
  const w = want ?? k;
  return {
    x: axis(k.x, k.x + k.w, w.x, w.x + w.w, V.w),
    y: axis(k.y, k.y + k.h, w.y, w.y + w.h, V.h),
    ...V,
  };
}

/** The nearest position for a box of size s to lie inside `area` (its top-left edge, if it's bigger). */
export function clampInto(p: BinPos, s: Size, area: Box): BinPos {
  const c = (v: number, len: number, a0: number, alen: number) => (len >= alen ? a0 : Math.min(a0 + alen - len, Math.max(a0, v)));
  return { x: c(p.x, s.w, area.x, area.w), y: c(p.y, s.h, area.y, area.h) };
}

const inside = (b: Box, a: Box) => b.x >= a.x - 0.5 && b.y >= a.y - 0.5 && b.x + b.w <= a.x + a.w + 0.5 && b.y + b.h <= a.y + a.h + 0.5;

/**
 * Where a dropped item goes: the nearest free spot to `pos` that the camera can show at its
 * smallest scale (a window of size V that keeps the other items in view).
 */
export function dropInView(pos: BinPos, s: Size, others: Box[], V: Size, g: Grid | null): BinPos {
  if (!Number.isFinite(V.w) || !Number.isFinite(V.h)) return freeSpot(pos, s, others, g);
  const area = placeWindow(bounds(others), { ...pos, ...s }, V);
  const want = inside({ ...pos, ...s }, area) ? pos : clampInto(pos, s, area);
  return freeSpot(want, s, others, g, area);
}

/**
 * Move items that lie outside what the camera can show (a window of size V) back into it, each to
 * the nearest free spot. Items that already fit together are left alone. The window is centred
 * on the median item, so one far-off item doesn't drag the window away from the rest.
 */
export function keepInView(items: { key: string; pos: BinPos; size: Size }[], V: Size, g: Grid | null): Map<string, BinPos> {
  const out = new Map(items.map((it) => [it.key, it.pos]));
  const all = items.map((it) => ({ ...it.pos, ...it.size }));
  const b = bounds(all);
  if (!b || (b.w <= V.w + 0.5 && b.h <= V.h + 0.5)) return out;
  const median = (v: number[]) => {
    const s = [...v].sort((a, c) => a - c);
    return s[Math.floor(s.length / 2)];
  };
  const cx = median(all.map((a) => a.x + a.w / 2));
  const cy = median(all.map((a) => a.y + a.h / 2));
  // Keep the window over the board's own bounds where it can, so it doesn't hang off an edge.
  const area: Box = {
    x: Math.min(b.x + b.w - V.w, Math.max(b.x, cx - V.w / 2)),
    y: Math.min(b.y + b.h - V.h, Math.max(b.y, cy - V.h / 2)),
    ...V,
  };
  const keep: Box[] = [];
  const away: typeof items = [];
  items.forEach((it, i) => (inside(all[i], area) ? keep.push(all[i]) : away.push(it)));
  const dist = (it: (typeof items)[number]) => {
    const p = clampInto(it.pos, it.size, area);
    return Math.hypot(p.x - it.pos.x, p.y - it.pos.y);
  };
  away.sort((a, c) => dist(a) - dist(c));
  for (const it of away) {
    const p = freeSpot(clampInto(it.pos, it.size, area), it.size, keep, g, area);
    out.set(it.key, { x: Math.round(p.x), y: Math.round(p.y) });
    keep.push({ ...p, ...it.size });
  }
  return out;
}

/**
 * A new bin dropped on the board with the pointer at board point `at`: where every item stands with
 * the new one added under `key`. The pointer holds the bin by the middle of its body; it goes to the
 * nearest free spot there that the camera can show (as dropInView), a free cell with the grid on.
 */
export function dropNewItem(
  key: string,
  at: BinPos,
  size: Size,
  all: Record<string, BinPos>,
  sizes: Record<string, Size>,
  V: Size,
  g: Grid | null,
): Record<string, BinPos> {
  const want = { x: at.x - size.w / 2, y: at.y - size.h * 0.6 };
  const others = Object.keys(all).map((k) => ({ ...all[k], ...(sizes[k] ?? size) }));
  const p = dropInView(want, size, others, V, g);
  return { ...all, [key]: { x: Math.round(p.x), y: Math.round(p.y) } };
}
