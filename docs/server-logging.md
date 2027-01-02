# Server failure events

When a request fails with an unexpected error, the framework logs one line. The line has the class and the stack of the error, but not its message, because a message can hold private data. In development, a second line, `[cossack] caused by:`, shows the whole error.

| Event | Source |
| --- | --- |
| `cossack.ssr.failure` | A page that fails while it loads or renders |
| `cossack.rpc.failure` | A server method |
| `cossack.api.failure` | A `defineApi` handler, or a method such as `post()` of a page |
| `cossack.request.failure` | Middleware or configuration |
| `cossack.runtime.failure` | Work outside a request's answer, such as tasks and cleanup |

A line contains `event`, `requestId`, `route` (the route template, not the URL), `action`, `runtime`, `durationMs`, `stage`, and `code`. If an error caused the failure, the line also contains `error`, and `causes` for up to three nested `cause` values:

```json
{
  "event": "cossack.rpc.failure",
  "action": "save",
  "code": "COSSACK_RPC_INTERNAL_ERROR",
  "error": { "name": "OrderError", "code": "STOCK_EMPTY", "stack": "at Shop.save (/app/dist/server/index.js:120:11)\nat ..." },
  "causes": [{ "name": "TypeError", "stack": "at reserve (/app/dist/server/index.js:98:7)\nat ..." }]
}
```

| Field | Value |
| --- | --- |
| `name` | The class of the error. For a thrown value that is not an object, its type, such as `string` |
| `code` | The `code` of the error, if it has 3 to 64 capital letters, digits and `_`, and starts with a letter |
| `setting` | The name of the missing variable or binding, for `COSSACK_ENV_MISSING` and `COSSACK_BINDING_MISSING` |
| `stack` | At most 10 `at` lines, without query strings. It is absent if the message changed after the stack was written |

The response header `X-Cossack-Request-Id` has the same ID. Error pages can show it through [`this.boundary`](./errors-handling.md#what-the-page-is-told).

## A function for failures

To log more, or to send failures to another service, give `createApp` a function:

```ts
import { createApp, type ServerFailure } from '@cossackframework/framework/router';

const app = createApp({
  onServerFailure(failure: ServerFailure, error: unknown, c) {
    console.error(JSON.stringify({ event: 'app.failure', requestId: failure.requestId, route: failure.route,
      message: error instanceof Error ? error.message : String(error) }));
  },
});
```

- It runs for SSR, RPC, API, and request failures. It does not run for denials, validation errors, client-visible errors, cancelled calls, or an `HTTPException`.
- `failure` is the logged line, `error` is the thrown value, and `c` is the Hono context, which can be absent.
- The message of an error can hold private data. Log it only in a place that may hold such data.
- It cannot change the response. Errors that it throws are ignored.
- It can return a promise. On Cloudflare the framework passes it to `waitUntil`.
- If you call `createApp` more than once in a process, the last function is used.

## Access logs

To log every request, copy `packages/framework/src/middlewares/logging.ts` to `src/middlewares/` and list it in `src/bootstrap/middlewares.ts`. It logs `cossack.request` with the route template and the method.

## Production server source maps

The Vite preset builds source maps for server code, and the deployment uploads them to Cloudflare, which then shows TypeScript locations in [stack traces](https://developers.cloudflare.com/workers/observability/source-maps/). On Node, they are in `dist/server`. Do not put server maps in the client files, because those are public.
