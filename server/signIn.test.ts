import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, before, describe, test } from 'node:test';
import { startFakeAuth0 } from '@nathangawith/users-local/testing';
import type { Config } from './config.ts';
import { TestClient } from './testClient.ts';
import { FIBONACCI, NO, startServer, until, YES, YES_NO, type TestServer } from './testing.ts';

const auth0 = await startFakeAuth0();
const signIn = { USERS_CONFIG: JSON.stringify(auth0.config) };
let server: TestServer;
const clients: TestClient[] = [];
const extraServers: TestServer[] = [];

async function start(overrides: Partial<Config>): Promise<TestServer> {
  const extra = await startServer(overrides);
  extraServers.push(extra);
  return extra;
}

async function connect(url = server.url): Promise<TestClient> {
  const client = await TestClient.connect(url);
  clients.push(client);
  return client;
}

// A connection of somebody who is signed in, with the ID that their tab had before
async function signedIn(name: string, visitorId: string | null = null) {
  const client = await connect();
  const reply = await client.ok('IDENTIFY', { userId: visitorId, token: await auth0.token({ id: `github|${name}` }) });
  return { client, ...reply };
}

async function visitor() {
  const client = await connect();
  return { client, ...await client.ok('IDENTIFY', { userId: null }) };
}

const counts = (client: TestClient) => {
  const state = client.states.at(-1);
  return state && !state.revealed ? `${state.answeredCount}/${state.participantCount}` : undefined;
};

before(async () => { server = await startServer({ signIn }); });
after(async () => {
  await server.stop();
  await auth0.close();
});
afterEach(async () => {
  while (clients.length) clients.pop()!.close();
  while (extraServers.length) await extraServers.pop()!.stop();
});

describe('somebody who is signed in', () => {
  test('is the same user on every connection, and a different one than anybody else', async () => {
    const [phone, laptop, other] = [await signedIn('ada'), await signedIn('ada'), await signedIn('grace')];
    assert.equal(phone.signedIn, true);
    assert.equal(laptop.userId, phone.userId);
    assert.notEqual(other.userId, phone.userId);
  });

  test('goes on hosting from another device', async () => {
    const [phone, laptop] = [await signedIn('ada'), await signedIn('ada')];
    const { sessionId } = await phone.client.ok('CREATE_SESSION', { questionId: YES_NO });
    assert.equal((await laptop.client.ok('JOIN_SESSION', { sessionId })).isHost, true);
    await laptop.client.ok('REVEAL', { questionId: YES_NO });
  });

  test('counts once, and every device hears what they answered, but nobody else does', async () => {
    const [phone, laptop, host] = [await signedIn('ada'), await signedIn('ada'), await visitor()];
    const { sessionId } = await host.client.ok('CREATE_SESSION', { questionId: YES_NO });
    const alone = await phone.client.ok('JOIN_SESSION', { sessionId });
    assert.deepEqual([alone.mine, alone.elsewhere], [{ counted: false, answerId: null }, false]);
    await phone.client.ok('ANSWER', { answerId: NO });
    const second = await laptop.client.ok('JOIN_SESSION', { sessionId });
    assert.deepEqual([second.mine, second.elsewhere], [{ counted: true, answerId: NO }, true]);
    await phone.client.ok('ANSWER', { answerId: YES });
    await until(() => laptop.client.mine?.answerId === YES, 'the new answer');
    await until(() => host.client.states.length >= 2, 'the updates');
    assert.deepEqual(host.client.mine, { counted: false, answerId: null });
    await laptop.client.ok('PARTICIPATE', null);
    await until(() => counts(host.client) === '1/1', 'one participant');
  });

  test('owns the poll that they started before they signed in', async () => {
    for (const name of ['new to EZPoll', 'ada']) { // without an account here, and with one
      if (name === 'ada') await signedIn(name);
      const before = await visitor();
      const { sessionId } = await before.client.ok('CREATE_SESSION', { questionId: YES_NO });
      const after = await signedIn(name, before.userId);
      assert.equal((await after.client.ok('JOIN_SESSION', { sessionId })).isHost, true);
      assert.equal((await after.client.ok('MY_POLLS', null))[0].sessionId, sessionId);
    }
  });

  test('keeps an account that an unknown or damaged visitor ID comes with', async () => {
    const { userId } = await signedIn('ada');
    assert.equal((await signedIn('ada', '123e4567-e89b-42d3-a456-426614174000')).userId, userId);
    assert.equal(await (await connect()).error('IDENTIFY', { userId: 'x', token: await auth0.token() }), 'Invalid request');
  });
});

