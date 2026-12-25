import { accountMigrations, cacheMigrations } from '../../database/src/tables/index.ts';

export const packagedMigrations = [...accountMigrations, ...cacheMigrations].sort((a, b) => a.name.localeCompare(b.name));

/** The same migrations written with callbacks, as a project can write them. */
export const callbackMigrations = packagedMigrations.map(({ operations, ...migration }) => ({
  ...migration,
  up({ schema }) { for (const statement of operations.up) schema.raw(statement); },
  down({ schema }) { for (const { tableName } of operations.down) schema.dropTable(tableName); },
}));
