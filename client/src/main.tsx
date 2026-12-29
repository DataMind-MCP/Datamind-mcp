import './lib/zodConfig';
// Self-hosted fonts (bundled into /assets by Vite; no Google Fonts, CSP font-src 'self').
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { ConfigErrorScreen } from './app/ConfigErrorScreen';
import { ConfigError } from './config/env';
import { getEnv } from './config/runtime';
import { logger } from './lib/logger';
import './styles/index.css';

const container = document.getElementById('root');
if (!container) throw new Error('index.html is missing the #root element');

// React 19 logs caught and uncaught render errors to the console by default,
// also in production. Route them to the development-only logger instead.
const root = createRoot(container, {
  onCaughtError: (error) => {
    logger.error('caught render error', error);
  },
  onUncaughtError: (error) => {
    logger.error('uncaught render error', error);
  },
  onRecoverableError: (error) => {
    logger.warn('recoverable render error', error);
  },
});

try {
  getEnv();
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  root.render(<ConfigErrorScreen problems={error.problems} />);
}
