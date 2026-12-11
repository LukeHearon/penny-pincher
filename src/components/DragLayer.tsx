import type { CSSProperties } from 'react';
import { useDrag } from '../drag';
import { CardFace, FoldedReceipt, NoteFace } from './CardFace';

/**
 * The card, sticky note or folded receipt following the pointer while dragging. Once a card starts to
 * crumple, the paper layer draws it instead (see paper.ts); this shows the crisp card while
 * the sheet is perfectly flat.
 */
export function DragLayer() {
  const { session, pos, tilt, scale, returning, flat } = useDrag();
  if (!session) return null;
  const { rect, grab, txn, variant, note } = session;
  const show = flat;
  const style: CSSProperties = {
    width: rect.w,
    height: rect.h,
    transform: `translate(${pos.x - grab.x}px, ${pos.y - grab.y}px) rotate(${tilt}deg) scale(${returning ? 1 : scale * 1.04})`,
    transition: returning ? 'transform 220ms cubic-bezier(.3,.7,.3,1)' : 'none',
    visibility: show ? 'visible' : 'hidden',
  };
  return (
    <div className="drag-layer" aria-hidden>
      <div className={`drag-ghost ${note ? 'note' : variant}`} style={{ ...style, transformOrigin: `${grab.x}px ${grab.y}px` }}>
        {note ? (
          <NoteFace color={note.color} text={note.text} />
        ) : variant === 'card' ? (
          <CardFace t={txn} />
        ) : (
          <div className="row-ghost">
            <FoldedReceipt t={txn} />
          </div>
        )}
      </div>
    </div>
  );
}
