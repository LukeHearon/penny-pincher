import '../styles/statements.css';
import { useMemo, useState } from 'react';
import { useStore, openModal, setMonth, setView } from '../store';
import { getBase, useTxns } from '../derived';
import type { FileReport } from '../lib/derive';
import { countTxns, coverage, groupByCard, UNRECOGNIZED, type Count } from '../lib/coverage';
import { monthLabel } from '../lib/dates';
import { byNewest, FileRow, ImportToCard, span } from './StatementsView';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** One row of boxes per year and card: which months the card's statement files cover. */
export function CalendarView() {
  const statements = useStore((s) => s.statements);
  const state = useStore((s) => s.state);
  const txns = useTxns();
  const { reports } = getBase({ statements, state });
  const { fileCounts, monthCounts } = useMemo(() => countTxns(txns), [txns]);
  const cards = useMemo(() => groupByCard(reports).filter(([k]) => k !== UNRECOGNIZED), [reports]);

  if (cards.length === 0) {
    return (
      <div className="page st-page">
        <div className="st-empty">
          <h2>No statements yet</h2>
          <p className="muted">Import a credit card CSV to see which months it covers.</p>
          <button className="btn" onClick={() => openModal({ kind: 'import' })}>
            Import statements…
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page st-page">
      <div className="toolbar st-toolbar">
        <h2>Calendar</h2>
        <span className="muted">Which months each card’s statements cover. Click a month to see its files.</span>
      </div>
      <div className="st-cal-legend muted" data-help-target="calendar-legend">
        <span>
          <span className="st-key ok" /> a statement covers the month
        </span>
        <span>
          <span className="st-key gap" /> no statement for the month (missing)
        </span>
        <span>
          <b className="st-unsorted">3</b> receipts still to sort
        </span>
        <span>
          <em className="st-overlap">×2</em> in 2 files
        </span>
      </div>
      {cards.map(([account, rs], i) => (
        <CardCalendar key={account} index={i} account={account} reports={rs} fileCounts={fileCounts} monthCounts={monthCounts} />
      ))}
    </div>
  );
}

function CardCalendar({
  account,
  reports,
  index,
  fileCounts,
  monthCounts,
}: {
  account: string;
  reports: FileReport[];
  index: number;
  fileCounts: Map<string, Count>;
  monthCounts: Map<string, Count>;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const info = useMemo(() => coverage(reports), [reports]);
  const files = picked ? reports.filter((r) => r.months.includes(picked)).sort(byNewest) : [];

  return (
    <section className="st-card" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
      <div className="st-card-head">
        <h3>{account}</h3>
        <span className="muted">{span([info.first, info.last].filter(Boolean) as string[])}</span>
        {info.gaps.length > 0 && (
          <span className="warn" data-tip={info.gaps.map((m) => monthLabel(m)).join('\n')}>
            {info.gaps.length} month{info.gaps.length === 1 ? '' : 's'} missing
          </span>
        )}
        <span className="grow" />
        <ImportToCard account={account} />
      </div>

      {info.first && (
        <div className="st-cal" data-help-target="calendar-grid">
          {info.years.map((y) => (
            <div key={y} className="st-cal-row">
              <span className="st-cal-year mono">{y}</span>
              {MONTH_NAMES.map((name, i) => {
                const m = `${y}-${String(i + 1).padStart(2, '0')}`;
                if (m < info.first! || m > info.last!) return <span key={m} className="st-cell off" />;
                const n = info.cover.get(m) ?? 0;
                const c = monthCounts.get(`${account}|${m}`);
                const cls = n === 0 ? 'gap' : n > 1 ? 'multi' : 'ok';
                return (
                  <button
                    key={m}
                    className={`st-cell ${cls} ${picked === m ? 'picked' : ''}`}
                    style={{ animationDelay: `${i * 12}ms` }}
                    disabled={n === 0}
                    onClick={() => setPicked(picked === m ? null : m)}
                    data-tip={
                      n === 0
                        ? `${monthLabel(m)}: no statement covers this month`
                        : `${monthLabel(m)}: in ${n} file${n === 1 ? '' : 's'}, ${c ? `${c.total - c.unsorted} of ${c.total} receipts sorted` : 'no transactions'}`
                    }
                  >
                    <span>{name}</span>
                    {n > 1 && <em className="st-overlap">×{n}</em>}
                    {!!c?.unsorted && <b className="st-unsorted">{c.unsorted}</b>}
                    {n === 0 && <i>?</i>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {picked && (
        <div className="st-picked-files">
          <div className="st-picked">
            <strong>{monthLabel(picked)}</strong>
            <span className="muted">
              {files.length} file{files.length === 1 ? '' : 's'}
            </span>
            <span className="grow" />
            <button
              className="btn small"
              onClick={() => {
                setMonth(picked);
                setView('sort');
              }}
            >
              Sort this month
            </button>
            <button className="btn small" onClick={() => setPicked(null)}>
              Close
            </button>
          </div>
          {files.map((r) => (
            <FileRow key={r.name} r={r} count={fileCounts.get(r.name)} />
          ))}
        </div>
      )}
    </section>
  );
}
