import { create } from 'zustand';
import { HIT, paperHit } from './lib/sound';
import { fillOf, liveKeys } from './pile';
import { TRASH, type Txn } from './lib/types';
import { fileMany, fileTxn, splitSource, splitTxn, type LearnMode } from './actions';
import { getTxns } from './derived';
import { useStore } from './store';
import type { Paper } from './paper';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Flight {
  id: number;
  binId: string;
  color: string;
  from: Rect;
  vel: { x: number; y: number };
  /** What's printed on the receipt. */
  txn: Pick<Txn, 'description' | 'amount' | 'date'> & Partial<Txn>;
  amount: number;
  delay: number;
  /** The sheet being dragged, handed over to the flight (else a new one is made at `from`). */
  paper?: Paper;
  /** Where a drag was released over the bin: the ball drops in there. */
  release?: { x: number; y: number };
  txnId?: string;
  /** A sticky note, not a receipt: no money moves when it lands. */
  note?: boolean;
}

/** Transactions still flying toward a bin: their ball isn't in the bin's pile yet. */
export const inFlight = new Set<string>();

/** Size of a crumpled ball on screen (while dragging). */
export const BALL = 60;

/** Top of the hand strip: above it, cards are over the bins and crumple. */
export function handTop(): number {
  return document.querySelector('.hand-area')?.getBoundingClientRect().top ?? window.innerHeight * 0.7;
}

/** DOM elements of the bins (for aiming) and the active card (for keyboard throws). */
export const binEls = new Map<string, HTMLElement>();
export const cardEl: { current: HTMLElement | null } = { current: null };

/** When the last card in flight lands in each bin, so the bin can hold its numbers until then. */
export const landingAt = new Map<string, number>();

export const useFlights = create<{ flights: Flight[] }>(() => ({ flights: [] }));

type CatchListener = (binId: string, amount: number, note?: boolean) => void;
const catchListeners = new Set<CatchListener>();
export function onCatch(fn: CatchListener) {
  catchListeners.add(fn);
  return () => void catchListeners.delete(fn);
}
export function emitCatch(binId: string, amount: number, note?: boolean) {
  // The ball joins the bin's pile and sounds when it lands there (ballSound.ts). A bin with no
  // live pile (not on screen) still answers with a typical landing.
  if (!liveKeys.has(binId)) paperHit(HIT.full * 0.8, amount, binId === TRASH ? 'can' : 'tote', fillOf(binId));
  catchListeners.forEach((fn) => fn(binId, amount, note));
}

let flightId = 0;
export function removeFlight(id: number) {
  useFlights.setState((s) => ({ flights: s.flights.filter((f) => f.id !== id) }));
}

export function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

export function flightDuration(from: Rect, binId: string): number {
  const el = binEls.get(binId);
  if (!el) return 300;
  const r = el.getBoundingClientRect();
  const dist = Math.hypot(r.left + r.width / 2 - (from.x + from.w / 2), r.top + r.height / 2 - (from.y + from.h / 2));
  return Math.min(440, Math.max(240, 180 + dist * 0.32));
}

const reduceMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Animate a card flying from a rect into a bin (no data change). */
export function launchCard(
  t: Pick<Txn, 'description' | 'amount' | 'date'> & Partial<Txn>,
  binId: string,
  color: string,
  opts: { from?: Rect; vel?: { x: number; y: number }; delay?: number; paper?: Paper; release?: { x: number; y: number }; note?: boolean } = {},
) {
  const from = opts.from ?? (cardEl.current ? rectOf(cardEl.current) : null);
  const delay = opts.delay ?? 0;
  if (from && binEls.has(binId) && !reduceMotion()) {
    const dur = flightDuration(from, binId);
    if (t.id) inFlight.add(t.id);
    landingAt.set(binId, Math.max(landingAt.get(binId) ?? 0, performance.now() + delay + dur));
    const r = binEls.get(binId)!.getBoundingClientRect();
    const vel = opts.vel ?? {
      x: (r.left + r.width / 2 - (from.x + from.w / 2)) * 2,
      y: (r.top + r.height / 2 - (from.y + from.h / 2)) * 2,
    };
    useFlights.setState((s) => ({
      flights: [
        ...s.flights,
        {
          id: ++flightId,
          binId,
          color,
          from,
          vel,
          txn: t,
          amount: t.amount,
          delay,
          paper: opts.paper,
          release: opts.release,
          txnId: t.id,
          note: opts.note,
        },
      ],
    }));
  } else {
    if (opts.paper) void import('./paper').then((m) => m.removePaper(opts.paper));
    setTimeout(() => emitCatch(binId, t.amount, opts.note), delay);
  }
}

