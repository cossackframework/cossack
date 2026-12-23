import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';
import { randomUUID } from 'node:crypto';

async function getCounterValue(page: import('@playwright/test').Page): Promise<number> {
  await waitForHydration(page);
  const countEl = page.locator('text=/Count:\\s*\\d+/').first();
  await expect(countEl).toBeVisible({ timeout: 10000 });
  const text = await countEl.textContent();
  const match = text?.match(/Count:\s*(\d+)/i);
  if (!match) throw new Error(`Could not parse counter value from: ${text}`);
  return parseInt(match[1], 10);
}

async function waitForCounterAtLeast(page: import('@playwright/test').Page, expected: number): Promise<void> {
  await expect.poll(async () => {
    const text = await page.locator('body').textContent({ timeout: 5000 });
    const match = text?.match(/Count:\s*(\d+)/i);
    return match ? parseInt(match[1], 10) : -1;
  }, { timeout: 60000 }).toBeGreaterThanOrEqual(expected);
}

async function openSseChat(page: import('@playwright/test').Page, room: string): Promise<void> {
  const sseResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.startsWith('/sse/');
  });

  await page.goto(`/sse-chat?room=${encodeURIComponent(room)}`);
  const response = await sseResponse;
  expect(response.status()).toBe(200);
  await waitForHydration(page);
  await expect(page.locator('.sse-chat h1')).toHaveText('SSE Chat');
}

test.describe('Transport Multi-Tab Sync', () => {
  test.describe.configure({ timeout: 120000, mode: 'serial' });

  test.describe('Durable Object (WebSocket)', () => {
    test('should sync counter state across two tabs', async ({ page, context }) => {
      await page.goto('/stateless-counter');
      const beforeClick = await getCounterValue(page);

      const tab2 = await context.newPage();
      await tab2.goto('/stateless-counter');
      await getCounterValue(tab2);

      await page.click('button:has-text("Increment")');

      await waitForCounterAtLeast(page, beforeClick + 1);
      const tab1After = await getCounterValue(page);

      await waitForCounterAtLeast(tab2, tab1After);

      await tab2.close();
    });

    test('should handle concurrent increments from two tabs', async ({ page, context }) => {
      await page.goto('/stateless-counter');
      const beforeClicks = await getCounterValue(page);

      const tab2 = await context.newPage();
      await tab2.goto('/stateless-counter');
      await getCounterValue(tab2);

      await page.click('button:has-text("Increment")');
      await tab2.click('button:has-text("Increment")');

      await waitForCounterAtLeast(page, beforeClicks + 2);
      const tab1Final = await getCounterValue(page);

      await waitForCounterAtLeast(tab2, tab1Final);
      const tab2Final = await getCounterValue(tab2);

      expect(tab2Final).toBe(tab1Final);

      await tab2.close();
    });
  });

  test.describe('SSE', () => {
    test('should sync state across two tabs', async ({ page, context }) => {
      const room = `transport-sync-${randomUUID()}`;
      await openSseChat(page, room);

      const tab2 = await context.newPage();
      await openSseChat(tab2, room);

      const input = page.getByPlaceholder('Type a message...', { exact: true });
      await expect(input).toBeEnabled();
      await input.fill('Hello from tab 1');
      await expect(input).toHaveValue('Hello from tab 1');
      await input.press('Enter');

      await expect(page.locator('.msg.user .bubble').last()).toContainText('Hello from tab 1', { timeout: 5000 });

      await expect(tab2.locator('.msg.user .bubble').last()).toContainText('Hello from tab 1', { timeout: 10000 });

      await tab2.close();
    });

    test('should isolate state between different scope keys', async ({ page, context }) => {
      const alphaRoom = `transport-sync-alpha-${randomUUID()}`;
      const betaRoom = `transport-sync-beta-${randomUUID()}`;
      await openSseChat(page, alphaRoom);
      const alphaObserver = await context.newPage();
      await openSseChat(alphaObserver, alphaRoom);
      const tab2 = await context.newPage();
      await openSseChat(tab2, betaRoom);
      const betaObserver = await context.newPage();
      await openSseChat(betaObserver, betaRoom);

      const send = async (sender: import('@playwright/test').Page, text: string) => {
        const input = sender.getByPlaceholder('Type a message...', { exact: true });
        await expect(input).toBeEnabled({ timeout: 10_000 });
        await input.fill(text);
        await expect(input).toHaveValue(text);
        await input.press('Enter');
      };
      const userBubbles = (p: import('@playwright/test').Page) => p.locator('.msg.user .bubble');

      await send(page, 'alpha-msg');
      await expect(userBubbles(alphaObserver)).toHaveText(['alpha-msg'], { timeout: 10_000 });

      await send(tab2, 'beta-msg');
      await expect(userBubbles(betaObserver)).toHaveText(['beta-msg'], { timeout: 10_000 });
      await expect(betaObserver.locator('.messages')).not.toContainText('alpha-msg');
      await expect(userBubbles(tab2)).toHaveText(['beta-msg']);

      await send(page, 'alpha-msg-2');
      await expect(userBubbles(alphaObserver)).toHaveText(['alpha-msg', 'alpha-msg-2'], { timeout: 10_000 });
      await expect(alphaObserver.locator('.messages')).not.toContainText('beta-msg');
      await expect(page.locator('.messages')).not.toContainText('beta-msg');

      await Promise.all([alphaObserver.close(), tab2.close(), betaObserver.close()]);
    });
  });
});
