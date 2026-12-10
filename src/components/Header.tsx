import { useEffect, useRef, useState } from 'react';
import { useStore, setView, openModal, setMonth, toggleGuide, type View } from '../store';
import { addMonths, currentMonth, monthLabel } from '../lib/dates';
import { useDerived } from '../derived';
import { Logo } from './Logo';
import { MonthBrowser } from './MonthBrowser';
import { openMenu } from './overlays';
import { openBudget, showSetup } from '../budgets';
import { budgetDir } from '../budgets';

const TABS: { id: View; label: string }[] = [
  { id: 'sort', label: 'Sort' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'statements', label: 'Statements' },
  { id: 'budget', label: 'Budget' },
  { id: 'rules', label: 'Rules' },
];

export function Header() {
  const view = useStore((s) => s.ui.view);
  const month = useStore((s) => s.ui.month);
  const save = useStore((s) => s.ui.save);
  const kind = useStore((s) => s.platform?.kind);
  const readOnly = useStore((s) => s.readOnly);
  const guideOpen = useStore((s) => !!s.ui.guide);
  const { unsortedByMonth } = useDerived();
  const unsorted = [...unsortedByMonth.values()].reduce((a, b) => a + b, 0);
  const tabsRef = useRef<HTMLElement>(null);
  // On a narrow window the tab strip scrolls: keep the open tab in view.
  useEffect(() => {
    tabsRef.current?.querySelector('.tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [view]);

  return (
    <header className="header">
      <div className="brand">
        <Logo size={24} />
        <BudgetSwitcher />
        <span
          data-help-target="save-status"
          className={`save-dot ${readOnly ? 'error' : save}`}
          data-tip={
            readOnly
              ? `Not saving: another computer saved this budget with ${readOnly} of the app. Update to keep working.`
              : save === 'error'
              ? kind === 'server'
                ? "Couldn't save — is the server running?"
                : "Couldn't save — is the data folder still there?"
              : kind !== 'browser'
                ? `${save === 'saving' ? 'Saving…' : 'Saved'}\n${budgetDir()}`
                : 'Saved in this browser (server not running)'
          }
        />
      </div>
      <nav ref={tabsRef} className="tabs">
        {TABS.map((t) => (
          <button key={t.id} data-help-target={`tab-${t.id}`} className={`tab ${view === t.id ? 'active' : ''}`} onClick={() => setView(t.id)}>
            {t.label}
            {t.id === 'sort' && unsorted > 0 && <span className="tab-count">{unsorted}</span>}
          </button>
        ))}
      </nav>
      {/* In the Sort view the month is the calendar on the wall. */}
      {view !== 'sort' && <MonthPicker month={month} />}
      <div className="header-actions">
        <button className="btn" onClick={() => openModal({ kind: 'import' })} data-tip="Import statements (⌘O)" data-help-target="import">
          Import
        </button>
        <button className="icon-btn" onClick={() => openModal({ kind: 'txn' })} data-tip="New transaction (N)" data-help-target="new-txn">
          +
        </button>
        <button className="icon-btn" onClick={() => openModal({ kind: 'data' })} data-tip="Backup & settings" data-help-target="settings">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
            <path
              fill="currentColor"
              d="M6.6 1h2.8l.4 2 1.3.7 1.9-.8 1.4 2.4-1.5 1.4v1.5l1.5 1.3-1.4 2.5-1.9-.8-1.3.7-.4 2.1H6.6l-.4-2.1-1.3-.7-1.9.8-1.4-2.5L3.1 8.6V7.1L1.6 5.7 3 3.3l1.9.8 1.3-.7zM8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"
            />
          </svg>
        </button>
        <button className={`icon-btn ${guideOpen ? 'on' : ''}`} onClick={toggleGuide} data-tip="Guide (?)" data-help-target="guide-button">
          ?
        </button>
      </div>
    </header>
  );
}

export function MonthPicker({ month }: { month: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const cur = currentMonth();
  const dir = useStore((s) => s.ui.monthDir);
  return (
    <div className="month-picker" data-help-target="month-picker">
      <button className="icon-btn" onClick={() => setMonth(addMonths(month, -1))} data-tip="Previous month  [">
        ‹
      </button>
      <button
        className={`month-label ${month === cur ? 'now' : ''} ${anchor ? 'open' : ''}`}
        onClick={(e) => setAnchor((a) => (a ? null : (e.currentTarget as HTMLElement).getBoundingClientRect()))}
        data-tip="Browse months"
      >
        <span key={month} className={`ml-text ${dir > 0 ? 'fwd' : 'back'}`}>
          {monthLabel(month)}
        </span>
      </button>
      <button className="icon-btn" onClick={() => setMonth(addMonths(month, 1))} data-tip="Next month  ]">
        ›
      </button>
      {anchor && <MonthBrowser anchor={anchor} onClose={() => setAnchor(null)} />}
    </div>
  );
}

/** Budget name; click to switch budgets or start a new one. */
function BudgetSwitcher() {
  const name = useStore((s) => s.state.name);
  const budgets = useStore((s) => s.budgets);
  const current = useStore((s) => s.budgetId);
  return (
    <button
      className="budget-switch"
      data-help-target="budget-switcher"
      onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        openMenu({ clientX: r.left, clientY: r.bottom + 6 }, [
          ...budgets.map((b) => ({
            label: b.id === current ? name : b.name,
            checked: b.id === current,
            run: () => b.id !== current && void openBudget(b.id),
          })),
          { separator: true, label: '' },
          { label: 'New budget…', run: () => showSetup(true) },
        ]);
      }}
    >
      <span key={current} className="bs-name">{name}</span>
      <span className="bs-caret">▾</span>
    </button>
  );
}
