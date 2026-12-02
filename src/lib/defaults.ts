import type { AppState, Bin, Group, Rule, Settings } from './types';

/** Base colors offered for categories (magma-ish warm tones plus a few cool ones for contrast). */
export const GROUP_COLORS = [
  '#fe9f6d', '#de4968', '#fb8761', '#c23b80', '#f2c14e', '#5b8def',
  '#3fb8a5', '#9d6bff', '#7bd389', '#9aa5b1',
];

export function defaultGroups(): Group[] {
  return [
    { id: 'food', name: 'Food', color: '#fe9f6d' },
    { id: 'household', name: 'Household', color: '#de4968' },
    { id: 'getting-around', name: 'Getting around', color: '#5b8def' },
    { id: 'lifestyle', name: 'Lifestyle', color: '#b25ad6' },
    { id: 'health', name: 'Health', color: '#3fb8a5' },
    { id: 'other', name: 'Other', color: '#9aa5b1' },
  ];
}

const bin = (
  id: string,
  name: string,
  groupId: string,
  icon: string,
  hotkey: string,
  dollars: number,
): Bin => ({ id, name, groupId, icon, hotkey, budget: dollars * 100, kind: 'spend' });

export function defaultBins(): Bin[] {
  return [
    bin('groceries', 'Groceries', 'food', '🛒', '1', 500),
    bin('dining', 'Dining & Coffee', 'food', '☕', '2', 200),
    bin('home', 'Home', 'household', '🏠', '3', 100),
    bin('bills', 'Bills & Utilities', 'household', '💡', '4', 250),
    bin('transport', 'Gas & Transit', 'getting-around', '⛽', '5', 150),
    bin('car', 'Car', 'getting-around', '🔧', '6', 100),
    bin('shopping', 'Shopping', 'lifestyle', '🛍️', '7', 150),
    bin('fun', 'Entertainment', 'lifestyle', '🎟️', '8', 100),
    bin('travel', 'Travel', 'lifestyle', '✈️', '9', 100),
    bin('health', 'Health', 'health', '🩺', '0', 75),
    bin('misc', 'Misc', 'other', '📦', '-', 100),
  ];
}

let n = 0;
const rule = (field: Rule['field'], op: Rule['op'], value: string, binId: string): Rule => ({
  id: `default-${++n}`,
  field,
  op,
  value,
  binId,
  source: 'default',
  enabled: true,
  createdAt: 1,
});

/** Starter rules mapping common statement categories onto the default bins. */
export function defaultRules(): Rule[] {
  n = 0;
  return [
    rule('type', 'is', 'Payment', 'trash'),
    rule('description', 'contains', 'PAYMENT THANK YOU', 'trash'),
    rule('description', 'contains', 'INTERNET PAYMENT', 'trash'),
    rule('category', 'is', 'Payments and Credits', 'trash'),
    rule('category', 'is', 'Groceries', 'groceries'),
    rule('category', 'is', 'Supermarkets', 'groceries'),
    rule('category', 'is', 'Food & Drink', 'dining'),
    rule('category', 'is', 'Restaurants', 'dining'),
    rule('category', 'is', 'Gas', 'transport'),
    rule('category', 'is', 'Gasoline', 'transport'),
    rule('category', 'is', 'Automotive', 'car'),
    rule('category', 'is', 'Home', 'home'),
    rule('category', 'is', 'Shopping', 'shopping'),
    rule('category', 'is', 'Merchandise', 'shopping'),
    rule('category', 'is', 'Bills & Utilities', 'bills'),
    rule('category', 'is', 'Entertainment', 'fun'),
    rule('category', 'is', 'Health & Wellness', 'health'),
    rule('category', 'is', 'Travel', 'travel'),
    rule('category', 'is', 'Travel/ Entertainment', 'travel'),
  ];
}

export function defaultSettings(): Settings {
  return { historySuggestions: true, queueOrder: 'oldest', budgetScope: 'forward', autoIgnorePayments: true };
}

export function createDefaultState(): AppState {
  return {
    version: 2,
    groups: defaultGroups(),
    bins: defaultBins(),
    budgets: {},
    rules: defaultRules(),
    formats: [],
    files: {},
    meta: {},
    manual: [],
    recurring: [],
    splits: {},
    carry: {},
    settings: defaultSettings(),
  };
}

const obj = <T>(v: unknown, fallback: T): T => (v && typeof v === 'object' && !Array.isArray(v) ? (v as T) : fallback);
const arr = <T>(v: unknown, fallback: T[]): T[] => (Array.isArray(v) ? (v as T[]) : fallback);

/** Fill in anything missing from older/partial state (e.g. a hand-edited state.json). */
export function normalizeState(raw: unknown): AppState {
  const d = obj<Partial<AppState>>(raw, {});
  const base = createDefaultState();
  const groups = arr<Group>(d.groups, base.groups);
  const gids = new Set(groups.map((g) => g.id));
  const fallbackGroup = groups[groups.length - 1]?.id ?? 'other';
  const bins = arr<Bin>(d.bins, base.bins).map((b) => ({ ...b, groupId: gids.has(b.groupId) ? b.groupId : fallbackGroup }));
  return {
    version: 2,
    groups: groups.length ? groups : base.groups,
    bins: bins.length ? bins : base.bins,
    budgets: obj(d.budgets, {}),
    rules: arr<Rule>(d.rules, base.rules).map((r) => ({ ...r, enabled: r.enabled ?? true })),
    formats: arr(d.formats, []),
    files: obj(d.files, {}),
    meta: obj(d.meta, {}),
    manual: arr(d.manual, []),
    recurring: arr(d.recurring, []),
    splits: obj(d.splits, {}),
    carry: obj(d.carry, {}),
    settings: { ...base.settings, ...obj(d.settings, {}) },
  };
}
