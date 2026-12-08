// The real sync server (sync-server/sync.php). Runs only from sync-server/test.sh, which starts it
// in a PHP container; plain `npm test` skips it. The tests share one vault and run in order.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { HttpRemote } from '../src/lib/remote';
import { MemoryFiles } from '../src/lib/files';
import { Syncer } from '../src/lib/syncer';
import { Vault, newPairing } from '../src/lib/vault';
import { DataFolder } from '../src/lib/storage';
import { createDefaultState } from '../src/lib/defaults';

const url = process.env.PENNY_SYNC_TEST_URL;
const token = process.env.PENNY_SYNC_TEST_TOKEN!;
const home = process.env.PENNY_SYNC_TEST_HOME!;
const name = (c: string) => c.repeat(64);

describe.runIf(url)('sync.php', () => {
  const remote = new HttpRemote(url!, token);

  it('syncs two computers', async () => {
    const vault = await Vault.open(newPairing(url!).key);
    const mac = new MemoryFiles();
    const pc = new MemoryFiles();
    const id = await new DataFolder(mac, 'mac-1').createBudget({ ...createDefaultState(), name: 'Home' });
    await new DataFolder(mac, 'mac-1').budget(id).addStatement('nov.csv', 'a,b\n1,2');
    expect(await new Syncer(mac, remote, vault, 'mac-1', 'v').run()).toMatchObject({ uploaded: 3 });
    expect(await new Syncer(pc, remote, vault, 'pc-2', 'v').run()).toMatchObject({ downloaded: 3 });
    expect((await new DataFolder(pc, 'pc-2').budget(id).load()).replica.state.name).toBe('Home');
  });

  it('stores, lists and fetches files, with etag checks', async () => {
    const a = new Uint8Array([1, 2, 3, 250]);
    const put = await remote.put(name('a'), a, null);
    expect(put.ok).toBe(true);
    const etag = (put as { etag: string }).etag;
    expect(await remote.put(name('a'), a, null)).toEqual({ ok: false, etag });
    expect(await remote.put(name('a'), new Uint8Array([9]), 'stale')).toEqual({ ok: false, etag });
    expect(await remote.get(name('a'))).toEqual({ data: a, etag });
    expect(await remote.get(name('b'))).toBeNull();
    const second = await remote.put(name('a'), new Uint8Array([4, 5]), etag);
    expect(second.ok).toBe(true);
    expect(await remote.list()).toContainEqual({ name: name('a'), etag: (second as { etag: string }).etag, size: 2 });
    // The replaced copy is kept.
    expect(fs.readdirSync(path.join(home, 'penny-sync/vaults/test/old')).length).toBe(1);
  });

  it('refuses a wrong token, bad names, and missing headers', async () => {
    await expect(new HttpRemote(url!, 'x'.repeat(40)).list()).rejects.toThrow('does not know this pairing code');
    await expect(new HttpRemote(url!, '').list()).rejects.toThrow();
    for (const bad of ['../config', 'A'.repeat(64), `${name('a')}.php`, `${name('a')}/x`]) {
      const res = await fetch(`${url}?put=${encodeURIComponent(bad)}`, { method: 'PUT', body: 'x', headers: { 'X-Penny-Token': token, 'X-Penny-Match': 'new' } });
      expect(res.status).toBe(400);
    }
    const res = await fetch(`${url}?put=${name('c')}`, { method: 'PUT', body: 'x', headers: { 'X-Penny-Token': token } });
    expect(res.status).toBe(400);
    // Nothing was written outside the vault.
    expect(fs.readdirSync(path.join(home, 'public_html/penny'))).toEqual(['sync.php']);
  });

  it('answers the browser’s CORS preflight without a token', async () => {
    const res = await fetch(url!, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-headers')).toContain('X-Penny-Token');
  });
});
