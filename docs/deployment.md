---
title: "Deployment"
description: "Deploy Cossack applications to Cloudflare Workers or Node.js."
---

# Deployment

## Cloudflare Workers

1. Set `vars.APP_URL` in `wrangler.jsonc` to the URL of your application. The deployment stops at the default `https://example.com`.
2. If you use a database, a bucket or another resource, [add its binding](#bindings) and apply the [migrations](./migrations.md). `cossack deploy` does not apply them.
3. Set the [secrets](#environment-variables-and-secrets).
4. Deploy:

```sh
pnpm exec cossack deploy --dry-run
pnpm exec cossack deploy
```

`cossack deploy` checks the configuration, builds the application, and uploads it with the project's Wrangler. `--dry-run` does everything except the upload. It cannot see whether the remote secrets and resources exist.

### Configure

The generated `wrangler.jsonc` contains the entry file and two Durable Objects. `COSSACK_SSE` serves server-sent events, and `COSSACK_OBJECT` serves realtime pages and components.

```jsonc
{
  "name": "my-app",
  "main": "./src/index.ts",
  "compatibility_date": "2026-06-06",
  "compatibility_flags": ["nodejs_als", "enable_request_signal"],
  "durable_objects": {
    "bindings": [{ "name": "COSSACK_SSE", "class_name": "SseDurableObject" }, { "name": "COSSACK_OBJECT", "class_name": "AppDurableObject" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["SseDurableObject"] }, { "tag": "realtime-v1", "new_sqlite_classes": ["AppDurableObject"] }]
}
```

Keep `enable_request_signal`. It lets a closed connection cancel its work, and without it the deployment fails with `COSSACK_REQUEST_SIGNAL_REQUIRED`.

To check the configuration without a build, run `cossack check cloudflare`. `cossack inspect cloudflare` lists the bindings and the required secrets.

### Environment Variables and Secrets

Put public values in `vars` in `wrangler.jsonc`. Set secrets with Wrangler, and never commit them:

```sh
pnpm exec wrangler secret put APP_SECRET
pnpm exec wrangler secret put APP_SECRET --env staging
```

List the names of required secrets in `secrets.required`. For local development, the values are in `.dev.vars`, which Git ignores. `.dev.vars.staging` replaces the whole file for the staging environment.

### Bindings

Declare bindings in `wrangler.jsonc`, and read them with [`this.env`](./environment.md):

```jsonc
{
  "d1_databases": [
    { "binding": "DB", "database_name": "my-db", "database_id": "<DATABASE_ID>" }
  ],
  "r2_buckets": [
    { "binding": "MY_BUCKET", "bucket_name": "my-bucket" }
  ]
}
```

A new project has no `database_id`, because local development does not need it. Find the ID with `wrangler d1 list`, or create a database:

```sh
pnpm exec wrangler d1 create <NAME> --update-config --binding <BINDING>
```

For Hyperdrive, replace the generated placeholder ID. [`cossack resources`](./cloudflare-resources.md) finds the bindings that still need a resource.

### Environments and CI

Define the environment in `wrangler.jsonc`. Variables and bindings do not inherit from the top level, so repeat them:

```jsonc
"env": {
  "staging": {
    "name": "my-app-staging",
    "vars": { "APP_URL": "https://staging.example.net", "APP_LOCALE": "en" },
    "secrets": { "required": ["APP_SECRET"] },
    "durable_objects": {
      "bindings": [
        { "name": "COSSACK_SSE", "class_name": "SseDurableObject" },
        { "name": "COSSACK_OBJECT", "class_name": "AppDurableObject" }
      ]
    }
  }
}
```

If a binding is missing, the deployment fails with `COSSACK_ENV_BINDING_NOT_INHERITED`. Give each environment its own database and bucket.

Select the environment with `--env`, which `dev`, `build`, `ssg` and `deploy` accept:

```sh
pnpm exec cossack dev --env staging
pnpm exec cossack deploy --env staging
```

In CI, add `--json` for a result that a script can read. To limit the size of the Worker, set [build budgets](./build-budgets.md). To deploy a pull request, see [Cloudflare Previews](./cloudflare-previews.md).

### Static assets and authentication

Generated applications configure assets like this:

```jsonc
"assets": {
  "binding": "ASSETS",
  "run_worker_first": ["/*", "!/assets/*"],
  "html_handling": "drop-trailing-slash"
}
```

- Files in `/assets/` are the built JavaScript, CSS and images. Cloudflare serves them directly, so middleware does not run and they do not count as Worker requests. Everyone can download them.
- All other files, including those from `public/`, are served after your global and page middleware. A page guard therefore also protects the files below the URL of that page.
- `html_handling` serves a static page at `/guide` instead of `/guide/`.

`/assets/` is reserved. The build fails with `COSSACK_ASSETS_NAMESPACE_RESERVED` if you have `public/assets/` or a route below `/assets`. If you change the output file names in Vite, keep them in `assets/`.

`run_worker_first` can also be `true`, and then all files pass through the Worker. Other values are refused, because Cloudflare could then serve protected files without your guards.

To set headers for `/assets/`, edit `public/_headers`. The generated file caches them for one year, and this also applies to a 404 answer. If you use gradual deployments, shorten `max-age`, or a browser can keep a 404 for a file that exists only in the other version.

[Static pages](./static-site-generation.md) are public. Do not pre-render a page that needs sign-in.

### Custom Domains

Add a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) in the Cloudflare dashboard or in `wrangler.jsonc`:

```jsonc
{
  "routes": [
    { "pattern": "www.example.com", "custom_domain": true }
  ]
}
```

To use the Worker for only a part of a site, add a [route](https://developers.cloudflare.com/workers/configuration/routing/routes/), such as `{ "pattern": "www.example.net/api/*", "zone_name": "example.net" }`. Put staging domains inside `env.staging`.

### Rollback

A rollback of the Worker does not restore the database, buckets or Durable Objects. Write migrations that also work with the previous version of the code.

## Node.js

```sh
pnpm build
node dist/server/index.js
```

Set the variables in the environment of the process. On `SIGTERM` or `SIGINT`, the server finishes open requests and stops within 10 seconds.

Realtime state is in the memory of one process, so several processes do not share it. See [Server Adapters](./adapters.md) for options and reverse proxies.

## Security headers and limits

The CMS adds `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN` and, over HTTPS, `Strict-Transport-Security` to responses that do not set them. It does not send a `Content-Security-Policy`. To add one, see [Content Security Policy](./content-security-policy.md).

The sign-in pages refuse an email after 5 wrong passwords and an address after 20, for 15 minutes. They send at most 3 password reset emails per hour to one address. The CMS API allows 600 requests per minute for a signed-in caller and 120 for others.
