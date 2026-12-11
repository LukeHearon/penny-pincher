import { describe, expect, it } from 'vitest';
import { applyFormat, detectFormat, guessFormat, markDuplicates, parseTable, rowOfTxn } from '../src/lib/importer';
import { BUILTIN_FORMATS } from '../src/lib/formats';
import { SAMPLE_CARD_A, SAMPLE_CARD_B } from '../src/lib/samples';
import { parseDelimited, detectDelimiter } from '../src/lib/csv';
import { parseMoney } from '../src/lib/money';
import { parseDate } from '../src/lib/dates';
import { deriveBase, fileTxnIds, onlyInFile } from '../src/lib/derive';

describe('csv', () => {
  it('handles quotes, escaped quotes and embedded newlines', () => {
    const rows = parseDelimited('a,b,c\n"x, y","he said ""hi""","multi\nline"\n', ',');
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'he said "hi"', 'multi\nline'],
    ]);
  });
  it('detects tabs and commas', () => {
    expect(detectDelimiter(SAMPLE_CARD_A)).toBe('\t');
    expect(detectDelimiter('Date,Description,Amount\n2025-01-01,"A, B",1.00\n')).toBe(',');
  });
});

describe('money & dates', () => {
  it('parses money formats', () => {
    expect(parseMoney('-32.73')).toBe(-3273);
    expect(parseMoney('15.8')).toBe(1580);
    expect(parseMoney('$1,234.56')).toBe(123456);
    expect(parseMoney('(12.00)')).toBe(-1200);
    expect(parseMoney('12.00-')).toBe(-1200);
    expect(parseMoney('-14')).toBe(-1400);
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('')).toBeNull();
  });
  it('parses dates', () => {
    expect(parseDate('2025-07-31')).toBe('2025-07-31');
    expect(parseDate('08/01/2025')).toBe('2025-08-01');
    expect(parseDate('8/1/25')).toBe('2025-08-01');
    expect(parseDate('31/07/2025')).toBe('2025-07-31');
    expect(parseDate('02/03/2025', 'dmy')).toBe('2025-03-02');
    expect(parseDate('2025-02-30')).toBeNull();
  });
});

