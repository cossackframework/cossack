import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

const ITEMS = ['Cossack', 'Hono', 'Cloudflare', 'Durable Objects'];

test.describe('Lifecycle Page', () => {
  test('the server sends the page before its slow data', async ({ request }) => {
    const response = await request.get('/lifecycle');
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).toContain('Loading Data...');
    expect(html).not.toContain('Data Loaded!');
  });

  test('the browser loads the data after hydration', async ({ page }) => {
    await page.goto('/lifecycle');
    await waitForHydration(page);

    await expect(page.getByRole('heading', { name: 'Data Loaded!' })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('heading', { name: 'Loading Data...' })).toHaveCount(0);
    for (const item of ITEMS) {
      await expect(page.getByRole('listitem').filter({ hasText: new RegExp(`^${item}$`) })).toBeVisible();
    }
  });

  test('a refresh shows the loading UI again, then the data', async ({ page }) => {
    await page.goto('/lifecycle');
    await waitForHydration(page);
    const refresh = page.getByRole('button', { name: /Refresh Data/ });
    await expect(refresh).toBeVisible({ timeout: 10_000 });

    await refresh.click();
    await expect(page.getByRole('heading', { name: 'Loading Data...' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Data Loaded!' })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('listitem').filter({ hasText: /^Durable Objects$/ })).toBeVisible();
  });
});
