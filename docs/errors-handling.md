---
title: "Error Handling"
description: "Add custom 404 and error pages, and send errors from server methods to the browser."
---

# Error Handling

Cossack renders your own 404 and error pages from files in `src/pages`.

| File | When it renders |
| :--- | :--- |
| `src/pages/404/index.ts` | A browser request matches no route, or a page throws an `HTTPException` with status 404 |
| `src/pages/error/index.ts` | The server fails to render a page (500), middleware or a guard denies a page with 401 or 403, or a page throws an `HTTPException` with another status |

```typescript
import { Cossack, Page, type HeadValue } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class NotFoundPage extends Cossack {
    public head(): HeadValue {
        return { title: 'Page Not Found' };
    }

    render() {
        return html`<h1>404</h1><a href="/">Return Home</a>`;
    }
}
```

A subdirectory can have its own `404` and `error` pages, such as `src/pages/docs/404/index.ts`. The nearest one is used. These pages use the App and the layouts of their directories, like any other page.

Without these files, or if the `error` page itself fails, the server answers with a simple "Page not found" page or `Internal Server Error`. A client that does not ask for HTML gets the text `404 Not Found`. In development, the fallback also shows the error code, the request ID and the route.

## Answer with a status

To answer with a status from `init()`, `get()` or `render()` of a page, a layout or the App, throw an `HTTPException`:

```typescript
import { HTTPException } from 'hono/http-exception';

async init() {
    this.task = await findTask(this.c.req.param('id'));
    if (!this.task) throw new HTTPException(404, { message: 'Task not found' });
}
```

Status 404 shows the nearest `404` page. Other statuses from 400 show the nearest `error` page. The response keeps the status, and the server writes no failure record.

The exception answers with its own response, which is the message as text, in these cases:

- It has a `res` option.
- No `404` or `error` page exists, or that page throws an `HTTPException` too.
- The client accepts JSON but not HTML.
- Middleware throws it. To show the `404` page from middleware, return `c.notFound()`.

## Errors in development

When a page fails, `cossack dev` shows the error in the browser instead of your `error` page: the message, the file and line, the code around it, and the stack. The page reloads when you save a file.

- An error in a [template](./template.md#template-checks), such as `onClick=${...}`, shows over the page until you fix it.
- To see your own `error` page, add `?cossack-error-page` to the address.
- Requests that do not ask for HTML get the same answer as in production.
- The production build does not contain this page.

## Global Error Handler (500)

The response has an `X-Cossack-Request-Id` header, and the server writes a failure record with the same ID to `console.error`. The record contains the class, the code and the stack of the error, but not its message. To log the message, use [`onServerFailure`](./server-logging.md#a-function-for-failures).

| Code | Cause |
| :--- | :--- |
| `COSSACK_SSR_INTERNAL` | The page failed while it rendered, for example in `init()` |
| `COSSACK_REQUEST_INTERNAL` | Application middleware failed before the page rendered |
| `COSSACK_TOOL_FAILED` | A [tool](./ai.md#tools) that a model called failed. The answer has status 200. |

When middleware fails, it does not run again for the `error` page. That page must work without the values that the middleware sets, such as the user.

Other requests receive JSON:

- Unknown `/api/...` paths, and unknown URLs when the client accepts JSON but not HTML: 404 with `{ "error": "Not Found", "code": "COSSACK_NOT_FOUND" }`.
- A middleware failure when the client did not ask for a page: 500 with `{ "error": "Internal Server Error", "code": "COSSACK_REQUEST_INTERNAL", "requestId": "..." }`.

## What the Page Is Told

A `404` or `error` page, its layouts and the App read `this.boundary`. On other pages it is `undefined`.

| Field | Value |
| :--- | :--- |
| `type` | `'404'` or `'error'` |
| `status` | 404, 500, the 401 or 403 of a denial, or the status of an `HTTPException` |
| `requestId` | The ID in the `X-Cossack-Request-Id` header and in the failure record |

```typescript
render() {
    const failure = this.boundary;
    return html`
        <h1>${failure?.status === 403 ? 'You do not have access to this page' : 'Something went wrong'}</h1>
        ${failure?.requestId ? html`<p>Reference: <code>${failure.requestId}</code></p>` : ''}
    `;
}
```

## Errors in Server Methods

An error in a `@Server()` method does not render the `error` page. The call in the browser rejects with an `RpcError`:

| Thrown error | Response | `RpcError.code` |
| :--- | :--- | :--- |
| `new ClientVisibleError(message)` | 400, with the message | `COSSACK_RPC_CLIENT_ERROR` |
| `new ActionValidationError(fieldErrors, message?)` | 400, with the message and `fieldErrors` | `COSSACK_VALIDATION_FAILED` |
| Any other error | 500, with the message `Internal Server Error` | `COSSACK_RPC_INTERNAL_ERROR` |

```typescript
import { ClientVisibleError, Server } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';

@Server({ input: input.string({ email: true }) })
async register(email: string) {
    if (await emailTaken(email)) throw new ClientVisibleError('An account with this email already exists.');
}
```

To test for these errors, use `isClientVisibleError(value)` and `isActionValidationError(value)`. See [RPC](./rpc.md) for timeouts and cancellation, and [Validation](./validation.md) for field errors.
