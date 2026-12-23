---
title: "Test utilities"
description: "Helpers for the tests of the Cossack repository."
---

# Test utilities

`@cossackframework/test-utils` is a private package for the tests of this repository. It is not on npm.

## Test the production request handler

`createServerApp` sends requests to the real fetch handler, so routing, middleware, and guards run:

```ts
import { authFixture, createServerApp, readHydrationState } from '@cossackframework/test-utils/server';
import worker from './src/server';

const app = createServerApp({
  fetch: (request, env) => worker.fetch(request, env),
  env: { APP_URL: 'https://app.test' },
  baseUrl: 'https://app.test',
});
const credentials = authFixture({ cookies: { session: 'your-test-session-token' } });
const response = await app.request('/dashboard', credentials);
const hydration = readHydrationState(await response.text());

const result = await app.componentRpc({
  componentRouteId: 'the-route-id-from-hydration',
  action: 'save',
  payload: [{ title: 'Example' }],
  state: {},
}, credentials);
```

- `authFixture` only adds headers and cookies. Create the session token with your auth provider.
- `componentRpc` also takes `pageParams` and `pageRouteId`. The guards of the page run with them.
- `serviceRpc` takes `ownerRouteId`, `slot`, `componentRouteId`, `action`, and optionally `pageParams`, `payload`, and `state`.
- `readHydrationState` returns the initial state in the HTML, or `undefined`.
- To test a rejected origin, pass another `Origin` header in the second argument.
- Read or cancel the body of a streaming response. Otherwise its cleanup does not finish.

`withRequestScope(options, fn)` from the same entry runs `fn({ serviceScope })` with a request context (`context`, `user`, `env`), but without middleware or configuration.

## Render and hydrate a component

This works in jsdom or in a real browser:

```ts
import { render } from '@cossackframework/test-utils/browser';

const view = await render(Counter, {
  state: { public: { count: 3 } },
  props: { label: 'Test counter' },
  serviceScope: layoutScope,
  ownsServiceScope: true,
});
await view.click('button');
await view.type('input', 'edited');
await view.waitForUpdate();
await view.unmount();
```

Pass a `serviceScope` if the component injects services of a layout. With `ownsServiceScope: true`, `unmount()` also disposes it.

The result also has `instance`, `container`, and `html()`. `click` ignores disabled controls. `type` sends `input` and `change` events.

## Control asynchronous work

`controlledAsync<T>()` returns a promise that the test resolves, rejects, or cancels. Use it instead of fixed waits. `timeoutMs` limits the wait.

jsdom cannot test layout, navigation, WebSockets, or Workers bindings. Use E2E tests for these.
