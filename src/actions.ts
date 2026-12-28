import { CASH, TRASH, cardLabel, type AppState, type Card, type IncomeSource, type Bin, type Group, type ImportFormat, type Recurring, type Rule, type SplitPart, type StatementFile, type Txn, type TxnMeta, type WallNote } from './lib/types';
import { commit, getState, setUI, toast, useStore, setView, undo } from './store';
import { uid } from './lib/id';
import { autoBin, effectiveCategory, ruleMatches, vendorOf, describeRule, orderRules } from './lib/rules';
import { binLive, recurringAmount, withBudget, withScheduled } from './lib/budget';
import { money } from './lib/money';
import { GROUP_COLORS } from './lib/defaults';
import type { DraftTxn } from './lib/importer';
import { getBase, getTxns } from './derived';
import { openFolder } from './budgets';
import { sound } from './lib/sound';
import { titleCase } from './lib/text';
import { onlyInFile } from './lib/derive';
import { bankHints } from './lib/bank';
import { moveToIndex, placeBin as placeBinIn } from './lib/reorder';

const binName = (s: AppState, id: string) =>
  id === TRASH ? 'Trash' : id === CASH ? 'Extra cash' : (s.bins.find((b) => b.id === id)?.name ?? 'bin');
const findTxn = (id: string) => getTxns().find((t) => t.id === id);
const isManual = (s: AppState, id: string) => s.manual.some((m) => m.id === id);

function setMeta(s: AppState, ids: string[], patch: (prev: TxnMeta | undefined, id: string) => TxnMeta): AppState {
  const meta = { ...s.meta };
  for (const id of ids) meta[id] = patch(meta[id], id);
  return { ...s, meta };
}

function upsertRule(rules: Rule[], r: Omit<Rule, 'id' | 'createdAt'>): { rules: Rule[]; rule: Rule } {
  const existing = rules.find(
    (x) => x.field === r.field && x.op === r.op && x.amount === r.amount && x.value.toLowerCase() === r.value.toLowerCase(),
  );
  if (existing) {
    const rule = { ...existing, binId: r.binId, auto: r.auto ?? existing.auto, enabled: true, source: r.source, createdAt: Date.now() };
    return { rules: rules.map((x) => (x.id === existing.id ? rule : x)), rule };
  }
  const rule: Rule = { ...r, id: uid('r-'), createdAt: Date.now() };
  return { rules: [...rules, rule], rule };
}

export type LearnMode = 'vendor' | 'category' | undefined;

/** File a transaction into a bin, optionally learning a vendor/category rule from it. */
export function fileTxn(id: string, binId: string, learn?: LearnMode) {
  const s = getState();
  const t = findTxn(id);
  if (!t) return;
  let rules = s.rules;
  let learned: Rule | null = null;
  if (learn === 'vendor') {
    const vk = vendorOf(t.description);
    if (vk) ({ rules, rule: learned } = upsertRule(rules, { field: 'vendor', op: 'is', value: vk, binId, source: 'learned', enabled: true }));
  } else if (learn === 'category') {
    const cat = effectiveCategory(t);
    if (cat) ({ rules, rule: learned } = upsertRule(rules, { field: 'category', op: 'is', value: cat, binId, source: 'learned', enabled: true }));
    else toast({ message: 'No statement category on this one — filed without a rule.', tone: 'warn' });
  }
  const now = Date.now();
  commit(
    learned ? `${t.description} → ${binName(s, binId)} + rule` : `${t.description} → ${binName(s, binId)}`,
    (st) => ({ ...setMeta(st, [id], (m) => ({ ...m, binId, filedAt: now })), rules }),
    { focusId: id },
  );
  if (learned) announceRule(learned, id);
  else if (!learn && binId !== TRASH && binId !== CASH) maybeOfferRule(t, binId);
}

const offered = new Set<string>();

/**
 * After the same vendor goes into the same bin a second time (and no rule already sends it
 * there), offer to make that a rule.
 */
