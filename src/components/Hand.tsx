import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Suggestion, Txn } from '../lib/types';
import { CardFace, txnTip } from './CardFace';
import { beginDrag, handEl, QUEUE, useDrag } from '../drag';
import { cardEl } from '../fx';
import { focusTxn } from '../actions';
import { binLabel } from '../lib/rules';
import { useStore } from '../store';

const CW = 168;
const CH = 222;
const MAX = 13;

export function Hand({
  queue,
  activeId,
  suggestions,
  colorOf,
  onMenu,
  onEdit,
  empty,
}: {
  queue: Txn[];
  activeId: string | null;
  suggestions: Map<string, Suggestion | null>;
  colorOf: (binId: string | null) => string;
  onMenu: (t: Txn, e: React.MouseEvent) => void;
  onEdit: (t: Txn) => void;
  empty: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const bins = useStore((s) => s.state.bins);
  const dragId = useDrag((s) => s.session?.txn.id);
  const dropHere = useDrag((s) => s.target === QUEUE);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    handEl.current = el;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => {
      ro.disconnect();
      if (handEl.current === el) handEl.current = null;
    };
  }, []);

  const activeIdx = Math.max(0, queue.findIndex((t) => t.id === activeId));
  const start = queue.length > MAX ? Math.max(0, Math.min(activeIdx - 3, queue.length - MAX)) : 0;
  const visible = queue.slice(start, start + MAX);
  const hiddenAfter = queue.length - start - visible.length;
  const n = visible.length;
  const pad = 90;
  const spacing = n > 1 ? Math.min(CW + 14, (width - pad * 2 - CW) / (n - 1)) : 0;
  const total = spacing * (n - 1) + CW;
  const x0 = (width - total) / 2;
  const mid = (n - 1) / 2;

  return (
    <div ref={ref} className={`hand ${dropHere ? 'drop-here' : ''}`}>
      {n === 0 && <div className="hand-empty">{empty}</div>}
      {start > 0 && (
        <div className="hand-more left" data-tip={`${start} earlier in the queue`}>
          {start}
        </div>
      )}
      {visible.map((t, i) => {
        const active = t.id === (activeId ?? visible[0]?.id);
        const off = i - mid;
        const norm = mid > 0 ? off / mid : 0;
        const rot = active ? 0 : off * Math.min(2.2, 16 / Math.max(n, 1));
        const y = active ? -26 : norm * norm * 9;
        const s = suggestions.get(t.id) ?? null;
        const sColor = s ? colorOf(s.binId) : undefined;
        const style = {
          width: CW,
          height: CH,
          transform: `translate(${x0 + i * spacing}px, ${y}px) rotate(${rot}deg) scale(${active ? 1.06 : 1})`,
          zIndex: active ? 200 : 10 + i,
          '--deal-delay': `${Math.min(i, 12) * 26}ms`,
        } as CSSProperties;
        return (
          <HandCard
            key={t.id}
            t={t}
            active={active}
            hidden={dragId === t.id}
            style={style}
            suggestion={s}
            suggestionColor={sColor}
            suggestionName={s ? binLabel(s.binId, bins) : undefined}
            tip={txnTip(t, s ? `Suggested: ${binLabel(s.binId, bins)} — ${s.reason}` : undefined)}
            onPointerDown={(e) =>
              beginDrag(e, {
                txn: t,
                origin: 'hand',
                variant: 'card',
                color: colorOf,
                onClick: () => focusTxn(t.id),
                onStart: () => focusTxn(t.id),
              })
            }
            onDoubleClick={() => onEdit(t)}
            onContextMenu={(e) => {
              focusTxn(t.id);
              onMenu(t, e);
            }}
          />
        );
      })}
      {hiddenAfter > 0 && (
        <div className="hand-more right" data-tip={`${hiddenAfter} more in the queue`}>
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
  hidden,
  style,
  suggestion,
  suggestionColor,
  suggestionName,
  tip,
  onPointerDown,
  onDoubleClick,
  onContextMenu,
}: {
  t: Txn;
  active: boolean;
  hidden: boolean;
  style: CSSProperties;
  suggestion: Suggestion | null;
  suggestionColor?: string;
  suggestionName?: string;
  tip: string;
  onPointerDown: (e: React.PointerEvent) => void;
  onDoubleClick: () => void;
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
      className={`hand-slot ${active ? 'active' : ''} ${hidden ? 'hidden' : ''}`}
      style={style}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      data-tip={tip}
    >
      <div className="hand-deal">
        <div ref={tiltRef} className="hand-tilt" onPointerMove={onMove} onPointerLeave={onLeave}>
          <CardFace t={t} suggestion={suggestion} suggestionColor={suggestionColor} suggestionName={suggestionName} active={active} />
          <div className="glare" />
        </div>
      </div>
    </div>
  );
}
