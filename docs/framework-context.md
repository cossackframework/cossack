---
title: "Framework Context API"
description: "Access environment bindings, the authenticated user, and request context from any component."
---

# Framework Context API

Pages, layouts and child components all read these properties. Do not pass them as props.

| Property | Server | Browser | Description |
|----------|--------|---------|-------------|
| `this.env` | Yes | `undefined` | Bindings, variables and secrets ([Environment](./environment.md)) |
| `this.user` | Yes | `id` and the `publicUser` fields | The signed-in user, or `undefined` |
| `this.c` | Yes | `req.param()`, `req.query()`, `req.path`, `req.url` | The Hono request context ([Request Context](./context.md)) |
| `this.boundary` | Yes | Yes | On a `404` or `error` page, the status and the request ID ([Error Handling](./errors-handling.md#what-the-page-is-told)) |

```typescript
import { Cossack, Component } from "@cossackframework/core";
import { html } from "@cossackframework/renderer";

@Component()
export class UserGreeting extends Cossack {
    render() {
        return this.user
            ? html`<p>Welcome, ${this.user.name}!</p>`
            : html`<p>Please log in</p>`;
    }
}
```

## The user

The `User` type has only `id: string`. Add the fields of your app:

```typescript
// src/models/User.ts
declare module '@cossackframework/core' {
    interface User {
        email: string;
        name: string;
    }
}
```

The generated auth middleware sets the user. A custom middleware does it like this:

```typescript
// src/middlewares/user.ts, listed in src/bootstrap/middlewares.ts
import { defineServerMiddleware } from '@cossackframework/core';

export const userMiddleware = defineServerMiddleware(async (c, next) => {
    c.set('user', { id: 'user-123', name: 'Alice' });
    await next();
});
```

The browser receives only `{ id }`. To send more fields, select them in `src/index.ts`:

```typescript
createApp({ AppComponent: App, publicUser: (user) => ({ name: user.name }) });
```

`toPublicUser(user)` from `@cossackframework/core` returns the same public fields.

## Custom contexts

Use `createContext` to give your own value to all descendants:

```typescript
import { createContext } from "@cossackframework/renderer";

const ThemeContext = createContext<{ mode: 'light' | 'dark' }>({ mode: 'light' }); // the default value

class App extends Cossack {
    connectedCallback() {
        this.provide(ThemeContext, { mode: 'dark' });
        super.connectedCallback();
    }
}

class ThemedButton extends Cossack {
    render() {
        const theme = this.consume(ThemeContext);
        return html`<button class="${theme?.mode}">Click</button>`;
    }
}
```
