import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { waitForHydration } from '../fixtures/helpers';

test.describe('SSE Chat Page', () => {
  test.beforeEach(async ({ page }) => {
    const room = `e2e-chat-${randomUUID()}`;
    const sseResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.startsWith('/sse/') && response.status() === 200;
    });

    await page.goto(`/sse-chat?room=${room}`);
    await waitForHydration(page);
    await sseResponse;
  });

  test('should render chat UI', async ({ page }) => {
    await expect(page.locator('h1')).toHaveText('SSE Chat');
    await expect(page.getByPlaceholder('Type a message...', { exact: true })).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();
  });

  test('should send a message and show user bubble', async ({ page }) => {
    const input = page.getByPlaceholder('Type a message...', { exact: true });
    await input.fill('Hello SSE!');
    await expect(input).toHaveValue('Hello SSE!');
    await input.press('Enter');

    await expect(page.locator('.msg.user .bubble').last()).toContainText('Hello SSE!');
    await expect(input).toHaveValue('');
  });

  test('should stream bot response via SSE', async ({ page }) => {
    const input = page.getByPlaceholder('Type a message...', { exact: true });
    await input.fill('Hello');
    await expect(input).toHaveValue('Hello');
    await input.press('Enter');

    await expect(page.locator('.msg.assistant.streaming')).toBeVisible({ timeout: 5000 });

    await expect(page.locator('.msg.assistant.streaming')).toBeHidden({ timeout: 15000 });

    const assistantMessages = page.locator('.msg.assistant:not(.streaming) .bubble');
    await expect(assistantMessages).toHaveCount(1);

    const text = await assistantMessages.first().textContent();
    expect(text).toContain('Cossack SSE chat demo');
    expect(text).toContain('real time');
  });

  test('should disable input while streaming', async ({ page }) => {
    const input = page.getByPlaceholder('Type a message...', { exact: true });
    await input.fill('Hello');
    await expect(input).toHaveValue('Hello');
    await input.press('Enter');

    await expect(page.getByPlaceholder('Type a message...', { exact: true })).toBeDisabled();
    await expect(page.locator('button[type="submit"]')).toBeDisabled();

    await expect(page.locator('.msg.assistant.streaming')).toBeHidden({ timeout: 15000 });

    await expect(page.getByPlaceholder('Type a message...', { exact: true })).toBeEnabled();
    await expect(page.locator('button[type="submit"]')).toBeEnabled();
  });
});
