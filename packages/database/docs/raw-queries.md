---
title: Raw Queries
description: Write parameterized SQL with safe fragments, identifiers, bulk values, and a standalone client.
---

# Raw Queries

The `sql` tag sends each interpolated value as a bound parameter:

```ts
import { sql } from "@cossackframework/database";

await orm.run(async () => {
  const email = "ada@example.com";
  const result = await sql<{ id: number; email: string }>`
    SELECT ${sql.id("id")}, ${sql.id("email")}
    FROM ${sql.id("users")}
    WHERE ${sql.id("email")} = ${email}
  `;
  console.log(result.rows, result.meta.rowsAffected);
});
```

`orm.sql` is the same tag and needs no scope.

| Function | Use |
| --- | --- |
| `sql.id("user", "email")` | Table and column names. Do not interpolate them as strings |
| `sql.fragment` | A piece of SQL to put in another query |
| `sql.join(values)` | A list, for example in `IN (...)`. An empty list throws `ConfigurationError` |
| `sql.values(rows)` | Columns and values for `INSERT`. All rows need the same columns in the same order |
| `sql.json(value)` | A JSON value for a `json` column |
| `sql.type("json")` | The column type of the current database |
| `sql.unsafe(text)` | Literal SQL |
| `sql.execute(fragment)` | Runs a fragment |

Never pass request data, form values or headers to `sql.unsafe()`. It is the only
function that adds text to the SQL.

## Fragments and lists

```ts
const published = orm.sql.fragment`${orm.sql.id("published")} = ${true}`;

const result = await orm.sql`
  SELECT *
  FROM ${orm.sql.id("posts")}
  WHERE ${published} AND ${orm.sql.id("id")} IN (${orm.sql.join([1, 2, 3])})
`;
```

## Bulk inserts

```ts
await orm.sql`
  INSERT INTO ${orm.sql.id("users")} ${orm.sql.values([
    { email: "ada@example.com", active: true },
    { email: "grace@example.com", active: false },
  ])}
`;
```

Keep large writes below `orm.driver.capabilities.parameterLimit` and `batchLimit`.

## JSON values

```ts
await orm.sql`
  DELETE FROM ${orm.sql.id("sessions")}
  WHERE ${orm.sql.id("meta")} = ${orm.sql.json({ type: "auth" })}
`;
```

Do not bind `JSON.stringify(value)`: MySQL then compares with a string and finds no row.
A raw `SELECT` returns a JSON column as text on SQLite and as a parsed value on
PostgreSQL and MySQL.

## Standalone SQL client

`SQL` runs queries without models:

```ts
import { SQL } from "@cossackframework/database/node";

const client = new SQL("sqlite:app.db");

try {
  await client`INSERT INTO messages (body) VALUES (${"Safe value"})`;
  const result = await client<{ body: string }>`SELECT body FROM messages`;
} finally {
  await client.close();
}
```

The Node client finds the adapter from the URL or path: PostgreSQL, MySQL, a Turso HTTPS
URL or SQLite. On Workers, import `SQL` from `@cossackframework/database` and pass an
adapter: `new SQL({ adapter })`.

See [Advanced usage](./advanced.md) for transactions and query logging.
