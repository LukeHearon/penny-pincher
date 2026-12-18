import { create } from 'zustand';
import type { AppState, Month, StatementFile } from './lib/types';
import { createDefaultState } from './lib/defaults';
import { currentMonth } from './lib/dates';
import type { BudgetInfo } from './lib/backend';
import { sound } from './lib/sound';

export type View = 'sort' | 'ledger' | 'statements' | 'calendar' | 'budget' | 'rules';

export type Modal =
  | { kind: 'import'; files?: File[]; text?: string; sample?: boolean; account?: string }
  | { kind: 'txn'; id?: string }
  | { kind: 'split'; id: string }
  | { kind: 'data' }
  | { kind: 'amazon' }
  | { kind: 'statement'; file: string; highlight?: string }
  | { kind: 'bin'; binId: string };

export interface Toast {
  id: number;
  message: string;
  tone?: 'info' | 'success' | 'warn';
  actions?: { label: string; run: () => void }[];
  timeout?: number;
}

export interface HistoryEntry {
  state: AppState;
  label: string;
  at: number;
  coalesce?: string;
  /** Transaction to bring back to the front of the queue when this is undone. */
  focusId?: string;
}

export interface UIState {
  month: Month;
  /** Direction of the last month change, for the slide animation. */
  monthDir: 1 | -1;
  view: View;
  /** Transaction at the front of the queue (selected card). */
  focusId: string | null;
  /** Skipped transactions go to the back of the queue (session only). */
  skipped: Record<string, number>;
  modal: Modal | null;
  toasts: Toast[];
  /** Modifier keys currently held, for the learn-a-rule hints. */
  mods: { shift: boolean; alt: boolean };
  save: 'saved' | 'saving' | 'error';
  /** Show key prompts on bins while the keyboard is being used (hidden while using the mouse). */
  keyboard: boolean;
  /** The guide panel, when open. `seq` changes on every openGuide call so the panel follows a new request. */
  guide: { page?: string; heading?: string; seq: number } | null;
}

export interface Store {
  loaded: boolean;
  /** Every budget, for the switcher. */
  budgets: BudgetInfo[];
  budgetId: string | null;
  /** Show the setup screen (no budget yet, or making a new one). */
  setup: boolean;
  state: AppState;
  statements: StatementFile[];
  /** The open budget's to-do list, as text (todo.txt; see lib/todo.ts). Not part of undo. */
  todo: string;
  history: HistoryEntry[];
  future: HistoryEntry[];
  ui: UIState;
  /** Set when another computer saved with a newer app: nothing is saved until this one updates. */
  readOnly: string | null;
  /** Computers with a copy of the open budget (device ids). */
  devices: string[];
  platform: { kind: 'app' | 'server' | 'browser'; dataDir: string; device: string } | null;
  sync: SyncStatus;
}

export interface SyncStatus {
  /** off: no sync server set up. */
  status: 'off' | 'syncing' | 'ok' | 'error';
  /** The server's host name, for display. */
  server: string | null;
  /** When the last run finished without an error (ms). */
  at: number;
  error: string | null;
}

