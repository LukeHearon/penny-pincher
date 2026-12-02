import type { CSSProperties } from 'react';
import type { Suggestion, Txn } from '../lib/types';
import { money } from '../lib/money';
import { shortDate, dayLabel } from '../lib/dates';
import { effectiveCategory, vendorOf } from '../lib/rules';
import { useStore } from '../store';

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

/** The face of a transaction card (used in the hand, while dragging, and in flight). */
export function CardFace({
  t,
  suggestion,
  suggestionColor,
  suggestionName,
  active,
}: {
  t: Txn;
  suggestion?: Suggestion | null;
  suggestionColor?: string;
  suggestionName?: string;
  active?: boolean;
}) {
  const mods = useStore((s) => (active ? s.ui.mods : null));
  const keyboard = useStore((s) => s.ui.keyboard);
  const credit = t.amount < 0;
  const vendor = vendorOf(t.description);
  const cat = effectiveCategory(t);
  // Highlight what a modifier-throw would learn.
  const vendorLit = !!mods?.shift;
  const catLit = !!mods?.alt && !!cat;

  const descParts = (() => {
    const i = t.description.toUpperCase().indexOf(vendor);
    if (!vendor || i < 0) return null;
    return [t.description.slice(0, i), t.description.slice(i, i + vendor.length), t.description.slice(i + vendor.length)];
  })();

  return (
    <div className={`card-face ${credit ? 'credit' : ''}`} style={{ '--s': suggestionColor ?? 'transparent' } as CSSProperties}>
      <div className="cf-head">
        <span>{shortDate(t.date)}</span>
        <span className="cf-tags">
          {t.source === 'manual' && <span className="cf-tag">custom</span>}
          {t.source === 'recurring' && <span className="cf-tag">↻</span>}
          {t.source === 'split' && <span className="cf-tag">split</span>}
          {t.account && t.source === 'import' && <span className="cf-acct">{t.account}</span>}
        </span>
      </div>
      <div className="cf-desc">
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
      <div className="cf-amount">
        {credit && <span className="cf-plus">+</span>}
        {money(Math.abs(t.amount))}
      </div>
      <div className="cf-meta">
        {cat && <span className={`cf-cat ${catLit ? 'lit' : ''}`}>{cat}</span>}
      </div>
      {t.note && <div className="cf-note">{t.note}</div>}
      <div className={`cf-foot ${suggestion ? '' : 'empty'}`}>
        {suggestion && (
          <>
            <span className="cf-dot" />
            <span className="cf-sugg">{suggestionName}</span>
            {active && keyboard && <kbd className="cf-enter">↵</kbd>}
          </>
        )}
      </div>
    </div>
  );
}
