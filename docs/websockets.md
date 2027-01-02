---
title: "States with Websockets"
description: "Share live state between browsers over WebSockets."
---

# States with Websockets

With `transport: 'websocket'`, a page has a live instance on the server, and every connected browser gets its state changes over a WebSocket. For updates in one direction only, [SSE](./sse.md) is simpler.

```typescript
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'websocket' })
export default class Counter extends Cossack {
    @State()
    private count: number = 0;

    @Server()
    private increment() {
        this.count++;
    }

    protected render() {
        return html`
            <p>Count: ${this.count}</p>
            <button @click=${this.increment}>Increment</button>
        `;
    }
}
```

On Cloudflare the instance is a Durable Object. On Node it lives in the memory of one process.

## Cloudflare setup

Generated applications already have this. In another application, declare the class and export it:

```ts
// cloudflare.config.ts
exports: {
  AppDurableObject: exports.durableObject({ storage: 'sqlite' }),
},
```

```typescript
// src/index.ts
import { AppDurableObject } from '@cossackframework/framework/DurableObject';
export { AppDurableObject };
```

## Stateless vs Stateful Durable Objects

By default, state is only in memory. Cloudflare removes an idle object from memory after about ten seconds and keeps its connections open. The next call then starts the component again: `init()` runs and the state has its initial values. Use this when a database holds the data.

With `stateful: true`, the state is saved in the Durable Object's storage. Use this when there is no database. Node does not support it.

```typescript
@Page({ transport: 'websocket', stateful: true })
```

### Change saved state

A deployment keeps the saved state. A new `@State` field gets its default value, so adding one needs no work. If you rename a field or change its type, raise `stateVersion`, and write `migrateState`:

```typescript
@Page({
    transport: 'websocket',
    stateful: true,
    stateVersion: 2, // the default is 1
    migrateState: (state, savedVersion) => ({ ...state, items: String(state.list).split(',') }),
})
```

- `migrateState` gets the saved `@State` fields and the version that saved them. It runs once for each object, before the page uses the state.
- Without `migrateState`, or if it returns nothing, the saved state is deleted and the page starts again with `init()`.
- If it throws, the page does not start and the saved state stays.
- After a rollback, `savedVersion` is higher than `stateVersion`.

## Scope : controlling which Durable Object instance a page connects to

By default, each page and its route params have one instance: `/room/1` and `/room/1?tab=chat` share it, and `/room/2` has another one. `scope` returns a key that replaces the route params:

```typescript
@Page({
    transport: 'websocket',
    middlewares: [requireRoomMember],
    scope: (c) => `room:${c.req.param('roomId')}`,
})
```

- Everyone with the same key shares the instance and receives its whole `@State`. Do not put private data of one user in a shared instance.
- The key does not give or limit access. A route param comes from the client, so check membership in a middleware, and check access to records in each `@Server` method.
- The function runs again for the connection and for each action. Use only route params and the user, not `c.req.query()`, because the query string is not available there.
- It must return a string that is not empty. Otherwise the connection is rejected.
- The browser cannot choose another instance.

## Share real-time state across pages with scope

To share state between all pages and tabs of one user, use the user ID as the key. Throw for guests, because a key such as `user:undefined` puts all guests in one instance:

```typescript
// src/realtime.ts
import type { Context } from 'hono';
import { ResourceAuthorizationError } from '@cossackframework/auth';

// One instance per signed-in user. Never fall back to a shared key.
export const perUser = (c: Context) => {
    const user = c.get('user');
    if (!user) throw new ResourceAuthorizationError('COSSACK_AUTH_UNAUTHENTICATED');
    return `user:${user.id}`;
};
```

With this scope, `/inbox/work` and `/inbox/home` of the page `src/pages/inbox/[folder]/index.ts` share one instance per user. Two different page files never share an instance, even with the same key.

## Share live state across page files

| Live state for | Use |
| :--- | :--- |
| All pages of the application or of a section | A realtime layout |
| A widget on any page, such as a cart badge | A realtime component |
| One page file and its URLs | A page with `scope` |

Each one has its own instance and its own connection.

### Realtime layout

```typescript
// src/pages/layout.ts
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { perUser } from '../realtime';

@Page({ transport: 'websocket', scope: perUser })
export default class RootLayout extends Cossack {
    @State() unread = 0;

    @Server()
    markAllRead() {
        this.unread = 0;
    }

    render() {
        return html`
            <header>
                <button @click=${this.markAllRead}>${this.unread} unread</button>
            </header>
            ${this.children}
        `;
    }
}
```

