import { get, set } from 'idb-keyval';
import type { AppState, StatementFile } from './types';

/**
 * Where data lives. Normally the local server (data/ folder in the project). If the UI is opened
 * without the server (e.g. dist/ served statically) it falls back to browser storage.
 */
export interface Backend {
  kind: 'server' | 'browser';
  dataDir?: string;
  load(): Promise<{ state: unknown; statements: StatementFile[] }>;
  saveState(state: AppState): Promise<void>;
  listStatements(): Promise<StatementFile[]>;
  addStatement(name: string, text: string): Promise<{ name: string; existed: boolean }>;
  removeStatement(name: string): Promise<void>;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return res.json();
}

class ServerBackend implements Backend {
  kind = 'server' as const;
  constructor(public dataDir?: string) {}
  async load() {
    return json<{ state: unknown; statements: StatementFile[] }>(await fetch('api/state', { cache: 'no-store' }));
  }
  async saveState(state: AppState) {
    await json(
      await fetch('api/state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(state) }),
    );
  }
  async listStatements() {
    return (await json<{ statements: StatementFile[] }>(await fetch('api/statements', { cache: 'no-store' }))).statements;
  }
  async addStatement(name: string, text: string) {
    return json<{ name: string; existed: boolean }>(
      await fetch(`api/statements?name=${encodeURIComponent(name)}`, { method: 'POST', body: text }),
    );
  }
  async removeStatement(name: string) {
    await json(await fetch(`api/statements/${encodeURIComponent(name)}`, { method: 'DELETE' }));
  }
}

const K_STATE = 'penny-pincher:state:v2';
const K_FILES = 'penny-pincher:statements:v2';

class BrowserBackend implements Backend {
  kind = 'browser' as const;
  async load() {
    return { state: (await get(K_STATE)) ?? null, statements: (await get<StatementFile[]>(K_FILES)) ?? [] };
  }
  async saveState(state: AppState) {
    await set(K_STATE, state);
  }
  async listStatements() {
    return (await get<StatementFile[]>(K_FILES)) ?? [];
  }
  async addStatement(name: string, text: string) {
    const files = await this.listStatements();
    const same = files.find((f) => f.text.trim() === text.trim());
    if (same) return { name: same.name, existed: true };
    let n = name;
    for (let i = 2; files.some((f) => f.name === n); i++) n = name.replace(/(\.\w+)?$/, ` (${i})$1`);
    await set(K_FILES, [...files, { name: n, text, size: text.length, mtime: Date.now() }]);
    return { name: n, existed: false };
  }
  async removeStatement(name: string) {
    await set(K_FILES, (await this.listStatements()).filter((f) => f.name !== name));
  }
}

export let backend: Backend = new BrowserBackend();

/** Connect to the server if it's there, otherwise use browser storage. */
export async function connect(): Promise<{ state: unknown; statements: StatementFile[] }> {
  try {
    const res = await fetch('api/state', { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
      const body = (await res.json()) as { state: unknown; statements: StatementFile[]; dataDir?: string };
      backend = new ServerBackend(body.dataDir);
      return body;
    }
  } catch {
    /* no server */
  }
  backend = new BrowserBackend();
  try {
    void navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
  return backend.load();
}

export function downloadFile(name: string, content: string, type = 'application/json') {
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
