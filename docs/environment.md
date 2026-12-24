---
title: "Environment Bindings"
description: "Read Cloudflare bindings and secrets through this.env."
---

# Environment Bindings

`this.env` holds the environment of the server: Cloudflare bindings (D1, KV, R2), variables and secrets. It exists only on the server. In the browser it is `undefined`, so read it in `init()`, `get()` or a `@Server()` method.

```typescript
import { Cossack, Page, State, html } from '@cossackframework/core';

@Page()
export default class DataPage extends Cossack<Env> {
    @State()
    data: string | null = null;

    async init() {
        this.data = await this.env.MY_KV_NAMESPACE.get('some-key');
    }

    render() {
        return html`<div>Data: ${this.data}</div>`;
    }
}
```

## Types

`Env` is a global type, so you do not import it. It comes from the bindings in `cloudflare.config.ts`:

```ts
env: {
  MY_KV_NAMESPACE: bindings.kv(),
}
```

`pnpm dev` and `pnpm run typecheck` write it to `.cloudflare/types/index.d.ts`. Without a type parameter, `this.env` is `any`.

## Local values

On Cloudflare, put the values of secrets in `.dev.vars`, which Git ignores:

```sh
APP_SECRET=a-long-random-text
```

Only names that you declare with `bindings.secret()` reach the Worker. Any other name in the file is `undefined` in `this.env`.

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
