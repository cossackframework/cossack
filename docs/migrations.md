---
title: 'ORM migrations'
description: 'Create, apply and review database migrations.'
---

# ORM migrations

A migration changes the database schema. Generate it from your models, then apply it:

```sh
cossack migration generate add_posts
cossack migration up
```

`generate` compares the models with the last snapshot in `.cossack-schema.json`, not with the database. Migrations are in `src/migrations`, and `src/migrations/index.ts` lists them.

You can also write one by hand:

```ts
import type { Migration } from '@cossackframework/database';

export default {
  name: '0010_create_posts',
  up({ orm, schema }) {
    schema.raw(orm.sql.unsafe(`
      CREATE TABLE posts (
        id VARCHAR(191) PRIMARY KEY,
        title TEXT NOT NULL
      )
    `));
  },
  down({ schema }) {
    schema.dropTable('posts');
  },
} satisfies Migration;
```

## Tables of the framework

Users, sessions, roles, tenants and the cache table come from `@cossackframework/database/tables`, with their migrations. The project lists them:

```ts
// src/models/index.ts
import 'reflect-metadata';
import { accountModels, cacheModels } from '@cossackframework/database/tables';

export * from '@cossackframework/database/tables';

export const models = [...accountModels, ...cacheModels] as const;
```

```ts
// src/migrations/index.ts
import { accountMigrations, cacheMigrations } from '@cossackframework/database/tables';

export const migrations = [...accountMigrations, ...cacheMigrations] as const;
```

A project without sign-in lists only `cacheModels` and `cacheMigrations`.

A new release can add migrations to these lists. Run `cossack migration up` after an upgrade. They run before your own, and `generate` and `squash` leave them out.

To add a column to one of these tables, extend its class in `src/models`, add the class to the list in `src/models/index.ts`, and generate a migration:

```ts
import { Column, Entity } from '@cossackframework/database';
import { User } from '@cossackframework/database/tables';

@Entity()
export class Member extends User {
  @Column({ type: 'varchar', name: 'app_phone', length: 40, nullable: true })
  declare phone: string | null;
}
```

Every query then returns `Member`, also in the sign-in pages. Give the column a prefix, because a release can add a column with a common name. For small values, use the `meta` column.

## Commands

| Command | What it does |
| :--- | :--- |
| `cossack migration generate <name>` | Writes a migration for the changes in the models |
| `cossack migration snapshot` | Records the current models. Run it once in a project without a snapshot |
| `cossack migration up`, `down` | Applies the pending migrations, or reverts the last one |
| `cossack migration status` | Lists pending, applied and changed migrations |
| `cossack migration check` | Fails if a migration is pending or changed |
| `cossack migration plan` | Shows the SQL without running it. `--direction down` shows the next revert |
| `cossack migration baseline` | Marks the migrations as applied without running them |
| `cossack migration squash <name>` | Writes one migration for the current models. `--prune` deletes the old files |
| `cossack migration rehash <name...>` | Accepts edited migrations |
| `cossack schema inspect`, `pull`, `diff`, `check` | Compares the database with the models, or writes models from the database |

Commands use the local database. For another one, add the target, and the mode if it is not `production`:

```sh
pnpm exec cossack migration plan --mode staging --target remote
pnpm exec cossack migration up --mode staging --target remote
```

`--dry-run` shows the changes only, and `--json` prints JSON.

Migrations do not run when the server starts, with two exceptions. A RomeDB application applies them on its first request, and each [tenant](./tenants.md) database is migrated when it is first opened.

## Edited migrations

The table `_cossack_migrations` stores a checksum of each applied migration. If you edit an applied migration, the commands stop. Usually, write a new migration instead.

If you changed the database yourself to match the edit, accept it:

```sh
pnpm exec cossack migration rehash 0010_create_addresses --dry-run
pnpm exec cossack migration rehash 0010_create_addresses
```

`rehash` updates only the checksum. It does not run the migration and does not compare the schema.

Generated migrations have a checksum of their SQL, which is the same in every build. For a migration with only `up()` and `down()`, the checksum comes from the source code. Formatting does not change it, but a build that minifies or renames variables does.

## An existing database

1. Back up the database.
2. Write the models, or create them with `cossack schema pull`.
3. Run `cossack schema check` and fix the differences.
4. Run `cossack migration baseline`.

See the [migrations guide of the ORM](../packages/database/docs/migrations.md) for the configuration, destructive changes and the runner API.
