import { test, expect, type Page } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

const targetTop = (page: Page) => page.evaluate(() => Math.round(document.getElementById('far-target')!.getBoundingClientRect().top));
const settled = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  let last = -1;
  let still = 0;
  const check = () => {
    still = window.scrollY === last ? still + 1 : 0;
    last = window.scrollY;
    if (still > 20) resolve(); else requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}));

test('a `#` link reaches its target with smooth scrolling, and back returns', async ({ page }) => {
  await page.goto('/view-transitions');
  await waitForHydration(page);
  await page.evaluate(() => {
    document.documentElement.style.scrollBehavior = 'smooth';
    document.body.insertAdjacentHTML('afterbegin', '<a id="far-link" href="#far-target">Far</a>');
    document.body.insertAdjacentHTML('beforeend', '<div style="height: 5000px"></div><h2 id="far-target">Target</h2><div style="height: 3000px"></div>');
  });

  const follow = () => page.evaluate(() => document.getElementById('far-link')!.click());
  for (let round = 0; round < 3; round++) {
    await follow();
    await settled(page);
    expect(Math.abs(await targetTop(page))).toBeLessThanOrEqual(2);
    await page.evaluate(() => window.scrollTo({ top: 300, behavior: 'instant' }));
    await settled(page);
  }

  await follow();
  await settled(page);
  await page.goBack();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5);
  await page.goForward();
  await expect.poll(async () => Math.abs(await targetTop(page))).toBeLessThanOrEqual(2);
});
