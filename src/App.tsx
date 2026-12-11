import { useEffect } from 'react';
import { useStore, setUI, undo, redo, openModal, closeModal, setMonth, setView, toggleGuide } from './store';
import { Header } from './components/Header';
import { UpdateBanner } from './components/Sharing';
import { Setup } from './components/Setup';
import { SortView } from './components/SortView';
import { LedgerView } from './components/LedgerView';
import { StatementsView } from './components/StatementsView';
import { CalendarView } from './components/CalendarView';
import { BudgetView } from './components/BudgetView';
import { RulesView } from './components/RulesView';
import { FlightLayer } from './components/FlightLayer';
import { SportLayer } from './components/Sport';
import { DragLayer } from './components/DragLayer';
import { Toasts } from './components/Toasts';
import { ModalHost } from './components/ModalHost';
import { DropZone } from './components/DropZone';
import { ContextMenuHost, TooltipHost } from './components/overlays';
import { Guide } from './components/guide/Guide';
import { HighlightLayer } from './components/guide/Highlight';
import { isTypingTarget } from './lib/keys';
import { addMonths } from './lib/dates';

export function App() {
  const loaded = useStore((s) => s.loaded);
  const setup = useStore((s) => s.setup);
  const hasBudget = useStore((s) => !!s.budgetId);
  const view = useStore((s) => s.ui.view);
  const guide = useStore((s) => !!s.ui.guide);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Track held modifiers so the active card can show what a modifier-throw would learn.
      if (e.key === 'Shift' || e.key === 'Alt') {
        const mods = { shift: e.shiftKey, alt: e.altKey };
        const cur = useStore.getState().ui.mods;
        if (cur.shift !== mods.shift || cur.alt !== mods.alt) setUI({ mods });
      }
      if (e.type !== 'keydown') return;
      const s = useStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.code === 'KeyZ' && !isTypingTarget(e.target)) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.code === 'KeyY' && !isTypingTarget(e.target)) {
        e.preventDefault();
        redo();
        return;
      }
      if (mod && e.code === 'KeyO' && !s.setup) {
        e.preventDefault();
        openModal({ kind: 'import' });
        return;
      }
      if (e.key === 'Escape' && s.ui.modal) {
        closeModal();
        return;
      }
      if (s.ui.modal || s.setup || isTypingTarget(e.target) || mod) return;
      if (e.key === 'Escape' && s.ui.view !== 'sort') {
        setView('sort');
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        toggleGuide();
      } else if (e.code === 'KeyN' && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        openModal({ kind: 'txn' });
      } else if (e.code === 'BracketLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setMonth(addMonths(s.ui.month, -1));
      } else if (e.code === 'BracketRight' || e.key === 'PageDown') {
        e.preventDefault();
        setMonth(addMonths(s.ui.month, 1));
      }
    };
    const onBlur = () => setUI({ mods: { shift: false, alt: false } });
    const onPointer = () => useStore.getState().ui.keyboard && setUI({ keyboard: false });
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, []);

  if (!loaded) return <div className="boot" />;
  if (setup || !hasBudget) return <Setup />;

  return (
    <div className="app-shell">
    <div className="app">
      <Header />
      <UpdateBanner />
      <main key={view} className={`main view-${view}`}>
        {view === 'sort' && <SortView />}
        {view === 'ledger' && <LedgerView />}
        {view === 'statements' && <StatementsView />}
        {view === 'calendar' && <CalendarView />}
        {view === 'budget' && <BudgetView />}
        {view === 'rules' && <RulesView />}
      </main>
      <FlightLayer />
      <SportLayer />
      <DragLayer />
      <Toasts />
      <ModalHost />
      <DropZone />
      <ContextMenuHost />
      <TooltipHost />
    </div>
    {guide && <Guide />}
    <HighlightLayer />
    </div>
  );
}
