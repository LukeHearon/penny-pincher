import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';

/** The help targets the guide is pointing at (space-separated), or null. */
export const useHighlight = create<{ target: string | null }>(() => ({ target: null }));
export const setHighlight = (target: string | null) => useHighlight.setState({ target });

/** Elements with one of these targets, outside the guide itself, that are on screen. */
export function findTargets(target: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const t of target.split(/\s+/).filter(Boolean)) {
    for (const el of document.querySelectorAll<HTMLElement>(`[data-help-target="${t}"]`)) {
      if (el.closest('.guide')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push(el);
    }
  }
  return out;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Outlines every element the guide is pointing at. It measures again every frame while lit, so
 * the outline follows things that move (bins being dragged, months sliding, the board zooming).
 */
export function HighlightLayer() {
  const target = useHighlight((s) => s.target);
  const [boxes, setBoxes] = useState<Box[]>([]);
  useEffect(() => {
    if (!target) {
      setBoxes([]);
      return;
    }
    let raf = 0;
    let last = '';
    const measure = () => {
      const next = findTargets(target).map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setBoxes(next);
      }
      raf = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(raf);
  }, [target]);
  if (!boxes.length) return null;
  return createPortal(
    <div className="guide-highlights" aria-hidden>
      {boxes.map((b, i) => (
        <div key={i} className="guide-highlight" style={{ left: b.x - 4, top: b.y - 4, width: b.w + 8, height: b.h + 8 }} />
      ))}
    </div>,
    document.body,
  );
}
