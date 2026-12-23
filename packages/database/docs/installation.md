---
title: Installation
description: Install Cossack ORM, configure decorators, and create an ORM instance.
---

# Installation

You need Node.js 22 or newer, Bun, or Cloudflare Workers. The package is ESM-only.

```sh
pnpm add @cossackframework/database reflect-metadata
```

Import `reflect-metadata` one time, before your models:

```ts
import "reflect-metadata";
```

## TypeScript configuration

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "useDefineForClassFields": false
  }
}
```

Set `"type": "module"` in `package.json`. With `NodeNext`, use `.js` in relative imports.

## Choose a runtime adapter

| Import | Adapters |
| --- | --- |
| `@cossackframework/database/node` | `nodeSQLite`, `betterSQLite`, `postgres`, `mysql`, `turso` |
| `@cossackframework/database/bun` | `bun` for SQLite, PostgreSQL or MySQL |
| `@cossackframework/database/cloudflare` | `d1`, `hyperdrivePostgres`, `hyperdriveMySQL` |
| `@cossackframework/database/cloudflare-turso` | `turso` for Workers |

Some adapters need a driver. Install only the one that you use:

```sh
pnpm add pg                        # PostgreSQL
pnpm add mysql2                    # MySQL
pnpm add @tursodatabase/database   # embedded Turso
pnpm add @tursodatabase/serverless # remote Turso
pnpm add better-sqlite3
```

`nodeSQLite`, D1 and Bun need no driver.

## Create an ORM

```ts
import { createORM } from "@cossackframework/database";
import { nodeSQLite } from "@cossackframework/database/node";
import { entities } from "./models/index.js";

export const orm = createORM({
  adapter: await nodeSQLite({ filename: "app.db" }),
  entities,
});
```

Put every relation target in `entities`. `createORM()` throws for duplicate names,
missing primary keys, unknown relations and unclear column types.

## Create `orm.config.ts`

The CLI and Studio read this file:

```ts
import { defineConfig } from "@cossackframework/database";
import { nodeSQLite } from "@cossackframework/database/node";
import { entities } from "./src/models/index.js";
import { migrations } from "./migrations/index.js";
import { seeders } from "./seeders/index.js";

export default defineConfig({
  entities,
  migrations,
  seeds: seeders,
  adapter: () => nodeSQLite({ filename: "app.db" }),
});
```

Check the setup:

```sh
cossack-orm schema check
cossack-orm migration status
```

For a configuration file in another place, add `--config ./config/orm.config.ts`.

Next: [Models](./models.md) and [Runtimes](./runtimes.md).
