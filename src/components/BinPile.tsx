import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { syncWorld, type PileItem } from '../pile';
import '../ballSound';
import { inFlight, onCatch } from '../fx';
import { addSlot, removeSlot, setSlotColor, setSlotLive, type Slot } from '../scene/renderer';
import { fitOf, type Model } from '../scene/view';

/**
 * Where a 3D bin stands: an HTML box the scene fits the bin's model into, holding the paper
 * balls of `items`. Children are laid over the bin; `--face-*` give the outside of its front
 * wall, as fractions of the box, for a label. The values here are for a bin straight ahead of the
 * eye; the renderer replaces them with where the wall shows from this bin's place on the board.
 */
export function BinPile({
  binId,
  worldKey,
  items,
  model,
  color,
  width,
  live,
  children,
}: {
  binId: string;
  worldKey: string;
  items: PileItem[];
  model: Model;
  color: string;
  /** Width of the box in CSS pixels; the height follows from the model. */
  width: number;
  /** False for a month that's sliding out: draw, but don't register or simulate. */
  live: boolean;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const slotRef = useRef<Slot | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const colorRef = useRef(color);
  colorRef.current = color;
  const liveRef = useRef(live);
  liveRef.current = live;

  const sync = () => {
    // A ball still in the air joins the pile when it lands.
    const settled = itemsRef.current.filter((i) => !inFlight.has(i.id));
    syncWorld(worldKey, settled, model);
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    sync();
    const slot = addSlot({ key: worldKey, binId, el, model, color: colorRef.current, live: liveRef.current });
    slotRef.current = slot;
    return () => {
      removeSlot(slot);
      slotRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldKey, binId, model]);

  useLayoutEffect(() => {
    if (slotRef.current) setSlotLive(slotRef.current, live);
  }, [live]);

  useEffect(() => {
    if (slotRef.current) setSlotColor(slotRef.current, color);
  }, [color]);

  useEffect(() => {
    sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // When a thrown card lands, its ball joins the pile.
  useEffect(() => (live ? onCatch(() => sync()) : undefined), [live, worldKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const fit = fitOf(model);
  const style = {
    width,
    height: width / fit.aspect,
    '--face-top': `${fit.face.top * 100}%`,
    '--face-bottom': `${(1 - fit.face.bottom) * 100}%`,
    '--face-left': `${fit.face.left * 100}%`,
    '--face-right': `${(1 - fit.face.right) * 100}%`,
  } as CSSProperties;
  return (
    <div ref={ref} className="pile-slot" style={style}>
      {children}
    </div>
  );
}
