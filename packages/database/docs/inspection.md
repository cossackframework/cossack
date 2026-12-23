---
title: Database inspection
description: Read the schema, models, capabilities and migration status of a database.
---

# Database inspection

```sh
cossack schema inspect --json --env staging --target local
```

The result has the database schema, the models and relations, the driver capabilities and
the migration status and history. The command changes nothing. Studio shows the same data
under "Database capabilities and migrations".

In code:

```ts
import { inspectConfiguredDatabase } from '@cossackframework/database/tooling';
import config from './orm.config.js';

const facts = await inspectConfiguredDatabase(config, {
  cwd: process.cwd(),
  configPath: 'orm.config.ts',
  environment: 'staging',
  target: 'local',
  readOnly: true,
});
console.log(facts.migrations.map(item => ({ name: item.name, state: item.state })));
```

- It passes `readOnly: true` to your adapter factory and closes the connection at the
  end. The factory must then not write.
- `inspectDatabase(orm, migrations)` uses an open ORM and does not close it.
- The result has no connection URLs, credentials or column default values. `hasDefault`
  shows that a column has a default.
- The capabilities are what the driver declares, not a connection test.