describe('an account belongs to one person', () => {
  test('its ID is worth nothing without the sign-in', async () => {
    const { userId } = await signedIn('ada');
    const client = await connect();
    assert.equal(await client.error('IDENTIFY', { userId }), 'User not found');
    for (const token of ['nonsense', '', null, 5, await auth0.token({ id: 'github|ada' }, { expiresIn: -10 })]) {
      assert.equal(await client.error('IDENTIFY', { userId, token }), 'User not found', String(token));
    }
  });

  test('somebody else who signs in in the same tab gets nothing of it', async () => {
    const ada = await signedIn('ada');
    const { sessionId } = await ada.client.ok('CREATE_SESSION', { questionId: YES_NO });
    const eve = await signedIn('eve', ada.userId);
    assert.notEqual(eve.userId, ada.userId);
    assert.equal((await eve.client.ok('JOIN_SESSION', { sessionId })).isHost, false);
    assert.deepEqual(await eve.client.ok('MY_POLLS', null), []);
  });

  test('a connection cannot change to it later', async () => {
    const { client } = await visitor();
    assert.equal(await client.error('IDENTIFY', { userId: null, token: await auth0.token({ id: 'github|ada' }) }), 'Already identified');
  });
});

describe('without a sign-in', () => {
  test('nothing has changed for visitors', async () => {
    const { userId, ...rest } = await visitor();
    assert.deepEqual(rest.signedIn, undefined);
    assert.deepEqual(await (await connect()).ok('IDENTIFY', { userId, token: null }), { userId });
  });

  test('a sign-in that cannot be checked makes a visitor and says so, so people can vote while Auth0 is down', async () => {
    const gone = await startFakeAuth0();
    const token = await gone.token();
    await gone.close();
    const { url } = await start({ signIn: { USERS_CONFIG: JSON.stringify(gone.config) } });
    const reply = await (await connect(url)).ok('IDENTIFY', { userId: null, token });
    assert.equal(reply.signedIn, false);
  });
});

test('my polls are the ones that I host, the newest first, each with its question and date', async () => {
  const { client } = await signedIn('list');
  assert.deepEqual(await client.ok('MY_POLLS', null), []);
  const start = Date.now();
  const first = await client.ok('CREATE_SESSION', { questionId: YES_NO });
  const second = await client.ok('CREATE_SESSION', { questionId: YES_NO });
  await client.ok('NEXT_QUESTION', { questionId: FIBONACCI });
  const polls = await client.ok('MY_POLLS', null);
  assert.deepEqual(polls.map(({ sessionId, question }) => [sessionId, question]), [
    [second.sessionId, 'Fibonacci'], [first.sessionId, 'Yes/No'],
  ]);
  for (const { createdAt } of polls) assert.ok(createdAt! >= start && createdAt! <= Date.now());
});

test('polls from before there were accounts stay, without a date', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ezpoll-old-'));
  const databasePath = path.join(folder, 'ezpoll.sqlite');
  const [host, poll] = ['123e4567-e89b-42d3-a456-426614174001', '123e4567-e89b-42d3-a456-426614174002'];
  await (await startServer({ databasePath })).stop();
  const db = new DatabaseSync(databasePath);
  db.exec(`DROP TABLE accounts; ALTER TABLE sessions DROP COLUMN created_at;
    INSERT INTO users (id) VALUES ('${host}'); INSERT INTO sessions (id, host_id, question_id) VALUES ('${poll}', '${host}', '${YES_NO}')`);
  db.close();
  for (const visitorId of [host, null]) {
    const { url } = await start({ databasePath, signIn });
    const client = await connect(url);
    await client.ok('IDENTIFY', { userId: visitorId, token: await auth0.token() });
    assert.deepEqual(await client.ok('MY_POLLS', null), [{ sessionId: poll, question: 'Yes/No', createdAt: null }]);
    await extraServers.pop()!.stop();
  }
  fs.rmSync(folder, { recursive: true, force: true });
});

describe('the pretend sign-in for local copies', () => {
  const localToken = (url: string) => fetch(`${url}/api/local-sign-in`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"username":"Ada"}',
  });

  test('works when it is asked for', async () => {
    const { url } = await start({ signIn: { LOCAL_SIGN_IN: '1' } });
    const { token } = await (await localToken(url)).json() as { token: string };
    assert.equal((await (await connect(url)).ok('IDENTIFY', { userId: null, token })).signedIn, true);
    // Another server does not know who that is
    assert.equal((await (await connect()).ok('IDENTIFY', { userId: null, token })).signedIn, undefined);
  });

  test('is not there otherwise, and a published server does not start with it', async () => {
    assert.equal((await localToken(server.url)).status, 404);
    await assert.rejects(startServer({ signIn: { LOCAL_SIGN_IN: '1', PUBLISHED: '1' } }), /PUBLISHED/);
    await assert.rejects(startServer({ signIn: { ...signIn, PUBLISHED: '1' } }), /PUBLISHED/);
  });
});

test('the answer of a revealed poll is still known when somebody comes back', async () => {
  const [ada, host] = [await signedIn('ada'), await visitor()];
  const { sessionId } = await host.client.ok('CREATE_SESSION', { questionId: YES_NO });
  await ada.client.ok('JOIN_SESSION', { sessionId });
  await ada.client.ok('ANSWER', { answerId: YES });
  await host.client.ok('REVEAL', { questionId: YES_NO });
  assert.equal((await (await signedIn('ada')).client.ok('JOIN_SESSION', { sessionId })).mine?.answerId, YES);
});
