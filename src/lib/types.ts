import type { VoiceSettings } from './voice';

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
  /** Spending (a cost) is positive; money in (shown with +: refunds, gains, contributions) is negative. */
  amount: Cents;
  /** Category from the statement (the "auto" column). */
  category?: string;
  /** Your own category column from the statement ("Category (me)"), preferred when present. */
  myCategory?: string;
  /** Statement "Type" column (Sale, Payment, Return, ...). */
  type?: string;
  /** Card / account label. */
  account?: string;
  /** From a bank account's statement, not a card's. */
  bank?: boolean;
  /**
   * Paying a card: on the card's statement or on the bank's. `with` is the account on the other side,
   * `pair` the matching transaction there, when its statement has it (lib/bank.ts).
   */
  payment?: { with?: string; pair?: string };
  /** Assigned bin. Missing/null means it's still in the queue. */
  binId?: string | null;
  note?: string;
  source: 'import' | 'manual' | 'split' | 'recurring';
  /** Statement file it came from (imports). */
  file?: string;
  splitFrom?: string;
  /** Extra cash (binId CASH) set aside for one bin: it raises that bin's budget for the month. */
  cashBin?: string;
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
  /**
   * What happens to the month's leftover (or overspend): 'pool' sends it to the general surplus
   * (default); 'keep' carries it into this bin next month, so the bin accumulates.
   */
  rollover?: 'pool' | 'keep';
  /**
   * Savings: the bin holds money instead of spending it. Money in (+ amounts) raises it and costs
   * lower it. Its budget is a monthly target, and its balance carries over from month to month.
   */
  saving?: boolean;
  /** A one-month bin (a wedding, a move): it only exists in this month. Missing = every month. */
  month?: Month;
  /**
   * Stowed in the closet (the Sort view's wall): off the board in every month. It keeps its
   * transactions, but they don't count in any month's totals. Taking it out brings them back.
   */
  archived?: boolean;
  /** Voice nicknames: other ways to say this bin ("Jane fun money"). The name itself always works. */
  voice?: string[];
}

/** Special bin id for the trash can: trashed transactions don't count anywhere. */
export const TRASH = 'trash';

/**
 * Special bin id for positive cash: money that comes in outside regular income (gifts, sales,
 * cash back...). Filed amounts are negative (money in) and add to the month's available total.
 */
export const CASH = 'cash';

/** Amounts that change over time: month -> value from that month on (until the next entry). */
export type Schedule = Record<Month, Cents>;

/** A regular income (a paycheck). Planned per month; changes apply from a month onward. */
export interface IncomeSource {
  id: string;
  name: string;
  /** Monthly amount, before any scheduled change. */
  amount: Cents;
  changes?: Schedule;
  startMonth?: Month;
  endMonth?: Month;
}

/** A credit card, or a bank account (its layout says which: ImportFormat.kind). Its label ("Chase 4821") is the account part of each imported transaction's id. */
export interface Card {
  id: string;
  bank: string;
  last4: string;
  /** Statement layout this card exports, used to pick the card when a file is imported. */
  formatId?: string;
}

export const cardLabel = (c: Pick<Card, 'bank' | 'last4'>) => `${c.bank.trim()} ${c.last4.trim()}`.trim();

/**
 * Something that's paid every month without showing up on a statement (rent via Zelle...).
 * It generates one filed transaction per month; a month can be edited or trashed individually.
 */
export interface Recurring {
  id: string;
  description: string;
  amount: Cents;
  /** Price changes: month -> amount from that month on (earlier months keep the old amount). */
  changes?: Schedule;
  /** Legacy: use the bin's budget as the amount (old "fixed" bins). */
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
  /** Only for exactly this amount (rent, but not a smaller payment to the landlord). Missing = any. */
  amount?: Cents;
  binId: string;
  /** File matching receipts at import instead of only suggesting. Vendor and description rules only. */
  auto?: boolean;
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
  /** How the statement signs spending in the amount column. 'by-type': no signs; the type column says Debit or Credit. */
  sign: 'spend-negative' | 'spend-positive' | 'by-type';
  /** A bank account's statement. Missing = a card's. */
  kind?: 'bank';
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
  /** Card payments, on the card's statement and the bank's, go straight to the trash. */
  autoIgnorePayments: boolean;
  /** Offer to make a vendor rule after the same vendor is filed into the same bin twice. */
  offerRules: boolean;
  /** Sport mode: throws are real (no aim assist) and a desk fan blows the ball. */
  sportMode: boolean;
  /** Bins dragged on the board land on a grid. */
  snapGrid: boolean;
  /** Feedback sounds (src/lib/sound.ts). */
  sounds: boolean;
  /** Their volume, 0..1 (perceptual: see setSoundVolume). */
  soundVolume: number;
  /** Sort the active card by saying a bin's name. */
  voice: VoiceSettings;
}

/** Everything except the statement files. Saved as data/state.json. */
/** A spot on the board, in board units (CSS px at zoom 1). */
export interface BinPos {
  x: number;
  y: number;
}

/**
 * A sticky note: stuck on the Sort view's back wall, held in the hand, or thrown into a bin (or the
 * trash) in a month. It holds a short handwritten line (possibly none: a blank note is kept) and no money.
 */
export interface WallNote {
  id: string;
  text: string;
  /** Paper color (one of NOTE_COLORS in lib/notes.ts). */
  color: string;
  /** Center on the wall, as fractions of the wall's width and height. Kept while it's in a bin. */
  x: number;
  y: number;
  /** Tilt, degrees. */
  rot: number;
  /** Thrown into this bin (or TRASH) in `month`. Missing (and not in the hand): on the wall. */
  binId?: string;
  month?: Month;
  /** Held in the hand, beside the receipt cards. Never set together with binId. */
  inHand?: boolean;
  createdAt: number;
}

export interface AppState {
  /** 3: savings bins count money in as negative amounts (contributions). */
  version: 3;
  /** Budget name, shown in the budget switcher. */
  name: string;
  /** First month of the budget: rollover starts here. */
  startMonth: Month;
  income: IncomeSource[];
  cards: Card[];
  /** Vendors you declined a rule for (lowercase vendor keys). */
  noRuleOffer: string[];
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
  /** Months whose leftover (or overspend) rolls into the next month. Other months keep theirs. */
  rollover: Record<Month, true>;
  /** Legacy (before the rollover toggle): ignored. */
  carry?: Record<Month, boolean>;
  /**
   * Where each bin stands on the board (bin id, or TRASH for the can), top-left in board units.
   * Empty: the board lays the bins out by category on its own.
   */
  layout: Record<string, BinPos>;
  /** Sticky notes on the wall and in the bins. */
  notes: WallNote[];
  settings: Settings;
}

export interface Suggestion {
  binId: string;
  reason: string;
  source: 'rule' | 'history' | 'category' | 'bank';
  ruleId?: string;
}
