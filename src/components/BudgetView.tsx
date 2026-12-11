import '../styles/budget.css';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useDerived, useMonthSummary } from '../derived';
import { useStore } from '../store';
import { cardLabel, type Bin, type Card, type Group, type IncomeSource, type Recurring } from '../lib/types';
import { binLive, budgetFor, recurringAmount, scheduled } from '../lib/budget';
import { centsToInput, entryText, money, parseEntry, parseMoney } from '../lib/money';
import { addMonths, monthLabel } from '../lib/dates';
import { allFormats } from '../lib/derive';
import { commit } from '../store';
import { keyFromEvent, keyLabel, RESERVED_KEYS } from '../lib/keys';
import { parseAliases, similarity, spokenName } from '../lib/voice';
import { autoShade, shadeColor } from '../lib/colors';
import {
  addBin,
  addGroup,
  addRecurring,
  deleteBin,
  deleteGroup,
  deleteRecurring,
  placeBin,
  placeGroup,
  setBudget,
  setSettings,
  setRecurringAmount,
  addIncome,
  updateIncome,
  setIncomeAmount,
  deleteIncome,
  addCard,
  setStartMonth,
  renameBudget,
  updateBin,
  updateGroup,
  updateRecurring,
} from '../actions';
import { applySlot, groupedSlot, listIndex, moveToIndex, sameSlot, slotOf, stepSlot, type GroupSpans, type Slot } from '../lib/reorder';
import { arrowStep, refocusHandle, scrollParent, useReorderDrag } from './useReorderDrag';

