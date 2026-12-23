import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe.serial('Cache Example Page', () => {
  async function waitForResult(page: import('@playwright/test').Page): Promise<void> {
    await page.waitForFunction(
      () => {
        const text = document.body.textContent || '';
        return text.includes('Cache works');
      },
      { timeout: 20_000 },
    );
  }

  test.beforeEach(async ({ page }) => {
    await page.goto('/examples/cache');
    await waitForHydration(page);
  });

  test('should render the page with a run button', async ({ page }) => {
    const body = await page.locator('body').textContent();
    expect(body).toContain('Cache Example');
    await expect(page.locator('button:has-text("Run cache test")')).toBeVisible();
  });

  test('should cache a datetime and read it back (cache hit)', async ({ page }) => {
    await page.click('button:has-text("Run cache test")');

    await waitForResult(page);

    const body = await page.locator('body').textContent();
    expect(body).toContain('Cache works');

    const writtenMatch = body?.match(/Written to cache at\s+([0-9T:.Z-]+)/);
    const cachedMatch = body?.match(/Read from cache at\s+([0-9T:.Z-]+)/);
    const readMatch = body?.match(/Actual current time at read\s+([0-9T:.Z-]+)/);

    expect(writtenMatch?.[1]).toBeTruthy();
    expect(cachedMatch?.[1]).toBeTruthy();
    expect(readMatch?.[1]).toBeTruthy();

    expect(cachedMatch![1]).toBe(writtenMatch![1]);
    expect(new Date(cachedMatch![1]).getTime()).toBeLessThan(new Date(readMatch![1]).getTime());
  });

  test('should show the artificial delay elapsed', async ({ page }) => {
    await page.click('button:has-text("Run cache test")');
    await waitForResult(page);

    const body = await page.locator('body').textContent();
    const delayMatch = body?.match(/Artificial delay\s+([0-9]+)ms/);
    const elapsed = delayMatch ? parseInt(delayMatch[1], 10) : 0;
    expect(elapsed).toBeGreaterThanOrEqual(2500);
  });

  test('should work consistently across consecutive runs', async ({ page }) => {
    await page.click('button:has-text("Run cache test")');
    await waitForResult(page);
    const body1 = await page.locator('body').textContent();
    expect(body1).toContain('Cache works');
    const cached1 = body1?.match(/Read from cache at\s+([0-9T:.Z-]+)/)?.[1];
    const written1 = body1?.match(/Written to cache at\s+([0-9T:.Z-]+)/)?.[1];
    expect(cached1).toBe(written1);

    await page.click('button:has-text("Run cache test")');
    await waitForResult(page);
    const body2 = await page.locator('body').textContent();
    expect(body2).toContain('Cache works');
    const cached2 = body2?.match(/Read from cache at\s+([0-9T:.Z-]+)/)?.[1];
    const written2 = body2?.match(/Written to cache at\s+([0-9T:.Z-]+)/)?.[1];
    expect(cached2).toBe(written2);
  });
});
