import { useStore, setUI, toast } from './store';
import { connectPlatform, isApp, type Platform } from './lib/backend';
import { DataFolder, newDeviceId, type BudgetFolder } from './lib/storage';
import { applyDiff, diff, newestTime, stamp, type Replica } from './lib/sync';
import { copyTree } from './lib/files';
import { ask } from './lib/dialogs';
import { watchForUpdates } from './lib/updates';
import { getTxns } from './derived';
import { currentMonth, monthOf } from './lib/dates';
import type { AppState, Month } from './lib/types';

export const APP_VERSION: string = __APP_VERSION__;

let platform: Platform;
let folder: DataFolder;
let open: BudgetFolder | null = null;

export const getPlatform = () => platform;

// ---------------------------------------------------------------------------
// Saving. Each change is stamped (see lib/sync.ts) and this computer's copy is rewritten, debounced.
// `base` is the state and clock as last saved or merged; the store's state differs from it only by
// changes that are still waiting to be saved.
// ---------------------------------------------------------------------------

let base: Replica | null = null;
let lastTime = 0;
let last: AppState | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let pending: AppState | null = null;
let saving: Promise<void> = Promise.resolve();

async function writeNow() {
  if (timer) clearTimeout(timer);
  timer = null;
  const s = pending;
  pending = null;
  if (!s || !open || !base) return;
  const target = open;
  const stamped = stamp(base.state, s, base.clock, lastTime);
  lastTime = stamped.lastTime;
  base = { state: s, clock: stamped.clock };
  try {
    await target.save(s, stamped.clock);
    if (!pending) setUI({ save: 'saved' });
  } catch (e) {
    console.error(e);
    setUI({ save: 'error' });
  }
}

/** Saves any change that's waiting. */
export function flush(): Promise<void> {
  saving = saving.then(writeNow, writeNow);
  return saving;
}

function startSaving() {
  last = useStore.getState().state;
  useStore.subscribe((s) => {
    if (s.state === last) return;
    last = s.state;
    if (!s.budgetId || s.readOnly) return;
    pending = s.state;
    if (s.ui.save !== 'saving') setUI({ save: 'saving' });
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), 350);
  });
  if (isApp()) {
    // The desktop window waits for the last save before it closes.
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
      const win = getCurrentWindow();
      void win.onCloseRequested(async (e) => {
        e.preventDefault();
        await flush().catch(() => {});
        await win.destroy();
      });
    });
  } else {
    window.addEventListener('pagehide', () => void flush());
  }
}

// ---------------------------------------------------------------------------
// Picking up other computers' changes: poll the folder while the window is visible.
// ---------------------------------------------------------------------------

let seen = { states: '', statements: '' };
let pulling = false;

/** Checks the folder for changes made elsewhere and merges them in. */
export async function pull() {
  const target = open;
  if (!target || pulling || !base) return;
  pulling = true;
  try {
    const fp = await target.fingerprint();
    if (fp.states === seen.states && fp.statements === seen.statements) return;
    await flush();
    const loaded = await target.load();
    if (target !== open || !base) return;
    seen = fp;
    const s = useStore.getState();
    const changes = diff(base.state, loaded.replica.state);
    const dirty = s.state !== base.state;
    base = loaded.replica;
    lastTime = Math.max(lastTime, newestTime(base.clock));
    const statementsChanged = loaded.statements.map((f) => `${f.name}:${f.size}:${f.mtime}`).join('|') !== s.statements.map((f) => `${f.name}:${f.size}:${f.mtime}`).join('|');
    const patch: Partial<typeof s> = { readOnly: loaded.newerBy, devices: loaded.devices };
    if (statementsChanged) patch.statements = loaded.statements;
    if (changes.size) {
      // Carry the other changes into undo, so undo steps back through local edits only.
      const next = dirty ? applyDiff(s.state, changes) : loaded.replica.state;
      last = next;
      patch.state = next;
      patch.history = s.history.map((h) => ({ ...h, state: applyDiff(h.state, changes) }));
      patch.future = s.future.map((h) => ({ ...h, state: applyDiff(h.state, changes) }));
      if (dirty) {
        pending = next;
        void flush();
      }
    }
    useStore.setState(patch);
    if (changes.size) toast({ message: `Picked up ${changes.size} change${changes.size === 1 ? '' : 's'} from another computer`, timeout: 2500 });
  } catch (e) {
    console.warn('Sync check failed', e);
  } finally {
    pulling = false;
  }
}

