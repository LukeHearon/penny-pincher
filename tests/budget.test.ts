import { describe, expect, it } from 'vitest';
import { budgetFor, buildSpendIndex, carryInto, summarize, withBudget } from '../src/lib/budget';
import { createDefaultState } from '../src/lib/defaults';
import { TRASH, type AppState, type Txn } from '../src/lib/types';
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
    expect(s.surplus).toBe(totalBudget(d, '2025-07') - 8000);
  });

  it('carries surplus/deficit forward only for months marked to carry', () => {
    const d = createDefaultState();
    const budget = totalBudget(d, '2025-05');
    const txns = [t('2025-05-10', budget - 5000, 'groceries'), t('2025-06-10', budget + 2000, 'dining')];
    const idx = buildSpendIndex(txns);
    expect(carryInto(d, idx, '2025-06')).toBe(0);
    d.carry = { '2025-05': true };
    expect(carryInto(d, idx, '2025-06')).toBe(5000);
    expect(carryInto(d, idx, '2025-07')).toBe(0);
    d.carry = { '2025-05': true, '2025-06': true };
    // June: budget + 50 carried - (budget + 20) = +30 into July
    expect(carryInto(d, idx, '2025-07')).toBe(3000);
    d.carry = { '2025-06': true };
    expect(carryInto(d, idx, '2025-07')).toBe(-2000);
    expect(summarize(d, idx, '2025-07', txns).carryIn).toBe(-2000);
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
    state.splits = { [base[3].id]: [{ amount: 1000 }, { amount: base[3].amount - 1000 }] };
    state.meta[`${base[3].id}~2`] = { binId: 'home' };
    state.recurring = [{ id: 'r', description: 'Rent', amount: 150000, binId: 'home', startMonth: '2025-06', day: 31, endMonth: '2025-07' }];
    const txns = applyState(base, state);
    expect(txns.find((x) => x.id === a.id)).toMatchObject({ binId: 'groceries', note: 'hi' });
    expect(txns.find((x) => x.id === b.id)?.binId).toBe(TRASH);
    expect(txns.find((x) => x.id === c.id)).toMatchObject({ description: 'Edited', edited: true, binId: null });
    expect(txns.filter((x) => x.splitFrom === base[3].id).map((x) => [x.amount, x.binId])).toEqual([
      [1000, null],
      [base[3].amount - 1000, 'home'],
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
