import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { setTodo } from '../budgets';
import { formatTodo, parseTodo, TODO_FILE, type Task } from '../lib/todo';
import { Popover } from './overlays';

/**
 * The to-do list, as a notepad hanging on the wall: it shows the first few open tasks. Click it to
 * tick tasks off, add and edit them, or edit the whole file as text. The list is the budget's
 * todo.txt, so everyone sharing the budget sees and edits the same list.
 */
export function TodoPad() {
  const todo = useStore((s) => s.todo);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const tasks = parseTodo(todo);
  const open = tasks.filter((t) => !t.done);
  const shown = [...open, ...tasks.filter((t) => t.done)].slice(0, 4);
  return (
    <div className="todo-wrap" data-help-target="todo">
      <span className="nail" />
      <button
        className={`todo-pad ${anchor ? 'open' : ''}`}
        onClick={(e) => setAnchor((a) => (a ? null : e.currentTarget.getBoundingClientRect()))}
        data-tip={`To do · ${open.length} open\nShared with everyone on this budget`}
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
      {anchor && <TodoPopover anchor={anchor} onClose={() => setAnchor(null)} />}
    </div>
  );
}

function TodoPopover({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  const todo = useStore((s) => s.todo);
  const readOnly = useStore((s) => !!s.readOnly);
  const [asText, setAsText] = useState(false);
  // Rows are edited locally so typing isn't trimmed under the cursor; a change from elsewhere replaces them.
  const [tasks, setTasks] = useState<Task[]>(() => parseTodo(todo));
  const mine = useRef(todo);
  useEffect(() => {
    if (todo === mine.current) return;
    mine.current = todo;
    setTasks(parseTodo(todo));
  }, [todo]);
  const update = (next: Task[]) => {
    setTasks(next);
    const text = formatTodo(next);
    mine.current = text;
    setTodo(text);
  };
  const [draft, setDraft] = useState('');
  const add = () => {
    const text = draft.trim();
    if (!text) return;
    update([...tasks, { text, done: false }]);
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
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add();
              }}
              onBlur={add}
            />
          </div>
        </div>
      )}
      <div className="todo-foot muted">
        <span>Saved as {TODO_FILE} in the budget folder, shared with everyone on it</span>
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