function maybeOfferRule(t: Txn, binId: string) {
  const s = getState();
  if (!s.settings.offerRules) return;
  const vk = vendorOf(t.description);
  if (!vk || offered.has(vk) || s.noRuleOffer.includes(vk.toLowerCase())) return;
  const probe = { ...t, binId: null };
  const ruled = orderRules(s.rules).find((r) => r.enabled && r.binId !== TRASH && ruleMatches(r, probe));
  if (ruled?.binId === binId) return;
  const there = getTxns().filter((x) => x.binId === binId && vendorOf(x.description) === vk);
  const same = there.length;
  if (same < 2) return;
  offered.add(vk);
  const name = titleCase(vk);
  const make = (extra: Partial<Rule> = {}) => {
    let rule: Rule | null = null;
    commit(`rule ${name}`, (st) => {
      const r = upsertRule(st.rules, { field: 'vendor', op: 'is', value: vk, binId, source: 'learned', enabled: true, ...extra });
      rule = r.rule;
      return { ...st, rules: r.rules };
    });
    if (rule) announceRule(rule);
  };
  // The same amount every time is a fixed bill: safe to file by vendor and amount together.
  const fixed = t.amount > 0 && there.every((x) => Math.abs(x.amount) === t.amount && x.source === 'import');
  toast({
    message: `${name} went to ${binName(s, binId)} ${same}×. Always suggest it there?`,
    timeout: 9000,
    actions: [
      {
        label: 'Make rule',
        run: () => make(),
      },
      ...(fixed ? [{ label: `Sort ${money(t.amount)} for me`, run: () => make({ amount: t.amount, auto: true }) }] : []),
      {
        label: 'Never for this vendor',
        run: () => commit('no rule offer', (st) => ({ ...st, noRuleOffer: [...st.noRuleOffer, vk.toLowerCase()] })),
      },
    ],
  });
}

/** Send a card category to a bin (or stop mapping it with null). */
export function mapCategory(category: string, binId: string | null) {
  const key = category.trim().toLowerCase();
  commit(binId ? `${category} → ${binName(getState(), binId)}` : `unmapped ${category}`, (st) => {
    const rules = st.rules.filter((r) => !(r.field === 'category' && r.op === 'is' && r.value.trim().toLowerCase() === key));
    if (!binId) return { ...st, rules };
    return { ...st, rules: [...rules, { id: uid('r-'), field: 'category', op: 'is', value: category.trim(), binId, source: 'manual', enabled: true, createdAt: Date.now() }] };
  });
}

function announceRule(rule: Rule, exceptId?: string) {
  const more = getTxns().filter((t) => !t.binId && t.id !== exceptId && ruleMatches(rule, t));
  toast({
    tone: 'success',
    message: `Rule learned: ${describeRule(rule, getState().bins)}`,
    timeout: 7000,
    actions: [
      ...(more.length
        ? [{ label: `File ${more.length} more like it`, run: () => fileMany(more.map((t) => [t.id, rule.binId])) }]
        : []),
      { label: 'Rules', run: () => setView('rules') },
    ],
  });
}

/** File many transactions at once (one undo step). */
export function fileMany(pairs: [string, string][], label?: string) {
  if (!pairs.length) return;
  const map = new Map(pairs);
  const now = Date.now();
  commit(label ?? `filed ${pairs.length}`, (st) => setMeta(st, [...map.keys()], (m, id) => ({ ...m, binId: map.get(id)!, filedAt: now })));
  toast({
    message: `Filed ${pairs.length} transaction${pairs.length === 1 ? '' : 's'}`,
    tone: 'success',
    actions: [{ label: 'Undo', run: undo }],
  });
}

/** Send transactions back to the queue. */
export function unfile(ids: string[]) {
  commit(`returned ${ids.length} to queue`, (st) => setMeta(st, ids, (m) => ({ ...m, binId: null, filedAt: undefined })));
  if (ids.length === 1) setUI({ focusId: ids[0] });
}

/** Move a transaction to a different bin (or back to the queue with null). */
export function moveTxns(ids: string[], binId: string | null) {
  if (binId === null) return unfile(ids);
  const now = Date.now();
  const s = getState();
  commit(`moved ${ids.length} → ${binName(s, binId)}`, (st) => setMeta(st, ids, (m) => ({ ...m, binId, filedAt: now })));
}

export function skipTxn(id: string, nextFocus: string | null) {
  setUI((ui) => ({ skipped: { ...ui.skipped, [id]: Date.now() }, focusId: nextFocus }));
}

export function focusTxn(id: string | null) {
  setUI({ focusId: id });
}

/** Edit a transaction. Imported rows keep their statement values and store the edit on top. */
export function updateTxn(id: string, patch: Partial<Pick<Txn, 'description' | 'amount' | 'date' | 'note' | 'binId' | 'account'>>) {
  const t = findTxn(id);
  if (!t) return;
  const now = Date.now();
  commit('edit', (st) => {
    if (isManual(st, id)) {
      const manual = st.manual.map((m) => (m.id === id ? { ...m, ...patch } : m));
      const withManual = { ...st, manual };
      if (patch.binId === undefined) return withManual;
      return setMeta(withManual, [id], (m) => ({ ...m, binId: patch.binId, filedAt: patch.binId ? now : undefined }));
    }
    return setMeta(st, [id], (m) => {
      const next: TxnMeta = { ...m };
      const base = getBase(useStore.getState()).base.find((b) => b.id === id);
      for (const k of ['description', 'amount', 'date'] as const) {
        if (patch[k] === undefined) continue;
        // Left as shown: a transfer's sign follows its bin (applyState), so it isn't an edit.
        if (m?.[k] === undefined && patch[k] === t[k]) continue;
        // Store only real changes vs. the statement, so "un-editing" clears the override.
        if (base && base[k] === patch[k]) delete next[k];
        else (next as Record<string, unknown>)[k] = patch[k];
      }
      if (patch.note !== undefined) next.note = patch.note || undefined;
      if (patch.binId !== undefined) {
        next.binId = patch.binId;
        next.filedAt = patch.binId ? (t.binId === patch.binId ? m?.filedAt : now) : undefined;
      }
      return next;
    });
  });
}

