import { CASH, TRASH, cardLabel, type AppState, type Card, type Suggestion, type Txn } from './types';
import { squash } from './text';

/*
 * Bank statements beside card statements. Paying a card shows up twice, as money in on the card and
 * money out of the bank, and neither is spending: the purchases already are. markPayments() finds both
 * lines, pairs them up, and puts them in the trash. bankHints() catches other bank lines that the
 * budget already counts in some other way.
 */

/** How card companies word a payment they received. A refund never says this ("AMAZON MKTPLACE PMTS" is one). */
const RECEIVED =
  /payment\W{0,3}(-\s*)?thank|payment received|\bdirectpay\b|\bauto-?pay\b|\be-?pay(ment)?\b|\b(automatic|internet|online|mobile|electronic|phone|web|ach)\s+(payment|pymt|pmt)\b/i;
/** How a bank words a payment it sent, once the line names a card company. */
const SENT = /\be-?pay(ment)?\b|\bauto\s?-?pay\b|\b(payment|pymt|pmt)\b|\bcredit (crd|card)\b|\bcard\b|\bbill ?pay\b/i;
/** The same companies also lend money and move it around. Those lines are real transactions. */
const NOT_A_CARD = /\b(mortgage|mtg|loan|lease|auto finance|zelle|transfer)\b/i;

/** Other names a card company uses on bank statements, by squashed name. */
const ALIASES: Record<string, string[]> = {
  amex: ['americanexpress'],
  americanexpress: ['amex'],
  bankofamerica: ['bkofamer', 'bofa'],
  bofa: ['bankofamerica', 'bkofamer'],
  citi: ['citibank', 'citicard'],
  citibank: ['citi', 'citicard'],
  apple: ['applecard'],
  barclays: ['barclaycard'],
};

const nameCache = new Map<string, RegExp>();
/** Finds a company's name as whole words, however it is spaced ("CapitalOne" finds "CAPITAL ONE"). */
function nameRe(bank: string): RegExp | null {
  const key = squash(bank);
  if (!key) return null;
  let re = nameCache.get(key);
  if (!re) {
    const names = [key, ...(ALIASES[key] ?? [])].map((n) => [...n].join('[^a-z0-9]?'));
    nameCache.set(key, (re = new RegExp(`\\b(${names.join('|')})\\b`, 'i')));
  }
  return re;
}

/** A payment received, on a card's own statement. */
export function isPaymentReceived(t: Pick<Txn, 'amount' | 'type' | 'description' | 'bank'>): boolean {
  return !t.bank && t.amount < 0 && ((t.type ?? '').toLowerCase() === 'payment' || RECEIVED.test(t.description));
}

/** The saved cards that a bank line could be paying. Empty when it isn't a payment to one of them. */
export function cardsPaidBy(t: Pick<Txn, 'amount' | 'description' | 'bank'>, cards: Card[]): string[] {
  if (!t.bank || t.amount <= 0 || !SENT.test(t.description) || NOT_A_CARD.test(t.description)) return [];
  return cards.filter((c) => nameRe(c.bank)?.test(t.description)).map(cardLabel);
}

const DAY = 86_400_000;
const daysAfter = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);
/** The bank usually posts a payment a few days after the card does, sometimes just before. */
const EARLY = 5;
const LATE = 10;

/**
 * Marks both sides of every card payment (`payment`), paired by card, amount and date. With `trash`
 * they start in the trash; one that you take out again stays out (your own assignment wins).
 */
export function markPayments(base: Txn[], cards: Card[], trash: boolean): Txn[] {
  const banks = new Set(base.filter((t) => t.bank).map((t) => t.account));
  const real = cards.filter((c) => !banks.has(cardLabel(c)));
  const received = base.filter(isPaymentReceived);
  const marks = new Map<string, NonNullable<Txn['payment']>>(received.map((t) => [t.id, {}]));
  const sent = base
    .map((t) => ({ t, to: cardsPaidBy(t, real) }))
    .filter((x) => x.to.length)
    .sort((a, b) => a.t.date.localeCompare(b.t.date));
  for (const { t, to } of sent) {
    let best: Txn | null = null;
    let bestGap = Infinity;
    for (const r of received) {
      if (r.amount !== -t.amount || !to.includes(r.account ?? '') || marks.get(r.id)!.pair) continue;
      const gap = daysAfter(t.date, r.date);
      if (gap < -EARLY || gap > LATE || Math.abs(gap) >= bestGap) continue;
      best = r;
      bestGap = Math.abs(gap);
    }
    marks.set(t.id, { with: best?.account ?? (to.length === 1 ? to[0] : undefined), pair: best?.id });
    if (!best) continue;
    // Card companies reword a payment between exports, so one payment can be on file twice.
    for (const r of received)
      if (r.account === best.account && r.date === best.date && r.amount === best.amount) marks.set(r.id, { with: t.account, pair: t.id });
  }
  if (!marks.size) return base;
  return base.map((t) => {
    const payment = marks.get(t.id);
    if (!payment) return t;
    const memo = payment.with ? `Payment ${t.bank ? 'to' : 'from'} ${payment.with}` : undefined;
    return { ...t, payment, note: t.note ?? memo, ...(trash ? { binId: TRASH } : {}) };
  });
}

