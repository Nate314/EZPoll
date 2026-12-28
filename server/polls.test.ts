import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import type { OpenState, RevealedState } from '../shared/types.ts';
import { openDatabase } from './database.ts';
import { createPolls, type Polls } from './polls.ts';

const UNKNOWN = '123e4567-e89b-42d3-a456-426614174000';
const YES_NO = 'f4206876-64bc-41b4-a54a-114239c88b91';
const YES = '3713bc74-b590-4550-8950-531fb807b0d7';
const NO = 'd74a5325-361f-4edb-bacd-a298bb405ea8';
const FIBONACCI = 'b6f8c53a-3643-43b9-9c11-a9143cdfd4ef';
const EIGHT = 'd42ed2f8-fc22-429a-addc-aafc9efa07e3';

let polls: Polls;
let host: string;
let guest: string;
let session: string;

const open = (id = session) => {
  const state = polls.state(id);
  assert.equal(state.revealed, false);
  return state as OpenState;
};
const revealed = (id = session) => {
  const state = polls.state(id);
  assert.equal(state.revealed, true);
  return state as RevealedState;
};
const counts = () => [open().answeredCount, open().participantCount];
const refused = (message: string) => ({ name: 'PollError', message });

beforeEach(() => {
  polls = createPolls(openDatabase(':memory:'));
  host = polls.createUser();
  guest = polls.createUser();
  session = polls.createSession(host, YES_NO);
});

describe('questions', () => {
  test('come in their seeded order, with their answers in theirs', () => {
    assert.deepEqual(polls.questions().map(q => q.description), ['Yes/No', 'Yes/No/Maybe', 'Star Rating', 'Fibonacci']);
    const labels = polls.questions().map(q => open(polls.createSession(host, q.id)).answers.map(a => a.description));
    assert.deepEqual(labels, [
      ['Yes', 'No'],
      ['Yes', 'No', 'Maybe'],
      ['0', '1', '2', '3', '4', '5'],
      ['0', '1', '2', '3', '5', '8', '13', '100', 'coffee break'],
    ]);
  });
});

describe('a poll', () => {
  test('starts open with nobody in it', () => {
    assert.deepEqual(open().question, { id: YES_NO, description: 'Yes/No' });
    assert.deepEqual(counts(), [0, 0]);
  });

  test('knows its host', () => {
    assert.equal(polls.isHost(session, host), true);
    assert.equal(polls.isHost(session, guest), false);
  });

  test('counts participants and answers, one per user', () => {
    polls.participate(session, host);
    polls.participate(session, guest);
    assert.deepEqual(counts(), [0, 2]);
    polls.answer(session, guest, YES);
    polls.answer(session, guest, NO);
    assert.deepEqual(counts(), [1, 2]);
    polls.reveal(session, host, YES_NO);
    assert.deepEqual(revealed().results.map(r => [r.description, r.count]), [['Yes', 0], ['No', 1]]);
    assert.equal(revealed().responses, 1);
  });

  test('an answer without joining first makes the user a participant', () => {
    polls.answer(session, guest, YES);
    assert.deepEqual(counts(), [1, 1]);
  });

  test('joining again keeps the answer', () => {
    polls.answer(session, guest, YES);
    polls.participate(session, guest);
    assert.deepEqual(counts(), [1, 1]);
  });

  test('opting out removes the user and their answer', () => {
    polls.answer(session, host, YES);
    polls.optOut(session, host);
    assert.deepEqual(counts(), [0, 0]);
  });

  test('never shows a user ID', () => {
    polls.answer(session, guest, YES);
    const shown = JSON.stringify(polls.state(session));
    polls.reveal(session, host, YES_NO);
    assert.doesNotMatch(shown + JSON.stringify(polls.state(session)), new RegExp(`${host}|${guest}`));
  });

  test('is separate from every other poll', () => {
    const other = polls.createSession(guest, YES_NO);
    polls.answer(session, guest, YES);
    assert.equal(open(other).participantCount, 0);
  });
});

describe('revealing', () => {
  test('with no answers gives zeroes, and participants who did not answer are not responses', () => {
    polls.participate(session, guest);
    polls.reveal(session, host, YES_NO);
    assert.deepEqual(revealed().results.map(r => r.count), [0, 0]);
    assert.equal(revealed().responses, 0);
  });

  test('is final: joining, answering and leaving change nothing', () => {
    polls.answer(session, guest, YES);
    polls.reveal(session, host, YES_NO);
    const before = polls.state(session);
    const late = polls.createUser();
    polls.participate(session, late);
    assert.throws(() => polls.answer(session, late, NO), refused('The results are already shown'));
    polls.optOut(session, guest);
    assert.deepEqual(polls.state(session), before);
  });

  test('is only for the host, and only for the current question', () => {
    assert.throws(() => polls.reveal(session, guest, YES_NO), refused('Only the host can do that'));
    assert.throws(() => polls.reveal(session, host, FIBONACCI), refused('That is not the current question'));
    assert.deepEqual(counts(), [0, 0]);
  });
});

describe('the next question', () => {
  test('starts a new round without the old answers, also for the same question', () => {
    polls.answer(session, guest, YES);
    polls.reveal(session, host, YES_NO);
    const { round } = polls.state(session);
    polls.nextQuestion(session, host, YES_NO);
    assert.equal(open().round, round + 1);
    assert.deepEqual(counts(), [0, 0]);
    polls.nextQuestion(session, host, FIBONACCI);
    assert.equal(open().question.description, 'Fibonacci');
  });

  test('is only for the host', () => {
    polls.answer(session, guest, YES);
    polls.reveal(session, host, YES_NO);
    assert.throws(() => polls.nextQuestion(session, guest, FIBONACCI), refused('Only the host can do that'));
    assert.equal(revealed().responses, 1);
  });
});

test('unknown IDs and answers to another question are refused', () => {
  assert.equal(polls.userExists(UNKNOWN), false);
  assert.equal(polls.userExists(host), true);
  assert.throws(() => polls.state(UNKNOWN), refused('Session not found'));
  assert.throws(() => polls.createSession(host, UNKNOWN), refused('Question not found'));
  assert.throws(() => polls.nextQuestion(session, host, UNKNOWN), refused('Question not found'));
  assert.throws(() => polls.answer(session, guest, EIGHT), refused('That is not an answer to the current question'));
  assert.deepEqual(counts(), [0, 0]);
});

test('polls survive a restart: revealed results stay, and an open poll waits for people to come back', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ezpoll-'));
  try {
    const file = path.join(folder, 'data', 'ezpoll.sqlite');
    const before = openDatabase(file);
    polls = createPolls(before);
    host = polls.createUser();
    const [done, asked] = [polls.createSession(host, YES_NO), polls.createSession(host, YES_NO)];
    polls.answer(done, host, YES);
    polls.answer(asked, host, YES);
    polls.reveal(done, host, YES_NO);
    before.close();

    const after = openDatabase(file);
    polls = createPolls(after);
    assert.equal(polls.userExists(host), true);
    assert.equal(revealed(done).responses, 1);
    assert.equal(open(asked).participantCount, 0);
    after.close();
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
