import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { startServer, FIBONACCI, NO, UNKNOWN, until, YES, YES_NO, type TestServer } from '../../server/testing.ts';
import { ConnectionLost, createConnection, type Connection } from './connection.ts';
import { askQuestion, createPoll, type Poll } from './poll.ts';
import { socketUrl } from './socketUrl.ts';

let server: TestServer;
const cleanups: (() => void)[] = [];

// `stored` is what the tab remembers, for a second connection of the same visitor
function visitor(stored: { userId: string | null } = { userId: null }): Connection {
  const connection = createConnection({
    url: socketUrl('', server.url), loadUserId: () => stored.userId, saveUserId: id => { stored.userId = id; }, retryMs: 10,
  });
  cleanups.push(() => connection.close());
  return connection;
}

function open(connection: Connection, sessionId: string, participating = true): Poll {
  const poll = createPoll(connection, sessionId, participating);
  cleanups.push(poll.start());
  return poll;
}

const counts = (poll: Poll) => {
  const { state } = poll.view();
  return state && !state.revealed ? `${state.answeredCount}/${state.participantCount}` : state && 'results';
};
const shows = (poll: Poll, wanted: string) => until(() => counts(poll) === wanted, `${wanted}, saw ${counts(poll)}`);

// A host and a guest, both looking at an open Yes/No poll
async function createSession() {
  const [hostConnection, guestConnection] = [visitor(), visitor()];
  const sessionId = await askQuestion(hostConnection, null, YES_NO);
  const host = open(hostConnection, sessionId);
  const guest = open(guestConnection, sessionId);
  await shows(host, '0/2');
  return { sessionId, host, hostConnection, guest, guestConnection };
}

beforeEach(async () => { server = await startServer(); });
afterEach(async () => {
  while (cleanups.length) cleanups.pop()!();
  await server.stop();
});

test('opening a poll counts the visitor, and says who hosts it', async () => {
  const { host, guest } = await createSession();
  assert.equal(host.view().isHost, true);
  assert.equal(guest.view().isHost, false);
});

test('answers, changed answers and results', async () => {
  const { host, guest } = await createSession();
  guest.select(YES);
  await shows(host, '1/2');
  guest.select(NO);
  assert.equal(guest.view().selectedId, NO);
  host.reveal();
  await shows(guest, 'results');
  const { state } = guest.view();
  assert.deepEqual(state?.revealed && state.results.map(result => result.count), [0, 1]);
  assert.equal(guest.view().selectedId, NO);
});

test('the same question asked again starts over: nothing selected, everyone counted, no old answers', async () => {
  const { sessionId, host, hostConnection, guest } = await createSession();
  guest.select(YES);
  await shows(host, '1/2');
  host.reveal();
  await shows(guest, 'results');
  await askQuestion(hostConnection, sessionId, YES_NO);
  await shows(guest, '0/2');
  assert.equal(guest.view().selectedId, null);
});

test('a visitor whose connection drops is counted again with the same answer', async () => {
  const { host, guest, guestConnection } = await createSession();
  guest.select(YES);
  await shows(host, '1/2');
  guestConnection.drop();
  await shows(host, '0/1');
  await shows(host, '1/2');
  assert.equal(guest.view().selectedId, YES);
});

test('a poll that is opened a second time shows the answer that the visitor chose before', async () => {
  const stored = { userId: null };
  const first = visitor(stored);
  const sessionId = await askQuestion(first, null, YES_NO);
  const poll = open(first, sessionId);
  await shows(poll, '0/1');
  poll.select(NO);
  await shows(poll, '1/1');
  const second = open(visitor(stored), sessionId);
  await shows(second, '1/1');
  assert.equal(second.view().selectedId, NO);
  poll.reveal();
  await shows(second, 'results');
});

