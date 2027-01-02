---
title: "Server Functions"
description: "Load read-only server data into a component with server$, with dependencies, refresh, and invalidation."
---

# Server functions with `server$`

`server$` declares read-only data that loads on the server. The component reads the loaded value directly.

```typescript
import { Cossack, Page, server$ } from '@cossackframework/core';
import { User } from '@/models';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'http' })
export default class UsersPage extends Cossack {
    users = server$(
        async () => (await User.find({ order: { createdAt: 'desc' } })).map(user => ({ id: user.id, name: user.name })),
        { initial: [] },
    );

    render() {
        return html`${this.users.map((user) => html`<p>${user.name}</p>`)}`;
    }
}
```

The build moves the loader to the server and removes its body and imports from the client bundle. SSR waits for the data, also in child components, and the browser reuses it without a second request.

Read all data that a page shows with `server$`. Use `init()` only for guards, redirects, and state that the user then edits, such as the values of a form.

```typescript
async init() {
    const post = await findPost(this.c.req.param('id'), this.user);
    if (!post) return this.redirect('/posts');
    this.form.reset(post);
}
```

`cossack check` warns with `COSSACK_INIT_LOADS_DATA` if `init()` only fills state that nothing else changes.

## Access

A visitor can call a loader without opening the page. `init()` does not run then, so a guard in `init()` does not protect a loader. The [middlewares](./middlewares.md) of the page and its layouts do run. Check access in a middleware, or in the loader:

```typescript
invoices = server$(async () => {
    if (!this.user) return [];
    return (await Invoice.find({ where: { userId: this.user.id } })).map(({ id, total }) => ({ id, total }));
}, { initial: [] });
```

## Where to use it

The build accepts `server$` in two places on a component class and fails anywhere else:

- A class field. `initial` is required, and it must have a shape that `render()` can use.
- A direct call inside `render()`. Here `initial` is optional, so the value can be `undefined` while it loads. Keep the order of these calls fixed.

```typescript
render() {
    return html`<h1>${server$(() => config('app.name'))}</h1>`;
}
```

The loader must be an inline function and cannot be a generator. It can use `this.user` and other server context, ORM models, `config()`, `session()`, and `flash()`.

Use `server$` only for queries. Use `@Server()` methods for writes, redirects, session or cookie changes, and broadcasts.

## Reactive dependencies

`deps` returns the arguments of the loader. When they change, the data loads again, and the last value stays visible until then.

```typescript
@ClientState()
userId = '42';

user = server$(
    async (id: string) => {
        const user = await User.findOne({ where: { id } });
        return user ? { id: user.id, name: user.name } : null;
    },
    {
        deps: () => [this.userId] as const,
        initial: null,
    },
);
```

The `deps` function runs in the browser, and its values are public. Do not put secrets in it. Validate the arguments in the loader, because the client sends them.

Dependencies and results can hold finite numbers, strings, booleans, null, `Date`, `Map`, `Set`, `bigint`, arrays, and plain objects without cycles. Map model instances to plain objects. Dependencies cannot contain `undefined`. Other values fail with `ServerResourceSerializationError`.

## Slow data

A page is sent after all its `server$` data is loaded. For slow data that is not needed at once, set `defer: true`. The page is then sent with the `initial` value, and the browser loads the data after the first render:

```typescript
reviews = server$(async () => loadReviews(), { initial: [], defer: true });

render() {
    const reviews = this.resourceStatus$('reviews');
    return html`${reviews.state === 'ready' ? reviews.value.map(review => html`<p>${review.text}</p>`) : 'Loading…'}`;
}
```

`defer: true` also works on [static pages](./static-site-generation.md), for data that differs per visitor. Search engines and visitors without JavaScript see the `initial` value.

## Refresh and invalidation

These methods take the name of a public `server$` field. TypeScript checks the name and the type of the value:

| Method | Behavior |
| --- | --- |
| `await this.refresh$('users')` | Loads again and keeps the last value until the new one arrives. |
| `this.invalidate$('users')` | Drops the value. The next read starts from `initial` and loads again. |
| `await this.load$('users')` | Returns the loaded value for the current `deps`. It rejects if the load fails. |
| `this.resourceStatus$('users')` | Returns `state` (`pending`, `ready`, or `error`), `hasValue`, `value`, `error`, and `stale`. |
| `await this.reconcile$(failure, 'users')` | Loads again after a mutation with an unknown result. See [Handle an uncertain result](./optimistic.md#handle-an-uncertain-result). |

If a refresh fails in the browser, the field keeps its last value and the status holds the error. It does not retry until `deps` change or you call `refresh$` or `invalidate$`. During SSR, a failed loader shows the [error page](./errors-handling.md).

```ts
class Users extends Cossack {
    users = server$(async (): Promise<User[]> => loadUsers(), { initial: [] });

    render() {
        const status = this.resourceStatus$('users');
        if (status.state === 'ready') {
            return html`${status.value.map(user => user.name)}`;
        }
        return html`Loading…`;
    }
}
```

### Read a resource outside render()

A field loads only when code reads it. If only an event handler reads the field, the first read returns `initial` or the previous value, not the new data. Use `load$` in handlers:

```typescript
@Client()
async submitLead() {
    const property = await this.load$('leadProperty');
    if (!property) return;
    // property is loaded for the current selectedAddressId.
}
```

See the [demo](https://github.com/cossackframework/cossack/tree/master/packages/framework/src/pages/examples/server-functions).
