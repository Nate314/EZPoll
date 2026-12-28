import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import type { Config } from './config.ts';
import { TestClient } from './testClient.ts';
import { EIGHT, FIBONACCI, NO, startServer, UNKNOWN, until, YES, YES_NO, type TestServer } from './testing.ts';

const ALLOWED = 'https://ezpoll.example';
const INJECTION = "x'; DROP TABLE responses;--";

let server: TestServer;
const clients: TestClient[] = [];
const extraServers: TestServer[] = [];

const connect = async (userId?: string | null, url = server.url, origin?: string) => {
  const client = await TestClient.connect(url, userId, origin);
  clients.push(client);
  return client;
};
const start = async (overrides: Partial<Config>) => {
  const extra = await startServer(overrides);
  extraServers.push(extra);
  return extra;
};

// What somebody hears who asks for a new user through a proxy that sends this header
async function newUserFrom(forwardedFor: string, url: string): Promise<string | undefined> {
  const client = new TestClient(url, undefined, { 'X-Forwarded-For': forwardedFor });
  clients.push(client);
  await client.opened();
  return client.error('IDENTIFY', { userId: null });
}

// A host and a guest in one open Yes/No poll, neither counted yet
async function createPoll() {
  const [host, guest] = [await connect(null), await connect(null)];
  const { sessionId } = await host.ok('CREATE_SESSION', { questionId: YES_NO });
  await guest.ok('JOIN_SESSION', { sessionId });
  return { host, guest, sessionId };
}

const counts = (client: TestClient) => {
  const state = client.states.at(-1);
  return state && !state.revealed ? [state.answeredCount, state.participantCount] : undefined;
};
const countsAre = (client: TestClient, answered: number, participants: number) =>
  until(() => String(counts(client)) === `${answered},${participants}`, `${answered} / ${participants}, saw ${counts(client)}`);

before(async () => { server = await startServer({ allowedOrigins: [ALLOWED] }); });
after(() => server.stop());
afterEach(async () => {
  while (clients.length) clients.pop()!.close();
  while (extraServers.length) await extraServers.pop()!.stop();
});

describe('origins', () => {
  for (const origin of ['https://evil.example', 'http://127.0.0.1:1', 'http://localhost', 'null']) {
    test(`${origin} is refused with a 403`, async () => {
      await assert.rejects(new TestClient(server.url, origin).opened(), /403/);
    });
  }

  test("an allowed origin, the server's own origin and a script without one connect", async () => {
    for (const origin of [ALLOWED, server.url, undefined]) {
      assert.equal((await (await connect(null, server.url, origin)).ok('GET_QUESTIONS', null)).length, 4);
    }
  });
});

describe('identity', () => {
  test('a new user gets an ID that works on a later connection', async () => {
    const { userId } = await (await connect()).ok('IDENTIFY', { userId: null });
    assert.deepEqual(await (await connect()).ok('IDENTIFY', { userId }), { userId });
  });

  test('nothing but PING works before IDENTIFY', async () => {
    const client = await connect();
    assert.equal(await client.ok('PING', null), null);
    for (const type of ['GET_QUESTIONS', 'CREATE_SESSION', 'JOIN_SESSION', 'PARTICIPATE', 'REVEAL']) {
      assert.equal(await client.error(type, { questionId: YES_NO, sessionId: UNKNOWN }), 'Identify first');
    }
  });

  test('a user the server does not know is refused, and the connection can then ask for a new one', async () => {
    const client = await connect();
    assert.equal(await client.error('IDENTIFY', { userId: UNKNOWN }), 'User not found');
    assert.ok((await client.ok('IDENTIFY', { userId: null })).userId);
  });

  test('a connection stays the user it started as', async () => {
    const { userId: other } = await (await connect()).ok('IDENTIFY', { userId: null });
    const client = await connect();
    const { userId } = await client.ok('IDENTIFY', { userId: null });
    assert.equal(await client.error('IDENTIFY', { userId: other }), 'Already identified');
    assert.equal(await client.error('IDENTIFY', { userId: null }), 'Already identified');
    assert.deepEqual(await client.ok('IDENTIFY', { userId }), { userId });
  });
});

