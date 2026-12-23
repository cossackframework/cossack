import { test, expect, type Locator } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

function stat(card: Locator, label: string): Locator {
  return card.locator('p', { hasText: label }).locator('strong');
}

test.describe('@Debounce / @Throttle', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/debounce');
    await waitForHydration(page);
  });

  test('debounce coalesces rapid input into a single trailing call', async ({ page }) => {
    const card = page.locator('.cs-card').filter({ hasText: '@Debounce(500) search' }).filter({ hasNotText: '@Server()' });
    const input = card.getByPlaceholder('Type to search...');

    await input.pressSequentially('hello', { delay: 30 });

    await expect(stat(card, 'Last query:')).toHaveText('hello');
    await expect(stat(card, 'API calls:')).toHaveText('1');
    await expect(stat(card, 'Keystrokes:')).toHaveText('5');
  });

  test('debounces a @Server RPC: one request per pause', async ({ page }) => {
    const card = page.locator('.cs-card').filter({ hasText: '@Server() @Debounce(500) search' });
    const input = card.getByPlaceholder('Type to query the server...');
    const rpcs: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && request.postData()?.includes('searchServer')) rpcs.push(request.postData()!);
    });

    await input.pressSequentially('ap', { delay: 30 });

    await expect(stat(card, 'Server API calls:')).toHaveText('1', { timeout: 10_000 });
    await expect(stat(card, 'Keystrokes:')).toHaveText('2');
    await expect(stat(card, 'Last server query:')).toHaveText('ap');
    await expect(card.getByRole('listitem')).toHaveText(['apple', 'apricot', 'grape']);
    expect(rpcs).toHaveLength(1);
  });

  test('throttle runs at most once per window under rapid clicks', async ({ page }) => {
    const card = page.locator('.cs-card').filter({ hasText: '@Throttle(1000) click' });
    const button = card.getByRole('button', { name: 'Smash me' });
    const clicks = card.locator('strong');
    await expect(clicks).toHaveText('0');

    // One browser task keeps all clicks inside the 1 s window.
    await button.evaluate(element => { for (let i = 0; i < 6; i++) (element as HTMLElement).click(); });

    await expect(clicks).toHaveText('1');

    const started = Date.now();
    await expect.poll(async () => {
      await button.click();
      return Number(await clicks.textContent());
    }, { intervals: [100], timeout: 5_000 }).toBe(2);
    expect(Date.now() - started).toBeGreaterThan(500);
  });
});
