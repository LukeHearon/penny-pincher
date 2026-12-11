// The server's file API (server/api.mjs) under the app's storage layer, as two computers sharing a folder.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore -- plain ESM module
import { createApi, serverPort } from '../server/api.mjs';
import { HttpFiles } from '../src/lib/backend';
import { DataFolder } from '../src/lib/storage';
import { stamp } from '../src/lib/sync';
import { createDefaultState } from '../src/lib/defaults';

let server: http.Server;
let dir: string;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'penny-api-'));
  const api = createApi({ projectDir: dir, envDataDir: path.join(dir, 'data') });
  server = http.createServer((req, res) => api(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  globalThis.fetch = ((url: string, init?: RequestInit) => realFetch(`http://localhost:${port}/${url}`, init)) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('server file API', () => {
  it('two computers share a budget through it', async () => {
    const mine = new DataFolder(new HttpFiles(), 'mac-1');
    const hers = new DataFolder(new HttpFiles(), 'pc-2');
    const id = await mine.createBudget({ ...createDefaultState(), name: 'Home' });
    await mine.budget(id).addStatement('nov.csv', 'a,b\n1,2');

    const loaded = await hers.budget(id).load();
    expect(loaded.statements.map((s) => s.name)).toEqual(['nov.csv']);
    const next = { ...loaded.replica.state, meta: { t1: { binId: 'groceries' } } };
    await hers.budget(id).save(next, stamp(loaded.replica.state, next, loaded.replica.clock, 0).clock);

    const before = await mine.budget(id).fingerprint();
    expect(before.states).toContain('state.pc-2.json');
    const back = await mine.budget(id).load();
    expect(back.replica.state.meta.t1.binId).toBe('groceries');
    // A computer's first save of the day keeps the copy it replaces.
    await mine.budget(id).save(back.replica.state, back.replica.clock);
    expect(fs.readdirSync(path.join(dir, 'data/budgets', id, 'backups'))).toEqual(['mac-1']);

    await mine.budget(id).removeStatement('nov.csv');
    expect(await mine.budget(id).listStatements()).toEqual([]);
  });

  it('refuses paths outside the folder', async () => {
    const files = new HttpFiles();
    await expect(files.read('../secret')).rejects.toThrow('Bad path');
    await expect(files.write('/etc/x', 'x')).rejects.toThrow('Bad path');
  });

  it('refuses requests without the header', async () => {
    const res = await fetch('api/fs/list?path=');
    expect(res.status).toBe(403);
  });
});

describe('serverPort', () => {
  it('keeps the app port for the real data and refuses it for a test folder', () => {
    expect(serverPort({})).toBe(5190);
    expect(serverPort({ PORT: '6000' })).toBe(6000);
    expect(serverPort({ PENNY_DATA_DIR: '/tmp/x' })).toBe(5191);
    expect(serverPort({ PENNY_DATA_DIR: '/tmp/x', PORT: '6000' })).toBe(6000);
    expect(() => serverPort({ PENNY_DATA_DIR: '/tmp/x', PORT: '5190' })).toThrow('belongs to the real app');
  });
});