Every page below the layout shows the same `unread` value, and the connection stays open during navigation. Without `scope`, the instance depends on the route params of the layout's own directory. A root layout without `scope` has one instance for all visitors.

If `scope` throws for a guest, the page still renders, but the layout has no connection. To block guests, add a guard such as `guard.requireUser` from [authorization](./authorization.md).

### Realtime component

```typescript
// src/components/CartBadge.ts
import { Component, Cossack, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { perUser } from '../realtime';

@Component({ transport: 'websocket', scope: perUser })
export class CartBadge extends Cossack {
    @State() count = 0;

    @Server()
    add() {
        this.count++;
    }

    render() {
        return html`<button @click=${this.add}>Cart (${this.count})</button>`;
    }
}
```

- `scope` is required, and the class must be exported from a file under `src/`. Write the options as a literal object. Otherwise the build fails.
- The server instance has no `props` and cannot inject services of a layout.
- The component must be part of the server-rendered page. If it first appears in the browser, it stays offline.

A child component without `transport` uses the instance and connection of its parent. Set `transport: 'http'` to use HTTP instead.

Pages rendered with SSG have no live connections.

### Authorization of realtime layouts and components

The server checks these when the connection opens, and again before each action and each update:

- For a layout: the global middleware, the guards of the layouts above it, its own guards, and `scope`.
- For a component: the guards of the page it is on, its own `middlewares`, and `scope`.

A client can choose any page that it may open, so do not rely on the guards of the page for a component. Put the rule in the component's `scope` or `middlewares`, and in each `@Server` method.

## Calling actions over WebSockets

`await this.myAction(...)` returns the result, and generator methods stream with `for await`, as on [HTTP and SSE pages](./rpc.md). Actions of one instance run one at a time.

| `RpcError` code | Cause |
| --- | --- |
| `COSSACK_RPC_CLIENT_ERROR` | An error with a message for the user. |
| `COSSACK_RPC_INTERNAL_ERROR` | Another error. The message is hidden. |
| `COSSACK_RPC_FORBIDDEN` | The action is not allowed. |
| `COSSACK_RPC_CANCELLED` | You called `call.cancel()`. |
| `COSSACK_RPC_TIMEOUT` | The call took longer than `@Server({ timeout: ms })`. |
| `COSSACK_RPC_TRANSPORT_CLOSED` | The connection closed during the call. |

After the last three errors, the server may still have finished the action. Calls are never retried automatically. See [Handle an uncertain result](./optimistic.md#handle-an-uncertain-result).

### Connection status

The browser reconnects automatically, after 0.5 to 30 seconds. `this.realtime.websocket` shows the status:

```typescript
render() {
    const status = this.realtime.websocket;
    return html`<span class=${status.state}>${status.state}</span>`; // connecting | open | reconnecting | closed
}
```

It has the same [fields as SSE](./sse.md#connection-status-and-recovery).

## Action identity and request context

`this.user` and `this.c.get('user')` in an action are the user of the connection that called it. They are `undefined` for a guest. Never take the user from an argument, because arguments come from the client.

On Cloudflare, `this.c` has the URL, route params, and headers of the connection, but not cookies, authorization headers, or values that other middleware set. If this data is too large, the connection fails with `COSSACK_WS_CONTEXT_TOO_LARGE` (413).

The connection must come from an allowed origin.

## Reload data with events

If users may see different data, do not put it in shared state. Broadcast an event instead, and let each browser load its own data:

```typescript
import { Cossack, Page, Server, ClientState, OnEvent } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';

@Page({ transport: 'websocket' })
export default class Tasks extends Cossack {
    @ClientState() tasks: Task[] = [];

    @Server()
    async loadTasks() {
        return await listTasks(this.user!.id);
    }

    @Server({ input: input.number({ integer: true, min: 1 }) })
    async deleteTask(taskId: number) {
        await removeTask(this.user!.id, taskId);
        this.broadcastEvent('tasks:changed');
    }

    async onMount() {
        this.tasks = await this.loadTasks();
    }

    @OnEvent('tasks:changed')
    async onTasksChanged() {
        this.tasks = await this.loadTasks();
    }
}
```

A child component uses the connection of its page. While the page renders for the first time, no browser is connected yet, so nothing is sent.

`broadcastEvent()` throws `COSSACK_BROADCAST_UNAVAILABLE` if the page has no `websocket` or `sse` transport.

## Channels

`@State` and `@Server` accept a `channel` name to group fields and methods. Each name must be listed in `@Page({ channels: [...] })`, or the component fails to start. The default is `global`. Channels do not change what is sent: an update always contains only the fields that changed, on one connection.
