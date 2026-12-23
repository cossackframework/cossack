import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test.describe('View Transitions', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/view-transitions');
    await waitForHydration(page);
  });

  test('list page renders cards with data-transition-types', async ({ page }) => {
    const cards = page.locator('a[data-transition-types="nav-forward"]');
    await expect(cards).toHaveCount(4);

    await expect(cards.first()).toHaveAttribute('href', '/view-transitions/1');
  });

  test('navigation to detail page wraps DOM commit in startViewTransition', async ({ page }) => {
    await page.evaluate(() => {
      (window as any).__vtCalls = 0;
      const orig = (document as any).startViewTransition?.bind(document);
      if (!orig) return;
      (document as any).startViewTransition = function (cb: any) {
        (window as any).__vtCalls++;
        return orig(cb);
      };
    });

    await page.locator('a[data-transition-types="nav-forward"]').first().click();

    await expect(page.locator('a[data-transition-types="nav-back"]')).toBeVisible({ timeout: 5000 });

    const calls = await page.evaluate(() => (window as any).__vtCalls);
    expect(calls).toBeGreaterThanOrEqual(1);
  });

  test('detail page renders and back link has nav-back type', async ({ page }) => {
    await page.locator('a[data-transition-types="nav-forward"]').first().click();
    await expect(page.locator('body')).toContainText('Mountain Sunset', { timeout: 5000 });

    const backLink = page.locator('a[data-transition-types="nav-back"]');
    await expect(backLink).toHaveAttribute('href', '/view-transitions');
  });

  test('navigating back uses startViewTransition', async ({ page }) => {
    await page.locator('a[data-transition-types="nav-forward"]').first().click();
    await expect(page.locator('body')).toContainText('Mountain Sunset', { timeout: 5000 });

    await page.evaluate(() => {
      (window as any).__vtCalls = 0;
      const orig = (document as any).startViewTransition?.bind(document);
      if (!orig) return;
      (document as any).startViewTransition = function (cb: any) {
        (window as any).__vtCalls++;
        return orig(cb);
      };
    });

    await page.locator('a[data-transition-types="nav-back"]').click();

    await expect(page.locator('a[data-transition-types="nav-forward"]')).toHaveCount(4, { timeout: 5000 });

    const calls = await page.evaluate(() => (window as any).__vtCalls);
    expect(calls).toBeGreaterThanOrEqual(1);
  });

  test('new page navigation scrolls to top and browser back restores position', async ({ page }) => {
    await page.evaluate(() => {
      document.body.style.minHeight = '3000px';
      window.scrollTo(0, 800);
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(800);

    // A Playwright click scrolls first and changes the saved position.
    await page.locator('a[data-transition-types="nav-forward"]').first().evaluate((element) => {
      (element as HTMLAnchorElement).click();
    });
    await expect(page.locator('a[data-transition-types="nav-back"]')).toBeVisible({ timeout: 5000 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await page.goBack();
    await expect(page.locator('a[data-transition-types="nav-forward"]')).toHaveCount(4, { timeout: 5000 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(800);
  });

  test('navigation completes when the transition API is unavailable', async ({ page }) => {
    await page.evaluate(() => {
      Object.defineProperty(document, 'startViewTransition', { configurable: true, value: undefined });
      (window as any).__navigationEvidence = [];
      document.addEventListener('cossack:navigation-diagnostic', (event) => {
        (window as any).__navigationEvidence.push((event as CustomEvent).detail);
      });
    });
    await page.locator('a[data-transition-types="nav-forward"]').first().click();
    await expect(page.locator('a[data-transition-types="nav-back"]')).toBeVisible();
    if (process.env.COSSACK_E2E_SERVER === 'dev') await expect.poll(() => page.evaluate(() => (window as any).__navigationEvidence)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ phase: 'transition', decision: 'unsupported' }),
        expect.objectContaining({ phase: 'finish', outcome: 'completed', committed: true }),
      ]),
    );
    await page.locator('a[data-transition-types="nav-back"]').click();
    await expect(page.locator('a[data-transition-types="nav-forward"]')).toHaveCount(4);
  });

  test('fragment navigation scrolls to the committed target and missing fragments use the top', async ({ page }) => {
    await page.addStyleTag({ content: 'body { min-height: 4000px; } #item-preview { margin-top: 1200px; }' });
    await page.locator('a[data-transition-types="nav-forward"]').first().evaluate((element) => {
      element.setAttribute('href', '/view-transitions/1#item-preview');
      (element as HTMLAnchorElement).click();
    });
    await expect(page).toHaveURL(/\/view-transitions\/1#item-preview$/);
    await expect(page.locator('#item-preview')).toBeVisible();
    await expect.poll(() => page.locator('#item-preview').evaluate(element => Math.round(element.getBoundingClientRect().top))).toBe(0);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);

    await page.locator('a[data-transition-types="nav-back"]').evaluate((element) => {
      element.setAttribute('href', '/view-transitions#missing-fragment');
      (element as HTMLAnchorElement).click();
    });
    await expect(page.locator('a[data-transition-types="nav-forward"]')).toHaveCount(4);
    await expect(page).toHaveURL(/#missing-fragment$/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('tab switch uses this.startViewTransition (same-route)', async ({ page }) => {
    await page.evaluate(() => {
      (window as any).__vtCalls = 0;
      const orig = (document as any).startViewTransition?.bind(document);
      if (!orig) return;
      (document as any).startViewTransition = function (cb: any) {
        (window as any).__vtCalls++;
        return orig(cb);
      };
    });

    await page.locator('button.vt-tab-button', { hasText: 'details' }).click();

    await expect(page.locator('.vt-tab-content')).toContainText('Technical specifications', { timeout: 5000 });

    const calls = await page.evaluate(() => (window as any).__vtCalls);
    expect(calls).toBeGreaterThanOrEqual(1);
  });

  test('reduced-motion style tag is injected', async ({ page }) => {
    const styleTag = page.locator('style#cossack-view-transitions-reduced-motion');
    await expect(styleTag).toHaveCount(1);

    const content = await styleTag.textContent();
    expect(content).toContain('prefers-reduced-motion');
    expect(content).toContain('animation-duration: 0s');
  });

  test('reduced motion: animation durations are zeroed', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });

    const hasReducedMotionCSS = await page.evaluate(() => {
      const style = document.getElementById('cossack-view-transitions-reduced-motion');
      return style !== null && style.textContent?.includes('prefers-reduced-motion: reduce');
    });
    expect(hasReducedMotionCSS).toBe(true);
  });
});
