# Authentication

Do not write your own session cookies or login pages.

```bash
cossack add auth --auth-methods credentials,oauth --oauth github
```

`@cossackframework/dashboard` then serves the sign-in pages (`/auth/login`, `/auth/register`, password reset, two-step sign-in, magic links, OAuth). The project keeps:

- `src/dashboard.config.ts`: the settings (see `dashboard-cms.md`)
- `src/models/index.ts`, `src/migrations/index.ts`: they list the account tables of `@cossackframework/database/tables`. To add a column, extend the class (`docs/migrations.md`)
- `src/seeders`: the first account
- `...authMiddlewares` in `src/bootstrap/middlewares.ts`

Do not create `src/auth.ts` in such a project. In server code, import from `@cossackframework/dashboard/app/auth`. To change a page, run `cossack eject dashboard /auth/login`.

## Read the user

```typescript
@Page()
export default class Account extends Cossack {
    @State() name = '';

    async init() {
        if (!this.user) { this.redirect('/auth/login'); return; }
        this.name = this.user.name;
    }
}
```

The browser gets only `this.user.id`. Copy other values that the page shows into `@State`, or add them with `createApp({ publicUser })`.

Protect a page or layout with `@Page({ middlewares: [guard.requireUser] })`, where `guard` comes from `createAuthorizer()` in `@cossackframework/auth`. A session is not a permission: also check access to the record in each `@Server()` method.

## Without the dashboard package

```typescript
// src/auth.ts
import { createAuth } from '@cossackframework/auth';

export const auth = createAuth<{ id: string; email: string; name: string }>({
    extractSessionId: (c) => getCookie(c, 'session_id'),
    validateSessionId: async (sessionId, c) => { /* the user ID or null */ },
    resolveUserById: async (userId, c) => { /* the user without secrets, or null */ },
    createSession: async (user, c) => { /* store the session, set the cookie, return { headers } */ },
});

// src/bootstrap/middlewares.ts
const middlewares: MiddlewareHandler[] = [ormRequestMiddleware, auth.middleware];
export default middlewares;
```

1. Add the package with `pnpm add @cossackframework/auth`.
2. Register `auth.middleware` as above. `createApp()` has no option for it.
3. Type the user: `declare module '@cossackframework/core' { interface User { id: string; name: string } }`.
4. Sign in from a `@Server()` method: check the password, then call `auth.createSession(user, this.c)`. Keep the password in `@ClientStore`, never in `@State`.

If the session store fails, the request continues as a guest. If all pages need sign-in, set `sessionFailure: 'fail'` to answer with status 500.

See `docs/authentication.md`.
