---
title: 'Configuration'
description: 'Read settings with config(), from the files in src/config/.'
---

# Configuration

Each file in `src/config/` returns settings, which you read on the server with `config()`:

```ts
// src/config/search.ts
import type { EnvFunction } from '@cossackframework/framework/config';

export default ({ env }: { env: EnvFunction }) => ({
    url: env('SEARCH_URL', 'http://localhost:7700'),
    limits: { perPage: 20 },
});
```

```ts
config('search.url');              // the file name, then the path
config('search.limits.perPage');   // 20
```

| To read | Write | Where |
| --- | --- | --- |
| A setting | `config('search.url')` | Your application code |
| A variable or a secret | `env('SEARCH_URL')` | A file in `src/config/` |
| A binding, such as a database | [`binding('DB')`](./environment.md) | Your application code |

`config`, `env` and `binding` are global functions, so you do not import them. They exist only on the server: in `@Server` methods, `init()`, `get()`, middleware and API routes.

The file must export a function, because Cloudflare variables exist only during a request. The function runs for every request and cannot be async.

Config files are never sent to the browser. To show a value on a page, copy it to `@State` in `init()`:

```ts
@Page()
export default class About extends Cossack {
    @State() appName = '';

    async init() {
        this.appName = config('app.name');
    }

    render() {
        return html`<h1>${this.appName}</h1>`;
    }
}
```

Never copy a secret to `@State`.

## Environment variables

`env('SEARCH_URL')` needs a value. If the variable is missing or empty, it throws `COSSACK_ENV_MISSING`. Config files run for every request, so every request then fails, and the server log names the variable.

Give an optional variable a default, which can be empty:

```ts
export default ({ env }: { env: EnvFunction }) => ({
    url: env('SEARCH_URL'),           // required
    region: env('SEARCH_REGION', ''), // optional
});
```

[Static generation](./static-site-generation.md) supplies only `APP_URL`. If your site has static pages, give every other variable a default.

On Cloudflare, put variables in `cloudflare.config.ts`:

```ts
env: {
  APP_NAME: bindings.text('My App'),
  APP_URL: bindings.text('https://www.example.net'),
  APP_LOCALE: bindings.text('en'),
}
```

Declare a secret with `bindings.secret()`, and [set its value](./deployment.md#variables-and-secrets) in Cloudflare. For local development, use `.dev.vars` on Cloudflare and `.env` on Node.js. In production, a Node.js process gets its variables from the host.

The generated `src/config/app.ts` reads `APP_NAME`, `APP_ENV`, `APP_DEBUG`, `APP_URL`, `APP_LOCALE`, `APP_FALLBACK_LOCALE` and `APP_SECRET`. The framework uses `app.locale` as the default language and `app.url` as the site URL during [static generation](./static-site-generation.md).

## API reference

| Function | Description |
|---|---|
| `config(key, defaultValue?)` | A value from the config files. Outside a request, the default. |
| `env(name)` | A variable as text. Throws `COSSACK_ENV_MISSING` if it is missing or empty. |
| `env(name, defaultValue)` | The same, with a default for a missing variable. |
| `binding(name)` | A [binding](./environment.md). Throws `COSSACK_BINDING_MISSING` if it is missing. |
| `binding(name, null)` | An optional binding. Returns `null` if it is missing. |
| `defineConfig(schema, factory)` | A config file whose [values are checked](#checked-values). Import it from `@cossackframework/framework/config`. |

Outside a request, such as at the top of a module, `env()` and `binding()` throw if they have no default.

## Types

The Vite plugin and `cossack typecheck` write `.cossack/config.d.ts`, so `config()` knows its keys and types. A key that does not exist is a type error.

To set a narrower type, register it yourself:

```ts
export interface AppConfig {
    name: string;
    env: 'production' | 'development' | 'staging';
}

declare module '@cossackframework/framework/config' {
    interface CossackConfigRegistry {
        app: AppConfig;
    }
}
```

## Required values

A config file can list the variables and bindings that it needs. Write the list directly in the file:

```ts
// src/config/search.ts
export const requirements = {
  variables: {
    SEARCH_URL: { type: 'string', required: true, runtimes: ['cloudflare'] },
    SEARCH_TOKEN: { type: 'string', required: true, secret: true },
    SEARCH_LIMIT: { type: 'number', coerce: true },
  },
  bindings: {
    SEARCH_CACHE: { kind: 'kv', required: false },
  },
} as const;

export default ({ env }) => ({ url: env('SEARCH_URL') });
```

- Every value is required, unless it has `required: false`.
- Variable types are `string`, `number` and `boolean`. With `coerce: true`, text such as `'20'` or `'true'` is accepted. To convert it, use [`defineConfig()`](#checked-values).
- Binding kinds are `object`, `d1`, `kv`, `r2`, `durable-object` and `service`.
- `runtimes` limits a rule, for example to `cloudflare`, `node` or `ssg`.

If a value is missing or has the wrong type, every request fails with a general error, and the server log names the value. On Cloudflare, the build and `cossack config --check --mode <name>` also compare the list with `cloudflare.config.ts`. They cannot see whether a secret is set. On Node.js, only the running server can check the values.

## Checked values

`defineConfig()` checks what the file returns against a schema: [`input`](./validation.md#input-builders), or another [Standard Schema](https://standardschema.dev) validator such as Zod.

```ts
// src/config/search.ts
import { defineConfig } from '@cossackframework/framework/config';
import { input } from '@cossackframework/core/input';

export default defineConfig(input.object({
    url: input.string({ url: true }),
    perPage: input.number({ coerce: true, min: 1, max: 100 }),
}), ({ env }) => ({
    url: env('SEARCH_URL'),
    perPage: env('SEARCH_PER_PAGE', '20'),
}));
```

`config('search.perPage')` is then a number. If a value is invalid, every request fails with `COSSACK_CONFIG_INVALID`, and the server log names the file and the field. The schema cannot be async.

## CORS

Browsers on other sites cannot read your API until you list them. `src/config/cors.ts` reads these variables:

| Variable | Default | Meaning |
|---|---|---|
| `CORS_ENABLED` | `true` | Turn on CORS for `/api` and below |
| `CORS_ORIGINS` | empty | Allowed origins, comma separated |
| `CORS_METHODS` | `GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS` | Allowed methods |
| `CORS_HEADERS` | empty | Allowed request headers. If empty, all requested headers are allowed. |
| `CORS_EXPOSE_HEADERS` | empty | Response headers that browser code can read |
| `CORS_CREDENTIALS` | `false` | Allow cookies and other credentials |
| `CORS_MAX_AGE` | `86400` | How long a browser keeps the preflight answer, in seconds |
| `CORS_PATHS` | empty | More paths, such as `/webhooks`, including everything below them |

```dotenv
CORS_ORIGINS=https://app.example.com,*.preview.example.com
CORS_CREDENTIALS=true
```

An origin can be exact, `*`, `https://*.example.com`, or `*.example.com` for both HTTP and HTTPS. A pattern does not include `example.com` itself. You cannot combine `*` with credentials.

If you set `server.cors` in your Vite configuration, Vite answers preflight requests in development instead of these rules.

`createCorsMiddleware(getConfig?)` from `@cossackframework/framework/cors` applies the same rules in your own Hono app.

CORS does not protect an endpoint. Requests from outside a browser ignore it, so you still need [authorization](./authorization.md).
