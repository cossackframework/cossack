---
title: "Safe Server Methods"
description: "Say what a server method accepts and who may call it, and let cossack check find the methods that do not."
---

# Safe Server Methods

A `@Server()` method looks like a normal method, but every visitor can call it with any value. TypeScript types do not exist at runtime, so `id: number` does not stop someone from sending text or an object.

Write the rules in the decorator. Cossack checks them before your code runs:

```typescript
// src/pages/notes/index.ts
import { Cossack, Page, Server } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { renameNote } from '@/server/notes'; // Your database code

const rename = input.object({
    id: input.number({ integer: true, min: 1 }),
    title: input.string({ required: true, maxLength: 200 }),
});

@Page()
export default class NotesPage extends Cossack {
    @Server({
        // What the method accepts
        input: rename,
        // Who may call it
        authorize: (_data, { context }) => Boolean(context.get('user')),
    })
    async rename({ id, title }: InputOf<typeof rename>) {
        // Changes the note only if it belongs to this user
        await renameNote(id, title, this.user!.id);
    }
}
```

## What runs before your code

A call passes these steps in this order. The first one that fails ends the call, and the method does not run.

| Step | You write | Refused with |
| --- | --- | --- |
| The request comes from your own site, or from an allowed origin | Nothing | 403 |
| The guards of the page and its layouts | [`@Page({ middlewares })`](./authorization.md#protecting-pages) | The answer of the guard |
| The rate limit | [`@RateLimit()`](./rate-limiting.md) | `COSSACK_RPC_RATE_LIMITED` |
| The arguments fit the schema | [`@Server({ input })`](./validation.md) | `COSSACK_VALIDATION_FAILED` |
| The user may do this | [`@Server({ authorize })`](./authorization.md#typed-resource-policies) | `COSSACK_AUTH_UNAUTHENTICATED` or `COSSACK_AUTH_FORBIDDEN` |

On a WebSocket page, the first two steps run when the connection opens, not for each call.

The method gets the value that the schema returns, so an unknown field does not reach it. `authorize` gets the same value as its first argument.

## Find methods without a schema

```sh
pnpm exec cossack check
```

```text
src/pages/notes/index.ts:14 - error COSSACK_SERVER_INPUT_MISSING: NotesPage.rename takes arguments without a schema, so it receives whatever a visitor sends. Write @Server({ input: input.object({ ... }) }), or type each argument as unknown and check it in the method.
```

The check reads your pages, and the components and services that they import. It is an error, so the command fails. The build does not stop.

It does not report:

- A method without arguments.
- A method whose arguments all have the type `unknown`. TypeScript then makes you check each value before you use it.
- A method with `@Server({ rpc: false })`, which the browser cannot call.
- A wrapped function field, such as `@Server() save = withLog(async (id) => {})`, because its arguments are not known.
- The loader of [`server$`](./server-functions.md#reactive-dependencies). Its `deps` come from the browser too, so check them in the loader.
- A method without `authorize`. A public page can have one on purpose.

## State is input too

The browser sends the public state with each call, and a visitor can change it. The schema checks only the arguments.

```typescript
@State() price = 100;                     // A visitor can send 1
@State({ locked: true }) orderId = 0;     // Only the server can change it
```

Read a price, an owner or a role from the database, or [lock the field](./states.md#lock-values-that-the-browser-must-not-change).

## What this does not do

- The schema checks the form of a value, not its meaning. `id: 7` can be valid and still belong to somebody else. Check that with a [policy](./authorization.md#typed-resource-policies), and repeat the owner check in the write.
- A direct call on the server, such as `this.rename(...)` in `init()`, skips `input` and `authorize`.
- No tool proves that your code is correct. [Test](./testing.md) the cases that must fail:

```typescript
await expect(page.call('rename', { id: 'x', title: '' })).rejects.toMatchObject({ code: 'COSSACK_VALIDATION_FAILED' });
```
