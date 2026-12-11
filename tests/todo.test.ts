import { describe, expect, it } from 'vitest';
import { formatTodo, mergeLines, parseTodo, splitDraft, todoToWrite, withDraft } from '../src/lib/todo';
import { MemoryFiles } from '../src/lib/files';
import { MemoryRemote } from '../src/lib/remote';
import { Syncer } from '../src/lib/syncer';
import { Vault, newPairing } from '../src/lib/vault';
import { DataFolder } from '../src/lib/storage';
import { createDefaultState, normalizeState } from '../src/lib/defaults';
import { items } from '../src/lib/sync';

describe('to-do file', () => {
  it('reads checklists, bullets and plain lines, and writes a checklist', () => {
    const tasks = parseTodo('- [ ] call bank\n- [x] pay rent\r\n\n* buy stamps\nfix bike\n');
    expect(tasks).toEqual([
      { text: 'call bank', done: false },
      { text: 'pay rent', done: true },
      { text: 'buy stamps', done: false },
      { text: 'fix bike', done: false },
    ]);
    expect(formatTodo(tasks)).toBe('- [ ] call bank\n- [x] pay rent\n- [ ] buy stamps\n- [ ] fix bike\n');
    expect(formatTodo([])).toBe('');
  });
});

describe('mergeLines', () => {
  const base = '- [ ] a\n- [ ] b\n- [ ] c\n';
  it('keeps tasks added on both sides', () => {
    expect(mergeLines(base, base + '- [ ] mine\n', base + '- [ ] theirs\n')).toBe('- [ ] a\n- [ ] b\n- [ ] c\n- [ ] theirs\n- [ ] mine\n');
  });
  it('keeps a tick from one side and a new task from the other, in place', () => {
    const ours = '- [ ] a\n- [ ] b\n- [ ] new\n- [ ] c\n';
    const theirs = '- [ ] a\n- [x] b\n- [ ] c\n';
    expect(mergeLines(base, ours, theirs)).toBe('- [ ] a\n- [x] b\n- [ ] new\n- [ ] c\n');
  });
  it('drops a task removed on either side, and adds the same task only once', () => {
    expect(mergeLines(base, '- [ ] a\n- [ ] c\n', base)).toBe('- [ ] a\n- [ ] c\n');
    expect(mergeLines(base, base + '- [ ] same\n', base + '- [ ] same\n')).toBe(base + '- [ ] same\n');
  });
  it('with no base, keeps the union', () => {
    expect(mergeLines('', 'x\n', 'y\n')).toBe('x\ny\n');
  });
});

describe('todoToWrite', () => {
  const base = '- [ ] a\n- [ ] b\n';
  it('writes our text when the file has not changed since it was read', () => {
    expect(todoToWrite(base, '- [ ] a\n', base)).toBe('- [ ] a\n');
  });
  it('merges in an edit that sync brought in before the save', () => {
    // We ticked a off; meanwhile another computer added c, and sync wrote it to the file.
    const ours = '- [x] a\n- [ ] b\n';
    const disk = base + '- [ ] c\n';
    expect(todoToWrite(base, ours, disk)).toBe('- [x] a\n- [ ] b\n- [ ] c\n');
  });
  it('keeps a removal made elsewhere', () => {
    expect(todoToWrite(base, base + '- [ ] new\n', '- [ ] b\n')).toBe('- [ ] b\n- [ ] new\n');
  });
});

describe('to-do sync', () => {
  it('merges the list when two computers change it at once', async () => {
    const remote = new MemoryRemote();
    const vault = await Vault.open(newPairing('https://example.com/sync.php').key);
    const computer = (device: string) => {
      const files = new MemoryFiles();
      return { folder: new DataFolder(files, device), sync: new Syncer(files, remote, vault, device, 'v1') };
    };
    const mac = computer('mac-1');
    const pc = computer('pc-2');
    const id = await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    await mac.folder.budget(id).writeTodo('- [ ] a\n- [ ] b\n');
    await mac.sync.run();
    await pc.sync.run();
    expect(await pc.folder.budget(id).readTodo()).toBe('- [ ] a\n- [ ] b\n');

    await mac.folder.budget(id).writeTodo('- [x] a\n- [ ] b\n');
    await pc.folder.budget(id).writeTodo('- [ ] a\n- [ ] b\n- [ ] milk\n');
    await mac.sync.run();
    const r = await pc.sync.run();
    expect(r.conflicts).toEqual([]);
    expect(await pc.folder.budget(id).readTodo()).toBe('- [x] a\n- [ ] b\n- [ ] milk\n');
    await mac.sync.run();
    expect(await mac.folder.budget(id).readTodo()).toBe('- [x] a\n- [ ] b\n- [ ] milk\n');
  });
});

describe('sticky notes in the state', () => {
  it('are filled in for old files and merge one by one', () => {
    expect(normalizeState({}).notes).toEqual([]);
    const s = { ...createDefaultState(), notes: [{ id: 'n1', text: 'hi', color: '#fbe97a', x: 0.5, y: 0.5, rot: 0, createdAt: 1 }] };
    expect([...items(s).keys()].some((k) => k.startsWith('notes\u0001n1'))).toBe(true);
  });
});

describe('the task being typed', () => {
  const a = { text: 'a', done: false };
  it('is saved as the last task', () => {
    expect(formatTodo(withDraft([a], ' call the bank '))).toBe('- [ ] a\n- [ ] call the bank\n');
    expect(withDraft([a], '  ')).toEqual([a]);
  });
  it('stays in the field when the list changes elsewhere', () => {
    const merged = parseTodo('- [ ] a\n- [ ] call the bank\n- [ ] theirs\n');
    expect(splitDraft(merged, 'call the bank ')).toEqual({ tasks: [a, { text: 'theirs', done: false }], draft: 'call the bank ' });
  });
  it('is cleared when the other edit removed it', () => {
    expect(splitDraft([a], 'gone')).toEqual({ tasks: [a], draft: '' });
  });
});
