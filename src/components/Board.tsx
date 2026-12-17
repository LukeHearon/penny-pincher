import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useMonthSummary, useDerived } from '../derived';
import { useStore } from '../store';
import { BIN_W, BinTile } from './BinTile';
import { TrashCan } from './TrashCan';
import { binLive } from '../lib/budget';
import { TRASH, type BinPos, type Month } from '../lib/types';
import { makeGrid, placeAll, snapAll, type Box, type Camera, type Size } from '../lib/layout';
import { cameraFor, dropInView, dropNewItem, keepInView, minScale, toBoard, viewSize } from '../lib/viewport';
import { resetLayout, setLayout, setSettings, stowBin } from '../actions';
import { beginMove, endMove, moveBy } from '../spill';
import type { PileItem } from '../pile';
import { CAN, TOTE, fitOf } from '../scene/view';

const NONE: { id: string; amount: number }[] = [];

interface Layer {
  month: Month;
  phase: 'idle' | 'in' | 'out';
  dir: 1 | -1;
  key: number;
}

export interface BoardProps {
  targetId: string | null;
  suggestedId: string | null;
  armed: boolean;
  learning: boolean;
  onPick: (binId: string, e: React.MouseEvent) => void;
  onAdd: (binId: string) => void;
  onMenu: (binId: string, e: React.MouseEvent) => void;
  /** Open the trash can's list. */
  onTrash: (rect: DOMRect) => void;
}

/** What the wall's snap switch asks of the month in view. */
interface BoardApi {
  setSnap(on: boolean): void;
  /** Put every bin back in its category row. */
  reset(): void;
  /** Whether a screen point is over the bins' floor. */
  contains(x: number, y: number): boolean;
  /** The layout with a new bin `key` dropped at screen point (x, y): every bin stays where it is now. */
  layoutWithNew(key: string, x: number, y: number): Record<string, BinPos> | null;
  /** Screen px per pixel of a bin's tote: how big a tote on the floor is drawn now. */
  binScale(): number | null;
  /** The screen point to give layoutWithNew so the new bin's tote stands where `tote` is (its box on screen). */
  dropPointFor(tote: DOMRect): { x: number; y: number };
  /** Where the tote of a bin standing at board position `p` shows on screen. */
  toteRect(p: BinPos): DOMRect | null;
}

/** The closet in the wall, for putting a bin away by dragging it there (Room.tsx). */
export const closetApi: {
  current: {
    /** Whether a screen point is over the closet. */
    contains(x: number, y: number): boolean;
    /** A bin is held over it. */
    setReceiving(on: boolean): void;
    /** Where the top tote stands in it (its box on screen). */
    homeRect(): DOMRect | null;
  } | null;
} = { current: null };

/** The month in view's board, for the snap switch and the bin closet on the wall (Room.tsx). */
export const boardApi: { current: BoardApi | null } = { current: null };

/**
 * The bins. Until a bin is dragged they're clustered by category and zoomed to fit; after that
 * each stands where it was put (state.layout), optionally on a grid, and a camera keeps them all
 * in view. Months slide horizontally when you change them.
 */
export function Board(props: BoardProps) {
  const month = useStore((s) => s.ui.month);
  const dir = useStore((s) => s.ui.monthDir);
  const keyRef = useRef(0);
  const [layers, setLayers] = useState<Layer[]>([{ month, phase: 'idle', dir, key: 0 }]);

  useEffect(() => {
    setLayers((ls) => {
      const cur = ls[ls.length - 1];
      if (cur.month === month) return ls;
      return [
        { ...cur, phase: 'out', dir },
        { month, phase: 'in', dir, key: ++keyRef.current },
      ];
    });
    const t = setTimeout(() => setLayers((ls) => [{ ...ls[ls.length - 1], phase: 'idle' }]), 420);
    return () => clearTimeout(t);
  }, [month, dir]);

  return (
    <div className="board">
      {layers.map((l) => (
        <div key={l.key} className={`board-layer ${l.phase} ${l.dir > 0 ? 'fwd' : 'back'}`}>
          <BoardMonth month={l.month} ghost={l.phase === 'out'} api={boardApi} {...props} />
        </div>
      ))}
    </div>
  );
}

