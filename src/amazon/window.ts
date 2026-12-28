// The Amazon window of the desktop app: the user signs in to Amazon there, and reader.js reads the
// charges and orders in it. Rust (src-tauri/src/lib.rs) opens it and runs scripts in it; the window
// itself cannot call any of the app's commands.
import reader from './reader.js?raw';
import type { RawOrder } from '../lib/amazon';

interface Job<T> {
  progress: string;
  done: boolean;
  result: T | null;
  error: string | null;
}

/** The Transactions page is open (signed in), or Amazon shows something else (a sign-in form). */
type Probe = { ready: boolean };

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return (await import('@tauri-apps/api/core')).invoke<T>(cmd, args);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs an expression in the Amazon window. Null while a page is loading or it's not on Amazon. */
async function run<T>(expression: string): Promise<T | null> {
  const text = await invoke<string | null>('amazon_eval', { script: `JSON.stringify(${expression})` });
  let v: unknown = text;
  // The webview encodes the returned string once more.
  for (let i = 0; i < 2 && typeof v === 'string' && v; i++) v = JSON.parse(v);
  return (v || null) as T | null;
}

/** Opens the window with an account's own cookies (an id from lib/amazonAccounts.ts). */
export const openAmazon = (account: string) => invoke<void>('amazon_open', { account });
/** Deletes an account's cookies from this computer. */
export const forgetAmazon = (account: string) => invoke<void>('amazon_forget', { account });
export const closeAmazon = () => invoke<void>('amazon_close');

const PROBE = `{ ready: location.pathname.startsWith('/cpe/yourpayments/transactions') && document.readyState === 'complete' }`;

/** Waits for the user to sign in. Throws when the window is closed. */
export async function waitForTransactions(signal: AbortSignal): Promise<void> {
  for (;;) {
    signal.throwIfAborted();
    if ((await run<Probe>(PROBE))?.ready) return;
    await sleep(800);
  }
}

async function job<T>(kind: 'charges' | 'orders', arg: unknown, signal: AbortSignal, onProgress: (p: string) => void): Promise<T> {
  await run(`(() => { ${reader}; window.__pennyReader.start(${JSON.stringify(kind)}, ${JSON.stringify(arg)}); return {}; })()`);
  let lost = 0;
  for (;;) {
    await sleep(500);
    signal.throwIfAborted();
    const j = await run<Job<T>>('(window.__pennyReader && window.__pennyReader.job) || null');
    if (!j) {
      // The page was reloaded or left: the job went with it.
      if (++lost > 6) throw new Error('The Amazon page changed while it was being read. Try again.');
      continue;
    }
    lost = 0;
    if (j.error) throw new Error(j.error);
    if (j.done) return j.result as T;
    onProgress(j.progress);
  }
}

/** The Transactions page's texts, back to a date. */
export const readCharges = (since: string, signal: AbortSignal, onProgress: (p: string) => void) => job<string[]>('charges', since, signal, onProgress);

export const readOrders = (ids: string[], signal: AbortSignal, onProgress: (p: string) => void) => job<RawOrder[]>('orders', ids, signal, onProgress);
