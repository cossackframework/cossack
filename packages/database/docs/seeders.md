---
title: Seeders
description: Define and run ordered seed data that is safe to run again.
---

# Seeders

A seeder adds application data after the migrations.

```ts
import { defineSeeder } from "@cossackframework/database";
import { User } from "../src/models/User.js";

export const usersSeeder = defineSeeder({
  name: "users",
  async run() {
    await User.upsert({ email: "admin@example.com", name: "Administrator" }, ["email"]);
  },
});
```

`run()` is already in an ORM scope. It gets `{ orm, sql, signal }`.

The ORM does not record which seeders ran, so make them safe to run again: use stable
keys, checks or upserts.

## Order

The order of the list is the order of execution. Names must be unique. The first failure
stops the run.

```ts
// seeders/index.ts
export const seeders = [rolesSeeder, usersSeeder, postsSeeder] as const;
```

Set the list as `seeds` in `orm.config.ts`.

## Run seeders

```sh
cossack-orm seeder list
cossack-orm seeder run
cossack-orm seeder run --only users,posts
```

In code:

```ts
import { SeederRunner } from "@cossackframework/database";

const results = await new SeederRunner(orm, seeders).run({
  only: ["users", "posts"],
  signal: controller.signal, // optional
});
```

Each result has `name`, `transaction`, `durationMs` and `usedTransaction`.

## Transaction policies

| `transaction` | Behavior |
| --- | --- |
| `"auto"` (default) | One transaction for the seeder, if the adapter supports it |
| `"required"` | Fails before it runs if the adapter has no transactions |
| `"none"` | No transaction |

D1 has no interactive transactions: `"auto"` runs without one and `"required"` throws a
`SeederError`. For atomic work on D1, use `"none"` and a D1 batch.

## Preview seeders

```sh
pnpm exec cossack seeder run --only users --mode staging --target remote --dry-run --json
```

A preview does not call `run()`, so it shows such a seeder with `complete: false`. For a
full preview, declare SQL in `operations` instead of `run`:

```ts
import { defineSeeder, sql } from "@cossackframework/database";

export const settings = defineSeeder({
  name: "settings",
  transaction: "required",
  operations: [sql.fragment`INSERT INTO settings (key, value) VALUES (${"theme"}, ${"system"})`],
});
```

If both are set, only `operations` run. In code, get a plan with `runner.plan()` and run
it with `applyPlan(plan)` on the same runner.

See the [SQLite starter](../examples/sqlite-starter/README.md) for a complete example.
