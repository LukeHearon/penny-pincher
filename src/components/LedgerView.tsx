import { useMemo, useState } from 'react';
import { useDerived } from '../derived';
import { useStore, openModal } from '../store';
import { TRASH, type Txn } from '../lib/types';
import { monthLabel, monthOf, shortDate } from '../lib/dates';
import { money } from '../lib/money';
import { effectiveCategory, binLabel } from '../lib/rules';
import { moveTxns, trashTxns, unfile } from '../actions';
import { openMenu } from './overlays';
import { txnMenu } from './menus';
import { NotePopover } from './BinPeek';
import { txnTip } from './CardFace';
import { toCSV } from '../lib/csv';
import { downloadFile } from '../lib/backend';

type SortKey = 'date' | 'description' | 'amount' | 'bin';

export function LedgerView() {
  const month = useStore((s) => s.ui.month);
  const { txns, state, colors } = useDerived();
  const [scope, setScope] = useState<'month' | 'all'>('month');
  const [binFilter, setBinFilter] = useState<string>('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'date', dir: -1 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(400);
  const [note, setNote] = useState<{ t: Txn; rect: DOMRect } | null>(null);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = txns.filter((t) => {
      if (scope === 'month' && monthOf(t.date) !== month) return false;
      if (binFilter === '__queue' && t.binId) return false;
      if (binFilter && binFilter !== '__queue' && t.binId !== binFilter) return false;
      if (needle && !`${t.description} ${t.note ?? ''} ${effectiveCategory(t)} ${t.account ?? ''}`.toLowerCase().includes(needle)) return false;
      return true;
    });
    const cmp: Record<SortKey, (a: Txn, b: Txn) => number> = {
      date: (a, b) => a.date.localeCompare(b.date),
      description: (a, b) => a.description.localeCompare(b.description),
      amount: (a, b) => a.amount - b.amount,
      bin: (a, b) => binLabel(a.binId ?? '', state.bins).localeCompare(binLabel(b.binId ?? '', state.bins)),
    };
    return list.sort((a, b) => sort.dir * cmp[sort.key](a, b) || b.date.localeCompare(a.date));
  }, [txns, scope, month, binFilter, q, sort, state.bins]);

  const total = rows.filter((t) => t.binId !== TRASH).reduce((a, t) => a + t.amount, 0);
  const sel = [...selected].filter((id) => rows.some((r) => r.id === id));
  const header = (key: SortKey, label: string, cls = '') => (
    <th className={`sortable ${cls} ${sort.key === key ? 'sorted' : ''}`} onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : key === 'date' || key === 'amount' ? -1 : 1 }))}>
      {label}
      {sort.key === key && <span className="arrow">{sort.dir > 0 ? '↑' : '↓'}</span>}
    </th>
  );

  const exportCsv = () => {
    const data = [
      ['Date', 'Description', 'Amount', 'Bin', 'Category', 'Account', 'Note', 'Source'],
      ...rows.map((t) => [t.date, t.description, (t.amount / 100).toFixed(2), t.binId ? binLabel(t.binId, state.bins) : '', effectiveCategory(t), t.account ?? '', t.note ?? '', t.source]),
    ];
    downloadFile(`penny-pincher-${scope === 'month' ? month : 'all'}.csv`, toCSV(data), 'text/csv');
  };

  return (
    <div className="page ledger">
      <div className="toolbar">
        <div className="seg-group">
          <button className={`seg ${scope === 'month' ? 'on' : ''}`} onClick={() => setScope('month')}>
            {monthLabel(month, 'short')}
          </button>
          <button className={`seg ${scope === 'all' ? 'on' : ''}`} onClick={() => setScope('all')}>
            All
          </button>
        </div>
        <select value={binFilter} onChange={(e) => setBinFilter(e.target.value)}>
          <option value="">All bins</option>
          <option value="__queue">Unsorted</option>
          {state.bins
            .filter((b) => !b.archived)
            .map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          <option value={TRASH}>Trash</option>
        </select>
        <input className="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="grow" />
        {sel.length > 0 ? (
          <div className="bulk">
            <span>{sel.length} selected</span>
            <select
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                if (v === '__queue') unfile(sel);
                else if (v === TRASH) trashTxns(sel);
                else moveTxns(sel, v);
                setSelected(new Set());
              }}
            >
              <option value="">Move to…</option>
              <option value="__queue">Queue</option>
              {state.bins
                .filter((b) => !b.archived)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              <option value={TRASH}>Trash</option>
            </select>
            <button className="btn small" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
        ) : (
          <span className="muted">
            {rows.length} · {money(total)}
          </span>
        )}
        <button className="btn small" onClick={exportCsv} data-tip="Export these rows as CSV" data-help-target="ledger-export">
          Export
        </button>
      </div>
      <div className="table-wrap">
        <table className="ledger-table">
          <thead>
            <tr>
              <th className="check-col">
                <input
                  type="checkbox"
                  checked={sel.length > 0 && sel.length === Math.min(rows.length, limit)}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.slice(0, limit).map((r) => r.id)) : new Set())}
                />
              </th>
              {header('date', 'Date')}
              {header('description', 'Description')}
              <th>Category</th>
              {header('bin', 'Bin')}
              {header('amount', 'Amount', 'num')}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((t) => (
              <tr
                key={t.id}
                className={`${t.binId === TRASH ? 'trashed' : ''} ${selected.has(t.id) ? 'sel' : ''}`}
                onDoubleClick={() => openModal({ kind: 'txn', id: t.id })}
                onContextMenu={(e) => {
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  openMenu(e, txnMenu(t, { onNote: () => setNote({ t, rect }) }));
                }}
              >
                <td className="check-col">
                  <input
                    type="checkbox"
                    checked={selected.has(t.id)}
                    onChange={(e) =>
                      setSelected((s) => {
                        const n = new Set(s);
                        if (e.target.checked) n.add(t.id);
                        else n.delete(t.id);
                        return n;
                      })
                    }
                  />
                </td>
                <td className="nowrap">{shortDate(t.date)}</td>
                <td className="desc" data-tip={txnTip(t)}>
                  {t.description}
                  {t.source === 'recurring' && <span className="pr-mark">↻</span>}
                  {t.source === 'manual' && <span className="pr-mark">+</span>}
                  {t.source === 'split' && <span className="pr-mark">½</span>}
                  {t.note && <span className="ledger-note">{t.note}</span>}
                </td>
                <td className="muted">{effectiveCategory(t)}</td>
                <td>
                  <span className="bin-pill" style={{ background: t.binId && t.binId !== TRASH ? colors.get(t.binId) : undefined }} />
                  <select
                    className="inline-select"
                    value={t.binId ?? ''}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (!v) unfile([t.id]);
                      else if (v === TRASH) trashTxns([t.id]);
                      else moveTxns([t.id], v);
                    }}
                  >
                    <option value="">Unsorted</option>
                    {state.bins
                      .filter((b) => !b.archived || b.id === t.binId)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    <option value={TRASH}>Trash</option>
                  </select>
                </td>
                <td className={`num ${t.amount < 0 ? 'credit' : ''}`}>{t.amount < 0 ? `+${money(-t.amount)}` : money(t.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > limit && (
          <button className="btn more-btn" onClick={() => setLimit((l) => l + 400)}>
            Show more ({rows.length - limit})
          </button>
        )}
        {rows.length === 0 && <div className="empty-table muted">Nothing here</div>}
      </div>
      {note && <NotePopover t={note.t} anchor={note.rect} onClose={() => setNote(null)} />}
    </div>
  );
}
