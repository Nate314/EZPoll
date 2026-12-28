import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { loadConfig } from './config.ts';
import { startServer, type TestServer } from './testing.ts';

let server: TestServer;
let distDir: string;

before(async () => {
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezpoll-dist-'));
  fs.mkdirSync(path.join(distDir, 'assets'));
  fs.writeFileSync(path.join(distDir, 'index.html'), '<title>EZPoll</title>');
  fs.writeFileSync(path.join(distDir, 'assets', 'index-abc123.js'), '1');
  server = await startServer({ distDir });
});
after(async () => {
  await server.stop();
  fs.rmSync(distDir, { recursive: true, force: true });
});

const get = (url: string) => fetch(server.url + url);

describe('the client', () => {
  for (const url of ['/', '/index.html', '/home', '/question', '/some/unknown/page', '/123e4567-e89b-42d3-a456-426614174000']) {
    test(`${url} is the app, checked for a new build on every load`, async () => {
      const response = await get(url);
      assert.equal(response.status, 200);
      assert.match(await response.text(), /EZPoll/);
      assert.equal(response.headers.get('cache-control'), 'no-cache');
    });
  }

  test('a built asset is cached for good', async () => {
    const response = await get('/assets/index-abc123.js');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control')!, /immutable/);
  });

  test('config.json says that the server is at the origin of the page', async () => {
    const response = await get('/config.json');
    assert.deepEqual(await response.json(), { api_url: '' });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  for (const url of ['/missing.js', '/assets/nope.css', '/api/nope', '/api']) {
    test(`${url} is a 404, never the app`, async () => {
      const response = await get(url);
      assert.equal(response.status, 404);
      assert.doesNotMatch(await response.text(), /EZPoll|node_modules/);
    });
  }
});

test('the health check answers', async () => {
  const response = await get('/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, app: 'ezpoll' });
});

for (const url of ['/', '/home', '/config.json', '/assets/index-abc123.js', '/missing.js', '/api/health', '/%']) {
  test(`${url} has the security headers and does not name the server`, async () => {
    const { headers } = await get(url);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('x-frame-options'), 'DENY');
    assert.equal(headers.get('referrer-policy'), 'no-referrer');
    assert.match(headers.get('permissions-policy')!, /camera=\(\), microphone=\(\), geolocation=\(\)/);
    assert.equal(headers.get('cross-origin-opener-policy'), 'same-origin');
    const policy = headers.get('content-security-policy')!;
    assert.match(policy, /default-src 'self'; script-src 'self'; style-src 'self'/);
    assert.doesNotMatch(policy, /unsafe|\*/);
    assert.equal(headers.get('x-powered-by'), null);
  });
}

test('an error is answered without a stack trace', async () => {
  const unbuilt = await startServer({ distDir: path.join(distDir, 'nope') });
  const response = await fetch(unbuilt.url);
  assert.equal(response.status, 404);
  assert.equal(await response.text(), 'Not Found');
  await unbuilt.stop();
});

test('settings come from the environment, with defaults', () => {
  const defaults = loadConfig({});
  assert.deepEqual([defaults.port, defaults.allowedOrigins, defaults.createLimitPerMinute], [3000, [], 20]);
  const set = loadConfig({ PORT: '8080', ALLOWED_ORIGINS: 'https://a.example, http://b.example,', CREATE_LIMIT_PER_MINUTE: '5', DATABASE_PATH: '/x/y.sqlite' });
  assert.deepEqual([set.port, set.allowedOrigins, set.createLimitPerMinute, set.databasePath],
    [8080, ['https://a.example', 'http://b.example'], 5, '/x/y.sqlite']);
  assert.deepEqual([defaults, loadConfig({ TRUST_PROXY: '' }), loadConfig({ TRUST_PROXY: '1' })].map(({ trustProxy }) => trustProxy),
    [false, false, true]);
  assert.throws(() => loadConfig({ TRUST_PROXY: 'yes' }), /TRUST_PROXY/);
  assert.throws(() => loadConfig({ PORT: 'abc' }), /PORT/);
  assert.throws(() => loadConfig({ CREATE_LIMIT_PER_MINUTE: '-1' }), /CREATE_LIMIT_PER_MINUTE/);
});
