import { describe, expect, it } from 'vitest';
import { budgetFor, buildSpendIndex, rolloverInto, scheduled, summarize, withBudget, withScheduled } from '../src/lib/budget';
import { createDefaultState, normalizeState } from '../src/lib/defaults';
import { CASH, TRASH, type AppState, type Txn } from '../src/lib/types';
import { addMonths } from '../src/lib/dates';
import { applyState, deriveBase, expandRecurring } from '../src/lib/derive';
import { SAMPLE_CARD_A, SAMPLE_CARD_B } from '../src/lib/samples';

const t = (date: string, amount: number, binId: string | null): Txn => ({
  id: date + amount + (binId ?? ''),
  date,
  description: 'X',
  amount,
  binId,
  source: 'manual',
});

const totalBudget = (s: AppState, m: string) => s.bins.filter((b) => b.kind === 'spend').reduce((a, b) => a + budgetFor(s, b, m), 0);

describe('budget', () => {
  it('month math', () => {
    expect(addMonths('2025-12', 1)).toBe('2026-01');
    expect(addMonths('2025-01', -1)).toBe('2024-12');
  });

  it('forward and single-month budget edits', () => {
    let d = createDefaultState();
    const g = () => d.bins.find((b) => b.id === 'groceries')!;
    expect(budgetFor(d, g(), '2025-07')).toBe(50000);
    d = withBudget(d, 'groceries', '2025-07', 60000, 'forward');
    // The first edit also becomes the default for earlier months.
    expect(budgetFor(d, g(), '2025-01')).toBe(60000);
    expect(budgetFor(d, g(), '2026-03')).toBe(60000);
    d = withBudget(d, 'groceries', '2025-09', 80000, 'month');
    expect(budgetFor(d, g(), '2025-08')).toBe(60000);
    expect(budgetFor(d, g(), '2025-09')).toBe(80000);
    expect(budgetFor(d, g(), '2025-10')).toBe(60000);
    d = withBudget(d, 'groceries', '2025-08', 55000, 'forward');
    expect(budgetFor(d, g(), '2025-07')).toBe(60000);
    expect(budgetFor(d, g(), '2025-08')).toBe(55000);
    expect(budgetFor(d, g(), '2025-09')).toBe(80000);
    expect(budgetFor(d, g(), '2025-10')).toBe(60000);
  });

  it('summarizes spending; credits reduce it; trash and the queue do not count', () => {
    const d = createDefaultState();
    const txns = [
      t('2025-07-02', 10000, 'groceries'),
      t('2025-07-05', -2000, 'groceries'),
      t('2025-07-15', -51280, TRASH),
      t('2025-07-20', 500, null),
    ];
    const s = summarize(d, buildSpendIndex(txns), '2025-07', txns);
    const g = s.stats.find((x) => x.bin.id === 'groceries')!;
    expect(g.spent).toBe(8000);
    expect(g.left).toBe(42000);
    expect(g.count).toBe(2);
    expect(s.spent).toBe(8000);
    expect(s.unsortedCount).toBe(1);
    expect(s.planned).toBe(totalBudget(d, '2025-07'));
    expect(s.left).toBe(s.available - 8000);
  });

  it('rolls a month\'s leftover into the next only when its rollover is on', () => {
    const d = createDefaultState();
    d.startMonth = '2025-05';
    d.rollover = { '2025-04': true, '2025-05': true, '2025-06': true };
    d.income = [{ id: 'i', name: 'Pay', amount: 100000 }];
    const txns = [
      t('2025-04-10', 99999, 'groceries'),
      t('2025-05-10', 95000, 'groceries'),
      t('2025-06-10', 102000, 'dining'),
      t('2025-06-20', -3000, CASH),
    ];
    const idx = buildSpendIndex(txns);
    // The switch decides, even before the start month. April: 1000 - 999.99 = +0.01
    expect(rolloverInto(d, idx, '2025-04')).toBe(0);
    expect(rolloverInto(d, idx, '2025-05')).toBe(1);
    // May: 1000 income + 0.01 rolled - 950 spent
    expect(rolloverInto(d, idx, '2025-06')).toBe(5001);
    // June: 1000 income + 50.01 rolled + 30 cash - 1020 spent = +60.01
    expect(rolloverInto(d, idx, '2025-07')).toBe(6001);
    const june = summarize(d, idx, '2025-06', txns);
    expect(june.cash).toBe(3000);
    expect(june.available).toBe(108001);
    expect(june.left).toBe(6001);
    // Turned off for May: May keeps its leftover, and June starts the chain again.
    d.rollover = { '2025-04': true, '2025-06': true };
    expect(rolloverInto(d, idx, '2025-06')).toBe(0);
    // June: 1000 income + 30 cash - 1020 spent = +10
    expect(rolloverInto(d, idx, '2025-07')).toBe(1000);
    d.rollover = {};
    expect(rolloverInto(d, idx, '2025-07')).toBe(0);
  });

  it('counts a one-month bin only in its month', () => {
    const d = createDefaultState();
    d.bins = [...d.bins, { id: 'wed', name: 'Wedding', groupId: 'other', budget: 300000, kind: 'spend', month: '2025-06' }];
    const txns = [t('2025-06-04', 120000, 'wed')];
    const idx = buildSpendIndex(txns);
    const june = summarize(d, idx, '2025-06', txns);
    const july = summarize(d, idx, '2025-07', txns);
    expect(june.planned - july.planned).toBe(300000);
    expect(june.stats.find((x) => x.bin.id === 'wed')!.left).toBe(180000);
    expect(july.stats.find((x) => x.bin.id === 'wed')!.budget).toBe(0);
    expect(normalizeState(d).bins.find((b) => b.id === 'wed')!.month).toBe('2025-06');
  });

  it('keeps leftovers in "keep" bins and adds cash set aside for a bin', () => {
    const d = createDefaultState();
    d.startMonth = '2025-05';
    d.rollover = { '2025-05': true };
    d.income = [{ id: 'i', name: 'Pay', amount: 300000 }];
    d.bins = d.bins.map((b) => (b.id === 'fun' ? { ...b, rollover: 'keep' as const } : b));
    const fun = d.bins.find((b) => b.id === 'fun')!; // budget 100
    const cashTxn: Txn = { ...t('2025-06-03', -2500, CASH), cashBin: 'fun' };
    const txns = [t('2025-05-10', 4000, 'fun'), t('2025-05-10', 9000, 'dining'), cashTxn, t('2025-06-12', 1000, 'fun')];
    const idx = buildSpendIndex(txns);
    const june = summarize(d, idx, '2025-06', txns);
    const f = june.stats.find((s) => s.bin.id === 'fun')!;
    // 100 budget + 25 cash + 60 kept from May
    expect(f.parts).toEqual({ base: 10000, cash: 2500, carried: 6000, total: 18500 });
    expect(f.left).toBe(17500);
    // A pooled bin keeps nothing.
    expect(june.stats.find((s) => s.bin.id === 'dining')!.parts.carried).toBe(0);
    // Cash for a bin still counts as extra cash for the month.
    expect(june.cash).toBe(2500);
    void fun;
    // Not rolled over: the bin keeps nothing.
    d.rollover = {};
    expect(summarize(d, idx, '2025-06', txns).stats.find((s) => s.bin.id === 'fun')!.parts.carried).toBe(0);
  });

  it('rolls money put into a "rolls over" bin into the next month, before the start month too', () => {
    const d = createDefaultState();
    d.startMonth = '2025-12';
    d.rollover = { '2025-11': true };
    d.bins = d.bins.map((b) => (b.id === 'fun' ? { ...b, budget: 6000, rollover: 'keep' as const } : b));
    const txns = [t('2025-11-10', -7000, 'fun')];
    const idx = buildSpendIndex(txns);
    const dec = summarize(d, idx, '2025-12', txns).stats.find((s) => s.bin.id === 'fun')!;
    // 60 budget + (60 budget + 70 in) from November
    expect(dec.parts).toEqual({ base: 6000, cash: 0, carried: 13000, total: 19000 });
  });

  it('schedules changes from a month onward or for one month', () => {
    let r = withScheduled(5000, undefined, '2025-06', 6000, 'forward');
    expect(scheduled(r.amount, r.changes, '2025-05')).toBe(5000);
    expect(scheduled(r.amount, r.changes, '2025-09')).toBe(6000);
    r = withScheduled(r.amount, r.changes, '2025-08', 9000, 'month');
    expect(scheduled(r.amount, r.changes, '2025-08')).toBe(9000);
    expect(scheduled(r.amount, r.changes, '2025-09')).toBe(6000);
    // Editing the first month just changes the starting amount.
    r = withScheduled(5000, undefined, '2025-01', 7000, 'forward', '2025-01');
    expect(r).toEqual({ amount: 7000, changes: undefined });
  });
});

