---
title: "Cloudflare Previews"
description: "Deploy an isolated preview of a Worker, and remove it."
---

# Cloudflare Previews

`cossack preview` deploys your application as a [Worker Preview](https://developers.cloudflare.com/workers/previews/) that uses its own data. The Worker must already exist in the account.

```sh
export CLOUDFLARE_API_TOKEN=...   # from a secret store
cossack preview create --account "$CLOUDFLARE_ACCOUNT_ID" --name pr-42 --secrets-file preview-secrets.json
cossack preview cleanup
```

| Option | Description |
| --- | --- |
| `--account <ID>` | The 32-character account ID. `cleanup` takes it from the state file. |
| `--name <label>` | Label of the preview: at most 40 lowercase letters, digits and dashes. A random suffix is added. |
| `--mode <name>` | Mode of the build (default: `production`). |
| `--secrets-file <file>` | JSON file with the secrets of the preview. |
| `--smoke <path>` | Path to request after the deployment (default: `/`). |
| `--state <file>` | Record of the preview, a `.json` file in `.cossack/` (default: `.cossack/preview.json`). |
| `--dry-run` | Check the configuration and the secrets file. It writes and deploys nothing. |

## Use other resources

`cloudflare.config.ts` receives `isPreview`. Name other resources for a preview:

```ts
export default defineConfig(({ isPreview }) => ({
  worker: {
    name: 'my-app',
    // ...
    env: {
      APP_URL: bindings.text(isPreview ? 'https://preview.example.net' : 'https://www.example.net'),
      DB: bindings.d1({ id: isPreview ? '<PREVIEW_DATABASE_ID>' : '<DATABASE_ID>' }),
      CACHE: bindings.kv({ id: isPreview ? '<PREVIEW_NAMESPACE_ID>' : '<NAMESPACE_ID>' }),
    },
  },
}));
```

- Keep the same Worker `name`.
- Every D1, KV, R2, Hyperdrive, Vectorize, service, Workflow and queue binding needs an ID or a name that production does not use. D1 needs the ID, because a preview does not get a database by its name. Otherwise the command stops with `COSSACK_PREVIEW_SHARED_RESOURCE`.
- Create these resources first, and apply the migrations to the database. Previews that use the same resources share their data.
- Each preview gets its own `SseDurableObject` and `AppDurableObject`. A `bindings.durableObject()` always opens the objects of the deployed Worker, so leave it out for a preview: `...(isPreview ? {} : { COUNTER: bindings.durableObject({ ... }) })`. Read your own class from `ctx.exports` instead.

## Secrets

The secrets file is a JSON object. It must have exactly the names that you declare with `bindings.secret()`:

```json
{ "APP_SECRET": "<PREVIEW_ONLY_SECRET>" }
```

Do not commit this file. The command never copies production secrets or `.dev.vars`.

## Create and clean up

`create` checks the configuration, builds and deploys the preview, and requests the smoke path. The answer must be 2xx or a redirect. If it is not, the command fails with `COSSACK_PREVIEW_SMOKE_FAILED`, and the preview stays until you clean it up.

`cleanup` deletes the preview in the state file, and then the file. It does not delete databases, buckets or namespaces. If it fails, run it again. Use a separate state file for each preview, and keep it until the cleanup is done.

## GitHub Actions

Generated projects have `.github/workflows/preview.yml`, which you start by hand. `create` deploys a preview, tests it, and then removes it. `cleanup` repeats a failed removal. It needs the run ID of the first run in `source_run_id`.

Set these in the repository:

| Name | Kind | Value |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Variable | Account ID |
| `CLOUDFLARE_API_TOKEN` | Secret | API token |
| `COSSACK_PREVIEW_SECRETS_JSON` | Secret | The content of the secrets file, or `{}` |

Run the workflow only on code that you trust, because it uses your deployment token. Do not change it to `pull_request_target`.

To release to production, use [`cossack deploy`](./deployment.md).
