import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useMonthSummary, useDerived } from '../derived';
import { useStore } from '../store';
import { BinTile } from './BinTile';
import type { Month } from '../lib/types';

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
}: BoardProps & { month: Month; ghost: boolean }) {
  const summary = useMonthSummary(month);
  const { colors, state } = useDerived();
  const stats = new Map(summary.stats.map((s) => [s.bin.id, s]));
  const fixedBins = new Set(
    state.recurring.filter((r) => r.followBudget && r.startMonth <= month && (!r.endMonth || r.endMonth >= month)).map((r) => r.binId),
  );

  return (
    <div className="clusters">
      {state.groups.map((g) => {
        const bins = state.bins.filter((b) => b.groupId === g.id && !b.archived);
        if (!bins.length) return null;
        return (
          <section key={g.id} className="cluster" style={{ '--g': g.color } as CSSProperties}>
            <h3 className="cluster-name">{g.name}</h3>
            <div className="cluster-bins">
              {bins.map((b) => (
                <div key={b.id} className={`bin-wrap ${!ghost && suggestedId === b.id ? 'suggested' : ''}`}>
                  <BinTile
                    stat={stats.get(b.id)!}
                    color={colors.get(b.id) ?? g.color}
                    targeted={!ghost && targetId === b.id}
                    armed={armed}
                    learning={learning}
                    ghost={ghost}
                    fixed={fixedBins.has(b.id)}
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
    </div>
  );
});
