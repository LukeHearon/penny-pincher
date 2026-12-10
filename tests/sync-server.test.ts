// The real sync server (sync-server/sync.php). Runs only from sync-server/test.sh, which starts it
// in a PHP container; plain `npm test` skips it. The tests share one vault and run in order.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { HttpRemote, redeemInvite } from '../src/lib/remote';
import { MemoryFiles } from '../src/lib/files';
import { Syncer } from '../src/lib/syncer';
import { Vault, newPairing, sha256Hex, signInvite, type Invite } from '../src/lib/vault';
import { DataFolder } from '../src/lib/storage';
import { createDefaultState } from '../src/lib/defaults';

const url = process.env.PENNY_SYNC_TEST_URL;
const token = process.env.PENNY_SYNC_TEST_TOKEN!;
const home = process.env.PENNY_SYNC_TEST_HOME!;
const secret = process.env.PENNY_SYNC_TEST_SECRET!;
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

  describe('invites', () => {
    let n = 0;
    const invite = (over: Partial<Omit<Invite, 'sig'>> = {}, key = secret) =>
      signInvite(key, { url: url!, label: 'jane-smith', id: (++n).toString(16).padStart(32, '0'), expires: Math.floor(Date.now() / 1000) + 3600, ...over });
    const vaults = () => fs.readdirSync(path.join(home, 'penny-sync/vaults'));

    it('makes a vault named after the label, which only the new token opens', async () => {
      const inv = await invite();
      const p = newPairing(url!);
      await redeemInvite(inv, await sha256Hex(p.token));
      const made = vaults().filter((v) => v.startsWith('jane-smith-'));
      expect(made).toHaveLength(1);
      expect(made[0]).toMatch(/^jane-smith-[a-f0-9]{6}$/);
      const mine = new HttpRemote(url!, p.token);
      expect((await mine.put(name('d'), new Uint8Array([7]), null)).ok).toBe(true);
      expect(await mine.list()).toHaveLength(1);
      // Its files are not in the older vault, and the older token can't see them.
      expect((await remote.list()).map((f) => f.name)).not.toContain(name('d'));

      // A retry with the same token is fine; anyone else is refused.
      await redeemInvite(inv, await sha256Hex(p.token));
      await expect(redeemInvite(inv, await sha256Hex(newPairing(url!).token))).rejects.toThrow('already used');
      expect(vaults().filter((v) => v.startsWith('jane-smith-'))).toHaveLength(1);

      // Deleting .token locks it out.
      fs.unlinkSync(path.join(home, 'penny-sync/vaults', made[0], '.token'));
      await expect(mine.list()).rejects.toThrow('does not know this pairing code');
    });

    it('refuses forged, changed and expired invites', async () => {
      const hash = await sha256Hex(newPairing(url!).token);
      await expect(redeemInvite(await invite({}, 'another-secret-0123456789abcdefghijkl'), hash)).rejects.toThrow('did not accept');
      await expect(redeemInvite({ ...(await invite()), label: 'someone-else' }, hash)).rejects.toThrow('did not accept');
      await expect(redeemInvite(await invite({ expires: 1000 }), hash)).rejects.toThrow('expired');
      const res = await fetch(`${url}?join`, { method: 'POST', body: JSON.stringify({ l: '../x', i: '0'.repeat(32), e: 1, s: '0'.repeat(64), h: hash }) });
      expect(res.status).toBe(400);
      expect(vaults().filter((v) => !v.startsWith('.') && v !== 'test' && !v.startsWith('jane-smith-'))).toEqual([]);
    });
  });

  it('answers the browser’s CORS preflight without a token', async () => {
    const res = await fetch(url!, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-headers')).toContain('X-Penny-Token');
  });
});
