import { beforeAll, describe, expect, it } from 'vitest';
import { contentModule, createCMS, DEFAULT_ROLES, SITE_SEARCH, type CmsHost, type Principal, memoryPeople } from '../src/server/internal';
import type { RomeDB } from '@cossackframework/romedb';
import { romedbService, live } from './helpers';

describe.skipIf(!live)('site search index', () => {
    const service = romedbService();
    let cms: CmsHost;
    let editor: Principal;
    let db: RomeDB;

    async function settle() {
        const deadline = Date.now() + 60_000;
        while ((await cms.outbox.dispatch({ limit: 100 })).delivered.length && Date.now() < deadline) { /* next */ }
        expect((await cms.search.status()).rebuilding).toBe(false);
    }
    const content = (text: string) => [{ _id: 'h', type: 'core/heading', data: { text } }];
    const found = async (text: string, options: Parameters<CmsHost['search']['query']>[1] = {}) => (await cms.search.query(text, options)).hits.map(hit => `${hit.collection}:${hit.id}`);

    beforeAll(async () => {
        db = service.database();
        cms = createCMS({ people: memoryPeople(),  db, modules: [contentModule] });
        expect((await cms.schema.migrate()).failed).toBeUndefined();
        for (const role of DEFAULT_ROLES) await cms.users.defineRole({ ...role, permissions: [...role.permissions] });
        editor = (await cms.users.principal((await cms.users.create({ email: 'editor@example.com', name: 'Editor', roles: ['editor'] })).id))!;
        await settle();
        expect((await cms.search.status()).entries).toBe(0);
    }, 60_000);

    it('holds only what visitors may read, in step with every write', async () => {
        const posts = cms.resource('cms/posts');
        const context = { principal: editor };
        let post = await posts.create({ title: 'Zebra crossing', content: content('Stripes on the road') }, context);
        expect(await found('zebra')).toEqual([]);
        post = await posts.update(post.id, { status: 'published' }, { ...context, expectedRevision: post.rev });
        expect(await found('zebra')).toEqual([`posts:${post.id}`]);
        expect(await found('stripes road')).toEqual([`posts:${post.id}`]);
        post = await posts.update(post.id, { password: 'secret' }, { ...context, expectedRevision: post.rev });
        expect(await found('zebra')).toEqual([]);
        post = await posts.update(post.id, { password: '' }, { ...context, expectedRevision: post.rev });
        expect(await found('zebra')).toEqual([`posts:${post.id}`]);
        post = await posts.update(post.id, { membersOnly: true }, { ...context, expectedRevision: post.rev });
        expect(await found('zebra')).toEqual([]);
        post = await posts.update(post.id, { membersOnly: false, status: 'draft' }, { ...context, expectedRevision: post.rev });
        expect(await found('zebra')).toEqual([]);
        post = await posts.update(post.id, { status: 'published' }, { ...context, expectedRevision: post.rev });
        expect(await found('zebra')).toEqual([`posts:${post.id}`]);
        await expect(posts.update(post.id, { title: 'Quokka' }, { ...context, expectedRevision: post.rev - 1 })).rejects.toMatchObject({ code: 'CMS_CONFLICT' });
        expect(await found('quokka')).toEqual([]);
        await posts.delete(post.id, { ...context, expectedRevision: post.rev });
        expect(await found('zebra')).toEqual([]);
    });

    it('ignores accents, and marks the words as they are written', async () => {
        const post = await cms.resource('cms/posts').create({ title: 'Đường phố', content: content('Quán cà phê ở Đà Nẵng'), status: 'published' }, { principal: editor });
        for (const typed of ['ca phe', 'cà phê', 'da nang', 'duong pho', 'CÀ PHE']) expect(await found(typed), typed).toEqual([`posts:${post.id}`]);
        const { snippet } = (await cms.search.query('ca phe')).hits[0]!;
        expect(snippet.filter(part => part.match).map(part => part.text)).toEqual(['cà', 'phê']);
        await cms.resource('cms/posts').delete(post.id, { principal: editor, expectedRevision: post.rev });
    });

    it('ranks every collection together, titles first, pages, marks snippets and falls back to any word', async () => {
        const context = { principal: editor };
        const page = await cms.resource('cms/pages').create({ title: 'Walrus facts', status: 'published' }, context);
        const posts = [];
        for (let index = 0; index < 23; index++) posts.push(await cms.resource('cms/posts').create({ title: `Walrus note ${index}`, content: content(`The walrus number ${index} lives near ice`), status: 'published' }, context));
        const first = await cms.search.query('walrus', { perPage: 10 });
        expect(first.hits).toHaveLength(10);
        expect(first.next).toBe(true);
        const third = await cms.search.query('walrus', { perPage: 10, page: 3 });
        expect(third.hits).toHaveLength(4);
        expect(third.next).toBe(false);
        const all = [...first.hits, ...(await cms.search.query('walrus', { perPage: 10, page: 2 })).hits, ...third.hits].map(hit => `${hit.collection}:${hit.id}`);
        expect(new Set(all).size).toBe(24);
        expect(all).toContain(`pages:${page.id}`);
        expect(await found('walrus', { collections: ['pages'] })).toEqual([`pages:${page.id}`]);
        const mention = await cms.resource('cms/posts').create({ title: 'Ice field', content: content('Snow and wind for miles, then a walrus, then more snow and wind for miles'), status: 'published' }, context);
        const ranked = (await cms.search.query('walrus', { perPage: 50 })).hits;
        expect(ranked).toHaveLength(25);
        expect(ranked.at(-1)!.id).toBe(mention.id);
        expect((await cms.search.query('walr', { perPage: 50 })).hits.map(hit => hit.id)).toEqual(ranked.map(hit => hit.id));
        expect((await cms.search.query('w', { perPage: 50 })).hits).toEqual([]);
        for (const typed of ['ice number', 'ice numb']) {
            const snippet = (await cms.search.query(typed, { perPage: 1 })).hits[0]!.snippet;
            expect(snippet.filter(part => part.match).map(part => part.text), typed).toEqual(['number', 'ice']);
            expect(snippet.map(part => part.text).join(''), typed).toMatch(/^The walrus number \d+ lives near ice$/);
        }
        expect(ranked.find(hit => hit.id === page.id)!.snippet).toEqual([]);
        const loose = await cms.search.query('walrus pelican');
        expect(loose.loose).toBe(true);
        expect(loose.hits.length).toBeGreaterThan(0);
        expect((await cms.search.query('pelican')).hits).toEqual([]);
        for (const typed of ['NOT walrus', 'title:walrus', 'walrus^2', '"walrus', 'walrus*', 'AND']) await expect(cms.search.query(typed)).resolves.toBeDefined();
        expect(await found('-walrus')).toEqual([]);
    });

    it('rebuilds in rounds, and again for a collection whose path changes', async () => {
        const context = { principal: editor };
        for (let start = 0; start < 190; start += 10) {
            await Promise.all(Array.from({ length: 10 }, (_, index) => cms.resource('cms/posts').create({ title: `Heron ${start + index}`, status: 'published' }, context)));
        }
        await settle();
        const before = (await cms.search.status()).entries;
        expect(before).toBeGreaterThan(210);
        await db.write([{ rql: `DELETE FROM ${SITE_SEARCH.collection}` }]);
        expect((await cms.search.status()).entries).toBe(0);
        await cms.search.rebuild();
        await settle();
        expect((await cms.search.status()).entries).toBe(before);
        const rounds = await db.read([{ rql: 'SELECT count(*) FROM cms_outbox WHERE topic = $topic', params: { $topic: SITE_SEARCH.topic } }]);
        expect(Number(rounds.results[0]!.rows[0]![0])).toBeGreaterThanOrEqual(3);

        const definition = cms.collections.get('posts');
        await cms.collections.save({ ...definition, path: null }, { kind: 'system', reason: 'test' });
        await settle();
        expect(await found('heron')).toEqual([]);
        expect((await found('walrus')).every(hit => hit.startsWith('pages:'))).toBe(true);
        await cms.collections.save({ ...cms.collections.get('posts'), path: 'posts' }, { kind: 'system', reason: 'test' });
        await settle();
        expect((await cms.search.query('heron', { perPage: 50 })).hits).toHaveLength(50);
    }, 120_000);
});
