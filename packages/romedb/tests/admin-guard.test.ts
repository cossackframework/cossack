// The dashboard's last-administrator writes (packages/dashboard/app/src/services/admin-guard.ts)
// on RomeDB, sent at once. The other databases: packages/scaffold/tests/admin-guard-live.test.js.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createORM, isWriteConflict, type ORM } from '@cossackframework/database';
import * as guard from '../../dashboard/app/src/services/admin-guard';
import { createRomeDB, MemoryPendingWriteStore, type RomeDB } from '../src/index';
import { romedb } from '../src/orm';
import { liveRomeDBTests, startRomeDBService, type RomeDBTestService } from '../src/testing';

const live = liveRomeDBTests() ? describe : describe.skip;
const PEOPLE = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];

live('the last administrator on RomeDB', () => {
    let service: RomeDBTestService;
    let db: RomeDB;
    let orm: ORM;

    beforeAll(async () => {
        service = await startRomeDBService();
        db = createRomeDB({ url: service.url, token: service.token, pending: new MemoryPendingWriteStore() });
        await db.preflight();
        orm = createORM({ adapter: await romedb(db), entities: [] });
        // The columns of the account tables that the writes read (packages/scaffold/template/src/migrations).
        await orm.run(async () => {
            await orm.sql`CREATE TABLE users (id VARCHAR(191) PRIMARY KEY, email VARCHAR(191) NOT NULL UNIQUE, status VARCHAR(16) NOT NULL DEFAULT 'active', network_admin BOOLEAN NOT NULL DEFAULT FALSE)`;
            await orm.sql`CREATE TABLE roles (id VARCHAR(191) PRIMARY KEY, name VARCHAR(191) NOT NULL UNIQUE)`;
            await orm.sql`CREATE TABLE user_roles (user_id VARCHAR(191) NOT NULL, role_id VARCHAR(191) NOT NULL, CONSTRAINT user_roles_pkey PRIMARY KEY (user_id, role_id))`;
        });
    }, 60_000);

    afterAll(async () => { await orm?.close(); await db?.close(); await service?.stop(); });

    const count = async (table: 'admins' | 'network' | 'users') => Number((table === 'admins'
        ? await orm.sql<{ total: number }>`SELECT COUNT(*) AS total FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id WHERE ur.role_id = 'admin' AND u.status = 'active'`
        : table === 'network' ? await orm.sql<{ total: number }>`SELECT COUNT(*) AS total FROM users WHERE network_admin = TRUE AND status = 'active'`
        : await orm.sql<{ total: number }>`SELECT COUNT(*) AS total FROM users`).rows[0]!.total);

    /** Six active accounts, each an administrator and a network administrator, and one member. */
    async function seed(): Promise<void> {
        await orm.sql`DELETE FROM user_roles`;
        await orm.sql`DELETE FROM users`;
        await orm.sql`DELETE FROM roles`;
        await orm.sql`INSERT INTO roles (id, name) VALUES ('admin', 'Admin')`;
        for (const id of PEOPLE) {
            await orm.sql`INSERT INTO users (id, email, network_admin) VALUES (${id}, ${`${id}@example.com`}, TRUE)`;
            await orm.sql`INSERT INTO user_roles (user_id, role_id) VALUES (${id}, 'admin')`;
        }
        await orm.sql`INSERT INTO users (id, email) VALUES ('member', 'member@example.com')`;
    }

    /** Every write at once: how many changed a row. A write the database turned away as a conflict changed none. */
    async function atOnce(write: (id: string) => Promise<boolean>): Promise<number> {
        const results = await Promise.all(PEOPLE.map(id => write(id).catch((error) => { if (isWriteConflict(error)) return false; throw error; })));
        return results.filter(Boolean).length;
    }

    it('keeps one administrator when every one is removed at once', async () => {
        await orm.run(async () => {
            await seed();
            const removed = await atOnce(id => guard.removeAdminRole(id));
            expect(removed).toBeLessThan(PEOPLE.length);
            expect(await count('admins')).toBe(PEOPLE.length - removed);
            // One after another, the rest go and the last one stays.
            for (const id of PEOPLE) await guard.removeAdminRole(id);
            expect(await count('admins')).toBe(1);
            expect(await guard.removeAdminRole('member')).toBe(false);

            await seed();
            await atOnce(id => guard.removeNetworkAdmin(id));
            expect(await count('network')).toBeGreaterThanOrEqual(1);
            for (const id of PEOPLE) await guard.removeNetworkAdmin(id);
            expect(await count('network')).toBe(1);

            await seed();
            await atOnce(id => guard.disableAccount(id, true));
            expect(await count('admins')).toBeGreaterThanOrEqual(1);
            for (const id of PEOPLE) await guard.disableAccount(id, true);
            expect(await count('admins')).toBe(1);
            expect(await count('network')).toBe(1);
            expect(await guard.disableAccount('member', true)).toBe(true);
            expect(await guard.disableAccount('member', true)).toBe(false);

            await seed();
            await atOnce(id => guard.deleteAccountRow(id, true));
            expect(await count('admins')).toBeGreaterThanOrEqual(1);
            for (const id of PEOPLE) await guard.deleteAccountRow(id, true);
            expect(await count('admins')).toBe(1);
            expect(await count('users')).toBe(2);
            expect(await guard.deleteAccountRow('member', true)).toBe(true);
        });
    }, 120_000);
});
