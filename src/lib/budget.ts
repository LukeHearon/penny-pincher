import { CASH, type AppState, type Bin, type Cents, type Month, type Recurring, type Schedule, type Txn } from './types';
import { addMonths, monthOf } from './dates';

/** binId -> month -> spent cents (credits negative). Only filed transactions. */
export type SpendIndex = Map<string, Map<Month, Cents>>;

/** Index key for extra cash set aside for one bin. */
export const cashKey = (binId: string) => `${CASH}>${binId}`;
/** Index key for money put into a bin (sum of its money-in amounts, as a positive number). */
export const inKey = (binId: string) => `${binId}+in`;

export function buildSpendIndex(txns: Txn[]): SpendIndex {
  const idx: SpendIndex = new Map();
  const add = (key: string, mo: Month, amount: Cents) => {
    let m = idx.get(key);
    if (!m) idx.set(key, (m = new Map()));
    m.set(mo, (m.get(mo) ?? 0) + amount);
  };
  for (const t of txns) {
    if (!t.binId) continue;
    const mo = monthOf(t.date);
    add(t.binId, mo, t.amount);
    if (t.amount < 0) add(inKey(t.binId), mo, -t.amount);
    if (t.binId === CASH && t.cashBin) add(cashKey(t.cashBin), mo, t.amount);
  }
  return idx;
}

export interface BinBudget {
  /** The bin's own budget for the month. */
  base: Cents;
  /** Extra cash set aside for this bin this month. */
  cash: Cents;
  /** Leftover kept from last month ('keep' bins only, when last month rolled over; negative after overspending). */
  carried: Cents;
  /** base + cash + carried. */
  total: Cents;
}

/**
 * First month of the unbroken run of rolled-over months that ends just before `month`
 * (state.rollover), or null when the month before it did not roll over.
 */
export function rollChainStart(state: Pick<AppState, 'rollover'>, month: Month): Month | null {
  let from = addMonths(month, -1);
  if (!state.rollover[from]) return null;
  let guard = 0;
  while (state.rollover[addMonths(from, -1)] && guard++ < 1200) from = addMonths(from, -1);
  return from;
}

/**
 * A bin's budget for a month, with its own cash and (for 'keep' bins) last month's leftover.
 * A 'keep' bin carries its leftover only along months that rolled over, the same as the month's surplus.
 */
export function binBudget(state: Pick<AppState, 'budgets' | 'rollover'>, idx: SpendIndex, bin: Bin, month: Month): BinBudget {
  const cashFor = (m: Month) => -(idx.get(cashKey(bin.id))?.get(m) ?? 0) || 0;
  const spentIn = (m: Month) => idx.get(bin.id)?.get(m) ?? 0;
  let carried = 0;
  // Savings carry their balance instead (see savingsBalance); their budget is a monthly target.
  const from = bin.rollover === 'keep' && !bin.saving ? rollChainStart(state, month) : null;
  if (from) {
    for (let m = from; m < month; m = addMonths(m, 1)) {
      carried = budgetFor(state, bin, m) + cashFor(m) + carried - spentIn(m);
    }
  }
  const base = budgetFor(state, bin, month);
  const cash = cashFor(month);
  return { base, cash, carried, total: base + cash + carried };
}

