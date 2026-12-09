import '../styles/statements.css';
import { useMemo, useState } from 'react';
import { useStore, openModal, setMonth, setView } from '../store';
import { getBase, useTxns } from '../derived';
import { allFormats, type FileReport } from '../lib/derive';
import { monthLabel, monthRange } from '../lib/dates';
import { removeStatement, statementRemovalImpact, refreshStatements, deleteFormat, setFileFormat } from '../actions';
import { budgetDir } from '../budgets';
import { ask } from '../lib/dialogs';

interface Count {
  total: number;
  unsorted: number;
}
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const UNRECOGNIZED = '\u0000unrecognized';

const bump = (m: Map<string, Count>, key: string, unsorted: boolean) => {
  const c = m.get(key) ?? { total: 0, unsorted: 0 };
  c.total++;
  if (unsorted) c.unsorted++;
  m.set(key, c);
};

const span = (months: string[]) =>
  months.length === 0 ? '' : months.length === 1 ? monthLabel(months[0], 'short') : `${monthLabel(months[0], 'short')} – ${monthLabel(months[months.length - 1], 'short')}`;

export function StatementsView() {
  const statements = useStore((s) => s.statements);
  const state = useStore((s) => s.state);
  const txns = useTxns();
  const { reports } = getBase({ statements, state });
  const [query, setQuery] = useState('');

  const { fileCounts, monthCounts } = useMemo(() => {
    const fileCounts = new Map<string, Count>();
    const monthCounts = new Map<string, Count>(); // key: account|month
    for (const t of txns) {
      if (!t.file) continue;
      const un = !t.binId;
      bump(fileCounts, t.file, un);
      bump(monthCounts, `${t.account ?? ''}|${t.date.slice(0, 7)}`, un);
    }
    return { fileCounts, monthCounts };
  }, [txns]);

  const groups = useMemo(() => {
    const map = new Map<string, FileReport[]>();
    for (const r of reports) {
      const key = r.format ? (r.account ?? r.format.name) : UNRECOGNIZED;
      map.set(key, [...(map.get(key) ?? []), r]);
    }
    const keys = [...map.keys()].sort((a, b) => (a === UNRECOGNIZED ? -1 : b === UNRECOGNIZED ? 1 : a.localeCompare(b)));
    return keys.map((k) => [k, map.get(k)!] as const);
  }, [reports]);

  const q = query.trim().toLowerCase();
  const matches = (r: FileReport, account: string) => {
    if (!q) return true;
    const meta = state.files[r.name];
    return [r.name, meta?.originalName, account, r.format?.name].some((x) => x?.toLowerCase().includes(q));
  };
  const shown = groups.filter(([k, rs]) => !q || rs.some((r) => matches(r, k === UNRECOGNIZED ? '' : k)));
  const cardCount = groups.filter(([k]) => k !== UNRECOGNIZED).length;

  if (reports.length === 0) {
    return (
      <div className="page st-page">
        <div className="st-empty">
          <h2>No statements yet</h2>
          <p className="muted">Import a credit card CSV to start sorting transactions.</p>
          <button className="btn" onClick={() => openModal({ kind: 'import' })}>
            Import statements…
          </button>
        </div>
      </div>
    );
  }

  const onDisk = useStore((s) => s.platform?.kind !== 'browser');
  return (
    <div className="page st-page">
      <div className="toolbar st-toolbar">
        <h2>Statements</h2>
        <span className="muted">
          {reports.length} file{reports.length === 1 ? '' : 's'} · {cardCount} card{cardCount === 1 ? '' : 's'}
        </span>
        <span className="muted mono st-path" data-tip="Add, edit or remove CSVs here; the app re-reads them when you come back to it.">
          {onDisk ? `${budgetDir()}/statements` : 'Stored in this browser'}
        </span>
        <span className="grow" />
        <input className="search" placeholder="Search files, cards, formats" value={query} onChange={(e) => setQuery(e.target.value)} />
        {onDisk && (
          <button className="btn" onClick={() => void refreshStatements(false)}>
            Rescan
          </button>
        )}
        <button className="btn" onClick={() => openModal({ kind: 'import' })}>
          Import…
        </button>
      </div>

      {shown.length === 0 && <div className="muted st-none">No files match “{query}”.</div>}
      {shown.map(([key, rs], i) => (
        <CardSection
          key={key}
          index={i}
          account={key === UNRECOGNIZED ? null : key}
          reports={rs}
          query={q}
          matches={matches}
          fileCounts={fileCounts}
          monthCounts={monthCounts}
        />
      ))}

      <SavedFormats />
    </div>
  );
}

