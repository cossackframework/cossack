---
title: 'ORM queries'
description: 'Read and write data with models, the query builder, SQL and transactions.'
---

# ORM queries

Models work inside a request, because the generated middleware opens the ORM scope. In a script or a job, wrap the code in `orm.run(() => ...)`.

```ts
const users = await User.find({
  where: { email: Like('%@example.com') },
  order: { createdAt: 'desc' },
  take: 20,
});

const user = await User.findOne({ where: { id } });
const admins = await User.find({ where: { role: 'admin' } });
const exists = await User.exists({ email });
const total = await User.count();
```

Use these operators in `where`: `Equal`, `Not`, `MoreThan`, `MoreThanOrEqual`, `LessThan`, `LessThanOrEqual`, `Like`, `Contains`, `In`, `NotIn`, `IsNull` and `IsNotNull`.

### Columns and relations

```ts
const users = await User.find({
  select: ['id', 'name'],
  with: { posts: { where: { published: true }, order: { createdAt: 'desc' }, limit: 3, with: { comments: true } } },
});
```

A row has exactly the columns in `select` and the relations in `with`. Other properties are type errors. `limit` counts for each user. For all options, see [Relationships](../packages/database/docs/relationships.md#loading-relations).

For a parameter that takes a row, use `RowOf<User>` from `@cossackframework/database`. The class `User` also has the relations, which a query does not always load.

## Writes

```ts
await User.insert({
  id: crypto.randomUUID(),
  email,
  name: null,
  createdAt: new Date().toISOString(),
});

await User.update({ id }, { name: 'Ada' });
await User.delete({ id });
await UserRole.upsert({ userId, roleId, createdAt }, ['userId', 'roleId']);
```

`update()` and `delete()` throw for an empty `where` and for an `undefined` value. To match `NULL`, use `null`. To change all rows, use `User.updateAll(values)` or `User.deleteAll()`.

These methods do not run lifecycle hooks. For hooks, call `User.create(values)` and then `save()` on the result.

## Query builder

```ts
const page = await User.query()
  .where((expression) => expression.or(
    expression.like('name', `%${search}%`),
    expression.like('email', `%${search}%`),
  ))
  .orderBy('createdAt', 'desc')
  .limit(20)
  .offset(20)
  .getMany();
```

- Build: `andWhere`, `orWhere`, `innerJoin`, `leftJoin`, `groupBy`, `select`, `distinct`, `withDeleted`
- Run: `getMany()`, `getOne()`, `getRawMany()`, `count()`, `exists()`, `sum()`, `average()`, `minimum()`, `maximum()`

## Parameterized SQL

The `sql` tag sends every value as a parameter:

```ts
import { sql } from '@cossackframework/database';

const result = await sql<{ id: string; role: string }>`
  SELECT users.id, roles.name AS role
  FROM users
  INNER JOIN user_roles ON user_roles.user_id = users.id
  INNER JOIN roles ON roles.id = user_roles.role_id
  WHERE users.id = ${userId}
`;
```

| Helper | Use |
| --- | --- |
| `sql.fragment` | A statement that does not run yet |
| `sql.id('table', 'column')` | A quoted name |
| `sql.join(values)`, `sql.values(rows)` | Lists |
| `sql.json(value)` | A value for a `json` column |
| `sql.type('json')` | A column type for each database |
| `sql.unsafe(text)` | Raw text. Never pass user input |

`currentDialect()` returns `'sqlite'`, `'postgres'` or `'mysql'`.

## Transactions

`atomic()` works on every database. It runs all statements or none, and returns their results:

```ts
import { atomic, sql } from '@cossackframework/database';

const [created] = await atomic([
  sql.fragment`INSERT INTO posts (id, title) VALUES (${id}, ${title})`,
  sql.fragment`UPDATE authors SET post_count = post_count + 1 WHERE id = ${authorId}`,
]);
```

Node SQLite, PostgreSQL and MySQL also have interactive transactions, where the code can read a result and then decide:

```ts
await sql.transaction(async () => {
  await User.insert(user);
  await AuditEvent.insert(event);
});
```

On D1 and RomeDB, `sql.transaction()` throws `UnsupportedCapabilityError`. There, put the condition in the `WHERE` of the write and read `meta.rowsAffected`.

If `isWriteConflict(error)` is `true`, another write changed the same rows first, and you can try again.
