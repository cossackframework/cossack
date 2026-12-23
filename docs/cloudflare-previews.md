---
title: "Cloudflare Previews"
description: "Deploy an isolated preview of a Worker, inspect it, and remove it."
---

# Cloudflare Previews

`cossack preview` deploys your application as a [Worker Preview](https://developers.cloudflare.com/workers/previews/) that uses staging data. It needs Wrangler 4.135.0 or later in the project, and a Worker that already exists in the account.

```sh
export CLOUDFLARE_API_TOKEN=...   # from a secret store
cossack preview create --account "$CLOUDFLARE_ACCOUNT_ID" --name pr-42 --secrets-file staging-secrets.json
cossack preview inspect --account "$CLOUDFLARE_ACCOUNT_ID"
cossack preview cleanup --account "$CLOUDFLARE_ACCOUNT_ID"
```

| Option | Description |
| --- | --- |
| `--account <ID>` | The 32-character account ID. |
| `--name <label>` | Label of the preview: lowercase letters, digits and dashes. A random suffix is added. |
| `--secrets-file <file>` | JSON file with the staging secrets. |
| `--smoke <path>` | Path to request after the deployment (default: `/`). |
| `--state <file>` | Record of the preview, a `.json` file in `.cossack/` (default: `.cossack/preview.json`). |
| `--dry-run` | Show the plan. It does not sign in, build or deploy. |

## Configure the staging resources

Add a `previews` object to `wrangler.jsonc`. `env.staging` is not used.

```jsonc
"previews": {
  "vars": {
    "APP_URL": "https://preview.example.net",
    "APP_LOCALE": "en"
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "app-preview-db",
      "database_id": "<EXISTING_STAGING_DATABASE_ID>"
    }
  ],
  "kv_namespaces": [
    { "binding": "CACHE", "id": "<EXISTING_STAGING_NAMESPACE_ID>" }
  ],
  "r2_buckets": [
    { "binding": "UPLOADS", "bucket_name": "app-preview-uploads" }
  ]
}
```

- Repeat every top-level variable and every D1, KV and R2 binding. The command refuses a resource that production also uses.
- The staging resources must exist. The command never creates, resets or deletes them, and previews that use the same resources share their data.
- Durable Objects of this Worker are copied automatically, and each preview gets its own.
- Service, Workflow, Queue and Hyperdrive bindings, cron triggers and other binding types are not supported.
- Variables with names such as `APP_SECRET` or `API_TOKEN` are refused in `vars`. Put them in the secrets file.

## Secrets

The secrets file is a JSON object whose names must match `secrets.required` in `wrangler.jsonc`:

```json
{ "APP_SECRET": "<STAGING_ONLY_SECRET>" }
```

Do not commit this file. On Linux and macOS, only you may read it, so run `chmod 600` on it. The command never copies production secrets or `.dev.vars`.

## Create

`create` runs the same build and checks as `cossack deploy --dry-run`, deploys the preview, and requests the smoke path. Any answer other than 2xx fails, including a redirect to a sign-in page. If only this request fails, the preview stays, and you can still inspect it or clean it up.

## Clean up

`cleanup` deletes the preview only if it is the one in the state file. If it fails, run it again with the same state file and account. Use a separate state file for each preview, and keep it until the cleanup is done. If the creation was interrupted before the ID was saved, remove the preview in the Cloudflare dashboard.

## GitHub Actions

Generated projects have `.github/workflows/preview.yml`, which you start by hand. `create` deploys a preview, tests it, and then removes it. `cleanup` repeats a failed removal. It needs the run ID of the first run in `source_run_id`.

Set these in the repository:

| Name | Kind | Value |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Variable | Account ID |
| `CLOUDFLARE_API_TOKEN` | Secret | API token |
| `COSSACK_PREVIEW_SECRETS_JSON` | Secret | The secrets file, or `{}` |

Run the workflow only on code that you trust, because it uses your deployment token. Do not change it to `pull_request_target`.

To release to production, use [`cossack deploy`](./deployment.md).
