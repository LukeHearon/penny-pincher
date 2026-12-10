import { useMemo, useState, type CSSProperties } from 'react';
import { useStore, setMonth } from '../store';
import { addMonths, currentMonth, todayISO } from '../lib/dates';
import { paintTexture, plasterTexture, woodTexture } from '../lib/roomTextures';
import { MonthBrowser } from './MonthBrowser';
import { boardApi } from './Board';
import { resetLayout, setSettings } from '../actions';

/**
 * The room the Sort view takes place in: a painted wall at home and an oak floor. The bins stand on
 * the floor (the 3D canvas is drawn over it, see SceneLayer); the wall holds the month's numbers
 * on a kitchen chalkboard, a wall calendar for the month, a pad of sticky notes and the notes stuck
 * up from it (WallNotes), the to-do list (TodoList), and the board's two tools as a sticky note
 * and a light switch. The wall's foot is the top of the board, which sport mode's balls bounce off.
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
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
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
        onClick={(e) => setAnchor((a) => (a ? null : (e.currentTarget as HTMLElement).getBoundingClientRect()))}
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
      {anchor && <MonthBrowser anchor={anchor} onClose={() => setAnchor(null)} />}
    </div>
  );
}

/** "+ Bin" on a sticky note: adds a bin for this month only. */
export function StickyNote({ month, label, onClick }: { month: string; label: string; onClick: (rect: DOMRect) => void }) {
  return (
    <button
      className="sticky-note"
      data-help-target="new-bin"
      onClick={(e) => onClick(e.currentTarget.getBoundingClientRect())}
      data-tip={`Add a bin for ${label} only (a wedding, a move…)`}
      data-month={month}
    >
      <span className="sn-tape" />
      <span className="sn-plus">+</span>
      <span className="sn-text">Bin</span>
      <span className="sn-sub">this month</span>
    </button>
  );
}

/** Snap to grid, as a light switch on the wall. */
export function SnapSwitch() {
  const snap = useStore((s) => s.state.settings.snapGrid);
  const moved = useStore((s) => Object.keys(s.state.layout).length > 0);
  return (
    <div className="switch-wrap" data-help-target="snap">
      <button
        className={`wall-switch ${snap ? 'on' : ''}`}
        role="switch"
        aria-checked={snap}
        onClick={() => (boardApi.current ? boardApi.current.setSnap(!snap) : setSettings({ snapGrid: !snap }))}
        data-tip={snap ? 'Snap to grid: on\nDrag a bin to move it' : 'Snap to grid: off\nDrag a bin to move it'}
      >
        <span className="ws-screw" />
        <span className="ws-slot">
          <span className="ws-toggle" />
        </span>
        <span className="ws-screw" />
      </button>
      <button
        className="gfci"
        disabled={!moved}
        onClick={() => (boardApi.current ? boardApi.current.reset() : resetLayout())}
        data-tip="Reset\nPut every bin back in its category row"
        aria-label="Reset bin layout"
      >
        <span className="gfci-test" />
        <span className="gfci-reset" />
      </button>
      <span className="label-tape small">Snap {snap ? 'on' : 'off'}</span>
    </div>
  );
}
