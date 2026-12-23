---
title: Multiple SQLite Connections
description: Run two SQLite databases with separate models and migrations.
---

# Multiple SQLite connections

| Connection | File | Model |
| --- | --- | --- |
| `db1` | `.data/db1.sqlite` | `User` |
| `db2` | `.data/db2.sqlite` | `AuditEvent` |

From `packages/database`:

```sh
pnpm example:multiple-connections         # migrate, seed and query both files
pnpm example:multiple-connections:reset   # start with empty files, after a .backup copy
```

The code names the connection in each query and joins the results itself:

```ts
const users = await databases.db1.model(User).find();
const events = await databases.db2.model(AuditEvent).find();
```

Each database has its own configuration file:

```sh
pnpm exec tsx ./src/cli.ts migration status \
  --config ./examples/multiple-connections/orm.db1.config.ts
```

See [Runtimes](../../docs/runtimes.md#multiple-connections).