describe('derive', () => {
  const files = [
    { name: 'a.csv', text: SAMPLE_CARD_A, size: 1, mtime: 1 },
    { name: 'b.csv', text: SAMPLE_CARD_B, size: 1, mtime: 2 },
  ];

  it('reads files and dedupes overlapping statements', () => {
    const state = createDefaultState();
    const overlap = SAMPLE_CARD_A.split('\n').slice(0, 6).join('\n') + '\n2025-08-02\t08/03/2025\tNEW PLACE\tShopping\t\tSale\t-5.00\n';
    const { base, reports } = deriveBase([...files, { name: 'c.csv', text: overlap, size: 1, mtime: 3 }], state);
    expect(base).toHaveLength(37 + 14 + 1);
    expect(reports.map((r) => [r.rows, r.unique])).toEqual([
      [37, 37],
      [14, 14],
      [6, 1],
    ]);
    // Two identical FRESHMART rows on different days are separate; ids are stable.
    const again = deriveBase(files, state).base.map((x) => x.id);
    expect(again).toEqual(base.slice(0, 51).map((x) => x.id));
  });

  it('layers assignments, edits, splits, trash and recurring on top', () => {
    const state = createDefaultState();
    const { base } = deriveBase(files, state);
    const [a, b, c] = base;
    state.meta = {
      [a.id]: { binId: 'groceries', note: 'hi' },
      [b.id]: { binId: TRASH },
      [c.id]: { description: 'Edited', hidden: false },
    };
    state.splits = { [base[3].id]: [{ amount: 1000, note: 'own' }, { amount: base[3].amount - 1000 }] };
    state.meta[base[3].id] = { note: 'whole receipt' };
    state.meta[`${base[3].id}~2`] = { binId: 'home' };
    state.recurring = [{ id: 'r', description: 'Rent', amount: 150000, binId: 'home', startMonth: '2025-06', day: 31, endMonth: '2025-07' }];
    const txns = applyState(base, state);
    expect(txns.find((x) => x.id === a.id)).toMatchObject({ binId: 'groceries', note: 'hi' });
    expect(txns.find((x) => x.id === b.id)?.binId).toBe(TRASH);
    expect(txns.find((x) => x.id === c.id)).toMatchObject({ description: 'Edited', edited: true, binId: null });
    expect(txns.filter((x) => x.splitFrom === base[3].id).map((x) => [x.amount, x.binId, x.note])).toEqual([
      [1000, null, 'own'],
      [base[3].amount - 1000, 'home', 'whole receipt'],
    ]);
    const rent = txns.filter((x) => x.recurringId === 'r');
    expect(rent.map((x) => x.date)).toEqual(['2025-06-30', '2025-07-31']);
    expect(rent.every((x) => x.binId === 'home')).toBe(true);
  });

  it('fixed bins follow the budget', () => {
    const state = createDefaultState();
    state.recurring = [{ id: 'f', description: 'Bills', amount: 0, followBudget: true, binId: 'bills', startMonth: '2025-01', day: 1 }];
    const gen = expandRecurring(state, '2025-03');
    expect(gen.map((x) => x.amount)).toEqual([25000, 25000, 25000]);
  });
});

