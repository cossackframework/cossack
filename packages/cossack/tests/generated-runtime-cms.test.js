import { clientRoot, builtWorker } from './fixtures/cloudflare-project.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { chromium, expect as browserExpect } from '@playwright/test';
import { cleanupRoots, cossack, productionServer, project, repository, run, typecheck, vite } from './fixtures/generated-app.js';
import { browserless, contains, lacks, PNG, visible } from './fixtures/cms-client.js';
import { findRomeDBBinary, liveRomeDBTests, servesDirectories, startRomeDBService } from '../../romedb/src/testing.ts';

afterEach(cleanupRoots);

const SETTINGS = 'dashboard/(cms)/settings/index.ts';

const doc = (...content) => ({ type: 'doc', content });
const paragraph = (...content) => ({ type: 'paragraph', content });
const text = (value, marks) => ({ type: 'text', text: value, ...(marks ? { marks: marks.map(type => ({ type })) } : {}) });

async function exercise(origin, routeIds, diagnostics) {
  const web = browserless(origin, routeIds, diagnostics);
  const early = await web.request('/');
  expect(early.status).toBe(503);
  contains(await early.text(), 'This site is being set up');
  expect((await web.request('/posts')).status).toBe(503);
  expect((await web.request('/dashboard')).headers.get('location')).toBe('/auth/login');
  expect((await web.request('/auth/login')).headers.get('location')).toBe('/auth/setup');
  contains(await web.page('/auth/setup'), 'Set up your site');
  expect((await web.post('/auth/setup', { code: 'wrong', siteTitle: 'x', name: 'Ada', email: 'ada@example.com', password: 'long password' })).headers.get('location')).toBe('/auth/setup');
  const setup = await web.post('/auth/setup', { code: 'setup-code-for-tests', siteTitle: 'The Daily', name: 'Ada', email: 'ada@example.com', password: 'long password' });
  expect(setup.headers.get('location'), await setup.text()).toBe('/dashboard');
  expect([...web.jar.keys()]).toContain('session_id');

  const dashboard = await web.page('/dashboard');
  for (const link of ['/dashboard/content/posts', '/dashboard/content/pages', '/dashboard/media', '/dashboard/collections', '/dashboard/settings', '/dashboard/users', '/dashboard/terms/categories'])
    contains(dashboard, `href="${link}"`);
  contains(dashboard, 'At a glance');
  contains(dashboard, 'The Daily');
  contains(dashboard, 'data-sidebar-value="module:users:/dashboard/roles"');
  lacks(dashboard, 'data-sidebar-value="module:users:/dashboard/roles/new"');
  lacks(dashboard, 'data-sidebar-value="module:roles"');
  const MENU = 'dashboard/(cms)/appearance/dashboard-menu/index.ts';
  contains(await web.page('/dashboard/appearance/dashboard-menu'), 'aria-label="Dashboard menu items"');
  const arrangedMenu = await web.action(MENU, 'save', [{ order: ['collection-pages', 'link-docs'], hidden: ['media'], links: [{ id: 'docs', label: 'Docs', href: 'https://docs.example', icon: 'book' }] }]);
  expect(JSON.stringify(arrangedMenu)).toContain('Dashboard menu saved');
  const arranged = await web.page('/dashboard');
  lacks(arranged, 'data-sidebar-value="module:media"');
  contains(arranged, 'data-sidebar-value="module:link-docs"');
  contains(arranged, 'href="https://docs.example"');
  expect(arranged.indexOf('data-sidebar-value="module:collection-pages"')).toBeLessThan(arranged.indexOf('data-sidebar-value="module:collection-posts"'));
  await web.action(MENU, 'save', [{ order: [], hidden: [], links: [] }]);
  contains(await web.page('/dashboard'), 'data-sidebar-value="module:media"');
  contains(await web.page('/dashboard/users'), 'ada@example.com');
  contains(await web.page('/dashboard/roles'), 'Editor');
  const summary = await web.page('/dashboard/media/summary');
  contains(summary, 'Files summary');
  contains(summary, 'Resized copies');

  const terms = 'dashboard/(cms)/terms/[taxonomy]/index.ts';
  const categories = { taxonomy: { name: 'categories', label: 'Categories', singular: 'Category', hierarchical: true, path: 'category' } };
  await web.action(terms, 'create', [{ name: 'News', slug: '', parent: '', description: 'Daily news', icon: '' }], { params: { taxonomy: 'categories' }, state: categories });
  const tree = await web.action(terms, 'load', [], { params: { taxonomy: 'categories' } });
  const news = tree.rows.find(row => row.name === 'News');
  await web.action(terms, 'create', [{ name: 'Local', slug: '', parent: news.id, description: '', icon: '' }], { params: { taxonomy: 'categories' }, state: categories });
  expect(await web.page('/dashboard/terms/categories')).toMatch(/— Local/);

  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'pixel.png');
  const uploaded = await web.request('/api/cms/media', { method: 'POST', body: form });
  const upload = await uploaded.json();
  expect(uploaded.status, JSON.stringify(upload)).toBe(201);
  const image = upload.files[0];
  expect(image).toMatchObject({ width: 1, height: 1, contentType: 'image/png' });
  const served = await fetch(origin + image.url);
  expect(served.status).toBe(200);
  expect(served.headers.get('content-type')).toBe('image/png');
  expect(served.headers.get('x-content-type-options')).toBe('nosniff');
  expect(Buffer.from(await served.arrayBuffer())).toEqual(PNG);
  const disguised = new FormData();
  disguised.append('file', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'evil.png');
  expect((await web.request('/api/cms/media', { method: 'POST', body: disguised })).status).toBe(422);
  contains(await web.page('/dashboard/media'), 'pixel');

  const editor = 'dashboard/(cms)/content/[collection]/[id]/index.ts';
  const created = await web.action(editor, 'save', [{
    title: 'Hello, World!', slug: '', excerpt: '', content: [{ _id: 'rt', type: 'core/richtext', data: { text: doc(paragraph(text('First '), text('post', ['bold']), text(' about a zeppelin <script>alert(1)</script>'))) } }], status: 'draft', publishedAt: '',
    sticky: false, featuredImage: image.id, categories: [news.id], tags: ['Intro', 'Weather'],
  }, 'publish', 0], { params: { collection: 'posts', id: 'new' }, state: { route: 'posts', id: 'new' } });
  expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(created.message).toBe('Published.');
  const edit = await web.page(`/dashboard/content/posts/${created.id}`);
  contains(edit, '/posts/hello-world');
  const post = visible(await web.page('/posts/hello-world'));
  contains(post, '<strong>post</strong>');
  contains(post, '&lt;script&gt;');
  lacks(post, '<script>alert(1)</script>');
  contains(post, image.url);
  contains(await web.page('/category/news'), 'Hello, World!');
  contains(await web.page('/tag/intro'), 'Hello, World!');
  contains(await web.page('/posts'), 'Hello, World!');
  contains(await web.page('/search?q=hello'), 'Hello, World!');
  const searched = await web.page('/search?q=zeppelin');
  contains(searched, 'Hello, World!');
  expect(searched).toMatch(/<mark[^>]*>zeppelin<\/mark>/i);
  expect((await fetch(origin + '/search?q=' + encodeURIComponent('NOT title:x^2 "'))).status).toBe(200);
  const api = await (await fetch(origin + '/api/cms/search?q=zeppelin')).json();
  expect(api).toMatchObject({ page: 1, next: false, loose: false, items: [{ collection: 'posts', title: 'Hello, World!', url: expect.stringContaining('/posts/hello-world') }] });
  expect(api.items[0].snippet.some(part => part.match && /zeppelin/i.test(part.text))).toBe(true);
  const typing = await (await fetch(origin + '/api/cms/search?perPage=5&q=zepp')).json();
  expect(typing.items.map(item => item.title)).toEqual(['Hello, World!']);
  expect(typing.items[0].snippet.some(part => part.match && /zeppelin/i.test(part.text))).toBe(true);
  expect(await web.page('/search?q=zepp')).toMatch(/<mark[^>]*>zeppelin<\/mark>/i);
  expect(searched).toMatch(/<form[^>]*data-suggest="\/api\/cms\/search\?perPage=5(?:&amp;|&)locale=en"/);
  const feed = await fetch(origin + '/feed');
  expect(feed.headers.get('content-type')).toContain('application/rss+xml');
  expect(await feed.text()).toContain('<title>Hello, World!</title>');
  const list = await web.page('/dashboard/content/posts');
  contains(list, 'Hello, World!');
  expect(/Published\s*<span[^>]*>\(1\)/.test(list), 'one published post in the status tabs').toBe(true);
  await web.action(editor, 'save', [{ title: 'Quick idea', slug: '', status: 'draft', publishedAt: '', content: [{ _id: 'q1', type: 'core/paragraph', data: { text: 'Line one' } }] }, 'draft', 0],
    { params: { collection: 'posts', id: 'new' }, state: { route: 'posts', id: 'new' } });
  contains(await web.page('/dashboard/content/posts?status=draft'), 'Quick idea');

  const collections = 'dashboard/(cms)/collections/new/index.ts';
  expect((await web.action(collections, 'create', ['Products', 'Product', 'box']))._cossack_redirect).toBe('/dashboard/collections/products?created=1');
  const field = (name, label, kind, extra = {}) => ({ _id: name, type: `field/${kind}`, data: { name, label, ...extra } });
  expect((await web.action('dashboard/(cms)/field-groups/[id]/index.ts', 'save', [{ id: '', title: 'Product details', description: '', placement: 'main', order: '' }, [{ kind: 'collection', name: 'products', order: 0 }], []], { state: { fresh: true }, params: { id: 'new' } }))._cossack_redirect).toBe('/dashboard/field-groups/product-details?created=1');
  const group = await web.action('dashboard/(cms)/field-groups/[id]/index.ts', 'save', [
    { id: 'product-details', title: 'Product details', description: '', placement: 'main', order: '' }, [{ kind: 'collection', name: 'products', order: 0 }],
    [field('price', 'Price', 'number', { required: true, min: 0 }), field('sku', 'SKU', 'text', { unique: true })],
  ], { params: { id: 'product-details' } });
  expect(group.error).toBe('');
  const builder = await web.action('dashboard/(cms)/collections/[name]/index.ts', 'save', [
    { name: 'products', label: 'Products', singular: 'Product', description: 'Things we sell.', icon: 'box', path: 'shop', public: true, slug: true, publishable: true,
      hierarchical: false, visibility: 'private', comments: false, taxonomies: ['tags'], builtin: false, content: true, excerpt: false, featuredImage: false, revisions: true, templateLock: '', sitemap: true, password: false, members: false, schemaType: 'WebPage', schemaMap: {}, noindex: false, nofollow: false, archiveNoindex: false, seoTitle: '', seoDescription: '', archiveTitle: '' },
    ['product-details'], [],
  ], { params: { name: 'products' } });
  expect(builder.error).toBe('');
  contains(await web.page('/dashboard'), 'href="/dashboard/content/products"');
  const product = await web.action(editor, 'save', [{
    title: 'Rocket skates', slug: '', status: 'draft', publishedAt: '', price: '19.5', sku: 'RS-1', tags: ['Intro'],
    content: [{ _id: 'b1', type: 'core/heading', data: { text: 'Fast wheels', level: 'h2' } }, { _id: 'b2', type: 'core/paragraph', data: { text: 'Very **fast**' } },
      { _id: 'b3', type: 'core/image', data: { image: image.id, caption: 'A pixel', link: '' } }, { _id: 'b4', type: 'core/button', data: { label: 'Buy', url: 'javascript:alert(1)', style: 'primary' } }],
  }, 'publish', 0], { params: { collection: 'products', id: 'new' }, state: { route: 'products', id: 'new' } });
  expect(product.errors.content).toContain('b4.url');
  const saved = await web.action(editor, 'save', [{
    title: 'Rocket skates', slug: '', status: 'draft', publishedAt: '', price: '19.5', sku: 'RS-1', tags: ['Intro'],
    content: [{ _id: 'b1', type: 'core/heading', data: { text: 'Fast wheels', level: 'h2' } }, { _id: 'b2', type: 'core/paragraph', data: { text: 'Very **fast**' } },
      { _id: 'b3', type: 'core/image', data: { image: image.id, caption: 'A pixel', link: '' } }, { _id: 'b5', type: 'core/paragraph', data: { text: 'Price: **{{ $.price }}**' } }],
  }, 'publish', 0], { params: { collection: 'products', id: 'new' }, state: { route: 'products', id: 'new' } });
  expect(saved.id).toMatch(/^[0-9a-f-]{36}$/);
  const productPage = await web.page('/shop/rocket-skates');
  contains(productPage, 'Fast wheels');
  contains(productPage, 'Very <strong>fast</strong>');
  contains(productPage, 'Price: <strong>19.5</strong>');
  lacks(productPage, '>SKU</dt>');
  lacks(productPage.split('Live Edit')[0], '<dl');
  contains(productPage, 'data-cms-taskbar');
  contains(productPage, 'A pixel');
  contains(await web.page('/shop'), 'Rocket skates');
  contains(await web.page('/tag/intro'), 'Hello, World!');
  const links = await web.page('/dashboard/tools/links');
  contains(links, 'Orphaned entries');
  lacks(links, 'Not allowed to read');

  const visitor = browserless(origin, routeIds, diagnostics);
  contains(await visitor.page('/auth/register'), 'Registration is closed');
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { siteTitle: 'Rocket News', usersCanRegister: true, verifyEmail: false } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  contains(await visitor.page('/'), 'Rocket News');
  lacks(await visitor.page('/auth/register'), 'Registration is closed');
  const registered = await visitor.action('auth/register/index.ts', 'register', [{ name: 'Bob', email: 'bob@example.com', password: 'another password' }]);
  expect(registered._cossack_redirect).toBe('/dashboard');
  lacks(await visitor.page('/dashboard'), 'href="/dashboard/content/posts"');
  contains(await web.page('/dashboard/users'), 'bob@example.com');

  const newUser = 'dashboard/users/new/index.ts';
  contains(await web.page('/dashboard/users/new'), '<legend');
  expect((await web.action(newUser, 'create', [{ name: 'Eve', email: 'eve@example.com', password: 'eve password 1', roleIds: ['editor'], invite: false }]))._cossack_redirect).toBe('/dashboard/users');
  contains(await web.page('/dashboard/users?role=Editor'), 'eve@example.com');
  await web.action('dashboard/roles/new/index.ts', 'create', [{ name: 'User manager', permissions: ['cms:dashboard', 'cms:users'] }]);
  await web.action(newUser, 'create', [{ name: 'Max', email: 'max@example.com', password: 'max password 1', roleIds: ['user-manager'], invite: false }]);
  const manager = browserless(origin, routeIds, diagnostics);
  expect((await manager.request('/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'max@example.com', password: 'max password 1' }) })).status).toBe(200);
  const managerForm = await manager.page('/dashboard/users/new');
  lacks(managerForm, '<legend');
  contains(managerForm, 'The new user gets the default role');
  await manager.action(newUser, 'create', [{ name: 'Mallory', email: 'mallory@example.com', password: 'mallory password', roleIds: ['admin'], invite: false }]);
  lacks(await web.page('/dashboard/users?role=Administrator'), 'mallory@example.com');
  contains(await web.page('/dashboard/users?role=Subscriber'), 'mallory@example.com');
  expect((await manager.request('/dashboard/roles')).headers.get('location')).toBe('/dashboard');
  lacks(await manager.page('/dashboard'), 'href="/dashboard/roles"');
  const adaId = /href="\/dashboard\/users\/([0-9a-f-]{36})"/.exec(await web.page('/dashboard/users?search=ada%40example.com'))?.[1];
  expect(adaId).toBeTruthy();
  contains(await manager.page(`/dashboard/users/${adaId}`), 'Only an administrator can change this account.');
  const takeover = await manager.action('dashboard/users/[id]/index.ts', 'applyPasswordChange', [{ password: 'taken over!', current: '', confirm: 'taken over!' }], { params: { id: adaId }, state: { userDetail: { id: adaId, name: 'Ada', email: 'ada@example.com', avatar: null, createdAt: new Date().toISOString(), roles: [] } } }).catch(error => error);
  expect(String(takeover?.message ?? JSON.stringify(takeover))).toContain('Only an administrator');

  const home = await web.action(editor, 'save', [{ title: 'Home', slug: '', status: 'draft', publishedAt: '', content: [{ _id: 'rt', type: 'core/richtext', data: { text: doc(paragraph(text('Welcome home'))) } }], excerpt: '', featuredImage: '', parent: '', menuOrder: '0' }, 'publish', 0],
    { params: { collection: 'pages', id: 'new' }, state: { route: 'pages', id: 'new' } });
  const homeId = home.id;
  const team = await web.action(editor, 'save', [{ title: 'Team', slug: '', status: 'draft', publishedAt: '', content: [{ _id: 'rt', type: 'core/richtext', data: { text: doc(paragraph(text('Our team'))) } }], excerpt: '', featuredImage: '', parent: homeId, menuOrder: '1' }, 'publish', 0],
    { params: { collection: 'pages', id: 'new' }, state: { route: 'pages', id: 'new' } });
  const teamId = team.id;
  contains(await visitor.page('/home/team'), 'Our team');
  const moved = await fetch(origin + '/team', { redirect: 'manual' });
  expect(moved.status).toBe(301);
  expect(moved.headers.get('location')).toBe('/home/team');
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { reading: { showOnFront: 'page', pageOnFront: homeId } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const front = await visitor.page('/');
  contains(front, 'Welcome home');
  contains(front, 'data-cms-taskbar');
  lacks(await browserless(origin, routeIds, diagnostics).page('/'), 'data-cms-taskbar');
  expect(await web.page('/')).toMatch(/href="?\/\?edit/);
  contains(await web.page('/?edit'), 'data-site-editing');
  contains(front, '<a href="/" class=cms-nav-link aria-current=page>Home</a>');
  expect((await fetch(origin + '/missing-page')).status).toBe(404);
  expect((await fetch(origin + '/api/missing')).status).toBe(404);

  contains(await web.page('/dashboard'), 'href="/dashboard/appearance"');
  const themes = await web.page('/dashboard/appearance');
  contains(themes, 'Cossack Default');
  const covers = [...themes.matchAll(/<img src="?([^"\s>]+)/g)].map(match => match[1]).filter(src => src.startsWith('data:image/svg+xml') || /\.svg$/.test(src));
  expect(covers.length, 'theme logo and cover').toBeGreaterThanOrEqual(2);
  for (const src of covers.filter(entry => entry.startsWith('/'))) {
    const response = await fetch(origin + src);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/svg+xml');
  }
  const plugins = await web.page('/dashboard/plugins');
  expect(plugins).toMatch(/data-plugin="?default-theme/);
  contains(plugins, 'Manage in Appearance');
  const customize = 'dashboard/(cms)/appearance/customize/index.ts';
  const customized = await web.action(customize, 'save', [{ accent: 'rose', width: 'wide', fontFamily: 'serif', baseSize: 'large', headingWeight: 'semibold' }, [], [], ''], { state: { theme: { name: 'default-theme', label: 'Cossack Default' } } });
  expect(customized.error).toBe('');
  const themed = await visitor.page('/');
  contains(themed, 'class=cms-site-logo');
  contains(themed, `© ${new Date().getFullYear()}`);
  contains(themed, 'href="/feed"');
  contains(themed, '--primary: oklch(0.586');
  expect(themed).toMatch(/<style data-theme-typography[^>]*>[^<]*html\s*\{\s*font-size:\s*18px;?\s*\}[^<]*font-weight:\s*600/);
  contains(themed, 'Georgia');
  contains(themed, 'role=search');
  expect((await visitor.request('/dashboard/appearance')).headers.get('location')).toBe('/dashboard');

  const promo = await web.action(editor, 'save', [{ title: 'Promo', content: [{ _id: 'card', type: 'core/card', data: { title: 'Try it free', text: 'Start today.', url: '/signup', linkLabel: 'Sign up' } }], synced: true, starter: [] }, 'update', 0],
    { params: { collection: 'patterns', id: 'new' }, state: { route: 'patterns', id: 'new' } });
  expect(promo.id).toBeTruthy();
  contains(await web.page('/dashboard/field-groups'), 'Menu item details');
  const created2 = await web.action('dashboard/(cms)/appearance/menus/index.ts', 'create', ['Main menu']);
  expect(created2._cossack_redirect).toMatch(/^\/dashboard\/appearance\/menus\/[0-9a-f-]{36}$/);
  const menuId = created2._cossack_redirect.split('/').at(-1);
  const menuEditor = 'dashboard/(cms)/appearance/menus/[id]/index.ts';
  const rows = [
    { id: 'home', kind: 'entry', label: '', collection: 'pages', entry: homeId, depth: 0 },
    { id: 'team', kind: 'entry', label: 'Meet the team', collection: 'pages', entry: teamId, depth: 1 },
    { id: 'news', kind: 'term', label: '', taxonomy: 'categories', term: news.id, depth: 0 },
    { id: 'docs', kind: 'link', label: 'Docs', url: 'https://example.com/docs', newTab: true, depth: 0 },
    { id: 'products', kind: 'link', label: 'Products', url: '/products', description: 'Everything we make', panel: promo.id, depth: 0 },
    { id: 'byteam', kind: 'heading', label: 'By team', depth: 1 },
    { id: 'sales', kind: 'link', label: 'Sales', url: '/sales', description: 'Close deals faster', depth: 2 },
  ];
  const savedMenu = await web.action(menuEditor, 'save', ['Main menu', rows, 1, ['primary']], { params: { id: menuId }, state: { id: menuId } });
  expect(savedMenu.error).toBe('');
  expect(savedMenu.revision).toBe(2);
  const stale = await web.action(menuEditor, 'save', ['Main menu', rows.slice(0, 1), 1, ['primary']], { params: { id: menuId }, state: { id: menuId } });
  expect(stale.error).toContain('changed since');
  const menuSite = visible(await visitor.page('/posts'));
  contains(menuSite, 'href="/home/team"');
  contains(menuSite, 'Meet the team');
  contains(menuSite, 'href="/category/news"');
  contains(menuSite, 'href="https://example.com/docs"');
  contains(menuSite, 'class=cms-mega-box');
  contains(menuSite, 'cms-mega-heading');
  contains(menuSite, 'By team');
  contains(menuSite, 'Close deals faster');
  contains(menuSite, 'Try it free');
  contains(menuSite, 'href="/sales"');
  const menuApi = await (await fetch(origin + '/api/cms/menus/primary')).json();
  expect(menuApi.items.map(item => [item.label, item.url, item.children.map(child => child.url)])).toEqual([
    ['Home', '/', ['/home/team']], ['News', '/category/news', []], ['Docs', 'https://example.com/docs', []], ['Products', '/products', [null]],
  ]);
  expect(menuApi.items[3]).toMatchObject({ kind: 'link', description: 'Everything we make', fields: {}, children: [{ kind: 'heading', url: null, children: [{ url: '/sales', description: 'Close deals faster' }] }] });
  expect(menuApi.items[3].panel.map(block => block.type)).toEqual(['core/card']);
  contains(await web.page('/dashboard/appearance/menus'), 'Main menu');

  const apiList = await (await fetch(origin + '/api/cms/content/posts')).json();
  expect(apiList.items.map(item => item.title)).toEqual(['Hello, World!']);
  expect(apiList.items[0].content[0]).toMatchObject({ type: 'core/richtext', data: { text: { type: 'doc' } } });
  expect(apiList.items[0].url).toBe('/posts/hello-world');
  const apiEntry = await (await fetch(origin + '/api/cms/content/posts/hello-world?format=html')).json();
  expect(apiEntry.item.html.content).toContain('<strong>post</strong>');
  expect(apiEntry.item.html.content).toContain('&lt;script&gt;');
  expect((await (await fetch(origin + '/api/cms/content/posts?term=categories:news')).json()).total).toBe(1);
  expect((await fetch(origin + '/api/cms/content/nothing')).status).toBe(404);

  expect((await web.action(SETTINGS, 'saveAll', [{ document: null, languages: null, permalinks: { postsAtRoot: true, postsBase: 'posts', withCategory: false, bases: [{ name: 'categories', path: 'category' }, { name: 'tags', path: 'tag' }] }, groups: {} }]))._cossack_return.error).toBe('');
  contains(await visitor.page('/hello-world'), 'zeppelin');
  await vi.waitFor(async () => {
    const oldPost = await fetch(origin + '/posts/hello-world', { redirect: 'manual' });
    expect([oldPost.status, oldPost.headers.get('location')]).toEqual([301, '/hello-world']);
  }, { timeout: 10_000, interval: 200 });
  const blogPage = await web.action(editor, 'save', [{ title: 'Blog', slug: '', status: 'draft', publishedAt: '', content: [], excerpt: '', featuredImage: '', parent: '', menuOrder: '5' }, 'publish', 0],
    { params: { collection: 'pages', id: 'new' }, state: { route: 'pages', id: 'new' } });
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { reading: { pageForPosts: blogPage.id } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  contains(await visitor.page('/blog'), 'Hello, World!');
  contains(await visitor.page('/blog'), 'href="/hello-world"');
  const reserved = await web.action(editor, 'save', [{ title: 'Search', slug: '', excerpt: '', content: [], status: 'draft', publishedAt: '', sticky: false, featuredImage: '', categories: [], tags: [] }, 'publish', 0],
    { params: { collection: 'posts', id: 'new' }, state: { route: 'posts', id: 'new' } });
  contains(await web.page(`/dashboard/content/posts/${reserved.id}`), '/search-2');
  expect((await web.action(SETTINGS, 'saveAll', [{ document: null, languages: null, permalinks: { postsAtRoot: false, postsBase: 'posts', withCategory: false, bases: [{ name: 'categories', path: 'category' }, { name: 'tags', path: 'tag' }] }, groups: {} }]))._cossack_return.error).toBe('');
  contains(await visitor.page('/posts/hello-world'), 'zeppelin');

  for (const pathname of ['/dashboard/settings', `/dashboard/media/${image.id}`,
    `/dashboard/terms/categories/${news.id}`, '/dashboard/terms/tags', '/dashboard/taxonomies', '/dashboard/taxonomies/categories', '/dashboard/blocks', '/dashboard/collections',
    '/dashboard/collections/posts', '/dashboard/collections/products', '/dashboard/tools/schema', '/dashboard/plugins', '/dashboard/content/pages', '/dashboard/content/products',
    '/dashboard/content/products/new', '/dashboard/profile', '/dashboard/sessions', '/dashboard/users/new', '/dashboard/roles/new', '/dashboard/appearance', '/dashboard/appearance/customize',
    '/dashboard/appearance/menus', `/dashboard/appearance/menus/${menuId}`]) await web.page(pathname);
  const general = await web.page('/dashboard/settings');
  contains(general, 'Anyone can register');
  contains(general, 'data-subnav');
  contains(await web.page('/dashboard/blocks'), 'core/paragraph');
  for (const group of ['general', 'writing', 'reading', 'media', 'permalinks']) {
    expect(general).toMatch(new RegExp(`data-settings-menu-group="?${group}(?:"|\\s|>)`));
    expect(general).toMatch(new RegExp(`data-settings-section="?${group}(?:"|\\s|>)`));
  }
  contains(general, 'aria-label="Edit settings JSON"');
  expect((await web.request('/dashboard/settings')).status).toBe(200);
  expect((await web.request('/dashboard/media/new')).headers.get('location')).toBe('/dashboard/media?upload=1');
  expect((await visitor.request('/dashboard/media')).headers.get('location')).toBe('/dashboard');
  expect((await visitor.request('/dashboard/collections')).headers.get('location')).toBe('/dashboard');
  await visitor.page('/dashboard/profile');

  let overview = '';
  await expect.poll(async () => /data-testid="?outbox"?[^>]*>0</.test(overview = await web.page('/dashboard')), { timeout: 15_000 })
    .toBe(true).catch(error => { throw new Error(`${error.message}\n${overview.slice(overview.indexOf('<main'), overview.indexOf('<main') + 1500)}\n${diagnostics()}`); });

  const session = await fetch(origin + '/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'ada@example.com', password: 'long password' }) });
  expect(session.status).toBe(200);
  expect(session.headers.getSetCookie().some(cookie => cookie.startsWith('session_id='))).toBe(true);
  contains(await web.page('/dashboard/tools/export'), 'data-database-file');
  const file = await web.request('/api/cms/site-export?format=romedb');
  expect(file.status, await file.clone().text().then(text => text.slice(0, 500))).toBe(200);
  expect(file.headers.get('content-disposition')).toMatch(/^attachment; filename="main-\d{4}-\d{2}-\d{2}\.romedb"$/);
  const bytes = Buffer.from(await file.arrayBuffer());
  expect(bytes.length).toBe(Number(file.headers.get('content-length')));
  expect(bytes.includes('ada@example.com')).toBe(true);
  expect(web.jar.get('session_id')).toMatch(/^[0-9a-f]{64}$/);
  expect(bytes.includes(web.jar.get('session_id'))).toBe(false);
  await web.action('dashboard/users/new/index.ts', 'create', [{ name: 'Bea', email: 'bea@example.com', password: 'long password', roleIds: ['admin'], invite: false }]);
  const admin = browserless(origin, routeIds, diagnostics);
  await admin.action('auth/login/index.ts', 'login', [{ email: 'bea@example.com', password: 'long password' }]);
  lacks(await admin.page('/dashboard/tools/export'), 'data-database-file');
  expect((await admin.request('/api/cms/site-export?format=romedb')).status).toBe(403);
  const exported = await admin.request('/api/cms/site-export');
  expect(exported.status).toBe(200);
  const siteExport = await exported.text();
  expect((await web.action('dashboard/layout.ts', 'doLogout', [], { page: 'dashboard/index.ts' }))._cossack_redirect).toBe('/auth/login');
  expect((await web.request('/dashboard')).headers.get('location')).toBe('/auth/login');
  return siteExport;
}

async function takeOver(origin, routeIds, diagnostics, siteExport) {
  const web = browserless(origin, routeIds, diagnostics);
  contains(await web.page('/auth/setup'), 'Set up your site');
  const imported = await web.request('/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-cms-setup-code': 'setup-code-for-tests' }, body: siteExport });
  expect(imported.status, await imported.clone().text()).toBe(200);
  expect(await imported.json()).toEqual({ next: '/auth/setup' });
  expect((await web.request('/auth/login')).headers.get('location')).toBe('/auth/setup');
  const page = await web.page('/auth/setup');
  contains(page, 'Take over this site');
  lacks(page, 'Your site is set up');
  expect((await web.post('/auth/setup', { code: 'setup-code-for-tests', email: 'nobody@example.com', password: 'a new password' })).headers.get('location')).toBe('/auth/setup');
  expect((await web.post('/auth/setup', { code: 'setup-code-for-tests', email: 'ada@example.com', password: 'a new password' })).headers.get('location')).toBe('/dashboard');
  contains(await web.page('/dashboard'), 'ada@example.com');
  const fresh = browserless(origin, routeIds, diagnostics);
  contains(await fresh.page('/auth/setup'), 'Your site is set up');
  expect((await fresh.request('/auth/login')).status).toBe(200);
  const again = await fresh.request('/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-cms-setup-code': 'setup-code-for-tests' }, body: siteExport });
  expect(again.status).toBe(400);
  await fresh.action('auth/login/index.ts', 'login', [{ email: 'ada@example.com', password: 'a new password' }]);
  contains(await fresh.page('/dashboard'), 'ada@example.com');
}

describe.skipIf(!liveRomeDBTests())('generated CMS application', () => {
  it('sets up, manages content and collections, and serves the site on Node', async () => {
    const root = await project('node', ['cms'], {}, process.env.CMS_KEEP ? [] : undefined);
    const templates = JSON.parse((await cossack(root, ['check', 'templates', '--json'])).stdout);
    expect(templates.data, JSON.stringify(templates.diagnostics, null, 2)).toMatchObject({ errors: 0, warnings: 0 });
    await cossack(root, ['config', '--generate']);
    await typecheck(root, 'cms application');
    await vite(root, []);
    await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
    const read = async directory => {
      let text = '';
      for (const entry of await fs.readdir(directory, { withFileTypes: true, recursive: true })) {
        if (entry.isFile() && entry.name.endsWith('.js')) text += await fs.readFile(path.join(entry.parentPath, entry.name), 'utf8');
      }
      return text;
    };
    const client = await read(clientRoot(root));
    for (const secret of ['INSERT INTO cms_', 'ROMEDB_TOKEN', 'password_hash', 'S3Client']) expect(client).not.toContain(secret);
    expect(client).toContain('ProseMirror-hideselection');
    expect(await read(path.join(root, 'dist/server'))).not.toContain('ProseMirror-hideselection');
    const routeIds = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
    expect(await fs.readFile(path.join(root, '.env'), 'utf8')).toMatch(/^ROMEDB_URL=storage\/romedb\/app\.romedb$/m);
    const environment = { APP_SECRET: 'generated-cms-test-secret-0123456789abcdef', ROMEDB_URL: path.join(root, 'storage/romedb/app.romedb'), ROMEDB_TOKEN: '', CMS_SETUP_CODE: 'setup-code-for-tests',
      ROMEDB_PENDING_DIR: path.join(root, '.cossack/romedb-pending'), MEDIA_DIR: path.join(root, 'storage/media') };
    const server = await productionServer(root, environment);
    let siteExport;
    try { siteExport = await exercise(server.origin, routeIds, () => server.diagnostics()); }
    finally { await server.close(); }
    const second = await productionServer(root, { ...environment, ROMEDB_URL: path.join(root, 'storage/romedb/moved.romedb'), ROMEDB_PENDING_DIR: path.join(root, '.cossack/romedb-pending-moved') });
    try { await takeOver(second.origin, routeIds, () => second.diagnostics(), siteExport); }
    finally { await second.close(); }
    expect((await fs.stat(path.join(root, 'storage/romedb/app.romedb'))).mode & 0o777).toBe(0o600);
  }, 400_000);

  it('edits posts and builds a collection in the browser', async () => {
    const root = await project('node', ['cms']);
    await vite(root, []);
    await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
    const database = await startRomeDBService();
    const server = await productionServer(root, { APP_SECRET: 'generated-cms-test-secret-0123456789abcdef', ROMEDB_URL: database.url, ROMEDB_TOKEN: database.token,
      CMS_SETUP_CODE: 'setup-code-for-tests', ROMEDB_PENDING_DIR: path.join(root, '.cossack/romedb-pending'), MEDIA_DIR: path.join(root, 'storage/media') });
    let browser;
    try {
      const web = browserless(server.origin, JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId);
      await web.post('/auth/setup', { code: 'setup-code-for-tests', siteTitle: 'Browser Site', name: 'Ada', email: 'ada@example.com', password: 'long password' });
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext();
      await context.addCookies([...web.jar].map(([name, value]) => ({ name, value, url: server.origin })));
      const page = await context.newPage();
      // Playwright intercepts the file chooser only after the first listener. Add it early.
      page.on('filechooser', () => {});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const ready = () => page.waitForFunction(() => window.__cossackReady === true);

      await page.goto(server.origin + '/dashboard/content/posts/new');
      await ready();
      await page.getByPlaceholder('Add title').fill('Browser post: first try');
      await browserExpect(page.getByText('/posts/browser-post-first-try')).toBeVisible();
      const surface = page.locator('[data-block-tree-item] .ProseMirror').first();
      await surface.click();
      await page.keyboard.type('Some ');
      await page.getByRole('button', { name: 'Bold', exact: true }).click();
      await page.keyboard.type('bold');
      await page.getByRole('button', { name: 'Bold', exact: true }).click();
      await page.keyboard.type(' words');
      await browserExpect(surface.locator('strong')).toHaveText('bold');
      await page.getByLabel('Status', { exact: true }).selectOption('published');
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      await page.waitForURL(/\/dashboard\/content\/posts\/[0-9a-f-]{36}$/);
      await browserExpect(page.getByRole('status').filter({ hasText: 'Published.' }).first()).toBeVisible();
      const postEditor = page.url();
      await browserExpect(page.locator('[data-block-tree-item] .ProseMirror strong').first()).toHaveText('bold');
      const editorTabs = page.getByRole('tablist', { name: 'Editor view' });
      const editTab = editorTabs.getByRole('tab', { name: 'Edit', exact: true });
      const jsonTab = editorTabs.getByRole('tab', { name: 'JSON', exact: true });
      const tabsBounds = await editorTabs.boundingBox(), jsonBounds = await jsonTab.boundingBox();
      expect(Math.abs(tabsBounds.x + tabsBounds.width - jsonBounds.x - jsonBounds.width)).toBeLessThan(8);
      expect(jsonBounds.x - (await editTab.boundingBox()).x).toBeGreaterThan(100);
      const titleInput = page.getByPlaceholder('Add title');
      await titleInput.fill('Unsaved title');
      await browserExpect(page.locator('[data-block-tree-item] .rich-text-surface[data-collab="on"]').first()).toBeVisible({ timeout: 20_000 });
      const richTextNode = await surface.elementHandle();
      await editTab.focus();
      await page.keyboard.press('End');
      await browserExpect(jsonTab).toBeFocused();
      await browserExpect(jsonTab).toHaveAttribute('aria-selected', 'true');
      await browserExpect(page.getByRole('tabpanel', { name: 'JSON', exact: true })).toBeVisible();
      await page.keyboard.press('Home');
      await browserExpect(editTab).toHaveAttribute('aria-selected', 'true');
      await browserExpect(titleInput).toHaveValue('Unsaved title');
      expect(await richTextNode.evaluate(node => node.isConnected)).toBe(true);
      await browserExpect(surface.locator('strong')).toHaveText('bold');
      await titleInput.fill('Browser post: first try');
      await page.getByRole('button', { name: 'Update', exact: true }).click();
      await browserExpect(page.getByRole('status').filter({ hasText: 'Saved.' }).first()).toBeVisible();
      await page.goto(server.origin + '/posts/browser-post-first-try');
      await browserExpect(page.getByRole('heading', { name: 'Browser post: first try' })).toBeVisible();
      await browserExpect(page.locator('article .cms-prose strong')).toHaveText('bold');

      const late = await context.newPage();
      let refuseSockets = true;
      await late.routeWebSocket(/.*/, socket => { if (refuseSockets) socket.close(); else socket.connectToServer(); });
      await late.goto(postEditor);
      await late.waitForFunction(() => window.__cossackReady === true);
      const lateSurface = late.locator('[data-block-tree-item] .rich-text-surface[data-collab="off"] .ProseMirror').first();
      await browserExpect(lateSurface).toBeVisible({ timeout: 20_000 });
      await lateSurface.click();
      await late.keyboard.press('End');
      await late.keyboard.type(' typed early');
      await browserExpect(lateSurface).toContainText('typed early');
      refuseSockets = false;
      await browserExpect(late.locator('[data-block-tree-item] .rich-text-surface[data-collab="on"]').first()).toBeVisible({ timeout: 30_000 });
      await browserExpect(late.locator('[data-block-tree-item] .rich-text-surface .ProseMirror').first()).toContainText('typed early');
      await browserExpect(late.getByText('was not kept')).toHaveCount(0);
      const peer = await context.newPage();
      await peer.goto(postEditor);
      await peer.waitForFunction(() => window.__cossackReady === true);
      await browserExpect(peer.locator('[data-block-tree-item] .rich-text-surface[data-collab="on"] .ProseMirror').first()).toContainText('typed early', { timeout: 20_000 });
      await peer.close();
      await late.close();

      await page.goto(server.origin + '/dashboard/content/posts');
      await ready();
      const exportJson = page.getByRole('link', { name: 'Export JSON', exact: true });
      await browserExpect(exportJson.locator('svg')).toHaveCount(1);
      expect(await exportJson.innerText()).toBe('');
      const downloadPromise = page.waitForEvent('download');
      await exportJson.click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/\.json$/);
      const exported = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
      expect(exported.items.some(entry => entry.title === 'Browser post: first try')).toBe(true);
      const importJson = page.getByRole('button', { name: 'Import JSON', exact: true });
      await browserExpect(importJson.locator('svg')).toHaveCount(1);
      expect(await importJson.innerText()).toBe('');
      await importJson.focus();
      const chooserPromise = page.waitForEvent('filechooser');
      await page.keyboard.press('Enter');
      await (await chooserPromise).setFiles({ name: 'posts.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
      await browserExpect(page.getByRole('status').filter({ hasText: '0 created, 1 updated' }).first()).toBeVisible();
      await browserExpect(importJson).toBeEnabled();

      await page.goto(server.origin + '/dashboard/profile');
      await ready();
      await page.locator('#avatar').setInputFiles({ name: 'me.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64') });
      await browserExpect(page.getByRole('status').filter({ hasText: 'Picture updated.' }).first()).toBeVisible();
      await browserExpect(page.locator('main img[src^="/media/"]').first()).toBeAttached();
      await page.reload();
      await browserExpect(page.locator('main img[src^="/media/"]').first()).toBeAttached();

      const pageIds = {};
      for (const title of ['About', 'Team']) {
        pageIds[title] = (await web.action('dashboard/(cms)/content/[collection]/[id]/index.ts', 'save', [{ title, slug: '', status: 'draft', publishedAt: '', content: [], excerpt: '', featuredImage: '', parent: '', menuOrder: '0' }, 'publish', 0],
          { params: { collection: 'pages', id: 'new' }, state: { route: 'pages', id: 'new' } })).id;
      }
      await page.goto(server.origin + '/dashboard/appearance/menus');
      await ready();
      await page.getByLabel('Menu name').fill('Main');
      await page.getByRole('button', { name: 'Create menu' }).click();
      await page.waitForURL(/\/dashboard\/appearance\/menus\/[0-9a-f-]{36}$/);
      await ready();
      const pagesBox = page.locator('details', { has: page.locator('summary', { hasText: 'Pages' }) });
      await pagesBox.getByLabel('About').check();
      await pagesBox.getByLabel('Team').check();
      await pagesBox.getByRole('button', { name: 'Add to menu' }).click();
      const teamRow = page.locator('li[data-menu-item]', { hasText: 'Team' });
      await browserExpect(teamRow).toHaveAttribute('data-depth', '0');
      const handle = teamRow.locator('[data-handle]');
      const box = await handle.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 2, { steps: 4 });
      await page.mouse.move(box.x + box.width / 2 + 44, box.y + box.height / 2 + 2, { steps: 4 });
      await page.mouse.up();
      await browserExpect(teamRow).toHaveAttribute('data-depth', '1');
      await handle.focus();
      await page.keyboard.press('ArrowLeft');
      await browserExpect(teamRow).toHaveAttribute('data-depth', '0');
      await page.keyboard.press('ArrowRight');
      await browserExpect(teamRow).toHaveAttribute('data-depth', '1');
      await page.getByLabel('Primary menu').check();
      await page.getByRole('button', { name: 'Save menu' }).first().click();
      await browserExpect(page.getByRole('status').filter({ hasText: 'Menu saved.' }).first()).toBeVisible();
      await page.goto(server.origin + '/posts');
      const primary = page.locator('nav[aria-label="Primary"]');
      await browserExpect(primary.locator('li li a', { hasText: 'Team' }).first()).toHaveAttribute('href', '/team');
      const aboutItem = primary.locator('.cms-nav-list > .cms-nav-item', { hasText: 'About' });
      const dropdown = aboutItem.locator('.cms-nav-sub');
      await aboutItem.locator('> a').hover();
      await browserExpect(dropdown).toBeVisible();
      await dropdown.locator('a', { hasText: 'Team' }).click();
      await page.waitForURL(server.origin + '/team');
      await browserExpect(dropdown).toBeHidden();
      expect(await page.evaluate(() => !!document.activeElement?.closest('nav'))).toBe(false);
      await page.mouse.move(10, 400);
      await aboutItem.locator('> a').hover();
      await browserExpect(dropdown).toBeVisible();

      expect((await web.action(SETTINGS, 'saveAll', [{ document: { reading: { showOnFront: 'page', pageOnFront: pageIds.About } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
      await page.goto(server.origin + '/');
      await ready();
      const taskbar = page.getByRole('navigation', { name: 'Site taskbar' });
      await browserExpect(taskbar.getByRole('link', { name: 'Edit', exact: true })).toHaveAttribute('href', `/dashboard/content/pages/${pageIds.About}`);
      await browserExpect(taskbar.getByRole('button', { name: 'SEO', exact: true }).locator('svg')).toHaveCount(1);
      await taskbar.getByRole('link', { name: 'Live Edit', exact: true }).click();
      const editing = page.getByRole('region', { name: 'Editing' });
      await browserExpect(editing.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
      await browserExpect(taskbar).toBeVisible();
      await browserExpect(taskbar.getByRole('link', { name: 'Live Edit', exact: true })).toBeHidden();
      expect(new URL(page.url()).search).toBe('?edit');
      await editing.getByRole('button', { name: 'Exit', exact: true }).click();
      await browserExpect(taskbar.getByRole('link', { name: 'Live Edit', exact: true })).toBeVisible();
      expect(new URL(page.url()).search).toBe('');

      await page.goto(server.origin + '/dashboard/appearance/dashboard-menu');
      await ready();
      const menuRows = page.locator('[data-menu-row]');
      const firstMenuRow = await menuRows.first().getAttribute('data-menu-row');
      const secondMenuRow = await menuRows.nth(1).getAttribute('data-menu-row');
      await menuRows.first().locator('[data-handle]').focus();
      await page.keyboard.press('ArrowDown');
      await browserExpect(menuRows.nth(1)).toHaveAttribute('data-menu-row', firstMenuRow);
      const grip = await menuRows.first().locator('[data-handle]').boundingBox();
      const third = await menuRows.nth(2).boundingBox();
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2, third.y + third.height - 2, { steps: 8 });
      await browserExpect(page.locator('ol[aria-label="Dashboard menu items"] + div')).toHaveCount(1);
      await page.mouse.up();
      await browserExpect(menuRows.nth(2)).toHaveAttribute('data-menu-row', secondMenuRow);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await browserExpect(page.getByText('Dashboard menu saved')).toBeVisible();
      const editorOrder = await menuRows.evaluateAll(rows => rows.map(row => `module:${row.dataset.menuRow}`));
      await page.reload();
      await ready();
      const sidebarOrder = await page.locator('[data-sidebar-value^="module:"]').evaluateAll(items => items.map(item => item.dataset.sidebarValue).filter(value => !value.includes(':/')));
      expect(sidebarOrder).toEqual(editorOrder);
      expect(editorOrder[2]).toBe(`module:${secondMenuRow}`);
      await page.getByRole('button', { name: 'Reset to default', exact: true }).click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await browserExpect(page.getByText('Dashboard menu saved')).toBeVisible();

      await page.goto(server.origin + '/dashboard/content/pages');
      await ready();
      await browserExpect(page.locator('tr[data-entry]')).toHaveCount(2);
      await browserExpect(page.getByRole('columnheader', { name: 'Slug' })).toBeVisible();
      await page.getByRole('button', { name: 'Screen options' }).click();
      const screenOptions = page.locator('#screen-options');
      await screenOptions.getByLabel('Slug').uncheck();
      await screenOptions.getByLabel('Number of items per page').fill('1');
      await screenOptions.getByRole('button', { name: 'Apply' }).click();
      await browserExpect(screenOptions).toBeHidden();
      await browserExpect(page.locator('tr[data-entry]')).toHaveCount(1);
      await browserExpect(page.getByRole('columnheader', { name: 'Slug' })).toHaveCount(0);
      await page.reload();
      await ready();
      await browserExpect(page.locator('tr[data-entry]')).toHaveCount(1);
      await browserExpect(page.getByRole('columnheader', { name: 'Slug' })).toHaveCount(0);

      await page.goto(server.origin + '/dashboard/collections/new');
      await ready();
      await page.getByLabel('Plural name').fill('Events');
      await page.getByLabel('Singular name').fill('Event');
      await page.getByRole('button', { name: 'Create collection' }).click();
      await page.waitForURL(/\/dashboard\/collections\/events/);
      await ready();
      await browserExpect(page.getByLabel('Content')).toBeChecked();
      await page.getByRole('link', { name: 'New field group' }).click();
      await page.waitForURL(/\/dashboard\/field-groups\/new\?collection=events$/);
      await ready();
      await page.getByLabel('Title').fill('Event details');
      await page.getByRole('button', { name: 'Create field group' }).click();
      await page.waitForURL(/\/dashboard\/field-groups\/event-details/);
      await ready();
      await browserExpect(page.getByRole('checkbox', { name: 'Events', exact: true })).toBeChecked();
      await page.getByRole('button', { name: 'Add block', exact: true }).first().click();
      const picker = page.getByRole('dialog', { name: 'Blocks' });
      await picker.getByLabel('Search blocks').fill('text');
      await picker.getByRole('button', { name: 'Single line', exact: true }).click();
      const venue = page.getByRole('region', { name: 'Single line 1' });
      const panel = page.getByRole('dialog', { name: 'Single line' });
      await browserExpect(panel.getByLabel('Label *')).toBeFocused();
      await panel.getByLabel('Label *').fill('Venue');
      await panel.getByRole('button', { name: 'Done' }).click();
      await browserExpect(venue.locator('code', { hasText: 'venue' })).toBeVisible();
      await page.getByRole('button', { name: 'Save field group' }).click();
      await browserExpect(page.getByRole('status').filter({ hasText: 'Field group saved.' }).first()).toBeVisible();
      await page.goto(server.origin + '/dashboard/collections/events');
      await ready();
      await page.getByLabel('Plural name').fill('Events revised');
      const collectionGeneral = page.getByRole('tab', { name: 'General', exact: true });
      await collectionGeneral.focus();
      await page.keyboard.press('ArrowRight');
      await browserExpect(page.getByRole('tab', { name: 'Search engines' })).toBeFocused();
      await browserExpect(page.getByRole('tabpanel', { name: 'Search engines' })).toBeVisible();
      expect(new URL(page.url()).searchParams.get('tab')).toBe('seo');
      const collectionIndicator = page.locator('#collection-list > .cs-tabs__indicator');
      await browserExpect.poll(() => collectionIndicator.evaluate(el => parseFloat(el.style.width))).toBeGreaterThan(0);
      await page.keyboard.press('ArrowLeft');
      await browserExpect(collectionGeneral).toHaveAttribute('aria-selected', 'true');
      await browserExpect(page.getByLabel('Plural name')).toHaveValue('Events revised');
      await page.getByLabel('Plural name').fill('Events');
      await browserExpect(page.locator('li[data-group="event-details"]')).toBeVisible();
      await page.getByRole('button', { name: 'Save collection' }).click();
      await browserExpect(page.getByRole('status').filter({ hasText: 'Collection saved.' }).first()).toBeVisible();
      await browserExpect(page.locator('li[data-group="event-details"]')).toBeVisible();
      await page.goto(server.origin + '/dashboard/content/events/new');
      await browserExpect(page.getByLabel('Venue')).toBeVisible();

      await page.goto(server.origin + '/dashboard');
      await ready();
      await browserExpect(page.locator('a[data-status="network"]')).toHaveCount(0);
      await page.goto(server.origin + '/dashboard/settings#settings-network');
      await ready();
      await page.getByLabel('Run a network of sites').check();
      await browserExpect(page.getByLabel('Network name')).toBeVisible();
      await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Save changes' }).click()]);
      await ready();
      await browserExpect(page.getByLabel('Run a network of sites')).toBeChecked();
      await page.goto(server.origin + '/dashboard');
      await ready();
      await page.locator('a[data-status="network"]').click();
      await page.waitForURL(/\/dashboard\/network$/);
      await browserExpect(page.locator('main h1')).toHaveText('Network');
      await page.locator('main').getByRole('link', { name: 'Plugins', exact: true }).click();
      await page.waitForURL(/\/dashboard\/network\/plugins$/);
      await browserExpect(page.locator('main h1')).toHaveText('Network plugins');
      await page.goto(server.origin + '/dashboard/network/sites');
      await ready();
      await browserExpect(page.locator('tr[data-site="main"]')).toContainText('main site');
      await page.goto(server.origin + '/dashboard/network/users');
      await ready();
      await page.locator('tr[data-account]').first().getByRole('link', { name: 'Edit' }).click();
      await page.waitForURL(/\/dashboard\/network\/users\/[0-9a-f-]{36}$/);
      await browserExpect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await browser?.close();
      await server.close();
      await database.stop();
    }
  }, 400_000);

  it('runs the same CMS on Cloudflare Workers with R2 media and Durable Object pending writes', async () => {
    const root = await project('cloudflare', ['cms']);
    const database = await startRomeDBService();
    try {
      await vite(root, []);
      await typecheck(root, 'Workers CMS');
      const { env, exports } = builtWorker(root);
      expect(exports.CmsPages).toEqual({ type: 'worker', cache: { enabled: true } });
      expect(env.ROMEDB_PENDING).toMatchObject({ type: 'durable-object', exportName: 'RomeDBPendingWrites' });
      expect(env.MEDIA).toMatchObject({ type: 'r2' });
      const { createTestServer, textBindings } = await import('./fixtures/test-server.js');
      const envOverrides = textBindings({ APP_SECRET: 'generated-cms-test-secret-0123456789abcdef', ROMEDB_URL: database.url, ROMEDB_TOKEN: database.token, CMS_SETUP_CODE: 'setup-code-for-tests' });
      const routeIds = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
      const runtime = createTestServer({ workers: [{ projectDir: root, envOverrides }] });
      try {
        const { url } = await runtime.listen();
        await exercise(new URL(url).origin, routeIds, () => '');
      } finally { await runtime.close(); }
    } finally { await database.stop(); }
  }, 400_000);

  it('starts romedb serve for a loopback ROMEDB_URL in Workers development', async () => {
    const root = await project('cloudflare', ['cms']);
    const devVars = await fs.readFile(path.join(root, '.dev.vars'), 'utf8');
    expect(devVars).toMatch(/^ROMEDB_URL=http:\/\/127\.0\.0\.1:4321$/m);
    expect(devVars).not.toMatch(/^ROMEDB_TOKEN=/m);
    const port = await freePort();
    const devPort = await freePort();
    const vars = devVars.replace(/^ROMEDB_URL=.*$/m, `ROMEDB_URL=http://127.0.0.1:${port}`);
    await fs.writeFile(path.join(root, '.dev.vars'), vars);
    const config = path.join(root, 'cloudflare.config.ts');
    await fs.writeFile(config, (await fs.readFile(config, 'utf8')).replace('http://localhost:5173', `http://127.0.0.1:${devPort}`));
    const code = /^CMS_SETUP_CODE=(.*)$/m.exec(devVars)[1];
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { createServer } from 'vite';
      const server = await createServer({ root: process.cwd(), server: { port: ${devPort}, strictPort: true, host: '127.0.0.1' } });
      await server.listen();
      console.log('CMS_DEV_ORIGIN=http://127.0.0.1:' + server.httpServer.address().port);
      process.on('message', async message => { if (message === 'STOP') { await server.close(); process.exit(0); } });
    `], { cwd: root, env: { ...process.env, ROMEDB_BIN: findRomeDBBinary(), NODE_ENV: 'development', VITEST: '' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const exited = new Promise(resolve => child.once('exit', resolve));
    let sitesOrigin;
    try {
      await expect.poll(() => {
        if (child.exitCode !== null) throw new Error(output);
        return /CMS_DEV_ORIGIN=(\S+)/.exec(output)?.[1];
      }, { timeout: 60_000 }).toBeTruthy();
      const origin = /CMS_DEV_ORIGIN=(\S+)/.exec(output)[1];
      expect(output).toContain(`started romedb serve for storage/romedb/app.romedb at http://127.0.0.1:${port}`);
      const routeIds = JSON.parse((await cossack(root, ['routes', '--json', '--full'])).stdout).data.manifest.filePathToId;
      const web = browserless(origin, routeIds, () => output);
      contains(await web.page('/auth/setup'), 'Set up your site');
      const setup = await web.post('/auth/setup', { code, siteTitle: 'Workers Dev', name: 'Ada', email: 'ada@example.com', password: 'long password' });
      expect(setup.headers.get('location'), await setup.text()).toBe('/dashboard');
      await fs.access(path.join(root, 'storage/romedb/token'));
      expect((await web.request('/dashboard/network')).headers.get('location')).toBe('/dashboard');
      const network = { enabled: true, name: 'Dev network', subdomainSuffix: '', defaultTheme: '', defaultPlugins: [], defaultLanguage: '', siteExports: 'request', siteRegistration: false };
      expect((await web.action(SETTINGS, 'saveAll', [{ document: null, languages: null, permalinks: null, network, groups: {} }]))._cossack_return.error).toBe('');
      if (servesDirectories()) {
        sitesOrigin = /started romedb serve --directory storage\/romedb\/sites for added sites at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
        expect(sitesOrigin, output).toBeTruthy();
        contains(await web.page('/dashboard/network/sites/new'), 'Add site');
        const added = await web.post('/dashboard/network/sites/new', { name: 'Blog', host: 'blog.localhost', admin: '', starter: 'on' });
        expect(added.status, await added.text()).toBe(302);
        expect(added.headers.get('location')).toBe('/dashboard/network/sites/blog');
        contains(await web.page('/dashboard/network/sites/blog'), 'Blog is ready.');
        contains(await web.page('/dashboard/network/sites'), 'blog.localhost');
        expect((await fs.readdir(path.join(root, 'storage/romedb/sites'))).filter(name => name.endsWith('.romedb'))).toHaveLength(1);
      }
      const account = await web.post('/dashboard/network/users/new', { name: 'Grace', email: 'grace@example.com', password: 'long password' });
      expect(account.status, await account.text()).toBe(302);
      const accountPage = account.headers.get('location');
      expect(accountPage).toMatch(/^\/dashboard\/network\/users\/[0-9a-f-]{36}$/);
      contains(await web.page(accountPage), 'Grace can sign in now.');
      if (servesDirectories()) {
        expect((await web.post(accountPage, { action: 'add-site', site: 'blog', role: 'author' })).status).toBe(302);
        contains(await web.page(accountPage), 'Grace is a member now.');
        contains(await web.page('/dashboard/network/sites/blog'), 'grace@example.com');
        const blogOrigin = `http://blog.localhost:${devPort}`;
        const blogAdmin = browserless(blogOrigin, routeIds, () => output, { connect: '127.0.0.1' });
        contains(await blogAdmin.page('/auth/login'), 'data-network-sign-in');
        const auto = new URL((await blogAdmin.request('/dashboard')).headers.get('location'));
        expect(auto.toString()).toMatch(new RegExp(`^${origin}/auth/tenant/redirect\\?host=blog\\.localhost&state=[0-9a-f]{32}&next=%2Fdashboard&auto=1$`));
        const issued = await web.request(auto.pathname + auto.search);
        expect(issued.status, await issued.clone().text()).toBe(302);
        const autoBack = new URL(issued.headers.get('location'));
        expect(`${autoBack.origin}${autoBack.pathname}`).toBe(`${blogOrigin}/auth/tenant/callback`);
        expect((await blogAdmin.request(autoBack.pathname + autoBack.search)).headers.get('location')).toBe('/dashboard');
        expect((await blogAdmin.request('/dashboard')).status).toBe(200);
        const stranger = browserless(blogOrigin, routeIds, () => output, { connect: '127.0.0.1' });
        const strangerAuto = new URL((await stranger.request('/dashboard')).headers.get('location'));
        expect(strangerAuto.searchParams.get('auto')).toBe('1');
        const strangerOnNetwork = browserless(origin, routeIds, () => output, { connect: '127.0.0.1' });
        expect((await strangerOnNetwork.request(strangerAuto.pathname + strangerAuto.search)).headers.get('location')).toBe(`${blogOrigin}/auth/login`);
        expect((await stranger.request('/dashboard')).headers.get('location')).toBe('/auth/login');
        const toNetwork = new URL((await blogAdmin.request('/auth/tenant/start?next=/dashboard')).headers.get('location'));
        expect(toNetwork.toString()).toMatch(new RegExp(`^${origin}/auth/tenant/redirect\\?host=blog\\.localhost&state=[0-9a-f]{32}&next=%2Fdashboard$`));
        const back = new URL((await web.request(toNetwork.pathname + toNetwork.search)).headers.get('location'));
        expect(back.origin).toBe(blogOrigin);
        const elsewhere = browserless(blogOrigin, routeIds, () => output, { connect: '127.0.0.1' });
        expect((await elsewhere.request(back.pathname + back.search)).status).toBe(400);
        expect((await blogAdmin.request(back.pathname + back.search)).headers.get('location')).toBe('/dashboard');
        await blogAdmin.action('dashboard/users/new/index.ts', 'create', [{ name: 'Thanh', email: 'thanh@example.com', password: 'long password', roleIds: ['author'], invite: false }]);
        const blogUsers = await blogAdmin.page('/dashboard/users');
        contains(blogUsers, 'thanh@example.com');
        contains(blogUsers, 'Network account');
        lacks(await web.page('/dashboard/network/users'), 'thanh@example.com');
        contains(await web.page('/dashboard/network/sites/blog'), 'Site account');
        const reader = browserless(blogOrigin, routeIds, () => output, { connect: '127.0.0.1' });
        await reader.action('auth/login/index.ts', 'login', [{ email: 'thanh@example.com', password: 'long password' }]);
        contains(await reader.page('/dashboard'), 'thanh@example.com');
        const outsider = browserless(blogOrigin, routeIds, () => output, { connect: '127.0.0.1' });
        expect(JSON.stringify(await outsider.action('auth/login/index.ts', 'login', [{ email: 'grace@example.com', password: 'long password' }]))).toContain('Invalid credentials');
        expect((await outsider.request('/dashboard')).status).toBe(302);
        await blogAdmin.action('dashboard/users/new/index.ts', 'create', [{ name: 'Lan', email: 'lan@example.com', password: 'long password', roleIds: ['admin'], invite: false }]);
        const siteAdmin = browserless(blogOrigin, routeIds, () => output, { connect: '127.0.0.1' });
        await siteAdmin.action('auth/login/index.ts', 'login', [{ email: 'lan@example.com', password: 'long password' }]);
        const grace = accountPage.split('/').pop();
        contains(await siteAdmin.page(`/dashboard/users/${grace}`), 'data-locked-profile');
        await expect(siteAdmin.action('dashboard/users/[id]/index.ts', 'applyPasswordChange', [{ password: 'taken over', current: '', confirm: 'taken over' }], { params: { id: grace } })).rejects.toThrow(/network account/i);
        const security = await blogAdmin.page('/dashboard/profile/security');
        contains(security, 'data-passkeys-elsewhere');
        contains(security, `${origin}/dashboard/profile/security`);
        await expect(blogAdmin.action('dashboard/profile/security/index.ts', 'passkeyOptions', [])).rejects.toThrow(/passkeys on Dev network/);
        lacks(await siteAdmin.page('/dashboard/profile/security'), 'data-passkeys-elsewhere');
        const thanh = /data-member="?([0-9a-f-]{36})"?(?:(?!data-member)[\s\S])*?thanh@example\.com/.exec(await web.page('/dashboard/network/sites/blog'))[1];
        expect((await web.post('/dashboard/network/sites/blog', { action: 'convert-member', account: thanh, to: 'network' })).status).toBe(302);
        contains(await web.page('/dashboard/network/sites/blog'), 'Thanh has a network account now.');
        contains(await web.page('/dashboard/network/users'), 'thanh@example.com');
        expect((await reader.request('/dashboard')).status).toBe(302);
        const moved = browserless(blogOrigin, routeIds, () => output, { connect: '127.0.0.1' });
        expect(JSON.stringify(await moved.action('auth/login/index.ts', 'login', [{ email: 'thanh@example.com', password: 'long password' }]))).toContain('Invalid credentials');
        expect((await web.post('/dashboard/network/sites/blog', { action: 'convert-member', account: thanh, to: 'site' })).status).toBe(302);
        lacks(await web.page('/dashboard/network/users'), 'thanh@example.com');
        await moved.action('auth/login/index.ts', 'login', [{ email: 'thanh@example.com', password: 'long password' }]);
        contains(await moved.page('/dashboard'), 'thanh@example.com');
      }
      contains(await web.page('/dashboard/network/users'), 'grace@example.com');
      expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { favicon: '/network-icon.svg' } }, languages: null, permalinks: null, network: null, groups: {} }]))._cossack_return.error).toBe('');
      const icons = [...(await web.page('/dashboard/network/sites')).matchAll(/<img src="?([^"\s>]+)"?[^>]*data-site-icon/g)].map(match => match[1]);
      expect(icons).toEqual(Array(servesDirectories() ? 2 : 1).fill(`${origin}/network-icon.svg`));
      contains(await web.page('/dashboard/tools/export'), 'Download export');
      const own = await web.request('/api/cms/site-export');
      expect(own.status).toBe(200);
      expect(own.headers.get('content-disposition')).toMatch(/^attachment; filename="main-\d{4}-\d{2}-\d{2}\.json"$/);
      const exported = await own.json();
      expect(exported).toMatchObject({ format: 'cossack-site-export', version: 1, site: { id: 'main', name: 'Workers Dev' } });
      expect(exported.tables.map(table => table.name)).toContain('cms_settings');
      expect(exported.tables.map(table => table.name)).not.toContain('tenant_members');
      expect(exported.tables.map(table => table.name)).not.toContain('sessions');
      if (servesDirectories()) {
        const blogExport = await (await web.request('/api/cms/network/sites/blog/export')).json();
        expect(blogExport.site).toEqual({ id: 'blog', name: 'Blog', host: 'blog.localhost' });
        expect(blogExport.tables.find(table => table.name === 'r__cms__posts').rows.length).toBeGreaterThan(0);
        contains(await web.page('/dashboard/network/sites/blog'), 'Download export');
      }
      expect(await web.page('/dashboard/network')).toMatch(new RegExp(`Active sites</p>\\s*<a href="/dashboard/network/sites"[^>]*>\\s*${servesDirectories() ? 2 : 1}\\s*<`));
      if (servesDirectories()) {
        expect((await web.post('/dashboard/network/sites/new', { name: 'Copy', host: 'copy.localhost', admin: '' })).status).toBe(302);
        contains(await web.page('/dashboard/network/sites/copy'), 'data-site-import');
        const blogExport = await (await web.request('/api/cms/network/sites/blog/export')).text();
        const imported = await web.request('/dashboard/network/sites/copy', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: blogExport });
        expect(imported.status, await imported.clone().text()).toBe(200);
        expect(await imported.json()).toEqual({ next: '/dashboard/network/sites/copy' });
        const copyPage = await web.page('/dashboard/network/sites/copy');
        contains(copyPage, 'Imported Blog');
        contains(copyPage, 'thanh@example.com');
        lacks(copyPage, 'data-site-import');
        contains(await browserless(`http://copy.localhost:${devPort}`, routeIds, () => output, { connect: '127.0.0.1' }).page('/'), 'Hello World!');
        expect((await web.action(SETTINGS, 'saveAll', [{ document: null, languages: null, permalinks: null, network: { ...network, siteRegistration: true }, groups: {} }]))._cossack_return.error).toBe('');
        const registration = await web.page('/auth/register-site');
        contains(registration, 'data-signed-in-as');
        lacks(registration, 'new-password');
        const registered = await web.action('auth/register-site/index.ts', 'register', [{ siteName: 'Shop', subdomain: 'shop', name: '', email: '', password: '' }]);
        expect(registered._cossack_redirect, JSON.stringify(registered)).toMatch(/^http:\/\/shop\.[^/]+\/auth\/tenant\/start\?next=%2Fdashboard$/);
        contains(await web.page('/dashboard/network/sites/shop'), 'ada@example.com');
        contains(await browserless(origin, routeIds, () => output, { connect: '127.0.0.1' }).page('/auth/register-site'), 'new-password');
      }
    } finally {
      if (child.connected) child.send('STOP'); else child.kill('SIGTERM');
      const kill = setTimeout(() => child.kill('SIGKILL'), 10_000);
      await exited;
      clearTimeout(kill);
    }
    await expect.poll(() => fetch(`http://127.0.0.1:${port}/v1/database`).then(() => 'answers', () => 'stopped'), { timeout: 10_000 }).toBe('stopped');
    if (sitesOrigin) await expect.poll(() => fetch(`${sitesOrigin}/v1/database`).then(() => 'answers', () => 'stopped'), { timeout: 10_000 }).toBe('stopped');
    expect(output).not.toContain('[Cossack] Nested');
  }, 400_000);
});

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}
