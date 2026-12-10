import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { BinStat } from '../lib/budget';
import { binEls, landingAt, onCatch } from '../fx';
import { money } from '../lib/money';
import { keyLabel } from '../lib/keys';
import { monthLabel } from '../lib/dates';
import { isLight } from '../lib/colors';
import { useStore } from '../store';
import { BinPile } from './BinPile';
import type { PileItem } from '../pile';
import { TOTE } from '../scene/view';

/** Width of a bin on the board (its 3D tote is fitted to this). */
export const BIN_W = 160;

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
  items,
  month,
}: {
  items: PileItem[];
  month: string;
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
  const saving = !isIgnore && !!bin.saving;
  const left = stat.budget - spent;
  // Savings: money in (−spent) against the monthly target; red until the target is reached.
  const saved = -spent;
  const balance = useLandedValue(`${bin.id}:bal`, stat.balance, !ghost);
  const reached = saving && saved >= stat.budget && (stat.budget > 0 || saved > 0);
  const short = saving && !reached;
  const over = !isIgnore && !saving && left < 0;
  const pct = isIgnore
    ? 0
    : saving
      ? stat.budget > 0
        ? Math.min(1, Math.max(0, saved / stat.budget))
        : saved > 0
          ? 1
          : 0
      : stat.budget > 0
        ? Math.min(1, Math.max(0, spent / stat.budget))
        : spent > 0
          ? 1
          : 0;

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
    return onCatch((id, amount, note) => {
      if (id !== bin.id) return;
      setCatching((c) => c + 1);
      if (note) return;
      const p = { id: ++popId, text: amount < 0 ? `+${money(-amount)}` : `−${money(amount)}`, credit: amount < 0 };
      // (For a spending bin a cost uses up budget; for savings it takes money out. Both read as −.)
      setPops((ps) => [...ps.slice(-3), p]);
      setTimeout(() => setPops((ps) => ps.filter((x) => x.id !== p.id)), 900);
    });
  }, [bin.id, ghost]);

  const style = { '--c': color, '--on-c': isLight(color) ? '#14121c' : '#fff', '--pct': `${pct * 100}%` } as CSSProperties;

  return (
    <div
      ref={ref}
      data-help-target="bin"
      className={`bin ${isIgnore ? 'ignore' : ''} ${targeted ? 'targeted' : ''} ${over ? 'over' : ''} ${reached ? 'reached' : ''} ${short ? 'short' : ''} ${saving ? 'saving' : ''} ${armed ? 'armed' : ''} ${learning ? 'learning' : ''}`}
      style={style}
      onClick={(e) => onPick(bin.id, e)}
      onContextMenu={(e) => onMenu(bin.id, e)}
      data-tip={tip(stat, spent, count, fixed, isIgnore)}
    >
      <div key={catching} className={`bin-inner ${catching ? 'catch' : ''}`}>
        <div className="bin-top">
          {bin.hotkey && <kbd className={`bin-key ${keyboard && armed ? 'show' : ''}`}>{keyLabel(bin.hotkey)}</kbd>}
          <span className="bin-name">
            {bin.icon && <span className="bin-icon">{bin.icon}</span>}
            {bin.name}
          </span>
          {fixed && <span className="bin-fixed">↻</span>}
          {bin.rollover === 'keep' && !bin.saving && <span className="bin-fixed" data-tip="Leftover rolls over into this bin">⤵</span>}
          {bin.month && <span className="bin-fixed bin-once">1×</span>}
          {!isIgnore && count > 0 && <span className="bin-count">{count}</span>}
        </div>
        <div className="bin-line">
          {isIgnore ? (
            <div className="bin-amount small">
              {count}
              <small> item{count === 1 ? '' : 's'}</small>
            </div>
          ) : saving ? (
            <div className="bin-amount">
              {saved < 0 ? '−' : ''}
              {money(Math.abs(saved), { round: true })}
              <small> / {money(stat.budget, { round: true })}</small>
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
            ) : saving ? (
              <span className="bin-balance">
                <small>total</small>
                {balance < 0 ? '−' : ''}
                {shortMoney(Math.abs(balance))}
              </span>
            ) : (
              <span>
                {money(spent, { round: true })} / {money(stat.budget, { round: true })}
              </span>
            )}
          </div>
        </div>
      </div>
      <BinPile binId={bin.id} worldKey={`${bin.id}|${month}`} items={items} model={TOTE} color={color} width={BIN_W} live={!ghost}>
        {!isIgnore && (
          <div className="bin-meter">
            <div />
          </div>
        )}
      </BinPile>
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

/** Whole dollars; from $100,000 on in thousands ("$123k"), so a big balance still fits the bin. */
function shortMoney(c: number) {
  return c >= 10_000_000 ? `$${Math.round(c / 100_000)}k` : money(c, { round: true });
}

function tip(stat: BinStat, spent: number, count: number, fixed: boolean | undefined, ignore: boolean) {
  const { bin, parts } = stat;
  const lines: string[] = [];
  if (!ignore && bin.saving) {
    lines.push(`${money(-spent, { signed: true })} put in this month, target ${money(stat.budget)}`);
    lines.push(`Balance ${money(stat.balance)} (carries over every month)`);
    lines.push('+ receipts add to it; costs are paid out of it');
  } else if (!ignore) {
    lines.push(`${money(spent)} spent of ${money(stat.budget)}`);
    if (parts.cash || parts.carried) {
      lines.push(`Budget ${money(parts.base)}`);
      if (parts.cash) lines.push(`Extra cash ${money(parts.cash, { signed: true })}`);
      if (parts.carried) lines.push(`Kept from last month ${money(parts.carried, { signed: true })}`);
    }
  }
  lines.push(`${count} transaction${count === 1 ? '' : 's'}`);
  if (bin.month) lines.push(`Only in ${monthLabel(bin.month)}`);
  if (bin.rollover === 'keep' && !bin.saving) lines.push('Leftover rolls over into this bin');
  if (fixed) lines.push('↻ Has recurring items (paid off the cards)');
  if (ignore) lines.push('Not counted in the budget');
  if (bin.hotkey) lines.push(`Key: ${keyLabel(bin.hotkey)}`);
  return lines.join('\n');
}

export const BinTile = memo(BinTileImpl);
