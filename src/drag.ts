import { create } from 'zustand';
import { sound } from './lib/sound';
import { TRASH, type Txn } from './lib/types';
import { BALL, binAt, handTop, launchCard, pickTarget, rectOf, throwTxn, type Rect } from './fx';
import { addPaper, removePaper, type Paper } from './paper';
import { RH, RW } from './lib/receiptTexture';
import { useStore } from './store';
import { shoot } from './sport';
import { setUI } from './store';
import { addNote, fileNote, noteToHand, placeNote, skipTxn, unfile } from './actions';
import { NOTE_SIZE, noteAsTxn, noteTexture } from './lib/notes';
import { HAND_NOTE } from './lib/hand';
import { useNotes, wallSpot } from './wall';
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

/** A sticky note being dragged: from the hand, off the wall, or a fresh sheet off the stack. */
export interface NoteSheet {
  id: string;
  color: string;
  text: string;
  rot: number;
  /** A fresh sheet off the stack, not a note yet: it becomes one where it is put down. */
  fresh?: boolean;
}

/** Where a dragged sheet was picked up. */
export type DragOrigin = 'hand' | 'bin' | 'wall' | 'stack';

export interface DragSession {
  /** The receipt; for a sticky note, the note as a sheet of paper (noteAsTxn). */
  txn: Txn;
  note?: NoteSheet;
  origin: DragOrigin;
  variant: 'card' | 'row';
  color: string;
  rect: Rect;
  grab: { x: number; y: number };
  /** The sheet that crumples into a ball off the hand (a new crumple every drag). */
  paper: Paper | null;
}

interface DragStore {
  session: DragSession | null;
  pos: { x: number; y: number };
  tilt: number;
  /** The flat sheet's size against its size when picked up (a note is smaller on the wall than in the hand). */
  scale: number;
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
  scale: 1,
  target: null,
  returning: false,
  crumpled: false,
  flat: true,
}));

