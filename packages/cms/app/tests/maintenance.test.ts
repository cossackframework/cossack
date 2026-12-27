import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Tenant, TenantDomain } from '@cossackframework/database/tables';

vi.stubGlobal('__', (value: string) => value);
const directory = mkdtempSync(path.join(tmpdir(), 'cms-maintenance-'));
const env = { ROMEDB_URL: path.join(directory, 'main.romedb'), ROMEDB_PENDING_DIR: path.join(directory, 'pending'), MEDIA_DIR: path.join(directory, 'media'), APP_URL: 'http://localhost:3000' };

const { networkFor } = await import('../src/cms/index');
const { runNetworkMaintenance } = await import('../src/cms/maintenance');
const { currentTenant } = await import('../src/tenants');
const { getORM } = await import('@/orm/factory');
const { networkSite } = await import('@cossackframework/cms/server/internal');
const { systemPrincipal } = await import('@cossackframework/cms');

const DAY = 24 * 60 * 60_000;
const site = (id: string, database: string, deletedDaysAgo: number | null) => ({
    id, slug: id, name: id, database, status: deletedDaysAgo === null ? 'active' : 'deleted',
    deletedAt: deletedDaysAgo === null ? null : new Date(Date.now() - deletedDaysAgo * DAY), createdAt: new Date(),
}) as never;

describe('maintenance outside a request', () => {
    beforeAll(async () => {
        await networkFor(env as never).main.schema.migrate();
        await (await getORM(env)).run(async () => {
            await Tenant.insert(site('old', 'pending-old', 31));
            await Tenant.insert(site('recent', 'pending-recent', 5));
            await Tenant.insert(site('shop', 'site-shop', null));
            await TenantDomain.insert({ host: 'old.localhost', tenantId: 'old', isPrimary: true, verifiedAt: null, createdAt: new Date() } as never);
        });
        const network = networkFor(env as never);
        await network.setEnabled(true, { principal: systemPrincipal('test') });
        await network.hostOf(networkSite((await (await getORM(env)).run(() => network.sites.get('shop')))!)).schema.migrate();
    });
    afterAll(async () => {
        const network = networkFor(env as never);
        await network.release('site-shop');
        await network.db.close();
        rmSync(directory, { recursive: true, force: true });
    });

    it('purges the sites deleted more than 30 days ago, and maintains each site as that site', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const network = networkFor(env as never);
        const shop = network.hostOf(networkSite((await (await getORM(env)).run(() => network.sites.get('shop')))!));
        const tenants: (string | null)[] = [];
        for (const host of [network.main, shop]) vi.spyOn(host.entries, 'runSchedule').mockImplementation(async () => { tenants.push(currentTenant()?.id ?? null); return { published: 0, unpublished: 0 }; });
        await runNetworkMaintenance(env as never);
        expect(errors.mock.calls).toEqual([]);
        expect(tenants).toEqual([null, 'shop']);
        await (await getORM(env)).run(async () => {
            expect((await Tenant.find({ order: { id: 'asc' } })).map(tenant => tenant.id)).toEqual(['recent', 'shop']);
            expect(await TenantDomain.exists({ host: 'old.localhost' })).toBe(false);
        });
        expect(existsSync(path.join(directory, 'site-shop.romedb'))).toBe(true);
    });
});
