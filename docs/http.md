---
title: "HTTP Transport"
description: "Build interactive UIs and JSON APIs using the default HTTP transport with automatic state updates and re-rendering."
---

# HTTP Transport

Cossack's default transport uses stateless HTTP requests for server-rendered pages and interactive UIs. It supports three use cases:

1. Interactive components: dynamic UIs that update without a full page reload, for example counters, filters, and searches.
2. Pure JSON APIs: REST endpoints for other applications.
3. Classic forms: stateless UI actions such as form submissions that render HTML.

## 1. Interactive Components (Default)

This is the most common pattern. By default, the client calls any `@Server` method in a component through a `fetch` request. The framework handles the request, the state updates, and the re-rendering.

### Example: An Interactive Counter

File: `src/pages/counter.ts`
```typescript
import { Page, State, Cossack, Server } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class extends Cossack {
    @State()
    private count: number = 0;

    @Server()
    private increment() {
        this.count++;
    }

    @Server()
    private decrement() {
        this.count--;
    }

    protected render() {
        return html`
            <p>Count: ${this.count}</p>
            <button @click=${this.increment}>+</button>
            <button @click=${this.decrement}>-</button>
        `;
    }
}
```
When a button is clicked, the client sends the current state of the component to the generic `/crpc` endpoint. The server re-hydrates the component and runs the method, for example `increment`. The server returns the new state as JSON. The client uses it to update the DOM.

## 2. Pure JSON APIs

To create a pure API endpoint, create a component without a `render()` method.

### Getting Started: Your First API Route

File: `src/pages/api/greeting.ts`
```typescript
import { Page, State, Cossack } from '@cossackframework/core';

@Page()
export default class extends Cossack {
    @State()
    private message: string = '';

    // This method handles GET requests to /api/greeting
    async get() {
        this.message = 'Hello from your first Cossack API!';
    }
}
```
Navigating to `/api/greeting` returns a `200 OK` JSON response:
```json
{
  "message": "Hello from your first Cossack API!"
}
```

---

## 3. Classic Form Handling

Use this pattern for traditional HTML form submissions.

The router handles this:
- A `GET` request renders the HTML template.
- The router handles `POST`, `PUT`, and other write requests as form submissions or actions.

### Example: A Contact Form

File: `src/pages/contact.ts`
```typescript
import { Page, State, Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class extends Cossack {
    @State()
    private successMessage: string = '';

    /**
     * Handles the initial GET request to load data and render the page.
     */
    async get() {
        const status = this.c.req.query('status');
        if (status === 'success') {
            this.successMessage = 'We have received your submission!';
        }
    }

    /**
     * Handles the POST request from the form submission.
     */
    async post() {
        const body = await this.c.req.parseBody();
        console.log('New submission:', body.message);
        // Redirect back to the same page with a success flag
        return this.c.redirect('/contact?status=success');
    }

    protected render() {
        return html`
            <h1>Contact Us</h1>
            ${this.successMessage
                ? html`<p style="color: green;">${this.successMessage}</p>`
                : html`
                    <form method="POST" action="/contact">
                        <textarea name="message"></textarea>
                        <button type="submit">Submit</button>
                    </form>
                `
            }
        `;
    }
}
```

---

## Core Concepts

### 1. The `@Page()` Decorator

By default, all components use the `http` transport. Specify the transport only for real-time support: `@Page({ transport: 'durable-object' })`.

### 2. File-Based Routing

Routes map directly from the file system. The router supports named files and `index.ts` files.

- `src/pages/api/users/index.ts` -> `/api/users`
- `src/pages/api/tasks/index.ts` -> `/api/tasks`
- `src/pages/api/tasks/[id]/index.ts` -> `/api/tasks/:id`

### 3. HTTP Method Mapping

For API routes and forms, the framework automatically maps your class method names to the corresponding HTTP verbs: `get()`, `post()`, `put()`, `patch()`, and `delete()`. For interactive components, `@Server` methods are handled by the generic `/crpc` endpoint.

## Handling Requests

### Accessing the Request Context (`this.c`)

Inside an API or form handler, read the request through `this.c`. It provides the full Hono `Context` API on the server.

