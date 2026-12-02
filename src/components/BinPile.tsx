import { useEffect, useLayoutEffect, useRef } from 'react';
import { drawWorld, liveKeys, pileCanvases, pileRedraw, SPILL, step, syncWorld, worldFor, type Geom } from '../pile';
import { inFlight, onCatch } from '../fx';

/**
 * The pile of paper balls in a bin, drawn on a canvas that reaches a little past the rim so a
 * crowded bin can spill over. Runs its physics only while something is moving.
 */
export function BinPile({
  binId,
  worldKey,
  items,
  width,
  height,
  back = 16,
  shape = 'box',
  rim,
  live,
}: {
  binId: string;
  worldKey: string;
  items: { id: string; amount: number }[];
  /** Interior size in CSS pixels. */
  width: number;
  height: number;
  /** Visible height of the back wall's inner face. */
  back?: number;
  shape?: Geom['shape'];
  rim?: number;
  /** False for a month that's sliding out: draw, but don't register or simulate. */
  live: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const raf = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const run = () => {
    const canvas = ref.current;
    if (!canvas) return;
    cancelAnimationFrame(raf.current);
    const world = worldFor(worldKey, { w: width, h: height, back, shape, rim });
    const dpr = window.devicePixelRatio || 1;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(1 / 30, (now - last) / 1000);
      last = now;
      const moving = live ? step(world, dt) : false;
      drawWorld(world, canvas, dpr);
      if (moving) raf.current = requestAnimationFrame(frame);
    };
    raf.current = requestAnimationFrame(frame);
  };

  const sync = () => {
    const canvas = ref.current;
    if (!canvas) return;
    // A ball still in the air joins the pile when it lands.
    const settled = itemsRef.current.filter((i) => !inFlight.has(i.id));
    syncWorld(worldKey, settled, { w: width, h: height, back, shape, rim });
    run();
  };

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round((width + SPILL * 2) * dpr);
    canvas.height = Math.round((height + SPILL * 2) * dpr);
    if (live) {
      pileCanvases.set(worldKey, canvas);
      pileRedraw.set(worldKey, run);
      liveKeys.set(binId, worldKey);
    }
    sync();
    return () => {
      cancelAnimationFrame(raf.current);
      if (pileCanvases.get(worldKey) === canvas) pileCanvases.delete(worldKey);
      if (live && liveKeys.get(binId) === worldKey) liveKeys.delete(binId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldKey, width, height, back, shape, rim, live]);

  useEffect(() => {
    sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // When a thrown card lands, its ball joins the pile.
  useEffect(() => (live ? onCatch(() => sync()) : undefined), [live, worldKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <canvas
      ref={ref}
      className="pile"
      style={{ left: -SPILL, top: -SPILL, width: width + SPILL * 2, height: height + SPILL * 2 }}
      aria-hidden
    />
  );
}
