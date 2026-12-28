import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Suggestion, Txn } from '../lib/types';
import { money } from '../lib/money';
import { shortDate, dayLabel, weekdayOrdinal } from '../lib/dates';
import { effectiveCategory, vendorOf } from '../lib/rules';
import { useStore } from '../store';
import { CARD_H, CARD_W } from '../lib/hand';
import { wrinkleUrl } from '../lib/crumple';
import { receiptTag } from '../lib/receiptTexture';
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
  if (t.payment) lines.push(`Card payment${t.payment.with ? `, ${t.bank ? 'to' : 'from'} ${t.payment.with}` : ''}`);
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

/**
 * A filed receipt folded down to its name line (the strip a bin's list shows), as it looks
 * while dragged. The amount sits beside it, outside the paper.
 */
export function FoldedReceipt({ t }: { t: Txn }) {
  return (
    <>
      <div className="rc-fold">{vendorOf(t.description) || t.description}</div>
      <PeekAmount t={t} />
    </>
  );
}

/** The amount floating beside a folded receipt. It is app text, not ink on the paper. */
export function PeekAmount({ t }: { t: Txn }) {
  return <span className={`pk-amt ${t.amount < 0 ? 'credit' : ''}`}>{t.amount < 0 ? `+${noDollar(t.amount)}` : noDollar(t.amount)}</span>;
}

/** The face of a transaction card: a thermal-printed receipt (used in the hand, while dragging, and in flight). */
export function CardFace({
  t,
  suggestion,
  suggestionColor,
  suggestionName,
  active,
  unfolded,
  onNote,
}: {
  t: Txn;
  suggestion?: Suggestion | null;
  suggestionColor?: string;
  suggestionName?: string;
  active?: boolean;
  /** Show the wrinkles of a receipt that was crumpled and flattened out again. */
  unfolded?: boolean;
  /** The note is being written on the receipt: called once with the text, or null to leave it as it was. */
  onNote?: (text: string | null) => void;
}) {
  const mods = useStore((s) => (active ? s.ui.mods : null));
  const keyboard = useStore((s) => s.ui.keyboard);
  const credit = t.amount < 0;
  const vendor = vendorOf(t.description);
  const cat = effectiveCategory(t);
  // Highlight what a modifier-throw would learn.
  const vendorLit = !!mods?.shift;
  const catLit = !!mods?.alt && !!cat;
  const wr = useMemo(() => (unfolded ? wrinkleUrl(seedOf(t.id) % 8, CARD_W, CARD_H) : null), [unfolded, t.id]);

  const descParts = (() => {
    const i = t.description.toUpperCase().indexOf(vendor);
    if (!vendor || i < 0) return null;
    return [t.description.slice(0, i), t.description.slice(i, i + vendor.length), t.description.slice(i + vendor.length)];
  })();

  const tag = receiptTag(t);

  return (
    <div className={`card-face ${credit ? 'credit' : ''} ${unfolded ? 'unfolded' : ''}`} style={{ '--s': suggestionColor ?? 'transparent' } as CSSProperties}>
      <div className={`rc-paper ${unfolded ? 'unfolded' : ''} ${onNote ? 'writing' : ''}`} style={wr ? ({ '--wr': wr } as CSSProperties) : undefined}>
        <div className="rc-vendor">{vendor || t.description}</div>
        <div className="rc-sub">{weekdayOrdinal(t.date)}</div>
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
        <div className="rc-cat">
          {cat && <span className={`cf-cat ${catLit ? 'lit' : ''}`}>{cat}</span>}
          {cat && tag && ' · '}
          {tag}
          {!cat && !tag && '\u00a0'}
        </div>
        <div className="rc-dbl" />
        <div className="rc-total">
          <span className={credit ? 'rc-tl' : ''}>{credit ? 'MONEY IN' : 'TOTAL'}</span>
          <span>
            {credit && '+'}
            {money(Math.abs(t.amount))}
          </span>
        </div>
        {onNote ? (
          <NoteWriter initial={t.note ?? ''} onDone={onNote} />
        ) : (
          <div className={`rc-note ${t.note ? '' : 'blank'}`}>
            {active ? <span data-help-target="card-note">{t.note || 'write a note…'}</span> : <span>{t.note}</span>}
          </div>
        )}
        {suggestion && (
          <div className="rc-stamp">
            <span>→ {suggestionName}</span>
            {active && keyboard && <kbd className="cf-enter">↵</kbd>}
          </div>
        )}
        {t.account && t.source !== 'recurring' && t.source !== 'manual' && <div className="rc-acct">{t.account}</div>}
        <div className="rc-barcode" />
      </div>
    </div>
  );
}

/**
 * Writing on a receipt in pencil. Enter or clicking away keeps it (Shift+Enter starts a new line), Escape
 * leaves the note as it was. If the receipt goes away meanwhile (a voice command throws it), what was written is kept.
 */
function NoteWriter({ initial, onDone }: { initial: string; onDone: (text: string | null) => void }) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const live = useRef({ text, done: false, onDone });
  live.current.text = text;
  live.current.onDone = onDone;
  const finish = (keep: boolean) => {
    const l = live.current;
    if (l.done) return;
    l.done = true;
    const next = l.text.trim();
    l.onDone(keep && next !== initial.trim() ? next : null);
  };
  useEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    return () => {
      if (live.current.text.trim() !== initial.trim()) finish(true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <textarea
      ref={ref}
      className="rc-note rc-write"
      aria-label="Note"
      value={text}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      // Selecting text here must not pick the receipt up, nor a double-click open its window.
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
      }}
    />
  );
}

/**
 * A sticky note's face, at any size (the handwriting scales with the sheet): in the hand, and while
 * dragged. On the wall a note is a WallNote (WallNotes.tsx), which can be written on.
 */
export function NoteFace({ color, text }: { color: string; text: string }) {
  return (
    <div className="note-face" style={{ '--c': color } as CSSProperties}>
      <span className="wn-text">{text}</span>
    </div>
  );
}