```typescript
async get() {
    // Get a URL parameter (e.g., /api/tasks/:id)
    const { id } = this.c.req.param();
    // Get a query parameter (e.g., ?include=details)
    const includeDetails = this.c.req.query('include');
    // Get a request header
    const userAgent = this.c.req.header('User-Agent');
}
```

### Reading the Request Body

For `POST`, `PUT`, and `PATCH` methods, parse the incoming body.

```typescript
// For JSON APIs
async post() {
    const newTask = await this.c.req.json();
    console.log('Creating new task:', newTask.title);
}

// For HTML Forms
async post() {
    const formData = await this.c.req.formData();
    const message = formData.get('message');
}
```

### Nested Form Data (PHP-style brackets)

For complex forms with nested fields, name your inputs with bracket notation:

```html
<input name="address[street]" />
<input name="address[city]" />
<input name="tags[]" />   <!-- repeated -> array -->
```

The browser sends these as a flat `FormData` with literal keys like
`"address[street]"`. Cossack offers two ways to turn that into a nested object.

#### `getFormData<T>()` : typed, optionally validated (recommended)

The convenient server-side helper on `this.c`. Pass a type parameter for the
shape and (optionally) `rules` built with `storeRules<T>()` for built-in
validation. It uses the same vocabulary as `@Store`/`@Validate` components.

```typescript
import { storeRules } from '@cossackframework/core';

interface MyFormData {
    name: string;
    address: { street: string; city: string; state: string };
}

async post() {
    // 1) Simple DTO: parse + compile-time type only (no runtime validation)
    const data = await this.c.getFormData<MyFormData>();

    // 2) Typed AND validated: returns { data, errors, valid }
    const { data, errors, valid } = await this.c.getFormData<MyFormData>({
        rules: storeRules<MyFormData>({
            name: { required: true, minLength: 2 },
            address: {
                street: { required: true },
                city: { required: true },
                state: { required: true, minLength: 2 },
            },
        }),
    });
    if (!valid) return this.c.json({ errors }, 400);
    // data: MyFormData — data.name, data.address.street fully typed
    // errors: Partial<Record<keyof dot-paths, string>>
}
```

- No `rules` → returns `Promise<T>` (parsed data, type-asserted).
- With `rules` → returns `{ data: T; errors: Partial<Record<...>>; valid: boolean }`.
- Non-throwing. You decide how to handle a failure, for example a 400 JSON response or a re-render with errors. The same `storeRules<T>()` syntax works in `@Store` components too. Learn one validation vocabulary and use it everywhere.

`<T>` is a cast, not a coercion. It is a compile-time assertion about the shape.
It does not convert values. `FormData` values are strings or `File`, so a field typed
`number` stays a string at runtime (`"30"`). Built-in validators like `min`/`max`
do validate numerically, but for a true `number` you still cast or transform at the
edge. Use `rules` for runtime validation. `<T>` alone only sets a type hint.

#### `parseFormData()` : the lower-level utility

If you use a functional `pages/api/*` route without `this.c`, or need full control:

```typescript
import { parseFormData } from '@cossackframework/core';

async post() {
    const data = parseFormData(await this.c.req.formData());
    // data.address.street, data.address.city, data.tags -> ['a', 'b', ...]
}
```

For `@Server` method flows, gather the form on the client, parse, then pass the
object as a normal argument:

```typescript
// client handler
const data = parseFormData(new FormData(formElement));
this.serverHandle(data);
```

#### Supported bracket syntax

| HTML `name` | Resulting shape |
|---|---|
| `address[street]` | `{ address: { street } }` |
| `tags[]` (repeated) | `{ tags: ['a', 'b'] }` |
| `address[street][]` | `{ address: { street: [...] } }` |
| `contacts[][email]` + `contacts[][name]` | `{ contacts: [{ email, name }] }` (one object) |
| `contacts[][email]` (twice) | `{ contacts: [{ email }, { email }] }` (two objects) |
| `name=a` then `name=b` (no `[]`) | `{ name: ['a', 'b'] }` |

#### Why a separate API (not overriding `formData()`)

