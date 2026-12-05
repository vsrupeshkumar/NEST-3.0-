import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './glass.css';
import './motion.css';
import './web.css';
import './gate.css';
import { forgeBridgeAvailable } from './bridge';

async function boot() {
  // Standalone (no Forge host): restore the sandbox saved in this browser
  // before the first render, then keep saving it. Loaded on demand so the
  // Forge panel never downloads it.
  if (!forgeBridgeAvailable()) {
    try {
      const persist = await import('./sandbox/persist');
      persist.restoreSandbox();
      persist.startSandboxAutosave();
    } catch (err) {
      console.warn('ContextCourt sandbox: persistence unavailable, running in memory', err);
    }
  }
  const container = document.getElementById('root');
  if (container) createRoot(container).render(<App />);
}

void boot();
