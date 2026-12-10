import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
// After styles.css: the Sort view's room restyles some of its parts.
import './styles/room.css';
import './styles/notes.css';
import './styles/guide.css';
import { boot } from './budgets';
import { useStore } from './store';
import { listenForTicks, setSoundEnabled, setSoundVolume, warmSound } from './lib/sound';

createRoot(document.getElementById('root')!).render(<App />);
listenForTicks();
useStore.subscribe((s) => {
  setSoundEnabled(s.state.settings.sounds);
  setSoundVolume(s.state.settings.soundVolume);
});
void boot().then(warmSound);
