import { useStore, setUI, toast } from './store';
import { backend, connect, stateUrl } from './lib/backend';
import { normalizeState } from './lib/defaults';
import { getTxns } from './derived';
import { currentMonth, monthOf } from './lib/dates';
import type { AppState, Month } from './lib/types';

// ---------------------------------------------------------------------------
// Saving: state changes are written (debounced) to the open budget.
// ---------------------------------------------------------------------------

let last: AppState | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let pending: AppState | null = null;

async function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  const s = pending;
  pending = null;
  if (!s) return;
  try {
    await backend.saveState(s);
    if (!pending) setUI({ save: 'saved' });
  } catch (e) {
    console.error(e);
    setUI({ save: 'error' });
  }
}

function startSaving() {
  last = useStore.getState().state;
  useStore.subscribe((s) => {
    if (s.state === last) return;
    last = s.state;
    if (!s.budgetId) return;
    pending = s.state;
    if (s.ui.save !== 'saving') setUI({ save: 'saving' });
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), 350);
  });
  window.addEventListener('pagehide', () => {
    const url = stateUrl();
    if (pending && url) {
      void fetch(url, { method: 'PUT', body: JSON.stringify(pending), keepalive: true, headers: { 'content-type': 'application/json' } });
    }
  });
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

/** The month to open on: the oldest one that still has cards to sort, else this month. */
export function openingMonth(): Month {
  let oldest: Month | null = null;
  for (const t of getTxns()) {
    if (t.binId) continue;
    const m = monthOf(t.date);
    if (!oldest || m < oldest) oldest = m;
  }
  return oldest ?? currentMonth();
}

export async function openBudget(id: string) {
  await flush();
  backend.use(id);
  const { state, statements } = await backend.load();
  const next = normalizeState(state);
  last = next; // loading isn't a change to save
  useStore.setState((s) => ({ state: next, statements, budgetId: id, loaded: true, setup: false, history: [], future: [], ui: { ...s.ui, focusId: null, skipped: {}, modal: null } }));
  const month = openingMonth();
  setUI((ui) => ({ month, monthDir: month >= ui.month ? 1 : -1 }));
  void backend.setLastOpened(id).catch(() => {});
}

export async function createBudget(state: AppState) {
  const id = await backend.createBudget(state);
  const idx = await backend.index();
  useStore.setState({ budgets: idx.budgets });
  await openBudget(id);
  toast({ tone: 'success', message: `${state.name} is ready. Import a statement to start sorting.` });
}

export async function refreshBudgetList() {
  const idx = await backend.index();
  useStore.setState({ budgets: idx.budgets });
}

export function showSetup(on: boolean) {
  useStore.setState({ setup: on });
}

export async function boot() {
  const idx = await connect();
  useStore.setState({ budgets: idx.budgets });
  startSaving();
  const id = idx.lastOpened && idx.budgets.some((b) => b.id === idx.lastOpened) ? idx.lastOpened : idx.budgets[0]?.id;
  if (id) await openBudget(id);
  else useStore.setState({ loaded: true, setup: true });
}

export function budgetDir(): string {
  return backend.kind === 'server' ? `${backend.dataDir ?? 'data'}/budgets/${backend.budgetId}` : 'this browser';
}
