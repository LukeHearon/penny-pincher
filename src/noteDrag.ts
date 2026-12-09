import { create } from 'zustand';
import { sound } from './lib/sound';
import { TRASH, type WallNote } from './lib/types';
import { BALL, binAt, launchCard, pickTarget } from './fx';
import { addPaper, removePaper, type Paper } from './paper';
import { clampOnWall, NOTE_SIZE, noteTexture, randomTilt } from './lib/notes';
import { useDrag } from './drag';
import { useStore } from './store';
import { fileNote, placeNote } from './actions';

/**
 * Dragging sticky notes. A fresh one is peeled off the pad (WallNotes.tsx) and stuck anywhere on
 * the wall, where it waits to be written on. One already on the wall moves to wherever it's dropped
 * on the wall; pulled down off the wall it crumples into a ball (the same paper mesh as a receipt,
 * src/paper.ts) and can be dropped or flicked into a bin or the trash.
 */

/** The wall's notes layer: note positions are fractions of its box. */
export const wallEl: { current: HTMLElement | null } = { current: null };

export interface NoteGhost {
  /** The note being moved; null for a fresh sheet off the pad. */
  id: string | null;
  color: string;
  text: string;
  rot: number;
  /** Top-left on screen. */
  x: number;
  y: number;
  /** Flat sheet shown (else it's a ball on the paper canvas). */
  flat: boolean;
}

/** A fresh note stuck on the wall and being written on; it's saved once it has words. */
export interface NoteDraft {
  x: number;
  y: number;
  color: string;
  rot: number;
}

export const useNotes = create<{ ghost: NoteGhost | null; draft: NoteDraft | null; editing: string | null }>(() => ({
  ghost: null,
  draft: null,
  editing: null,
}));

const NOTE_TXN = (n: { id: string; text: string }) => ({ id: `note:${n.id}`, description: n.text, amount: 0, date: '' });

/** Where on the wall a note with this top-left corner would go, or null if its middle is off the wall. */
function wallSpot(x: number, y: number): { x: number; y: number } | null {
  const el = wallEl.current;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cx = x + NOTE_SIZE / 2;
  const cy = y + NOTE_SIZE / 2;
  if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom - 8) return null;
  return clampOnWall((cx - r.left) / r.width, (cy - r.top) / r.height, r.width, r.height);
}

