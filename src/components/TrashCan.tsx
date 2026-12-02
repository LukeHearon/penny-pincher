import { useEffect, useRef, useState } from 'react';
import { TRASH } from '../lib/types';
import { binEls, onCatch } from '../fx';
import { useDrag } from '../drag';
import { useLandedValue } from './BinTile';
import { BinPile } from './BinPile';
import { CAN } from '../scene/view';

const CAN_W = 136;

const NONE: { id: string; amount: number }[] = [];

/**
 * A round metal garbage can (a 3D model, see scene/models.ts), seen from the same angle as the
 * bins: trashed receipts land inside it as paper balls. Its lid swings open while you drag.
 */
export function TrashCan({ items, month, onOpen }: { items: { id: string; amount: number }[]; month: string; onOpen: (rect: DOMRect) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const targeted = useDrag((s) => s.target === TRASH);
  const dragging = useDrag((s) => !!s.session);
  const [bump, setBump] = useState(0);
  const count = items.length;
  const shown = useLandedValue(TRASH, count);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    binEls.set(TRASH, el);
    return () => {
      if (binEls.get(TRASH) === el) binEls.delete(TRASH);
    };
  }, []);

  useEffect(() => onCatch((id) => id === TRASH && setBump((b) => b + 1)), []);

  return (
    <button
      ref={ref}
      className={`can ${targeted ? 'targeted' : ''} ${dragging ? 'awake' : ''}`}
      onClick={() => ref.current && onOpen(ref.current.getBoundingClientRect())}
      data-tip={`Trash${shown ? ` · ${shown} this month` : ''}\nTrashed transactions don't count anywhere`}
    >
      <div key={bump} className={`can-body ${bump ? 'bump' : ''}`}>
        <BinPile binId={TRASH} worldKey={`${TRASH}|${month}`} items={items ?? NONE} model={CAN} color="#a19eb0" width={CAN_W} live />
      </div>
      {shown > 0 && <span className="trash-count">{shown}</span>}
    </button>
  );
}