`this.c.req.formData()` stays flat. It is the standard Hono surface and stays backward compatible. The convenience is additive: `getFormData<T>()` is the
opt-in for nested, typed, and validated data. Cossack intentionally does NOT
auto-nest every form body (matching Hono, Fastify, and Express 5). Auto-nesting
caused repeated prototype-pollution CVEs and ambiguity problems across the Node
ecosystem. Parsing is prototype-pollution
safe by construction: intermediate containers use `Object.create(null)` (no
`__proto__` setter), so a crafted field name like `__proto__[polluted]` becomes a normal own property and never reaches `Object.prototype`. Bracket-only
(no dot-path) also avoids the `api.version` ambiguity between a flat key and a
nested key.

### Preventing the default submit (and native validation)

When you submit to a `@Server` method via JavaScript instead of a traditional
`method="post"`, use the `preventDefault` directive instead of a manual
`e.preventDefault()` arrow. It also disables the browser's native (HTML5
constraint) validation by default, because Cossack favors custom `@Validate`
validation:

```typescript
import { html, preventDefault } from '@cossackframework/renderer';

render() {
    return html`
        <form @submit="${preventDefault(this.serverHandle)}">
            <input .value="${bind(this, 'name')}" />
        </form>
    `;
}
```

Pass `{ novalidate: false }` to restore native validation:

```typescript
@submit="${preventDefault(this.serverHandle, { novalidate: false })}"
```

## Flash Data

Flash data carries values across exactly one redirect (POST → GET), and the
framework then consumes it. It is the classic Laravel `back()->with('success', 'Saved!')` pattern.
Use it for success messages, validation errors, or repopulating form fields
after a failed submission. The signed cookie is readable. Never put secrets
into flash data.

When you pass `rules` to `getFormData()`, nonempty validation errors are
auto-flashed. Select public old-input fields with `flash.input`. Submitted
values are not retained by default. Use `flash()` for your own public messages.

```typescript
import { flash, flashed, old } from '@cossackframework/core';

@Page({ transport: 'http' })
export default class FormPage extends Cossack {
  async post() {
    // Only public fields enter old input. Errors are flashed when invalid.
    const { data, valid } = await this.c.getFormData<MyForm>({
      rules, flash: { input: ['name'] },
    });
    if (!valid) {
      return this.back('/form');     // errors + old input already flashed
    }
    flash('success', 'Saved!');      // one-shot success message
    return this.c.redirect('/form');
  }

  render() {
    const success = flashed<string>('success');
    const name = old<string>('name') ?? '';
    return html`
      ${success ? html`<p>${success}</p>` : ''}
      <form method="post">
        <input name="name" value="${name}" />
      </form>
    `;
  }
}
```

See [Session & Flash](/docs/session.md) for the full flash API, the `flash`
option on `getFormData()`, and the persistent DB-backed `session()`.

### API

| Function | Description |
|---|---|
| `flash(key, value)` / `flash({...})` | Write a flash value (or several) for the next request. |
| `flashed(key)` / `flashedAll()` / `hasFlashed(key)` | Read previously-flashed values during this request. |
| `flashInput(formData, { fields: ['name'] })` | Copy selected public leaves for repopulation. The namespace keeps input separate from messages. |
| `old(key)` | Read a stashed input field for repopulating the form. |
| `flash().keep()` / `reflash()` | Keep all the flash data of this request, old input included, for one more request. |
| `flash().keep('success', 'errors')` | Keep only the named keys for one more request. |
| `this.back(fallback)` | Redirect to the request's same-origin `Referer` (otherwise to `fallback`). |

### Keep flash data for one more request

Flash data lasts for one page request. If that request redirects again, or
shows a step that the next request also needs, keep the data:

```typescript
import { flash, reflash } from '@cossackframework/core';

async get() {
  reflash();                        // keep everything, old input included
  return this.c.redirect('/dashboard');
}

async render() {
  flash().keep('success');          // keep only these keys
  flash().keep(['success', 'errors']);
  // ...
}
```

- `reflash()` and `flash().keep()` without keys do the same thing.
- The current request still reads all its flash data. Keeping changes only the
  next request.
- The data lasts for one more page request, not for the rest of the visit. Call
  `keep()` again in that request to keep it longer.
