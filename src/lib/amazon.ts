// Item names for Amazon receipts. Amazon charges a card once per shipment, so one order becomes
// several receipts that look alike. Amazon's Transactions page says which order each charge is for,
// and the order page lists its items; this works out which items a charge paid for.
// It only describes receipts that exist. A charge without a receipt is ignored.
import { TRASH, type Cents, type Txn } from './types';
import { parseDate } from './dates';
import { money, parseMoney } from './money';

/** One line of Amazon's Transactions page. A cost is positive, a refund negative (as in Txn). */
export interface AmazonCharge {
  date: string;
  amount: Cents;
  orderId: string;
}

/** An order page as src/amazon/reader.js returns it: texts, not yet numbers. */
export interface RawOrder {
  id: string;
  items: { title: string; price: string; quantity: string; shipment: number }[];
  /** The order summary's texts: labels and amounts in turn. */
  summary: string[];
}

export interface AmazonItem {
  name: string;
  /** Price for the whole quantity. */
  cost: Cents;
  shipment: number;
}

export interface AmazonOrder {
  id: string;
  items: AmazonItem[];
  subtotal: Cents;
  beforeTax: Cents;
  tax: Cents;
  /** What was left to pay by card. */
  total: Cents;
}

const DATE = /^[A-Z][a-z]{2,8}\.? \d{1,2}, \d{4}$/;
const MONEY = /[-−+]?\s*\$\s*[\d,]+\.\d\d/;
const ORDER = /\b(?:\d{3}|D\d\d)-\d{7}-\d{7}\b/;
/** A statement and Amazon can date the same charge a few days apart. */
export const DATE_SLACK = 5;

const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86400000;

/** `n` days before a date. */
export const daysBefore = (iso: string, n: number) => new Date((dayNumber(iso) - n) * 86400000).toISOString().slice(0, 10);

const toISO = (l: string) => parseDate(l) ?? new Date(`${l.replace('.', '')} UTC`).toISOString().slice(0, 10);

/** The oldest date the Transactions page had loaded. Receipts before it could not be looked up. */
export function oldestLoaded(lines: string[]): string | null {
  return lines.filter((l) => DATE.test(l)).map(toISO).sort()[0] ?? null;
}

/** The charges in the Transactions page's texts: date, shop, card, order number(s), amount, status. */
export function parseCharges(lines: string[]): AmazonCharge[] {
  const out: AmazonCharge[] = [];
  let date: string | null = null;
  let ids: string[] = [];
  let gift = false;
  for (const l of lines) {
    if (DATE.test(l)) {
      date = toISO(l);
      ids = [];
      gift = false;
      continue;
    }
    if (/gift card/i.test(l)) gift = true;
    const id = l.match(ORDER);
    if (id) ids.push(id[0]);
    const m = l.replace(ORDER, '').match(MONEY);
    if (!m || !ids.length || !date) continue;
    // Amazon writes a charge as -$8.63 and a refund as +$8.63.
    const cents = Math.abs(parseMoney(m[0].replace('+', '')) ?? 0);
    if (!gift) for (const orderId of ids) out.push({ date, orderId, amount: m[0].includes('+') ? -cents : cents });
    ids = [];
    gift = false;
  }
  return out;
}

/** Amazon receipts that still need a description. */
export function needsName(t: Txn): boolean {
  return t.source === 'import' && !t.note && t.binId !== TRASH && t.amount !== 0 && /\b(amazon|amzn)\b/i.test(t.description);
}

export interface ChargeMatch {
  txn: Txn;
  /** Usually one order. Several when equally good charges are from different orders. */
  orderIds: string[];
}

/** Pair each receipt with the charge of the same amount nearest in date. A charge is used once. */
export function matchCharges(receipts: Txn[], charges: AmazonCharge[]): ChargeMatch[] {
  const pairs = receipts.flatMap((txn) =>
    charges.flatMap((charge) => {
      const diff = Math.abs(dayNumber(txn.date) - dayNumber(charge.date));
      return charge.amount === txn.amount && diff <= DATE_SLACK ? [{ txn, charge, diff }] : [];
    }),
  );
  pairs.sort((a, b) => a.diff - b.diff);
  const usedTxn = new Set<string>();
  const usedCharge = new Set<AmazonCharge>();
  const out: ChargeMatch[] = [];
  for (const p of pairs) {
    if (usedTxn.has(p.txn.id) || usedCharge.has(p.charge)) continue;
    usedTxn.add(p.txn.id);
    usedCharge.add(p.charge);
    const equal = pairs.filter((q) => q.txn === p.txn && q.diff === p.diff).map((q) => q.charge.orderId);
    out.push({ txn: p.txn, orderIds: [...new Set([p.charge.orderId, ...equal])] });
  }
  return out;
}

/**
 * The few words of a product title that say what it is. Titles start with the brand and put the
 * thing itself just before the first comma or dash: "Clean Revolution … Liquid Gel Hand Soap Refill – …".
 */
