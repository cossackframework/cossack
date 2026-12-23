---
title: "Development traces"
description: "Record navigations and server calls in the browser during development."
---

# Development traces

A trace records what the framework does in the browser: navigations, server method calls and their results. Use it to find out why a call failed or a page loaded twice. Traces work only in development.

1. Turn on the trace tools in `vite.config.ts`:

   ```ts
   cossackApp({ pages: { developmentTraces: true } })
   ```

2. Open the page and click **Record trace** at the bottom right.
3. Repeat the problem, and click **Stop trace**.
4. Click **Log snapshot** to print the trace in the console, or [read it from the CLI](#read-captures-from-cli-and-mcp).

A trace contains no arguments, return values, state values, method names or paths. See [DevTools](./dev-tools.md) for the other tools in the toolbar.

## Read captures from CLI and MCP

While you record, the browser saves the trace to the project about once per second:

```sh
pnpm exec cossack traces --json
pnpm exec cossack traces --session <capture-uuid> --json
```

The [MCP](./local-agent-tools.md) tool is `read_development_traces`. The trace is in `data.record.snapshot`, and `data.freshness.ageMs` is its age. The last 16 traces are kept in `.cossack/development-traces`. Do not commit this folder.

## Events

A snapshot has a list of events. Each one has a `kind`:

| Kind | Describes |
| --- | --- |
| `navigation` | A step of a navigation, with a `navigationId`. |
| `rpc` | A server method call of a component, as the browser sees it. |
| `service-rpc` | The same for a [service](./services.md) of a layout. |
| `server-rpc` | How the server handled an HTTP call. |
| `server-stream` | The end of a streamed result. |
| `server-socket` | How the server handled a WebSocket call. |
| `server-native` | The end of a native `Response` body. |

Events of the same call have the same `callId` and `requestId`. The phases of an `rpc` event are:

| Phase | Meaning |
| --- | --- |
| `start` | The call started. |
| `response` | The browser received an answer. |
| `state-reconciled` | The browser applied the new state. |
| `finish` | The call ended with `succeeded`, `failed`, `cancelled`, `timeout` or `disconnected`. |

A navigation ends with `completed`, `superseded`, `canceled`, `redirected` or `failed`.

If the buffer is full, the oldest events are dropped and counted. A `cancelled` or `timeout` result does not mean that the server stopped its work.

### Server dispatch evidence

`server-rpc` and `server-socket` events have four times from the server clock:

| Field | When |
| --- | --- |
| `receivedAt` | The server received the call. |
| `invokedAt` | The method started. `null` if the call was refused before that. |
| `returnedAt` | The method returned. `null` if it threw an error. |
| `respondedAt` | The server sent the response. |

Do not compare these times with `timestamp`, which uses the browser clock.

## Record from code

```ts
import { startDevelopmentTrace } from '@cossackframework/core/devtools';

if (import.meta.env.DEV) {
  const session = startDevelopmentTrace({ capacity: 512 });
  // Do the interaction that you want to inspect.
  console.log(session.snapshot());
  session.stop();
}
```

`capacity` is the number of events to keep (default: 512, at most 2,048). A new trace stops the previous one.

`session.snapshot().components` lists up to 64 components with their lifecycle phase, state field names, resources, services and connections. To see the values of state fields, name them:

```ts
const selected = session.inspect(component, { state: ['count', 'draft'] });
```

Values with names that look secret are hidden, but this does not find every secret. Look at the output before you share it.

## Install the inspector in a custom client entry

```ts
if (import.meta.env.DEV) {
  const { enableDevTools } = await import('@cossackframework/framework/client/devtools');
  const inspector = enableDevTools();
  import.meta.hot?.dispose(() => inspector?.dispose());
}
```

The returned object has `startCapture`, `stopCapture`, `snapshot`, `inspect(file, options)` and `dispose`. `registerDevToolsInstance(file, instance)` makes an instance available to the inspector and returns a function that removes it.
