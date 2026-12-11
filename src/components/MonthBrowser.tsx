import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Popover } from './overlays';
import { useDerived } from '../derived';
import { useStore, setMonth } from '../store';
import { addMonths, currentMonth, monthLabel, monthRange, parseMonthInput } from '../lib/dates';
import { buildSpendIndex, summarize } from '../lib/budget';
import { money } from '../lib/money';
import type { Month } from '../lib/types';

const CELL = 74;

/**
 * A strip of months to pan through: scroll sideways (or with the wheel), type a month, or jump to
 * this month. Cells show what's left of each month and how many cards are unsorted.
 */
export function MonthBrowser({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  const month = useStore((s) => s.ui.month);
  const { months, unsortedByMonth, txns, state } = useDerived();
  const cur = currentMonth();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Month | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const range = useMemo(() => {
    const lo = [months[0], state.startMonth, cur].filter(Boolean).sort()[0]!;
    const hi = [months[months.length - 1], cur].filter(Boolean).sort().reverse()[0]!;
    return monthRange(addMonths(lo, -24), addMonths(hi, 12));
  }, [months, state.startMonth, cur]);

  // Left over (or over budget) per month, for the little meters.
  const stats = useMemo(() => {
    const idx = buildSpendIndex(txns);
    const out = new Map<Month, { left: number; used: number; hasData: boolean }>();
    const withData = new Set(months);
    for (const m of range) {
      if (!withData.has(m) && m < state.startMonth) continue;
      const s = summarize(state, idx, m, txns);
      out.set(m, { left: s.left, used: s.available > 0 ? Math.min(1, s.spent / s.available) : s.spent > 0 ? 1 : 0, hasData: withData.has(m) });
    }
    return out;
  }, [txns, state, range, months]);

  const scrollTo = (m: Month, smooth: boolean) => {
    const el = track.current;
    const cell = el?.querySelector<HTMLElement>(`[data-m="${m}"]`);
    if (!el || !cell) return;
    el.scrollTo({ left: cell.offsetLeft - (el.clientWidth - cell.offsetWidth) / 2, behavior: smooth ? 'smooth' : 'auto' });
  };

  useLayoutEffect(() => scrollTo(month, false), []); // eslint-disable-line react-hooks/exhaustive-deps

  // A vertical wheel (mouse) pans sideways too; trackpads already scroll sideways with momentum.
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const go = (m: Month) => {
    setMonth(m);
    onClose();
  };

  const onType = (v: string) => {
    setText(v);
    const m = parseMonthInput(v, cur);
    setPreview(m);
    if (m) scrollTo(m, true);
  };

  const step = (n: number) => {
    const m = addMonths(preview ?? month, n);
    setPreview(m);
    setText('');
    scrollTo(m, true);
  };

  const sel = range.indexOf(month);
  return (
    <Popover anchor={anchor} onClose={onClose} width={620} className="month-browser">
      <div className="mb-head">
        <input
          ref={input}
          autoFocus
          className={`mb-input ${text && !preview ? 'bad' : ''}`}
          placeholder="Type a month: mar 2025, 3/25…"
          value={text}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (preview) go(preview);
            } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !text) {
              e.preventDefault();
              step(e.key === 'ArrowLeft' ? -1 : 1);
            }
          }}
        />
        <span className="mb-preview">{preview ? monthLabel(preview) : ''}</span>
        <span className="grow" />
        <button
          className={`btn small ${month === cur ? '' : 'primary'}`}
          onClick={() => {
            scrollTo(cur, true);
            setPreview(cur);
            setTimeout(() => go(cur), 260);
          }}
        >
          This month
        </button>
      </div>
      <div className="mb-track" ref={track}>
        <div className="mb-strip" style={{ width: range.length * CELL }}>
          {range.map((m, i) => {
            const st = stats.get(m);
            const unsorted = unsortedByMonth.get(m) ?? 0;
            const [y, mo] = m.split('-');
            return (
              <button
                key={m}
                data-m={m}
                className={`mb-cell ${m === month ? 'sel' : ''} ${m === preview ? 'preview' : ''} ${m === cur ? 'now' : ''} ${st?.hasData ? 'data' : ''} ${m < state.startMonth ? 'pre' : ''}`}
                style={{ '--d': `${Math.min(Math.abs(i - sel), 12) * 14}ms` } as CSSProperties}
                onClick={() => go(m)}
                onPointerEnter={() => setPreview(m)}
                data-tip={st ? `${monthLabel(m)}\n${st.left >= 0 ? 'Remaining' : 'Over'} ${money(st.left, { signed: true, round: true })}${unsorted ? `\n${unsorted} unsorted` : ''}` : undefined}
              >
                {(mo === '01' || i === 0) && <span className="mb-year">{y}</span>}
                <span className="mb-name">{monthLabel(m, 'short').split(' ')[0]}</span>
                <span className="mb-meter">
                  {st && <span className={st.left < 0 ? 'neg' : ''} style={{ transform: `scaleY(${Math.max(0.06, st.used)})` }} />}
                </span>
                {unsorted > 0 && <span className="mb-badge">{unsorted}</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="mb-foot muted">Scroll or swipe to move through time · ← → step · Enter opens</div>
    </Popover>
  );
}
