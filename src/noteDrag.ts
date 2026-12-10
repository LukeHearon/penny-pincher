import { create } from 'zustand';
import { sound } from './lib/sound';
import { TRASH, type WallNote } from './lib/types';
import { BALL, binAt, handTop, launchCard, pickTarget } from './fx';
import { addPaper, removePaper, type Paper } from './paper';
import { clampOnWall, NOTE_SIZE, noteSpot, noteTexture, randomTilt } from './lib/notes';
import { overHand, QUEUE, useDrag } from './drag';
import { useStore } from './store';
import { addNote, fileNote, noteToHand, placeNote } from './actions';
import { shootNote } from './sport';
import { uid } from './lib/id';

/**
 * Dragging sticky notes. A note is a sheet of paper like a receipt, and moves like one (the same
 * paper mesh in src/paper.ts, the same flight into a bin in fx.ts, the same sport shot in sport.ts).
 * A sheet starts from the stack of blank notes on the floor (WallNotes.tsx), from the wall, or from
 * the hand (HandNotes.tsx). It stays flat over the wall and over the hand, where it can be set down;
 * anywhere else it crumples into a ball, which can be dropped or flicked into a bin or the trash.
 */

/** The wall's notes layer: note positions are fractions of its box. */
export const wallEl: { current: HTMLElement | null } = { current: null };
/** The flat sheet that follows the pointer (moved directly, so a drag doesn't re-render the notes). */
export const ghostEl: { current: HTMLDivElement | null } = { current: null };

export interface NoteGhost {
  /** The note being moved; null for a fresh sheet off the stack. */
  id: string | null;
  color: string;
  text: string;
  rot: number;
  /** Top-left on screen when the drag began. */
  x: number;
  y: number;
  /** Flat sheet shown (else it's a ball on the paper canvas). */
  flat: boolean;
}

