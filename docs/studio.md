---
title: "Studio"
description: "Browse and edit your database in the browser."
---

# Studio

Studio is a database inspector that runs on your machine. It opens the database of the project's `orm.config.ts`. It needs Node.js.

```sh
cossack add studio   # also adds the database feature
pnpm install
pnpm studio
```

It supports Cloudflare D1, SQLite, Turso, PostgreSQL, and MySQL. You can:

- Read the schema and see where the models and the tables differ.
- Browse and edit rows, and open related rows.
- Run one SQL statement at a time. The console shows up to 1,000 rows.
- Update and delete many rows at once. This runs in one transaction, except on D1, where a batch can stop part way.

## Options

```sh
cossack studio --no-open --port 4983
cossack studio --driver postgres
cossack studio --target remote --database DB
```

`--target remote` opens the deployed D1 database with your `cf auth login`, or with `CLOUDFLARE_API_TOKEN`. Changes there affect deployed data at once. See [`cossack studio`](/docs/cossack-cli.md#cossack-studio) for every option.

Studio reads `.env` and `.dev.vars`, but variables from the shell win. If it cannot detect the driver, set `--driver`, `COSSACK_STUDIO_DRIVER`, or `DB_CONNECTION`.

Studio only listens on your machine. Its URL works once. To open Studio in another browser, restart it.

## Programmatic use

```ts
import { inspectStudioProject, runStudio } from '@cossackframework/studio';

const facts = await inspectStudioProject({ projectRoot: process.cwd(), mode: 'staging', target: 'local' });
await runStudio({ projectRoot: process.cwd(), port: 4983, open: true });
```

`inspectStudioProject` returns the driver, the schema of the database and the models, relations, and migrations. It does not change the database.
