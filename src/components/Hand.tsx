import { NOTE_FITS, noteLines } from '../lib/amazon';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Suggestion, Txn } from '../lib/types';
import { openMenu } from './overlays';
import { noteMenu } from './menus';
import { CardFace, NoteFace } from './CardFace';
import { beginDrag, deckEl, handEl, QUEUE, useDrag } from '../drag';
import { cardEl, rectOf } from '../fx';
import { focusTxn, setNote, skipTxn, splitTxn } from '../actions';
import { getTxns } from '../derived';
import { splitByItems } from '../lib/quicksplit';
import { money } from '../lib/money';
import { binLabel } from '../lib/rules';
import { useStore } from '../store';
import { useSport } from '../sport';
import { CARD_H, CARD_W, fanLayout, HAND_MAX, handItems, windowStart } from '../lib/hand';

/**
 * The hand: a fan of the receipts to sort and the sticky notes held (notes first). Both kinds are
 * dealt from the stack, fanned, raised on hover, and picked up, dragged and thrown the same way
 * (beginDrag in src/drag.ts); only where they can be put down differs.
 */
export function Hand({
  queue,
  activeId,
  suggestions,
  colorOf,
  onMenu,
  onEdit,
  onSplit,
  empty,
}: {
  queue: Txn[];
  /** The raised card: a receipt's id, or a note's key (noteKey). */
  activeId: string | null;
  suggestions: Map<string, Suggestion | null>;
  colorOf: (binId: string | null) => string;
  onMenu: (t: Txn, e: React.MouseEvent) => void;
  onEdit: (t: Txn) => void;
  onSplit: (t: Txn) => void;
  empty: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  // Render again once mounted, so the first cards know where the stack is and are dealt from it.
  const [, setMounted] = useState(false);
  const bins = useStore((s) => s.state.bins);
  const notes = useStore((s) => s.state.notes);
  const flying = useSport((s) => s.flying);
  const items = useMemo(() => handItems(queue, notes, flying), [queue, notes, flying]);
  // The receipt whose note is being written, in place.
  const [writing, setWriting] = useState<string | null>(null);
  const dragId = useDrag((s) => s.session?.txn.id);
  const dropHere = useDrag((s) => s.target === QUEUE);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    handEl.current = el;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    setMounted(true);
    return () => {
      ro.disconnect();
      if (handEl.current === el) handEl.current = null;
    };
  }, []);

  // The visible window only moves when the active card falls outside it (never while hovering).
  const startRef = useRef(0);
  const start = windowStart(items.length, Math.max(0, items.findIndex((it) => it.id === activeId)), startRef.current);
  startRef.current = start;
  const visible = items.slice(start, start + HAND_MAX);
  const hiddenAfter = items.length - start - visible.length;
  const n = visible.length;
  const activeVis = visible.findIndex((it) => it.id === (activeId ?? visible.find((v) => v.kind === 'receipt')?.id));
  const fan = fanLayout(n, width, activeVis);
  // New cards are dealt from the stack of receipts: each starts at the stack, small.
  const handBox = ref.current?.getBoundingClientRect();
  const deckBox = deckEl.current?.getBoundingClientRect();
  const deckAt = handBox && deckBox ? { x: deckBox.left + deckBox.width / 2 - handBox.left, y: deckBox.top + deckBox.height / 2 - handBox.top } : null;
  // Receipts left in the queue after each item, for "put it at the bottom".
  const nextReceipt = (i: number) => {
    for (let j = start + i + 1; j < items.length; j++) if (items[j].kind === 'receipt') return items[j].id;
    for (let j = start + i - 1; j >= 0; j--) if (items[j].kind === 'receipt') return items[j].id;
    return null;
  };

  return (
    <div ref={ref} className={`hand ${dropHere ? 'drop-here' : ''}`} data-help-target="hand">
      {n === 0 && <div className="hand-empty">{empty}</div>}
      {start > 0 && (
        <div className="hand-more left" data-tip={`${start} earlier in the queue`} onClick={() => focusTxn(items[start - 1].id)}>
          {start}
        </div>
      )}
      {visible.map((it, i) => {
        const { x, y, rot, raised } = fan[i];
        const style = {
          width: CARD_W,
          height: CARD_H,
          transform: `translate(${x}px, ${y}px) rotate(${rot}deg) scale(${raised ? 1.06 : 1})`,
          zIndex: raised ? 200 : 10 + i,
          '--raise': raised ? `${-26 - y}px` : '0px',
          '--deal-delay': `${Math.min(i, 12) * 26}ms`,
          ...(deckAt && {
            '--deal-x': `${deckAt.x - (x + CARD_W / 2)}px`,
            '--deal-y': `${deckAt.y - (y + CARD_H / 2)}px`,
            '--deal-r': `${-rot}deg`,
          }),
        } as CSSProperties;
        const shared = {
          raised,
          hidden: dragId === it.id,
          style,
          // While a note is being written, passing over another card doesn't take the receipt away.
          onHover: () => !dragId && !raised && !writing && focusTxn(it.id),
        };
        if (it.kind === 'note') {
          const nt = it.note;
          return (
            <HandSlot
              key={it.id}
              {...shared}
              kind="note"
              tip={'Sticky note in your hand\nDrag it to the wall, or into a bin'}
              onPointerDown={(e) =>
                beginDrag(e, {
                  note: { id: nt.id, color: nt.color, text: nt.text, rot: 0 },
                  origin: 'hand',
                  color: colorOf,
                  rect: rectOf((e.currentTarget as HTMLElement).querySelector('.note-face')!),
                  onClick: () => focusTxn(it.id),
                  onStart: () => focusTxn(it.id),
                })
              }
              onContextMenu={(e) => {
                focusTxn(it.id);
                openMenu(e, noteMenu(nt));
              }}
            >
              <NoteFace color={nt.color} text={nt.text} />
            </HandSlot>
          );
        }
        const t = it.txn;
        const s = suggestions.get(t.id) ?? null;
        return (
          <HandSlot
            key={it.id}
            {...shared}
            kind="receipt"
            tip={t.note && writing !== t.id && t.note.length > NOTE_FITS ? noteLines(t.note) : undefined}
            active={raised}
            onPointerDown={(e) => {
              // Pressing the paper puts the pencil down first, so the receipt leaves with what was just written.
              if (writing) (document.activeElement as HTMLElement | null)?.blur();
              // The note is part of the paper: a click writes on it, a drag from it moves the receipt.
              const onNote = raised && writing !== t.id && !!(e.target as HTMLElement).closest('.rc-note');
              beginDrag(e, {
                txn: getTxns().find((x) => x.id === t.id) ?? t,
                origin: 'hand',
                variant: 'card',
                color: colorOf,
                onClick: () => {
                  focusTxn(t.id);
                  if (onNote) setWriting(t.id);
                },
                onStart: () => focusTxn(t.id),
                onDeck: () => skipTxn(t.id, nextReceipt(i)),
              });
            }}
            onDoubleClick={() => onEdit(t)}
            onContextMenu={(e) => {
              focusTxn(t.id);
              onMenu(t, e);
            }}
            extra={
              raised && (
                <>
                  <SplitByItem t={t} />
                  <button
                    className="card-split"
                    data-help-target="card-split"
                    data-tip="Split: 30, 50%, rest to rent  (/)"
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSplit(t);
                    }}
                  >
                    <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden>
                      <path d="M10 18V11M10 11L4.5 4.5M10 11l5.5-6.5M4.5 4.5v4M4.5 4.5h4M15.5 4.5v4M15.5 4.5h-4" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </>
              )
            }
          >
            <CardFace t={t} suggestion={s} suggestionColor={s ? colorOf(s.binId) : undefined} suggestionName={s ? binLabel(s.binId, bins) : undefined} active={raised} onNote={
              writing === t.id
                ? (text) => {
                    setWriting(null);
                    if (text !== null) setNote(t.id, text);
                  }
                : undefined
            } />
          </HandSlot>
        );
      })}
      {hiddenAfter > 0 && (
        <div className="hand-more right" data-tip={`${hiddenAfter} more in the queue`} onClick={() => focusTxn(items[start + n].id)}>
          <div className="deck-stack" />
          <span>{hiddenAfter}</span>
        </div>
      )}
    </div>
  );
}

