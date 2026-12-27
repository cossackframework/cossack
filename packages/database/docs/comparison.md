---
title: ORM Comparison
description: How Cossack ORM differs from Drizzle, TypeORM, Kysely, and Prisma.
---

# ORM Comparison

| | Cossack ORM | [Drizzle](https://orm.drizzle.team/docs/overview) | [TypeORM](https://typeorm.io/) | [Kysely](https://www.kysely.dev/) | [Prisma](https://docs.prisma.io/docs/orm) |
| --- | --- | --- | --- | --- | --- |
| Models | Decorated Active Record classes | TypeScript table schemas | Decorated classes, Active Record or Data Mapper | None, a typed query builder | Prisma schema and generated client |
| Hooks and change tracking | Yes | No | Yes | No | No, plain objects |
| Code generation for queries | No | No | No | No | Yes |
| Relation loading | On request, nested, in batches | Relational queries | On request, eager or lazy | Your own joins | `include` and `select` |
| Migrations | Generated from the models | Drizzle Kit | Generated from the database difference | Written by hand | Prisma Migrate |
| Schema sync at startup | No | No, `push` command | Optional | No | No, `db push` command |
| Databases | SQLite, PostgreSQL, MySQL, D1, Turso, RomeDB | More SQL databases | More SQL databases, MongoDB | More SQL databases | More SQL databases, MongoDB |

Use Cossack ORM if you want Active Record classes in a Cossack application, with explicit
relations and adapters for Node.js, Bun and Workers.

Use another library if you need:

- SQL Server, Oracle, CockroachDB or MongoDB
- exact types for complex joins and computed columns: Drizzle or Kysely
- a repository layer, or lazy relations: TypeORM
- a longer production history and a larger community: any of them

Cossack ORM is new.