const BoardMonth = memo(function BoardMonth({
  month,
  ghost,
  targetId,
  suggestedId,
  armed,
  learning,
  onPick,
  onAdd,
  onMenu,
  onTrash,
  api,
}: BoardProps & { month: Month; ghost: boolean; api: { current: BoardApi | null } }) {
  const summary = useMonthSummary(month);
  const { colors, state, txns } = useDerived();
  const stats = new Map(summary.stats.map((s) => [s.bin.id, s]));
  // Every transaction in each bin this month: they're the paper balls in its pile.
  const notes = useStore((s) => s.state.notes);
  const itemsByBin = useMemo(() => {
    const m = new Map<string, PileItem[]>();
    for (const t of txns) {
      if (!t.binId || t.date.slice(0, 7) !== month) continue;
      let l = m.get(t.binId);
      if (!l) m.set(t.binId, (l = []));
      l.push({ id: t.id, amount: t.amount });
    }
    // Sticky notes thrown in this month: balls of colored paper.
    for (const n of notes) {
      if (!n.binId || n.month !== month) continue;
      let l = m.get(n.binId);
      if (!l) m.set(n.binId, (l = []));
      l.push({ id: `note:${n.id}`, amount: 0, tint: n.color });
    }
    return m;
  }, [txns, notes, month]);
  const ref = useRef<HTMLDivElement>(null);
  const freeRef = useRef<HTMLDivElement>(null);
  const live = state.bins.filter((b) => binLive(b, month));
  const layout = useStore((s) => s.state.layout);
  const snap = useStore((s) => s.state.settings.snapGrid);
  // While a bin is being dragged: where everything stands (the dragged one follows the pointer).
  const [draft, setDraft] = useState<Record<string, BinPos> | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const free = !!draft || Object.keys(layout).length > 0;
  useFitZoom(ref, `${live.map((b) => b.id).join()}|${state.groups.length}|${free}`);
  const fixedBins = new Set(
    state.recurring.filter((r) => r.startMonth <= month && (!r.endMonth || r.endMonth >= month)).map((r) => r.binId),
  );

  // Everything on the board: the bins, category by category, then the can.
  const items: { key: string; group?: string }[] = [
    ...state.groups.flatMap((g) => live.filter((b) => b.groupId === g.id).map((b) => ({ key: b.id, group: g.id }))),
    { key: TRASH },
  ];
  const sizeOf = (key: string): Size => sizes[key] ?? (key === TRASH ? CAN_EST : BIN_EST);
  const grid = makeGrid(live.map((b) => sizes[b.id]).find(Boolean) ?? BIN_EST);
  const source = draft ?? layout;
  // The board's size, for how far the camera may zoom out.
  const [area, setArea] = useState<Size | null>(null);
  const areaKey = free ? 'free' : 'auto';
  useLayoutEffect(() => {
    const layer = (freeRef.current ?? ref.current)?.parentElement;
    if (!layer) return;
    const read = () => {
      const w = layer.clientWidth;
      const h = layer.clientHeight;
      if (w && h) setArea((a) => (a && a.w === w && a.h === h ? a : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(layer);
    return () => ro.disconnect();
  }, [areaKey]);
  // The camera zooms out at most two rows of bins past a tidy grid of them all. One more cell per
  // category after the first allows for the part-filled rows of the category layout.
  const groupCount = state.groups.filter((g) => live.some((b) => b.groupId === g.id)).length;
  const minS = area ? minScale(items.length + Math.max(0, groupCount - 1), grid, area.w, area.h, MAX_ZOOM) : 0;
  const minSRef = useRef(minS);
  minSRef.current = minS;
  let placed = free ? placeAll(items.map((it) => ({ ...it, size: sizeOf(it.key), pos: source[it.key] })), snap ? grid : null) : null;
  // A saved layout with bins the camera can't reach (an older layout, or a smaller window): show them at the nearest spot it can.
  if (placed && !draft && area && minS)
    placed = keepInView(
      items.map((it) => ({ key: it.key, pos: placed!.get(it.key)!, size: sizeOf(it.key) })),
      viewSize(minS, area.w, area.h),
      snap ? grid : null,
    );
  const boxes: Box[] = placed ? items.map((it) => ({ ...placed.get(it.key)!, ...sizeOf(it.key) })) : [];

  // ---- camera (free layout): fits all the bins, glides when they move ----
  const cam = useRef<Camera | null>(null);
  const goal = useRef<Camera | null>(null);
  const camRaf = useRef(0);
  const applyCam = () => {
    const el = freeRef.current;
    const c = cam.current;
    if (el && c) el.style.transform = `translate(${c.tx}px, ${c.ty}px) scale(${c.s})`;
  };
  const runCam = () => {
    if (camRaf.current) return;
    let last = performance.now();
    const step = (now: number) => {
      camRaf.current = 0;
      const c = cam.current;
      const g = goal.current;
      if (!c || !g) return;
      const k = Math.min(1, ((now - last) / 1000) * 7);
      last = now;
      c.s += (g.s - c.s) * k;
      c.tx += (g.tx - c.tx) * k;
      c.ty += (g.ty - c.ty) * k;
      const done = Math.abs(g.s - c.s) < 0.0005 && Math.abs(g.tx - c.tx) < 0.3 && Math.abs(g.ty - c.ty) < 0.3;
      if (done) Object.assign(c, g);
      applyCam();
      if (!done) camRaf.current = requestAnimationFrame(step);
    };
    camRaf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(camRaf.current), []);

  const drag = useRef<Drag | null>(null);
  const boxesRef = useRef(boxes);
  boxesRef.current = boxes;
  const refit = useRef<(animate: boolean) => void>(() => {});
  const fitKey = boxes.map((b) => `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)}`).join(';');
  useLayoutEffect(() => {
    const layer = freeRef.current?.parentElement;
    if (!free || !layer) {
      cam.current = goal.current = null;
      return;
    }
    applyCam();
    refit.current = (animate) => {
      // Never while a bin is held: the camera stays put, so the bin stays under the pointer.
      if (drag.current) return;
      const next = cameraFor(boxesRef.current, layer.clientWidth, layer.clientHeight, { maxZoom: MAX_ZOOM, minScale: minSRef.current });
      if (!next) return;
      goal.current = next;
      if (!cam.current || !animate) {
        cam.current = { ...goal.current };
        applyCam();
      } else runCam();
    };
    refit.current(true);
    // Only a real resize jumps; observing fires once at the start too.
    let size = `${layer.clientWidth}x${layer.clientHeight}`;
    const ro = new ResizeObserver(() => {
      const now = `${layer.clientWidth}x${layer.clientHeight}`;
      if (now !== size) refit.current(false);
      size = now;
    });
    ro.observe(layer);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [free, fitKey]);

  // Positions are set here rather than in style props: the dragged bin is moved directly, and
  // React mustn't put it back. Then measure the items, for placing and fitting.
  useLayoutEffect(() => {
    const el = freeRef.current;
    if (!el || !placed) return;
    let next: Record<string, Size> | null = null;
    for (const node of el.querySelectorAll<HTMLElement>(':scope > [data-key]')) {
      const k = node.dataset.key!;
      const p = placed.get(k);
      if (p && k !== drag.current?.key) {
        node.style.left = `${p.x}px`;
        node.style.top = `${p.y}px`;
      }
      const w = node.offsetWidth;
      const h = node.offsetHeight;
      const had = sizes[k];
      if (w && h && (!had || Math.abs(had.w - w) > 0.5 || Math.abs(had.h - h) > 0.5)) (next ??= { ...sizes })[k] = { w, h };
    }
    if (next) setSizes(next);
  });

  /** Where every item stands now, in board units. From the auto layout, it also lines the camera up with it. */
  const here = (): { pos: Record<string, BinPos>; sz: Record<string, Size> } => {
    if (placed) return { pos: Object.fromEntries(placed), sz: Object.fromEntries(items.map((it) => [it.key, sizeOf(it.key)])) };
    const el = ref.current!;
    const z = parseFloat(el.style.zoom) || 1;
    const L = el.parentElement!.getBoundingClientRect();
    const pos: Record<string, BinPos> = {};
    const sz: Record<string, Size> = {};
    for (const node of el.querySelectorAll<HTMLElement>('[data-key]')) {
      const r = node.getBoundingClientRect();
      pos[node.dataset.key!] = { x: (r.left - L.left) / z, y: (r.top - L.top) / z };
      sz[node.dataset.key!] = { w: r.width / z, h: r.height / z };
    }
    cam.current = { s: z, tx: 0, ty: 0 };
    goal.current = { ...cam.current };
    setSizes((s) => ({ ...s, ...sz }));
    return { pos, sz };
  };
  const snapped = (pos: Record<string, BinPos>, sz: Record<string, Size>) => {
    const g = makeGrid(live.map((b) => sz[b.id]).find(Boolean) ?? BIN_EST);
    return Object.fromEntries(snapAll(Object.keys(pos).map((k) => ({ key: k, pos: pos[k], size: sz[k] })), g));
  };

  /** A bin on the board, measured: its scale on screen, its size and where its tote sits in it (board units). */
  const metrics = () => {
    const root = freeRef.current ?? ref.current;
    const node = root?.querySelector<HTMLElement>(`[data-key]:not([data-key="${TRASH}"])`);
    const slot = node?.querySelector<HTMLElement>('.pile-slot');
    if (!node || !slot) return { s: cam.current?.s ?? 1, header: BIN_EST.h - BIN_W / fitOf(TOTE).aspect, offX: 0, w: BIN_EST.w, h: BIN_EST.h };
    const n = node.getBoundingClientRect();
    const r = slot.getBoundingClientRect();
    const s = r.width / BIN_W;
    return { s, header: (r.top - n.top) / s, offX: (r.left - n.left) / s, w: n.width / s, h: n.height / s };
  };

  // The toolbar's snap button: turning it on puts every bin on the grid.
  useEffect(() => {
    if (ghost) return;
    const layerEl = () => (freeRef.current ?? ref.current)?.parentElement ?? null;
    const mine: BoardApi = {
      reset: resetLayout,
      contains(x, y) {
        const r = layerEl()?.getBoundingClientRect();
        return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      },
      binScale() {
        return metrics().s;
      },
      dropPointFor(r) {
        const m = metrics();
        const left = r.left - m.offX * m.s;
        const top = r.top - m.header * m.s;
        return { x: left + (m.w / 2) * m.s, y: top + m.h * 0.6 * m.s };
      },
      toteRect(p) {
        const layer = layerEl();
        const c = cam.current;
        if (!layer || !c) return null;
        const m = metrics();
        const L = layer.getBoundingClientRect();
        const w = BIN_W * c.s;
        return new DOMRect(L.left + c.tx + (p.x + m.offX) * c.s, L.top + c.ty + (p.y + m.header) * c.s, w, w / fitOf(TOTE).aspect);
      },
      layoutWithNew(key, x, y) {
        const layer = layerEl();
        if (!layer) return null;
        let { pos, sz } = here();
        const c = cam.current;
        if (!c) return null;
        const size = live.map((b) => sz[b.id]).find(Boolean) ?? BIN_EST;
        // With the grid on, a board still in category rows goes onto the grid first, as when a bin is dragged.
        if (snap && !placed) pos = snapped(pos, sz);
        const L = layer.getBoundingClientRect();
        // Where the camera can show it, as for a bin dragged on the board.
        const V = minSRef.current ? viewSize(minSRef.current, layer.clientWidth, layer.clientHeight) : { w: Infinity, h: Infinity };
        return dropNewItem(key, toBoard(c, x - L.left, y - L.top), size, pos, sz, V, snap ? makeGrid(size) : null);
      },
      setSnap(on) {
        setSettings({ snapGrid: on });
        if (!on) return;
        const { pos, sz } = here();
        const next = snapped(pos, sz);
        if (Object.keys(next).some((k) => !layout[k] || layout[k].x !== next[k].x || layout[k].y !== next[k].y))
          setLayout({ ...layout, ...next }, 'snapped bins to the grid');
      },
    };
    api.current = mine;
    return () => {
      if (api.current === mine) api.current = null;
    };
  });

  // ---- dragging a bin ----
  const onItemDown = (key: string, e: React.PointerEvent) => {
    if (ghost || e.button !== 0 || (e.target as HTMLElement).closest('.bin-add')) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let d: Drag | null = null;
    const move = (ev: PointerEvent) => {
      if (d) {
        d.px = ev.clientX;
        d.py = ev.clientY;
      } else if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) {
        d = start(key, sx, sy);
        d.px = ev.clientX;
        d.py = ev.clientY;
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (d) finish(d);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const start = (key: string, sx: number, sy: number): Drag => {
    let { pos, sz } = here();
    const c = cam.current!;
    // The camera holds still for the whole drag (a glide still running stops where it is).
    cancelAnimationFrame(camRaf.current);
    camRaf.current = 0;
    goal.current = { ...c };
    if (snap && !placed) {
      // The grid starts at the top-left bin: move the camera with the shift so nothing jumps.
      const next = snapped(pos, sz);
      const keys = Object.keys(pos);
      const dx = keys.reduce((a, k) => a + pos[k].x - next[k].x, 0) / keys.length;
      const dy = keys.reduce((a, k) => a + pos[k].y - next[k].y, 0) / keys.length;
      c.tx += dx * c.s;
      c.ty += dy * c.s;
      goal.current = { ...c };
      pos = next;
    }
    const L = (freeRef.current ?? ref.current)!.parentElement!.getBoundingClientRect();
    const at = toBoard(c, sx - L.left, sy - L.top);
    const d: Drag = {
      key,
      grab: { x: at.x - pos[key].x, y: at.y - pos[key].y },
      px: sx,
      py: sy,
      pos: pos[key],
      size: sz[key],
      all: pos,
      sizes: sz,
      last: null,
      t: performance.now(),
      raf: 0,
    };
    drag.current = d;
    setDraft(pos);
    setMoving(key);
    beginMove(key);
    document.body.classList.add('moving-bin');
    const frame = (now: number) => {
      if (drag.current !== d) return;
      d.raf = requestAnimationFrame(frame);
      const dt = (now - d.t) / 1000;
      d.t = now;
      const el = freeRef.current;
      const node = el?.querySelector<HTMLElement>(`:scope > [data-key="${CSS.escape(key)}"]`);
      const cc = cam.current;
      if (!el || !node || !cc) return; // the free layout hasn't rendered yet
      const Lr = el.parentElement!.getBoundingClientRect();
      const p = toBoard(cc, d.px - Lr.left, d.py - Lr.top);
      d.pos = { x: p.x - d.grab.x, y: p.y - d.grab.y };
      node.style.left = `${d.pos.x}px`;
      node.style.top = `${d.pos.y}px`;
      // Held over the closet: it makes room.
      closetApi.current?.setReceiving(key !== TRASH && closetApi.current.contains(d.px, d.py));
      // The balls feel the bin move.
      const r = node.getBoundingClientRect();
      if (d.last) moveBy(key, r.left - d.last.x, r.top - d.last.y, dt);
      d.last = { x: r.left, y: r.top };
    };
    d.raf = requestAnimationFrame(frame);
    return d;
  };

  const finish = (d: Drag) => {
    cancelAnimationFrame(d.raf);
    drag.current = null;
    const closet = closetApi.current;
    closet?.setReceiving(false);
    if (d.key !== TRASH && closet?.contains(d.px, d.py) && stowInto(d, closet.homeRect())) return;
    const others = Object.keys(d.all)
      .filter((k) => k !== d.key)
      .map((k) => ({ ...d.all[k], ...(d.sizes[k] ?? sizeOf(k)) }));
    const g = snap ? makeGrid(live.map((b) => d.sizes[b.id]).find(Boolean) ?? BIN_EST) : null;
    // The nearest free spot the camera can show; the bin glides there (the CSS transition on left/top).
    const layer = freeRef.current?.parentElement;
    const V = layer && minSRef.current ? viewSize(minSRef.current, layer.clientWidth, layer.clientHeight) : { w: Infinity, h: Infinity };
    const at = dropInView(d.pos, d.size, others, V, g);
    endMove(d.key);
    const name = d.key === TRASH ? 'the trash can' : (live.find((b) => b.id === d.key)?.name ?? 'bin');
    setLayout({ ...useStore.getState().state.layout, ...d.all, [d.key]: { x: Math.round(at.x), y: Math.round(at.y) } }, `moved ${name}`);
    setDraft(null);
    setMoving(null);
    document.body.classList.remove('moving-bin');
    // The pointer comes up over the bin: that's not a click on it.
    const stop = (ev: MouseEvent) => ev.stopPropagation();
    window.addEventListener('click', stop, true);
    setTimeout(() => window.removeEventListener('click', stop, true), 0);
    requestAnimationFrame(() => refit.current(true));
  };

  /** Dropped on the closet: the bin shrinks into it, then is put away. False if it can't be. */
  const stowInto = (d: Drag, home: DOMRect | null): boolean => {
    const node = freeRef.current?.querySelector<HTMLElement>(`:scope > [data-key="${CSS.escape(d.key)}"]`);
    const slot = node?.querySelector<HTMLElement>('.pile-slot');
    const c = cam.current;
    if (!node || !slot || !home || !c) return false;
    endMove(d.key);
    const n = node.getBoundingClientRect();
    const r = slot.getBoundingClientRect();
    const k = home.width / r.width;
    // Scaled about its top-left, the tote's box lands on the closet's top tote.
    const dx = home.left - (n.left + (r.left - n.left) * k);
    const dy = home.top - (n.top + (r.top - n.top) * k);
    node.classList.add('stowing');
    node.style.transformOrigin = '0 0';
    node.style.transform = `translate(${dx / c.s}px, ${dy / c.s}px) scale(${k})`;
    const stop = (ev: MouseEvent) => ev.stopPropagation();
    window.addEventListener('click', stop, true);
    setTimeout(() => window.removeEventListener('click', stop, true), 0);
    document.body.classList.remove('moving-bin');
    setTimeout(() => {
      node.classList.remove('stowing');
      node.style.transform = '';
      stowBin(d.key);
      setDraft(null);
      setMoving(null);
      requestAnimationFrame(() => refit.current(true));
    }, 300);
    return true;
  };

  const down = ghost ? undefined : (key: string) => (e: React.PointerEvent) => onItemDown(key, e);
  const tile = (b: (typeof live)[number], gColor: string) => (
    <BinTile
      stat={stats.get(b.id)!}
      color={colors.get(b.id) ?? gColor}
      targeted={!ghost && targetId === b.id}
      armed={armed}
      learning={learning}
      ghost={ghost}
      fixed={fixedBins.has(b.id)}
      items={itemsByBin.get(b.id) ?? NONE}
      month={month}
      onPick={onPick}
      onAdd={onAdd}
      onMenu={onMenu}
    />
  );
  const can = <TrashCan items={itemsByBin.get(TRASH) ?? NONE} month={month} ghost={ghost} onOpen={onTrash} />;
  const wrapClass = (key: string, oneMonth?: boolean) =>
    `bin-wrap ${!ghost && suggestedId === key ? 'suggested' : ''} ${oneMonth ? 'one-month' : ''} ${moving === key ? 'moving' : ''}`;

  if (placed) {
    // Each category's name sits over its top-left bin.
    const labels = new Map<string, (typeof state.groups)[number]>();
    for (const g of state.groups) {
      let best: { key: string; p: BinPos } | null = null;
      for (const b of live) {
        if (b.groupId !== g.id) continue;
        const p = placed.get(b.id)!;
        if (!best || p.y < best.p.y - 8 || (Math.abs(p.y - best.p.y) <= 8 && p.x < best.p.x)) best = { key: b.id, p };
      }
      if (best) labels.set(best.key, g);
    }
    return (
      <div key="free" ref={freeRef} className="clusters free">
        {items.map((it) => {
          const b = it.key === TRASH ? null : live.find((x) => x.id === it.key)!;
          const g = state.groups.find((x) => x.id === it.group);
          const label = labels.get(it.key);
          return (
            <div key={it.key} data-key={it.key} className={`${wrapClass(it.key, !!b?.month)} bin-item`} style={{ '--g': g?.color } as CSSProperties} onPointerDown={down?.(it.key)}>
              {label && <h3 className="cluster-name free-label">{label.name}</h3>}
              {b ? tile(b, g?.color ?? '#888') : can}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div key="auto" ref={ref} className="clusters">
      {state.groups.map((g) => {
        const bins = live.filter((b) => b.groupId === g.id);
        if (!bins.length) return null;
        return (
          <section key={g.id} className="cluster" style={{ '--g': g.color } as CSSProperties}>
            <h3 className="cluster-name">{g.name}</h3>
            <div className="cluster-bins">
              {bins.map((b) => (
                <div key={b.id} data-key={b.id} className={wrapClass(b.id, !!b.month)} onPointerDown={down?.(b.id)}>
                  {tile(b, g.color)}
                </div>
              ))}
            </div>
          </section>
        );
      })}
      <section className="cluster cluster-trash">
        <div className="cluster-bins">
          <div data-key={TRASH} className={wrapClass(TRASH)} onPointerDown={down?.(TRASH)}>
            {can}
          </div>
        </div>
      </section>
    </div>
  );
});

interface Drag {
  key: string;
  /** Where on the item it was picked up, in board units. */
  grab: BinPos;
  /** The pointer. */
  px: number;
  py: number;
  pos: BinPos;
  size: Size;
  /** Where everything stood when the drag began. */
  all: Record<string, BinPos>;
  sizes: Record<string, Size>;
  /** The item's screen spot last frame, for its speed. */
  last: { x: number; y: number } | null;
  t: number;
  raf: number;
}

/** Sizes before the items have been measured. */
const BIN_EST: Size = { w: BIN_W, h: 52 + BIN_W / fitOf(TOTE).aspect };
const CAN_EST: Size = { w: 160, h: 22 + 140 / fitOf(CAN).aspect };

/** The most the bins grow past their natural size when the board has room. */
const MAX_ZOOM = 1.6;
/** How many bins a category may put side by side before it wraps (99: never). On a tie the first wins. */
const PER_ROW = [99, 6, 4, 3, 2];
/** Widths to try for the whole board before it wraps to a new row of categories, in CSS px. */
const WIDTHS = Array.from({ length: 24 }, (_, i) => Math.round(360 * 1.12 ** i));

/**
 * Lay the bins out as large as the board allows, without scrolling. Tries several arrangements
 * (how many bins per row in a category, how wide the board gets before categories wrap), and
 * keeps the one with the biggest zoom that still fits. CSS zoom scales the bins, and the 3D totes
 * follow their HTML slots. Re-fits when the board resizes or the bins change.
 */
interface Fit {
  zoom: number;
  per: number;
  width: number;
}
const fitCache = new Map<string, Fit>();

function useFitZoom(ref: RefObject<HTMLDivElement>, key: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    let lastSize = '';
    const fit = () => {
      const W = box.clientWidth;
      const H = box.clientHeight;
      if (!W || !H) return;
      const size = `${key}|${W}x${H}`;
      if (size === lastSize) return;
      lastSize = size;
      // The same bins in the same box always fit the same way: don't measure again (each try
      // forces a layout, and there are 120 of them) when the next month slides in.
      const known = fitCache.get(size);
      if (known) return apply(known);
      el.style.zoom = '1';
      let best = { zoom: 0, per: 3, width: 1320 };
      for (const per of PER_ROW) {
        el.style.setProperty('--per-row', String(per));
        for (const width of WIDTHS) {
          el.style.setProperty('--max-w', `${width}px`);
          const zoom = Math.min(W / el.offsetWidth, H / el.offsetHeight, MAX_ZOOM);
          // A clearly bigger zoom wins; on a near tie keep the earlier layout (fewer wrapped bins, narrower board).
          if (zoom > best.zoom * 1.01) best = { zoom, per, width };
        }
      }
      if (fitCache.size > 50) fitCache.clear();
      fitCache.set(size, best);
      apply(best);
    };
    const apply = (best: Fit) => {
      el.style.setProperty('--per-row', String(best.per));
      el.style.setProperty('--max-w', `${best.width}px`);
      el.style.zoom = String(Math.floor(best.zoom * 1000) / 1000);
    };
    fit();
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    });
    ro.observe(box);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [ref, key]);
}
