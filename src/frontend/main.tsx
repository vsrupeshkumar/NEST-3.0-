import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './glass.css';
import './motion.css';
import './web.css';
import './gate.css';
import './meko.css';
import './incident.css';
import './pulls.css';

async function boot() {
  // Restore the local engine's state saved in this browser before the first
  // render, then keep saving it.
  try {
    const persist = await import('./sandbox/persist');
    persist.restoreSandbox();
    persist.startSandboxAutosave();
  } catch (err) {
    console.warn('ContextCourt local engine: persistence unavailable, running in memory', err);
  }
  const container = document.getElementById('root');
  if (container) createRoot(container).render(<App />);
}

void boot();
