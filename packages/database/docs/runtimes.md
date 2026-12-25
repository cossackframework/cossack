---
title: Runtimes
description: Configure adapters for Node.js, Bun and Cloudflare Workers, custom drivers, and several databases.
---

# Runtimes

| Entry | Adapters |
| --- | --- |
| `@cossackframework/database/node` | `nodeSQLite`, `betterSQLite`, `postgres`, `mysql`, `turso`, and the `SQL` client |
| `@cossackframework/database/bun` | `bun` for SQLite, PostgreSQL and MySQL |
| `@cossackframework/database/cloudflare` | `d1`, `hyperdrivePostgres`, `hyperdriveMySQL` |
| `@cossackframework/database/cloudflare-turso` | `turso` for Workers |
| `@cossackframework/romedb/orm` | `romedb`. See [RomeDB](./romedb.md) |
| `@cossackframework/database/adapter` | Types for custom adapters |

See [Installation](./installation.md#choose-a-runtime-adapter) for the drivers to install.

## Node.js

```ts
import { betterSQLite, mysql, nodeSQLite, postgres, turso } from "@cossackframework/database/node";

await nodeSQLite({ filename: "app.db", foreignKeys: true });
await betterSQLite({ filename: "app.db" });
await postgres(process.env.DATABASE_URL!);
await mysql({
  host: process.env.MYSQL_HOST,
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  connectionLimit: 10,
});
await turso({ path: "./app.turso" }); // embedded
await turso({
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN!,
});
```

- The default SQLite `filename` is `:memory:`. `nodeSQLite` turns on foreign keys by default.
- The MySQL adapter uses UTC for the driver and the session. If you set `timezone`,
  dates that you read can shift.
- The PostgreSQL adapter reads `date` and `timestamp` without a time zone as UTC. To
  change this, pass your own `types`.

## Bun

```ts
import { bun } from "@cossackframework/database/bun";

const adapter = bun({ url: "sqlite://app.db", dialect: "sqlite" });
```

`dialect` is `sqlite`, `postgres` or `mysql`. To use an existing Bun SQL client, pass it
as `client`.

## Cloudflare D1

```ts
import { AsyncLocalStorage } from "node:async_hooks";
import { createORM } from "@cossackframework/database";
import { d1 } from "@cossackframework/database/cloudflare";
import { createAsyncLocalScope } from "@cossackframework/database/adapter";

export async function createRequestORM(env: { DB: D1Database }) {
  const adapter = await d1(env.DB);
  return createORM({
    adapter: { ...adapter, scope: createAsyncLocalScope(new AsyncLocalStorage()) },
    entities,
  });
}
```

Generated Cloudflare applications contain this factory. Enable the
[`nodejs_als`](https://developers.cloudflare.com/workers/runtime-apis/nodejs/asynclocalstorage/)
compatibility flag, or `nodejs_compat`.

The adapters for Workers have no `scope` of their own, so add it for Hyperdrive and Turso
too. Static model methods need it for concurrent requests.

D1 has atomic batches, but no transactions, savepoints, reserved connections or query
cancellation. They throw `UnsupportedCapabilityError`. A migration runs as one batch.

`ormMiddleware()` closes an ORM that its factory created when the response ends, streams
included. It does not close an ORM instance that you pass in.

### D1 tooling

The CLI and Studio use their own adapter:

```ts
import type { ORMToolingContext } from "@cossackframework/database";
import { createD1ToolingAdapter } from "@cossackframework/database/tooling";

export function createToolingAdapter(context: ORMToolingContext) {
  return createD1ToolingAdapter(context, { binding: "DB" });
}
```

- It reads the binding from `cloudflare.config.ts`, with `context.mode`.
- A local target uses `.cloudflare/state/v3`, the same data as `pnpm dev`.
- A remote target uses the `cf` CLI of the project: sign in with `cf auth login`, or set
  `CLOUDFLARE_API_TOKEN`. It finds the database by its `id`, or else by its `name`, and does
  not create it. A statement can have at most 128 KB.
- Use this entry only in Node tools, not in the Worker.

### Other Cloudflare tooling

For Turso and Hyperdrive, read the bindings with `createCloudflareToolingPlatform()`:

```ts
import type { ORMToolingContext } from "@cossackframework/database";
import { createCloudflareToolingPlatform } from "@cossackframework/database/tooling";

const platform = await createCloudflareToolingPlatform<{ TURSO_DATABASE_URL?: string }>(context);
// Read platform.env, then call platform.dispose() when the adapter closes.
```

`platform.env` has the variables, the secrets and the Hyperdrive bindings. For a local
Hyperdrive connection, set `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<BINDING>` in
`.dev.vars`, or `dev.connectionString` in the binding.

## Cloudflare Hyperdrive

```ts
import { hyperdriveMySQL, hyperdrivePostgres } from "@cossackframework/database/cloudflare";

const adapter = await hyperdrivePostgres(env.HYPERDRIVE); // or hyperdriveMySQL
```

Install `pg` or `mysql2` and enable `nodejs_compat`. Create the adapter and the ORM for
each request and close them at the end, because a Worker cannot share a socket between
requests. `ormMiddleware()` does this.

For MySQL, set the server's `time_zone` to UTC. Otherwise `CURRENT_TIMESTAMP` values do
not match the UTC values that the ORM writes.

## Multiple connections

Create one ORM for each database:

```ts
export const databases = {
  primary: createORM({
    adapter: await nodeSQLite({ filename: "app.db" }),
    entities: [User, Post],
  }),
  analytics: createORM({
    adapter: await postgres(process.env.ANALYTICS_DATABASE_URL!),
    entities: [AuditEvent],
  }),
} as const;

const [users, events] = await Promise.all([
  databases.primary.model(User).find({ order: { name: "asc" } }),
  databases.analytics.model(AuditEvent).find({ take: 100 }),
]);
```

- Use `orm.model(Entity)` when code uses more than one database. Do not nest `run()` of
  different ORMs, because `User.find()` is then ambiguous.
- Relations and transactions stay in one database. Join the results in your code.
- Give each database its own configuration file:
  `cossack-orm migration up --config orm.analytics.config.ts`.

See the [example](../examples/multiple-connections/README.md).

## Closing adapters

Call `await orm.close()` when the process stops.

## Capabilities

Check `orm.driver.capabilities` before you use a feature that some databases do not have:

```ts
if (orm.driver.capabilities.returning) {
  // Use a RETURNING clause.
}
```

It has `transactions`, `savepoints`, `returning`, `batch`, `reserveConnection`,
`cancellation`, `parameterLimit` and `batchLimit`. `orm.inspectCapabilities()` also
returns the provider and the schema operations.

| Operation | SQLite / embedded Turso | PostgreSQL | MySQL | D1 |
| --- | --- | --- | --- | --- |
| Transactions and savepoints | Yes | Yes | Yes | No |
| Rollback of schema changes | Yes | Yes | No | No |
| Increment key | Integer primary key | Identity column | AUTO_INCREMENT | Integer primary key |
| `"identity"` key | No | Yes | No | No |
| Change of a column type | No | Yes | Yes | No |

On SQLite, rebuild the table to change a column type. A change of a default or a
constraint needs your own SQL on every database.

## Custom runtime

An adapter is a `Driver` and an optional `ScopeStorage`, which static model methods need
for concurrent requests. See [Custom adapters](./advanced.md#custom-adapters).
