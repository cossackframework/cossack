---
title: "State Management"
description: "Choose between state, stores, client-only fields, computed values, and server resources."
---

# State Management

A reactive field updates the UI when its value changes. Choose the decorator by who owns the value and how you change it:

| Mechanism | What triggers a render | What is sent between server and browser |
| --- | --- | --- |
| `@State()` | Assigning a new value | The value, both ways |
| `@Store()` | Assigning, or changing a nested object or array | The value, both ways |
| `@State({ send: false })` | Assigning a new value | Server to browser only |
| `@ClientState()` | Assigning a new value in the browser | Nothing |
| `@ClientStore()` | Assigning, or changing a nested object or array in the browser | Nothing |
| `@Computed()` | Its inputs change | Nothing |
| [`server$()`](./server-functions.md) | Its data arrives | The loader arguments and the result |
| [`createStore()`](./reactive-store.md) | `set` or `update` returns a different value | Nothing |

```ts
@State() profile = { name: 'Ada' };
@Store() cart = { lines: [{ quantity: 1, price: 3 }], tags: [] as string[] };
@ClientState() panelOpen = false;
@ClientStore() draft = { tags: ['first'] };

@Computed()
get total() {
    return this.cart.lines.reduce((sum, line) => sum + line.quantity * line.price, 0);
}
```

Use public state (`@State`, `@Store`) for values that server methods read or change. Use client-only state for filters, drafts, selected tabs, and open panels, because a real-time update from the server can replace public state.

The browser can send any public state, and it can read all of it, even if the field is `private` in TypeScript. Validate it in server methods, and never put secrets in it.

[StateMechanisms](./examples/state-mechanisms.ts) is a complete page that shows each mechanism.

## Replace shallow state

Assign a new object or array to a `@State` or `@ClientState` field. A nested change does not render:

```ts
this.profile.name = 'Grace';                        // does not render
this.profile = { ...this.profile, name: 'Grace' };  // renders
this.rows = [...this.rows, row];                    // renders
```

In development, Cossack warns about nested changes of shallow state.

A computed getter runs on each read, so do not change state in it.

## Mutate a deep store

A `@Store` or `@ClientStore` field also renders after a nested change:

```ts
this.cart.lines[0].quantity++;
this.cart.tags.push('edited');
this.draft.tags.splice(0, 1, 'replacement');
```

- Change the value through the field. A change through another reference to the original object does not render.
- `Date`, `Map`, `Set`, typed arrays, and class instances inside a store are not tracked. Replace the field after you change one.
- Do not store the same object at two paths of one store. A [task](./tasks.md) that tracks one path can miss a change through the other.
- `structuredClone` does not accept a store. Copy it with `JSON.parse(JSON.stringify(this.cart))`.

## Client-only fields

Field initializers also run during server rendering, so the initial value of a client-only field can appear in the HTML. Read browser APIs in `onMount` or `clientInit`. For modules that only work in the browser, use a [`.client.ts` file](./reactive-store.md).

## Keep large fields out of calls

A call to a server method sends the component's public state with its arguments. A request can have at most 1 MiB (`rpc.maxRequestBytes`), so a large field can make every call fail with `COSSACK_RPC_REQUEST_TOO_LARGE`. Declare such a field with `send: false`:

```typescript
@State({ send: false }) storm: HailFile | null = null;
```

The server still renders the field and the browser keeps it, but calls do not send it back. In a server method, the field holds its initial value. If the method assigns a value, even the initial one, the reply contains it. A `@Store({ send: false })` also comes back when the method changes it in place.

The server also renders the component during a call, with the initial value. The template must handle that value, and it must not decide which child components exist.

For files of several megabytes, fetch an HTTP route instead. In development, SSR warns when a component's state is over half the request limit.

## Values that public state can hold

Use strings, finite numbers, booleans, null, arrays, and plain objects. A `Date` arrives as an ISO string, an undefined object field disappears, and an undefined array entry becomes null. Model instances arrive as plain objects without methods.

Functions, symbols, bigints, cycles, non-finite numbers, `Map`, `Set`, binary data, files, and DOM objects fail. In development, Cossack warns about them and names the field. Pass a file as an argument of a server method instead.

## Bind flash and old input

`@State` and `@Store` can take their initial value from [flash data](./session.md#flash-and-old-input):

| Option | Reads |
| --- | --- |
| `flash: true` | The flash value with the name of the field |
| `flash: 'message'` | The flash value with that key |
| `old: true` | The old form input with the name of the field |
| `old: 'address.street'` | The old form input at that path |

`flash` wins if both are set. Without a value, the field keeps its initializer.

For `channel`, see [Channels](./websockets.md#channels).