- A value that you `flash()` in the same request under a kept key replaces the
  kept value. The order of the two calls does not matter.
- A key that is not in the flash data of this request is ignored.
- Old input has no key of its own: only `reflash()` or `flash().keep()` without
  keys keeps it.
- Call these functions before you return a stream, like `flash()`.
- A background request (`/crpc`, `/upload`, `/sse`, `/ws/`) does not consume
  flash data, so you do not need to keep it there. If such a request writes new
  flash data, it replaces the cookie; `reflash()` in that request adds the
  current data to the new cookie.

### How it works

Flash data is carried in a signed cookie (`cossack_flash`) that survives the
redirect. The flash middleware reads and consumes it on the next
page request. It seeds a per-request store so `flashed()` /
`old()` work context-free, like `__()` for i18n. Writes are signed and set on
the response after the handler returns.

Background `/crpc`, `/upload`, `/sse`, and `/ws/` requests preserve valid incoming
flash for the next page. Invalid tokens are cleared. An RPC HTTP error status
(400 or higher) discards partial outgoing flash. Errors raised after a stream
sent its headers cannot retract its cookies.

A signing secret is required. Flash messages render into HTML, so the
cookie is HMAC-signed to prevent tampering. Set `APP_SECRET` (at least 16
characters) in your wrangler configuration:

```jsonc
// wrangler.jsonc
{
  "vars": { "APP_SECRET": "your-long-random-secret-here" }
}
```

Apps that never use `flash()` need no secret. The middleware throws only when
flash is actually used.

### Limitations

- The cookie holds about 4 KB. That size fits messages and small form input. For larger
 payloads, use a database-backed session (`session()`) instead.
- Flash is read-once. The framework consumes it on the next page request. A page
 refresh clears it, unless the page called `flash().keep()` or `reflash()`.
- Header timing. Write flash before you return a stream. Lazy generator
 bodies run after headers are finalized and reject writes with
 `COSSACK_RESPONSE_HEADERS_COMMITTED`. RPC redirects preserve flash cookies
 and navigate from redirect metadata. See [server calls](./rpc.md).

## Cookies

The `cookie()` helper reads and writes cookies on the active request without an
explicit `Context` argument. It works context-free, like ORM scopes,
`__()`,
and `flash()`. It uses Hono's `hono/cookie` internally.

```typescript
import { cookie } from '@cossackframework/core';

async get() {
    const theme = cookie().get('theme');              // string | undefined
    const sid = await cookie().getSigned(secret, 'session_id'); // signed/verified
}

async post() {
    cookie().set('theme', 'dark', { maxAge: 3600, httpOnly: true, path: '/' });
    cookie().delete('old_session');
    return this.c.redirect('/settings');
}
```

| Method | Description |
|---|---|
| `cookie().get(name)` | Read a cookie value. |
| `await cookie().getSigned(secret, name)` | Read + HMAC-verify a signed cookie. |
| `cookie().set(name, value, options?)` | Set a cookie on the response. |
| `cookie().delete(name, options?)` | Expire a cookie. |

`cookie()` works anywhere inside a request: handlers, services, and
middlewares. It is available by default. The request-context middleware
scopes the Hono `Context` into AsyncLocalStorage for every request, first in
the stack.

Writes must happen before the response's middleware finishes. `cookie().set()`,
`cookie().delete()`, and `this.c.header()` reject later writes with
`COSSACK_RESPONSE_HEADERS_COMMITTED`. To stream after setting a cookie, write
it in an ordinary async server method, then return the generator. A generator's
body is lazy, so writing before its first `yield` is still too late.
HTTP/SSE RPC retains cookies from native responses alongside helper and flash
cookies. WebSocket action results cannot carry native HTTP responses.

## Sessions (database-backed)

For data that outlives a single redirect, use `session()`. Examples are shopping
carts, wizard state, and per-user preferences. Flash is cookie-backed, holds
about 4 KB, and is read-once. Sessions are database-backed (the ORM database,
through the `sessions` table), long-lived, and keyed off a session ID cookie.

