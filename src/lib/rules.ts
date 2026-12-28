import { CASH, TRASH, type Bin, type Rule, type RuleField, type Suggestion, type Txn } from './types';
import { money } from './money';
import { norm } from './text';
import { vendorKey } from './vendor';

const vkCache = new Map<string, string>();
/** Memoized vendorKey for a description. */
export function vendorOf(description: string): string {
  let v = vkCache.get(description);
  if (v === undefined) {
    v = vendorKey(description);
    if (vkCache.size > 20000) vkCache.clear();
    vkCache.set(description, v);
  }
  return v;
}

/** Your "(me)" category wins over the statement's auto category. */
export function effectiveCategory(t: Pick<Txn, 'category' | 'myCategory'>): string {
  return (t.myCategory || t.category || '').trim();
}

export const FIELD_LABEL: Record<RuleField, string> = {
  vendor: 'Vendor',
  description: 'Description',
  category: 'Category',
  type: 'Type',
};

export const OP_LABEL: Record<Rule['op'], string> = {
  is: 'is',
  contains: 'contains',
  startsWith: 'starts with',
  regex: 'matches regex',
};

function fieldValue(field: RuleField, t: Txn): string {
  switch (field) {
    case 'vendor':
      return vendorOf(t.description);
    case 'description':
      return t.description;
    case 'category':
      return effectiveCategory(t);
    case 'type':
      return t.type || '';
  }
}

const reCache = new Map<string, RegExp | null>();
function getRegex(src: string): RegExp | null {
  if (!reCache.has(src)) {
    try {
      reCache.set(src, new RegExp(src, 'i'));
    } catch {
      reCache.set(src, null);
    }
  }
  return reCache.get(src)!;
}

export function isValidRegex(src: string): boolean {
  return getRegex(src) !== null;
}

export function ruleMatches(rule: Rule, t: Txn): boolean {
  if (!rule.enabled || !rule.value.trim()) return false;
  if (rule.amount !== undefined && t.amount !== rule.amount) return false;
  const raw = fieldValue(rule.field, t);
  if (!raw) return false;
  if (rule.op === 'regex') return getRegex(rule.value)?.test(raw) ?? false;
  const v = norm(raw);
  const p = norm(rule.value);
  switch (rule.op) {
    case 'is':
      return v === p;
    case 'contains':
      return v.includes(p);
    case 'startsWith':
      return v.startsWith(p);
  }
  return false;
}

/** Lower number = checked first. History suggestions slot in at 2, between type and category rules. */
const PRIORITY: Record<RuleField, number> = { vendor: 0, description: 0, type: 1, category: 3 };

/** Rules in evaluation order: vendor/description, then type, then category; within a group, rules for one amount first, then newest first. */
export function orderRules(rules: Rule[]): Rule[] {
  return [...rules].sort((a, b) => PRIORITY[a.field] - PRIORITY[b.field] || Number(b.amount !== undefined) - Number(a.amount !== undefined) || b.createdAt - a.createdAt);
}

export type History = Map<string, { binId: string; count: number; last: number }>;

/** Where has each vendor been filed before? Picks the most frequent bin (ties -> most recent). */
export function buildHistory(txns: Txn[], bins: Bin[]): History {
  // Trash isn't learned from history: trashing one odd charge shouldn't trash the vendor forever.
  const live = new Set(bins.filter((b) => !b.archived).map((b) => b.id));
  const acc = new Map<string, Map<string, { count: number; last: number }>>();
  for (const t of txns) {
    if (!t.binId || !live.has(t.binId)) continue;
    const vk = vendorOf(t.description);
    if (!vk) continue;
    let m = acc.get(vk);
    if (!m) acc.set(vk, (m = new Map()));
    const e = m.get(t.binId) ?? { count: 0, last: 0 };
    e.count++;
    e.last = Math.max(e.last, t.filedAt ?? 0);
    m.set(t.binId, e);
  }
  const out: History = new Map();
  for (const [vk, m] of acc) {
    let best: { binId: string; count: number; last: number } | null = null;
    for (const [binId, e] of m) {
      if (!best || e.count > best.count || (e.count === best.count && e.last > best.last)) best = { binId, ...e };
    }
    if (best) out.set(vk, best);
  }
  return out;
}

