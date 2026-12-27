import { beforeAll, describe, expect, it } from 'vitest';
import { contentModule, createCMS, DEFAULT_ROLES, field, type CmsHost, type CollectionDefinition, type Principal } from '../src/server/internal';
import { romedbService, live } from './helpers';

const admin: Principal = { kind: 'user', id: 'admin-1', roles: ['admin'], permissions: ['*'] };
const editor: Principal = { kind: 'user', id: 'editor-1', roles: ['editor'], permissions: [...DEFAULT_ROLES[1].permissions] };

const products: CollectionDefinition = {
    name: 'products',
    label: 'Products',
    singular: 'Product',
    icon: 'box',
    path: 'shop',
    taxonomies: ['brands'],
    features: { content: { blocks: ['core/paragraph', 'core/heading', 'core/button'] } },
    fields: {
        price: field.number({ required: true, min: 0, label: 'Price' }),
        sku: field.string({ max: 40, unique: true, label: 'SKU' }),
    },
};

describe.skipIf(!live)('collections built in the dashboard', () => {
    const service = romedbService();
    let cms: CmsHost;
    const plugin = { name: 'promo', version: '1.0.0', manifest: { schemaVersion: 1, name: 'promo', version: '1.0.0', blocks: [{ name: 'promo/banner', label: 'Banner', fields: { text: field.string({ required: true }) } }] } };

    beforeAll(async () => {
        cms = createCMS({ db: service.database(), modules: [contentModule], plugins: [plugin] });
        expect((await cms.schema.migrate()).failed).toBeUndefined();
        await cms.ready();
    }, 30_000);

    it('creates a collection with its own taxonomy and stores entries schemaless', async () => {
        await expect(cms.collections.save(products, editor)).rejects.toMatchObject({ code: 'CMS_FORBIDDEN' });
        await expect(cms.collections.save(products, admin)).rejects.toMatchObject({ code: 'CMS_VALIDATION', message: expect.stringContaining('brands') });
        await cms.taxonomies.saveDeclaration({ name: 'brands', label: 'Brands', singular: 'Brand', hierarchical: false, path: 'brand' }, admin);
        const saved = await cms.collections.save(products, admin);
        expect(saved).toMatchObject({ name: 'products', taxonomies: ['brands'] });
        expect(cms.collections.all().map(collection => collection.name)).toEqual(['pages', 'patterns', 'posts', 'products']);
        const info = await cms.db.read([{ rql: 'INFO FOR TABLE r__cms__products' }]);
        const table = info.results[0]!.rows[0]![0] as { strict: boolean; fields: { path: string[] }[]; indexes: { name: string; kind: string }[] };
        expect(table.strict).toBe(false);
        expect(table.fields.map(entry => entry.path[0])).toEqual(['_rev', '_op', '_createdAt', '_updatedAt', '_owner']);
        expect(table.indexes.map(index => `${index.name}:${index.kind}`)).toEqual(expect.arrayContaining(['r__cms__products__u_sku:scalar', 'r__cms__products__brands:array', 'r__cms__products__text:fulltext']));

        const brand = (await cms.taxonomies.ensure('brands', ['Acme'], { principal: editor }))[0]!;
        const entries = cms.resource('cms/products');
        const entry = await entries.create({
            title: 'Rocket skates', price: 19.5, sku: 'RS-1', brands: [brand], status: 'published',
            content: [{ _id: 'intro', type: 'core/heading', data: { text: 'Fast' } }, { _id: 'buy', type: 'core/button', data: { label: 'Buy', url: '/shop/rocket-skates' } }],
        }, { principal: editor });
        expect(entry).toMatchObject({ slug: 'rocket-skates', price: 19.5, publishedAt: expect.any(Number) });
        expect(entry.content).toEqual([
            { _id: 'intro', type: 'core/heading', data: { text: 'Fast', level: 'h2' } },
            { _id: 'buy', type: 'core/button', data: { label: 'Buy', url: '/shop/rocket-skates', style: 'primary', size: 'medium' } },
        ]);
        await expect(entries.create({ title: 'Bad', price: 1, content: [{ _id: 'x', type: 'core/image', data: {} }] }, { principal: editor }))
            .rejects.toMatchObject({ fields: { content: expect.stringContaining('not an available block') } });
        await expect(entries.create({ title: 'Bad', price: 1, content: [{ _id: 'x', type: 'core/button', data: { label: 'Go', url: 'javascript:alert(1)' } }] }, { principal: editor }))
            .rejects.toMatchObject({ fields: { content: expect.stringContaining('x.url') } });
        await expect(entries.create({ title: 'Clash', price: 1, sku: 'RS-1' }, { principal: editor })).rejects.toMatchObject({ code: 'CMS_CONFLICT' });
        expect((await entries.list({ where: { brands: { contains: brand } } }, { principal: { kind: 'anonymous' } })).records.map(record => record.title)).toEqual(['Rocket skates']);
        expect((await entries.search('rocket', {}, { principal: { kind: 'anonymous' } })).map(record => record.id)).toEqual([entry.id]);
    });

    it('changes fields without DDL, drops indexes it no longer needs, and tolerates old values', async () => {
        const entries = cms.resource('cms/products');
        const before = (await entries.list({}, { principal: admin })).records[0]!;
        const changed: CollectionDefinition = {
            ...products, features: {},
            fields: { price: field.string({ label: 'Price text' }), sku: field.string({ max: 40, label: 'SKU' }), color: field.enum(['red', 'blue'], { default: 'red', label: 'Color' }) },
        };
        await cms.collections.save(changed, admin);
        const info = await cms.db.read([{ rql: 'INFO FOR TABLE r__cms__products' }]);
        const indexes = (info.results[0]!.rows[0]![0] as { indexes: { name: string }[] }).indexes.map(index => index.name);
        expect(indexes).not.toContain('r__cms__products__u_sku');
        const after = (await entries.get(before.id, { principal: admin }))!;
        expect(after).toMatchObject({ price: null, color: 'red', sku: 'RS-1' });
        expect(after).not.toHaveProperty('content');
        const updated = await entries.update(before.id, { price: 'on request', color: 'blue' }, { principal: admin, expectedRevision: after.rev });
        expect(updated).toMatchObject({ price: 'on request', color: 'blue' });
        await cms.collections.save(products, admin);
    });

    it('lets another isolate pick up a changed collection without waiting', async () => {
        const other = createCMS({ db: service.database(), modules: [contentModule], plugins: [plugin] });
        await other.ready();
        expect((await other.resource('cms/products').list({}, { principal: admin })).records).toHaveLength(1);
        await cms.collections.save({ ...products, fields: { ...products.fields, weight: field.number({ label: 'Weight' }) } }, admin);
        const entry = await other.resource('cms/products').create({ title: 'Heavy', price: 3, weight: 2.5 }, { principal: admin });
        expect(entry).toMatchObject({ weight: 2.5 });
    });

    it('extends built-in collections and keeps their core fields', async () => {
        await expect(cms.collections.delete('posts', admin)).rejects.toMatchObject({ code: 'CMS_FORBIDDEN' });
        await expect(cms.collections.save({ ...cms.collections.get('posts'), fields: { title: field.string() } }, admin)).rejects.toMatchObject({ message: expect.stringContaining('title is a core field') });
        const extended = await cms.collections.save({ ...cms.collections.get('posts'), label: 'Articles', path: 'blog', fields: { ...cms.collections.get('posts').fields, subtitle: field.string({ max: 120, label: 'Subtitle' }) } }, admin);
        expect(extended).toMatchObject({ label: 'Articles', path: 'blog', builtin: true });
        expect(Object.keys(extended.fields)).toEqual(['sticky', 'subtitle']);
        expect(extended.features).toEqual({ content: true, excerpt: true, featuredImage: true, password: true, members: true });
        expect(Object.keys(cms.schema.resource('cms/posts').fields)).toEqual(expect.arrayContaining(['subtitle', 'content', 'featuredImage', 'sticky']));
        const post = await cms.resource('cms/posts').create({ title: 'With subtitle', subtitle: 'Below the title' }, { principal: admin });
        expect(post).toMatchObject({ subtitle: 'Below the title', slug: 'with-subtitle' });
        const stored = await cms.db.read([{ rql: "SELECT definition FROM cms_collections WHERE name = 'posts'" }]);
        expect(Object.keys(JSON.parse(stored.results[0]!.rows[0]![0] as string).fields)).toEqual(['subtitle']);
    });

    it('offers plugin blocks only while the plugin is active', async () => {
        expect((await cms.blocks.available()).map(block => block.name)).not.toContain('promo/banner');
        expect(cms.blocks.types.has('promo/banner')).toBe(true);
        await cms.plugins.grant('promo', admin);
        expect((await cms.blocks.available()).map(block => block.name)).toContain('promo/banner');
    });

    it('deletes collections and taxonomies only when nothing depends on them', async () => {
        await expect(cms.taxonomies.deleteDeclaration('brands', admin)).rejects.toMatchObject({ code: 'CMS_CONFLICT' });
        await expect(cms.taxonomies.deleteDeclaration('categories', admin)).rejects.toMatchObject({ code: 'CMS_FORBIDDEN' });
        const comment = { resource: 'cms/products', recordId: 'p1', parentId: null, userId: null, authorName: 'Ann', authorEmail: 'ann@example.com', authorUrl: '', content: 'Nice', status: 'approved' as const, ipHash: null, userAgent: null };
        await cms.comments.create({ ...comment, id: 'c-products-1' });
        await cms.comments.create({ ...comment, id: 'c-posts-1', resource: 'cms/posts' });
        await expect(cms.comments.create({ ...comment, id: 'c-gone-1' }, { rql: 'EXISTS (SELECT 1 FROM cms_comments WHERE id = $missing)', params: { $missing: 'none' } })).rejects.toMatchObject({ code: 'CMS_NOT_FOUND' });
        expect(await cms.comments.get('c-gone-1')).toBeNull();
        await cms.db.write([
            { rql: "INSERT INTO cms_revisions (id, resource, record_id, revision, data, actor, at) VALUES ('cms/products:p1:1', 'cms/products', 'p1', 1, '{}', 'admin-1', 1)" },
            { rql: "INSERT INTO cms_revisions (id, resource, record_id, revision, data, actor, at) VALUES ('cms/posts:kept:1', 'cms/posts', 'kept', 1, '{}', 'admin-1', 1)" },
        ]);
        await cms.collections.delete('products', admin);
        expect(await cms.comments.get('c-products-1')).not.toBeNull();
        await cms.comments.create({ ...comment, id: 'c-products-again' });
        await cms.db.write([{ rql: "UPDATE cms_comments SET created_at = created_at + 60000 WHERE id = 'c-products-again'" }]);
        await cms.outbox.dispatch({ limit: 100 });
        expect(await cms.comments.get('c-products-1')).toBeNull();
        expect(await cms.comments.get('c-products-again')).not.toBeNull();
        expect(await cms.comments.get('c-posts-1')).not.toBeNull();
        const revisions = await cms.db.read([{ rql: "SELECT id FROM cms_revisions WHERE id IN ('cms/products:p1:1', 'cms/posts:kept:1')" }]);
        expect(revisions.results[0]!.rows.map(row => row[0])).toEqual(['cms/posts:kept:1']);
        expect(cms.collections.all().map(collection => collection.name)).toEqual(['posts', 'pages', 'patterns']);
        expect(() => cms.resource('cms/products')).toThrow(/Unknown resource/);
        const tables = await cms.db.read([{ rql: 'INFO FOR DB' }]);
        expect((tables.results[0]!.rows[0]![0] as { tables: { name: string }[] }).tables.map(table => table.name)).not.toContain('r__cms__products');
        await cms.taxonomies.deleteDeclaration('brands', admin);
        expect(cms.taxonomies.declarations.map(taxonomy => taxonomy.name)).toEqual(['categories', 'tags']);
    });

    it('moves replies up past every comment deleted with their parent, in any order', async () => {
        const comment = { resource: 'cms/posts', recordId: 'thread', parentId: null as string | null, userId: null, authorName: 'Ann', authorEmail: 'ann@example.com', authorUrl: '', content: 'Hi', status: 'approved' as const, ipHash: null, userAgent: null };
        await cms.comments.create({ ...comment, id: 'c-root' });
        await cms.comments.create({ ...comment, id: 'c-a', parentId: 'c-root' });
        await cms.comments.create({ ...comment, id: 'c-b', parentId: 'c-a' });
        await cms.comments.create({ ...comment, id: 'c-c', parentId: 'c-b' });
        await cms.comments.delete(['c-a', 'c-b']);
        expect((await cms.comments.get('c-c'))!.parentId).toBe('c-root');
        await cms.comments.delete(['c-root', 'c-c']);
    });
});
