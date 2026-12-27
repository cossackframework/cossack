import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect as browserExpect } from '@playwright/test';
import { afterEach, expect, it } from 'vitest';
import { clientRoot } from './fixtures/cloudflare-project.js';
import { browserless } from './fixtures/cms-client.js';
import { cossack, productionServer, routeId, sharedApps, typecheck, vite } from './fixtures/generated-app.js';

const project = sharedApps();
const cleanup = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const MODELS = `import { BaseEntity, Column, CreateDateColumn, DeleteDateColumn, Entity, ManyToOne, OneToMany, PrimaryGeneratedColumn, type Relation } from '@cossackframework/database';

@Entity({ tableName: 'categories' })
export class Category extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: 'varchar', unique: true }) declare name: string;
  @OneToMany(() => Product, product => product.category) declare products: Relation<Product[]>;
}

@Entity({ tableName: 'products' })
export class Product extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: 'varchar', length: 80, unique: true }) declare name: string;
  @Column({ type: 'text', nullable: true }) declare description: string | null;
  @Column({ type: 'integer' }) declare stock: number;
  @Column({ type: 'boolean', default: true }) declare visible: boolean;
  @Column({ type: 'enum', enum: ['draft', 'for_sale'], default: 'draft' }) declare state: 'draft' | 'for_sale';
  @Column({ type: 'datetime', nullable: true }) declare releasedAt: Date | null;
  @Column({ type: 'json', nullable: true }) declare details: { colours: string[] } | null;
  @Column({ type: 'varchar', select: false, nullable: true }) declare supplierSecret: string | null;
  @Column({ type: 'integer', nullable: true }) declare categoryId: number | null;
  @ManyToOne(() => Category, category => category.products, { nullable: true }) declare category: Relation<Category> | null;
  @CreateDateColumn() declare createdAt: Date;
}

@Entity()
export class DailyNote extends BaseEntity {
  @PrimaryGeneratedColumn('uuid') declare id: string;
  @Column({ type: 'varchar' }) declare ownerId: string;
  @Column({ type: 'text' }) declare body: string;
  @DeleteDateColumn() declare deletedAt: Date | null;
}
`;
const RESOURCES = `  resources: [
    defineResource(Category),
    defineResource(Product, {
      columns: ['name', 'stock', 'state', 'category', 'visible'], filters: ['state', 'visible', 'category'], search: ['name', 'description'],
      fields: { stock: { label: 'In stock', hint: 'The number in the shop.', schema: input.number({ min: 0, message: 'Enter 0 or more.' }) } },
    }),
    defineResource(DailyNote, { name: 'notes', label: 'My notes', title: 'body', only: user => ({ ownerId: user.id }), can: { read: true, create: true, update: true, delete: true } }),
  ],
`;
const LIST = 'dashboard/[resource]/index.ts', NEW = 'dashboard/[resource]/new/index.ts', EDIT = 'dashboard/[resource]/[id]/index.ts';
const PAGES = [LIST, NEW, EDIT, 'auth/setup/index.ts', 'auth/login/index.ts', 'dashboard/roles/new/index.ts', 'dashboard/users/new/index.ts'];

const words = html => html.slice(html.indexOf('<main')).replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

