---
title: 'ORM seeders'
description: 'Fill the database with named seeders.'
---

# ORM seeders

A seeder writes known data to the database. Define it with `defineSeeder()`:

```ts
import { defineSeeder } from '@cossackframework/database';
import { Role } from '../models/Role';

export default defineSeeder({
  name: 'roles',
  transaction: 'auto',
  async run() {
    await Role.upsert(
      {
        id: crypto.randomUUID(),
        name: 'admin',
        permissions: [],
        createdAt: new Date(),
      },
      ['name'],
    );
  },
});
```

Register it in `src/seeders/index.ts`:

```ts
import roles from './roles.seeder';

export const seeds = [roles] as const;
```

Run seeders with `cossack seeder` or its alias `cossack seed`:

```sh
cossack seeder list
cossack seeder run
cossack seed run --only roles
```

`--only` takes comma-separated names.

| `transaction` | Behavior |
| --- | --- |
| `'auto'` (default) | Uses an interactive transaction when the provider supports it. |
| `'required'` | Fails on providers without interactive transactions, such as D1 and RomeDB. |
| `'none'` | Uses no transaction. |

Write idempotent statements, such as `upsert`, so that a seeder can run again.

`run({ orm, sql, signal })` receives the ORM and its `sql` tag. Instead of `run`, a seeder can declare `operations`, a list of SQL fragments. `--dry-run` can then show them in its plan.