test('an answer chosen while the connection is down is sent once it is back', async () => {
  const { host, guest, guestConnection } = await createSession();
  guestConnection.drop();
  guest.select(NO);
  assert.equal(guest.view().selectedId, NO);
  await shows(host, '1/2');
});

test('an answer is not carried over to a round that started while the connection was down', async () => {
  const { sessionId, host, hostConnection, guest, guestConnection } = await createSession();
  guest.select(YES);
  await shows(host, '1/2');
  guestConnection.drop();
  await askQuestion(hostConnection, sessionId, YES_NO);
  await shows(host, '0/2');
  assert.equal(guest.view().selectedId, null);
});

test('a host can stop and start counting as a participant, also across a dropped connection', async () => {
  const { host, hostConnection, guest } = await createSession();
  host.select(YES);
  await shows(guest, '1/2');
  host.setParticipating(false);
  await shows(guest, '0/1');
  assert.equal(host.view().selectedId, null);
  host.select(YES);
  assert.equal(host.view().selectedId, null);
  hostConnection.drop();
  await until(() => hostConnection.isConnected(), 'the connection');
  await hostConnection.request('PING', null);
  await shows(guest, '0/1');
  host.setParticipating(true);
  await shows(guest, '0/2');
});

test('results shown by a host whose connection is down include their own answer', async () => {
  const { host, hostConnection, guest } = await createSession();
  host.select(YES);
  await shows(guest, '1/2');
  hostConnection.drop();
  host.reveal();
  await shows(guest, 'results');
  const { state } = guest.view();
  assert.deepEqual(state?.revealed && state.results.map(result => result.count), [1, 0]);
});

test('a click on Show Results that is lost with the connection is sent again', async () => {
  const { sessionId, hostConnection, guest } = await createSession();
  let lost = false;
  const lossy: Connection = {
    ...hostConnection,
    request(type, payload) {
      if (type !== 'REVEAL' || lost) return hostConnection.request(type, payload);
      lost = true;
      hostConnection.drop();
      return Promise.reject(new ConnectionLost());
    },
  };
  const host = open(lossy, sessionId);
  await until(() => host.view().isHost, 'the poll');
  host.reveal();
  await shows(guest, 'results');
  assert.equal(lost, true);
});

test('a click on Show Results does not carry over to the next question', async () => {
  const { sessionId, host, hostConnection, guest } = await createSession();
  host.reveal();
  await shows(host, 'results');
  await askQuestion(hostConnection, sessionId, YES_NO);
  await shows(guest, '0/2');
  hostConnection.drop();
  await shows(guest, '0/1');
  await shows(guest, '0/2');
});

test('a guest is counted whatever the host setting of their tab says', async () => {
  const { sessionId, host } = await createSession();
  open(visitor(), sessionId, false);
  await shows(host, '0/3');
});

test('someone who comes after the reveal sees the results without changing them', async () => {
  const { sessionId, host, guest } = await createSession();
  guest.select(YES);
  await shows(host, '1/2');
  host.reveal();
  await shows(host, 'results');
  const late = open(visitor(), sessionId);
  await shows(late, 'results');
  assert.deepEqual(late.view().state, host.view().state);
});

test('a session the server does not know is reported', async () => {
  const poll = open(visitor(), UNKNOWN);
  await until(() => poll.view().gone, 'the refusal');
});

test('asking: a host moves their session on, a guest stays in it, and a lost session is replaced', async () => {
  const { sessionId, hostConnection, guest, guestConnection } = await createSession();
  assert.equal(await askQuestion(guestConnection, sessionId, FIBONACCI), sessionId);
  assert.equal(guest.view().state?.question.id, YES_NO);
  assert.equal(await askQuestion(hostConnection, sessionId, FIBONACCI), sessionId);
  await until(() => guest.view().state?.question.id === FIBONACCI, 'the next question');
  assert.match(await askQuestion(visitor(), UNKNOWN, YES_NO), /^(?!123e4567)[0-9a-f-]{36}$/);
});
