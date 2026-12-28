import { useMemo } from 'react';
import { useStore, type Store } from './store';
import type { Month, Suggestion, Txn } from './lib/types';
import { buildHistory, orderRules, suggest } from './lib/rules';
import { buildSpendIndex, summarize, type SpendIndex } from './lib/budget';
import { monthOf } from './lib/dates';
import { applyState, deriveBase, type BaseResult } from './lib/derive';
import { bankHints, markPayments } from './lib/bank';
import { binColors } from './lib/colors';

// Module-level memoization so components and actions share one derivation.
let rawMemo: { deps: unknown[]; result: BaseResult } | null = null;
let baseMemo: { deps: unknown[]; result: BaseResult } | null = null;
const sameDeps = (a: unknown[], b: unknown[]) => a.every((x, i) => x === b[i]);
export function getBase(s: Pick<Store, 'statements' | 'state'>): BaseResult {
  const { statements, state } = s;
  const rawDeps = [statements, state.formats, state.files];
  if (!rawMemo || !sameDeps(rawDeps, rawMemo.deps)) rawMemo = { deps: rawDeps, result: deriveBase(statements, state) };
  const raw = rawMemo.result;
  const deps = [raw, state.cards, state.settings.autoIgnorePayments];
  if (!baseMemo || !sameDeps(deps, baseMemo.deps)) {
    baseMemo = { deps, result: { ...raw, base: markPayments(raw.base, state.cards, state.settings.autoIgnorePayments) } };
  }
  return baseMemo.result;
}

let txnMemo: { deps: unknown[]; txns: Txn[] } | null = null;
export function getTxns(s: Pick<Store, 'statements' | 'state'> = useStore.getState()): Txn[] {
  const { base } = getBase(s);
  const { meta, splits, manual, recurring, bins, budgets } = s.state;
  const deps = [base, meta, splits, manual, recurring, recurring.length ? bins : null, recurring.length ? budgets : null];
  if (!txnMemo || txnMemo.deps.some((d, i) => d !== deps[i])) {
    txnMemo = { deps, txns: applyState(base, s.state) };
  }
  return txnMemo.txns;
}

export function useTxns(): Txn[] {
  const statements = useStore((s) => s.statements);
  const state = useStore((s) => s.state);
  return getTxns({ statements, state });
}

let idxMemo: { txns: Txn[]; idx: SpendIndex } | null = null;
function spendIndexFor(txns: Txn[]): SpendIndex {
  if (!idxMemo || idxMemo.txns !== txns) idxMemo = { txns, idx: buildSpendIndex(txns) };
  return idxMemo.idx;
}

/** Everything computed from the data that several views need. */
export function useDerived() {
  const txns = useTxns();
  const state = useStore((s) => s.state);
  const { rules, bins, groups, settings, income } = state;

  const base = useMemo(() => {
    const unsortedByMonth = new Map<Month, number>();
    const countByMonth = new Map<Month, number>();
    for (const t of txns) {
      const m = monthOf(t.date);
      countByMonth.set(m, (countByMonth.get(m) ?? 0) + 1);
      if (!t.binId) unsortedByMonth.set(m, (unsortedByMonth.get(m) ?? 0) + 1);
    }
    const months = [...countByMonth.keys()].sort();
    return { unsortedByMonth, countByMonth, months, spendIndex: spendIndexFor(txns) };
  }, [txns]);

  const suggestions = useMemo(() => {
    const ctx = {
      rules: orderRules(rules),
      bins,
      history: settings.historySuggestions ? buildHistory(txns, bins) : null,
    };
    const map = new Map<string, Suggestion | null>();
    const hints = bankHints(txns, { income });
    for (const t of txns) {
      if (t.binId) continue;
      const s = suggest(t, ctx);
      const h = hints.get(t.id);
      map.set(t.id, h && (h.twin || s?.source !== 'rule') ? h.hint : s);
    }
    return map;
  }, [txns, rules, bins, income, settings.historySuggestions]);

  const colors = useMemo(() => binColors(groups, bins), [groups, bins]);

  return { ...base, txns, suggestions, colors, state };
}

export function useMonthSummary(month: Month) {
  const txns = useTxns();
  const state = useStore((s) => s.state);
  return useMemo(() => summarize(state, spendIndexFor(txns), month, txns), [state, txns, month]);
}

/** Unsorted transactions for a month in queue order (skipped ones at the back). */
export function useQueue(month: Month): Txn[] {
  const txns = useTxns();
  const order = useStore((s) => s.state.settings.queueOrder);
  const skipped = useStore((s) => s.ui.skipped);
  return useMemo(() => {
    const q = txns.filter((t) => !t.binId && monthOf(t.date) === month);
    const dir = order === 'newest' ? -1 : 1;
    q.sort(
      (a, b) =>
        (skipped[a.id] ?? 0) - (skipped[b.id] ?? 0) ||
        dir * a.date.localeCompare(b.date) ||
        dir * a.description.localeCompare(b.description) ||
        a.id.localeCompare(b.id),
    );
    return q;
  }, [txns, order, skipped, month]);
}
