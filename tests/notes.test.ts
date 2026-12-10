import { describe, expect, it } from 'vitest';
import { cleanNote, handNoteFan, noteSpot, normalizeNote, NOTE_SIZE } from '../src/lib/notes';
import { normalizeState } from '../src/lib/defaults';

describe('cleanNote', () => {
  it('keeps line breaks and collapses spaces within a line', () => {
    expect(cleanNote('  milk   eggs \n\n\n\n bread 🍞  ')).toBe('milk eggs\n\nbread 🍞');
  });
  it('turns CRLF into line breaks', () => {
    expect(cleanNote('a\r\nb')).toBe('a\nb');
  });
});

describe('blank notes', () => {
  it('keeps a note with no text through normalizeState', () => {
    const st = normalizeState({ notes: [{ id: 'n1', text: '', color: '#fbe97a', x: 0.2, y: 0.3, rot: 1, createdAt: 5 }] });
    expect(st.notes).toHaveLength(1);
    expect(st.notes[0]).toMatchObject({ id: 'n1', text: '' });
  });
  it('fills in a note that lacks fields, and drops junk', () => {
    const st = normalizeState({ notes: [{ id: 'n1' }, null, { text: 'no id' }, 'x'] });
    expect(st.notes.map((n) => n.id)).toEqual(['n1']);
    expect(st.notes[0].text).toBe('');
    expect(typeof st.notes[0].color).toBe('string');
  });
});

describe('where a note is', () => {
  it('is on the wall, in the hand or in a bin', () => {
    expect(noteSpot({})).toBe('wall');
    expect(noteSpot({ inHand: true })).toBe('hand');
    expect(noteSpot({ binId: 'groceries' })).toBe('bin');
    expect(noteSpot({ binId: 'groceries', inHand: true })).toBe('bin');
  });
  it('keeps inHand across a save, and never together with a bin', () => {
    const base = { id: 'n', text: 'a', color: '#fbe97a', x: 0, y: 0, rot: 0, createdAt: 1 };
    expect(normalizeNote({ ...base, inHand: true })?.inHand).toBe(true);
    const inBin = normalizeNote({ ...base, inHand: true, binId: 'b', month: '2026-01' });
    expect(inBin?.inHand).toBeUndefined();
    expect(inBin?.binId).toBe('b');
  });
});

describe('handNoteFan', () => {
  it('takes no room for no notes, one sheet for one', () => {
    expect(handNoteFan(0, 200).width).toBe(0);
    expect(handNoteFan(1, 200)).toEqual({ step: 0, width: NOTE_SIZE });
  });
  it('squeezes many notes into the room it has', () => {
    const f = handNoteFan(12, 200);
    expect(f.width).toBeLessThanOrEqual(200);
    expect(f.step).toBeGreaterThanOrEqual(8);
  });
  it('spreads a few notes no wider than needed', () => {
    const f = handNoteFan(2, 400);
    expect(f.step).toBeLessThan(NOTE_SIZE);
  });
});
