import { useEffect, useRef, useState } from 'react';
import { TRASH } from '../lib/types';
import { binEls, onCatch } from '../fx';
import { useDrag } from '../drag';
import { useLandedValue } from './BinTile';
import { BinPile } from './BinPile';

const NONE: { id: string; amount: number }[] = [];

/**
 * A round metal garbage can, seen from the same angle as the bins: trashed receipts land inside
 * it as paper balls. Its lid swings open while you're dragging toward it.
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
        <svg className="can-back" viewBox="0 0 132 150" aria-hidden>
          <defs>
            <linearGradient id="can-metal" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#3b3947" />
              <stop offset="0.22" stopColor="#8f8c9e" />
              <stop offset="0.38" stopColor="#b9b6c6" />
              <stop offset="0.6" stopColor="#77748a" />
              <stop offset="1" stopColor="#2d2b37" />
            </linearGradient>
            <radialGradient id="can-hole" cx="0.5" cy="0.35" r="0.7">
              <stop offset="0" stopColor="#1a1822" />
              <stop offset="1" stopColor="#07060b" />
            </radialGradient>
          </defs>
          {/* Lid, hinged at the back. */}
          <g className="can-lid">
            <ellipse cx="66" cy="38" rx="60" ry="21" fill="#6f6c80" />
            <ellipse cx="66" cy="35" rx="58" ry="19" fill="url(#can-metal)" />
            <path d="M54 30 q12 -9 24 0" stroke="#2d2b37" strokeWidth="4" fill="none" strokeLinecap="round" />
          </g>
          {/* Body: a tapered, ribbed cylinder. */}
          <path d="M8 44 L20 138 Q66 150 112 138 L124 44 Z" fill="url(#can-metal)" />
          <path
            d="M28 50 L35 136 M46 52 L50 140 M66 52 L66 141 M86 52 L82 140 M104 50 L97 136"
            stroke="rgba(0,0,0,0.28)"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path d="M31 50 L38 136 M49 52 L53 140 M69 52 L69 141 M89 52 L85 140 M107 50 L100 136" stroke="rgba(255,255,255,0.16)" strokeWidth="1.2" />
          {/* The opening and the back half of the rim. */}
          <ellipse cx="66" cy="44" rx="58" ry="22" fill="#9d9aac" />
          <ellipse cx="66" cy="44" rx="56" ry="20" fill="url(#can-hole)" />
        </svg>
        <div className="can-pile">
          <BinPile binId={TRASH} worldKey={`${TRASH}|${month}`} items={items ?? NONE} width={112} height={40} back={0} rim={44} shape="round" live />
        </div>
        <svg className="can-front" viewBox="0 0 132 150" aria-hidden>
          {/* Front half of the rolled rim, over the pile. */}
          <path d="M8 44 A58 22 0 0 0 124 44" fill="none" stroke="#c9c6d6" strokeWidth="4" />
          <path d="M9 46 A57 22 0 0 0 123 46" fill="none" stroke="rgba(0,0,0,0.35)" strokeWidth="1.5" />
        </svg>
      </div>
      {shown > 0 && <span className="trash-count">{shown}</span>}
    </button>
  );
}
