// Two computers sharing a budget through the sync server, with the server in memory.
import { describe, expect, it } from 'vitest';
import { MemoryFiles } from '../src/lib/files';
import { MemoryRemote } from '../src/lib/remote';
import { Syncer, MANIFEST } from '../src/lib/syncer';
import { Vault, formatInvite, formatPairing, isInvite, newPairing, parseInvite, parsePairing, signInvite } from '../src/lib/vault';
import { DataFolder } from '../src/lib/storage';
import { stamp } from '../src/lib/sync';
import { createDefaultState } from '../src/lib/defaults';

async function setup() {
  const remote = new MemoryRemote();
  const pairing = newPairing('https://example.com/penny/sync.php');
  const vault = await Vault.open(pairing.key);
  const computer = (device: string) => {
    const files = new MemoryFiles();
    return { files, folder: new DataFolder(files, device), sync: new Syncer(files, remote, vault, device, 'v1') };
  };
  return { remote, vault, pairing, mac: computer('mac-1'), pc: computer('pc-2') };
}

describe('pairing codes', () => {
  it('round-trip, and refuse junk and plain http', () => {
    const p = newPairing('https://example.com/sync.php');
    expect(parsePairing(`  ${formatPairing(p)}\n`)).toEqual(p);
    expect(() => parsePairing('hello')).toThrow('not a Penny Pincher pairing code');
    expect(() => parsePairing(formatPairing({ ...p, url: 'http://example.com/sync.php' }))).toThrow('https');
    expect(parsePairing(formatPairing({ ...p, url: 'http://localhost:8080/sync.php' })).url).toBe('http://localhost:8080/sync.php');
  });
});

describe('invites', () => {
  const base = { url: 'https://example.com/sync.php', label: 'jane-smith', id: 'ab'.repeat(16), expires: 1_900_000_000 };

  it('sign like sync.php does, and round-trip', async () => {
    const inv = await signInvite('secret', base);
    // hash_hmac('sha256', 'jane-smith.abab….1900000000', 'secret') in PHP gives the same; node's crypto is a stand-in here.
    const { createHmac } = await import('node:crypto');
    expect(inv.sig).toBe(createHmac('sha256', 'secret').update(`jane-smith.${'ab'.repeat(16)}.1900000000`).digest('hex'));
    const code = formatInvite(inv);
    expect(isInvite(` ${code}\n`)).toBe(true);
    expect(isInvite(formatPairing(newPairing(base.url)))).toBe(false);
    expect(parseInvite(code)).toEqual(inv);
  });

  it('refuse junk, plain http and damaged fields', async () => {
    expect(() => parseInvite('penny-sync:abc')).toThrow('not a Penny Pincher invite');
    expect(() => parseInvite('penny-invite:%%%')).toThrow('incomplete');
    const plain = formatInvite(await signInvite('s', { ...base, url: 'http://example.com/sync.php' }));
    expect(() => parseInvite(plain)).toThrow('https');
    const caps = formatInvite(await signInvite('s', { ...base, label: 'Jane' }));
    expect(() => parseInvite(caps)).toThrow('damaged');
  });
});

describe('vault', () => {
  it('hides paths and text, and rejects other keys and swapped names', async () => {
    const { vault } = await setup();
    const name = await vault.nameOf('budgets/home/statements/nov.csv');
    expect(name).toMatch(/^[a-f0-9]{64}$/);
    const data = await vault.seal(name, { path: 'budgets/home/statements/nov.csv', text: 'Costco,120.00' });
    expect(new TextDecoder().decode(data)).not.toContain('Costco');
    expect(await vault.open(name, data)).toEqual({ path: 'budgets/home/statements/nov.csv', text: 'Costco,120.00' });
    const other = await Vault.open(newPairing('https://x.com').key);
    await expect(other.open(name, data)).rejects.toThrow('could not be decrypted');
    await expect(vault.open(await vault.nameOf('budgets/home/budget.json'), data)).rejects.toThrow();
  });
});

