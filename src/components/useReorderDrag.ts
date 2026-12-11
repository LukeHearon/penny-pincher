import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { DRAG_THRESHOLD_PX, sticky } from '../lib/reorder';

// Drag-to-reorder by a handle, with pointer events. The approach follows SeeNote's hotkey-slot drag:
// - a press only becomes a drag after the pointer moves DRAG_THRESHOLD_PX, so a click stays a click;
// - the moves and the release are read on the window (with the pointer captured as well), so the drag
//   keeps going when the pointer leaves the list; releasing anywhere drops at the last shown position;
// - the target is resolved from the rows' live positions (`resolve`), with HYSTERESIS_PX of stickiness;
// - while dragging, the caller draws the rows in the target order, so the gap shows where the drop
//   lands; a chip with the item's name follows the pointer;
// - Escape (or a cancelled pointer) ends the drag with nothing changed;
// - near the top or bottom edge of the scrolling container the list scrolls by itself.
// Nothing is committed until the drop: `onDrop` makes the one undoable change.

export interface ReorderDrag<T> {
  id: string;
  /** Where the item would land; null until the first target is resolved. */
  target: T | null;
}

interface Options<T> {
  /** Target for pointer height `y` (client px), from the rows' live positions. */
  resolve: (id: string, y: number) => T | null;
  same: (a: T, b: T) => boolean;
  /** The press became a drag. The first target is resolved after the next render. */
  onStart?: (id: string) => void;
  /** The drag is over (dropped or cancelled), before the rows return to normal. */
  onEnd?: (id: string) => void;
  /** Dropped on `target`. Called before `onEnd`. A drop where it started should change nothing. */
  onDrop: (id: string, target: T) => void;
}

interface Session<T> {
  id: string;
  pointerId: number;
  el: HTMLElement;
  x0: number;
  y0: number;
  x: number;
  y: number;
  started: boolean;
  /** The render showing the drag has committed, so the rows' positions can be read. */
  ready: boolean;
  target: T | null;
  scroller: HTMLElement | null;
  raf: number;
  /** Removes the window pointer listeners (from the press on). */
  unlisten: () => void;
  /** Removes what the drag itself added (from the threshold on). */
  detach: () => void;
}

/** Edge band (px) of the scrolling container in which a drag scrolls it, and the top speed (px per frame). */
const SCROLL_EDGE = 48;
const SCROLL_SPEED = 18;
// The app-wide `is-dragging` body class gives the grabbing cursor and keeps tooltips away.

/** The nearest ancestor that scrolls vertically, or the document's scroller. */
export function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

export function useReorderDrag<T>(options: Options<T>) {
  const opts = useRef(options);
  opts.current = options;
  const [drag, setDrag] = useState<ReorderDrag<T> | null>(null);
  const session = useRef<Session<T> | null>(null);
  const chip = useRef<HTMLElement | null>(null);

  const placeChip = () => {
    const s = session.current;
    if (chip.current && s) chip.current.style.transform = `translate(${s.x + 14}px, ${s.y - 10}px)`;
  };
  /** Ref for the chip that follows the pointer (render it while `drag` is set, position: fixed at 0,0). */
  const chipRef = (el: HTMLElement | null) => {
    chip.current = el;
    placeChip();
  };

  const same = (a: T | null, b: T | null) => a === b || (a !== null && b !== null && opts.current.same(a, b));

  const end = (drop: boolean) => {
    const s = session.current;
    if (!s) return;
    session.current = null;
    s.unlisten();
    s.detach();
    if (s.el.isConnected && s.el.hasPointerCapture?.(s.pointerId)) s.el.releasePointerCapture(s.pointerId);
    if (!s.started) return;
    if (drop && s.target !== null) opts.current.onDrop(s.id, s.target);
    opts.current.onEnd?.(s.id);
    setDrag(null);
  };

  // One frame of a running drag: scroll near the edges, then re-resolve the target (the rows may have
  // moved under a still pointer, by this scroll or by the last render).
  const frame = () => {
    const s = session.current;
    if (!s?.started) return;
    s.raf = requestAnimationFrame(frame);
    if (!s.ready) return;
    const sc = s.scroller;
    if (sc) {
      const doc = sc === document.scrollingElement;
      const top = doc ? 0 : sc.getBoundingClientRect().top;
      const bottom = doc ? window.innerHeight : sc.getBoundingClientRect().bottom;
      const speed = (into: number) => Math.min(SCROLL_SPEED, Math.ceil((into / SCROLL_EDGE) * SCROLL_SPEED));
      if (s.y < top + SCROLL_EDGE) sc.scrollTop -= speed(top + SCROLL_EDGE - s.y);
      else if (s.y > bottom - SCROLL_EDGE) sc.scrollTop += speed(s.y - (bottom - SCROLL_EDGE));
    }
    const next = sticky((y) => opts.current.resolve(s.id, y), s.y, s.target, same);
    if (!same(next, s.target)) {
      s.target = next;
      setDrag({ id: s.id, target: next });
    }
  };

  const start = (s: Session<T>) => {
    s.started = true;
    s.scroller = scrollParent(s.el);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      end(false);
    };
    const onBlur = () => end(false);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    document.body.classList.add('is-dragging');
    s.detach = () => {
      cancelAnimationFrame(s.raf);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
      document.body.classList.remove('is-dragging');
    };
    opts.current.onStart?.(s.id);
    setDrag({ id: s.id, target: null });
    s.raf = requestAnimationFrame(frame);
  };

  // The drag's first render has committed: positions can be read from now on.
  const dragging = drag !== null;
  useLayoutEffect(() => {
    if (dragging && session.current) session.current.ready = true;
  }, [dragging]);

  // Unmounting mid-drag: let go without dropping.
  useEffect(() => () => end(false), []);

  /** Props for an item's drag handle. */
  const handleProps = (id: string) => ({
    'data-reorder-handle': id,
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || session.current) return;
      e.preventDefault(); // no text selection
      const el = e.currentTarget;
      el.focus({ preventScroll: true }); // arrow keys work after a click
      // Capture keeps the moves coming while the pointer is outside the window. The moves are read on
      // the window, not on the handle: a reorder can move or remount the handle's row, which drops the
      // capture, and the window still gets every event.
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Not every pointer can be captured; the window listeners still work.
      }
      const pointerId = e.pointerId;
      const onMove = (ev: PointerEvent) => {
        const s = session.current;
        if (!s || ev.pointerId !== pointerId) return;
        s.x = ev.clientX;
        s.y = ev.clientY;
        if (!s.started && Math.hypot(s.x - s.x0, s.y - s.y0) >= DRAG_THRESHOLD_PX) start(s);
        placeChip();
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) end(true);
      };
      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) end(false);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      const unlisten = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };
      session.current = {
        id,
        pointerId,
        el,
        x0: e.clientX,
        y0: e.clientY,
        x: e.clientX,
        y: e.clientY,
        started: false,
        ready: false,
        target: null,
        scroller: null,
        raf: 0,
        unlisten,
        detach: () => {},
      };
    },
  });

  return { drag, handleProps, chipRef };
}

/** Arrow Up / Arrow Down on a focused handle: -1, +1, or null for any other key. */
export function arrowStep(e: ReactKeyboardEvent): -1 | 1 | null {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  return e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : null;
}

/** Focus a handle again after a keyboard move re-rendered (or remounted) its row. */
export function refocusHandle(id: string) {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-reorder-handle="${CSS.escape(id)}"]`)?.focus());
}
