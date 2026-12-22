import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { dropBack, liftIntoList } from '../pile';
import { CASH, TRASH, type Txn } from '../lib/types';
import { Popover, openMenu } from './overlays';
import { useDerived } from '../derived';
import { monthOf, todayISO, currentMonth, monthLabel } from '../lib/dates';
import { money, parseEntry, parseMoney } from '../lib/money';
import { binLabel } from '../lib/rules';
import { beginDrag, useDrag } from '../drag';
import { addBin, addRecurring, addTxn, deleteNote, noteToWall, setNote, unfile } from '../actions';
import type { WallNote } from '../lib/types';
import { CardFace, PeekAmount } from './CardFace';
import { CARD_H } from '../lib/hand';
import { txnMenu } from './menus';
import { toast, undo } from '../store';
import { boardApi } from './Board';
import { releaseCarry } from './CarriedTote';

/** The transactions filed in a bin (or the trash) this month. Rows can be dragged to other bins. */
export function BinPeek({
  binId,
  month,
  anchor,
  onClose,
  colorOf,
  onNote,
  onAdd,
}: {
  binId: string;
  month: string;
  anchor: DOMRect;
  onClose: () => void;
  colorOf: (binId: string | null) => string;
  onNote: (t: Txn, rect: DOMRect) => void;
  onAdd: () => void;
}) {
  const { txns, state } = useDerived();
  const dragging = useDrag((s) => s.session?.origin === 'bin');
  const rows = useMemo(
    () => txns.filter((t) => (t.binId === binId || (t.binId === CASH && t.cashBin === binId)) && monthOf(t.date) === month).sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount),
    [txns, binId, month],
  );
  const notes = useMemo(() => state.notes.filter((n) => n.binId === binId && n.month === month), [state.notes, binId, month]);
  // Recurring items belong to their bin, so "Remove all" leaves them in.
  const sortable = rows.filter((t) => t.source !== 'recurring');
  const total = rows.reduce((a, t) => a + t.amount, 0);
  const bin = state.bins.find((b) => b.id === binId);
  const color = colorOf(binId);
  const worldKey = `${binId}|${month}`;
  const listRef = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    void dropBack(worldKey, listRef.current).then(onClose);
  }, [worldKey, onClose]);

  // The bin's paper balls fly up and unfold into the rows; if the list goes away some other
  // way (month change, bin clicked again), they fall straight back in.
  useLayoutEffect(() => {
    liftIntoList(worldKey, listRef.current);
    return () => {
      if (!closing.current) void dropBack(worldKey, null);
    };
  }, [worldKey]);

  return (
    <Popover anchor={anchor} onClose={close} width={256} className={`peek ${dragging ? 'faded' : ''}`} closeOnOutside={!dragging}>
      <div className="peek-head" style={{ '--c': color } as CSSProperties}>
        <span className="peek-name">
          {bin?.icon && <span>{bin.icon} </span>}
          {binLabel(binId, state.bins)}
        </span>
        <span className="peek-total">
          {rows.length} · {total < 0 ? `+${money(-total)}` : money(total)}
        </span>
        {binId !== TRASH && (
          <button className="peek-add" data-tip="Add a transaction to this bin" onClick={onAdd}>
            +
          </button>
        )}
      </div>
      <div ref={listRef} className={`peek-list ${rows.length <= 9 ? 'fits' : ''}`}>
        {rows.length === 0 && notes.length === 0 && <div className="peek-empty">Empty</div>}
        {notes.map((n) => (
          <PeekNote key={n.id} n={n} />
        ))}
        {rows.map((t) => (
          <PeekRow key={t.id} t={t} colorOf={colorOf} onNote={onNote} />
        ))}
      </div>
      {rows.length + notes.length > 0 && (
        <div className="peek-foot muted">
          {binId === TRASH && rows.length > 0 && <div>Not counted anywhere</div>}
          {rows.length > 0 && <div>Click a receipt to send it back · drag to move</div>}
          {notes.length > 0 && <div>Click a sticky note to stick it back on the wall</div>}
          {sortable.length > 0 && (
            <button className="btn peek-clear" onClick={() => {
                unfile(sortable.map((t) => t.id));
                toast({ message: `Sent ${sortable.length} back to the queue`, actions: [{ label: 'Undo', run: undo }] });
              }}>
              Remove all{sortable.length < rows.length ? ` ${sortable.length} (not recurring)` : ''}
            </button>
          )}
        </div>
      )}
    </Popover>
  );
}

