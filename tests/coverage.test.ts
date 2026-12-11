import { describe, expect, it } from 'vitest';
import { countTxns, coverage, fileYear, groupByCard, UNRECOGNIZED } from '../src/lib/coverage';
import type { FileReport } from '../src/lib/derive';
import type { ImportFormat, Txn } from '../src/lib/types';

const fmt = { id: 'f', name: 'Fmt' } as ImportFormat;
const report = (name: string, months: string[], account?: string, format: ImportFormat | null = fmt): FileReport => ({
  name,
  months,
  account,
  format: format ?? undefined,
  rows: 0,
  unique: 0,
  errors: [],
});

describe('coverage', () => {
  it('finds the covered span, overlaps and gaps', () => {
    const c = coverage([report('a', ['2024-11', '2024-12']), report('b', ['2024-12']), report('c', ['2025-03'])]);
    expect(c.first).toBe('2024-11');
    expect(c.last).toBe('2025-03');
    expect(c.years).toEqual(['2025', '2024']);
    expect(c.cover.get('2024-12')).toBe(2);
    expect(c.gaps).toEqual(['2025-01', '2025-02']);
  });

  it('is empty without months', () => {
    expect(coverage([report('a', [])])).toMatchObject({ first: undefined, years: [], gaps: [] });
  });
});

describe('groupByCard', () => {
  it('groups by account, unrecognized first', () => {
    const groups = groupByCard([report('a', [], 'Visa 1'), report('b', [], undefined, null), report('c', [], 'Amex 2'), report('d', [], 'Visa 1')]);
    expect(groups.map(([k, rs]) => [k, rs.map((r) => r.name)])).toEqual([
      [UNRECOGNIZED, ['b']],
      ['Amex 2', ['c']],
      ['Visa 1', ['a', 'd']],
    ]);
  });
});

describe('countTxns', () => {
  it('counts per file and per card month', () => {
    const t = (file: string, date: string, binId?: string) => ({ file, date, binId, account: 'Visa 1' }) as Txn;
    const { fileCounts, monthCounts } = countTxns([t('a', '2025-01-02', 'x'), t('a', '2025-01-05'), t('b', '2025-02-01')]);
    expect(fileCounts.get('a')).toEqual({ total: 2, unsorted: 1 });
    expect(monthCounts.get('Visa 1|2025-01')).toEqual({ total: 2, unsorted: 1 });
    expect(monthCounts.get('Visa 1|2025-02')).toEqual({ total: 1, unsorted: 1 });
  });
});

describe('fileYear', () => {
  it('uses the last month', () => {
    expect(fileYear({ months: ['2024-12', '2025-01'] })).toBe('2025');
    expect(fileYear({ months: [] })).toBe('----');
  });
});