/** The gold coin beside the split button, when the note lists priced items: one click makes a receipt of each. */
function SplitByItem({ t }: { t: Txn }) {
  // A part of a split can carry the whole receipt's note: its items are not this part's.
  const parts = useMemo(() => (t.source === 'split' ? null : splitByItems(t.amount, t.note)), [t.source, t.amount, t.note]);
  if (!parts) return null;
  return (
    <button
      className="card-split by-item"
      data-help-target="card-split-items"
      aria-label={`Split into ${parts.length} items`}
      data-tip={`Split into ${parts.length} items\n${parts.map((p) => `${p.note}  ${money(Math.abs(p.amount))}`).join('\n')}`}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        splitTxn(t.id, parts.map((p) => ({ ...p, binId: null })));
      }}
    >
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden>
        <path d="M12 21.5V17.5L6.5 12.5M12 17.5l5.5-5M6.5 15.6v-3.1h3.1M17.5 15.6v-3.1h-3.1" stroke="currentColor" strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <text x="6" y="9.6" textAnchor="middle">$</text>
        <text x="18" y="9.6" textAnchor="middle">$</text>
      </svg>
    </button>
  );
}

/**
 * One card's slot in the fan, for a receipt or a note alike. The slot (the hit area) stays put; only
 * the card inside it lifts, so lifting a card can't move it out from under the pointer and start a hover loop.
 */