/**
 * One filed receipt. The receipt was crumpled, flattened and folded so only its name line shows;
 * the amount floats beside it, outside the paper. Three panels are clipped from the same receipt: the top flap, the strip
 * and the bottom flap. Hovering (after a short pause) springs the flaps open. The open receipt
 * floats (no layout shift) and ignores the pointer, so moving down onto the next row just hands
 * the hover over.
 */
const STRIP = 26;
function PeekRow({ t, colorOf, onNote }: { t: Txn; colorOf: (binId: string | null) => string; onNote: (t: Txn, rect: DOMRect) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  // Where the strip starts in the receipt (centered on the name line), and how tall the receipt is.
  const [geo, setGeo] = useState({ top: 9, h: CARD_H });

  useLayoutEffect(() => {
    const paper = sheetRef.current?.querySelector<HTMLElement>('.rc-paper');
    const line = paper?.querySelector<HTMLElement>('.rc-vendor');
    if (!paper || !line) return;
    const top = Math.max(0, Math.round(line.offsetTop + line.offsetHeight / 2 - STRIP / 2));
    const h = paper.offsetHeight;
    setGeo((g) => (g.top === top && g.h === h ? g : { top, h }));
  }, [t.description, t.note, t.account, t.type, t.source, t.category, t.myCategory]);

  const bottomH = Math.max(0, geo.h - geo.top - STRIP);
  const sheet = (offset: number) => (
    <div className="pk-sheet" style={{ top: offset }}>
      <CardFace t={t} unfolded />
    </div>
  );

  return (
    <div
      ref={ref}
      data-id={t.id}
      style={{ '--shift': `${shift}px` } as CSSProperties}
      className={`peek-row ${t.amount < 0 ? 'credit' : ''}`}
      onPointerEnter={() => {
        // When there's no room below inside the list, float the open receipt up to fit.
        const el = ref.current;
        const list = el?.closest('.peek-list');
        if (!el || !list) return;
        const r = el.getBoundingClientRect();
        const fits = list.classList.contains('fits');
        const bottom = fits ? window.innerHeight : list.getBoundingClientRect().bottom;
        const need = bottomH + 12;
        setShift(-Math.min(Math.max(0, need - (bottom - r.bottom)), 140));
      }}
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
      <div className="pk-group">
        <div className="pk-strip">
          <div ref={sheetRef} className="pk-sheet" style={{ top: -geo.top }}>
            <CardFace t={t} unfolded />
          </div>
        </div>
        <div className="pk-flap pk-top" style={{ height: geo.top }}>
          {sheet(0)}
        </div>
        <div className="pk-flap pk-bot" style={{ height: bottomH }}>
          {sheet(-(geo.top + STRIP))}
        </div>
      </div>
      <PeekAmount t={t} />
    </div>
  );
}

/** A sticky note thrown in here: smoothed out a little, its writing readable. Click to stick it back up. */
function PeekNote({ n }: { n: WallNote }) {
  return (
    <div
      className="peek-row peek-note"
      data-id={`note:${n.id}`}
      data-tip="Sticky note · click to stick it back on the wall"
      onClick={() => noteToWall(n.id)}
      onContextMenu={(e) =>
        openMenu(e, [
          { label: 'Stick it back on the wall', run: () => noteToWall(n.id) },
          { label: 'Throw away for good', danger: true, run: () => deleteNote(n.id) },
        ])
      }
    >
      <div className="pk-note" style={{ '--c': n.color, '--r': `${n.rot / 2}deg` } as CSSProperties}>
        {n.text}
      </div>
    </div>
  );
}

/** Quick custom transaction straight into a bin. */
export function QuickAdd({
  binId,
  month,
  anchor,
  onClose,
  color,
  repeat: startRepeat = false,
}: {
  binId: string;
  month: string;
  anchor: DOMRect;
  onClose: () => void;
  color: string;
  repeat?: boolean;
}) {
  const cash = binId === CASH;
  const [desc, setDesc] = useState('');
  const [amt, setAmt] = useState('');
  const [repeat, setRepeat] = useState(startRepeat);
  const [date, setDate] = useState(month === currentMonth() ? todayISO() : `${month}-01`);
  const descRef = useRef<HTMLInputElement>(null);
  // One path for costs and gains: a leading + means money in.
  const parsed = parseEntry(amt);
  // Extra cash is always money in.
  const amount = cash && parsed !== null ? -Math.abs(parsed) : parsed;
  const saving = useDerived().state.bins.find((b) => b.id === binId)?.saving;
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
        {cash && <div className="qa-title">Extra cash · not tied to a bin</div>}
        {!cash && repeat && <div className="qa-title">Recurring item · paid every month, off the cards</div>}
        <input
          ref={descRef}
          className="qa-desc"
          placeholder={cash ? 'Gift, sale, cash back…' : saving ? 'Transfer, interest, withdrawal…' : repeat ? 'Rent, phone bill…' : 'Description'}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
        />
        <div className="qa-row">
          <input className={`qa-amt ${amount !== null && amount < 0 ? 'gain' : ''}`} placeholder={saving || cash ? '+0.00' : '0.00'} inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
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
        <div className={`qa-hint ${amount !== null && amount < 0 ? 'gain' : ''}`}>
          {cash
            ? 'Money in for this month. Start with + (a plain number is read as + here too).'
            : saving
              ? amount !== null && amount < 0
                ? `Adds ${money(-amount)} to these savings`
                : 'Start with + to put money in. A plain number is paid out of these savings.'
              : amount !== null && amount < 0
                ? `Money in: takes ${money(-amount)} off what this bin has spent`
                : 'A cost. Start with + for money in (a refund, a sale, a gift).'}
        </div>
      </form>
    </Popover>
  );
}

