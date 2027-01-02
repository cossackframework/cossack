---
name: setup-websocket
description: Set up real-time features in a Cossack page with SSE or Durable Objects (WebSocket). Use when the user asks for live updates, chat, streaming or multiplayer state.
disable-model-invocation: true
user-invocable: true
---

# Set up real-time features

Read `realtime.md` in `cossack-best-practices` for the rules and more examples.

This skill changes code and configuration in the project folder only. Do not deploy. If `cloudflare.config.ts` must change, show the user the change first, because it takes effect when they deploy.

## 1. Choose a transport

| Transport | Use |
|---|---|
| `sse` | Default choice: live counters, chat, streamed text, several tabs of one user |
| `websocket` | Two-way WebSocket, or state that many users share, such as a whiteboard |

## 2. Set it on the page

```typescript
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'sse' }) // or 'websocket'
export class LiveCounter extends Cossack {
    @State() count = 0;

    @Server()
    increment() { this.count++; } // sent to every connected browser

    render() {
        return html`<button @click=${this.increment}>${this.count}</button>`;
    }
}
```

With `websocket`, state is lost when the object is idle. If no database holds the data, add `stateful: true` (Cloudflare only).

## 3. Decide who shares the state

By default, `sse` has one state per user, and `websocket` has one per page and its route params. For a room or team, set `scope` and check membership in a middleware:

```typescript
@Page({
    transport: 'websocket',
    middlewares: [requireRoomMember],
    scope: (c) => `room:${c.req.param('roomId')}`,
})
```

The scope key does not check access. Check records in each `@Server` method too.

For state that several page files share, set the transport and `scope` on a layout or on an exported `@Component`.

## 4. Data from a database

If users may see different data, do not put it in shared `@State`. Broadcast an event, and let each browser load its own data:

```typescript
import { Cossack, Page, Server, ClientState, OnEvent } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';

@Page({ transport: 'websocket' })
export default class Tasks extends Cossack {
    @ClientState() tasks: Task[] = [];

    @Server()
    async loadTasks() { return await listTasks(this.user!.id); }

    @Server({ input: input.number({ integer: true }) })
    async deleteTask(id: number) {
        await removeTask(this.user!.id, id);
        this.broadcastEvent('tasks:changed');
    }

    async onMount() { this.tasks = await this.loadTasks(); }

    @OnEvent('tasks:changed')
    async onTasksChanged() { this.tasks = await this.loadTasks(); }
}
```

## 5. Check the Durable Objects

Generated apps have them, so usually there is nothing to change. On Cloudflare, `exports` in `cloudflare.config.ts` declares `SseDurableObject` for `sse`, or `AppDurableObject` for `websocket`, and `src/index.ts` exports the class. See "Cloudflare Durable Objects" in `realtime.md`. On Node, the state is in the memory of one process.

## 6. Verify

1. `cossack typecheck` passes.
2. Open the page in two browsers that share the scope. A change in one shows in the other.
3. A user outside the scope does not see the change and cannot call the actions.
