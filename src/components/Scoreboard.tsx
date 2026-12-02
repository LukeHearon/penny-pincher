import { useEffect, useRef, useState } from 'react';
import { useMonthSummary } from '../derived';
import { useStore } from '../store';
import { money } from '../lib/money';
import { addMonths, monthLabel } from '../lib/dates';
import { setCarry } from '../actions';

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

export function Scoreboard() {
  const month = useStore((s) => s.ui.month);
  const carry = useStore((s) => s.state.carry);
  const sum = useMonthSummary(month);
  const prev = addMonths(month, -1);
  const next = addMonths(month, 1);
  const surplusPositive = sum.surplus >= 0;

  return (
    <div className="scoreboard">
      <div className="stat" data-tip={`Budget ${money(sum.budget)}${sum.carryIn ? `\nCarried in ${money(sum.carryIn, { signed: true })}` : ''}`}>
        <label>Budget</label>
        <div className="stat-value">
          <Tween value={sum.budget} format={whole} />
        </div>
        {carry[prev] && (
          <button
            className={`carry-in ${sum.carryIn < 0 ? 'neg' : ''}`}
            title={`Stop carrying ${monthLabel(prev)}'s balance into this month`}
            onClick={() => setCarry(prev, false)}
          >
            {money(sum.carryIn, { signed: true, round: true })} from {monthLabel(prev, 'short').split(' ')[0]}
            <span className="x">×</span>
          </button>
        )}
      </div>
      <div className="stat-op">−</div>
      <div className="stat" data-tip={`Spent ${money(sum.spent)} (filed transactions only)`}>
        <label>Spent</label>
        <div className="stat-value">
          <Tween value={sum.spent} format={whole} />
        </div>
        {sum.unsortedCount > 0 && (
          <div className="stat-note" title="Unsorted transactions aren't counted until you file them">
            +{sum.unsortedCount} unsorted ({money(sum.unsortedAmount, { round: true })})
          </div>
        )}
      </div>
      <div className="stat-op">=</div>
      <div className={`stat surplus ${surplusPositive ? 'pos' : 'neg'}`} data-tip={`${surplusPositive ? 'Surplus' : 'Deficit'} ${money(sum.surplus, { signed: true })}`}>
        <label>{surplusPositive ? 'Surplus' : 'Deficit'}</label>
        <div className="stat-value big">
          <Tween value={sum.surplus} format={(v) => money(v, { signed: true, round: true })} />
        </div>
      </div>
      <button
        className={`carry-toggle ${sum.carried ? 'on' : ''}`}
        onClick={() => setCarry(month, !sum.carried)}
        title={
          sum.carried
            ? `This month's balance is applied to ${monthLabel(next)}. Click to keep it here instead.`
            : `Apply this month's ${surplusPositive ? 'surplus' : 'deficit'} to ${monthLabel(next)} as a ${surplusPositive ? 'credit' : 'debit'}`
        }
      >
        <span className="switch">
          <span />
        </span>
        <span className="carry-text">
          {sum.carried ? 'Carried into' : 'Carry into'} {monthLabel(next, 'short').split(' ')[0]}
          {sum.carried && <small>{money(sum.surplus, { signed: true, round: true })} applied</small>}
        </span>
      </button>
    </div>
  );
}
