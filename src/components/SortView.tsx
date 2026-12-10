import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useDerived, useQueue } from '../derived';
import { useStore, setUI, openModal, setMonth, setView, undo } from '../store';
import { CASH, TRASH, type Txn } from '../lib/types';
import { RolloverToggle, Scoreboard } from './Scoreboard';
import { Fan, SportToggle } from './Sport';
import { useSport } from '../sport';
import { Board } from './Board';
import { Hand } from './Hand';
import { SceneLayer } from './SceneLayer';
import { RoomBackdrop, SnapSwitch, StickyNote, WallCalendar, useRoomTextures } from './Room';
import { NotePad, WallNotes } from './WallNotes';
import { TodoPad } from './TodoList';
import { BinPeek, NewBinPopover, NotePopover, QuickAdd } from './BinPeek';
import { binEls, throwTxn, throwMany, cardEl, splitAndThrow } from '../fx';
import { DECK, deckEl, useDrag } from '../drag';
import { deleteBin, focusTxn, resetLayout, skipTxn } from '../actions';
import { money } from '../lib/money';
import { binLive } from '../lib/budget';
import { isTypingTarget, keyFromEvent } from '../lib/keys';
import { addMonths, monthLabel } from '../lib/dates';
import { openMenu } from './overlays';
import { txnMenu } from './menus';
import { VoiceBubble, VoiceControl, VoiceSign, VoiceTicker } from './Voice';
import { onVoice, type VoiceAction } from '../voice';
import { QuickSplit } from './QuickSplit';
import { resolveSplit } from '../lib/quicksplit';

type Pop =
  | { kind: 'peek'; binId: string; rect: DOMRect }
  | { kind: 'add'; binId: string; rect: DOMRect; repeat?: boolean }
  | { kind: 'note'; txn: Txn; rect: DOMRect }
  | { kind: 'newbin'; rect: DOMRect }
  | { kind: 'split'; txn: Txn; rect: DOMRect }
  | null;

export function SortView() {
  const month = useStore((s) => s.ui.month);
  const focusId = useStore((s) => s.ui.focusId);
  const mods = useStore((s) => s.ui.mods);
  const modalOpen = useStore((s) => !!s.ui.modal);
  const allQueued = useQueue(month);
  const flying = useSport((s) => s.flying);
  const sport = useStore((s) => s.state.settings.sportMode);
  // Balls in the air aren't in the hand until they land (or miss).
  const queue = useMemo(() => allQueued.filter((t) => !flying[t.id]), [allQueued, flying]);
  const { suggestions, colors, state, unsortedByMonth, txns, months } = useDerived();
  const target = useDrag((s) => s.target);
  const [pop, setPop] = useState<Pop>(null);
  const textures = useRoomTextures();
  const popRef = useRef(pop);
  popRef.current = pop;

  const active = queue.find((t) => t.id === focusId) ?? queue[0] ?? null;
  const sug = active ? (suggestions.get(active.id) ?? null) : null;
  const colorOf = useCallback((binId: string | null) => (binId === TRASH ? '#77738a' : binId === CASH ? '#6fd08c' : (binId && colors.get(binId)) || '#8a8699'), [colors]);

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

  const openSplit = useCallback((t: Txn) => {
    focusTxn(t.id);
    // After the card is selected (and so is cardEl).
    requestAnimationFrame(() => {
      const rect = cardEl.current?.getBoundingClientRect();
      if (rect) setPop({ kind: 'split', txn: t, rect });
    });
  }, []);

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
        if (active) openSplit(active);
      } else {
        const bin = state.bins.find((b) => binLive(b, month) && b.hotkey === k);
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
  }, [active, sug, queue, state.bins, throwActive, modalOpen, month, openSplit]);

  // Voice: a recognized bin name sorts the selected card, like its key; a spoken split splits it.
  const voiceRef = useRef<(a: VoiceAction) => string | void>(() => {});
  voiceRef.current = (a: VoiceAction) => {
    if (useStore.getState().ui.modal || popRef.current) return 'Close the open dialog first';
    if (a.kind === 'sort' && a.id === 'cmd:undo') return undo();
    if (!active) return 'No card to sort';
    if (a.kind === 'split') {
      const res = resolveSplit(active.amount, a.parts.map((p) => p.spec));
      if ('error' in res) return res.error;
      const binOf = (i: number) => (i < 0 ? null : a.parts[i].binId === 'cmd:trash' ? TRASH : a.parts[i].binId);
      splitAndThrow(active, res.map((p) => ({ amount: p.amount, binId: binOf(p.spec) })), colorOf);
      return;
    }
    if (a.id === 'cmd:skip') {
      const i = queue.indexOf(active);
      return skipTxn(active.id, (queue[i + 1] ?? null)?.id ?? null);
    }
    throwActive(a.id === 'cmd:trash' ? TRASH : a.id);
  };
  useEffect(() => onVoice((a) => voiceRef.current(a)), []);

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
  const onAdd = useCallback((binId: string, repeat?: boolean) => {
    const rect = binRect(binId);
    if (rect) setPop({ kind: 'add', binId, rect, repeat });
  }, []);
  const onBinMenu = useCallback(
    (binId: string, e: React.MouseEvent) => {
      const oneMonth = !!useStore.getState().state.bins.find((b) => b.id === binId)?.month;
      const placed = Object.keys(useStore.getState().state.layout).length > 0;
      openMenu(e, [
        { label: 'Show transactions', run: () => onPick(binId) },
        { label: 'Add transaction…', run: () => onAdd(binId) },
        { label: 'Add recurring item…', run: () => onAdd(binId, true) },
        { separator: true, label: '' },
        { label: 'Edit bins & budgets', run: () => setView('budget') },
        ...(placed ? [{ label: 'Arrange bins by category', run: resetLayout }] : []),
        ...(oneMonth ? [{ label: 'Delete this one-month bin', run: () => deleteBin(binId) }] : []),
      ]);
    },
    [onPick, onAdd],
  );

  const onTrash = useCallback((rect: DOMRect) => setPop({ kind: 'peek', binId: TRASH, rect }), []);
  const onNewBin = useCallback((rect: DOMRect) => setPop({ kind: 'newbin', rect }), []);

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
    <div className="sort-view" style={textures}>
      <RoomBackdrop />
      <div className="wall">
        <div className="wall-side left">
          <NotePad />
          <WallCalendar month={month} />
          <VoiceSign />
        </div>
        <Scoreboard onCash={(rect, mode) => setPop(mode === 'add' ? { kind: 'add', binId: CASH, rect } : { kind: 'peek', binId: CASH, rect })} />
        <div className="wall-side right">
          <TodoPad />
          <StickyNote month={month} label={monthLabel(month)} onClick={onNewBin} />
          <SnapSwitch />
        </div>
        <WallNotes />
      </div>
      <div className="board-area" onWheel={onWheel}>
        <SceneLayer />
        <div className="board-main" data-help-target="board">
        <Board
          targetId={target}
          suggestedId={sug?.binId ?? null}
          armed={!!active}
          learning={!!active && (mods.shift || mods.alt)}
          onPick={onPick}
          onAdd={onAdd}
          onMenu={onBinMenu}
          onTrash={onTrash}
        />
        </div>
        {sport && <Fan />}
      </div>
      <div className="hand-area">
        <VoiceTicker />
        <VoiceBubble colorOf={colorOf} />
        <div className="hand-side left">
          <SportToggle />
          <VoiceControl />
          {queue.length > 0 && <Deck count={queue.length} tip={`${queue.length} to sort in ${monthLabel(month)} · drop a receipt here to put it at the bottom`} />}
          {acceptable.length > 1 && (
            <button
              className="btn accept-all"
              data-help-target="accept-all"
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
          onSplit={openSplit}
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
        <div className="hand-side right">
          <UnsortedStat month={month} count={queue.length} amount={queue.reduce((a, t) => a + t.amount, 0)} others={otherMonths.map((m) => [m, unsortedByMonth.get(m) ?? 0] as const)} />
          <RolloverToggle />
        </div>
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
        <QuickAdd binId={pop.binId} month={month} anchor={pop.rect} color={colorOf(pop.binId)} repeat={pop.repeat} onClose={() => setPop(null)} />
      )}
      {pop?.kind === 'newbin' && <NewBinPopover month={month} anchor={pop.rect} onClose={() => setPop(null)} />}
      {pop?.kind === 'split' && <QuickSplit t={pop.txn} anchor={pop.rect} colorOf={colorOf} onClose={() => setPop(null)} />}
      {pop?.kind === 'note' && <NotePopover t={pop.txn} anchor={pop.rect} onClose={() => setPop(null)} />}
    </div>
  );
}