/**
 * Throw a transaction into a bin: the card flies there and the data updates right away
 * (so the next card is ready immediately); the bin's numbers tick when the card lands.
 */
export function throwTxn(
  t: Txn,
  binId: string,
  color: string,
  opts: { from?: Rect; vel?: { x: number; y: number }; learn?: LearnMode; paper?: Paper; release?: { x: number; y: number } } = {},
) {
  launchCard(t, binId, color, opts);
  fileTxn(t.id, binId, opts.learn);
}

/** File a batch as one undo step, with a quick cascade of cards for the first few. */
export function throwMany(items: { t: Txn; binId: string; color: string }[], fromEl?: HTMLElement | null) {
  const from = fromEl ? rectOf(fromEl) : cardEl.current ? rectOf(cardEl.current) : undefined;
  items.slice(0, 16).forEach(({ t, binId, color }, i) => launchCard(t, binId, color, { from, delay: i * 55 }));
  fileMany(items.map(({ t, binId }) => [t.id, binId]));
}

/**
 * Split a card into parts (one undo step) and throw the parts that have a bin; the rest stay in
 * the hand. Splitting a part of an earlier split replaces that part, keeping the others.
 */
export function splitAndThrow(t: Txn, parts: { amount: number; binId: string | null }[], colorOf: (binId: string) => string) {
  const src = splitSource(t.id);
  if (!src) return;
  const parentId = src.parent.id;
  let all = parts;
  let offset = 0;
  if (t.splitFrom && src.parts.length >= 2) {
    offset = Number(t.id.slice(t.id.lastIndexOf('~') + 1)) - 1;
    const old = src.parts.map((p, i) => ({ amount: p.amount, binId: src.binIds[i], note: p.note }));
    all = [...old.slice(0, offset), ...parts, ...old.slice(offset + 1)];
  }
  const from = cardEl.current ? rectOf(cardEl.current) : undefined;
  splitTxn(parentId, all);
  const txns = getTxns(useStore.getState());
  parts.forEach((p, i) => {
    if (!p.binId) return;
    const part = txns.find((x) => x.id === `${parentId}~${offset + i + 1}`);
    if (part) launchCard(part, p.binId, colorOf(p.binId), { from, delay: i * 90 });
  });
}

/**
 * Aim assist: pick the bin a throw is heading for. Casts a ray from the release point along the
 * throw direction and picks the bin closest to that line, so a throw in roughly the right
 * direction can't miss.
 */
export function pickTarget(origin: { x: number; y: number }, dir: { x: number; y: number }): string | null {
  const len = Math.hypot(dir.x, dir.y);
  if (len < 1e-3) return null;
  const ux = dir.x / len;
  const uy = dir.y / len;
  let best: string | null = null;
  let bestScore = Infinity;
  for (const [id, el] of binEls) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    const vx = r.left + r.width / 2 - origin.x;
    const vy = r.top + r.height / 2 - origin.y;
    const t = vx * ux + vy * uy;
    const d = Math.hypot(vx, vy);
    if (t <= 0 || t / d < 0.3) continue; // behind, or way off the throw line
    const perp = Math.abs(vx * uy - vy * ux);
    const score = perp / (Math.min(r.width, r.height) / 2 + 30) + t / 6000;
    if (score < bestScore) {
      bestScore = score;
      best = id;
    }
  }
  return best;
}

/** Bin under a screen point (with a little forgiveness around the edges). */
export function binAt(x: number, y: number, pad = 8): string | null {
  for (const [id, el] of binEls) {
    const r = el.getBoundingClientRect();
    if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return id;
  }
  return null;
}
