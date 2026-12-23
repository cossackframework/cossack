---
title: "Reactive Store"
description: "Share browser state between components with createStore."
---

# Reactive Store

`createStore` holds a value in the browser and tells its subscribers when the value changes. Use it for state that unrelated components share, such as messages or a theme. It does not send anything to the server. For other kinds of state, see [State Management](./states.md).

```ts
// src/messages.client.ts
import { createStore } from '@cossackframework/core';

export const messages = createStore<string[]>([]);

messages.set(['Saved']);
messages.update(current => [...current, 'Published']);
```

Always return a new object or array. If you change the old one, the subscribers receive nothing.

## Connect a component

`connectStore` copies each new value into a `@ClientState` field, so the component renders again. Disconnect it in `onCleanup`, otherwise the component stays in memory.

```ts
@ClientState() items: string[] = [];
private disconnect?: () => void;

onMount() {
    this.disconnect = connectStore(messages, this, 'items');
}
onCleanup() {
    this.disconnect?.();
}
```

See the [complete example](./examples/reactive-store.client.ts).

Outside a component, use `subscribe`. It calls the function at once with the current value, and then after each change:

```ts
const disconnect = messages.subscribe(value => console.log(value));
disconnect();
```

## Use browser-only modules

Put the store in a file named `*.client.ts`. The server build replaces its exports with placeholders, so a shared component can import it. Read the exports only in `onMount`, `clientInit` or a client method. If you read one during server rendering, it fails. `export *` is not allowed in such a file.

Do not create a store in a normal module that the server also loads. All users share it there, so one user can see the data of another.
