import { useStore } from '../store';
import { flush, APP_VERSION } from '../budgets';
import { checkForUpdate, installUpdate, useUpdate } from '../lib/updates';

/** Settings: where the data lives, and which computers share it. */
export function DataFolderPanel() {
  const platform = useStore((s) => s.platform);
  const devices = useStore((s) => s.devices);
  if (!platform || platform.kind === 'browser') return null;
  const others = devices.filter((d) => d !== platform.device);
  return (
    <section>
      <h3>Data folder</h3>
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
