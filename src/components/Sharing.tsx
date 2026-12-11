import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { flush, getPlatform, joinSync, leaveSync, pairingCode, syncNow, APP_VERSION } from '../budgets';
import { checkForUpdate, installUpdate, useUpdate } from '../lib/updates';
import { ask } from '../lib/dialogs';

/** Pasting an invite or a pairing code to start syncing: in Settings, and on the first-run screen. */
export function JoinSync({ onJoined }: { onJoined?: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      await joinSync(code);
      setCode('');
      setJoined(true);
      onJoined?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="row-gap">
        <input className="grow mono" placeholder="penny-invite:… or penny-sync:…" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && code.trim() && void join()} />
        <button className="btn primary" disabled={busy || !code.trim()} onClick={() => void join()}>
          {busy ? 'Connecting…' : 'Join'}
        </button>
      </div>
      {error && <p className="bad">{error}</p>}
      {joined && !error && <p className="muted">Connected. Budgets on this computer now sync, including ones you make from here on.</p>}
    </>
  );
}

function ago(ms: number, now: number): string {
  const s = Math.round((now - ms) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(ms).toLocaleString();
}

/** Settings: sharing budgets with other computers through the sync server. */
export function SyncPanel() {
  const platform = useStore((s) => s.platform);
  const devices = useStore((s) => s.devices);
  const sync = useStore((s) => s.sync);
  const [shown, setShown] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  if (!platform) return null;
  const others = devices.filter((d) => d !== platform.device);

  const leave = async () => {
    if (!(await ask('Stop syncing on this computer? Its budgets stay here, and the other computers keep their copies. You can join again with the pairing code.'))) return;
    await leaveSync();
    setShown(false);
  };

  return (
    <section>
      <h3>Sync</h3>
      {sync.status === 'off' ? (
        <>
          <p className="muted">
            To share budgets with another computer, paste an invite from whoever runs your sync server, or the pairing code from a computer
            that already syncs. Every computer keeps its own copy and works offline; the server only passes encrypted copies between them,
            and only your computers have the key. docs/sync-server.md in the source code says how to set up a server.
          </p>
          <JoinSync />
        </>
      ) : (
        <>
          <p>
            {sync.status === 'error' ? (
              <span className="bad">Not syncing: {sync.error}</span>
            ) : sync.status === 'syncing' ? (
              'Syncing…'
            ) : (
              <>Synced {sync.at ? ago(sync.at, now) : 'not yet'}</>
            )}
            <span className="muted"> · {sync.server}</span>
          </p>
          <p className="muted">
            This computer: <span className="mono">{platform.device}</span>
            {others.length ? (
              <>
                {' '}
                · Also in this budget: <span className="mono">{others.join(', ')}</span>
              </>
            ) : null}
          </p>
          <div className="row-gap">
            <button className="btn" disabled={sync.status === 'syncing'} onClick={() => void syncNow()}>
              Sync now
            </button>
            <button className="btn" onClick={() => setShown((v) => !v)}>
              {shown ? 'Hide pairing code' : 'Add a computer…'}
            </button>
            <button className="btn" onClick={() => void leave()}>
              Stop syncing
            </button>
          </div>
          {shown && (
            <>
              <p className="muted">
                Paste this code into Settings → Sync on the other computer (or on its first screen). Anyone with it can read and change your
                budgets, so send it only through a private channel.
              </p>
              <textarea className="mono pairing-code" readOnly rows={3} value={pairingCode() ?? ''} onFocus={(e) => e.target.select()} />
              <div className="row-gap">
                <button className="btn" onClick={() => void navigator.clipboard.writeText(pairingCode() ?? '')}>
                  Copy
                </button>
              </div>
            </>
          )}
        </>
      )}
      {platform.kind !== 'browser' && <div className="mono data-path muted">{platform.dataDir}</div>}
    </section>
  );
}

/** Settings: the app's version and its updates (desktop app only). */
export function UpdatePanel() {
  const kind = useStore((s) => s.platform?.kind);
  const { available, checking, installing, error, checkedAt } = useUpdate();
  if (kind !== 'app') return null;
  return (
    <section>
      <h3>Updates</h3>
      <div className="row-gap">
        <span>Penny Pincher {APP_VERSION}</span>
        {available ? (
          <button className="btn primary" disabled={installing} onClick={() => void installUpdate(flush)}>
            {installing ? 'Installing…' : `Update to ${available.version}`}
          </button>
        ) : (
          <button className="btn" disabled={checking} onClick={() => void checkForUpdate()}>
            {checking ? 'Checking…' : 'Check for updates'}
          </button>
        )}
        {!available && checkedAt > 0 && !checking && !error && <span className="muted">Up to date</span>}
      </div>
      {error && <p className="bad">{error}</p>}
    </section>
  );
}

/** A strip under the header: an update is ready, or the budget is read-only until this app updates. */
export function UpdateBanner() {
  const readOnly = useStore((s) => s.readOnly);
  const { available, installing } = useUpdate();
  const testDir = getPlatform()?.testData ? getPlatform().dataDir : null;
  // Always there, even empty: it holds the grid row between the header and the page.
  if (testDir) {
    // A server started on a test folder: say so, so nobody types real work into a copy.
    return (
      <div className="update-banner warn">
        <span>Test data in {testDir}. Changes here don't reach your real budgets.</span>
      </div>
    );
  }
  if (!readOnly && !available) return <div />;
  return (
    <div className={`update-banner ${readOnly ? 'warn' : ''}`}>
      <span>
        {readOnly
          ? `Another computer saved this budget with ${readOnly} of Penny Pincher. Update to make changes; until then nothing is saved.`
          : `Penny Pincher ${available!.version} is ready.`}
      </span>
      {available && (
        <button className="btn small primary" disabled={installing} onClick={() => void installUpdate(flush)}>
          {installing ? 'Installing…' : 'Update and restart'}
        </button>
      )}
    </div>
  );
}