export function addTxn(t: Omit<Txn, 'id' | 'source'>): Txn {
  const txn: Txn = { ...t, binId: undefined, id: uid('m-'), source: 'manual' };
  const now = Date.now();
  commit(`added ${txn.description}`, (st) => {
    const next = { ...st, manual: [...st.manual, txn] };
    return t.binId ? setMeta(next, [txn.id], () => ({ binId: t.binId, filedAt: now })) : next;
  });
  if (!t.binId) setUI({ focusId: txn.id });
  return txn;
}

export function deleteTxns(ids: string[]) {
  commit(`deleted ${ids.length}`, (st) => {
    const manualIds = new Set(st.manual.filter((m) => ids.includes(m.id)).map((m) => m.id));
    const others = ids.filter((id) => !manualIds.has(id));
    const next = { ...st, manual: st.manual.filter((m) => !manualIds.has(m.id)) };
    return others.length ? setMeta(next, others, (m) => ({ ...m, hidden: true })) : next;
  });
  toast({ message: `Deleted ${ids.length} transaction${ids.length === 1 ? '' : 's'}`, actions: [{ label: 'Undo', run: undo }] });
}

/** The original (unsplit) transaction behind a split part or a normal transaction. */
export function splitSource(id: string): { parent: Txn; parts: SplitPart[]; binIds: (string | null)[] } | null {
  const st = useStore.getState();
  const txns = getTxns(st);
  const t = txns.find((x) => x.id === id);
  if (!t) return null;
  const parentId = t.splitFrom ?? t.id;
  const raw = getBase(st).base.find((b) => b.id === parentId) ?? st.state.manual.find((m) => m.id === parentId);
  if (!raw) return null;
  const pm = st.state.meta[parentId];
  const parent: Txn = { ...raw, description: pm?.description ?? raw.description, amount: pm?.amount ?? raw.amount, date: pm?.date ?? raw.date, note: pm?.note ?? raw.note };
  const parts = st.state.splits[parentId] ?? [];
  const binIds = parts.map((_, i) => st.state.meta[`${parentId}~${i + 1}`]?.binId ?? null);
  return { parent, parts, binIds };
}

/** Replace a transaction by parts (amounts must sum to the original). Empty parts = unsplit. */
export function splitTxn(parentId: string, parts: { amount: number; binId: string | null; note?: string }[]) {
  const now = Date.now();
  commit(parts.length ? 'split' : 'unsplit', (st) => {
    const splits = { ...st.splits };
    const meta = { ...st.meta };
    // Clear old part metadata.
    for (const k of Object.keys(meta)) if (k.startsWith(`${parentId}~`)) delete meta[k];
    if (parts.length < 2) delete splits[parentId];
    else {
      splits[parentId] = parts.map((p) => ({ amount: p.amount, note: p.note || undefined }));
      parts.forEach((p, i) => {
        if (p.binId) meta[`${parentId}~${i + 1}`] = { binId: p.binId, filedAt: now };
      });
    }
    return { ...st, splits, meta };
  });
  const firstOpen = parts.findIndex((p) => !p.binId);
  setUI({ focusId: parts.length >= 2 ? (firstOpen >= 0 ? `${parentId}~${firstOpen + 1}` : null) : parentId });
  toast({ message: parts.length >= 2 ? `Split into ${parts.length} parts` : 'Split removed', tone: 'success' });
}

// ---------- Import ----------

export interface ImportJobCommit {
  fileName: string;
  text: string;
  format: ImportFormat;
  saveFormat: boolean;
  account: string;
  newCard?: { bank: string; last4: string; formatId?: string };
  drafts: DraftTxn[];
}

