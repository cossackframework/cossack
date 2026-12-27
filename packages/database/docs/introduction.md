---
title: Introduction
description: Core concepts and first steps of Cossack ORM.
---

# Introduction

Cossack ORM is an SQL ORM for Node.js, Bun and Cloudflare Workers. Models are classes
that extend `BaseEntity`, and `createORM()` registers them.

```ts
import "reflect-metadata";
import {
  BaseEntity,
  Column,
  Entity,
  PrimaryGeneratedColumn,
  createORM,
} from "@cossackframework/database";
import { nodeSQLite } from "@cossackframework/database/node";

@Entity()
class User extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @Column({ type: "varchar", unique: true })
  declare email: string;

  @Column("varchar")
  declare name: string;
}

const orm = createORM({
  adapter: await nodeSQLite({ filename: "app.db" }),
  entities: [User],
});

try {
  await orm.run(async () => {
    await User.create({ email: "ada@example.com", name: "Ada Lovelace" }).save();
    const users = await User.find({ order: { name: "asc" } });
  });
} finally {
  await orm.close();
}
```

## What `orm.run()` does

`orm.run()` sets the current ORM for `User.find()`, `entity.save()` and the global
`sql` tag. Without a scope they throw `ScopeError`. Use one scope for each request, job
or command, not one for each query. A scope does not reserve a connection.

In a Cossack or Hono application, middleware opens the scope:

```ts
import { ormMiddleware } from "@cossackframework/database/cossack";

app.use("*", ormMiddleware(orm));
```

If you have the ORM instance, you can query without a scope:

```ts
const users = await orm.model(User).find({ order: { name: "asc" } });
```

## Not included

There is no repository layer, no automatic schema change at startup, no lazy relations
and no query-result cache.

Next: [Installation](./installation.md) and [Models](./models.md).
