import { create } from 'zustand';
import { clampOnWall } from './lib/notes';

/**
 * The wall that sticky notes are stuck on (components/WallNotes.tsx): its notes layer, and which
 * note is being written on. Notes are dragged by src/drag.ts, as receipts are.
 */

/** The wall's notes layer: note positions are fractions of its box. */
export const wallEl: { current: HTMLElement | null } = { current: null };

export const useNotes = create<{ editing: string | null }>(() => ({ editing: null }));

/** Where on the wall a note centered at (cx, cy) on screen would stick, or null if its middle is off the wall. */
export function wallSpot(cx: number, cy: number): { x: number; y: number } | null {
  const el = wallEl.current;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom - 8) return null;
  return clampOnWall((cx - r.left) / r.width, (cy - r.top) / r.height, r.width, r.height);
}
