import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';
import { readFile } from 'node:fs/promises';

/** Runs only with COSSACK_TEST_SSG=1. Hydration rebuilds the DOM, so assert on the response body. */

test.describe('SSG serving (preview server)', () => {
  test('pre-renders /ssg-demo with static content', async ({ request }) => {
    const resp = await request.get('/ssg-demo/');
    expect(resp.status()).toBe(200);
    const html = await resp.text();
    expect(html).toContain('Static Site Generation Demo');
    expect(html).toMatch(/Build date:/);
  });

  test('freezes the build-time timestamp (SSG, not SSR)', async ({ request }) => {
    const resp = await request.get('/ssg-demo/');
    const html = await resp.text();
    const visible = html.replace(/<!--\/?CRP[\s\S]*?-->/g, '');

    const timestamp = /Build date:\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/;
    const match = visible.match(timestamp);
    expect(match, 'expected an ISO build-date timestamp in the HTML').not.toBeNull();

    const built = await readFile(new URL('../../.cloudflare/output/v1/workers/default/assets/ssg-demo/index.html', import.meta.url), 'utf8');
    const builtMatch = built.replace(/<!--\/?CRP[\s\S]*?-->/g, '').match(timestamp);
    expect(builtMatch).not.toBeNull();
    expect(match![1]).toBe(builtMatch![1]);
  });

  test('pre-renders /ssg-demo/users/alice with the user profile', async ({ request }) => {
    const resp = await request.get('/ssg-demo/users/alice/');
    expect(resp.status()).toBe(200);
    const html = await resp.text();
    const visible = html.replace(/<!--\/?CRP[\s\S]*?-->/g, '');
    expect(visible).toContain('User Profile');
    expect(visible).toContain('@alice');
  });

  test('serves sitemap.xml at /sitemap.xml', async ({ request }) => {
    const resp = await request.get('/sitemap.xml');
    expect(resp.status()).toBe(200);
    const contentType = resp.headers()['content-type'] || '';
    expect(contentType).toMatch(/xml/);
    const body = await resp.text();
    expect(body).toContain('<urlset');
    expect(body).toContain('/ssg-demo');
  });

  test('serves SSG HTML as a static asset (no Worker SSR)', async ({ request }) => {
    const resp = await request.get('/ssg-demo/');
    expect(resp.status()).toBe(200);
    const html = await resp.text();
    expect(html).toContain('<script type="module"');
    expect(html).toContain('id="cossack-state">');
  });

  test('page loads in a browser without fatal errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/ssg-demo/');
    await waitForHydration(page);
    await expect(page).toHaveTitle(/SSG Demo/);
    expect(errors).toEqual([]);
  });
});