import { parseMonthInput } from '../src/lib/dates';
describe('parseMonthInput', () => {
  it('reads common ways to type a month', () => {
    expect(parseMonthInput('2025-03', '2026-12')).toBe('2025-03');
    expect(parseMonthInput('3/2025', '2026-12')).toBe('2025-03');
    expect(parseMonthInput('3/25', '2026-12')).toBe('2025-03');
    expect(parseMonthInput('Mar 2025', '2026-12')).toBe('2025-03');
    expect(parseMonthInput('march 25', '2026-12')).toBe('2025-03');
    expect(parseMonthInput('mar', '2026-02')).toBe('2025-03');
    expect(parseMonthInput('jan', '2026-02')).toBe('2026-01');
    expect(parseMonthInput('2024', '2026-02')).toBe('2024-02');
    expect(parseMonthInput('ju', '2026-02')).toBeNull();
    expect(parseMonthInput('jun', '2026-12')).toBe('2026-06');
    expect(parseMonthInput('13/2025', '2026-12')).toBeNull();
  });
});

describe('savings bins', () => {
  const withSavings = () => {
    const d = createDefaultState();
    d.startMonth = '2025-01';
    d.bins = [...d.bins, { id: 'nest', name: 'Nest egg', groupId: d.groups[0].id, budget: 50000, kind: 'spend', saving: true }];
    return d;
  };

  it('money in raises a savings bin, costs lower it, and the balance carries over', () => {
    const d = withSavings();
    const txns = [t('2025-01-03', -50000, 'nest'), t('2025-02-03', -30000, 'nest'), t('2025-02-10', 12000, 'nest')];
    const idx = buildSpendIndex(txns);
    const jan = summarize(d, idx, '2025-01', txns).stats.find((x) => x.bin.id === 'nest')!;
    expect(jan.saved).toBe(50000);
    expect(jan.balance).toBe(50000);
    const feb = summarize(d, idx, '2025-02', txns).stats.find((x) => x.bin.id === 'nest')!;
    expect(feb.saved).toBe(18000);
    expect(feb.balance).toBe(68000);
  });

  it('a stowed bin keeps its transactions, but they do not count', () => {
    const d = createDefaultState();
    const txns = [t('2025-07-02', 10000, 'groceries'), t('2025-07-03', 3000, 'dining')];
    const idx = buildSpendIndex(txns);
    const before = summarize(d, idx, '2025-07', txns);
    const stowed = { ...d, bins: d.bins.map((b) => (b.id === 'groceries' ? { ...b, archived: true } : b)) };
    const s = summarize(stowed, idx, '2025-07', txns);
    expect(s.spent).toBe(before.spent - 10000);
    expect(s.planned).toBe(before.planned - budgetFor(d, d.bins.find((b) => b.id === 'groceries')!, '2025-07'));
    expect(s.stats.find((x) => x.bin.id === 'groceries')!.count).toBe(1);
  });

  it('money put into savings leaves the month; costs paid from savings do not', () => {
    const d = withSavings();
    const txns = [t('2025-01-03', -50000, 'nest'), t('2025-01-10', 12000, 'nest')];
    const s = summarize(d, buildSpendIndex(txns), '2025-01', txns);
    expect(s.spent).toBe(50000);
  });

  it('migrates old savings contributions (entered as costs) to money in', () => {
    const d = withSavings() as unknown as Record<string, unknown>;
    d.version = 2;
    d.recurring = [{ id: 'r1', description: 'Transfer', amount: 50000, binId: 'nest', startMonth: '2025-01', day: 1 }];
    d.manual = [{ id: 'm1', date: '2025-01-02', description: 'Stocks', amount: 1000, source: 'manual' }];
    d.meta = { m1: { binId: 'nest' } };
    const n = normalizeState(d);
    expect(n.version).toBe(3);
    expect(n.recurring[0].amount).toBe(-50000);
    expect(n.manual[0].amount).toBe(-1000);
    // Already-migrated state is left alone.
    expect(normalizeState(n).recurring[0].amount).toBe(-50000);
  });
});
