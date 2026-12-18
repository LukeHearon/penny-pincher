import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, closeModal, openModal, setView } from '../store';
import { binLive } from '../lib/budget';
import { ImportModal } from './ImportModal';
import { AmazonModal } from './AmazonModal';
import { CASH, TRASH } from '../lib/types';
import { getBase, getTxns, useDerived } from '../derived';
import { centsToInput, money, parseMoney } from '../lib/money';
import { currentMonth, todayISO, monthLabel, dayLabel } from '../lib/dates';
import {
  addTxn,
  deleteTxns,
  renameStatement,
  splitSource,
  splitTxn,
  trashTxns,
  updateTxn,
} from '../actions';
import { splitByItems } from '../lib/quicksplit';
import { SyncPanel, UpdatePanel } from './Sharing';
import { binLabel } from '../lib/rules';
import { VoiceSettingsPanel } from './Voice';
import { BackupSettings, BehaviorSettings } from './Settings';
import { allFormats, fileAccount } from '../lib/derive';
import { colIndex, detectFormat, parseTable, rowOfTxn } from '../lib/importer';

export function ModalHost() {
  const modal = useStore((s) => s.ui.modal);
  if (!modal) return null;
  let body: ReactNode = null;
  switch (modal.kind) {
    case 'import':
      body = <ImportModal files={modal.files} text={modal.text} sample={modal.sample} account={modal.account} />;
      break;
    case 'txn':
      body = <TxnModal id={modal.id} />;
      break;
    case 'split':
      body = <SplitModal id={modal.id} />;
      break;
    case 'data':
      body = <DataModal />;
      break;
    case 'amazon':
      body = <AmazonModal />;
      break;
    case 'statement':
      body = <StatementModal file={modal.file} highlight={modal.highlight} />;
      break;
  }
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && closeModal()}>
      {body}
    </div>
  );
}

function BinSelect({ value, onChange, allowQueue = true }: { value: string | null; onChange: (v: string | null) => void; allowQueue?: boolean }) {
  const { state } = useDerived();
  const month = useStore((s) => s.ui.month);
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      {allowQueue && <option value="">Queue (unsorted)</option>}
      {state.groups.map((g) => (
        <optgroup key={g.id} label={g.name}>
          {state.bins
            .filter((b) => b.groupId === g.id && (binLive(b, month) || b.id === value))
            .map((b) => (
              <option key={b.id} value={b.id}>
                {b.icon ? `${b.icon} ` : ''}
                {b.name}
              </option>
            ))}
        </optgroup>
      ))}
      <option value={CASH}>Extra cash (money in)</option>
      <option value={TRASH}>Trash</option>
    </select>
  );
}

