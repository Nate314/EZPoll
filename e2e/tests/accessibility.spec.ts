import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';

// Focus order is decided by the DOM, so pressing Tab a bounded number of times
// until the wanted element has focus is deterministic and needs no sleeps.
async function tabTo(page: Page, target: { text?: string; className?: string }, maxTabs = 20) {
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(({ text, className }) => {
      const el = document.activeElement;
      if (!el) return false;
      return (text !== undefined && (el.textContent || '').trim() === text) ||
        (className !== undefined && el.classList.contains(className));
    }, target);
    if (focused) return;
  }
  throw new Error(`nothing matching ${JSON.stringify(target)} received keyboard focus`);
}

test.describe('@a11y basic accessibility', () => {
  test('@smoke every button has an accessible name on each screen', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No/Maybe');
    const participant = await poll.join();
    const screens: [string, () => Promise<Page>][] = [
      ['question (host)', async () => poll.host.page],
      ['question (participant)', async () => participant.page],
    ];
    for (const [name, page] of screens) {
      const p = await page();
      const buttons = p.getByRole('button');
      const count = await buttons.count();
      expect(count, name).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) await expect(buttons.nth(i), `${name} button ${i}`).not.toHaveAccessibleName('');
    }
    await participant.answer('Yes');
    await poll.host.expectCounts(1, 2);
    await poll.host.showResults();
    await poll.host.expectResults([['Yes', 1], ['No', 0], ['Maybe', 0]]);
    const resultButtons = poll.host.page.getByRole('button');
    for (let i = 0; i < await resultButtons.count(); i++) await expect(resultButtons.nth(i)).not.toHaveAccessibleName('');
  });

  test('home and type list buttons have accessible names and the page has a language and title', async ({ newActor }) => {
    const actor = await newActor();
    await actor.openHome();
    await expect(actor.page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(actor.page).toHaveTitle(/\S/);
    await expect(actor.page.getByRole('button', { name: 'New Poll' })).toBeVisible();
    await expect(actor.page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await actor.page.getByRole('button', { name: 'New Poll' }).click();
    await actor.questionTypeButtons().first().waitFor();
    for (const button of await actor.page.getByRole('button').all()) await expect(button).not.toHaveAccessibleName('');
  });

  test('@smoke the main flow works with the keyboard only: Tab and Enter to create a poll and answer', async ({ newActor }) => {
    const actor = await newActor();
    await actor.openHome();
    const page = actor.page;
    await tabTo(page, { text: 'New Poll' });
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/createquestion$/);
    await actor.questionTypeButtons().first().waitFor();

    await tabTo(page, { text: 'Yes/No' });
    await page.keyboard.press('Enter');
    await actor.waitForQuestion();

    await expect(actor.status()).toBeVisible();
    await tabTo(page, { text: 'Yes' });
    await page.keyboard.press('Enter');
    await expect(page.locator('.option-list').getByRole('button', { name: 'Yes', exact: true })).toHaveClass(/btnselected/);
    await actor.expectCounts(1, 1);
    await tabTo(page, { text: 'Show Results' });
    await page.keyboard.press('Enter');
    await actor.expectResults([['Yes', 1], ['No', 0]]);
  });

  test('focused buttons show a visible focus indicator', async ({ newActor }) => {
    const actor = await newActor();
    await actor.openHome();
    await tabTo(actor.page, { text: 'New Poll' });
    const outline = await actor.page.evaluate(() => {
      const style = getComputedStyle(document.activeElement!);
      return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
    });
    expect(outline.style).not.toBe('none');
    expect(outline.width).toBeGreaterThan(0);
  });

  test('signing in is reachable and operable with the keyboard', async ({ newActor }) => {
    const actor = await newActor();
    await actor.openHome();
    await tabTo(actor.page, { text: 'Sign in' });
    await actor.page.keyboard.press('Enter');
    await expect(actor.page.getByLabel('Username')).toBeFocused();
  });

  test('the invite link is a button that can be reached and copied with Tab and Enter', async ({ createPoll }) => {
    const poll = await createPoll('Yes/No');
    const page = poll.host.page;
    await poll.host.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => navigator.clipboard.writeText('not the invite link'));
    const link = page.getByRole('button', { name: poll.inviteUrl });
    await expect(link).toHaveAccessibleDescription('Copy to clipboard');
    await tabTo(page, { text: poll.inviteUrl });
    await expect(page.getByText('Copy to clipboard')).toBeVisible();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(poll.inviteUrl);
    await expect(link).toBeFocused();
  });

  for (const scheme of ['light', 'dark'] as const) {
    // Minor findings do not fail the test. Everything axe finds is attached to
    // the test report so it stays visible without blocking.
    test(`axe finds no moderate, serious or critical violations in the ${scheme} theme`, async ({ createPoll }, testInfo) => {
      const poll = await createPoll('Yes/No', { colorScheme: scheme });
      const participant = await poll.join({ colorScheme: scheme });
      await participant.answer('Yes');
      await poll.host.expectCounts(1, 2);
      const scan = async (page: Page, screen: string) => {
        await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished))); // colors in between
        // The account button shows initials, and its name has the person's whole name instead
        const { violations } = await new AxeBuilder({ page }).disableRules('label-content-name-mismatch').analyze();
        await testInfo.attach(`axe-${scheme}-${screen}`, {
          body: JSON.stringify(violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help })), null, 2),
          contentType: 'application/json',
        });
        return violations.filter(v => v.impact !== 'minor').map(v => `${screen}: ${v.id}`);
      };
      const blocking = [
        ...await scan(poll.host.page, 'question'),
        ...await (async () => { await poll.host.showResults(); await poll.host.expectResults([['Yes', 1], ['No', 0]]); return scan(poll.host.page, 'results'); })(),
        ...await (async () => {
          await poll.host.signIn(`Axe ${scheme}`);
          await poll.host.openHome();
          await expect(poll.host.page.locator('.my-polls li').first()).toBeVisible();
          await poll.host.accountButton().click();
          return scan(poll.host.page, 'home with the account menu open');
        })(),
      ];
      expect(blocking).toEqual([]);
    });
  }
});
