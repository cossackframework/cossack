---
title: "Middleware"
description: "Run Hono middleware before a page renders or handles an action."
---

# Middleware

Middleware is a Hono function that runs on the server before a page renders or handles a call. Write it in `src/middlewares/`:

```typescript
// src/middlewares/auth-guard.ts
import { defineServerMiddleware } from '@cossackframework/core';

export const authGuard = defineServerMiddleware(async (c, next) => {
    if (!c.get('user')) return c.redirect('/login');
    await next();
});
```

## Middleware for a page or a layout

```typescript
import { authGuard } from '@/middlewares/auth-guard';

@Page({ middlewares: [authGuard] })
export default class Dashboard extends Cossack {}
```

The middleware of a layout runs for every page below it. The order is from the root layout to the page.

## Global request middleware

`src/bootstrap/middlewares.ts` lists the middleware that runs on every request, in order. Use it for values that the whole app reads, such as `c.get('user')`.

```ts
// src/bootstrap/middlewares.ts, in a project with auth
import type { MiddlewareHandler } from 'hono';
import { ormRequestMiddleware } from '../middlewares/orm';
import { tenantMiddleware } from '@cossackframework/dashboard/app/middlewares/tenant';
import { authMiddlewares } from '@cossackframework/dashboard/app/middlewares/auth';

const middlewares: MiddlewareHandler[] = [
  ormRequestMiddleware,
  tenantMiddleware,
  ...authMiddlewares, // the auth session, then the sign-in guard
];

export default middlewares;
```

A CMS project uses `cmsMiddlewares` from `@cossackframework/cms/app/cms/middlewares` instead. `cossack add` updates this list for you.

## Middleware in the browser build

The browser build replaces the modules in `src/middlewares/` with empty stubs, so nothing that they import reaches the browser. Keep the middleware of pages in that folder. If you write it in the page file, its imports can end up in the browser bundle. For other server code, see [Client bundle](./client-bundle.md#server-only-application-code).
