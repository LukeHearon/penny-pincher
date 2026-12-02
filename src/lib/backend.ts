import { get, set } from 'idb-keyval';
import type { AppState, StatementFile } from './types';

export interface BudgetInfo {
  id: string;
  name: string;
  createdAt: number;
}

export interface BudgetIndex {
  budgets: BudgetInfo[];
  lastOpened: string | null;
}

/**
 * Where data lives. Normally the local server (data/ folder in the project). If the UI is opened
 * without the server (e.g. dist/ served statically) it falls back to browser storage.
 * Every budget has its own state and statement files; `use(id)` picks the open one.
 */
export interface Backend {
  kind: 'server' | 'browser';
  dataDir?: string;
  budgetId: string | null;
  use(id: string): void;
  index(): Promise<BudgetIndex>;
  createBudget(state: AppState): Promise<string>;
  setLastOpened(id: string): Promise<void>;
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
  budgetId: string | null = null;
  constructor(public dataDir?: string) {}
  use(id: string) {
    this.budgetId = id;
  }
  private get base() {
    if (!this.budgetId) throw new Error('No budget open');
    return `api/b/${encodeURIComponent(this.budgetId)}/`;
  }
  async index() {
    return json<BudgetIndex>(await fetch('api/budgets', { cache: 'no-store' }));
  }
  async createBudget(state: AppState) {
    const { id } = await json<{ id: string }>(
      await fetch('api/budgets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state }) }),
    );
    return id;
  }
  async setLastOpened(id: string) {
    await json(await fetch('api/budgets/last', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }));
  }
  async load() {
    return json<{ state: unknown; statements: StatementFile[] }>(await fetch(`${this.base}state`, { cache: 'no-store' }));
  }
  async saveState(state: AppState) {
    await json(
      await fetch(`${this.base}state`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(state) }),
    );
  }
  stateUrl() {
    return `${this.base}state`;
  }
  async listStatements() {
    return (await json<{ statements: StatementFile[] }>(await fetch(`${this.base}statements`, { cache: 'no-store' }))).statements;
  }
  async addStatement(name: string, text: string) {
    return json<{ name: string; existed: boolean }>(
      await fetch(`${this.base}statements?name=${encodeURIComponent(name)}`, { method: 'POST', body: text }),
    );
  }
  async removeStatement(name: string) {
    await json(await fetch(`${this.base}statements/${encodeURIComponent(name)}`, { method: 'DELETE' }));
  }
}

const K_INDEX = 'penny-pincher:budgets';
const LEGACY_STATE = 'penny-pincher:state:v2';
const LEGACY_FILES = 'penny-pincher:statements:v2';

class BrowserBackend implements Backend {
  kind = 'browser' as const;
  budgetId: string | null = null;
  use(id: string) {
    this.budgetId = id;
  }
  private k(what: 'state' | 'statements') {
    return `penny-pincher:${this.budgetId}:${what}`;
  }
  async index() {
    let idx = await get<BudgetIndex>(K_INDEX);
    if (!idx) {
      idx = { budgets: [], lastOpened: null };
      const legacy = await get(LEGACY_STATE);
      if (legacy) {
        await set('penny-pincher:main:state', legacy);
        await set('penny-pincher:main:statements', (await get(LEGACY_FILES)) ?? []);
        idx = { budgets: [{ id: 'main', name: 'Budget', createdAt: Date.now() }], lastOpened: 'main' };
      }
      await set(K_INDEX, idx);
    }
    return idx;
  }
  async createBudget(state: AppState) {
    const idx = await this.index();
    const id = `b-${Date.now().toString(36)}`;
    await set(`penny-pincher:${id}:state`, state);
    await set(K_INDEX, { budgets: [...idx.budgets, { id, name: state.name, createdAt: Date.now() }], lastOpened: id });
    return id;
  }
  async setLastOpened(id: string) {
    await set(K_INDEX, { ...(await this.index()), lastOpened: id });
  }
  async load() {
    return { state: (await get(this.k('state'))) ?? null, statements: (await get<StatementFile[]>(this.k('statements'))) ?? [] };
  }
  async saveState(state: AppState) {
    await set(this.k('state'), state);
    const idx = await this.index();
    const entry = idx.budgets.find((b) => b.id === this.budgetId);
    if (entry && entry.name !== state.name) await set(K_INDEX, { ...idx, budgets: idx.budgets.map((b) => (b === entry ? { ...b, name: state.name } : b)) });
  }
  async listStatements() {
    return (await get<StatementFile[]>(this.k('statements'))) ?? [];
  }
  async addStatement(name: string, text: string) {
    const files = await this.listStatements();
    const same = files.find((f) => f.text.trim() === text.trim());
    if (same) return { name: same.name, existed: true };
    let n = name;
    for (let i = 2; files.some((f) => f.name === n); i++) n = name.replace(/(\.\w+)?$/, ` (${i})$1`);
    await set(this.k('statements'), [...files, { name: n, text, size: text.length, mtime: Date.now() }]);
    return { name: n, existed: false };
  }
  async removeStatement(name: string) {
    await set(this.k('statements'), (await this.listStatements()).filter((f) => f.name !== name));
  }
}

export let backend: Backend = new BrowserBackend();

/** Connect to the server if it's there, otherwise use browser storage. Returns the budget list. */
export async function connect(): Promise<BudgetIndex> {
  try {
    const res = await fetch('api/budgets', { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
      const body = (await res.json()) as BudgetIndex & { dataDir?: string };
      backend = new ServerBackend(body.dataDir);
      return { budgets: body.budgets, lastOpened: body.lastOpened };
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
  return backend.index();
}

/** URL to PUT the open budget's state to (for the keepalive save when the page closes). */
export function stateUrl(): string | null {
  return backend instanceof ServerBackend && backend.budgetId ? backend.stateUrl() : null;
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
