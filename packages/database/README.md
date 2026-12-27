# `@cossackframework/database`

An Active Record ORM for Cossack on Node.js, Bun and Cloudflare Workers, with
decorated models, safe SQL, a query builder and reviewed migrations.

## Install

```sh
pnpm add @cossackframework/database reflect-metadata
```

Then see [Installation](./docs/installation.md) for the TypeScript options and the
database drivers.

## Example

```ts
import "reflect-metadata";
import {
  BaseEntity,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  createORM,
} from "@cossackframework/database";
import { nodeSQLite } from "@cossackframework/database/node";

@Entity()
export class User extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @Column("varchar")
  declare email: string;

  @CreateDateColumn()
  declare createdAt: Date;
}

const orm = createORM({
  adapter: await nodeSQLite({ filename: "app.db" }),
  entities: [User],
});

await orm.run(async () => {
  await User.create({ email: "ada@example.com" }).save();

  const users = await User.query("user")
    .where((where) => where.like("email", "%@example.com"))
    .orderBy("createdAt", "desc")
    .limit(20)
    .getMany();
});
```

Static model methods and the global `sql` tag throw outside `orm.run()`. Use one scope
for each request, job or command.

## Documentation

- [Introduction](./docs/introduction.md)
- [Installation](./docs/installation.md)
- [Models](./docs/models.md)
- [Queries](./docs/queries.md)
- [Relationships](./docs/relationships.md)
- [Raw queries](./docs/raw-queries.md)
- [Runtimes](./docs/runtimes.md): Node.js, Bun, D1, Hyperdrive, Turso and several databases
- [RomeDB](./docs/romedb.md)
- [Migrations](./docs/migrations.md)
- [Seeders](./docs/seeders.md)
- [Inspection](./docs/inspection.md)
- [Advanced usage](./docs/advanced.md): transactions, logging, errors and custom adapters
- [Comparison](./docs/comparison.md)

## Examples

- [`examples/sqlite-starter`](./examples/sqlite-starter/README.md): models, a migration and a seeder. Run `pnpm example:sqlite`.
- [`examples/multiple-connections`](./examples/multiple-connections/README.md): two databases. Run `pnpm example:multiple-connections`.
