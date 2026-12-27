# Database

Models from `@cossackframework/database` find the database of the current request.

```ts
import { Like, sql } from '@cossackframework/database';
import { User } from '@/models';

const users = await User.find({
  where: { email: Like('%@example.com') },
  order: { createdAt: 'desc' },
});
const authors = await Author.find({
  select: ['id', 'name'],
  with: { posts: { order: { createdAt: 'desc' }, limit: 3, with: { comments: true } } }, // limit is per author
});
await User.update({ id }, { name: 'Ada' });

const result = await sql`SELECT * FROM users WHERE id = ${id}`; // values are parameters
```

The type of a row has only the columns in `select` and the relations in `with`. For a parameter that takes a row, use `RowOf<User>`.

Use models only in server code: `server$` loaders, `@Server()` methods, middleware, migrations, seeders, and jobs inside `orm.run()`.

`sql.transaction()` works on Node SQLite, PostgreSQL and MySQL. D1 and RomeDB have batches, but no interactive transactions.

## Providers

`cossack add database --database <provider>`

| Provider | Runtime |
|---|---|
| `d1`, `hyperdrive-postgres`, `hyperdrive-mysql` | Cloudflare |
| `sqlite`, `postgres`, `mysql` | Node |
| `turso`, `romedb` | Both |

## Migrations, seeders, Studio

List entities, migrations and seeders in `orm.config.ts`. Commands use the local database unless you pass `--target remote`.

```sh
cossack migration generate add_posts   # from the changes in the models
cossack migration up                   # also: down, status, check, plan
cossack seeder run --only users
cossack studio                         # browse the data
```

Never edit a migration that was applied. Add a new one. See `docs/database.md`, `docs/migrations.md` and `docs/seeders.md`.

## RomeDB

- `@Entity({ model: "document" })` stores documents, which can hold record links.
- The first request applies pending migrations.
- A batch has at most 32 statements.
- On Node, the server opens a file (`ROMEDB_URL`, default `storage/romedb/app.romedb`). Stop the server before you run migrations on it.
- On Workers, use a URL with `ROMEDB_TOKEN`.