describe('a poll', () => {
  test('everyone in it hears about participants, answers, the results and the next question', async () => {
    const { host, guest, sessionId } = await createPoll();
    await host.ok('PARTICIPATE', null);
    await guest.ok('PARTICIPATE', null);
    for (const client of [host, guest]) await countsAre(client, 0, 2);
    await guest.ok('ANSWER', { answerId: NO });
    for (const client of [host, guest]) await countsAre(client, 1, 2);
    await host.ok('REVEAL', { questionId: YES_NO });
    await until(() => guest.states.at(-1)?.revealed === true, 'the results');
    assert.deepEqual(guest.states.at(-1), {
      sessionId, round: 1, question: { id: YES_NO, description: 'Yes/No' }, revealed: true,
      results: [{ id: YES, description: 'Yes', count: 0 }, { id: NO, description: 'No', count: 1 }], responses: 1,
    });
    await host.ok('NEXT_QUESTION', { questionId: FIBONACCI });
    await countsAre(guest, 0, 0);
    assert.equal(guest.states.at(-1)?.question.description, 'Fibonacci');
  });

  test('opting out lowers the counts', async () => {
    const { host, guest } = await createPoll();
    await host.ok('ANSWER', { answerId: YES });
    await countsAre(guest, 1, 1);
    await host.ok('OPT_OUT', null);
    await countsAre(guest, 0, 0);
  });

  test('joining says who the host is without giving away their ID', async () => {
    const host = await connect();
    const { userId } = await host.ok('IDENTIFY', { userId: null });
    const { sessionId } = await host.ok('CREATE_SESSION', { questionId: YES_NO });
    assert.equal((await host.ok('JOIN_SESSION', { sessionId })).isHost, true);
    const guest = await connect(null);
    assert.equal((await guest.ok('JOIN_SESSION', { sessionId })).isHost, false);
    await host.ok('ANSWER', { answerId: YES });
    await host.ok('REVEAL', { questionId: YES_NO });
    await until(() => guest.states.at(-1)?.revealed === true, 'the results');
    assert.ok(!guest.received.join('').includes(userId));
  });

  test('a guest cannot reveal or move on, and nothing changes', async () => {
    const { host, guest, sessionId } = await createPoll();
    await guest.ok('ANSWER', { answerId: YES });
    assert.equal(await guest.error('REVEAL', { questionId: YES_NO }), 'Only the host can do that');
    assert.equal(await guest.error('NEXT_QUESTION', { questionId: FIBONACCI }), 'Only the host can do that');
    const { state } = await host.ok('JOIN_SESSION', { sessionId });
    assert.deepEqual([state.revealed, state.round, state.question.id], [false, 1, YES_NO]);
  });

  test('an invite in capitals leads to the same poll', async () => {
    const { host, sessionId } = await createPoll();
    const guest = await connect(null);
    assert.equal((await guest.ok('JOIN_SESSION', { sessionId: sessionId.toUpperCase() })).state.sessionId, sessionId);
    await guest.ok('PARTICIPATE', null);
    await countsAre(host, 0, 1);
  });

  test('requests about a poll need one to be joined', async () => {
    const client = await connect(null);
    assert.equal(await client.error('PARTICIPATE', null), 'Join a session first');
    assert.equal(await client.error('ANSWER', { answerId: YES }), 'Join a session first');
    assert.equal(await client.error('JOIN_SESSION', { sessionId: UNKNOWN }), 'Session not found');
    assert.equal(await client.error('PARTICIPATE', null), 'Join a session first');
  });

  test('joining another poll leaves the first', async () => {
    const { host, guest } = await createPoll();
    await guest.ok('PARTICIPATE', null);
    await countsAre(host, 0, 1);
    const other = await createPoll();
    await guest.ok('JOIN_SESSION', { sessionId: other.sessionId });
    await countsAre(host, 0, 0);
    const heard = guest.states.length;
    await host.ok('PARTICIPATE', null);
    await guest.ok('PING', null);
    assert.equal(guest.states.length, heard);
  });
});

