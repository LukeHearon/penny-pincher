import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { sound } from '../lib/sound';
import { useStore, setMonth } from '../store';
import { addMonths, currentMonth, todayISO } from '../lib/dates';
import { paintTexture, plasterTexture, woodTexture } from '../lib/roomTextures';
import { MonthBrowser } from './MonthBrowser';
import { Popover, usePopoverToggle } from './overlays';
import { boardApi, closetApi } from './Board';
import { resetLayout, setSettings, unstowBin } from '../actions';
import { useDerived } from '../derived';
import { carryTote, parkAt } from './CarriedTote';
import { addSlot, closetToteRect, removeSlot, setSlotStack, type Slot } from '../scene/renderer';
import { CLOSET, flatAspect } from '../scene/view';
import { SPARE_COLOR } from '../scene/models';

/**
 * The room the Sort view takes place in: a painted wall at home and an oak floor. The bins stand on
 * the floor (the 3D canvas is drawn over it, see SceneLayer); the wall holds the month's numbers
 * on a kitchen chalkboard, a wall calendar for the month, the sticky notes stuck up from it (WallNotes), the to-do list (TodoList), a closet of spare and put-away bins, and the board's tools
 * as a light switch and an outlet. The wall's foot is the top of the board, which sport mode's balls
 * bounce off.
 */
export function RoomBackdrop() {
  return (
    <div className="room" aria-hidden>
      <div className="room-wall">
        <div className="crown" />
      </div>
      <div className="room-floor">
        <div className="floor-boards" />
        <div className="floor-light" />
      </div>
      <div className="room-baseboard" />
    </div>
  );
}

/**
 * The room's textures as CSS variables, for the Sort view's root: the floor and wall use them,
 * and so do the chalkboards on the wall, which are outside the backdrop.
 */
export function useRoomTextures(): CSSProperties {
  return useMemo(
    () => ({ '--wood': `url(${woodTexture()})`, '--plaster': `url(${plasterTexture()})`, '--paint': `url(${paintTexture()})` }) as CSSProperties,
    [],
  );
}

/** A tear-off wall calendar showing the month in view. Click to browse months; the tabs flip one. */
export function WallCalendar({ month }: { month: string }) {
  const { anchor, toggle, close } = usePopoverToggle();
  const dir = useStore((s) => s.ui.monthDir);
  const [y, m] = month.split('-').map(Number);
  const name = new Date(y, m - 1, 1).toLocaleString(undefined, { month: 'long' });
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const today = todayISO();
  const todayDay = month === currentMonth() ? Number(today.slice(8, 10)) : 0;
  const flip = (n: number) => setMonth(addMonths(month, n));
  return (
    <div className="calendar-wrap" data-help-target="calendar">
      <span className="nail" />
      <button
        className={`calendar ${anchor ? 'open' : ''}`}
        onClick={toggle}
        data-tip="Browse months"
      >
        <span className="cal-rings">
          {Array.from({ length: 6 }, (_, i) => (
            <i key={i} />
          ))}
        </span>
        <span key={month} className={`cal-page ${dir > 0 ? 'fwd' : 'back'}`}>
          <span className="cal-head">
            <b>{name}</b>
            <small>{y}</small>
          </span>
          <span className="cal-grid">
            {Array.from({ length: first }, (_, i) => (
              <i key={`b${i}`} />
            ))}
            {Array.from({ length: days }, (_, i) => (
              <i key={i} className={i + 1 === todayDay ? 'today' : ''}>
                {i + 1}
              </i>
            ))}
          </span>
        </span>
      </button>
      <button className="cal-tab prev" onClick={() => flip(-1)} data-tip="Previous month  [" aria-label="Previous month">
        ‹
      </button>
      <button className="cal-tab next" onClick={() => flip(1)} data-tip="Next month  ]" aria-label="Next month">
        ›
      </button>
      {anchor && <MonthBrowser anchor={anchor} onClose={close} />}
    </div>
  );
}

/**
 * A doorless closet in the wall, drawn in 3D through the same eye as the bins (CLOSET in
 * scene/view.ts): a spare grey tote on top of a nested stack of the bins put away (stowed).
 * Drag the spare out onto the floor to make a one-month bin there; drag a bin from the floor into
 * the closet to put it away. Click it for the list of what's inside (ClosetList).
 */
