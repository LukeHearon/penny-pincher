// The layout of a data folder, on top of a FileStore:
//   budgets/<id>/budget.json                   when the budget was made
//   budgets/<id>/state.<device>.json           each computer's copy of the budget (see sync.ts)
//   budgets/<id>/statements/*.csv              imported statement files, exactly as imported
//   budgets/<id>/todo.txt                      the shared to-do list (lib/todo.ts)
//   budgets/<id>/statements/.trash/            removed statements
//   budgets/<id>/backups/<device>/state-<day>.json   daily copies of that computer's file
//   budgets/<id>/backups/<device>/todo-<day>.txt     daily copies of the to-do list
// Older layouts (one state.json per budget, or data/state.json with no budgets folder) are read too.
import { TODO_FILE } from './todo';
import type { AppState, StatementFile } from './types';
import type { FileStore } from './files';
import { normalizeState } from './defaults';
import { FORMAT_VERSION, merge, parseStateFile, stateFileText, type Clock, type Replica } from './sync';
import { backupDay, dailyCopy } from './backups';

export interface BudgetInfo {
  id: string;
  name: string;
  createdAt: number;
}

const STATEMENT_EXT = /\.(csv|tsv|txt)$/i;
const STATE_FILE = /^state(?:\.([\w-]+))?\.json$/;
const ID = /^[\w-]{1,64}$/;

export const deviceFileName = (device: string) => `state.${device}.json`;

/** A device id for this installation: the computer's name plus a few random letters. */
export function newDeviceId(host: string): string {
  const slug =
    host
      .toLowerCase()
      .split('.')[0]
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'computer';
  return `${slug}-${Math.random().toString(36).slice(2, 6)}`;
}

function safeName(raw: string): string {
  let name = (raw.split(/[\\/]/).pop() || 'statement.csv').replace(/[^\w.\-() ]+/g, '_').trim();
  if (!name || name.startsWith('.')) name = `statement${name}`;
  if (!STATEMENT_EXT.test(name)) name += '.csv';
  return name;
}

const norm = (text: string) => text.replace(/\r\n/g, '\n').trim();

export interface LoadedBudget {
  /** Everyone's copies merged. */
  replica: Replica;
  statements: StatementFile[];
  /** Set when a file was written by a newer app: the app must not save over the folder. */
  newerBy: string | null;
  /** Device ids of the computers that have a copy (this one included once it has saved). */
  devices: string[];
}

export class DataFolder {
  constructor(
    public files: FileStore,
    public device: string,
    public appVersion = '',
  ) {}

  /** Moves a data folder from before multiple budgets (state.json at the top) into budgets/main. */
  async migrateLayout() {
    const top = await this.files.list('');
    if (!top.some((e) => e.name === 'state.json' && !e.dir)) return;
    if ((await this.files.list('budgets')).some((e) => e.dir)) return;
    await this.files.move('state.json', 'budgets/main/state.json');
    for (const s of await this.files.list('statements')) {
      if (!s.dir) await this.files.move(`statements/${s.name}`, `budgets/main/statements/${s.name}`);
    }
  }

