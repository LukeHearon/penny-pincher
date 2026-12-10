import { create } from 'zustand';
import { sound } from './lib/sound';
import { TRASH, type Txn } from './lib/types';
import { BALL, binAt, handTop, pickTarget, rectOf, throwTxn, type Rect } from './fx';
import { addPaper, removePaper, type Paper } from './paper';
import { RH, RW } from './lib/receiptTexture';
import { useStore } from './store';
import { shoot } from './sport';
import { setUI } from './store';
import { skipTxn, unfile } from './actions';
import type { LearnMode } from './actions';

/** Special drop target: the hand (returns a filed transaction to the queue). */
export const QUEUE = '__queue';
export const handEl: { current: HTMLElement | null } = { current: null };
/** Special drop target: the stack of unsorted receipts (puts the card at the bottom of the queue). */
export const DECK = '__deck';
export const deckEl: { current: HTMLElement | null } = { current: null };

function overDeck(x: number, y: number) {
  const el = deckEl.current;
  if (!el) return false;
  const r = el.getBoundingClientRect();
  const pad = 14;
  return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
}

export interface DragSession {
  txn: Txn;
  origin: 'hand' | 'bin';
  variant: 'card' | 'row';
  color: string;
  rect: Rect;
  grab: { x: number; y: number };
  /** The sheet that crumples into a ball on pickup (a new crumple every drag). */
  paper: Paper | null;
}

interface DragStore {
  session: DragSession | null;
  pos: { x: number; y: number };
  tilt: number;
  target: string | null;
  /** Ghost flying back to where it came from after a drop on nothing. */
  returning: boolean;
  /** The dragged receipt is crumpled into a ball. */
  crumpled: boolean;
  /** The paper is perfectly flat, so the crisp card is shown instead of the canvas. */
  flat: boolean;
}

export const useDrag = create<DragStore>(() => ({
  session: null,
  pos: { x: 0, y: 0 },
  tilt: 0,
  target: null,
  returning: false,
  crumpled: false,
  flat: true,
}));

/** Pose the dragged paper: the flat sheet under the grab point, the ball centered on the pointer. */
function posePaper(paper: Paper, rect: Rect, grab: { x: number; y: number }, x: number, y: number, tiltDeg: number) {
  paper.flat = { ...paper.flat, cx: x - grab.x + rect.w / 2, cy: y - grab.y + rect.h / 2, rot: (tiltDeg * Math.PI) / 180 };
  paper.center = { x, y };
}

