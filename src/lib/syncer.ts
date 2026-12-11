// Sync between this computer's data folder and the sync server (remote.ts), encrypted (vault.ts).
//
// The data folder stays the working copy: the app reads and writes it as before, and a sync run
// copies changes both ways. Only budget files travel: budget.json, every computer's state file,
// the statements and the to-do list. Each computer writes only its own state file, so the server almost never sees two
// computers change one file. When it does (a statement changed on both sides), both copies are kept;
// for the to-do list, the two versions are merged line by line.
//
// sync-manifest.json in the data folder records, per path, the content last synced (a hash) and the
// server's etag for it. A run first downloads what changed on the server, then uploads what changed
// here. A deleted file travels as a small "deleted" note under the same name.
import type { FileEntry, FileStore } from './files';
import type { Remote } from './remote';
import { mergeLines } from './todo';
import { backupDay, dailyCopy } from './backups';
import { sha256Hex, type Vault } from './vault';

export const MANIFEST = 'sync-manifest.json';

const STATEMENT = /^budgets\/[\w-]{1,64}\/statements\/(?!\.)[\w.\-() ]+\.(csv|tsv|txt)$/i;
const SYNCED = /^budgets\/[\w-]{1,64}\/(budget\.json|state(\.[\w-]+)?\.json|todo\.txt)$/;
/** The to-do list: changed on both sides, the two versions are merged line by line. */
const TODO = /^budgets\/[\w-]{1,64}\/todo\.txt$/;
export const isSynced = (path: string) => SYNCED.test(path) || STATEMENT.test(path);

const DELETED = 'deleted';

interface Rec {
  /** sha256 of the text last synced, or DELETED. */
  h: string;
  /** The server's etag for it; null if it was never on the server. */
  e: string | null;
  /** The local file's mtime and size when h was taken, to skip hashing unchanged files. */
  m: number;
  s: number;
  /** For the to-do list: the text last synced, the base of a merge. */
  t?: string;
}

interface Manifest {
  /** Which server and token this is for: another pairing starts over. */
  vault: string;
  files: Record<string, Rec>;
}

export interface SyncResult {
  downloaded: number;
  uploaded: number;
  /** Statements changed on both sides: the local copy was kept under this new name. */
  conflicts: string[];
}

export class Syncer {
  constructor(
    private files: FileStore,
    private remote: Remote,
    private vault: Vault,
    /** This computer's device id: its own state file always wins. */
    private device: string,
    /** Identifies the pairing (see Manifest.vault). */
    private vaultId: string,
  ) {}

  async run(): Promise<SyncResult> {
    const result: SyncResult = { downloaded: 0, uploaded: 0, conflicts: [] };
    const m = await this.loadManifest();
    try {
      const remote = await this.remote.list();
      const local = await this.listLocal();
      const pathOf = new Map<string, string>();
      for (const p of new Set([...Object.keys(m.files), ...local.keys()])) pathOf.set(await this.vault.nameOf(p), p);

      let readable = remote.some((r) => pathOf.has(r.name));
      let unreadable: Error | null = null;
      for (const r of remote) {
        const known = pathOf.get(r.name);
        if (known && m.files[known]?.e === r.etag) continue;
        const got = await this.remote.get(r.name);
        if (!got) continue;
        let sealed;
        try {
          sealed = await this.vault.open(r.name, got.data);
        } catch (e) {
          // One damaged file shouldn't stop the rest; a vault where nothing opens is the wrong key.
          unreadable = e as Error;
          continue;
        }
        readable = true;
        if (!isSynced(sealed.path)) continue;
        await this.receive(m, sealed.path, sealed.text, got.etag, result);
      }
      if (unreadable && !readable) throw unreadable;

      const now = await this.listLocal();
      for (const [p, e] of now) {
        const rec = m.files[p];
        if (rec && rec.m === e.mtime && rec.s === e.size) continue;
        const text = await this.files.read(p);
        if (text === null) continue;
        const h = await sha256Hex(text);
        if (rec && rec.h === h) {
          m.files[p] = { ...rec, m: e.mtime, s: e.size };
          continue;
        }
        if (await this.send(m, p, text, h)) {
          m.files[p] = { ...m.files[p], m: e.mtime, s: e.size };
          result.uploaded++;
        }
      }
      for (const [p, rec] of Object.entries(m.files)) {
        if (now.has(p) || rec.h === DELETED) continue;
        if (await this.send(m, p, null, DELETED)) result.uploaded++;
      }
    } finally {
      await this.files.write(MANIFEST, JSON.stringify(m));
    }
    return result;
  }

