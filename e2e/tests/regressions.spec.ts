import type { WebSocketRoute } from '@playwright/test';
import { ANSWERS, QUESTION_NAMES, expect, test, type QuestionName } from '../support/fixtures.ts';
import { config } from '../support/config.ts';

test.describe('zero responses (NaN% regression)', () => {
  for (const type of QUESTION_NAMES) {
    test(`revealing "${type}" with nobody answering shows 0% (0/0) and no NaN or Infinity`, async ({ createPoll }) => {
      const poll = await createPoll(type);
      const participant = await poll.join();
      await poll.host.showResults();
      const expected = ANSWERS[type].map(label => [label, 0] as [string, number]);
      await poll.host.expectResults(expected);
      await participant.expectResults(expected);
      for (const row of await poll.host.results()) {
        expect(row.text).toMatch(/^0% \(0\/0\)$/);
        expect(row.progress).toBe(0);
      }
      for (const actor of [poll.host, participant]) {
        const everything = await actor.textAndAttributes();
        expect(everything).not.toMatch(/NaN|Infinity/i);
      }
    });
  }

  test('a host with no participants at all can reveal zero results', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    await poll.host.showResults();
    await poll.host.expectResults([['Yes', 0], ['No', 0]]);
    expect(await poll.host.textAndAttributes()).not.toMatch(/NaN|Infinity/i);
  });
});

test.describe('the host chooses whether to count as a participant (#55)', () => {
  test('@smoke by default the host counts; opting out removes the host from counts and results', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    await expect(poll.host.participatesCheckbox()).toBeChecked();
    await poll.host.answer('No');
    const participant = await poll.join();
    await expect(participant.participatesCheckbox()).toHaveCount(0);
    await participant.answer('Yes');
    await poll.host.expectCounts(2, 2);

    await poll.host.participatesCheckbox().uncheck();
    await poll.host.expectCounts(1, 1);
    await participant.expectCounts(1, 1);
    await expect(poll.host.answerButtons().first()).toBeDisabled();
    await expect(poll.host.page.locator('.btnselected')).toHaveCount(0);

    await poll.host.showResults();
    await poll.host.expectResults([['Yes', 1], ['No', 0]]);
    await participant.expectResults([['Yes', 1], ['No', 0]]);
  });

  test('a host who opted out with nobody else in the poll sees 0 / 0 and can still reveal', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    await poll.host.participatesCheckbox().uncheck();
    await poll.host.expectCounts(0, 0);
    await poll.host.showResults();
    await poll.host.expectResults([['Yes', 0], ['No', 0]]);
  });

  test('the choice is kept on reload and for the next question, and opting back in counts the host again', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const participant = await poll.join();
    await poll.host.participatesCheckbox().uncheck();
    await participant.expectCounts(0, 1);

    await poll.host.page.reload();
    await poll.host.waitForQuestion();
    await expect(poll.host.participatesCheckbox()).not.toBeChecked();
    await participant.expectCounts(0, 1);

    await poll.host.showResults();
    await poll.host.nextQuestion('Star Rating');
    await expect(participant.heading()).toHaveText('Star Rating ?');
    await participant.expectCounts(0, 1);
    await poll.host.expectCounts(0, 1);

    await poll.host.participatesCheckbox().check();
    await participant.expectCounts(0, 2);
    await poll.host.answer('5');
    await participant.answer('3');
    await participant.expectCounts(2, 2);
    await poll.host.showResults();
    await participant.expectResults([['0', 0], ['1', 0], ['2', 0], ['3', 1], ['4', 0], ['5', 1]]);
  });
});

