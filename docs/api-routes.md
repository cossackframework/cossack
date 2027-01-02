---
title: "API Routes"
description: "Answer HTTP requests with data, with defineApi in src/pages/."
---

# API Routes

An API route is a file under `src/pages/` that answers HTTP requests with data instead of a page. Export one `defineApi` handler for each HTTP method:

```typescript
// src/pages/api/users.ts → /api/users
import { input } from '@cossackframework/core';
import { defineApi } from '@cossackframework/framework/api';

export const GET = defineApi({
  handler: ({ c }) => c.json([{ id: 1, name: 'Alice' }]),
});

export const POST = defineApi({
  input: { body: input.object({ name: input.string() }) },
  handler: ({ c, input }) => c.json({ name: input.body.name }, 201),
});
```

The names are `GET`, `POST`, `PUT`, `PATCH` and `DELETE`. `GET` also answers `HEAD`. Another method gets status 405 with the code `COSSACK_METHOD_NOT_ALLOWED`.

To offer functions to an AI agent instead, see [Assistants and MCP](./ai.md).

| File | URL |
| --- | --- |
| `src/pages/api/hello.ts` | `/api/hello` |
| `src/pages/api/users/[id].ts` | `/api/users/:id` |
| `src/pages/(account)/api/items/[id].ts` | `/api/items/:id` |
| `src/pages/webhooks/crm/index.ts` | `/webhooks/crm` |
| `src/pages/feed.xml/index.ts` | `/feed.xml` |

These other functions also make a handler for an export: [`defineMcp`](./ai.md#mcp-server), [`RateLimit`](#rate-limiting) around another handler, [`auth.createLoginHandler`](./authentication.md#sign-in-through-an-endpoint) and [`oauth.redirect` and `oauth.callback`](./oauth.md#your-own-flow-with-createoauth).

Anything else is an error with the code `COSSACK_ENDPOINT_FORM`: a plain function, a default export of a function, and a class without `render()`. `export *` fails the build.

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

## Input and output

With schemas, `defineApi` validates the request and the response, and gives the handler typed input:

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
| `handler` | Receives `{ input, c, signal, inject }`. `c` is the Hono context. |
| `output` | Schema of the returned data. Without it, the handler must return a `Response`. |
| `timeoutMs` | Time limit until the response starts in milliseconds (default: 10,000, at most 300,000). `Infinity` sets no limit. |
| `maxBodyBytes` | Largest request body. With `input.body`: default 1 MiB, at most 16 MiB. Without it: see [Uploads](#uploads-and-other-bodies). |

The query can have at most 1,024 pairs and 64 KiB. Pass `signal` to your I/O, because a timeout does not stop work that already started or undo writes.

To send cookies, redirects or a stream, omit `output` and return a `Response`:

```typescript
export const GET = defineApi({
  handler: ({ c }) => {
    c.header('Set-Cookie', 'seen=yes; HttpOnly; SameSite=Lax');
    return c.redirect('/home', 303);
  },
});
```

### The user and services

Your [authentication middleware](./authentication.md) sets the user, and `c.get('user')` reads it. The middlewares of layouts and pages do not run for an API route. `inject` gives a [service](./services.md) that a layout above the file declares:

```typescript
export const GET = defineApi({
  authorize: ({ c }) => Boolean(c.get('user')),
  handler: async ({ c, inject }) => {
    const reports = await inject(ReportService);
    return c.json(await reports.list());
  },
});
```

### Uploads and other bodies

Without `input.body`, the handler reads the body itself, for example with `c.req.formData()`, `c.req.text()` or `c.req.raw.body`. The body can be at most 32 MiB (`rpc.maxUploadBytes` in `createApp()`). A larger body answers 413. An API route can set its own limit, and `Infinity` sets no limit:

```typescript
// src/pages/api/import.ts
export const POST = defineApi({
  maxBodyBytes: 1024 * 1024 * 1024,
  timeoutMs: Infinity,
  authorize: ({ c }) => Boolean(c.get('user')),
  handler: async ({ c }) => {
    await importRows(c.req.raw.body!);
    return c.body(null, 204);
  },
});
```

A form on another site cannot call a handler with a required `input.body`, because the body must be JSON. If the handler has no `input.body`, or its schema is optional, and it trusts the session cookie, check `Sec-Fetch-Site` or `Origin` in it.

A long upload or export also needs a higher `timeoutMs`. To send a large file from a component, see [Stream a large file](./rpc.md#stream-a-large-file).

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

Set up the [typed route import](./routing.md#typed-urls) to get the types of your handlers:

```typescript
import type { ApiRequest, ApiResponse } from 'virtual:cossack-routes';
type SaveInput = ApiRequest<'/api/items/[id]', 'POST'>;
type SaveResult = ApiResponse<'/api/items/[id]', 'POST'>;
```

To get the types from a handler directly, use `ApiInput`, `ApiRawInput` and `ApiOutput` from `@cossackframework/framework/api`.

## HTTP methods of a page

A page can answer plain form posts on its own URL with the methods `post()`, `put()`, `patch()` and `delete()`. See [Forms](./forms.md#your-own-handler).

## Rate Limiting

`RateLimit` answers `429 Too Many Requests` when a caller sends too many requests. See [Rate Limiting](./rate-limiting.md).

```typescript
import { RateLimit } from '@cossackframework/core';
import { defineApi } from '@cossackframework/framework/api';

// 3 requests per 10 seconds per caller.
export const GET = RateLimit({ window: 10_000, max: 3 }, defineApi({
  handler: ({ c }) => c.json([{ id: 1, name: 'Alice' }]),
}));
```
