import type { BrowserContext } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { SOCKET_PATH, UNKNOWN_SESSION } from '../../shared/messages.ts';
import { Actor } from '../support/actor.ts';
import * as backend from '../support/backend.ts';
import { config } from '../support/config.ts';
import { expect, test } from '../support/fixtures.ts';
import { Monitor } from '../support/monitor.ts';

// The page as it is on Firebase Hosting, apart from its server. Every address is made up, and nothing leaves the computer
const SITE = 'https://ezpoll.example';
const LIST = 'https://users.nathangawith.com/api/backends';
const OLD = 'https://home.example/ezpoll';
const NEW = 'https://google.example';

const root = path.join(import.meta.dirname, '../..');
const dist = path.join(root, 'dist-local');

type Rule = { source: string; headers: { key: string; value: string }[] };
const rules = (JSON.parse(readFileSync(path.join(root, 'firebase.json'), 'utf8')) as { hosting: { headers: Rule[] } }).hosting.headers;
const headers = Object.fromEntries(rules.find(rule => rule.source === '**')!.headers.map(({ key, value }) => [key, value]));

async function openSite(context: BrowserContext, list: () => Promise<string | null>): Promise<Actor> {
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.href === LIST) {
      const server = await list();
      if (server === null) return route.abort();
      return route.fulfill({ json: { ezpoll: server }, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    if (url.origin !== SITE) return route.abort();
    if (url.pathname === '/config.json') return route.fulfill({ json: { api_url: OLD, find_backend: true } });
    const file = path.join(dist, url.pathname);
    const found = url.pathname !== '/' && existsSync(file);
    return route.fulfill({ path: found ? file : path.join(dist, 'index.html'), headers });
  });
  const page = await context.newPage();
  const monitor = new Monitor();
  monitor.attach(page);
  return new Actor(context, page, monitor, SITE);
}

// Puts the server of these tests at another address
const serve = (context: BrowserContext, server: string) => context.routeWebSocket(server.replace(/^http/, 'ws') + SOCKET_PATH, route => {
  const socket = new WebSocket(config.baseUrl.replace(/^http/, 'ws') + SOCKET_PATH);
  const opened = new Promise(resolve => socket.once('open', resolve));
  route.onMessage(message => void opened.then(() => socket.send(message)));
  route.onClose(() => socket.close());
  socket.on('message', data => route.send(String(data)));
});

// A server without any polls
const serveNothing = (context: BrowserContext, server: string) => context.routeWebSocket(server.replace(/^http/, 'ws') + SOCKET_PATH, route => {
  route.onMessage(message => {
    const { id, type } = JSON.parse(String(message)) as { id: number; type: string };
    route.send(JSON.stringify(type === 'IDENTIFY'
      ? { type: 'REPLY', id, payload: { userId: crypto.randomUUID() } }
      : { type: 'ERROR', id, error: UNKNOWN_SESSION }));
  });
});

test.describe('a page whose server is somewhere else', () => {
  test('@smoke an invite link still opens its poll when the server has moved', async ({ context, questions }) => {
    const sessionGuid = await backend.createSession(await backend.newUser(), questions['Yes/No'].id);
    await serveNothing(context, OLD);
    await serve(context, NEW);
    let answer!: (server: string) => void;
    let asked = 0;
    const actor = await openSite(context, () => (asked++ ? Promise.resolve(NEW) : new Promise(resolve => { answer = resolve; })));

    await actor.goto(`/${sessionGuid}`);
    // The old server does not know the poll, so the link is gone from the address before the list answers
    await expect(actor.page).toHaveURL(`${SITE}/home`);
    answer(NEW);
    await actor.waitForQuestion();
    expect(await actor.answerLabels()).toEqual(['Yes', 'No']);
    expect(await actor.sessionGuid()).toBe(sessionGuid);

    // The next page goes there at once
    await actor.goto('/question');
    await actor.waitForQuestion();
    await expect.poll(() => asked).toBe(3);
    expect([...actor.monitor.consoleErrors, ...actor.monitor.pageErrors]).toEqual([]);
  });

  test('it works while the list does not answer', async ({ context }) => {
    await serve(context, OLD);
    const actor = await openSite(context, async () => null);
    await actor.createPollViaUi('Yes/No');
    expect(await actor.answerLabels()).toEqual(['Yes', 'No']);
  });
});