  /** Uploads a file (or a deleted note) if the server still has the version this computer last saw. */
  private async send(m: Manifest, path: string, text: string | null, h: string): Promise<boolean> {
    const name = await this.vault.nameOf(path);
    const res = await this.remote.put(name, await this.vault.seal(name, { path, text }), m.files[path]?.e ?? null);
    // A refusal means another computer changed it first: the next run downloads that and decides.
    if (!res.ok) return false;
    m.files[path] = { h, e: res.etag, m: 0, s: -1, ...(TODO.test(path) && text !== null ? { t: text } : {}) };
    return true;
  }

  /** Takes in one file from the server, unless this computer changed it too. */
  private async receive(m: Manifest, path: string, text: string | null, etag: string, result: SyncResult) {
    const rec = m.files[path];
    const cur = await this.files.read(path);
    const curHash = cur === null ? DELETED : await sha256Hex(cur);
    const newHash = text === null ? DELETED : await sha256Hex(text);
    const keepText = TODO.test(path) && text !== null ? { t: text } : {};
    const settle = () => {
      m.files[path] = { h: newHash, e: etag, m: 0, s: -1, ...keepText };
    };
    if (curHash === newHash) return settle();
    const changedHere = rec ? curHash !== rec.h : cur !== null;
    const keepOurs = () => {
      // The upload pass sends this computer's version over the one just seen.
      m.files[path] = { h: '', e: etag, m: 0, s: -1 };
    };
    // A to-do list about to be replaced keeps today's first version in this computer's backups.
    if (TODO.test(path) && cur !== null) {
      const budget = path.slice(0, path.lastIndexOf('/'));
      await dailyCopy(this.files, `${budget}/backups/${this.device}`, path, 'todo', 'txt', backupDay()).catch((e) => console.warn('To-do backup failed', e));
    }
    // Only this computer writes its own state file, so the server's copy is never newer.
    if (path.endsWith(`/state.${this.device}.json`) && cur !== null) return keepOurs();
    if (changedHere) {
      if (text === null && cur !== null) return keepOurs();
      if (cur !== null && text !== null && TODO.test(path)) {
        // Both sides changed the to-do list: merge, keep the merge, and let the upload pass send it.
        const merged = mergeLines(rec?.t ?? '', cur, text);
        if (merged !== cur) await this.files.write(path, merged);
        m.files[path] = { h: '', e: etag, m: 0, s: -1, t: text };
        result.downloaded++;
        return;
      }
      if (cur !== null && STATEMENT.test(path)) {
        const copy = await this.freeName(path);
        await this.files.write(copy, cur);
        result.conflicts.push(copy.split('/').pop()!);
      }
    }
    if (text === null) {
      if (cur !== null) {
        if (STATEMENT.test(path)) {
          const slash = path.lastIndexOf('/');
          await this.files.move(path, `${path.slice(0, slash)}/.trash/${Date.now()}-${path.slice(slash + 1)}`);
        } else await this.files.remove(path);
      }
    } else await this.files.write(path, text);
    settle();
    result.downloaded++;
  }

  /** "nov (2).csv" style: a name next to `path` that no file has. */
  private async freeName(path: string): Promise<string> {
    const slash = path.lastIndexOf('/');
    const dir = path.slice(0, slash);
    const taken = new Set((await this.files.list(dir)).map((e) => e.name.toLowerCase()));
    const name = path.slice(slash + 1);
    const dot = name.lastIndexOf('.');
    for (let i = 2; ; i++) {
      const next = `${name.slice(0, dot)} (${i})${name.slice(dot)}`;
      if (!taken.has(next.toLowerCase())) return `${dir}/${next}`;
    }
  }

  private async listLocal(): Promise<Map<string, FileEntry>> {
    const out = new Map<string, FileEntry>();
    for (const b of await this.files.list('budgets')) {
      if (!b.dir) continue;
      const dir = `budgets/${b.name}`;
      for (const e of await this.files.list(dir)) if (!e.dir && isSynced(`${dir}/${e.name}`)) out.set(`${dir}/${e.name}`, e);
      for (const e of await this.files.list(`${dir}/statements`)) if (!e.dir && isSynced(`${dir}/statements/${e.name}`)) out.set(`${dir}/statements/${e.name}`, e);
    }
    return out;
  }

  private async loadManifest(): Promise<Manifest> {
    try {
      const m = JSON.parse((await this.files.read(MANIFEST)) ?? 'null') as Manifest | null;
      if (m && m.vault === this.vaultId && m.files) return m;
    } catch {
      /* start over */
    }
    return { vault: this.vaultId, files: {} };
  }
}
