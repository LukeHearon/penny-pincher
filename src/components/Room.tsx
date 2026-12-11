import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { sound } from '../lib/sound';
import { useStore, setMonth } from '../store';
import { addMonths, currentMonth, todayISO } from '../lib/dates';
import { paintTexture, plasterTexture, woodTexture } from '../lib/roomTextures';
import { MonthBrowser } from './MonthBrowser';
import { usePopoverToggle } from './overlays';
import { boardApi } from './Board';
import { resetLayout, setSettings } from '../actions';

/**
 * The room the Sort view takes place in: a painted wall at home and an oak floor. The bins stand on
 * the floor (the 3D canvas is drawn over it, see SceneLayer); the wall holds the month's numbers
 * on a kitchen chalkboard, a wall calendar for the month, the sticky notes stuck * up from it (WallNotes), the to-do list (TodoList), a closet of spare bins, and the board's tools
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

/** A plastic tote seen from above, as it peeks out of the bin closet (and follows the pointer when dragged out). */
function ToteGlyph() {
  return (
    <>
      {/* The body, narrowing to its foot; then the rim and the inside seen over it. */}
      <path d="M3 9 L59 9 L54 34 Q53.6 36 51.6 36 L10.4 36 Q8.4 36 8 34 Z" fill="#8fa3b8" />
      <path d="M3 9 L59 9 L54 34 Q53.6 36 51.6 36 L10.4 36 Q8.4 36 8 34 Z" fill="url(#bc-body)" />
      <rect x={0} y={2} width={62} height={9} rx={2.4} fill="#b5c4d4" />
      <rect x={4} y={3.6} width={54} height={5} rx={1.4} fill="#4f5f70" />
      <rect x={4} y={3.6} width={54} height={2} rx={1} fill="#3c4957" />
      {/* Handles on the ends, and a paper label on the front. */}
      <rect x={2.6} y={12.5} width={3.4} height={5} rx={1} fill="#3c4957" opacity={0.75} />
      <rect x={56} y={12.5} width={3.4} height={5} rx={1} fill="#3c4957" opacity={0.75} />
      <rect x={21} y={15} width={20} height={12} rx={1} fill="#f6f1e5" />
      <path d="M31 17.6 V24.4 M27.6 21 H34.4" stroke="#2b2620" strokeWidth={1.8} strokeLinecap="round" />
    </>
  );
}

function ToteDefs() {
  return (
    <defs>
      <linearGradient id="bc-body" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="rgba(0,0,0,0.22)" />
        <stop offset="0.25" stopColor="rgba(255,255,255,0.12)" />
        <stop offset="0.8" stopColor="rgba(0,0,0,0)" />
        <stop offset="1" stopColor="rgba(0,0,0,0.25)" />
      </linearGradient>
      <linearGradient id="bc-in" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#120d08" />
        <stop offset="1" stopColor="#2a2016" />
      </linearGradient>
      <linearGradient id="bc-trim" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#c7bfae" />
        <stop offset="0.4" stopColor="#eee8da" />
        <stop offset="1" stopColor="#b5ad9b" />
      </linearGradient>
    </defs>
  );
}

/**
 * A small doorless closet in the wall with a spare bin peeking out of it: adds a bin for the month in
 * view only. Click it to name the bin, or drag the bin out onto the floor to put it there first.
 */
export function BinCloset({ label, onAdd }: { label: string; onAdd: (anchor: DOMRect, at?: { x: number; y: number }) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; over: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      if (!moved) {
        moved = true;
        document.body.classList.add('is-dragging');
        sound.slide();
      }
      const over = !!boardApi.current?.contains(ev.clientX, ev.clientY);
      // Moved directly; React only hears when it crosses onto or off the floor.
      if (ghost.current) ghost.current.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
      setDrag((d) => (d && d.over === over ? d : { x: ev.clientX, y: ev.clientY, over }));
    };
    const end = (ev: PointerEvent, cancelled: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      document.body.classList.remove('is-dragging');
      setDrag(null);
      if (!moved) {
        if (!cancelled) onAdd(ref.current!.getBoundingClientRect());
        return;
      }
      // The pointer comes up over the bin closet or the board: that's not a click on it.
      const stop = (c: MouseEvent) => c.stopPropagation();
      window.addEventListener('click', stop, true);
      setTimeout(() => window.removeEventListener('click', stop, true), 0);
      if (cancelled || !boardApi.current?.contains(ev.clientX, ev.clientY)) return;
      sound.knock(true, 0);
      onAdd(new DOMRect(ev.clientX - 30, ev.clientY - 20, 60, 40), { x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => end(ev, false);
    const cancel = (ev: PointerEvent) => end(ev, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };
  return (
    <>
      <button
        ref={ref}
        className={`bin-closet ${drag ? 'emptied' : ''}`}
        data-help-target="new-bin"
        onPointerDown={onPointerDown}
        data-tip={`Add a bin for ${label} only (a wedding, a move…)\nClick, or drag the bin out onto the floor`}
        aria-label={`Add a bin for ${label} only`}
      >
        <svg viewBox="0 0 78 128" preserveAspectRatio="xMidYMax meet" aria-hidden>
          <ToteDefs />
          {/* The opening: back wall in shadow, the left side wall catching some light, the floor. */}
          <rect x={6} y={8} width={66} height={120} fill="url(#bc-in)" />
          <path d="M6 8 L14 15 L14 116 L6 128 Z" fill="#3a2d20" />
          <path d="M6 128 L14 116 L72 116 L72 128 Z" fill="#3b2614" />
          {/* A shelf with a box and a folded blanket on it. */}
          <path d="M14 40 L72 40 L72 44 L8 44 Z" fill="#cfc6b3" />
          <path d="M8 44 L72 44 L72 46 L8 46 Z" fill="#8f8574" />
          <rect x={20} y={27} width={18} height={13} fill="#a07a4e" />
          <rect x={20} y={27} width={18} height={3} fill="#b78f60" />
          <rect x={44} y={32} width={22} height={8} rx={2} fill="#6d7f95" />
          <rect x={44} y={35} width={22} height={1.4} fill="#5a6a7e" />
          {/* The casing round the opening, like the baseboard. */}
          <path d="M0 128 V0 H78 V128 H72 V8 H6 V128 Z" fill="url(#bc-trim)" />
          <path d="M6 128 V8 H72 V128" fill="none" stroke="rgba(40,26,12,0.45)" strokeWidth={1} />
          <g transform="translate(22 92)">
            <g className="bc-tote">
              <ToteGlyph />
            </g>
          </g>
        </svg>
      </button>
      {drag &&
        createPortal(
          <div ref={ghost} className={`bin-closet-ghost ${drag.over ? 'over' : ''}`} style={{ transform: `translate(${drag.x}px, ${drag.y}px)` }}>
            <svg viewBox="-2 0 66 38" aria-hidden>
              <ToteDefs />
              <ToteGlyph />
            </svg>
          </div>,
          document.body,
        )}
    </>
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
