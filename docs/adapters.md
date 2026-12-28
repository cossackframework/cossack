---
title: "Server Adapters"
description: "Run a Cossack application on Cloudflare Workers (the default) or on Node.js."
---

# Server Adapters

A Cossack application runs on Cloudflare Workers by default. To run it on another server runtime, pass an adapter to `createApp({ runtimeAdapter })`. Cossack includes an adapter for Node.js 22 or later.

| | Cloudflare Workers | Node.js |
| --- | --- | --- |
| WebSocket pages | One Durable Object per page instance or [scope key](./websockets.md#scope--controlling-which-durable-object-instance-a-page-connects-to) | One in-memory instance per page instance or scope key |
| SSE | `SseDurableObject` (Durable Object) | In the server process |
| `stateful: true` pages | Durable Object storage | Not supported: requests fail with an error |
| Other pages | State is in memory until Cloudflare removes the idle object. Then `init()` runs again | State is in memory until the process restarts |
| Several processes | Shared through Durable Objects | Not shared, see below |

On Node, realtime pages (`websocket`, `sse`) are made for one process. With several processes, users in different processes do not see each other's changes, also with sticky sessions. Use Cloudflare for realtime state that must be shared by many servers. Pages with the `http` transport work with any number of processes.

`cossack create --adapter <cloudflare|node>` generates the entry file for the runtime.

## Cloudflare Workers

`src/index.ts` exports the Worker and the Durable Object classes that `cloudflare.config.ts` binds:

```typescript
import { createApp } from '@cossackframework/framework/router';
import { AppDurableObject } from '@cossackframework/framework/DurableObject';
import { SseDurableObject } from '@cossackframework/framework/SseDurableObject';
import { App } from './App';
import { template } from './root';

const app = createApp({ AppComponent: App, htmlTemplate: template });

export { AppDurableObject, SseDurableObject };
export default {
  fetch: app.fetch,
};
```

## Node.js

`vite build` writes the browser code to `dist/client` and the server to `dist/server`. The server output contains Hono, the `@hono/*` packages and the Cossack packages. Other packages, such as database drivers, load from `node_modules`. `nodeApplication()` serves this output, creates the bindings from the environment variables, and starts the server when you run `node dist/server/index.js`:

```typescript
import { createApp } from '@cossackframework/framework/router';
import { createNodeAdapter, nodeApplication } from '@cossackframework/node-adapter';
import { App } from './App';
import { template } from './root';

export const runtime = createNodeAdapter();
const frameworkApp = createApp({ AppComponent: App, htmlTemplate: template, runtimeAdapter: runtime });
export const { app, createEnv, env } = await nodeApplication({
  runtime, fetch: frameworkApp.fetch, entry: import.meta.url, dev: import.meta.env?.DEV,
});
```

The server listens on `PORT` (default: 3000). If you set `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS`, the bindings include an `EMAIL` sender. `nodeApplication()` also accepts `bindings(variables)`, which returns more bindings, and `started(env)`, which runs when the server listens.

The server compresses HTML, scripts, styles and JSON with Brotli or gzip. It leaves event streams, images and answers with `Cache-Control: no-transform` as they are. If a proxy in front of the server compresses, pass `compress: false`.

### Adapter options

`createNodeAdapter(options)` accepts:

| Option | Default | Description |
| --- | --- | --- |
| `maxInstances` | `512` | Largest number of component instances in the process. |
| `idleTimeoutMs` | 15 minutes | Time after the last client disconnects before an instance can be removed. |
| `maxPayload` | 1 MiB | Largest WebSocket message in bytes. A larger message closes the socket with code 1009. |
| `destroyUnmatchedUpgrades` | automatic | What to do with an upgrade request outside `/ws/`. `true` answers 404. `false` leaves the request to your own listener, which must then end the socket. By default, the adapter answers 404 only if the server has no other `upgrade` listener. |

### Use your own server

To embed the application, attach the runtime to your server with the same `fetch` handler that serves HTTP. WebSocket upgrades then pass through your middleware and authorization.

```typescript
import { serve } from '@hono/node-server';
import { createNodeAdapter, installNodeShutdown } from '@cossackframework/node-adapter';

const runtime = createNodeAdapter();
const app = createApp({ AppComponent: App, htmlTemplate: template, runtimeAdapter: runtime });
const env = { ...process.env };
const fetch = (request: Request) => app.fetch(request, env);

const server = serve({ fetch, port: Number(process.env.PORT) || 3000 });
runtime.attach(server, fetch);
installNodeShutdown(server, { dispose: () => runtime.dispose() });
```

`installNodeShutdown` closes the server and the runtime on SIGTERM and SIGINT. It waits up to `timeoutMs` (default: 10 seconds). Without it, call `await runtime.dispose()` before you close the server.

### Reverse proxies

If a proxy ends HTTPS in front of the Node server, set the public origin:

```typescript
createApp({ allowedOrigins: ['https://your-public-host'] });
```

Without it, sign-in can work, but server methods, uploads, WebSocket and SSE answer 403, because the framework does not trust forwarded headers.

### Vite options

`cossackApp()` adds the Node development server to a Node project. Pass its options as `cossackApp({ node: { ... } })`.

## Node static files

`nodeApplication()` serves the hashed build output in `/assets/` directly, without middleware. All other files from `public/` pass through your global and page middleware first. See [Static assets and authentication](./deployment.md#static-assets-and-authentication).

`/assets/` is reserved, so the build fails if `public/assets/` or a route below `/assets` exists. Node does not read `public/_headers`. Set headers for `public/` files in middleware.

To serve another directory, use `serveStatic` from `@cossackframework/node-adapter`:

| Option | Default | Description |
| --- | --- | --- |
| `root` | required | Directory to serve. Files outside it, also through symlinks, are refused. |
| `prefix` | `/` | URL path prefix. |
| `index` | `true` | Serve `index.html` for a directory. |
| `cacheControl` | none | `Cache-Control` value, or a function `(filePath, urlPath) => string \| undefined`. |

It streams files and supports `ETag`, `Last-Modified` and single `Range` requests. Only trusted processes must be able to write to the directory.