it('gives the models of an application list and form screens in the dashboard', async () => {
  const root = await project('node', ['dashboard'], { database: 'sqlite' });
  await cossack(root, ['migration', 'snapshot']);
  await fs.writeFile(path.join(root, 'src/models/shop.ts'), MODELS);
  const index = path.join(root, 'src/models/index.ts');
  const source = await fs.readFile(index, 'utf8');
  await fs.writeFile(index, `import { Category, DailyNote, Product } from './shop';\nexport { Category, DailyNote, Product } from './shop';\n${source.replace(/(export const models[^=]*= \[)/, '$1Category, Product, DailyNote, ')}`);
  const configFile = path.join(root, 'src/dashboard.config.ts');
  await fs.writeFile(configFile, (await fs.readFile(configFile, 'utf8'))
    .replace("import type { DashboardConfig } from '@cossackframework/dashboard';", "import { defineResource, type DashboardConfig } from '@cossackframework/dashboard';\nimport { input } from '@cossackframework/core/input';\nimport { Category, DailyNote, Product } from '@/models';")
    .replace('export const dashboard: DashboardConfig = {\n', `export const dashboard: DashboardConfig = {\n${RESOURCES}`));
  await cossack(root, ['migration', 'generate', 'shop']);
  await cossack(root, ['migration', 'up', '--json']);
  await typecheck(root, 'resources');
  await vite(root, []);
  await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);

  const assets = path.join(clientRoot(root), 'assets');
  for (const file of await fs.readdir(assets)) if (file.endsWith('.js')) expect(await fs.readFile(path.join(assets, file), 'utf8'), file).not.toMatch(/supplierSecret|supplier_secret/);

  const manifest = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8'));
  const routeIds = Object.fromEntries(PAGES.map(page => [`/src/pages/${page}`, routeId(manifest, `/src/pages/${page}`)]));
  const server = await productionServer(root, { APP_SECRET: 'generated-resources-test-secret', SETUP_CODE: 'setup-code-for-tests' });
  cleanup.push(() => server.close());
  const client = () => browserless(server.origin, routeIds, server.diagnostics);
  const admin = { name: 'Ada', email: 'ada@example.test', password: 'test-password-123' };
  const owner = client();
  expect((await owner.action('auth/setup/index.ts', 'setup', [{ code: 'setup-code-for-tests', ...admin }]))._cossack_redirect).toBe('/dashboard');

  const save = (who, resource, values, id) => who.request('/crpc', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ componentRouteId: routeIds[`/src/pages/${id ? EDIT : NEW}`], action: 'save', payload: [values], state: {}, pageParams: { resource, ...(id ? { id: String(id) } : {}) } }) })
    .then(async response => ({ status: response.status, body: await response.json() }));
  const text = async (who, address) => words(await who.page(address));
  const list = (who, resource, query = '') => text(who, `/dashboard/${resource}${query}`);

  expect(await text(owner, '/dashboard')).toMatch(/Categories\s+0/);
  expect((await save(owner, 'categories', { name: 'Tools' })).body._cossack_redirect).toBe('/dashboard/categories');
  await save(owner, 'categories', { name: 'Toys' });
  expect((await save(owner, 'categories', { name: 'Tools' })).body.fieldErrors ?? (await save(owner, 'categories', { name: 'Tools' })).body).toMatchObject({ name: 'Another row already has this value.' });

  const product = { name: 'Hammer', description: 'Heavy 100%', stock: '3', visible: true, state: 'for_sale', releasedAt: '2026-01-02T03:04', details: '{"colours":["red"]}', category: '1' };
  const refused = await save(owner, 'products', { ...product, name: '', stock: '-1', state: 'stolen', releasedAt: 'soon', details: '{', category: '99' });
  expect(refused.body.fieldErrors).toEqual({ name: 'Name: Fill in this field.', stock: 'Enter 0 or more.', state: 'Choose one from the list.', releasedAt: 'Enter a valid date.', details: 'This is not valid JSON.', category: 'Choose one from the list.' });
  expect((await save(owner, 'products', { ...product, supplierSecret: 'x', id: 77 })).body._cossack_redirect).toBe('/dashboard/products');
  await save(owner, 'products', { ...product, name: 'Kite', description: '', stock: '10', visible: false, state: 'draft', category: '2', details: '' });
  for (let index = 1; index <= 21; index++) await save(owner, 'products', { name: `Part ${index}`, stock: '0', state: 'draft', visible: false });

  const found = await list(owner, 'products', '?search=HAMMER');
  expect(found).toContain('Hammer');
  expect(found).toContain('For sale');
  expect(found).toContain('Tools');
  expect(found).not.toContain('Kite');
  expect(await list(owner, 'products', '?search=100%25')).toMatch(/1\s+item\b/);
  expect(await list(owner, 'products', '?filter_category=2')).toMatch(/Kite[\s\S]*1\s+item\b/);
  expect(await list(owner, 'products', '?filter_visible=true&filter_state=for_sale')).toMatch(/1\s+item\b/);
  const sorted = await list(owner, 'products', '?sort=-stock');
  expect(sorted.indexOf('Kite')).toBeLessThan(sorted.indexOf('Hammer'));
  expect(await list(owner, 'products', '?page=2')).toMatch(/23\s+items/);

  expect(await text(owner, '/dashboard/products/1')).toMatch(/Hammer Product /);
  const form = await (await owner.request('/dashboard/products/1')).text();
  expect(form).toContain('2026-01-02T03:04');
  expect(form).not.toContain('supplier');
  expect((await save(owner, 'products', { ...product, name: 'Big hammer', category: '' }, 1)).status).toBe(200);
  expect(await list(owner, 'products', '?search=big')).not.toMatch(/Big hammer[\s\S]*Tools[\s\S]*1\s+item/);
  expect((await owner.request('/dashboard/nothing')).status).toBe(404);

  // A form post without JavaScript.
  const posted = await owner.post('/dashboard/products/new', { name: 'Saw', stock: 'many' });
  expect(posted.status).toBe(303);
  expect(await text(owner, '/dashboard/products/new')).toContain('Enter a whole number.');
  expect((await owner.post('/dashboard/products/new', { name: 'Saw', stock: '4', state: 'draft' })).headers.get('location')).toBe('/dashboard/products');

  // A role with only one permission of one resource.
  expect(await text(owner, '/dashboard/roles/new')).toContain('Read: Products');
  await owner.action('dashboard/roles/new/index.ts', 'create', [{ name: 'Viewer', permissions: ['products:read'] }]);
  const viewer = { name: 'Vic', email: 'vic@example.test', password: 'test-password-456' };
  await owner.action('dashboard/users/new/index.ts', 'create', [{ ...viewer, roleIds: ['viewer'], invite: false }]);
  const reader = client();
  await reader.action('auth/login/index.ts', 'login', [{ email: viewer.email, password: viewer.password }]);
  const seen = await list(reader, 'products', '?search=hammer');
  expect(seen).toContain('Big hammer');
  expect(seen).not.toContain('Add new');
  for (const address of ['/dashboard/categories', '/dashboard/products/new']) expect((await reader.request(address)).status, address).toBe(404);
  expect((await save(reader, 'products', product, 1)).status).toBe(400);
  expect((await reader.action(LIST, 'remove', [['1']], { params: { resource: 'products' } })).error).toContain('not allowed');

  // Only the notes of the person.
  await save(owner, 'notes', { body: 'From Ada', ownerId: 'someone' });
  await save(reader, 'notes', { body: 'From Vic' });
  const mine = await list(owner, 'notes');
  expect(mine).toContain('From Ada');
  expect(mine).not.toContain('From Vic');
  const theirs = /\/dashboard\/notes\/([0-9a-f-]{36})/.exec(await (await reader.request('/dashboard/notes')).text())[1];
  expect(await text(owner, `/dashboard/notes/${theirs}`)).toContain('does not exist any more');
  expect((await save(owner, 'notes', { body: 'Changed' }, theirs)).status).toBe(400);
  await owner.action(LIST, 'remove', [[theirs]], { params: { resource: 'notes' } });
  expect(await list(reader, 'notes')).toContain('From Vic');

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const page = await browser.newPage({ baseURL: server.origin });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/auth/login');
  await page.getByLabel('Email').fill(admin.email);
  await page.getByLabel('Password', { exact: true }).fill(admin.password);
  await page.getByRole('button', { name: /sign in|log in/i }).first().click();
  await page.waitForURL('**/dashboard');
  await page.getByRole('link', { name: 'Products', exact: true }).first().click();
  await page.getByRole('link', { name: 'Add new' }).click();
  await page.getByLabel('Name').fill('Ladder');
  await page.getByLabel('In stock').fill('two');
  await page.getByRole('button', { name: 'Create' }).click();
  await browserExpect(page.getByText('Enter a whole number.')).toBeVisible();
  await page.getByLabel('In stock').fill('2');
  await page.getByLabel('Category').selectOption({ label: 'Toys' });
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForURL('**/dashboard/products');
  const row = page.locator('[data-row]', { hasText: 'Ladder' });
  await browserExpect(row).toContainText('Toys');
  await row.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('In stock').fill('5');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await browserExpect(page.getByText('Saved.')).toBeVisible();
  await page.getByRole('link', { name: 'Back' }).click();
  await browserExpect(row).toContainText('5');
  await row.getByRole('checkbox').check();
  await page.locator('#bulk-top').selectOption('delete');
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await browserExpect(page.getByText('Deleted.')).toBeVisible();
  await browserExpect(row).toHaveCount(0);
  if (process.env.COSSACK_SCREENSHOT) {
    await page.screenshot({ path: process.env.COSSACK_SCREENSHOT, fullPage: true });
    await page.goto('/dashboard/products/1');
    await page.screenshot({ path: process.env.COSSACK_SCREENSHOT.replace('.png', '-form.png'), fullPage: true });
  }
  expect(errors).toEqual([]);
}, 240_000);