export interface PaymentCheck {
  matched: number;
  /** The other statement doesn't reach far enough to have the line yet. */
  waiting: number;
  /** The other statement covers the date, but the line isn't there. Oldest first. */
  missing: Txn[];
}

/** Compares the bank's card payments with the cards' own. Null without a bank statement. */
export function checkPayments(base: Txn[], cards: Card[]): PaymentCheck | null {
  const spans = new Map<string, { first: string; last: string }>();
  const banks = new Set<string>();
  for (const t of base) {
    const a = t.account ?? '';
    if (t.bank) banks.add(a);
    const s = spans.get(a);
    if (!s) spans.set(a, { first: t.date, last: t.date });
    else {
      if (t.date < s.first) s.first = t.date;
      if (t.date > s.last) s.last = t.date;
    }
  }
  if (!banks.size) return null;
  const out: PaymentCheck = { matched: 0, waiting: 0, missing: [] };
  for (const t of base) {
    if (!t.payment) continue;
    if (t.payment.pair) {
      if (t.bank) out.matched++;
      continue;
    }
    const others = t.bank ? cardsPaidBy(t, cards.filter((c) => !banks.has(cardLabel(c)))) : [...banks];
    const known = others.map((a) => spans.get(a)).filter((s) => !!s);
    // Before the other statements begin there is nothing to compare with.
    if (known.length && known.every((s) => t.date < s.first)) continue;
    const reaches = known.length > 0 && known.every((s) => daysAfter(s.last, t.date) >= (t.bank ? 0 : LATE));
    if (reaches) out.missing.push(t);
    else out.waiting++;
  }
  out.missing.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

/** Your own other accounts ("Withdrawal to Travel XXXXXXX1234"), and companies that hold savings rather than sell things. */
const TRANSFER = /X{4,}\d{2,}\s*$|\b(vanguard|fidelity|fid bkg|treasury ?direct|treas drct|schwab|e\W?trade|betterment|wealthfront|robinhood)\b/i;

/**
 * Money moved between the bank and savings. In a savings bin its sign turns around: what leaves the bank
 * arrives in savings. Any other bank line filed there is a bill paid out of savings, and stays a cost.
 */
export const isTransfer = (t: Pick<Txn, 'bank' | 'description'>): boolean => !!t.bank && TRANSFER.test(t.description);

const PAYCHECK = /\b(payroll|direct dep(osit)?|dir dep|salary)\b/i;
const INTEREST = /\binterest (paid|payment|earned)\b/i;
/** Days between a bank line and the same thing added by hand. */
const BY_HAND = 7;

/**
 * Suggestions for unsorted bank lines that the budget already counts: a paycheck (planned income), a
 * recurring item, something added by hand. `twin` hints stand above rules; each item explains one line.
 */
export function bankHints(txns: Txn[], state: Pick<AppState, 'income'>): Map<string, { hint: Suggestion; twin: boolean }> {
  const out = new Map<string, { hint: Suggestion; twin: boolean }>();
  const lines = txns.filter((t) => t.bank && !t.payment && t.source === 'import').sort((a, b) => a.date.localeCompare(b.date));
  if (!lines.length) return out;
  const counted = txns.filter((t) => (t.source === 'recurring' || t.source === 'manual') && t.amount && t.binId && t.binId !== TRASH);
  const used = new Set<string>();
  const twinOf = (t: Txn) =>
    counted.find(
      (c) =>
        !used.has(c.id) &&
        (c.source === 'recurring'
          ? t.amount > 0 && Math.abs(c.amount) === t.amount && c.date.slice(0, 7) === t.date.slice(0, 7)
          : c.amount === t.amount && Math.abs(daysAfter(t.date, c.date)) <= BY_HAND),
    );
  // Lines already trashed have used up their twin.
  for (const t of [...lines.filter((x) => x.binId === TRASH), ...lines.filter((x) => !x.binId)]) {
    const twin = twinOf(t);
    if (twin) used.add(twin.id);
    if (t.binId) continue;
    const say = (binId: string, reason: string) => out.set(t.id, { hint: { binId, reason, source: 'bank' }, twin: !!twin });
    if (twin) say(TRASH, twin.source === 'recurring' ? `Already counted: recurring item “${twin.description}”` : `Already counted: you added “${twin.description}” by hand`);
    else if (t.amount < 0 && PAYCHECK.test(t.description) && state.income.length) say(TRASH, 'Paycheck: already in the month’s income');
    else if (t.amount < 0 && INTEREST.test(t.description)) say(CASH, 'Bank interest');
  }
  return out;
}