function HandSlot({
  kind,
  active,
  raised,
  hidden,
  style,
  tip,
  onHover,
  onPointerDown,
  onDoubleClick,
  onContextMenu,
  extra,
  children,
}: {
  kind: 'receipt' | 'note';
  /** The selected receipt: the one the keyboard and the split button act on. */
  active?: boolean;
  /** Shown lifted and highlighted. */
  raised: boolean;
  hidden: boolean;
  style: CSSProperties;
  tip?: string;
  onHover: () => void;
  onPointerDown: (e: React.PointerEvent) => void;
  onDoubleClick?: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    cardEl.current = el;
    return () => {
      if (cardEl.current === el) cardEl.current = null;
    };
  }, [active]);

  // Subtle 3D tilt toward the pointer.
  const onMove = (e: React.PointerEvent) => {
    const el = tiltRef.current;
    if (!el || e.buttons) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty('--rx', `${(-py * 10).toFixed(2)}deg`);
    el.style.setProperty('--ry', `${(px * 12).toFixed(2)}deg`);
    el.style.setProperty('--gx', `${(px + 0.5) * 100}%`);
    el.style.setProperty('--gy', `${(py + 0.5) * 100}%`);
  };
  const onLeave = () => {
    const el = tiltRef.current;
    if (!el) return;
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
  };

  return (
    <div
      ref={ref}
      className={`hand-slot ${kind === 'note' ? 'note' : ''} ${raised ? 'active' : ''} ${hidden ? 'hidden' : ''}`}
      style={style}
      data-tip={tip}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onPointerMove={(e) => !e.buttons && onHover()}
    >
      <div className="hand-deal">
        <div ref={tiltRef} className="hand-tilt" onPointerMove={onMove} onPointerLeave={onLeave}>
          {children}
          <div className="glare" />
          {extra}
        </div>
      </div>
    </div>
  );
}
