import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from '../store';
import { cleanNote, NOTE_COLORS, NOTE_MAX, NOTE_SIZE, noteSpot, randomNoteColor, randomTilt } from '../lib/notes';
import type { WallNote } from '../lib/types';
import { updateNote } from '../actions';
import { beginDrag, useDrag } from '../drag';
import { useNotes, wallEl } from '../wall';
import { noteKey } from '../lib/hand';
import { uid } from '../lib/id';
import { openMenu } from './overlays';
import { noteMenu } from './menus';
import { peelTarget, peelTears, springSettled, stepSpring, type Spring } from '../lib/peel';
import { sound } from '../lib/sound';

/** A sheet `side` px square centered on an element (which may be tilted, or lying in perspective). */
function squareOn(el: Element, side: number) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2 - side / 2, y: r.top + r.height / 2 - side / 2, w: side, h: side };
}

const noColor = () => '';

/**
 * Give `el` the floor's perspective (the renderer sets it on .room-floor from the shared eye), so a
 * thing lying on the floor in it recedes to the room's vanishing point.
 */
function useFloorPerspective(el: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const floor = document.querySelector<HTMLElement>('.room-floor');
    if (!floor || !el.current) return;
    const sync = () => {
      const me = el.current;
      if (!me || !floor.style.perspective) return;
      const [ox, oy] = floor.style.perspectiveOrigin.split(' ').map(parseFloat);
      const f = floor.getBoundingClientRect();
      const r = me.getBoundingClientRect();
      me.style.perspective = floor.style.perspective;
      me.style.perspectiveOrigin = `${(ox + f.left - r.left).toFixed(1)}px ${(oy + f.top - r.top).toFixed(1)}px`;
    };
    sync();
    const watch = new MutationObserver(sync);
    watch.observe(floor, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', sync);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [el]);
}

/**
 * A pad of blank sticky notes lying on the floor in the top right corner. Pull the top sheet: its
 * flap bends up off the pad on a spring (lib/peel.ts) while the glued edge holds; let go early and
 * it flaps back down. Pull far enough and it tears off into a drag (as a receipt is dragged,
 * src/drag.ts): stick it on the wall (it becomes a note there, ready to write on), take it into your
 * hand, or throw it in a bin. Each sheet is a different color.
 */
export function NotePad() {
  const [next, setNext] = useState(() => randomNoteColor());
  const peeling = useDrag((s) => !!s.session?.note?.fresh);
  const spot = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const spring = useRef<Spring>({ x: 0, v: 0 });
  const pull = useRef({ target: 0, twist: 0, frame: 0, t: 0 });
  useFloorPerspective(spot);

  /** Run the flap's spring until it rests. */
  const animate = () => {
    const p = pull.current;
    if (p.frame) return;
    p.t = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - p.t) / 1000);
      p.t = now;
      spring.current = stepSpring(spring.current, p.target, dt);
      top.current?.style.setProperty('--peel', spring.current.x.toFixed(2));
      top.current?.style.setProperty('--twist', (p.twist * Math.min(1, spring.current.x / 40)).toFixed(2));
      if (springSettled(spring.current, p.target) && p.target === 0) {
        spring.current = { x: 0, v: 0 };
        top.current?.style.setProperty('--peel', '0');
        p.frame = 0;
        return;
      }
      p.frame = requestAnimationFrame(tick);
    };
    p.frame = requestAnimationFrame(tick);
  };
  useEffect(() => () => cancelAnimationFrame(pull.current.frame), []);

  const press = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const sheet = top.current!;
    const rect = squareOn(sheet, NOTE_SIZE);
    const sx = e.clientX;
    const sy = e.clientY;
    const p = pull.current;
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('keydown', esc, true);
    };
    const release = () => {
      stop();
      p.target = 0;
      p.twist = 0;
      animate();
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      release();
    };
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      const d = Math.hypot(dx, dy);
      if (!peelTears(d)) {
        p.target = peelTarget(d);
        // Pulled to one side, the flap twists that way.
        p.twist = Math.max(-25, Math.min(25, dx * 0.6));
        animate();
        return;
      }
      // The glue gives: the sheet comes away in the hand and is dragged like any other.
      stop();
      cancelAnimationFrame(p.frame);
      p.frame = 0;
      p.target = 0;
      spring.current = { x: 0, v: 0 };
      sheet.style.setProperty('--peel', '0');
      sound.peel();
      const start = { button: 0, clientX: sx, clientY: sy, currentTarget: sheet, preventDefault() {} } as unknown as React.PointerEvent;
      beginDrag(start, {
        note: { id: uid('n-'), color: next, text: '', rot: randomTilt(), fresh: true },
        origin: 'stack',
        color: noColor,
        rect,
        onPlaced: () => setNext((c) => randomNoteColor(c)),
      });
      // Start the drag where the pointer already is.
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: ev.clientX, clientY: ev.clientY }));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('keydown', esc, true);
  };

  const color = (i: number) => NOTE_COLORS[(NOTE_COLORS.indexOf(next as (typeof NOTE_COLORS)[number]) + i) % NOTE_COLORS.length];
  return (
    <div ref={spot} className="note-pad-spot">
      <div className="note-pad" data-help-target="note-pad" data-tip={"Sticky notes\nPull a sheet off: onto the wall, into your hand or into a bin"}>
        {[6, 5, 4, 3, 2, 1].map((i) => (
          <span key={i} className="np-sheet" style={{ '--c': color(i), '--i': i } as CSSProperties} />
        ))}
        <div ref={top} className={`np-sheet top ${peeling ? 'gone' : ''}`} style={{ '--c': next, '--i': 0 } as CSSProperties} onPointerDown={press}>
          <span className="np-flap">
            <span className="np-tip" />
          </span>
        </div>
      </div>
    </div>
  );
}

