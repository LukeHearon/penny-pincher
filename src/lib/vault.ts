// The encryption for sync (see syncer.ts). The pairing code holds the server's address, the token
// that lets a computer in, and the key. The key never leaves the computers: every file is encrypted
// with AES-GCM before upload, and its remote name is a keyed hash of its path, so the server sees
// neither the budget nor the file names.

export interface Pairing {
  /** The sync server's address (sync.php). */
  url: string;
  /** Lets a computer read and write the vault. The server keeps only its hash. */
  token: string;
  /** 32 random bytes, base64url. Encrypts the files. */
  key: string;
}

const PREFIX = 'penny-sync:';

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const randomSecret = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

export function newPairing(url: string): Pairing {
  return { url, token: randomSecret(), key: randomSecret() };
}

export function formatPairing(p: Pairing): string {
  return PREFIX + b64url(new TextEncoder().encode(JSON.stringify({ u: p.url, t: p.token, k: p.key })));
}

/** Reads a pairing code, or throws with a message for the person who pasted it. */
export function parsePairing(code: string): Pairing {
  const raw = code.replace(/\s+/g, '');
  if (!raw.startsWith(PREFIX)) throw new Error('That is not a Penny Pincher pairing code.');
  let o: { u?: unknown; t?: unknown; k?: unknown };
  try {
    o = JSON.parse(new TextDecoder().decode(fromB64url(raw.slice(PREFIX.length))));
  } catch {
    throw new Error('The pairing code is incomplete. Copy all of it.');
  }
  if (typeof o.u !== 'string' || typeof o.t !== 'string' || typeof o.k !== 'string') throw new Error('The pairing code is incomplete. Copy all of it.');
  let url: URL;
  try {
    url = new URL(o.u);
  } catch {
    throw new Error('The pairing code has a bad server address.');
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('The sync server must use https.');
  if (fromB64url(o.k).length !== 32) throw new Error('The pairing code has a bad key.');
  return { url: o.u, token: o.t, key: o.k };
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** What one remote file holds: a path in the data folder and its text, or a note that it was deleted. */
export interface Sealed {
  path: string;
  text: string | null;
}

const VERSION = 1;

/** The keys for one pairing: one names files, the other encrypts them. */
export class Vault {
  private constructor(
    private nameKey: CryptoKey,
    private dataKey: CryptoKey,
  ) {}

  static async open(key: string): Promise<Vault> {
    const master = await crypto.subtle.importKey('raw', fromB64url(key), 'HKDF', false, ['deriveKey']);
    const derive = (info: string, alg: HmacImportParams | AesKeyGenParams, use: KeyUsage[]) =>
      crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode(info) }, master, alg, false, use);
    return new Vault(
      await derive('penny names', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']),
      await derive('penny files', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']),
    );
  }

  /** A path's name on the server: 64 hex characters that say nothing without the key. */
  async nameOf(path: string): Promise<string> {
    const sig = await crypto.subtle.sign('HMAC', this.nameKey, new TextEncoder().encode(path));
    return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async seal(name: string, s: Sealed): Promise<Uint8Array> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(s.text === null ? { p: s.path, x: 1 } : { p: s.path, t: s.text }));
    // The name is bound in, so a file can't be passed off under another file's name.
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) }, this.dataKey, plain));
    const out = new Uint8Array(1 + iv.length + ct.length);
    out[0] = VERSION;
    out.set(iv, 1);
    out.set(ct, 1 + iv.length);
    return out;
  }

  /** Decrypts a remote file. Throws if it was made with another key, or changed on the way. */
  async open(name: string, data: Uint8Array): Promise<Sealed> {
    if (data[0] !== VERSION || data.length < 1 + 12 + 16) throw new Error('Unknown file format on the sync server');
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(1, 13), additionalData: new TextEncoder().encode(name) }, this.dataKey, data.slice(13));
    } catch {
      throw new Error('A file on the sync server could not be decrypted. The pairing code may be for another vault.');
    }
    const o = JSON.parse(new TextDecoder().decode(plain)) as { p: string; t?: string; x?: 1 };
    if (o.p === undefined || (await this.nameOf(o.p)) !== name) throw new Error('A file on the sync server is under the wrong name');
    return { path: o.p, text: o.x ? null : (o.t ?? '') };
  }
}
