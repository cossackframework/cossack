---
title: Migrations
description: Generate, review, apply, revert, squash, and baseline database migrations.
---

# Migrations

The ORM never changes the schema at startup. Change your models, generate a migration,
review its SQL, apply it, and commit the model, the migration and the snapshot together.

## Configuration

```ts
// orm.config.ts
import { defineConfig } from "@cossackframework/database";
import { nodeSQLite } from "@cossackframework/database/node";
import { entities } from "./src/models/index.js";
import { migrations } from "./migrations/index.js";

export default defineConfig({
  adapter: () => nodeSQLite({ filename: "app.db" }),
  entities,
  migrations,
  migrationDirectory: "./migrations",
});
```

`migrations/index.ts` exports the `migrations` array. Do not rename an applied
migration.

## Generate a migration

An existing project first records its models once:

```sh
cossack-orm migration snapshot
```

This writes `.cossack-schema.json` in `migrationDirectory`. Commit it. Then, after each
model change:

```sh
cossack-orm migration generate add_user_profiles
```

The command compares your models with the snapshot, not with the database. It writes a
TypeScript file with `operations.up` and `operations.down`, updates the snapshot and adds
the migration to `index.ts` when it can. `--output <path>` sets another file.

You can also write a migration by hand:

```ts
import { sql, type Migration } from "@cossackframework/database";

export default {
  name: "0003_add_user_profiles",

  up({ schema }) {
    schema.raw(sql.fragment`ALTER TABLE users ADD COLUMN meta ${sql.type("json")}`);
  },

  down({ schema }) {
    schema.dropColumn("users", "meta");
  },
} satisfies Migration;
```

`sql.type("json")` is `jsonb` on PostgreSQL and `json` on MySQL and SQLite.

## Apply and revert

| Command | Use |
| --- | --- |
| `cossack-orm migration up` | Applies pending migrations in name order |
| `cossack-orm migration down` | Reverts the last migration |
| `cossack-orm migration status` | Shows pending, applied and changed migrations |
| `cossack-orm migration check` | Fails unless all migrations are applied and unchanged |
| `cossack-orm migration rehash <name...>` | Stores the new checksum of applied migrations that you edited on purpose |

Applied migrations and their checksums are in the `_cossack_migrations` table. If you edit
an applied migration, the check fails. Create a new migration instead. A migration with
only `up()` and `down()` can get another checksum from another build tool. `operations`
always keep theirs.

`up`, `status`, `check` and `rehash` accept `--tenants`, to run also on each database of
`tenants` in `orm.config.ts`: `list()` returns `{ database, slug }` and `adapter(tenant)`
opens one. If a tenant fails, the others continue and the command fails at the end.

## Targets and plans

```sh
pnpm exec cossack migration plan --mode staging --target remote --json
pnpm exec cossack migration up --mode staging --target remote
```

- `--target` is `local` (default) or `remote`. `--local` and `--remote` are aliases. A
  mode alone stays local.
- `--mode` is the mode that `cloudflare.config.ts` receives. Default: `development` for a
  local target, `production` for a remote one.
- A remote command needs an adapter factory, which gets an `ORMToolingContext` with the
  target and the mode. See [D1 tooling](./runtimes.md#d1-tooling).
- `plan` shows the SQL, the risk and the limits of each migration, and changes nothing.
  `--direction down` previews the revert. A migration with only `up()` and `down()` shows
  as incomplete.
- `--dry-run` previews a command, including its file changes.
- `--json` prints one object with `schemaVersion: 1`, `ok`, the target, the results and
  diagnostics.

MySQL commits schema changes at once, so a failed migration can stay half applied.

Servers that start together can call `applyPendingMigrations()`, and each migration runs once.
PostgreSQL and MySQL use a lock. Other databases try again while another server makes progress.

## Destructive changes

`migration generate`, `schema diff` and `schema check` fail for dropped tables, dropped
columns and narrower columns. After you review the change and your data, add
`--allow-destructive`.

The ORM never guesses a rename. Set the old name:

```ts
@Entity({ tableName: "accounts", renamedFrom: "users" })
class Account extends BaseEntity {
  @Column({ type: "varchar", name: "display_name", renamedFrom: "name" })
  declare displayName: string;
}
```

## Squash migration history

```sh
cossack-orm migration squash 0001_schema           # write one migration from the models
cossack-orm migration squash 0001_schema --prune   # also delete the replaced files
```

A new database gets the full schema. If a database has all the replaced migrations, `up`
changes only the records. If it has only some of them, `up` fails. A squashed migration
cannot be reverted.

## Schema commands

These commands read the live database:

| Command | Use |
| --- | --- |
| `cossack-orm schema diff` | Shows the differences from the models |
| `cossack-orm schema check` | Fails if there are differences |
| `cossack-orm schema pull` | Writes models to `src/entities.generated.ts`. Options: `--output`, `--force` to overwrite |
| `cossack-orm schema inspect` | See [Inspection](./inspection.md) |

A type that the ORM does not know becomes `custom:<type>`. PostgreSQL and MySQL
introspection stops on check constraints other than the ORM's enums. On MySQL it also
stops on functional, prefix, `FULLTEXT` and `SPATIAL` indexes.

## Baseline an existing database

```sh
cossack-orm migration baseline
```

This records the current schema without running migrations. It fails if the database and
the models differ.

## Runner API

```ts
import { MigrationRunner } from "@cossackframework/database";

const runner = new MigrationRunner(orm, migrations);
await orm.run(() => runner.up());

// Or review first:
const plan = await runner.plan();
await runner.applyPlan(plan);
```

`applyPlan()` accepts only a complete plan from the same runner. It checks the migrations,
the history and the target again before it writes.
