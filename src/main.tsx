import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './index.css';
import { findBackend } from './services/backend.ts';
import { createConnection } from './services/connection.ts';
import { ConnectionContext } from './services/connectionContext.ts';
import { forgetVisitor, loadUserId, saveUserId } from './services/session.ts';
import { socketUrl } from './services/socketUrl.ts';

// Where the server is: `api_url`, or where the list at `backend_list` says that it is now
type Config = { api_url: string; backend_list?: string };

async function start(): Promise<void> {
  if (window.location.pathname === '/') forgetVisitor();
  // Absolute, as the page may be at any path
  const { api_url: builtIn, backend_list: list } = await (await fetch('/config.json')).json() as Config;
  const server = list ? findBackend(list, builtIn) : builtIn;
  const connection = createConnection({ url: socketUrl(server, window.location.origin), loadUserId, saveUserId });
  createRoot(document.getElementById('app')!).render(
    <StrictMode>
      <ConnectionContext value={connection}>
        <App />
      </ConnectionContext>
    </StrictMode>
  );
}

void start();
