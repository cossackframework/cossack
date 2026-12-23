import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe('Events Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/events');
    await waitForHydration(page);
  });

  test('should track click events via @On', async ({ page }) => {
    const clickTarget = page.locator('div.border-dashed');
    const counter = page.locator('div.border-dashed strong.text-blue-800');

    await expect(counter).toHaveText('0');

    await clickTarget.click();

    await expect(counter).toHaveText('1');
  });

  test('should track keyboard events via @OnDocument', async ({ page }) => {
    await page.keyboard.press('a');
    await page.keyboard.press('b');

    const keyDisplay = page.locator('strong.text-green-800');
    await expect(keyDisplay).toHaveText('b');
  });

  test('should track window resize events via @OnWindow', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.setViewportSize({ width: 800, height: 600 });

    await expect(page.locator('strong.text-orange-800')).toHaveText('800x600');
  });

  test('should fire @On("mount") handler on component bootstrap', async ({ page }) => {
    await expect(page.getByText('yes', { exact: true })).toBeVisible();
  });

  test('should display event counts', async ({ page }) => {
    const clickArea = page.locator('div.border-dashed');
    const counter = page.locator('div.border-dashed strong.text-blue-800');
    await clickArea.click();

    await expect(counter).toHaveText('1');
  });
});

test('a component in a layout gets onNavigateComplete on load and on each navigation', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);
  const path = page.getByTestId('current-path');
  await expect(path).toHaveText('/');
  await page.locator('a[href="/contact"]').first().click();
  await expect(path).toHaveText('/contact');
  await page.goBack();
  await expect(path).toHaveText('/');
});

test.describe('App @On("navigate-complete")', () => {
  test('should fire navigate-complete handler after SPA navigation', async ({ page }) => {
    await page.goto('/');
    await waitForHydration(page);

    const navMessagePromise = page.waitForEvent('console', {
      predicate: (msg) =>
        msg.text().includes('@On("navigate-complete")') &&
        msg.text().includes('/contact'),
      timeout: 5000,
    });
    await page.locator('a[href="/contact"]').first().click();
    const navMessage = await navMessagePromise;

    expect(navMessage.text()).toContain('/contact');
  });
});