function TxnModal({ id }: { id?: string }) {
  const month = useStore((s) => s.ui.month);
  const existing = id ? getTxns().find((t) => t.id === id) : undefined;
  const base = id ? getBase(useStore.getState()).base.find((b) => b.id === id) : undefined;
  const [date, setDate] = useState(existing?.date ?? (month === currentMonth() ? todayISO() : `${month}-01`));
  const [desc, setDesc] = useState(existing?.description ?? '');
  const [amt, setAmt] = useState(existing ? centsToInput(Math.abs(existing.amount)) : '');
  const [credit, setCredit] = useState(existing ? existing.amount < 0 : false);
  const [binId, setBinId] = useState<string | null>(existing?.binId ?? null);
  const [note, setNote] = useState(existing?.note ?? '');
  const descRef = useRef<HTMLInputElement>(null);
  useEffect(() => descRef.current?.focus(), []);

  const cents = parseMoney(amt);
  const amount = cents === null ? null : credit ? -Math.abs(cents) : Math.abs(cents);
  const valid = desc.trim() && amount !== null && /^\d{4}-\d{2}-\d{2}$/.test(date);

  const save = () => {
    if (!valid) return;
    if (existing) {
      updateTxn(existing.id, { date, description: desc.trim(), amount: amount!, binId, note: note.trim() });
    } else {
      addTxn({ date, description: desc.trim(), amount: amount!, binId, note: note.trim() || undefined });
    }
    closeModal();
  };

  return (
    <form
      className="modal txn-modal"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="modal-head">
        <h2>{existing ? (existing.source === 'recurring' ? `${existing.description} · ${monthLabel(existing.date.slice(0, 7))}` : 'Transaction') : 'New transaction'}</h2>
        <button type="button" className="icon-btn" onClick={closeModal} aria-label="Close">
          ×
        </button>
      </div>
      <div className="form-grid">
        <label className="field span2">
          <span>Description</span>
          <input ref={descRef} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </label>
        <label className="field">
          <span>Amount</span>
          <div className="amount-input">
            <input
              inputMode="decimal"
              value={(credit ? '+' : '') + amt}
              onChange={(e) => {
                // A leading + means money in (a gain, refund or contribution), same as in the bin popup.
                const v = e.target.value;
                setCredit(/^\s*\+/.test(v));
                setAmt(v.replace(/^\s*[+\-−]+/, ''));
              }}
              placeholder="0.00  (+0.00 for money in)"
            />
            <button type="button" className={`seg ${credit ? 'on' : ''}`} onClick={() => setCredit((c) => !c)} data-tip="A leading + (or this switch) makes it money in: a gain, refund or contribution">
              {credit ? 'Money in' : 'Cost'}
            </button>
          </div>
        </label>
        <label className="field">
          <span>Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field span2">
          <span>Bin</span>
          <BinSelect value={binId} onChange={setBinId} />
        </label>
        <label className="field span2">
          <span>Note</span>
          <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {base && existing?.edited && (
        <div className="orig muted">
          Statement: {base.description} · {money(base.amount)} · {dayLabel(base.date)}
          <button
            type="button"
            className="link"
            onClick={() => {
              setDesc(base.description);
              setAmt(centsToInput(Math.abs(base.amount)));
              setCredit(base.amount < 0);
              setDate(base.date);
            }}
          >
            Reset
          </button>
        </div>
      )}
      {existing?.source === 'recurring' && <div className="orig muted">Changes apply to this month only.</div>}
      <div className="modal-foot">
        {existing && existing.binId !== TRASH && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              trashTxns([existing.id]);
              closeModal();
            }}
          >
            Trash
          </button>
        )}
        {existing?.file && (
          <button
            type="button"
            className="btn"
            data-tip="Open the statement file this came from, with its row highlighted"
            onClick={() => openModal({ kind: 'statement', file: existing.file!, highlight: existing.splitFrom ?? existing.id })}
          >
            View in statement
          </button>
        )}
        {existing?.source === 'manual' && (
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              deleteTxns([existing.id]);
              closeModal();
            }}
          >
            Delete
          </button>
        )}
        <span className="grow" />
        <button type="button" className="btn" onClick={closeModal}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!valid}>
          {existing ? 'Save' : 'Add'}
        </button>
      </div>
    </form>
  );
}

function SplitModal({ id }: { id: string }) {
  const src = useMemo(() => splitSource(id), [id]);
  const [parts, setParts] = useState<{ amt: string; binId: string | null; note: string }[]>(() => {
    if (!src) return [];
    if (src.parts.length >= 2)
      return src.parts.map((p, i) => ({ amt: centsToInput(p.amount), binId: src.binIds[i], note: p.note ?? '' }));
    const byItem = splitByItems(src.parent.amount, src.parent.note);
    if (byItem) return byItem.map((p) => ({ amt: centsToInput(p.amount), binId: null, note: p.note }));
    const half = Math.round(src.parent.amount / 2);
    return [
      { amt: centsToInput(half), binId: null, note: '' },
      { amt: centsToInput(src.parent.amount - half), binId: null, note: '' },
    ];
  });
  if (!src) return null;
  const total = src.parent.amount;
  const sum = parts.reduce((a, p) => a + (parseMoney(p.amt) ?? 0), 0);
  const remaining = total - sum;
  const valid = parts.length >= 2 && remaining === 0 && parts.every((p) => parseMoney(p.amt) !== null);
  const set = (i: number, patch: Partial<(typeof parts)[number]>) => setParts((ps) => ps.map((p, k) => (k === i ? { ...p, ...patch } : p)));

  return (
    <form
      className="modal split-modal"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        splitTxn(
          src.parent.id,
          parts.map((p) => ({ amount: parseMoney(p.amt)!, binId: p.binId, note: p.note.trim() })),
        );
        closeModal();
      }}
    >
      <div className="modal-head">
        <h2>Split {src.parent.description}</h2>
        <span className="muted">{money(total)}</span>
      </div>
      <div className="split-rows">
        {parts.map((p, i) => (
          <div key={i} className="split-row">
            <input className="split-amt" inputMode="decimal" value={p.amt} onChange={(e) => set(i, { amt: e.target.value })} autoFocus={i === 0} />
            <BinSelect value={p.binId} onChange={(v) => set(i, { binId: v })} />
            <input className="split-note" placeholder="Note" value={p.note} onChange={(e) => set(i, { note: e.target.value })} />
            <button type="button" className="icon-btn" disabled={parts.length <= 2} onClick={() => setParts((ps) => ps.filter((_, k) => k !== i))}>
              ×
            </button>
          </div>
        ))}
      </div>
      <div className="split-sum">
        <button type="button" className="btn small" onClick={() => setParts((ps) => [...ps, { amt: centsToInput(Math.max(0, remaining)), binId: null, note: '' }])}>
          + Part
        </button>
        <span className={remaining === 0 ? 'ok' : 'bad'}>{remaining === 0 ? 'Balanced' : `${money(remaining, { signed: true })} unassigned`}</span>
      </div>
      <div className="modal-foot">
        {src.parts.length >= 2 && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              splitTxn(src.parent.id, []);
              closeModal();
            }}
          >
            Unsplit
          </button>
        )}
        <span className="grow" />
        <button type="button" className="btn" onClick={closeModal}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!valid}>
          Split
        </button>
      </div>
    </form>
  );
}

