import assert from 'node:assert/strict';
import net, { type Socket } from 'node:net';
import { afterEach, beforeEach, test } from 'node:test';
import { startFakeAuth0 } from '@nathangawith/users-local/testing';
import { WebSocketServer } from 'ws';
import { TestClient } from '../../server/testClient.ts';
import { startServer, UNKNOWN, until, YES, YES_NO, type TestServer } from '../../server/testing.ts';
import type { SessionState } from '../../shared/types.ts';
import { ConnectionLost, createConnection, RequestRefused, type Connection, type ConnectionOptions } from './connection.ts';
import { socketUrl } from './socketUrl.ts';

let server: TestServer;
const open: { close(): void }[] = [];

// A page's connection, with its user ID in a variable instead of sessionStorage
function page(userId: string | null = null, options: Partial<ConnectionOptions> = {}) {
  const stored = { userId };
  const connection = createConnection({
    url: socketUrl('', server.url), loadUserId: () => stored.userId, saveUserId: id => { stored.userId = id; },
    retryMs: 10, ...options,
  });
  open.push(connection);
  return { connection, stored };
}
const connected = (connection: Connection) => until(() => connection.isConnected(), 'the connection');

beforeEach(async () => { server = await startServer(); });
afterEach(async () => {
  while (open.length) open.pop()!.close();
  await server.stop();
});

test('a new visitor gets a user, and requests made before that wait for it', async () => {
  const { connection, stored } = page();
  assert.equal((await connection.request('GET_QUESTIONS', null)).length, 4);
  assert.match(stored.userId!, /^[0-9a-f-]{36}$/);
});

test('a returning visitor keeps their user', async () => {
  const first = page();
  await connected(first.connection);
  const second = page(first.stored.userId);
  await connected(second.connection);
  assert.equal(second.stored.userId, first.stored.userId);
});

for (const stale of [UNKNOWN, 'undefined']) {
  test(`a stored user the server does not know (${stale}) is replaced`, async () => {
    const { connection, stored } = page(stale);
    await connected(connection);
    assert.notEqual(stored.userId, stale);
    assert.ok((await connection.request('CREATE_SESSION', { questionId: YES_NO })).sessionId);
  });
}

test('somebody who is signed in is the same user on every device, also after the connection is made again', async () => {
  const auth0 = await startFakeAuth0();
  open.push(auth0);
  const { url, stop } = await startServer({ signIn: { USERS_CONFIG: JSON.stringify(auth0.config) } });
  const device = () => page(null, { url: socketUrl('', url), getToken: () => auth0.token({ id: 'github|ada' }) });
  const [phone, laptop] = [device(), device()];
  for (const { connection } of [phone, laptop]) await connected(connection);
  assert.equal(phone.connection.isSignedIn(), true);
  assert.equal(laptop.stored.userId, phone.stored.userId);

  phone.connection.drop();
  await connected(phone.connection);
  assert.equal(phone.connection.isSignedIn(), true);
  assert.equal(laptop.stored.userId, phone.stored.userId);
  while (open.length) open.pop()!.close();
  await stop();
});

for (const [what, getToken] of [
  ['fails', () => Promise.reject(new Error('Auth0 is down'))],
  ['never answers', () => new Promise<null>(() => undefined)],
] as const) {
  test(`when asking for the sign-in ${what}, somebody is a visitor and can take part`, async () => {
    const { connection, stored } = page(null, { getToken, tokenTimeoutMs: 50 });
    assert.equal((await connection.request('GET_QUESTIONS', null)).length, 4);
    assert.equal(connection.isSignedIn(), false);
    assert.ok(stored.userId);
  });
}

test('a sign-in that could not be checked is tried again', async () => {
  let down = true;
  const auth0 = await startFakeAuth0();
  open.push(auth0);
  const { url, stop } = await startServer({ signIn: { USERS_CONFIG: JSON.stringify(auth0.config) } });
  const { connection } = page(null, {
    url: socketUrl('', url), recheckMs: 30, getToken: async () => (down ? Promise.reject(new Error('no network')) : auth0.token()),
  });
  await connected(connection);
  assert.equal(connection.isSignedIn(), false);
  down = false;
  await until(() => connection.isSignedIn(), 'the sign-in');
  while (open.length) open.pop()!.close();
  await stop();
});

test('nobody is asked again when nobody is signed in', async () => {
  let asked = 0;
  const { connection } = page(null, { recheckMs: 10, getToken: async () => { asked++; return null; } });
  await connected(connection);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(asked, 1);
});

