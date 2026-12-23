---
title: "Optimistic UI Updates"
description: "Show the expected result of an action before the server answers, and handle failures."
---

# Optimistic UI Updates

A method with `@Optimistic('actionName')` runs in the browser when the action starts. It shows the expected result at once. When the server answers, its values replace the preview. If the action fails, Cossack removes the preview.

```ts
import { Cossack, State, ClientState, Optimistic, Server, Client, input } from '@cossackframework/core';

class Counter extends Cossack {
    @State() count = 0;
    @ClientState() error = '';

    @Optimistic('save')
    preview(value: { count: number }) {
        this.count = value.count;
    }

    @Server({ input: input.object({ count: input.number({ min: 0 }) }) })
    save(value: { count: number }) {
        this.count = value.count;
        return this.count;
    }

    @Client()
    async increase() {
        try {
            await this.save({ count: this.count + 1 });
            this.error = '';
        } catch {
            this.error = 'The result could not be confirmed.';
        }
    }
}
```

The preview can change `@State`, `@Store`, `@ClientState` and `@ClientStore` fields. It must be synchronous. Do not fetch, navigate or call server methods in it. The server never sees the preview, so it must still validate and save the change.

## Several calls at the same time

If two calls can overlap, describe the change as an operation. When one call fails, only its own change is removed.

```ts
import { Cossack, ClientState, ClientStore, Optimistic, Server, input, optimistic } from '@cossackframework/core';

export class Editor extends Cossack {
    @ClientState() accepted = 0;
    @ClientStore() items: { id: number; label: string }[] = [];

    @Optimistic('save')
    preview(value: { id: number; label: string }) {
        const edits = optimistic<Editor>(this);
        edits.increment('accepted', 1);
        edits.append('items', value);
    }

    @Server({ input: input.object({ id: input.number({ min: 0 }), label: input.string() }) })
    save(value: { id: number; label: string }) {
        return value.id;
    }
}
```

| Operation | Behavior |
| --- | --- |
| `increment(field, amount)` | Adds a number |
| `append(field, item)` | Adds an item to an array |
| `remove(field, item)` | Removes the first equal item |

- Items must be plain data.
- Do not use an operation and an assignment on the same field in one preview. That fails with `OptimisticEditError`.
- A plain assignment owns the whole field, also for a nested change in a store.
- If the user edits the field during the call, the edit of the user stays. Keep drafts in `@ClientState` or `@ClientStore`, because a later server value replaces public state.

## Handle an uncertain result

A validation or permission error means that the server did not run the action. After errors such as these, the server may have saved the change:

- `COSSACK_RPC_NETWORK_FAILED`
- `COSSACK_RPC_TRANSPORT_CLOSED`
- `COSSACK_RPC_TIMEOUT`
- `COSSACK_RPC_CANCELLED`

Do not repeat the action automatically. Read the data again with `reconcile$(error, 'resourceName')`, which loads a [`server$` resource](./server-functions.md) after an uncertain error:

```ts
import { Cossack, Client, ClientState, Optimistic, Server, server$ } from '@cossackframework/core';

interface CounterStore {
    read(): Promise<{ count: number }>;
    increment(): Promise<void>;
}
interface Env { COUNTER: CounterStore }

export class DurableCounter extends Cossack<Env, { Resources: 'counter' }> {
    counter = server$(async () => this.env.COUNTER.read(), { initial: { count: 0 } });
    @ClientState() previewCount = 0;
    @ClientState() error = '';

    @Optimistic('increment')
    preview() { this.previewCount = this.counter.count + 1; }

    @Server()
    async increment() { await this.env.COUNTER.increment(); }

    @Client()
    async increase() {
        try {
            await this.increment();
            await this.refresh$('counter');
        } catch (failure) {
            this.error = failure instanceof Error ? failure.message : 'The result is unknown.';
            const result = await this.reconcile$(failure, 'counter');
            if (result.state === 'failed') this.error = 'Read failed. Refresh when the connection is available.';
        }
    }
}
```

| `result.state` | Meaning |
| --- | --- |
| `not-needed` | The error was not uncertain, so nothing was read |
| `recovered` | The resource is loaded again |
| `failed` | The read failed. `result.error` has the reason |
| `superseded` | Another refresh replaced this one |
| `disposed` | The component is gone |

A second `reconcile$` with the same error returns the same result. To try again, call `refresh$`. `isUncertainRpcError(error)` runs the same test on an error. If your own code throws after it saved something, call `refresh$` yourself.

## Cancel a stream

For a generator action, keep the call with `rpc$(this.method(...))` and call `cancel()` on it. Cancel removes the preview that the server did not confirm yet. It does not undo what the server already saved. See [Server calls](./rpc.md).

A complete example with a stream, a preview, cancel and recovery is in [optimistic-stream.ts](./examples/optimistic-stream.ts) and [optimistic-stream.server.ts](./examples/optimistic-stream.server.ts). It needs the `auth` and `database` features.
