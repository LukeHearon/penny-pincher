import { useEffect, useMemo, useRef, useState } from 'react';
import { cardLabel, type ImportFormat } from '../lib/types';
import { applyFormat, detectFormat, draftTxn, fileLast4, guessFormat, markDuplicates, parseTable, type Table } from '../lib/importer';
import { allFormats } from '../lib/derive';
import { closeModal, openModal, useStore } from '../store';
import { isApp } from '../lib/backend';
import { getBase } from '../derived';
import { commitImport } from '../actions';
import { markPayments } from '../lib/bank';
import { squash } from '../lib/text';
import { money } from '../lib/money';
import { monthLabel, shortDate } from '../lib/dates';
import { SAMPLE_CARD_A, SAMPLE_CARD_B } from '../lib/samples';
import { uid } from '../lib/id';

interface Job {
  id: string;
  fileName: string;
  text: string;
  table: Table;
  format: ImportFormat;
  custom: boolean;
  saveFormat: boolean;
  account: string;
  /** A card to add when this file is imported (bank + last 4 typed in the dialog). */
  newCard?: { bank: string; last4: string };
}

/**
 * The card or bank account a file is from: the saved one with the file's last 4 digits, else the one
 * that exports this layout, else a new one, filled in as far as the file tells.
 */
function accountFor(format: ImportFormat, table: Table, fileName: string): Pick<Job, 'account' | 'newCard'> {
  const cards = useStore.getState().state.cards;
  const found = fileLast4(table, fileName);
  const sameLayout = cards.filter((c) => c.formatId === format.id);
  const card =
    sameLayout.find((c) => c.last4 === found?.last4) ??
    (found?.sure ? undefined : (sameLayout[0] ?? (cards.length === 1 && !cards[0].formatId ? cards[0] : undefined)));
  if (card) return { account: cardLabel(card), newCard: undefined };
  const name = ['Chase', 'Discover', 'Capital One'].find((b) => format.name.startsWith(b)) ?? '';
  // Spelled as on a card you already have from the same bank.
  const bank = cards.find((c) => squash(c.bank) === squash(name))?.bank ?? name;
  const newCard = { bank, last4: found?.last4 ?? '' };
  return { account: bank && newCard.last4 ? cardLabel(newCard) : '', newCard };
}

function makeJob(fileName: string, text: string, account?: string): Job {
  const formats = allFormats(useStore.getState().state);
  const table = parseTable(text, formats);
  const detected = detectFormat(table.headers, formats);
  const format = detected ?? { ...guessFormat(table), name: fileName.replace(/\.\w+$/, '') };
  return {
    id: uid('job-'),
    fileName,
    text,
    table,
    format,
    custom: !detected,
    saveFormat: true,
    ...(account ? { account, newCard: undefined } : accountFor(format, table, fileName)),
  };
}