export interface SuggestCtx {
  rules: Rule[]; // already ordered with orderRules
  bins: Bin[];
  history: History | null;
}

export function binLabel(id: string, bins?: Bin[]): string {
  if (id === TRASH) return 'Trash';
  if (id === CASH) return 'Extra cash';
  return bins?.find((b) => b.id === id)?.name ?? '?';
}

export function describeRule(r: Rule, bins?: Bin[]): string {
  const tail = bins ? ` → ${binLabel(r.binId, bins)}` : '';
  return `${FIELD_LABEL[r.field].toLowerCase()} ${OP_LABEL[r.op]} “${r.value}”${r.amount !== undefined ? ` for ${money(r.amount)}` : ''}${tail}`;
}

/** Only these say who was paid. A category or type is too broad to file by. */
export const canAuto = (r: Pick<Rule, 'field'>) => r.field === 'vendor' || r.field === 'description';

/**
 * The bin to file a new statement line into without asking, or null. The first rule that matches
 * decides, and it must be marked `auto`. Money in is never filed: a refund or a deposit needs a look.
 */
export function autoBin(t: Txn, rules: Rule[], bins: Bin[]): string | null {
  if (t.source !== 'import' || t.binId || t.payment || t.amount <= 0) return null;
  const r = rules.find((x) => ruleMatches(x, t));
  if (!r?.auto || !canAuto(r)) return null;
  const bin = bins.find((b) => b.id === r.binId);
  return bin && !bin.archived && (!bin.month || bin.month === t.date.slice(0, 7)) ? bin.id : null;
}

export function suggest(t: Txn, ctx: SuggestCtx): Suggestion | null {
  // A one-month bin is only offered for transactions in its month.
  const month = t.date.slice(0, 7);
  const live = new Map<string, Pick<Bin, 'id' | 'name'>>(ctx.bins.filter((b) => !b.archived && (!b.month || b.month === month)).map((b) => [b.id, b]));
  live.set(TRASH, { id: TRASH, name: 'Trash' });
  live.set(CASH, { id: CASH, name: 'Extra cash' });
  let historyChecked = false;
  const tryHistory = (): Suggestion | null => {
    historyChecked = true;
    if (!ctx.history) return null;
    const vk = vendorOf(t.description);
    const h = ctx.history.get(vk);
    if (!h || !live.has(h.binId)) return null;
    const bin = live.get(h.binId)!;
    return {
      binId: h.binId,
      source: 'history',
      reason: `${vk} went to ${bin.name} ${h.count === 1 ? 'last time' : `${h.count}× before`}`,
    };
  };
  for (const r of ctx.rules) {
    if (!historyChecked && PRIORITY[r.field] > 2) {
      const h = tryHistory();
      if (h) return h;
    }
    if (!live.has(r.binId)) continue;
    if (ruleMatches(r, t)) {
      return { binId: r.binId, source: 'rule', ruleId: r.id, reason: `Rule: ${describeRule(r)}` };
    }
  }
  if (!historyChecked) {
    const h = tryHistory();
    if (h) return h;
  }
  // Fallback: a category that has the same name as a bin.
  const cat = norm(effectiveCategory(t));
  if (cat) {
    for (const b of live.values()) {
      if (b.id === TRASH || b.id === CASH) continue;
      const bn = norm(b.name);
      if (bn && (cat === bn || cat.split(/[^a-z]+/).includes(bn))) {
        return { binId: b.id, source: 'category', reason: `Category “${effectiveCategory(t)}” matches ${b.name}` };
      }
    }
  }
  return null;
}
