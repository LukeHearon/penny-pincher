import { describe, expect, it } from 'vitest';
import { bankHints, cardsPaidBy, isTransfer, checkPayments, isPaymentReceived, markPayments } from '../src/lib/bank';
import { BUILTIN_FORMATS } from '../src/lib/formats';
import { applyFormat, detectFormat, draftTxn, fileLast4, guessFormat, parseTable } from '../src/lib/importer';
import { applyState } from '../src/lib/derive';
import { createDefaultState } from '../src/lib/defaults';
import { autoBin, orderRules } from '../src/lib/rules';
import { vendorKey } from '../src/lib/vendor';
import type { Card, ImportFormat, Rule, Txn } from '../src/lib/types';

const BANK = `Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance
5555,Withdrawal from CHASE CREDIT CRD EPAY,03/20/26,Debit,250.10,1000
5555,Withdrawal from CAPITAL ONE MOBILE PMT,03/11/26,Debit,14.00,1250.10
5555,Deposit from ACME INC PAYROLL,03/10/26,Credit,1500.5,1264.10
5555,Zelle money sent to PAT LANDLORD,03/01/26,Debit,900,100`;

const card = (bank: string, last4: string): Card => ({ id: bank, bank, last4 });
const cards = [card('Chase', '1111'), card('CapitalOne', '2222')];
const txn = (p: Partial<Txn>): Txn => ({ id: `${p.account}|${p.date}|${p.amount}|${p.description}`, date: '2026-03-01', description: '', amount: 0, source: 'import', ...p });
const bank = (description: string, amount: number, date = '2026-03-20') => txn({ description, amount, date, account: 'Bank 5555', bank: true });
const read = (csv: string, account: string, formats: ImportFormat[] = BUILTIN_FORMATS) => {
  const table = parseTable(csv, formats);
  return applyFormat(table, detectFormat(table.headers, formats)!, account);
};

describe('bank formats', () => {
  it('reads a Capital One bank account: the type column gives the sign', () => {
    const { drafts, errors } = read(BANK, 'Bank 5555');
    expect(errors).toEqual([]);
    expect(drafts.map((d) => d.amount)).toEqual([25010, 1400, -150050, 90000]);
    expect(drafts.every((d) => d.bank)).toBe(true);
    expect(drafts[0].date).toBe('2026-03-20');
  });
  it('guesses the same for an unknown bank', () => {
    const f = guessFormat(parseTable('Date,Description,Type,Amount,Balance\n2026-01-01,A,Debit,5,10\n2026-01-02,B,Credit,6,16\n'));
    expect(f).toMatchObject({ sign: 'by-type', kind: 'bank' });
  });
  it("keeps using a Capital One card format the user mapped before it was built in", () => {
    const own: ImportFormat = { id: 'mine', name: 'Mine', match: ['Transaction Date', 'Description', 'Debit'], columns: { date: 'Transaction Date', description: 'Description', debit: 'Debit' }, sign: 'spend-positive', dateFormat: 'auto' };
    const headers = ['Transaction Date', 'Posted Date', 'Card No.', 'Description', 'Category', 'Debit', 'Credit'];
    expect(detectFormat(headers, [own, ...BUILTIN_FORMATS])?.id).toBe('mine');
    expect(detectFormat(headers, BUILTIN_FORMATS)?.id).toBe('builtin-capital-one-card');
  });
  it('finds the last 4 digits', () => {
    expect(fileLast4(parseTable(BANK, BUILTIN_FORMATS), 'x.csv')).toEqual({ last4: '5555', sure: true });
    const other = parseTable('Date,Name,Amount\n2026-01-01,A,5');
    expect(fileLast4(other, 'Chase1111_Activity_20260301.csv')).toEqual({ last4: '1111', sure: true });
    expect(fileLast4(other, '2026-12-28_transaction_download.csv')).toBeNull();
    expect(fileLast4(other, 'Discover-Last12Months-20261228.csv')).toBeNull();
  });
  it('names vendors without the bank wording', () => {
    expect(vendorKey('Withdrawal from CITY WATER')).toBe('CITY WATER');
    expect(vendorKey('for trip - Withdrawal to Travel XXXXXXX1234')).toBe('WITHDRAWAL TO TRAVEL');
    expect(vendorKey('Deposit from Travel XXXXXXX1234')).toBe('DEPOSIT FROM TRAVEL');
  });
});