/** Pose the dragged paper: the flat sheet under the grab point (at `scale`), the ball centered on the pointer. */
function posePaper(paper: Paper, rect: Rect, grab: { x: number; y: number }, x: number, y: number, tiltDeg: number, scale = 1) {
  paper.flat = {
    ...paper.flat,
    cx: x + (rect.w / 2 - grab.x) * scale,
    cy: y + (rect.h / 2 - grab.y) * scale,
    w: rect.w * scale,
    h: rect.h * scale,
    rot: (tiltDeg * Math.PI) / 180,
  };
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
 * Start tracking a possible drag of a sheet of paper from a pointerdown: a receipt card from the hand,
 * a folded receipt from a bin's list, or a sticky note from the hand, the wall or the stack. Every kind
 * moves the same way: it becomes a drag after a few pixels, stays flat over a place it can be put down
 * (the hand; for a note, the wall too) and crumples into a ball elsewhere, and a release with some speed
 * throws it toward the bin it's heading for (aim assist; in sport mode a real throw). Only where it can
 * land differs: a receipt is filed into a bin or the trash, or goes back to the queue or onto the stack;
 * a note sticks on the wall, goes into the hand, or is thrown into a bin or the trash (it moves no money).
 */
export function beginDrag(
  e: React.PointerEvent,
  opts: {
    /** A receipt. */
    txn?: Txn;
    /** Or a sticky note. */
    note?: NoteSheet;
    origin: DragOrigin;
    variant?: 'card' | 'row';
    color: (binId: string | null) => string;
    /** The sheet on screen; defaults to the element pressed. */
    rect?: Rect;
    onClick?: (e: PointerEvent) => void;
    onStart?: () => void;
    /** Dropped on the stack: put it at the bottom of the queue. Defaults to skipping it. */
    onDeck?: () => void;
    /** A fresh sheet off the stack became a note. */
    onPlaced?: () => void;
  },
) {
  if (e.button !== 0) return;
  const note = opts.note;
  // A note's text mustn't get selected while it's dragged.
  if (note) e.preventDefault();
  const txn = opts.txn ?? noteAsTxn(note!);
  const variant = opts.variant ?? 'card';
  const origin = opts.origin;
  const startX = e.clientX;
  const startY = e.clientY;
  const rect = opts.rect ?? rectOf(e.currentTarget as HTMLElement);
  const grab = { x: startX - rect.x, y: startY - rect.y };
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

  // Sport mode: no aim assist. Sheets from the hand are thrown for real when released.
  const sport = variant === 'card' && origin === 'hand' && useStore.getState().state.settings.sportMode;
  const top = handTop();

  /** A note's spot on the wall under the pointer (a note is wall-sized there), or null. */
  const wallAt = (x: number, y: number) => {
    if (!note) return null;
    const k = NOTE_SIZE / rect.w;
    return wallSpot(x + (rect.w / 2 - grab.x) * k, y + (rect.h / 2 - grab.y) * k);
  };
  /** The flat sheet's scale here: a note is wall-sized on the wall and hand-sized elsewhere. */
  const scaleAt = (x: number, y: number) => (!note ? 1 : (wallAt(x, y) ? NOTE_SIZE : HAND_NOTE) / rect.w);
  /** A fresh sheet let go over the stack it came from goes back onto it. */
  const overStack = (x: number, y: number) => !!note?.fresh && x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;

  const resolveTarget = (x: number, y: number, release: boolean): string | null => {
    // The stack takes receipts; a note over it is just over the hand.
    if (!note && overDeck(x, y)) return DECK;
    if (sport) return null;
    const direct = binAt(x, y);
    if (direct) return direct;
    // Into the hand: a receipt out of a bin, or a note from anywhere but the hand.
    if ((origin === 'bin' || (note && origin !== 'hand')) && overHand(x, y)) return overStack(x, y) ? null : QUEUE;
    const dx = x - startX;
    const dy = y - startY;
    const moved = Math.hypot(dx, dy);
    const v = velocity();
    const speed = Math.hypot(v.x, v.y);
    const center = { x: x - grab.x + rect.w / 2, y: y - grab.y + rect.h / 2 };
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
      sound.slide();
      setUI({ keyboard: false });
      useNotes.setState({ editing: null });
      opts.onStart?.();
      // A card or a note is a flat sheet; a row out of a bin's list is a folded receipt that starts half crumpled.
      const row = variant === 'row';
      const sheet = row ? { x: rect.x + rect.w / 2 - RW / 2, y: rect.y + rect.h / 2 - RH / 2, w: RW, h: RH } : rect;
      const paper = note
        ? addPaper(txn, sheet, { tex: noteTexture(note.color, note.text), back: note.color, radius: BALL * 0.3 })
        : addPaper(txn, sheet, { p: row ? 0.55 : 0, radius: BALL * 0.42 });
      paper.hidden = !row;
      paper.pTarget = row ? 1 : 0;
      paper.onFlat = (flat) => {
        paper.hidden = flat;
        useDrag.setState({ flat });
        if (!flat) sound.crumple(txn.amount);
      };
      useDrag.setState({
        session: { txn, note, origin, variant, color: note ? note.color : opts.color(txn.binId ?? null), rect, grab, paper },
        returning: false,
        crumpled: false,
        flat: !row,
        scale: 1,
      });
    }
    const x = ev.clientX;
    const y = ev.clientY;
    const v = velocity();
    const onWall = !!wallAt(x, y);
    // A sheet over the wall (a note) isn't heading anywhere: it is being stuck on.
    shown = onWall ? null : resolveTarget(x, y, false);
    const tilt = Math.max(-14, Math.min(14, v.x / 90)) + (note?.rot ?? 0);
    const scale = scaleAt(x, y);
    const { session } = useDrag.getState();
    if (session?.paper) {
      // Flat where it can be put down: over the hand, and a note over the wall.
      if (variant === 'card') session.paper.pTarget = overHand(x, y) || onWall ? 0 : 1;
      posePaper(session.paper, rect, grab, x, y, tilt, scale);
    }
    useDrag.setState({ pos: { x, y }, tilt, scale, target: shown, crumpled: true });
  };

  const detach = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', esc, true);
  };

  const clear = () => useDrag.setState({ session: null, target: null, crumpled: false, flat: true, scale: 1 });

  const end = (ev: PointerEvent, cancelled = false) => {
    detach();
    if (!dragging) {
      if (!cancelled) opts.onClick?.(ev);
      return;
    }
    document.body.classList.remove('is-dragging');
    const { session } = useDrag.getState();
    if (!session) return;
    const x = ev.clientX;
    const y = ev.clientY;
    const v = velocity();
    const paper = session.paper;
    const spot = cancelled ? null : wallAt(x, y);
    const month = useStore.getState().ui.month;
    if (sport && !cancelled && paper && !(spot && v.y >= -300)) {
      // Released above the hand, or flicked upward: the ball leaves with the hand's speed.
      if (y < top || v.y < -300) {
        clear();
        removePaper(paper);
        shoot(txn, { x, y }, v, paper.ball, ev.shiftKey ? 'vendor' : ev.altKey ? 'category' : undefined, note && { id: note.id, color: note.color });
        return;
      }
    }
    if (note && spot) {
      // Stuck on the wall. A fresh sheet becomes a note there, blank, ready to be written on.
      clear();
      removePaper(paper);
      sound.knock(true, 0);
      if (note.fresh) {
        addNote({ id: note.id, text: '', color: note.color, rot: note.rot, ...spot });
        useNotes.setState({ editing: note.id });
        opts.onPlaced?.();
      } else placeNote(note.id, spot.x, spot.y);
      return;
    }
    const target = cancelled ? null : resolveTarget(x, y, true);
    const scale = useDrag.getState().scale;
    const ghost: Rect = { x: x - grab.x * scale, y: y - grab.y * scale, w: rect.w * scale, h: rect.h * scale };
    if (target === DECK) {
      sound.slide();
      removePaper(paper);
      clear();
      if (origin === 'bin') unfile([txn.id]);
      if (opts.onDeck) opts.onDeck();
      else skipTxn(txn.id, null);
      return;
    }
    if (target === QUEUE) {
      sound.slide();
      removePaper(paper);
      clear();
      if (!note) unfile([txn.id]);
      else if (note.fresh) {
        addNote({ id: note.id, text: '', color: note.color, rot: note.rot, x: 0.5, y: 0.5, inHand: true });
        opts.onPlaced?.();
      } else noteToHand(note.id);
      return;
    }
    if (target && target !== txn.binId) {
      if (paper) {
        paper.onFlat = undefined;
        paper.pTarget = undefined;
        paper.hidden = false;
      }
      clear();
      // Dropped on the bin itself: the ball falls in right there. Thrown from afar: it lands in the middle.
      const release = binAt(x, y) === target ? { x, y } : undefined;
      if (note) {
        launchCard(txn, target, target === TRASH ? '#77738a' : note.color, { from: ghost, vel: v, paper: paper ?? undefined, release, note: true });
        if (note.fresh) {
          addNote({ id: note.id, text: '', color: note.color, rot: note.rot, x: 0.5, y: 0.5, binId: target, month });
          opts.onPlaced?.();
        } else fileNote(note.id, target, month);
        return;
      }
      const learn: LearnMode = ev.shiftKey ? 'vendor' : ev.altKey ? 'category' : undefined;
      throwTxn(txn, target, opts.color(target), { from: ghost, vel: v, learn: target === TRASH ? undefined : learn, paper: paper ?? undefined, release });
      return;
    }
    // Nothing hit: smooth out and glide back to where it came from (a fresh sheet back onto the stack).
    sound.slide();
    const home = { x: rect.x + grab.x, y: rect.y + grab.y };
    useDrag.setState({ returning: true, target: null, crumpled: false, pos: home, tilt: note?.rot ?? 0, scale: 1 });
    if (paper && paper.p > 0) {
      // A card smooths out on the way back; a row stays a ball and drops back into the list.
      paper.pTarget = variant === 'card' ? 0 : paper.p;
      const from = { ...paper.center };
      const t0 = performance.now();
      const glide = (now: number) => {
        const k = Math.min(1, (now - t0) / 240);
        const e = 1 - (1 - k) ** 3;
        posePaper(paper, rect, grab, from.x + (home.x - from.x) * e, from.y + (home.y - from.y) * e, note?.rot ?? 0);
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