function DataModal() {
  return (
    <div className="modal data-modal">
      <div className="modal-head">
        <h2>Backup & settings</h2>
        <button className="icon-btn" onClick={closeModal} aria-label="Close">
          ×
        </button>
      </div>
      <section>
        <div className="section-head">
          <h3>Statement files</h3>
          <span className="grow" />
          <button className="btn small" onClick={() => { closeModal(); setView('statements'); }}>
            Open Statements
          </button>
        </div>
      </section>
      <BehaviorSettings />
      <VoiceSettingsPanel />
      <SyncPanel />
      <UpdatePanel />
      <BackupSettings />
    </div>
  );
}


const FIELD_NAMES: Record<string, string> = {
  date: 'Date',
  postDate: 'Post date',
  description: 'Description',
  amount: 'Amount',
  debit: 'Debit',
  credit: 'Credit',
  category: 'Category',
  myCategory: 'My category',
  type: 'Type',
  memo: 'Memo',
};

function StatementModal({ file, highlight }: { file: string; highlight?: string }) {
  const statements = useStore((s) => s.statements);
  const state = useStore((s) => s.state);
  const f = statements.find((x) => x.name === file);
  const meta = state.files[file];
  const view = useMemo(() => {
    if (!f) return null;
    const formats = allFormats(state);
    const table = parseTable(f.text, formats);
    const format = formats.find((x) => x.id === meta?.formatId) ?? detectFormat(table.headers, formats);
    const labels: string[] = table.headers.map(() => '');
    if (format) {
      for (const [field, spec] of Object.entries(format.columns)) {
        const i = colIndex(table.headers, spec);
        if (i !== -1 && !labels[i]) labels[i] = FIELD_NAMES[field] ?? field;
      }
    }
    const hit = highlight && format ? rowOfTxn(table, format, fileAccount(meta, format), highlight) : -1;
    return { table, format, labels, hit };
  }, [f, state, meta, highlight]);
  const hitRef = useRef<HTMLTableRowElement>(null);
  useEffect(() => hitRef.current?.scrollIntoView({ block: 'center' }), [view?.hit]);
  return (
    <div className="modal statement-modal">
      <div className="modal-head">
        <input
          key={meta?.originalName ?? file}
          className="sm-title"
          defaultValue={meta?.originalName ?? file}
          aria-label="Statement name"
          data-tip="Click to rename. The file on disk keeps its name."
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.currentTarget.value = meta?.originalName ?? file;
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => renameStatement(file, e.currentTarget.value === file ? '' : e.currentTarget.value)}
        />
        <button className="icon-btn" onClick={closeModal} aria-label="Close">
          ×
        </button>
      </div>
      {!view ? (
        <div className="muted sm-sub">File not found.</div>
      ) : (
        <>
          <div className="muted sm-sub">
            {view.table.rows.length} rows · {view.format ? `read as ${view.format.name}` : 'no format chosen, so no columns are interpreted'}
            {highlight && view.hit === -1 && ' · the transaction’s row was not found'}
          </div>
          <div className="sm-scroll">
            <table className="sm-table">
              <thead>
                <tr className="sm-bubbles">
                  {view.labels.map((l, i) => (
                    <th key={i}>{l && <span className="sm-bubble">{l}</span>}</th>
                  ))}
                </tr>
                <tr>
                  {view.table.headers.map((h, i) => (
                    <th key={i}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {view.table.rows.map((r, i) => (
                  <tr key={i} ref={i === view.hit ? hitRef : undefined} className={i === view.hit ? 'sm-hit' : undefined}>
                    {r.map((c, j) => (
                      <td key={j}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export { binLabel };
