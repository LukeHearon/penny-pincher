import { useMemo, useState, type CSSProperties } from 'react';
import { useDerived } from '../derived';
import { TRASH, type Rule, type Txn } from '../lib/types';
import { FIELD_LABEL, OP_LABEL, isValidRegex, orderRules, canAuto, ruleMatches, vendorOf, binLabel } from '../lib/rules';
import { addRule, deleteRule, mapCategory, saveRule } from '../actions';
import { effectiveCategory } from '../lib/rules';
import { KNOWN_CATEGORIES } from '../lib/formats';
import { CASH } from '../lib/types';
import { centsToInput, parseMoney } from '../lib/money';

const isCategoryMap = (r: Rule) => r.field === 'category' && r.op === 'is';

/**
 * Every card category (known ones plus any seen in a statement) and the bin it goes to.
 * New companies and new categories just show up here, ready to map.
 */
function CategoryMap() {
  const { state, txns } = useDerived();
  const rows = useMemo(() => {
    const seen = new Map<string, { name: string; count: number; unsorted: number }>();
    const add = (name: string, n = 0, u = 0) => {
      const k = name.trim().toLowerCase();
      if (!k) return;
      const e = seen.get(k) ?? { name: name.trim(), count: 0, unsorted: 0 };
      e.count += n;
      e.unsorted += u;
      seen.set(k, e);
    };
    KNOWN_CATEGORIES.forEach((c) => add(c));
    for (const t of txns) {
      const c = effectiveCategory(t);
      if (c) add(c, 1, t.binId ? 0 : 1);
    }
    const map = new Map<string, string>();
    for (const r of state.rules) if (isCategoryMap(r) && r.enabled) map.set(r.value.trim().toLowerCase(), r.binId);
    const known = new Set(KNOWN_CATEGORIES.map((c) => c.toLowerCase()));
    return [...seen.entries()]
      .map(([k, e]) => ({ ...e, key: k, binId: map.get(k) ?? null, isNew: !known.has(k) }))
      .sort((a, b) => Number(!!a.binId) - Number(!!b.binId) || b.unsorted - a.unsorted || b.count - a.count || a.name.localeCompare(b.name));
  }, [txns, state.rules]);
  const unmapped = rows.filter((r) => !r.binId).length;
  return (
    <section className="cat-map" data-help-target="category-map">
      <div className="section-head">
        <h3>Card categories</h3>
        <span className="muted small">
          The first suggestion for a new card. {unmapped ? `${unmapped} have no suggestion yet.` : 'All mapped.'}
        </span>
      </div>
      <div className="cat-grid">
        {rows.map((r, i) => (
          <label key={r.key} className={`cat-row ${r.binId ? '' : 'open'}`} style={{ '--i': Math.min(i, 30) } as CSSProperties}>
            <span className="cat-name">
              {r.name}
              {r.isNew && <span className="cat-new">new</span>}
              {r.count > 0 && <span className="muted small"> · {r.count}</span>}
            </span>
            <select value={r.binId ?? ''} className={r.binId ? '' : 'unset'} onChange={(e) => mapCategory(r.name, e.target.value || null)}>
              <option value="">No suggestion</option>
              {state.groups.map((g) => (
                <optgroup key={g.id} label={g.name}>
                  {state.bins
                    .filter((b) => b.groupId === g.id && !b.archived)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.icon} {b.name}
                      </option>
                    ))}
                </optgroup>
              ))}
              <option value={CASH}>Extra cash</option>
              <option value={TRASH}>Trash (don't count)</option>
            </select>
          </label>
        ))}
      </div>
    </section>
  );
}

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
          data-help-target="rule-tester"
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
      <CategoryMap />
      <div className="section-head rules-head">
        <h3>Vendor and other rules</h3>
        <span className="muted small">Rules suggest a bin, and you file the receipt. One with “Sort for me” files new receipts itself when you import. Checked in order: vendor and description rules, then type, then your filing history, then card categories.</span>
      </div>
      <div className="rule-list" data-help-target="rule-list">
        {rules.filter((r) => !isCategoryMap(r)).map((r) => (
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
      <input
        className="rule-amount"
        key={r.amount ?? 'any'}
        defaultValue={r.amount === undefined ? '' : centsToInput(r.amount)}
        placeholder="any $"
        inputMode="decimal"
        aria-label="Amount"
        data-tip="Only this exact amount. Leave empty for any amount."
        onBlur={(e) => {
          const text = e.target.value.trim();
          const amount = text ? (parseMoney(text) ?? r.amount) : undefined;
          if (amount !== r.amount) set({ amount });
          else e.target.value = amount === undefined ? '' : centsToInput(amount);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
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
      <label className="rule-auto" data-tip={canAuto(r) ? 'File new receipts there when you import, without asking. Refunds and deposits still wait for you.' : 'Only vendor and description rules can sort'}>
        <input type="checkbox" checked={!!r.auto && canAuto(r)} disabled={!canAuto(r) || r.binId === TRASH} onChange={(e) => set({ auto: e.target.checked || undefined })} />
        Sort for me
      </label>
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
