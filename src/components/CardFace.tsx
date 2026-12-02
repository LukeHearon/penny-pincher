import { useMemo, type CSSProperties } from 'react';
import type { Suggestion, Txn } from '../lib/types';
import { money } from '../lib/money';
import { shortDate, dayLabel } from '../lib/dates';
import { effectiveCategory, vendorOf } from '../lib/rules';
import { useStore } from '../store';
import { wrinkleUrl } from '../lib/crumple';
import '../styles/receipt.css';

export function txnTip(t: Txn, extra?: string): string {
  const lines = [t.description];
  lines.push(`${dayLabel(t.date)}${t.postDate && t.postDate !== t.date ? ` · posted ${shortDate(t.postDate)}` : ''}`);
  if (t.category || t.myCategory) {
    lines.push(
      t.myCategory && t.category && t.myCategory !== t.category
        ? `Category: ${t.myCategory} (statement said ${t.category})`
        : `Category: ${t.myCategory || t.category}`,
    );
  }
  if (t.type && t.type.toLowerCase() !== 'sale') lines.push(`Type: ${t.type}`);
  if (t.account) lines.push(t.source === 'recurring' ? 'Recurring monthly' : t.source === 'manual' ? 'Added by you' : `Account: ${t.account}`);
  if (t.source === 'split') lines.push('Part of a split transaction');
  if (t.edited) lines.push('Edited');
  if (t.note) lines.push(`Note: ${t.note}`);
  if (extra) lines.push(extra);
  return lines.join('\n');
}

function seedOf(id: string): number {
  return [...id].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) | 0, 7) >>> 0;
}

const noDollar = (c: number) => money(Math.abs(c)).replace('$', '');

/** The item line of a receipt: vendor, date (MM/DD), amount. A filed receipt is folded down to just this. */
export function ReceiptLine({ t }: { t: Txn }) {
  const credit = t.amount < 0;
  return (
    <div className="rc-line">
      <span className="rc-v">{vendorOf(t.description) || t.description}</span>
      <span className="rc-d">{`${t.date.slice(5, 7)}/${t.date.slice(8, 10)}`}</span>
      <span className="rc-a">
        {credit && '+'}
        {noDollar(t.amount)}
      </span>
    </div>
  );
}

/** The face of a transaction card: a thermal-printed receipt (used in the hand, while dragging, and in flight). */
export function CardFace({
  t,
  suggestion,
  suggestionColor,
  suggestionName,
  active,
  unfolded,
}: {
  t: Txn;
  suggestion?: Suggestion | null;
  suggestionColor?: string;
  suggestionName?: string;
  active?: boolean;
  /** Show the wrinkles of a receipt that was crumpled and flattened out again. */
  unfolded?: boolean;
}) {
  const mods = useStore((s) => (active ? s.ui.mods : null));
  const keyboard = useStore((s) => s.ui.keyboard);
  const credit = t.amount < 0;
  const vendor = vendorOf(t.description);
  const cat = effectiveCategory(t);
  // Highlight what a modifier-throw would learn.
  const vendorLit = !!mods?.shift;
  const catLit = !!mods?.alt && !!cat;
  const wr = useMemo(() => (unfolded ? wrinkleUrl(seedOf(t.id) % 8, 168, 264) : null), [unfolded, t.id]);

  const descParts = (() => {
    const i = t.description.toUpperCase().indexOf(vendor);
    if (!vendor || i < 0) return null;
    return [t.description.slice(0, i), t.description.slice(i, i + vendor.length), t.description.slice(i + vendor.length)];
  })();

  const sub =
    t.source === 'manual' ? 'CUSTOM' : t.source === 'recurring' ? '↻ RECURRING' : t.source === 'split' ? 'SPLIT' : [t.account, t.type].filter(Boolean).join(' · ') || '\u00a0';

  return (
    <div className={`card-face ${credit ? 'credit' : ''} ${unfolded ? 'unfolded' : ''}`} style={{ '--s': suggestionColor ?? 'transparent' } as CSSProperties}>
      <div className={`rc-paper ${unfolded ? 'unfolded' : ''}`} style={wr ? ({ '--wr': wr } as CSSProperties) : undefined}>
        <div className="rc-vendor">{vendor || t.description}</div>
        <div className="rc-sub">{sub}</div>
        <div className="rc-rule" />
        <div className="rc-desc">
          {descParts ? (
            <>
              {descParts[0]}
              <span className={`cf-vendor ${vendorLit ? 'lit' : ''}`}>{descParts[1]}</span>
              {descParts[2]}
            </>
          ) : (
            t.description
          )}
        </div>
        <div className="rc-cat">{cat ? <span className={`cf-cat ${catLit ? 'lit' : ''}`}>{cat}</span> : '\u00a0'}</div>
        <div className="rc-rule" />
        <ReceiptLine t={t} />
        <div className="rc-dbl" />
        <div className="rc-total">
          <span className={credit ? 'rc-tl' : ''}>{credit ? 'MONEY IN' : 'TOTAL'}</span>
          <span>
            {credit && '+'}
            {money(Math.abs(t.amount))}
          </span>
        </div>
        {t.note && <div className="rc-note">{t.note}</div>}
        {suggestion && (
          <div className="rc-stamp">
            <span>→ {suggestionName}</span>
            {active && keyboard && <kbd className="cf-enter">↵</kbd>}
          </div>
        )}
        <div className="rc-barcode" />
      </div>
    </div>
  );
}
