import { describe, expect, it } from 'vitest';
import { createDefaultState } from '../src/lib/defaults';
import { applyDiff, diff, merge, stamp, items, fromItems, type Clock, type Replica } from '../src/lib/sync';
import type { AppState } from '../src/lib/types';
import { MemoryFiles } from '../src/lib/files';
import { DataFolder } from '../src/lib/storage';
import { backupsToKeep } from '../src/lib/backups';

const base = (): AppState => ({ ...createDefaultState(), name: 'Home', startMonth: '2026-01' });

/** One computer: a state, a clock and its last time. */
class Device {
  clock: Clock = {};
  last = 0;
  constructor(
    public state: AppState,
    public now: () => number,
  ) {}
  edit(fn: (s: AppState) => AppState) {
    const next = fn(this.state);
    const r = stamp(this.state, next, this.clock, this.last, this.now());
    this.clock = r.clock;
    this.last = r.lastTime;
    this.state = next;
  }
  get replica(): Replica {
    return { state: this.state, clock: this.clock };
  }
  pull(...others: Device[]) {
    const m = merge([this.replica, ...others.map((o) => o.replica)]);
    this.state = m.state;
    this.clock = m.clock;
    this.last = Math.max(this.last, ...Object.values(flat(m.clock)));
  }
}
const flat = (c: Clock, out: Record<string, number> = {}, p = ''): Record<string, number> => {
  for (const [k, v] of Object.entries(c)) typeof v === 'number' ? (out[p + k] = v) : flat(v, out, `${p}${k}/`);
  return out;
};

const assign = (id: string, binId: string) => (s: AppState) => ({ ...s, meta: { ...s.meta, [id]: { ...s.meta[id], binId } } });

describe('items round trip', () => {
  it('rebuilds the same state', () => {
    const s = { ...base(), meta: { a: { binId: 'groceries' } }, budgets: { groceries: { '2026-01': 50000 } }, noRuleOffer: ['x', 'a'] };
    const back = fromItems(items(s).values(), s);
    expect(back.meta).toEqual(s.meta);
    expect(back.budgets).toEqual(s.budgets);
    expect(back.bins.map((b) => b.id)).toEqual(s.bins.map((b) => b.id));
    expect(back.noRuleOffer).toEqual(['a', 'x']);
  });
});

describe('merge', () => {
  let t = 1000;
  const now = () => (t += 10);

  it('combines edits to different items', () => {
    const a = new Device(base(), now);
    const b = new Device(base(), now);
    a.edit(assign('t1', 'groceries'));
    b.edit(assign('t2', 'dining'));
    a.pull(b);
    b.pull(a);
    expect(a.state.meta).toEqual({ t1: { binId: 'groceries' }, t2: { binId: 'dining' } });
    expect(b.state.meta).toEqual(a.state.meta);
  });

  it('keeps the newer edit of the same item', () => {
    const a = new Device(base(), now);
    const b = new Device(base(), now);
    a.edit(assign('t1', 'groceries'));
    b.edit(assign('t1', 'dining'));
    a.pull(b);
    expect(a.state.meta.t1.binId).toBe('dining');
  });

  it('a change made after seeing another wins even with a slow clock', () => {
    const a = new Device(base(), now);
    const b = new Device(base(), () => 5); // far behind
    a.edit(assign('t1', 'groceries'));
    b.pull(a);
    b.edit(assign('t1', 'dining'));
    a.pull(b);
    expect(a.state.meta.t1.binId).toBe('dining');
  });

  it('a deletion is not undone by an older copy', () => {
    const a = new Device(base(), now);
    const b = new Device(base(), now);
    a.edit(assign('t1', 'groceries'));
    b.pull(a);
    a.edit((s) => ({ ...s, meta: {} }));
    b.pull(a);
    expect(b.state.meta).toEqual({});
    // b's file still had t1 before it pulled; merging that stale copy in again changes nothing.
    const stale: Replica = { state: assign('t1', 'groceries')(base()), clock: {} };
    expect(merge([a.replica, stale]).state.meta).toEqual({});
  });

  it('a bin added on each side keeps both, in order', () => {
    const a = new Device(base(), now);
    const b = new Device(base(), now);
    const bin = (id: string) => ({ id, name: id, groupId: a.state.groups[0].id, budget: 0, kind: 'spend' as const });
    a.edit((s) => ({ ...s, bins: [...s.bins, bin('wedding')] }));
    b.edit((s) => ({ ...s, bins: [...s.bins, bin('move')] }));
    a.pull(b);
    const ids = a.state.bins.map((x) => x.id);
    expect(ids).toContain('wedding');
    expect(ids).toContain('move');
  });

  it('merges budgets per month', () => {
    const a = new Device(base(), now);
    const b = new Device(base(), now);
    a.edit((s) => ({ ...s, budgets: { groceries: { '2026-01': 100 } } }));
    b.edit((s) => ({ ...s, budgets: { groceries: { '2026-02': 200 } } }));
    a.pull(b);
    expect(a.state.budgets.groceries).toEqual({ '2026-01': 100, '2026-02': 200 });
  });

  it("keeps this computer's settings", () => {
    const a = new Device({ ...base(), settings: { ...base().settings, sportMode: true } }, now);
    const b = new Device(base(), now);
    b.edit((s) => ({ ...s, settings: { ...s.settings, sportMode: false }, name: 'Ours' }));
    a.pull(b);
    expect(a.state.settings.sportMode).toBe(true);
    expect(a.state.name).toBe('Ours');
  });

  it("keeps this computer's bin layout, and shares sticky notes", () => {
    const a = new Device({ ...base(), layout: { groceries: { x: 10, y: 20 } } }, now);
    const b = new Device(base(), now);
    b.edit((s) => ({
      ...s,
      layout: { groceries: { x: 500, y: 600 } },
      notes: [{ id: 'n1', text: 'milk', color: '#fbe97a', x: 0.5, y: 0.5, rot: 0, createdAt: 1 }],
    }));
    a.pull(b);
    expect(a.state.layout).toEqual({ groceries: { x: 10, y: 20 } });
    expect(a.state.notes.map((n) => n.text)).toEqual(['milk']);
  });

  it('a file from before sharing (no clock) loses to any change', () => {
    const old: Replica = { state: assign('t1', 'groceries')(base()), clock: {} };
    const a = new Device(old.state, now);
    a.edit(assign('t1', 'dining'));
    expect(merge([old, a.replica]).state.meta.t1.binId).toBe('dining');
  });
});

