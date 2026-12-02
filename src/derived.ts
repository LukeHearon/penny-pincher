import { useMemo } from 'react';
import { useStore, type Store } from './store';
import type { Month, Suggestion, Txn } from './lib/types';
import { buildHistory, orderRules, suggest } from './lib/rules';
import { buildSpendIndex, summarize, type SpendIndex } from './lib/budget';
import { monthOf } from './lib/dates';
import { applyState, deriveBase, type BaseResult } from './lib/derive';
import { binColors } from './lib/colors';

// Module-level memoization so components and actions share one derivation.
let baseMemo: { statements: unknown; formats: unknown; files: unknown; result: BaseResult } | null = null;
export function getBase(s: Pick<Store, 'statements' | 'state'>): BaseResult {
  const { statements, state } = s;
  if (!baseMemo || baseMemo.statements !== statements || baseMemo.formats !== state.formats || baseMemo.files !== state.files) {
    baseMemo = { statements, formats: state.formats, files: state.files, result: deriveBase(statements, state) };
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
  const { rules, bins, groups, settings } = state;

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
    for (const t of txns) if (!t.binId) map.set(t.id, suggest(t, ctx));
    return map;
  }, [txns, rules, bins, settings.historySuggestions]);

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
