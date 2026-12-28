import '../styles/statements.css';
import { useMemo, useState } from 'react';
import { useStore, openModal, commit } from '../store';
import { getBase, useTxns } from '../derived';
import { allFormats, type FileReport } from '../lib/derive';
import { countTxns, coverage, fileYear, groupByCard, UNRECOGNIZED, type Count } from '../lib/coverage';
import { cardLabel, type Card } from '../lib/types';
import { monthLabel, shortDate } from '../lib/dates';
import { money } from '../lib/money';
import { checkPayments } from '../lib/bank';
import { removeStatement, statementRemovalImpact, refreshStatements, deleteFormat, setFileFormat, addCard } from '../actions';
import { budgetDir } from '../budgets';
import { ask } from '../lib/dialogs';
import { isApp } from '../lib/backend';

export const span = (months: string[]) =>
  months.length === 0 ? '' : months.length === 1 ? monthLabel(months[0], 'short') : `${monthLabel(months[0], 'short')} – ${monthLabel(months[months.length - 1], 'short')}`;

/** Newest file first. */
export const byNewest = (a: FileReport, b: FileReport) =>
  (b.months[b.months.length - 1] ?? '').localeCompare(a.months[a.months.length - 1] ?? '') || b.name.localeCompare(a.name);

export function StatementsView() {
  const statements = useStore((s) => s.statements);
  const state = useStore((s) => s.state);
  const onDisk = useStore((s) => s.platform?.kind !== 'browser');
  const txns = useTxns();
  const { reports } = getBase({ statements, state });
  const [query, setQuery] = useState('');

  const { fileCounts } = useMemo(() => countTxns(txns), [txns]);
  const groups = useMemo(() => groupByCard(reports), [reports]);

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
          <p className="muted">Import a card or bank account CSV to start sorting transactions.</p>
          <button className="btn" onClick={() => openModal({ kind: 'import' })}>
            Import statements…
          </button>
        </div>
        <CardList />
      </div>
    );
  }

  return (
    <div className="page st-page">
      <div className="toolbar st-toolbar">
        <h2>Statements</h2>
        <span className="muted">
          {reports.length} file{reports.length === 1 ? '' : 's'} · {cardCount} account{cardCount === 1 ? '' : 's'}
        </span>
        <span className="muted mono st-path" data-tip="Add, edit or remove CSVs here; the app re-reads them when you come back to it.">
          {onDisk ? `${budgetDir()}/statements` : 'Stored in this browser'}
        </span>
        <span className="grow" />
        <input className="search" placeholder="Search files, cards, formats" value={query} onChange={(e) => setQuery(e.target.value)} />
        {isApp() && (
          <button className="btn" data-help-target="amazon" data-tip="Write what you bought on your Amazon receipts" onClick={() => openModal({ kind: 'amazon' })}>
            Name Amazon receipts…
          </button>
        )}
        {onDisk && (
          <button className="btn" onClick={() => void refreshStatements(false)}>
            Rescan
          </button>
        )}
      </div>

      {shown.length === 0 && <div className="muted st-none">No files match “{query}”.</div>}
      {shown.map(([key, rs], i) => (
        <CardSection key={key} index={i} account={key === UNRECOGNIZED ? null : key} reports={rs} query={q} matches={matches} fileCounts={fileCounts} />
      ))}

      <PaymentsCheck />
      <CardList />
      <SavedFormats />
    </div>
  );
}

/** Opens the import window for one card: every file picked there is imported to it. */
export function ImportToCard({ account }: { account: string }) {
  return (
    <button className="btn small" data-help-target="card-import" data-tip={`Import statements from ${account}`} onClick={() => openModal({ kind: 'import', account })}>
      Import…
    </button>
  );
}

function CardSection({
  account,
  reports,
  index,
  query,
  matches,
  fileCounts,
}: {
  account: string | null;
  reports: FileReport[];
  index: number;
  query: string;
  matches: (r: FileReport, account: string) => boolean;
  fileCounts: Map<string, Count>;
}) {
  const [openYears, setOpenYears] = useState<Record<string, boolean>>({});

  const info = useMemo(() => {
    const { first, last } = coverage(reports);
    let total = 0;
    let unsorted = 0;
    for (const r of reports) {
      const c = fileCounts.get(r.name);
      if (c) {
        total += c.total;
        unsorted += c.unsorted;
      }
    }
    return { first, last, total, unsorted };
  }, [reports, fileCounts]);

  const visible = reports.filter((r) => matches(r, account ?? ''));
  const byYear = new Map<string, FileReport[]>();
  for (const r of visible) byYear.set(fileYear(r), [...(byYear.get(fileYear(r)) ?? []), r]);
  const yearKeys = [...byYear.keys()].sort().reverse();
  // Years start collapsed; a search opens them so the matches show.
  const isOpen = (y: string) => !!query || !!openYears[y];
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
        {account !== null && <ImportToCard account={account} />}
      </div>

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
                  {rs.slice().sort(byNewest).map((r) => (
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

export function FileRow({ r, count }: { r: FileReport; count?: Count }) {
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

/** Card payments that one statement has and the other should have, but doesn't. Shown once a bank account is imported. */
function PaymentsCheck() {
  const statements = useStore((s) => s.statements);
  const state = useStore((s) => s.state);
  const { base } = getBase({ statements, state });
  const check = useMemo(() => checkPayments(base, state.cards), [base, state.cards]);
  if (!check) return null;
  return (
    <section className="st-card" data-help-target="payments-check">
      <div className="st-card-head">
        <h3>Card payments</h3>
        <span className="muted small">
          {check.matched} found on both the bank’s and the card’s statement
          {check.waiting > 0 && ` · ${check.waiting} waiting for a newer statement`}
        </span>
      </div>
      {check.missing.map((t) => (
        <div key={t.id} className="rrow">
          <span className="mono">{shortDate(t.date)}</span>
          <span className="mono">{money(Math.abs(t.amount))}</span>
          <span>{t.description}</span>
          <span className="grow" />
          <span className="warn">
            {t.bank ? `Left ${t.account}, but isn’t on ${t.payment?.with ? `the ${t.payment.with}` : 'any card'} statement` : `Reached ${t.account} from an account you haven’t imported`}
          </span>
        </div>
      ))}
    </section>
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

/** Saved cards: their layout, an Import button each, and a form to add one. */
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
    <section className="st-card st-cards" data-help-target="cards">
      <div className="st-card-head">
        <h3>Cards and bank accounts</h3>
        <span className="muted small">The name is part of each imported transaction's identity, so it can't change after you import from it.</span>
      </div>
      {state.cards.map((c) => {
        const used = Object.values(state.files).some((f) => f.account === cardLabel(c));
        return (
          <div key={c.id} className="rrow">
            <span className="card-chip">{cardLabel(c)}</span>
            <select value={c.formatId ?? ''} onChange={(e) => update(c, { formatId: e.target.value || undefined })} data-tip="Statement layout it exports">
              <option value="">Any layout</option>
              {formats.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <span className="grow" />
            <ImportToCard account={cardLabel(c)} />
            <button
              className="icon-btn"
              disabled={used}
              data-tip={used ? 'Statements were imported from it' : 'Remove'}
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
          + Add
        </button>
      </form>
    </section>
  );
}
