import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { refreshStatements } from './actions';
import { boot } from './budgets';

createRoot(document.getElementById('root')!).render(<App />);
void boot().then(() => {
  // Pick up statement files added to (or edited in) the statements folder while the app was in the background.
  window.addEventListener('focus', () => void refreshStatements(false));
});