/** Save statement files into the data folder and register them. */
export async function commitImport(jobs: ImportJobCommit[]) {
  const results: { job: ImportJobCommit; name: string; existed: boolean }[] = [];
  try {
    for (const job of jobs) results.push({ job, ...(await openFolder().addStatement(job.fileName, job.text)) });
  } catch (e) {
    toast({ tone: 'warn', message: `Couldn't save the statement: ${(e as Error).message}` });
    return;
  }
  const statements = await openFolder().listStatements();
  const now = Date.now();
  const isNew = new Set(results.flatMap((r) => r.job.drafts.filter((d) => !d.duplicate).map((d) => d.dedupeKey)));
  let sorted = 0;
  commit(`import ${results.map((r) => r.name).join(', ')}`, (st) => {
    const files = { ...st.files };
    let formats = st.formats;
    for (const { job, name, existed } of results) {
      if (!existed || !files[name]) files[name] = { formatId: job.format.id, account: job.account, importedAt: now, originalName: job.fileName };
      if (job.saveFormat && !job.format.builtin) {
        const f = { ...job.format, account: job.account };
        formats = formats.some((x) => x.id === f.id) ? formats.map((x) => (x.id === f.id ? f : x)) : [...formats, f];
      }
    }
    const cards = [...st.cards];
    for (const { job } of results) {
      if (job.newCard && !cards.some((c) => cardLabel(c) === job.account)) cards.push({ id: uid('c-'), ...job.newCard });
    }
    const next = { ...st, files, formats, cards };
    // Rules marked `auto` file the new lines, except one the budget already counts some other way.
    const txns = getTxns({ statements, state: next });
    const hints = bankHints(txns, next);
    const rules = orderRules(next.rules);
    const auto = new Map<string, string>();
    for (const t of txns) {
      if (!isNew.has(t.id) || st.meta[t.id] || hints.get(t.id)?.twin) continue;
      const bin = autoBin(t, rules, next.bins);
      if (bin) auto.set(t.id, bin);
    }
    sorted = auto.size;
    return auto.size ? setMeta(next, [...auto.keys()], (m, id) => ({ ...m, binId: auto.get(id)!, filedAt: now })) : next;
  });
  useStore.setState({ statements });
  const fresh = results.reduce((a, r) => a + r.job.drafts.filter((d) => !d.duplicate).length, 0);
  const dupes = results.reduce((a, r) => a + r.job.drafts.filter((d) => d.duplicate).length, 0);
  // Card payments are recognized once both sides are known (lib/bank.ts).
  const payments = getTxns().filter((t) => t.payment && t.binId === TRASH && isNew.has(t.id)).length;
  const months = results.flatMap((r) => r.job.drafts.filter((d) => !d.duplicate).map((d) => d.date.slice(0, 7))).sort();
  const latest = months[months.length - 1];
  if (latest) setUI((ui) => ({ month: latest, monthDir: latest > ui.month ? 1 : -1, focusId: null }));
  setView('sort');
  toast({
    tone: 'success',
    timeout: 6500,
    message:
      `Imported ${fresh} new transaction${fresh === 1 ? '' : 's'}` +
      (dupes ? ` · ${dupes} already known` : '') +
      (sorted ? ` · ${sorted} sorted by your rules` : '') +
      (payments ? ` · ${payments} card payment${payments === 1 ? '' : 's'} trashed` : ''),
  });
}

/**
 * What removing a statement file would delete: the transactions no other file provides, and how
 * many of those were sorted, edited, noted or split.
 */
export function statementRemovalImpact(name: string): { ids: string[]; kept: number } {
  const st = useStore.getState();
  const ids = onlyInFile(name, st.statements, st.state);
  const kept = ids.filter((id) => st.state.meta[id] || st.state.splits[id]).length;
  return { ids, kept };
}

/**
 * Remove a statement file (moved to the statements .trash folder). Transactions that only this file
 * provided are gone for good: their sorting, edits, notes and splits are deleted too, so a later
 * re-import starts them unsorted.
 */
export async function removeStatement(name: string) {
  const { ids } = statementRemovalImpact(name);
  try {
    await openFolder().removeStatement(name);
  } catch (e) {
    toast({ tone: 'warn', message: `Couldn't remove ${name}: ${(e as Error).message}` });
    return;
  }
  const statements = useStore.getState().statements.filter((f) => f.name !== name);
  useStore.setState({ statements });
  const gone = new Set(ids);
  commit(`removed ${name}`, (st) => {
    const files = { ...st.files };
    delete files[name];
    const meta = { ...st.meta };
    const splits = { ...st.splits };
    for (const k of Object.keys(meta)) {
      const tilde = k.indexOf('~');
      if (gone.has(tilde < 0 ? k : k.slice(0, tilde))) delete meta[k];
    }
    for (const id of ids) delete splits[id];
    return { ...st, files, meta, splits };
  });
  const n = ids.length;
  toast({ message: `Removed ${name}${n ? ` and ${n} transaction${n === 1 ? '' : 's'}` : ''} (kept a copy in the statements .trash folder)` });
}

