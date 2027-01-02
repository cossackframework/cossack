---
title: "Authentication"
description: "Add the ready-made sign-in pages, or build your own sign-in with createAuth()."
---

# Authentication

To add complete sign-in to a project, run:

```bash
cossack add auth
```

You get the pages for login, registration, password reset, two-step sign-in and [OAuth](./oauth.md), and the middleware that sets `this.user`. The pages are served from `@cossackframework/dashboard`. Your project keeps `src/dashboard.config.ts`, the models, the migrations and the seeders.

To build your own sign-in instead, see [Custom authentication](#custom-authentication).

## The first account

If you set `SETUP_CODE` and there is no administrator, `/auth/login` leads to `/auth/setup`, which creates the `admin` role and the first account with that code.

Without `SETUP_CODE`, the seeder creates the first account from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The defaults are `admin@example.com` and `change-me-now`, so set your own values before you deploy.

## Sign-in settings

`src/dashboard.config.ts` exports `dashboard: DashboardConfig`:

| Key | Default | Effect |
| --- | --- | --- |
| `authMethods` | `['credentials', 'magic-link']` | `'credentials'` (email and password), `'magic-link'` ([sign-in links](#sign-in-links)) and `'oauth'`, in any mix. |
| `oauth` | `[]` | `github`, `google`, `gitlab`, `facebook`, `microsoft`. See [OAuth](./oauth.md). |
| `modules` | every module | `users`, `sessions`, `settings`, `roles`. Other module pages answer 404. |
| `dashboard` | `true` | `false` keeps sign-in without `/dashboard`. |
| `redirectAfterLogin` | `/dashboard` (`/` without a dashboard) | The environment variable `AUTH_REDIRECT_AFTER_LOGIN` replaces it. `AUTH_REDIRECT_AFTER_LOGOUT` defaults to `/auth/login`. |
| `navigation` | none | Links to your own dashboard pages. See [`cossack add dashboard`](./cossack-cli.md#cossack-add-dashboard). |
| `registration` | `{ open: true, verifyEmail: false, approve: false }` | `open` allows registration. `verifyEmail` requires a confirmed email. `approve` holds new accounts for an administrator. `defaultRole` names the role of new accounts. |
| `security` | `{ requireTwoFactor: false }` | `requireTwoFactor` requires an authenticator app or a passkey, for all users or for the roles in `twoFactorRoles`. |
| `tenants` | off | See [Tenants](./tenants.md). |

Password resets, sign-in links and email confirmation need an email sender (the `EMAIL` binding) and `APP_URL`.

### Sign-in links

With `'magic-link'`, the sign-in page can email a link that works once, for 15 minutes. The page gives the same answer if the account does not exist. The user must press a button after opening the link, so mail scanners cannot use it up. Accounts with two-step sign-in still enter their code.

`authMethods: ['magic-link']` turns passwords off. Registration and password reset then answer 404.

### Your own invitations

To send the email for a new account yourself, make the link with `createPasswordLink()`. The person chooses a password there. The link works once, for seven days, or for `expiresInMs` milliseconds:

```typescript
import { createPasswordLink } from '@cossackframework/dashboard/app/password-link';

const link = await createPasswordLink(user.id, { expiresInMs: 24 * 60 * 60_000 });
if (link) await sendWelcome(user.email, `${config('app.url')}${link.path}`);
```

The result is `null` if there is no such account. Who has the link can take the account, so give it only to its owner. In a CMS project, import it from `@cossackframework/cms/app/password-link`.

### Expired sessions and links

The application deletes expired sessions and links at most once an hour, after a request to `/auth/` or by a signed-in user. You do not need a schedule. To delete them at another time, call `purgeExpired()` from `@cossackframework/dashboard/app/auth` inside an ORM scope.

## Read the user

`this.user` holds the signed-in user in every page, layout and component:

```typescript
import { Cossack, Page } from '@cossackframework/core';

@Page()
export default class Dashboard extends Cossack {
    async init() {
        if (!this.user) {
            this.redirect('/login');
            return;
        }
        console.log(`Welcome back, ${this.user.name}`);
    }
}
```

To protect pages and actions, see [Authorization](./authorization.md).

### The user in the browser

On the server, `this.user` is the full user. The browser receives only `id`, so private fields do not leak. Copy the values that a page shows into `@State` fields, or send more fields with `publicUser`:

```typescript
const app = createApp({
    publicUser: (user) => ({ name: user.name, avatar: user.avatar }),
});
```

Return only data that this user may see. Pages for a signed-in user get `Cache-Control: private, no-store`.

## Custom authentication

`createAuth()` from `@cossackframework/auth` connects your own storage to the framework. It works with sessions, JWT or another method. This example uses cookie sessions:

```typescript
// src/auth.ts
import { createAuth } from '@cossackframework/auth';
import { getCookie, setCookie } from 'hono/cookie';
import { db } from './db'; // Your database client

export type User = { id: string; name: string; email: string }; // No password hash here

export const auth = createAuth<User>({
    extractSessionId: (c) => getCookie(c, 'session_token'),

    // Return the user ID, or null if the session is not valid.
    validateSessionId: async (token) => {
        const session = await db.sessions.find({ token });
        return session && session.expiresAt > new Date() ? session.userId : null;
    },

    resolveUserById: async (userId) => (await db.users.find({ id: userId })) ?? null,

    createSession: async (user, c) => {
        const token = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        await db.sessions.create({ token, userId: user.id, expiresAt });
        setCookie(c, 'session_token', token, {
            httpOnly: true, secure: true, sameSite: 'Lax', path: '/', expires: expiresAt,
        });
        return { headers: new Headers() };
    },
});
```

[Credential and session primitives](./auth-primitives.md) has ready-made password hashing and session handling for these functions.

Register the middleware, which sets `this.user` on every request:

```typescript
// src/bootstrap/middlewares.ts
import type { MiddlewareHandler } from 'hono';
import { auth } from '../auth';

const middlewares: MiddlewareHandler[] = [auth.middleware];

export default middlewares;
```

### Sign in from a page

Keep the password in `@ClientState`, which stays in the browser, and send it to a `@Server` method:

```typescript
import { Cossack, Page, State, ClientState, Client, Server } from '@cossackframework/core';
import { auth } from '../../auth';
import { checkPassword } from '../../users'; // Your lookup: the user, or null
import { loginInput, type LoginInput } from '../../auth-input'; // An input schema

@Page()
export default class LoginPage extends Cossack {
    @ClientState() form = { email: '', password: '' };
    @State() error = '';

    @Client()
    async handleSubmit(event: Event) {
        event.preventDefault();
        await this.login({ email: this.form.email, password: this.form.password });
    }

    @Server({ input: loginInput })
    async login({ email, password }: LoginInput) {
        const user = await checkPassword(email, password);
        if (!user) { this.error = 'Invalid credentials'; return; }
        await auth.createSession!(user, this.c);
        this.redirect('/dashboard');
    }

    render() { /* bind(this, 'form.email') and bind(this, 'form.password') */ }
}
```

Never put passwords, tokens or reset links in `@State`, because the server sends that state to the browser.

### Sign in through an endpoint

`auth.createLoginHandler()` makes a login route for `fetch()` calls:

```typescript
// src/auth.ts
export const loginHandler = auth.createLoginHandler({
    // The user, null (401), or a Response, such as a request for a second factor.
    validateCredentials: async ({ email, password }, c) => { /* ... */ },
});

// src/index.ts
const app = createApp({ AppComponent: App, htmlTemplate: template });
app.post('/api/login', loginHandler);
```

It uses the `createSession` of `createAuth()`, or one that you pass here. The body must be a JSON object of at most 64 KiB, sent as `application/json`. A request from another site answers 403.

### When the session read fails

If your storage fails, the middleware logs a warning and continues without a user, so public pages still work. If all pages need sign-in, answer with status 500 instead:

```typescript
export const auth = createAuth<User>({
    extractSessionId, validateSessionId, resolveUserById,
    sessionFailure: 'fail',
});
```

The [`error` page](./errors-handling.md#global-error-handler-500) then appears, and [`onServerFailure`](./server-logging.md#a-function-for-failures) receives an `AuthError` whose `cause` is the original error. A missing or expired session is not a failure.
