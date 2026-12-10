import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Suggestion, Txn } from '../lib/types';
import { CardFace } from './CardFace';
import { beginDrag, deckEl, handEl, QUEUE, useDrag } from '../drag';
import { cardEl } from '../fx';
import { focusTxn, skipTxn } from '../actions';
import { binLabel } from '../lib/rules';
import { useStore } from '../store';
import { HandNotes } from './HandNotes';
import { handNoteFan, noteSpot } from '../lib/notes';

const CW = 168;
const CH = 264;
const MAX = 13;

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
  const allNotes = useStore((s) => s.state.notes);
  // Sticky notes held in the hand sit in a fan at its right edge; the cards use the room left over.
  const notes = useMemo(() => allNotes.filter((n) => noteSpot(n) === 'hand'), [allNotes]);
  const fan = handNoteFan(notes.length, 230);
  const reserve = notes.length ? fan.width + 16 : 0;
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
  const activeIdx = Math.max(0, queue.findIndex((t) => t.id === activeId));
  let start = 0;
  if (queue.length > MAX) {
    start = Math.max(0, Math.min(startRef.current, queue.length - MAX));
    if (activeIdx < start) start = Math.max(0, activeIdx - 2);
    else if (activeIdx >= start + MAX) start = Math.min(queue.length - MAX, activeIdx - MAX + 3);
  }
  startRef.current = start;
  const visible = queue.slice(start, start + MAX);
  const hiddenAfter = queue.length - start - visible.length;
  const n = visible.length;
  const pad = 90;
  const spacing = n > 1 ? Math.min(CW + 14, (width - reserve - pad * 2 - CW) / (n - 1)) : 0;
  const total = spacing * (n - 1) + CW;
  const x0 = (width - reserve - total) / 2;
  const mid = (n - 1) / 2;
  // Everything left of the active card shifts left, everything right shifts right, so it shows in full.
  const activeVis = visible.findIndex((t) => t.id === (activeId ?? visible[0]?.id));
  const d = Math.max(0, CW * 0.9 - spacing);
  // New cards are dealt from the stack of receipts: each starts at the stack, small.
  const handBox = ref.current?.getBoundingClientRect();
  const deckBox = deckEl.current?.getBoundingClientRect();
  const deckAt = handBox && deckBox ? { x: deckBox.left + deckBox.width / 2 - handBox.left, y: deckBox.top + deckBox.height / 2 - handBox.top } : null;
  const xs = visible.map((_, i) => x0 + i * spacing + (activeVis < 0 || i === activeVis ? 0 : i < activeVis ? -d : d));

  return (
    <div ref={ref} className={`hand ${dropHere ? 'drop-here' : ''}`} data-help-target="hand">
      {n === 0 && <div className="hand-empty">{empty}</div>}
      {start > 0 && (
        <div className="hand-more left" data-tip={`${start} earlier in the queue`} onClick={() => focusTxn(queue[start - 1].id)}>
          {start}
        </div>
      )}
      {visible.map((t, i) => {
        const active = t.id === (activeId ?? visible[0]?.id);
        const off = i - mid;
        const norm = mid > 0 ? off / mid : 0;
        // Hovering a card makes it the active one, so the active card is the raised one.
        const raised = active;
        const rot = raised ? 0 : off * Math.min(2.2, 16 / Math.max(n, 1));
        // The slot (the hit area) stays put; only the card inside it lifts, so lifting a card can't
        // move it out from under the pointer and start a hover loop.
        const y = norm * norm * 9;
        const s = suggestions.get(t.id) ?? null;
        const sColor = s ? colorOf(s.binId) : undefined;
        const style = {
          width: CW,
          height: CH,
          transform: `translate(${xs[i]}px, ${y}px) rotate(${rot}deg) scale(${raised ? 1.06 : 1})`,
          zIndex: raised ? 200 : 10 + i,
          '--raise': raised ? `${-26 - y}px` : '0px',
          '--deal-delay': `${Math.min(i, 12) * 26}ms`,
          ...(deckAt && {
            '--deal-x': `${deckAt.x - (xs[i] + CW / 2)}px`,
            '--deal-y': `${deckAt.y - (y + CH / 2)}px`,
            '--deal-r': `${-rot}deg`,
          }),
        } as CSSProperties;
        return (
          <HandCard
            key={t.id}
            t={t}
            active={active}
            raised={raised}
            hidden={dragId === t.id}
            style={style}
            suggestion={s}
            suggestionColor={sColor}
            suggestionName={s ? binLabel(s.binId, bins) : undefined}
            onHover={() => !dragId && !active && focusTxn(t.id)}
            onPointerDown={(e) =>
              beginDrag(e, {
                txn: t,
                origin: 'hand',
                variant: 'card',
                color: colorOf,
                onClick: () => focusTxn(t.id),
                onStart: () => focusTxn(t.id),
                onDeck: () => skipTxn(t.id, queue[start + i + 1]?.id ?? queue[start + i - 1]?.id ?? null),
              })
            }
            onDoubleClick={() => onEdit(t)}
            onSplit={() => onSplit(t)}
            onContextMenu={(e) => {
              focusTxn(t.id);
              onMenu(t, e);
            }}
          />
        );
      })}
      {notes.length > 0 && <HandNotes notes={notes} step={fan.step} />}
      {hiddenAfter > 0 && (
        <div className="hand-more right" data-tip={`${hiddenAfter} more in the queue`} onClick={() => focusTxn(queue[start + n].id)}>
          <div className="deck-stack" />
          <span>{hiddenAfter}</span>
        </div>
      )}
    </div>
  );
}

function HandCard({
  t,
  active,
  raised,
  hidden,
  style,
  suggestion,
  suggestionColor,
  suggestionName,
  onHover,
  onPointerDown,
  onDoubleClick,
  onSplit,
  onContextMenu,
}: {
  t: Txn;
  active: boolean;
  /** Shown lifted and highlighted (the selected card, or the hovered one while hovering). */
  raised: boolean;
  hidden: boolean;
  style: CSSProperties;
  suggestion: Suggestion | null;
  suggestionColor?: string;
  suggestionName?: string;
  onHover: () => void;
  onPointerDown: (e: React.PointerEvent) => void;
  onDoubleClick: () => void;
  onSplit: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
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
      className={`hand-slot ${raised ? 'active' : ''} ${hidden ? 'hidden' : ''}`}
      style={style}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onPointerMove={(e) => !e.buttons && onHover()}
    >
      <div className="hand-deal">
        <div ref={tiltRef} className="hand-tilt" onPointerMove={onMove} onPointerLeave={onLeave}>
          <CardFace t={t} suggestion={suggestion} suggestionColor={suggestionColor} suggestionName={suggestionName} active={raised} />
          <div className="glare" />
          {raised && (
            <button
              className="card-split"
              data-help-target="card-split"
              data-tip="Split: 30, 50%, rest to rent  (/)"
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onSplit();
              }}
            >
              <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden>
                <path d="M10 18V11M10 11L4.5 4.5M10 11l5.5-6.5M4.5 4.5v4M4.5 4.5h4M15.5 4.5v4M15.5 4.5h-4" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