/** Money input that commits on blur/Enter and follows outside changes. */
function MoneyInput({ value, onCommit, className = '', signed = false, tip }: { value: number; onCommit: (c: number) => void; className?: string; signed?: boolean; tip?: string }) {
  const show = (c: number) => (signed ? entryText(c) : centsToInput(c));
  const [text, setText] = useState(show(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(show(value));
  }, [value, focused]);
  const commitText = () => {
    const c = signed ? parseEntry(text) : parseMoney(text);
    if (c !== null && c !== value) onCommit(signed ? c : Math.abs(c));
    else setText(show(value));
  };
  return (
    <input
      className={`money-input ${className}`}
      inputMode="decimal"
      value={text}
      data-tip={tip}
      onFocus={(e) => {
        setFocused(true);
        e.target.select();
      }}
      onBlur={() => {
        setFocused(false);
        commitText();
      }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setText(show(value));
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function HotkeyInput({ value, onChange }: { value?: string; onChange: (k: string | undefined) => void }) {
  const [listening, setListening] = useState(false);
  return (
    <button
      className={`hotkey-input ${listening ? 'listening' : ''}`}
      data-tip={listening ? 'Press a key (Delete to clear)' : 'Keyboard shortcut — click to change'}
      onClick={() => setListening(true)}
      onBlur={() => setListening(false)}
      onKeyDown={(e) => {
        if (!listening) return;
        e.preventDefault();
        e.stopPropagation();
        const k = keyFromEvent(e);
        if (k === 'escape') return setListening(false);
        if (k === 'backspace' || k === 'delete') {
          onChange(undefined);
          return setListening(false);
        }
        if (RESERVED_KEYS.has(k) || k.length !== 1) return;
        onChange(k);
        setListening(false);
      }}
    >
      {listening ? '…' : value ? keyLabel(value) : '—'}
    </button>
  );
}

/** Client-pixel span of an element. */
const spanOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom };
};

/** The categories' areas and, inside each, the spans of its bins other than `dragged`. */
function readGroupSpans(list: HTMLElement | null, dragged: string): GroupSpans[] {
  if (!list) return [];
  return [...list.querySelectorAll<HTMLElement>(':scope > [data-reorder-group]')].map((sec) => ({
    ...spanOf(sec),
    items: [...sec.querySelectorAll<HTMLElement>(':scope > [data-reorder-bin]')].filter((el) => el.dataset.reorderBin !== dragged).map(spanOf),
  }));
}

export function BudgetView() {
  const month = useStore((s) => s.ui.month);
  const { state, colors } = useDerived();
  const summary = useMonthSummary(month);
  const stats = new Map(summary.stats.map((s) => [s.bin.id, s]));
  const listRef = useRef<HTMLDivElement>(null);

  // Per category (in order), the ids of the bins shown this month.
  const layout = state.groups.map((g) => state.bins.filter((b) => b.groupId === g.id && binLive(b, month)).map((b) => b.id));
  const binById = new Map(state.bins.map((b) => [b.id, b]));

  /** Drop bin `id` at `slot` (category, position among the others): one undoable step, none if it stays put. */
  const dropBin = (id: string, slot: Slot) => {
    const from = slotOf(layout, id);
    const group = state.groups[slot.group];
    if (!from || !group || sameSlot(from, slot)) return;
    const ids = applySlot(layout, id, slot)[slot.group];
    placeBin(id, group.id, ids[ids.indexOf(id) + 1] ?? null);
  };
  const binDrag = useReorderDrag<Slot>({
    resolve: (id, y) => groupedSlot(readGroupSpans(listRef.current, id), y),
    same: sameSlot,
    onDrop: dropBin,
  });

  // Dragging a category folds every category to its header, so the list is short. The fold (and the
  // unfold at the end) moves the dragged header; `keepPut` scrolls so it stays under the pointer.
  const keep = useRef<{ id: string; top: number } | null>(null);
  const keepPut = (id: string) => {
    const el = handleEl(id);
    keep.current = el ? { id, top: el.getBoundingClientRect().top } : null;
  };
  const groupDrag = useReorderDrag<number>({
    resolve: (id, y) =>
      listIndex(
        [...(listRef.current?.querySelectorAll<HTMLElement>(':scope > [data-reorder-group]') ?? [])].filter((el) => el.dataset.reorderGroup !== id).map(spanOf),
        y,
      ),
    same: (a, b) => a === b,
    onStart: keepPut,
    onEnd: keepPut,
    onDrop: (id, to) => placeGroup(id, to),
  });
  const folded = groupDrag.drag !== null;
  useLayoutEffect(() => {
    const k = keep.current;
    if (!k) return;
    keep.current = null;
    const el = handleEl(k.id);
    const sc = scrollParent(listRef.current);
    if (el && sc) sc.scrollTop += el.getBoundingClientRect().top - k.top;
  }, [folded]);

  // While dragging, the rows are drawn where the drop would put them.
  const shown = binDrag.drag?.target ? applySlot(layout, binDrag.drag.id, binDrag.drag.target) : layout;
  const gd = groupDrag.drag;
  const groupOrder =
    gd && gd.target !== null ? moveToIndex(state.groups, state.groups.findIndex((g) => g.id === gd.id), gd.target) : state.groups;
  const draggedBin = binDrag.drag ? binById.get(binDrag.drag.id) : undefined;
  const draggedGroup = gd ? state.groups.find((g) => g.id === gd.id) : undefined;

  return (
    <div className="page budget">
      <div className="toolbar">
        <h2>Budget · {monthLabel(month)}</h2>
        <span className="grow" />
        <BudgetScopeToggle />
      </div>

      <BudgetSettings />

      <div className="budget-table" data-help-target="budget-table">
      <div className="bhead">
        <span />
        <span>Icon</span>
        <span>Name</span>
        <span>Shade</span>
        <span>Hotkey</span>
        <span>Budget</span>
        <span>Spent</span>
        <span>Leftover</span>
        <span>Category</span>
      </div>
      <div className={`budget-groups ${folded ? 'folded' : ''}`} ref={listRef}>
        {groupOrder.map((g) => {
          const gi = state.groups.indexOf(g);
          return (
            <GroupBlock
              key={g.id}
              g={g}
              bins={(shown[gi] ?? []).map((id) => binById.get(id)!).filter(Boolean)}
              groups={state.groups}
              colors={colors}
              month={month}
              stats={stats}
              dragging={gd?.id === g.id}
              holdsDrag={!!binDrag.drag && shown[gi]?.includes(binDrag.drag.id)}
              draggedBin={binDrag.drag?.id}
              handle={
                <button
                  className="drag-grip"
                  {...groupDrag.handleProps(g.id)}
                  aria-label={`Move category ${g.name}`}
                  data-tip="Drag to move the category (or focus and press ↑ ↓)"
                  onKeyDown={(e) => {
                    const dir = arrowStep(e);
                    if (!dir) return;
                    e.preventDefault();
                    const to = gi + dir;
                    if (to < 0 || to >= state.groups.length) return;
                    placeGroup(g.id, to);
                    refocusHandle(g.id);
                  }}
                >
                  ⠿
                </button>
              }
              binHandle={(b, color) => (
                <button
                  className="brow-grip c-sw"
                  style={{ '--sw': color } as CSSProperties}
                  {...binDrag.handleProps(b.id)}
                  aria-label={`Move ${b.name}`}
                  data-tip="Drag to move the bin, also into another category (or focus and press ↑ ↓)"
                  onKeyDown={(e) => {
                    const dir = arrowStep(e);
                    if (!dir) return;
                    e.preventDefault();
                    const to = stepSlot(layout, b.id, dir);
                    if (!to) return;
                    dropBin(b.id, to);
                    refocusHandle(b.id);
                  }}
                />
              )}
            />
          );
        })}
      </div>
      </div>
      {draggedBin && (
        <div className="reorder-chip" ref={binDrag.chipRef}>
          {draggedBin.icon} {draggedBin.name}
        </div>
      )}
      {draggedGroup && (
        <div className="reorder-chip" ref={groupDrag.chipRef} style={{ color: draggedGroup.color }}>
          {draggedGroup.name}
        </div>
      )}
      <div className="budget-foot" data-help-target="budget-foot">
        <button className="btn" onClick={() => addGroup()}>
          + Category
        </button>
        <span className="grow" />
        <span className="muted">Planned</span>
        <strong>{money(summary.planned)}</strong>
        <span className="muted">of income</span>
        <strong>{money(summary.income)}</strong>
        <span
          className={`unassigned ${summary.income - summary.planned < 0 ? 'neg' : summary.income === summary.planned ? 'zero' : ''}`}
          data-tip="Income not given to any bin yet. Rollover and extra cash come on top."
        >
          {summary.income - summary.planned === 0 ? 'Every dollar assigned' : `${money(summary.income - summary.planned, { signed: true })} unassigned`}
        </span>
      </div>

      <IncomeList month={month} />
      <CardList />
    </div>
  );
}

const handleEl = (id: string) => document.querySelector<HTMLElement>(`[data-reorder-handle="${CSS.escape(id)}"]`);

function GroupBlock({
  g,
  bins,
  groups,
  colors,
  month,
  stats,
  dragging,
  holdsDrag,
  draggedBin,
  handle,
  binHandle,
}: {
  g: Group;
  bins: Bin[];
  groups: Group[];
  colors: Map<string, string>;
  month: string;
  stats: Map<string, { spent: number }>;
  /** This category is being dragged. */
  dragging: boolean;
  /** A dragged bin would land in this category. */
  holdsDrag: boolean;
  draggedBin?: string;
  handle: ReactNode;
  binHandle: (b: Bin, color: string) => ReactNode;
}) {
  const state = useStore((s) => s.state);
  const total = bins.reduce((a, b) => a + (b.kind === 'spend' ? budgetFor(state, b, month) : 0), 0);
  return (
    <section className={`bgroup ${dragging ? 'dragging' : ''} ${holdsDrag ? 'drop-into' : ''}`} style={{ '--g': g.color } as CSSProperties} data-reorder-group={g.id}>
      <div className="bgroup-head">
        {handle}
        <input type="color" className="swatch" value={g.color} onChange={(e) => updateGroup(g.id, { color: e.target.value })} data-tip="Category color" />
        <input className="bgroup-name" value={g.name} onChange={(e) => updateGroup(g.id, { name: e.target.value })} />
        <span className="grow" />
        <span className="muted">{money(total)}</span>
        <button className="icon-btn" onClick={() => addBin(g.id)} data-tip="Add a bin">
          +
        </button>
        <button className="icon-btn" disabled={bins.length > 0} onClick={() => deleteGroup(g.id)} data-tip={bins.length ? 'Remove its bins first' : 'Delete category'}>
          ×
        </button>
      </div>
      {bins.map((b, i) => {
        const color = colors.get(b.id) ?? g.color;
        return (
          <div key={b.id} className={`bin-block ${draggedBin === b.id ? 'dragging' : ''}`} data-reorder-bin={b.id}>
            <BinRow b={b} i={i} n={bins.length} base={g.color} groups={groups} month={month} spent={stats.get(b.id)?.spent ?? 0} handle={binHandle(b, color)} />
          </div>
        );
      })}
    </section>
  );
}

function BinRow({ b, i, n, base, groups, month, spent, handle }: { b: Bin; i: number; n: number; base: string; groups: Group[]; month: string; spent: number; handle: ReactNode }) {
  const state = useStore((s) => s.state);
  const items = state.recurring.filter((r) => r.binId === b.id && !r.followBudget);
  const shade = b.shade ?? autoShade(i, n);
  return (
    <>
    <div className="brow">
      <div className="brow-main">
        {handle}
        <input className="brow-icon c-ic" value={b.icon ?? ''} onChange={(e) => updateBin(b.id, { icon: [...e.target.value].slice(-2).join('') })} data-tip="Icon (an emoji)" />
        <input className="brow-name c-nm" value={b.name} onChange={(e) => updateBin(b.id, { name: e.target.value })} />
        <span className="c-hk">
          <HotkeyInput value={b.hotkey} onChange={(hotkey) => updateBin(b.id, { hotkey })} />
        </span>
        <span className="c-bu">
          <MoneyInput value={budgetFor(state, b, month)} onCommit={(c) => setBudget(b.id, month, c)} tip={b.saving ? 'Monthly target' : 'Budget for the month'} />
        </span>
        <span className="brow-spent muted c-sp" data-tip={b.saving ? 'Put in this month' : `Spent in ${monthLabel(month)}`}>
          {money(b.saving ? -spent : spent, { round: true })}
        </span>
      </div>
      <div className="brow-more">
        <input
          type="range"
          className="shade c-sh"
          min={-1}
          max={1}
          step={0.05}
          value={shade}
          style={{ '--lo': shadeColor(base, -1), '--hi': shadeColor(base, 1), '--mid': base } as CSSProperties}
          onChange={(e) => updateBin(b.id, { shade: Number(e.target.value) })}
          onDoubleClick={() => updateBin(b.id, { shade: undefined })}
          data-tip="Shade (double-click for automatic)"
        />
        <VoiceNames b={b} />
        <button
          className="toggle-chip c-it"
          onClick={() => addRecurring({ description: 'New item', amount: 0, binId: b.id, startMonth: month, day: 1 })}
          data-tip="Add a recurring item: paid every month but never on a card (rent by Zelle, a phone bill…)"
        >
          + ↻ Item
        </button>
        {b.saving ? (
          <span className="brow-carry muted c-ro" data-tip="A savings balance always carries over to the next month">
            carries over
          </span>
        ) : (
          <select
            className="brow-roll c-ro"
            value={b.rollover ?? 'pool'}
            onChange={(e) => updateBin(b.id, { rollover: e.target.value === 'keep' ? 'keep' : undefined })}
            data-tip="What happens to this bin's leftover (or overspend) at the end of the month"
          >
            <option value="pool">Added to surplus</option>
            <option value="keep">Rolls over</option>
          </select>
        )}
        <button
          className={`toggle-chip c-sv ${b.saving ? 'on' : ''}`}
          onClick={() => updateBin(b.id, { saving: b.saving ? undefined : true })}
          data-tip="Savings: holds money. + amounts put money in, costs take it out. The budget is a monthly target and the balance carries over."
        >
          Savings
        </button>
        <button
          className={`toggle-chip c-of ${b.kind === 'ignore' ? 'on' : ''}`}
          onClick={() => updateBin(b.id, { kind: b.kind === 'ignore' ? 'spend' : 'ignore' })}
          data-tip="Track but don't count toward the budget (e.g. reimbursable expenses)"
        >
          Off-budget
        </button>
        <select className="brow-group c-gr" value={b.groupId} onChange={(e) => updateBin(b.id, { groupId: e.target.value })} data-tip="Category">
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <button className="icon-btn c-dl" onClick={() => deleteBin(b.id)} data-tip="Delete bin (its transactions go back to the queue)">
          ×
        </button>
      </div>
    </div>
    {items.map((r) => (
      <RecurringRow key={r.id} r={r} month={month} />
    ))}
    {items.length > 0 && budgetFor(state, b, month) < items.reduce((a, r) => a + (inMonth(r, month) ? recurringAmount(r, month) : 0), 0) && (
      <div className="ritem-warn">Recurring items cost more than this bin's budget.</div>
    )}
    </>
  );
}

const inMonth = (r: Recurring, m: string) => r.startMonth <= m && (!r.endMonth || r.endMonth >= m);

function RecurringRow({ r, month }: { r: Recurring; month: string }) {
  const scope = useStore((s) => s.state.settings.budgetScope);
  const active = inMonth(r, month);
  const amount = recurringAmount(r, month);
  const changes = Object.keys(r.changes ?? {}).sort();
  const history = [`${monthLabel(r.startMonth, 'short')}: ${entryText(r.amount)}`, ...changes.map((m) => `${monthLabel(m, 'short')}: ${entryText(r.changes![m])}`)];
  return (
    <div className={`ritem ${active ? '' : 'inactive'}`}>
      <span className="ritem-mark">↻</span>
      <input className="rrow-desc" value={r.description} onChange={(e) => updateRecurring(r.id, { description: e.target.value })} />
      <span data-tip={`Changing it applies ${scope === 'forward' ? `from ${monthLabel(month, 'short')} on` : `to ${monthLabel(month, 'short')} only`}; earlier months keep their amount.\n${history.join('\n')}`}>
        <MoneyInput signed value={amount} onCommit={(c) => setRecurringAmount(r.id, month, c)} />
      </span>
      {changes.length > 0 && <span className="ritem-hist">{changes.length} change{changes.length === 1 ? '' : 's'}</span>}
      <label className="field inline" data-tip="Day of the month">
        <span>day</span>
        <input type="number" min={1} max={31} value={r.day} onChange={(e) => updateRecurring(r.id, { day: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })} />
      </label>
      <label className="field inline">
        <span>from</span>
        <input type="month" value={r.startMonth} onChange={(e) => e.target.value && updateRecurring(r.id, { startMonth: e.target.value })} />
      </label>
      <label className="field inline">
        <span>until</span>
        <input type="month" value={r.endMonth ?? ''} onChange={(e) => updateRecurring(r.id, { endMonth: e.target.value || undefined })} />
      </label>
      {active && (
        <button className="icon-btn" onClick={() => updateRecurring(r.id, { endMonth: addMonths(month, -1) })} data-tip={`Stop it from ${monthLabel(month, 'short')} on (earlier months keep it)`} disabled={r.startMonth >= month}>
          ⏹
        </button>
      )}
      <button className="icon-btn" onClick={() => deleteRecurring(r.id)} data-tip="Delete (removes it from every month)">
        ×
      </button>
    </div>
  );
}

export function IncomeList({ month }: { month: string }) {
  const income = useStore((s) => s.state.income);
  return (
    <section className="recurring" data-help-target="income">
      <div className="section-head">
        <h3>Income</h3>
        <span className="muted small">Changes apply like budgets: from this month on, or this month only.</span>
        <span className="grow" />
        <button className="btn small" onClick={() => addIncome({ startMonth: month })}>
          + Income
        </button>
      </div>
      {income.length === 0 && <div className="muted">No income yet. Each month's total is income + rollover + extra cash.</div>}
      {income.map((src) => (
        <IncomeRow key={src.id} src={src} month={month} />
      ))}
    </section>
  );
}

function IncomeRow({ src, month }: { src: IncomeSource; month: string }) {
  const active = (!src.startMonth || src.startMonth <= month) && (!src.endMonth || src.endMonth >= month);
  return (
    <div className={`rrow ${active ? '' : 'inactive'}`}>
      <input className="rrow-desc" value={src.name} onChange={(e) => updateIncome(src.id, { name: e.target.value })} />
      <MoneyInput value={scheduled(src.amount, src.changes, month)} onCommit={(c) => setIncomeAmount(src.id, month, c)} />
      <span className="muted small">/ month</span>
      <label className="field inline">
        <span>until</span>
        <input type="month" value={src.endMonth ?? ''} onChange={(e) => updateIncome(src.id, { endMonth: e.target.value || undefined })} />
      </label>
      <button className="icon-btn" onClick={() => deleteIncome(src.id)} data-tip="Delete">
        ×
      </button>
    </div>
  );
}

export function CardList() {
  const state = useStore((s) => s.state);
  const formats = allFormats(state);
  const [bank, setBank] = useState('');
  const [last4, setLast4] = useState('');
  const [formatId, setFormatId] = useState(formats[0]?.id ?? '');
  const valid = bank.trim() && /^\d{4}$/.test(last4.trim());
  const update = (c: Card, patch: Partial<Card>) =>
    commit('edited card', (st) => ({ ...st, cards: st.cards.map((x) => (x.id === c.id ? { ...x, ...patch } : x)) }), { coalesce: `card-${c.id}` });
  return (
    <section className="recurring" data-help-target="cards">
      <div className="section-head">
        <h3>Cards</h3>
        <span className="muted small">The name is part of each imported transaction's identity, so it can't change after you import from a card.</span>
      </div>
      {state.cards.map((c) => {
        const used = Object.values(state.files).some((f) => f.account === cardLabel(c));
        return (
          <div key={c.id} className="rrow">
            <span className="card-chip">{cardLabel(c)}</span>
            <select value={c.formatId ?? ''} onChange={(e) => update(c, { formatId: e.target.value || undefined })} data-tip="Statement layout this card exports">
              <option value="">Any layout</option>
              {formats.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <span className="grow" />
            <button
              className="icon-btn"
              disabled={used}
              data-tip={used ? 'Statements were imported from this card' : 'Remove card'}
              onClick={() => commit('removed card', (st) => ({ ...st, cards: st.cards.filter((x) => x.id !== c.id) }))}
            >
              ×
            </button>
          </div>
        );
      })}
      <form
        className="rrow add-card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          addCard({ bank: bank.trim(), last4: last4.trim(), formatId: formatId || undefined });
          setBank('');
          setLast4('');
        }}
      >
        <input placeholder="Bank (Chase…)" value={bank} onChange={(e) => setBank(e.target.value)} />
        <input className="last4" placeholder="Last 4" maxLength={4} inputMode="numeric" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, ''))} />
        <select value={formatId} onChange={(e) => setFormatId(e.target.value)}>
          {formats.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <button className="btn small" disabled={!valid}>
          + Card
        </button>
      </form>
    </section>
  );
}

