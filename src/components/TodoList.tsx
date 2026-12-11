import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { setTodo } from '../budgets';
import { formatTodo, parseTodo, splitDraft, withDraft, type Task } from '../lib/todo';
import { Popover, usePopoverToggle } from './overlays';

/**
 * The to-do list, as a notepad hanging on the wall: it shows the first few open tasks. Click it to
 * tick tasks off, add and edit them, or edit the whole file as text. The list is the budget's
 * todo.txt, so everyone sharing the budget sees and edits the same list.
 */
export function TodoPad() {
  const todo = useStore((s) => s.todo);
  const { anchor, toggle, close } = usePopoverToggle();
  const tasks = parseTodo(todo);
  const open = tasks.filter((t) => !t.done);
  const shown = [...open, ...tasks.filter((t) => t.done)].slice(0, 4);
  return (
    <div className="todo-wrap" data-help-target="todo">
      <span className="nail" />
      <button
        className={`todo-pad ${anchor ? 'open' : ''}`}
        onClick={toggle}
        data-tip={`To do · ${open.length} open`}
      >
        <span className="tp-head">To do</span>
        {shown.length === 0 && <span className="tp-empty">Nothing yet</span>}
        {shown.map((t, i) => (
          <span key={i} className={`tp-line ${t.done ? 'is-done' : ''}`}>
            <i className="tp-box">{t.done ? '✓' : ''}</i>
            {t.text}
          </span>
        ))}
        {tasks.length > shown.length && <span className="tp-more">+{tasks.length - shown.length} more</span>}
      </button>
      {anchor && <TodoPopover anchor={anchor} onClose={close} />}
    </div>
  );
}

function TodoPopover({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  const todo = useStore((s) => s.todo);
  const readOnly = useStore((s) => !!s.readOnly);
  const [asText, setAsText] = useState(false);
  // Rows are edited locally so typing isn't trimmed under the cursor; a change from elsewhere replaces them.
  // Every keystroke is saved (setTodo writes todo.txt shortly after typing stops), the "Add a task"
  // field included: its text is saved as the last task, and Enter only turns it into a row.
  const [tasks, setTasks] = useState<Task[]>(() => parseTodo(todo));
  const [draft, setDraft] = useState('');
  const mine = useRef(todo);
  useEffect(() => {
    if (todo === mine.current) return;
    mine.current = todo;
    const next = splitDraft(parseTodo(todo), draft);
    setTasks(next.tasks);
    setDraft(next.draft);
    // Only a change to the list matters here; `draft` is read as it is now.
  }, [todo]);
  const save = (nextTasks: Task[], nextDraft: string) => {
    const text = formatTodo(withDraft(nextTasks, nextDraft));
    mine.current = text;
    setTodo(text);
  };
  const update = (next: Task[]) => {
    setTasks(next);
    save(next, draft);
  };
  const type = (text: string) => {
    setDraft(text);
    save(tasks, text);
  };
  // The typed task is already saved; this only moves it from the field into the list.
  const add = () => {
    if (!draft.trim()) return;
    setTasks(withDraft(tasks, draft));
    setDraft('');
  };
  const done = tasks.filter((t) => t.done).length;

  return (
    <Popover anchor={anchor} onClose={onClose} width={300} className="todo-pop">
      <div className="todo-head">
        <b>To do</b>
        <span className="muted">
          {tasks.length - done} open{done ? ` · ${done} done` : ''}
        </span>
      </div>
      {asText ? (
        <textarea
          className="todo-text"
          value={todo}
          readOnly={readOnly}
          spellCheck={false}
          placeholder={'- [ ] One task per line\n- [x] A finished one'}
          onChange={(e) => setTodo(e.target.value)}
          autoFocus
        />
      ) : (
        <div className="todo-list">
          {tasks.map((t, i) => (
            <div key={i} className={`todo-row ${t.done ? 'is-done' : ''}`}>
              <button
                className="todo-check"
                role="checkbox"
                aria-checked={t.done}
                disabled={readOnly}
                onClick={() => update(tasks.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}
              >
                {t.done ? '✓' : ''}
              </button>
              <input
                className="todo-input"
                value={t.text}
                readOnly={readOnly}
                onChange={(e) => update(tasks.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                onBlur={() => {
                  if (!t.text.trim()) update(tasks.filter((_, j) => j !== i));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.currentTarget.closest('.todo-pop')?.querySelector('.todo-new') as HTMLInputElement | null)?.focus();
                }}
              />
              <button className="todo-del" disabled={readOnly} aria-label="Remove task" onClick={() => update(tasks.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          ))}
          <div className="todo-row new">
            <span className="todo-check ghost">+</span>
            <input
              className="todo-input todo-new"
              value={draft}
              readOnly={readOnly}
              placeholder="Add a task…"
              autoFocus
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add();
              }}
              onBlur={add}
            />
          </div>
        </div>
      )}
      <div className="todo-foot muted">
        <span className="todo-actions">
          {!asText && done > 0 && (
            <button className="btn small" onClick={() => update(tasks.filter((t) => !t.done))}>
              Clear done
            </button>
          )}
          <button className="btn small" onClick={() => setAsText((v) => !v)}>
            {asText ? 'Checklist' : 'Edit as text'}
          </button>
        </span>
      </div>
    </Popover>
  );
}
