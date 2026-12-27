---
title: Models
description: Define models, columns, keys, indexes, timestamps, soft deletion, and hooks.
---

# Models

A model is a decorated class that extends `BaseEntity`.

```ts
import {
  BaseEntity,
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "@cossackframework/database";

@Entity()
@Index("idx_users_name", ["name"])
export class User extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @Column({ unique: true })
  declare email: string;

  @Column()
  declare name: string;

  @Column({ type: "json", nullable: true })
  declare preferences: Record<string, unknown> | null;

  @CreateDateColumn({ default: "CURRENT_TIMESTAMP" })
  declare createdAt: Date;

  @UpdateDateColumn({ default: "CURRENT_TIMESTAMP" })
  declare updatedAt: Date;

  @BeforeInsert()
  normalizeEmail() {
    this.email = this.email.trim().toLowerCase();
  }
}
```

## Naming

Table names are plural `snake_case` and column names are `snake_case`: `UserProfile` is
`user_profiles` and `createdAt` is `created_at`. To use other names:

```ts
@Entity({ name: "Account", tableName: "legacy_accounts" })
class User extends BaseEntity {
  @PrimaryColumn({ name: "account_id", type: "uuid" })
  declare id: string;
}
```

`name` is the model name and `tableName` is the database table. When you rename a table
or column, set `renamedFrom`. Migrations never guess a rename.

## Column types

`@Column()` finds the type from the TypeScript type:

| TypeScript type | Column type |
| --- | --- |
| `String` | `varchar(255)` |
| `Number` | `integer` |
| `Boolean` | `boolean` |
| `Date` | `datetime` |
| `Uint8Array` or `ArrayBuffer` | `blob` |

Set other types yourself:

```ts
@Column({ type: "decimal", precision: 12, scale: 2 })
declare total: string;

@Column({ type: "enum", enum: ["draft", "published"] })
declare status: "draft" | "published";

@Column({ type: "custom:geography", name: "location" })
declare location: unknown;
```

The types are `varchar`, `text`, `integer`, `bigint`, `decimal`, `boolean`, `datetime`,
`date`, `json`, `enum`, `blob`, `uuid` and `custom:<database-type>`.

### Dates

- The ORM stores `datetime` values in UTC and reads a value without an offset as UTC.
- `date` values are `YYYY-MM-DD` and read as midnight UTC.
- On MySQL, a `datetime` column is `DATETIME(3)`. An older `DATETIME` column rounds to
  whole seconds. Change it with `ALTER TABLE ... MODIFY`.
- With MySQL through Hyperdrive, the server's time zone must be UTC. See
  [Runtimes](./runtimes.md#cloudflare-hyperdrive).

## Column options

| Option | Use |
| --- | --- |
| `name` | Database column name |
| `type`, `length`, `precision`, `scale`, `enum` | Column type |
| `nullable`, `unique`, `default` | Constraints and default |
| `select: false` | Leaves the column out of queries, for example a password hash |
| `insert: false`, `update: false` | Saves skip the column. `insert()`, `upsert()` and `update()` throw `ConfigurationError` for it |

Declare a `select: false` column as optional (`declare passwordHash?: string`), because
most rows do not have it. To load it, use `query().addSelect("passwordHash")` or name it in
`find({ select: [...] })`. Then it is not optional in the row. If you save an entity without it, the stored value does not
change.

## Primary and generated columns

```ts
@PrimaryGeneratedColumn()              // incrementing integer
@PrimaryGeneratedColumn("identity")    // SQL identity, PostgreSQL only
@PrimaryGeneratedColumn("uuid")
```

For your own key, use `@PrimaryColumn()`. Use it on several properties for a composite
key. A composite key cannot contain a generated column.

## Indexes and unique constraints

Decorate a property, or the class for several columns:

```ts
@Entity()
@Index("idx_posts_author_status", ["authorId", "status"])
@Unique("uq_posts_author_slug", ["authorId", "slug"])
class Post extends BaseEntity {
  @Index("idx_posts_created_at")
  @Column({ type: "datetime" })
  declare createdAt: Date;
}
```

## Timestamps, versions and soft deletion

```ts
@CreateDateColumn()
declare createdAt: Date;

@UpdateDateColumn()
declare updatedAt: Date;

@DeleteDateColumn()
declare deletedAt: Date | null;

@VersionColumn()
declare version: number;
```

`save()` fills the create and update times and increases the version. If another writer
changed the version, the save fails.

With a `@DeleteDateColumn()`:

- `remove()`, `delete()` and `deleteAll()` set the date and keep the row. Pass
  `{ force: true }` to delete the row.
- Queries leave out deleted rows. Use `find({ withDeleted: true })` or
  `query().withDeleted()` to include them.
- `softDelete(where)` and `restore(where)` change rows. `user.restore()` restores one.

## Creating and saving entities

```ts
await orm.run(async () => {
  const user = User.create({ email: "ada@example.com", name: "Ada Lovelace" });
  await user.save();

  user.name = "Augusta Ada King";
  await user.save(); // updates only the changed columns

  await user.reload();
  await user.remove();
});
```

## Lifecycle hooks

`@BeforeInsert()`, `@AfterInsert()`, `@BeforeUpdate()`, `@AfterUpdate()`,
`@BeforeRemove()`, `@AfterRemove()` and `@AfterLoad()`. A hook can be async and runs in
the current transaction.

Next: [Queries](./queries.md) and [Relationships](./relationships.md).
