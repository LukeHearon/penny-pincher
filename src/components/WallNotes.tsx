import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';
import { cleanNote, NOTE_COLORS, NOTE_MAX, randomNoteColor } from '../lib/notes';
import { TRASH, type WallNote } from '../lib/types';
import { addNote, deleteNote, fileNote, updateNote } from '../actions';
import { beginNoteDrag, useNotes, wallEl } from '../noteDrag';
import { openMenu } from './overlays';

/**
 * A pad of sticky notes stuck to the wall. Drag the top sheet off to peel it, drop it anywhere on
 * the wall, and write on it. Each sheet is a different color.
 */
export function NotePad() {
  const [next, setNext] = useState(() => randomNoteColor());
  const peeling = useNotes((s) => s.ghost?.id === null);
  const top = useRef<HTMLDivElement>(null);
  return (
    <div className="note-pad" data-help-target="note-pad" data-tip={"Sticky notes\nDrag one onto the wall and write on it"}>
      {[4, 3, 2, 1].map((i) => (
        <span key={i} className="np-sheet" style={{ '--c': NOTE_COLORS[(NOTE_COLORS.indexOf(next as (typeof NOTE_COLORS)[number]) + i) % NOTE_COLORS.length], '--i': i } as CSSProperties} />
      ))}
      <div
        ref={top}
        className={`np-sheet top ${peeling ? 'gone' : ''}`}
        style={{ '--c': next, '--i': 0 } as CSSProperties}
        onPointerDown={(e) =>
          beginNoteDrag(e, {
            note: null,
            color: next,
            rect: top.current!.getBoundingClientRect(),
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
  const ghost = useNotes((s) => s.ghost);
  const draft = useNotes((s) => s.draft);
  const editing = useNotes((s) => s.editing);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    wallEl.current = ref.current;
    return () => {
      if (wallEl.current === ref.current) wallEl.current = null;
    };
  }, []);
  const onWall = notes.filter((n) => !n.binId);
  return (
    <div ref={ref} className="wall-notes">
      {onWall.map((n) => (
        <Note key={n.id} n={n} hidden={ghost?.id === n.id} editing={editing === n.id} />
      ))}
      {draft && (
        <div className="wall-note just-stuck" style={place(draft)}>
          <NoteEditor
            initial=""
            onDone={(text) => {
              useNotes.setState({ draft: null });
              if (text) addNote({ text, color: draft.color, x: draft.x, y: draft.y, rot: draft.rot });
            }}
          />
        </div>
      )}
      {ghost &&
        createPortal(
          <div
            className={`wall-note ghost ${ghost.id === null ? 'peel' : ''} ${ghost.flat ? '' : 'balled'}`}
            style={{ '--c': ghost.color, '--r': `${ghost.rot}deg`, left: ghost.x, top: ghost.y } as CSSProperties}
          >
            <span className="wn-text">{ghost.text}</span>
          </div>,
          document.body,
        )}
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
        beginNoteDrag(e, { note: n, color: n.color, rect: ref.current!.getBoundingClientRect(), onClick: edit });
      }}
      onContextMenu={(e) =>
        openMenu(e, [
          { label: 'Write on it', run: edit },
          { label: 'Change color', run: () => updateNote(n.id, { color: randomNoteColor(n.color) }, 'changed note color') },
          { separator: true, label: '' },
          { label: 'Throw in the trash', run: () => fileNote(n.id, TRASH, useStore.getState().ui.month) },
          { label: 'Throw away for good', danger: true, run: () => deleteNote(n.id) },
        ])
      }
    >
      {editing ? (
        <NoteEditor
          initial={n.text}
          onDone={(text) => {
            useNotes.setState({ editing: null });
            if (!text) deleteNote(n.id);
            else if (text !== n.text) updateNote(n.id, { text });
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
