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

/** A sheet `side` px square centered on an element (which may be tilted, or lying in perspective). */
function squareOn(el: Element, side: number) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2 - side / 2, y: r.top + r.height / 2 - side / 2, w: side, h: side };
}

const noColor = () => '';

/**
 * A stack of blank sticky notes lying on the floor at the right of the hand. Drag the top sheet off it
 * (as a receipt is dragged, src/drag.ts): stick it on the wall (it becomes a note there, ready to write
 * on), take it into your hand, or throw it in a bin. Each sheet is a different color.
 */
export function NotePad() {
  const [next, setNext] = useState(() => randomNoteColor());
  const peeling = useDrag((s) => !!s.session?.note?.fresh);
  const top = useRef<HTMLDivElement>(null);
  return (
    <div className="note-pad" data-help-target="note-pad" data-tip={"Sticky notes\nDrag a sheet onto the wall, into your hand or into a bin"}>
      {[5, 4, 3, 2, 1].map((i) => (
        <span key={i} className="np-sheet" style={{ '--c': NOTE_COLORS[(NOTE_COLORS.indexOf(next as (typeof NOTE_COLORS)[number]) + i) % NOTE_COLORS.length], '--i': i } as CSSProperties} />
      ))}
      <div
        ref={top}
        className={`np-sheet top ${peeling ? 'gone' : ''}`}
        style={{ '--c': next, '--i': 0 } as CSSProperties}
        onPointerDown={(e) =>
          beginDrag(e, {
            note: { id: uid('n-'), color: next, text: '', rot: randomTilt(), fresh: true },
            origin: 'stack',
            color: noColor,
            rect: squareOn(top.current!, NOTE_SIZE),
            onPlaced: () => setNext((c) => randomNoteColor(c)),
          })
        }
      />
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