/** Re-read the statements folder; from the Rescan button on the Statements tab. */
let lastSig = '';
export async function refreshStatements(quiet = true) {
  try {
    const statements = await openFolder().listStatements();
    const sig = statements.map((f) => `${f.name}:${f.size}:${f.mtime}`).join('|');
    const cur = useStore.getState().statements.map((f) => `${f.name}:${f.size}:${f.mtime}`).join('|');
    lastSig = sig;
    if (sig !== cur) {
      useStore.setState({ statements });
      if (!quiet) toast({ message: `Statements folder changed — reloaded ${statements.length} file${statements.length === 1 ? '' : 's'}` });
    }
  } catch {
    /* offline or browser mode */
  }
  return lastSig;
}

export function setFileFormat(name: string, formatId: string) {
  commit('changed statement format', (st) => ({ ...st, files: { ...st.files, [name]: { ...st.files[name], importedAt: st.files[name]?.importedAt ?? Date.now(), formatId } } }));
}

/** Change the name a statement shows in the app. The file on disk keeps its name. An empty name goes back to the file name. */
export function renameStatement(name: string, label: string) {
  const originalName = label.trim() || undefined;
  if (originalName === (getState().files[name]?.originalName ?? undefined)) return;
  commit('renamed statement', (st) => ({ ...st, files: { ...st.files, [name]: { ...st.files[name], importedAt: st.files[name]?.importedAt ?? Date.now(), originalName } } }));
}

export function deleteFormat(id: string) {
  commit('deleted format', (s) => ({ ...s, formats: s.formats.filter((f) => f.id !== id) }));
}

// ---------- Rules ----------

export function saveRule(rule: Rule) {
  commit(
    'rule edit',
    (s) => ({ ...s, rules: s.rules.some((r) => r.id === rule.id) ? s.rules.map((r) => (r.id === rule.id ? rule : r)) : [...s.rules, rule] }),
    { coalesce: `rule-${rule.id}` },
  );
}

export function addRule(partial: Partial<Rule> = {}): Rule {
  const s = getState();
  const rule: Rule = {
    id: uid('r-'),
    field: 'vendor',
    op: 'contains',
    value: '',
    binId: s.bins.find((b) => !b.archived)?.id ?? '',
    source: 'manual',
    enabled: true,
    createdAt: Date.now(),
    ...partial,
  };
  commit('added rule', (st) => ({ ...st, rules: [...st.rules, rule] }));
  return rule;
}

export function deleteRule(id: string) {
  commit('deleted rule', (s) => ({ ...s, rules: s.rules.filter((r) => r.id !== id) }));
}

// ---------- Categories, bins & budgets ----------

const HOTKEY_POOL = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', 'q', 'w', 'r', 't', 'y', 'o', 'p', 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'z', 'c', 'v', 'b'];

/**
 * Add a bin. With `extra.month` it is a one-month bin: it only exists in that month. `layoutFor`, given
 * the new bin's id, gives the board layout with the bin placed (one undo step with adding it).
 */
export function addBin(
  groupId?: string,
  extra: Partial<Pick<Bin, 'name' | 'budget' | 'month' | 'icon'>> = {},
  layoutFor?: (id: string) => AppState['layout'] | null,
): Bin {
  const s = getState();
  // A one-month bin only needs a key that's free in its month.
  const used = new Set(s.bins.filter((b) => (extra.month ? binLive(b, extra.month) : !b.archived)).map((b) => b.hotkey));
  const bin: Bin = {
    id: uid('b-'),
    name: 'New bin',
    groupId: groupId ?? s.groups[0]?.id ?? 'other',
    icon: '',
    hotkey: HOTKEY_POOL.find((k) => !used.has(k)),
    budget: 10000,
    kind: 'spend',
    ...extra,
  };
  if (!bin.month) delete bin.month;
  const layout = layoutFor?.(bin.id);
  commit(extra.month ? `added ${bin.name}` : 'added bin', (st) => {
    const bins = [...st.bins];
    // Insert after the last bin of the same category.
    let at = -1;
    bins.forEach((b, i) => b.groupId === bin.groupId && (at = i));
    bins.splice(at === -1 ? bins.length : at + 1, 0, bin);
    return layout ? { ...st, bins, layout } : { ...st, bins };
  });
  return bin;
}

export function updateBin(id: string, patch: Partial<Bin>) {
  commit(
    `edited ${binName(getState(), id)}`,
    (s) => {
      let bins = s.bins.map((b) => (b.id === id ? { ...b, ...patch } : b));
      // Hotkeys are unique: take it from any other bin.
      if (patch.hotkey) bins = bins.map((b) => (b.id !== id && b.hotkey === patch.hotkey ? { ...b, hotkey: undefined } : b));
      return { ...s, bins };
    },
    { coalesce: `bin-${id}-${Object.keys(patch).join()}` },
  );
}