describe('statement import', () => {
  it('imports card A (spend negative, Type column)', () => {
    const table = parseTable(SAMPLE_CARD_A, BUILTIN_FORMATS);
    const f = detectFormat(table.headers, BUILTIN_FORMATS);
    expect(f?.id).toBe('builtin-card-a');
    const { drafts, errors } = applyFormat(table, f!, 'Card A');
    expect(errors).toEqual([]);
    expect(drafts).toHaveLength(37);
    expect(drafts[0]).toMatchObject({
      date: '2025-07-31',
      postDate: '2025-08-01',
      description: 'FRESHMART #118',
      amount: 2841,
      category: 'Groceries',
      type: 'Sale',
      account: 'Card A',
    });
    const payment = drafts.find((d) => d.type === 'Payment')!;
    expect(payment.amount).toBe(-51280);
    expect(payment.category).toBeUndefined();
    expect(drafts.find((d) => d.description.startsWith('HOPS'))!.description).toBe('HOPS & BARRELS');
    expect(drafts.find((d) => d.description.startsWith('HOMEGOODS'))!.description).toBe('HOMEGOODS DEPOT #456');
  });

  it('imports card B (spend positive)', () => {
    const table = parseTable(SAMPLE_CARD_B, BUILTIN_FORMATS);
    const f = detectFormat(table.headers, BUILTIN_FORMATS);
    expect(f?.id).toBe('builtin-card-b');
    const { drafts, errors } = applyFormat(table, f!);
    expect(errors).toEqual([]);
    expect(drafts).toHaveLength(14);
    expect(drafts[0]).toMatchObject({ date: '2024-08-02', amount: 1825, category: 'Travel/ Entertainment' });
    expect(drafts.find((d) => d.description.startsWith('INTERNET'))!.amount).toBe(-40275);
    expect(drafts.every((d) => d.myCategory === undefined)).toBe(true);
  });

  it('prefers the (me) category column when filled', () => {
    const text = SAMPLE_CARD_B.replace('54.3\tSupermarkets\t', '54.3\tSupermarkets\tHome');
    const table = parseTable(text, BUILTIN_FORMATS);
    const { drafts } = applyFormat(table, detectFormat(table.headers, BUILTIN_FORMATS)!);
    expect(drafts[1]).toMatchObject({ category: 'Supermarkets', myCategory: 'Home' });
  });

  it('dedupes identical rows on re-import but keeps same-day repeats', () => {
    const table = parseTable(SAMPLE_CARD_A, BUILTIN_FORMATS);
    const { drafts } = applyFormat(table, BUILTIN_FORMATS[0]);
    const keys = new Set(drafts.map((d) => d.dedupeKey));
    expect(keys.size).toBe(drafts.length);
    const existing = new Set(drafts.slice(0, 10).map((d) => d.dedupeKey));
    const marked = markDuplicates(drafts, existing);
    expect(marked.filter((d) => d.duplicate)).toHaveLength(10);
  });

  it('guesses a mapping for an unknown CSV with debit/credit columns', () => {
    const csv = 'Some Bank Export\n\nDate,Payee,Debit,Credit,Category\n01/05/2025,"COFFEE, INC",4.50,,Food\n01/06/2025,REFUND,,10.00,Shopping\n';
    const table = parseTable(csv, BUILTIN_FORMATS);
    expect(table.headers).toEqual(['Date', 'Payee', 'Debit', 'Credit', 'Category']);
    const f = guessFormat(table);
    expect(f.columns).toMatchObject({ date: 'Date', description: 'Payee', debit: 'Debit', credit: 'Credit', category: 'Category' });
    const { drafts } = applyFormat(table, f, 'Bank');
    expect(drafts.map((d) => d.amount)).toEqual([450, -1000]);
    expect(drafts[0].description).toBe('COFFEE, INC');
  });

  it('guesses sign for an unknown single-amount CSV', () => {
    const csv = 'Posted,Details,Amount\n2025-03-01,SHOP,-10.00\n2025-03-02,SHOP2,-5.00\n2025-03-03,PAYMENT,100.00\n';
    const table = parseTable(csv);
    const f = guessFormat(table);
    expect(f.sign).toBe('spend-negative');
    expect(applyFormat(table, f).drafts.map((d) => d.amount)).toEqual([1000, 500, -10000]);
  });
});

describe('onlyInFile', () => {
  const lines = SAMPLE_CARD_A.split('\n');
  const file = (name: string, text: string) => ({ name, text, size: text.length, mtime: 0 });
  const state = { formats: [], files: {} };

  it('lists the transactions no other file provides', () => {
    const whole = file('a.csv', SAMPLE_CARD_A);
    const firstTwo = file('b.csv', lines.slice(0, 3).join('\n'));
    const all = fileTxnIds(whole, state);
    const shared = fileTxnIds(firstTwo, state);
    expect(shared.size).toBe(2);
    const only = onlyInFile('a.csv', [whole, firstTwo], state);
    expect(only.length).toBe(all.size - 2);
    expect(only.some((id) => shared.has(id))).toBe(false);
    expect(onlyInFile('b.csv', [whole, firstTwo], state)).toEqual([]);
  });
});

describe('rowOfTxn', () => {
  it('finds the statement row of each imported transaction', () => {
    const { base } = deriveBase([{ name: 'a.tsv', text: SAMPLE_CARD_A, mtime: 0, size: 0 }], { formats: [], files: {} });
    expect(base.length).toBeGreaterThan(2);
    const table = parseTable(SAMPLE_CARD_A, BUILTIN_FORMATS);
    const format = detectFormat(table.headers, BUILTIN_FORMATS)!;
    const account = format.account ?? format.name;
    for (const t of base) {
      const i = rowOfTxn(table, format, account, t.id);
      expect(i).toBeGreaterThanOrEqual(0);
      expect(table.rows[i].join(' ')).toContain(t.description.split(' ')[0]);
    }
    expect(new Set(base.map((t) => rowOfTxn(table, format, account, t.id))).size).toBe(base.length);
    expect(rowOfTxn(table, format, account, 'nope')).toBe(-1);
  });
});
