import { get, set, del, keys } from 'idb-keyval';
import type { AmazonAccounts } from './amazonAccounts';
import type { FileEntry, FileStore } from './files';

export type { BudgetInfo } from './storage';

/** Settings that belong to this installation, not to the shared data folder. */
export interface LocalConfig {
  /** This installation's id: its state file is state.<device>.json. */
  device?: string;
  lastOpened?: string;
  /** The pairing code of the sync server this computer uses (see syncer.ts). */
  sync?: { code: string } | null;
  /** The Amazon accounts signed in to on this computer. Read it with readAccounts (lib/amazonAccounts.ts). */
  amazon?: AmazonAccounts;
}

/**
 * Where the app runs and where its data folder is:
 * - 'app': the desktop app (Tauri); files go through Rust commands.
 * - 'server': the local Node server (npm start / npm run dev) and its file API.
 * - 'browser': no server; files live in IndexedDB.
 */
export interface Platform {
  kind: 'app' | 'server' | 'browser';
  files: FileStore;
  /** The data folder's path, for display. */
  dataDir: string;
  /** The computer's name, for the device id. */
  host: string;
  config: LocalConfig;
  setConfig(patch: Partial<LocalConfig>): Promise<void>;
  /** A test data folder (PENNY_DATA_DIR on the server), not the real budgets: the app says so. */
  testData?: boolean;
}

// ---------------------------------------------------------------------------
// Desktop app (Tauri)
// ---------------------------------------------------------------------------

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export const isApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function tauriInvoke(): Promise<Invoke> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke as Invoke;
}

class InvokeFiles implements FileStore {
  constructor(private invoke: Invoke) {}
  list(path: string) {
    return this.invoke<FileEntry[]>('fs_list', { path });
  }
  read(path: string) {
    return this.invoke<string | null>('fs_read', { path });
  }
  write(path: string, text: string) {
    return this.invoke<void>('fs_write', { path, text });
  }
  move(from: string, to: string) {
    return this.invoke<void>('fs_move', { from, to });
  }
  remove(path: string) {
    return this.invoke<void>('fs_remove', { path });
  }
}

interface AppInfo {
  config: LocalConfig;
  host: string;
  dataDir: string;
  version: string;
}

async function appPlatform(): Promise<Platform> {
  const invoke = await tauriInvoke();
  const info = await invoke<AppInfo>('app_info');
  const p: Platform = {
    kind: 'app',
    files: new InvokeFiles(invoke),
    dataDir: info.dataDir,
    host: info.host,
    config: info.config,
    async setConfig(patch) {
      p.config = await invoke<LocalConfig>('local_set', { patch });
    },
  };
  return p;
}

// ---------------------------------------------------------------------------
// Local server (server/api.mjs)
// ---------------------------------------------------------------------------

/** Every request carries this header. A web page from another site can't add it without asking first, and the server never says yes. */
const HEADERS = { 'x-penny': '1' };

async function check(res: Response): Promise<Response> {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return res;
}

export class HttpFiles implements FileStore {
  private url(op: string, q: Record<string, string>) {
    return `api/fs/${op}?${new URLSearchParams(q)}`;
  }
  async list(path: string) {
    return (await check(await fetch(this.url('list', { path }), { cache: 'no-store', headers: HEADERS }))).json();
  }
  async read(path: string) {
    const res = await fetch(this.url('read', { path }), { cache: 'no-store', headers: HEADERS });
    if (res.status === 404) return null;
    return (await check(res)).text();
  }
  async write(path: string, text: string) {
    await check(await fetch(this.url('write', { path }), { method: 'PUT', body: text, headers: HEADERS }));
  }
  async move(from: string, to: string) {
    await check(await fetch(this.url('move', { from, to }), { method: 'POST', headers: HEADERS }));
  }
  async remove(path: string) {
    await check(await fetch(this.url('remove', { path }), { method: 'DELETE', headers: HEADERS }));
  }
}