/** Move a bin into category `groupId`, just before bin `beforeId` (null: after the category's last bin). */
export function placeBin(id: string, groupId: string, beforeId: string | null) {
  const s = getState();
  const moved = s.bins.find((b) => b.id === id)?.groupId !== groupId;
  commit(moved ? `moved ${binName(s, id)} to ${s.groups.find((g) => g.id === groupId)?.name ?? 'category'}` : 'reordered bins', (st) => ({
    ...st,
    bins: placeBinIn(st.bins, id, groupId, beforeId),
  }));
}

export function deleteBin(id: string) {
  const s = getState();
  const n = getTxns().filter((t) => t.binId === id).length;
  commit(`deleted ${binName(s, id)}`, (st) => {
    const meta = { ...st.meta };
    for (const [k, m] of Object.entries(meta)) if (m.binId === id) meta[k] = { ...m, binId: null, filedAt: undefined };
    const { [id]: _gone, ...layout } = st.layout;
    return { ...st, meta, bins: st.bins.filter((b) => b.id !== id), rules: st.rules.filter((r) => r.binId !== id), layout };
  });
  toast({
    message: `Deleted bin${n ? ` · ${n} transaction${n === 1 ? '' : 's'} back in the queue` : ''}`,
    actions: [{ label: 'Undo', run: undo }],
  });
}

/**
 * Put a bin away in the closet: it leaves the board in every month. Its transactions stay filed
 * in it, but no longer count (see monthBase in lib/budget.ts). Its spot on the board is let go.
 */
export function stowBin(id: string) {
  const s = getState();
  commit(`put ${binName(s, id)} in the closet`, (st) => {
    const { [id]: _gone, ...layout } = st.layout;
    return { ...st, bins: st.bins.map((b) => (b.id === id ? { ...b, archived: true } : b)), layout };
  });
}

/**
 * Take a bin out of the closet. `layoutFor` places it on the board (null: the board finds it a
 * spot). A key another bin took meanwhile stays with that bin.
 */
export function unstowBin(id: string, layoutFor?: () => AppState['layout'] | null) {
  const s = getState();
  const bin = s.bins.find((b) => b.id === id);
  if (!bin) return;
  const taken = !!bin.hotkey && s.bins.some((b) => b.id !== id && b.hotkey === bin.hotkey && !b.archived);
  const layout = layoutFor?.();
  commit(`took ${bin.name} out of the closet`, (st) => ({
    ...st,
    bins: st.bins.map((b) => (b.id === id ? { ...b, archived: undefined, hotkey: taken ? undefined : b.hotkey } : b)),
    ...(layout ? { layout } : {}),
  }));
}

// ---------- Board layout ----------

/** Save where the bins stand on the board (one undo step). */
export function setLayout(layout: AppState['layout'], label = 'moved bin') {
  commit(label, (s) => ({ ...s, layout }));
}

/** Go back to the automatic layout, by category. */
export function resetLayout() {
  commit('arranged bins by category', (s) => ({ ...s, layout: {} }));
}

export function addGroup(): Group {
  const s = getState();
  const g: Group = { id: uid('g-'), name: 'New category', color: GROUP_COLORS[s.groups.length % GROUP_COLORS.length] };
  commit('added category', (st) => ({ ...st, groups: [...st.groups, g] }));
  return g;
}

export function updateGroup(id: string, patch: Partial<Group>) {
  commit('edited category', (s) => ({ ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }), {
    coalesce: `group-${id}-${Object.keys(patch).join()}`,
  });
}

/** Move a category to position `to` among the others. */
export function placeGroup(id: string, to: number) {
  commit('reordered categories', (s) => {
    const from = s.groups.findIndex((g) => g.id === id);
    if (from < 0 || from === to) return s;
    return { ...s, groups: moveToIndex(s.groups, from, to) };
  });
}

export function deleteGroup(id: string) {
  const s = getState();
  if (s.bins.some((b) => b.groupId === id && !b.archived)) {
    toast({ tone: 'warn', message: 'Move or delete the bins in this category first.' });
    return;
  }
  commit('deleted category', (st) => ({
    ...st,
    groups: st.groups.filter((g) => g.id !== id),
    bins: st.bins.map((b) => (b.groupId === id ? { ...b, groupId: st.groups.find((g) => g.id !== id)?.id ?? b.groupId } : b)),
  }));
}

export function setBudget(binId: string, month: string, cents: number) {
  const s = getState();
  commit(`budget ${binName(s, binId)} ${money(cents)}`, (st) => withBudget(st, binId, month, cents, st.settings.budgetScope), {
    coalesce: `budget-${binId}-${month}`,
  });
}

