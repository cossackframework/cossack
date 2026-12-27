import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe('Blocks Pages', () => {
  test('blocks index renders category cards', async ({ page }) => {
    await page.goto('/blocks');
    await expect(page.locator('h1:has-text("Blocks")')).toBeVisible();
    const content = page.getByRole('main');
    await expect(content.getByRole('link', { name: /Login Forms/ })).toBeVisible();
    await expect(content.getByRole('link', { name: /Dashboards/ })).toBeVisible();
  });

  test('login blocks render all 4 variations', async ({ page }) => {
    await page.goto('/blocks/login');
    await waitForHydration(page);
    await expect(page.getByText('Login to your account')).toBeVisible();
    await page.getByRole('button', { name: 'Split Screen' }).click();
    await expect(page.getByText('Sign in to continue')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Centered + Logo' }).click();
    await expect(page.getByText('Remember me')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Split Card' }).click();
    await expect(page.getByText('Or continue with')).toBeVisible({ timeout: 15000 });
  });

  test('dashboard blocks render all 4 variations', async ({ page }) => {
    await page.goto('/blocks/dashboard');
    await waitForHydration(page);
    await expect(page.getByText('Recent Orders')).toBeVisible();
    await expect(page.getByText('INV-001')).toBeVisible();
    await page.getByRole('button', { name: 'Sidebar Shell' }).click();
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Analytics' }).click();
    await expect(page.getByText('Weekly Traffic')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Team Overview' }).click();
    await expect(page.getByText('Alice Johnson')).toBeVisible({ timeout: 15000 });
  });

  test('dashboard table filters via search (bind + Store)', async ({ page }) => {
    await page.goto('/blocks/dashboard');
    await waitForHydration(page);
    await expect(page.getByText('5 transactions')).toBeVisible();
    await page.getByPlaceholder('Search orders...').fill('Alice');
    await expect(page.getByText('1 transaction')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('INV-001')).toBeVisible();
    await expect(page.getByText('INV-002')).toBeHidden();
    await page.getByPlaceholder('Search orders...').fill('');
    await expect(page.getByText('5 transactions')).toBeVisible({ timeout: 10000 });
  });

  test('login form validates and submits (createForm)', async ({ page }) => {
    await page.goto('/blocks/login');
    await waitForHydration(page);
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect(page.getByText('Enter a valid email')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('At least 8 characters')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Login', exact: true })).toBeEnabled({ timeout: 10000 });
    await page.locator('#login-email').fill('admin@acme.dev');
    await page.locator('#login-email').blur();
    await page.locator('#login-password').fill('password123');
    await page.locator('#login-password').blur();
    await expect(page.getByText('Enter a valid email')).toBeHidden({ timeout: 10000 });
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect(page.getByText('Logged in as')).toBeVisible({ timeout: 15000 });
  });
});
