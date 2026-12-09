// Sharing one budget between computers through a synced folder (Google Drive, Dropbox...).
//
// Each computer writes only its own state file (state.<device>.json), so the sync service never
// sees two writers on one file. The file holds the whole budget as that computer last saw it, plus
// a clock: the time each item last changed. Loading reads every computer's file and keeps, item by
// item, the newest version. An item is one bin, one transaction's assignment, one budget amount
// for one month, and so on, so edits to different items always combine. A deleted item keeps its
// clock entry (with no value), so an older copy elsewhere can't bring it back.
//
// Times come from a hybrid clock: never less than one past the newest time this computer has seen,
// so a change made after seeing someone else's change always wins over it, even if the clocks of
// the two computers disagree a little.
import type { AppState } from './types';
import { normalizeState } from './defaults';

/** The newest state format this app understands. Files written in a newer one make it read-only. */
export const FORMAT_VERSION = 3;

/** Lists of things with an `id`: merged per item. */
const LISTS = ['income', 'cards', 'groups', 'bins', 'rules', 'formats', 'manual', 'recurring', 'notes'] as const;
/** Maps: merged per key. */
const MAPS = ['files', 'meta', 'splits', 'rollover'] as const;
/** Maps of maps: merged per inner key (budgets: bin -> month -> amount). */
const DEEP = ['budgets'] as const;
/** Lists of strings: merged per string. */
const SETS = ['noRuleOffer'] as const;
/**
 * Kept by each computer for itself, never merged: preferences like voice and sport mode, and where
 * the bins stand on the board (each screen has its own room for them).
 */
const LOCAL = ['settings', 'layout', 'version', 'sync'] as const;

/** time per item, nested the same way as the item's path (clock.meta[txnId], clock.budgets[bin][month]). */
export type Clock = { [k: string]: number | Clock };

export interface SyncInfo {
  device: string;
  /** When the file was written (ms). */
  saved: number;
  /** App version that wrote it. */
  app?: string;
  clock: Clock;
}

/** One computer's copy: a state and the clock of its items. */
export interface Replica {
  state: AppState;
  clock: Clock;
}

type Path = string[];
interface Item {
  path: Path;
  value: unknown;
}
const SEP = '\u0001';
const keyOf = (path: Path) => path.join(SEP);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Every mergeable item of a state, by path key. */
export function items(state: AppState): Map<string, Item> {
  const out = new Map<string, Item>();
  const put = (path: Path, value: unknown) => {
    if (value !== undefined) out.set(keyOf(path), { path, value });
  };
  const s = state as unknown as Record<string, unknown>;
  for (const k of Object.keys(s)) {
    const v = s[k];
    if ((LOCAL as readonly string[]).includes(k)) continue;
    if ((LISTS as readonly string[]).includes(k) && Array.isArray(v)) {
      const ids: string[] = [];
      for (const el of v as { id?: unknown }[]) {
        const id = isObj(el) && typeof el.id === 'string' ? el.id : null;
        if (id === null) continue;
        if (!ids.includes(id)) ids.push(id);
        put([k, id], el);
      }
      put(['order', k], ids);
    } else if ((MAPS as readonly string[]).includes(k) && isObj(v)) {
      for (const id of Object.keys(v)) put([k, id], v[id]);
    } else if ((DEEP as readonly string[]).includes(k) && isObj(v)) {
      for (const a of Object.keys(v)) {
        const inner = v[a];
        if (isObj(inner)) for (const b of Object.keys(inner)) put([k, a, b], inner[b]);
      }
    } else if ((SETS as readonly string[]).includes(k) && Array.isArray(v)) {
      for (const x of v) if (typeof x === 'string') put([k, x], true);
    } else {
      put([k], v);
    }
  }
  return out;
}

/** Builds a state back from items. `local` supplies the parts that aren't merged (settings, layout). */
export function fromItems(all: Iterable<Item>, local: AppState): AppState {
  const s: Record<string, unknown> = {};
  const lists: Record<string, Map<string, unknown>> = {};
  const orders: Record<string, string[]> = {};
  for (const { path, value } of all) {
    const [k, a, b] = path;
    if (k === 'order' && path.length === 2) {
      if (Array.isArray(value)) orders[a] = value as string[];
    } else if ((LISTS as readonly string[]).includes(k) && path.length === 2) {
      (lists[k] ??= new Map()).set(a, value);
    } else if ((MAPS as readonly string[]).includes(k) && path.length === 2) {
      ((s[k] ??= {}) as Record<string, unknown>)[a] = value;
    } else if ((DEEP as readonly string[]).includes(k) && path.length === 3) {
      const outer = (s[k] ??= {}) as Record<string, Record<string, unknown>>;
      (outer[a] ??= {})[b] = value;
    } else if ((SETS as readonly string[]).includes(k) && path.length === 2) {
      ((s[k] ??= []) as string[]).push(a);
    } else if (path.length === 1) {
      s[k] = value;
    }
  }
  for (const k of LISTS) {
    const byId = lists[k] ?? new Map<string, unknown>();
    const order = (orders[k] ?? []).filter((id) => byId.has(id));
    const seen = new Set(order);
    for (const id of byId.keys()) if (!seen.has(id)) order.push(id);
    s[k] = order.map((id) => byId.get(id));
  }
  for (const k of [...MAPS, ...DEEP]) s[k] ??= {};
  for (const k of SETS) s[k] = ((s[k] ?? []) as string[]).sort();
  return normalizeState({ ...s, version: FORMAT_VERSION, settings: local.settings, layout: local.layout });
}

