# Server data with `server$`

Use `server$` for all data that `render()` shows. The loader runs on the server and is removed from the browser bundle. Use `init()` only for guards, redirects and state that the user edits. Use `@Server()` for writes, redirects, session changes and broadcasts.

```typescript
import { ClientState, Cossack, Page, server$ } from '@cossackframework/core';
import { User } from '@/models';

@Page()
export default class UsersPage extends Cossack {
    @ClientState() userId = '42';

    users = server$(
        async () => (await User.find()).map(({ id, name }) => ({ id, name })),
        { initial: [] },
    );

    user = server$(
        async (id: string) => loadPublicUser(id),
        { deps: () => [this.userId] as const, initial: null },
    );

    render() {
        return html`${this.users.map((user) => html`<p>${user.name}</p>`)}`;
    }
}
```

When `deps` change, the data loads again and the last value stays visible until then.

## Rules

- A visitor can call the loader without the page, and `init()` does not run then. Check access in the loader, or in a middleware of the page or its layout.
- Use it only as a class field, or as a direct call in `render()`, for example `server$(() => config('app.name'))`. Keep the order of calls in `render()` fixed.
- A field needs `initial`, with a shape that `render()` can use. In `render()` it is optional, and the value can be `undefined`.
- Pass an inline function, not a reference to one.
- List inputs in `deps`. The loader does not track what it reads.
- The visitor controls the `deps` values. Validate them, and check access in the loader.
- `deps` and results hold plain data, `Date`, `Map`, `Set` and `bigint`. Map models to plain objects.
- The loader can use models, `config()`, `session()` and `this.user`. There is no `this.orm`, `session$` or `env$`.

## Refresh

| Call | Behavior |
|---|---|
| `await this.refresh$('users')` | Loads again and keeps the old value until then |
| `this.invalidate$('users')` | Drops the value. The next read loads it |
| `await this.load$('users')` | Returns the value for the current `deps` |
| `this.resourceStatus$('users')` | `state` (`pending`, `ready`, `error`), `value`, `error`, `stale` |

A field loads only when code reads it. In an event handler, use `load$`, because a plain read can return an old value. A failed load does not retry by itself.