export const useNotes = create<{ ghost: NoteGhost | null; editing: string | null }>(() => ({
  ghost: null,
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
    /** The note being moved, or null for a fresh sheet off the stack. */
    note: WallNote | null;
    color: string;
    /** The sheet on screen (the note, or the stack's top sheet). */
    rect: DOMRect;
    onClick?: () => void;
    /** A fresh sheet left the stack and became a note. */
    onPlaced?: () => void;
  },
) {
  if (e.button !== 0) return;
  e.preventDefault();
  const { note, color, rect } = opts;
  const origin = note ? noteSpot(note) : 'stack';
  const id = note?.id ?? uid('n-');
  const text = note?.text ?? '';
  const startX = e.clientX;
  const startY = e.clientY;
  const grab = { x: startX - rect.left, y: startY - rect.top };
  const samples: { x: number; y: number; t: number }[] = [{ x: startX, y: startY, t: performance.now() }];
  const rot = note?.rot ?? randomTilt();
  // Sport mode: a sheet from the hand is thrown for real, as a receipt is.
  const sport = origin === 'hand' && useStore.getState().state.settings.sportMode;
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

  /** Bin a sheet is going to: under the pointer, or where it's flicked. Not in sport mode: there it's physics. */
  const aim = (x: number, y: number, release: boolean): string | null => {
    if (sport) return null;
    const direct = binAt(x, y);
    if (direct) return direct;
    const v = velocity();
    const center = { x: x - grab.x + NOTE_SIZE / 2, y: y - grab.y + NOTE_SIZE / 2 };
    if (Math.hypot(v.x, v.y) > 450 && Math.hypot(x - startX, y - startY) > 24) return pickTarget(center, v);
    return release ? shown : null;
  };

  /** Over the wall or the hand a sheet can be set down, so it stays flat. */
  const flatAt = (x: number, y: number) => !!wallSpot(x - grab.x, y - grab.y) || overHand(x, y);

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
      // The sheet that crumples when it leaves the wall and the hand.
      paper = addPaper(NOTE_TXN({ id, text }), { x: rect.left, y: rect.top, w: NOTE_SIZE, h: NOTE_SIZE }, { tex: noteTexture(color, text), back: color, radius: BALL * 0.3 });
      paper.hidden = true;
      paper.onFlat = (flat) => {
        if (!paper) return;
        paper.hidden = flat;
        const g = useNotes.getState().ghost;
        if (g) useNotes.setState({ ghost: { ...g, flat } });
        if (!flat) sound.crumple(0);
      };
      useNotes.setState({ ghost: { id: note?.id ?? null, color, text, rot, x: rect.left, y: rect.top, flat: true }, editing: null });
    }
    const x = ev.clientX - grab.x;
    const y = ev.clientY - grab.y;
    const flat = flatAt(ev.clientX, ev.clientY);
    if (paper) {
      paper.pTarget = flat ? 0 : 1;
      pose(ev.clientX, ev.clientY);
    }
    // Where it is heading: over a bin, or flicked toward one. A sheet set down on the wall isn't heading anywhere.
    shown = wallSpot(x, y) ? null : aim(ev.clientX, ev.clientY, false);
    // The hand lights up where a sheet from elsewhere would be taken in.
    const hover = shown ?? (origin !== 'hand' && overHand(ev.clientX, ev.clientY) ? QUEUE : null);
    if (useDrag.getState().target !== hover) useDrag.setState({ target: hover });
    if (ghostEl.current) {
      ghostEl.current.style.left = `${x}px`;
      ghostEl.current.style.top = `${y}px`;
    }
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
    const v = velocity();
    const drop = () => {
      removePaper(paper);
      useNotes.setState({ ghost: null });
    };
    // Released above the hand or flicked up: a real throw (sport mode). A slow release onto the wall sticks it there.
    const spot = cancelled ? null : wallSpot(x, y);
    if (sport && !cancelled && paper && (ev.clientY < handTop() || v.y < -300) && !(spot && v.y >= -300)) {
      const ball = paper.ball;
      drop();
      shootNote({ id, text, color }, { x: ev.clientX, y: ev.clientY }, v, ball);
      return;
    }
    if (spot) {
      drop();
      sound.knock(true, 0);
      if (note) placeNote(note.id, spot.x, spot.y);
      else {
        // A fresh sheet becomes a note at once, blank, and is ready to be written on.
        addNote({ id, text: '', color, rot, ...spot });
        useNotes.setState({ editing: id });
        opts.onPlaced?.();
      }
      return;
    }
    const target = cancelled ? null : aim(ev.clientX, ev.clientY, true);
    if (target && paper) {
      paper.onFlat = undefined;
      paper.pTarget = undefined;
      paper.hidden = false;
      useNotes.setState({ ghost: null });
      const directHit = binAt(ev.clientX, ev.clientY) === target;
      const month = useStore.getState().ui.month;
      launchCard(NOTE_TXN({ id, text }), target, target === TRASH ? '#77738a' : color, {
        from: { x, y, w: NOTE_SIZE, h: NOTE_SIZE },
        vel: v,
        paper,
        release: directHit ? { x: ev.clientX, y: ev.clientY } : undefined,
        note: true,
      });
      if (note) fileNote(id, target, month);
      else {
        addNote({ id, text: '', color, rot, x: 0.5, y: 0.5, binId: target, month });
        opts.onPlaced?.();
      }
      return;
    }
    // Set down in the hand (but not back onto the stack it came from).
    const onStack = !note && ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom;
    if (!cancelled && origin !== 'hand' && !onStack && overHand(ev.clientX, ev.clientY)) {
      drop();
      sound.slide();
      if (note) noteToHand(id);
      else {
        addNote({ id, text: '', color, rot, x: 0.5, y: 0.5, inHand: true });
        opts.onPlaced?.();
      }
      return;
    }
    // Dropped on nothing: it goes back where it was (a fresh sheet back onto the stack).
    sound.slide();
    drop();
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
