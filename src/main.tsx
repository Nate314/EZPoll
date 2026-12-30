import { findBackend } from '@nathangawith/users/client';
import { UsersProvider } from '@nathangawith/users/react';
import '@nathangawith/users/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './index.css';
import { createConnection } from './services/connection.ts';
import { ConnectionContext } from './services/connectionContext.ts';
import { forgetVisitor, loadUserId, saveUserId } from './services/session.ts';
import { socketUrl } from './services/socketUrl.ts';
import { users } from './users.ts';

// Where the server is: `api_url`, or with `find_backend` where the list at users.nathangawith.com says that it is now
type Config = { api_url: string; find_backend?: boolean };

async function start(): Promise<void> {
  const { pathname, search } = window.location;
  // Auth0 sends people back to the root too, with a `state`, on their way to the page where they signed in
  if (pathname === '/' && !new URLSearchParams(search).has('state')) forgetVisitor();
  localStorage.removeItem('theme'); // the choice of a button that is gone
  // Absolute, as the page may be at any path
  const { api_url: builtIn, find_backend: find } = await (await fetch('/config.json')).json() as Config;
  const server = find ? findBackend('ezpoll', builtIn) : builtIn;
  const connection = createConnection({
    url: socketUrl(server, window.location.origin), loadUserId, saveUserId, getToken: users.getToken,
  });
  createRoot(document.getElementById('app')!).render(
    <StrictMode>
      <UsersProvider client={users}>
        <ConnectionContext value={connection}>
          <App />
        </ConnectionContext>
      </UsersProvider>
    </StrictMode>
  );
}

void start();
