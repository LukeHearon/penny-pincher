import { useEffect, useRef, useState } from 'react';
import { useMonthSummary } from '../derived';
import { useStore } from '../store';
import { money } from '../lib/money';
import { addMonths, monthLabel } from '../lib/dates';
import { setRollover } from '../actions';

/** Number that eases to its new value (used for the totals). */
export function Tween({ value, format }: { value: number; format: (v: number) => string }) {
  const [shown, setShown] = useState(value);
  const ref = useRef(value);
  useEffect(() => {
    const from = ref.current;
    if (from === value) return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / 420);
      const v = Math.round(from + (value - from) * (1 - (1 - k) ** 3));
      ref.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    // Let a card in flight land before the totals move.
    const t = setTimeout(() => (raf = requestAnimationFrame(step)), 180);
    return () => {
      clearTimeout(t);
      cancelAnimationFrame(raf);
    };
  }, [value]);
  return <>{format(shown)}</>;
}

const whole = (v: number) => money(v, { round: true });

/** What is still unsorted: in the month in view, and per other month (for the tooltip). */
export interface Unsorted {
  count: number;
  amount: number;
  others: (readonly [string, number])[];
}

export function Scoreboard({ onCash, unsorted }: { onCash: (rect: DOMRect, mode: 'add' | 'peek') => void; unsorted: Unsorted }) {
  const month = useStore((s) => s.ui.month);
  const rolls = useStore((s) => !!s.state.rollover[month]);
  const sum = useMonthSummary(month);
  const prev = addMonths(month, -1);
  const positive = sum.left >= 0;
  const tip = [
    `Available ${money(sum.available)}`,
    `Income ${money(sum.income)}`,
    sum.rollover !== 0
        ? `Rolled over from ${monthLabel(prev, 'short')} ${money(sum.rollover, { signed: true })}`
        : `Nothing rolled over from ${monthLabel(prev, 'short')}`,
    `Extra cash ${money(sum.cash, { signed: true })}`,
  ].join('\n');

  return (
    <div className="scoreboard" data-help-target="scoreboard">
      <div className="stat" data-tip={tip}>
        <label>Available</label>
        <div className="stat-value">
          <Tween value={sum.available} format={whole} />
        </div>
        <div className="stat-chips">
          {sum.rollover !== 0 && (
            <span className={`stat-chip ${sum.rollover < 0 ? 'neg' : ''}`}>
              ↻ {money(sum.rollover, { signed: true, round: true })}
            </span>
          )}
          {sum.cash !== 0 && (
            <button
              className="stat-chip cash has"
              onClick={(e) => onCash((e.currentTarget as HTMLElement).getBoundingClientRect(), 'peek')}
              data-tip="Money in that isn't tied to a bin this month. Click to see it."
            >
              {money(sum.cash, { signed: true, round: true })} extra
            </button>
          )}
        </div>
      </div>
      <div className="stat-op">−</div>
      <div className="stat" data-tip={`Spent ${money(sum.spent)}\nFiled transactions and recurring items, plus money put into savings`}>
        <label>Spent</label>
        <div className="stat-value">
          <Tween value={sum.spent} format={whole} />
        </div>
      </div>
      <div className="stat-op">=</div>
      <div
        className={`stat surplus ${positive ? 'pos' : 'neg'}`}
        data-tip={`${positive ? `${money(sum.left)} remaining of ${money(sum.available)}` : `${money(-sum.left)} over ${money(sum.available)}`}\n${rolls ? 'Rolls into' : 'Stays here, not rolled into'} ${monthLabel(addMonths(month, 1), 'short')}`}
      >
        <label>{positive ? 'Remaining' : 'Over'}</label>
        <div className="stat-value big">
          <Tween value={sum.left} format={(v) => money(v, { signed: true, round: true })} />
        </div>
        <div className="stat-note">
          {positive ? 'of' : 'over'} {whole(sum.available)}
        </div>
      </div>
      <UnsortedSlip month={month} {...unsorted} />
    </div>
  );
}

/**
 * The running total of unsorted receipts, on a slip of receipt paper taped to the chalkboard.
 * It doesn't count toward Spent or Remaining until the receipts are filed.
 */
function UnsortedSlip({ month, count, amount, others }: Unsorted & { month: string }) {
  const elsewhere = others.reduce((a, [, n]) => a + n, 0);
  if (!count && !elsewhere) return null;
  const tip = [
    `${count} unsorted in ${monthLabel(month)}`,
    'Not counted in Spent or Remaining until you file them',
    ...others.slice(-6).reverse().map(([m, n]) => `${monthLabel(m, 'short')}: ${n}`),
  ].join('\n');
  return (
    <div className="unsorted-slip" data-tip={tip} data-help-target="unsorted">
      <span className="us-tape" />
      <div className="us-paper">
        <label>Unsorted</label>
        <div className="us-value">
          <span key={amount} className="tick">
            {money(amount, { round: true })}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Bottom-bar switch: send this month's leftover (or overspend) into next month, or take it back.
 * Off by default, so a month keeps its leftover until you roll it over.
 */
export function RolloverToggle() {
  const month = useStore((s) => s.ui.month);
  const on = useStore((s) => !!s.state.rollover[month]);
  const sum = useMonthSummary(month);
  const next = monthLabel(addMonths(month, 1), 'short');
  const amount = money(sum.left, { signed: true, round: true });
  return (
    <button
      className={`rollover-toggle ${on ? 'on' : ''} ${sum.left < 0 ? 'neg' : ''}`}
      data-help-target="rollover"
      role="switch"
      aria-checked={on}
      onClick={() => setRollover(month, !on)}
      data-tip={
        on
          ? `${amount} rolled into ${next}. Click to take it back.`
          : `Send what's ${sum.left < 0 ? 'over' : 'left'} (${amount}) into ${next}. You can take it back.`
      }
    >
      <label>Roll over</label>
      <span className="ro-switch">
        <span className="ro-knob" />
      </span>
      <span className="ro-sub">
        {on ? (
          <>
            {amount} → {next}
          </>
        ) : (
          <>stays in {monthLabel(month, 'short')}</>
        )}
      </span>
    </button>
  );
}
