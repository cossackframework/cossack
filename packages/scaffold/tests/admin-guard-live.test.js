// The dashboard's last-administrator writes (packages/dashboard/app/src/services/admin-guard.ts)
// on real engines, sent at once. SQLite always runs; PostgreSQL and MySQL run when
// COSSACK_TEST_POSTGRES_URL and COSSACK_TEST_MYSQL_URL name disposable databases, which
// `pnpm test:databases` sets (docs/testing.md). RomeDB: packages/romedb/tests/admin-guard.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { transformSync } from 'esbuild';
import * as database from '../../database/src/index.ts';
import { mysql, nodeSQLite, postgres } from '../../database/src/runtime/node.ts';
import { renderRecipe, resolveRecipe } from '../src/index.js';

const postgresUrl = process.env.COSSACK_TEST_POSTGRES_URL || undefined;
const mysqlUrl = process.env.COSSACK_TEST_MYSQL_URL || undefined;
if (process.env.COSSACK_TEST_REQUIRE_LIVE === '1' && !(postgresUrl && mysqlUrl)) {
  throw new Error('COSSACK_TEST_REQUIRE_LIVE=1 requires COSSACK_TEST_POSTGRES_URL and COSSACK_TEST_MYSQL_URL.');
}

function load(source) {
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022' });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(() => database, module, module.exports);
  return module.exports;
}

async function migrations() {
  const files = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'full-stack', oauth: 'github' }));
  return [...files].filter(([file]) => /^src\/migrations\/\d+_.*\.ts$/.test(file))
    .map(([, value]) => load(value.content.toString()).default).sort((a, b) => a.name.localeCompare(b.name));
}

const guard = load(readFileSync(new URL('../../dashboard/app/src/services/admin-guard.ts', import.meta.url), 'utf8'));

const targets = [
  { name: 'sqlite', skip: false, open: () => nodeSQLite() },
  { name: 'postgres', skip: !postgresUrl, open: () => postgres(postgresUrl) },
  { name: 'mysql', skip: !mysqlUrl, open: () => mysql(mysqlUrl) },
];

const PEOPLE = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];

describe.each(targets)('the last administrator on $name', target => {
  it.skipIf(target.skip)('stays when every administrator is removed at once', async () => {
    const all = await migrations();
    const orm = database.createORM({ adapter: await target.open(), entities: [] });
    const { sql } = orm;
    const run = (fragment, operation) => orm.executeFragment(fragment, operation);
    const count = async fragment => Number((await run(fragment, 'select')).rows[0].total);
    const admins = () => count(sql.fragment`SELECT COUNT(*) AS total FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id WHERE ur.role_id = 'admin' AND u.status = 'active'`);
    const networkAdmins = () => count(sql.fragment`SELECT COUNT(*) AS total FROM users WHERE network_admin = TRUE AND status = 'active'`);
    /** Six active accounts, each an administrator and a network administrator, and one member. */
    const seed = async () => {
      await run(sql.unsafe('DELETE FROM user_roles'), 'delete');
      await run(sql.unsafe('DELETE FROM users'), 'delete');
      await run(sql.unsafe('DELETE FROM roles'), 'delete');
      await run(sql.fragment`INSERT INTO roles (id, name, permissions, created_at) VALUES (${'admin'}, ${'Admin'}, ${sql.json(['*'])}, ${'2026-01-01T00:00:00.000Z'})`, 'insert');
      for (const id of [...PEOPLE, 'member']) {
        await run(sql.fragment`INSERT INTO users (id, email, network_admin, created_at) VALUES (${id}, ${`${id}@example.com`}, ${sql.unsafe(id === 'member' ? 'FALSE' : 'TRUE')}, ${'2026-01-01T00:00:00.000Z'})`, 'insert');
        if (id !== 'member') await run(sql.fragment`INSERT INTO user_roles (user_id, role_id, created_at) VALUES (${id}, ${'admin'}, ${'2026-01-01T00:00:00.000Z'})`, 'insert');
      }
    };
    /** Every write at once; how many the database let through. */
    const atOnce = async write => (await Promise.all(PEOPLE.map(id => write(id)))).filter(Boolean).length;
    try {
      await orm.run(async () => {
        const runner = new database.MigrationRunner(orm, all);
        if ((await runner.status()).some(row => row.state !== 'pending')) await runner.down({ count: all.length });
        await runner.up();

        await seed();
        expect(await atOnce(id => guard.removeAdminRole(id))).toBe(PEOPLE.length - 1);
        expect(await admins()).toBe(1);
        // Someone without the role is not a row the write changes.
        expect(await guard.removeAdminRole('member')).toBe(false);

        await seed();
        expect(await atOnce(id => guard.removeNetworkAdmin(id))).toBe(PEOPLE.length - 1);
        expect(await networkAdmins()).toBe(1);

        await seed();
        expect(await atOnce(id => guard.disableAccount(id, true))).toBe(PEOPLE.length - 1);
        expect(await admins()).toBe(1);
        expect(await networkAdmins()).toBe(1);
        // An account that is neither is disabled freely, and a second time changes nothing.
        expect(await guard.disableAccount('member', true)).toBe(true);
        expect(await guard.disableAccount('member', true)).toBe(false);

        await seed();
        expect(await atOnce(id => guard.deleteAccountRow(id, true))).toBe(PEOPLE.length - 1);
        expect(await admins()).toBe(1);
        expect(await count(sql.unsafe('SELECT COUNT(*) AS total FROM users'))).toBe(2);
        expect(await guard.deleteAccountRow('member', true)).toBe(true);

        // In a tenant only the admin role counts: the last network administrator's row may go.
        await seed();
        await run(sql.fragment`DELETE FROM user_roles WHERE user_id <> ${'a1'}`, 'delete');
        expect(await atOnce(id => id === 'a1' ? false : guard.deleteAccountRow(id, false))).toBe(PEOPLE.length - 1);
        expect(await guard.deleteAccountRow('a1', false)).toBe(false);
        expect(await guard.disableAccount('a1', false)).toBe(false);
        expect(await admins()).toBe(1);

        // A removal and a suspension of the two remaining administrators, at once.
        for (let round = 0; round < 5; round++) {
          await seed();
          await run(sql.fragment`DELETE FROM user_roles WHERE user_id NOT IN (${'a1'}, ${'a2'})`, 'delete');
          const [removed, disabled] = await Promise.all([guard.removeAdminRole('a1'), guard.disableAccount('a2', false)]);
          expect([removed, disabled].filter(Boolean).length).toBe(1);
          expect(await admins()).toBe(1);
        }

        await runner.down({ count: all.length });
      });
    } finally {
      await orm.close();
    }
  }, 120_000);
});
