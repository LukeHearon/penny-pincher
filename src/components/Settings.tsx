import { useRef } from 'react';
import { useStore, closeModal, getState } from '../store';
import { restoreBackup, setSettings } from '../actions';
import { downloadFile } from '../lib/backend';
import { ask, tell } from '../lib/dialogs';
import { normalizeState } from '../lib/defaults';
import { todayISO } from '../lib/dates';
import { HIT, paperHit } from '../lib/sound';
import type { AppState } from '../lib/types';

// Sections of the Backup & settings dialog. The guide embeds them too (components/guide/LiveControls.tsx).

export function BehaviorSettings() {
  const settings = useStore((s) => s.state.settings);
  return (
    <section>
      <h3>Behavior</h3>
      <label className="check">
        <input type="checkbox" checked={settings.historySuggestions} onChange={(e) => setSettings({ historySuggestions: e.target.checked })} />
        Suggest bins from where you've put the same vendor before
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.offerRules} onChange={(e) => setSettings({ offerRules: e.target.checked })} />
        Offer a vendor rule (it suggests a bin; it never files) after the same vendor goes into the same bin twice
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.autoIgnorePayments} onChange={(e) => setSettings({ autoIgnorePayments: e.target.checked })} />
        Put card payments in the trash, on card and bank statements
      </label>
      <div className="row-gap">
        <label className="check">
          <input type="checkbox" checked={settings.sounds} onChange={(e) => setSettings({ sounds: e.target.checked })} />
          Sounds for throws, switches and undo
        </label>
        <label data-tip="Plays a sample as you drag">
          Volume {Math.round(settings.soundVolume * 100)}%{' '}
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.soundVolume}
            disabled={!settings.sounds}
            onChange={(e) => {
              setSettings({ soundVolume: Number(e.target.value) });
              paperHit(HIT.full * 0.8, 2500, 'tote', 0.3);
            }}
          />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={settings.queueOrder === 'newest'} onChange={(e) => setSettings({ queueOrder: e.target.checked ? 'newest' : 'oldest' })} />
        Newest transactions first in the queue
      </label>
    </section>
  );
}

export function BackupSettings() {
  const statements = useStore((s) => s.statements);
  const onDisk = useStore((s) => s.platform?.kind !== 'browser');
  const restoreRef = useRef<HTMLInputElement>(null);

  const exportAll = () => {
    const payload = { app: 'penny-pincher', exportedAt: new Date().toISOString(), state: getState(), statements };
    downloadFile(`penny-pincher-backup-${todayISO()}.json`, JSON.stringify(payload, null, 1));
  };

  const restore = async (file: File) => {
    try {
      const json = JSON.parse(await file.text());
      const st: AppState = normalizeState(json.state ?? json);
      const files = Array.isArray(json.statements) ? json.statements : [];
      if (!(await ask(`Replace your current bins, budgets, rules and assignments with this backup${files.length ? ` and add its ${files.length} statement file(s)` : ''}?`))) return;
      await restoreBackup(st, files);
      closeModal();
    } catch (e) {
      await tell(`Couldn't read that backup: ${(e as Error).message}`);
    }
  };

  return (
    <section>
      <h3>Backup</h3>
      <div className="row-gap">
        <button className="btn" onClick={exportAll} data-tip="Everything, including statement files, as one JSON file">
          Export backup
        </button>
        <button className="btn" onClick={() => restoreRef.current?.click()}>
          Restore…
        </button>
        {onDisk && <span className="muted">Each computer also keeps daily copies in the budget's backups folder (the last week, then weekly and monthly for a year).</span>}
      </div>
      <input
        ref={restoreRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void restore(f);
        }}
      />
    </section>
  );
}