export function BinCloset({ month, label, onNew }: { month: string; label: string; onNew: (anchor: DOMRect, at?: { x: number; y: number }) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const slotEl = useRef<HTMLDivElement>(null);
  const slotRef = useRef<Slot | null>(null);
  const [out, setOut] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [list, setList] = useState<DOMRect | null>(null);
  const stowed = useStowed(month);
  const colorKey = stowed.map((b) => b.color).join();

  useLayoutEffect(() => {
    const el = slotEl.current;
    if (!el) return;
    const slot = addSlot({ key: 'closet', binId: 'closet', el, model: CLOSET, color: '#000', live: false });
    slotRef.current = slot;
    return () => {
      removeSlot(slot);
      slotRef.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    // The stack, oldest at the bottom; the spare is out while it's in the hand.
    if (slotRef.current) setSlotStack(slotRef.current, colorKey ? colorKey.split(',') : [], !out);
  }, [colorKey, out]);

  const homeRect = () => (slotRef.current ? closetToteRect(slotRef.current) : null);
  useEffect(() => {
    const mine = {
      contains(x: number, y: number) {
        const r = ref.current?.getBoundingClientRect();
        // A little past its casing: a bin is big in the hand.
        return !!r && x >= r.left - 24 && x <= r.right + 24 && y >= r.top - 16 && y <= r.bottom + 24;
      },
      setReceiving: (on: boolean) => setReceiving((r) => (r === on ? r : on)),
      homeRect,
    };
    closetApi.current = mine;
    return () => {
      if (closetApi.current === mine) closetApi.current = null;
    };
  });

  /** Take the spare out (new bin) or a stowed bin (`binId`) and carry it, from a pointer down at (x, y). */
  const takeOut = (x: number, y: number, binId?: string) => {
    const home = homeRect();
    if (!home) return;
    const color = binId ? (stowed.find((b) => b.id === binId)?.color ?? SPARE_COLOR) : SPARE_COLOR;
    // From the list, the tote comes up under the pointer; from the closet, it's lifted where it stands.
    const from = binId ? new DOMRect(x - home.width / 2, y - home.height * 0.4, home.width, home.height) : home;
    if (!binId) setOut(true);
    carryTote({
      color,
      from,
      home: homeRect,
      x,
      y,
      onDrop(rect) {
        const api = boardApi.current;
        if (!api) return false;
        const at = api.dropPointFor(rect);
        if (binId) {
          unstowBin(binId, () => api.layoutWithNew(binId, at.x, at.y));
          return true;
        }
        // A new bin: it waits on the floor, where it will stand, while it's named.
        const spot = api.layoutWithNew(NEW_KEY, at.x, at.y)?.[NEW_KEY];
        const r = (spot && api.toteRect(spot)) || rect;
        parkAt(r);
        onNew(r, at);
        return 'park';
      },
      onEnd: () => setOut(false),
    });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      stop();
      takeOut(sx, sy);
      // The carried tote catches up with the pointer.
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: ev.clientX, clientY: ev.clientY }));
    };
    const up = () => {
      stop();
      const r = ref.current?.getBoundingClientRect();
      if (r) setList((l) => (l ? null : r));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
  };

  return (
    <>
      <button
        ref={ref}
        className={`bin-closet ${out ? 'emptied' : ''} ${receiving ? 'receiving' : ''} ${list ? 'open' : ''}`}
        data-help-target="new-bin"
        onPointerDown={onPointerDown}
        data-tip={receiving ? 'Put it away' : `The closet\nDrag the spare bin out onto the floor for a bin in ${label} only\nDrag a bin in here to put it away · click to see what's inside`}
        aria-label="Bin closet"
      >
        <div ref={slotEl} className="closet-slot" style={{ width: CLOSET_W, height: CLOSET_W / flatAspect(CLOSET) }} />
      </button>
      {list && (
        <ClosetList
          anchor={list}
          label={label}
          stowed={stowed}
          onClose={() => setList(null)}
          onNew={() => {
            setList(null);
            onNew(ref.current!.getBoundingClientRect());
          }}
          onTake={(id, x, y) => {
            setList(null);
            takeOut(x, y, id);
          }}
        />
      )}
    </>
  );
}

/** Width of the closet's box on the wall, in CSS px (its height follows from the model). */
const CLOSET_W = 100;
/** The board key of a new bin while it's being placed. */
const NEW_KEY = '__new-bin';