/** Preferences aren't undoable, so they bypass commit(). */
export function setSettings(patch: Partial<AppState['settings']>) {
  // Check boxes tick on their own (listenForTicks); these are buttons.
  if (patch.sportMode !== undefined) sound.tick(patch.sportMode);
  if (patch.snapGrid !== undefined) sound.tick(patch.snapGrid);
  useStore.setState((s) => ({ state: { ...s.state, settings: { ...s.state.settings, ...patch } } }));
}

export async function restoreBackup(state: AppState, statements: StatementFile[]) {
  // Saved names can differ (an identical file may already exist), so remap file metadata.
  const files: AppState['files'] = {};
  for (const f of statements) {
    try {
      const { name } = await openFolder().addStatement(f.name, f.text);
      if (state.files[f.name]) files[name] = state.files[f.name];
    } catch {
      /* keep going */
    }
  }
  useStore.setState({ statements: await openFolder().listStatements() });
  commit('restore backup', () => ({ ...state, files: { ...state.files, ...files } }));
  setUI({ focusId: null, skipped: {} });
}

// ---------- Recurring ----------

export function addRecurring(r: Omit<Recurring, 'id'>): Recurring {
  const rec: Recurring = { ...r, id: uid('rc-') };
  commit(`recurring ${r.description}`, (s) => ({ ...s, recurring: [...s.recurring, rec] }));
  return rec;
}

export function updateRecurring(id: string, patch: Partial<Recurring>) {
  commit('edited recurring', (s) => ({ ...s, recurring: s.recurring.map((r) => (r.id === id ? { ...r, ...patch } : r)) }), {
    coalesce: `rec-${id}-${Object.keys(patch).join()}`,
  });
}

/** Change a recurring item's amount from `month` on (or for that month only), keeping earlier months. */
export function setRecurringAmount(id: string, month: string, cents: number) {
  const s = getState();
  const r = s.recurring.find((x) => x.id === id);
  if (!r) return;
  const from = month < r.startMonth ? r.startMonth : month;
  const next = withScheduled(r.amount, r.changes, from, cents, s.settings.budgetScope, r.startMonth);
  commit(`${r.description} ${money(cents)}`, (st) => ({
    ...st,
    recurring: st.recurring.map((x) => (x.id === id ? { ...x, amount: next.amount, changes: next.changes } : x)),
  }), { coalesce: `rec-amt-${id}-${month}` });
}

export { recurringAmount };

// ---------- Income ----------

export function addIncome(partial: Partial<IncomeSource> = {}): IncomeSource {
  const src: IncomeSource = { id: uid('in-'), name: 'Paycheck', amount: 0, ...partial };
  commit('added income', (s) => ({ ...s, income: [...s.income, src] }));
  return src;
}

export function updateIncome(id: string, patch: Partial<IncomeSource>) {
  commit('edited income', (s) => ({ ...s, income: s.income.map((x) => (x.id === id ? { ...x, ...patch } : x)) }), {
    coalesce: `inc-${id}-${Object.keys(patch).join()}`,
  });
}

export function setIncomeAmount(id: string, month: string, cents: number) {
  const s = getState();
  const src = s.income.find((x) => x.id === id);
  if (!src) return;
  const next = withScheduled(src.amount, src.changes, month, cents, s.settings.budgetScope, src.startMonth ?? s.startMonth);
  commit(`${src.name} ${money(cents)}`, (st) => ({
    ...st,
    income: st.income.map((x) => (x.id === id ? { ...x, amount: next.amount, changes: next.changes } : x)),
  }), { coalesce: `inc-amt-${id}-${month}` });
}

export function deleteIncome(id: string) {
  commit('deleted income', (s) => ({ ...s, income: s.income.filter((x) => x.id !== id) }));
  toast({ message: 'Income removed', actions: [{ label: 'Undo', run: undo }] });
}

// ---------- Cards ----------

export function addCard(c: Omit<Card, 'id'>): Card {
  const card: Card = { ...c, id: uid('c-') };
  commit(`added ${cardLabel(card)}`, (s) => ({ ...s, cards: [...s.cards, card] }));
  return card;
}

export function setStartMonth(month: string) {
  commit('start month', (s) => ({ ...s, startMonth: month }));
}

/** Turn a month's rollover on (its leftover goes into the next month) or off (the month keeps it). */
export function setRollover(month: string, on: boolean) {
  sound.tick(on);
  commit(on ? 'rolled over' : 'took back rollover', (s) => {
    const rollover = { ...s.rollover };
    if (on) rollover[month] = true;
    else delete rollover[month];
    return { ...s, rollover };
  });
}

export function renameBudget(name: string) {
  commit('renamed budget', (s) => ({ ...s, name }), { coalesce: 'budget-name' });
}

