import type { Page } from '@playwright/test';
import type { Actor } from '../support/actor.ts';
import { expect, test } from '../support/fixtures.ts';

// These use the pretend sign-in of a local copy. auth0.spec.ts has the real way there and back
const myPolls = (page: Page) => page.locator('.my-polls li');
const person = (test: string) => `${test} ${crypto.randomUUID().slice(0, 8)}`; // the tests share one server

test('@smoke somebody who signs in during a poll keeps it, and goes on hosting on another device', async ({ createPoll, newActor }) => {
  const name = person('Host');
  const poll = await createPoll('Yes/No');
  const guest = await poll.join();
  await poll.host.signIn(name);
  await poll.host.waitForQuestion();
  await expect(poll.host.showResultsButton()).toBeVisible();
  await poll.host.answer('Yes');
  await guest.expectCounts(1, 2);

  const laptop = await newActor({ identity: 'none' });
  await laptop.openHome();
  await expect(myPolls(laptop.page)).toHaveCount(0);
  await laptop.signIn(name);
  await expect(myPolls(laptop.page)).toHaveText(/^Yes\/No.*\d/);
  await myPolls(laptop.page).getByRole('link').click();
  await laptop.waitForQuestion();
  await expect(laptop.page.locator('.btnselected')).toHaveText('Yes');
  await laptop.expectCounts(1, 2); // one person, with two devices
  await laptop.showResults();
  await guest.expectResults([['Yes', 1], ['No', 0]]);
});

test('two tabs of one person count once', async ({ createPoll }) => {
  const poll = await createPoll('Yes/No');
  const guest = await poll.join();
  await guest.signIn(person('Tabs'));
  await guest.waitForQuestion();
  const second = await guest.context.newPage();
  await second.goto(poll.inviteUrl);
  await expect(second.locator('.question-view h1')).toBeVisible();
  await poll.host.expectCounts(0, 2);
});

test('after signing out, the polls are gone and somebody else can start afresh', async ({ createPoll }) => {
  const { host } = await createPoll('Yes/No');
  await host.signIn(person('Leaving'));
  await host.openHome();
  await expect(myPolls(host.page)).toHaveCount(1);
  const account = await host.userGuid();
  await host.signOut();
  await expect(host.page.getByRole('button', { name: 'New Poll' })).toBeVisible();
  await expect(myPolls(host.page)).toHaveCount(0);
  expect(await host.sessionGuid()).toBeNull();
  await expect.poll(() => host.userGuid()).not.toBe(account);
});

const theme = (actor: Actor) => actor.page.locator('html');

test('the theme is a choice in the account menu, kept until signing out', async ({ newActor }) => {
  const actor = await newActor({ colorScheme: 'light' });
  await actor.openHome();
  await expect(actor.page.getByRole('radio')).toHaveCount(0);
  await actor.signIn(person('Theme'));
  await actor.accountButton().click();
  await actor.page.getByRole('radio', { name: 'Dark' }).check();
  await expect(theme(actor)).toHaveAttribute('data-theme', 'dark');
  await expect(actor.page.locator('.card')).toHaveCSS('background-color', 'rgb(30, 41, 59)');
  await expect(theme(actor)).toHaveCSS('color-scheme', 'dark');

  await actor.page.reload();
  await expect(actor.accountButton()).toBeVisible();
  await expect(theme(actor)).toHaveAttribute('data-theme', 'dark');
  await actor.signOut();
  await expect(theme(actor)).toHaveAttribute('data-theme', 'light');
});
