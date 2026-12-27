import { beforeAll, describe, expect, it } from 'vitest';
import { contentModule, createCMS, DEFAULT_ROLES, field, type Block, type CmsHost, type CollectionDefinition, type FieldGroup, type Principal, memoryPeople } from '../src/server/internal';
import { romedbService, live } from './helpers';

const admin: Principal = { kind: 'user', id: 'admin-1', roles: ['admin'], permissions: ['*'] };
const editor: Principal = { kind: 'user', id: 'editor-1', roles: ['editor'], permissions: [...DEFAULT_ROLES[1].permissions] };

const fieldBlock = (id: string, kind: string, data: { [key: string]: unknown }, extra: Partial<Block> = {}): Block => ({ _id: id, type: `field/${kind}`, data: { label: id, ...data }, ...extra });

const products: CollectionDefinition = { name: 'products', label: 'Products', singular: 'Product', icon: 'box', path: 'shop', features: { content: true, featuredImage: true }, fields: {} };

const details: FieldGroup = {
    id: 'details', title: 'Details', targets: [],
    blocks: [
        { _id: 'cols', type: 'core/columns', data: {}, children: [
            { _id: 'c1', type: 'core/column', data: {}, children: [fieldBlock('sku', 'text', { name: 'sku', label: 'SKU', unique: true, max: 40 })] },
            { _id: 'c2', type: 'core/column', data: {}, children: [fieldBlock('price', 'number', { name: 'price', label: 'Price', min: 0, required: true, index: true })] },
        ] },
        { _id: 'tabs', type: 'core/tabs', data: {}, children: [{ _id: 'sale', type: 'core/tab', data: { label: 'Sale' }, children: [
            fieldBlock('onSale', 'boolean', { name: 'onSale', label: 'On sale' }),
            fieldBlock('salePrice', 'number', { name: 'salePrice', label: 'Sale price', min: 0, required: true }, { when: { rules: [{ field: 'onSale', op: 'is', value: 'true' }] } }),
        ] }] },
    ],
};

const specs: FieldGroup = {
    id: 'specs', title: 'Specifications', placement: 'main', targets: [{ kind: 'collection', name: 'products' }],
    blocks: [
        { _id: 'h', type: 'core/heading', data: { text: 'Specifications' } },
        fieldBlock('specs', 'repeater', { name: 'specs', label: 'Specifications', max: 10, summary: 'name' }, { children: [
            fieldBlock('name', 'text', { name: 'name', label: 'Name', required: true, index: true, search: true }),
            fieldBlock('kind', 'choice', { name: 'kind', label: 'Kind', choices: ['text', 'link'] }),
            fieldBlock('url', 'text', { name: 'url', label: 'URL' }, { when: { rules: [{ field: 'kind', op: 'is', value: 'link' }] } }),
            fieldBlock('notes', 'repeater', { name: 'notes', label: 'Notes' }, { children: [
                fieldBlock('text', 'textarea', { name: 'text', label: 'Note', search: true }),
                fieldBlock('tag', 'text', { name: 'tag', label: 'Tag', index: true }),
            ] }),
        ] }),
    ],
};

const extras: FieldGroup = {
    id: 'extras', title: 'Extras', placement: 'sidebar', targets: [{ kind: 'collection', name: 'posts' }, { kind: 'taxonomy', name: 'categories' }, { kind: 'users' }, { kind: 'menus' }],
    blocks: [
        fieldBlock('color', 'choice', { name: 'color', label: 'Color', choices: ['red', 'blue'] }),
        fieldBlock('badge', 'text', { name: 'badge', label: 'Badge', max: 20 }, { when: { rules: [{ field: 'color', op: 'is', value: 'red' }] } }),
        fieldBlock('links', 'repeater', { name: 'links', label: 'Links' }, { children: [fieldBlock('href', 'text', { name: 'href', label: 'URL', required: true })] }),
    ],
};

