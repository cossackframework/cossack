---
title: "Testing"
description: "Run the type checks and tests of the Cossack repository."
---

# Testing

This page is for work on the Cossack repository.

## Type checks

```bash
pnpm build
pnpm typecheck
```

`tsc --noEmit` at the root checks no files.

## Unit tests

```bash
pnpm test:unit
```

For one file, use `pnpm --filter <package-name> exec vitest <test-file>`. See [Test utilities](./test-utils.md) for helpers.

The checks of the SSG output need `pnpm --filter @cossackframework/framework build:ssg` first. Without it they are skipped.

## Live database tests

Run these tests after a change to `database`, `studio`, `romedb` or `cms`:

```bash
pnpm test:databases
```

You need:

- Docker, or two test databases in `COSSACK_TEST_POSTGRES_URL` and `COSSACK_TEST_MYSQL_URL`. The tests create and drop objects in them.
- RomeDB 0.2.14 or newer, on `PATH` or in `COSSACK_TEST_ROMEDB_BIN`.
- Chromium for Playwright: `pnpm --filter @cossackframework/studio exec playwright install chromium`.

The command builds the workspace (skip this with `--no-build`), runs the database, account, Studio, RomeDB, and CMS suites, and removes its containers. It fails if any suite fails.

To run one suite against your own servers:

```bash
COSSACK_TEST_POSTGRES_URL=postgres://cossack:cossack@127.0.0.1:5432/cossack_test \
COSSACK_TEST_MYSQL_URL=mysql://root:cossack@127.0.0.1:3306/cossack_test \
pnpm --filter @cossackframework/database run test --watch=false
```

## E2E tests

The Playwright tests are in `packages/framework/e2e/` and run in Chromium.

| Command (`pnpm --filter @cossackframework/framework …`) | Runs against |
| --- | --- |
| `test:e2e` | The production build |
| `test:e2e:dev` | The development server, without the SSG tests |
| `test:e2e:ssg` | The SSG output |
| `exec playwright show-report` | Shows the last report |

A build is reused until its inputs change. Set `COSSACK_E2E_REBUILD=1` to force a new one.

```typescript
import { test, expect } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test('should do something', async ({ page }) => {
  await page.goto('/my-page');
  await waitForHydration(page);
  await expect(page.locator('h1')).toBeVisible();
});
```

Wait for hydration before you interact with a page. Do not use fixed waits, or network-idle waits on pages with open streams.
