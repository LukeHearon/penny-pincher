import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore, closeModal, getState, setView } from '../store';
import { binLive } from '../lib/budget';
import { ImportModal } from './ImportModal';
import { CASH, TRASH, type AppState } from '../lib/types';
import { getBase, getTxns, useDerived } from '../derived';
import { centsToInput, money, parseMoney } from '../lib/money';
import { currentMonth, todayISO, monthLabel, dayLabel } from '../lib/dates';
import {
  addTxn,
  deleteTxns,
  renameStatement,
  restoreBackup,
  setSettings,
  splitSource,
  splitTxn,
  trashTxns,
  updateTxn,
} from '../actions';
import { downloadFile } from '../lib/backend';
import { ask, tell } from '../lib/dialogs';
import { SyncPanel, UpdatePanel } from './Sharing';
import { normalizeState } from '../lib/defaults';
import { binLabel } from '../lib/rules';
import { VoiceSettingsPanel } from './Voice';
import { sound } from '../lib/sound';
import { allFormats } from '../lib/derive';
import { colIndex, detectFormat, parseTable } from '../lib/importer';

export function ModalHost() {
  const modal = useStore((s) => s.ui.modal);
  if (!modal) return null;
  let body: ReactNode = null;
  switch (modal.kind) {
    case 'import':
      body = <ImportModal files={modal.files} text={modal.text} sample={modal.sample} />;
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
    case 'statement':
      body = <StatementModal file={modal.file} />;
      break;
    case 'help':
      body = <HelpModal />;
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
  const statements = useStore((s) => s.statements);
  const state = useStore((s) => s.state);
  const restoreRef = useRef<HTMLInputElement>(null);
  const settings = state.settings;
  const onDisk = useStore((s) => s.platform?.kind !== 'browser');

  const exportAll = () => {
    const payload = { app: 'penny-pincher', exportedAt: new Date().toISOString(), state: getState(), statements };
    downloadFile(`penny-pincher-backup-${todayISO()}.json`, JSON.stringify(payload, null, 1));
  };

  const restore = async (file: File) => {
    try {
      const json = JSON.parse(await file.text());
      const st: AppState = normalizeState(json.state ?? json);
      const files = Array.isArray(json.statements) ? json.statements : [];
      if (!(await ask(`Replace your current bins, budgets, rules and assignments with this backup${files.length ? ` and add its ${files.length} statement file(s)` : ''}?`))) return;
      await restoreBackup(st, files);
      closeModal();
    } catch (e) {
      await tell(`Couldn't read that backup: ${(e as Error).message}`);
    }
  };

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
      <section>
        <h3>Behavior</h3>
        <label className="check">
          <input type="checkbox" checked={settings.historySuggestions} onChange={(e) => setSettings({ historySuggestions: e.target.checked })} />
          Suggest bins from where you've put the same vendor before
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.offerRules} onChange={(e) => setSettings({ offerRules: e.target.checked })} />
          Offer a vendor rule after the same vendor goes into the same bin twice
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.autoIgnorePayments} onChange={(e) => setSettings({ autoIgnorePayments: e.target.checked })} />
          Send card payments straight to the trash when importing
        </label>
        <div className="row-gap">
          <label className="check">
            <input type="checkbox" checked={settings.sounds} onChange={(e) => setSettings({ sounds: e.target.checked })} />
            Sounds for throws, switches and undo
          </label>
          <label data-tip="Plays a sample as you drag">
            Volume {Math.round(settings.soundVolume * 100)}%{' '}
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.soundVolume}
              disabled={!settings.sounds}
              onChange={(e) => {
                setSettings({ soundVolume: Number(e.target.value) });
                sound.land(2500, 0.3);
              }}
            />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={settings.queueOrder === 'newest'} onChange={(e) => setSettings({ queueOrder: e.target.checked ? 'newest' : 'oldest' })} />
          Newest transactions first in the queue
        </label>
      </section>
      <VoiceSettingsPanel />
      <SyncPanel />
      <UpdatePanel />
      <section>
        <h3>Backup</h3>
        <div className="row-gap">
          <button className="btn" onClick={exportAll} data-tip="Everything, including statement files, as one JSON file">
            Export backup
          </button>
          <button className="btn" onClick={() => restoreRef.current?.click()}>
            Restore…
          </button>
          {onDisk && <span className="muted">Each computer also keeps daily copies in the budget's backups folder (the last week, then weekly and monthly for a year).</span>}
        </div>
        <input
          ref={restoreRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void restore(f);
          }}
        />
      </section>
    </div>
  );
}

const KEYS: [string, string][] = [
  ['1 … 0, -', 'Throw the selected card into that bin (keys are set per bin)'],
  ['Enter', 'Throw into the suggested bin'],
  ['⇧ + bin key / ⇧ Enter', '…and always send this vendor there'],
  ['⌥ + bin key / ⌥ Enter', '…and always send this statement category there'],
  ['Delete', 'Trash the selected card'],
  ['Space', 'Skip (send to the back of the queue)'],
  ['← →', 'Select card'],
  ['E  ·  /', 'Edit  ·  split the selected card (30, 50%, rest to rent)'],
  ['[  ]', 'Previous / next month (or swipe sideways on the bins)'],
  ['N', 'New transaction'],
  ['⌘O', 'Import statements'],
  ['⌘Z  ·  ⇧⌘Z', 'Undo · redo'],
  ['`  (hold)', 'Voice: say a bin name (turn voice on with the mic button)'],
];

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

function StatementModal({ file }: { file: string }) {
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
    return { table, format, labels };
  }, [f, state, meta?.formatId]);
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
                  <tr key={i}>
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

function HelpModal() {
  return (
    <div className="modal help-modal">
      <div className="modal-head">
        <h2>Shortcuts</h2>
        <button className="icon-btn" onClick={closeModal} aria-label="Close">
          ×
        </button>
      </div>
      <table className="keys">
        <tbody>
          {KEYS.map(([k, d]) => (
            <tr key={k}>
              <td>
                <kbd>{k}</kbd>
              </td>
              <td>{d}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="help-notes">
        <p>Drag cards onto bins or the trash, or flick them toward one. Shift/Option while dropping teaches a rule, same as with keys.</p>
        <p>Click a bin to see what's in it; drag rows out to move them, or click one to put it back in the queue. Right-click anything for more.</p>
        <p>The + on a bin adds a transaction there; ↻ makes it a recurring item, paid every month off the cards (rent by Zelle, a phone bill). Change a recurring item's amount in the Budget tab: it applies from that month on, and earlier months keep the old amount.</p>
        <p>Each month's money is income + last month's leftover + extra cash. Money in (a gift, a sale) is entered like a cost with a minus sign: −50 in a bin adds $50 to it. Whatever is left, or over, rolls into the next month automatically.</p>
        <p>Unsorted cards don't count until you file them; their total shows bottom right. Click the month name to browse months: scroll to move through time, or type one.</p>
      </div>
    </div>
  );
}

export { binLabel };
