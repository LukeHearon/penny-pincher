import { useEffect } from 'react';
import { useStore, setUI, undo, redo, openModal, closeModal, setMonth } from './store';
import { Header } from './components/Header';
import { SortView } from './components/SortView';
import { LedgerView } from './components/LedgerView';
import { BudgetView } from './components/BudgetView';
import { RulesView } from './components/RulesView';
import { FlightLayer } from './components/FlightLayer';
import { DragLayer } from './components/DragLayer';
import { Toasts } from './components/Toasts';
import { ModalHost } from './components/ModalHost';
import { DropZone } from './components/DropZone';
import { ContextMenuHost, TooltipHost } from './components/overlays';
import { isTypingTarget } from './lib/keys';
import { addMonths } from './lib/dates';

export function App() {
  const loaded = useStore((s) => s.loaded);
  const view = useStore((s) => s.ui.view);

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
      if (mod && e.code === 'KeyO') {
        e.preventDefault();
        openModal({ kind: 'import' });
        return;
      }
      if (e.key === 'Escape' && s.ui.modal) {
        closeModal();
        return;
      }
      if (s.ui.modal || isTypingTarget(e.target) || mod) return;
      if (e.key === '?') {
        e.preventDefault();
        openModal({ kind: 'help' });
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

  return (
    <div className="app">
      <Header />
      <main className={`main view-${view}`}>
        {view === 'sort' && <SortView />}
        {view === 'ledger' && <LedgerView />}
        {view === 'budget' && <BudgetView />}
        {view === 'rules' && <RulesView />}
      </main>
      <FlightLayer />
      <DragLayer />
      <Toasts />
      <ModalHost />
      <DropZone />
      <ContextMenuHost />
      <TooltipHost />
    </div>
  );
}
