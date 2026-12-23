import { test, expect } from '@playwright/test';

const SOURCE = '/demo/landscape.svg';

test.describe('Image Demo Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/image-demo');
  });

  test('renders the Image helper with dimensions, alt text and lazy loading', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Image Optimization Demo' })).toBeVisible();
    const image = page.getByRole('img', { name: 'Demo Image' });
    await expect(image).toHaveClass(/demo-img/);
    await expect(image).toHaveAttribute('width', '600');
    await expect(image).toHaveAttribute('height', '400');
    await expect(image).toHaveAttribute('loading', 'lazy');
  });

  test('serves the original URL when no image provider is configured', async ({ page }) => {
    await expect(page.getByRole('img', { name: 'Demo Image' })).toHaveAttribute('src', SOURCE);
  });
});
