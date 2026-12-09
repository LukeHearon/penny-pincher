import { crumple, drawPaper, IDENTITY, rollOrient, type Ball, type PaperPose } from './lib/crumple';
import { genericTexture, receiptTexture, RH, RW } from './lib/receiptTexture';
import { noteTexture } from './lib/notes';
import type { Txn } from './lib/types';

/**
 * Sheets of paper being dragged or thrown. They're all drawn on one full-screen canvas
 * (PaperCanvas in FlightLayer.tsx). Whoever moves a paper updates its pose; the layer redraws
 * every frame while any paper exists, and eases `p` toward `pTarget` when one is set.
 */
export interface Paper extends PaperPose {
  id: number;
  ball: Ball;
  tex: HTMLCanvasElement;
  /** When set, p moves toward it by itself (crumpling or smoothing out over ~0.4 s). */
  pTarget?: number;
  /** The ball rolls as its center moves (set false to drive orient by hand). */
  roll: boolean;
  /** Last drawn center, for rolling. */
  last?: { x: number; y: number };
  /** Called when the paper stops or starts being perfectly flat (p = 0). */
  onFlat?: (flat: boolean) => void;
  hidden?: boolean;
}

export const papers = new Map<number, Paper>();
let nextId = 0;
let wake: (() => void) | null = null;

export function setPaperWake(fn: (() => void) | null) {
  wake = fn;
}

/** A receipt as paper, at a screen rect (top-left x, y, size w × h). */
export function addPaper(t: Pick<Txn, 'description' | 'amount' | 'date'> & Partial<Txn>, rect: { x: number; y: number; w: number; h: number }, opts: { ball?: Ball; p?: number; radius?: number; tex?: HTMLCanvasElement; back?: string } = {}): Paper {
  const paper: Paper = {
    id: ++nextId,
    ball: opts.ball ?? crumple(),
    tex: opts.tex ?? receiptTexture(t),
    flat: { cx: rect.x + rect.w / 2, cy: rect.y + rect.h / 2, w: rect.w, h: rect.h, rot: 0 },
    center: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
    radius: opts.radius ?? 28,
    orient: IDENTITY,
    p: opts.p ?? 0,
    back: opts.back,
    roll: true,
  };
  papers.set(paper.id, paper);
  wake?.();
  return paper;
}

export function removePaper(p: Paper | null | undefined) {
  if (!p) return;
  papers.delete(p.id);
  wake?.();
}

/** Advance automatic motion (p easing, rolling). Called by the layer once per frame. */
export function tickPapers(dt: number) {
  for (const p of papers.values()) {
    if (p.pTarget !== undefined && p.p !== p.pTarget) {
      const wasFlat = p.p === 0;
      const step = dt / 0.42;
      p.p = p.pTarget > p.p ? Math.min(p.pTarget, p.p + step) : Math.max(p.pTarget, p.p - step);
      const isFlat = p.p === 0;
      if (wasFlat !== isFlat) p.onFlat?.(isFlat);
    }
    if (p.roll && p.last) p.orient = rollOrient(p.orient, (p.center.x - p.last.x) * p.p, (p.center.y - p.last.y) * p.p, p.radius);
    p.last = { x: p.center.x, y: p.center.y };
  }
}

export function drawPapers(g: CanvasRenderingContext2D) {
  for (const p of papers.values()) {
    if (p.hidden) continue;
    if (p.p > 0.5) {
      // A soft shadow under the ball.
      g.fillStyle = `rgba(0,0,0,${0.22 * (p.p - 0.5) * 2})`;
      g.beginPath();
      g.ellipse(p.center.x + 4, p.center.y + p.radius * 1.1, p.radius * 0.9, p.radius * 0.32, 0, 0, Math.PI * 2);
      g.fill();
    }
    drawPaper(g, p.ball, p.tex, p);
  }
}

// ---------------------------------------------------------------------------
// Ball sprites: a crumpled ball drawn once to a small canvas, then stamped (bins, sport mode).
// ---------------------------------------------------------------------------

const sprites = new Map<string, HTMLCanvasElement>();

/** A sprite of `ball` at radius r (CSS px). The sprite is 2.4 r wide, ball centered. `tint`: a sticky note of that color. */
export function ballSprite(ball: Ball, r: number, dpr = window.devicePixelRatio || 1, tint?: string): HTMLCanvasElement {
  const size = Math.max(4, Math.ceil(r * 2.4 * dpr));
  const key = `${ball.seed}@${size}${tint ?? ''}`;
  const hit = sprites.get(key);
  if (hit) return hit;
  if (sprites.size > 2500) sprites.clear();
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  const half = size / dpr / 2;
  drawPaper(g, ball, tint ? noteTexture(tint, null) : genericTexture(ball.seed), {
    flat: { cx: half, cy: half, w: tint ? 84 : RW, h: tint ? 84 : RH, rot: 0 },
    center: { x: half, y: half },
    radius: r,
    orient: IDENTITY,
    p: 1,
    back: tint,
  });
  sprites.set(key, c);
  return c;
}