```typescript
import { session } from '@cossackframework/framework/session';

async get() {
    const cart = await session().get('cart');         // any value
    const sid = session().id();                        // the session ID
}

async post() {
    await session().set('cart', { items: [1, 2, 3] });
    return this.c.redirect('/cart');
}
```

### Setup

Sessions use the ORM database. With the `database` feature,
`src/middlewares/orm.ts` already exports the middleware with the database store:

```typescript
// src/middlewares/orm.ts (generated)
import { createDatabaseSessionStore } from '@cossackframework/database/cossack';
import { createSessionMiddleware } from '@cossackframework/framework/session';

export const sessionMiddleware = createSessionMiddleware({
  store: createDatabaseSessionStore(),
});
```

List it after `ormRequestMiddleware` in `src/bootstrap/middlewares.ts` and apply
migrations (`cossack migration up`). The `sessions` table (`id`, nullable
`user_id`, JSON `data`, `expires_at`, plus the auth columns) comes with the
account migrations of `auth` (`0002_create_sessions`). A project without `auth`
adds a migration for that table. Without `store`, the middleware reads a
`sessionStore` value that an earlier middleware set on the Hono context.

### Anonymous vs. authenticated sessions

By default, `createSessionMiddleware()` issues an anonymous `cossack_sid`
cookie on first visit. To reuse the auth session ID when a user is logged in,
pass `authCookieReader`:

```typescript
import { createSessionMiddleware } from '@cossackframework/framework/session';

export const sessionMiddleware = createSessionMiddleware({
    // When authenticated, reuse the auth session ID; otherwise fall back to
    // the anonymous cossack_sid cookie.
    authCookieReader: (c) => getAuthSessionId(c),
});
```

### API

| Method | Description |
|---|---|
| `session().id()` | The active session ID for this request. |
| `await session().get(key)` / `getAll()` | Read a key / the whole bag. |
| `await session().set(key, value)` | Merge a key into the bag (refreshes expiry). |
| `await session().unset(key)` | Remove a key. |
| `await session().destroy()` | Delete the session row (for example on logout). |

### Flash vs. session : when to use which

| | Flash | Session |
|---|---|---|
| Lifetime | One redirect (read-once) | Long-lived (until logout/expiry) |
| Storage | Signed cookie (~4KB limit) | Database (`sessions.data` JSON) |
| Best for | Success/error messages, old form input | Carts, wizards, prefs, A/B |
| Requires | `APP_SECRET` | Database and the session middleware |

## Sending Responses

### Automatic JSON Responses

If a method in a pure JSON API (a component without a `render()`) does not explicitly return a value, the framework automatically calls the component's `getPublicState()` method. That method serializes only the `@State` properties into a clean JSON object and sends a `200 OK` response.

### Custom Responses

For full control, return a `Response` object directly through the methods on `this.c`. Then you set custom status codes, headers, and body content. If you return a value, the framework skips the automatic response behavior.

```typescript
async post() {
    const newUser = await this.c.req.json();
    // ... save to DB and get the new ID ...
    const newId = 'user-789';

    // Return a 201 Created status with a custom body and header
    return this.c.json(
        { success: true, id: newId },
        201,
        { 'Location': `/api/users/${newId}` }
    );
}
```

## Advanced Topics

### Error Handling

To send a specific HTTP error response (like 400 or 404), import and throw an `HTTPException` from `hono/http-exception`.

```typescript
import { HTTPException } from 'hono/http-exception';

async get() {
    const { id } = this.c.req.param();
    const task = await this.c.env.DB.getTask(id);

    if (!task) {
        // This will send a 404 Not Found response
        throw new HTTPException(404, { message: `Task with ID ${id} not found` });
    }
    this.task = task;
}
```

### Middleware

Apply Hono middleware to a route with the `middlewares` option of `@Page()`.
See [Middleware](./middlewares.md).

File: `src/pages/api/me.ts`

```typescript
import { Page, Cossack } from '@cossackframework/core';
import { authMiddleware } from '@/middlewares/auth'; // Your custom auth middleware

@Page({ middlewares: [authMiddleware] })
export default class extends Cossack {
    async get() {
        // The authMiddleware has already run and attached the user
        const user = this.c.get('user');
        return this.c.json({ user });
    }
}
```