describe('syncer', () => {
  it('passes a budget and its changes both ways', async () => {
    const { mac, pc, remote } = await setup();
    const id = await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    await mac.folder.budget(id).addStatement('nov.csv', 'a,b\n1,2');
    expect(await mac.sync.run()).toMatchObject({ uploaded: 3 });
    // Nothing on the server can be read without the key.
    for (const f of remote.files.values()) expect(new TextDecoder().decode(f.data)).not.toMatch(/Home|nov|a,b/);

    expect(await pc.sync.run()).toMatchObject({ downloaded: 3, uploaded: 0 });
    const loaded = await pc.folder.budget(id).load();
    expect(loaded.replica.state.name).toBe('Home');
    expect(loaded.statements.map((s) => s.name)).toEqual(['nov.csv']);

    const next = { ...loaded.replica.state, meta: { t1: { binId: 'groceries' } } };
    await pc.folder.budget(id).save(next, stamp(loaded.replica.state, next, loaded.replica.clock, 0).clock);
    expect(await pc.sync.run()).toMatchObject({ uploaded: 1 });
    expect(await mac.sync.run()).toMatchObject({ downloaded: 1, uploaded: 0 });
    expect((await mac.folder.budget(id).load()).replica.state.meta.t1.binId).toBe('groceries');

    // A run with nothing new moves nothing.
    expect(await mac.sync.run()).toEqual({ downloaded: 0, uploaded: 0, conflicts: [] });
    expect(await pc.sync.run()).toEqual({ downloaded: 0, uploaded: 0, conflicts: [] });
  });

  it('removes a statement on the other computer, into its trash', async () => {
    const { mac, pc } = await setup();
    const id = await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    await mac.folder.budget(id).addStatement('nov.csv', 'a,b\n1,2');
    await mac.sync.run();
    await pc.sync.run();
    await pc.folder.budget(id).removeStatement('nov.csv');
    await pc.sync.run();
    await mac.sync.run();
    expect(await mac.folder.budget(id).listStatements()).toEqual([]);
    expect((await mac.files.list(`budgets/${id}/statements/.trash`)).length).toBe(1);
    // Importing it again brings it back everywhere.
    await mac.folder.budget(id).addStatement('nov.csv', 'a,b\n1,2');
    await mac.sync.run();
    await pc.sync.run();
    expect((await pc.folder.budget(id).listStatements()).map((s) => s.name)).toEqual(['nov.csv']);
  });

  it('keeps both copies of a statement changed on both computers', async () => {
    const { mac, pc } = await setup();
    const id = await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    await mac.folder.budget(id).addStatement('nov.csv', 'a,b\n1,2');
    await mac.sync.run();
    await pc.sync.run();
    await mac.files.write(`budgets/${id}/statements/nov.csv`, 'a,b\n1,3');
    await pc.files.write(`budgets/${id}/statements/nov.csv`, 'a,b\n1,4');
    await mac.sync.run();
    const r = await pc.sync.run();
    expect(r.conflicts).toEqual(['nov (2).csv']);
    await mac.sync.run();
    for (const c of [mac, pc]) {
      const s = await c.folder.budget(id).listStatements();
      expect(s.map((f) => [f.name, f.text])).toEqual([
        ['nov (2).csv', 'a,b\n1,4'],
        ['nov.csv', 'a,b\n1,3'],
      ]);
    }
  });

  it('never lets the server overwrite this computer’s own state file', async () => {
    const { mac, pc, vault, remote } = await setup();
    const id = await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    await mac.sync.run();
    await pc.sync.run();
    // Someone with the key writes a fake version of the Mac's file.
    const path = `budgets/${id}/state.mac-1.json`;
    const name = await vault.nameOf(path);
    await remote.put(name, await vault.seal(name, { path, text: '{"name":"Hacked"}' }), remote.files.get(name)!.etag);
    await mac.sync.run();
    expect(JSON.parse((await mac.files.read(path))!).name).toBe('Home');
    expect((await vault.open(name, remote.files.get(name)!.data)).text).toContain('"Home"');
  });

  it('ignores files outside the budget folders, and backups', async () => {
    const { mac, pc, vault, remote } = await setup();
    const id = await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    await mac.files.write(`budgets/${id}/backups/mac-1/state-2026-01-01.json`, '{}');
    await mac.sync.run();
    expect(remote.files.size).toBe(2);
    const name = await vault.nameOf('../evil.txt');
    await remote.put(name, await vault.seal(name, { path: '../evil.txt', text: 'x' }), null);
    await pc.sync.run();
    expect([...pc.files.files.keys()].sort()).toEqual([`budgets/${id}/budget.json`, `budgets/${id}/state.mac-1.json`, MANIFEST]);
  });

  it('retries after another computer wrote first', async () => {
    const { mac, pc } = await setup();
    const id = await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    await mac.sync.run();
    await pc.sync.run();
    // Both write budget.json before either syncs: the second upload is refused, then takes the server's.
    await mac.files.write(`budgets/${id}/budget.json`, '{"createdAt":1}');
    await pc.files.write(`budgets/${id}/budget.json`, '{"createdAt":2}');
    await mac.sync.run();
    await pc.sync.run();
    expect(await pc.files.read(`budgets/${id}/budget.json`)).toBe('{"createdAt":1}');
  });
});

describe('syncer with a wrong key', () => {
  it('stops when nothing on the server opens, but skips one damaged file', async () => {
    const { mac, remote } = await setup();
    await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    await mac.sync.run();
    const stranger = new Syncer(new MemoryFiles(), remote, await Vault.open(newPairing('https://x.com').key), 'pc-2', 'v1');
    await expect(stranger.run()).rejects.toThrow('could not be decrypted');
    await remote.put('f'.repeat(64), new Uint8Array([1, 2, 3]), null);
    const pc = new MemoryFiles();
    expect(await new Syncer(pc, remote, (mac.sync as unknown as { vault: Vault }).vault, 'pc-2', 'v1').run()).toMatchObject({ downloaded: 2 });
  });
});

describe('to-do list backups', () => {
  it('keep the list from before the first change of the day, written here or by sync', async () => {
    const { mac, pc } = await setup();
    const id = await mac.folder.createBudget({ ...createDefaultState(), name: 'Home' });
    const day = new Date().toISOString().slice(0, 10);
    await mac.folder.budget(id).writeTodo('- [ ] one\n- [ ] two\n');
    // The first write of the day had nothing to keep.
    expect(await mac.files.read(`budgets/${id}/backups/mac-1/todo-${day}.txt`)).toBeNull();
    await mac.sync.run();
    await pc.sync.run();

    const pcBudget = (await pc.folder.listBudgets())[0].id;
    expect(pcBudget).toBe(id);
    await pc.folder.budget(id).writeTodo('- [ ] milk\n');
    await pc.folder.budget(id).writeTodo('- [ ] eggs\n');
    // Only the version from before the day's first write is kept.
    expect(await pc.files.read(`budgets/${id}/backups/pc-2/todo-${day}.txt`)).toBe('- [ ] one\n- [ ] two\n');
    await pc.sync.run();

    // Sync replacing the mac's list keeps the mac's version.
    await mac.sync.run();
    expect(await mac.files.read(`budgets/${id}/todo.txt`)).toBe('- [ ] eggs\n');
    expect(await mac.files.read(`budgets/${id}/backups/mac-1/todo-${day}.txt`)).toBe('- [ ] one\n- [ ] two\n');
  });
});
