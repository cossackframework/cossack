---
title: "Testing"
description: "Test pages, server methods and components of an application with Vitest."
---

# Testing

A test opens a page and calls its server methods as a browser does. No server starts.

```typescript
// src/tests/tasks.test.ts
import { expect, it } from 'vitest';
import { testApp } from 'cossack/testing';

it('adds a task', async () => {
  const app = await testApp();
  const page = await app.open('/tasks');

  await page.call('add', 'Write a test');

  expect(page.state.tasks).toEqual(['Write a test']);
});
```

Run the tests with `pnpm test`.

`cossack create` sets this up. In an older project, change `vitest.config.ts`:

```typescript
import { cossackTest } from 'cossack/vitest';

export default cossackTest({
  config: { test: { testTimeout: 10_000 } }, // optional
});
```

## The application

`testApp()` loads `src/index.ts` and returns one visitor. Middleware, configuration and authorization run as in production.

| Option | Description |
| --- | --- |
| `cookies`, `headers` | Cookies at the start, and headers of every request |
| `env` | Variables and bindings that replace those of the test |
| `url` | The origin of the requests. Default: `http://localhost` |
| `migrate` | `false` does not apply the migrations. Default: `true` |

| Member | Description |
| --- | --- |
| `open(path)` | Opens a page and follows redirects |
| `request(path, init)` | Sends any request and returns the `Response`, for example to an API route |
| `cookies` | The cookies of the visitor, a `Map`. Responses change them |
| `env` | The variables and bindings |
| `settled()` | Waits for the work that the app passed to `waitUntil()` |

Each call of `testApp()` returns another visitor. To test as a second user, call it again.

### Database and bindings

- On Node.js, each test file gets an empty SQLite file in `DB_PATH`.
- On Cloudflare, `testApp()` reads `cloudflare.config.ts` and creates empty D1, KV and R2 in memory. Text variables keep their value, and each secret gets a random one.
- The migrations of `src/migrations` apply first.
- For PostgreSQL, MySQL or RomeDB, set the address of a test database in `config: { test: { env } }`.

Durable Objects, Workflows, Queues and WebSockets do not run in these tests.

## Pages

`open()` returns the page:

| Member | Description |
| --- | --- |
| `status`, `url` | The HTTP status, and the address after redirects |
| `text` | The text that a visitor reads, on one line |
| `html` | The HTML |
| `state` | The public state. `call()` updates it |
| `call(method, ...args)` | Calls a server method of the page and returns its value |
| `redirect` | The address, if the last call used `this.redirect()` |

`call()` throws an `RpcError` when the server refuses the call:

```typescript
await expect(page.call('add', '')).rejects.toMatchObject({ code: 'COSSACK_VALIDATION_FAILED' });
```

A generator method returns its values as an array.

## Sign in

The visitor keeps cookies, so a page that you open after signing in is signed in:

```typescript
const app = await testApp();
const register = await app.open('/auth/register');
await register.call('register', { name: 'Ada', email: 'ada@example.com', password: 'a-long-password' });

expect((await app.open('/dashboard')).status).toBe(200);
```

## Components

`render()` mounts one component in jsdom. Install `jsdom`, and name it at the top of the file:

```typescript
// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { render } from '@cossackframework/core/testing/browser';
import { Counter } from '@/components/Counter';

it('counts', async () => {
  const view = await render(Counter, { props: { label: 'Votes' } });
  await view.click('button');
  expect(view.container.textContent).toContain('Votes: 1');
  await view.unmount();
});
```

`render()` takes `props`, `state: { public: {...} }` and `serviceScope`. It returns `container`, `instance`, `html()`, `click(selector)`, `type(selector, text)`, `waitForUpdate()` and `unmount()`.

jsdom has no layout, navigation or WebSockets. For these, use a browser test with [Playwright](https://playwright.dev).

## Code that needs a request

`withRequestScope()` runs a function with a request context, for a helper that calls `getRequestContext()`:

```typescript
import { withRequestScope } from '@cossackframework/core/testing';

await withRequestScope({ context, user: { id: 'ada' } }, async ({ serviceScope }) => {
  // ...
});
```

It does not load the configuration. For code that reads `config()`, use `testApp()`.
