import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { setUI, useStore } from './store';
import { backend, connect } from './lib/backend';
import { normalizeState } from './lib/defaults';
import { refreshStatements } from './actions';
import type { AppState } from './lib/types';

async function boot() {
  const { state, statements } = await connect();
  useStore.setState({ state: normalizeState(state), statements, loaded: true });

  // Save state changes (debounced). Statement files are saved when imported.
  let last = useStore.getState().state;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: AppState | null = null;
  const flush = async () => {
    timer = null;
    const s = pending;
    pending = null;
    if (!s) return;
    try {
      await backend.saveState(s);
      if (!pending) setUI({ save: 'saved' });
    } catch (e) {
      console.error(e);
      setUI({ save: 'error' });
    }
  };
  useStore.subscribe((s) => {
    if (s.state === last) return;
    last = s.state;
    pending = s.state;
    if (s.ui.save !== 'saving') setUI({ save: 'saving' });
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 350);
  });
  window.addEventListener('pagehide', () => {
    if (pending && backend.kind === 'server') {
      void fetch('api/state', { method: 'PUT', body: JSON.stringify(pending), keepalive: true, headers: { 'content-type': 'application/json' } });
    }
  });
  // Pick up statement files added to (or edited in) data/statements while the app was in the background.
  window.addEventListener('focus', () => void refreshStatements(false));
}

createRoot(document.getElementById('root')!).render(<App />);
void boot();
