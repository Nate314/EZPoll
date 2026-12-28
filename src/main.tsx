import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './index.css';
import { createConnection } from './services/connection.ts';
import { ConnectionContext } from './services/connectionContext.ts';
import { forgetVisitor, loadUserId, saveUserId } from './services/session.ts';
import { socketUrl } from './services/socketUrl.ts';

async function start(): Promise<void> {
  if (window.location.pathname === '/') forgetVisitor();
  // Absolute, as the page may be at any path
  const config = await (await fetch('/config.json')).json() as { api_url: string };
  const connection = createConnection({ url: socketUrl(config.api_url, window.location.origin), loadUserId, saveUserId });
  createRoot(document.getElementById('app')!).render(
    <StrictMode>
      <ConnectionContext value={connection}>
        <App />
      </ConnectionContext>
    </StrictMode>
  );
}

void start();
