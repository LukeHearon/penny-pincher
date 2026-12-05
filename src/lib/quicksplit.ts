// Quick split: "30, 50%, rest to groceries" (typed) or "half to groceries and half to rent"
// (spoken) → the parts of one transaction. Plain numbers are dollars; a percent, "half", "a third"
// or "a quarter" is a share of the total; "the rest" is whatever is left. When the parts don't use
// up the total and nothing says "rest", the remainder becomes one more (unsorted) part.

import type { Cents } from './types';

export type SplitAmount = { kind: 'cents'; cents: Cents } | { kind: 'share'; fraction: number; text: string } | { kind: 'rest' };

export interface SplitSpec {
  amount: SplitAmount;
  /** Words naming the bin, if any. */
  bin?: string;
  /** For speech: original word range of the bin words, [start, end). */
  binWords?: [number, number];
}

interface Tok {
  w: string;
  /** Index of the original word it came from. */
  at: number;
}

const ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const PREPS = new Set(['to', 'in', 'into', 'for', 'on', 'under']);
const JOINERS = new Set(['and', 'then', 'plus', 'with']);
const FRACTIONS: Record<string, number> = { half: 1 / 2, halves: 1 / 2, third: 1 / 3, thirds: 1 / 3, quarter: 1 / 4, quarters: 1 / 4, fourth: 1 / 4, fourths: 1 / 4, fifth: 1 / 5, fifths: 1 / 5 };