/** Form for a one-month bin: a name, a budget and the category it joins. */
/** Names a new one-month bin. `at`: the screen point it was dragged out of the closet to, where it stands on the floor. */
export function NewBinPopover({ month, anchor, at, onClose }: { month: string; anchor: DOMRect; at?: { x: number; y: number }; onClose: () => void }) {
  const { state } = useDerived();
  const [name, setName] = useState('');
  const [amt, setAmt] = useState('');
  const [groupId, setGroupId] = useState(state.groups[state.groups.length - 1]?.id ?? '');
  const nameRef = useRef<HTMLInputElement>(null);
  const budget = amt.trim() ? parseMoney(amt) : 0;
  const valid = name.trim() && budget !== null && budget >= 0 && groupId;
  useEffect(() => nameRef.current?.focus(), []);
  // Gone some other way (the month changed): a tote waiting on the floor goes back too.
  useEffect(() => () => releaseCarry(false), []);
  const submit = () => {
    if (!valid) return;
    addBin(groupId, { name: name.trim(), budget: budget!, month }, at && ((id) => boardApi.current?.layoutWithNew(id, at.x, at.y) ?? null));
    // The tote waiting on the floor is this bin now.
    releaseCarry(true);
    onClose();
  };
  // Closed without adding: a tote brought out for it goes back in the closet.
  const cancel = () => {
    releaseCarry(false);
    onClose();
  };
  return (
    <Popover anchor={anchor} onClose={cancel} width={300} className="quick-add bin-label-pop">
      <form
        className="qa-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="qa-title">New bin · only in {monthLabel(month)}</div>
        <input ref={nameRef} className="qa-desc" placeholder="Wedding, moving, vet…" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="qa-row">
          <input className="qa-amt" placeholder="Budget 0.00" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
          <select className="qa-date" value={groupId} onChange={(e) => setGroupId(e.target.value)} data-tip="Category (its color)">
            {state.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button type="submit" className="btn primary qa-go" disabled={!valid}>
            Add
          </button>
        </div>
        <div className="qa-hint">Shows on the board and counts in the budget only in {monthLabel(month, 'short')}.</div>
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
