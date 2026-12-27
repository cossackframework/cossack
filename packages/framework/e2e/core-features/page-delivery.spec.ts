import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

const follow = (href: string) => {
  const link = document.createElement('a');
  link.href = href;
  document.querySelector('main')!.append(link);
  link.click();
};

test('a page change downloads the state only', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);
  const answer = page.waitForResponse(response => new URL(response.url()).pathname === '/lifecycle');
  await page.evaluate(follow, '/lifecycle');
  expect((await answer).headers()['content-type']).toBe('application/vnd.cossack.page+json');
  await expect(page.locator('h1')).toContainText(/Loading|Data/);
});

test('a page without JavaScript loads in full, from a link and to the next page', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);
  await page.evaluate(follow, '/no-javascript');
  await expect(page.getByRole('heading', { name: 'This page has no JavaScript' })).toBeVisible();
  await expect(page).toHaveURL(/\/no-javascript$/);
  await expect(page.locator('#cossack-state')).toHaveCount(0);
  await expect(page.locator('script[src*="entry-client"]')).toHaveCount(0);
  await page.getByRole('link', { name: 'Next page' }).click();
  await expect(page).toHaveURL(/\/lifecycle$/);
  await waitForHydration(page);
});

test('deferred data loads in the browser after the page is shown', async ({ page, request }) => {
  const markup = await (await request.get('/examples/server-functions')).text();
  expect(markup).toContain('Loading the initial region');
  expect(markup).toContain('Cossack server loader');
  await page.goto('/examples/server-functions');
  await expect(page.getByText('Read-only data for asia')).toBeVisible();
});