/** Is the bin on the board in this month? (Not stowed in the closet, and not a one-month bin of another month.) */
export function binLive(bin: Bin, month: Month): boolean {
  return !bin.archived && (!bin.month || bin.month === month);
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

/** Value of a schedule in a month: the latest change at or before it, else the base value. */
export function scheduled(base: Cents, changes: Schedule | undefined, month: Month): Cents {
  if (changes) {
    let best = '';
    for (const m of Object.keys(changes)) if (m <= month && m > best) best = m;
    if (best) return changes[best];
  }
  return base;
}

/**
 * Change a scheduled amount. 'forward' = this month and later (until the next change);
 * 'month' = only this month (next month keeps its previous value). Earlier months never change.
 */
export function withScheduled(
  base: Cents,
  changes: Schedule | undefined,
  month: Month,
  cents: Cents,
  scope: 'forward' | 'month',
  firstMonth?: Month,
): { amount: Cents; changes: Schedule | undefined } {
  const next: Schedule = { ...(changes ?? {}) };
  if (scope === 'month') {
    const after = addMonths(month, 1);
    if (!(after in next)) next[after] = scheduled(base, changes, after);
  }
  // A change in the item's first month (or before it) is simply its starting amount.
  if (scope === 'forward' && firstMonth && month <= firstMonth && !Object.keys(next).some((m) => m < month)) {
    for (const m of Object.keys(next)) if (m <= month) delete next[m];
    return { amount: cents, changes: Object.keys(next).length ? next : undefined };
  }
  next[month] = cents;
  // Drop entries that repeat the value before them.
  const keys = Object.keys(next).sort();
  let prev = base;
  for (const k of keys) {
    if (next[k] === prev) delete next[k];
    else prev = next[k];
  }
  return { amount: base, changes: Object.keys(next).length ? next : undefined };
}

export function recurringAmount(r: Recurring, month: Month): Cents {
  return scheduled(r.amount, r.changes, month);
}

export function incomeFor(state: Pick<AppState, 'income'>, month: Month): Cents {
  let total = 0;
  for (const src of state.income) {
    if (src.startMonth && month < src.startMonth) continue;
    if (src.endMonth && month > src.endMonth) continue;
    total += scheduled(src.amount, src.changes, month);
  }
  return total;
}

/**
 * What a bin takes out of the month's money. A spending bin: what it spent (refunds lower it).
 * A savings bin: only the money put into it. Costs paid from savings come out of the savings,
 * not out of the month.
 */
export function monthOutflow(idx: SpendIndex, bin: Bin, month: Month): Cents {
  return bin.saving ? (idx.get(inKey(bin.id))?.get(month) ?? 0) : (idx.get(bin.id)?.get(month) ?? 0);
}

/** A savings bin's balance at the end of a month: all money in minus all costs, up to that month. */
export function savingsBalance(idx: SpendIndex, binId: string, month: Month): Cents {
  let total = 0;
  const m = idx.get(binId);
  if (m) for (const [mo, c] of m) if (mo <= month) total -= c;
  return total;
}

export interface BinStat {
  bin: Bin;
  /** Everything the bin has this month: its budget, its cash and anything it kept. */
  budget: Cents;
  parts: BinBudget;
  spent: Cents;
  left: Cents;
  count: number;
  /** Savings bins: money in minus costs this month (the main number, against the target). */
  saved: Cents;
  /** Savings bins: running balance at the end of the month. */
  balance: Cents;
}

export interface MonthSummary {
  month: Month;
  stats: BinStat[];
  /** Planned regular income for the month. */
  income: Cents;
  /** Last month's leftover (negative when it went over). Zero before the budget's first month. */
  rollover: Cents;
  /** Positive cash filed this month (gifts, sales...). */
  cash: Cents;
  /** income + rollover + cash: what the month can spend. */
  available: Cents;
  /** Sum of the spending bins' budgets. */
  planned: Cents;
  /** Filed spending (recurring items included), plus money put into savings. */
  spent: Cents;
  /** available - spent. */
  left: Cents;
  /** available - planned: money not given to any bin yet. */
  unassigned: Cents;
  unsortedCount: number;
  unsortedAmount: Cents;
}

function monthBase(state: AppState, idx: SpendIndex, month: Month, withPlanned = false) {
  let planned = 0;
  let spent = 0;
  for (const bin of state.bins) {
    // A stowed bin keeps its transactions, but they don't count.
    if (bin.kind !== 'spend' || bin.archived) continue;
    if (withPlanned && binLive(bin, month)) planned += binBudget(state, idx, bin, month).total;
    spent += monthOutflow(idx, bin, month);
  }
  const cash = -(idx.get(CASH)?.get(month) ?? 0);
  return { planned, spent, cash, income: incomeFor(state, month) };
}

/**
 * Leftover rolled into `month`. A month whose rollover is turned on (state.rollover) passes its
 * leftover (income + what rolled in + cash - spent) on to the next month; other months keep it.
 * The switch decides on its own, also for months before the budget's start month.
 */
export function rolloverInto(state: AppState, idx: SpendIndex, month: Month): Cents {
  const from = rollChainStart(state, month);
  if (!from) return 0;
  let roll = 0;
  for (let m = from; m < month; m = addMonths(m, 1)) {
    const { income, cash, spent } = monthBase(state, idx, m);
    roll = income + cash + roll - spent;
  }
  return roll;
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
  const zero: BinBudget = { base: 0, cash: 0, carried: 0, total: 0 };
  const stats: BinStat[] = state.bins.map((bin) => {
    const parts = bin.kind === 'spend' && binLive(bin, month) ? binBudget(state, idx, bin, month) : zero;
    const spent = idx.get(bin.id)?.get(month) ?? 0;
    const saved = bin.saving ? -spent : 0;
    const balance = bin.saving ? savingsBalance(idx, bin.id, month) : 0;
    return { bin, budget: parts.total, parts, spent, left: parts.total - spent, count: counts.get(bin.id) ?? 0, saved, balance };
  });
  const { planned, spent, cash, income } = monthBase(state, idx, month, true);
  const rollover = rolloverInto(state, idx, month);
  const available = income + rollover + cash;
  return {
    month,
    stats,
    income,
    rollover,
    cash,
    available,
    planned,
    spent,
    left: available - spent,
    unassigned: available - planned,
    unsortedCount,
    unsortedAmount,
  };
}