describe('leaving', () => {
  test('a closed connection removes its user and their answer', async () => {
    const { host, guest } = await createPoll();
    await host.ok('PARTICIPATE', null);
    await guest.ok('ANSWER', { answerId: YES });
    await countsAre(host, 1, 2);
    guest.close();
    await countsAre(host, 0, 1);
  });

  test('a user with another connection in the poll stays counted until that closes too', async () => {
    const { host, sessionId } = await createPoll();
    const first = await connect();
    const { userId } = await first.ok('IDENTIFY', { userId: null });
    await first.ok('JOIN_SESSION', { sessionId });
    await first.ok('ANSWER', { answerId: YES });
    // The page reconnected before the server noticed that the first connection was gone
    const second = await connect(userId);
    await second.ok('JOIN_SESSION', { sessionId });
    const heard = host.states.length;
    first.close();
    await until(() => host.states.length > heard, 'the update after the close');
    assert.deepEqual(counts(host), [1, 1]);
    second.close();
    await countsAre(host, 0, 0);
  });

  test('results that are shown stay as they were', async () => {
    const { host, guest, sessionId } = await createPoll();
    await guest.ok('ANSWER', { answerId: YES });
    await host.ok('REVEAL', { questionId: YES_NO });
    const closed = guest.closed();
    guest.close();
    await closed;
    const { state } = await host.ok('JOIN_SESSION', { sessionId });
    assert.equal(state.revealed && state.responses, 1);
  });

  test('a connection that stops answering pings is dropped', async () => {
    const quick = await start({ heartbeatMs: 40 });
    const host = await connect(null, quick.url);
    const { sessionId } = await host.ok('CREATE_SESSION', { questionId: YES_NO });
    const guest = await connect(null, quick.url);
    await guest.ok('JOIN_SESSION', { sessionId });
    await guest.ok('PARTICIPATE', null);
    await countsAre(host, 0, 1);
    guest.ws.pause(); // like a phone that lost its signal: nothing is closed, nothing is answered
    await countsAre(host, 0, 0);
    guest.ws.terminate();
  });
});