test('a sign-in that arrives after the connection was lost does not disturb the next one', async () => {
  const answers: ((token: null) => void)[] = [];
  const { connection } = page(null, { getToken: () => new Promise(resolve => answers.push(resolve)), tokenTimeoutMs: 5000 });
  await until(() => answers.length === 1, 'the first question');
  connection.drop();
  await until(() => answers.length === 2, 'the second question');
  answers[0](null);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(connection.isConnected(), false);
  answers[1](null);
  await connected(connection);
});

test('a refusal rejects with the reason and keeps the connection', async () => {
  const { connection } = page();
  await assert.rejects(connection.request('JOIN_SESSION', { sessionId: UNKNOWN }),
    (error: Error) => error instanceof RequestRefused && error.message === 'Session not found');
  assert.equal(connection.isConnected(), true);
});

test('updates reach every listener until it stops listening', async () => {
  const { connection } = page();
  await connection.request('CREATE_SESSION', { questionId: YES_NO });
  const states: SessionState[] = [];
  const stop = connection.onState(state => states.push(state));
  await connection.request('ANSWER', { answerId: YES });
  assert.equal(states.length, 1);
  stop();
  await connection.request('PARTICIPATE', null);
  assert.equal(states.length, 1);
});

test('onConnected calls at once when connected, and again as the same user after the server restarts', async () => {
  const { connection, stored } = page();
  await connected(connection);
  let calls = 0;
  connection.onConnected(() => { calls += 1; });
  assert.equal(calls, 1);

  const { port } = server;
  const user = stored.userId;
  await server.stop();
  await until(() => !connection.isConnected(), 'the loss');
  const waiting = connection.request('GET_QUESTIONS', null); // made while there is no connection
  server = await startServer({ port });
  assert.equal((await waiting).length, 4);
  assert.equal(calls, 2);
  assert.notEqual(stored.userId, user); // this server's polls were in memory, so it does not know the user
});

test('listeners rejoin before the requests that waited are sent', async () => {
  const { connection } = page();
  const { sessionId } = await connection.request('CREATE_SESSION', { questionId: YES_NO });
  const other = await TestClient.connect(server.url, null);
  open.push(other);
  await other.ok('JOIN_SESSION', { sessionId });
  connection.onConnected(() => { connection.request('JOIN_SESSION', { sessionId }).catch(() => undefined); });
  connection.drop();
  await connection.request('REVEAL', { questionId: YES_NO }); // needs the session to be joined
  await until(() => other.states.at(-1)?.revealed === true, 'the results');
});

test('a request that was sent when the connection dropped rejects instead of hanging', async () => {
  const { connection } = page();
  await connected(connection);
  const request = connection.request('GET_QUESTIONS', null);
  connection.drop();
  await assert.rejects(request, ConnectionLost);
  await connected(connection);
});

test('a server that stops answering is given up, and tried again', async () => {
  let connections = 0;
  const silent = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  silent.on('connection', () => { connections += 1; });
  await new Promise(resolve => silent.once('listening', resolve));
  const { port } = silent.address() as { port: number };
  const { connection } = page(null, { url: `ws://127.0.0.1:${port}`, answerTimeoutMs: 30 });
  await until(() => connections >= 2, 'a second try');
  assert.equal(connection.isConnected(), false);
  connection.close();
  for (const ws of silent.clients) ws.terminate();
  await new Promise(resolve => silent.close(resolve));
});

test('an attempt to connect that hangs is given up, and tried again', async () => {
  let attempts = 0;
  const sockets: Socket[] = [];
  // Accepts the connection but never answers the WebSocket handshake
  const hanging = net.createServer(socket => {
    attempts += 1;
    sockets.push(socket);
    socket.on('error', () => undefined);
  });
  await new Promise<void>(resolve => hanging.listen(0, '127.0.0.1', resolve));
  const { port } = hanging.address() as { port: number };
  const { connection } = page(null, { url: `ws://127.0.0.1:${port}`, answerTimeoutMs: 30 });
  try {
    await until(() => attempts >= 2, 'a second try');
  } finally {
    connection.close();
    for (const socket of sockets) socket.destroy();
    hanging.close();
  }
});

test('a quiet connection is checked', async () => {
  const { connection } = page(null, { checkMs: 20, answerTimeoutMs: 200 });
  await connected(connection);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(connection.isConnected(), true);
});

test('a refused new user is asked for again later instead of leaving the page stuck', async () => {
  await server.stop();
  server = await startServer({ createLimitPerMinute: 1 });
  const first = page();
  await connected(first.connection);
  const second = page();
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(second.connection.isConnected(), false);
  second.stored.userId = first.stored.userId; // stands in for the minute passing
  await connected(second.connection);
});
