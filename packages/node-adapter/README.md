# Cossack Node Adapter

Runs Cossack applications on Node.js: HTTP requests, WebSockets, static files and email.

```ts
import { createApp } from '@cossackframework/framework/router';
import { createNodeAdapter, nodeApplication } from '@cossackframework/node-adapter';
import { App } from './App';
import { template } from './root';

export const runtime = createNodeAdapter();
const frameworkApp = createApp({
  AppComponent: App,
  htmlTemplate: template,
  runtimeAdapter: runtime,
});

export const { app, createEnv, env } = await nodeApplication({
  runtime,
  fetch: frameworkApp.fetch,
  entry: import.meta.url,
  dev: import.meta.env?.DEV,
});
```

This is the `src/index.ts` of a generated project. `node dist/server/index.js`
starts the server on `PORT` (default 3000).

## Exports

| Export | Purpose |
| --- | --- |
| `nodeApplication` | The complete server: static files, bindings, WebSockets and shutdown. `bindings(variables)` adds your own bindings. |
| `createNodeAdapter` | The runtime adapter for `createApp`. It handles WebSocket upgrades. |
| `serveStatic` | Hono middleware that serves files with `ETag`, `Last-Modified` and single-range requests. `prefix` matches whole path segments: `/assets` does not match `/assets-x`. |
| `createStaticAssets` | An `ASSETS` binding on top of `serveStatic`. |
| `createNodeEmailSender` | An `EMAIL` binding over SMTP. |
| `installNodeShutdown` | Drains the server on SIGTERM and SIGINT. `timeoutMs` defaults to 10 seconds. |
| `cossackNode` from `/vite` | The Vite development server. |

## Email

`await binding('EMAIL').send({ to, from, subject, html, text })` works on both
runtimes. On Cloudflare, declare the binding in `cloudflare.config.ts`:

```ts
env: {
  EMAIL: bindings.sendEmail(),
},
```

On Node.js, `nodeApplication` creates the binding when `SMTP_HOST` is set:

| Variable | Description | Default |
| --- | --- | --- |
| `SMTP_HOST` | SMTP server host | |
| `SMTP_PORT` | SMTP server port | `587` |
| `SMTP_SECURE` | `true` or `false`: TLS from the start of the connection | `true` on port 465, otherwise `false` |
| `SMTP_USER` | Username, required with `SMTP_HOST` | |
| `SMTP_PASS` | Password, required with `SMTP_HOST` | |
| `MAIL_FROM` | Sender when a message has no `from` | `no-reply@example.com` |

## WebSockets

`runtime.attach(server, fetch)` handles the upgrade requests. They pass through
the same authentication, origin check and scope authorization as HTTP requests.
`nodeApplication` calls it for you.

`createNodeAdapter` accepts these options:

| Option | Default | Description |
| --- | --- | --- |
| `maxInstances` | 512 | Maximum number of live component instances |
| `idleTimeoutMs` | 15 minutes | Time before an idle instance is removed |
| `maxPayload` | 1 MiB | Largest WebSocket message. A larger one closes the socket with code 1009. |
| `destroyUnmatchedUpgrades` | when no other listener exists | Reject upgrades on other paths |

Component state is in the memory of one process. If you embed the adapter in your
own server, call `await runtime.dispose()` before you close the server.

The adapter does not trust forwarded scheme headers. Behind a proxy, configure
the allowed origins in the application.

## Vite development HTTP server

The `cossackApp()` preset adds `cossackNode()` in a Node.js project. It serves the
exported `app` of `/src/index.ts`, calls `createEnv` with the values of the
environment files and the process, and reloads the server when you edit its source.
A reload closes the WebSockets, so clients reconnect with new state.

```ts
import { cossackNode } from '@cossackframework/node-adapter/vite';

cossackNode({ entry: '/src/custom.ts', shutdownTimeoutMs: 2000 });
```

`shutdownTimeoutMs` (default 5000) limits the cleanup when Vite closes. The plugin
does nothing in Vite's `middlewareMode`.
