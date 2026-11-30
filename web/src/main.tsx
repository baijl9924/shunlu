import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AppProvider } from './lib/store';

const isSite = !!(window as unknown as { __SHUNLU_SITE__?: boolean }).__SHUNLU_SITE__;

async function boot() {
  if (!isSite) {
    await import('./index.css');
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <AppProvider>
          <App />
        </AppProvider>
      </BrowserRouter>
    </StrictMode>,
  );
}

boot();
