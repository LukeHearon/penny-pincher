import { create } from 'zustand';
import { TRASH, type Txn } from './lib/types';
import { binAt, pickTarget, rectOf, throwTxn, type Rect } from './fx';
import { setUI } from './store';
import { unfile } from './actions';
import type { LearnMode } from './actions';

/** Special drop target: the hand (returns a filed transaction to the queue). */
export const QUEUE = '__queue';
export const handEl: { current: HTMLElement | null } = { current: null };

export interface DragSession {
  txn: Txn;
  origin: 'hand' | 'bin';
  variant: 'card' | 'row';
  color: string;
  rect: Rect;
  grab: { x: number; y: number };
}

interface DragStore {
  session: DragSession | null;
  pos: { x: number; y: number };
  tilt: number;
  target: string | null;
  /** Ghost flying back to where it came from after a drop on nothing. */
  returning: boolean;
}

export const useDrag = create<DragStore>(() => ({ session: null, pos: { x: 0, y: 0 }, tilt: 0, target: null, returning: false }));

function overHand(x: number, y: number) {
  // The whole bottom strip (hand plus its side columns) accepts cards back.
  const el = handEl.current?.closest('.hand-area') ?? handEl.current;
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

/**
 * Start tracking a possible drag from a pointerdown. Becomes a real drag after a few pixels of
 * movement; otherwise it's a click. Releasing with some speed throws the transaction toward the
 * bin it's heading for (aim assist), so you can't miss.
 */
export function beginDrag(
  e: React.PointerEvent,
  opts: {
    txn: Txn;
    origin: 'hand' | 'bin';
    variant: 'card' | 'row';
    color: (binId: string | null) => string;
    onClick?: (e: PointerEvent) => void;
    onStart?: () => void;
  },
) {
  if (e.button !== 0) return;
  const el = e.currentTarget as HTMLElement;
  const startX = e.clientX;
  const startY = e.clientY;
  const rect = rectOf(el);
  const samples: { x: number; y: number; t: number }[] = [{ x: startX, y: startY, t: performance.now() }];
  let dragging = false;
  /** Whatever was highlighted on the last move: releasing there goes there. */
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

  const resolveTarget = (x: number, y: number, release: boolean): string | null => {
    const direct = binAt(x, y);
    if (direct) return direct;
    if (opts.origin === 'bin' && overHand(x, y)) return QUEUE;
    const dx = x - startX;
    const dy = y - startY;
    const moved = Math.hypot(dx, dy);
    const v = velocity();
    const speed = Math.hypot(v.x, v.y);
    const center = { x: x - (startX - rect.x) + rect.w / 2, y: y - (startY - rect.y) + rect.h / 2 };
    if (speed > 450 && moved > 24) return pickTarget(center, v);
    if (release) return shown;
    if (moved > 60 && dy < -30) return pickTarget(center, { x: dx, y: dy });
    return null;
  };

  const move = (ev: PointerEvent) => {
    samples.push({ x: ev.clientX, y: ev.clientY, t: performance.now() });
    if (samples.length > 12) samples.shift();
    if (!dragging) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
      dragging = true;
      document.body.classList.add('is-dragging');
      setUI({ keyboard: false });
      opts.onStart?.();
      useDrag.setState({
        session: {
          txn: opts.txn,
          origin: opts.origin,
          variant: opts.variant,
          color: opts.color(opts.txn.binId ?? null),
          rect,
          grab: { x: startX - rect.x, y: startY - rect.y },
        },
        returning: false,
      });
    }
    const v = velocity();
    shown = resolveTarget(ev.clientX, ev.clientY, false);
    useDrag.setState({
      pos: { x: ev.clientX, y: ev.clientY },
      tilt: Math.max(-14, Math.min(14, v.x / 90)),
      target: shown,
    });
  };

  const end = (ev: PointerEvent, cancelled = false) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', esc, true);
    if (!dragging) {
      if (!cancelled) opts.onClick?.(ev);
      return;
    }
    document.body.classList.remove('is-dragging');
    const target = cancelled ? null : resolveTarget(ev.clientX, ev.clientY, true);
    const { session } = useDrag.getState();
    if (!session) return;
    const ghost: Rect = { x: ev.clientX - session.grab.x, y: ev.clientY - session.grab.y, w: rect.w, h: rect.h };
    if (target === QUEUE) {
      useDrag.setState({ session: null, target: null });
      unfile([opts.txn.id]);
      return;
    }
    if (target && target !== opts.txn.binId) {
      const learn: LearnMode = ev.shiftKey ? 'vendor' : ev.altKey ? 'category' : undefined;
      useDrag.setState({ session: null, target: null });
      throwTxn(opts.txn, target, opts.color(target), { from: ghost, vel: velocity(), learn: target === TRASH ? undefined : learn });
      return;
    }
    // Nothing hit: glide back.
    useDrag.setState({ returning: true, target: null, pos: { x: rect.x + session.grab.x, y: rect.y + session.grab.y }, tilt: 0 });
    setTimeout(() => useDrag.setState({ session: null, returning: false }), 200);
  };
  const up = (ev: PointerEvent) => end(ev);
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