export function overHand(x: number, y: number) {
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
    /** Dropped on the stack: put it at the bottom of the queue. Defaults to skipping it. */
    onDeck?: () => void;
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

  // Sport mode: no aim assist. Cards from the hand are thrown for real when released.
  const sport = opts.variant === 'card' && opts.origin === 'hand' && useStore.getState().state.settings.sportMode;
  const top = handTop();

  const resolveTarget = (x: number, y: number, release: boolean): string | null => {
    if (overDeck(x, y)) return DECK;
    if (sport) return null;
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
      sound.crumple(opts.txn.amount);
      setUI({ keyboard: false });
      opts.onStart?.();
      // A card is a flat sheet; a row out of a bin's list is a folded receipt that starts half crumpled.
      const row = opts.variant === 'row';
      const sheet = row ? { x: rect.x + rect.w / 2 - RW / 2, y: rect.y + rect.h / 2 - RH / 2, w: RW, h: RH } : rect;
      const paper = addPaper(opts.txn, sheet, { p: row ? 0.55 : 0, radius: BALL * 0.42 });
      paper.hidden = !row;
      paper.pTarget = 1;
      paper.onFlat = (flat) => {
        paper.hidden = flat;
        useDrag.setState({ flat });
      };
      useDrag.setState({
        session: {
          txn: opts.txn,
          origin: opts.origin,
          variant: opts.variant,
          color: opts.color(opts.txn.binId ?? null),
          rect,
          grab: { x: startX - rect.x, y: startY - rect.y },
          paper,
        },
        returning: false,
        crumpled: false,
        flat: !row,
      });
    }
    const v = velocity();
    shown = resolveTarget(ev.clientX, ev.clientY, false);
    const tilt = Math.max(-14, Math.min(14, v.x / 90));
    const { session } = useDrag.getState();
    if (session?.paper) {
      posePaper(session.paper, rect, session.grab, ev.clientX, ev.clientY, tilt);
    }
    useDrag.setState({
      pos: { x: ev.clientX, y: ev.clientY },
      tilt,
      target: shown,
      crumpled: true,
    });
  };

  const detach = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', esc, true);
  };

  const end = (ev: PointerEvent, cancelled = false) => {
    detach();
    if (!dragging) {
      if (!cancelled) opts.onClick?.(ev);
      return;
    }
    document.body.classList.remove('is-dragging');
    const target = cancelled ? null : resolveTarget(ev.clientX, ev.clientY, true);
    const { session } = useDrag.getState();
    if (!session) return;
    if (sport && !cancelled && session.paper) {
      // Released above the hand, or flicked upward: the ball leaves with the hand's speed.
      const v = velocity();
      if (ev.clientY < top || v.y < -300) {
        useDrag.setState({ session: null, target: null, crumpled: false, flat: true });
        removePaper(session.paper);
        shoot(opts.txn, { x: ev.clientX, y: ev.clientY }, v, session.paper.ball, ev.shiftKey ? 'vendor' : ev.altKey ? 'category' : undefined);
        return;
      }
    }
    const ghost: Rect = { x: ev.clientX - session.grab.x, y: ev.clientY - session.grab.y, w: rect.w, h: rect.h };
    const paper = session.paper;
    if (target === DECK) {
      sound.slide();
      removePaper(paper);
      useDrag.setState({ session: null, target: null, crumpled: false, flat: true });
      if (opts.origin === 'bin') unfile([opts.txn.id]);
      if (opts.onDeck) opts.onDeck();
      else skipTxn(opts.txn.id, null);
      return;
    }
    if (target === QUEUE) {
      sound.slide();
      removePaper(paper);
      useDrag.setState({ session: null, target: null, crumpled: false, flat: true });
      unfile([opts.txn.id]);
      return;
    }
    if (target && target !== opts.txn.binId) {
      const learn: LearnMode = ev.shiftKey ? 'vendor' : ev.altKey ? 'category' : undefined;
      if (paper) {
        paper.onFlat = undefined;
        paper.pTarget = undefined;
        paper.hidden = false;
      }
      useDrag.setState({ session: null, target: null, crumpled: false, flat: true });
      // Dropped on the bin itself: the ball falls in right there. Thrown from afar: it lands in the middle.
      const direct = binAt(ev.clientX, ev.clientY) === target;
      throwTxn(opts.txn, target, opts.color(target), {
        from: ghost,
        vel: velocity(),
        learn: target === TRASH ? undefined : learn,
        paper: paper ?? undefined,
        release: direct ? { x: ev.clientX, y: ev.clientY } : undefined,
      });
      return;
    }
    // Nothing hit: smooth out and glide back.
    sound.slide();
    const home = { x: rect.x + session.grab.x, y: rect.y + session.grab.y };
    useDrag.setState({ returning: true, target: null, crumpled: false, pos: home, tilt: 0 });
    if (paper && paper.p > 0) {
      // A card smooths out on the way back; a row stays a ball and drops back into the list.
      paper.pTarget = opts.variant === 'card' ? 0 : paper.p;
      const from = { ...paper.center };
      const t0 = performance.now();
      const glide = (now: number) => {
        const k = Math.min(1, (now - t0) / 240);
        const e = 1 - (1 - k) ** 3;
        posePaper(paper, rect, session.grab, from.x + (home.x - from.x) * e, from.y + (home.y - from.y) * e, 0);
        if (k < 1 || paper.p > (paper.pTarget ?? 0)) requestAnimationFrame(glide);
        else {
          removePaper(paper);
          useDrag.setState({ session: null, returning: false, flat: true });
        }
      };
      requestAnimationFrame(glide);
      return;
    }
    removePaper(paper);
    setTimeout(() => useDrag.setState({ session: null, returning: false, flat: true }), 240);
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