const viewFromHash = (): View => {
  const h = (typeof location !== 'undefined' ? location.hash : '').replace(/^#\/?/, '');
  return (['sort', 'ledger', 'statements', 'calendar', 'budget', 'rules'] as View[]).includes(h as View) ? (h as View) : 'sort';
};

export const useStore = create<Store>(() => ({
  loaded: false,
  budgets: [],
  budgetId: null,
  setup: false,
  state: createDefaultState(),
  statements: [],
  todo: '',
  history: [],
  future: [],
  readOnly: null,
  devices: [],
  platform: null,
  sync: { status: 'off', server: null, at: 0, error: null },
  ui: {
    month: currentMonth(),
    monthDir: 1,
    view: viewFromHash(),
    focusId: null,
    skipped: {},
    modal: null,
    toasts: [],
    mods: { shift: false, alt: false },
    save: 'saved',
    keyboard: false,
    guide: null,
  },
}));

export const getState = () => useStore.getState().state;

export function setUI(patch: Partial<UIState> | ((ui: UIState) => Partial<UIState>)) {
  useStore.setState((s) => ({ ui: { ...s.ui, ...(typeof patch === 'function' ? patch(s.ui) : patch) } }));
}

export function setMonth(month: Month) {
  const cur = useStore.getState().ui.month;
  if (cur !== month) sound.page(month > cur);
  setUI((ui) => (ui.month === month ? {} : { month, monthDir: month > ui.month ? 1 : -1, focusId: null }));
}

const MAX_HISTORY = 200;

/**
 * Apply an undoable change. Every state mutation goes through here so undo is always a clean
 * step back. `coalesce` merges rapid edits (e.g. typing in a budget field) into one step.
 */
export function commit(
  label: string,
  fn: (d: AppState) => AppState,
  opts: { coalesce?: string; focusId?: string } = {},
): AppState {
  const s = useStore.getState();
  if (s.readOnly) {
    toast({ tone: 'warn', message: 'Update the app to make changes: this budget was saved by a newer version.', timeout: 3000 });
    return s.state;
  }
  const next = fn(s.state);
  if (next === s.state) return next;
  const now = Date.now();
  const top = s.history[s.history.length - 1];
  let history: HistoryEntry[];
  if (opts.coalesce && top && top.coalesce === opts.coalesce && now - top.at < 4000) {
    history = [...s.history.slice(0, -1), { ...top, at: now }];
  } else {
    history = [...s.history, { state: s.state, label, at: now, coalesce: opts.coalesce, focusId: opts.focusId }];
    if (history.length > MAX_HISTORY) history = history.slice(-MAX_HISTORY);
  }
  useStore.setState({ state: next, history, future: [] });
  return next;
}

let toastId = 0;
export function toast(t: Omit<Toast, 'id'>): number {
  const id = ++toastId;
  if (t.tone === 'success') sound.done();
  else if (t.tone === 'warn') sound.nope();
  setUI((ui) => ({ toasts: [...ui.toasts.slice(-3), { id, timeout: 4500, ...t }] }));
  return id;
}

export function dismissToast(id: number) {
  setUI((ui) => ({ toasts: ui.toasts.filter((t) => t.id !== id) }));
}

export function undo() {
  const s = useStore.getState();
  if (s.readOnly) return;
  const top = s.history[s.history.length - 1];
  if (!top) {
    toast({ message: 'Nothing to undo', timeout: 1500 });
    return;
  }
  sound.undo(true);
  useStore.setState({
    // Preferences aren't part of undo.
    state: { ...top.state, settings: s.state.settings },
    history: s.history.slice(0, -1),
    future: [...s.future, { ...top, state: s.state }],
    ui: { ...s.ui, focusId: top.focusId ?? s.ui.focusId },
  });
  toast({ message: `Undid ${top.label}`, timeout: 2200 });
}

export function redo() {
  const s = useStore.getState();
  if (s.readOnly) return;
  const top = s.future[s.future.length - 1];
  if (!top) return;
  sound.undo(false);
  useStore.setState({
    state: { ...top.state, settings: s.state.settings },
    future: s.future.slice(0, -1),
    history: [...s.history, { ...top, state: s.state }],
  });
  toast({ message: `Redid ${top.label}`, timeout: 2200 });
}

export function openModal(m: Modal) {
  setUI({ modal: m });
}

export function closeModal() {
  setUI({ modal: null });
}

/** Open the guide, on a page if one is given (otherwise where it was). */
export function openGuide(page?: string, heading?: string) {
  setUI((ui) => ({ guide: { page, heading, seq: (ui.guide?.seq ?? 0) + 1 } }));
}

export function closeGuide() {
  setUI({ guide: null });
}

export function toggleGuide() {
  if (useStore.getState().ui.guide) closeGuide();
  else openGuide();
}

export function setView(view: View) {
  setUI({ view });
  window.history.replaceState(null, '', view === 'sort' ? '#/' : `#/${view}`);
}