export function BudgetSettings() {
  const name = useStore((s) => s.state.name);
  const startMonth = useStore((s) => s.state.startMonth);
  return (
    <section className="recurring settings" data-help-target="budget-settings">
      <div className="section-head">
        <h3>This budget</h3>
      </div>
      <div className="rrow">
        <label className="field inline">
          <span>Name</span>
          <input value={name} onChange={(e) => renameBudget(e.target.value)} />
        </label>
        <label className="field inline" data-tip="The budget's first month">
          <span>Starts</span>
          <input type="month" value={startMonth} onChange={(e) => e.target.value && setStartMonth(e.target.value)} />
        </label>
      </div>
    </section>
  );
}

/** Voice nicknames: other ways to say the bin, comma-separated. Warns when two bins sound alike. */
function VoiceNames({ b }: { b: Bin }) {
  const bins = useStore((s) => s.state.bins);
  const voiceOn = useStore((s) => s.state.settings.voice.enabled);
  const show = (v?: string[]) => (v ?? []).join(', ');
  const [text, setText] = useState(show(b.voice));
  useEffect(() => setText(show(b.voice)), [b.voice]);
  const mine = [b.name, ...(b.voice ?? [])].map(spokenName).filter(Boolean);
  const clash = bins.find(
    (o) =>
      o.id !== b.id &&
      !o.archived &&
      (!o.month || !b.month || o.month === b.month) &&
      [o.name, ...(o.voice ?? [])].some((n) => mine.some((m) => similarity(m, spokenName(n)) >= 0.8)),
  );
  if (!voiceOn && !b.voice?.length) return null;
  return (
    <div className="c-vo">
      <input
        className="brow-voice"
        placeholder="Voice nicknames"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const v = parseAliases(text);
          if (show(v) !== show(b.voice)) updateBin(b.id, { voice: v.length ? v : undefined });
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        data-tip={`Other ways to say this bin, separated by commas. “${spokenName(b.name)}” always works.`}
      />
      {clash && <span className="brow-voice-warn" data-tip="Voice may mix these up; give one a nickname that sounds different">≈ {clash.name}</span>}
    </div>
  );
}

/** Whether budget, income and recurring edits apply from the month in view on, or to that month only. */
export function BudgetScopeToggle() {
  const month = useStore((s) => s.ui.month);
  const scope = useStore((s) => s.state.settings.budgetScope);
  return (
    <div className="seg-group" data-tip="Whether budget changes affect later months too" data-help-target="budget-scope">
      <button className={`seg ${scope === 'forward' ? 'on' : ''}`} onClick={() => setSettings({ budgetScope: 'forward' })}>
        From {monthLabel(month, 'short')} on
      </button>
      <button className={`seg ${scope === 'month' ? 'on' : ''}`} onClick={() => setSettings({ budgetScope: 'month' })}>
        {monthLabel(month, 'short')} only
      </button>
    </div>
  );
}
