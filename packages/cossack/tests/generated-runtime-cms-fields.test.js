import { clientRoot } from './fixtures/cloudflare-project.js';
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect as browserExpect } from '@playwright/test';
import { cleanupRoots, productionServer, project, vite } from './fixtures/generated-app.js';
import { browserless, contains } from './fixtures/cms-client.js';
import { liveRomeDBTests, startRomeDBService } from '../../romedb/src/testing.ts';

afterEach(cleanupRoots);

const SETUP = { code: 'setup-code-for-tests', siteTitle: 'Fields', name: 'Ada', email: 'ada@example.com', password: 'long password' };
const fieldBlock = (id, kind, data, extra = {}) => ({ _id: id, type: `field/${kind}`, data: { label: id, ...data }, ...extra });

const BUILDER = 'dashboard/(cms)/collections/[name]/index.ts';
const newGroup = (web, title, collection) => web.action(GROUP, 'save', [{ id: '', title, description: '', placement: 'main', order: '' }, collection ? [{ kind: 'collection', name: collection, order: 0 }] : [], []], { state: { fresh: true }, params: { id: 'new' } });
const GROUP = 'dashboard/(cms)/field-groups/[id]/index.ts';

const DETAILS = [
  { _id: 'cols', type: 'core/columns', data: {}, children: [
    { _id: 'c1', type: 'core/column', data: {}, children: [
      fieldBlock('sku', 'text', { name: 'sku', label: 'SKU', unique: true, max: 40 }),
      fieldBlock('tags', 'text', { name: 'tags', label: 'Tags', multiple: true, max: 10, maxItems: 3, index: true, addLabel: 'Add tag' }),
    ] },
    { _id: 'c2', type: 'core/column', data: {}, children: [fieldBlock('price', 'number', { name: 'price', label: 'Price', min: 0, required: true, index: true })] },
  ] },
  { _id: 'tabs', type: 'core/tabs', data: {}, children: [{ _id: 'sale', type: 'core/tab', data: { label: 'Sale' }, children: [
    fieldBlock('onSale', 'boolean', { name: 'onSale', label: 'On sale' }),
    fieldBlock('salePrice', 'number', { name: 'salePrice', label: 'Sale price', min: 0, required: true }, { when: { rules: [{ field: 'onSale', op: 'is', value: 'true' }] } }),
  ] }] },
];
const SPECS = [
  { _id: 'h', type: 'core/heading', data: { text: 'Specifications' } },
  fieldBlock('specs', 'repeater', { name: 'specs', label: 'Specifications', max: 10, summary: 'name' }, { children: [
    fieldBlock('name', 'text', { name: 'name', label: 'Name', required: true, index: true, search: true, width: 'half' }),
    fieldBlock('kind', 'choice', { name: 'kind', label: 'Kind', choices: ['text', 'link'], width: 'half' }),
    fieldBlock('url', 'text', { name: 'url', label: 'URL' }, { when: { rules: [{ field: 'kind', op: 'is', value: 'link' }] } }),
  ] }),
];
const DRAFT = { name: 'products', label: 'Products', singular: 'Product', description: '', icon: 'box', path: 'shop', public: true, slug: true, publishable: true, hierarchical: false, visibility: 'private', comments: false, taxonomies: ['categories'], builtin: false, content: true, excerpt: false, featuredImage: true, revisions: true, templateLock: '', sitemap: true, password: false, members: false, schemaType: 'WebPage', schemaMap: {}, noindex: false, nofollow: false, archiveNoindex: false, seoTitle: '', seoDescription: '', archiveTitle: '' };