/** Words to tokens: lowercase, punctuation dropped, "$30" → 30 dollars, "50%" → 50 percent. */
function tokenize(text: string): { toks: Tok[]; words: string[] } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const toks: Tok[] = [];
  words.forEach((raw, at) => {
    let w = raw.toLowerCase().replace(/[“”"!?;:()]/g, '').replace(/[.,]+$/, '').replace(/^[.,]+/, '');
    if (!w) return;
    const dollar = w.startsWith('$');
    if (dollar) w = w.slice(1);
    const pct = w.endsWith('%');
    if (pct) w = w.slice(0, -1);
    w = w.replace(/(\d),(\d{3})/g, '$1$2');
    if (/^\d+\/\d+$/.test(w)) {
      const [a, b] = w.split('/').map(Number);
      toks.push({ w: String(b ? (a / b) * 100 : 0), at }, { w: 'percent', at });
      return;
    }
    if (w.includes('-') && w.split('-').every((p) => p in TENS || p in ONES)) {
      for (const p of w.split('-')) toks.push({ w: p, at });
    } else if (w) toks.push({ w, at });
    if (dollar && w) toks.push({ w: 'dollars', at });
    if (pct) toks.push({ w: 'percent', at });
  });
  return { toks, words };
}

/** A number at toks[i] (digits or words like "twenty five"), and where it ends. */
function readNumber(toks: Tok[], i: number): { n: number; next: number } | null {
  const w = toks[i]?.w;
  if (w === undefined) return null;
  if (/^\d+(\.\d+)?$/.test(w)) return { n: Number(w), next: i + 1 };
  let n = 0;
  let j = i;
  let any = false;
  if (w === 'a' && toks[i + 1]?.w === 'hundred') {
    n = 100;
    j = i + 2;
    any = true;
  }
  for (; j < toks.length; j++) {
    const x = toks[j].w;
    if (x in ONES) n += ONES[x];
    else if (x in TENS) n += TENS[x];
    else if (x === 'hundred' && any) n *= 100;
    else break;
    any = true;
  }
  return any ? { n, next: j } : null;
}

/** An amount at toks[i]: "30", "30 dollars", "$12.50", "five dollars and 20 cents", "40 percent", "half", "two thirds", "the rest". */
function readAmount(toks: Tok[], i: number): { amount: SplitAmount; next: number } | null {
  const w = (k: number) => toks[k]?.w;
  let j = i;
  if (w(j) === 'the' || w(j) === 'everything') {
    if (w(j) === 'everything' && w(j + 1) === 'else') return { amount: { kind: 'rest' }, next: j + 2 };
    j++;
  }
  if (['rest', 'remainder', 'balance'].includes(w(j) ?? '')) return { amount: { kind: 'rest' }, next: j + 1 };
  j = i;
  // "a half", "one third", "two thirds", "half"
  let count = 1;
  if (w(j) === 'a' || w(j) === 'an') j++;
  else {
    const num = readNumber(toks, j);
    if (num && FRACTIONS[w(num.next) ?? ''] !== undefined) {
      count = num.n;
      j = num.next;
    }
  }
  const frac = FRACTIONS[w(j) ?? ''];
  if (frac !== undefined) {
    const text = count === 1 ? toks[j].w.replace(/s$/, '') : `${count} ${toks[j].w}`;
    return { amount: { kind: 'share', fraction: count * frac, text: text === 'halve' ? 'half' : text }, next: j + 1 };
  }
  const num = readNumber(toks, i);
  if (!num) return null;
  j = num.next;
  if (w(j) === 'percent' || (w(j) === 'per' && w(j + 1) === 'cent')) {
    const next = w(j) === 'per' ? j + 2 : j + 1;
    return { amount: { kind: 'share', fraction: num.n / 100, text: `${num.n}%` }, next };
  }
  if (w(j) === 'cents') return { amount: { kind: 'cents', cents: Math.round(num.n) }, next: j + 1 };
  let cents = Math.round(num.n * 100);
  if (w(j) === 'dollars' || w(j) === 'dollar' || w(j) === 'bucks') {
    j++;
    // "five dollars and 20 cents" / "five dollars 20"
    const k = w(j) === 'and' ? j + 1 : j;
    const c = readNumber(toks, k);
    if (c && w(c.next) === 'cents') {
      cents += Math.round(c.n);
      j = c.next + 1;
    }
  }
  return { amount: { kind: 'cents', cents }, next: j };
}

/** Where a new "amount to bin" part starts, at or after i (skipping a joiner like "and"). */
function partStartAt(toks: Tok[], i: number): number | null {
  const k = JOINERS.has(toks[i]?.w) ? i + 1 : i;
  const a = readAmount(toks, k);
  return a && PREPS.has(toks[a.next]?.w) ? i : null;
}

/**
 * Spoken split: "half to groceries and half to rent", "30 percent in savings, the rest to fun",
 * "20 dollars to gas". Words before the first part ("split", "okay") are returned as `before`.
 * Null when it isn't a split.
 */
export function parseSpokenSplit(text: string): { specs: SplitSpec[]; before: string[]; words: string[] } | null {
  const { toks, words } = tokenize(text);
  const specs: SplitSpec[] = [];
  let first = -1;
  let i = 0;
  while (i < toks.length) {
    const a = readAmount(toks, i);
    if (!a || !PREPS.has(toks[a.next]?.w)) {
      if (specs.length) break; // trailing words after the last bin belong to it, handled below
      i++;
      continue;
    }
    if (first < 0) first = i;
    const binStart = a.next + 1;
    let end = binStart;
    while (end < toks.length && (end === binStart || partStartAt(toks, end) === null)) end++;
    let binEnd = end;
    while (binEnd > binStart && JOINERS.has(toks[binEnd - 1].w)) binEnd--;
    const bt = toks.slice(binStart, binEnd);
    if (!bt.length) return null;
    specs.push({ amount: a.amount, bin: bt.map((t) => t.w).join(' '), binWords: [bt[0].at, bt[bt.length - 1].at + 1] });
    i = end;
    if (JOINERS.has(toks[i]?.w)) i++;
  }
  if (!specs.length) return null;
  // One part is a split only if it leaves something over ("half to groceries").
  if (specs.length === 1 && specs[0].amount.kind === 'rest') return null;
  return { specs, before: toks.slice(0, first).map((t) => t.w), words };
}

/** Typed split: comma-separated parts, each an amount with an optional bin ("30, 50%, rest to rent"). */
export function parseTypedSplit(text: string): SplitSpec[] | { error: string } {
  const items = text.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  if (!items.length) return { error: 'Type amounts separated by commas' };
  const specs: SplitSpec[] = [];
  for (const item of items) {
    const { toks } = tokenize(item);
    const a = readAmount(toks, 0);
    if (!a) return { error: `“${item}” isn't an amount` };
    let k = a.next;
    if (PREPS.has(toks[k]?.w)) k++;
    const bin = toks.slice(k).map((t) => t.w).join(' ').trim();
    specs.push({ amount: a.amount, bin: bin || undefined });
  }
  return specs;
}

export interface ResolvedPart {
  amount: Cents;
  /** Index into the specs, or -1 for the remainder added at the end. */
  spec: number;
}

/**
 * Amounts for the parts of `total` (a cost or money in: the sign is kept). Shares are rounded to
 * cents, and when they add up to the whole the last share absorbs the rounding.
 */
export function resolveSplit(total: Cents, specs: SplitSpec[]): ResolvedPart[] | { error: string } {
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  if (specs.filter((s) => s.amount.kind === 'rest').length > 1) return { error: 'Only one part can be “the rest”' };
  const amounts = specs.map((s) => (s.amount.kind === 'cents' ? s.amount.cents : s.amount.kind === 'share' ? Math.round(abs * s.amount.fraction) : 0));
  if (amounts.some((a) => a < 0)) return { error: 'Amounts must be positive' };
  const used = amounts.reduce((a, b) => a + b, 0);
  const shares = specs.map((s, i) => (s.amount.kind === 'share' ? i : -1)).filter((i) => i >= 0);
  const fracSum = specs.reduce((a, s) => a + (s.amount.kind === 'share' ? s.amount.fraction : 0), 0);
  const cash = specs.reduce((a, s) => a + (s.amount.kind === 'cents' ? s.amount.cents : 0), 0);
  const rest = specs.findIndex((s) => s.amount.kind === 'rest');
  let diff = abs - used;
  if (rest >= 0) {
    amounts[rest] = diff;
    diff = 0;
  } else if (shares.length && Math.abs(fracSum * abs + cash - abs) < 0.5 + shares.length) {
    // The shares (with any dollar parts) were meant to cover everything: fix the rounding.
    amounts[shares[shares.length - 1]] += diff;
    diff = 0;
  }
  if (diff < 0 || amounts.some((a) => a < 0)) return { error: `The parts add up to more than ${(abs / 100).toFixed(2)}` };
  const parts: ResolvedPart[] = amounts.map((a, i) => ({ amount: a * sign, spec: i }));
  if (diff > 0) parts.push({ amount: diff * sign, spec: -1 });
  const nonzero = parts.filter((p) => p.amount !== 0);
  if (nonzero.length < 2) return { error: 'A split needs at least two parts' };
  return nonzero;
}

/** Short label for an amount: "½", "30%", "$12.50", "rest". */
export function amountLabel(a: SplitAmount): string {
  if (a.kind === 'rest') return 'rest';
  if (a.kind === 'cents') return `$${(a.cents / 100).toFixed(a.cents % 100 ? 2 : 0)}`;
  return a.text;
}
