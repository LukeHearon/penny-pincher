import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCOUNT, dropAccount, nameProblem, newAccountId, putAccount, readAccounts } from '../src/lib/amazonAccounts';

describe('amazon accounts', () => {
  const first = readAccounts(undefined);
  it('starts with the sign-in the app already had', () => {
    expect(first).toEqual({ list: [{ id: DEFAULT_ACCOUNT, name: 'My account' }], last: DEFAULT_ACCOUNT });
  });
  it('adds, renames and forgets, and keeps one selected', () => {
    const id = newAccountId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    const two = putAccount(first, id, ' Second ');
    expect(two.list.map((a) => a.name)).toEqual(['My account', 'Second']);
    expect(two.last).toBe(id);
    expect(putAccount(two, DEFAULT_ACCOUNT, 'First').list.map((a) => a.name)).toEqual(['First', 'Second']);
    expect(dropAccount(two, id)).toEqual(first);
    expect(dropAccount(first, DEFAULT_ACCOUNT)).toEqual({ list: [], last: undefined });
  });
  it('keeps an empty list empty, and drops broken entries', () => {
    expect(readAccounts({ list: [] }).list).toEqual([]);
    const ok = { id: 'a'.repeat(32), name: 'A' };
    expect(readAccounts({ list: [null, { id: '../x', name: 'B' }, ok, ok], last: 'gone' })).toEqual({ list: [ok], last: ok.id });
  });
  it('refuses empty and repeated names', () => {
    expect(nameProblem(first, ' ')).toBeTruthy();
    expect(nameProblem(first, 'my ACCOUNT')).toBeTruthy();
    expect(nameProblem(first, 'my ACCOUNT', DEFAULT_ACCOUNT)).toBeNull();
  });
});
