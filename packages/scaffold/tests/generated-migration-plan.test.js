import { expect, it, vi } from 'vitest';
import * as database from '../../database/src/index.ts';
import { nodeSQLite } from '../../database/src/runtime/node.ts';
import { packagedMigrations } from './packaged-migrations.js';

async function sqliteORM() { return database.createORM({ adapter: await nodeSQLite(), entities: [] }); }
async function schema(orm) {
  return (await orm.executeFragment(orm.sql.unsafe("SELECT name, type, sql FROM sqlite_master WHERE name NOT LIKE '_cossack%' AND name NOT LIKE 'sqlite_%' ORDER BY name"), 'select')).rows;
}

it('all packaged migrations have complete read-only operations', async () => {
  expect(packagedMigrations).toHaveLength(9);
  const callbacks = vi.fn(() => { throw new Error('Callbacks must not execute while planning or applying declarative migrations'); });
  const migrations = packagedMigrations.map(migration => ({...migration,up:callbacks,down:callbacks}));
  const orm = await sqliteORM();
  try {
    await orm.run(async () => {
      const runner = new database.MigrationRunner(orm,migrations);
      const plan = await runner.plan();
      expect(plan).toHaveLength(9);
      expect(plan.every(entry=>entry.complete && entry.statements.length>0)).toBe(true);
      expect(packagedMigrations.every(migration=>migration.operations.down.length>0)).toBe(true);
      expect(await schema(orm)).toEqual([]);
      await runner.up();
      expect(callbacks).not.toHaveBeenCalled();
      expect((await runner.plan('down'))[0]).toMatchObject({name:'0009_create_tenants',complete:true});
      expect((await runner.plan('down'))[0].statements.map(statement=>statement.text)).toContain('DROP TABLE "tenant_sessions"');
      await runner.down({count:9});
      expect(await schema(orm)).toEqual([]);
      expect(callbacks).not.toHaveBeenCalled();
    });
  } finally {await orm.close();}
});