function CardSection({
  account,
  reports,
  index,
  query,
  matches,
  fileCounts,
  monthCounts,
}: {
  account: string | null;
  reports: FileReport[];
  index: number;
  query: string;
  matches: (r: FileReport, account: string) => boolean;
  fileCounts: Map<string, Count>;
  monthCounts: Map<string, Count>;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [openYears, setOpenYears] = useState<Record<string, boolean>>({});

  const info = useMemo(() => {
    const cover = new Map<string, number>();
    for (const r of reports) for (const m of r.months) cover.set(m, (cover.get(m) ?? 0) + 1);
    const all = [...cover.keys()].sort();
    const first = all[0];
    const last = all[all.length - 1];
    const years = first ? [...new Set(monthRange(first, last).map((m) => m.slice(0, 4)))].sort().reverse() : [];
    let total = 0;
    let unsorted = 0;
    for (const r of reports) {
      const c = fileCounts.get(r.name);
      if (c) {
        total += c.total;
        unsorted += c.unsorted;
      }
    }
    return { cover, first, last, years, total, unsorted };
  }, [reports, fileCounts]);

  const visible = reports.filter((r) => matches(r, account ?? '') && (!picked || r.months.includes(picked)));
  const byYear = new Map<string, FileReport[]>();
  for (const r of visible) {
    const y = (r.months[r.months.length - 1] ?? '----').slice(0, 4);
    byYear.set(y, [...(byYear.get(y) ?? []), r]);
  }
  const yearKeys = [...byYear.keys()].sort().reverse();
  const forceOpen = !!picked || !!query;
  const isOpen = (y: string) => forceOpen || (openYears[y] ?? y === yearKeys[0]);
  const formatName = reports.find((r) => r.format)?.format?.name;

  return (
    <section className="st-card" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
      <div className="st-card-head">
        <h3>{account ?? 'Unrecognized'}</h3>
        {account === null ? (
          <span className="warn">These files don't match a known format. Pick one for each file below.</span>
        ) : (
          <>
            {formatName && <span className="chip">{formatName}</span>}
            <span className="muted">{span([info.first, info.last].filter(Boolean) as string[])}</span>
          </>
        )}
        <span className="grow" />
        <span className="muted">
          {reports.length} file{reports.length === 1 ? '' : 's'}
        </span>
        {account !== null && (
          <span className="st-progress" data-tip={`${info.total - info.unsorted} of ${info.total} transactions sorted`}>
            <span className="st-bar">
              <span style={{ width: info.total ? `${((info.total - info.unsorted) / info.total) * 100}%` : '0%' }} />
            </span>
            <span className="mono">
              {info.total - info.unsorted}/{info.total}
            </span>
          </span>
        )}
      </div>

      {account !== null && info.first && (
        <div className="st-cal">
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
                    style={{ animationDelay: `${(i % 12) * 12}ms` }}
                    disabled={n === 0}
                    onClick={() => setPicked(picked === m ? null : m)}
                    data-tip={
                      n === 0
                        ? `${monthLabel(m)}: no statement (gap)`
                        : `${monthLabel(m)}: ${n} file${n === 1 ? '' : 's'}, ${c ? `${c.total - c.unsorted}/${c.total} sorted` : 'no transactions'}`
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
          <div className="st-cal-legend muted">
            <span className="st-key ok" /> covered <span className="st-key gap" /> gap <b className="st-unsorted">3</b> unsorted
            {picked && (
              <span className="st-picked">
                Showing {monthLabel(picked)}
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
                  Clear
                </button>
              </span>
            )}
          </div>
        </div>
      )}

      <div className="st-years">
        {visible.length === 0 && <div className="muted st-none">No files.</div>}
        {yearKeys.map((y) => {
          const rs = byYear.get(y)!;
          const open = isOpen(y);
          return (
            <div key={y} className={`st-year ${open ? 'open' : ''}`}>
              <button className="st-year-head" onClick={() => setOpenYears({ ...openYears, [y]: !open })} aria-expanded={open}>
                <span className="st-caret">▸</span>
                <span className="mono">{y === '----' ? 'No dates' : y}</span>
                <span className="muted">
                  {rs.length} file{rs.length === 1 ? '' : 's'}
                </span>
              </button>
              <div className="st-year-body">
                <div className="st-year-inner">
                  {rs.slice().sort((a, b) => (b.months[b.months.length - 1] ?? '').localeCompare(a.months[a.months.length - 1] ?? '') || b.name.localeCompare(a.name)).map((r) => (
                    <FileRow key={r.name} r={r} count={fileCounts.get(r.name)} />
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function FileRow({ r, count }: { r: FileReport; count?: Count }) {
  const state = useStore((s) => s.state);
  const meta = state.files[r.name];
  const formats = allFormats(state);
  const imported = meta?.importedAt ? new Date(meta.importedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  return (
    <div className="st-file">
      <button className="st-file-name st-file-open" data-tip={`${r.name}\nClick to see its transactions`} onClick={() => openModal({ kind: 'statement', file: r.name })}>
        {meta?.originalName ?? r.name}
      </button>
      <div className="muted st-file-months">{span(r.months) || 'no dates'}</div>
      <div className="st-file-rows" data-tip={`${r.rows} rows, ${r.unique} not in any earlier file`}>
        {r.unique}
        <span className="muted">/{r.rows}</span>
      </div>
      <div className="st-file-sorted muted" data-tip="sorted / transactions from this file">
        {count ? `${count.total - count.unsorted}/${count.total}` : ''}
      </div>
      <div className="st-file-err">
        {r.errors.length > 0 && (
          <span className="warn" data-tip={`${r.errors.length} rows couldn't be read:\n${r.errors.slice(0, 3).map((e) => `row ${e.row}: ${e.message}`).join('\n')}`}>
            ! {r.errors.length}
          </span>
        )}
      </div>
      <div className="muted st-file-date">{imported}</div>
      <select value={meta?.formatId ?? r.format?.id ?? ''} onChange={(e) => setFileFormat(r.name, e.target.value)} aria-label="Format">
        {!r.format && !meta?.formatId && <option value="">Choose format…</option>}
        {formats.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      <button
        className="icon-btn"
        data-tip="Remove file"
        onClick={() => {
          const label = meta?.originalName ?? r.name;
          const { ids, kept } = statementRemovalImpact(r.name);
          const msg = ids.length
            ? `Remove ${label}?\n\n${ids.length} transaction${ids.length === 1 ? ' is' : 's are'} only in this file and will be permanently deleted` +
              (kept ? `, including how ${kept} of them ${kept === 1 ? 'was' : 'were'} sorted, edited or split.` : '.') +
              ' Importing the file again brings them back unsorted.'
            : `Remove ${label}? Every transaction in it is also in another file, so nothing is deleted.`;
          void ask(msg).then((ok) => {
            if (ok) void removeStatement(r.name);
          });
        }}
      >
        ×
      </button>
    </div>
  );
}

function SavedFormats() {
  const state = useStore((s) => s.state);
  if (state.formats.length === 0) return null;
  return (
    <section className="st-card st-formats">
      <div className="st-card-head">
        <h3>Saved formats</h3>
      </div>
      {state.formats.map((f) => {
        const used = Object.values(state.files).some((m) => m.formatId === f.id);
        return (
          <div key={f.id} className="st-file st-format-row">
            <div className="st-file-name">{f.name}</div>
            <div className="muted">{f.match.join(' · ')}</div>
            <button className="icon-btn" disabled={used} data-tip={used ? 'In use by a statement file' : 'Delete format'} onClick={() => deleteFormat(f.id)}>
              ×
            </button>
          </div>
        );
      })}
    </section>
  );
}
