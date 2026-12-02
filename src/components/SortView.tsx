import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDerived, useQueue } from '../derived';
import { useStore, setUI, openModal, setMonth, setView } from '../store';
import { TRASH, type Txn } from '../lib/types';
import { Scoreboard } from './Scoreboard';
import { Board } from './Board';
import { Hand } from './Hand';
import { TrashCan } from './TrashCan';
import { BinPeek, NotePopover, QuickAdd } from './BinPeek';
import { binEls, throwTxn, throwMany, cardEl } from '../fx';
import { useDrag } from '../drag';
import { focusTxn, isFixedBin, setFixedBin, skipTxn } from '../actions';
import { isTypingTarget, keyFromEvent } from '../lib/keys';
import { addMonths, monthLabel, monthOf } from '../lib/dates';
import { openMenu } from './overlays';
import { txnMenu } from './menus';

type Pop =
  | { kind: 'peek'; binId: string; rect: DOMRect }
  | { kind: 'add'; binId: string; rect: DOMRect }
  | { kind: 'note'; txn: Txn; rect: DOMRect }
  | null;

export function SortView() {
  const month = useStore((s) => s.ui.month);
  const focusId = useStore((s) => s.ui.focusId);
  const mods = useStore((s) => s.ui.mods);
  const modalOpen = useStore((s) => !!s.ui.modal);
  const queue = useQueue(month);
  const { suggestions, colors, state, unsortedByMonth, txns, months } = useDerived();
  const target = useDrag((s) => s.target);
  const [pop, setPop] = useState<Pop>(null);
  const popRef = useRef(pop);
  popRef.current = pop;

  const active = queue.find((t) => t.id === focusId) ?? queue[0] ?? null;
  const sug = active ? (suggestions.get(active.id) ?? null) : null;
  const colorOf = useCallback((binId: string | null) => (binId === TRASH ? '#77738a' : (binId && colors.get(binId)) || '#8a8699'), [colors]);
  const trashCount = useMemo(() => txns.filter((t) => t.binId === TRASH && monthOf(t.date) === month).length, [txns, month]);

  // Close popovers when the month changes.
  useEffect(() => setPop(null), [month]);

  const throwActive = useCallback(
    (binId: string, learn?: 'vendor' | 'category') => {
      if (!active) return;
      const i = queue.indexOf(active);
      const next = queue[i + 1] ?? queue[i - 1] ?? null;
      throwTxn(active, binId, colorOf(binId), { learn: binId === TRASH ? undefined : learn });
      focusTxn(next?.id ?? null);
    },
    [active, queue, colorOf],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalOpen || popRef.current || e.metaKey || e.ctrlKey || isTypingTarget(e.target)) return;
      if (document.querySelector('.context-menu')) return;
      const k = keyFromEvent(e);
      const learn = e.shiftKey ? 'vendor' : e.altKey ? 'category' : undefined;
      let handled = true;
      if (k === 'enter') {
        if (active && sug) throwActive(sug.binId, learn);
      } else if (k === 'space') {
        if (active) {
          const i = queue.indexOf(active);
          skipTxn(active.id, (queue[i + 1] ?? null)?.id ?? null);
        }
      } else if (k === 'arrowleft' || k === 'arrowright') {
        if (active) {
          const i = queue.indexOf(active) + (k === 'arrowleft' ? -1 : 1);
          if (queue[i]) focusTxn(queue[i].id);
        }
      } else if (k === 'delete' || k === 'backspace') {
        if (active) throwActive(TRASH);
      } else if (k === 'e') {
        if (active) openModal({ kind: 'txn', id: active.id });
      } else if (k === '/' && !e.shiftKey) {
        if (active) openModal({ kind: 'split', id: active.id });
      } else {
        const bin = state.bins.find((b) => !b.archived && b.hotkey === k);
        if (bin && active && !e.repeat) throwActive(bin.id, learn);
        else handled = !!bin;
      }
      if (handled) {
        e.preventDefault();
        if (!useStore.getState().ui.keyboard) setUI({ keyboard: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, sug, queue, state.bins, throwActive, modalOpen]);

  // Two-finger horizontal swipe on the board changes month.
  const swipe = useRef({ acc: 0, until: 0 });
  const onWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.5) return;
    const now = performance.now();
    if (now < swipe.current.until) return;
    swipe.current.acc += e.deltaX;
    if (Math.abs(swipe.current.acc) > 140) {
      setMonth(addMonths(month, swipe.current.acc > 0 ? 1 : -1));
      swipe.current = { acc: 0, until: now + 700 };
    }
  };

  const binRect = (id: string) => binEls.get(id)?.getBoundingClientRect() ?? null;
  const onPick = useCallback((binId: string) => {
    const rect = binRect(binId);
    if (rect) setPop((p) => (p?.kind === 'peek' && p.binId === binId ? null : { kind: 'peek', binId, rect }));
  }, []);
  const onAdd = useCallback((binId: string) => {
    const rect = binRect(binId);
    if (rect) setPop({ kind: 'add', binId, rect });
  }, []);
  const onBinMenu = useCallback(
    (binId: string, e: React.MouseEvent) => {
      const st = useStore.getState().state;
      const fixed = isFixedBin(st, binId);
      openMenu(e, [
        { label: 'Show transactions', run: () => onPick(binId) },
        { label: 'Add transaction…', run: () => onAdd(binId) },
        {
          label: 'Always fully spent',
          checked: fixed,
          run: () => setFixedBin(binId, !fixed, useStore.getState().ui.month),
        },
        { separator: true, label: '' },
        { label: 'Edit bins & budgets', run: () => setView('budget') },
      ]);
    },
    [onPick, onAdd],
  );

  const acceptable = queue.filter((t) => suggestions.get(t.id));
  const hasAnything = txns.length > 0 || useStore.getState().statements.length > 0;
  const otherMonths = months.filter((m) => m !== month && (unsortedByMonth.get(m) ?? 0) > 0);

  const empty = !hasAnything ? (
    <div className="welcome">
      <div className="welcome-title">Drop statement files anywhere</div>
      <div className="welcome-actions">
        <button className="btn primary" onClick={() => openModal({ kind: 'import' })}>
          Import…
        </button>
        <button className="btn" onClick={() => openModal({ kind: 'import', sample: true })}>
          Try sample statements
        </button>
      </div>
    </div>
  ) : (
    <div className="done">
      <div className="done-title">{monthLabel(month)} is sorted</div>
      {otherMonths.length > 0 && (
        <div className="done-months">
          {otherMonths
            .slice(-6)
            .reverse()
            .map((m) => (
              <button key={m} className="chip" onClick={() => setMonth(m)}>
                {monthLabel(m, 'short')} <span className="badge">{unsortedByMonth.get(m)}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="sort-view">
      <Scoreboard />
      <div className="board-area" onWheel={onWheel}>
        <Board
          targetId={target}
          suggestedId={sug?.binId ?? null}
          armed={!!active}
          learning={!!active && (mods.shift || mods.alt)}
          onPick={onPick}
          onAdd={onAdd}
          onMenu={onBinMenu}
        />
        <TrashCan count={trashCount} onOpen={(rect) => setPop({ kind: 'peek', binId: TRASH, rect })} />
      </div>
      <div className="hand-area">
        <div className="hand-side left">
          {queue.length > 0 && (
            <div className="deck-count" data-tip={`${queue.length} to sort in ${monthLabel(month)}`}>
              {queue.length}
            </div>
          )}
          {acceptable.length > 1 && (
            <button
              className="btn accept-all"
              data-tip={`File all ${acceptable.length} cards into their suggested bins`}
              onClick={() =>
                throwMany(
                  acceptable.map((t) => {
                    const binId = suggestions.get(t.id)!.binId;
                    return { t, binId, color: colorOf(binId) };
                  }),
                  cardEl.current,
                )
              }
            >
              Accept {acceptable.length}
            </button>
          )}
        </div>
        <Hand
          queue={queue}
          activeId={active?.id ?? null}
          suggestions={suggestions}
          colorOf={colorOf}
          onEdit={(t) => openModal({ kind: 'txn', id: t.id })}
          onMenu={(t, e) => {
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const i = queue.indexOf(t);
            openMenu(
              e,
              txnMenu(t, {
                onNote: () => setPop({ kind: 'note', txn: t, rect }),
                onSkip: () => skipTxn(t.id, (queue[i + 1] ?? null)?.id ?? null),
              }),
            );
          }}
          empty={empty}
        />
        <div className="hand-side right" />
      </div>
      {pop?.kind === 'peek' && (
        <BinPeek
          binId={pop.binId}
          month={month}
          anchor={pop.rect}
          onClose={() => setPop(null)}
          colorOf={colorOf}
          onNote={(t, rect) => setPop({ kind: 'note', txn: t, rect })}
        />
      )}
      {pop?.kind === 'add' && (
        <QuickAdd binId={pop.binId} month={month} anchor={pop.rect} color={colorOf(pop.binId)} onClose={() => setPop(null)} />
      )}
      {pop?.kind === 'note' && <NotePopover t={pop.txn} anchor={pop.rect} onClose={() => setPop(null)} />}
    </div>
  );
}
