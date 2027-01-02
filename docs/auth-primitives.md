---
title: "Credential and session primitives"
description: "Password hashing, credential checks, sessions, second factors and passkeys for your own sign-in."
---

# Credential and session primitives

`@cossackframework/auth` has the building blocks for a custom sign-in. You supply the storage. If you use `cossack add auth`, you do not need this page.

This example connects a session store to [`createAuth()`](./authentication.md#custom-authentication):

```typescript
import { createAuth, createSessionManager, type AuthSessionStore } from '@cossackframework/auth';
import { cookie } from '@cossackframework/core';

type PublicUser = { id: string; email: string };

export function configureSessions(
  store: AuthSessionStore,
  resolveUserById: (id: string) => Promise<PublicUser | null>,
) {
  const sessions = createSessionManager({ store });
  const auth = createAuth<PublicUser>({
    extractSessionId: () => cookie().get(sessions.cookieName),
    validateSessionId: async (id, c) => (await sessions.validate(id, c))?.userId ?? null,
    resolveUserById,
    createSession: (user, c) => sessions.create(user.id, c),
  });
  return { auth, sessions };
}
```

## Password hashes

`hashPassword(password)` and `verifyPassword(password, stored)` use PBKDF2-HMAC-SHA256 with a random salt. The stored format is `pbkdf2-sha256$iterations$salt$digest`. An empty password, or one over 1,024 UTF-8 bytes, is refused.

The default is 100,000 iterations, which is also the default limit of Cloudflare Workers. [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) recommends 600,000, so use more if your runtime allows it:

```typescript
const hasher = createPasswordHasher({ iterations: 600_000 });
```

| Option | Default | Description |
| --- | --- | --- |
| `iterations` | `100_000` | Iterations for new hashes. |
| `maxIterations` | `iterations` | Hashes with more iterations than this are refused. |
| `maxPasswordBytes` | `1024` | Longest password. |

## Credential verification

`createCredentialVerifier` finds an account and checks its password. It returns the user, or `null`:

| Callback | Description |
| --- | --- |
| `find` | Load the account record. |
| `passwordHash` | Return the stored hash of the record. |
| `user` | Return the user without secrets. Runs only after the password is correct. |
| `replacePasswordHash(record, expectedHash, replacement)` | Optional. Store a stronger hash after sign-in. Replace the hash only if it still equals `expectedHash`, in one atomic write, and return whether it did. |

An unknown account takes about as long as a wrong password, so the response time does not reveal which accounts exist. Rate limiting is up to you.

## Persistent sessions

`createSessionManager({ store, ttlSeconds, cookie })` returns `create`, `validate`, `rotate`, `revoke`, `expiredCookie` and `cookieName`.

| Option | Default |
| --- | --- |
| `store` | required |
| `ttlSeconds` | 7 days, at most 400 days. A request does not extend it. |
| `cookie` | `{ name: 'session_id', path: '/', secure: true, sameSite: 'Lax' }`, and an optional `domain`. The cookie is always `HttpOnly`. |

`create` and `rotate` return `{ session, headers }`, and `revoke` returns `Headers`. Add these headers to the response. `rotate` replaces the token and starts a new lifetime. It returns `null` if the session is no longer valid. Never put tokens or these headers in page state.

The store has four methods. A record has `id`, `userId`, `kind: 'auth'`, `createdAt` and `expiresAt`, with times in Unix milliseconds.

| Method | Required behavior |
| --- | --- |
| `create(record, context)` | Insert a new record. Never overwrite one. |
| `read(id, context)` | Return the record or `null`. |
| `replace(expected, replacement, now, context)` | Replace the record in one atomic write, only if it still equals `expected` and is not expired. Return whether it did. |
| `revoke(id, context)` | Delete the record. |

If the table also holds other tokens, such as password resets, match only sessions in `read`, `replace` and `revoke`.

## Second factors, passkeys and bot checks

Authenticator apps (`@cossackframework/auth/two-factor`):

- `generateTotpSecret()` makes a secret, and `totpUri({ secret, issuer, account })` makes the text of the QR code.
- `verifyTotp(secret, code, { window, afterStep })` returns the matching time step or `null`. Store the step and pass it as `afterStep` the next time, so that a code cannot be used twice.
- `generateRecoveryCodes(count = 10)` makes single-use codes. Store only `hashRecoveryCode(code)`.

Passkeys (`@cossackframework/auth/passkeys`), where `config` is `{ rpName, rpID, origin }`:

- `passkeyRegistrationOptions(config, user, existing)` and `verifyPasskeyRegistration(config, response, challenge)`
- `passkeyAuthenticationOptions(config, allow)` and `verifyPasskeyAuthentication(config, response, challenge, passkey)`
- `passkeyUserId(response)`

You store the challenges and the `StoredPasskey` records. Save the returned `counter` after each sign-in.

Cloudflare Turnstile (`@cossackframework/auth/turnstile`): `createTurnstileVerifier({ secret, expectedHostname, expectedAction, timeoutMs = 5000, retries = 0 })` returns a verifier. Its `verify({ token, remoteIP })` returns `{ success: true }` or `{ success: false, code, retryable }`. Always do this check on the server.

## Errors

Failures throw an `AuthError` with a `code`, a `stage` and a fixed `message`. The original error of your storage is not included. `error.toJSON()` is safe to log.
