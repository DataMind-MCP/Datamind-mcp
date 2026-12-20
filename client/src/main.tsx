import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { ConfigErrorScreen } from './app/ConfigErrorScreen';
import { ConfigError } from './config/env';
import { getEnv } from './config/runtime';
import './styles/index.css';

const container = document.getElementById('root');
if (!container) throw new Error('index.html is missing the #root element');
const root = createRoot(container);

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