export function deleteRecurring(id: string) {
  commit('deleted recurring', (s) => {
    const meta = { ...s.meta };
    for (const k of Object.keys(meta)) if (k.startsWith(`rec:${id}:`)) delete meta[k];
    return { ...s, meta, recurring: s.recurring.filter((r) => r.id !== id) };
  });
  toast({ message: 'Recurring transaction removed', actions: [{ label: 'Undo', run: undo }] });
}

/** Turn a hand-added transaction into a monthly recurring one starting in its month. */
export function makeRecurring(t: Txn) {
  const binId = t.binId && t.binId !== TRASH ? t.binId : getState().bins.find((b) => !b.archived)?.id;
  if (!binId) return;
  const rec: Recurring = {
    id: uid('rc-'),
    description: t.description,
    amount: t.amount,
    binId,
    startMonth: t.date.slice(0, 7),
    day: Number(t.date.slice(8, 10)) || 1,
    note: t.note,
  };
  commit(`repeat ${t.description} monthly`, (s) => {
    const meta = { ...s.meta };
    delete meta[t.id];
    return { ...s, manual: s.manual.filter((m) => m.id !== t.id), meta, recurring: [...s.recurring, rec] };
  });
  toast({ message: `${t.description} now repeats every month`, actions: [{ label: 'Undo', run: undo }] });
}

export function trashTxns(ids: string[]) {
  if (!ids.length) return;
  commit(`trashed ${ids.length}`, (st) => setMeta(st, ids, (m) => ({ ...m, binId: TRASH, filedAt: Date.now() })));
}

export function setNote(id: string, note: string) {
  updateTxn(id, { note });
}

/** Write notes on several receipts at once. A receipt that is gone or already has a note is left alone. */
export function describeTxns(notes: Record<string, string>): number {
  const ids = getTxns().filter((t) => notes[t.id] && !t.note).map((t) => t.id);
  if (ids.length) commit(`describe ${ids.length} receipt${ids.length === 1 ? '' : 's'}`, (st) => setMeta(st, ids, (m, id) => ({ ...m, note: notes[id] })));
  return ids.length;
}

// ---------------------------------------------------------------------------
// Sticky notes (WallNote): stuck on the wall, or thrown into a bin or the trash for a month.
// ---------------------------------------------------------------------------

const noteLabel = (text: string) => (text ? `note "${text.length > 24 ? `${text.slice(0, 23)}…` : text}"` : 'blank note');

/** Adds a note. It may be blank. Give `id` when something (a flying ball) must know it before it exists. */
export function addNote(n: Omit<WallNote, 'id' | 'createdAt'> & { id?: string }): WallNote {
  const note: WallNote = { ...n, id: n.id ?? uid('n-'), createdAt: Date.now() };
  commit(`new ${noteLabel(n.text)}`, (s) => ({ ...s, notes: [...s.notes, note] }));
  return note;
}

export function updateNote(id: string, patch: Partial<Omit<WallNote, 'id' | 'createdAt'>>, label = 'edited note') {
  commit(label, (s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
}

/** Moves a note on the wall (taking it off any bin). */
export function placeNote(id: string, x: number, y: number) {
  commit('moved note', (s) => ({ ...s, notes: s.notes.map((n) => (n.id === id ? { ...n, x, y, binId: undefined, month: undefined, inHand: undefined } : n)) }));
}

/** Takes a note into the hand, from the wall or a bin. */
export function noteToHand(id: string) {
  const n = getState().notes.find((x) => x.id === id);
  if (!n) return;
  commit(`took ${noteLabel(n.text)} in hand`, (s) => ({ ...s, notes: s.notes.map((x) => (x.id === id ? { ...x, inHand: true, binId: undefined, month: undefined } : x)) }));
}

/** Throws a note into a bin, or the trash, for this month. */
export function fileNote(id: string, binId: string, month: string) {
  const s = getState();
  const n = s.notes.find((x) => x.id === id);
  if (!n) return;
  commit(`${noteLabel(n.text)} → ${binName(s, binId)}`, (st) => ({ ...st, notes: st.notes.map((x) => (x.id === id ? { ...x, binId, month, inHand: undefined } : x)) }));
}

/** Smooths a note out and sticks it back where it was on the wall. */
export function noteToWall(id: string) {
  const n = getState().notes.find((x) => x.id === id);
  if (!n) return;
  commit(`put ${noteLabel(n.text)} back on the wall`, (s) => ({ ...s, notes: s.notes.map((x) => (x.id === id ? { ...x, binId: undefined, month: undefined, inHand: undefined } : x)) }));
}

export function deleteNote(id: string) {
  const n = getState().notes.find((x) => x.id === id);
  if (!n) return;
  commit(`threw away ${noteLabel(n.text)}`, (s) => ({ ...s, notes: s.notes.filter((x) => x.id !== id) }));
  toast({ message: 'Note thrown away', actions: [{ label: 'Undo', run: undo }], timeout: 4000 });
}
