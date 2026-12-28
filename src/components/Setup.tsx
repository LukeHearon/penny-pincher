import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useStore } from '../store';
import { JoinSync } from './Sharing';
import { Logo } from './Logo';
import { Tween } from './Scoreboard';
import { createBudget, showSetup } from '../budgets';
import { money, parseMoney, centsToInput } from '../lib/money';
import { monthLabel } from '../lib/dates';
import { uid } from '../lib/id';
import { GROUP_COLORS } from '../lib/defaults';
import { BUILTIN_FORMATS, KNOWN_CATEGORIES } from '../lib/formats';
import { cardLabel } from '../lib/types';
import {
  allBins,
  blankGroups,
  buildState,
  emptyDraft,
  guessCategories,
  incomeTotal,
  itemsTotal,
  plannedTotal,
  starterGroups,
  type Draft,
  type DraftBin,
  type DraftGroup,
} from '../lib/setup';

const STEPS = ['Budget', 'Income', 'Cards', 'Bins', 'Categories', 'Review'] as const;

/** Full-screen guide that collects what a new budget needs, then creates it. */
export function Setup() {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [busy, setBusy] = useState(false);
  const canCancel = useStore((s) => s.budgets.length > 0 && !!s.budgetId);
  const first = useStore((s) => s.budgets.length === 0);

  const go = (n: number) => {
    if (n < 0 || n >= STEPS.length) return;
    setDir(n > step ? 1 : -1);
    setStep(n);
  };
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const setGroups = (groups: DraftGroup[]) => setDraft((d) => ({ ...d, groups, categories: guessCategories(groups, d.categories) }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && canCancel) showSetup(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canCancel]);

  const create = async () => {
    setBusy(true);
    try {
      await createBudget(buildState(draft));
    } finally {
      setBusy(false);
    }
  };

  const income = incomeTotal(draft);
  const planned = plannedTotal(draft);

  let body: ReactNode = null;
  switch (STEPS[step]) {
    case 'Budget':
      body = (
        <>
          <h1>{first ? 'Set up your budget' : 'New budget'}</h1>
          <p className="setup-lead">
            Each month gets your income, plus whatever was left from last month, plus any extra cash (gifts, sales). You throw card
            transactions into bins to spend it.
          </p>
          <label className="field big">
            <span>Name</span>
            <input autoFocus value={draft.name} onChange={(e) => patch({ name: e.target.value })} placeholder="Our budget" />
          </label>
          <label className="field big">
            <span>First month</span>
            <input type="month" value={draft.startMonth} onChange={(e) => e.target.value && patch({ startMonth: e.target.value })} />
            <small className="muted">Leftovers start rolling over from here. Import statements from this month on.</small>
          </label>
          {first && (
            <div className="setup-join">
              <strong>Syncing with a server?</strong>
              <p className="muted">
                Paste an invite from whoever runs it, or, to join a budget that already syncs, the pairing code from Settings → Sync on a
                computer that has it.
              </p>
              <JoinSync />
            </div>
          )}
        </>
      );
      break;
    case 'Income':
      body = (
        <>
          <h1>Monthly income</h1>
          <p className="setup-lead">Take-home pay per month. You can change it later from any month onward.</p>
          <div className="setup-list">
            {draft.income.map((src, i) => (
              <div className="setup-row" key={src.id} style={{ '--i': i } as CSSProperties}>
                <input
                  className="grow"
                  value={src.name}
                  placeholder="Paycheck"
                  onChange={(e) => patch({ income: draft.income.map((x) => (x.id === src.id ? { ...x, name: e.target.value } : x)) })}
                />
                <Money value={src.amount} onChange={(amount) => patch({ income: draft.income.map((x) => (x.id === src.id ? { ...x, amount } : x)) })} />
                <button className="icon-btn" onClick={() => patch({ income: draft.income.filter((x) => x.id !== src.id) })} aria-label="Remove">
                  ×
                </button>
              </div>
            ))}
          </div>
          <button className="btn" onClick={() => patch({ income: [...draft.income, { id: uid('in-'), name: '', amount: 0 }] })}>
            + Income
          </button>
          <div className="setup-total">
            <span className="muted">Total</span>
            <strong>
              <Tween value={income} format={(v) => money(v)} />
            </strong>
            <span className="muted">/ month</span>
          </div>
        </>
      );
      break;
    case 'Cards':
      body = (
        <>
          <h1>Cards and bank accounts</h1>
          <p className="setup-lead">
            Each one is named by its bank and last 4 digits. That name is part of every transaction's identity, so it stays fixed once you
            import. You can also add more later, when you import.
          </p>
          <div className="setup-list">
            {draft.cards.map((c, i) => (
              <div className="setup-row" key={c.id} style={{ '--i': i } as CSSProperties}>
                <input
                  value={c.bank}
                  placeholder="Bank (Chase, Discover…)"
                  onChange={(e) => patch({ cards: draft.cards.map((x) => (x.id === c.id ? { ...x, bank: e.target.value } : x)) })}
                />
                <input
                  className="last4"
                  value={c.last4}
                  placeholder="1234"
                  maxLength={4}
                  inputMode="numeric"
                  onChange={(e) => patch({ cards: draft.cards.map((x) => (x.id === c.id ? { ...x, last4: e.target.value.replace(/\D/g, '') } : x)) })}
                />
                <select
                  value={c.formatId ?? ''}
                  onChange={(e) => patch({ cards: draft.cards.map((x) => (x.id === c.id ? { ...x, formatId: e.target.value || undefined } : x)) })}
                >
                  <option value="">Other (set up at import)</option>
                  {BUILTIN_FORMATS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <span className="card-chip preview">{c.bank.trim() && c.last4.length === 4 ? cardLabel(c) : '—'}</span>
                <button className="icon-btn" onClick={() => patch({ cards: draft.cards.filter((x) => x.id !== c.id) })} aria-label="Remove">
                  ×
                </button>
              </div>
            ))}
          </div>
          <button
            className="btn"
            onClick={() => {
              const bank = draft.cards.length === 0 ? 'Chase' : draft.cards.length === 1 ? 'Discover' : '';
              const formatId = bank === 'Chase' ? 'builtin-card-a' : bank === 'Discover' ? 'builtin-card-b' : undefined;
              patch({ cards: [...draft.cards, { id: uid('c-'), bank, last4: '', formatId }] });
            }}
          >
            + Card
          </button>
        </>
      );
      break;
    case 'Bins':
      body = (
        <>
          <h1>Bins</h1>
          <p className="setup-lead">
            Bins are where spending goes, grouped into categories. Give each a monthly amount. Use <b>↻ item</b> for things paid every month
            that never show up on a card, like rent paid by Zelle.
          </p>
          <div className="setup-templates">
            <span className="muted">Start from</span>
            <button className="chip" onClick={() => setGroups(starterGroups())}>
              Starter set
            </button>
            <button className="chip" onClick={() => setGroups(blankGroups())}>
              Blank
            </button>
          </div>
          <BinsEditor groups={draft.groups} onChange={setGroups} />
          <PlanBar income={income} planned={planned} />
        </>
      );
      break;
    case 'Categories':
      body = (
        <>
          <h1>Card categories</h1>
          <p className="setup-lead">
            Card companies tag each purchase with a category. Pick a bin for each so new cards arrive with a suggestion. Once you file a vendor
            somewhere twice, the app offers a vendor rule instead. Rules only suggest: you still file every card yourself. Categories not listed here show up on the Rules page when they appear.
          </p>
          <div className="cat-grid">
            {KNOWN_CATEGORIES.map((c, i) => (
              <label key={c} className="cat-row" style={{ '--i': i } as CSSProperties}>
                <span>{c}</span>
                <select
                  value={draft.categories[c] ?? ''}
                  onChange={(e) => patch({ categories: { ...draft.categories, [c]: e.target.value || null } })}
                  className={draft.categories[c] ? '' : 'unset'}
                >
                  <option value="">Ask me</option>
                  {draft.groups.map((g) => (
                    <optgroup key={g.id} label={g.name}>
                      {g.bins.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.icon} {b.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  <option value="trash">Trash (don't count)</option>
                </select>
              </label>
            ))}
          </div>
        </>
      );
      break;
    case 'Review': {
      const items = allBins(draft).flatMap((b) => b.items);
      const cards = draft.cards.filter((c) => c.bank.trim() && c.last4.length === 4);
      body = (
        <>
          <h1>Ready?</h1>
          <div className="review-grid">
            <ReviewCell label="Budget" value={draft.name || 'Budget'} sub={`from ${monthLabel(draft.startMonth)}`} onEdit={() => go(0)} />
            <ReviewCell label="Income" value={money(income)} sub={`${draft.income.length} source${draft.income.length === 1 ? '' : 's'}`} onEdit={() => go(1)} />
            <ReviewCell label="Cards" value={cards.length ? cards.map(cardLabel).join(', ') : 'None yet'} sub={cards.length ? '' : 'Add them when you import'} onEdit={() => go(2)} />
            <ReviewCell
              label="Bins"
              value={`${allBins(draft).length} bins`}
              sub={`${draft.groups.length} categories · ${items.length} recurring item${items.length === 1 ? '' : 's'}`}
              onEdit={() => go(3)}
            />
            <ReviewCell label="Planned" value={money(planned)} sub={income - planned === 0 ? 'every dollar assigned' : `${money(income - planned, { signed: true })} unassigned`} onEdit={() => go(3)} />
            <ReviewCell
              label="Categories"
              value={`${Object.values(draft.categories).filter(Boolean).length} of ${KNOWN_CATEGORIES.length} mapped`}
              sub="the rest ask you"
              onEdit={() => go(4)}
            />
          </div>
        </>
      );
      break;
    }
  }

  return (
    <div className="setup">
      <div className="setup-top">
        <Logo size={26} />
        <div className="setup-steps">
          {STEPS.map((s, i) => (
            <button key={s} className={`setup-step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`} onClick={() => go(i)}>
              <span className="dot">{i < step ? '✓' : i + 1}</span>
              {s}
            </button>
          ))}
        </div>
        {canCancel ? (
          <button className="btn" onClick={() => showSetup(false)}>
            Cancel
          </button>
        ) : (
          <span />
        )}
      </div>
      <div className="setup-stage">
        <div key={step} className={`setup-card ${dir > 0 ? 'fwd' : 'back'}`}>
          {body}
        </div>
      </div>
      <div className="setup-foot">
        <button className="btn" disabled={step === 0} onClick={() => go(step - 1)}>
          Back
        </button>
        <span className="grow" />
        {step < STEPS.length - 1 ? (
          <button className="btn primary" onClick={() => go(step + 1)}>
            {STEPS[step] === 'Cards' && draft.cards.length === 0 ? 'Skip' : 'Next'}
          </button>
        ) : (
          <button className="btn primary big" disabled={busy} onClick={create}>
            Create budget
          </button>
        )}
      </div>
    </div>
  );
}

function ReviewCell({ label, value, sub, onEdit }: { label: string; value: string; sub?: string; onEdit: () => void }) {
  return (
    <button className="review-cell" onClick={onEdit}>
      <label>{label}</label>
      <strong>{value}</strong>
      {sub && <small>{sub}</small>}
    </button>
  );
}

/** Planned vs income, with the gap animating as amounts change. */
function PlanBar({ income, planned }: { income: number; planned: number }) {
  const over = planned > income;
  const pct = income > 0 ? Math.min(1, planned / income) : planned > 0 ? 1 : 0;
  return (
    <div className={`plan-bar ${over ? 'over' : ''}`}>
      <div className="plan-track">
        <span style={{ transform: `scaleX(${pct})` }} />
      </div>
      <div className="plan-text">
        <span>
          Planned <strong><Tween value={planned} format={(v) => money(v, { round: true })} /></strong> of{' '}
          <strong>{money(income, { round: true })}</strong>
        </span>
        <span className={`unassigned ${over ? 'neg' : income === planned ? 'zero' : ''}`}>
          {income === planned ? 'Every dollar assigned' : <><Tween value={income - planned} format={(v) => money(v, { signed: true, round: true })} /> unassigned</>}
        </span>
      </div>
    </div>
  );
}

function BinsEditor({ groups, onChange }: { groups: DraftGroup[]; onChange: (g: DraftGroup[]) => void }) {
  const setGroup = (id: string, p: Partial<DraftGroup>) => onChange(groups.map((g) => (g.id === id ? { ...g, ...p } : g)));
  const setBin = (gid: string, bid: string, p: Partial<DraftBin>) =>
    onChange(groups.map((g) => (g.id === gid ? { ...g, bins: g.bins.map((b) => (b.id === bid ? { ...b, ...p } : b)) } : g)));
  return (
    <div className="bins-editor">
      {groups.map((g) => (
        <section key={g.id} className="be-group" style={{ '--g': g.color } as CSSProperties}>
          <div className="be-head">
            <input type="color" className="swatch" value={g.color} onChange={(e) => setGroup(g.id, { color: e.target.value })} />
            <input className="be-gname" value={g.name} onChange={(e) => setGroup(g.id, { name: e.target.value })} />
            <span className="grow" />
            <span className="muted">{money(g.bins.reduce((a, b) => a + b.amount, 0), { round: true })}</span>
            <button className="icon-btn" onClick={() => setGroup(g.id, { bins: [...g.bins, { id: uid('b-'), name: '', icon: '', amount: 0, items: [] }] })} data-tip="Add a bin">
              +
            </button>
            <button className="icon-btn" onClick={() => onChange(groups.filter((x) => x.id !== g.id))} data-tip="Remove category and its bins">
              ×
            </button>
          </div>
          {g.bins.map((b) => (
            <div key={b.id} className="be-bin">
              <div className="be-row">
                <input className="be-icon" value={b.icon} placeholder="·" onChange={(e) => setBin(g.id, b.id, { icon: [...e.target.value].slice(-2).join('') })} />
                <input className="grow" value={b.name} placeholder="Bin name" onChange={(e) => setBin(g.id, b.id, { name: e.target.value })} />
                <Money value={b.amount} onChange={(amount) => setBin(g.id, b.id, { amount })} />
                <button
                  className={`toggle-chip ${b.rollover === 'keep' ? 'on' : ''}`}
                  onClick={() => setBin(g.id, b.id, { rollover: b.rollover === 'keep' ? undefined : 'keep' })}
                  data-tip="Keep the leftover in this bin each month (it accumulates) instead of sending it to the general surplus"
                >
                  ⤵ keep
                </button>
                <button
                  className={`toggle-chip ${b.saving ? 'on' : ''}`}
                  onClick={() => setBin(g.id, b.id, { saving: !b.saving })}
                  data-tip="Savings: going past the budget is extra saved, never over"
                >
                  savings
                </button>
                <button
                  className="toggle-chip"
                  onClick={() => setBin(g.id, b.id, { items: [...b.items, { id: uid('it-'), name: '', amount: 0 }] })}
                  data-tip="Recurring item: paid every month, never on a card"
                >
                  + ↻ item
                </button>
                <button className="icon-btn" onClick={() => setGroup(g.id, { bins: g.bins.filter((x) => x.id !== b.id) })} aria-label="Remove bin">
                  ×
                </button>
              </div>
              {b.items.map((it) => (
                <div key={it.id} className="be-item">
                  <span className="ritem-mark">↻</span>
                  <input
                    className="grow"
                    value={it.name}
                    placeholder="Rent, phone bill…"
                    onChange={(e) => setBin(g.id, b.id, { items: b.items.map((x) => (x.id === it.id ? { ...x, name: e.target.value } : x)) })}
                  />
                  <Money
                    value={it.amount}
                    onChange={(amount) => {
                      const items = b.items.map((x) => (x.id === it.id ? { ...x, amount } : x));
                      // Keep the bin's budget at least as big as its items.
                      setBin(g.id, b.id, { items, amount: Math.max(b.amount, itemsTotal({ ...b, items })) });
                    }}
                  />
                  <button className="icon-btn" onClick={() => setBin(g.id, b.id, { items: b.items.filter((x) => x.id !== it.id) })} aria-label="Remove item">
                    ×
                  </button>
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}
      <button
        className="btn"
        onClick={() =>
          onChange([...groups, { id: uid('g-'), name: 'New category', color: GROUP_COLORS[groups.length % GROUP_COLORS.length], bins: [{ id: uid('b-'), name: '', icon: '', amount: 0, items: [] }] }])
        }
      >
        + Category
      </button>
    </div>
  );
}

/** Dollar field that keeps what you type and reports cents. */
function Money({ value, onChange }: { value: number; onChange: (c: number) => void }) {
  const [text, setText] = useState(value ? centsToInput(value) : '');
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value ? centsToInput(value) : '');
  }, [value]);
  return (
    <span className="money-field">
      <span>$</span>
      <input
        inputMode="decimal"
        placeholder="0"
        value={text}
        onFocus={(e) => {
          focused.current = true;
          e.target.select();
        }}
        onBlur={() => {
          focused.current = false;
          setText(value ? centsToInput(value) : '');
        }}
        onChange={(e) => {
          setText(e.target.value);
          const c = parseMoney(e.target.value);
          onChange(c === null ? 0 : Math.abs(c));
        }}
      />
    </span>
  );
}
