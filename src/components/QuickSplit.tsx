import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Popover } from './overlays';
import { useStore, openModal } from '../store';
import { binLive } from '../lib/budget';
import { money } from '../lib/money';
import { TRASH, type Txn } from '../lib/types';
import { parseTypedSplit, resolveSplit, splitByItems } from '../lib/quicksplit';
import { matchTyped, voiceTargets } from '../lib/voice';
import { splitAndThrow } from '../fx';
import { splitTxn } from '../actions';

/**
 * Split the card by typing its parts: "30, 50%, rest to rent". Numbers are dollars, a percent is a
 * share of the total; a bin after a part throws it there, otherwise it stays in the hand.
 */
export function QuickSplit({ t, anchor, colorOf, onClose }: { t: Txn; anchor: DOMRect; colorOf: (id: string | null) => string; onClose: () => void }) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const bins = useStore((s) => s.state.bins);
  const month = useStore((s) => s.ui.month);
  useEffect(() => ref.current?.focus(), []);

  const plan = useMemo(() => {
    if (!text.trim()) return null;
    const specs = parseTypedSplit(text);
    if ('error' in specs) return specs;
    const targets = [...voiceTargets(bins.filter((b) => !b.archived && binLive(b, month)), false), { id: TRASH, label: 'Trash', names: ['trash'] }];
    const binIds: (string | null)[] = [];
    for (const s of specs) {
      if (!s.bin) {
        binIds.push(null);
        continue;
      }
      const m = matchTyped(s.bin, targets);
      if ('error' in m) return m;
      binIds.push(m.id);
    }
    const parts = resolveSplit(t.amount, specs);
    if ('error' in parts) return parts;
    return parts.map((p) => ({ amount: p.amount, binId: p.spec >= 0 ? binIds[p.spec] : null }));
  }, [text, bins, month, t.amount]);

  // A part of a split can carry the whole receipt's note: its items are not this part's.
  const byItem = useMemo(() => (t.source === 'split' ? null : splitByItems(t.amount, t.note)), [t.source, t.amount, t.note]);

  const ok = plan && !('error' in plan);
  const apply = () => {
    if (!ok) return;
    splitAndThrow(t, plan, colorOf);
    onClose();
  };
  const name = (id: string) => (id === TRASH ? 'Trash' : (bins.find((b) => b.id === id)?.name ?? id));

  return (
    <Popover anchor={anchor} onClose={onClose} width={320} className="qsplit-pop">
      <div className="qs-head">
        <span>Split {t.description}</span>
        <span className="muted">{money(t.amount)}</span>
      </div>
      <input
        ref={ref}
        className="qs-input"
        placeholder="30, 50%, rest to rent"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') apply();
          if (e.key === 'Escape') onClose();
        }}
      />
      <div className="qs-preview">
        {!plan && <span className="muted">Dollars, or percent of the total. Add a bin to throw a part there.</span>}
        {plan && 'error' in plan && <span className="qs-error">{plan.error}</span>}
        {ok &&
          plan.map((p, i) => (
            <span key={i} className="qs-part" style={{ '--c': p.binId ? colorOf(p.binId) : 'var(--line2)', animationDelay: `${i * 40}ms` } as CSSProperties}>
              <b>{money(p.amount)}</b>
              {p.binId ? <> → {name(p.binId)}</> : <span className="muted"> → hand</span>}
            </span>
          ))}
      </div>
      <div className="qs-foot">
        <button
          className="btn small"
          onClick={() => {
            onClose();
            openModal({ kind: 'split', id: t.id });
          }}
        >
          Detailed…
        </button>
        {byItem && (
          <button
            className="btn small"
            data-tip={`One receipt per item, tax included\n${byItem.map((p) => `${p.note}  ${money(p.amount)}`).join('\n')}`}
            onClick={() => {
              splitTxn(t.id, byItem.map((p) => ({ ...p, binId: null })));
              onClose();
            }}
          >
            By item ({byItem.length})
          </button>
        )}
        <span className="grow" />
        <button className="btn small primary" disabled={!ok} onClick={apply}>
          Split
        </button>
      </div>
    </Popover>
  );
}
