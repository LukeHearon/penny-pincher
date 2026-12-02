import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { BinStat } from '../lib/budget';
import { binEls, landingAt, onCatch } from '../fx';
import { money } from '../lib/money';
import { keyLabel } from '../lib/keys';
import { isLight } from '../lib/colors';
import { useStore } from '../store';

/** Animates a number toward its target, holding until any card still in flight has landed. */
export function useLandedValue(binId: string, value: number, live = true) {
  const [shown, setShown] = useState(value);
  const shownRef = useRef(value);
  useEffect(() => {
    const from = shownRef.current;
    if (from === value) return;
    if (!live) {
      shownRef.current = value;
      setShown(value);
      return;
    }
    let raf = 0;
    const wait = Math.max(0, (landingAt.get(binId) ?? 0) - performance.now());
    const timer = setTimeout(() => {
      const start = performance.now();
      const step = (now: number) => {
        const k = Math.min(1, (now - start) / 380);
        const v = Math.round(from + (value - from) * (1 - (1 - k) ** 3));
        shownRef.current = v;
        setShown(v);
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, wait);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [binId, value, live]);
  return shown;
}

interface Pop {
  id: number;
  text: string;
  credit: boolean;
}
let popId = 0;

function BinTileImpl({
  stat,
  color,
  targeted,
  armed,
  learning,
  ghost,
  fixed,
  onPick,
  onAdd,
  onMenu,
}: {
  stat: BinStat;
  color: string;
  targeted: boolean;
  /** A card is waiting, so clicking throws it here. */
  armed: boolean;
  learning: boolean;
  /** Rendered in a month that's sliding out: not a drop target. */
  ghost?: boolean;
  fixed?: boolean;
  onPick: (binId: string, e: React.MouseEvent) => void;
  onAdd: (binId: string) => void;
  onMenu: (binId: string, e: React.MouseEvent) => void;
}) {
  const keyboard = useStore((s) => s.ui.keyboard);
  const { bin } = stat;
  const ref = useRef<HTMLDivElement>(null);
  const [catching, setCatching] = useState(0);
  const [pops, setPops] = useState<Pop[]>([]);
  const spent = useLandedValue(bin.id, stat.spent, !ghost);
  const count = useLandedValue(bin.id, stat.count, !ghost);
  const isIgnore = bin.kind === 'ignore';
  const left = stat.budget - spent;
  const over = !isIgnore && left < 0;
  const pct = isIgnore ? 0 : stat.budget > 0 ? Math.min(1, Math.max(0, spent / stat.budget)) : spent > 0 ? 1 : 0;

  useEffect(() => {
    const el = ref.current;
    if (ghost || !el) return;
    binEls.set(bin.id, el);
    return () => {
      if (binEls.get(bin.id) === el) binEls.delete(bin.id);
    };
  }, [bin.id, ghost]);

  useEffect(() => {
    if (ghost) return;
    return onCatch((id, amount) => {
      if (id !== bin.id) return;
      setCatching((c) => c + 1);
      const p = { id: ++popId, text: amount < 0 ? `+${money(-amount)}` : `−${money(amount)}`, credit: amount < 0 };
      setPops((ps) => [...ps.slice(-3), p]);
      setTimeout(() => setPops((ps) => ps.filter((x) => x.id !== p.id)), 900);
    });
  }, [bin.id, ghost]);

  const style = { '--c': color, '--on-c': isLight(color) ? '#14121c' : '#fff', '--pct': `${pct * 100}%` } as CSSProperties;

  return (
    <div
      ref={ref}
      className={`bin ${isIgnore ? 'ignore' : ''} ${targeted ? 'targeted' : ''} ${over ? 'over' : ''} ${armed ? 'armed' : ''} ${learning ? 'learning' : ''}`}
      style={style}
      onClick={(e) => onPick(bin.id, e)}
      onContextMenu={(e) => onMenu(bin.id, e)}
      data-tip={tip(stat.budget, spent, count, bin.hotkey, fixed, isIgnore)}
    >
      <div key={catching} className={`bin-inner ${catching ? 'catch' : ''}`}>
        <div className="bin-top">
          {bin.hotkey && <kbd className={`bin-key ${keyboard && armed ? 'show' : ''}`}>{keyLabel(bin.hotkey)}</kbd>}
          <span className="bin-name">
            {bin.icon && <span className="bin-icon">{bin.icon}</span>}
            {bin.name}
          </span>
          {fixed && <span className="bin-fixed">↻</span>}
        </div>
        {isIgnore ? (
          <div className="bin-amount small">
            {count}
            <small> item{count === 1 ? '' : 's'}</small>
          </div>
        ) : (
          <div className="bin-amount">
            {money(Math.abs(left), { round: true })}
            <small>{over ? ' over' : ' left'}</small>
          </div>
        )}
        <div className="bin-sub">
          {isIgnore ? (
            <span>not budgeted</span>
          ) : (
            <span>
              {money(spent, { round: true })} / {money(stat.budget, { round: true })}
            </span>
          )}
          {!isIgnore && count > 0 && <span className="bin-count">{count}</span>}
        </div>
        {!isIgnore && (
          <div className="bin-meter">
            <div />
          </div>
        )}
      </div>
      {!ghost && (
        <button
          className="bin-add"
          tabIndex={-1}
          data-tip={`Add to ${bin.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onAdd(bin.id);
          }}
        >
          +
        </button>
      )}
      {pops.map((p) => (
        <div key={p.id} className={`pop ${p.credit ? 'credit' : ''}`}>
          {p.text}
        </div>
      ))}
    </div>
  );
}

function tip(budget: number, spent: number, count: number, hotkey: string | undefined, fixed: boolean | undefined, ignore: boolean) {
  const lines: string[] = [];
  if (!ignore) lines.push(`${money(spent)} spent of ${money(budget)}`);
  lines.push(`${count} transaction${count === 1 ? '' : 's'}`);
  if (fixed) lines.push('Fixed: counted as fully spent every month');
  if (ignore) lines.push('Not counted in the budget');
  if (hotkey) lines.push(`Key: ${keyLabel(hotkey)}`);
  return lines.join('\n');
}

export const BinTile = memo(BinTileImpl);
