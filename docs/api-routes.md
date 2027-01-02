---
title: "API Routes"
description: "Build backend endpoints with functions or classes in src/pages/api/."
---

# API Routes

An API route is a file that answers HTTP requests with data instead of a page. Export a [Hono](https://hono.dev) handler:

```typescript
// src/pages/api/users.ts → /api/users
export const GET = (c) => c.json([{ id: 1, name: 'Alice' }]);

export const POST = async (c) => {
  const data = await c.req.json();
  return c.json({ success: true }, 201);
};
```

To offer functions to an AI agent instead, see [Assistants and MCP](./ai.md).

Name the export `GET`, `POST`, `PUT`, `DELETE` or `PATCH`. A default export handles every method and takes precedence over named exports. Use explicit exports, because `export *` fails the build.

| File | URL |
| --- | --- |
| `src/pages/api/hello.ts` | `/api/hello` |
| `src/pages/api/users/[id].ts` | `/api/users/:id` |
| `src/pages/(account)/api/items/[id].ts` | `/api/items/:id` |
| `src/pages/webhooks/crm/index.ts` | `/webhooks/crm` |
| `src/pages/feed.xml/index.ts` | `/feed.xml` |

A functional route works at any path. A [class route](#class-based-api-routes) must be under `/api`, because elsewhere a class is a page.

These files run only on the server. From the browser, call the URL instead of importing the handler. Put code that the browser also needs in a separate module outside `src/pages`.

Read a binding with [`binding('DB')`](./environment.md), and a setting with [`config()`](./config.md).

## Cross-origin requests (CORS)

CORS applies to `/api` and everything below it. The default list of origins is empty, so browsers on other sites cannot read your API until you allow them:

```dotenv
# .env on Node.js. On Cloudflare, use bindings.text() in cloudflare.config.ts
CORS_ORIGINS=https://app.example.com,https://*.example.org
CORS_CREDENTIALS=true
# Endpoints outside /api that browsers on those origins may call
CORS_PATHS=/webhooks,/feed.xml
```

An origin can be exact, `*`, or a subdomain pattern such as `https://*.example.com` or `*.example.com`. A pattern does not include `example.com` itself. You cannot combine `*` with credentials. See [Configuration](./config.md#cors).

## Declared input and output

`defineApi` validates the request and the response, and gives the handler typed input:

```typescript
// src/pages/api/items/[id].ts
import { input } from '@cossackframework/core';
import { defineApi } from '@cossackframework/framework/api';

export const POST = defineApi({
  input: {
    params: input.object({ id: input.string() }),
    query: input.object({ page: input.number({ coerce: true, min: 1 }) }),
    body: input.object({ amount: input.number({ min: 1 }) }),
  },
  output: input.object({ id: input.string(), total: input.number() }),
  // `user` must come from your authentication middleware, never from the body.
  authorize: ({ input, c }) => Boolean(c.get('user')) && input.body.amount < 10,
  handler: ({ input, signal }) => {
    signal.throwIfAborted();
    return { id: input.params.id, total: input.query.page + input.body.amount };
  },
});
```

| Option | Description |
| --- | --- |
| `input` | Schemas for `params`, `query` and `body`. Only the declared parts appear in the handler's `input`. |
| `queryArrays` | Query keys that can repeat, for example `['tags']`. The value is always an array. Another repeated key is an error. |
| `authorize` | Runs after input validation. Anything other than `true` answers 403. |
| `handler` | Receives `{ input, c, signal }`. |
| `output` | Schema of the returned data. Without it, the handler must return a `Response`. |
| `timeoutMs` | Time limit until the response starts (default: 10 seconds, at most 300,000 ms). |
| `maxBodyBytes` | Largest JSON body (default: 1 MiB, at most 16 MiB). |

The query can have at most 1,024 pairs and 64 KiB. Pass `signal` to your I/O, because a timeout does not stop work that already started or undo writes.

To send cookies, redirects or a stream, omit `output` and return a `Response`:

```typescript
import { defineApi } from '@cossackframework/framework/api';
export default defineApi({
  handler: ({ c }) => {
    c.header('Set-Cookie', 'seen=yes; HttpOnly; SameSite=Lax');
    return c.redirect('/home', 303);
  },
});
```

### Errors

A failure returns `{ error, code, requestId }`, with `fieldErrors` for invalid input. `X-Cossack-Request-Id` has the same ID, which also appears in the server log. Schema messages are public, so do not put secrets in them.

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `COSSACK_VALIDATION_FAILED` | An input schema rejected the data. |
| 400 | `COSSACK_API_JSON_INVALID` | The JSON or its encoding is malformed. |
| 400 | `COSSACK_API_QUERY_REPEATED` | A query key repeats without `queryArrays`. |
| 400 | `COSSACK_API_REJECTED` | The handler threw a `ClientVisibleError`. Its message is public. |
| 401 | `COSSACK_AUTH_UNAUTHENTICATED` | An auth guard requires sign-in. |
| 403 | `COSSACK_AUTH_FORBIDDEN` | Authorization denied access. |
| 413 | `COSSACK_API_INPUT_TOO_LARGE` | The body or query is too large. |
| 415 | `COSSACK_API_MEDIA_TYPE` | The body is not JSON. |
| 499 | `COSSACK_API_CANCELLED` | The client canceled the request. |
| 500 | `COSSACK_API_INTERNAL` | The handler failed, or its output did not match the schema. |
| 504 | `COSSACK_API_TIMEOUT` | The time limit passed. |

A Hono `HTTPException` keeps its own response.

## Generated API types

Set up the [typed route import](./routing.md#typed-urls) to get the types of declared handlers:

```typescript
import type { ApiRequest, ApiResponse } from 'virtual:cossack-routes';
type SaveInput = ApiRequest<'/api/items/[id]', 'POST'>;
type SaveResult = ApiResponse<'/api/items/[id]', 'POST'>;
```

A default handler has the method `'*'`. To get the types from a handler directly, use `ApiInput`, `ApiRawInput` and `ApiOutput` from `@cossackframework/framework/api`.

## Class-based API Routes

A class without a `render()` method is also an API route. It can use [services](./services.md), `this.user` and [`binding()`](./environment.md):

```typescript
import { Cossack, Page } from '@cossackframework/core';

@Page()
export default class MyApi extends Cossack {
    async get() {
        return this.c.json({ message: 'Hello from class!' });
    }

    async post() {
        const body = await this.c.req.json();
        return this.c.json({ echo: body }, 201);
    }
}
```

- `get()`, `post()`, `put()`, `patch()` and `delete()` handle their HTTP method. For `GET`, `init()` runs only if the class has no `get()`.
- If a method does not return a `Response`, the answer is the public state of the class as JSON.
- `@Server({ authorize })` on a method runs before the class is constructed, and answers 401 or 403.
- `get()` and `init()` are removed from the browser code.

A class with a `render()` method is a page: `GET` renders HTML, and `post()`, `put()`, `patch()` and `delete()` are JSON endpoints on the same URL.

The request body can be at most 32 MiB (`rpc.maxUploadBytes` in `createApp()`). A larger body answers 413. A class can set its own limit with `static maxBodyBytes = 1024 * 1024 * 1024`. To send a large file from a component, see [Stream a large file](./rpc.md#stream-a-large-file).

## Rate Limiting

`RateLimit` answers `429 Too Many Requests` when a caller sends too many requests. See [Rate Limiting](./rate-limiting.md).

```typescript
import { RateLimit } from '@cossackframework/core';

// 3 requests per 10 seconds per caller.
export const GET = RateLimit({ window: 10_000, max: 3 }, (c) => {
    return c.json([{ id: 1, name: 'Alice' }]);
});
```
