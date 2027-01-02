---
title: "HTTP Transport"
description: "Handle requests in a page: actions, HTTP methods, form data, flash data, cookies and responses."
---

# HTTP Transport

HTTP is the default transport of a page. A page uses it in two ways:

- A click calls a `@Server()` method. The browser sends the state of the component, the method runs, and the page updates with the new state. See [Server calls](./rpc.md).
- A page with HTTP method handlers, such as `post()`, answers a form. See [Forms](./forms.md).

```typescript
import { Page, State, Cossack, Server, html } from '@cossackframework/core';

@Page()
export default class Counter extends Cossack {
    @State()
    private count: number = 0;

    @Server()
    private increment() {
        this.count++;
    }

    protected render() {
        return html`<button @click=${this.increment}>Count: ${this.count}</button>`;
    }
}
```

To answer requests with data instead of a page, write an [API route](./api-routes.md). For live updates over WebSockets, use `@Page({ transport: 'websocket' })`. See [WebSockets](./websockets.md).

## Requests

The methods `post()`, `put()`, `patch()` and `delete()` of a page handle the matching HTTP method. Each one returns a `Response` or calls `this.redirect()`. A `GET` request shows the page. Read the request from `this.c`, the Hono context:

```typescript
async post() {
    const { id } = this.c.req.param();                // /tasks/:id
    const details = this.c.req.query('include');      // ?include=details
    const agent = this.c.req.header('User-Agent');
    const form = await this.c.req.formData();         // or json()
}
```

The body can be at most 32 MiB (`rpc.maxUploadBytes` in `createApp()`). A page can set its own limit with `static maxBodyBytes`.

### Nested Form Data (PHP-style brackets)

`this.c.getFormData()` turns bracket names into a nested object. With a schema, it also checks the values. See [Your own handler](./forms.md#your-own-handler).

| HTML `name` | Result |
|---|---|
| `address[street]` | `{ address: { street } }` |
| `tags[]` (repeated) | `{ tags: ['a', 'b'] }` |
| `contacts[][email]` + `contacts[][name]` | `{ contacts: [{ email, name }] }` |
| `contacts[][email]` (twice) | `{ contacts: [{ email }, { email }] }` |
| `name` (twice) | `{ name: ['a', 'b'] }` |

`this.c.req.formData()` stays flat. To convert a `FormData` yourself, for example in the browser, use `parseFormData(formData)` from `@cossackframework/core`.

## Responses

A handler of a page without `render()` that returns nothing answers with its `@State` fields as JSON. To control the response, return one:

```typescript
async post() {
    const user = await this.c.req.json<{ name: string }>();
    return this.c.json({ success: true, name: user.name }, 201);
}
```

To answer with an error, throw an `HTTPException`:

```typescript
import { HTTPException } from 'hono/http-exception';

throw new HTTPException(404, { message: `Task ${id} not found` });
```

A page with `render()` then shows your nearest `404` or `error` page with this status. See [Error Handling](./errors-handling.md#answer-with-a-status). A page without `render()` answers with the message as text.

## Flash data

Flash data carries values to the next page request, for example a success message after a redirect.

```typescript
import { flash, flashed } from '@cossackframework/core';

async post() {
    flash('success', 'Saved!');
    return this.c.redirect('/form');
}

render() {
    const success = flashed<string>('success');
    return html`${success ? html`<p>${success}</p>` : ''}`;
}
```

| Function | Description |
|---|---|
| `flash(key, value)`, `flash({...})` | Writes values for the next request |
| `flashed(key)`, `flashedAll()`, `hasFlashed(key)` | Reads the values in this request |
| `flashInput(formData, { fields: ['name'] })` | Saves the named form fields as old input |
| `old(key)` | Reads an old input field |
| `reflash()`, `flash().keep()` | Keeps everything for one more request |
| `flash().keep('success', 'errors')` | Keeps only these keys |

- Set `APP_SECRET` to a long random value to use flash. It signs the cookie `cossack_flash`.
- The browser can read the cookie, so do not put secrets in flash data.
- The cookie holds about 4 KB. For more data, use a [session](./session.md).
- Write flash data before you return a stream. Later writes fail with `COSSACK_RESPONSE_HEADERS_COMMITTED`.

### Keep flash data for one more request

If the next request redirects again, keep the data in it:

```typescript
import { reflash } from '@cossackframework/core';

init() {
  reflash();
  this.redirect('/dashboard');
}
```

- A new `flash()` value replaces a kept value with the same key.
- Only `reflash()` or `flash().keep()` without keys keeps the old input.
- Background requests (`/crpc`, `/upload`, `/sse`, `/ws/`) do not use up flash data. But if one of them writes new flash data, call `reflash()` in it to keep the current data too.

## Cookies

`cookie()` works in handlers, services and middleware, without a context argument.

```typescript
import { cookie } from '@cossackframework/core';

async post() {
    cookie().set('theme', 'dark', { maxAge: 3600, httpOnly: true, path: '/' });
    return this.c.redirect('/settings');
}
```

| Method | Description |
|---|---|
| `cookie().get(name)` | Reads a cookie |
| `await cookie().getSigned(secret, name)` | Reads a signed cookie. Returns `undefined` if the signature is wrong |
| `cookie().set(name, value, options?)` | Sets a cookie |
| `cookie().delete(name, options?)` | Removes a cookie. Pass the `path` and `domain` that it was set with |

Set cookies and headers before you return a stream. Later writes fail with `COSSACK_RESPONSE_HEADERS_COMMITTED`. The body of a generator is also too late, even before its first `yield`. Set the cookie in an async server method that then returns the generator.