async function shop(origin, routeIds, diagnostics) {
  const web = browserless(origin, routeIds, diagnostics);
  expect((await web.post('/auth/setup', SETUP)).headers.get('location')).toBe('/dashboard');
  const created = await web.action('dashboard/(cms)/collections/new/index.ts', 'create', ['Products', 'Product', 'box']);
  expect(created._cossack_redirect).toBe('/dashboard/collections/products?created=1');
  const details = await newGroup(web, 'Details', 'products');
  expect(details._cossack_redirect).toBe('/dashboard/field-groups/details?created=1');
  const laid = await web.action(GROUP, 'save', [{ id: 'details', title: 'Details', description: '', placement: 'main', order: '' }, [{ kind: 'collection', name: 'products', order: 0 }], DETAILS], { params: { id: 'details' } });
  expect(laid.error).toBe('');
  expect(laid.blocks.map(block => block._id)).toEqual(['cols', 'tabs']);
  const group = await newGroup(web, 'Specifications');
  expect(group._cossack_redirect).toBe('/dashboard/field-groups/specifications?created=1');
  const saved = await web.action(GROUP, 'save', [{ id: 'specifications', title: 'Specifications', description: 'What the product is made of.', placement: 'main', order: '' }, [{ kind: 'collection', name: 'products' }, { kind: 'taxonomy', name: 'categories' }], SPECS], { params: { id: 'specifications' } });
  expect(saved.error).toBe('');
  expect(saved.blocks[1].children.map(block => block.data.name)).toEqual(['name', 'kind', 'url']);
  const loaded = await web.action(BUILDER, 'load', ['products'], { params: { name: 'products' } });
  expect(loaded.groups.map(entry => entry.id)).toEqual(['details', 'specifications']);
  expect(loaded.available.map(entry => entry.id)).toEqual(['default-theme-menu']);
  const built = await web.action(BUILDER, 'save', [DRAFT, ['specifications', 'details'], []], { params: { name: 'products' } });
  expect(built.error).toBe('');
  expect(built.groups.map(entry => entry.id)).toEqual(['specifications', 'details']);
  const reordered = await web.action(BUILDER, 'save', [DRAFT, ['details', 'specifications'], []], { params: { name: 'products' } });
  expect(reordered.groups.map(entry => entry.id)).toEqual(['details', 'specifications']);
  expect(reordered.layoutStored).toBe(false);
  expect(reordered.layout.tabs.map(tab => tab._id)).toEqual(['edit']);
  expect(reordered.layout.tabs[0].children.map(block => block.data.box)).toEqual(['field:content', 'group:details', 'group:specifications', 'seo']);
  expect(reordered.boxes.map(box => box.id)).toContain('taxonomy:categories');
  const laidOut = await web.action(BUILDER, 'save', [DRAFT, ['details', 'specifications'], [], LAYOUT], { params: { name: 'products' } });
  expect(laidOut.error).toBe('');
  expect(laidOut.layoutStored).toBe(true);
  expect(laidOut.layout.tabs.map(tab => [tab._id, tab.data.label])).toEqual([['edit', 'Product'], ['pricing', 'Pricing']]);
  expect(laidOut.layout.tabs[0].children.map(block => block.data.box)).toEqual(['field:content', 'group:specifications', 'seo']);
  expect(laidOut.layout.tabs[1].children.map(block => block.data.box)).toEqual(['group:details']);
  return web;
}

const LAYOUT = {
  tabs: [
    { _id: 'edit', type: 'editor/tab', data: { label: 'Product', icon: '' }, children: [{ _id: 'content', type: 'editor/box', data: { box: 'field:content' } }] },
    { _id: 'pricing', type: 'editor/tab', data: { label: 'Pricing', icon: 'tag' }, children: [{ _id: 'details', type: 'editor/box', data: { box: 'group:details' } }] },
  ],
  sidebar: [],
};

