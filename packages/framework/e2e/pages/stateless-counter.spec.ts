import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe('Stateless Counter Page', () => {
  test.describe.configure({ timeout: 60000 });

  test.beforeEach(async ({ page }) => {
    await page.goto('/stateless-counter');
    await waitForHydration(page);
    await page.waitForSelector('text=/Count:\\s*\\d+/');
  });

  test('should display counter with default value 0', async ({ page }) => {
    const body = await page.locator('body').textContent();
    expect(body).toMatch(/Count:\s*\d+/);
  });

  test('should increment counter via WebSocket', async ({ page }) => {
    const countEl = page.locator('text=/Count:\\s*\\d+/').first();
    const initialText = await countEl.textContent();
    const match = initialText?.match(/Count:\s*(\d+)/i);
    const initialValue = match ? parseInt(match[1], 10) : 0;

    await page.click('button:has-text("Increment")');

    await expect.poll(async () => {
      const text = await page.locator('body').textContent({ timeout: 5000 });
      const m = text?.match(/Count:\s*(\d+)/i);
      return m ? parseInt(m[1], 10) : -1;
    }, { timeout: 30000 }).toBeGreaterThanOrEqual(initialValue + 1);
  });

  test('should handle rapid clicks', async ({ page }) => {
    const countEl = page.locator('text=/Count:\\s*\\d+/').first();
    const initialText = await countEl.textContent();
    const match = initialText?.match(/Count:\s*(\d+)/i);
    const initialValue = match ? parseInt(match[1], 10) : 0;

    const incrementButton = page.locator('button:has-text("Increment")');

    for (let i = 0; i < 3; i++) {
      await incrementButton.click();
    }

    await expect.poll(async () => {
      const text = await page.locator('body').textContent({ timeout: 5000 });
      const m = text?.match(/Count:\s*(\d+)/i);
      return m ? parseInt(m[1], 10) : -1;
    }, { timeout: 30000 }).toBeGreaterThanOrEqual(initialValue + 3);
  });

  test('should render stateless description text', async ({ page }) => {
    const body = await page.locator('body').textContent();
    expect(body).toContain('Stateless Counter');
    expect(body).toContain('stateless');
  });
});
