import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useMonthSummary, useDerived } from '../derived';
import { useStore } from '../store';
import { BinTile } from './BinTile';
import { TrashCan } from './TrashCan';
import { binLive } from '../lib/budget';
import { monthLabel } from '../lib/dates';
import { TRASH, type Month } from '../lib/types';

const NONE: { id: string; amount: number }[] = [];

interface Layer {
  month: Month;
  phase: 'idle' | 'in' | 'out';
  dir: 1 | -1;
  key: number;
}

export interface BoardProps {
  targetId: string | null;
  suggestedId: string | null;
  armed: boolean;
  learning: boolean;
  onPick: (binId: string, e: React.MouseEvent) => void;
  onAdd: (binId: string) => void;
  onMenu: (binId: string, e: React.MouseEvent) => void;
  /** Open the trash can's list. */
  onTrash: (rect: DOMRect) => void;
  /** Open the form for a new one-month bin. */
  onNewBin: (rect: DOMRect) => void;
}

/** The bins, clustered by category. Months slide horizontally when you change them. */
export function Board(props: BoardProps) {
  const month = useStore((s) => s.ui.month);
  const dir = useStore((s) => s.ui.monthDir);
  const keyRef = useRef(0);
  const [layers, setLayers] = useState<Layer[]>([{ month, phase: 'idle', dir, key: 0 }]);

  useEffect(() => {
    setLayers((ls) => {
      const cur = ls[ls.length - 1];
      if (cur.month === month) return ls;
      return [
        { ...cur, phase: 'out', dir },
        { month, phase: 'in', dir, key: ++keyRef.current },
      ];
    });
    const t = setTimeout(() => setLayers((ls) => [{ ...ls[ls.length - 1], phase: 'idle' }]), 420);
    return () => clearTimeout(t);
  }, [month, dir]);

  return (
    <div className="board">
      {layers.map((l) => (
        <div key={l.key} className={`board-layer ${l.phase} ${l.dir > 0 ? 'fwd' : 'back'}`}>
          <BoardMonth month={l.month} ghost={l.phase === 'out'} {...props} />
        </div>
      ))}
    </div>
  );
}

const BoardMonth = memo(function BoardMonth({
  month,
  ghost,
  targetId,
  suggestedId,
  armed,
  learning,
  onPick,
  onAdd,
  onMenu,
  onTrash,
  onNewBin,
}: BoardProps & { month: Month; ghost: boolean }) {
  const summary = useMonthSummary(month);
  const { colors, state, txns } = useDerived();
  const stats = new Map(summary.stats.map((s) => [s.bin.id, s]));
  // Every transaction in each bin this month: they're the paper balls in its pile.
  const itemsByBin = useMemo(() => {
    const m = new Map<string, { id: string; amount: number }[]>();
    for (const t of txns) {
      if (!t.binId || t.date.slice(0, 7) !== month) continue;
      let l = m.get(t.binId);
      if (!l) m.set(t.binId, (l = []));
      l.push({ id: t.id, amount: t.amount });
    }
    return m;
  }, [txns, month]);
  const ref = useRef<HTMLDivElement>(null);
  const live = state.bins.filter((b) => binLive(b, month));
  useFitZoom(ref, `${live.map((b) => b.id).join()}|${state.groups.length}`);
  const fixedBins = new Set(
    state.recurring.filter((r) => r.startMonth <= month && (!r.endMonth || r.endMonth >= month)).map((r) => r.binId),
  );

  return (
    <div ref={ref} className="clusters">
      {state.groups.map((g) => {
        const bins = live.filter((b) => b.groupId === g.id);
        if (!bins.length) return null;
        return (
          <section key={g.id} className="cluster" style={{ '--g': g.color } as CSSProperties}>
            <h3 className="cluster-name">{g.name}</h3>
            <div className="cluster-bins">
              {bins.map((b) => (
                <div key={b.id} className={`bin-wrap ${!ghost && suggestedId === b.id ? 'suggested' : ''} ${b.month ? 'one-month' : ''}`}>
                  <BinTile
                    stat={stats.get(b.id)!}
                    color={colors.get(b.id) ?? g.color}
                    targeted={!ghost && targetId === b.id}
                    armed={armed}
                    learning={learning}
                    ghost={ghost}
                    fixed={fixedBins.has(b.id)}
                    items={itemsByBin.get(b.id) ?? NONE}
                    month={month}
                    onPick={onPick}
                    onAdd={onAdd}
                    onMenu={onMenu}
                  />
                </div>
              ))}
            </div>
          </section>
        );
      })}
      <section className="cluster cluster-trash">
        <div className="cluster-bins">
          <TrashCan items={itemsByBin.get(TRASH) ?? NONE} month={month} ghost={ghost} onOpen={onTrash} />
          {!ghost && (
            <button
              className="new-bin"
              onClick={(e) => onNewBin(e.currentTarget.getBoundingClientRect())}
              data-tip={`Add a bin for ${monthLabel(month)} only (a wedding, a move…)`}
            >
              + Bin
            </button>
          )}
        </div>
      </section>
    </div>
  );
});

/**
 * Shrink the bins (CSS zoom, so they also re-wrap into the wider space) until every one fits in
 * the board without scrolling. Re-fits when the board resizes or the bins change.
 */
function useFitZoom(ref: RefObject<HTMLDivElement>, key: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const fits = () => box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth + 1;
    const fit = () => {
      el.style.zoom = '1';
      if (fits()) return;
      let lo = 0.3;
      let hi = 1;
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        el.style.zoom = String(mid);
        if (fits()) lo = mid;
        else hi = mid;
      }
      el.style.zoom = String(lo);
    };
    fit();
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    });
    ro.observe(box);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [ref, key]);
}
