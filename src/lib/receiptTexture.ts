/**
 * The printed receipt drawn on a canvas, to be folded up by the crumple mesh. It follows the
 * receipt in CardFace (src/styles/receipt.css): 168 × 288, thermal paper, monospace ink, and the
 * note in pencil.
 */
import { vendorOf, effectiveCategory } from './rules';
import { weekdayOrdinal } from './dates';
import type { Txn } from './types';

export const RW = 168;
export const RH = 288;
const SCALE = 2;
const INK = 'rgba(43,42,46,0.88)';
const FONT = "ui-monospace, 'SF Mono', Menlo, monospace";
/** As --note-font and --pencil in CSS. */
const PENCIL_FONT = "'Noteworthy', 'Bradley Hand', 'Segoe Print', 'Marker Felt', cursive";
const PENCIL = 'rgba(74, 76, 88, 0.86)';

type Info = Pick<Txn, 'description' | 'amount' | 'date'> & Partial<Pick<Txn, 'account' | 'type' | 'category' | 'myCategory' | 'source' | 'note'>>;

/**
 * What kind of line this is, when it is not a plain card purchase: the statement's type
 * ("Return", "Fee"; "Sale" is the default and is left out) or where the line came from.
 */
export function receiptTag(t: Pick<Txn, 'type'> & Partial<Pick<Txn, 'source'>>): string {
  if (t.source === 'manual') return 'Custom';
  if (t.source === 'recurring') return '↻ Recurring';
  if (t.source === 'split') return 'Split';
  return t.type && t.type.toLowerCase() !== 'sale' ? t.type : '';
}

const amountText = (c: number) =>
  (c < 0 ? '+' : '') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && g.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s + '…';
}

function wrap(g: CanvasRenderingContext2D, text: string, max: number, lines: number): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (g.measureText(next).width <= max) cur = next;
    else {
      if (cur) out.push(cur);
      cur = w;
    }
    if (out.length === lines) break;
  }
  if (out.length < lines && cur) out.push(cur);
  if (out.length === lines && words.join(' ').length > out.join(' ').length) out[lines - 1] = fit(g, out[lines - 1] + '…', max);
  return out.slice(0, lines);
}

/** Zigzag torn edge along the top and bottom (6px teeth). */
function paperPath(g: CanvasRenderingContext2D) {
  const tooth = 6;
  const n = Math.round(RW / tooth);
  const step = RW / n;
  g.beginPath();
  g.moveTo(0, 3);
  for (let i = 0; i < n; i++) {
    g.lineTo(i * step + step / 2, 0);
    g.lineTo((i + 1) * step, 3);
  }
  g.lineTo(RW, RH - 3);
  for (let i = n; i > 0; i--) {
    g.lineTo(i * step - step / 2, RH);
    g.lineTo((i - 1) * step, RH - 3);
  }
  g.closePath();
}

function rule(g: CanvasRenderingContext2D, y: number, dashed = true) {
  g.save();
  g.strokeStyle = 'rgba(43,42,46,0.35)';
  g.lineWidth = 1;
  if (dashed) g.setLineDash([3, 2]);
  g.beginPath();
  g.moveTo(12, y + 0.5);
  g.lineTo(RW - 12, y + 0.5);
  g.stroke();
  g.restore();
}

/** Draw a receipt. Without info, a generic one (for the paper balls lying in the bins). */
export function receiptTexture(info: Info | null, seed = 0): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = RW * SCALE;
  c.height = RH * SCALE;
  const g = c.getContext('2d')!;
  g.scale(SCALE, SCALE);
  paperPath(g);
  const grad = g.createLinearGradient(0, 0, 0, RH);
  grad.addColorStop(0, '#f7f6f1');
  grad.addColorStop(1, '#ecebe4');
  g.fillStyle = grad;
  g.fill();
  g.clip();
  g.fillStyle = INK;
  g.textBaseline = 'middle';
  const inner = RW - 24;

  const desc = info?.description ?? ['GROCERY MART #0412', 'CAFE 88 DOWNTOWN', 'GAS N GO 2231', 'HARDWARE CO'][seed % 4];
  const vendor = (info ? vendorOf(info.description) : '') || desc;
  g.font = `700 15px ${FONT}`;
  g.textAlign = 'center';
  g.fillText(fit(g, vendor.toUpperCase(), inner), RW / 2, 23);
  g.font = `400 10px ${FONT}`;
  g.fillText(info ? weekdayOrdinal(info.date).toUpperCase() : 'FRIDAY, 14TH', RW / 2, 40.5);
  rule(g, 54);

  g.textAlign = 'left';
  g.font = `400 11px ${FONT}`;
  const lines = wrap(g, desc.toUpperCase(), inner, 3);
  let y = 62;
  for (const l of lines) {
    g.fillText(l, 12, y + 7);
    y += 14;
  }
  const cat = info ? effectiveCategory(info as Txn) : 'MERCHANDISE';
  const meta = [cat, info ? receiptTag(info) : ''].filter(Boolean).join(' · ');
  y += 3;
  if (meta) g.fillText(fit(g, meta.toUpperCase(), inner), 12, y + 7);
  y += 14 + 7;
  const amt = info ? amountText(info.amount) : ['12.40', '5.75', '41.02', '23.99'][seed % 4];

  rule(g, y, false);
  rule(g, y + 3, false);
  y += 4 + 8;
  g.font = `700 17px ${FONT}`;
  const credit = (info?.amount ?? 1) < 0;
  g.fillText(credit ? 'MONEY IN' : 'TOTAL', 12, y + 11);
  g.textAlign = 'right';
  g.fillText((credit ? '+$' : '$') + amt.replace('+', ''), RW - 12, y + 11);

  // The note, in pencil (.rc-note).
  if (info?.note) {
    g.save();
    g.translate(12, y + 22 + 4);
    g.rotate((-1.2 * Math.PI) / 180);
    g.font = `400 13px ${PENCIL_FONT}`;
    g.fillStyle = PENCIL;
    g.textAlign = 'left';
    wrap(g, info.note, inner, 2).forEach((l, i) => g.fillText(l, 0, 2 + 8.5 + i * 17));
    g.restore();
  }

  // Card name, centered above the barcode.
  const by = RH - 14 - 18;
  if (info?.account && info.source !== 'recurring' && info.source !== 'manual') {
    g.font = `400 10px ${FONT}`;
    g.textAlign = 'center';
    g.fillText(fit(g, info.account.toUpperCase(), inner), RW / 2, by - 4 - 6);
  }
  // Barcode.
  let x = 22;
  let k = seed * 7 + desc.length;
  while (x < RW - 22) {
    const w = 1 + ((k = (k * 1103515245 + 12345) >>> 0) % 3);
    g.fillRect(x, by, w, 18);
    x += w + 1 + (k % 2);
  }
  return c;
}

const generic: HTMLCanvasElement[] = [];
/** One of a few generic receipts, for paper balls whose text you never read. */
export function genericTexture(seed: number): HTMLCanvasElement {
  const i = seed % 4;
  return (generic[i] ??= receiptTexture(null, i));
}