/** The notes on the wall, over everything else on it. */
export function WallNotes() {
  const notes = useStore((s) => s.state.notes);
  const lifted = useDrag((s) => s.session?.txn.id);
  const editing = useNotes((s) => s.editing);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    wallEl.current = ref.current;
    return () => {
      if (wallEl.current === ref.current) wallEl.current = null;
    };
  }, []);
  const onWall = notes.filter((n) => noteSpot(n) === 'wall');
  return (
    <div ref={ref} className="wall-notes">
      {onWall.map((n) => (
        <Note key={n.id} n={n} hidden={lifted === noteKey(n.id)} editing={editing === n.id} />
      ))}
    </div>
  );
}

const place = (n: { x: number; y: number; color: string; rot: number }) =>
  ({ left: `${n.x * 100}%`, top: `${n.y * 100}%`, '--c': n.color, '--r': `${n.rot}deg` }) as CSSProperties;

function Note({ n, hidden, editing }: { n: WallNote; hidden: boolean; editing: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Stuck down a moment ago (moved, or back from a bin): it settles onto the wall.
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setFresh(false), 500);
    return () => clearTimeout(t);
  }, [n.x, n.y]);
  const edit = () => useNotes.setState({ editing: n.id });
  return (
    <div
      ref={ref}
      className={`wall-note ${hidden ? 'lifted' : ''} ${fresh ? 'just-stuck' : ''}`}
      style={place(n)}
      data-tip={editing ? undefined : 'Click to write · drag to move\nPull it down into a bin or the trash'}
      onPointerDown={(e) => {
        if (editing) return;
        beginDrag(e, { note: { id: n.id, color: n.color, text: n.text, rot: n.rot }, origin: 'wall', color: noColor, rect: squareOn(ref.current!, NOTE_SIZE), onClick: edit });
      }}
      onContextMenu={(e) => openMenu(e, noteMenu(n, { onWrite: edit }))}
    >
      {editing ? (
        <NoteEditor
          initial={n.text}
          onDone={(text) => {
            useNotes.setState({ editing: null });
            // Clearing the text leaves a blank note: it stays.
            if (text !== n.text) updateNote(n.id, { text });
          }}
        />
      ) : (
        <span className="wn-text">{n.text}</span>
      )}
    </div>
  );
}

/** Writing on a note: Enter or clicking away keeps it (Shift+Enter starts a new line), Escape leaves it as it was. */
function NoteEditor({ initial, onDone }: { initial: string; onDone: (text: string) => void }) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = (value: string) => {
    if (done.current) return;
    done.current = true;
    onDone(cleanNote(value));
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      className="wn-text wn-edit"
      value={text}
      maxLength={NOTE_MAX}
      placeholder="Write…"
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => finish(text)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          finish(text);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(initial);
        }
      }}
    />
  );
}
