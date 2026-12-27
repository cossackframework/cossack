---
title: RomeDB
description: Use RomeDB as an ORM database, with relational and document entities and record links.
---

# RomeDB

The ORM runs on RomeDB through an adapter. Entities, queries, migrations and seeders work
as on SQLite, and an entity can also be a document.

```ts
import { createORM } from "@cossackframework/database";
import { createRomeDB } from "@cossackframework/romedb";
import { connectNode, FilePendingWriteStore } from "@cossackframework/romedb/node";
import { romedb } from "@cossackframework/romedb/orm";

const url = "storage/romedb/app.romedb";
const db = createRomeDB({
  url,
  connect: () => connectNode({ url }),
  pending: new FilePendingWriteStore(".cossack/romedb-pending"),
});

const orm = createORM({ adapter: await romedb(db), entities });
```

On Workers, create `db` with `url`, `token` and a `DurableObjectPendingWriteStore`. See
the [RomeDB package](../../romedb/README.md). `orm.close()` does not close `db`.

## Limits

- `orm.transaction()` throws `UnsupportedCapabilityError`, as on D1.
- A batch is atomic and has at most 32 statements. A migration runs as one batch.
- A statement has at most 500 parameters.
- A write that conflicts with another write runs again, up to five times
  (`retryConflicts` in the adapter options).
- One process owns a file. Before you run migrations or Studio on it, stop the
  application, or use `romedb serve`.

## Document entities

```ts
@Entity({ tableName: "people", model: "document" })
@Index(["profile.city"])
class Person extends BaseEntity {
  @PrimaryGeneratedColumn("uuid") declare id: string;
  @Column({ type: "varchar", unique: true }) declare handle: string;
  @Column({ type: "boolean" }) declare active: boolean;
  @Column({ type: "json", nullable: true }) declare profile: { city: string; tags: string[] } | null;
}
```

The model methods are the same. These things differ:

- Booleans and `json` columns keep their type in the database.
- There is one primary column, `id`: `@PrimaryGeneratedColumn("uuid")` or
  `@PrimaryColumn("varchar")`. The value `"ada"` is the record `people:ada`.
- New or removed columns need no migration. Indexes and unique columns do.
- A field that you do not set is not stored, and reads as `null`.
- An index can name a nested field, such as `profile.city`. An update cannot set the
  parent field (`profile`) to `null`.
- A relational table cannot become a document table. Create a new table and copy the data.
- Other databases refuse document entities.

Filter on a nested field with `sql.id()`:

```ts
const people = await Person.query("p")
  .where(sql.fragment`${sql.id("p", "profile", "city")} = ${"Paris"}`)
  .getMany();
```

## Record links

A relation between two document entities is stored as a record link:

```ts
@Entity({ tableName: "articles", model: "document" })
class Article extends BaseEntity {
  @PrimaryColumn({ type: "varchar" }) declare id: string;
  @ManyToOne(() => Person, person => person.articles) declare author: Relation<Person>;
  declare authorId: string;
}
```

`authorId` is the key in the entity and `people:<key>` in the database. In raw SQL, use
`RecordLink`:

```ts
import { RecordLink } from "@cossackframework/database";

const rows = await orm.sql`SELECT d.title FROM articles AS d WHERE d.author_id = ${new RecordLink("people", "ada")}`;
```

A relation between a document entity and a relational entity stores a plain key without a
foreign key constraint. Many-to-many relations use a relational join table.

## RomeQL

For graphs, vectors and search, use the RomeDB instance of the ORM:

```ts
import { romedbClient } from "@cossackframework/romedb/orm";

const db = romedbClient();          // outside a scope: romedbClient(orm)
const result = await db.read([{
  rql: "SELECT g.node FROM GRAPH(people:ada -> follows -> people) AS g",
}]);
```

A graph edge and `record::fetch` work only between document tables.
