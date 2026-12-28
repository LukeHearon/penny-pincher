import type { AppState, ImportFormat, Month, Recurring, StatementFile, Txn } from './types';
import { addMonths, currentMonth, monthRange } from './dates';
import { budgetFor, recurringAmount } from './budget';
import { applyFormat, detectFormat, draftTxn, parseTable } from './importer';
import { BUILTIN_FORMATS } from './formats';
import { isTransfer } from './bank';

export interface FileReport {
  name: string;
  format?: ImportFormat;
  account?: string;
  rows: number;
  /** Rows that weren't already provided by an earlier file. */
  unique: number;
  errors: { row: number; message: string }[];
  months: string[];
}

export interface BaseResult {
  /** Imported transactions after cross-file dedupe, before per-transaction state is applied. */
  base: Txn[];
  reports: FileReport[];
}

export function allFormats(state: Pick<AppState, 'formats'>): ImportFormat[] {
  return [...state.formats, ...BUILTIN_FORMATS];
}

/**
 * Read every statement file and merge them. Overlapping statements are deduplicated by key
 * (account | date | amount | description # nth-occurrence-in-file), so the same purchase in two
 * files counts once while two real identical purchases on one day are both kept.
 */
/** The transaction ids one statement file provides (the dedupe keys of its rows). */
export function fileTxnIds(f: StatementFile, state: Pick<AppState, 'formats' | 'files'>): Set<string> {
  const formats = allFormats(state);
  const meta = state.files[f.name];
  const table = parseTable(f.text, formats);
  const format = formats.find((x) => x.id === meta?.formatId) ?? detectFormat(table.headers, formats);
  if (!format) return new Set();
  const account = meta?.account ?? format.account ?? format.name;
  return new Set(applyFormat(table, format, account).drafts.map((d) => d.dedupeKey));
}

/** Ids of the transactions that only the named file provides: removing it removes them for good. */
export function onlyInFile(name: string, files: StatementFile[], state: Pick<AppState, 'formats' | 'files'>): string[] {
  const file = files.find((f) => f.name === name);
  if (!file) return [];
  const ids = fileTxnIds(file, state);
  for (const f of files) {
    if (f.name === name) continue;
    for (const id of fileTxnIds(f, state)) ids.delete(id);
  }
  return [...ids];
}

/** The card a statement file's transactions belong to: what was picked at import, else the format's. */
export function fileAccount(meta: { account?: string } | undefined, format: ImportFormat): string {
  return meta?.account ?? format.account ?? format.name;
}

export function deriveBase(files: StatementFile[], state: Pick<AppState, 'formats' | 'files'>): BaseResult {
  const formats = allFormats(state);
  const byKey = new Map<string, Txn>();
  const reports: FileReport[] = [];
  const ordered = [...files].sort(
    (a, b) => (state.files[a.name]?.importedAt ?? a.mtime) - (state.files[b.name]?.importedAt ?? b.mtime) || a.name.localeCompare(b.name),
  );
  for (const f of ordered) {
    const meta = state.files[f.name];
    const table = parseTable(f.text, formats);
    const format = formats.find((x) => x.id === meta?.formatId) ?? detectFormat(table.headers, formats) ?? undefined;
    if (!format) {
      reports.push({ name: f.name, rows: table.rows.length, unique: 0, errors: [{ row: 0, message: 'Unrecognized format' }], months: [] });
      continue;
    }
    const account = fileAccount(meta, format);
    const { drafts, errors } = applyFormat(table, format, account);
    let unique = 0;
    const months = new Set<string>();
    for (const d of drafts) {
      months.add(d.date.slice(0, 7));
      if (byKey.has(d.dedupeKey)) continue;
      unique++;
      byKey.set(d.dedupeKey, { ...draftTxn(d), file: f.name });
    }
    reports.push({ name: f.name, format, account, rows: drafts.length, unique, errors, months: [...months].sort() });
  }
  return { base: [...byKey.values()], reports };
}

function daysIn(month: Month): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

/** One generated transaction per month for each recurring item. */
export function expandRecurring(state: Pick<AppState, 'recurring' | 'bins' | 'budgets'>, until: Month): Txn[] {
  const out: Txn[] = [];
  for (const r of state.recurring) {
    const bin = state.bins.find((b) => b.id === r.binId);
    const last = r.endMonth && r.endMonth < until ? r.endMonth : until;
    if (r.startMonth > last) continue;
    for (const m of monthRange(r.startMonth, last)) {
      const amount = r.followBudget && bin ? (bin.saving ? -1 : 1) * budgetFor(state, bin, m) : recurringAmount(r, m);
      out.push({
        id: `rec:${r.id}:${m}`,
        date: `${m}-${String(Math.min(Math.max(1, r.day), daysIn(m))).padStart(2, '0')}`,
        description: r.description,
        amount,
        binId: r.binId,
        note: r.note,
        source: 'recurring',
        recurringId: r.id,
        account: 'Recurring',
      });
    }
  }
  return out;
}

export function recurringUntil(base: Txn[], manual: Txn[]): Month {
  let max = currentMonth();
  for (const t of base) if (t.date.slice(0, 7) > max) max = t.date.slice(0, 7);
  for (const t of manual) if (t.date.slice(0, 7) > max) max = t.date.slice(0, 7);
  return addMonths(max, 12);
}

export type { Recurring };

/** Layer assignments, edits, splits and manual transactions on top of the imported base. */
export function applyState(
  base: Txn[],
  state: Pick<AppState, 'meta' | 'splits' | 'manual' | 'recurring' | 'bins' | 'budgets'>,
): Txn[] {
  const out: Txn[] = [];
  const savings = new Set(state.bins.filter((b) => b.saving).map((b) => b.id));
  /** An amount as its bin sees it; one that you typed yourself is kept as typed. */
  const signed = (t: Txn, binId: string | null) => (binId && savings.has(binId) && isTransfer(t) ? -t.amount : t.amount);
  const push = (t: Txn) => {
    const m = state.meta[t.id];
    if (m?.hidden) return;
    if (!m) {
      out.push({ ...t, binId: t.binId ?? null });
      return;
    }
    // An explicit binId in meta (including null = back in the queue) wins over the default.
    const binId = 'binId' in m && m.binId !== undefined ? m.binId : (t.binId ?? null);
    const edited = m.description !== undefined || m.amount !== undefined || m.date !== undefined;
    out.push({
      ...t,
      description: m.description ?? t.description,
      amount: m.amount ?? signed(t, binId),
      date: m.date ?? t.date,
      note: m.note ?? t.note,
      binId,
      filedAt: m.filedAt,
      edited: edited || undefined,
    });
  };
  const expand = (t: Txn) => {
    const parts = state.splits[t.id];
    if (parts?.length) {
      // Edits to the parent (description, date, note) carry into its parts.
      const pm = state.meta[t.id];
      if (pm?.hidden) return;
      parts.forEach((p, i) =>
        push({
          ...t,
          description: pm?.description ?? t.description,
          date: pm?.date ?? t.date,
          id: `${t.id}~${i + 1}`,
          amount: p.amount,
          note: p.note || pm?.note || t.note,
          source: 'split',
          splitFrom: t.id,
          // Splitting a card payment means it wasn't only that: its parts get sorted.
          ...(t.payment ? { payment: undefined, binId: null } : {}),
        }),
      );
    } else push(t);
  };
  base.forEach(expand);
  state.manual.forEach(expand);
  if (state.recurring.length) expandRecurring(state, recurringUntil(base, state.manual)).forEach(push);
  return out;
}
