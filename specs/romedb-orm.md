# RomeDB as an ORM Database

User guide: [RomeDB](../packages/database/docs/romedb.md), with entities, record links and limits. Code: `packages/database/src` (the `romedb` runtime and dialect) and `packages/romedb/src/orm.ts`.

## Decisions

- RomeDB is an adapter of `database`. Its relational model is the SQLite dialect, so the driver reuses that dialect and rewrites `?` to named parameters.
- `database` does not depend on RomeDB. The driver takes the instance and RomeDB's value classes as arguments. Applications import `romedb()` from `@cossackframework/romedb/orm`, which passes them. A second copy of `@romedb/client` refuses the first copy's values.
- Framework tables are relational on every database, so the served `auth.ts` stays one module.
- Document entities are opt-in: `@Entity({ model: "document" })`. Their fields are not declared in the database, so the schema diff compares only indexes. A relation between two document entities is a record link. One that crosses the models keeps the other row's key, without a foreign key.
- `romedbClient()` gives the instance for RomeQL that the ORM does not write. The ORM never closes it.
- No interactive transactions, as on D1. A batch is one atomic write of at most 32 statements.
- Pending migrations run with the first request (`applyPendingMigrations`), because one process owns a RomeDB file. Node opens the file then, not at module load, so a build does not take it from a running server.
- A CMS project's ORM uses the CMS's instance ([cms-on-dashboard](cms-on-dashboard.md)).
- Studio does not support RomeDB. Use `@romedb/studio`.

## Engine limits that shape the code

Remove the workaround when a RomeDB release lifts the limit.

| Limit | Workaround |
| --- | --- |
| A record link cannot point at a relational row | Keep the key |
| `null` is refused in the parent of an indexed nested field | Unset the field |
| `SET` and `UNSET` cannot share an `UPDATE` | Two statements in one write |
| A document's field cannot guard a relational write | Keep what guards read in the relational row |
| A plain index does not cover a list | `CREATE SEARCH INDEX … USING ARRAY` |
| A document table cannot be renamed | None |
