import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { Tenant } from '@cossackframework/database/tables';

vi.stubGlobal('__', (value: string) => value);
const opened = vi.hoisted(() => ({ environments: [] as unknown[], tenantEnvironments: [] as unknown[], closed: 0 }));
vi.mock('@/orm/factory', async original => {
    const actual = await original<typeof import('@/orm/factory')>();
    return {
        getORM: undefined,
        createRequestORM: async (env: never) => {
            opened.environments.push(env);
            const orm = await actual.getORM(env);
            return { run: orm.run.bind(orm), close: async () => { opened.closed++; } };
        },
        tenantORM: (env: unknown, tenant: never) => { opened.tenantEnvironments.push(env); return actual.tenantORM(env, tenant); },
    };
});
const { networkFor } = await import('../src/cms/index');
const { cmsScheduled } = await import('../src/cms/entry');
const { getORM } = await vi.importActual<typeof import('@/orm/factory')>('@/orm/factory');
const { systemPrincipal } = await import('@cossackframework/cms');

const directory = mkdtempSync(path.join(tmpdir(), 'cms-maintenance-'));
const env = { ROMEDB_URL: path.join(directory, 'main.romedb'), ROMEDB_PENDING_DIR: path.join(directory, 'pending'), MEDIA_DIR: path.join(directory, 'media'), APP_URL: 'http://localhost:3000' };

afterAll(async () => {
    const network = networkFor(env as never);
    await network.release('site-shop');
    await network.db.close();
    rmSync(directory, { recursive: true, force: true });
});

it('opens an ORM for one scheduled run on Workers, gives each site the bindings, and closes the ORM', async () => {
    const network = networkFor(env as never);
    await network.main.schema.migrate();
    await network.setEnabled(true, { principal: systemPrincipal('test') });
    const orm = await getORM(env);
    const site = { deletedAt: null, createdAt: new Date() };
    await orm.run(async () => {
        await Tenant.insert({ ...site, id: 'old', slug: 'old', name: 'Old', database: 'pending-old', status: 'deleted', deletedAt: new Date(Date.now() - 31 * 24 * 60 * 60_000) } as never);
        await Tenant.insert({ ...site, id: 'shop', slug: 'shop', name: 'Shop', database: 'site-shop', status: 'active' } as never);
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const work: Promise<unknown>[] = [];
    cmsScheduled(env, { waitUntil: promise => { work.push(promise); } });
    await Promise.all(work);
    expect(errors.mock.calls).toEqual([]);
    expect(opened).toEqual({ environments: [env], tenantEnvironments: [env], closed: 1 });
    expect(await orm.run(async () => (await Tenant.find()).map(tenant => tenant.id))).toEqual(['shop']);
});