/** Bottom-bar summary of what's still unsorted. It doesn't count toward spent or left. */
function UnsortedStat({ month, count, amount, others }: { month: string; count: number; amount: number; others: (readonly [string, number])[] }) {
  const elsewhere = others.reduce((a, [, n]) => a + n, 0);
  if (!count && !elsewhere) return null;
  const tip = [
    `${count} unsorted in ${monthLabel(month)}`,
    "Not counted in Spent or Left until you file them",
    ...others.slice(-6).reverse().map(([m, n]) => `${monthLabel(m, 'short')}: ${n}`),
  ].join('\n');
  return (
    <div className="unsorted-stat" data-tip={tip} data-help-target="unsorted">
      <label>Unsorted</label>
      <div className="us-value">
        <span key={amount} className="tick">{money(amount, { round: true })}</span>
      </div>
      <div className="us-sub">
        {count} card{count === 1 ? '' : 's'}
        {elsewhere > 0 && <> · {elsewhere} in other months</>}
      </div>
    </div>
  );
}

/**
 * The stack of unsorted receipts. New cards in the hand are dealt from it, and a card dropped on it
 * goes to the bottom of the queue. It gets thicker with more receipts.
 */
function Deck({ count, tip }: { count: number; tip: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const over = useDrag((s) => s.target === DECK);
  const dragging = useDrag((s) => !!s.session);
  useLayoutEffect(() => {
    deckEl.current = ref.current;
    return () => {
      if (deckEl.current === ref.current) deckEl.current = null;
    };
  }, []);
  const layers = Math.max(1, Math.min(8, Math.ceil(count / 5)));
  return (
    <div ref={ref} className={`deck ${over ? 'over' : ''} ${dragging ? 'armed' : ''}`} data-tip={tip} data-help-target="deck">
      {Array.from({ length: layers }, (_, i) => (
        <div
          key={i}
          className="deck-sheet"
          style={{ '--i': layers - 1 - i, '--r': `${((i * 37) % 7) - 3}deg` } as CSSProperties}
        />
      ))}
      <div className="deck-sheet top" style={{ '--i': 0, '--r': '0deg' } as CSSProperties}>
        <span className="deck-lines" />
        <span className="deck-num">{count}</span>
      </div>
    </div>
  );
}