export function shortName(title: string): string {
  const head = title.split(/\s*[,|(\[–—:;]\s*|\s+-\s+|\s+(?:with|for|w\/)\s+/i).find((p) => p.trim()) ?? title;
  const words = head.trim().split(/\s+/).slice(-4);
  while (words.length > 1 && /^(&|and|of|the|\+|\/)$/i.test(words[0])) words.shift();
  return words.join(' ');
}

const cents = (s: string | undefined): Cents => Math.abs(parseMoney(s?.match(MONEY)?.[0]) ?? 0);

export function parseOrder(raw: RawOrder): AmazonOrder {
  const after = (label: RegExp) => {
    const i = raw.summary.findIndex((l) => label.test(l));
    return i < 0 ? 0 : cents(raw.summary.slice(i, i + 3).find((l) => MONEY.test(l)));
  };
  const lines = raw.items.map((it) => ({ name: shortName(it.title), shipment: it.shipment, price: cents(it.price), n: Number(it.quantity.match(/\d+/)?.[0] ?? 1) || 1 }));
  const sum = () => lines.reduce((a, l) => a + l.price * l.n, 0);
  const subtotal = after(/^item\(?s?\)? subtotal/i) || sum();
  // The page doesn't always say how many: if one item's quantity alone explains the subtotal, use that.
  const gap = subtotal - sum();
  if (gap > 0) {
    const fits = lines.filter((l) => l.price > 0 && gap % l.price === 0);
    if (fits.length === 1) fits[0].n += gap / fits[0].price;
  }
  const beforeTax = after(/^total before tax/i) || subtotal;
  const tax = after(/^estimated tax/i);
  return {
    id: raw.id,
    items: lines.map((l) => ({ name: l.name, shipment: l.shipment, cost: l.price * l.n })),
    subtotal,
    beforeTax,
    tax,
    total: raw.summary.some((l) => /^grand total/i.test(l)) ? after(/^grand total/i) : beforeTax + tax,
  };
}

const MAX_OPTIONS = 6;

/** The note: the item's name, or every item with its price before tax (the card clips it, its tooltip doesn't). */
export function itemsNote(items: AmazonItem[]): string {
  const costs = new Map<string, Cents>();
  for (const i of items) costs.set(i.name, (costs.get(i.name) ?? 0) + i.cost);
  if (costs.size === 1) return items[0].name;
  return [...costs].map(([name, cost]) => `${name} ${money(cost)}`).join(', ');
}

/** About how much of a note the two lines on a receipt card hold. */
export const NOTE_FITS = 40;

/** A long note for reading: priced items one per line. */
export const noteLines = (note: string) => note.replace(/(\$[\d,]+(?:\.\d\d)?), /g, '$1\n');

/** The sets of items that a charge could have paid for: one when it is clear, several when it isn't. */
export function itemsFor(order: AmazonOrder, amount: Cents): AmazonItem[][] {
  const { items } = order;
  const paid = Math.abs(amount);
  if (items.length <= 1) return items.length ? [items] : [];
  if (amount > 0 && paid === order.total) return [items];
  const taxed = order.beforeTax ? (order.beforeTax + order.tax) / order.beforeTax : 1;
  // Discounts and shipping are spread over the items, or were not part of this charge.
  const scales = [taxed, order.subtotal ? (order.beforeTax + order.tax) / order.subtotal : 1];
  const fits = (set: AmazonItem[]) => {
    const cost = set.reduce((a, i) => a + i.cost, 0);
    return cost > 0 && scales.some((s) => Math.abs(cost * s - paid) <= 1.5);
  };
  const subsets = <T,>(xs: T[]): T[][] =>
    Array.from({ length: 2 ** xs.length - 1 }, (_, m) => xs.filter((_x, i) => (m + 1) & (1 << i)));

  // Amazon charges when a package ships, so whole packages come first.
  const packages = [...new Set(items.map((i) => i.shipment))].map((s) => items.filter((i) => i.shipment === s));
  if (packages.length > 1 && packages.length <= 12) {
    const whole = subsets(packages).map((p) => p.flat()).filter(fits);
    if (whole.length) return whole;
  }
  return (items.length <= 14 ? subsets(items) : items.map((i) => [i])).filter(fits);
}

export interface Described {
  txn: Txn;
  /** One: that's it. Several: the user picks. */
  options: string[];
}

/** Names for the matched receipts. Receipts whose order could not be read are left out. */
export function describeReceipts(matches: ChargeMatch[], orders: AmazonOrder[]): Described[] {
  const byId = new Map(orders.map((o) => [o.id, o]));
  return matches.flatMap(({ txn, orderIds }) => {
    const found = orderIds.flatMap((id) => byId.get(id) ?? []);
    let sets = found.flatMap((o) => itemsFor(o, txn.amount));
    const unsure = !sets.length;
    // Nothing adds up (a coupon on one item, say): offer the order's items one by one.
    if (unsure) sets = found.flatMap((o) => o.items.map((i) => [i]));
    const options = [...new Set(sets.map(itemsNote))].filter(Boolean);
    return options.length ? [{ txn, options: options.slice(0, unsure ? 12 : MAX_OPTIONS) }] : [];
  });
}
