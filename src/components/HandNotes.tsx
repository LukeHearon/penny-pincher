import { useRef, type CSSProperties } from 'react';
import { useStore } from '../store';
import { useSport } from '../sport';
import { beginNoteDrag, useNotes } from '../noteDrag';
import { NOTE_SIZE, randomNoteColor } from '../lib/notes';
import { TRASH, type WallNote } from '../lib/types';
import { deleteNote, fileNote, noteToWall, updateNote } from '../actions';
import { openMenu } from './overlays';

/**
 * The sticky notes held in the hand: a fan of sheets at the right edge of the hand, beside the
 * receipt cards. They are dragged and thrown like a card (src/noteDrag.ts).
 */
export function HandNotes({ notes, step }: { notes: WallNote[]; step: number }) {
  const lifted = useNotes((s) => s.ghost?.id);
  const flying = useSport((s) => s.flying);
  return (
    <div className="hand-notes" style={{ width: NOTE_SIZE + step * Math.max(0, notes.length - 1) }}>
      {notes.map((n, i) => (
        <HandNote key={n.id} n={n} left={i * step} hidden={lifted === n.id || !!flying[`note:${n.id}`]} />
      ))}
    </div>
  );
}

function HandNote({ n, left, hidden }: { n: WallNote; left: number; hidden: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className={`hand-note ${hidden ? 'lifted' : ''}`}
      style={{ left, '--c': n.color, '--r': `${n.rot}deg` } as CSSProperties}
      data-tip={"Sticky note in your hand\nDrag it to the wall or a bin"}
      onPointerDown={(e) => beginNoteDrag(e, { note: n, color: n.color, rect: ref.current!.getBoundingClientRect() })}
      onContextMenu={(e) =>
        openMenu(e, [
          { label: 'Stick it on the wall', run: () => noteToWall(n.id) },
          { label: 'Change color', run: () => updateNote(n.id, { color: randomNoteColor(n.color) }, 'changed note color') },
          { separator: true, label: '' },
          { label: 'Throw in the trash', run: () => fileNote(n.id, TRASH, useStore.getState().ui.month) },
          { label: 'Throw away for good', danger: true, run: () => deleteNote(n.id) },
        ])
      }
    >
      <span className="wn-text">{n.text}</span>
    </div>
  );
}
