import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createORM, SchemaBuilder, type ORM } from '@cossackframework/database';
import { nodeSQLite } from '@cossackframework/database/node';
import { models } from '@/models/index';
import { User } from '@/models/User';
import { UserSecurity } from '@/models/UserSecurity';

const databases = vi.hoisted(() => ({ tenant: undefined as unknown }));
vi.mock('../src/tenants', async original => ({ ...await original<object>(), tenantsEnabled: true, currentTenant: () => null, withTenant: (_: unknown, work: () => Promise<unknown>) => (databases.tenant as ORM).run(work) }));

const { moveAccount } = await import('../src/services/tenants');

const tenant = { id: 't1', slug: 'acme', name: 'Acme', database: 'acme', status: 'active' } as never;

async function database(): Promise<ORM> {
    const orm = createORM({ adapter: await nodeSQLite(), entities: [...models] });
    const builder = new SchemaBuilder();
    for (const entity of orm.schema().entities) if (['users', 'user_security', 'passkeys', 'api_tokens'].includes(entity.tableName)) builder.createTable(entity);
    await orm.run(async () => {
        await builder.execute(orm);
        await orm.sql`CREATE TABLE sessions (id VARCHAR(191) PRIMARY KEY, user_id VARCHAR(191))`;
        await orm.sql`CREATE TABLE user_roles (user_id VARCHAR(191), role_id VARCHAR(191), created_at VARCHAR(64), PRIMARY KEY (user_id, role_id))`;
        await orm.sql`CREATE TABLE tenant_members (tenant_id VARCHAR(191), user_id VARCHAR(191), meta TEXT, created_at VARCHAR(64), PRIMARY KEY (tenant_id, user_id))`;
    });
    return orm;
}

describe('an account move that stops halfway', () => {
    let main: ORM;
    let acme: ORM;
    const inMain = <T>(work: () => Promise<T>) => main.run(work);
    const account = (own: boolean) => ({ id: 'ada', email: 'ada@example.com', name: 'Ada', passwordHash: own ? 'hash' : null, avatar: null, meta: null, status: 'active', tenantAccount: own, createdAt: new Date() }) as never;
    const secret = { userId: 'ada', totpSecret: 'totp', totpConfirmedAt: null, totpLastStep: null, recovery: null, updatedAt: new Date() } as never;

    beforeEach(async () => { [main, acme] = await Promise.all([database(), database()]); databases.tenant = acme; });
    afterEach(async () => { vi.restoreAllMocks(); await main.close(); await acme.close(); });

    it('can be finished on the way to the main database', async () => {
        await acme.run(async () => { await User.insert(account(true)); await UserSecurity.insert(secret); });
        const stop = vi.spyOn(User, 'update').mockRejectedValueOnce(new Error('stopped'));
        await expect(inMain(() => moveAccount(tenant, 'ada', 'main'))).rejects.toThrow('stopped');
        stop.mockRestore();
        await inMain(() => moveAccount(tenant, 'ada', 'main'));
        expect(await inMain(() => User.findOne({ where: { id: 'ada' } }))).toMatchObject({ passwordHash: 'hash' });
        expect(await inMain(() => UserSecurity.findOne({ where: { userId: 'ada' } }))).toMatchObject({ totpSecret: 'totp' });
        expect(await acme.run(() => User.findOne({ where: { id: 'ada' } }))).toMatchObject({ passwordHash: null, tenantAccount: false });
    });

    it.each([['before the authenticator moves', () => vi.spyOn(UserSecurity, 'insert')], ['at the last step', () => vi.spyOn(User, 'delete')]] as const)('can be finished on the way to the tenant when it stops %s', async (_name, spy) => {
        await acme.run(() => User.insert(account(false)));
        await inMain(async () => { await User.insert({ ...account(true) as object, tenantAccount: false } as never); await UserSecurity.insert(secret); });
        const stop = spy();
        stop.mockRejectedValueOnce(new Error('stopped'));
        await expect(inMain(() => moveAccount(tenant, 'ada', 'tenant'))).rejects.toThrow('stopped');
        stop.mockRestore();
        await inMain(() => moveAccount(tenant, 'ada', 'tenant'));
        expect(await inMain(() => User.findOne({ where: { id: 'ada' } }))).toBeNull();
        expect(await acme.run(() => User.findOne({ where: { id: 'ada' } }))).toMatchObject({ passwordHash: 'hash', tenantAccount: true });
        expect(await acme.run(() => UserSecurity.findOne({ where: { userId: 'ada' } }))).toMatchObject({ totpSecret: 'totp' });
        await expect(inMain(() => moveAccount(tenant, 'ada', 'tenant'))).rejects.toThrow('already');
    });
});