interface StowedBin {
  id: string;
  name: string;
  icon?: string;
  color: string;
  count: number;
}

/** The bins put away that belong in this month (every-month bins, and its own one-month bins), oldest first. */
function useStowed(month: string): StowedBin[] {
  const { state, colors, txns } = useDerived();
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of txns) if (t.binId) counts.set(t.binId, (counts.get(t.binId) ?? 0) + 1);
    return state.bins
      .filter((b) => b.archived && (!b.month || b.month === month))
      .map((b) => ({
        id: b.id,
        name: b.name,
        icon: b.icon,
        color: colors.get(b.id) ?? state.groups.find((g) => g.id === b.groupId)?.color ?? '#8a8699',
        count: counts.get(b.id) ?? 0,
      }));
  }, [state.bins, state.groups, colors, txns, month]);
}

/**
 * What's in the closet, on a kraft-paper inventory tag tied to it: the spare bin, then each bin
 * put away. Drag a tote off the tag onto the floor, or click one to take it out.
 */
function ClosetList({
  anchor,
  label,
  stowed,
  onClose,
  onNew,
  onTake,
}: {
  anchor: DOMRect;
  label: string;
  stowed: StowedBin[];
  onClose: () => void;
  onNew: () => void;
  onTake: (id: string, x: number, y: number) => void;
}) {
  const short = label.split(' ')[0].slice(0, 3);
  const row = (id: string | null) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    const move = (ev: PointerEvent) => {
      if (!id || Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      stop();
      onTake(id, ev.clientX, ev.clientY);
    };
    const up = () => {
      stop();
      if (!id) return onNew();
      sound.slide();
      unstowBin(id);
      onClose();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <Popover anchor={anchor} onClose={onClose} width={250} className="closet-tag">
      <span className="ct-eyelet" />
      <div className="ct-title">In the closet</div>
      <button className="ct-row spare" onPointerDown={row(null)} data-tip={`A new bin for ${label} only`}>
        <i className="ct-tote" style={{ '--c': SPARE_COLOR } as CSSProperties} />
        <span className="ct-name">New bin…</span>
        <small>{short} only</small>
      </button>
      {stowed
        .slice()
        .reverse()
        .map((b) => (
          <button key={b.id} className="ct-row" onPointerDown={row(b.id)} data-tip="Drag onto the floor, or click to take it out">
            <i className="ct-tote" style={{ '--c': b.color } as CSSProperties} />
            <span className="ct-name">
              {b.icon && <span className="ct-icon">{b.icon}</span>}
              {b.name}
            </span>
            <small>
              {b.count} receipt{b.count === 1 ? '' : 's'}
            </small>
          </button>
        ))}
      <div className="ct-foot">
        {stowed.length ? 'Put away: their receipts stay in them, but don’t count.' : 'Drag a bin from the floor in here to put it away.'}
      </div>
    </Popover>
  );
}

/** A screw in a wall plate, its slot at a slant. */
function Screw({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={1.6} fill="url(#wp-screw)" stroke="rgba(0,0,0,0.3)" strokeWidth={0.25} />
      <line x1={x - 1.1} y1={y + 0.5} x2={x + 1.1} y2={y - 0.5} stroke="rgba(0,0,0,0.5)" strokeWidth={0.4} />
    </g>
  );
}

/** The ivory plate both fixtures share (30 × 48 units), its top bevel catching the lamp. */
function Plate() {
  return (
    <>
      <defs>
        <linearGradient id="wp-face" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fbf8f0" />
          <stop offset="1" stopColor="#ddd6c6" />
        </linearGradient>
        <linearGradient id="wp-screw" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e2ddd2" />
          <stop offset="1" stopColor="#99928a" />
        </linearGradient>
      </defs>
      <rect x={0.5} y={0.5} width={29} height={47} rx={2.2} fill="url(#wp-face)" />
      {/* The bevel round the edge: light along the top, in shade along the bottom. */}
      <path d="M0.9 6 V2.6 A2 2 0 0 1 2.9 0.9 H27.1 A2 2 0 0 1 29.1 2.6 V6" fill="none" stroke="#fff" strokeWidth={0.9} />
      <path d="M0.9 42 V45.4 A2 2 0 0 0 2.9 47.1 H27.1 A2 2 0 0 0 29.1 45.4 V42" fill="none" stroke="rgba(90,70,40,0.4)" strokeWidth={0.9} />
    </>
  );
}

/**
 * Snap to grid, as a light switch, and a GFCI outlet whose RESET button puts every bin back in its
 * category row. Both are plates on the wall, seen from above as the bins are: the switch at hand
 * height, the outlet low by the baseboard.
 */
export function SnapSwitch() {
  const snap = useStore((s) => s.state.settings.snapGrid);
  const moved = useStore((s) => Object.keys(s.state.layout).length > 0);
  return (
    <div className="switch-wrap" data-help-target="snap">
      <button
        className={`wall-plate wall-switch ${snap ? 'on' : ''}`}
        role="switch"
        aria-checked={snap}
        aria-label="Snap to grid"
        onClick={() => (boardApi.current ? boardApi.current.setSnap(!snap) : setSettings({ snapGrid: !snap }))}
        data-tip={snap ? 'Snap to grid: on\nDrag a bin to move it' : 'Snap to grid: off\nDrag a bin to move it'}
      >
        <svg viewBox="0 0 30 48" aria-hidden>
          <Plate />
          <Screw x={15} y={5} />
          <Screw x={15} y={43} />
          {/* The slot and its toggle lever. Up is on. */}
          <rect x={11.5} y={16} width={7} height={16} rx={1} fill="#c9c1b0" />
          <rect x={12} y={16.6} width={6} height={14.8} rx={0.8} fill="#a69d8b" />
          <g className="ws-lever">
            <path d="M12.6 24 L17.4 24 L16.4 14.6 L13.6 14.6 Z" fill="#f4efe4" stroke="rgba(0,0,0,0.25)" strokeWidth={0.3} />
            <path d="M13.6 14.6 L16.4 14.6 L16.2 16.2 L13.8 16.2 Z" fill="#fffdf8" />
          </g>
        </svg>
      </button>
      <button
        className={`wall-plate gfci ${moved ? 'tripped' : ''}`}
        disabled={!moved}
        onClick={() => (boardApi.current ? boardApi.current.reset() : resetLayout())}
        data-tip={moved ? 'Reset\nPut every bin back in its category row' : 'Every bin is in its category row'}
        aria-label="Reset bin layout"
      >
        <svg viewBox="0 0 30 48" aria-hidden>
          <Plate />
          <Screw x={15} y={3.2} />
          <Screw x={15} y={44.8} />
          {/* The rectangular decorator opening and the receptacle's face in it. */}
          <rect x={6} y={6} width={18} height={36} rx={1.4} fill="#b9b1a0" />
          <rect x={6.6} y={6.8} width={16.8} height={34.6} rx={1.1} fill="#f6f2e8" />
          <Receptacle y={8.6} />
          <Receptacle y={30.6} />
          {/* TEST and RESET between the two receptacles, and the status light. */}
          <rect className="gfci-test" x={8.2} y={21.2} width={6} height={4.6} rx={0.6} fill="#2e2d31" />
          <text x={11.2} y={24.3} fontSize={1.7} fontWeight={800} fill="#e9e6df" textAnchor="middle">
            TEST
          </text>
          <g className="gfci-reset">
            <rect x={15.2} y={21.2} width={6.8} height={4.6} rx={0.6} fill="#efeadf" stroke="rgba(0,0,0,0.3)" strokeWidth={0.3} />
            <text x={18.6} y={24.3} fontSize={1.7} fontWeight={800} fill="#c9382f" textAnchor="middle">
              RESET
            </text>
          </g>
          <circle className="gfci-led" cx={21.2} cy={27.6} r={0.55} />
        </svg>
      </button>
    </div>
  );
}

/** One receptacle of a GFCI: the tall neutral slot, the hot slot, and the round-topped ground hole. */
function Receptacle({ y }: { y: number }) {
  return (
    <g fill="#3a352c">
      <rect x={10.3} y={y + 2} width={1.3} height={5} rx={0.3} />
      <rect x={18.4} y={y + 2.4} width={1.3} height={4.2} rx={0.3} />
      <path d={`M13.7 ${y + 10.2} L13.7 ${y + 9.1} A1.3 1.3 0 0 1 16.3 ${y + 9.1} L16.3 ${y + 10.2} Z`} />
    </g>
  );
}
