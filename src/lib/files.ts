// The data folder as a plain file store. The app keeps all of its logic in TypeScript; the local
// server (server/api.mjs), the desktop app (src-tauri) and the browser fallback only move text files
// in and out of one folder. Paths are relative to that folder and use forward slashes.

export interface FileEntry {
  name: string;
  dir: boolean;
  size: number;
  /** Modified time, ms. */
  mtime: number;
}

export interface FileStore {
  /** Entries of a folder; [] when it doesn't exist. */
  list(dir: string): Promise<FileEntry[]>;
  /** A file's text, or null when it doesn't exist. */
  read(path: string): Promise<string | null>;
  /** Writes a whole file in one step (temporary file, then rename), creating folders as needed. */
  write(path: string, text: string): Promise<void>;
  /** Moves a file, creating the target folder as needed. */
  move(from: string, to: string): Promise<void>;
  /** Deletes a file. Nothing happens if it's not there. */
  remove(path: string): Promise<void>;
}

/** Keeps files in a Map. For tests, and the base of the browser fallback. */
export class MemoryFiles implements FileStore {
  files = new Map<string, { text: string; mtime: number }>();
  clock = 1;
  constructor(init: Record<string, string> = {}) {
    for (const [p, t] of Object.entries(init)) this.files.set(p, { text: t, mtime: this.clock++ });
  }
  async list(dir: string) {
    const prefix = dir ? `${dir.replace(/\/$/, '')}/` : '';
    const out = new Map<string, FileEntry>();
    for (const [p, f] of this.files) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash < 0) out.set(rest, { name: rest, dir: false, size: f.text.length, mtime: f.mtime });
      else if (!out.has(rest.slice(0, slash))) out.set(rest.slice(0, slash), { name: rest.slice(0, slash), dir: true, size: 0, mtime: 0 });
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  async read(path: string) {
    return this.files.get(path)?.text ?? null;
  }
  async write(path: string, text: string) {
    this.files.set(path, { text, mtime: this.clock++ });
  }
  async move(from: string, to: string) {
    const f = this.files.get(from);
    if (!f) throw new Error(`No such file: ${from}`);
    this.files.delete(from);
    this.files.set(to, f);
  }
  async remove(path: string) {
    this.files.delete(path);
  }
}

/** Copies every file under `dir` from one store to another (used to move the data folder). */
export async function copyTree(from: FileStore, to: FileStore, dir = ''): Promise<number> {
  let n = 0;
  for (const e of await from.list(dir)) {
    const p = dir ? `${dir}/${e.name}` : e.name;
    if (e.dir) n += await copyTree(from, to, p);
    else {
      const text = await from.read(p);
      if (text !== null) {
        await to.write(p, text);
        n++;
      }
    }
  }
  return n;
}
