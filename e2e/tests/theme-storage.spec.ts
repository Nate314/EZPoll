import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';

const DARK_SURFACE = 'rgb(30, 41, 59)';
const LIGHT_SURFACE = 'rgb(255, 255, 255)';

const dataTheme = (page: Page) => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
const cardBackground = (page: Page) =>
  page.locator('.card').first().evaluate(el => getComputedStyle(el).backgroundColor);
const surfaceVariable = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-surface').trim());
const localStorageKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage));
const sessionStorageKeys = (page: Page) => page.evaluate(() => Object.keys(sessionStorage).sort());

test.describe('the theme follows the device while nobody is signed in', () => {
  test('@smoke a dark system renders the dark theme', async ({ newActor }) => {
    const actor = await newActor({ colorScheme: 'dark' });
    await actor.openHome();
    expect(await dataTheme(actor.page)).toBe('dark');
    expect(await surfaceVariable(actor.page)).toBe('#1e293b');
    expect(await cardBackground(actor.page)).toBe(DARK_SURFACE);
  });

  test('@smoke a light system renders the light theme', async ({ newActor }) => {
    const actor = await newActor({ colorScheme: 'light' });
    await actor.openHome();
    expect(await dataTheme(actor.page)).toBe('light');
    expect(await surfaceVariable(actor.page)).toBe('#ffffff');
    expect(await cardBackground(actor.page)).toBe(LIGHT_SURFACE);
  });

  test('a choice from before, with the button that is gone, is ignored and removed', async ({ newActor }) => {
    const actor = await newActor({ colorScheme: 'light' });
    await actor.context.addInitScript(() => localStorage.setItem('theme', 'dark'));
    await actor.openHome();
    expect(await dataTheme(actor.page)).toBe('light');
    expect(await localStorageKeys(actor.page)).toEqual([]);
  });

  test('following the system changes live', async ({ newActor }) => {
    const actor = await newActor({ colorScheme: 'light' });
    await actor.openHome();
    expect(await dataTheme(actor.page)).toBe('light');
    await actor.page.emulateMedia({ colorScheme: 'dark' });
    await expect(actor.page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await cardBackground(actor.page)).toBe(DARK_SURFACE);
    await actor.page.emulateMedia({ colorScheme: 'light' });
    await expect(actor.page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await localStorageKeys(actor.page)).toEqual([]);
  });
});

test.describe('browser storage', () => {
  test('@smoke localStorage stays empty through a full poll flow', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const participant = await poll.join();
    await participant.answer('Yes');
    await poll.host.expectCounts(1, 2);
    await poll.host.showResults();
    await poll.host.expectResults([['Yes', 1], ['No', 0]]);
    for (const actor of [poll.host, participant]) expect(await localStorageKeys(actor.page)).toEqual([]);
  });

  test('sessionStorage holds only the app keys', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    expect(await sessionStorageKeys(poll.host.page)).toEqual(['session_guid', 'user_guid']);
  });

  test('an invite visitor ends up with the two app keys and the invited session', async ({ createPoll, newActor }) => {
    const poll = await createPoll('Yes/No');
    const visitor = await newActor({ identity: 'none' });
    await visitor.openInvite(poll.inviteUrl);
    expect(await sessionStorageKeys(visitor.page)).toEqual(['session_guid', 'user_guid']);
    expect(await visitor.session('session_guid')).toBe(poll.sessionGuid);
  });

  test('sessionStorage values are per context: host and participant have different users', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const participant = await poll.join();
    expect(await poll.host.userGuid()).not.toBe(await participant.userGuid());
    expect(await poll.host.sessionGuid()).toBe(await participant.sessionGuid());
  });
});
