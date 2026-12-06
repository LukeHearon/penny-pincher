import { useState } from 'react';
import { useStore } from '../store';
import { flush, useDataFolder, APP_VERSION } from '../budgets';
import { checkForUpdate, installUpdate, useUpdate } from '../lib/updates';
import { tell } from '../lib/dialogs';

/** Settings: where the data lives, and who else shares it. */
export function DataFolderPanel() {
  const platform = useStore((s) => s.platform);
  const devices = useStore((s) => s.devices);
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  if (!platform || platform.kind === 'browser') return null;
  const others = devices.filter((d) => d !== platform.device);

  const choose = async (dir: string | null) => {
    setBusy(true);
    try {
      await useDataFolder(dir);
    } catch (e) {
      await tell(`Couldn't use that folder: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const pick = async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    const dir = await invoke<string | null>('pick_folder');
    if (dir) await choose(dir);
  };

  return (
    <section>
      <h3>Data folder</h3>
      <p className="muted">
        To share budgets with another computer, put them in a folder that both computers sync, such as a shared Google Drive folder (set it to
        “Available offline”). Each computer saves its own copy there, and the app combines them, so you can both work without overwriting each
        other.
      </p>
      <div className="mono data-path">{platform.dataDir}</div>
      <p className="muted">
        This computer: <span className="mono">{platform.device}</span>
        {others.length ? (
          <>
            {' '}
            · Also saving here: <span className="mono">{others.join(', ')}</span>
          </>
        ) : null}
      </p>
      {platform.canMoveData ? (
        platform.kind === 'app' ? (
          <div className="row-gap">
            <button className="btn" disabled={busy} onClick={() => void pick()}>
              Choose folder…
            </button>
            <button className="btn" disabled={busy} onClick={() => void choose(null)}>
              Use the default folder
            </button>
          </div>
        ) : (
          <div className="row-gap">
            <input className="grow" placeholder="/Users/you/Library/CloudStorage/GoogleDrive-…/My Drive/Penny Pincher" value={path} onChange={(e) => setPath(e.target.value)} />
            <button className="btn" disabled={busy || !path.trim()} onClick={() => void choose(path.trim())}>
              Use folder
            </button>
            <button className="btn" disabled={busy} onClick={() => void choose(null)} data-tip="The data folder in the project">
              Default
            </button>
          </div>
        )
      ) : (
        <p className="muted">Set by PENNY_DATA_DIR.</p>
      )}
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
  // Always there, even empty: it holds the grid row between the header and the page.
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
