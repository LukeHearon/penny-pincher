import { useEffect, useRef, useState } from 'react';
import { useStore, setView, openModal, setMonth, type View } from '../store';
import { addMonths, currentMonth, monthLabel } from '../lib/dates';
import { useDerived } from '../derived';
import { Logo } from './Logo';
import { backend } from '../lib/backend';

const TABS: { id: View; label: string }[] = [
  { id: 'sort', label: 'Sort' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'budget', label: 'Budget' },
  { id: 'rules', label: 'Rules' },
];

export function Header() {
  const view = useStore((s) => s.ui.view);
  const month = useStore((s) => s.ui.month);
  const save = useStore((s) => s.ui.save);
  const { unsortedByMonth } = useDerived();
  const unsorted = [...unsortedByMonth.values()].reduce((a, b) => a + b, 0);

  return (
    <header className="header">
      <div className="brand">
        <Logo size={24} />
        <span>Penny Pincher</span>
        <span
          className={`save-dot ${save}`}
          data-tip={
            save === 'error'
              ? "Couldn't save — is the server running?"
              : backend.kind === 'server'
                ? `${save === 'saving' ? 'Saving…' : 'Saved'}\n${backend.dataDir ?? 'data/'}`
                : 'Saved in this browser (server not running)'
          }
        />
      </div>
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${view === t.id ? 'active' : ''}`} onClick={() => setView(t.id)}>
            {t.label}
            {t.id === 'sort' && unsorted > 0 && <span className="tab-count">{unsorted}</span>}
          </button>
        ))}
      </nav>
      <MonthPicker month={month} />
      <div className="header-actions">
        <button className="btn" onClick={() => openModal({ kind: 'import' })} data-tip="Import statements (⌘O)">
          Import
        </button>
        <button className="icon-btn" onClick={() => openModal({ kind: 'txn' })} data-tip="New transaction (N)">
          +
        </button>
        <button className="icon-btn" onClick={() => openModal({ kind: 'data' })} data-tip="Statements, backup & settings">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
            <path
              fill="currentColor"
              d="M6.6 1h2.8l.4 2 1.3.7 1.9-.8 1.4 2.4-1.5 1.4v1.5l1.5 1.3-1.4 2.5-1.9-.8-1.3.7-.4 2.1H6.6l-.4-2.1-1.3-.7-1.9.8-1.4-2.5L3.1 8.6V7.1L1.6 5.7 3 3.3l1.9.8 1.3-.7zM8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z"
            />
          </svg>
        </button>
        <button className="icon-btn" onClick={() => openModal({ kind: 'help' })} data-tip="Shortcuts & tips (?)">
          ?
        </button>
      </div>
    </header>
  );
}

function MonthPicker({ month }: { month: string }) {
  const [open, setOpen] = useState(false);
  const { months, unsortedByMonth, countByMonth } = useDerived();
  const ref = useRef<HTMLDivElement>(null);
  const cur = currentMonth();

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  const list = [...new Set([cur, ...months])].sort().reverse();
  const go = (m: string) => {
    setMonth(m);
    setOpen(false);
  };

  return (
    <div className="month-picker" ref={ref}>
      <button className="icon-btn" onClick={() => go(addMonths(month, -1))} data-tip="Previous month  [">
        ‹
      </button>
      <button className={`month-label ${month === cur ? 'now' : ''}`} onClick={() => setOpen((o) => !o)}>
        {monthLabel(month)}
      </button>
      <button className="icon-btn" onClick={() => go(addMonths(month, 1))} data-tip="Next month  ]">
        ›
      </button>
      {open && (
        <div className="month-menu">
          {list.map((m) => (
            <button key={m} className={`mm-item ${m === month ? 'sel' : ''}`} onClick={() => go(m)}>
              <span>
                {monthLabel(m)}
                {m === cur && <span className="mm-now" />}
              </span>
              <span className="mm-meta">
                {(unsortedByMonth.get(m) ?? 0) > 0 && <span className="badge">{unsortedByMonth.get(m)}</span>}
                <span className="muted">{countByMonth.get(m) ?? ''}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
