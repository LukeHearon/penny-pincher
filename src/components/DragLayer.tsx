import type { CSSProperties } from 'react';
import { useDrag } from '../drag';
import { CardFace } from './CardFace';
import { money } from '../lib/money';
import { shortDate } from '../lib/dates';

/** The card (or row) following the pointer while dragging. */
export function DragLayer() {
  const { session, pos, tilt, returning } = useDrag();
  if (!session) return null;
  const { rect, grab, txn, variant } = session;
  const style: CSSProperties = {
    width: rect.w,
    height: rect.h,
    transform: `translate(${pos.x - grab.x}px, ${pos.y - grab.y}px) rotate(${tilt}deg) scale(${returning ? 1 : 1.04})`,
    transition: returning ? 'transform 190ms cubic-bezier(.3,.7,.3,1)' : 'none',
  };
  return (
    <div className="drag-layer" aria-hidden>
      <div className={`drag-ghost ${variant}`} style={style}>
        {variant === 'card' ? (
          <CardFace t={txn} />
        ) : (
          <div className="row-ghost">
            <span className="rg-desc">{txn.description}</span>
            <span className="rg-date">{shortDate(txn.date)}</span>
            <span className="rg-amt">{money(txn.amount)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
