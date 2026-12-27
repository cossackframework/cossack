import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { ANONYMOUS, contentModule, createCMS, DEFAULT_ROLES, memoryPeople, type CmsHost, type CmsUser, type Principal } from '../../src/server/internal';
import { live, romedbService } from '../../tests/helpers';

vi.stubGlobal('env', (_name: string, fallback: string) => fallback);
vi.stubGlobal('__', (text: string) => text);

const { entriesList } = await import('../src/cms/manage');
const { archive, authorArchive } = await import('../src/cms/site');
const { runMaintenance } = await import('../src/cms/maintenance');

const admin: Principal = { kind: 'user', id: 'admin-1', roles: ['admin'], permissions: ['*'] };

describe.skipIf(!live)('lists with many entries', () => {
    const service = romedbService();
    let cms: CmsHost;
    let author: CmsUser;

    beforeAll(async () => {
        cms = createCMS({ db: service.database(), modules: [contentModule], people: memoryPeople() });
        expect((await cms.schema.migrate()).failed).toBeUndefined();
        await cms.ready({ force: true });
        for (const role of DEFAULT_ROLES) await cms.users.defineRole({ ...role, permissions: [...role.permissions] });
        author = await cms.users.create({ email: 'ada@example.com', name: 'Ada', roles: ['editor'] });
        const ada = (await cms.users.principal(author.id))!;
        for (let at = 0; at < 120; at += 10) await Promise.all(Array.from({ length: 10 }, (_, index) => cms.resource('cms/posts').create({ title: `Post ${at + index}`, status: 'published', publishedAt: 1_000_000 + (at + index) * 1000 }, { principal: ada })));
    });

    const list = async (query: Record<string, string>) => {
        const app = new Hono();
        app.get('/', async c => { c.set('cms' as never, cms as never); c.set('principal' as never, ANONYMOUS as never); return c.json(await entriesList(c, 'posts', query)); });
        app.onError(error => new Response((error as Error).message, { status: 422 }));
        return app.request('/');
    };

    it('refuses an API page that it cannot reach instead of repeating one', async () => {
        const last = await (await list({ page: '12' })).json() as { items: unknown[]; pages: number };
        expect([last.items.length, last.pages]).toEqual([10, 12]);
        expect(((await (await list({ page: '700' })).json()) as { items: unknown[] }).items).toEqual([]);
        expect((await list({ page: '1002' })).status).toBe(422);
    });

    it('shows nothing, not the last page, on an archive page past the reach', async () => {
        const posts = cms.collections.get('posts');
        expect((await archive(cms, posts, 12, { base: '/posts', perPage: 10 })).entries).toHaveLength(10);
        expect((await archive(cms, posts, 2000, { base: '/posts', perPage: 10 })).entries).toEqual([]);
    });

    it('reaches the entries of an author after the first 100', async () => {
        await cms.settings.update('reading', { postsPerPage: 10 }, { principal: admin });
        const titles = async (page: number) => (await authorArchive(cms, author, page, '/author/ada')).entries.map(entry => entry.title);
        expect((await titles(1))[0]).toBe('Post 119');
        expect(await titles(12)).toEqual(Array.from({ length: 10 }, (_, index) => `Post ${9 - index}`));
        await cms.collections.save({ name: 'essays', label: 'Essays', singular: 'Essay', icon: 'book', path: 'essays', schema: { type: 'Article' }, features: {}, fields: {} }, admin);
        expect(await titles(12)).toEqual(Array.from({ length: 10 }, (_, index) => `Post ${9 - index}`));
    });

    it('removes the notes of missing entries on each site, past the first 50 entries', async () => {
        const other = createCMS({ db: (await service.fresh()).db, modules: [contentModule], people: memoryPeople(), site: 'other' });
        expect((await other.schema.migrate()).failed).toBeUndefined();
        const posts = (await cms.resource('cms/posts').list({ limit: 60 }, { principal: admin })).records;
        for (const post of posts) await cms.notes.create({ resource: 'cms/posts', recordId: post.id, userId: 'ada', target: 'entry', body: 'Check' });
        await cms.notes.create({ resource: 'cms/posts', recordId: 'zz-gone', userId: 'ada', target: 'entry', body: 'Orphan' });
        await runMaintenance(cms);
        await runMaintenance(other);
        await runMaintenance(cms);
        expect((await cms.notes.entries(200)).map(entry => entry.recordId)).not.toContain('zz-gone');
        expect(await cms.notes.entries(200)).toHaveLength(60);
    });
});
