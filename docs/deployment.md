---
title: "Deployment"
description: "Deploy Cossack applications to Cloudflare Workers or Node.js."
---

# Deployment

## Cloudflare Workers

1. Set `APP_URL` in `cloudflare.config.ts` to the URL of your application. The deployment stops at the default `https://example.com`.
2. Sign in with `pnpm exec cf auth login`. In CI, set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` instead.
3. If you use a database, [create it and apply the migrations](#d1-database).
4. Send the [secrets](#variables-and-secrets) with the first deployment.
5. For each later version, run:

```sh
pnpm exec cossack deploy --dry-run
pnpm exec cossack deploy
```

`cossack deploy` checks the configuration, builds the application, and uploads it with the project's `cf` CLI. `--dry-run` does everything except the upload. It cannot see whether the remote secrets and resources exist. Neither command applies migrations.

### Configure

The generated `cloudflare.config.ts` contains the entry file and two Durable Objects. `SseDurableObject` serves server-sent events, and `AppDurableObject` serves realtime pages and components. The framework finds them through `exports`, so they need no binding in `env`.

```ts
import { bindings, defineConfig, exports } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'my-app',
    entrypoint,
    compatibilityDate: '2026-06-06',
    compatibilityFlags: ['nodejs_als', 'enable_request_signal'],
    assets: { runWorkerFirst: ['/*', '!/assets/*'], htmlHandling: 'drop-trailing-slash' },
    env: {
      ASSETS: bindings.assets(),
      APP_SECRET: bindings.secret(),
      APP_URL: bindings.text(mode === 'development' ? 'http://localhost:5173' : 'https://www.example.net'),
    },
    exports: {
      SseDurableObject: exports.durableObject({ storage: 'sqlite' }),
      AppDurableObject: exports.durableObject({ storage: 'sqlite' }),
    },
  },
}));
```

Keep `enable_request_signal`. It lets a closed connection cancel its work, and without it the deployment fails with `COSSACK_REQUEST_SIGNAL_REQUIRED`.

To check the configuration without a build, run `cossack check cloudflare`. `cossack inspect cloudflare` lists the bindings and the required secrets.

### Variables and secrets

Put public values in `env` with `bindings.text()`. Declare each secret with `bindings.secret()`, and never write its value in the file.

A new Worker needs its secrets in the first deployment. Write them to `.env.secrets`, which the generated `.gitignore` leaves out of Git:

```sh
APP_SECRET=a-long-random-text
```

Then deploy with this file:

```sh
pnpm exec cossack deploy --secrets-file .env.secrets
```

Later deployments keep the secrets. To add or change one, run this command, which asks for the value:

```sh
pnpm exec cf workers secrets update APP_SECRET --worker my-app --type secret_text
```

For local values, see [Environment Bindings](./environment.md#local-values).

### Bindings

Declare bindings in `env`, and read them with [`binding()`](./environment.md):

```ts
env: {
  DB: bindings.d1({ name: 'my-app-db' }),
  CACHE: bindings.kv(),
  UPLOADS: bindings.r2({ name: 'my-app-uploads' }),
}
```

The deployment creates D1 databases, KV namespaces, R2 buckets and queues that do not exist yet. It does not write IDs into your file. To use an existing KV namespace, set its `id`.

Create a Hyperdrive configuration yourself, in the dashboard or with `cf hyperdrive create`, and replace the generated placeholder ID. [`cossack resources plan`](./cloudflare-resources.md) lists what each binding needs.

### D1 database

Create the database before the first deployment, so that you can apply the [migrations](./migrations.md) to it. Use the `name` of the binding:

```sh
pnpm exec cf d1 create --name my-app-db
pnpm exec cossack migration up --target remote
```

### Modes and CI

A mode selects a set of values, for example for staging. `defineConfig` also takes a function that receives it:

```ts
export default defineConfig(({ mode }) => {
  const staging = mode === 'staging';
  const name = staging ? 'my-app-staging' : 'my-app';
  return {
    worker: {
      name,
      // ...
      env: {
        APP_URL: bindings.text(staging ? 'https://staging.example.net' : 'https://www.example.net'),
        DB: bindings.d1({ name: `${name}-db` }),
        // ...
      },
    },
  };
});
```

Give each mode its own Worker name, database and bucket. Select it with `--mode`:

```sh
pnpm exec cossack deploy --mode staging
pnpm exec cossack migration up --mode staging --target remote
```

Without `--mode`, `cossack dev` and the local database commands use `development`, and the other commands use `production`.

In CI, add `--json` for a result that a script can read. To limit the size of the Worker, set [build budgets](./build-budgets.md). To deploy a pull request, see [Cloudflare Previews](./cloudflare-previews.md).

### Static assets and authentication

Generated applications configure assets like this:

```ts
assets: { runWorkerFirst: ['/*', '!/assets/*'], htmlHandling: 'drop-trailing-slash' },
```

- Files in `/assets/` are the built JavaScript, CSS and images. Cloudflare serves them directly, so middleware does not run and they do not count as Worker requests. Everyone can download them.
- All other files, including those from `public/`, are served after your global and page middleware. A page guard therefore also protects the files below the URL of that page.
- For a URL without a file, the Worker asks the `ASSETS` binding once and remembers the answer for one minute. Later requests for that URL skip the question.
- `htmlHandling` serves a static page at `/guide` instead of `/guide/`.

`/assets/` is reserved. The build fails with `COSSACK_ASSETS_NAMESPACE_RESERVED` if you have `public/assets/` or a route below `/assets`. If you change the output file names in Vite, keep them in `assets/`.

Requests for static pages run the Worker too, and Cloudflare bills them. To serve them directly, add their paths:

```ts
assets: { runWorkerFirst: ['/*', '!/assets/*', '!/about', '!/docs/*'], htmlHandling: 'drop-trailing-slash' },
```

Middleware does not run for the files at these paths, so it cannot protect them or add headers. Set headers in `public/_headers`. A path without a file still runs the Worker.

`runWorkerFirst` can also be `true`, and then all files pass through the Worker. Other values are refused, because Cloudflare could then serve protected files without your guards.

To set headers for `/assets/`, edit `public/_headers`. Do not set a long `Cache-Control` there. Cloudflare applies the rule to a 404 answer too, and a new file can be missing for some seconds after a deployment. A browser then keeps the 404, and the page stays broken after a reload. By default, the browser keeps the files and checks them before each use, which is a short answer without the file.

[Static pages](./static-site-generation.md) are public. Do not pre-render a page that needs sign-in.

### Custom Domains

Add a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) to `worker` in `cloudflare.config.ts`:

```ts
domains: ['www.example.net'],
```

To use the Worker for only a part of a site, add a [route](https://developers.cloudflare.com/workers/configuration/routing/routes/), to `triggers`, such as `triggers.fetch({ pattern: 'www.example.net/api/*', zone: 'example.net' })`. Import `triggers` from `cf/config`.

### Rollback

A rollback of the Worker does not restore the database, buckets or Durable Objects. Write migrations that also work with the previous version of the code.

## Node.js

```sh
pnpm build
node dist/server/index.js
```

Set the variables in the environment of the process. On `SIGTERM` or `SIGINT`, the server finishes open requests and stops within 10 seconds.

Realtime state is in the memory of one process, so several processes do not share it. See [Server Adapters](./adapters.md) for options and reverse proxies.

## Browser tabs that are open during a deployment

On Cloudflare, a visitor can still get a page of the previous build for a short time. So `cossack deploy` keeps the files in `/assets/` of earlier builds for at least one day after a new build replaces them. It reads them from `APP_URL`, with the list in `/assets/cossack-files.json`, and adds them to the upload.

- It works from the second deployment with this version of Cossack, because the first one writes the list.
- `APP_URL` must be the public `https` address of the application. If the files cannot be read there, for example behind Cloudflare Access, the deployment continues with the warning `COSSACK_DEPLOY_PREVIOUS_FILES`.
- To remove a script that must not be public any more, run `cossack deploy --no-previous-files`.

A tab keeps the client files that it loaded. When the server has a newer build, the next page change is a full page load, so the tab gets the new files. A change of the query only, such as a filter or a page number, keeps the page and its input.

A tab notices the new build when it loads a page or calls a server method over HTTP. It then sends the event `cossack:new-version` once. Use it to show a message:

```typescript
document.addEventListener('cossack:new-version', () => {
    document.querySelector('#new-version')?.removeAttribute('hidden');
});
```

Until that page change, an old tab can call the new server. A call always goes to the page with the same path. If the new build does not have the page or the method, the call fails with `COSSACK_CLIENT_OUTDATED`. Keep a server method that you remove or change for one more release, or make its new arguments optional.

## Security headers and limits

Each HTML page gets these headers, if your code does not set them:

| Header | Value |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Frame-Options` | `SAMEORIGIN` |

`X-Frame-Options` is absent when your `Content-Security-Policy` has `frame-ancestors`. So to let another site show your pages in a frame, set `Content-Security-Policy: frame-ancestors https://other.example` in middleware.

The CMS adds these headers to every response, and `Strict-Transport-Security` over HTTPS. Cossack sends no `Content-Security-Policy`. To add one, see [Content Security Policy](./content-security-policy.md).

The sign-in pages refuse an email after 5 wrong passwords and an address after 20, for 15 minutes. They send at most 3 password reset emails per hour to one address. The CMS API allows 600 requests per minute for a signed-in caller and 120 for others.
