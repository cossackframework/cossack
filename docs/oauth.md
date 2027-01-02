---
title: "OAuth"
description: "Sign users in with GitHub, Google, GitLab, Facebook, Microsoft or your own OAuth provider."
---

# OAuth (Login with GitHub, Google,...)

Run `cossack add auth --oauth github`. The sign-in page then has a button for the provider, and the routes `/auth/<provider>/redirect` and `/auth/<provider>/callback` work without more code. The providers are in `src/dashboard.config.ts` (`oauth: ['github']`).

1. Create an OAuth app in the console of the provider, with the callback URL `https://yourapp.example/auth/github/callback`.
2. Set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `OAUTH_SECRET`. The last one is a random text of at least 16 characters, for example from `openssl rand -base64 32`.

| Provider | Console |
| --- | --- |
| GitHub | https://github.com/settings/developers |
| Google | https://console.cloud.google.com/apis/credentials |
| GitLab | https://gitlab.com/-/user_settings/applications |
| Facebook | https://developers.facebook.com/apps |
| Microsoft | https://entra.microsoft.com → App registrations |

The generated app links an account by the ID of the user at the provider. It does not sign in to an existing account only because the email is the same.

## With the CMS

List the providers in `src/cms.config.ts`:

```ts
export const options: CmsProjectConfig = {
    oauth: ['github', 'google'],
};
```

The CMS signs in the account with the verified email of the provider:

- An email that the provider did not verify signs nobody in.
- An account with two-step sign-in or a required passkey still needs that step.
- An unknown email creates an account only if Settings → General allows registration. The approval setting also applies.
- A disabled account cannot sign in.

Sign-in with a password stays on.

## Your own flow with `createOAuth()`

If you do not use the generated pages, build the flow with `@cossackframework/auth`. It uses PKCE and works on Workers and Node.js.

```ts
// src/auth.ts
import { createOAuth } from '@cossackframework/auth';

export const oauth = createOAuth({
    stateStore: oauthStateStore, // see "Atomic state storage"
    secret: () => config('oauth.secret'), // or a string on Node.js
    providers: {
        github: {
            clientId: env.GITHUB_CLIENT_ID,
            clientSecret: env.GITHUB_CLIENT_SECRET,
            redirectUrl: '/auth/github/callback',
        },
    },
});
```

A provider also accepts `scopes`, which replaces the default scopes. Add `auth.middleware` to `src/bootstrap/middlewares.ts`, then mount the routes:

```ts
// src/index.ts
const app = createApp({ AppComponent: App, htmlTemplate: template });

app.get('/auth/github/redirect', oauth.redirect('github'));
app.get('/auth/github/callback', oauth.callback('github', {
    async onUser(oauthUser, tokens, c) {
        const user = await findOrCreateUser('github', oauthUser);
        const { headers } = (await auth.createSession!(user, c))!;
        return c.redirect('/dashboard', { headers });
    },
    onError: async (err, c) => {
        console.error('GitHub OAuth failed:', err.toJSON());
        return c.redirect('/login?error=oauth_failed');
    },
}));
```

If `onUser` returns nothing, the user goes to `successRedirect` (default `/`).

### Find or create the user

```ts
async function findOrCreateUser(provider: string, oauthUser: OAuthUser) {
    const link = await db.oauthAccounts.find(provider, oauthUser.id);
    if (link) return db.users.get(link.userId);

    const email = oauthUser.emailVerified ? oauthUser.email : null;
    if (email && await db.users.findByEmail(email)) {
        throw new Error('Sign in before linking this provider.');
    }
    const user = await db.users.create({ email, name: oauthUser.name });
    await db.oauthAccounts.create({ provider, providerUserId: oauthUser.id, userId: user.id });
    return user;
}
```

`db` stands for your own database code. Store the link by provider and `oauthUser.id`, because an email can change.

Do not link to an existing account by email alone. Accept an email only if `emailVerified` is `true`. Otherwise someone can take over an account with an address that they do not own.

### Atomic state storage

The state protects the callback against forged and repeated requests. `stateStore` saves it, and has two functions:

| Callback | What it must do |
| --- | --- |
| `create(record, context)` | Insert the record. Do not overwrite an existing one |
| `consume(key, provider, now, context)` | Delete the record if it matches and did not expire. Return `true` only if this call deleted it |

