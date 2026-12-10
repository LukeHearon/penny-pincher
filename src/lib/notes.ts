import type { WallNote } from './types';

/**
 * Sticky notes (WallNote in types.ts): their paper colors, their size on the wall, and the sheet
 * drawn on a canvas so the crumple mesh can fold it into a ball (src/paper.ts) and the 3D pile
 * can wrap it around a ball (scene/models.ts).
 */

/** The usual sticky-note colors: canary yellow first, then the brighter pad colors. */
export const NOTE_COLORS = ['#fbe97a', '#ffc4d6', '#a9dcf3', '#c8ef9f', '#ffca8a', '#d8c4f4'] as const;

/** Side of a note on the wall, CSS px. */
export const NOTE_SIZE = 84;
/** How much a note can say: a short line. */
export const NOTE_MAX = 80;

/** The handwriting a note is written in (also --note-font in room.css). */
export const NOTE_FONT = "'Noteworthy', 'Bradley Hand', 'Segoe Print', 'Marker Felt', cursive";

/** Where a note is: stuck on the wall, held in the hand, or thrown into a bin or the trash. */
export function noteSpot(n: Pick<WallNote, 'binId' | 'inHand'>): 'wall' | 'hand' | 'bin' {
  return n.binId ? 'bin' : n.inHand ? 'hand' : 'wall';
}

/**
 * Fills in what an old or hand-edited note file lacks. A note with no text is a blank note and is kept.
 * Returns null for something that isn't a note at all.
 */
export function normalizeNote(raw: unknown): WallNote | null {
  const n = raw as Partial<WallNote> | null;
  if (!n || typeof n !== 'object' || typeof n.id !== 'string') return null;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const out: WallNote = {
    id: n.id,
    text: typeof n.text === 'string' ? n.text : '',
    color: typeof n.color === 'string' && n.color ? n.color : NOTE_COLORS[0],
    x: num(n.x, 0.5),
    y: num(n.y, 0.5),
    rot: num(n.rot, 0),
    createdAt: num(n.createdAt, 0),
  };
  if (typeof n.binId === 'string' && n.binId) {
    out.binId = n.binId;
    if (typeof n.month === 'string') out.month = n.month;
  } else if (n.inHand === true) out.inHand = true;
  return out;
}

/**
 * Where the notes in the hand go: a fan of sheets at the hand's edge, each peeking out from under the
 * next. `step` is the distance between neighbors; `width` is the room the fan takes (at most `maxWidth`).
 */
export function handNoteFan(count: number, maxWidth: number): { step: number; width: number } {
  if (count <= 0) return { step: 0, width: 0 };
  const step = count > 1 ? Math.max(8, Math.min(NOTE_SIZE * 0.72, (maxWidth - NOTE_SIZE) / (count - 1))) : 0;
  return { step, width: NOTE_SIZE + step * (count - 1) };
}

/** Tidies what was typed on a note but keeps its line breaks: spaces collapse within a line, blank lines cap at one. */
export function cleanNote(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[^\S\n]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function randomNoteColor(not?: string): string {
  const pool = NOTE_COLORS.filter((c) => c !== not);
  return pool[Math.floor(Math.random() * pool.length)];
}

/** A slight random tilt, as a note is never stuck on quite straight. */
export const randomTilt = () => Math.round((Math.random() - 0.5) * 9 * 10) / 10;

/** Keeps a note's center on the wall (fractions of its width and height). */
export function clampOnWall(x: number, y: number, wallW: number, wallH: number): { x: number; y: number } {
  const hx = NOTE_SIZE / 2 / Math.max(1, wallW);
  const top = (NOTE_SIZE / 2 - 4) / Math.max(1, wallH);
  // Not over the baseboard at the foot of the wall.
  const bottom = 1 - (NOTE_SIZE / 2 + 12) / Math.max(1, wallH);
  return {
    x: Math.min(1 - hx, Math.max(hx, x)),
    y: Math.min(Math.max(top, bottom), Math.max(top, y)),
  };
}

/** Breaks text into at most `max` lines that fit `width`. */
function wrapLines(g: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let cur = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${w}` : w;
      if (g.measureText(next).width <= width || !cur) cur = next;
      else {
        out.push(cur);
        cur = w;
      }
    }
    out.push(cur);
  }
  return out.slice(0, max);
}

const SCALE = 2;
const cache = new Map<string, HTMLCanvasElement>();

/**
 * The note as a sheet: colored paper, a little darker where it curls away from the wall, and the
 * text in handwriting. Without text, a few scribbled lines (for balls whose text you never read).
 */
export function noteTexture(color: string, text: string | null): HTMLCanvasElement {
  const key = `${color}|${text ?? ''}|${text === null}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const S = NOTE_SIZE;
  const c = document.createElement('canvas');
  c.width = c.height = S * SCALE;
  const g = c.getContext('2d')!;
  g.scale(SCALE, SCALE);
  g.fillStyle = color;
  g.fillRect(0, 0, S, S);
  const shade = g.createLinearGradient(0, 0, 0, S);
  shade.addColorStop(0, 'rgba(255,255,255,0.18)');
  shade.addColorStop(0.22, 'rgba(255,255,255,0)');
  shade.addColorStop(1, 'rgba(90,60,0,0.12)');
  g.fillStyle = shade;
  g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgba(40, 34, 60, 0.85)';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (text !== null) {
    let size = 15;
    let ls: string[] = [];
    for (; size >= 10; size--) {
      g.font = `${size}px ${NOTE_FONT}`;
      ls = wrapLines(g, text, S - 14, 5);
      if (ls.length * size * 1.15 <= S - 16 && ls.every((l) => g.measureText(l).width <= S - 10)) break;
    }
    const lh = size * 1.15;
    const y0 = S / 2 - ((ls.length - 1) * lh) / 2 + 2;
    ls.forEach((l, i) => g.fillText(l, S / 2, y0 + i * lh));
  } else {
    g.strokeStyle = 'rgba(40, 34, 60, 0.6)';
    g.lineWidth = 1.6;
    g.lineCap = 'round';
    let seed = color.charCodeAt(1) * 7;
    const r = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    for (let row = 0; row < 3; row++) {
      const y = 26 + row * 16;
      const w = 30 + r() * 30;
      g.beginPath();
      for (let x = 0; x <= w; x += 3) g.lineTo((S - w) / 2 + x, y + Math.sin(x * 0.7 + row) * 2);
      g.stroke();
    }
  }
  if (cache.size > 200) cache.clear();
  cache.set(key, c);
  return c;
}
