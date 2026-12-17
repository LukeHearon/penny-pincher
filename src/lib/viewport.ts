import type { BinPos } from './types';
import { FRAME, bounds, fitCamera, freeSpot, type Box, type Camera, type Grid, type Size } from './layout';

/**
 * The free-layout camera, and where a dropped item lands.
 *
 * The camera fits itself to the bins. While a bin is held it holds still (`frozen`): if it refit
 * during a drag, a bin held past the edge would make it zoom out, which moves the bin further
 * out under the pointer, which zooms out again, without end. A dropped item lands on the floor
 * the frozen camera shows, so one drop can only take a bin as far as the screen's edge; the
 * camera then refits once to show everything. There is no limit on how far out bins may go.
 */

/** The part of the board the camera shows (board units), less the frame kept clear round the bins. */
export function visibleArea(c: Camera, W: number, H: number, frame = FRAME): Box {
  return {
    x: -c.tx / c.s + frame.left,
    y: -c.ty / c.s + frame.top,
    w: Math.max(0, W / c.s - frame.left - frame.right),
    h: Math.max(0, H / c.s - frame.top - frame.bottom),
  };
}

/** The camera for the bins: frozen while one is dragged, so the pointer maps to the same board point. */
export function cameraFor(
  boxes: Box[],
  W: number,
  H: number,
  opts: { maxZoom: number; frozen?: Camera | null },
): Camera | null {
  if (opts.frozen) return { ...opts.frozen };
  const b = bounds(boxes);
  if (!b || !W || !H) return null;
  return fitCamera(b, W, H, opts.maxZoom, FRAME);
}

/** The board point under a screen point (px from the board's top-left). */
export function toBoard(c: Camera, x: number, y: number): BinPos {
  return { x: (x - c.tx) / c.s, y: (y - c.ty) / c.s };
}

/** The nearest position for a box of size s to lie inside `area` (its top-left edge, if it's bigger). */
export function clampInto(p: BinPos, s: Size, area: Box): BinPos {
  const c = (v: number, len: number, a0: number, alen: number) => (len >= alen ? a0 : Math.min(a0 + alen - len, Math.max(a0, v)));
  return { x: c(p.x, s.w, area.x, area.w), y: c(p.y, s.h, area.y, area.h) };
}

/**
 * Where a dropped item goes: the nearest free spot to where it was let go. Dropped past the edge of
 * the floor in `view` (what the camera shows, e.g. over the hand; null: anywhere), it is taken
 * as dropped at that edge. The free spot may be just past it: the camera refits to show it.
 */
export function dropOnFloor(pos: BinPos, s: Size, others: Box[], view: Box | null, g: Grid | null): BinPos {
  return freeSpot(view ? clampInto(pos, s, view) : pos, s, others, g);
}

/**
 * A new bin dropped on the board with the pointer at board point `at`: where every item stands with
 * the new one added under `key`. The pointer holds the bin by the middle of its body; it goes to the
 * nearest free spot there on the floor in `view` (as dropOnFloor), a free cell with the grid on.
 */
export function dropNewItem(
  key: string,
  at: BinPos,
  size: Size,
  all: Record<string, BinPos>,
  sizes: Record<string, Size>,
  view: Box | null,
  g: Grid | null,
): Record<string, BinPos> {
  const want = { x: at.x - size.w / 2, y: at.y - size.h * 0.6 };
  const others = Object.keys(all).map((k) => ({ ...all[k], ...(sizes[k] ?? size) }));
  const p = dropOnFloor(want, size, others, view, g);
  return { ...all, [key]: { x: Math.round(p.x), y: Math.round(p.y) } };
}
