# Cloudflare resources

`cossack resources plan` lists the bindings in `cloudflare.config.ts` and what each one needs before you deploy. It changes nothing.

```sh
cossack resources plan
cossack resources plan --mode staging --verify
```

| Option | Description |
| --- | --- |
| `--mode <name>` | Mode of the configuration (default: `production`). |
| `--verify` | Look up the D1 databases, KV namespaces, R2 buckets, Hyperdrive configurations and queues in your account. |
| `--account <ID>` | Account for `--verify`, if you can use more than one. |
| `--json` | Print the result as JSON. |

Each binding has a `configuration`:

| Value | Meaning |
| --- | --- |
| `configured` | It has an ID or a name. |
| `provisioned` | `cossack deploy` creates the resource if the Worker does not have one yet. |
| `unresolved` | It has a placeholder or no resource. The deployment stops with `COSSACK_BINDING_PLACEHOLDER`. |

With `--verify`, `remote` is `found`, `missing` or `not-checked`. If the lookup itself fails, for example because you are not signed in, the command stops with `COSSACK_RESOURCE_LOOKUP_FAILED`.

To create a resource yourself, use the `cf` CLI:

```sh
pnpm exec cf d1 create --name my-app-db
pnpm exec cf kv namespaces create --title my-app-cache
pnpm exec cf r2 buckets create --name my-app-uploads
pnpm exec cf queues create --queue-name my-app-jobs
```
