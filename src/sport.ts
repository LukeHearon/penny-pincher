import { create } from 'zustand';
import { sound } from './lib/sound';
import type { Txn } from './lib/types';
import type { Ball } from './lib/crumple';
import type { LearnMode } from './actions';
import { focusTxn } from './actions';
import { useStore } from './store';

/**
 * Sport mode. A card released above the hand is a real throw: a paper ball with the hand's speed,
 * lobbed up, pulled down by gravity and pushed by a desk fan. Wherever it lands is where it goes;
 * a miss bounces and comes back to the hand.
 */

export interface Wind {
  /** Direction the air moves, in radians (screen space: 0 = right, π/2 = down). */
  angle: number;
  /** 0..1 */
  strength: number;
  /** Bumped on every change, for animations. */
  n: number;
}

export interface Shot {
  id: number;
  txn: Txn;
  ball: Ball;
  from: { x: number; y: number };
  vel: { x: number; y: number };
  learn?: LearnMode;
  wind: Wind;
  /** A sticky note, not a receipt: it holds no money, and the ball is tinted its color. */
  note?: { id: string; color: string };
}

export interface Callout {
  id: number;
  x: number;
  y: number;
  text: string;
  good: boolean;
}

interface SportStore {
  wind: Wind;
  shots: Shot[];
  /** Transactions in the air: hidden from the hand until they land. */
  flying: Record<string, true>;
  streak: number;
  best: number;
  made: number;
  taken: number;
  callouts: Callout[];
}

export function randomWind(n = 0): Wind {
  // Mostly sideways (across the throw), sometimes with or against it.
  const side = Math.random() < 0.5 ? 0 : Math.PI;
  const angle = side + (Math.random() - 0.5) * Math.PI * 0.9;
  return { angle, strength: 0.2 + Math.random() * 0.8, n: n + 1 };
}

export const useSport = create<SportStore>(() => ({
  wind: randomWind(),
  shots: [],
  flying: {},
  streak: 0,
  best: 0,
  made: 0,
  taken: 0,
  callouts: [],
}));

let shotId = 0;
let calloutId = 0;

export function shoot(txn: Txn, from: { x: number; y: number }, vel: { x: number; y: number }, ball: Ball, learn?: LearnMode) {
  const s = useSport.getState();
  useSport.setState({
    shots: [...s.shots, { id: ++shotId, txn, ball, from, vel, learn, wind: s.wind }],
    flying: { ...s.flying, [txn.id]: true },
  });
  // The next card comes up while this one is in the air.
  const ui = useStore.getState().ui;
  if (ui.focusId === txn.id) focusTxn(null);
}

/** Throws a sticky note from the hand, as a receipt is thrown. A miss leaves it in the hand. */
export function shootNote(note: { id: string; text: string; color: string }, from: { x: number; y: number }, vel: { x: number; y: number }, ball: Ball) {
  const s = useSport.getState();
  const key = `note:${note.id}`;
  const txn = { id: key, description: note.text, amount: 0, date: '' } as Txn;
  useSport.setState({
    shots: [...s.shots, { id: ++shotId, txn, ball, from, vel, wind: s.wind, note: { id: note.id, color: note.color } }],
    flying: { ...s.flying, [key]: true },
  });
}

export function finishShot(id: number, txnId: string, result: { hit: boolean; x: number; y: number; label: string }) {
  const s = useSport.getState();
  const flying = { ...s.flying };
  delete flying[txnId];
  const streak = result.hit ? s.streak + 1 : 0;
  if (!result.hit) sound.bounce(0.7, s.shots.find((x) => x.id === id)?.txn.amount ?? 0);
  const c: Callout = { id: ++calloutId, x: result.x, y: result.y, text: result.label, good: result.hit };
  useSport.setState({
    shots: s.shots.filter((x) => x.id !== id),
    flying,
    streak,
    best: Math.max(s.best, streak),
    made: s.made + (result.hit ? 1 : 0),
    taken: s.taken + 1,
    wind: randomWind(s.wind.n),
    callouts: [...s.callouts.slice(-4), c],
  });
  setTimeout(() => useSport.setState((st) => ({ callouts: st.callouts.filter((x) => x.id !== c.id) })), 1300);
  if (!result.hit && !txnId.startsWith('note:') && !useStore.getState().ui.focusId) focusTxn(txnId);
}
