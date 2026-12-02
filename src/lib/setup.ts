import type { AppState, Bin, Card, Cents, Group, IncomeSource, Month, Recurring, Rule } from './types';
import { createDefaultState, defaultBins, defaultGroups, GROUP_COLORS } from './defaults';
import { KNOWN_CATEGORIES, guessCategoryBin } from './formats';
import { uid } from './id';
import { currentMonth } from './dates';

/** What the setup screen collects before it creates a budget. */
export interface DraftItem {
  id: string;
  name: string;
  amount: Cents;
}
export interface DraftBin {
  id: string;
  name: string;
  icon: string;
  amount: Cents;
  /** Recurring items: paid every month without showing up on a card. */
  items: DraftItem[];
  rollover?: 'pool' | 'keep';
  saving?: boolean;
}
export interface DraftGroup {
  id: string;
  name: string;
  color: string;
  bins: DraftBin[];
}
export interface Draft {
  name: string;
  startMonth: Month;
  income: { id: string; name: string; amount: Cents }[];
  cards: Card[];
  groups: DraftGroup[];
  /** Statement category -> bin id ('trash' for payments), or null for "ask me". */
  categories: Record<string, string | null>;
}

const HOTKEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', 'q', 'w', 'r', 't', 'y', 'o', 'p', 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'z', 'c', 'v', 'b'];

export const allBins = (d: Pick<Draft, 'groups'>) => d.groups.flatMap((g) => g.bins);

export function plannedTotal(d: Pick<Draft, 'groups'>): Cents {
  return allBins(d).reduce((a, b) => a + b.amount, 0);
}

export function incomeTotal(d: Pick<Draft, 'income'>): Cents {
  return d.income.reduce((a, i) => a + i.amount, 0);
}

/** Bin budget can't be below its recurring items. */
export const itemsTotal = (b: DraftBin) => b.items.reduce((a, i) => a + i.amount, 0);

export function starterGroups(): DraftGroup[] {
  const bins = defaultBins();
  return defaultGroups().map((g) => ({
    ...g,
    bins: bins.filter((b) => b.groupId === g.id).map((b) => ({ id: b.id, name: b.name, icon: b.icon ?? '', amount: b.budget, items: [] })),
  }));
}

export function blankGroups(): DraftGroup[] {
  return [{ id: uid('g-'), name: 'Everyday', color: GROUP_COLORS[0], bins: [{ id: uid('b-'), name: 'Groceries', icon: '🛒', amount: 0, items: [] }] }];
}

export function guessCategories(groups: DraftGroup[], prev: Record<string, string | null> = {}): Record<string, string | null> {
  const bins = groups.flatMap((g) => g.bins);
  const ids = new Set(bins.map((b) => b.id));
  const out: Record<string, string | null> = {};
  for (const c of KNOWN_CATEGORIES) {
    const p = prev[c];
    out[c] = p !== undefined && (p === null || p === 'trash' || ids.has(p)) ? p : guessCategoryBin(c, bins);
  }
  return out;
}

export function emptyDraft(): Draft {
  const groups = starterGroups();
  return {
    name: 'Our budget',
    startMonth: currentMonth(),
    income: [{ id: uid('in-'), name: 'Paycheck', amount: 0 }],
    cards: [],
    groups,
    categories: guessCategories(groups),
  };
}

/** Card payments never count: they go straight to the trash. */
export function paymentRules(): Rule[] {
  const r = (field: Rule['field'], op: Rule['op'], value: string): Rule => ({
    id: uid('r-'),
    field,
    op,
    value,
    binId: 'trash',
    source: 'default',
    enabled: true,
    createdAt: 1,
  });
  return [
    r('type', 'is', 'Payment'),
    r('description', 'contains', 'PAYMENT THANK YOU'),
    r('description', 'contains', 'INTERNET PAYMENT'),
    r('category', 'is', 'Payments and Credits'),
  ];
}

export function buildState(d: Draft): AppState {
  const base = createDefaultState();
  const groups: Group[] = d.groups.map((g) => ({ id: g.id, name: g.name.trim() || 'Category', color: g.color }));
  const bins: Bin[] = [];
  const recurring: Recurring[] = [];
  let k = 0;
  for (const g of d.groups) {
    for (const b of g.bins) {
      bins.push({
        id: b.id,
        name: b.name.trim() || 'Bin',
        groupId: g.id,
        icon: b.icon,
        hotkey: HOTKEYS[k++],
        budget: Math.max(b.amount, Math.abs(itemsTotal(b))),
        kind: 'spend',
        ...(b.rollover === 'keep' ? { rollover: 'keep' as const } : {}),
        ...(b.saving ? { saving: true } : {}),
      });
      for (const it of b.items) {
        // A savings item is a contribution: money into the bin (a gain).
        recurring.push({ id: uid('rc-'), description: it.name.trim() || 'Item', amount: b.saving ? -Math.abs(it.amount) : it.amount, binId: b.id, startMonth: d.startMonth, day: 1 });
      }
    }
  }
  const binIds = new Set(bins.map((b) => b.id));
  const rules = paymentRules();
  for (const [cat, binId] of Object.entries(d.categories)) {
    if (!binId || binId === 'trash' || !binIds.has(binId)) continue;
    rules.push({ id: uid('r-'), field: 'category', op: 'is', value: cat, binId, source: 'manual', enabled: true, createdAt: 2 });
  }
  const income: IncomeSource[] = d.income
    .filter((i) => i.name.trim() || i.amount)
    .map((i) => ({ id: i.id, name: i.name.trim() || 'Income', amount: i.amount }));
  const cards: Card[] = d.cards
    .filter((c) => c.bank.trim() && /^\d{4}$/.test(c.last4.trim()))
    .map((c) => ({ id: c.id, bank: c.bank.trim(), last4: c.last4.trim(), formatId: c.formatId }));
  return { ...base, name: d.name.trim() || 'Budget', startMonth: d.startMonth, income, cards, groups, bins, recurring, rules };
}
