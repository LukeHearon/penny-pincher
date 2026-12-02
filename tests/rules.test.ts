import { describe, expect, it } from 'vitest';
import { vendorKey } from '../src/lib/vendor';
import { buildHistory, orderRules, suggest } from '../src/lib/rules';
import { defaultBins, defaultRules } from '../src/lib/defaults';
import type { Rule, Txn } from '../src/lib/types';

describe('vendorKey', () => {
  const cases: [string, string][] = [
    ['FRESHMART #118', 'FRESHMART'],
    ['FRESHMART #118 SPRINGFIELD IL', 'FRESHMART'],
    ['SQ *MAPLE\'S MAIN ST CAF', "MAPLE'S MAIN ST CAF"],
    ['SQ *LIN\'S NOODLE HOUSE &amp;', "LIN'S NOODLE HOUSE"],
    ['FSP*THE CORNER CELLAR', 'THE CORNER CELLAR'],
    ['BIGBOX 00012345678 SPRINGFIELD IL', 'BIGBOX'],
    ['LYFT *RIDE FRI 9PM 5550104477 CA', 'LYFT'],
    ['STREAMFLIX 5550199876 CA', 'STREAMFLIX'],
    ['USPS PO 5550001234', 'USPS PO'],
    ['HOMEGOODS DEPOT  #456', 'HOMEGOODS DEPOT'],
    ["O'MALLEY AUTO 2045", "O'MALLEY AUTO"],
    ['AB* PAPERBACKS.CO QX4ZT9', 'PAPERBACKS.CO'],
    ['RIVERSIDE BREWING SPRINGFIELD IL', 'RIVERSIDE BREWING SPRINGFIELD'],
    ['CITYNET INTERNET', 'CITYNET INTERNET'],
    ['Payment Thank You-Mobile', 'PAYMENT THANK YOU-MOBILE'],
  ];
  it.each(cases)('%s -> %s', (input, out) => expect(vendorKey(input)).toBe(out));
});

const txn = (p: Partial<Txn>): Txn => ({
  id: Math.random().toString(36),
  date: '2025-07-01',
  description: 'X',
  amount: 100,
  source: 'import',
  ...p,
});

describe('suggest', () => {
  const bins = defaultBins();
  const ctx = (rules: Rule[], history = null as ReturnType<typeof buildHistory> | null) => ({
    rules: orderRules(rules),
    bins,
    history,
  });

  it('uses category rules', () => {
    expect(suggest(txn({ category: 'Supermarkets' }), ctx(defaultRules()))?.binId).toBe('groceries');
  });

  it('prefers the (me) category', () => {
    const s = suggest(txn({ category: 'Groceries', myCategory: 'Home' }), ctx(defaultRules()));
    expect(s?.binId).toBe('home');
  });

  it('payments go to the trash by type or description', () => {
    expect(suggest(txn({ type: 'Payment', description: 'Payment Thank You-Mobile' }), ctx(defaultRules()))?.binId).toBe('trash');
    expect(suggest(txn({ description: 'INTERNET PAYMENT - THANK YOU', category: 'Payments and Credits' }), ctx(defaultRules()))?.binId).toBe('trash');
  });

  it('vendor rules beat history, history beats category rules', () => {
    const filed = [
      txn({ description: 'MUGSHOTCOF', binId: 'dining', filedAt: 5 }),
      txn({ description: 'MUGSHOTCOF', binId: 'dining', filedAt: 6 }),
    ];
    const history = buildHistory(filed, bins);
    const t = txn({ description: 'MUGSHOTCOF', category: 'Groceries' });
    expect(suggest(t, ctx(defaultRules(), history))).toMatchObject({ binId: 'dining', source: 'history' });
    const vendorRule: Rule = { id: 'v', field: 'vendor', op: 'is', value: 'MUGSHOTCOF', binId: 'fun', source: 'learned', enabled: true, createdAt: 9 };
    expect(suggest(t, ctx([...defaultRules(), vendorRule], history))).toMatchObject({ binId: 'fun', source: 'rule' });
  });

  it('does not learn the trash from history', () => {
    const history = buildHistory([txn({ description: 'FRESHMART #118', binId: 'trash', filedAt: 5 })], bins);
    expect(suggest(txn({ description: 'FRESHMART #118', category: 'Groceries' }), ctx(defaultRules(), history))?.binId).toBe('groceries');
  });

  it('falls back to a category matching a bin name', () => {
    expect(suggest(txn({ category: 'Travel' }), ctx([]))?.binId).toBe('travel');
    expect(suggest(txn({ category: 'Weird' }), ctx([]))).toBeNull();
  });
});
