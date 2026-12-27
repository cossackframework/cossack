import { test, expect, type Page } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

async function fillRequired(page: Page) {
  await page.locator('#sign-up-email').fill('test@example.com');
  await page.locator('#sign-up-password').fill('password123');
  await page.locator('#sign-up-username').fill('testuser');
  await page.locator('#sign-up-age').fill('25');
  await page.locator('#sign-up-website').fill('https://example.com');
  await page.locator('#sign-up-address-zip').fill('10115');
  await page.locator('#sign-up-address-country').fill('Germany');
  await page.getByLabel('New tag').fill('news');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
}
const submit = (page: Page) => page.getByRole('button', { name: 'Submit', exact: true }).click();

test.describe('Validation Page', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/validation');
    await page.waitForSelector('text=Validation Demo');
    await waitForHydration(page);
  });

  test('should display validation form', async ({ page }) => {

    const form = page.locator('form');
    await expect(form).toBeVisible();

    const emailInput = page.locator('#sign-up-email');
    const passwordInput = page.locator('#sign-up-password');
    const usernameInput = page.locator('#sign-up-username');
    const ageInput = page.locator('#sign-up-age');
    const websiteInput = page.locator('#sign-up-website');

    await expect(emailInput).toBeVisible();
    await expect(passwordInput).toBeVisible();
    await expect(usernameInput).toBeVisible();
    await expect(ageInput).toBeVisible();
    await expect(websiteInput).toBeVisible();
  });

  test('should show error on empty required field blur', async ({ page }) => {

const emailInput = page.locator('#sign-up-email');

    await emailInput.fill('a');
    await emailInput.fill('');
    await emailInput.blur();

    const errorMessage = page.locator('text=Please enter a valid email address');
    await expect(errorMessage).toBeVisible();
  });

  test('should show error on invalid email format', async ({ page }) => {

const emailInput = page.locator('#sign-up-email');

    await emailInput.fill('notanemail');
    await emailInput.blur();

    const errorMessage = page.locator('text=Please enter a valid email address');
    await expect(errorMessage).toBeVisible();
  });

  test('should clear error on valid email input', async ({ page }) => {

const emailInput = page.locator('#sign-up-email');

    await emailInput.fill('notanemail');
    await emailInput.blur();

    const errorMessage = page.locator('text=Please enter a valid email address');
    await expect(errorMessage).toBeVisible();

    await emailInput.fill('test@example.com');
    await emailInput.blur();

    await expect(errorMessage).not.toBeVisible();
  });

  test('should show error on short password', async ({ page }) => {

const passwordInput = page.locator('#sign-up-password');

    await passwordInput.fill('123');
    await passwordInput.blur();

    const errorMessage = page.locator('text=Password must be at least 8 characters');
    await expect(errorMessage).toBeVisible();
  });

  test('should show error on invalid username pattern', async ({ page }) => {

const usernameInput = page.locator('#sign-up-username');

    await usernameInput.fill('user@name');
    await usernameInput.blur();

    const errorMessage = page.locator('text=Username can only contain letters, numbers, and underscores');
    await expect(errorMessage).toBeVisible();
  });

  test('should show error on invalid age', async ({ page }) => {

const ageInput = page.locator('#sign-up-age');

    await ageInput.fill('10');
    await ageInput.blur();

    const errorMessage = page.locator('text=Please enter a valid age');
    await expect(errorMessage).toBeVisible();
  });

  test('should show error on invalid website URL', async ({ page }) => {

const websiteInput = page.locator('#sign-up-website');

    await websiteInput.fill('not-a-url');
    await websiteInput.blur();

    const errorMessage = page.locator('text=Please enter a valid URL');
    await expect(errorMessage).toBeVisible();
  });

  test('should submit form when all fields are valid', async ({ page }) => {

    await fillRequired(page);

    await submit(page);

    const successMessage = page.getByText('Form submitted successfully!');
    await expect(successMessage).toBeVisible();
  });

  test('should not submit form with validation errors', async ({ page }) => {

    await submit(page);

    await expect(page.locator('#sign-up-email')).toHaveAttribute('aria-invalid', 'true');
    const successMessage = page.locator('text=Form submitted successfully!');
    await expect(successMessage).not.toBeVisible();
  });

  test('checks a field on input only while it has an error', async ({ page }) => {
    const email = page.locator('#sign-up-email');
    const message = page.getByText('Please enter a valid email address');
    await email.fill('notanemail');
    await expect(message).toBeHidden();
    await email.blur();
    await expect(message).toBeVisible();
    await email.fill('test@example.com');
    await expect(message).toBeHidden();
  });

  test('shows an error that only the server knows at its field', async ({ page }) => {
    await fillRequired(page);
    const code = page.locator('#sign-up-discountCode');
    await code.fill('INVALID');
    await submit(page);
    await expect(page.getByText('Invalid discount code')).toBeVisible();
    await expect(code).toHaveAttribute('aria-invalid', 'true');
    await expect(code).toBeFocused();

    await code.fill('SAVE10');
    await expect(page.getByText('Invalid discount code')).toBeHidden();
    await submit(page);
    await expect(page.getByText('Form submitted successfully!')).toBeVisible();
    await expect(page.locator('pre')).toContainText('SAVE10');
    await expect(page.locator('pre')).not.toContainText('password123');
  });

  test('keeps an error for a list and removes it with the first item', async ({ page }) => {
    await submit(page);
    const message = page.getByText('Add at least one tag');
    await expect(message).toBeVisible();
    await page.getByLabel('New tag').fill('news');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(message).toBeHidden();
  });
});
