import { issuerOf, usersConfig } from '@nathangawith/users';
import { openUsersAuth, type UsersAuth } from '@nathangawith/users/server';
import express, { type ErrorRequestHandler } from 'express';
import http from 'node:http';
import path from 'node:path';
import type { Config } from './config.ts';
import { openDatabase } from './database.ts';
import { createPolls } from './polls.ts';
import { attachSockets } from './sockets.ts';

// firebase.json sends the same headers for the client it hosts, but lets it connect to any server.
// Signing in needs Auth0, the settings at users.nathangawith.com, and the pictures of the people, which can be anywhere
const securityHeaders = (signInServers: string) => ({
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; font-src 'self'; " +
    `connect-src 'self' ${signInServers}; ` + "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
});

// A malformed address, or a file that vanished while it was sent. Express's own page would show a stack trace
const plainError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = typeof error?.status === 'number' ? error.status : 500;
  if (status >= 500) console.error('Error answering a request:', error);
  res.sendStatus(status);
};

async function createApp({ distDir, signIn }: Config): Promise<{ app: express.Express; auth: UsersAuth }> {
  const app = express();
  app.disable('x-powered-by');
  const { domain, apiUrl } = usersConfig(signIn.USERS_CONFIG);
  const headers = securityHeaders([issuerOf(domain), ...(apiUrl && [`${apiUrl}/`])].join(' '));
  app.use((_req, res, next) => {
    res.set(headers);
    next();
  });
  const auth = await openUsersAuth(app, signIn);

  // Its name is for whoever moves the server: other apps answer here too
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'ezpoll' });
  });

  // Where the client finds the server: here. The Firebase workflow writes its own config.json, with a list that says where
  app.get('/config.json', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ api_url: '' });
  });

  // Vite names everything in assets/ by its content, so browsers may keep it for good; the rest is checked on each load
  const assets = path.join(distDir, 'assets') + path.sep;
  app.use(express.static(distDir, {
    setHeaders: (res, file) => {
      res.setHeader('Cache-Control', file.startsWith(assets) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }));

  // Every other address is a page of the client, except for a missing file or API route
  app.use((req, res) => {
    if (path.extname(req.path) || /^\/api(\/|$)/.test(req.path)) {
      res.sendStatus(404);
      return;
    }
    res.set('Cache-Control', 'no-cache').sendFile('index.html', { root: distDir });
  });
  app.use(plainError);
  return { app, auth };
}

// Not listening yet. `close` drops every connection and closes the database
export async function createServer(config: Config): Promise<{ server: http.Server; close(): Promise<void> }> {
  const { app, auth } = await createApp(config);
  const db = openDatabase(config.databasePath);
  const server = http.createServer(app);
  const wss = attachSockets(server, createPolls(db), config, auth);

  async function close(): Promise<void> {
    const socketsClosed = new Promise(resolve => wss.close(resolve));
    for (const ws of wss.clients) ws.terminate();
    await socketsClosed;
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    db.close();
  }
  return { server, close };
}
