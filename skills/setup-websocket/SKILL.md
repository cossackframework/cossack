---
name: setup-websocket
description: Set up real-time features in a Cossack page with SSE or Durable Objects (WebSocket). Use when the user asks for live updates, chat, streaming or multiplayer state.
disable-model-invocation: true
user-invocable: true
---

# Set up real-time features

Read `realtime.md` in `cossack-best-practices` for the rules and more examples.

## 1. Choose a transport

| Transport | Use |
|---|---|
| `sse` | Default choice: live counters, chat, streamed text, several tabs of one user |
| `durable-object` | Two-way WebSocket, or state that many users share, such as a whiteboard |

## 2. Set it on the page

```typescript
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'sse' }) // or 'durable-object'
export class LiveCounter extends Cossack {
    @State() count = 0;

    @Server()
    increment() { this.count++; } // sent to every connected browser

    render() {
        return html`<button @click=${this.increment}>${this.count}</button>`;
    }
}
```

With `durable-object`, state is lost when the object is idle. If no database holds the data, add `stateful: true` (Cloudflare only).

## 3. Decide who shares the state

By default, `sse` has one state per user, and `durable-object` has one per page and its route params. For a room or team, set `scope` and check membership in a middleware:

```typescript
@Page({
    transport: 'durable-object',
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

@Page({ transport: 'durable-object' })
export class Tasks extends Cossack {
    @ClientState() tasks: Task[] = [];

    @Server()
    async loadTasks() { return await listTasks(this.user!.id); }

    @Server()
    async deleteTask(id: number) {
        await removeTask(this.user!.id, id);
        this.broadcastEvent('tasks:changed');
    }

    async onMount() { this.tasks = await this.loadTasks(); }

    @OnEvent('tasks:changed')
    async onTasksChanged() { this.tasks = await this.loadTasks(); }
}
```

## 5. Check the Cloudflare bindings

Generated apps have them. `wrangler.jsonc` needs:

- `COSSACK_SSE` with the class `SseDurableObject`, or `COSSACK_OBJECT` with the class `AppDurableObject`
- a migration that lists the class in `new_sqlite_classes`

`src/index.ts` must export the class. See "Cloudflare bindings" in `realtime.md`. Node needs no binding, but its state is in the memory of one process.

## 6. Verify

1. `cossack typecheck` passes.
2. Open the page in two browsers that share the scope. A change in one shows in the other.
3. A user outside the scope does not see the change and cannot call the actions.
