import { test, expect } from '@playwright/test';

test.describe('Refs Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/refs');
  });

  test('should focus input on mount via createRef()', async ({ page }) => {
    const input = page.getByPlaceholder('I was focused automatically');
    await expect(input).toBeVisible();

    await expect(input).toBeFocused();
    await expect(page.locator('.status')).toHaveText('Input focused via Ref!');
  });

  test('should animate element via createRef() when button clicked', async ({ page }) => {
    const animateButton = page.locator('button:has-text("Animate Box")');
    const targetBox = page.locator('.target-box');

    await expect(animateButton).toBeVisible();
    await expect(targetBox).toBeVisible();

    // onMount sets this border, so it shows that hydration is complete.
    await expect(targetBox).toHaveCSS('border-color', 'rgb(0, 128, 0)', { timeout: 5000 });

    await animateButton.click();

    await expect(page.locator('.status')).toHaveText('Box animated via direct DOM access!');
    expect(await targetBox.evaluate(el => el.getAnimations().length)).toBeGreaterThan(0);
  });

  test('should have working refs that allow direct DOM access', async ({ page }) => {
    await expect(page.locator('.status')).not.toHaveText('Waiting for input...');
  });
});