describe('card payments', () => {
  it('recognizes them on card statements, but not refunds or credits', () => {
    const got = (description: string, type?: string) => isPaymentReceived({ description, type, amount: -100 });
    for (const d of ['Payment Thank You - Web', 'Payment Thank You-Mobile', 'AUTOMATIC PAYMENT - THANK', 'INTERNET PAYMENT - THANK YOU', 'DIRECTPAY FULL BALANCESEE DETAILS', 'CAPITAL ONE ONLINE PYMT', 'CAPITAL ONE MOBILE PYMT']) expect(got(d), d).toBe(true);
    for (const d of ['AMAZON MKTPLACE PMTS', 'SMALL BALANCE CREDIT', 'TARGET']) expect(got(d), d).toBe(false);
    expect(got('anything', 'Payment')).toBe(true);
    expect(isPaymentReceived({ description: 'INTERNET PAYMENT', amount: 100 })).toBe(false);
  });
  it('recognizes them on bank statements only for cards you have', () => {
    const paid = (d: string) => cardsPaidBy(bank(d, 100), cards);
    expect(paid('Withdrawal from CHASE CREDIT CRD AUTOPAY')).toEqual(['Chase 1111']);
    expect(paid('Withdrawal from CAPITAL ONE ONLINE PMT')).toEqual(['CapitalOne 2222']);
    for (const d of ['Withdrawal from DISCOVER E-PAYMENT', 'CHASE MORTGAGE PAYMENT', 'DEBIT CARD PURCHASE STORE', 'Withdrawal from FUND PAYMENTS']) expect(paid(d), d).toEqual([]);
  });
  const chase = (date: string, amount: number, description = 'AUTOMATIC PAYMENT - THANK') => txn({ account: 'Chase 1111', date, amount, description });

  it('pairs both sides and trashes them, unless you moved one yourself', () => {
    const a = chase('2026-03-17', -25010);
    const b = bank('CHASE CREDIT CRD EPAY', 25010);
    const out = markPayments([a, b], cards, true);
    expect(out.map((t) => t.binId)).toEqual(['trash', 'trash']);
    expect(out.map((t) => t.note)).toEqual(['Payment from Bank 5555', 'Payment to Chase 1111']);
    expect(out[0].payment).toEqual({ with: 'Bank 5555', pair: b.id });
    expect(out[1].payment).toEqual({ with: 'Chase 1111', pair: a.id });
    const state = { ...createDefaultState(), meta: { [a.id]: { binId: null } } };
    expect(applyState(out, state).map((t) => t.binId)).toEqual([null, 'trash']);
    expect(markPayments([a, b], cards, false).every((t) => t.binId === undefined)).toBe(true);
  });
  it('reports what one statement is missing, and waits for statements that end too early', () => {
    const base = [
      chase('2026-03-01', 500, 'SHOP'),
      chase('2026-03-05', -7000), // paid from some other bank
      chase('2026-03-17', -25010),
      chase('2026-03-17', -25010, 'PAYMENT THANK YOU reworded'),
      bank('OPENING', 1, '2026-02-01'),
      bank('CHASE CREDIT CRD EPAY', 1400, '2026-03-11'), // not on the card
      bank('CHASE CREDIT CRD EPAY', 25010, '2026-03-20'),
      bank('CHASE CREDIT CRD EPAY', 999, '2026-03-29'), // after the card's last line
    ];
    const check = checkPayments(markPayments(base, cards, true), cards)!;
    expect(check).toMatchObject({ matched: 1, waiting: 1 });
    expect(check.missing.map((t) => t.amount)).toEqual([-7000, 1400]);
    expect(checkPayments(base.slice(0, 4), cards)).toBeNull();
  });
});

