import type { BinPos } from './types';

/**
 * Free placement of bins on the board. Positions are the top-left corner of each item in board
 * units (CSS px at zoom 1). With the grid on, every item stands in a cell: centred across it and
 * standing on its bottom, so a can and a tote line up on the same floor.
 */

export interface Size {
  w: number;
  h: number;
}

export interface Box extends BinPos, Size {}

export interface Grid {
  /** Distance from one cell to the next. */
  w: number;
  h: number;
  /** Size of a bin, which a cell is made around. */
  bin: Size;
}

/** Room kept between two items that aren't on the grid. */
const PAD = 8;

export function makeGrid(bin: Size, gap = { x: 14, y: 26 }): Grid {
  return { w: bin.w + gap.x, h: bin.h + gap.y, bin };
}

export function overlaps(a: Box, b: Box, pad = PAD): boolean {
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}

/** The cell an item of size s at p falls in (by the middle of its bottom edge). */
export function cellOf(p: BinPos, s: Size, g: Grid): { cx: number; cy: number } {
  return {
    cx: Math.round((p.x + s.w / 2 - g.bin.w / 2) / g.w),
    cy: Math.round((p.y + s.h - g.bin.h) / g.h),
  };
}

/** Where an item of size s stands in cell (cx, cy). */
export function cellPos(cx: number, cy: number, s: Size, g: Grid): BinPos {
  return { x: cx * g.w + (g.bin.w - s.w) / 2, y: cy * g.h + (g.bin.h - s.h) };
}

export function snapPos(p: BinPos, s: Size, g: Grid): BinPos {
  const { cx, cy } = cellOf(p, s, g);
  return cellPos(cx, cy, s, g);
}

/**
 * The nearest spot to `want` where an item of size s doesn't touch any of `others`.
 * On the grid it is the nearest free cell; off the grid it searches outward in small steps.
 * With `area`, the spot must also lie wholly inside it (if none does, it returns as if there were none).
 */
export function freeSpot(want: BinPos, s: Size, others: Box[], g: Grid | null, area?: Box): BinPos {
  const inside = (p: BinPos) =>
    !area || (p.x >= area.x - 0.5 && p.y >= area.y - 0.5 && p.x + s.w <= area.x + area.w + 0.5 && p.y + s.h <= area.y + area.h + 0.5);
  const fits = (p: BinPos) => inside(p) && !others.some((o) => overlaps({ ...p, ...s }, o, g ? 0 : PAD));
  if (g) {
    const { cx, cy } = cellOf(want, s, g);
    const cands: { cx: number; cy: number; d: number }[] = [];
    const R = 12;
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        // Measure from where the item is, not from the cell's corner, so the closest cell wins.
        const p = cellPos(cx + dx, cy + dy, s, g);
        cands.push({ cx: cx + dx, cy: cy + dy, d: Math.hypot(p.x - want.x, (p.y - want.y) * 1.2) });
      }
    cands.sort((a, b) => a.d - b.d);
    for (const c of cands) {
      const p = cellPos(c.cx, c.cy, s, g);
      if (fits(p)) return p;
    }
    return cellPos(cx, cy, s, g);
  }
  if (fits(want)) return want;
  const step = 12;
  for (let ring = 1; ring < 80; ring++) {
    const n = ring * 8;
    let best: BinPos | null = null;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const p = { x: want.x + Math.cos(a) * ring * step, y: want.y + Math.sin(a) * ring * step };
      if (!fits(p)) continue;
      const d = Math.hypot(p.x - want.x, p.y - want.y);
      if (d < bestD) (best = p), (bestD = d);
    }
    if (best) return { x: Math.round(best.x), y: Math.round(best.y) };
  }
  return want;
}

export interface Item {
  key: string;
  size: Size;
  /** Saved position, if it has one. */
  pos?: BinPos;
  /** Category, to place a new bin next to its own. */
  group?: string;
}

/**
 * Positions for every item: saved ones as they are, and the rest (a bin added since the layout
 * was saved) in the nearest free spot after the last bin of its category, or after everything.
 */
export function placeAll(items: Item[], g: Grid | null): Map<string, BinPos> {
  const out = new Map<string, BinPos>();
  const boxes: Box[] = [];
  for (const it of items) {
    if (!it.pos) continue;
    out.set(it.key, it.pos);
    boxes.push({ ...it.pos, ...it.size });
  }
  for (const it of items) {
    if (it.pos) continue;
    const kin = items.filter((o) => o.pos && o.group && o.group === it.group);
    const from = (kin.length ? kin : items.filter((o) => o.pos)).map((o) => ({ ...o.pos!, ...o.size }));
    let want: BinPos = { x: 0, y: 0 };
    if (from.length) {
      // Right of the last one (bottom row first, then rightmost).
      const last = from.reduce((a, b) => (b.y > a.y + a.h / 2 || (Math.abs(b.y - a.y) <= a.h / 2 && b.x > a.x) ? b : a));
      want = { x: last.x + last.w + (g ? g.w - g.bin.w : PAD * 2), y: last.y + last.h - it.size.h };
    }
    const p = freeSpot(want, it.size, boxes, g);
    out.set(it.key, p);
    boxes.push({ ...p, ...it.size });
  }
  return out;
}

/**
 * Move every item to the nearest free cell, top rows first. The grid starts at the top-left
 * item, so a tidy arrangement keeps its rows and columns.
 */
export function snapAll(items: { key: string; pos: BinPos; size: Size }[], g: Grid): Map<string, BinPos> {
  const x0 = Math.min(...items.map((it) => it.pos.x + (it.size.w - g.bin.w) / 2));
  const y0 = Math.min(...items.map((it) => it.pos.y + it.size.h - g.bin.h));
  const order = [...items].sort((a, b) => a.pos.y + a.size.h - (b.pos.y + b.size.h) || a.pos.x - b.pos.x);
  const out = new Map<string, BinPos>();
  const boxes: Box[] = [];
  for (const it of order) {
    const p = freeSpot({ x: it.pos.x - x0, y: it.pos.y - y0 }, it.size, boxes, g);
    out.set(it.key, p);
    boxes.push({ ...p, ...it.size });
  }
  return out;
}

export function isOnGrid(p: BinPos, s: Size, g: Grid): boolean {
  const q = snapPos(p, s, g);
  return Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5;
}

/** Bounding box of a set of boxes (null when empty). */
export function bounds(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export interface Camera {
  /** Screen px per board unit. */
  s: number;
  /** Where board point (0, 0) is, in px from the board's top-left. */
  tx: number;
  ty: number;
}

/** Room around the bins on screen, in board units: category names above, balls over the rims. */
export const FRAME = { top: 34, right: 30, bottom: 12, left: 30 };

/** The camera that shows `b` (plus the frame) as large as fits in W × H, centred, up to maxZoom. */
export function fitCamera(b: Box, W: number, H: number, maxZoom = Infinity, frame = FRAME, minZoom = 0.05): Camera {
  const w = b.w + frame.left + frame.right;
  const h = b.h + frame.top + frame.bottom;
  const s = Math.max(0.05, minZoom, Math.min(W / w, H / h, maxZoom));
  return {
    s,
    tx: (W - w * s) / 2 - (b.x - frame.left) * s,
    ty: (H - h * s) / 2 - (b.y - frame.top) * s,
  };
}
