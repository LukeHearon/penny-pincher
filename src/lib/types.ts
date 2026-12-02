/** Month key, e.g. "2025-07". */
export type Month = string;

/** Money is always stored as integer cents. */
export type Cents = number;

/**
 * A transaction as the app sees it. Imported transactions are derived from the statement
 * files every time they're loaded; their id is the dedupe key, so assignments stay attached.
 */
export interface Txn {
  id: string;
  /** Transaction date, YYYY-MM-DD. The month of this date decides the budget month. */
  date: string;
  postDate?: string;
  /** Cleaned statement description (HTML entities decoded, whitespace collapsed). */
  description: string;
  /** Spending is positive, credits/refunds/payments are negative. */
  amount: Cents;
  /** Category from the statement (the "auto" column). */
  category?: string;
  /** Your own category column from the statement ("Category (me)"), preferred when present. */
  myCategory?: string;
  /** Statement "Type" column (Sale, Payment, Return, ...). */
  type?: string;
  /** Card / account label. */
  account?: string;
  /** Assigned bin. Missing/null means it's still in the queue. */
  binId?: string | null;
  note?: string;
  source: 'import' | 'manual' | 'split' | 'recurring';
  /** Statement file it came from (imports). */
  file?: string;
  splitFrom?: string;
  /** Recurring item this transaction was generated from. */
  recurringId?: string;
  /** True when the description/amount/date were edited in the app. */
  edited?: boolean;
  filedAt?: number;
}

/** A category of bins. Its color is the base that the bins' shades are derived from. */
export interface Group {
  id: string;
  name: string;
  color: string;
}

export interface Bin {
  id: string;
  name: string;
  groupId: string;
  /** Lightness offset from the category color, -1 (darker) .. 1 (lighter). Undefined = automatic. */
  shade?: number;
  icon?: string;
  /** Single key (as produced by keyFromEvent), e.g. "1", "g", "-". */
  hotkey?: string;
  /** Fallback monthly budget, used when no month-specific budget is set. */
  budget: Cents;
  /** 'spend' bins count toward the budget; 'ignore' bins (e.g. reimbursable work expenses) don't. */
  kind: 'spend' | 'ignore';
  archived?: boolean;
}

/** Special bin id for the trash can: trashed transactions don't count anywhere. */
export const TRASH = 'trash';

/**
 * Something that's paid every month without showing up on a statement (rent via Zelle...).
 * It generates one filed transaction per month; a month can be edited or trashed individually.
 */
export interface Recurring {
  id: string;
  description: string;
  amount: Cents;
  /** Use the bin's budget as the amount (a "fixed" bin that's always fully spent). */
  followBudget?: boolean;
  binId: string;
  startMonth: Month;
  endMonth?: Month;
  /** Day of month for the generated transaction. */
  day: number;
  note?: string;
}

export type RuleField = 'vendor' | 'description' | 'category' | 'type';
export type RuleOp = 'is' | 'contains' | 'startsWith' | 'regex';

export interface Rule {
  id: string;
  field: RuleField;
  op: RuleOp;
  value: string;
  binId: string;
  source: 'learned' | 'manual' | 'default';
  enabled: boolean;
  createdAt: number;
}

/** Column spec: a header name, or a list of acceptable header names. */
export type ColumnSpec = string | string[];

export interface ImportFormat {
  id: string;
  name: string;
  builtin?: boolean;
  /** Default account label for transactions imported with this format. */
  account?: string;
  /** Header names that must all be present for this format to be auto-detected. */
  match: string[];
  columns: {
    date: ColumnSpec;
    postDate?: ColumnSpec;
    description: ColumnSpec;
    /** Single signed amount column... */
    amount?: ColumnSpec;
    /** ...or separate debit/credit columns. */
    debit?: ColumnSpec;
    credit?: ColumnSpec;
    category?: ColumnSpec;
    myCategory?: ColumnSpec;
    type?: ColumnSpec;
    memo?: ColumnSpec;
  };
  /** How the statement signs spending in the amount column. */
  sign: 'spend-negative' | 'spend-positive';
  dateFormat: 'auto' | 'ymd' | 'mdy' | 'dmy';
}

/** A statement file in data/statements/. */
export interface StatementFile {
  name: string;
  text: string;
  size: number;
  mtime: number;
}

/** What the app remembers about a statement file. */
export interface FileMeta {
  formatId?: string;
  /** Account label, fixed at import (it's part of each transaction's identity). */
  account?: string;
  importedAt: number;
  originalName?: string;
}

/** Per-transaction state layered on top of the statement rows. */
export interface TxnMeta {
  binId?: string | null;
  filedAt?: number;
  note?: string;
  description?: string;
  amount?: Cents;
  date?: string;
  hidden?: boolean;
}

export interface SplitPart {
  amount: Cents;
  note?: string;
}

export interface Settings {
  /** Suggest a bin based on where you've put the same vendor before. */
  historySuggestions: boolean;
  queueOrder: 'oldest' | 'newest';
  /** Budget edits apply to this month onward, or only this month. */
  budgetScope: 'forward' | 'month';
  /** Put card payments straight into the trash on import. */
  autoIgnorePayments: boolean;
}

/** Everything except the statement files. Saved as data/state.json. */
export interface AppState {
  version: 2;
  groups: Group[];
  bins: Bin[];
  /** binId -> month -> cents. Effective budget = latest entry at or before the month. */
  budgets: Record<string, Record<Month, Cents>>;
  rules: Rule[];
  /** User-defined import formats (built-ins live in code). */
  formats: ImportFormat[];
  /** Statement file name -> metadata. */
  files: Record<string, FileMeta>;
  /** Transaction id -> assignment and edits. */
  meta: Record<string, TxnMeta>;
  /** Transactions added by hand. */
  manual: Txn[];
  recurring: Recurring[];
  /** Transaction id -> split parts (the original is replaced by the parts). */
  splits: Record<string, SplitPart[]>;
  /** Month -> its surplus/deficit is carried into the next month. */
  carry: Record<Month, boolean>;
  settings: Settings;
}

export interface Suggestion {
  binId: string;
  reason: string;
  source: 'rule' | 'history' | 'category';
  ruleId?: string;
}