describe('hostile input', () => {
  test('malformed IDs and payloads are refused, and the server carries on', async () => {
    const { host, sessionId } = await createPoll();
    const badIds = [INJECTION, 'not-a-guid', `${YES_NO}\n`, YES_NO.slice(1), `${YES_NO}0`, YES_NO.replaceAll('-', ''), 7, [YES_NO], { $ne: null }];
    const badPayloads = [null, undefined, 42, 'text', [], {}, ...badIds.map(id => ({ userId: id, questionId: id, sessionId: id, answerId: id }))];
    for (const payload of badPayloads) {
      const what = JSON.stringify(payload);
      assert.equal(await (await connect()).error('IDENTIFY', payload), 'Invalid request', what);
      const client = await connect(null);
      await client.ok('JOIN_SESSION', { sessionId });
      for (const type of ['CREATE_SESSION', 'JOIN_SESSION', 'ANSWER', 'REVEAL', 'NEXT_QUESTION']) {
        assert.equal(await client.error(type, payload), 'Invalid request', `${type} ${what}`);
      }
    }
    const { state } = await host.ok('JOIN_SESSION', { sessionId });
    assert.deepEqual([state.round, counts(host)], [1, undefined]);
  });

  test('messages that are not requests get an error instead of a crash', async () => {
    const client = await connect(null);
    for (const text of ['{not json', '42', 'null', '[]', '"text"', '{}', '{"type":"PING"}', '{"id":"1","type":"PING"}']) {
      assert.deepEqual(await client.raw(text, null), { type: 'ERROR', id: null, error: 'Invalid request' }, text);
    }
    for (const type of ['NOPE', 'constructor', '__proto__', 'toString', 5, null]) {
      const answer = await client.raw(JSON.stringify({ id: 900, type, payload: null }), 900);
      assert.deepEqual(answer, { type: 'ERROR', id: 900, error: 'Unknown request' });
    }
    assert.equal((await client.ok('GET_QUESTIONS', null)).length, 4);
  });

  test('unknown questions and answers to another question are refused', async () => {
    const { host, guest } = await createPoll();
    assert.equal(await host.error('CREATE_SESSION', { questionId: UNKNOWN }), 'Question not found');
    assert.equal(await host.error('NEXT_QUESTION', { questionId: UNKNOWN }), 'Question not found');
    assert.equal(await host.error('REVEAL', { questionId: FIBONACCI }), 'That is not the current question');
    assert.equal(await guest.error('ANSWER', { answerId: EIGHT }), 'That is not an answer to the current question');
  });

  test('an oversized message closes the connection', async () => {
    const client = await connect(null);
    const closed = client.closed();
    client.ws.send(JSON.stringify({ id: 1, type: 'PING', payload: 'x'.repeat(50_000) }));
    assert.equal(await closed, 1009);
    assert.ok(await connect(null));
  });

  test('a flood on one connection is limited without affecting another', async () => {
    const [flooder, bystander] = [await connect(null), await connect(null)];
    const errors = await Promise.all(Array.from({ length: 90 }, () => flooder.error('GET_QUESTIONS', null)));
    assert.equal(errors.filter(error => error === undefined).length, 59); // IDENTIFY was the first of the 60
    assert.ok(errors.slice(59).every(error => error === 'Too many requests'));
    assert.equal((await bystander.ok('GET_QUESTIONS', null)).length, 4);
  });

  test('messages that are not requests count towards that limit', async () => {
    const client = await connect(null);
    for (let i = 0; i < 100; i++) client.ws.send('junk');
    assert.equal(await client.error('PING', null), 'Too many requests');
  });

  test('one address can only create so many users and sessions a minute', async () => {
    const { url } = await start({ createLimitPerMinute: 2 });
    const first = await connect(null, url);
    const { userId } = await (await connect(undefined, url)).ok('IDENTIFY', { userId: null });
    assert.equal(await (await connect(undefined, url)).error('IDENTIFY', { userId: null }), 'Too many requests');
    assert.ok(await connect(userId, url)); // coming back is not creating
    await first.ok('CREATE_SESSION', { questionId: YES_NO });
    await first.ok('CREATE_SESSION', { questionId: YES_NO });
    assert.equal(await first.error('CREATE_SESSION', { questionId: YES_NO }), 'Too many requests');
  });

  test('behind a proxy each visitor has a limit of their own', async () => {
    const { url } = await start({ createLimitPerMinute: 1, trustProxy: true });
    assert.equal(await newUserFrom('203.0.113.1', url), undefined);
    assert.equal(await newUserFrom('203.0.113.1', url), 'Too many requests');
    assert.equal(await newUserFrom('203.0.113.2', url), undefined);
    assert.ok(await connect(null, url)); // somebody who came around the proxy
  });

  test('behind a proxy only the last address counts, as the others can come from the visitor', async () => {
    const { url } = await start({ createLimitPerMinute: 1, trustProxy: true });
    assert.equal(await newUserFrom('203.0.113.1', url), undefined);
    assert.equal(await newUserFrom('198.51.100.7, 203.0.113.1', url), 'Too many requests');
  });

  test('without a proxy that header means nothing, as anybody can send it', async () => {
    const { url } = await start({ createLimitPerMinute: 1 });
    assert.equal(await newUserFrom('203.0.113.1', url), undefined);
    assert.equal(await newUserFrom('203.0.113.2', url), 'Too many requests');
  });
});