test.describe('participant count follows socket disconnects', () => {
  test('closing a participant page after the reveal leaves the revealed results as they were', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const [a, b] = [await poll.join(), await poll.join()];
    await a.answer('Yes');
    await b.answer('No');
    await poll.host.showResults();
    await b.expectResults([['Yes', 1], ['No', 1]]);
    await a.page.close();
    await b.page.waitForTimeout(1000);
    await poll.host.expectResults([['Yes', 1], ['No', 1]]);
    await b.expectResults([['Yes', 1], ['No', 1]]);
  });

  test('@smoke closing a participant page lowers the host count', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const participant = await poll.join();
    await poll.host.expectCounts(0, 2);
    await participant.page.close();
    await poll.host.expectCounts(0, 1);
  });

  test('closing a participant who answered lowers both the answered and participant counts', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const stays = await poll.join();
    const leaves = await poll.join();
    await stays.answer('Yes');
    await leaves.answer('No');
    await poll.host.expectCounts(2, 3);
    await leaves.page.close();
    await poll.host.expectCounts(1, 2);
    await stays.expectCounts(1, 2);
  });

  test('closing several participants one after another keeps the count accurate', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No/Maybe');
    const participants = [await poll.join(), await poll.join(), await poll.join()];
    await poll.host.expectCounts(0, 4);
    for (const [i, participant] of participants.entries()) {
      await participant.page.close();
      await poll.host.expectCounts(0, 3 - i);
    }
  });

  test('a participant who reloads is still counted once', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const participant = await poll.join();
    await poll.host.expectCounts(0, 2);
    await participant.page.reload();
    await participant.waitForQuestion();
    await participant.expectCounts(0, 2);
    await poll.host.expectCounts(0, 2);
  });

  test('a host who reloads is still counted once and keeps the host controls', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const participant = await poll.join();
    await poll.host.expectCounts(0, 2);
    await poll.host.page.reload();
    await poll.host.waitForQuestion();
    await poll.host.expectCounts(0, 2);
    await participant.expectCounts(0, 2);
    await expect(poll.host.showResultsButton()).toBeVisible();
  });

  test('a participant who answered and reloads keeps the answered count consistent', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const participant = await poll.join();
    await participant.answer('Yes');
    await poll.host.expectCounts(1, 2);
    await participant.page.reload();
    await participant.waitForQuestion();
    // The reload starts a fresh answer (nothing selected), so the answer is cleared, not doubled.
    await poll.host.expectCounts(0, 2);
  });

  test('closing the host page lowers the count seen by participants', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const participant = await poll.join();
    await participant.expectCounts(0, 2);
    await poll.host.page.close();
    await participant.expectCounts(0, 1);
  });
});

test.describe('shared link in a fresh tab', () => {
  test('@smoke the first load of an invite link works with no errors and one connection to the server', async ({ createPoll, newActor }) => {
    const poll = await createPoll('Yes/No');
    // No pre-seeded user: this is exactly a brand new visitor with an empty sessionStorage.
    const visitor = await newActor({ identity: 'none' });
    await visitor.openInvite(poll.inviteUrl);
    expect(await visitor.answerLabels()).toEqual(['Yes', 'No']);
    await poll.host.expectCounts(0, 2);
    expect(visitor.monitor.webSockets).toEqual([`${config.baseUrl.replace(/^http/, 'ws')}/ws`]);
    expect(visitor.monitor.problems()).toEqual([]);
  });
});

test.describe('a connection that drops', () => {
  test('@smoke comes back by itself, with the same answer and the updates that follow', async ({ createPoll, newActor }) => {
    const poll = await createPoll('Yes/No');
    const participant = await newActor();
    const connections: WebSocketRoute[] = [];
    await participant.page.routeWebSocket(/\/ws$/, route => {
      route.connectToServer();
      connections.push(route);
    });
    await participant.openInvite(poll.inviteUrl);
    await participant.answer('Yes');
    await poll.host.expectCounts(1, 2);

    await connections[0].close();
    await expect.poll(() => connections.length).toBe(2);
    await poll.host.expectCounts(1, 2);
    await expect(participant.page.locator('.btnselected')).toHaveText('Yes');
    await poll.host.showResults();
    await participant.expectResults([['Yes', 1], ['No', 0]]);
    await poll.host.nextQuestion('Star Rating');
    await expect(participant.heading()).toHaveText('Star Rating ?');
  });
});

test.describe('answer order (SortOrder regression)', () => {
  const orders: [QuestionName, string[]][] = [
    ['Star Rating', ['0', '1', '2', '3', '4', '5']],
    ['Fibonacci', ['0', '1', '2', '3', '5', '8', '13', '100', 'coffee break']],
  ];
  for (const [type, expected] of orders) {
    test(`${type} answers and results keep the seeded order, not alphabetical or GUID order`, async ({ createPoll }) => {
      const poll = await createPoll(type);
      const participant = await poll.join();
      expect(await participant.answerLabels()).toEqual(expected);
      await participant.answer(expected[expected.length - 1]);
      await poll.host.showResults();
      const rows = await participant.results();
      expect(rows.map(r => r.label)).toEqual(expected);
    });
  }
});
