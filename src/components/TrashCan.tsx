import { useEffect, useRef, useState } from 'react';
import { TRASH } from '../lib/types';
import { binEls, onCatch } from '../fx';
import { useDrag } from '../drag';
import { useLandedValue } from './BinTile';

/** Gray trash can in the corner: a drop target for transactions that shouldn't count. */
export function TrashCan({ count, onOpen }: { count: number; onOpen: (rect: DOMRect) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const targeted = useDrag((s) => s.target === TRASH);
  const dragging = useDrag((s) => !!s.session);
  const [bump, setBump] = useState(0);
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
      className={`trash ${targeted ? 'targeted' : ''} ${dragging ? 'awake' : ''}`}
      onClick={() => ref.current && onOpen(ref.current.getBoundingClientRect())}
      data-tip={`Trash${shown ? ` · ${shown} this month` : ''}`}
    >
      <svg key={bump} className={bump ? 'bump' : ''} viewBox="0 0 32 32" width="30" height="30" aria-hidden>
        <g className="lid">
          <rect x="7" y="7" width="18" height="3" rx="1.5" />
          <rect x="13" y="4.5" width="6" height="3" rx="1.2" />
        </g>
        <path d="M9 12h14l-1.3 14.2a2 2 0 0 1-2 1.8h-7.4a2 2 0 0 1-2-1.8z" />
        <path className="ribs" d="M13.5 15v9M16 15v9M18.5 15v9" />
      </svg>
      {shown > 0 && <span className="trash-count">{shown}</span>}
    </button>
  );
}
