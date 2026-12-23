---
title: "Environment Bindings"
description: "Read Cloudflare bindings and secrets through this.env."
---

# Environment Bindings

`this.env` holds the environment of the server: Cloudflare bindings (D1, KV, R2), variables and secrets. It exists only on the server. In the browser it is `undefined`, so read it in `init()`, `get()` or a `@Server()` method.

```typescript
import { Cossack, Page, State, html } from '@cossackframework/core';

@Page()
export default class DataPage extends Cossack<CloudflareBindings> {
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

`CloudflareBindings` is a global type in `worker-configuration.d.ts`, so you do not import it. Generate the file again after you change `wrangler.jsonc`:

```bash
pnpm run cf-typegen
```

`pnpm run typecheck` generates it first. Without a type parameter, `this.env` is `any`.

## Local values on Workers: `.dev.vars` and `secrets.required`

A generated Workers app lists its secrets in `wrangler.jsonc` under `secrets.required`. Wrangler and the Vite dev server then load only those names from `.dev.vars` or `.env`. Any other name in the file is `undefined` in `this.env`, without a warning.

- If production also needs the secret, add its name to `secrets.required` and set it with `wrangler secret put` before you deploy.
- If the value is not secret and is the same everywhere, put it under `vars` in `wrangler.jsonc`.
- If only development needs the value, set it through the Vite preset. `vite build` leaves it out.

```ts
// vite.config.ts
import { cossackApp } from 'cossack/vite';

export default (env: { mode: string; command: 'serve' | 'build' }) => cossackApp({
  cloudflare: {
    config: env.command === 'serve' ? { vars: { APP_URL: 'http://localhost:5173' } } : {},
  },
})(env);
```
