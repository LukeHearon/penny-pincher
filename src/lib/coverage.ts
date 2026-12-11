import type { FileReport } from './derive';
import type { Month, Txn } from './types';
import { monthRange } from './dates';

/** Group key for files that match no known format. Sorted first. */
export const UNRECOGNIZED = '\u0000unrecognized';

export interface Count {
  total: number;
  unsorted: number;
}

const bump = (m: Map<string, Count>, key: string, unsorted: boolean) => {
  const c = m.get(key) ?? { total: 0, unsorted: 0 };
  c.total++;
  if (unsorted) c.unsorted++;
  m.set(key, c);
};

/** Transactions and unsorted ones, per statement file and per `account|month`. */
export function countTxns(txns: Txn[]): { fileCounts: Map<string, Count>; monthCounts: Map<string, Count> } {
  const fileCounts = new Map<string, Count>();
  const monthCounts = new Map<string, Count>();
  for (const t of txns) {
    if (!t.file) continue;
    const un = !t.binId;
    bump(fileCounts, t.file, un);
    bump(monthCounts, `${t.account ?? ''}|${t.date.slice(0, 7)}`, un);
  }
  return { fileCounts, monthCounts };
}

/** Statement files per card (their account), cards by name; unrecognized files first under UNRECOGNIZED. */
export function groupByCard(reports: FileReport[]): (readonly [string, FileReport[]])[] {
  const map = new Map<string, FileReport[]>();
  for (const r of reports) {
    const key = r.format ? (r.account ?? r.format.name) : UNRECOGNIZED;
    map.set(key, [...(map.get(key) ?? []), r]);
  }
  const keys = [...map.keys()].sort((a, b) => (a === UNRECOGNIZED ? -1 : b === UNRECOGNIZED ? 1 : a.localeCompare(b)));
  return keys.map((k) => [k, map.get(k)!] as const);
}

export interface Coverage {
  /** How many files cover each month. A month between first and last with none is a gap. */
  cover: Map<Month, number>;
  first?: Month;
  last?: Month;
  /** Years from last to first, for the calendar rows. */
  years: string[];
  /** Months between first and last that no file covers. */
  gaps: Month[];
}

/** Which months a card's statement files cover. */
export function coverage(reports: Pick<FileReport, 'months'>[]): Coverage {
  const cover = new Map<Month, number>();
  for (const r of reports) for (const m of r.months) cover.set(m, (cover.get(m) ?? 0) + 1);
  const all = [...cover.keys()].sort();
  const first = all[0];
  const last = all[all.length - 1];
  const span = first ? monthRange(first, last) : [];
  const years = [...new Set(span.map((m) => m.slice(0, 4)))].sort().reverse();
  return { cover, first, last, years, gaps: span.filter((m) => !cover.has(m)) };
}

/** The year a file is listed under: the year of its last month. */
export const fileYear = (r: Pick<FileReport, 'months'>) => (r.months[r.months.length - 1] ?? '----').slice(0, 4);