async function fields(origin, routeIds, diagnostics) {
  const web = await shop(origin, routeIds, diagnostics);
  const json = async (pathname, method, body) => {
    const response = await web.request(pathname, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };

  const bad = await json('/api/cms/content/products', 'POST', { title: 'Bad', price: 1, onSale: true });
  expect(bad.status).toBe(422);
  expect(bad.body.fields).toEqual({ salePrice: 'is required.' });
  const tooMany = await json('/api/cms/content/products', 'POST', { title: 'Tagged', price: 1, tags: ['a', 'b', 'c', 'd'] });
  expect(tooMany.status).toBe(422);
  expect(tooMany.body.fields).toEqual({ tags: 'must be a list of at most 3 items.' });
  const tooLong = await json('/api/cms/content/products', 'POST', { title: 'Tagged', price: 1, tags: ['a', 'much too long'] });
  expect(tooLong.body.fields).toEqual({ tags: 'item 2 must be at most 10 characters.' });
  const created = await json('/api/cms/content/products', 'POST', {
    title: 'Rocket skates', status: 'published', sku: 'RS-1', price: 19.5, onSale: false, salePrice: 9, tags: ['fast', 'red'],
    specs: [{ name: 'Weight', kind: 'text', url: 'gone' }, { _id: 'site', name: 'Site', kind: 'link', url: 'https://example.com' }],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const item = created.body.item;
  expect(item.salePrice).toBeNull();
  expect(item.tags).toEqual(['fast', 'red']);
  expect(item.specs.map(row => [row._id, row.name, row.url ?? null])).toEqual([[expect.stringMatching(/^[A-Za-z0-9_-]+$/), 'Weight', null], ['site', 'Site', 'https://example.com']]);
  expect(item).not.toHaveProperty('specs__name');
  const other = await json('/api/cms/content/products', 'POST', { title: 'Plain board', status: 'published', sku: 'PB-1', price: 5, specs: [{ name: 'Length', kind: 'text' }] });
  expect(other.status).toBe(201);

  const weighed = await (await fetch(`${origin}/api/cms/content/products?filter[specs.name]=Weight`)).json();
  expect(weighed.items.map(entry => entry.title)).toEqual(['Rocket skates']);
  const cheap = await (await fetch(`${origin}/api/cms/content/products?filter[price]=5`)).json();
  expect(cheap.items.map(entry => entry.title)).toEqual(['Plain board']);
  const red = await (await fetch(`${origin}/api/cms/content/products?filter[tags]=red`)).json();
  expect(red.items.map(entry => entry.title)).toEqual(['Rocket skates']);
  const nope = await fetch(`${origin}/api/cms/content/products?filter[nope]=1`);
  expect(nope.status).toBe(422);

  const editor = await web.page(`/dashboard/content/products/${item.id}`);
  contains(editor, 'Specifications');
  contains(editor, 'What the product is made of.');
  contains(editor, 'Sale price');
  contains(editor, 'entry-tab-pricing');
  contains(editor, 'entry-tab-json');
  contains(editor, 'id=entry-panel-pricing');
  const terms = await (await web.request('/api/cms/content/products')).json();
  expect(terms.total).toBe(2);
  const list = await web.page('/dashboard/field-groups');
  contains(list, 'Specifications');
  contains(list, 'Products, Categories');
  const manager = await web.page('/dashboard/collections/products');
  contains(manager, 'data-group=details');
  contains(manager, 'Content template');
  const seoPanel = manager.match(/<div\b[^>]*\bid=collection-panel-seo\b[^>]*>/)?.[0];
  expect(seoPanel).toMatch(/\shidden(?:=|\s|>)/);
  contains(manager, 'collection-tab-seo');
  const searchManager = await web.page('/dashboard/collections/products?tab=seo');
  contains(searchManager, 'Structured data type');
  const selectedSeoPanel = searchManager.match(/<div\b[^>]*\bid=collection-panel-seo\b[^>]*>/)?.[0];
  expect(selectedSeoPanel).toBeDefined();
  expect(selectedSeoPanel).not.toMatch(/\shidden(?:\s|>)/);
  return { web, item };
}

async function nodeApp() {
  const root = await project('node', ['cms']);
  await vite(root, []);
  await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
  const database = await startRomeDBService();
  const routeIds = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
  const server = await productionServer(root, { APP_SECRET: 'generated-cms-test-secret-0123456789abcdef', ROMEDB_URL: database.url, ROMEDB_TOKEN: database.token,
    CMS_SETUP_CODE: 'setup-code-for-tests', ROMEDB_PENDING_DIR: path.join(root, '.cossack/romedb-pending'), MEDIA_DIR: path.join(root, 'storage/media') });
  return { root, server, routeIds, close: async () => { await server.close(); await database.stop(); } };
}

describe.skipIf(!liveRomeDBTests())('generated CMS field groups', () => {
  it('attaches groups from the collection, stores rows and filters on them on Node', async () => {
    const app = await nodeApp();
    try {
      await fields(app.server.origin, app.routeIds, () => app.server.diagnostics());
    } finally { await app.close(); }
  }, 600_000);

  it('edits field groups and repeater rows in the browser', async () => {
    const app = await nodeApp();
    let browser;
    try {
      const origin = app.server.origin;
      const { web, item } = await fields(origin, app.routeIds, () => app.server.diagnostics());
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext();
      await context.addCookies([...web.jar].map(([name, value]) => ({ name, value, url: origin })));
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const ready = () => page.waitForFunction(() => window.__cossackReady === true);

      await page.goto(`${origin}/dashboard/field-groups/specifications`);
      await ready();
      await page.getByRole('button', { name: 'Add block', exact: true }).last().click();
      const picker = page.getByRole('dialog', { name: 'Blocks' });
      await browserExpect(picker.getByRole('heading', { name: 'Entry fields' })).toBeVisible();
      await browserExpect(picker.getByRole('heading', { name: 'Widgets' })).toHaveCount(0);
      await picker.getByLabel('Search blocks').fill('yes');
      await picker.getByRole('button', { name: 'Yes / no', exact: true }).click();
      await browserExpect(picker).toBeHidden();
      const added = page.getByRole('region', { name: 'Yes / no 3' });
      const panel = page.getByRole('dialog', { name: 'Yes / no' });
      await panel.getByLabel('Label *').fill('Fragile');
      await panel.getByLabel('Conditional logic').check();
      await panel.getByLabel('Field', { exact: true }).selectOption('status');
      await panel.getByLabel('Value', { exact: true }).fill('published');
      await panel.getByRole('button', { name: 'Done' }).click();
      await browserExpect(panel).toBeHidden();
      await browserExpect(added.getByText('fragile', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Save field group' }).click();
      await browserExpect(page.getByText('Field group saved.').first()).toBeVisible();

      await expect.poll(async () => (await (await web.request('/api/cms/me/recent-blocks')).json()).types[0]).toMatch(/^field\//);
      await page.reload();
      await ready();
      await page.getByRole('button', { name: 'Add block', exact: true }).last().click();
      await browserExpect(page.getByRole('dialog', { name: 'Blocks' }).getByRole('region', { name: 'Recent' }).getByRole('button', { name: 'Yes / no', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');

      await page.goto(`${origin}/dashboard/collections/products`);
      await ready();
      await page.getByRole('tab', { name: 'Search engines' }).click();
      await browserExpect(page.getByLabel('Structured data type')).toBeVisible();
      expect(new URL(page.url()).searchParams.get('tab')).toBe('seo');

      await page.getByRole('tab', { name: 'Editor', exact: true }).click();
      await browserExpect(page.getByRole('tab', { name: 'Editor', exact: true })).toHaveAttribute('aria-selected', 'true');
      expect(new URL(page.url()).searchParams.get('tab')).toBe('editor');
      await browserExpect(page.locator('[data-box="group:details"]')).toContainText('Pricing');
      await page.getByRole('button', { name: 'Add block', exact: true }).last().click();
      const layoutPicker = page.getByRole('dialog', { name: 'Blocks' });
      await layoutPicker.getByRole('button', { name: 'Tab', exact: true }).click();
      const tabPanel = page.getByRole('dialog', { name: 'Tab' });
      await tabPanel.getByLabel('Label *').fill('Inventory');
      await browserExpect(tabPanel.getByLabel('ID', { exact: true })).toHaveValue('inventory');
      await tabPanel.getByRole('button', { name: 'Done' }).click();
      await browserExpect(tabPanel).toBeHidden();
      const drag = async (handle, target) => {
        const from = await handle.boundingBox();
        const x = from.x + from.width / 2;
        await page.mouse.move(x, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(x, from.y + from.height / 2 + 8, { steps: 2 });
        const to = await target.boundingBox();
        await page.mouse.move(x, to.y + to.height * 0.75, { steps: 10 });
        await page.mouse.up();
      };
      await page.setViewportSize({ width: 1280, height: 1800 });
      const productTab = page.getByRole('region', { name: 'Tab 1' });
      const specsRow = productTab.getByRole('region', { name: 'Meta box 2', exact: true });
      await browserExpect(specsRow).toContainText('Specifications');
      const sidebarRow = page.getByRole('region', { name: /^Sidebar \d+$/ });
      await drag(specsRow.locator('[data-handle]'), sidebarRow.locator('header').first());
      await browserExpect(page.locator('[data-box="group:specifications"]')).toContainText('Sidebar');
      await browserExpect(sidebarRow.getByRole('region', { name: 'Meta box 1', exact: true })).toContainText('Specifications');
      const inventoryTab = page.getByRole('region', { name: 'Tab 3' });
      await drag(sidebarRow.getByRole('region', { name: 'Meta box 1', exact: true }).locator('[data-handle]'), inventoryTab.locator('header').first());
      await browserExpect(page.locator('[data-box="group:specifications"]')).toContainText('Inventory');
      await browserExpect(inventoryTab.getByRole('region', { name: 'Meta box 1', exact: true })).toContainText('Specifications');
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.evaluate(() => window.scrollTo(0, 0));
      const contentHandle = productTab.getByRole('region', { name: 'Meta box 1', exact: true }).locator('[data-handle]');
      const start = await contentHandle.boundingBox();
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(start.x + start.width / 2, 715, { steps: 6 });
      await page.waitForFunction(() => window.scrollY > 50);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await browserExpect(page.locator('[data-box="field:content"]')).toContainText('Product');
      await browserExpect(productTab.getByRole('region', { name: 'Meta box 1', exact: true })).toContainText('Content');
      await inventoryTab.getByRole('button', { name: 'Add block', exact: true }).click();
      await layoutPicker.getByRole('button', { name: 'Meta box', exact: true }).click();
      const boxPanel = page.getByRole('dialog', { name: 'Meta box' });
      await browserExpect(boxPanel).toContainText('Every meta box is placed.');
      await boxPanel.getByRole('button', { name: 'Done' }).click();
      await browserExpect(boxPanel).toBeHidden();
      await inventoryTab.getByRole('region', { name: 'Meta box 2', exact: true }).getByRole('button', { name: 'Remove Meta box' }).click();
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await browserExpect(inventoryTab.getByRole('region', { name: 'Meta box 2', exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: 'Save collection' }).click();
      await browserExpect(page.getByText('Collection saved.').first()).toBeVisible();

      await page.goto(`${origin}/dashboard/content/products/${item.id}`);
      await ready();
      await browserExpect(page.getByRole('tab', { name: 'Inventory' })).toBeVisible();
      await browserExpect(page.getByRole('tab', { name: 'Pricing' }).locator('svg')).toHaveCount(1);
      await browserExpect(page.getByLabel('Price *')).toBeHidden();
      await page.getByRole('tab', { name: 'Pricing' }).click();
      expect(new URL(page.url()).searchParams.get('tab')).toBe('pricing');
      await page.getByLabel('Price *').fill('-1');
      await page.getByRole('tab', { name: 'Product', exact: true }).click();
      await browserExpect(page.getByLabel('Price *')).toBeHidden();
      await page.getByRole('button', { name: 'Update', exact: true }).click();
      await browserExpect(page.getByRole('tab', { name: /^Pricing/ })).toHaveAttribute('aria-selected', 'true');
      await browserExpect(page.getByLabel('Price *')).toBeVisible();
      await page.getByLabel('Price *').fill('19.5');
      await browserExpect(page.getByLabel('Sale price')).toBeHidden();
      await page.getByRole('tab', { name: 'Sale' }).click();
      await page.getByLabel('On sale').check();
      await browserExpect(page.getByLabel('Sale price')).toBeVisible();
      await page.getByLabel('Sale price').fill('12');
      const tags = page.locator('[data-cms-multiple="tags"]');
      await browserExpect(tags.locator('input')).toHaveCount(2);
      await tags.getByRole('button', { name: 'Add tag' }).click();
      await tags.locator('input').nth(2).fill('blue');
      await browserExpect(tags.getByRole('button', { name: 'Add tag' })).toBeDisabled();
      await tags.getByRole('button', { name: 'Move up Tags 3' }).click();
      await tags.getByRole('button', { name: 'Remove Tags 1' }).click();
      await browserExpect(tags.locator('input')).toHaveCount(2);
      await page.getByRole('tab', { name: 'Inventory' }).click();
      expect(new URL(page.url()).searchParams.get('tab')).toBe('inventory');
      const specs = page.getByRole('group', { name: 'Specifications' });
      await browserExpect(specs.getByRole('region', { name: 'Specifications 1' })).toContainText('Weight');
      await specs.getByRole('button', { name: 'Add specifications' }).click();
      const row = specs.getByRole('region', { name: 'Specifications 3' });
      await row.getByLabel('Name *').fill('Color');
      await browserExpect(row.getByLabel('URL')).toBeHidden();
      await row.getByLabel('Kind').selectOption('link');
      await browserExpect(row.getByLabel('URL')).toBeVisible();
      await row.getByLabel('URL').fill('https://example.com/color');
      await browserExpect(row).toContainText('Color');
      await page.getByRole('button', { name: 'Update', exact: true }).click();
      await browserExpect(page.getByText('Saved.').first()).toBeVisible();
      const saved = await (await web.request(`/api/cms/content/products/${item.id}`)).json();
      expect(saved.item.salePrice).toBe(12);
      expect(saved.item.tags).toEqual(['blue', 'red']);
      expect(saved.item.specs.map(entry => [entry.name, entry.url ?? null])).toEqual([['Weight', null], ['Site', 'https://example.com'], ['Color', 'https://example.com/color']]);
      expect(saved.item.fragile).toBe(false);

      expect((await web.action(GROUP, 'save', [{ id: 'specifications', title: 'Specifications', description: 'What the product is made of.', placement: 'main', order: '' },
        [{ kind: 'collection', name: 'products' }, { kind: 'taxonomy', name: 'categories' }, { kind: 'users' }], SPECS], { params: { id: 'specifications' } })).error).toBeFalsy();
      const userId = /data-user="?([A-Za-z0-9_-]{8,})/.exec(await web.page('/dashboard/users'))?.[1];
      expect(userId).toBeTruthy();
      await page.goto(`${origin}/dashboard/users/${userId}`);
      await ready();
      const boxes = page.locator('[data-user-fields]');
      await browserExpect(boxes.locator('#group-specifications-title')).toContainText('Specifications');
      await boxes.getByRole('button', { name: 'Save fields' }).click();
      await browserExpect(boxes.getByText('Fields saved.')).toBeVisible();
      expect((await (await web.request('/api/cms/me/recent-blocks')).json()).types.length).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    } finally {
      await browser?.close();
      await app.close();
    }
  }, 600_000);
});
