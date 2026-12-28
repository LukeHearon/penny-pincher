import type { ColumnSpec, ImportFormat, Txn } from './types';
import { detectDelimiter, parseDelimited } from './csv';
import { parseDate } from './dates';
import { parseMoney } from './money';
import { cleanText, norm } from './text';
import { uid } from './id';

export interface Table {
  delimiter: string;
  headers: string[];
  rows: string[][];
  /** Index of the header row in the raw parsed rows (preamble lines are skipped). */
  headerIndex: number;
}

/** Parse pasted text or a CSV/TSV file into a header + rows table. */
export function parseTable(text: string, formats: ImportFormat[] = []): Table {
  const delimiter = detectDelimiter(text);
  const raw = parseDelimited(text, delimiter);
  // Header row: the first row matching a known format, else the first row with 3+ non-empty cells
  // that doesn't look like data (no parseable amount-only cells).
  let headerIndex = raw.findIndex((r) => formats.some((f) => headersMatch(r, f)));
  if (headerIndex === -1) {
    headerIndex = raw.findIndex(
      (r) => r.filter((c) => c.trim()).length >= 3 && r.filter((c) => c.trim() && parseMoney(c) === null).length >= 2,
    );
  }
  if (headerIndex === -1) headerIndex = 0;
  const headers = (raw[headerIndex] ?? []).map((h) => cleanText(h));
  const rows = raw.slice(headerIndex + 1).map((r) => {
    const out = r.slice(0, Math.max(headers.length, r.length));
    while (out.length < headers.length) out.push('');
    return out;
  });
  return { delimiter, headers, rows, headerIndex };
}

function headersMatch(headers: string[], f: ImportFormat): boolean {
  const set = new Set(headers.map(norm));
  return f.match.length > 0 && f.match.every((h) => set.has(norm(h)));
}

/** Best (most specific) format whose required headers are all present. */
export function detectFormat(headers: string[], formats: ImportFormat[]): ImportFormat | null {
  let best: ImportFormat | null = null;
  for (const f of formats) {
    if (headersMatch(headers, f) && (!best || f.match.length > best.match.length)) best = f;
  }
  return best;
}

/** Column index for a spec, or -1. */
export function colIndex(headers: string[], spec: ColumnSpec | undefined): number {
  if (!spec) return -1;
  const list = Array.isArray(spec) ? spec : [spec];
  const normed = headers.map(norm);
  for (const s of list) {
    const i = normed.indexOf(norm(s));
    if (i !== -1) return i;
  }
  return -1;
}

/** Heuristic mapping for an unknown file, used to pre-fill the "new format" editor. */
export function guessFormat(table: Table): ImportFormat {
  const h = table.headers.map(norm);
  const find = (...tests: ((s: string) => boolean)[]) => {
    for (const test of tests) {
      const i = h.findIndex(test);
      if (i !== -1) return table.headers[i];
    }
    return undefined;
  };
  const date = find(
    (s) => /trans/.test(s) && /date/.test(s),
    (s) => s === 'date',
    (s) => /date/.test(s) && !/post/.test(s),
    (s) => /date/.test(s),
  );
  const postDate = find((s) => /post/.test(s) && /date/.test(s));
  const description = find(
    (s) => /desc/.test(s),
    (s) => /merchant|payee|vendor/.test(s),
    (s) => /name|memo|details/.test(s),
  );
  const amount = find((s) => s === 'amount', (s) => /amount|amt/.test(s));
  const debit = amount ? undefined : find((s) => /debit|withdrawal|charge/.test(s));
  const credit = amount ? undefined : find((s) => /credit|deposit|payment/.test(s) && !/card/.test(s));
  const myCategory = find((s) => /categ/.test(s) && /\(me\)|\bmy\b|mine|custom/.test(s));
  const category = find((s) => /categ/.test(s) && norm(myCategory) !== s);
  const type = find((s) => s === 'type' || /transaction type/.test(s));

  // Bank accounts usually list a running balance.
  const kind = h.includes('balance') ? ('bank' as const) : undefined;
  // Sign: if most amounts are negative, purchases are probably negative.
  let sign: ImportFormat['sign'] = 'spend-positive';
  const ai = colIndex(table.headers, amount);
  if (ai !== -1) {
    const vals = table.rows.map((r) => parseMoney(r[ai])).filter((v): v is number => v !== null && v !== 0);
    const neg = vals.filter((v) => v < 0).length;
    if (neg > vals.length / 2) sign = 'spend-negative';
    // No negative amounts, and the type column says which way the money went.
    const ti = colIndex(table.headers, type);
    if (!neg && ti !== -1 && table.rows.some((r) => /^debit$/i.test(cleanText(r[ti]))) && table.rows.some((r) => /^credit$/i.test(cleanText(r[ti])))) sign = 'by-type';
  }
  return {
    id: uid('fmt-'),
    name: 'New format',
    match: [date, description, amount ?? debit].filter(Boolean) as string[],
    columns: {
      date: date ?? table.headers[0] ?? '',
      postDate,
      description: description ?? table.headers[1] ?? '',
      amount,
      debit,
      credit,
      category,
      myCategory,
      type,
    },
    sign,
    kind,
    dateFormat: 'auto',
  };
}

export interface DraftTxn extends Omit<Txn, 'id' | 'source'> {
  row: number;
  dedupeKey: string;
  duplicate?: boolean;
}

export interface MapResult {
  drafts: DraftTxn[];
  errors: { row: number; message: string }[];
}

