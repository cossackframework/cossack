---
title: "Contribution Guide"
description: "How to report bugs, ask for help, propose features, report security problems and send pull requests to Cossack."
---

# Contribution Guide

## Bug Reports

Describe the problem clearly and include code that reproduces it. The best report is a small repository made with:

```sh
npx cossack create bug-report
```

A pull request with a fix is even better. We review it when it is marked "ready for review" and all its checks pass.

All packages are in [cossackframework/cossack](https://github.com/cossackframework/cossack). Skills for coding assistants are in [cossackframework/skills](https://github.com/cossackframework/skills), and the icons are in [cossackframework/solar-icons](https://github.com/cossackframework/solar-icons).

## Support Questions

The issue tracker is for bugs only. For help, use [GitHub Discussions](https://github.com/cossackframework/cossack/discussions).

## Core Development Discussion

Propose features in [GitHub Discussions](https://github.com/cossackframework/cossack/discussions). Please be ready to write some of the code.

## Which Branch?

Send every pull request to `master`. Cossack is in beta, so a release can still contain a few breaking changes. The [upgrade guide](/docs/upgrading) lists them.

## Supported Versions

Only the latest release gets bug fixes and security fixes. Update a project with `cossack upgrade`.

## Security Vulnerabilities

Do not open a public issue for a security problem. Report it through [the repository's security advisories](https://github.com/cossackframework/cossack/security/advisories/new) or by email to [hi@cossack.dev](mailto:hi@cossack.dev).

## Development Setup

You need Node.js 22.19 or later and pnpm.

```sh
pnpm install
pnpm build
pnpm dev
```

Before you send a pull request, run:

```sh
pnpm typecheck
pnpm test:unit
```

Add a test for a new feature or a bug fix. If users see the change, update `docs/`.

## Tests of the repository

`pnpm test:unit` builds the packages and runs the unit tests. For one file, use `pnpm --filter <package-name> exec vitest <test-file>`. The checks of the SSG output need `pnpm --filter @cossackframework/framework build:ssg` first. Without it they are skipped.

### Live database tests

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

### E2E tests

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

## Coding Style

- Code for `core`, `renderer` and shared components uses Web Standard APIs, not Node.js APIs, so that it runs on Cloudflare Workers.
- A library package never depends on an application package.

## Code of Conduct

The Cossack code of conduct is derived from the Ruby code of conduct. Report a violation to [hi@cossack.dev](mailto:hi@cossack.dev).

- Participants will be tolerant of opposing views.
- Participants must ensure that their language and actions are free of personal attacks and disparaging personal remarks.
- When interpreting the words and actions of others, participants should always assume good intentions.
- Behavior that can be reasonably considered harassment will not be tolerated.
