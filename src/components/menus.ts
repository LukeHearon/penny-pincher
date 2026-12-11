import { TRASH, type Txn, type WallNote } from '../lib/types';
import type { MenuItem } from './overlays';
import { deleteNote, deleteTxns, fileNote, makeRecurring, noteToHand, noteToWall, trashTxns, unfile, updateNote, updateRecurring } from '../actions';
import { noteSpot, randomNoteColor } from '../lib/notes';
import { openModal, getState, useStore } from '../store';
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

/** Right-click menu for a sticky note, on the wall or in the hand. `onWrite`: write on it (on the wall). */
export function noteMenu(n: WallNote, opts: { onWrite?: () => void } = {}): MenuItem[] {
  const spot = noteSpot(n);
  return [
    ...(opts.onWrite ? [{ label: 'Write on it', run: opts.onWrite }] : []),
    spot === 'hand' ? { label: 'Stick it on the wall', run: () => noteToWall(n.id) } : { label: 'Take it in hand', run: () => noteToHand(n.id) },
    { label: 'Change color', run: () => updateNote(n.id, { color: randomNoteColor(n.color) }, 'changed note color') },
    { separator: true, label: '' },
    { label: 'Throw in the trash', run: () => fileNote(n.id, TRASH, useStore.getState().ui.month) },
    { label: 'Throw away for good', danger: true, run: () => deleteNote(n.id) },
  ];
}
