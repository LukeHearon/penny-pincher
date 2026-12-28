import { useEffect, useRef, useState } from 'react';
import { closeModal, useStore } from '../store';
import { getTxns } from '../derived';
import { describeTxns } from '../actions';
import { addMonths, monthLabel, shortDate } from '../lib/dates';
import { money } from '../lib/money';
import { DATE_SLACK, daysBefore, describeReceipts, matchCharges, needsName, oldestLoaded, parseCharges, parseOrder, type Described } from '../lib/amazon';
import { dropAccount, nameProblem, newAccountId, putAccount, readAccounts, type AmazonAccounts } from '../lib/amazonAccounts';
import { ask } from '../lib/dialogs';
import { getPlatform } from '../budgets';
import { closeAmazon, forgetAmazon, openAmazon, readCharges, readOrders, waitForTransactions } from '../amazon/window';

type Step =
  | { kind: 'start' }
  | { kind: 'busy'; text: string }
  | { kind: 'failed'; text: string }
  | { kind: 'done'; named: number; missing: number; unreached: number; loadedTo: string; unsure: Described[] };

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Names Amazon receipts from the user's own Amazon orders (desktop app only). Never adds transactions. */
export function AmazonModal() {
  const month = useStore((s) => s.ui.month);
  const [receipts] = useState(() => getTxns().filter(needsName));
  const [range, setRange] = useState<'month' | 'quarter' | 'all'>('month');
  const [step, setStep] = useState<Step>({ kind: 'start' });
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [accounts, setAccounts] = useState(() => readAccounts(getPlatform().config.amazon));
  const account = accounts.list.find((a) => a.id === accounts.last);
  const abort = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      if (!abort.current) return;
      abort.current.abort();
      void closeAmazon();
    },
    [],
  );

  const inRange = (r: typeof range) => {
    const from = r === 'all' ? '' : `${r === 'month' ? month : addMonths(month, -2)}-01`;
    const to = `${month}-31`;
    return receipts.filter((t) => r === 'all' || (t.date >= from && t.date <= to));
  };
  const chosen = inRange(range);

  const saveAccounts = async (a: AmazonAccounts) => {
    await getPlatform().setConfig({ amazon: a });
    setAccounts(a);
  };

  const start = async () => {
    if (!account) return;
    const ctl = new AbortController();
    abort.current = ctl;
    const busy = (text: string) => !ctl.signal.aborted && setStep({ kind: 'busy', text });
    try {
      busy(`If Amazon asks, sign in to “${account.name}” in the window that opened. Reading starts by itself.`);
      await openAmazon(account.id);
      await waitForTransactions(ctl.signal);
      const oldest = chosen.reduce((a, t) => (t.date < a ? t.date : a), chosen[0].date);
      busy('Reading your Amazon charges…');
      const lines = await readCharges(daysBefore(oldest, DATE_SLACK), ctl.signal, (p) => busy(`Reading your Amazon charges${p ? `, back to ${p}` : ''}…`));
      const charges = parseCharges(lines);
      if (!charges.length) throw new Error('No charges found on the Amazon page. Amazon may have changed it.');
      const matches = matchCharges(chosen, charges);
      const ids = [...new Set(matches.flatMap((m) => m.orderIds))];
      const orders = ids.length ? await readOrders(ids, ctl.signal, (p) => busy(`Reading orders${p ? `: ${p}` : ''}…`)) : [];
      const described = describeReceipts(matches, orders.map(parseOrder));
      ctl.signal.throwIfAborted();
      const named = describeTxns(Object.fromEntries(described.filter((d) => d.options.length === 1).map((d) => [d.txn.id, d.options[0]])));
      // Amazon's list can end or stop loading early: those receipts weren't checked, which is not the same as not found.
      const loadedTo = oldestLoaded(lines) ?? '';
      const done = new Set(described.map((d) => d.txn.id));
      const unreached = chosen.filter((t) => t.date < loadedTo && !done.has(t.id)).length;
      setStep({ kind: 'done', named, missing: chosen.length - described.length - unreached, unreached, loadedTo, unsure: described.filter((d) => d.options.length > 1) });
    } catch (e) {
      if (!ctl.signal.aborted) setStep({ kind: 'failed', text: e instanceof Error ? e.message : String(e) });
    } finally {
      if (abort.current === ctl) {
        abort.current = null;
        void closeAmazon();
      }
    }
  };

  const picked = Object.values(picks).filter(Boolean).length;
  return (
    <div className="modal amazon-modal">
      <div className="modal-head">
        <h2>Name Amazon receipts</h2>
        <button className="icon-btn" onClick={closeModal} aria-label="Close">
          ×
        </button>
      </div>

      {step.kind === 'start' && (
        <>
          <p>Amazon opens in its own window, and you sign in there. Each account below keeps its own sign-in on this computer. Penny Pincher finds the order behind each Amazon receipt and writes the items on it as a note. It never adds transactions or changes a note you wrote.</p>
          <label className="field">
            <span>Receipts without a note</span>
            <select value={range} onChange={(e) => setRange(e.target.value as typeof range)}>
              <option value="month">
                {monthLabel(month)} ({inRange('month').length})
              </option>
              <option value="quarter">
                {monthLabel(addMonths(month, -2), 'short')} – {monthLabel(month, 'short')} ({inRange('quarter').length})
              </option>
              <option value="all">All ({receipts.length})</option>
            </select>
          </label>
        </>
      )}
      {(step.kind === 'start' || step.kind === 'failed') && <AccountPicker accounts={accounts} save={saveAccounts} />}
      {step.kind === 'busy' && <p role="status">{step.text}</p>}
      {step.kind === 'failed' && <p className="warn">{step.text}</p>}
      {step.kind === 'done' && (
        <>
          <p role="status">
            {step.named ? `Named ${plural(step.named, 'receipt')}.` : 'No receipts were named.'}
            {step.missing > 0 && ` ${plural(step.missing, 'receipt')} had no matching order in “${account?.name}”.`}
          </p>
          {step.unreached > 0 && (
            <p className="warn">
              Amazon’s list stopped at {shortDate(step.loadedTo)}, {step.loadedTo.slice(0, 4)}, so {plural(step.unreached, 'older receipt')} could not be checked. Run it again to retry.
            </p>
          )}
          {step.unsure.length > 0 && (
            <>
              <p className="muted">These could be more than one thing. Pick one, or leave it blank.</p>
              <div className="amazon-unsure">
                {step.unsure.map(({ txn, options }) => (
                  <label key={txn.id}>
                    <span className="muted">{shortDate(txn.date)}</span>
                    <span className="mono">{money(txn.amount)}</span>
                    <select value={picks[txn.id] ?? ''} onChange={(e) => setPicks({ ...picks, [txn.id]: e.target.value })}>
                      <option value="">Not sure</option>
                      {options.map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <div className="modal-foot">
        <span className="grow" />
        {step.kind === 'done' && !picked ? (
          <button className="btn primary" onClick={closeModal}>
            Done
          </button>
        ) : (
          <button className="btn" onClick={closeModal}>
            Cancel
          </button>
        )}
        {(step.kind === 'start' || step.kind === 'failed') && (
          <button className="btn primary" disabled={!chosen.length || !account} onClick={() => void start()}>
            {step.kind === 'failed' ? 'Try again' : 'Open Amazon'}
          </button>
        )}
        {step.kind === 'done' && picked > 0 && (
          <button
            className="btn primary"
            onClick={() => {
              describeTxns(picks);
              closeModal();
            }}
          >
            Name {plural(picked, 'receipt')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Picks the Amazon account to read, and adds, renames or forgets one. */
function AccountPicker({ accounts, save }: { accounts: AmazonAccounts; save: (a: AmazonAccounts) => Promise<void> }) {
  const account = accounts.list.find((a) => a.id === accounts.last);
  /** The account being named: a new one, or the one being renamed. */
  const [naming, setNaming] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  const attempt = async (f: () => Promise<void>) => {
    setWorking(true);
    setError('');
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
    }
  };
  const forget = () =>
    attempt(async () => {
      if (!account || !(await ask(`Forget “${account.name}”? This signs it out of Amazon on this computer. Notes already on receipts stay.`))) return;
      await forgetAmazon(account.id);
      await save(dropAccount(accounts, account.id));
    });

  if (naming) {
    const problem = nameProblem(accounts, naming.name, naming.id);
    return (
      <form
        className="amazon-account"
        onSubmit={(e) => {
          e.preventDefault();
          if (problem) return setError(problem);
          void attempt(async () => {
            await save(putAccount(accounts, naming.id, naming.name));
            setNaming(null);
          });
        }}
      >
        <label className="field">
          <span>Name for this Amazon account</span>
          <input autoFocus value={naming.name} maxLength={40} onChange={(e) => setNaming({ ...naming, name: e.target.value })} />
        </label>
        <button type="submit" className="btn small" disabled={working}>
          Save
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() => {
            setNaming(null);
            setError('');
          }}
        >
          Back
        </button>
        {error && <p className="warn">{error}</p>}
      </form>
    );
  }
  return (
    <div className="amazon-account">
      <label className="field">
        <span>Amazon account</span>
        <select value={account?.id ?? ''} disabled={working || !account} onChange={(e) => void attempt(() => save({ ...accounts, last: e.target.value }))}>
          {!account && <option value="">Add an account first</option>}
          {accounts.list.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <button className="btn small" disabled={working} onClick={() => setNaming({ id: newAccountId(), name: '' })}>
        Add…
      </button>
      <button className="btn small" disabled={working || !account} onClick={() => account && setNaming({ ...account })}>
        Rename…
      </button>
      <button className="btn small" disabled={working || !account} onClick={() => void forget()}>
        Forget…
      </button>
      {error && <p className="warn">{error}</p>}
    </div>
  );
}
