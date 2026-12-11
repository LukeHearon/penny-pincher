import { useStore, setUI, toast } from './store';
import { connectPlatform, isApp, type Platform } from './lib/backend';
import { DataFolder, newDeviceId, type BudgetFolder } from './lib/storage';
import { applyDiff, diff, newestTime, stamp, type Replica } from './lib/sync';
import { watchForUpdates } from './lib/updates';
import { HttpRemote, redeemInvite } from './lib/remote';
import { Syncer, MANIFEST } from './lib/syncer';
import { Vault, formatPairing, isInvite, newPairing, parseInvite, parsePairing, sha256Hex } from './lib/vault';
import { getTxns } from './derived';
import { currentMonth, monthOf } from './lib/dates';
import { todoToWrite } from './lib/todo';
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
    syncSoon();
  } catch (e) {
    console.error(e);
    setUI({ save: 'error' });
  }
}

/** Saves any change that's waiting. */
export function flush(): Promise<void> {
  saving = saving.then(writeNow, writeNow).then(writeTodoNow, writeTodoNow);
  return saving;
}

// The to-do list is its own text file (todo.txt), saved the same way but outside the state and undo.
let todoPending: string | null = null;
let todoTimer: ReturnType<typeof setTimeout> | null = null;
// todo.txt's text as this computer last read or wrote it. Sync can change the file while an edit
// waits to be saved; the save then merges with it instead of writing over it (todoToWrite).
let todoBase = '';

async function writeTodoNow() {
  if (todoTimer) clearTimeout(todoTimer);
  todoTimer = null;
  const ours = todoPending;
  todoPending = null;
  if (ours === null || !open) return;
  const target = open;
  try {
    const text = todoToWrite(todoBase, ours, await target.readTodo());
    await target.writeTodo(text);
    if (target !== open) return;
    todoBase = text;
    // Show the merged list, unless there is a newer edit (it is merged when it is saved).
    if (text !== ours && todoPending === null && useStore.getState().todo === ours) useStore.setState({ todo: text });
    // Our own write isn't news for pull().
    if (todoPending === null) seen.todo = (await target.fingerprint()).todo;
    syncSoon();
  } catch (e) {
    console.error(e);
    toast({ tone: 'warn', message: `Couldn't save the to-do list: ${(e as Error).message}` });
  }
}

