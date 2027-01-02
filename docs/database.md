---
title: 'ORM'
description: 'Decorated Active Record models for Cloudflare Workers and Node.js.'
---

# ORM

`@cossackframework/database` is the ORM for Cossack applications. Add it to a project:

```sh
cossack add database
pnpm install
cossack migration up
```

This creates `orm.config.ts`, `src/orm/factory.ts`, `src/middlewares/orm.ts`, and the folders `src/models`, `src/migrations` and `src/seeders`.

## Models

```ts
import { BaseEntity, Column, Entity, PrimaryColumn } from '@cossackframework/database';

@Entity({ tableName: 'users' })
export class User extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id' })
  declare id: string;

  @Column({ type: 'varchar', name: 'email', unique: true })
  declare email: string;

  @Column({ type: 'text', name: 'password_hash', nullable: true })
  declare passwordHash: string | null;
}
```

`name` is the name of the database column. Export each model from `src/models/index.ts`. To read and write data, see [Queries](./queries.md).

### Soft delete

With a `@DeleteDateColumn()`, a delete sets a date instead of removing the row, and reads hide the row:

```ts
@Entity({ tableName: 'posts' })
export class Post extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: 'varchar' }) declare title: string;
  @DeleteDateColumn() declare deletedAt: Date | null;
}

await Post.delete({ id: 1 });                  // sets deleted_at
await post.remove();                           // the same, for a loaded entity
await Post.find();                             // hides deleted rows
await Post.find({ withDeleted: true });        // every row
await Post.query().withDeleted().getMany();
await Post.find({ where: { deletedAt: IsNotNull() }, withDeleted: true }); // only deleted rows
await Post.restore({ id: 1 });                 // clears deleted_at
await post.restore();
await Post.delete({ id: 1 }, { force: true }); // removes the row
await post.remove({ force: true });
```

- `restore()` needs a `where` that is not empty.
- `update()` and `updateAll()` also change deleted rows. To skip them, add `deletedAt: IsNull()` to `where`.
- To remove old deleted rows, use `Post.delete({ deletedAt: LessThan(cutoff) }, { force: true })`.

## Runtime middleware

The middleware connects the models to the database of the request. `cossack add database` writes and registers it:

```ts
import { ormMiddleware } from '@cossackframework/database/cossack';
import { createRequestORM } from '../orm/factory';

export const ormRequestMiddleware = ormMiddleware(
  (context) => createRequestORM(context.env),
);
```

You can also read the ORM with `c.get('orm')`.

## Providers

Select a provider with `cossack add database --database <provider>`.

| Runtime | Providers |
|---|---|
| Node | SQLite (`node:sqlite`), Turso, PostgreSQL, MySQL, RomeDB |
| Workers | D1, remote Turso, Hyperdrive PostgreSQL, Hyperdrive MySQL, RomeDB |

### RomeDB

RomeDB stores relational entities and documents. See the [RomeDB guide](../packages/database/docs/romedb.md).

- On Node, `ROMEDB_URL` is a file (default: `storage/romedb/app.romedb`), or the URL of a server with `ROMEDB_TOKEN`.
- On Workers, `ROMEDB_URL` and `ROMEDB_TOKEN` name a RomeDB Cloud database. `pnpm dev` starts a local server.
- Only one process can open a RomeDB file. Stop the server before you run `cossack migration` or `cossack seeder` on it.
- In a CMS project, the CMS owns the tables whose names start with `cms_` and `cossack_`.
- `romedbClient()` from `@cossackframework/romedb/orm` gives direct access for RomeQL queries.

## Migrations

`orm.config.ts` lists the models, migrations and seeders. Migrations run only when you run [`cossack migration`](./cossack-cli.md#cossack-migration-alias-migrate), with two exceptions: with RomeDB, the first request applies them, and each [tenant database](./tenants.md) applies them when it opens.

See [Migrations](./migrations.md) and [Seeders](./seeders.md).