export function beginNoteDrag(
  e: React.PointerEvent,
  opts: {
    note: WallNote | null;
    color: string;
    /** The sheet on screen (the note, or the pad's top sheet). */
    rect: DOMRect;
    onClick?: () => void;
    /** A fresh sheet was stuck on the wall. */
    onPlaced?: () => void;
  },
) {
  if (e.button !== 0) return;
  e.preventDefault();
  const { note, color, rect } = opts;
  const startX = e.clientX;
  const startY = e.clientY;
  const grab = { x: startX - rect.left, y: startY - rect.top };
  const samples: { x: number; y: number; t: number }[] = [{ x: startX, y: startY, t: performance.now() }];
  const rot = note?.rot ?? randomTilt();
  let dragging = false;
  let paper: Paper | null = null;
  let shown: string | null = null;

  const velocity = () => {
    const now = performance.now();
    const recent = samples.filter((s) => now - s.t < 90);
    if (recent.length < 2) return { x: 0, y: 0 };
    const a = recent[0];
    const b = recent[recent.length - 1];
    const dt = Math.max(8, b.t - a.t) / 1000;
    return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
  };

  /** Bin a note pulled off the wall is going to: under the pointer, or where it's flicked. */
  const aim = (x: number, y: number, release: boolean): string | null => {
    const direct = binAt(x, y);
    if (direct) return direct;
    const v = velocity();
    const center = { x: x - grab.x + NOTE_SIZE / 2, y: y - grab.y + NOTE_SIZE / 2 };
    if (Math.hypot(v.x, v.y) > 450 && Math.hypot(x - startX, y - startY) > 24) return pickTarget(center, v);
    return release ? shown : null;
  };

  const pose = (x: number, y: number) => {
    if (!paper) return;
    paper.flat = { ...paper.flat, cx: x - grab.x + NOTE_SIZE / 2, cy: y - grab.y + NOTE_SIZE / 2, rot: (rot * Math.PI) / 180 };
    paper.center = { x, y };
  };

  const move = (ev: PointerEvent) => {
    samples.push({ x: ev.clientX, y: ev.clientY, t: performance.now() });
    if (samples.length > 12) samples.shift();
    if (!dragging) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      dragging = true;
      document.body.classList.add('is-dragging');
      sound.slide();
      if (note) {
        // The sheet that crumples if it leaves the wall.
        paper = addPaper(NOTE_TXN(note), { x: rect.left, y: rect.top, w: NOTE_SIZE, h: NOTE_SIZE }, { tex: noteTexture(note.color, note.text), back: note.color, radius: BALL * 0.3 });
        paper.hidden = true;
        paper.onFlat = (flat) => {
          if (!paper) return;
          paper.hidden = flat;
          const g = useNotes.getState().ghost;
          if (g) useNotes.setState({ ghost: { ...g, flat } });
          if (!flat) sound.crumple(0);
        };
      }
      useNotes.setState({ ghost: { id: note?.id ?? null, color, text: note?.text ?? '', rot, x: rect.left, y: rect.top, flat: true }, editing: null });
    }
    const x = ev.clientX - grab.x;
    const y = ev.clientY - grab.y;
    const onWall = !!wallSpot(x, y);
    if (paper) {
      paper.pTarget = onWall ? 0 : 1;
      pose(ev.clientX, ev.clientY);
    }
    shown = note && !onWall ? aim(ev.clientX, ev.clientY, false) : null;
    if (useDrag.getState().target !== shown) useDrag.setState({ target: shown });
    const g = useNotes.getState().ghost;
    if (g) useNotes.setState({ ghost: { ...g, x, y } });
  };

  const finish = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', esc, true);
    document.body.classList.remove('is-dragging');
    useDrag.setState({ target: null });
  };

  const end = (ev: PointerEvent, cancelled: boolean) => {
    finish();
    if (!dragging) {
      if (!cancelled) opts.onClick?.();
      return;
    }
    const x = ev.clientX - grab.x;
    const y = ev.clientY - grab.y;
    const spot = cancelled ? null : wallSpot(x, y);
    if (spot) {
      removePaper(paper);
      sound.knock(true, 0);
      if (note) placeNote(note.id, spot.x, spot.y);
      else {
        useNotes.setState({ draft: { ...spot, color, rot } });
        opts.onPlaced?.();
      }
      useNotes.setState({ ghost: null });
      return;
    }
    const target = note && !cancelled ? aim(ev.clientX, ev.clientY, true) : null;
    if (note && target && paper) {
      paper.onFlat = undefined;
      paper.pTarget = undefined;
      paper.hidden = false;
      useNotes.setState({ ghost: null });
      const direct = binAt(ev.clientX, ev.clientY) === target;
      const month = useStore.getState().ui.month;
      launchCard(NOTE_TXN(note), target, target === TRASH ? '#77738a' : color, {
        from: { x, y, w: NOTE_SIZE, h: NOTE_SIZE },
        vel: velocity(),
        paper,
        release: direct ? { x: ev.clientX, y: ev.clientY } : undefined,
        note: true,
      });
      fileNote(note.id, target, month);
      return;
    }
    // Dropped on nothing: it goes back where it was (a fresh sheet back onto the pad).
    sound.slide();
    removePaper(paper);
    useNotes.setState({ ghost: null });
  };
  const up = (ev: PointerEvent) => end(ev, false);
  const cancel = (ev: PointerEvent) => end(ev, true);
  const esc = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !dragging) return;
    ev.stopPropagation();
    end(new PointerEvent('pointerup', { clientX: startX, clientY: startY }), true);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', esc, true);
}
