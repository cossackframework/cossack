import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe('Security Demo (transitive preservation regression)', () => {
  let strippingErrors: string[] = [];

  test.beforeEach(async ({ page }) => {
    strippingErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') strippingErrors.push(msg.text());
    });
    page.on('pageerror', (err) => strippingErrors.push(String(err)));

    await page.goto('/security-demo');
    await waitForHydration(page);
  });

  test.afterEach(() => {
    for (const e of strippingErrors) {
      if (e.includes('stripped from the client bundle')) {
        throw new Error(`Unexpected stripping error in console: ${e}`);
      }
    }
  });

  test('setupReveal helper is preserved and runs on mount', async ({ page }) => {
    const demo = page.locator('.security-demo');
    await expect(demo).toHaveAttribute('data-reveal-ready', '', { timeout: 5000 });
  });

  test('revealed class is added when reveal elements scroll into view', async ({ page }) => {
    const demo = page.locator('.security-demo');
    await expect(demo).toHaveAttribute('data-reveal-ready', '', { timeout: 5000 });

    const reveal1 = page.getByTestId('reveal-1');
    await reveal1.scrollIntoViewIfNeeded();
    await expect(reveal1).toHaveClass(/revealed/, { timeout: 5000 });
  });

  test('each reveal element is revealed independently', async ({ page }) => {
    const demo = page.locator('.security-demo');
    await expect(demo).toHaveAttribute('data-reveal-ready', '', { timeout: 5000 });

    const reveal2 = page.getByTestId('reveal-2');
    await reveal2.scrollIntoViewIfNeeded();
    await expect(reveal2).toHaveClass(/revealed/, { timeout: 5000 });

    const reveal3 = page.getByTestId('reveal-3');
    await reveal3.scrollIntoViewIfNeeded();
    await expect(reveal3).toHaveClass(/revealed/, { timeout: 5000 });
  });
});
