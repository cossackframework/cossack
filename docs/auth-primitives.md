---
title: "Credential and session primitives"
description: "Share password verification and session policy while keeping account and storage code in the application."
---

# Credential and session primitives

`cossack add auth` composes the shared auth library with application models.
The application owns account lookup, roles, database access and password reset.
The library owns password encoding, credential verification, session expiry,
rotation and cookie headers. Auth imports Web APIs and Hono only.

## Password hashes

`hashPassword` and `verifyPassword` use PBKDF2-HMAC-SHA256 with 100,000
iterations, a random 16-byte salt and a 32-byte digest. The stored format is:

```text
pbkdf2-sha256$iterations$lowercase-salt-hex$lowercase-digest-hex
```

Inputs must be nonempty and fit within 1,024 UTF-8 bytes. The helpers never
truncate or normalize them. Malformed encodings and excessive stored work factors
are rejected before key derivation. The old `pbkdf2$salt$digest` format needs an
explicit application migration or a password reset.

Use `createPasswordHasher({ iterations, maxIterations, maxPasswordBytes })` to
configure these limits. `maxIterations` defaults to `iterations`. A stronger
accepted hash is never classified for downgrade. A custom `PasswordHasher` can
provide another server hashing implementation.

The default is 100,000 iterations. [workerd's default limit](https://github.com/cloudflare/workerd/blob/main/src/workerd/io/limit-enforcer.h)
is also 100,000 iterations. Local simulator success does not establish production
limits. This factor is below the 600,000 PBKDF2-SHA256 iterations in
[OWASP's password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
Make sure that you know the limits of the target runtime before you increase the
factor or choose a custom hasher.

## Credential verification

`createCredentialVerifier` takes typed `find`, `passwordHash` and `user`
callbacks. Account records can include secrets. The `user` callback returns the
safe application user only after successful verification. Missing accounts,
missing hashes and rejected passwords return `null`. For a missing account or
hash, the verifier still does one key derivation. The first miss creates a
dummy hash with the same hasher; later misses run `hasher.verify` against it and
discard the result. This keeps the work, and so the response time, close to a
wrong password, so timing does not
reveal which identifiers exist. Lookup time in `find` remains the application's
responsibility. Identifier normalization,
password policy and rate limiting belong to the application.

An optional `replacePasswordHash(record, expectedHash, replacement)` callback
upgrades a lower-cost hash after it passed verification. It must compare and replace atomically.
Return `true` only if the expected hash still matches. A lost conditional write
rejects that login before user mapping. A read followed by an unconditional write
can overwrite a concurrent password change.

This callback does not provide a transaction across later account lookup and
session creation. Compose stronger account consistency in application storage.
Capture request-scoped database facilities in callbacks or use the application's
request ORM scope.

## Persistent sessions

`createSessionManager` accepts an `AuthSessionStore` and returns `create`,
`validate`, `rotate`, `revoke` and `expiredCookie`. An `AuthSessionRecord` contains
`id`, `userId`, `kind: 'auth'`, `createdAt` and `expiresAt`. Times are Unix
milliseconds. New tokens use 32 random bytes encoded as 64 lowercase hex digits.

The default lifetime is seven days (`ttlSeconds`, at most 400 days). Validation
rejects exact expiry and never refreshes it. It accepts a `createdAt` up to 60
seconds ahead of the server's clock, because clocks differ between servers and
can step back. Expiry has no such tolerance. Rotation explicitly starts a new lifetime. The storage contract is:

| Callback | Required behavior |
| --- | --- |
| `create(record, context)` | Insert a new record. Do not overwrite an existing token. |
| `read(id, context)` | Return an auth record or `null`. Preserve its original timestamps. |
| `replace(expected, replacement, now, context)` | Atomically replace the complete expected record only while it remains active. At most one concurrent replacement wins. |
| `revoke(id, context)` | Delete the auth record. Preserve records for other purposes. |

The generated adapter uses one conditional SQL `UPDATE`, matching token,
account, creation time, expiry and the `kind = 'auth'` column of the `sessions`
row. It also tests expiry at the write. One affected row means success. Its
`DELETE` targets that same auth purpose. Reset tokens cannot authenticate,
rotate or be removed by logout. A custom store that marks the purpose another
way must match that marker in its conditional writes.

Every callback receives the Hono request context. SQL, transactions and
cross-process atomicity remain storage responsibilities. See the auth module that
`@cossackframework/dashboard` serves ([source](../packages/dashboard/app/src/auth.ts)) for the D1/SQLite composition.

## Compose the session middleware

Use the manager with `createAuth` so every new HTTP request tests stored expiry
before user resolution. Supply a safe user resolver and your store:

```typescript
import { createAuth, createSessionManager, type AuthSessionStore } from '@cossackframework/auth';
import { getCookie } from 'hono/cookie';

type PublicUser = { id: string; email: string };

export function configureSessions(
  store: AuthSessionStore,
  resolveUserById: (id: string) => Promise<PublicUser | null>,
) {
  const sessions = createSessionManager({ store });
  const auth = createAuth<PublicUser>({
    extractSessionId: c => getCookie(c, sessions.cookieName),
    validateSessionId: async (id, c) => (await sessions.validate(id, c))?.userId ?? null,
    resolveUserById,
    createSession: (user, c) => sessions.create(user.id, c),
  });
  return { auth, sessions };
}
```

Register `auth.middleware` in `src/bootstrap/middlewares.ts`. Login and OAuth
callbacks can reuse `auth.createSession`. Rotation returns `null` for an invalid
token or a lost conditional replacement. Choose the application's response for
that case.

Session operations return `Headers` after storage succeeds. Apply these headers
to the response. Default cookies use `session_id`, `Path=/`, `HttpOnly`, `Secure`
and `SameSite=Lax`. Configure the name, path, domain, `secure` flag and same-site policy through
`cookie` (`sameSite: 'None'` requires `secure: true`). Clearing uses the same policy with `Max-Age=0`. Never copy tokens or
cookie headers into public page state.

## Generated session dashboard

The generated dashboard stores an independent UUID in `sessions.public_id`.
`SessionInfo.reference` exposes that UUID. The bearer token remains in the
HttpOnly cookie and storage. The reference stays stable during rotation.
Listings return only dates, the current-session flag and origin information.
Session data and arbitrary metadata do not enter page state.

The auth starter registers auth middleware without the separate anonymous
framework session bag. That bag remains available as an explicit application
choice. See the [session guide](./session.md) before you enable it on public routes.

Application helpers receive the authenticated Hono context:
`listUserSessions(c)`, `revokeSession(c, reference)` and
`revokeAllUserSessions(c, keepCurrent = false)`. The caller's request supplies
the owner. Single revocation tests owner, auth purpose and expiry in one delete.
It protects the current stable reference as well as the current token, including
concurrent rotation. Bulk revocation preserves reset and OAuth-state records.
`revokeAllUserSessions(c, true)` also protects the stable reference across rotation.

The dashboard layout requires authentication for SSR and RPC. A public reference
does not authenticate a request or grant permission to revoke a session. Invalid,
foreign and current references produce the same fixed page error. Storage errors
also use fixed messages. A mutation that commits before a later listing fails is
not rolled back. An already-ended caller can receive a sign-in denial.

## Second factors, passkeys and bot checks

These helpers use Web APIs only and leave storage to the application. The
dashboard package's auth module composes them for two-step sign-in.

- `@cossackframework/auth` (also `@cossackframework/auth/two-factor`):
  `generateTotpSecret()`, `totpUri({ secret, issuer, account })` for the QR code,
  and `verifyTotp(secret, code, { window, afterStep })` (RFC 6238; 30-second,
  6-digit codes by default). `verifyTotp` returns the matching step or `null`.
  Store the step and pass it as `afterStep` so a code cannot be used twice.
  `generateRecoveryCodes(count = 10)` makes single-use codes; store only
  `hashRecoveryCode(code)`.
- `@cossackframework/auth/passkeys` (WebAuthn through SimpleWebAuthn):
  `passkeyRegistrationOptions(config, user, existing)`,
  `verifyPasskeyRegistration(config, response, challenge)`,
  `passkeyAuthenticationOptions(config, allow)`,
  `verifyPasskeyAuthentication(config, response, challenge, passkey)` and
  `passkeyUserId(response)`. `config` is `{ rpName, rpID, origin }`. The
  application stores challenges and the `StoredPasskey` records, and saves the
  returned `counter` after each sign-in.
- `@cossackframework/auth/turnstile`: `createTurnstileVerifier({ secret,
  expectedHostname, expectedAction, timeoutMs = 5000, retries = 0 })` checks a
  Cloudflare Turnstile token on the server. `verify({ token, remoteIP })`
  returns `{ success: true }` or `{ success: false, code, retryable }` with a
  `COSSACK_TURNSTILE_*` code. Never trust a success flag from the browser.

## Diagnostics and limits

`AuthError` has a fixed `code`, `stage` and `message`. Use `error.toJSON()` for
logs. Raw crypto, lookup, mapping and storage exceptions are discarded. Codes
distinguish password, credential and session operations without exposing account
data. The [OAuth guide](./oauth.md#failure-diagnostics) describes
the separate `OAuthError` contract.

Operations that fail after a committed write do not roll that write back. A
session that expires during storage completion issues no cookie. Request
validation does not refresh the identity of an already-open WebSocket. OAuth
uses the separate required `OAuthStateStore` for atomic callback consumption.
Cookie deletion alone does not supply that guarantee.
