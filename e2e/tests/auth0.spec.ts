import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeAuth0 } from '@nathangawith/users-local/testing';
import { build } from 'vite';
import { startServer, type TestServer } from '../../server/testing.ts';
import { Actor } from '../support/actor.ts';
import { expect, test } from '../support/fixtures.ts';
import { Monitor } from '../support/monitor.ts';

// The page as it is published, without the pretend sign-in. A stand-in for Auth0 is at another address, as the real one is

let auth0: Awaited<ReturnType<typeof startFakeAuth0>>;
let server: TestServer;
let distDir: string;

test.beforeAll(async () => {
  auth0 = await startFakeAuth0();
  distDir = mkdtempSync(path.join(os.tmpdir(), 'ezpoll-e2e-'));
  process.env.VITE_USERS_CONFIG = JSON.stringify({ ...auth0.config, apiUrl: '' });
  await build({ build: { outDir: distDir }, logLevel: 'warn' });
  delete process.env.VITE_USERS_CONFIG;
  server = await startServer({ distDir, signIn: { USERS_CONFIG: JSON.stringify({ ...auth0.config, apiUrl: '' }) } });
});
test.afterAll(async () => {
  await server?.stop();
  await auth0?.close();
  if (distDir) rmSync(distDir, { recursive: true, force: true });
});

test('@smoke a poll is still there after the visit to Auth0, and belongs to whoever signed in', async ({ context }) => {
  // Nobody has settings yet
  await context.route('**/api/settings/*', route => route.fulfill({ json: { settings: {}, updatedAt: null } }));
  const page = await context.newPage();
  const monitor = new Monitor();
  monitor.attach(page);
  const actor = new Actor(context, page, monitor, server.url.replace('127.0.0.1', 'localhost'));
  await actor.createPollViaUi('Fibonacci');
  const poll = await actor.sessionGuid();

  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Name').fill('Ada');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await actor.waitForQuestion();
  await expect(actor.accountButton()).toBeVisible();
  expect(await actor.sessionGuid()).toBe(poll);
  await expect(actor.showResultsButton()).toBeVisible();

  await actor.openHome();
  await expect(page.locator('.my-polls li')).toHaveText(/^Fibonacci/);
  // The stand-in's pictures are not on https, as real ones are, so the policy refuses them
  expect(monitor.problems().filter(problem => !problem.includes(`${auth0.config.domain}/picture`))).toEqual([]);
});
