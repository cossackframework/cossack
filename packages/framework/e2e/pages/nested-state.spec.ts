import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe('Nested State Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/examples/nested-state');
    await waitForHydration(page);
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
  });

  test('should display nested components', async ({ page }) => {
    await expect(page.locator('body')).toBeVisible();
    const counters = page.locator('h4:has-text("Nested Counter")');
    await expect(counters).toHaveCount(3);
  });

  test('should increment counter on button click', async ({ page }) => {
    const incrementButtons = page.getByRole('button', { name: 'Increment' });
    const countTexts = page.getByText(/Count:/);

    await expect(countTexts.nth(0)).toContainText('Count: 0');

    await incrementButtons.nth(0).click();

    await expect(countTexts.nth(0)).toContainText('Count: 1', { timeout: 5000 });
  });

  test('should maintain isolated state between nested components', async ({ page }) => {
    const incrementButtons = page.getByRole('button', { name: 'Increment' });
    const countTexts = page.getByText(/Count:/);

    await expect(countTexts.nth(0)).toContainText('Count: 0');
    await expect(countTexts.nth(1)).toContainText('Count: 0');

    await incrementButtons.nth(0).click();

    await expect(countTexts.nth(0)).toContainText('Count: 1', { timeout: 5000 });
    await expect(countTexts.nth(1)).toContainText('Count: 0');

    await incrementButtons.nth(1).click();

    await expect(countTexts.nth(0)).toContainText('Count: 1');
    await expect(countTexts.nth(1)).toContainText('Count: 1', { timeout: 5000 });
  });

  test('should handle multiple increments on same component', async ({ page }) => {
    const incrementButton = page.getByRole('button', { name: 'Increment' }).first();
    const countText = page.getByText(/Count:/).first();

    await incrementButton.click();
    await expect(countText).toContainText('Count: 1', { timeout: 5000 });

    await incrementButton.click();
    await expect(countText).toContainText('Count: 2', { timeout: 5000 });

    await incrementButton.click();
    await expect(countText).toContainText('Count: 3', { timeout: 5000 });
  });
});
