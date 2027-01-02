# Cossack Studio

A database inspector for the browser. It works with Cloudflare D1, SQLite, Turso,
PostgreSQL and MySQL through the `orm.config.ts` of your project.

```sh
cossack add studio
pnpm install
pnpm studio
```

`pnpm studio` runs `cossack studio`, which accepts these options:

```sh
cossack studio --no-open --port 4983
cossack studio --driver postgres
cossack studio --target remote --database DB
```

`--target remote` opens the deployed D1 database with your `cf auth login`, or with
`CLOUDFLARE_API_TOKEN`.
Edits change the deployed data immediately.

Studio listens only on the local machine. The launch URL contains a token that
works once, and the browser then keeps a session cookie. To open Studio in another
browser, restart it.

Studio loads `.env` and `.dev.vars`. Shell variables take precedence. If it cannot
tell SQLite and Turso apart, set `DB_CONNECTION` or `COSSACK_STUDIO_DRIVER`.

## What you can do

- Browse tables with row counts, 100 rows per page by default. Related rows open below a row, up to 50.
- Edit rows inline, with a JSON editor for JSON columns.
- Run one SQL statement at a time. The console shows at most 1,000 rows.
- See the structure of a table: physical and ORM types, relations, and differences between them.
- See the applied, pending and changed migrations. Studio never applies a migration.

Studio caches the schema. Click refresh in the Browse tab after another program
changes it.

A batch edit or delete is one transaction on SQLite, Turso, PostgreSQL and MySQL.
D1 has no interactive transactions: when a batch fails, the rows that changed
before the failure stay changed, and the error reports how many.

## Use it from code

```ts
import { inspectStudioProject, runStudio } from '@cossackframework/studio';

await runStudio({ projectRoot: process.cwd(), port: 4983, open: true });

// Read the schema and the migrations without a server.
const facts = await inspectStudioProject({
  projectRoot: process.cwd(),
  mode: 'staging',
  target: 'local',
  binding: 'STAGING_DB',
});
```

Set `provider` in `runStudio` when Studio cannot detect a custom dialect.