function startPulling() {
  setInterval(() => {
    if (document.visibilityState === 'visible') void pull();
  }, 4000);
  window.addEventListener('focus', () => void pull());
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
  const b = folder.budget(id);
  const loaded = await b.load();
  open = b;
  base = loaded.replica;
  lastTime = Math.max(lastTime, newestTime(base.clock));
  seen = await b.fingerprint();
  // The microphone always starts off, whatever it was when the app last closed.
  const v = base.state.settings.voice;
  const opened = v.enabled ? { ...base.state, settings: { ...base.state.settings, voice: { ...v, enabled: false } } } : base.state;
  last = opened; // loading isn't a change to save
  useStore.setState((s) => ({
    state: opened,
    statements: loaded.statements,
    budgetId: id,
    readOnly: loaded.newerBy,
    devices: loaded.devices,
    loaded: true,
    setup: false,
    history: [],
    future: [],
    ui: { ...s.ui, focusId: null, skipped: {}, modal: null },
  }));
  const month = openingMonth();
  setUI((ui) => ({ month, monthDir: month >= ui.month ? 1 : -1 }));
  void platform.setConfig({ lastOpened: id }).catch(() => {});
}

export async function createBudget(state: AppState) {
  const id = await folder.createBudget(state);
  await refreshBudgetList();
  await openBudget(id);
  toast({ tone: 'success', message: `${state.name} is ready. Import a statement to start sorting.` });
}

export async function refreshBudgetList() {
  useStore.setState({ budgets: await folder.listBudgets() });
}

export function showSetup(on: boolean) {
  useStore.setState({ setup: on });
}

/** The open budget's folder, for statements and imports. */
export function openFolder(): BudgetFolder {
  if (!open) throw new Error('No budget open');
  return open;
}

export async function boot() {
  platform = await connectPlatform();
  if (!platform.config.device) await platform.setConfig({ device: newDeviceId(platform.host) });
  folder = new DataFolder(platform.files, platform.config.device!, APP_VERSION);
  useStore.setState({ budgets: await folder.listBudgets(), platform: { kind: platform.kind, dataDir: platform.dataDir, canMoveData: platform.canMoveData, device: platform.config.device! } });
  startSaving();
  startPulling();
  watchForUpdates();
  const budgets = useStore.getState().budgets;
  const lastOpened = platform.config.lastOpened;
  const id = lastOpened && budgets.some((b) => b.id === lastOpened) ? lastOpened : budgets[0]?.id;
  if (id) await openBudget(id);
  else useStore.setState({ loaded: true, setup: true });
}

export function budgetDir(): string {
  return platform.kind === 'browser' ? 'this browser' : `${platform.dataDir}/budgets/${open?.id ?? ''}`;
}

// ---------------------------------------------------------------------------
// The data folder
// ---------------------------------------------------------------------------

/**
 * Uses another data folder (a synced Google Drive folder, say). If it holds no budgets yet, this
 * computer's budgets are copied there first. Reloads the app.
 */
export async function useDataFolder(dir: string | null): Promise<void> {
  await flush();
  if (dir) {
    const target = new DataFolder(platform.storeAt(dir), platform.config.device!, APP_VERSION);
    const there = await target.listBudgets();
    const here = useStore.getState().budgets;
    if (!there.length && here.length) {
      const names = here.map((b) => b.name).join(', ');
      if (!(await ask(`Copy your budgets (${names}) into this folder? The copies here stay as they are.`))) return;
      await copyTree(platform.files, platform.storeAt(dir), 'budgets');
    } else if (there.length) {
      const names = there.map((b) => b.name).join(', ');
      if (!(await ask(`This folder already has ${there.length === 1 ? 'a budget' : 'budgets'}: ${names}. Open ${there.length === 1 ? 'it' : 'them'}? Your budgets in the current folder stay there.`))) return;
    }
  }
  await platform.setDataDir(dir);
  location.reload();
}
