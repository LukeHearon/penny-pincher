import type { AppState, Bin, Cents, Month, Txn } from './types';
import { addMonths, monthOf } from './dates';

/** binId -> month -> spent cents (credits negative). Only filed transactions. */
export type SpendIndex = Map<string, Map<Month, Cents>>;

export function buildSpendIndex(txns: Txn[]): SpendIndex {
  const idx: SpendIndex = new Map();
  for (const t of txns) {
    if (!t.binId) continue;
    let m = idx.get(t.binId);
    if (!m) idx.set(t.binId, (m = new Map()));
    const mo = monthOf(t.date);
    m.set(mo, (m.get(mo) ?? 0) + t.amount);
  }
  return idx;
}

/** Budget for a bin in a month: the latest month-specific entry at or before it, else the bin's default. */
export function budgetFor(state: Pick<AppState, 'budgets'>, bin: Bin, month: Month): Cents {
  const entries = state.budgets[bin.id];
  if (entries) {
    let bestMonth = '';
    for (const m of Object.keys(entries)) if (m <= month && m > bestMonth) bestMonth = m;
    if (bestMonth) return entries[bestMonth];
  }
  return bin.budget;
}

/**
 * Set a bin's budget. scope 'forward' = this month and every later month until the next change;
 * 'month' = only this month (next month keeps its previous value).
 */
export function withBudget<S extends Pick<AppState, 'bins' | 'budgets'>>(
  state: S,
  binId: string,
  month: Month,
  cents: Cents,
  scope: 'forward' | 'month',
): S {
  const bin = state.bins.find((b) => b.id === binId);
  if (!bin) return state;
  const entries = { ...(state.budgets[binId] ?? {}) };
  let bins = state.bins;
  if (scope === 'month') {
    const next = addMonths(month, 1);
    if (!(next in entries)) entries[next] = budgetFor(state, bin, next);
    entries[month] = cents;
  } else {
    const hasEarlier = Object.keys(entries).some((m) => m < month);
    entries[month] = cents;
    // First budget ever set for this bin: let it also cover earlier months.
    if (!hasEarlier) bins = state.bins.map((b) => (b.id === binId ? { ...b, budget: cents } : b));
  }
  return { ...state, bins, budgets: { ...state.budgets, [binId]: entries } };
}

export interface BinStat {
  bin: Bin;
  budget: Cents;
  spent: Cents;
  left: Cents;
  count: number;
}

export interface MonthSummary {
  month: Month;
  stats: BinStat[];
  /** Sum of spending-bin budgets. */
  budget: Cents;
  /** Surplus (or deficit) carried in from the previous month, if that month is marked to carry. */
  carryIn: Cents;
  spent: Cents;
  /** budget + carryIn - spent. Positive = surplus, negative = deficit. */
  surplus: Cents;
  /** This month's surplus is applied to next month. */
  carried: boolean;
  unsortedCount: number;
  unsortedAmount: Cents;
}

function monthBase(state: AppState, idx: SpendIndex, month: Month) {
  let budget = 0;
  let spent = 0;
  for (const bin of state.bins) {
    if (bin.kind !== 'spend') continue;
    if (!bin.archived) budget += budgetFor(state, bin, month);
    spent += idx.get(bin.id)?.get(month) ?? 0;
  }
  return { budget, spent };
}

/**
 * Surplus carried into `month`: if the previous month is marked to carry, its whole
 * surplus/deficit (including whatever it received itself) moves forward.
 */
export function carryInto(state: AppState, idx: SpendIndex, month: Month): Cents {
  // Walk back to the start of the unbroken chain of carried months.
  let start = month;
  let guard = 0;
  while (state.carry[addMonths(start, -1)] && guard++ < 600) start = addMonths(start, -1);
  let carry = 0;
  for (let m = start; m < month; m = addMonths(m, 1)) {
    const { budget, spent } = monthBase(state, idx, m);
    carry = budget + carry - spent;
  }
  return carry;
}

export function summarize(state: AppState, idx: SpendIndex, month: Month, txns: Txn[]): MonthSummary {
  const counts = new Map<string, number>();
  let unsortedCount = 0;
  let unsortedAmount = 0;
  for (const t of txns) {
    if (monthOf(t.date) !== month) continue;
    if (t.binId) counts.set(t.binId, (counts.get(t.binId) ?? 0) + 1);
    else {
      unsortedCount++;
      unsortedAmount += t.amount;
    }
  }
  const stats: BinStat[] = state.bins.map((bin) => {
    const budget = bin.kind === 'spend' && !bin.archived ? budgetFor(state, bin, month) : 0;
    const spent = idx.get(bin.id)?.get(month) ?? 0;
    return { bin, budget, spent, left: budget - spent, count: counts.get(bin.id) ?? 0 };
  });
  const { budget, spent } = monthBase(state, idx, month);
  const carryIn = carryInto(state, idx, month);
  return {
    month,
    stats,
    budget,
    carryIn,
    spent,
    surplus: budget + carryIn - spent,
    carried: !!state.carry[month],
    unsortedCount,
    unsortedAmount,
  };
}
