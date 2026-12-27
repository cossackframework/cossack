import { beforeAll, describe, expect, it } from 'vitest';
import { contentModule, createCMS, defineResource, DEFAULT_ROLES, field, formsModule, memoryPeople, slugify, systemPrincipal, userPrincipal, validateSubmission, type Block, type CmsHost, type ImageTransformer, type Principal } from '../src/server/internal';
import { live, memoryStorage, pngBytes, romedbService } from './helpers';

const admin: Principal = { kind: 'user', id: 'admin-1', roles: ['admin'], permissions: ['*'] };
const system = systemPrincipal('test');
const plans = defineResource({
    name: 'plans', ownership: true, coOwners: 'people',
    fields: { text: field.string({ search: true }), people: field.string({ multiple: true, nullable: true }) },
    access: { read: 'owner', create: 'authenticated', update: 'owner', delete: 'owner' },
});

describe.skipIf(!live)('edge cases', () => {
    const service = romedbService();
    const storage = memoryStorage();
    let failing = false;
    const images: ImageTransformer = { async transform(input, request) {
        await new Response(input).arrayBuffer();
        if (failing) throw new Error('no transformer');
        return new TextEncoder().encode(`${request.width}x${request.height}`);
    } };
    let cms: CmsHost;

    beforeAll(async () => {
        cms = createCMS({ db: service.database(), modules: [contentModule, formsModule], resources: [plans], people: memoryPeople(), storage, images });
        expect((await cms.schema.migrate()).failed).toBeUndefined();
        await cms.ready({ force: true });
        for (const role of DEFAULT_ROLES) await cms.users.defineRole({ ...role, permissions: [...role.permissions] });
    });

    const upload = (name: string) => {
        const bytes = pngBytes(1200, 800);
        return cms.files!.upload({ name, contentType: 'image/png', size: bytes.length, body: new Response(bytes).body! }, { principal: admin });
    };

    it('finds a tag again when its name has no ASCII letters', async () => {
        const first = await cms.taxonomies.ensure('tags', ['日本', '中国', 'News'], { principal: admin });
        expect(new Set(first).size).toBe(3);
        expect(await cms.taxonomies.ensure('tags', ['News', '中国', '日本'], { principal: admin })).toEqual([...first].reverse());
        const made = await cms.taxonomies.create('tags', { name: 'Привет' }, { principal: admin });
        expect(await cms.taxonomies.ensure('tags', ['Привет'], { principal: admin })).toEqual([made.id]);
        await cms.resource('cms/posts').create({ title: 'Tagged', tags: first }, { principal: admin });
    });

    it('restores a revision without the files that are gone', async () => {
        const [gone, kept] = [await upload('gone.png'), await upload('kept.png')];
        const posts = cms.resource('cms/posts');
        const content = [
            { _id: 'g', type: 'core/image', data: { image: gone.id } }, { _id: 'k', type: 'core/image', data: { image: kept.id } },
            { _id: 't', type: 'core/heading', data: { text: 'Old words' } }, { _id: 'm', type: 'core/gallery', data: { images: [gone.id, kept.id] } },
        ];
        const post = await posts.create({ title: 'Old', featuredImage: gone.id, content }, { principal: admin });
        const edited = await posts.update(post.id, { title: 'New', featuredImage: null, content: [] }, { principal: admin, expectedRevision: post.rev });
        await cms.files!.delete(gone.id, { principal: admin });
        const restored = await posts.restore(post.id, 1, { principal: admin, expectedRevision: edited.rev });
        expect([restored.title, restored.featuredImage ?? null]).toEqual(['Old', null]);
        const text = JSON.stringify(restored.content);
        expect(text).toContain('Old words');
        expect(text).toContain(kept.id);
        expect(text).not.toContain(gone.id);
    });

    it('finds the records of a co-owner', async () => {
        const [ann, bob, cy] = ['ann', 'bob', 'cy'].map(id => userPrincipal(id, [], []));
        const repository = cms.resource('app/plans');
        await repository.create({ text: 'shared budget', people: ['ann', 'bob'] }, { principal: system, id: 'shared', owner: 'ann' } as never);
        for (const [who, ids] of [[ann, ['shared']], [bob, ['shared']], [cy, []]] as const) expect((await repository.search('budget', {}, { principal: who! })).map(record => record.id)).toEqual(ids);
    });

    it('shows every page of a search that falls back to any word', async () => {
        const posts = cms.resource('cms/posts');
        for (let index = 0; index < 7; index++) await posts.create({ title: `${index % 2 ? 'Quagga' : 'Ibex'} story ${index}`, status: 'published' }, { principal: admin });
        const page = (number: number, text = 'quagga ibex') => cms.search.query(text, { perPage: 4, page: number });
        const [first, second, third] = [await page(1), await page(2), await page(3)];
        expect([first.loose, first.hits.length, first.next, second.loose, second.hits.length, second.next, third.hits.length]).toEqual([true, 4, true, true, 3, false, 0]);
        expect(new Set([...first.hits, ...second.hits].map(hit => hit.id)).size).toBe(7);
        // A strict search does not become a loose one after its last page.
        expect(await page(2, 'quagga story')).toMatchObject({ hits: [], loose: false });
    });

    it('gives entries with the longest slug a free suffix', async () => {
        const posts = cms.resource('cms/posts');
        const slug = 'a'.repeat(cms.schema.resource('cms/posts').fields.slug!.max ?? 200);
        const slugs: unknown[] = [];
        for (let index = 0; index < 4; index++) slugs.push((await posts.create({ title: 'Long', slug }, { principal: admin })).slug);
        expect(slugs[0]).toBe(slug);
        expect(slugs.slice(1).map(value => String(value).slice(-3))).toEqual(['a-2', 'a-3', 'a-4']);
    });

    it('redirects nested entries when a collection leaves the site root', async () => {
        await cms.collections.save({ name: 'guides', label: 'Guides', singular: 'Guide', icon: 'book', path: '', hierarchical: true, features: {}, fields: {} }, admin);
        const guides = cms.resource('cms/guides');
        const parent = await guides.create({ title: 'Start here', status: 'published' }, { principal: admin });
        for (let index = 0; index < 101; index++) await guides.create({ title: `Step ${index}`, parent: parent.id, status: 'published' }, { principal: admin });
        await cms.collections.save({ ...cms.collections.get('guides'), path: 'help' }, admin);
        for (let round = 0; round < 50 && (await cms.outbox.dispatch({ limit: 100 })).delivered.length; round++) { /* next */ }
        for (const step of [0, 100]) expect(await cms.redirects.match(`/start-here/step-${step}`)).toMatchObject({ location: `/help/start-here/step-${step}` });
    }, 60_000);

    it('hands a saved form result out once', async () => {
        const id = await cms.forms.saveResult('form', { ok: true });
        const taken = await Promise.all([1, 2, 3, 4].map(() => cms.forms.takeResult('form', id)));
        expect(taken.filter(Boolean)).toEqual([{ ok: true }]);
    });

    it('keeps a file until its sizes are removed from storage', async () => {
        const file = await upload('sizes.png');
        await cms.files!.variant(file.id, { width: 320 });
        const variants = async () => (await cms.db.read([{ rql: 'SELECT key FROM cms_file_variants WHERE file_id = $id', params: { $id: file.id } }])).results[0]!.rows.length;
        expect(await variants()).toBe(1);
        const remove = storage.delete;
        storage.delete = async key => { if (key.startsWith('cms/variants/')) throw new Error('storage is down'); return remove.call(storage, key); };
        try { await expect(cms.files!.delete(file.id, { principal: admin })).rejects.toThrow('storage is down'); }
        finally { storage.delete = remove; }
        expect(await variants()).toBe(1);
        await cms.db.write([{ rql: 'UPDATE cms_files SET updated_at = 0 WHERE id = $id', params: { $id: file.id } }]);
        expect(await cms.files!.sweep()).toEqual({ removed: 1 });
        expect(await variants()).toBe(0);
        expect([...storage.objects.keys()].filter(key => key.includes(file.id))).toEqual([]);
    });

    it('drops a placeholder that shows the image before its crop', async () => {
        const file = await upload('crop.png');
        expect(file.placeholder).toMatch(/^data:/);
        failing = true;
        try { expect((await cms.files!.setEdits(file.id, { crop: { x: 0, y: 0, width: 600, height: 400 } }, { principal: admin })).placeholder).toBeNull(); }
        finally { failing = false; }
        expect((await cms.files!.get(file.id))!.placeholder).toBeNull();
    });

    it('keeps the 5,000 missing pages with the most hits', async () => {
        const now = cms.now();
        for (let at = 0; at < 5010; at += 334) await cms.db.write(Array.from({ length: 1 }, () => ({
            rql: `INSERT INTO cms_not_found (path, hits, first_at, last_hit_at, referrer) VALUES ${Array.from({ length: Math.min(334, 5010 - at) }, (_, index) => `('/gone-${at + index}', ${at + index < 10 ? 1 : 5}, ${now}, ${now}, '')`).join(', ')}`,
        })));
        await cms.traffic.prune();
        const left = await cms.db.read([{ rql: 'SELECT count(*), min(hits) FROM cms_not_found' }]);
        expect(left.results[0]!.rows[0]!.map(Number)).toEqual([5000, 5]);
    });

    it('refuses a page of comments or redirects that it cannot reach', async () => {
        await expect(cms.comments.list({ offset: 10_001 })).rejects.toMatchObject({ code: 'CMS_VALIDATION' });
        await expect(cms.redirects.list({ offset: 10_001 })).rejects.toMatchObject({ code: 'CMS_VALIDATION' });
    });

    it('does not name a user after an email address', async () => {
        expect(await cms.users.create({ email: 'quiet.person@example.com', name: ' ' })).toMatchObject({ name: 'quiet.person', slug: slugify('quiet.person') });
    });

    it('reports a problem in a form row instead of dropping the row', () => {
        const input = (id: string, type: string, data: Record<string, unknown>, children?: Block[]): Block => ({ _id: id, type: `form/${type}`, data: { label: id, name: id, ...data }, ...(children ? { children } : {}) });
        const rows = [input('people', 'repeater', {}, [input('tags', 'text', { multiple: true }), input('age', 'number', {})])];
        const check = (row: Record<string, unknown>) => validateSubmission(rows, cms.blocks.types, { people: [row] });
        expect(check({ tags: ['', 'b'] }).values.people).toMatchObject([{ tags: ['b'] }]);
        expect(Object.values(check({ age: 'abc' }).errors)).toEqual(['Enter a number.']);
        expect(check({ tags: [''], age: '' }).values.people).toEqual([]);
    });
});
