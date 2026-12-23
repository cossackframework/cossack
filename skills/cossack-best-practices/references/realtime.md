# Real-time state

Do not open WebSockets or event streams by hand. Set a transport on `@Page`:

| Transport | Use | On Cloudflare | On Node |
|---|---|---|---|
| `http` (default) | No live updates | | |
| `sse` | The server pushes state. Actions use POST | `COSSACK_SSE` Durable Object | Memory of one process |
| `durable-object` | Two-way WebSocket, or state shared by many users | `COSSACK_OBJECT` Durable Object | Memory of one process |

Start with `sse`. The page code is the same for both:

```typescript
@Page({ transport: 'sse' })
export class LiveCounter extends Cossack {
    @State() count = 0;

    @Server()
    increment() { this.count++; } // sent to every connected browser

    render() { return html`<button @click=${this.increment}>${this.count}</button>`; }
}
```

## Scope: who shares the state

| Transport | Default |
|---|---|
| `sse` | One state per user. All guests share one |
| `durable-object` | One instance per page and its route params |

`scope` returns another key:

```typescript
@Page({
    transport: 'durable-object',
    middlewares: [requireRoomMember],
    scope: (c) => `room:${c.req.param('roomId')}`,
})
```

- Everyone with the same key sees the whole `@State`. Do not put private data of one user in it.
- The key does not check access. Check membership in a middleware, and check records in each `@Server` method.
- Never use `user:${c.get('user')?.id}`. It puts all guests in `user:undefined`. Throw for guests.
- With `durable-object`, use only route params and the user. The query string is not available.

## `stateful`

A Durable Object forgets its state when it is idle, and then runs `init()` again. If no database holds the data, add `stateful: true` to save it. Node does not support this.

## Share state across page files

Two page files never share an instance. Use a layout, or a component that any page can embed:

```typescript
import { ResourceAuthorizationError } from '@cossackframework/auth';

const perUser = (c: Context) => {
    const user = c.get('user');
    if (!user) throw new ResourceAuthorizationError('COSSACK_AUTH_UNAUTHENTICATED');
    return `user:${user.id}`;
};

// src/pages/layout.ts
@Page({ transport: 'durable-object', scope: perUser })
export default class RootLayout extends Cossack { /* @State() unread = 0; ... */ }

// src/components/CartBadge.ts
@Component({ transport: 'durable-object', scope: perUser })
export class CartBadge extends Cossack { /* @State() count = 0; ... */ }
```

For a real-time component:

- Export it from a file under `src/`, with a literal options object and a `scope`. Otherwise the build fails.
- Render it during SSR. If it first appears in the browser, it stays offline.
- Its server instance has no props and no services of the layout.
- Put its access rule in `scope`, `middlewares` and each `@Server` method. The client chooses the page, so the guards of the page are not enough.

## Data that differs per user

Broadcast an event, and let each browser load its own data:

```typescript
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

## Streams

A `@Server()` method can be an `async *` generator. Its state changes reach the browser after each `yield`:

```typescript
@Server()
async *answer(prompt: string) {
    for await (const word of generateWords(prompt)) {
        this.text += word;
        yield word;
    }
}
```

## Cloudflare bindings

Generated apps have them. Repeat them in each named Wrangler environment.

```jsonc
{
  "durable_objects": {
    "bindings": [
      { "name": "COSSACK_SSE", "class_name": "SseDurableObject" },
      { "name": "COSSACK_OBJECT", "class_name": "AppDurableObject" }
    ]
  },
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["SseDurableObject"] },
    { "tag": "realtime-v1", "new_sqlite_classes": ["AppDurableObject"] }
  ]
}
```

```typescript
// src/index.ts
export { SseDurableObject } from '@cossackframework/framework/SseDurableObject';
export { AppDurableObject } from '@cossackframework/framework/DurableObject';
```

`this.realtime.websocket.state` is `connecting`, `open`, `reconnecting` or `closed`. See `docs/sse.md` and `docs/websockets.md`.
