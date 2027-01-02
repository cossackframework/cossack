---
title: "Environment Bindings"
description: "Read Cloudflare bindings, such as a database or a bucket, with binding()."
---

# Environment Bindings

`binding(name)` returns a Cloudflare binding: a D1 database, a KV namespace, an R2 bucket or another service. It is a global function and works only on the server, for example in `init()`, `get()` or a `@Server()` method.

```typescript
import { Cossack, Page, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class DataPage extends Cossack {
    @State() data: string | null = null;

    async init() {
        this.data = await binding('MY_KV_NAMESPACE').get('some-key');
    }

    render() {
        return html`<div>Data: ${this.data}</div>`;
    }
}
```

If the binding is missing, it throws `COSSACK_BINDING_MISSING`. For an optional binding, pass `null`:

```typescript
const cache = binding('CACHE', null);
const cached = cache ? await cache.get('home') : null;
```

To read a variable or a secret, use [`config()`](./config.md).

## Types

`Env` is a global type, so you do not import it. It comes from the bindings in `cloudflare.config.ts`:

```ts
env: {
  MY_KV_NAMESPACE: bindings.kv(),
}
```

`pnpm dev` and `pnpm run typecheck` write it to `.cloudflare/types/index.d.ts`.

`src/env.d.ts` gives this type to `binding()`. A name that is not in `Env` is then a type error:

```ts
import '@cossackframework/core';

declare module '@cossackframework/core' {
  interface CossackRegister {
    env: Env;
  }
}
```

On Node.js, there are no bindings to read the names from. List them in the `Env` interface of the same file:

```ts
import type { NodeEmailSender } from '@cossackframework/node-adapter';

declare global {
  interface Env {
    EMAIL: NodeEmailSender;
  }
}
```

To read a binding that is not in `Env`, write its type: `binding<KVNamespace>('OTHER')`. Without this file, `binding()` returns `any`.

## Local values

On Cloudflare, put the values of secrets in `.dev.vars`, which Git ignores:

```sh
APP_SECRET=a-long-random-text
```

Only names that you declare with `bindings.secret()` reach the Worker. Any other name in the file has no value.

- `.dev.vars.<mode>`, if it exists, replaces `.dev.vars` for that mode.
- `.env`, `.env.local`, `.env.<mode>` and `.env.<mode>.local` also work. A value in `.dev.vars` wins.
- Set a secret that production needs [before you deploy](./deployment.md#variables-and-secrets).
- Put a value that is not secret in `cloudflare.config.ts`. It can depend on the mode, which is `development` in `pnpm dev`:

```ts
export default defineConfig(({ mode }) => ({
  worker: {
    // ...
    env: {
      APP_URL: bindings.text(mode === 'development' ? 'http://localhost:5173' : 'https://www.example.net'),
    },
  },
}));
```

On Node.js, the values are in `.env`.
