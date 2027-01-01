import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initTheme } from './theme/theme';
import './styles/tokens.css';
import './styles/app.css';

// the inline script in index.html already set the cached theme; this also follows system changes
initTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
