import { describe, expect, it } from 'vitest';
import { describeReceipts, itemsFor, itemsNote, matchCharges, needsName, noteLines, oldestLoaded, parseCharges, parseOrder, shortName, type RawOrder } from '../src/lib/amazon';
import type { Txn } from '../src/lib/types';

const txn = (id: string, date: string, amount: number, extra: Partial<Txn> = {}): Txn => ({ id, date, amount, description: `AMAZON MKTPL*${id}`, source: 'import', ...extra });
const A = '112-0000000-0000001';
const B = '112-0000000-0000002';

const raw = (items: [string, string, number, string?][], summary: [string, string][]): RawOrder => ({
  id: A,
  items: items.map(([title, price, shipment, quantity = '']) => ({ title, price, shipment, quantity })),
  summary: summary.flat(),
});
const twoPackages = raw(
  [
    ['Cejiuga Soap Dispenser for Kitchen Sink', '$6.99', 0],
    ['Soldering Iron Kit, 80W', '$9.99', 0],
    ['Ginger Lily Farms Botanicals Liquid Dish Soap, 128oz', '$18.99', 1],
  ],
  [['Item(s) Subtotal:', '$35.97'], ['Total before tax:', '$35.97'], ['Estimated tax to be collected:', '$2.88'], ['Grand Total:', '$38.85']],
);

describe('charges', () => {
  const lines = ['View', 'Dec 14, 2026', '·', 'AMZN Mktp US', 'Visa', '••••', '4385', `Order #${A}`, '-$8.63', 'Charged', 'Dec 10, 2026', '·', 'Amazon Gift Card', `Order #${A}`, '-$9.46', 'Charged', 'Oct 3, 2026', 'Visa', `Refund: Order #${B}`, '+$1,012.89', 'Refunded'];
  it('reads date, order and amount, and leaves out gift card payments', () => {
    expect(parseCharges(lines)).toEqual([
      { date: '2026-12-14', orderId: A, amount: 863 },
      { date: '2026-10-03', orderId: B, amount: -101289 },
    ]);
  });
  it('knows how far back the page was loaded', () => {
    expect(oldestLoaded(lines)).toBe('2026-10-03');
    expect(oldestLoaded(['View'])).toBeNull();
  });
  it('pairs by amount and nearest date, each charge once', () => {
    const charges = [{ date: '2026-12-13', orderId: A, amount: 863 }, { date: '2026-10-02', orderId: B, amount: 863 }];
    const m = matchCharges([txn('x', '2026-12-14', 863), txn('y', '2026-10-02', 863), txn('z', '2026-12-15', 863), txn('w', '2026-12-14', 500)], charges);
    expect(m.map((p) => [p.txn.id, p.orderIds])).toEqual([['y', [B]], ['x', [A]]]);
  });
  it('keeps both orders when two charges fit equally well', () => {
    const charges = [A, B].map((orderId) => ({ date: '2026-12-14', orderId, amount: 863 }));
    expect(matchCharges([txn('x', '2026-12-14', 863)], charges)[0].orderIds).toEqual([A, B]);
  });
  it('only looks at imported Amazon receipts without a note', () => {
    expect(needsName(txn('a', '2026-12-14', 1))).toBe(true);
    expect(needsName(txn('a', '2026-12-14', 1, { note: 'mine' }))).toBe(false);
    expect(needsName(txn('a', '2026-12-14', 1, { source: 'manual' }))).toBe(false);
    expect(needsName(txn('a', '2026-12-14', 1, { description: 'ACE HARDWARE' }))).toBe(false);
  });
});

describe('orders', () => {
  it('shortens product titles', () => {
    expect(shortName('Clean Revolution Fragrance Free Liquid Gel Hand Soap Refill – Sulfate-Free')).toBe('Gel Hand Soap Refill');
    expect(shortName('Cejiuga Soap Dispenser for Kitchen Sink, Upgrade')).toBe('Cejiuga Soap Dispenser');
    expect(shortName('Flush Valve Seal for Mansfield, 2 Pack')).toBe('Flush Valve Seal');
  });
  it('finds a missing quantity from the subtotal', () => {
    const o = parseOrder(raw([['Tasting Spoons, Small', '$6.95', 0]], [['Item(s) Subtotal:', '$13.90']]));
    expect(o.items[0].cost).toBe(1390);
  });
  it('names the whole order, one package, or a few items', () => {
    const o = parseOrder(twoPackages);
    const names = (amount: number) => itemsFor(o, amount).map((s) => s.map((i) => i.name));
    expect(names(3885)).toEqual([['Cejiuga Soap Dispenser', 'Soldering Iron Kit', 'Botanicals Liquid Dish Soap']]);
    expect(names(2051)).toEqual([['Botanicals Liquid Dish Soap']]);
    expect(names(1834)).toEqual([['Cejiuga Soap Dispenser', 'Soldering Iron Kit']]);
    expect(names(755)).toEqual([['Cejiuga Soap Dispenser']]);
    expect(names(-1079)).toEqual([['Soldering Iron Kit']]);
  });
  it('lists every item with its price, and a single item by name', () => {
    const { items } = parseOrder(twoPackages);
    expect(itemsNote(items)).toBe('Cejiuga Soap Dispenser $6.99, Soldering Iron Kit $9.99, Botanicals Liquid Dish Soap $18.99');
    expect(noteLines(itemsNote(items)).split('\n')).toEqual(['Cejiuga Soap Dispenser $6.99', 'Soldering Iron Kit $9.99', 'Botanicals Liquid Dish Soap $18.99']);
    expect(itemsNote(items.slice(0, 1))).toBe('Cejiuga Soap Dispenser');
    expect(itemsNote([items[0], items[0]])).toBe('Cejiuga Soap Dispenser');
  });
  it('offers every item when nothing adds up, and skips orders it could not read', () => {
    const t = txn('x', '2026-12-14', 500);
    expect(describeReceipts([{ txn: t, orderIds: [A] }], [parseOrder(twoPackages)])[0].options).toHaveLength(3);
    expect(describeReceipts([{ txn: t, orderIds: [B] }], [parseOrder(twoPackages)])).toEqual([]);
  });
});
