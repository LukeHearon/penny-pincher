import { useEffect, useState, type CSSProperties } from 'react';
import { useDerived, useMonthSummary } from '../derived';
import { useStore } from '../store';
import type { Bin, Group, Recurring } from '../lib/types';
import { budgetFor } from '../lib/budget';
import { centsToInput, money, parseMoney } from '../lib/money';
import { monthLabel } from '../lib/dates';
import { keyFromEvent, keyLabel, RESERVED_KEYS } from '../lib/keys';
import { autoShade, shadeColor } from '../lib/colors';
import {
  addBin,
  addGroup,
  addRecurring,
  deleteBin,
  deleteGroup,
  deleteRecurring,
  isFixedBin,
  moveBin,
  moveGroup,
  setBudget,
  setFixedBin,
  setSettings,
  updateBin,
  updateGroup,
  updateRecurring,
} from '../actions';

/** Money input that commits on blur/Enter and follows outside changes. */
function MoneyInput({ value, onCommit, className = '' }: { value: number; onCommit: (c: number) => void; className?: string }) {
  const [text, setText] = useState(centsToInput(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(centsToInput(value));
  }, [value, focused]);
  const commitText = () => {
    const c = parseMoney(text);
    if (c !== null && c !== value) onCommit(Math.abs(c));
    else setText(centsToInput(value));
  };
  return (
    <input
      className={`money-input ${className}`}
      inputMode="decimal"
      value={text}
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
          setText(centsToInput(value));
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function HotkeyInput({ value, onChange }: { value?: string; onChange: (k: string | undefined) => void }) {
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

export function BudgetView() {
  const month = useStore((s) => s.ui.month);
  const { state, colors } = useDerived();
  const summary = useMonthSummary(month);
  const stats = new Map(summary.stats.map((s) => [s.bin.id, s]));
  const scope = state.settings.budgetScope;

  return (
    <div className="page budget">
      <div className="toolbar">
        <h2>Budget · {monthLabel(month)}</h2>
        <span className="grow" />
        <div className="seg-group" data-tip="Whether budget changes affect later months too">
          <button className={`seg ${scope === 'forward' ? 'on' : ''}`} onClick={() => setSettings({ budgetScope: 'forward' })}>
            From {monthLabel(month, 'short')} on
          </button>
          <button className={`seg ${scope === 'month' ? 'on' : ''}`} onClick={() => setSettings({ budgetScope: 'month' })}>
            {monthLabel(month, 'short')} only
          </button>
        </div>
      </div>

      <div className="budget-groups">
        {state.groups.map((g, gi) => (
          <GroupBlock
            key={g.id}
            g={g}
            first={gi === 0}
            last={gi === state.groups.length - 1}
            bins={state.bins.filter((b) => b.groupId === g.id && !b.archived)}
            groups={state.groups}
            colors={colors}
            month={month}
            stats={stats}
          />
        ))}
      </div>
      <div className="budget-foot">
        <button className="btn" onClick={() => addGroup()}>
          + Category
        </button>
        <span className="grow" />
        <span className="muted">Total</span>
        <strong>{money(summary.budget)}</strong>
      </div>

      <RecurringList month={month} />
    </div>
  );
}

function GroupBlock({
  g,
  first,
  last,
  bins,
  groups,
  colors,
  month,
  stats,
}: {
  g: Group;
  first: boolean;
  last: boolean;
  bins: Bin[];
  groups: Group[];
  colors: Map<string, string>;
  month: string;
  stats: Map<string, { spent: number }>;
}) {
  const state = useStore((s) => s.state);
  const total = bins.reduce((a, b) => a + (b.kind === 'spend' ? budgetFor(state, b, month) : 0), 0);
  return (
    <section className="bgroup" style={{ '--g': g.color } as CSSProperties}>
      <div className="bgroup-head">
        <input type="color" className="swatch" value={g.color} onChange={(e) => updateGroup(g.id, { color: e.target.value })} data-tip="Category color" />
        <input className="bgroup-name" value={g.name} onChange={(e) => updateGroup(g.id, { name: e.target.value })} />
        <span className="grow" />
        <span className="muted">{money(total)}</span>
        <button className="icon-btn" disabled={first} onClick={() => moveGroup(g.id, -1)} data-tip="Move up">
          ↑
        </button>
        <button className="icon-btn" disabled={last} onClick={() => moveGroup(g.id, 1)} data-tip="Move down">
          ↓
        </button>
        <button className="icon-btn" onClick={() => addBin(g.id)} data-tip="Add a bin">
          +
        </button>
        <button className="icon-btn" disabled={bins.length > 0} onClick={() => deleteGroup(g.id)} data-tip={bins.length ? 'Remove its bins first' : 'Delete category'}>
          ×
        </button>
      </div>
      {bins.map((b, i) => (
        <BinRow key={b.id} b={b} i={i} n={bins.length} color={colors.get(b.id) ?? g.color} base={g.color} groups={groups} month={month} spent={stats.get(b.id)?.spent ?? 0} />
      ))}
    </section>
  );
}

function BinRow({ b, i, n, color, base, groups, month, spent }: { b: Bin; i: number; n: number; color: string; base: string; groups: Group[]; month: string; spent: number }) {
  const state = useStore((s) => s.state);
  const fixed = isFixedBin(state, b.id);
  const shade = b.shade ?? autoShade(i, n);
  return (
    <div className="brow">
      <span className="brow-swatch" style={{ background: color }} />
      <input className="brow-icon" value={b.icon ?? ''} onChange={(e) => updateBin(b.id, { icon: [...e.target.value].slice(-2).join('') })} data-tip="Icon (an emoji)" />
      <input className="brow-name" value={b.name} onChange={(e) => updateBin(b.id, { name: e.target.value })} />
      <input
        type="range"
        className="shade"
        min={-1}
        max={1}
        step={0.05}
        value={shade}
        style={{ '--lo': shadeColor(base, -1), '--hi': shadeColor(base, 1), '--mid': base } as CSSProperties}
        onChange={(e) => updateBin(b.id, { shade: Number(e.target.value) })}
        onDoubleClick={() => updateBin(b.id, { shade: undefined })}
        data-tip="Shade (double-click for automatic)"
      />
      <HotkeyInput value={b.hotkey} onChange={(hotkey) => updateBin(b.id, { hotkey })} />
      <div className="brow-budget">
        <MoneyInput value={budgetFor(state, b, month)} onCommit={(c) => setBudget(b.id, month, c)} />
        <span className="brow-spent muted" data-tip={`Spent in ${monthLabel(month)}`}>
          {money(spent, { round: true })}
        </span>
      </div>
      <button className={`toggle-chip ${fixed ? 'on' : ''}`} onClick={() => setFixedBin(b.id, !fixed, month)} data-tip="Always fully spent: counts the whole budget as paid every month (rent, subscriptions…)">
        ↻ Fixed
      </button>
      <button
        className={`toggle-chip ${b.kind === 'ignore' ? 'on' : ''}`}
        onClick={() => updateBin(b.id, { kind: b.kind === 'ignore' ? 'spend' : 'ignore' })}
        data-tip="Track but don't count toward the budget (e.g. reimbursable expenses)"
      >
        Off-budget
      </button>
      <select className="brow-group" value={b.groupId} onChange={(e) => updateBin(b.id, { groupId: e.target.value })} data-tip="Category">
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      <button className="icon-btn" disabled={i === 0} onClick={() => moveBin(b.id, -1)}>
        ↑
      </button>
      <button className="icon-btn" disabled={i === n - 1} onClick={() => moveBin(b.id, 1)}>
        ↓
      </button>
      <button className="icon-btn" onClick={() => deleteBin(b.id)} data-tip="Delete bin (its transactions go back to the queue)">
        ×
      </button>
    </div>
  );
}

function RecurringList({ month }: { month: string }) {
  const state = useStore((s) => s.state);
  const items = state.recurring.filter((r) => !r.followBudget);
  const add = () =>
    addRecurring({ description: 'Rent', amount: 0, binId: state.bins.find((b) => !b.archived)?.id ?? '', startMonth: month, day: 1 });
  return (
    <section className="recurring">
      <div className="section-head">
        <h3>Recurring</h3>
        <span className="grow" />
        <button className="btn small" onClick={add}>
          + Recurring
        </button>
      </div>
      {items.length === 0 && <div className="muted">Monthly payments that never show up on a statement.</div>}
      {items.map((r) => (
        <RecurringRow key={r.id} r={r} />
      ))}
    </section>
  );
}

function RecurringRow({ r }: { r: Recurring }) {
  const state = useStore((s) => s.state);
  return (
    <div className="rrow">
      <input className="rrow-desc" value={r.description} onChange={(e) => updateRecurring(r.id, { description: e.target.value })} />
      <MoneyInput value={r.amount} onCommit={(amount) => updateRecurring(r.id, { amount })} />
      <select value={r.binId} onChange={(e) => updateRecurring(r.id, { binId: e.target.value })}>
        {state.bins
          .filter((b) => !b.archived)
          .map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
      </select>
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
      <button className="icon-btn" onClick={() => deleteRecurring(r.id)} data-tip="Delete (removes it from every month)">
        ×
      </button>
    </div>
  );
}
