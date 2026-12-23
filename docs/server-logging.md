# Server failure events

When a request fails with an unexpected error, the framework logs one line without the error itself, so that private data stays out of the logs. In development, a second line, `[cossack] caused by:`, shows the error and its stack.

| Event | Source |
| --- | --- |
| `cossack.ssr.failure` | A page that fails while it loads or renders |
| `cossack.rpc.failure` | A server method |
| `cossack.api.failure` | A `defineApi` handler or class API method |
| `cossack.request.failure` | Middleware or configuration |
| `cossack.runtime.failure` | Work outside a request's answer, such as tasks and cleanup |

A line contains `event`, `requestId`, `route` (the route template, not the URL), `action`, `runtime`, `durationMs`, `stage`, and `code`. The response header `X-Cossack-Request-Id` has the same ID. Error pages can show it through [`this.boundary`](./errors-handling.md#what-the-page-is-told).

## A function for failures

To log more, or to send failures to another service, give `createApp` a function:

```ts
import { createApp, type ServerFailure } from '@cossackframework/framework/router';

const app = createApp({
  onServerFailure(failure: ServerFailure, error: unknown, c) {
    console.error(JSON.stringify({ event: 'app.failure', requestId: failure.requestId, route: failure.route,
      name: error instanceof Error ? error.name : 'unknown' }));
  },
});
```

- It runs for SSR, RPC, API, and request failures. It does not run for denials, validation errors, client-visible errors, cancelled calls, or an `HTTPException`.
- `failure` is the logged line, `error` is the thrown value, and `c` is the Hono context, which can be absent.
- It cannot change the response. Errors that it throws are ignored.
- It can return a promise. On Cloudflare the framework passes it to `waitUntil`.
- If you call `createApp` more than once in a process, the last function is used.

## Access logs

To log every request, copy `packages/framework/src/middlewares/logging.ts` to `src/middlewares/` and list it in `src/bootstrap/middlewares.ts`. It logs `cossack.request` with the route template and the method.

## Production server source maps

The Vite preset builds source maps for server code, in `dist/ssr` for Cloudflare and `dist/server` for Node. If `wrangler.jsonc` sets `upload_source_maps: true`, as generated projects do, Cloudflare shows TypeScript locations in [stack traces](https://developers.cloudflare.com/workers/observability/source-maps/). Do not put server maps in `dist/client`, because those files are public.
