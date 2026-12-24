---
title: 'Sessions'
description: 'Keep data for a visitor between requests, and flash messages for the next page.'
---

# Sessions

A session stores key/value data for one visitor on the server. It is optional: generated authentication has its own cookie and does not need it.

## Setup

Create the middleware with a store. Projects with the database feature already export it from `src/middlewares/orm.ts`:

```ts
import { createDatabaseSessionStore } from '@cossackframework/database/cossack';
import { createSessionMiddleware } from '@cossackframework/framework/session';

export const sessionMiddleware = createSessionMiddleware({
  store: createDatabaseSessionStore(),
});
```

Register it after the ORM middleware and before the authentication middleware:

```ts
const middlewares = [
  ormRequestMiddleware,
  sessionMiddleware,
  auth.middleware,
  authGuard,
];
```

Register it only on routes that need it. It creates a database row and a cookie for every new visitor, so those pages cannot use SSG.

| Option | Default | Description |
| --- | --- | --- |
| `store` | `sessionStore` from the Hono context | A `SessionStore`, or a function `(c) => store`. |
| `cookieName` | `cossack_sid` | The cookie name. The cookie is `SameSite=Lax`. |
| `ttl` | 30 days | Lifetime in milliseconds after the last `set()`. |
| `httpOnly` | `true` | Hides the cookie from browser code. |
| `secure` | `'auto'` | `'auto'` sets the `Secure` attribute on HTTPS requests. |
| `trustProxy` | `false` | Also accepts `X-Forwarded-Proto: https`. |
| `authCookieReader` | none | Returns the validated ID of an authentication session, to use that row instead. |

If a proxy ends TLS in front of Node, set `secure: true`, or set `trustProxy: true` if the proxy always overwrites `X-Forwarded-Proto`. Otherwise a client can send that header itself.

`createDatabaseSessionStore(orm?, { tableName })` uses the ORM of the request and the `sessions` table by default.

## Read and write

```ts
import { session } from '@cossackframework/framework/session';

const cart = await session().get<Cart>('cart');
await session().set('cart', nextCart);
await session().unset('checkoutStep');
const values = await session().getAll();
```

`set()` extends the session by `ttl`. Reads and `unset()` do not.

After a visitor signs in, call `bindUser()`. It creates a new session ID, copies the data, and deletes the old row. It rejects a session that comes from `authCookieReader`. Rotate that one through your auth provider.

```ts
await session().bindUser(user.id);
await session().destroy(); // delete the session and its cookie
```

Call `bindUser()` and `destroy()` before you return a streamed response. After the headers are sent, they reject with `COSSACK_RESPONSE_HEADERS_COMMITTED`.

See [concurrent sessions](./session-concurrency.md) for requests that write at the same time.

## Custom stores

```ts
interface SessionStore {
  create(ttlMs?: number): Promise<string>;
  has(id: string): Promise<boolean>; // true only for an existing, unexpired row
  load(id: string): Promise<Record<string, unknown>>;
  get<T = unknown>(id: string, key: string): Promise<T | undefined>;
  getAll(id: string): Promise<Record<string, unknown>>;
  set(id: string, key: string, value: unknown, ttlMs?: number): Promise<void>;
  unset(id: string, key: string): Promise<void>;
  destroy(id: string): Promise<void>;
  bindUser(id: string, userId: string): Promise<void>;
  purgeExpired(): Promise<number>;
}
```

`set()` and `unset()` must change one key and keep other keys that a concurrent request wrote. They must not create a row again after it expired or was deleted.

## Flash and old input

Flash data is available on the next page request only. It is stored in a signed cookie that the visitor can read, and it needs `APP_SECRET`.

```ts
import { flash, flashInput, flashed, old } from '@cossackframework/core';

flashInput(data, { fields: ['name', 'address.city', 'tags'] });
flash('success', 'Saved.');
return this.c.redirect('/form');
```

| Function | Behavior |
| --- | --- |
| `flash(key, value)`, `flash({ ... })` | Stores one or several values. |
| `flashed(key)`, `hasFlashed(key)`, `flashedAll()` | Reads the values on the next page. |
| `flashInput(data, { fields })` | Stores the named form fields. |
| `old(path)` | Reads a stored field, such as `old('address.city')`. |
| `reflash()`, `flash().keep(...keys)` | [Keeps flash data for one more request](./http.md#keep-flash-data-for-one-more-request). |

On Cloudflare, flash needs the [`SseDurableObject`](./sse.md#cloudflare-setup) Durable Object, which generated projects have. Without it, flash reads and writes fail.

`getFormData()` flashes validation errors by default, but not the input. Use `flash: { input: ['name', 'address.city'] }` to keep those fields, or `flash: false` to turn both off.

Select each field by its full path, such as `contacts.0.label`. Whole objects, files, and dates are left out. Fields whose names contain words such as `password`, `secret`, `token`, or `apikey`, and the fields `pin`, `otp`, `cvv`, and `cvc`, are always left out. Do not list other secret fields, and do not put secrets in messages.

Call flash functions before you return a streaming generator. Later calls reject with `COSSACK_RESPONSE_HEADERS_COMMITTED`. See the [form recipe](./forms.md#server-side-validation).
