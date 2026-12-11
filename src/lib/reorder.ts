// Drag-to-reorder math for the Budget tab: bins within and between categories, and the categories
// themselves. The UI (src/components/useReorderDrag.ts) reads the rows' live positions and asks these
// functions where the dragged row goes; while the drag lasts the rows are drawn in that order, and the
// drop commits it in one undoable step.
//
// Positions are "among the others": index k means the dragged item sits before the k-th item of the
// list without itself. That way the dragged item's own row never decides where it goes.

/** Vertical extent of one row, in client pixels (or any shared space). */
export interface Span {
  top: number;
  bottom: number;
}

/** Where a dragged bin goes: category `group` (index into the category list), position `index` among the others. */
export interface Slot {
  group: number;
  index: number;
}

/** A category's area (header and bins) and the spans of its bins other than the dragged one. */
export interface GroupSpans extends Span {
  items: Span[];
}

/**
 * How far (px) the pointer must cross a boundary before the target switches away from the current one,
 * so the order doesn't flip back and forth while the pointer rests on a boundary.
 */
export const HYSTERESIS_PX = 4;

/** How far (px) the pointer must move after a press before the press becomes a drag. */
export const DRAG_THRESHOLD_PX = 4;

const mid = (s: Span) => (s.top + s.bottom) / 2;

/** Position in a single list: the number of other rows whose middle is above `y`. */
export function listIndex(others: Span[], y: number): number {
  let k = 0;
  for (const s of others) if (mid(s) < y) k++;
  return k;
}

/**
 * Slot for a bin dragged to height `y`. The category is the one whose area holds `y`; between or past
 * the categories it is the nearest one. Within it, the position is `listIndex` over its other bins, so
 * the pointer over the header puts the bin first.
 */
export function groupedSlot(groups: GroupSpans[], y: number): Slot | null {
  if (!groups.length) return null;
  let best = 0;
  let bestDist = Infinity;
  for (let g = 0; g < groups.length; g++) {
    const { top, bottom } = groups[g];
    const d = y < top ? top - y : y > bottom ? y - bottom : 0;
    if (d < bestDist) {
      best = g;
      bestDist = d;
    }
  }
  return { group: best, index: listIndex(groups[best].items, y) };
}

/**
 * `resolve(y)` with hysteresis: keep `prev` while it is still the answer anywhere within `px` of the
 * pointer.
 */
export function sticky<T>(resolve: (y: number) => T, y: number, prev: T | null, same: (a: T, b: T) => boolean, px = HYSTERESIS_PX): T {
  const next = resolve(y);
  if (prev === null || same(next, prev)) return next;
  for (const dy of [-px, px]) if (same(resolve(y + dy), prev)) return prev;
  return next;
}

export const sameSlot = (a: Slot | null, b: Slot | null) => a === b || (!!a && !!b && a.group === b.group && a.index === b.index);

/** `list` with the item at `from` moved to position `to` among the others. */
export function moveToIndex<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return list;
  const rest = list.filter((_, i) => i !== from);
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), list[from], ...rest.slice(at)];
}

/** Where `id` stands in `layout` (per category, the ids of its shown bins). */
export function slotOf(layout: string[][], id: string): Slot | null {
  for (let g = 0; g < layout.length; g++) {
    const index = layout[g].indexOf(id);
    if (index >= 0) return { group: g, index };
  }
  return null;
}

/** `layout` with bin `id` moved to `slot`. */
export function applySlot(layout: string[][], id: string, slot: Slot): string[][] {
  const g = Math.max(0, Math.min(layout.length - 1, slot.group));
  const out = layout.map((ids) => ids.filter((x) => x !== id));
  if (!out.length) return layout;
  const at = Math.max(0, Math.min(out[g].length, slot.index));
  out[g] = [...out[g].slice(0, at), id, ...out[g].slice(at)];
  return out;
}

/**
 * The slot one step up (`dir` -1) or down (+1) from where `id` stands, for the keyboard. At the top or
 * bottom of a category the bin moves to the end or start of the neighbouring one (empty ones included).
 * Null at the very top or bottom.
 */
export function stepSlot(layout: string[][], id: string, dir: -1 | 1): Slot | null {
  const at = slotOf(layout, id);
  if (!at) return null;
  const n = layout[at.group].length;
  const index = at.index + dir;
  if (index >= 0 && index < n) return { group: at.group, index };
  const group = at.group + dir;
  if (group < 0 || group >= layout.length) return null;
  return { group, index: dir < 0 ? layout[group].length : 0 };
}

/**
 * The full bin list after dropping bin `id` into category `groupId`, just before bin `beforeId`, or
 * (null) after the category's last bin. Hidden bins (archived, or for another month) keep their places
 * relative to their neighbours.
 */
export function placeBin<T extends { id: string; groupId: string }>(bins: T[], id: string, groupId: string, beforeId: string | null): T[] {
  const bin = bins.find((b) => b.id === id);
  if (!bin || beforeId === id) return bins;
  const moved = bin.groupId === groupId ? bin : { ...bin, groupId };
  const rest = bins.filter((b) => b.id !== id);
  let at = beforeId ? rest.findIndex((b) => b.id === beforeId) : -1;
  if (at < 0) {
    let last = -1;
    rest.forEach((b, i) => {
      if (b.groupId === groupId) last = i;
    });
    at = last < 0 ? rest.length : last + 1;
  }
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}
