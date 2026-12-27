---
title: Advanced Usage
description: Transactions, reserved connections, logging, naming, schema metadata, errors, custom adapters, and stores.
---

# Advanced Usage

## Transactions and savepoints

```ts
await orm.transaction(async () => {
  const account = await Account.findOne({ where: { id: accountId } });
  if (!account) throw new Error("Account not found");

  account.balance -= amount;
  await account.save();
  await LedgerEntry.create({ accountId, amount: -amount }).save();
});
```

`orm.transaction()` opens a scope, so model methods and the global `sql` tag use the
transaction. An error rolls it back. A nested transaction is a savepoint. D1 and RomeDB
have no transactions and throw `UnsupportedCapabilityError`.

## Reserved connections

`orm.reserve()` runs several statements on the same connection:

```ts
await orm.reserve(async () => {
  await orm.sql`SELECT set_config('application_name', ${"worker"}, false)`;
  const result = await orm.sql`SELECT current_setting('application_name')`;
});
```

It needs the `reserveConnection` capability.

## Query logging

```ts
const orm = createORM({
  adapter,
  entities,
  logger: {
    query(event) {
      console.log(event.sql, event.durationMs, event.outcome);
    },
  },
});
```

An event has `sql`, `parameters`, `durationMs`, `dialect`, `provider`, `operation`,
`outcome` (`success` or `failure`) and, for a failure, `code`:
`COSSACK_DATABASE_QUERY_FAILED`. `parameters` has only the types of the values. `sql` has
no literals or quoted names, so you cannot run it.

## Custom naming strategies

```ts
import { defaultNamingStrategy, type NamingStrategy } from "@cossackframework/database";

const namingStrategy: NamingStrategy = {
  ...defaultNamingStrategy,
  tableName(entityName) {
    return `app_${defaultNamingStrategy.tableName(entityName)}`;
  },
};

const orm = createORM({ adapter, entities, namingStrategy });
```

A strategy names tables, columns, join columns and join tables. A name in a decorator wins.

## Schema metadata

`orm.schema()` returns the schema of your models and `orm.introspect()` the schema of the
database, both as a JSON-safe `OrmSchema`. Compare them:

```ts
import { describeOperation, diffSchemas } from "@cossackframework/database";

const diff = diffSchemas(await orm.introspect(), orm.schema());
for (const operation of diff.operations) console.log(describeOperation(operation));
```

`{ allowDestructive: true }` as the third argument allows dropped tables and columns.

## Error handling

| Error | Cause |
| --- | --- |
| `ConfigurationError` | A wrong option or argument |
| `MetadataError` | A wrong model |
| `ScopeError` | A static method outside a scope |
| `QueryError` | A failed query. It has `sql` and `cause`. Do not show them to users |
| `UnsupportedCapabilityError` | The adapter cannot do this. It has `capability` and `dialect` |
| `DestructiveSchemaChangeError` | A schema change that can lose data |
| `MigrationError`, `SeederError` | A failed migration or seeder |

To find the cause of a refused write, use `constraintViolation(error)`. It returns `"unique"`,
`"foreign-key"`, `"not-null"` or `null`, on every database:

```ts
try {
  await user.save();
} catch (error) {
  if (constraintViolation(error) !== "unique") throw error;
  // Another user has this email address.
}
```

## Custom adapters

```ts
import type {
  Adapter,
  Driver,
  DriverCapabilities,
  QueryResult,
} from "@cossackframework/database/adapter";

const capabilities = {
  transactions: false,
  savepoints: false,
  returning: true,
  batch: false,
  reserveConnection: false,
  cancellation: false,
  parameterLimit: 999,
  batchLimit: 100,
} satisfies DriverCapabilities;

const driver: Driver = {
  dialect: "sqlite",
  capabilities,

  async execute(query, operation = "raw"): Promise<QueryResult> {
    // Bind query.parameters; never concatenate them into query.text.
    return {
      rows: [],
      meta: { durationMs: 0, dialect: "sqlite", operation, rowsAffected: 0 },
    };
  },

  async close() {},
};

const adapter: Adapter = { driver };
```

The capabilities must match what the driver does. If the runtime handles concurrent
requests, add `scope`, for example `createAsyncLocalScope(new AsyncLocalStorage())` from
the same entry.

## Cossack stores

`@cossackframework/database/cossack` has `ormMiddleware`, `createDatabaseCacheStore` and
`createDatabaseSessionStore`. Create the tables of the stores in your migrations.
