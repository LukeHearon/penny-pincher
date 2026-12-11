import { describe, expect, test } from 'vitest';
import { applySlot, groupedSlot, listIndex, moveToIndex, placeBin, sameSlot, slotOf, stepSlot, sticky } from '../src/lib/reorder';

// Rows 20px tall with 10px gaps: 0-20, 30-50, 60-80.
const rows = [
  { top: 0, bottom: 20 },
  { top: 30, bottom: 50 },
  { top: 60, bottom: 80 },
];

describe('listIndex', () => {
  test('counts the rows whose middle is above the pointer', () => {
    expect(listIndex(rows, -100)).toBe(0);
    expect(listIndex(rows, 9)).toBe(0);
    expect(listIndex(rows, 11)).toBe(1);
    expect(listIndex(rows, 45)).toBe(2);
    expect(listIndex(rows, 71)).toBe(3);
    expect(listIndex(rows, 1000)).toBe(3);
    expect(listIndex([], 5)).toBe(0);
  });

  test('live reordering does not flip back: after the move the passed row sits above the pointer', () => {
    // Dragged row (40px) at index 0 occupies 0-40; the others follow at 50-70 and 80-100.
    const before = [
      { top: 50, bottom: 70 },
      { top: 80, bottom: 100 },
    ];
    expect(listIndex(before, 61)).toBe(1);
    // Redrawn with the dragged row second: the passed row moves up to 0-20, still above y = 61.
    const after = [
      { top: 0, bottom: 20 },
      { top: 80, bottom: 100 },
    ];
    expect(listIndex(after, 61)).toBe(1);
  });
});

describe('groupedSlot', () => {
  const groups = [
    { top: 0, bottom: 100, items: [{ top: 30, bottom: 60 }, { top: 60, bottom: 90 }] },
    { top: 112, bottom: 140, items: [] },
    { top: 152, bottom: 250, items: [{ top: 180, bottom: 210 }] },
  ];
  test('the category holding the pointer, position among its bins', () => {
    expect(groupedSlot(groups, 10)).toEqual({ group: 0, index: 0 }); // over the header
    expect(groupedSlot(groups, 50)).toEqual({ group: 0, index: 1 });
    expect(groupedSlot(groups, 95)).toEqual({ group: 0, index: 2 });
    expect(groupedSlot(groups, 120)).toEqual({ group: 1, index: 0 }); // empty category
    expect(groupedSlot(groups, 240)).toEqual({ group: 2, index: 1 });
  });
  test('between or past the categories, the nearest one', () => {
    expect(groupedSlot(groups, 104)).toEqual({ group: 0, index: 2 });
    expect(groupedSlot(groups, 108)).toEqual({ group: 1, index: 0 });
    expect(groupedSlot(groups, -500)).toEqual({ group: 0, index: 0 });
    expect(groupedSlot(groups, 5000)).toEqual({ group: 2, index: 1 });
    expect(groupedSlot([], 5)).toBeNull();
  });
});

describe('sticky', () => {
  const resolve = (y: number) => listIndex(rows, y);
  const same = (a: number, b: number) => a === b;
  test('keeps the previous answer within the margin of a boundary', () => {
    expect(sticky(resolve, 12, 0, same)).toBe(0);
    expect(sticky(resolve, 15, 0, same)).toBe(1);
    expect(sticky(resolve, 8, 1, same)).toBe(1);
    expect(sticky(resolve, 5, 1, same)).toBe(0);
    expect(sticky(resolve, 12, null, same)).toBe(1);
  });
});

