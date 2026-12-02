import { TRASH, type Txn } from '../lib/types';
import type { MenuItem } from './overlays';
import { deleteTxns, makeRecurring, trashTxns, unfile, updateRecurring } from '../actions';
import { openModal, getState } from '../store';
import { addMonths, monthLabel } from '../lib/dates';

/** Right-click menu for a transaction (card in the hand, row in a bin, ledger row). */
export function txnMenu(t: Txn, opts: { onNote: () => void; onSkip?: () => void }): MenuItem[] {
  const items: MenuItem[] = [];
  const inTrash = t.binId === TRASH;
  if (t.binId) items.push({ label: inTrash ? 'Restore to queue' : 'Back to queue', run: () => unfile([t.id]) });
  if (opts.onSkip) items.push({ label: 'Skip for now', shortcut: 'Space', run: opts.onSkip });
  items.push({ label: t.note ? 'Edit note…' : 'Add note…', run: opts.onNote });
  items.push({ label: 'Edit…', shortcut: 'E', run: () => openModal({ kind: 'txn', id: t.id }) });
  if (t.source !== 'recurring') items.push({ label: 'Split…', shortcut: '/', run: () => openModal({ kind: 'split', id: t.id }) });
  if (t.source === 'manual') items.push({ label: 'Repeat monthly', run: () => makeRecurring(t) });
  if (t.source === 'recurring' && t.recurringId) {
    const rec = getState().recurring.find((r) => r.id === t.recurringId);
    const month = t.date.slice(0, 7);
    if (rec)
      items.push({
        label: `Stop after ${monthLabel(month, 'short')}`,
        run: () => updateRecurring(rec.id, { endMonth: month }),
        disabled: rec.endMonth === month,
      });
    void addMonths;
  }
  items.push({ separator: true, label: '' });
  if (!inTrash)
    items.push({ label: t.source === 'recurring' ? 'Skip this month (trash)' : 'Move to trash', shortcut: '⌫', run: () => trashTxns([t.id]) });
  if (t.source === 'manual') items.push({ label: 'Delete permanently', danger: true, run: () => deleteTxns([t.id]) });
  return items;
}
