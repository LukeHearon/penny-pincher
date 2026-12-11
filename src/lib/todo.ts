// The to-do list: a plain text file in the budget's folder (budgets/<id>/todo.txt), one task per
// line, written as a Markdown checklist ("- [ ] call the bank", "- [x] pay rent"). Anyone can edit
// it in a text editor too. It syncs like the statements; when two computers change it at once,
// the two versions are merged line by line (mergeLines), so tasks added on both sides are kept.

export interface Task {
  text: string;
  done: boolean;
}

export const TODO_FILE = 'todo.txt';

const CHECK = /^\s*[-*+]\s*\[( |x|X)\]\s?(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;

/** Every non-blank line is a task; a line without a checkbox is a task still to do. */
export function parseTodo(text: string): Task[] {
  const out: Task[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const c = CHECK.exec(raw);
    if (c) out.push({ text: c[2].trim(), done: c[1] !== ' ' });
    else out.push({ text: (BULLET.exec(raw)?.[1] ?? raw).trim(), done: false });
  }
  return out;
}

export function formatTodo(tasks: Task[]): string {
  return tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.text.replace(/\s*\n\s*/g, ' ')}`).join('\n') + (tasks.length ? '\n' : '');
}

// The checklist's "Add a task" field is saved as it is typed: its text is the list's last task.

/** The list as saved: the tasks, then the task still being typed (if any). */
export function withDraft(tasks: Task[], draft: string): Task[] {
  const text = draft.trim();
  return text ? [...tasks, { text, done: false }] : tasks;
}

/**
 * The reverse of withDraft, for a list that changed elsewhere while a task was being typed: the
 * typed task is taken back out of the list (its last open copy), so it stays in the field. If the
 * other edit removed it, the field is cleared.
 */
export function splitDraft(tasks: Task[], draft: string): { tasks: Task[]; draft: string } {
  const text = draft.trim();
  if (!text) return { tasks, draft };
  for (let i = tasks.length - 1; i >= 0; i--) {
    if (!tasks[i].done && tasks[i].text === text) return { tasks: tasks.filter((_, j) => j !== i), draft };
  }
  return { tasks, draft: '' };
}

const lines = (s: string) => s.split(/\r?\n/).filter((l) => l.trim() !== '');

function counts(a: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of a) m.set(l, (m.get(l) ?? 0) + 1);
  return m;
}

/**
 * Three-way merge of two edits of one text file, line by line. `base` is the version both started
 * from. A line one side added is kept; a line one side removed (or changed, which removes the old
 * line and adds the new one) is dropped. Ticking a task off on one computer while adding a task on
 * the other keeps both. The order follows `ours`, with lines new in `theirs` placed after the line
 * they followed there.
 */
export function mergeLines(base: string, ours: string, theirs: string): string {
  const b = counts(lines(base));
  const o = counts(lines(ours));
  const t = counts(lines(theirs));
  const want = new Map<string, number>();
  for (const l of new Set([...b.keys(), ...o.keys(), ...t.keys()])) {
    const nb = b.get(l) ?? 0;
    const no = o.get(l) ?? 0;
    const nt = t.get(l) ?? 0;
    let n: number;
    if (no === nb) n = nt;
    else if (nt === nb) n = no;
    else if (no > nb && nt > nb) n = Math.max(no, nt);
    else if (no < nb && nt < nb) n = Math.min(no, nt);
    else n = no + nt - nb;
    want.set(l, Math.max(0, n));
  }
  const out: string[] = [];
  const used = new Map<string, number>();
  for (const l of lines(ours)) {
    if ((used.get(l) ?? 0) >= (want.get(l) ?? 0)) continue;
    used.set(l, (used.get(l) ?? 0) + 1);
    out.push(l);
  }
  const th = lines(theirs);
  let pos = -1;
  th.forEach((l, i) => {
    const at = out.indexOf(l, pos + 1);
    if (at >= 0) {
      pos = at;
      return;
    }
    if ((used.get(l) ?? 0) >= (want.get(l) ?? 0)) return;
    used.set(l, (used.get(l) ?? 0) + 1);
    // After the line it followed in theirs; before any of theirs matched, ahead of the next one that does.
    let ins = pos + 1;
    if (pos < 0) {
      ins = out.length;
      for (const next of th.slice(i + 1)) {
        const j = out.indexOf(next);
        if (j >= 0) {
          ins = j;
          break;
        }
      }
    }
    out.splice(ins, 0, l);
    pos = ins;
  });
  return out.length ? out.join('\n') + '\n' : '';
}

/**
 * What to write to todo.txt when saving an edit. `base` is the file's text when this computer last
 * read or wrote it, `ours` is the edited list, and `disk` is the file as it is now. If the file
 * changed in the meantime (sync brought in another computer's edit), the two edits are merged, so
 * the save does not write over the other one.
 */
export function todoToWrite(base: string, ours: string, disk: string): string {
  if (disk === base || disk === ours) return ours;
  return mergeLines(base, ours, disk);
}