interface ServerInfo {
  config: LocalConfig;
  host: string;
  dataDir: string;
  testData?: boolean;
}

async function serverPlatform(): Promise<Platform | null> {
  let info: ServerInfo;
  try {
    const res = await fetch('api/local', { cache: 'no-store', headers: HEADERS });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return null;
    info = await res.json();
  } catch {
    return null;
  }
  const put = async (patch: Partial<LocalConfig>) => {
    const res = await check(await fetch('api/local', { method: 'PUT', body: JSON.stringify(patch), headers: { ...HEADERS, 'content-type': 'application/json' } }));
    return (await res.json()) as ServerInfo;
  };
  const p: Platform = {
    kind: 'server',
    files: new HttpFiles(),
    dataDir: info.dataDir,
    testData: !!info.testData,
    host: info.host,
    config: info.config,
    async setConfig(patch) {
      p.config = (await put(patch)).config;
    },
  };
  return p;
}

// ---------------------------------------------------------------------------
// Browser fallback (IndexedDB)
// ---------------------------------------------------------------------------

const FS = 'penny-fs:';

class IdbFiles implements FileStore {
  async list(dir: string) {
    const prefix = `${FS}${dir ? `${dir.replace(/\/$/, '')}/` : ''}`;
    const out = new Map<string, FileEntry>();
    for (const k of await keys()) {
      if (typeof k !== 'string' || !k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash >= 0) {
        const name = rest.slice(0, slash);
        if (!out.has(name)) out.set(name, { name, dir: true, size: 0, mtime: 0 });
      } else {
        const f = await get<{ text: string; mtime: number }>(k);
        if (f) out.set(rest, { name: rest, dir: false, size: f.text.length, mtime: f.mtime });
      }
    }
    return [...out.values()];
  }
  async read(path: string) {
    return (await get<{ text: string }>(FS + path))?.text ?? null;
  }
  async write(path: string, text: string) {
    await set(FS + path, { text, mtime: Date.now() });
  }
  async move(from: string, to: string) {
    const f = await get(FS + from);
    if (!f) throw new Error(`No such file: ${from}`);
    await set(FS + to, f);
    await del(FS + from);
  }
  async remove(path: string) {
    await del(FS + path);
  }
}

/** Browser data from before the file layout: budget list plus a state and statements per budget. */
async function migrateIdb(files: IdbFiles) {
  const idx = await get<{ budgets: { id: string; createdAt: number }[] }>('penny-pincher:budgets');
  if (!idx || (await files.list('budgets')).length) return;
  for (const b of idx.budgets) {
    const state = await get(`penny-pincher:${b.id}:state`);
    if (!state) continue;
    await files.write(`budgets/${b.id}/budget.json`, JSON.stringify({ createdAt: b.createdAt }));
    await files.write(`budgets/${b.id}/state.json`, JSON.stringify(state));
    for (const f of (await get<{ name: string; text: string }[]>(`penny-pincher:${b.id}:statements`)) ?? []) {
      await files.write(`budgets/${b.id}/statements/${f.name}`, f.text);
    }
  }
}

async function browserPlatform(): Promise<Platform> {
  const files = new IdbFiles();
  await migrateIdb(files);
  try {
    void navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
  const p: Platform = {
    kind: 'browser',
    files,
    dataDir: 'this browser',
    host: 'browser',
    config: (await get<LocalConfig>('penny-local')) ?? {},
    async setConfig(patch) {
      p.config = { ...p.config, ...patch };
      await set('penny-local', p.config);
    },
  };
  return p;
}

export async function connectPlatform(): Promise<Platform> {
  if (isApp()) return appPlatform();
  return (await serverPlatform()) ?? browserPlatform();
}

export function downloadFile(name: string, content: string, type = 'application/json') {
  if (isApp()) {
    // The desktop window can't download: ask where to save instead.
    void tauriInvoke().then((invoke) => invoke('save_file', { name, text: content }));
    return;
  }
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
