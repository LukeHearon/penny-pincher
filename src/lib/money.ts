import type { Cents } from './types';

const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const fmtRound = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

/** $1,234.56 (always positive unless signed=true). */
export function money(c: Cents, opts: { signed?: boolean; round?: boolean } = {}): string {
  const f = opts.round ? fmtRound : fmt;
  const s = f.format(Math.abs(c) / 100);
  if (c < 0) return '−' + s;
  if (opts.signed && c > 0) return '+' + s;
  return s;
}

/**
 * Parse a money string from a statement or an input field into cents.
 * Handles "$1,234.56", "-32.73", "(12.00)", "12.00-", "1 234.5". Returns null if not a number.
 */
export function parseMoney(raw: string | undefined | null): Cents | null {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (/-\s*$/.test(s)) {
    neg = !neg;
    s = s.replace(/-\s*$/, '');
  }
  s = s.replace(/[$€£\s,]|USD/gi, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1);
  }
  if (s.startsWith('−')) {
    neg = !neg;
    s = s.slice(1);
  }
  if (!/^\d*\.?\d+$/.test(s) && !/^\d+\.$/.test(s)) return null;
  const n = Math.round(parseFloat(s) * 100);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/** Cents -> "12.34" for input fields. */
export function centsToInput(c: Cents): string {
  return (c / 100).toFixed(2).replace(/\.00$/, '');
}

/**
 * Parse an amount typed by the user. A leading + means money in (a gain, refund or contribution),
 * stored as a negative amount; anything else is a cost (a leading minus is ignored).
 */
export function parseEntry(raw: string | undefined | null): Cents | null {
  const s = String(raw ?? '').trim();
  const gain = s.startsWith('+');
  const c = parseMoney(gain ? s.slice(1) : s.replace(/^[-−]/, ''));
  if (c === null) return null;
  return gain ? -Math.abs(c) : Math.abs(c);
}

/** Cents -> input text in the same convention: "+12.34" for money in, "12.34" for a cost. */
export function entryText(c: Cents): string {
  return c < 0 ? '+' + centsToInput(-c) : centsToInput(c);
}