describe('applyDiff', () => {
  it('carries remote changes into an older snapshot', () => {
    const before = base();
    const after = assign('t9', 'dining')(before);
    const older = assign('t1', 'groceries')(before);
    const out = applyDiff(older, diff(before, after));
    expect(out.meta).toEqual({ t1: { binId: 'groceries' }, t9: { binId: 'dining' } });
  });
});

describe('DataFolder', () => {
  it('two computers share one budget folder', async () => {
    const files = new MemoryFiles();
    const mine = new DataFolder(files, 'mac-1');
    const hers = new DataFolder(files, 'pc-2');
    const id = await mine.createBudget(base());
    expect((await hers.listBudgets()).map((b) => b.name)).toEqual(['Home']);

    const loaded = await hers.budget(id).load();
    const next = assign('t1', 'groceries')(loaded.replica.state);
    const { clock } = stamp(loaded.replica.state, next, loaded.replica.clock, 0);
    await hers.budget(id).save(next, clock);

    const back = await mine.budget(id).load();
    expect(back.replica.state.meta.t1.binId).toBe('groceries');
    expect(back.devices.sort()).toEqual(['mac-1', 'pc-2']);
    expect(back.newerBy).toBeNull();
  });

  it('reads an old single state.json, and moves it aside after the first save', async () => {
    const old = { ...assign('t1', 'groceries')(base()), version: 3 };
    const files = new MemoryFiles({ 'state.json': JSON.stringify(old), 'statements/a.csv': 'x' });
    const f = new DataFolder(files, 'mac-1');
    const [b] = await f.listBudgets();
    expect(b.id).toBe('main');
    const loaded = await f.budget('main').load();
    expect(loaded.replica.state.meta.t1.binId).toBe('groceries');
    expect(loaded.statements.map((s) => s.name)).toEqual(['a.csv']);
    await f.budget('main').save(loaded.replica.state, loaded.replica.clock);
    expect(await files.read('budgets/main/state.json')).toBeNull();
    expect(await files.read('budgets/main/backups/state-before-sharing.json')).not.toBeNull();
    expect((await f.budget('main').load()).replica.state.meta.t1.binId).toBe('groceries');
  });

  it('notices a file from a newer app', async () => {
    const files = new MemoryFiles();
    const f = new DataFolder(files, 'mac-1');
    const id = await f.createBudget(base());
    await files.write(`budgets/${id}/state.pc-2.json`, JSON.stringify({ ...base(), version: 99, sync: { device: 'pc-2', saved: 1, app: '2.0.0', clock: {} } }));
    expect((await f.budget(id).load()).newerBy).toBe('version 2.0.0');
  });

  it('dedupes statements by content', async () => {
    const f = new DataFolder(new MemoryFiles(), 'mac-1');
    const id = await f.createBudget(base());
    const b = f.budget(id);
    expect(await b.addStatement('jan.csv', 'a,b\r\n1,2\n')).toEqual({ name: 'jan.csv', existed: false });
    expect(await b.addStatement('other.csv', 'a,b\n1,2')).toEqual({ name: 'jan.csv', existed: true });
    expect(await b.addStatement('jan.csv', 'a,b\n3,4')).toEqual({ name: 'jan (2).csv', existed: false });
  });
});

describe('backupsToKeep', () => {
  it('keeps 7 daily, 4 weekly, 12 monthly', () => {
    const days: string[] = [];
    for (let i = 0; i < 400; i++) days.push(new Date(Date.UTC(2026, 0, 1) - i * 86_400_000).toISOString().slice(0, 10));
    const keep = backupsToKeep(days);
    expect(keep.size).toBeLessThanOrEqual(23);
    expect(keep.has('2026-01-01')).toBe(true);
    expect(keep.has('2025-12-26')).toBe(true);
    expect([...keep].some((d) => d.startsWith('2025-02'))).toBe(true);
    expect([...keep].some((d) => d.startsWith('2024-12'))).toBe(false);
  });
});