test('moveToIndex', () => {
  expect(moveToIndex(['a', 'b', 'c', 'd'], 0, 3)).toEqual(['b', 'c', 'd', 'a']);
  expect(moveToIndex(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
  expect(moveToIndex(['a', 'b', 'c', 'd'], 1, 2)).toEqual(['a', 'c', 'b', 'd']);
  expect(moveToIndex(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'b', 'c']);
  expect(moveToIndex(['a', 'b', 'c'], 0, 99)).toEqual(['b', 'c', 'a']);
  expect(moveToIndex(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
});

describe('layout slots', () => {
  const layout = [['a', 'b', 'c'], [], ['d']];
  test('slotOf is the position among the others, so dropping there changes nothing', () => {
    expect(slotOf(layout, 'b')).toEqual({ group: 0, index: 1 });
    expect(applySlot(layout, 'b', slotOf(layout, 'b')!)).toEqual(layout);
    expect(slotOf(layout, 'x')).toBeNull();
  });
  test('applySlot within and between categories, first and last', () => {
    expect(applySlot(layout, 'a', { group: 0, index: 2 })).toEqual([['b', 'c', 'a'], [], ['d']]);
    expect(applySlot(layout, 'c', { group: 0, index: 0 })).toEqual([['c', 'a', 'b'], [], ['d']]);
    expect(applySlot(layout, 'b', { group: 1, index: 0 })).toEqual([['a', 'c'], ['b'], ['d']]);
    expect(applySlot(layout, 'd', { group: 0, index: 1 })).toEqual([['a', 'd', 'b', 'c'], [], []]);
    expect(applySlot(layout, 'a', { group: 2, index: 9 })).toEqual([['b', 'c'], [], ['d', 'a']]);
  });
  test('stepSlot crosses into the neighbouring category, empty ones included', () => {
    expect(stepSlot(layout, 'b', -1)).toEqual({ group: 0, index: 0 });
    expect(stepSlot(layout, 'a', -1)).toBeNull();
    expect(stepSlot(layout, 'c', 1)).toEqual({ group: 1, index: 0 });
    expect(stepSlot(layout, 'd', -1)).toEqual({ group: 1, index: 0 });
    expect(stepSlot([['a'], ['b', 'c']], 'a', 1)).toEqual({ group: 1, index: 0 });
    expect(stepSlot([['a', 'b'], ['c']], 'c', -1)).toEqual({ group: 0, index: 2 });
    expect(stepSlot(layout, 'd', 1)).toBeNull();
  });
  test('sameSlot', () => {
    expect(sameSlot({ group: 1, index: 2 }, { group: 1, index: 2 })).toBe(true);
    expect(sameSlot({ group: 1, index: 2 }, { group: 1, index: 3 })).toBe(false);
    expect(sameSlot(null, { group: 1, index: 3 })).toBe(false);
  });
});

describe('placeBin', () => {
  const bins = [
    { id: 'a', groupId: 'g1' },
    { id: 'h', groupId: 'g2' }, // hidden this month
    { id: 'b', groupId: 'g1' },
    { id: 'c', groupId: 'g2' },
  ];
  const ids = (bs: { id: string; groupId: string }[]) => bs.map((b) => `${b.id}:${b.groupId}`);
  test('before a bin', () => {
    expect(ids(placeBin(bins, 'b', 'g1', 'a'))).toEqual(['b:g1', 'a:g1', 'h:g2', 'c:g2']);
    expect(ids(placeBin(bins, 'a', 'g2', 'c'))).toEqual(['h:g2', 'b:g1', 'a:g2', 'c:g2']);
  });
  test('at the end of a category, after its hidden bins too', () => {
    expect(ids(placeBin(bins, 'a', 'g1', null))).toEqual(['h:g2', 'b:g1', 'a:g1', 'c:g2']);
    expect(ids(placeBin(bins, 'c', 'g1', null))).toEqual(['a:g1', 'h:g2', 'b:g1', 'c:g1']);
  });
  test('into an empty category goes last; unknown ids change nothing', () => {
    expect(ids(placeBin(bins, 'a', 'g3', null))).toEqual(['h:g2', 'b:g1', 'c:g2', 'a:g3']);
    expect(placeBin(bins, 'x', 'g1', null)).toBe(bins);
    expect(placeBin(bins, 'a', 'g1', 'a')).toBe(bins);
  });
  test('keeps the bin object when its category does not change', () => {
    expect(placeBin(bins, 'b', 'g1', 'a')[0]).toBe(bins[2]);
  });
});
