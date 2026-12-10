// The sync server (sync-server/sync.php) as seen by the app: a flat list of opaque files, each with
// an etag. A write names the etag it expects to replace, so two computers can't overwrite each other.

import type { Invite } from './vault';

export interface RemoteEntry {
  name: string;
  etag: string;
  size: number;
}

export type PutResult = { ok: true; etag: string } | { ok: false; etag: string | null };

export interface Remote {
  list(): Promise<RemoteEntry[]>;
  /** The file's bytes, or null when it's not there. */
  get(name: string): Promise<{ data: Uint8Array; etag: string } | null>;
  /** Stores a file if its etag is still `expect` (null: if there is no file yet). */
  put(name: string, data: Uint8Array, expect: string | null): Promise<PutResult>;
}

export class SyncServerError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export class HttpRemote implements Remote {
  constructor(
    private url: string,
    private token: string,
  ) {}

  private async call(query: string, init: RequestInit = {}): Promise<Response> {
    const sep = this.url.includes('?') ? '&' : '?';
    let res: Response;
    try {
      res = await fetch(`${this.url}${sep}${query}`, { ...init, cache: 'no-store', headers: { ...init.headers, 'X-Penny-Token': this.token } });
    } catch {
      throw new SyncServerError("Can't reach the sync server", 0);
    }
    if (res.ok || res.status === 404 || res.status === 412) return res;
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* not json */
    }
    throw new SyncServerError(res.status === 401 ? 'The sync server does not know this pairing code' : `Sync server: ${msg}`, res.status);
  }

  async list(): Promise<RemoteEntry[]> {
    const body = (await (await this.call('list')).json()) as { files: { n: string; e: string; s: number }[] };
    return body.files.map((f) => ({ name: f.n, etag: f.e, size: f.s }));
  }

  async get(name: string) {
    const res = await this.call(`get=${name}`);
    if (res.status === 404) return null;
    return { data: new Uint8Array(await res.arrayBuffer()), etag: (res.headers.get('etag') ?? '').replace(/"/g, '') };
  }

  async put(name: string, data: Uint8Array, expect: string | null): Promise<PutResult> {
    const res = await this.call(`put=${name}`, {
      method: 'PUT',
      body: data as BodyInit,
      headers: { 'X-Penny-Match': expect ?? 'new', 'Content-Type': 'application/octet-stream' },
    });
    const body = (await res.json()) as { e: string | null };
    return res.status === 412 ? { ok: false, etag: body.e } : { ok: true, etag: body.e! };
  }
}

/**
 * Uses up an invite: the server makes a vault that `tokenHash` (sha256 hex of a new token) lets in.
 * Asking again with the same invite and hash is fine, so a dropped reply can be retried.
 */
export async function redeemInvite(invite: Invite, tokenHash: string): Promise<void> {
  const sep = invite.url.includes('?') ? '&' : '?';
  let res: Response;
  try {
    res = await fetch(`${invite.url}${sep}join`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ l: invite.label, i: invite.id, e: invite.expires, s: invite.sig, h: tokenHash }),
    });
  } catch {
    throw new SyncServerError("Can't reach the sync server", 0);
  }
  if (res.ok) return;
  let msg = `${res.status} ${res.statusText}`;
  try {
    msg = (await res.json()).error ?? msg;
  } catch {
    /* not json */
  }
  const plain: Record<number, string> = {
    403: 'The sync server did not accept this invite. Ask for a new one.',
    409: 'This invite was already used. Ask for a new one, or for the pairing code from a computer that joined with it.',
    410: 'This invite has expired. Ask for a new one.',
    503: 'This sync server does not take invites yet.',
  };
  throw new SyncServerError(plain[res.status] ?? `Sync server: ${msg}`, res.status);
}

/** The server's behavior in memory, for tests. */
export class MemoryRemote implements Remote {
  files = new Map<string, { data: Uint8Array; etag: string }>();
  private n = 0;
  async list() {
    return [...this.files].map(([name, f]) => ({ name, etag: f.etag, size: f.data.length }));
  }
  async get(name: string) {
    return this.files.get(name) ?? null;
  }
  async put(name: string, data: Uint8Array, expect: string | null): Promise<PutResult> {
    const cur = this.files.get(name)?.etag ?? null;
    if (cur !== expect) return { ok: false, etag: cur };
    const etag = `e${++this.n}`;
    this.files.set(name, { data, etag });
    return { ok: true, etag };
  }
}