function clockItems(clock: Clock): Map<string, { path: Path; t: number }> {
  const out = new Map<string, { path: Path; t: number }>();
  const walk = (c: Clock, path: Path) => {
    for (const k of Object.keys(c)) {
      const v = c[k];
      if (typeof v === 'number') out.set(keyOf([...path, k]), { path: [...path, k], t: v });
      else if (isObj(v)) walk(v as Clock, [...path, k]);
    }
  };
  if (isObj(clock)) walk(clock, []);
  return out;
}

function setClock(clock: Clock, path: Path, t: number) {
  let c = clock;
  for (let i = 0; i < path.length - 1; i++) {
    const next = has(c, path[i]) ? c[path[i]] : undefined;
    if (!isObj(next)) c[path[i]] = {};
    c = c[path[i]] as Clock;
  }
  c[path[path.length - 1]] = t;
}

export function newestTime(clock: Clock): number {
  let max = 0;
  for (const { t } of clockItems(clock).values()) if (t > max) max = t;
  return max;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Merges every computer's copy: for each item the copy with the newest time wins (a deletion is a
 * win with no value). The first replica is this computer's own; its settings are kept.
 */
export function merge(replicas: Replica[]): Replica {
  if (!replicas.length) throw new Error('Nothing to merge');
  const best = new Map<string, { path: Path; t: number; present: boolean; value: unknown; tie: string }>();
  for (const r of replicas) {
    const its = items(r.state);
    const clocks = clockItems(r.clock);
    const keys = new Set([...its.keys(), ...clocks.keys()]);
    for (const k of keys) {
      const it = its.get(k);
      const c = clocks.get(k);
      const t = c?.t ?? 0;
      if (!it && !t) continue; // neither has it nor deleted it: no opinion
      const cand = { path: it?.path ?? c!.path, t, present: !!it, value: it?.value, tie: it ? JSON.stringify(it.value) : '' };
      const cur = best.get(k);
      if (!cur || cand.t > cur.t || (cand.t === cur.t && cand.tie > cur.tie)) best.set(k, cand);
    }
  }
  const clock: Clock = {};
  const kept: Item[] = [];
  for (const b of best.values()) {
    if (b.t) setClock(clock, b.path, b.t);
    if (b.present) kept.push({ path: b.path, value: b.value });
  }
  return { state: fromItems(kept, replicas[0].state), clock };
}

/**
 * Records a local change: every item that differs between `before` and `after` gets a new time.
 * Returns the new clock and the newest time used.
 */
export function stamp(before: AppState, after: AppState, clock: Clock, lastTime: number, now = Date.now()): { clock: Clock; lastTime: number; changed: number } {
  const a = items(before);
  const b = items(after);
  const next: Clock = structuredClone(clock);
  let t = lastTime;
  let changed = 0;
  const tick = () => (t = Math.max(now, t + 1));
  for (const [k, it] of b) {
    const old = a.get(k);
    if (!old || !same(old.value, it.value)) {
      setClock(next, it.path, tick());
      changed++;
    }
  }
  for (const [k, it] of a) {
    if (!b.has(k)) {
      setClock(next, it.path, tick());
      changed++;
    }
  }
  return { clock: next, lastTime: t, changed };
}

/** The items that differ between two states: path key -> new item, or null when removed. */
export function diff(before: AppState, after: AppState): Map<string, Item | null> {
  const a = items(before);
  const b = items(after);
  const out = new Map<string, Item | null>();
  for (const [k, it] of b) {
    const old = a.get(k);
    if (!old || !same(old.value, it.value)) out.set(k, it);
  }
  for (const k of a.keys()) if (!b.has(k)) out.set(k, null);
  return out;
}

/** Applies a diff to another state (used to carry someone else's changes into the undo history). */
export function applyDiff(state: AppState, changes: Map<string, Item | null>): AppState {
  if (!changes.size) return state;
  const its = items(state);
  for (const [k, it] of changes) {
    if (it) its.set(k, it);
    else its.delete(k);
  }
  return fromItems(its.values(), state);
}

/** Reads one state file. `version` is the format it was written in. */
export function parseStateFile(text: string): { raw: Record<string, unknown>; version: number; sync: SyncInfo | null } {
  const raw = JSON.parse(text);
  if (!isObj(raw)) throw new Error('Not a state file');
  const version = typeof raw.version === 'number' ? raw.version : 2;
  const s = raw.sync;
  const sync = isObj(s) && typeof s.device === 'string' ? ({ device: s.device, saved: Number(s.saved) || 0, app: typeof s.app === 'string' ? s.app : undefined, clock: isObj(s.clock) ? (s.clock as Clock) : {} } as SyncInfo) : null;
  return { raw, version, sync };
}

export function stateFileText(state: AppState, sync: SyncInfo): string {
  return JSON.stringify({ ...state, sync }, null, 1);
}
