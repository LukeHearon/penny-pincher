import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { TRASH, type Txn } from '../lib/types';
import { Popover, openMenu } from './overlays';
import { useDerived } from '../derived';
import { monthOf, shortDate, todayISO, currentMonth } from '../lib/dates';
import { money, parseMoney } from '../lib/money';
import { titleCase } from '../lib/text';
import { vendorOf, binLabel } from '../lib/rules';
import { beginDrag, useDrag } from '../drag';
import { addRecurring, addTxn, setNote, unfile } from '../actions';
import { txnTip } from './CardFace';
import { txnMenu } from './menus';

/** The transactions filed in a bin (or the trash) this month. Rows can be dragged to other bins. */
export function BinPeek({
  binId,
  month,
  anchor,
  onClose,
  colorOf,
  onNote,
}: {
  binId: string;
  month: string;
  anchor: DOMRect;
  onClose: () => void;
  colorOf: (binId: string | null) => string;
  onNote: (t: Txn, rect: DOMRect) => void;
}) {
  const { txns, state } = useDerived();
  const dragging = useDrag((s) => s.session?.origin === 'bin');
  const rows = useMemo(
    () => txns.filter((t) => t.binId === binId && monthOf(t.date) === month).sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount),
    [txns, binId, month],
  );
  const total = rows.reduce((a, t) => a + t.amount, 0);
  const bin = state.bins.find((b) => b.id === binId);
  const color = colorOf(binId);

  return (
    <Popover anchor={anchor} onClose={onClose} width={340} className={`peek ${dragging ? 'faded' : ''}`} closeOnOutside={!dragging}>
      <div className="peek-head" style={{ '--c': color } as CSSProperties}>
        <span className="peek-name">
          {bin?.icon && <span>{bin.icon} </span>}
          {binLabel(binId, state.bins)}
        </span>
        <span className="peek-total">
          {rows.length} · {total < 0 ? `+${money(-total)}` : money(total)}
        </span>
      </div>
      <div className="peek-list">
        {rows.length === 0 && <div className="peek-empty">Empty</div>}
        {rows.map((t) => (
          <div
            key={t.id}
            className={`peek-row ${t.amount < 0 ? 'credit' : ''}`}
            data-tip={txnTip(t)}
            onPointerDown={(e) =>
              beginDrag(e, {
                txn: t,
                origin: 'bin',
                variant: 'row',
                color: colorOf,
                onClick: () => unfile([t.id]),
              })
            }
            onContextMenu={(e) =>
              openMenu(
                e,
                txnMenu(t, {
                  onNote: () => onNote(t, (e.currentTarget as HTMLElement).getBoundingClientRect()),
                }),
              )
            }
          >
            <span className="pr-vendor">
              {titleCase(vendorOf(t.description) || t.description)}
              {t.source === 'recurring' && <span className="pr-mark">↻</span>}
              {t.source === 'manual' && <span className="pr-mark">+</span>}
              {t.note && <span className="pr-mark">✎</span>}
            </span>
            <span className="pr-date">{shortDate(t.date)}</span>
            <span className="pr-amt">{t.amount < 0 ? `+${money(-t.amount)}` : money(t.amount)}</span>
          </div>
        ))}
      </div>
      {binId === TRASH && rows.length > 0 && <div className="peek-foot muted">Not counted anywhere</div>}
    </Popover>
  );
}

/** Quick custom transaction straight into a bin. */
export function QuickAdd({ binId, month, anchor, onClose, color }: { binId: string; month: string; anchor: DOMRect; onClose: () => void; color: string }) {
  const [desc, setDesc] = useState('');
  const [amt, setAmt] = useState('');
  const [repeat, setRepeat] = useState(false);
  const [date, setDate] = useState(month === currentMonth() ? todayISO() : `${month}-01`);
  const descRef = useRef<HTMLInputElement>(null);
  const amount = parseMoney(amt);
  const valid = desc.trim() && amount !== null && amount !== 0;

  useEffect(() => descRef.current?.focus(), []);

  const submit = () => {
    if (!valid) return;
    if (repeat) {
      addRecurring({ description: desc.trim(), amount: amount!, binId, startMonth: date.slice(0, 7), day: Number(date.slice(8, 10)) || 1 });
    } else {
      addTxn({ date, description: desc.trim(), amount: amount!, binId });
    }
    onClose();
  };

  return (
    <Popover anchor={anchor} onClose={onClose} width={340} className="quick-add">
      <form
        className="qa-form"
        style={{ '--c': color } as CSSProperties}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          // Enter always adds, even when the repeat toggle has focus.
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        }}
      >
        <input ref={descRef} className="qa-desc" placeholder="Description" value={desc} onChange={(e) => setDesc(e.target.value)} />
        <div className="qa-row">
          <input className="qa-amt" placeholder="0.00" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
          <input className="qa-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <button
            type="button"
            className={`qa-repeat ${repeat ? 'on' : ''}`}
            data-tip={repeat ? 'Repeats every month' : 'Repeat every month'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setRepeat((r) => !r)}
          >
            ↻
          </button>
          <button type="submit" className="btn primary qa-go" disabled={!valid}>
            Add
          </button>
        </div>
      </form>
    </Popover>
  );
}

export function NotePopover({ t, anchor, onClose }: { t: Txn; anchor: DOMRect; onClose: () => void }) {
  const [text, setText] = useState(t.note ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const save = () => {
    if ((t.note ?? '') !== text.trim()) setNote(t.id, text.trim());
    onClose();
  };
  return (
    <Popover anchor={anchor} onClose={save} width={280} className="note-pop">
      <div className="note-title">{t.description}</div>
      <textarea
        ref={ref}
        rows={3}
        placeholder="Note"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            save();
          }
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      />
    </Popover>
  );
}