describe.skipIf(!live)('field groups', () => {
    const service = romedbService();
    let cms: CmsHost;

    beforeAll(async () => {
        cms = createCMS({ people: memoryPeople(),  db: service.database(), modules: [contentModule] });
        expect((await cms.schema.migrate()).failed).toBeUndefined();
        await cms.ready();
    }, 30_000);

    it('attaches groups from the collection, in order, and one with a repeater on its own', async () => {
        await cms.collections.save(products, admin);
        expect(Object.keys(cms.schema.resource('cms/products').fields)).toEqual(expect.arrayContaining(['content', 'featuredImage']));
        await cms.fieldGroups.save(details, admin);
        await expect(cms.collections.save(products, admin, { groups: [{ id: 'nope' }] })).rejects.toMatchObject({ code: 'CMS_VALIDATION', message: expect.stringContaining('nope') });
        await cms.fieldGroups.save({ id: 'clash', title: 'Clash', targets: [], blocks: [fieldBlock('x', 'text', { name: 'excerpt', label: 'Excerpt' })] }, admin);
        await expect(cms.collections.save({ ...products, features: { ...products.features, excerpt: true } }, admin, { groups: [{ id: 'clash' }] })).rejects.toMatchObject({ code: 'CMS_VALIDATION', message: expect.stringContaining('Clash') });
        const saved = await cms.collections.save(products, admin, { groups: [{ id: 'details' }] });
        expect(saved.fields).toEqual({});
        expect(cms.fieldGroups.for({ kind: 'collection', name: 'products' }).map(group => group.id)).toEqual(['details']);
        expect((await cms.fieldGroups.get('details'))!.targets).toEqual([{ kind: 'collection', name: 'products', order: 0 }]);
        const resource = cms.schema.resource('cms/products');
        expect(Object.keys(resource.fields)).toEqual(expect.arrayContaining(['sku', 'price', 'onSale', 'salePrice']));
        expect(resource.fields.price).toMatchObject({ kind: 'number', required: true, min: 0, index: true });
        expect(resource.layout?.map(block => block._id)).toEqual(['cols', 'tabs']);
        const first = await cms.resource('cms/products').create({ title: 'First', price: 1, sku: 'FIRST' }, { principal: editor });
        expect(first).toMatchObject({ price: 1, sku: 'FIRST' });
        await cms.resource('cms/products').delete(first.id, { principal: editor, expectedRevision: first.rev });

        await expect(cms.fieldGroups.save({ ...specs, targets: [{ kind: 'collection', name: 'nope' }] }, admin)).rejects.toMatchObject({ code: 'CMS_VALIDATION', message: expect.stringContaining('nope') });
        await expect(cms.fieldGroups.save({ ...specs, blocks: [fieldBlock('x', 'text', { name: 'price', label: 'Price' })] }, admin)).rejects.toMatchObject({ message: expect.stringContaining('already in the group') });
        await expect(cms.fieldGroups.save(specs, editor)).rejects.toMatchObject({ code: 'CMS_FORBIDDEN' });
        const group = await cms.fieldGroups.save(specs, admin);
        expect(group.blocks[1]!.children!.map(block => block.data.name)).toEqual(['name', 'kind', 'url', 'notes']);
        expect(cms.fieldGroups.for({ kind: 'collection', name: 'products' }).map(entry => entry.id)).toEqual(['details', 'specs']);
        await cms.collections.save(products, admin, { groups: [{ id: 'specs' }, { id: 'details' }] });
        expect(cms.fieldGroups.for({ kind: 'collection', name: 'products' }).map(entry => entry.id)).toEqual(['specs', 'details']);
        await cms.collections.save(products, admin, { groups: [{ id: 'specs' }] });
        expect(cms.schema.resource('cms/products').fields.price).toBeUndefined();
        await cms.collections.save(products, admin, { groups: [{ id: 'details' }, { id: 'specs' }] });
        expect(cms.fieldGroups.for({ kind: 'collection', name: 'products' }).map(entry => entry.id)).toEqual(['details', 'specs']);

        const withSpecs = cms.schema.resource('cms/products');
        expect(withSpecs.fields.specs).toMatchObject({ kind: 'rows', max: 10 });
        expect(withSpecs.fields).not.toHaveProperty('specs__name');
        const info = await cms.db.read([{ rql: 'INFO FOR TABLE r__cms__products' }]);
        const table = info.results[0]!.rows[0]![0] as { indexes: { name: string; kind: string; path?: string[] }[] };
        expect(table.indexes.map(index => `${index.name}:${index.kind}`)).toEqual(expect.arrayContaining(['r__cms__products__price:scalar', 'r__cms__products__r_specs__name:array', 'r__cms__products__r_specs__notes__tag:array', 'r__cms__products__text:fulltext']));
        expect(table.indexes.find(index => index.name === 'r__cms__products__r_specs__notes__tag')!.path).toEqual(['specs', '*', 'notes', '*', 'tag']);
    });

    it('stores rows with ids and search text, clears hidden fields and filters on row fields', async () => {
        const entries = cms.resource('cms/products');
        await expect(entries.create({ title: 'Bad', price: 1, specs: [{ kind: 'text' }] }, { principal: editor })).rejects.toMatchObject({ fields: { specs: 'row 1: Name is required.' } });
        await expect(entries.create({ title: 'Bad', price: 1, specs__name: ['x'] }, { principal: editor })).rejects.toMatchObject({ fields: { specs__name: 'is not a field of this resource.' } });
        await expect(entries.create({ title: 'Bad', price: 1, onSale: true }, { principal: editor })).rejects.toMatchObject({ fields: { salePrice: 'is required.' } });
        const entry = await entries.create({
            title: 'Rocket skates', price: 19.5, sku: 'RS-1', status: 'published', onSale: false, salePrice: 9,
            specs: [
                { name: 'Weight', kind: 'text', url: 'cleared', notes: [{ text: 'light as air', tag: 'fun' }] },
                { _id: 'site', name: 'Site', kind: 'link', url: 'https://example.com', notes: [{ _id: 'n1', text: 'official', tag: 'web' }, { text: '', tag: 'fun' }] },
            ],
        }, { principal: editor });
        expect(entry.salePrice).toBeNull();
        expect(entry).not.toHaveProperty('specs__name');
        const rows = entry.specs as { _id: string; url?: string; notes: { _id: string }[] }[];
        expect(rows.map(row => row._id)).toEqual([expect.stringMatching(/^[A-Za-z0-9_-]{1,40}$/), 'site']);
        expect(rows[0]!.url).toBeUndefined();
        expect(rows[1]!.url).toBe('https://example.com');
        expect(rows[1]!.notes.map(note => note._id)).toEqual(['n1', expect.any(String)]);

        const stored = await cms.db.read([{ rql: 'SELECT "_text_specs" FROM r__cms__products WHERE "sku" = $sku', params: { $sku: 'RS-1' } }]);
        expect(stored.results[0]!.rows[0]).toEqual(['Weight\nlight as air\nSite\nofficial']);

        const found = await entries.list({ where: { 'specs.notes.tag': { contains: 'web' } } }, { principal: editor });
        expect(found.records.map(record => record.title)).toEqual(['Rocket skates']);
        expect((await entries.list({ where: { 'specs.name': { containsAny: ['Nope'] } } }, { principal: editor })).records).toEqual([]);
        await expect(entries.list({ where: { specs__name: { contains: 'Weight' } } }, { principal: editor })).rejects.toMatchObject({ message: 'Cannot filter on specs__name.' });
        await expect(entries.list({ where: { 'specs.notes.text': { contains: 'official' } } }, { principal: editor })).rejects.toMatchObject({ message: 'Cannot filter on specs.notes.text.' });
        await expect(entries.list({ where: { 'specs.name': 'Weight' } }, { principal: editor })).rejects.toMatchObject({ code: 'CMS_VALIDATION' });
        const plan = await cms.db.read([{ rql: 'EXPLAIN SELECT id FROM r__cms__products WHERE array::contains("specs".*."notes".*."tag", $tag)', params: { $tag: 'web' } }]);
        expect(JSON.stringify(plan.results[0]!.rows, (_, value) => typeof value === 'bigint' ? Number(value) : value)).toMatch(/r__cms__products__r_specs__notes__tag/);

        const updated = await entries.update(entry.id, { specs: [{ _id: 'site', name: 'Site', kind: 'text' }] }, { principal: editor, expectedRevision: entry.rev });
        expect((updated.specs as { _id: string }[]).map(row => row._id)).toEqual(['site']);
        expect((await entries.list({ where: { 'specs.name': { contains: 'Weight' } } }, { principal: editor })).records).toEqual([]);
        expect((await entries.list({ where: { 'specs.notes.tag': { contains: 'web' } } }, { principal: editor })).records).toEqual([]);
        expect((await entries.list({ where: { 'specs.name': { contains: 'Site' } } }, { principal: editor })).records.map(record => record.title)).toEqual(['Rocket skates']);
        await expect(entries.create({ title: 'Twin', price: 2, sku: 'RS-1' }, { principal: editor })).rejects.toMatchObject({ code: 'CMS_CONFLICT' });
    });

    it('shows a group on terms, users and menu items as meta, checked the same way', async () => {
        await cms.fieldGroups.save(extras, admin);
        expect(cms.schema.resource('cms/posts').fields.links).toMatchObject({ kind: 'rows' });

        const term = await cms.taxonomies.create('categories', { name: 'Red things', meta: { color: 'red', badge: 'hot', links: [{ href: '/a' }] } }, { principal: admin });
        expect(term.meta).toEqual({ color: 'red', badge: 'hot', links: [{ _id: expect.any(String), href: '/a' }] });
        await expect(cms.taxonomies.update(term.id, { meta: { color: 'green' } }, { principal: admin })).rejects.toMatchObject({ code: 'CMS_VALIDATION', fields: { color: expect.stringContaining('must be one of') } });
        await expect(cms.taxonomies.update(term.id, { meta: { nope: 1 } }, { principal: admin })).rejects.toMatchObject({ fields: { nope: 'is not a field here.' } });
        const blue = await cms.taxonomies.update(term.id, { meta: { color: 'blue' } }, { principal: admin });
        expect(blue.meta).toEqual({ color: 'blue', links: term.meta.links });

        const user = await cms.users.create({ email: 'meta@example.com', name: 'Meta', meta: { color: 'red', badge: 'new' } });
        expect(user.meta).toEqual({ color: 'red', badge: 'new' });
        await expect(cms.users.update(user.id, { meta: { badge: 'x'.repeat(30) } })).rejects.toMatchObject({ code: 'CMS_VALIDATION' });
        expect(await cms.users.update(user.id, { name: 'Meta 2' })).toBe(true);
        expect((await cms.users.get(user.id))!.meta).toEqual({ color: 'red', badge: 'new' });

        const menu = await cms.menus.create({ name: 'Main', items: [{ id: 'home', kind: 'link', label: 'Home', url: '/', meta: { color: 'blue', badge: 'gone' }, children: [] }] }, { principal: admin });
        expect(menu.items[0]!.meta).toEqual({ color: 'blue' });
        await expect(cms.menus.update(menu.id, { items: [{ id: 'home', kind: 'link', label: 'Home', url: '/', meta: { color: 'purple' }, children: [] }] }, { principal: admin, expectedRevision: menu.revision }))
            .rejects.toMatchObject({ code: 'CMS_VALIDATION', message: expect.stringContaining('Home') });
        const views = await cms.menus.resolve(menu.items);
        expect(views[0]!.meta).toEqual({ color: 'blue' });
    });

    it('keeps a user\'s field values as a document: unique and indexed fields, references, and one field per write', async () => {
        const post = await cms.resource('cms/posts').create({ title: 'Favourite', status: 'published' }, { principal: admin });
        await cms.fieldGroups.save({ id: 'staff', title: 'Staff', targets: [{ kind: 'users' }], blocks: [
            fieldBlock('handle', 'text', { name: 'handle', label: 'Handle', unique: true, max: 40 }),
            fieldBlock('team', 'text', { name: 'team', label: 'Team', index: true }),
            fieldBlock('favourite', 'reference', { name: 'favourite', label: 'Favourite', target: 'posts' }),
        ] }, admin);
        const storage = cms.schema.resource('cms/user_fields').storage;
        const info = await cms.db.read([{ rql: `INFO FOR TABLE ${storage}` }]);
        const indexes = (info.results[0]!.rows[0]![0] as { indexes: { name: string; unique?: boolean }[] }).indexes.map(index => index.name);
        expect(indexes).toEqual(expect.arrayContaining([`${storage}__u_handle`, `${storage}__team`]));
        expect(cms.schema.resources.map(resource => resource.id)).not.toContain('cms/user_fields');
        expect(() => cms.resource('cms/user_fields')).toThrow();

        const ada = await cms.users.create({ email: 'ada@example.com', name: 'Ada', meta: { handle: 'ada', team: 'core', favourite: post.id } });
        const bob = await cms.users.create({ email: 'bob@example.com', name: 'Bob', meta: { team: 'core' } });
        const cy = await cms.users.create({ email: 'cy@example.com', name: 'Cy', meta: { team: 'docs' } });
        expect(ada.meta).toEqual({ handle: 'ada', team: 'core', favourite: post.id });
        await expect(cms.users.create({ email: 'dup@example.com', name: 'Dup', meta: { handle: 'ada' } })).rejects.toMatchObject({ code: 'CMS_CONFLICT', fields: { handle: 'is taken.' } });
        expect(await cms.users.findByEmail('dup@example.com')).toBeNull();
        await expect(cms.users.update(bob.id, { meta: { handle: 'ada', team: 'core' } })).rejects.toMatchObject({ code: 'CMS_CONFLICT' });
        expect((await cms.users.get(bob.id))!.meta).toEqual({ team: 'core' });

        const core = await cms.db.read([{ rql: `SELECT record::id(d.id) FROM ${storage} d WHERE d."team" = $team`, params: { $team: 'core' } }]);
        expect(core.results[0]!.rows.map(row => row[0]).sort()).toEqual([ada.id, bob.id].sort());
        const followed = await cms.db.read([{ rql: `SELECT record::id(d."favourite") FROM ${storage} d WHERE record::id(d.id) = $id`, params: { $id: ada.id } }]);
        expect(followed.results[0]!.rows[0]![0]).toBe(post.id);

        expect(await cms.users.update(ada.id, { meta: { handle: 'ada', team: null, favourite: post.id } })).toBe(true);
        expect((await cms.users.get(ada.id))!.meta).toEqual({ handle: 'ada', favourite: post.id });
        await Promise.all([
            cms.users.update(cy.id, { meta: { team: 'design', handle: 'cy' } }),
            cms.users.setSystemMeta(cy.id, '_recent_blocks', ['core/heading']),
        ]);
        expect((await cms.users.get(cy.id))!.meta).toEqual({ team: 'design', handle: 'cy', _recent_blocks: ['core/heading'] });
        expect(await cms.users.delete(cy.id)).toBe(true);
        const left = await cms.db.read([{ rql: `SELECT count(*) FROM ${storage} d WHERE record::id(d.id) = $id`, params: { $id: cy.id } }]);
        expect(Number(left.results[0]!.rows[0]![0])).toBe(0);
        await cms.fieldGroups.delete('staff', admin);
    });

    it('keeps a term\'s field values as a document of its taxonomy, which has a table only while groups are attached', async () => {
        const tables = async () => ((await cms.db.read([{ rql: 'INFO FOR DB' }])).results[0]!.rows[0]![0] as { tables: { name: string }[] }).tables.map(table => table.name);
        expect(await tables()).toContain('r__cms__tf_categories');
        expect(await tables()).not.toContain('r__cms__tf_tags');
        const plain = await cms.taxonomies.create('tags', { name: 'Plain' }, { principal: admin });
        expect(plain.meta).toEqual({});
        await cms.fieldGroups.save({ id: 'codes', title: 'Codes', targets: [{ kind: 'taxonomy', name: 'tags' }], blocks: [
            fieldBlock('code', 'text', { name: 'code', label: 'Code', unique: true, max: 20 }),
            fieldBlock('shelf', 'text', { name: 'shelf', label: 'Shelf', index: true }),
        ] }, admin);
        expect(await tables()).toContain('r__cms__tf_tags');
        expect(cms.schema.resources.map(resource => resource.id)).not.toContain('cms/tf_tags');
        const first = await cms.taxonomies.create('tags', { name: 'First', meta: { code: 'A1', shelf: 'top' } }, { principal: admin });
        expect(first.meta).toEqual({ code: 'A1', shelf: 'top' });
        expect((await cms.taxonomies.update(plain.id, { meta: { shelf: 'top' } }, { principal: admin })).meta).toEqual({ shelf: 'top' });
        await expect(cms.taxonomies.create('tags', { name: 'Second', meta: { code: 'A1' } }, { principal: admin })).rejects.toMatchObject({ code: 'CMS_CONFLICT', fields: { code: 'is taken.' } });
        expect(await cms.taxonomies.bySlug('tags', 'second')).toBeNull();
        await expect(cms.taxonomies.update(plain.id, { meta: { code: 'A1' } }, { principal: admin })).rejects.toMatchObject({ code: 'CMS_CONFLICT' });
        expect((await cms.taxonomies.get(plain.id))!.meta).toEqual({ shelf: 'top' });
        const top = await cms.db.read([{ rql: 'SELECT t.name FROM cms_terms t JOIN r__cms__tf_tags d ON record::id(d.id) = t.id WHERE d."shelf" = $shelf ORDER BY t.name', params: { $shelf: 'top' } }]);
        expect(top.results[0]!.rows.map(row => row[0])).toEqual(['First', 'Plain']);
        expect((await cms.taxonomies.update(first.id, { name: 'First tag', meta: { shelf: null } }, { principal: admin })).meta).toEqual({ code: 'A1' });
        expect((await cms.taxonomies.list('tags', { search: 'First' })).items[0]!.meta).toEqual({ code: 'A1' });
        expect((await cms.taxonomies.tree('tags')).find(term => term.id === plain.id)!.meta).toEqual({ shelf: 'top' });
        await cms.taxonomies.delete(first.id, { principal: admin });
        const left = await cms.db.read([{ rql: 'SELECT count(*) FROM r__cms__tf_tags' }]);
        expect(Number(left.results[0]!.rows[0]![0])).toBe(1);
        await cms.fieldGroups.delete('codes', admin);
        expect((await cms.taxonomies.get(plain.id))!.meta).toEqual({});
    });

    it('checks blocks in meta as an entry\'s: Custom HTML needs cms:html, and invalid blocks are refused', async () => {
        await cms.fieldGroups.save({ id: 'panel', title: 'Panel', targets: [{ kind: 'menus' }], blocks: [fieldBlock('mega', 'blocks', { name: 'mega', label: 'Mega' })] }, admin);
        const designer: Principal = { kind: 'user', id: 'designer-1', roles: ['designer'], permissions: ['cms:dashboard', 'cms:appearance'] };
        const script = { _id: 'h1', type: 'core/html', data: { html: '<script>alert(1)</script>' } };
        const item = (panel: unknown[]) => [{ id: 'shop', kind: 'link' as const, label: 'Shop', url: '/shop', meta: { mega: panel }, children: [] }];
        await expect(cms.menus.create({ name: 'Mega', items: item([script]) }, { principal: designer })).rejects.toMatchObject({ code: 'CMS_VALIDATION', message: expect.stringContaining('Custom HTML') });
        const menu = await cms.menus.create({ name: 'Mega', items: item([{ ...script, data: { html: '<p>ok</p>' } }]) }, { principal: admin });
        const kept = await cms.menus.update(menu.id, { items: item([{ ...script, data: { html: '<p>ok</p>' } }]) }, { principal: designer, expectedRevision: menu.revision });
        const sneaky = { _id: 'r1', type: 'core/richtext', data: { text: { type: 'doc', content: [{ type: 'cmsBlock', attrs: script }] } } };
        await expect(cms.menus.update(menu.id, { items: item([sneaky, { ...script, data: { html: '<p>ok</p>' } }]) }, { principal: designer, expectedRevision: kept.revision }))
            .rejects.toMatchObject({ code: 'CMS_VALIDATION', message: expect.stringContaining('Custom HTML') });
        await expect(cms.menus.update(menu.id, { items: item([{ _id: 'x', type: 'core/nope', data: {} }]) }, { principal: admin, expectedRevision: kept.revision }))
            .rejects.toMatchObject({ code: 'CMS_VALIDATION' });
        await cms.fieldGroups.delete('panel', admin);
    });

    it('drops a group: entries keep their values, the index goes, and the names free up', async () => {
        await cms.fieldGroups.delete('specs', admin);
        expect(cms.schema.resource('cms/products').fields.specs).toBeUndefined();
        const info = await cms.db.read([{ rql: 'INFO FOR TABLE r__cms__products' }]);
        expect((info.results[0]!.rows[0]![0] as { indexes: { name: string }[] }).indexes.map(index => index.name)).not.toContain('r__cms__products__r_specs__name');
        const entries = cms.resource('cms/products');
        const skates = (await entries.list({ where: { sku: 'RS-1' } }, { principal: editor })).records[0]!;
        expect(skates).not.toHaveProperty('specs');
        await expect(cms.fieldGroups.delete('specs', admin)).rejects.toMatchObject({ code: 'CMS_NOT_FOUND' });
        await cms.fieldGroups.save({ ...specs, blocks: [fieldBlock('specs', 'text', { name: 'specs', label: 'Specs as text' })] }, admin);
        expect(cms.schema.resource('cms/products').fields.specs).toMatchObject({ kind: 'string' });
    });

    it('detaches a deleted collection\'s groups in the batch that drops it, so a failed delete keeps both', async () => {
        await cms.collections.save({ ...products, name: 'gadgets', label: 'Gadgets', singular: 'Gadget', path: 'gadgets' }, admin);
        await cms.fieldGroups.save({ id: 'shared-notes', title: 'Notes', targets: [{ kind: 'collection', name: 'gadgets' }, { kind: 'collection', name: 'posts' }], blocks: [fieldBlock('remark', 'text', { name: 'remark', label: 'Remark' })] }, admin);
        const db = cms.db as unknown as { write: (...args: unknown[]) => Promise<unknown> };
        const write = db.write.bind(db);
        let fail = true;
        db.write = async (...args: unknown[]) => {
            if (fail && (args[1] as { kind?: string } | undefined)?.kind === 'cms.collections') { fail = false; throw new Error('the database went away'); }
            return write(...args);
        };
        try {
            await expect(cms.collections.delete('gadgets', admin)).rejects.toThrow('the database went away');
        } finally { db.write = write; }
        const targets = async () => (await cms.fieldGroups.get('shared-notes'))!.targets.map(target => (target as { name?: string }).name);
        expect(await targets()).toEqual(['gadgets', 'posts']);
        expect(cms.schema.resource('cms/gadgets').fields.remark).toBeDefined();
        await cms.collections.delete('gadgets', admin);
        expect(await targets()).toEqual(['posts']);
        expect(cms.schema.resource('cms/posts').fields.remark).toBeDefined();
    });

});

