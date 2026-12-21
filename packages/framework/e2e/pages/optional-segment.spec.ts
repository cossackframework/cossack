import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe('Optional route segment', () => {
  test('renders the URL without the segment', async ({ page }) => {
    await page.goto('/optional-segment');
    await expect(page.getByTestId('optional-title')).toHaveText('All posts');
    await expect(page).toHaveTitle(/All posts/);
  });

  test('renders the URL with the segment, decoded', async ({ page }) => {
    await page.goto('/optional-segment/42');
    await expect(page.getByTestId('optional-title')).toHaveText('Post 42');
    await page.goto('/optional-segment/first%20post');
    await expect(page.getByTestId('optional-title')).toHaveText('Post first post');
  });

  test('does not match a deeper URL', async ({ page }) => {
    const response = await page.goto('/optional-segment/42/more');
    expect(response?.status()).toBe(404);
  });

  test('navigates between both URLs on the client and calls the server with the current parameter', async ({ page }) => {
    await page.goto('/optional-segment');
    await waitForHydration(page);
    await page.evaluate(() => { (window as unknown as { __sameDocument?: boolean }).__sameDocument = true; });

    await page.getByTestId('optional-confirm').click();
    await expect(page.getByTestId('optional-confirmed')).toHaveText('Server parameter: none');

    await page.getByTestId('optional-42').click();
    await expect(page).toHaveURL(/\/optional-segment\/42$/);
    await expect(page.getByTestId('optional-title')).toHaveText('Post 42');
    await page.getByTestId('optional-confirm').click();
    await expect(page.getByTestId('optional-confirmed')).toHaveText('Server parameter: 42');

    await page.getByTestId('optional-all').click();
    await expect(page).toHaveURL(/\/optional-segment$/);
    await expect(page.getByTestId('optional-title')).toHaveText('All posts');
    await page.getByTestId('optional-confirm').click();
    await expect(page.getByTestId('optional-confirmed')).toHaveText('Server parameter: none');

    // Client navigation: the document was never reloaded.
    expect(await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument)).toBe(true);
  });
});