/** Map table rows to transactions using a format. */
export function applyFormat(table: Table, f: ImportFormat, account?: string): MapResult {
  const c = f.columns;
  const idx = {
    date: colIndex(table.headers, c.date),
    postDate: colIndex(table.headers, c.postDate),
    description: colIndex(table.headers, c.description),
    amount: colIndex(table.headers, c.amount),
    debit: colIndex(table.headers, c.debit),
    credit: colIndex(table.headers, c.credit),
    category: colIndex(table.headers, c.category),
    myCategory: colIndex(table.headers, c.myCategory),
    type: colIndex(table.headers, c.type),
    memo: colIndex(table.headers, c.memo),
  };
  const drafts: DraftTxn[] = [];
  const errors: MapResult['errors'] = [];
  if (idx.date === -1) errors.push({ row: 0, message: 'No date column selected' });
  if (idx.description === -1) errors.push({ row: 0, message: 'No description column selected' });
  if (idx.amount === -1 && idx.debit === -1 && idx.credit === -1)
    errors.push({ row: 0, message: 'No amount column selected' });
  if (f.sign === 'by-type' && idx.type === -1) errors.push({ row: 0, message: 'No type column selected (it says Debit or Credit)' });
  if (errors.length) return { drafts, errors };

  const acct = (account ?? f.account ?? f.name).trim();
  const seen = new Map<string, number>();
  const get = (r: string[], i: number) => (i === -1 ? '' : (r[i] ?? ''));

  table.rows.forEach((r, i) => {
    const rowNo = i + 1;
    const date = parseDate(get(r, idx.date), f.dateFormat);
    const description = cleanText(get(r, idx.description));
    let amount: number | null;
    if (idx.amount !== -1) {
      const v = parseMoney(get(r, idx.amount));
      if (v === null) amount = null;
      else if (f.sign === 'by-type') amount = /credit|deposit/i.test(get(r, idx.type)) ? -Math.abs(v) : Math.abs(v);
      else amount = f.sign === 'spend-negative' ? -v : v;
    } else {
      const d = parseMoney(get(r, idx.debit)) ?? 0;
      const cr = parseMoney(get(r, idx.credit)) ?? 0;
      // Debit/credit columns are usually both positive; spending = debit - credit.
      amount = Math.abs(d) - Math.abs(cr);
      if (!get(r, idx.debit).trim() && !get(r, idx.credit).trim()) amount = null;
    }
    if (!date && !description && amount === null) return; // blank-ish line
    if (!date) return void errors.push({ row: rowNo, message: `Unreadable date “${get(r, idx.date)}”` });
    if (amount === null)
      return void errors.push({ row: rowNo, message: `Unreadable amount on “${description || 'row'}”` });
    if (!description) return void errors.push({ row: rowNo, message: 'Missing description' });

    const base = `${acct.toLowerCase()}|${date}|${amount}|${description.toLowerCase()}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const memo = cleanText(get(r, idx.memo));
    drafts.push({
      row: rowNo,
      date,
      postDate: parseDate(get(r, idx.postDate), f.dateFormat) ?? undefined,
      description,
      amount,
      category: cleanText(get(r, idx.category)) || undefined,
      myCategory: cleanText(get(r, idx.myCategory)) || undefined,
      type: cleanText(get(r, idx.type)) || undefined,
      note: memo || undefined,
      account: acct || undefined,
      ...(f.kind === 'bank' ? { bank: true } : {}),
      dedupeKey: `${base}#${n}`,
    });
  });
  return { drafts, errors };
}

/**
 * The last 4 digits of the card or account a file is from, read from an account column or from a name
 * like "Chase1906_Activity.csv". `sure` is false for a card-number column: one card account can list
 * several cards, so the digits may not be the ones it is saved under.
 */
export function fileLast4(table: Table, fileName: string): { last4: string; sure: boolean } | null {
  const common = (i: number) => {
    const n = new Map<string, number>();
    for (const r of table.rows) {
      const d = /(\d{4})\D*$/.exec(r[i] ?? '')?.[1];
      if (d) n.set(d, (n.get(d) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const h = table.headers.map(norm);
  const account = common(h.findIndex((s) => /^account (number|no\.?|#)$/.test(s)));
  if (account) return { last4: account, sure: true };
  const card = common(h.findIndex((s) => /^card (number|no\.?|#)$/.test(s)));
  if (card) return { last4: card, sure: false };
  const named = /^[a-z ]+(\d{4})_/i.exec(fileName)?.[1];
  return named ? { last4: named, sure: true } : null;
}

/** Turns a draft into the transaction it becomes once its file is imported. */
export function draftTxn(d: DraftTxn): Txn {
  const { row: _row, dedupeKey, duplicate: _dup, ...rest } = d;
  return { ...rest, id: dedupeKey, source: 'import' };
}

/**
 * The index in `table.rows` of the row that produced transaction `id` (an import id, which is the
 * dedupe key), or -1. Uses the same format and account as the import, so the ids line up.
 */
export function rowOfTxn(table: Table, f: ImportFormat, account: string | undefined, id: string): number {
  const d = applyFormat(table, f, account).drafts.find((x) => x.dedupeKey === id);
  return d ? d.row - 1 : -1;
}

/** Flag drafts whose key already exists (already imported from another file, or deleted). */
export function markDuplicates(drafts: DraftTxn[], existingIds: Set<string>): DraftTxn[] {
  return drafts.map((d) => ({ ...d, duplicate: existingIds.has(d.dedupeKey) }));
}