const shop = {
    name: 'shop', version: '1.0.0',
    manifest: {
        schemaVersion: 1, name: 'shop', version: '1.0.0',
        fieldGroups: [{ id: 'shop-shipping', title: 'Shipping', targets: [{ kind: 'collection', name: 'products' }], blocks: [fieldBlock('weight', 'number', { name: 'weight', label: 'Weight', min: 0, index: true })] }],
        editor: [{ collection: 'products', tabs: [{ _id: 'shipping', type: 'editor/tab', data: { label: 'Shipping' }, children: [{ _id: 'box', type: 'editor/box', data: { box: 'group:shop-shipping' } }] }] }],
    },
};

describe.skipIf(!live)('editor layouts and plugin field groups', () => {
    const service = romedbService();
    let cms: CmsHost;

    beforeAll(async () => {
        cms = createCMS({ people: memoryPeople(),  db: service.database(), modules: [contentModule], plugins: [shop] });
        expect((await cms.schema.migrate()).failed).toBeUndefined();
        await cms.ready();
        await cms.collections.save(products, admin);
    }, 30_000);

    it('stores a collection\'s editor layout and refuses an invalid one', async () => {
        const layout = { tabs: [{ _id: 'edit', type: 'editor/tab', data: { label: 'Product' }, children: [{ _id: 'content', type: 'editor/box', data: { box: 'field:content' } }] }], sidebar: [] };
        const saved = await cms.collections.save({ ...products, editor: layout }, admin);
        expect(saved.editor).toEqual(layout);
        expect(cms.collections.get('products').editor).toEqual(layout);
        const other = createCMS({ people: memoryPeople(),  db: service.database(), modules: [contentModule], plugins: [shop] });
        await other.ready();
        expect(other.collections.get('products').editor).toEqual(layout);
        await expect(cms.collections.save({ ...products, editor: { tabs: [{ _id: 'main', type: 'editor/tab', data: { label: 'Main' } }], sidebar: [] } }, admin))
            .rejects.toMatchObject({ code: 'CMS_VALIDATION', message: expect.stringContaining('The first tab is edit.') });
        const posts = cms.collections.get('posts');
        await cms.collections.save({ ...posts, editor: layout }, admin);
        expect(cms.collections.get('posts').editor).toEqual(layout);
        expect(cms.collections.builtin('posts')!.editor).toBeUndefined();
    });

    it('seeds a plugin\'s field groups when it is granted, read-only and attached by the manifest; its tabs apply while it is active', async () => {
        expect(cms.fieldGroups.for({ kind: 'collection', name: 'products' }).map(group => group.id)).toEqual([]);
        expect(cms.plugins.editorLayouts('products')).toEqual([]);
        await cms.plugins.grant('shop', admin);
        const shipping = (await cms.fieldGroups.get('shop-shipping'))!;
        expect(shipping).toMatchObject({ plugin: 'shop', title: 'Shipping', targets: [{ kind: 'collection', name: 'products' }] });
        expect(cms.fieldGroups.for({ kind: 'collection', name: 'products' }).map(group => group.id)).toEqual(['shop-shipping']);
        expect(cms.schema.resource('cms/products').fields.weight).toMatchObject({ kind: 'number', index: true });
        expect(cms.plugins.editorLayouts('products')).toEqual([{ plugin: 'shop', layout: { tabs: shop.manifest.editor[0]!.tabs, sidebar: [] } }]);
        const entry = await cms.resource('cms/products').create({ title: 'Crate', weight: 12 }, { principal: admin });
        expect(entry.weight).toBe(12);
        await expect(cms.fieldGroups.save({ ...shipping, title: 'Delivery' }, admin)).rejects.toMatchObject({ code: 'CMS_FORBIDDEN' });
        await expect(cms.fieldGroups.delete('shop-shipping', admin)).rejects.toMatchObject({ code: 'CMS_FORBIDDEN' });
        await cms.collections.save(cms.collections.get('products'), admin, { groups: [] });
        expect(cms.fieldGroups.for({ kind: 'collection', name: 'products' }).map(group => group.id)).toEqual(['shop-shipping']);
        await cms.plugins.revoke('shop', admin);
        expect(cms.plugins.editorLayouts('products')).toEqual([]);
        expect(cms.fieldGroups.for({ kind: 'collection', name: 'products' }).map(group => group.id)).toEqual(['shop-shipping']);
        expect((await cms.resource('cms/products').get(entry.id, { principal: admin }))?.weight).toBe(12);
    });
});
