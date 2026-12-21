import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createORM, type ORM } from '@cossackframework/database';
import { nodeSQLite } from '@cossackframework/database/node';
import { models } from '@/models/index';

// Outside a network every account is this site's own.
vi.mock('#app/tenants', () => ({ accounts: (work: () => unknown) => work(), asMainAccount: (work: () => unknown) => work(), currentTenant: () => null }));

const { ormPeople } = await import('../src/cms/people');

describe('the people port: who uses a file as their picture', () => {
    let orm: ORM;

    beforeAll(async () => {
        orm = createORM({ adapter: await nodeSQLite(), entities: [...models] });
        await orm.run(async () => {
            // The columns of `users` this question reads (packages/scaffold/template/src/migrations/0001_create_users.ts).
            await orm.sql`CREATE TABLE users (id VARCHAR(191) PRIMARY KEY, email VARCHAR(191) NOT NULL UNIQUE, avatar TEXT)`;
            const account = (id: string, avatar: string | null) => orm.sql`INSERT INTO users (id, email, avatar) VALUES (${id}, ${`${id}@example.com`}, ${avatar})`;
            await account('ada', '/media/file_1/ada.png');
            await account('bob', '/media/file_1/bob.png');
            // `_` is a wildcard in LIKE: this address is another file's.
            await account('cy', '/media/fileX1/cy.png');
            await account('dee', 'https://example.com/media/file_1/dee.png');
            await account('eve', null);
        });
    });

    afterAll(() => orm?.close());

    it('finds the accounts whose avatar is an address of the file', async () => {
        await orm.run(async () => {
            expect([...await ormPeople.withAvatar!('/media/file_1/')].sort()).toEqual(['ada', 'bob']);
            expect(await ormPeople.withAvatar!('/media/file_2/')).toEqual([]);
        });
    });
});
