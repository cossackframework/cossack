---
title: Queries
description: Read and change records with model methods, operators, and the query builder.
---

# Queries

Static model methods need a scope: call them in `orm.run()` or below `ormMiddleware()`.
`orm.model(User)` has the same methods and needs no scope.

## Finding records

```ts
const users = await User.find({
  where: { active: true },
  select: ["id", "email", "name"],
  order: { name: "asc" },
  take: 25,
  skip: 50,
  with: { posts: true },
});

const one = await User.findOne({ where: { email: "ada@example.com" } }); // or null
const admins = await User.find({ where: { role: "admin" } });
const count = await User.count({ active: true });
const exists = await User.exists({ email: "ada@example.com" });
```

`with` loads [relations](./relationships.md#loading-relations). For models with soft
deletion, `withDeleted: true` includes deleted rows.

## Result types

The type of a row follows the query. It has the selected columns, the loaded relations and
the methods of the model:

```ts
const [user] = await User.find({ select: ["id", "name"], with: { posts: true } });
user.name;
user.posts[0].title;
user.email; // type error: not selected
```

For a function parameter or a variable, use `RowOf`:

```ts
import type { RowOf } from "@cossackframework/database";

function greet(user: RowOf<User>) {} // all columns, no relations
function list(user: RowOf<User, { select: ["id"]; with: { posts: true } }>) {}
```

- For a model without relations, `RowOf<User>` is `User`.
- With `select`, a getter of the model is not in the type.
- If TypeScript does not know the list in `select`, its columns are optional.

## Find operators

```ts
import { Contains, In, IsNull, Like, MoreThanOrEqual } from "@cossackframework/database";

const users = await User.find({
  where: {
    age: MoreThanOrEqual(18),
    email: Like("%@example.com"),
    name: Contains("ada"),
    role: In(["admin", "editor"]),
    deletedAt: IsNull(),
  },
});
```

The operators are `Equal`, `Not`, `MoreThan`, `MoreThanOrEqual`, `LessThan`,
`LessThanOrEqual`, `Like`, `Contains`, `In`, `NotIn`, `IsNull` and `IsNotNull`.

- Properties in one object are joined with `AND`. An array of objects is joined with `OR`.
- `undefined` throws a `ConfigurationError`. Use `null` or `IsNull()` to match `NULL`.
- `Contains(text)` finds the text anywhere in the column, in upper or lower case. SQLite, D1 and
  RomeDB change the case of only the letters A to Z. `%` and `_` have no special meaning.
- `Like(pattern)` is case-sensitive on PostgreSQL.
- `In([])` and an empty array of objects match no rows.

## Query builder

```ts
const users = await User.query("user")
  .where((where) =>
    where.and(
      where.eq("active", true),
      where.or(
        where.like("email", "%@example.com"),
        where.like("email", "%@cossack.dev"),
      ),
    )
  )
  .orderBy("createdAt", "desc")
  .limit(20)
  .getMany();
```

`where()`, `andWhere()` and `orWhere()` also take an object. The callback has `eq`, `ne`,
`gt`, `gte`, `lt`, `lte`, `like`, `contains`, `in`, `isNull`, `and`, `or` and `not`.

Read the result with `getMany()`, `getOne()` or `getRawMany()`.

## Projection and raw rows

| Method | Use |
| --- | --- |
| `select("id", "email")` | Only these properties |
| `addSelect("passwordHash")` | Adds properties, such as `select: false` columns |
| `selectRaw(fragment)` | SQL expressions. Read them with `getRawMany()` |

```ts
const totals = await User.query("user")
  .selectRaw<{ role: string; total: number }>(
    orm.sql.fragment`
      ${orm.sql.id("user", "role")},
      COUNT(*) AS ${orm.sql.id("total")}
    `,
  )
  .groupBy("role")
  .getRawMany();
```

## Joins

`innerJoin()` and `leftJoin()` take the table name, an alias and an SQL fragment:

```ts
const rows = await User.query("user")
  .innerJoin(
    "posts",
    "post",
    orm.sql.fragment`${orm.sql.id("post", "author_id")} = ${orm.sql.id("user", "id")}`,
  )
  .distinct()
  .getMany();
```

To load related models, use `with` in `find()` instead.

## Aggregates

```ts
const total = await User.query().count();
const hasAny = await User.query().where({ active: true }).exists();
const sum = await Invoice.query().sum("amount"); // also average, minimum, maximum
```

`sum`, `average`, `minimum` and `maximum` return `number | null`.

## Inserts, upserts, updates, and deletes

```ts
await User.insert({ email: "ada@example.com", name: "Ada" }); // or an array
await User.upsert({ email: "ada@example.com", name: "Ada King" }, ["email"]);
await User.update({ email: "ada@example.com" }, { name: "Ada Lovelace" });
await User.delete({ active: false });
```

They return a `QueryResult` with `rows` and `meta` (`rowsAffected`, `durationMs`,
`dialect`, `operation`).

`update()` and `delete()` throw for an empty `where`. To change every row, use
`User.updateAll({ active: false })` or `Session.deleteAll()`.

To read changed rows back, use `RETURNING`. MySQL does not support it.

```ts
const result = await orm.model(User)
  .insertQuery({ email: "ada@example.com", name: "Ada" })
  .returning("id", "email")
  .execute<{ id: number; email: string }>();
```

## Stable pagination

With `limit()` or `offset()`, the ORM adds the primary key to the order, so equal sort
values keep a fixed order. Joined, grouped, distinct and `selectRaw()` queries need their
own unique `orderBy()`.

Offset pages can shift when other requests insert or delete rows. For keyset pagination,
query `id > lastSeenId`, order by `id` and set a limit.

See [Raw queries](./raw-queries.md) for other SQL.