  async listBudgets(): Promise<BudgetInfo[]> {
    await this.migrateLayout();
    let legacy: { budgets?: BudgetInfo[] } = {};
    try {
      legacy = JSON.parse((await this.files.read('budgets.json')) ?? '{}');
    } catch {
      /* ignore */
    }
    const out: BudgetInfo[] = [];
    for (const e of await this.files.list('budgets')) {
      if (!e.dir || !ID.test(e.name)) continue;
      const b = this.budget(e.name);
      const files = await b.stateFiles();
      if (!files.length) continue;
      let createdAt = legacy.budgets?.find((x) => x.id === e.name)?.createdAt ?? 0;
      try {
        createdAt = JSON.parse((await this.files.read(`${b.dir}/budget.json`)) ?? '{}').createdAt ?? createdAt;
      } catch {
        /* ignore */
      }
      out.push({ id: e.name, name: await b.name(files), createdAt });
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  async createBudget(state: AppState): Promise<string> {
    const id = `b-${Date.now().toString(36)}`;
    const b = this.budget(id);
    await this.files.write(`${b.dir}/budget.json`, JSON.stringify({ createdAt: Date.now() }));
    await b.save(state, {});
    return id;
  }

  budget(id: string) {
    if (!ID.test(id)) throw new Error(`Bad budget id: ${id}`);
    return new BudgetFolder(this, id);
  }
}

export class BudgetFolder {
  dir: string;
  private backedUp = '';
  private todoBackedUp = '';
  constructor(
    private root: DataFolder,
    public id: string,
  ) {
    this.dir = `budgets/${id}`;
  }
  private get files() {
    return this.root.files;
  }
  get ownFile() {
    return deviceFileName(this.root.device);
  }

  async stateFiles() {
    return (await this.files.list(this.dir)).filter((e) => !e.dir && STATE_FILE.test(e.name));
  }

  /** The budget's name, from its most recently written copy. */
  async name(files?: { name: string; mtime: number }[]): Promise<string> {
    const list = [...(files ?? (await this.stateFiles()))].sort((a, b) => b.mtime - a.mtime);
    for (const f of list) {
      try {
        const n = JSON.parse((await this.files.read(`${this.dir}/${f.name}`)) ?? '{}').name;
        if (typeof n === 'string' && n.trim()) return n;
      } catch {
        /* a half-synced file: try the next */
      }
    }
    return 'Budget';
  }

  async load(): Promise<LoadedBudget> {
    const reps: (Replica & { own: boolean; saved: number })[] = [];
    let newerBy: string | null = null;
    const devices: string[] = [];
    for (const f of await this.stateFiles()) {
      const text = await this.files.read(`${this.dir}/${f.name}`);
      if (text === null) continue;
      let parsed;
      try {
        parsed = parseStateFile(text);
      } catch (e) {
        console.warn(`Skipping ${f.name}: ${(e as Error).message}`);
        continue;
      }
      const device = STATE_FILE.exec(f.name)![1];
      if (device) devices.push(device);
      if (parsed.version > FORMAT_VERSION) newerBy = parsed.sync?.app ? `version ${parsed.sync.app}` : `a newer version`;
      reps.push({
        state: normalizeState(parsed.raw),
        clock: parsed.sync?.clock ?? {},
        own: f.name === this.ownFile,
        saved: parsed.sync?.saved ?? f.mtime,
      });
    }
    // This computer's copy goes first: merge() keeps its settings.
    reps.sort((a, b) => Number(b.own) - Number(a.own) || b.saved - a.saved);
    const replica = reps.length ? merge(reps) : { state: normalizeState(null), clock: {} };
    return { replica, statements: await this.listStatements(), newerBy, devices };
  }

  /** Writes this computer's copy. Before the first write of a day, the old copy goes to backups. */
  async save(state: AppState, clock: Clock) {
    const own = `${this.dir}/${this.ownFile}`;
    const day = backupDay();
    if (this.backedUp !== day) {
      try {
        await this.backup(own, day);
      } catch (e) {
        console.warn('Backup failed', e);
      }
      this.backedUp = day;
    }
    await this.files.write(own, stateFileText(state, { device: this.root.device, saved: Date.now(), app: this.root.appVersion, clock }));
    // A copy from before sharing: everything in it is now in this computer's file.
    if ((await this.files.list(this.dir)).some((e) => e.name === 'state.json')) {
      await this.files.move(`${this.dir}/state.json`, `${this.dir}/backups/state-before-sharing.json`).catch(() => {});
    }
  }

  private backup(own: string, day: string) {
    return dailyCopy(this.files, `${this.dir}/backups/${this.root.device}`, own, 'state', 'json', day);
  }

  /** The to-do list's text (lib/todo.ts); empty if there is none yet. */
  async readTodo(): Promise<string> {
    return (await this.files.read(`${this.dir}/${TODO_FILE}`)) ?? '';
  }

  /** Writes the to-do list. Before the first write of a day, the old list goes to backups. */
  async writeTodo(text: string) {
    const file = `${this.dir}/${TODO_FILE}`;
    const day = backupDay();
    if (this.todoBackedUp !== day) {
      try {
        await dailyCopy(this.files, `${this.dir}/backups/${this.root.device}`, file, 'todo', 'txt', day);
      } catch (e) {
        console.warn('To-do backup failed', e);
      }
      this.todoBackedUp = day;
    }
    await this.files.write(file, text);
  }

  /** Changes on disk that came from elsewhere: other computers' copies, the statements folder, the to-do list. */
  async fingerprint(): Promise<{ states: string; statements: string; todo: string }> {
    const top = await this.files.list(this.dir);
    const states = top
      .filter((f) => !f.dir && STATE_FILE.test(f.name) && f.name !== this.ownFile)
      .map((f) => `${f.name}:${f.size}:${f.mtime}`)
      .join('|');
    const t = top.find((f) => !f.dir && f.name === TODO_FILE);
    const todo = t ? `${t.size}:${t.mtime}` : '';
    const statements = (await this.files.list(`${this.dir}/statements`))
      .filter((f) => !f.dir && !f.name.startsWith('.') && STATEMENT_EXT.test(f.name))
      .map((f) => `${f.name}:${f.size}:${f.mtime}`)
      .join('|');
    return { states, statements, todo };
  }

  async listStatements(): Promise<StatementFile[]> {
    const dir = `${this.dir}/statements`;
    const out: StatementFile[] = [];
    for (const e of await this.files.list(dir)) {
      if (e.dir || e.name.startsWith('.') || !STATEMENT_EXT.test(e.name)) continue;
      const text = await this.files.read(`${dir}/${e.name}`);
      if (text !== null) out.push({ name: e.name, text, size: e.size, mtime: Math.round(e.mtime) });
    }
    return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  /** Saves an imported file. The same content imported again returns the existing file. */
  async addStatement(rawName: string, text: string): Promise<{ name: string; existed: boolean }> {
    const existing = await this.listStatements();
    const same = existing.find((f) => norm(f.text) === norm(text));
    if (same) return { name: same.name, existed: true };
    let name = safeName(rawName);
    const taken = new Set(existing.map((f) => f.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) {
      const dot = name.lastIndexOf('.');
      const stem = name.slice(0, dot);
      const ext = name.slice(dot);
      let i = 2;
      while (taken.has(`${stem} (${i})${ext}`.toLowerCase())) i++;
      name = `${stem} (${i})${ext}`;
    }
    await this.files.write(`${this.dir}/statements/${name}`, text);
    return { name, existed: false };
  }

  async removeStatement(rawName: string) {
    const name = rawName.split(/[\\/]/).pop()!;
    await this.files.move(`${this.dir}/statements/${name}`, `${this.dir}/statements/.trash/${Date.now()}-${name}`);
  }
}
