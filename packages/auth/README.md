# Cossack Auth

Sessions, OAuth sign-in and authorization guards for Cossack. The package uses
[Hono](https://hono.dev) and Web APIs, so it runs on Cloudflare Workers and
Node.js. It does not depend on an ORM or a user type: you supply callbacks.

## Session authentication

In a Cossack application, run `pnpm exec cossack add auth` to add the pages, the
models and the session middleware. To build your own, use these functions:

| Function | Use |
| --- | --- |
| `createPasswordHasher`, `hashPassword`, `verifyPassword` | Hash and check passwords |
| `createCredentialVerifier` | Look up an account, check its password, and upgrade an old hash |
| `createSessionManager` | Create, rotate and revoke sessions in your `AuthSessionStore` |
| `createAuth` | Middleware that sets `c.get('user')`, `createLoginHandler` for JSON login, and an optional `createSession` |

`createLoginHandler` rejects cross-site requests (403), other content types than
JSON (415) and malformed bodies (400). Session cookies are Secure, HttpOnly and
SameSite=Lax by default. A session check does not extend the expiry.

See [credential and session primitives](../../docs/auth-primitives.md) and
[authentication](../../docs/authentication.md).

## OAuth

`createOAuth()` runs the Authorization Code flow with PKCE (S256). It includes
GitHub, Google, GitLab, Facebook and Microsoft.

```ts
// src/auth.ts
import { createOAuth } from '@cossackframework/auth';

export const oauth = createOAuth({
    stateStore: oauthStateStore, // your atomic create and consume callbacks
    secret: env.OAUTH_SECRET, // at least 16 characters
    providers: {
        github: {
            clientId: env.GITHUB_CLIENT_ID,
            clientSecret: env.GITHUB_CLIENT_SECRET,
            redirectUrl: '/auth/github/callback',
        },
    },
});
```

```ts
// src/index.ts
app.get('/auth/github/redirect', oauth.redirect('github'));

app.get('/auth/github/callback', oauth.callback('github', {
    async onUser(oauthUser, tokens, c) {
        const user = await users.upsertByOauthId('github', oauthUser.id, {
            name: oauthUser.name ?? oauthUser.nickname,
            email: oauthUser.email,
        });
        const { headers } = (await auth.createSession!(user, c))!;
        return c.redirect('/dashboard', { headers });
    },
    onError: async (err, c) => {
        console.error('OAuth failed:', err.toJSON());
        return c.redirect('/login?error=oauth_failed');
    },
}));
```

The state store must consume each state one time, in one atomic operation. See
[atomic state storage](../../docs/oauth.md#atomic-state-storage).

`oauthUser` is an [`OAuthUser`](./src/oauth/types.ts): `id`, `nickname`, `name`,
`email`, `emailVerified`, `avatar` and `raw`. `email` is set only when the
provider verified the address, and `emailVerified` is `true` only when the
provider says so.

### Provider options

Pass these in `provider`:

| Provider | Options |
| --- | --- |
| Google | `hostedDomain` (also checked on callback, with a verified email), `offlineAccess` |
| GitLab | `baseUrl` for a self-hosted instance |
| Microsoft | `tenant`: `common` (default), `organizations`, `consumers` or a GUID |

### Custom providers

```ts
import { createOAuth, defineOAuthProvider } from '@cossackframework/auth';

const discord = defineOAuthProvider({
    id: 'discord',
    authorizeUrl: 'https://discord.com/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    userInfoUrl: 'https://discord.com/api/users/@me',
    scopes: ['identify', 'email'],
    normalizeUser: (raw) => ({
        id: String(raw.id),
        nickname: raw.username as string,
        email: raw.email as string | null,
        raw,
    }),
});

export const oauth = createOAuth({
    stateStore: oauthStateStore,
    secret: env.OAUTH_SECRET,
    providers: { discord: { clientId: '...', clientSecret: '...', redirectUrl: '/auth/discord/callback' } },
    customProviders: { discord },
});
```

### Stateless mode

For API clients without cookies, pass `stateless: true`. `state` is then a signed
token that expires after `cookie.maxAge` seconds. PKCE is off, and the token is
not bound to the browser and can be used again. Use the default mode when the
client can keep cookies.

### Errors

A failure is an `OAuthError` with `code`, `stage`, `status` and, for provider
failures, `providerStatus`. It contains no provider response, code or credential.
Forged or expired state gives `COSSACK_OAUTH_STATE_INVALID`.

See the [OAuth guide](../../docs/oauth.md).

## Authorization

`createAuthorizer()` makes middleware from your role and permission callbacks:

```ts
import { createAuthorizer } from '@cossackframework/auth';

export const guard = createAuthorizer<User>({
    hasRole: (user, role) => user.roles.includes(role),
    hasPermission: (user, permission) => user.permissions.includes(permission),
    onUnauthorized: (c, reason) =>
        c.redirect(reason === 'unauthenticated' ? '/login' : '/403'),
});
```

```ts
@Page({ middlewares: [guard.requireRole('admin')] })
export default class Admin extends Cossack {}
```

| Guard | Passes when the user |
| --- | --- |
| `requireUser` | is signed in |
| `requireRole(...roles)` | has one of the roles |
| `requireAllRoles(...roles)` | has all the roles |
| `requirePermission(permission, resource?)` | has the permission, optionally for a resource |
| `requireAllPermissions(...permissions)` | has all the permissions |

Without `onUnauthorized`, a guard answers with JSON: 401 for a guest and 403 for
a user without access. To show or hide elements, use `guard.can(c, permission)`
and `guard.hasRole(c, role)`, or their `Async` variants. See the
[authorization guide](../../docs/authorization.md).

## License

MIT