/** Changes the to-do list (the whole text); it's written to todo.txt shortly after. */
export function setTodo(text: string) {
  const s = useStore.getState();
  if (!s.budgetId || text === s.todo) return;
  if (s.readOnly) {
    toast({ tone: 'warn', message: 'Update the app to make changes: this budget was saved by a newer version.', timeout: 3000 });
    return;
  }
  useStore.setState({ todo: text });
  todoPending = text;
  if (todoTimer) clearTimeout(todoTimer);
  todoTimer = setTimeout(() => void (saving = saving.then(writeTodoNow, writeTodoNow)), 400);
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

let seen = { states: '', statements: '', todo: '' };
let pulling = false;

/** Checks the folder for changes made elsewhere and merges them in. */
export async function pull() {
  const target = open;
  if (!target || pulling || !base) return;
  pulling = true;
  try {
    const fp = await target.fingerprint();
    if (fp.todo !== seen.todo && todoPending === null) {
      // Edited elsewhere (another computer, via sync, or by hand): take the file's text.
      const todo = await target.readTodo();
      if (target !== open) return;
      seen.todo = fp.todo;
      if (todoPending === null) {
        todoBase = todo;
        useStore.setState({ todo });
      }
    }
    if (fp.states === seen.states && fp.statements === seen.statements) return;
    await flush();
    const loaded = await target.load();
    if (target !== open || !base) return;
    seen = { ...fp, todo: seen.todo };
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
// The sync server (lib/syncer.ts). A run copies changes both ways between the data folder and the
// server; then pull() above takes in what arrived, as if another computer had saved to the folder.
// ---------------------------------------------------------------------------

let syncer: Syncer | null = null;
let syncing: Promise<void> | null = null;
let again = false;
let soon: ReturnType<typeof setTimeout> | null = null;

async function makeSyncer(code: string): Promise<Syncer> {
  const p = parsePairing(code);
  const vaultId = (await sha256Hex(`${p.url}\n${p.token}`)).slice(0, 16);
  return new Syncer(platform.files, new HttpRemote(p.url, p.token), await Vault.open(p.key), platform.config.device!, vaultId);
}

const setSync = (patch: Partial<ReturnType<typeof useStore.getState>['sync']>) => useStore.setState((s) => ({ sync: { ...s.sync, ...patch } }));

async function startSync() {
  const code = platform.config.sync?.code;
  if (!code) return;
  try {
    syncer = await makeSyncer(code);
    setSync({ status: 'ok', server: new URL(parsePairing(code).url).host });
  } catch (e) {
    setSync({ status: 'error', error: (e as Error).message });
    return;
  }
  syncTimers();
}

let timersOn = false;
function syncTimers() {
  if (timersOn) return;
  timersOn = true;
  setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow();
  }, 30_000);
  window.addEventListener('focus', () => void syncNow());
}

/** Syncs a few seconds after a save, so a burst of edits goes up as one. */
function syncSoon() {
  if (!syncer) return;
  if (soon) clearTimeout(soon);
  soon = setTimeout(() => void syncNow(), 3000);
}

/** Runs a sync now (or right after the one already running). */
export function syncNow(): Promise<void> {
  if (!syncer) return Promise.resolve();
  if (syncing) {
    again = true;
    return syncing;
  }
  syncing = (async () => {
    do {
      again = false;
      await runSync();
    } while (again);
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

async function runSync() {
  const run = syncer;
  if (!run) return;
  setSync({ status: 'syncing' });
  try {
    await flush();
    const r = await run.run();
    if (run !== syncer) return;
    const before = useStore.getState().sync.status;
    setSync({ status: 'ok', at: Date.now(), error: null });
    if (before === 'error') toast({ tone: 'success', message: 'Syncing again', timeout: 2000 });
    for (const name of r.conflicts) toast({ tone: 'warn', message: `${name} was changed on two computers. Both versions are kept; remove the one you don't want.`, timeout: 8000 });
    if (r.downloaded) await arrived();
  } catch (e) {
    if (run !== syncer) return;
    console.warn('Sync failed', e);
    const was = useStore.getState().sync;
    setSync({ status: 'error', error: (e as Error).message });
    if (was.status !== 'error') toast({ tone: 'warn', message: `Sync stopped: ${(e as Error).message}. Your changes are saved on this computer.`, timeout: 6000 });
  }
}

/** Files came down from the server: new budgets, or changes to the open one. */
async function arrived() {
  await refreshBudgetList();
  const s = useStore.getState();
  if (!s.budgetId && s.budgets.length) {
    await openBudget(s.budgets[0].id);
    toast({ tone: 'success', message: `Opened ${s.budgets[0].name} from the sync server`, timeout: 3000 });
  } else await pull();
}

/** Pairings made for invites in this session, so a retry after a dropped reply reuses the same token. */
const invited = new Map<string, string>();

/** Turns an invite into this computer's own pairing code: a new token and key, and a vault for them on the server. */
async function redeem(code: string): Promise<string> {
  const invite = parseInvite(code);
  let pairing = invited.get(invite.id);
  if (!pairing) {
    pairing = formatPairing(newPairing(invite.url));
    invited.set(invite.id, pairing);
  }
  await redeemInvite(invite, await sha256Hex(parsePairing(pairing).token));
  return pairing;
}

/**
 * Starts syncing, from a pairing code or an invite (which becomes a pairing code first). Checks the
 * code first; throws with a message if it's no good.
 */
export async function joinSync(input: string): Promise<void> {
  const fromInvite = isInvite(input);
  const code = fromInvite ? await redeem(input) : input.trim();
  // The invite is used up now, so keep its pairing code even if the first sync below fails.
  if (fromInvite) await platform.setConfig({ sync: { code } });
  const next = await makeSyncer(code);
  await flush();
  try {
    await next.run(); // proves the server, the token and the key before anything is kept
  } catch (e) {
    // From an invite the vault is ours already: keep trying in the background instead of giving up.
    if (fromInvite) {
      syncer = next;
      setSync({ status: 'error', server: new URL(parsePairing(code).url).host, error: (e as Error).message });
      syncTimers();
    }
    throw e;
  }
  await platform.setConfig({ sync: { code } });
  syncer = next;
  setSync({ status: 'ok', server: new URL(parsePairing(code).url).host, at: Date.now(), error: null });
  syncTimers();
  await arrived();
}

/** Stops syncing. This computer keeps all its files. */
export async function leaveSync(): Promise<void> {
  syncer = null;
  await platform.setConfig({ sync: null });
  await platform.files.remove(MANIFEST);
  setSync({ status: 'off', server: null, at: 0, error: null });
}

export const pairingCode = (): string | null => platform.config.sync?.code ?? null;

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

// The month last viewed in each budget, kept per computer so a relaunch returns to it.
const MONTH_KEY = (id: string) => `penny.month.${id}`;

function savedMonth(id: string): Month | null {
  try {
    const m = localStorage.getItem(MONTH_KEY(id));
    return m && /^\d{4}-\d{2}$/.test(m) ? m : null;
  } catch {
    return null;
  }
}

useStore.subscribe((s, prev) => {
  if (s.ui.month === prev.ui.month || !s.budgetId || !s.loaded) return;
  try {
    localStorage.setItem(MONTH_KEY(s.budgetId), s.ui.month);
  } catch {
    /* storage unavailable: nothing to remember */
  }
});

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
  const todo = await b.readTodo();
  todoBase = todo;
  // The microphone always starts off, whatever it was when the app last closed.
  const v = base.state.settings.voice;
  const opened = v.enabled ? { ...base.state, settings: { ...base.state.settings, voice: { ...v, enabled: false } } } : base.state;
  last = opened; // loading isn't a change to save
  useStore.setState((s) => ({
    state: opened,
    statements: loaded.statements,
    todo,
    budgetId: id,
    readOnly: loaded.newerBy,
    devices: loaded.devices,
    loaded: true,
    setup: false,
    history: [],
    future: [],
    ui: { ...s.ui, focusId: null, skipped: {}, modal: null },
  }));
  const month = savedMonth(id) ?? openingMonth();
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
  if (platform.testData) document.title = `TEST DATA · ${document.title}`;
  if (!platform.config.device) await platform.setConfig({ device: newDeviceId(platform.host) });
  folder = new DataFolder(platform.files, platform.config.device!, APP_VERSION);
  useStore.setState({ budgets: await folder.listBudgets(), platform: { kind: platform.kind, dataDir: platform.dataDir, device: platform.config.device! } });
  startSaving();
  startPulling();
  await startSync();
  watchForUpdates();
  const budgets = useStore.getState().budgets;
  const lastOpened = platform.config.lastOpened;
  const id = lastOpened && budgets.some((b) => b.id === lastOpened) ? lastOpened : budgets[0]?.id;
  if (id) await openBudget(id);
  else useStore.setState({ loaded: true, setup: true });
  void syncNow();
}

export function budgetDir(): string {
  return platform.kind === 'browser' ? 'this browser' : `${platform.dataDir}/budgets/${open?.id ?? ''}`;
}
