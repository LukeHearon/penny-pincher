import type { Txn, WallNote } from './types';
import { noteSpot } from './notes';

/**
 * The hand: the receipts still to sort and the sticky notes held, in one fan. Both kinds are dealt,
 * fanned, raised, dragged and thrown the same way (components/Hand.tsx, src/drag.ts); only where
 * they can be put down differs.
 */

/** A receipt card in the hand. */
export const CARD_W = 168;
export const CARD_H = 264;
/** A sticky note in the hand: a square sheet as wide as a receipt (on the wall it is NOTE_SIZE). */
export const HAND_NOTE = CARD_W;
/** The most cards shown at once; the rest wait at either end. */
export const HAND_MAX = 13;

export type HandItem = { kind: 'receipt'; id: string; txn: Txn } | { kind: 'note'; id: string; note: WallNote };

/** The id a note goes by in the hand, in flight, in sport mode and in a bin's pile. */
export const noteKey = (id: string) => `note:${id}`;
export const isNoteKey = (key: string | null | undefined): key is string => !!key && key.startsWith('note:');

/** What the hand holds: the notes taken in hand first (they are few, and stay in view), then the receipts in queue order. */
export function handItems(queue: Txn[], notes: WallNote[], flying: Record<string, boolean> = {}): HandItem[] {
  return [
    ...notes.filter((n) => noteSpot(n) === 'hand' && !flying[noteKey(n.id)]).map((note) => ({ kind: 'note' as const, id: noteKey(note.id), note })),
    ...queue.map((txn) => ({ kind: 'receipt' as const, id: txn.id, txn })),
  ];
}

/**
 * The first item shown when there are more than `max`. The window stays where it was (`prev`) and
 * only moves when the active item falls outside it, so hovering never scrolls it.
 */
export function windowStart(count: number, active: number, prev: number, max = HAND_MAX): number {
  if (count <= max) return 0;
  let start = Math.max(0, Math.min(prev, count - max));
  if (active < start) start = Math.max(0, active - 2);
  else if (active >= start + max) start = Math.min(count - max, active - max + 3);
  return start;
}

export interface FanSlot {
  x: number;
  y: number;
  rot: number;
  raised: boolean;
}

/**
 * Where each of `n` cards stands in a hand `width` wide: an arc, each tilted out from the middle.
 * The active card is raised and straight; its neighbors slide aside so it shows in full.
 */
export function fanLayout(n: number, width: number, active: number, pad = 90): FanSlot[] {
  const spacing = n > 1 ? Math.min(CARD_W + 14, (width - pad * 2 - CARD_W) / (n - 1)) : 0;
  const total = spacing * (n - 1) + CARD_W;
  const x0 = (width - total) / 2;
  const mid = (n - 1) / 2;
  const d = Math.max(0, CARD_W * 0.9 - spacing);
  return Array.from({ length: n }, (_, i) => {
    const off = i - mid;
    const norm = mid > 0 ? off / mid : 0;
    const raised = i === active;
    return {
      x: x0 + i * spacing + (active < 0 || raised ? 0 : i < active ? -d : d),
      y: norm * norm * 9,
      rot: raised ? 0 : off * Math.min(2.2, 16 / Math.max(n, 1)),
      raised,
    };
  });
}
