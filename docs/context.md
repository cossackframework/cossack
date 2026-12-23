---
title: "Accessing Request Context"
description: "Read route parameters, query strings and headers of the request."
---

# Accessing Request Context

`this.c` is the context of the request in a page, layout or component:

```typescript
// src/pages/hello/[name]/index.ts
import { Cossack, Page, State } from '@cossackframework/core';

@Page()
export default class Greeting extends Cossack {
    @State() greeting = '';

    async init() {
        this.greeting = `Hello, ${this.c.req.param('name')}!`;
    }
}
```

On the server, `this.c` is the full [Hono `Context`](https://hono.dev/api/context). In the browser, it has only `req.param()`, `req.query()`, `req.path` and `req.url`. Other properties throw an error there.

## Outside a component: `getRequestContext()`

A helper or a model hook on the server has no `this.c`. Use `getRequestContext()`, which returns `undefined` outside a request and in the browser. For cookies and session data, prefer `cookie()` and `session()`.

```typescript
import { getRequestContext } from '@cossackframework/core';

export function currentPath(): string | undefined {
    return getRequestContext()?.req.path;
}
```