describe('bank lines the budget already counts', () => {
  const income = [{ id: 'i', name: 'Pay', amount: 150000 }];
  it('suggests the trash for paychecks and twins, each twin once', () => {
    const rec = txn({ id: 'rec', source: 'recurring', description: 'Savings', amount: -100000, binId: 'savings' });
    const hand = txn({ id: 'hand', source: 'manual', description: 'Fixed a drain', amount: -1500, date: '2026-03-17', binId: 'fun' });
    const pay = bank('Deposit from ACME INC PAYROLL', -150050);
    const one = bank('FUND PAYMENTS', 100000);
    const two = bank('OTHER FUND', 100000, '2026-03-25');
    const venmo = bank('VENMO CASHOUT', -1500, '2026-03-18');
    const h = bankHints([rec, hand, pay, one, two, venmo], { income });
    expect([...h.keys()].sort()).toEqual([pay.id, one.id, venmo.id].sort());
    expect(h.get(one.id)).toMatchObject({ twin: true, hint: { binId: 'trash' } });
    expect(bankHints([pay], { income: [] }).size).toBe(0);
  });
});

describe('rules that sort', () => {
  const rule = (p: Partial<Rule>): Rule => ({ id: 'r', field: 'vendor', op: 'is', value: 'ZELLE MONEY SENT TO PAT LANDLORD', binId: 'home', source: 'manual', enabled: true, createdAt: 1, ...p });
  const bins = createDefaultState().bins;
  const [, , , rent] = read(BANK, 'Bank 5555').drafts.map(draftTxn);
  const bin = (t: Txn, ...rules: Rule[]) => autoBin(t, orderRules(rules), bins);

  it('files rent by its exact amount and leaves other payments to the landlord alone', () => {
    const r = rule({ amount: 90000, auto: true });
    expect(bin(rent, r)).toBe('home');
    expect(bin({ ...rent, amount: 4000 }, r)).toBeNull();
    expect(bin(rent, rule({}))).toBeNull();
    // The rule for one amount goes before a newer rule for any amount.
    expect(bin(rent, r, rule({ id: 'b', binId: 'misc', createdAt: 9 }))).toBe('home');
  });
  it('never files money in, card payments, gone bins, or by category', () => {
    const r = rule({ auto: true });
    expect(bin({ ...rent, amount: -90000 }, r)).toBeNull();
    expect(bin({ ...rent, payment: {} }, r)).toBeNull();
    expect(bin(rent, rule({ auto: true, binId: 'nope' }))).toBeNull();
    expect(bin({ ...rent, category: 'Home' }, rule({ auto: true, field: 'category', value: 'Home' }))).toBeNull();
  });
});

describe('transfers and savings bins', () => {
  it('turns a transfer around in a savings bin only', () => {
    const base = createDefaultState();
    const bins = base.bins.map((b) => (b.id === 'misc' ? { ...b, saving: true } : b));
    const out = bank('Withdrawal from VANGUARD PAYMENTS', 100000);
    const back = bank('Deposit from Travel XXXXXXX1234', -5000);
    const bill = bank('Withdrawal from ROOF REPAIR', 30000);
    const file = (binId: string, edit = {}) => {
      const meta = Object.fromEntries([out, back, bill].map((t) => [t.id, { binId, ...edit }]));
      return applyState([out, back, bill], { ...base, bins, meta }).map((t) => t.amount);
    };
    expect(file('misc')).toEqual([-100000, 5000, 30000]);
    expect(file('home')).toEqual([100000, -5000, 30000]);
    expect(file('misc', { amount: 7 })).toEqual([7, 7, 7]);
    expect(isTransfer({ description: 'VANGUARD', bank: undefined })).toBe(false);
  });
});
