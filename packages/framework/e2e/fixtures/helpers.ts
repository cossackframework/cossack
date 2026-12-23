import { Page } from '@playwright/test';

export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __cossackReady?: boolean }).__cossackReady === true);
}

export async function getState(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    return (window as unknown as { __INITIAL_STATE__?: Record<string, unknown> }).__INITIAL_STATE__ || {};
  });
}
