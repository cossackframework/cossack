# SSE Transport

User guide: [SSE](../docs/sse.md). A page with `transport: 'sse'` sends actions as ordinary `/crpc` or `/upload` calls and receives state over `/sse/:componentRouteId`.

## Backends

| Runtime | Backend |
| --- | --- |
| Cloudflare with `SseDurableObject` in `exports`, or a `COSSACK_SSE` binding | `SseDurableObject` |
| Node | in-memory store in `packages/framework/src/transports/sse.ts` |
| Cloudflare without it | none: `COSSACK_SSE_BINDING_MISSING` (500), and flash cookies cannot be read or written |

Process memory must never become the Cloudflare fallback, because isolates do not share it. The router puts `ctx.exports.SseDurableObject` in `env.COSSACK_SSE`, and `ctx.exports.AppDurableObject` in `env.COSSACK_OBJECT`, unless a binding is there. This gives each preview its own objects. A binding in `env` always opens the objects of the deployed Worker.

`packages/framework/src/SseDurableObject.ts` is the only SSE module that imports `cloudflare:workers`. The router and `transports/sse.ts` use the binding's shape, so Node and browser graphs stay clean. The Worker entry must export the class, with `exports.durableObject({ storage: 'sqlite' })` in `cloudflare.config.ts`.

## The coordinator

There is one object per scope, named `JSON.stringify([componentRouteId, scopeKey])`. SQLite holds one `snapshot` row (state and cursor) and an `events` log of at most 128 rows and 1 MiB.

| Method | Behavior |
| --- | --- |
| `initialize(state)` | Inserts the first snapshot. Later calls do not change it. |
| `currentState()` | The snapshot, or `null`. |
| `updates(after, waitMs?, waiterId?)` | Events after a cursor, and `resync` when the cursor is ahead or pruned. With `waitMs` it waits for the next event, at most 25 s. At most 2,048 waiters. |
| `cancelWait(waiterId)` | Ends a wait when its subscriber leaves. |
| `publish(state, requestId?)` | Replaces the snapshot and appends a `state-update`. |
| `broadcast(event, data)` | Appends an event and leaves the snapshot. |
| `execute(action, operationId, abort)` | Runs one action at a time for the scope. |
| `cancel(operationId)` | Removes a queued action, or aborts the running one. |
| `claimFlash(nonce, expiresAt)` | One-time claim of a flash cookie, in its own object `cossack.flash.v1:<nonce>`. |

### Actions

- The action runs in the calling Worker through an RPC callback with its own ALS snapshot, so its request, config, ORM and auth scopes stay active.
- The slot is held until the response body ends, fails or is cancelled. At most 32 actions can be pending. More get 429 `COSSACK_SSE_BUSY`.
- A queued action whose caller left never runs. One that started may finish. Actions are never replayed.
- An RPC stream is sent on frame by frame, and each frame's page state is published. A response marked `X-Cossack-Rpc-Response: native` is opaque. Check the marker before the MIME type.
- If the object restarts during an action, that response breaks. The snapshot and the log survive.

## Shared state

- The scope's state is the page's public state. The first SSR creates it. Later SSR and every action read it from the snapshot, so an old tab cannot overwrite it.
- Children and services that are not part of the page's state stay local to the request. A call to a child returns the child's `state` to its caller and the page's `scopeState` to the coordinator.

## Subscription

The endpoint checks the route params, runs the guards, computes the scope itself (another `scopeKey` gets 403) and then:

1. Takes the cursor from `Last-Event-ID` or `cursor`. An invalid one gets 400.
2. Creates a missing scope from a fresh component with `skipInit: true`.
3. Sends the events after the cursor, then the snapshot, then `connected`. The snapshot is last because its ID also acknowledges every earlier event.
4. Sends one frame per read of the client. When there is nothing to send, it waits in `updates()` until the next heartbeat (15 s). An empty early answer backs off up to 1 s.
5. Sends a new snapshot when the cursor's history is gone.

## Live subscription authorization

An open stream is authorized again for each batch of events, for each heartbeat, and when a batch is still being read after 5 s. Each check builds a fresh request scope without credential headers, runs the global and route guards, and requires the same owner and scope. After a revocation, frames of a batch that was already authorized can still arrive.

`packages/framework/src/realtime-context.ts` owns the protocol. Auth supplies `realtime: { key, capture, validate }`. The dashboard's provider stores `{ reference, fingerprint }`: the session's public ID and a SHA-256 of its token. The bearer token is never stored, and nothing of this reaches the browser or the coordinator.

A denial sends the fixed `authorization-error` event and closes. The client then stops reconnecting until the page reloads. An authenticated app without this provider gets 409 when it subscribes.

## Order of updates

`_cossack_request_id` ties a published state to the call that made it. Event IDs order snapshots. Ordinary replies carry the cursor in `X-Cossack-SSE-Cursor` and stream frames in `_cossack_sse_cursor`. An older reply confirms its own optimistic change and does not replace newer state. The cursor never applies to a child's local state.

## Node

- The store holds 500 entries (LRU) and never evicts one with an open connection. An entry without a connection expires after 60 s.
- Each SSR replaces the entry, and `/crpc` uses the state the client sent, because there is no shared snapshot. State is lost on restart and not shared between processes.
- A copied flash cookie can be read again until it expires.

