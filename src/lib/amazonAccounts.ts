// The Amazon accounts named on this computer. Each has its own cookies in the desktop app, so their
// sign-ins stay side by side. Only the names and ids are kept here (config.json, never synced).

export interface AmazonAccount {
  /** 32 hex digits naming the account's own browser storage, or DEFAULT_ACCOUNT. */
  id: string;
  name: string;
}

export interface AmazonAccounts {
  list: AmazonAccount[];
  /** The account used last. */
  last?: string;
}

/** The app's own browser storage, where sign-ins were kept before accounts had names. */
export const DEFAULT_ACCOUNT = 'default';

const validId = (id: unknown): id is string => typeof id === 'string' && (id === DEFAULT_ACCOUNT || /^[0-9a-f]{32}$/.test(id));

/** The saved accounts, without broken entries. Never saved before: one account, for the sign-in there may already be. */
export function readAccounts(saved: unknown): AmazonAccounts {
  const raw = saved as Partial<AmazonAccounts> | null | undefined;
  if (!raw || !Array.isArray(raw.list)) return { list: [{ id: DEFAULT_ACCOUNT, name: 'My account' }], last: DEFAULT_ACCOUNT };
  const list = raw.list.filter((a, i, all) => validId(a?.id) && typeof a.name === 'string' && all.findIndex((b) => b?.id === a.id) === i);
  return { list, last: list.some((a) => a.id === raw.last) ? raw.last : list[0]?.id };
}

export function newAccountId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Why a name can't be used, or null. `id` is the account being renamed. */
export function nameProblem(a: AmazonAccounts, name: string, id?: string): string | null {
  const n = name.trim().toLowerCase();
  if (!n) return 'Type a name.';
  return a.list.some((x) => x.id !== id && x.name.toLowerCase() === n) ? 'Another account has this name.' : null;
}

/** Adds the account, or renames it, and selects it. */
export function putAccount(a: AmazonAccounts, id: string, name: string): AmazonAccounts {
  const account = { id, name: name.trim() };
  const known = a.list.some((x) => x.id === id);
  return { list: known ? a.list.map((x) => (x.id === id ? account : x)) : [...a.list, account], last: id };
}

export function dropAccount(a: AmazonAccounts, id: string): AmazonAccounts {
  const list = a.list.filter((x) => x.id !== id);
  return { list, last: a.last === id ? list[0]?.id : a.last };
}
