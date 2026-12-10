import { useEffect, useRef, useState } from 'react';
import { TRASH } from '../lib/types';
import { binEls, onCatch } from '../fx';
import { useDrag } from '../drag';
import { useLandedValue } from './BinTile';
import { BinPile } from './BinPile';
import type { PileItem } from '../pile';
import { CAN } from '../scene/view';

/** The can is a little narrower than a tote, so with its lid it takes about the same room. */
const CAN_W = 140;

/**
 * A round metal garbage can (a 3D model, see scene/models.ts), seen from the same angle as the
 * bins and the same width, so it sits on the board's grid as the last cluster. Trashed receipts
 * land inside it as paper balls. Its lid swings open while you drag.
 */
export function TrashCan({
  items,
  month,
  ghost,
  onOpen,
}: {
  items: PileItem[];
  month: string;
  /** Rendered in a month that's sliding out: not a drop target. */
  ghost?: boolean;
  onOpen: (rect: DOMRect) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const targeted = useDrag((s) => !ghost && s.target === TRASH);
  const dragging = useDrag((s) => !ghost && !!s.session);
  const [bump, setBump] = useState(0);
  const shown = useLandedValue(TRASH, items.length, !ghost);

  useEffect(() => {
    const el = ref.current;
    if (ghost || !el) return;
    binEls.set(TRASH, el);
    return () => {
      if (binEls.get(TRASH) === el) binEls.delete(TRASH);
    };
  }, [ghost]);

  useEffect(() => (ghost ? undefined : onCatch((id) => id === TRASH && setBump((b) => b + 1))), [ghost]);

  return (
    <button
      ref={ref}
      data-help-target="trash"
      className={`can ${targeted ? 'targeted' : ''} ${dragging ? 'awake' : ''}`}
      onClick={() => ref.current && onOpen(ref.current.getBoundingClientRect())}
      data-tip={`Trash${shown ? ` · ${shown} this month` : ''}\nTrashed transactions don't count anywhere`}
    >
      <div className="bin-top can-top">
        <span className="bin-name">🗑 Trash</span>
        {shown > 0 && <span className="bin-count">{shown}</span>}
      </div>
      <div key={bump} className={`can-body ${bump ? 'bump' : ''}`}>
        <BinPile binId={TRASH} worldKey={`${TRASH}|${month}`} items={items} model={CAN} color="#a19eb0" width={CAN_W} live={!ghost} />
      </div>
    </button>
  );
}