A record has `key`, `provider`, `createdAt` and `expiresAt` (in milliseconds). Use one conditional `DELETE` in `consume`. If you read first and then delete, two callbacks can both succeed. Delete expired records from time to time.

### Cookie options

```ts
createOAuth({
    // ...
    cookie: {
        name: 'my_oauth_state',  // default: 'cossack_oauth_state'
        maxAge: 300,             // seconds, default 600
        secure: true,            // default: on for HTTPS requests
        sameSite: 'strict',      // default 'lax'
        path: '/',               // default '/'
    },
});
```

A name with `__Host-` or `__Secure-` needs `secure: true`. `__Host-` also needs `path: '/'`.

## The `OAuthUser` shape

```ts
interface OAuthUser {
    id: string;              // the ID at the provider
    nickname?: string;
    name?: string;
    email?: string | null;
    emailVerified?: boolean;
    avatar?: string;
    raw: Record<string, unknown>; // the full answer of the provider
}
```

| Provider | `email` | `emailVerified` |
| --- | --- | --- |
| GitHub | A verified address. Needs the scope `user:email` (default) | `true` with an email |
| GitLab | A confirmed address | `true` with an email |
| Google | Only if Google verified it | `true` with an email |
| Microsoft | The `email` claim, which Microsoft does not verify | `true` only with the optional claim `xms_edov` |
| Facebook | The `email` field | Not set |

## Provider-specific options

```ts
providers: {
    google: {
        clientId: '...', clientSecret: '...', redirectUrl: '/auth/google/callback',
        provider: {
            hostedDomain: 'acme.com',  // only accounts of this Google Workspace domain
            offlineAccess: true,       // request a refresh token
        },
    },
    gitlab: {
        clientId: '...', clientSecret: '...', redirectUrl: '/auth/gitlab/callback',
        provider: { baseUrl: 'https://gitlab.example.com' }, // your own server
    },
    microsoft: {
        clientId: '...', clientSecret: '...', redirectUrl: '/auth/microsoft/callback',
        provider: { tenant: 'consumers' }, // or 'common' (default), 'organizations', a tenant ID
    },
}
```

An account outside `hostedDomain` fails with `COSSACK_OAUTH_USER_INFO_FAILED`.

## Custom providers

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
        email: raw.verified === true ? (raw.email as string | null) : null,
        emailVerified: raw.verified === true && typeof raw.email === 'string',
        raw,
    }),
});

export const oauth = createOAuth({
    stateStore: oauthStateStore,
    secret: env.OAUTH_SECRET,
    providers: {
        discord: { clientId: '...', clientSecret: '...', redirectUrl: '/auth/discord/callback' },
    },
    customProviders: { discord },
});
```

Set `emailVerified: true` only if the provider confirms the address. The ID must not be the ID of a built-in provider.

## Failure diagnostics

`onError` receives an `OAuthError` with `code`, `stage`, `status` and sometimes `providerStatus`. It contains no tokens or secrets. Log `error.toJSON()`, not the callback URL.

| Failure | Stage | Status |
| --- | --- | --- |
| Missing configuration or invalid secret | `configuration` | 500 |
| The redirect failed | `redirect` | 500 |
| `stateStore` failed | `state-create`, `state-consume` | 500 |
| Missing callback parameters | `callback` | 400 |
| The user refused | `callback` | 403 |
| The provider refused | `callback` | 502 |
| The state is missing, expired, wrong or already used | `state` | 400 |
| Token exchange | `token-exchange` | 502 |
| User profile | `user-info` | 502 |
| Your `onUser` threw | `account-mapping` | 500 |
| Your `onError` threw | `error-handler` | 500 |

Configuration errors throw when you create the kit or a route. A failed flow cannot continue, so the user must start again.

## Stateless mode (advanced)

For clients without cookies, pass `stateless: true` instead of a `stateStore`. The state is then a signed token that expires after `cookie.maxAge` seconds.

This mode is weaker. The state is not tied to one browser and can be used again until it expires, and there is no PKCE. Use it only if you cannot use cookies, and keep `cookie.maxAge` short.
