import type { CSSProperties, ReactNode } from 'react';
import { useStore, setView } from '../../store';
import { useDerived } from '../../derived';
import { budgetDir } from '../../budgets';
import { binLive } from '../../lib/budget';
import { keyLabel } from '../../lib/keys';
import { LIVE_TARGET, type LiveControlId } from '../../lib/guide';
import { SHORTCUTS } from '../../lib/shortcuts';
import { MonthPicker } from '../Header';
import { RolloverToggle } from '../Scoreboard';
import { SportToggle } from '../Sport';
import { SnapSwitch } from '../Room';
import { BudgetScopeToggle, BudgetSettings, IncomeList } from '../BudgetView';
import { CardList } from '../StatementsView';
import { VoiceSettingsPanel } from '../Voice';
import { SyncPanel, UpdatePanel } from '../Sharing';
import { BackupSettings, BehaviorSettings } from '../Settings';
import { setHighlight } from './Highlight';

// The app's own controls, embedded in guide pages. They read and change the open budget through the
// same store and actions as everywhere else, so a change here is saved, synced and undone exactly like one made in the app.

export function LiveControl({ id }: { id: LiveControlId }) {
  const target = LIVE_TARGET[id];
  return (
    <div
      className={`guide-live live-${id}`}
      onPointerEnter={target ? () => setHighlight(target) : undefined}
      onPointerLeave={target ? () => setHighlight(null) : undefined}
    >
      <span className="guide-live-tag" data-tip="The app’s own control: a change here is the same as a change in the app">
        Live
      </span>
      <Control id={id} />
    </div>
  );
}

function Control({ id }: { id: LiveControlId }) {
  const month = useStore((s) => s.ui.month);
  switch (id) {
    case 'month':
      return <MonthPicker month={month} />;
    case 'rollover':
      return <RolloverToggle />;
    case 'sport':
      return <SportToggle />;
    case 'snap':
      return <SnapSwitch />;
    case 'behavior':
      return <BehaviorSettings />;
    case 'budget-scope':
      return <BudgetScopeToggle />;
    case 'budget-settings':
      return <BudgetSettings />;
    case 'income':
      return <IncomeList month={month} />;
    case 'cards':
      return <CardList />;
    case 'voice-settings':
      return <VoiceSettingsPanel />;
    case 'sync':
      return <SyncPanel />;
    case 'updates':
      return <Updates />;
    case 'backup':
      return <BackupSettings />;
    case 'data-folder':
      return <DataFolder />;
    case 'shortcuts':
      return <Shortcuts />;
    case 'bin-keys':
      return <BinKeys />;
  }
}

function Updates() {
  const kind = useStore((s) => s.platform?.kind);
  if (kind === 'app') return <UpdatePanel />;
  return <p className="muted">This copy runs from source, so it updates with the source code, not by itself.</p>;
}

function DataFolder() {
  const kind = useStore((s) => s.platform?.kind);
  const dataDir = useStore((s) => s.platform?.dataDir);
  const name = useStore((s) => s.state.name);
  if (!kind) return null;
  if (kind === 'browser') return <p>This copy has no server, so “{name}” is kept in this browser’s storage.</p>;
  return (
    <dl className="guide-paths">
      <dt>Data folder</dt>
      <dd>
        <code>{dataDir}</code>
      </dd>
      <dt>This budget (“{name}”)</dt>
      <dd>
        <code>{budgetDir()}</code>
      </dd>
    </dl>
  );
}

function Shortcuts() {
  return (
    <table className="keys">
      <tbody>
        {SHORTCUTS.map(([k, d]) => (
          <tr key={k}>
            <td>
              <kbd>{k}</kbd>
            </td>
            <td>{d}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** This month's bins with their keys, in the budget's own colors. */
function BinKeys() {
  const month = useStore((s) => s.ui.month);
  const { state, colors } = useDerived();
  const bins = state.groups.flatMap((g) => state.bins.filter((b) => b.groupId === g.id && binLive(b, month)));
  if (!bins.length) return <p className="muted">No bins yet.</p>;
  const rows: ReactNode[] = bins.map((b) => (
    <li key={b.id} style={{ '--c': colors.get(b.id) ?? '#8a8699' } as CSSProperties}>
      <span className="gk-swatch" />
      <span className="gk-name">
        {b.icon ? `${b.icon} ` : ''}
        {b.name}
      </span>
      {b.hotkey ? <kbd>{keyLabel(b.hotkey)}</kbd> : <span className="muted small">no key</span>}
    </li>
  ));
  return (
    <>
      <ul className="guide-bin-keys">{rows}</ul>
      <button className="btn small" onClick={() => setView('budget')}>
        Change keys on the Budget tab
      </button>
    </>
  );
}
