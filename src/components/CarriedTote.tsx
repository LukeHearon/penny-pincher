import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { BinPile } from './BinPile';
import { BIN_W } from './BinTile';
import { boardApi } from './Board';
import { TOTE, fitOf } from '../scene/view';
import { sound } from '../lib/sound';
import type { PileItem } from '../pile';

/**
 * A tote held in the hand on its way out of the closet: the spare (for a new bin) or a stowed bin.
 * It is the same 3D tote as the bins on the floor (a BinPile drawn by the renderer), fixed to the
 * window so it can cross the wall. Over the floor it grows to a bin's size on the board; off it, it
 * is the size it was in the closet. Where it lands is the caller's (`onDrop`).
 */
interface Carry {
  id: number;
  color: string;
  /** Where on the tote it was picked up, in its own pixels at width BIN_W. */
  grab: { x: number; y: number };
}

const useCarry = create<{ carry: Carry | null }>(() => ({ carry: null }));

let outerEl: HTMLDivElement | null = null;
let innerEl: HTMLDivElement | null = null;
let seq = 0;
/** The tote's size off the floor (scale of BIN_W), and the pointer. */
let homeK = 0.5;
let px = 0;
let py = 0;
let k = 0.5;

const NONE: PileItem[] = [];
const ASPECT = fitOf(TOTE).aspect;

function place(x: number, y: number, scale: number, glide: boolean) {
  px = x;
  py = y;
  if (outerEl) {
    outerEl.style.transition = glide ? 'transform 0.34s var(--snap)' : 'none';
    outerEl.style.transform = `translate(${x}px, ${y}px)`;
  }
  if (scale !== k || glide) {
    k = scale;
    if (innerEl) {
      innerEl.style.transition = `transform ${glide ? 0.34 : 0.26}s ${glide ? 'var(--snap)' : 'var(--spring)'}`;
      innerEl.style.transform = `scale(${k})`;
    }
  }
}

/** The pointer point that puts the held tote's box at `r` (screen px). */
function pointFor(r: DOMRect, c: Carry) {
  const s = r.width / BIN_W;
  return { x: r.left + c.grab.x * s, y: r.top + c.grab.y * s, s };
}

/** The held tote's box on screen now. */
export function carriedRect(): DOMRect | null {
  const c = useCarry.getState().carry;
  if (!c) return null;
  const w = BIN_W * k;
  return new DOMRect(px - c.grab.x * k, py - c.grab.y * k, w, w / ASPECT);
}

export interface CarryOptions {
  color: string;
  /** Where the tote is when it's picked up (its box on screen), and where it goes back to. */
  from: DOMRect;
  home: () => DOMRect | null;
  /** The pointer down that picked it up. */
  x: number;
  y: number;
  /** Dropped over the floor, with the tote's box on screen: return true if it found a place. */
  onDrop: (rect: DOMRect) => boolean | 'park';
  onEnd?: () => void;
}

/**
 * Pick a tote up and follow the pointer until it's let go. Over the floor, `onDrop` decides: true
 * (the tote has become a bin there: it just goes), 'park' (it stays where it is until
 * `releaseCarry`), or false (it goes back home).
 */
export function carryTote(o: CarryOptions) {
  homeK = o.from.width / BIN_W;
  const grab = { x: ((o.x - o.from.left) / o.from.width) * BIN_W, y: ((o.y - o.from.top) / o.from.width) * BIN_W };
  const c: Carry = { id: ++seq, color: o.color, grab };
  k = homeK;
  px = o.x;
  py = o.y;
  useCarry.setState({ carry: c });
  document.body.classList.add('is-dragging', 'moving-bin');
  sound.slide();
  const scaleAt = (x: number, y: number) => (boardApi.current?.contains(x, y) ? (boardApi.current.binScale() ?? homeK) : homeK);
  const move = (e: PointerEvent) => place(e.clientX, e.clientY, scaleAt(e.clientX, e.clientY), false);
  const end = (e: PointerEvent, cancelled: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    document.body.classList.remove('is-dragging', 'moving-bin');
    // The pointer comes up over the closet or the board: that's not a click on it.
    const stop = (ev: MouseEvent) => ev.stopPropagation();
    window.addEventListener('click', stop, true);
    setTimeout(() => window.removeEventListener('click', stop, true), 0);
    const over = !cancelled && !!boardApi.current?.contains(e.clientX, e.clientY);
    const rect = carriedRect();
    const res = over && rect ? o.onDrop(rect) : false;
    if (res === true) {
      sound.knock(true, 0);
      setTimeout(() => {
        finish(c.id);
        o.onEnd?.();
      }, 60);
    } else if (res === 'park') {
      sound.knock(true, 0);
      parked = { id: c.id, home: o.home, onEnd: o.onEnd };
    } else {
      goHome(c.id, o.home, o.onEnd);
    }
  };
  const up = (e: PointerEvent) => end(e, false);
  const cancel = (e: PointerEvent) => end(e, true);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

let parked: { id: number; home: () => DOMRect | null; onEnd?: () => void } | null = null;

/** Glide the parked tote to `r` (where its new bin will stand). */
export function parkAt(r: DOMRect) {
  const c = useCarry.getState().carry;
  if (!c) return;
  const p = pointFor(r, c);
  place(p.x, p.y, p.s, true);
}

/** The parked tote: it became a bin (`placed`: it just goes), or it goes back to the closet. */
export function releaseCarry(placed: boolean) {
  const p = parked;
  if (!p) return;
  parked = null;
  if (placed) {
    // A moment for the new bin to stand there first.
    setTimeout(() => {
      finish(p.id);
      p.onEnd?.();
    }, 60);
  } else goHome(p.id, p.home, p.onEnd);
}

function goHome(id: number, home: () => DOMRect | null, onEnd?: () => void) {
  const c = useCarry.getState().carry;
  const r = home();
  if (!c || !r) {
    finish(id);
    onEnd?.();
    return;
  }
  const p = pointFor(r, c);
  place(p.x, p.y, p.s, true);
  sound.slide();
  setTimeout(() => {
    finish(id);
    onEnd?.();
  }, 340);
}

function finish(id: number) {
  if (useCarry.getState().carry?.id === id) useCarry.setState({ carry: null });
}

/** The held tote, drawn by the 3D renderer into a box that follows the pointer. */
export function CarriedTote() {
  const carry = useCarry((s) => s.carry);
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    outerEl = outer.current;
    innerEl = inner.current;
    if (carry) {
      // Picked up: start exactly where it was, then grow to the floor's size if it's over it.
      place(px, py, k, false);
    }
    return () => {
      outerEl = innerEl = null;
    };
  }, [carry]);
  if (!carry) return null;
  return createPortal(
    <div ref={outer} className="carried-tote" style={{ transform: `translate(${px}px, ${py}px)` }}>
      <div
        ref={inner}
        className="carried-inner"
        style={{ left: -carry.grab.x, top: -carry.grab.y, transformOrigin: `${carry.grab.x}px ${carry.grab.y}px`, transform: `scale(${k})` } as CSSProperties}
      >
        <BinPile key={carry.id} binId={`carry-${carry.id}`} worldKey={`carry-${carry.id}`} items={NONE} model={TOTE} color={carry.color} width={BIN_W} live={false} />
      </div>
    </div>,
    document.body,
  );
}