/** `account`: import into this card (the Import button on a card); each file can still be moved to another card. */
export function ImportModal({ files, text, sample, account }: { files?: File[]; text?: string; sample?: boolean; account?: string }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [sel, setSel] = useState(0);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const statements = useStore((s) => s.statements);
  const state = useStore((s) => s.state);

  const addFiles = async (list: File[]) => {
    const read = await Promise.all(list.map(async (f) => makeJob(f.name, await f.text(), account)));
    setJobs((j) => [...j, ...read]);
  };

  useEffect(() => {
    const init: Job[] = [];
    if (sample) init.push(makeJob('sample-card-a.csv', SAMPLE_CARD_A, 'Sample A'), makeJob('sample-card-b.csv', SAMPLE_CARD_B, 'Sample B'));
    if (text) init.push(makeJob(`pasted-${new Date().toISOString().slice(0, 10)}.csv`, text, account));
    setJobs(init);
    if (files?.length) void addFiles(files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, text, sample]);

  // Map every job and flag rows that are already known (or repeated in an earlier job).
  const previews = useMemo(() => {
    const { base } = getBase({ statements, state });
    const known = new Set(base.map((t) => t.id));
    const mapped = jobs.map((j) => {
      const { drafts, errors } = applyFormat(j.table, j.format, j.account);
      const marked = markDuplicates(drafts, known);
      for (const d of marked) known.add(d.dedupeKey);
      const fresh = marked.filter((d) => !d.duplicate);
      const months = [...new Set(fresh.map((d) => d.date.slice(0, 7)))].sort();
      return { drafts: marked, errors, fresh, months };
    });
    // Card payments, found across these files and everything imported before.
    const cards = [...state.cards, ...jobs.flatMap((j) => (j.newCard && j.account ? [{ id: j.id, ...j.newCard }] : []))];
    const all = markPayments([...base, ...mapped.flatMap((m) => m.fresh.map(draftTxn))], cards, false);
    const payments = new Map(all.flatMap((t) => (t.payment ? [[t.id, t.payment] as const] : [])));
    return mapped.map((m) => ({ ...m, payments: new Map(m.fresh.flatMap((d) => (payments.has(d.dedupeKey) ? [[d.dedupeKey, payments.get(d.dedupeKey)!] as const] : []))) }));
  }, [jobs, statements, state]);

  const update = (i: number, patch: Partial<Job>) => setJobs((js) => js.map((j, k) => (k === i ? { ...j, ...patch } : j)));
  const totalFresh = previews.reduce((a, p) => a + p.fresh.length, 0);
  const job = jobs[Math.min(sel, jobs.length - 1)];
  const prev = previews[Math.min(sel, jobs.length - 1)];

  const doImport = async () => {
    setBusy(true);
    await commitImport(
      jobs.map((j, i) => ({
        fileName: j.fileName,
        text: j.text,
        format: j.format,
        saveFormat: j.custom, // the file needs its format to be re-read later
        account: j.account.trim() || j.format.name,
        newCard: j.newCard && j.account ? { ...j.newCard, formatId: j.custom ? j.format.id : j.format.id } : undefined,
        drafts: previews[i].drafts,
      })),
    );
    setBusy(false);
    closeModal();
  };

  return (
    <div className="modal import-modal">
      <div className="modal-head">
        <h2>{account ? `Import statements for ${account}` : 'Import statements'}</h2>
        <button className="icon-btn" onClick={closeModal} aria-label="Close">
          ×
        </button>
      </div>

      {jobs.length === 0 ? (
        <div className="import-empty">
          <button className="import-drop" onClick={() => fileInput.current?.click()}>
            <span className="import-drop-title">Drop CSV / TSV files</span>
            <span className="muted">or click to choose</span>
          </button>
          <textarea
            className="paste"
            placeholder="…or paste rows here, including the header row"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            rows={6}
          />
          <div className="modal-foot">
            {isApp() && (
              <button className="btn" data-tip="Write what you bought on the Amazon receipts you already imported" onClick={() => openModal({ kind: 'amazon' })}>
                Name Amazon receipts…
              </button>
            )}
            <span className="grow" />
            <button
              className="btn primary"
              disabled={!paste.trim()}
              onClick={() => setJobs([makeJob(`pasted-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, paste, account)])}
            >
              Preview
            </button>
          </div>
        </div>
      ) : (
        <>
          {jobs.length > 1 && (
            <div className="job-tabs">
              {jobs.map((j, i) => (
                <button key={j.id} className={`job-tab ${i === sel ? 'active' : ''}`} onClick={() => setSel(i)}>
                  {j.fileName}
                  <span className="badge">{previews[i]?.fresh.length ?? 0}</span>
                </button>
              ))}
            </div>
          )}
          {job && prev && (
            <div className="job">
              <div className="job-row">
                <label className="field">
                  <span>Format</span>
                  <select
                    value={job.custom ? '__custom' : job.format.id}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === '__custom') update(sel, { custom: true, format: { ...guessFormat(job.table), name: job.fileName.replace(/\.\w+$/, '') } });
                      else {
                        const f = allFormats(state).find((x) => x.id === v)!;
                        update(sel, { custom: false, format: f, ...accountFor(f, job.table, job.fileName) });
                      }
                    }}
                  >
                    {allFormats(state).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                    <option value="__custom">New format…</option>
                  </select>
                </label>
                <CardPicker job={job} onChange={(p) => update(sel, p)} />
                <div className="job-stats">
                  <strong>{prev.fresh.length}</strong> new
                  {prev.drafts.length - prev.fresh.length > 0 && <span className="muted"> · {prev.drafts.length - prev.fresh.length} known</span>}
                  {prev.payments.size > 0 && state.settings.autoIgnorePayments && (
                    <span className="muted" data-tip="Card payments go straight to the trash (change in Settings)">
                      {' '}
                      · {prev.payments.size} card payment{prev.payments.size === 1 ? '' : 's'}
                    </span>
                  )}
                  {prev.months.length > 0 && (
                    <span className="muted">
                      {' '}
                      · {monthLabel(prev.months[0], 'short')}
                      {prev.months.length > 1 && ` – ${monthLabel(prev.months[prev.months.length - 1], 'short')}`}
                    </span>
                  )}
                </div>
              </div>

              {job.custom && <FormatEditor job={job} onChange={(format, saveFormat) => update(sel, { format, saveFormat })} />}

              {prev.errors.length > 0 && (
                <div className="job-errors">
                  {prev.errors.slice(0, 4).map((e, i) => (
                    <div key={i}>
                      {e.row ? `Row ${e.row}: ` : ''}
                      {e.message}
                    </div>
                  ))}
                  {prev.errors.length > 4 && <div>…and {prev.errors.length - 4} more</div>}
                </div>
              )}

              <div className="preview-table">
                <table>
                  <tbody>
                    {prev.drafts.slice(0, 60).map((d, i) => (
                      <tr key={i} className={d.duplicate ? 'dup' : ''} data-tip={d.duplicate ? 'Already imported' : undefined}>
                        <td className="nowrap">{shortDate(d.date)}</td>
                        <td className="desc">{d.description}</td>
                        <td className="muted">
                          {prev.payments.has(d.dedupeKey) ? `Card payment${prev.payments.get(d.dedupeKey)!.with ? ` · ${prev.payments.get(d.dedupeKey)!.with}` : ''}` : d.myCategory || d.category}
                        </td>
                        <td className={`num ${d.amount < 0 ? 'credit' : ''}`}>{d.amount < 0 ? `+${money(-d.amount)}` : money(d.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {prev.drafts.length > 60 && <div className="muted more">+{prev.drafts.length - 60} more rows</div>}
              </div>
            </div>
          )}
          <div className="modal-foot">
            <button className="btn" onClick={() => fileInput.current?.click()}>
              Add files…
            </button>
            <span className="grow" />
            <button className="btn" onClick={closeModal}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={busy || jobs.length === 0 || jobs.some((j) => !j.account.trim()) || previews.some((p) => p.drafts.length === 0 && p.errors.length > 0)}
              data-tip={jobs.some((j) => !j.account.trim()) ? 'Pick the card or account each file is from' : undefined}
              onClick={doImport}
            >
              {totalFresh ? `Import ${totalFresh}` : 'Save file'}
            </button>
          </div>
        </>
      )}
      <input
        ref={fileInput}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        multiple
        hidden
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = '';
          if (list.length) void addFiles(list);
        }}
      />
    </div>
  );
}

const FIELDS: { key: keyof ImportFormat['columns']; label: string }[] = [
  { key: 'date', label: 'Date' },
  { key: 'description', label: 'Description' },
  { key: 'amount', label: 'Amount' },
  { key: 'debit', label: 'Debit' },
  { key: 'credit', label: 'Credit' },
  { key: 'postDate', label: 'Post date' },
  { key: 'category', label: 'Category' },
  { key: 'myCategory', label: 'My category' },
  { key: 'type', label: 'Type' },
  { key: 'memo', label: 'Memo' },
];

function FormatEditor({ job, onChange }: { job: Job; onChange: (f: ImportFormat, save: boolean) => void }) {
  const f = job.format;
  const col = (k: keyof ImportFormat['columns']) => {
    const v = f.columns[k];
    return Array.isArray(v) ? v[0] : (v ?? '');
  };
  const setCol = (k: keyof ImportFormat['columns'], v: string) => {
    const columns = { ...f.columns, [k]: v || undefined } as ImportFormat['columns'];
    const match = [columns.date, columns.description, columns.amount ?? columns.debit ?? columns.credit]
      .flat()
      .filter((x): x is string => !!x);
    onChange({ ...f, columns, match }, job.saveFormat);
  };
  return (
    <div className="format-editor">
      <div className="fe-grid">
        {FIELDS.map(({ key, label }) => (
          <label key={key} className="field small">
            <span>{label}</span>
            <select value={col(key)} onChange={(e) => setCol(key, e.target.value)}>
              <option value="">—</option>
              {job.table.headers.map((h, i) => (
                <option key={i} value={h}>
                  {h || `Column ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="fe-row">
        <label className="field small">
          <span>Purchases are</span>
          <select value={f.sign} onChange={(e) => onChange({ ...f, sign: e.target.value as ImportFormat['sign'] }, job.saveFormat)}>
            <option value="spend-negative">negative numbers</option>
            <option value="spend-positive">positive numbers</option>
            <option value="by-type">marked Debit in the type column</option>
          </select>
        </label>
        <label className="field small">
          <span>Statement of</span>
          <select value={f.kind ?? ''} onChange={(e) => onChange({ ...f, kind: e.target.value === 'bank' ? 'bank' : undefined }, job.saveFormat)}>
            <option value="">a card</option>
            <option value="bank">a bank account</option>
          </select>
        </label>
        <label className="field small">
          <span>Dates</span>
          <select value={f.dateFormat} onChange={(e) => onChange({ ...f, dateFormat: e.target.value as ImportFormat['dateFormat'] }, job.saveFormat)}>
            <option value="auto">Automatic</option>
            <option value="ymd">YYYY-MM-DD</option>
            <option value="mdy">MM/DD/YYYY</option>
            <option value="dmy">DD/MM/YYYY</option>
          </select>
        </label>
        <label className="field small grow">
          <span>Format name</span>
          <input value={f.name} onChange={(e) => onChange({ ...f, name: e.target.value }, job.saveFormat)} />
        </label>
      </div>
    </div>
  );
}

/** Which card a file is from: a saved card, or a new one (bank + last 4). */
function CardPicker({ job, onChange }: { job: Job; onChange: (p: Partial<Job>) => void }) {
  const cards = useStore((s) => s.state.cards);
  const labels = cards.map(cardLabel);
  const isNew = !!job.newCard;
  const other = !isNew && job.account && !labels.includes(job.account);
  const setNew = (nc: { bank: string; last4: string }) =>
    onChange({ newCard: nc, account: nc.bank.trim() && /^\d{4}$/.test(nc.last4) ? cardLabel(nc) : '' });
  return (
    <div className="field card-picker" data-tip="Which card or bank account this file is from. Its name is part of each transaction's identity, so it stays the same for every import from it.">
      <span>Card or account</span>
      <div className="cp-row">
        <select
          value={isNew ? '__new' : job.account}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '__new') setNew({ bank: '', last4: '' });
            else onChange({ account: v, newCard: undefined });
          }}
        >
          {labels.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
          {other && <option value={job.account}>{job.account}</option>}
          <option value="__new">New card or account…</option>
        </select>
        {isNew && (
          <>
            <input className="cp-bank" autoFocus placeholder="Bank" value={job.newCard!.bank} onChange={(e) => setNew({ ...job.newCard!, bank: e.target.value })} />
            <input
              className="cp-last4"
              placeholder="Last 4"
              maxLength={4}
              inputMode="numeric"
              value={job.newCard!.last4}
              onChange={(e) => setNew({ ...job.newCard!, last4: e.target.value.replace(/\D/g, '') })}
            />
          </>
        )}
      </div>
    </div>
  );
}
