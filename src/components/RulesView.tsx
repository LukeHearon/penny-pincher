import { useMemo, useState } from 'react';
import { useDerived } from '../derived';
import { TRASH, type Rule, type Txn } from '../lib/types';
import { FIELD_LABEL, OP_LABEL, isValidRegex, orderRules, ruleMatches, vendorOf, binLabel } from '../lib/rules';
import { addRule, deleteRule, saveRule } from '../actions';

export function RulesView() {
  const { state, txns } = useDerived();
  const [test, setTest] = useState('');
  const rules = useMemo(() => orderRules(state.rules), [state.rules]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of state.rules) m.set(r.id, txns.reduce((a, t) => a + (ruleMatches(r, t) ? 1 : 0), 0));
    return m;
  }, [state.rules, txns]);

  const testTxn: Txn | null = test.trim()
    ? { id: 'test', date: '2000-01-01', description: test.trim(), amount: 0, source: 'manual', category: test.trim(), type: test.trim() }
    : null;
  const hit = testTxn ? rules.find((r) => r.field !== 'category' && r.field !== 'type' && ruleMatches(r, testTxn)) : null;

  return (
    <div className="page rules">
      <div className="toolbar">
        <h2>Rules</h2>
        <input
          className="search"
          placeholder="Test a description"
          value={test}
          onChange={(e) => setTest(e.target.value)}
          data-tip="Type a statement description to see which rule would catch it"
        />
        {testTxn && (
          <span className="muted">
            vendor <strong>{vendorOf(test)}</strong> → {hit ? binLabel(hit.binId, state.bins) : 'no vendor/description rule'}
          </span>
        )}
        <span className="grow" />
        <button className="btn" onClick={() => addRule()}>
          + Rule
        </button>
      </div>
      <div className="rule-list">
        {rules.map((r) => (
          <RuleRow key={r.id} r={r} count={counts.get(r.id) ?? 0} />
        ))}
      </div>
    </div>
  );
}

function RuleRow({ r, count }: { r: Rule; count: number }) {
  const { state } = useDerived();
  const set = (patch: Partial<Rule>) => saveRule({ ...r, ...patch });
  const bad = r.op === 'regex' && !isValidRegex(r.value);
  return (
    <div className={`rule-row ${r.enabled ? '' : 'off'}`}>
      <input type="checkbox" checked={r.enabled} onChange={(e) => set({ enabled: e.target.checked })} data-tip={r.enabled ? 'On' : 'Off'} />
      <select value={r.field} onChange={(e) => set({ field: e.target.value as Rule['field'] })}>
        {Object.entries(FIELD_LABEL).map(([k, v]) => (
          <option key={k} value={k}>
            {k === 'category' ? 'Statement category' : v}
          </option>
        ))}
      </select>
      <select value={r.op} onChange={(e) => set({ op: e.target.value as Rule['op'] })}>
        {Object.entries(OP_LABEL).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <input className={`rule-value ${bad ? 'bad' : ''}`} value={r.value} onChange={(e) => set({ value: e.target.value })} />
      <span className="arrow">→</span>
      <select value={r.binId} onChange={(e) => set({ binId: e.target.value })}>
        {state.bins
          .filter((b) => !b.archived || b.id === r.binId)
          .map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        <option value={TRASH}>Trash</option>
      </select>
      <span className="rule-count muted" data-tip={`Matches ${count} transaction${count === 1 ? '' : 's'}`}>
        {count}
      </span>
      <span className={`rule-src ${r.source}`}>{r.source}</span>
      <button className="icon-btn" onClick={() => deleteRule(r.id)} data-tip="Delete rule">
        ×
      </button>
    </div>
  );
}
