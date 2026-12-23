import { test, expect, type Page } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

async function blurAndValidate(page: Page) {
  const rpc = page.waitForResponse(r => new URL(r.url()).pathname === '/crpc'
    && (r.request().postData() ?? '').includes('validateDiscountCode'));
  await page.locator('input#discountCode').blur();
  expect((await rpc).ok()).toBe(true);
}

test.describe('Validation Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/validation');
    await page.waitForSelector('text=Validation Demo');
    await waitForHydration(page);
  });

  test('should display validation form', async ({ page }) => {

    const form = page.locator('form');
    await expect(form).toBeVisible();

    const emailInput = page.locator('input#email');
    const passwordInput = page.locator('input#password');
    const usernameInput = page.locator('input#username');
    const ageInput = page.locator('input#age');
    const websiteInput = page.locator('input#website');

    await expect(emailInput).toBeVisible();
    await expect(passwordInput).toBeVisible();
    await expect(usernameInput).toBeVisible();
    await expect(ageInput).toBeVisible();
    await expect(websiteInput).toBeVisible();
  });

  test('should show error on empty required field blur', async ({ page }) => {

const emailInput = page.locator('input#email');

    await emailInput.focus();
    await emailInput.blur();

    const errorMessage = page.locator('text=Please enter a valid email address');
    await expect(errorMessage).toBeVisible();
  });

  test('should show error on invalid email format', async ({ page }) => {

const emailInput = page.locator('input#email');

    await emailInput.fill('notanemail');
    await emailInput.blur();

    const errorMessage = page.locator('text=Please enter a valid email address');
    await expect(errorMessage).toBeVisible();
  });

  test('should clear error on valid email input', async ({ page }) => {

const emailInput = page.locator('input#email');

    await emailInput.fill('notanemail');
    await emailInput.blur();

    const errorMessage = page.locator('text=Please enter a valid email address');
    await expect(errorMessage).toBeVisible();

    await emailInput.fill('test@example.com');
    await emailInput.blur();

    await expect(errorMessage).not.toBeVisible();
  });

  test('should show error on short password', async ({ page }) => {

const passwordInput = page.locator('input#password');

    await passwordInput.fill('123');
    await passwordInput.blur();

    const errorMessage = page.locator('text=Password must be at least 8 characters');
    await expect(errorMessage).toBeVisible();
  });

  test('should show error on invalid username pattern', async ({ page }) => {

const usernameInput = page.locator('input#username');

    await usernameInput.fill('user@name');
    await usernameInput.blur();

    const errorMessage = page.locator('text=Username can only contain letters, numbers, and underscores');
    await expect(errorMessage).toBeVisible();
  });

  test('should show error on invalid age', async ({ page }) => {

const ageInput = page.locator('input#age');

    await ageInput.fill('10');
    await ageInput.blur();

    const errorMessage = page.locator('text=Please enter a valid age');
    await expect(errorMessage).toBeVisible();
  });

  test('should show error on invalid website URL', async ({ page }) => {

const websiteInput = page.locator('input#website');

    await websiteInput.fill('not-a-url');
    await websiteInput.blur();

    const errorMessage = page.locator('text=Please enter a valid URL');
    await expect(errorMessage).toBeVisible();
  });

  test('should submit form when all fields are valid', async ({ page }) => {

    await page.locator('input#email').fill('test@example.com');
    await page.locator('input#password').fill('password123');
    await page.locator('input#username').fill('testuser');
    await page.locator('input#age').fill('25');
    await page.locator('input#website').fill('https://example.com');

    await page.locator('button[type="submit"]').click();

    const successMessage = page.getByText('Form submitted successfully!');
    await expect(successMessage).toBeVisible();
  });

  test('should not submit form with validation errors', async ({ page }) => {

    await page.locator('button[type="submit"]').click();

    await expect(page.locator('input#email')).toHaveAttribute('aria-invalid', 'true');
    const successMessage = page.locator('text=Form submitted successfully!');
    await expect(successMessage).not.toBeVisible();
  });

  test('should validate on input event', async ({ page }) => {

const emailInput = page.locator('input#email');

    await emailInput.fill('notanemail');

    const errorMessage = page.locator('text=Please enter a valid email address');
    await expect(errorMessage).toBeVisible();
  });

  test('should validate discount code with customAsync (server call)', async ({ page }) => {

const discountInput = page.locator('input#discountCode');

    await discountInput.fill('INVALID');
    await blurAndValidate(page);

    const errorMessage = page.locator('text=Invalid discount code');
    await expect(errorMessage).toBeVisible();
  });

  test('should accept valid discount code with customAsync', async ({ page }) => {

const discountInput = page.locator('input#discountCode');

    await discountInput.fill('SAVE10');
    await blurAndValidate(page);

    const errorMessage = page.locator('text=Invalid discount code');
    await expect(errorMessage).not.toBeVisible();
    await expect(discountInput).toHaveAttribute('aria-invalid', 'false');
  });

  test('should accept different valid discount codes', async ({ page }) => {

const discountInput = page.locator('input#discountCode');
    const errorMessage = page.locator('text=Invalid discount code');

    await discountInput.fill('SAVE20');
    await blurAndValidate(page);
    await expect(errorMessage).not.toBeVisible();

    await discountInput.fill('WELCOME');
    await blurAndValidate(page);
    await expect(errorMessage).not.toBeVisible();

    await discountInput.fill('VIP50');
    await blurAndValidate(page);
    await expect(errorMessage).not.toBeVisible();
  });

  test('should allow empty optional discount code', async ({ page }) => {

const discountInput = page.locator('input#discountCode');

    await discountInput.fill('INVALID');
    await blurAndValidate(page);
    await expect(page.locator('text=Invalid discount code')).toBeVisible();
    await discountInput.fill('');
    await discountInput.blur();

    const errorMessage = page.locator('text=Invalid discount code');
    await expect(errorMessage).not.toBeVisible();
  });

  test('should not validate discount code on input', async ({ page }) => {

const discountInput = page.locator('input#discountCode');

    const rpcs: string[] = [];
    page.on('request', request => {
      if ((request.postData() ?? '').includes('validateDiscountCode')) rpcs.push(request.url());
    });
    await discountInput.click();
    await discountInput.pressSequentially('INVALID', { delay: 20 });
    await expect(discountInput).toHaveValue('INVALID');

    const errorMessage = page.locator('text=Invalid discount code');
    await blurAndValidate(page);
    await expect(errorMessage).toBeVisible();
    expect(rpcs).toHaveLength(1);
  });

  test('should submit form with valid discount code', async ({ page }) => {
    await page.waitForSelector('text=Validation Demo');

    await page.locator('input#email').fill('test@example.com');
    await page.locator('input#password').fill('password123');
    await page.locator('input#username').fill('testuser');
    await page.locator('input#age').fill('25');
    await page.locator('input#website').fill('https://example.com');
    await page.locator('input#discountCode').fill('SAVE10');

    await blurAndValidate(page);
    await expect(page.locator('text=Invalid discount code')).not.toBeVisible();

    await page.locator('button[type="submit"]').click();

    await expect(page.locator('text=Form submitted successfully!')).toBeVisible({ timeout: 10000 });

    const submittedData = page.locator('pre');
    await expect(submittedData).toContainText('SAVE10');
  });
});
