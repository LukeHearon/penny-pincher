import { describe, expect, it } from 'vitest';
import { CARD_W, fanLayout, handItems, isNoteKey, noteKey, windowStart } from '../src/lib/hand';
import type { Txn, WallNote } from '../src/lib/types';

const txn = (id: string) => ({ id, date: '2026-12-01', description: id, amount: 100, source: 'import' }) as Txn;
const note = (id: string, extra: Partial<WallNote> = {}): WallNote => ({ id, text: '', color: '#fff', x: 0.5, y: 0.5, rot: 0, createdAt: 0, ...extra });

describe('handItems', () => {
  it('holds the notes in hand first, then the receipts in queue order', () => {
    const items = handItems([txn('a'), txn('b')], [note('wall'), note('h', { inHand: true }), note('bin', { binId: 'x' })]);
    expect(items.map((i) => i.id)).toEqual([noteKey('h'), 'a', 'b']);
    expect(items[0].kind).toBe('note');
  });
  it('leaves out a note in the air', () => {
    expect(handItems([], [note('h', { inHand: true })], { [noteKey('h')]: true })).toEqual([]);
  });
  it('tells a note key from a receipt id', () => {
    expect(isNoteKey(noteKey('x'))).toBe(true);
    expect(isNoteKey('t-1')).toBe(false);
    expect(isNoteKey(null)).toBe(false);
  });
});

describe('windowStart', () => {
  it('shows everything when it fits', () => {
    expect(windowStart(5, 4, 3, 13)).toBe(0);
  });
  it('stays put while the active card is in view', () => {
    expect(windowStart(30, 12, 5, 13)).toBe(5);
  });
  it('moves when the active card falls outside', () => {
    expect(windowStart(30, 2, 10, 13)).toBe(0);
    expect(windowStart(30, 25, 0, 13)).toBe(15);
    expect(windowStart(30, 29, 0, 13)).toBe(17);
  });
});

describe('fanLayout', () => {
  it('raises the active card straight, and tilts the others out from the middle', () => {
    const f = fanLayout(5, 1200, 2);
    expect(f[2]).toMatchObject({ raised: true, rot: 0 });
    expect(f[0].rot).toBeLessThan(0);
    expect(f[4].rot).toBeGreaterThan(0);
  });
  it('slides neighbors aside so a squeezed active card shows in full', () => {
    const squeezed = fanLayout(13, 900, 6);
    const plain = fanLayout(13, 900, -1);
    expect(squeezed[5].x).toBeLessThan(plain[5].x);
    expect(squeezed[7].x).toBeGreaterThan(plain[7].x);
  });
  it('centers the fan in the hand', () => {
    const f = fanLayout(3, 1000, -1);
    const left = f[0].x;
    const right = 1000 - (f[2].x + CARD_W);
    expect(Math.abs(left - right)).toBeLessThan(0.001);
  });
});
