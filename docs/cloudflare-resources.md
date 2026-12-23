# Cloudflare resources

`cossack resources` connects the bindings in `wrangler.jsonc` to resources that exist in your Cloudflare account. It never creates or deletes cloud resources.

```sh
cossack resources plan --account ACCOUNT_ID
cossack resources plan --account ACCOUNT_ID --env staging --select resources.json --verify
cossack resources apply --account ACCOUNT_ID --env staging --select resources.json
```

`plan` lists the bindings and what each one still needs, and writes nothing. `apply` makes sure that the selected resources exist in the account, and then writes their IDs or names into the Wrangler file.

| Option | Description |
| --- | --- |
| `--account <ID>` | The 32-character account ID. Required. |
| `--env <name>` | Wrangler environment. Without it, the top-level bindings are used. `CLOUDFLARE_ENV` is ignored. |
| `--select <file>` | JSON file with the resources to use. |
| `--verify` | Look up the resources in `plan` too. `apply` always does this. |

You need Wrangler 4.114 or a later 4.x version, signed in to the account. `apply` edits JSON and JSONC files and keeps the comments. Edit a TOML file yourself.

## Selection file

```json
{
  "schemaVersion": 1,
  "resources": [
    { "binding": "DB", "kind": "d1", "mode": "existing", "id": "12345678-1234-1234-1234-123456789abc", "name": "application-db" },
    { "binding": "CACHE", "kind": "kv", "mode": "existing", "id": "1234567890abcdef1234567890abcdef" },
    { "binding": "FILES", "kind": "r2", "mode": "existing", "name": "application-files" },
    { "binding": "TUNNEL", "kind": "hyperdrive", "mode": "existing", "id": "1234567890abcdef1234567890abcdef" }
  ]
}
```

| Kind | Required |
| --- | --- |
| `d1` | `id` and `name` |
| `kv`, `hyperdrive` | `id` |
| `r2` | `name` |

`apply` cannot look up queues, workflows, services and Durable Objects. Configure them in the Wrangler file yourself. Create a missing resource with Wrangler first, because `"mode": "create"` is not supported.

## Errors

| Code | Meaning |
| --- | --- |
| `COSSACK_RESOURCE_ACCOUNT_REQUIRED` | `--account` is missing or not valid. |
| `COSSACK_RESOURCE_ACCOUNT_MISMATCH` | `wrangler.jsonc` names another account. |
| `COSSACK_RESOURCE_ACCOUNT_UNVERIFIED` | Wrangler is not signed in to this account. |
| `COSSACK_RESOURCE_SELECTION_INVALID` | The selection file is not valid. |
| `COSSACK_RESOURCE_BINDING_UNKNOWN` | The environment does not declare this binding with this kind. |
| `COSSACK_RESOURCE_UNRESOLVED` | A selected resource was not found. Run `plan` with `--verify` to see which one. |
