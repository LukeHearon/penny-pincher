import type { Month } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function currentMonth(): Month {
  return todayISO().slice(0, 7);
}

export function monthOf(date: string): Month {
  return date.slice(0, 7);
}

export function addMonths(m: Month, n: number): Month {
  const [y, mo] = m.split('-').map(Number);
  const idx = y * 12 + (mo - 1) + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

export function monthLabel(m: Month, style: 'long' | 'short' = 'long'): string {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1, 1);
  return d.toLocaleDateString('en-US', { month: style, year: 'numeric' });
}

export function dayLabel(date: string): string {
  const [y, mo, d] = date.split('-').map(Number);
  const dt = new Date(y, mo - 1, d);
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function shortDate(date: string): string {
  const [y, mo, d] = date.split('-').map(Number);
  const dt = new Date(y, mo - 1, d);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Months from a to b inclusive (a <= b). */
export function monthRange(a: Month, b: Month): Month[] {
  const out: Month[] = [];
  for (let m = a; m <= b; m = addMonths(m, 1)) out.push(m);
  return out;
}

function validYMD(y: number, m: number, d: number): string | null {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Parse a statement date into YYYY-MM-DD.
 * fmt: 'auto' tries ISO, then M/D/Y (or D/M/Y when the first number is > 12), then Date.parse.
 */
export function parseDate(raw: string | undefined, fmt: 'auto' | 'ymd' | 'mdy' | 'dmy' = 'auto'): string | null {
  if (!raw) return null;
  const s = raw.trim().replace(/^"|"$/g, '');
  if (!s) return null;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m && (fmt === 'auto' || fmt === 'ymd')) return validYMD(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let a = +m[1];
    let b = +m[2];
    let y = +m[3];
    if (y < 100) y += 2000;
    if (fmt === 'dmy' || (fmt === 'auto' && a > 12)) [a, b] = [b, a];
    return validYMD(y, a, b);
  }
  if (fmt === 'auto') {
    const t = Date.parse(s);
    if (!Number.isNaN(t)) {
      const d = new Date(t);
      return validYMD(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }
  }
  return null;
}
