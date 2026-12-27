import { clientRoot, builtWorker } from './fixtures/cloudflare-project.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import sharp from 'sharp';
import { chromium, expect as browserExpect } from '@playwright/test';
import { cleanupRoots, productionServer, project, vite } from './fixtures/generated-app.js';
import { browserless, contains, lacks, visible } from './fixtures/cms-client.js';
import { liveRomeDBTests, startRomeDBService } from '../../romedb/src/testing.ts';
import { totpCode, totpStep } from '../../auth/src/two-factor.ts';

afterEach(cleanupRoots);

const doc = (...content) => ({ type: 'doc', content });
const paragraph = value => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });
const SETTINGS = 'dashboard/(cms)/settings/index.ts';
const EDITOR = 'dashboard/(cms)/content/[collection]/[id]/index.ts';
const SETUP = { code: 'setup-code-for-tests', siteTitle: 'Essentials', name: 'Ada', email: 'ada@example.com', password: 'long password', starter: 'on' };

async function receiver() {
  const deliveries = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => { deliveries.push({ headers: request.headers, body }); response.writeHead(204).end(); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/hook`, deliveries, close: () => new Promise(resolve => server.close(resolve)) };
}

async function cloudflareStub() {
  const purges = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      purges.push({ method: request.method, path: request.url, authorization: request.headers.authorization, body: body ? JSON.parse(body) : null });
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true, errors: [], result: { id: 'zone-1' } }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/client/v4`, purges, close: () => new Promise(resolve => server.close(resolve)) };
}

async function save(web, collection, values, id = 'new', rev = 0) {
  const result = await web.action(EDITOR, 'save', [values, 'update', rev], { params: { collection, id }, state: { route: collection, id } });
  if (id === 'new') {
    expect(typeof result.id === 'string' && result.id !== 'new' ? result.id : JSON.stringify(result)).toMatch(/^[0-9a-f-]{36}$/);
    return result.id;
  }
  expect(result.error, JSON.stringify(result.errors)).toBe('');
  return result;
}

const richText = (...content) => [{ _id: 'rt', type: 'core/richtext', data: { text: doc(...content) } }];
const post = (title, extra = {}) => ({ title, slug: '', excerpt: '', content: richText(paragraph(`${title} body`)), status: 'published', publishedAt: '', sticky: false, featuredImage: '', categories: [], tags: [], ...extra });

async function essentials(origin, routeIds, diagnostics, { runtime, cloudflare = null }) {
  const web = browserless(origin, routeIds, diagnostics);
  expect((await web.post('/auth/setup', SETUP)).headers.get('location')).toBe('/dashboard');
  const home = await web.request('/');
  expect([home.headers.get('x-content-type-options'), home.headers.get('x-frame-options'), home.headers.get('referrer-policy')]).toEqual(['nosniff', 'SAMEORIGIN', 'strict-origin-when-cross-origin']);
  const guess = () => fetch(`${origin}/api/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong password' }) });
  for (let i = 0; i < 5; i++) expect((await guess()).status).toBe(401);
  const lockedOut = await guess();
  expect(lockedOut.status).toBe(429);
  expect((await lockedOut.json()).error).toMatch(/Too many sign-in attempts/);
  if (runtime === 'node') contains(await web.page('/dashboard/tools/health'), 'No email sender');
  // Setup changes settings, so a second purge can wait for the next minute.
  expect(await web.page('/dashboard/tools/jobs')).toMatch(/Nothing is waiting\.|cache\.purge:main:\d+/);
  contains(await web.page('/dashboard/tools/activity'), 'data-testid=activity');
  contains(await web.page('/dashboard/calendar'), 'data-testid=calendar');
  contains(await web.page('/dashboard/tools/replace'), 'Find and replace');
  const atom = await web.request('/feed/atom');
  expect(atom.headers.get('content-type')).toContain('application/atom+xml');
  expect(await atom.text()).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
  const jsonFeed = await (await web.request('/feed/json')).json();
  expect(jsonFeed.version).toBe('https://jsonfeed.org/version/1.1');
  expect(jsonFeed.items.map(item => item.title)).toContain('Hello World!');
  expect((await web.request('/feed/nothing-here')).status).toBe(404);
  const tourPage = { title: 'Blocks tour', slug: 'blocks-tour', status: 'draft', publishedAt: '', excerpt: '', showInMenu: false, featuredImage: '', parent: '', menuOrder: '0', content: [
    { _id: 't', type: 'core/table', data: { rows: 'Name | Size\nAlpha | 1 MB\nBeta | 2 MB', header: true, caption: 'Two files' } },
    { _id: 'e', type: 'core/embed', data: { url: 'https://x.com/cossack/status/1234567890123456789', caption: 'A post' } },
    { _id: 'c', type: 'core/code', data: { code: 'const answer = 42; // why', language: 'ts' } },
    { _id: 'p', type: 'core/paragraph', data: { text: Array.from({ length: 420 }, () => 'word').join(' ') } },
  ] };
  const tourSaved = await web.action(EDITOR, 'save', [tourPage, 'publish', 0], { params: { collection: 'pages', id: 'new' }, state: { route: 'pages', id: 'new' } });
  expect(tourSaved.error).toBe('');
  const tour = await web.page('/blocks-tour');
  contains(tour, '<th scope=col>Name</th>');
  contains(tour, 'Two files');
  contains(tour, 'platform.twitter.com/embed/Tweet.html?id=1234567890123456789');
  contains(tour, '<span class="tok-k">const</span>');
  contains(tour, '2 min read');
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { reading: { notFoundPage: tourSaved.id } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const anonymous = () => browserless(origin, routeIds, diagnostics);
  const missing = await anonymous().request('/no-such-page-anywhere');
  expect(missing.status).toBe(404);
  const missingHtml = await missing.text();
  contains(missingHtml, 'Blocks tour');
  expect(missingHtml).toMatch(/<meta name=robots content=noindex/);
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { reading: { notFoundPage: '' } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { maintenance: 'soon' } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const held = await anonymous().request('/');
  expect([held.status, held.headers.get('retry-after')]).toEqual([503, '3600']);
  contains(await held.text(), 'Coming soon');
  expect((await web.request('/')).status).toBe(200);
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { maintenance: 'off' } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  expect((await anonymous().request('/')).status).toBe(200);
  const sorted = await (await web.request('/api/cms/content/pages?sort=title:asc&fields=title&perPage=50')).json();
  expect(sorted.items.length).toBeGreaterThan(1);
  expect(sorted.items.every(item => Object.keys(item).sort().join() === 'id,title,url')).toBe(true);
  expect(sorted.items.map(item => item.title)).toEqual([...sorted.items.map(item => item.title)].sort((a, b) => a.localeCompare(b)));
  const saveAnalytics = analytics => web.action(SETTINGS, 'saveAll', [{ document: { analytics }, languages: null, permalinks: null, groups: {} }]);
  expect((await saveAnalytics({ googleMeasurementId: 'UA-1234' }))._cossack_return.error).not.toBe('');
  expect((await saveAnalytics({ cloudflareToken: 'abc123', googleMeasurementId: 'G-TEST1234' }))._cossack_return.error).toBe('');
  const counted = await (await anonymous().request('/')).text();
  contains(counted, 'static.cloudflareinsights.com/beacon.min.js');
  contains(counted, 'gtag/js?id=G-TEST1234');
  lacks(await web.page('/'), 'G-TEST1234');
  expect((await saveAnalytics({ cloudflareToken: '', googleMeasurementId: '' }))._cossack_return.error).toBe('');
  contains(await web.page('/dashboard/tools/automations'), 'No automations yet');
  expect((await web.request('/api/cms/webhooks')).status).toBe(200);
  expect((await web.request('/api/cms/comments/queue')).status).toBe(200);
  if (runtime === 'node') contains(await web.page('/dashboard/tools/health'), 'No AI provider');
  contains(await web.page('/posts/hello-world'), 'This is your first post');
  contains(await web.page('/category/uncategorized'), 'Hello World!');
  const contactPage = await web.page('/contact');
  contains(contactPage, 'Send us a message');
  expect(contactPage).toMatch(/action="?\/api\/cms\/forms\/contact-form"?/);
  const untitled = await web.action(EDITOR, 'save', [post('   '), 'draft', 0], { params: { collection: 'posts', id: 'new' }, state: { route: 'posts', id: 'new' } });
  expect(untitled._cossack_redirect).toBeUndefined();
  expect(untitled.errors).toEqual({ title: 'is required.' });

  const visitorOf = () => browserless(origin, routeIds, diagnostics);
  const secretId = await save(web, 'posts', post('Members only', { password: 'open sesame', excerpt: 'For members' }));
  const locked = visitorOf();
  const lockedPage = await locked.page('/posts/members-only');
  contains(lockedPage, 'Members only');
  contains(lockedPage, 'password protected');
  lacks(lockedPage, 'Members only body');
  const wrongTry = await locked.post('/posts/members-only', { password: 'nope' });
  expect(wrongTry.headers.get('location')).toBe('/posts/members-only?password=wrong#password');
  contains(await locked.page('/posts/members-only?password=wrong'), 'not right');
  const right = await locked.post('/posts/members-only', { password: 'open sesame' });
  expect(right.headers.get('location')).toBe('/posts/members-only');
  expect(right.headers.get('set-cookie')).toMatch(new RegExp(`^cms_unlock_${secretId}=[0-9a-f]{64}; Path=/;`));
  contains(await locked.page('/posts/members-only'), 'Members only body');
  expect((await locked.request('/posts/members-only')).headers.get('cache-control')).toBe('private, no-store');
  expect((await visitorOf().request('/posts/members-only')).headers.get('cache-control')).toBe('private, no-store');
  contains(await web.page('/posts/members-only'), 'Members only body');
  const secretItem = (await (await fetch(`${origin}/api/cms/content/posts/${secretId}`)).json()).item;
  expect(secretItem).toMatchObject({ title: 'Members only', protected: true });
  expect(secretItem.password).toBeUndefined();
  expect(secretItem.content).toBeUndefined();
  expect(secretItem.excerpt).toBeUndefined();
  expect((await (await web.request(`/api/cms/content/posts/${secretId}`)).json()).item).toMatchObject({ password: 'open sesame', excerpt: 'For members' });
  lacks(await visitorOf().page('/search?q=sesame'), 'Members only');
  const searchHits = await (await fetch(`${origin}/api/cms/search?q=members+only+body`)).json();
  expect(searchHits.items.map(item => item.id)).not.toContain(secretId);
  const contentHits = await (await fetch(`${origin}/api/cms/content/posts?q=members+only+body`)).json();
  expect(contentHits.items.map(item => item.id)).not.toContain(secretId);
  expect((await (await web.request('/api/cms/content/posts?q=members+only+body')).json()).items.map(item => item.id)).toContain(secretId);
  lacks(await visitorOf().page('/'), 'For members');

  const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16);
  const scheduledId = await save(web, 'posts', post('Coming soon', { publishedAt: future }));
  contains(await web.page(`/dashboard/content/posts/${scheduledId}`), 'Update schedule');
  contains(await web.page('/dashboard/content/posts?status=scheduled'), 'Coming soon');
  expect((await fetch(`${origin}/posts/coming-soon`)).status).toBe(404);
  const pendingId = await save(web, 'posts', post('Needs review', { status: 'pending' }));
  contains(await web.page('/dashboard/content/posts?status=pending'), 'Needs review');
  contains(await web.page('/dashboard'), 'pending review');

  const forged = await web.action(EDITOR, 'loadJson', [], { params: { collection: 'posts', id: pendingId }, state: { route: 'pages', id: scheduledId } });
  expect(JSON.parse(forged.json).title).toBe('Needs review');
  expect(forged.route).toBe('posts');
  expect(forged.id).toBe(pendingId);

  const editorState = { route: 'posts', id: scheduledId };
  const linked = await web.action(EDITOR, 'createPreviewLink', [], { params: { collection: 'posts', id: scheduledId }, state: editorState });
  expect(linked.previewLink).toMatch(new RegExp(`/preview/posts/${scheduledId}\\?token=[A-Za-z0-9_-]{43}$`));
  const previewPath = linked.previewLink.slice(linked.previewLink.indexOf('/preview/'));
  const preview = await fetch(origin + previewPath);
  expect(preview.status).toBe(200);
  expect(preview.headers.get('x-robots-tag')).toBe('noindex');
  contains(visible(await preview.text()), 'Coming soon body');
  const token = new URL(linked.previewLink).searchParams.get('token');
  expect((await (await fetch(`${origin}/api/cms/content/posts/${scheduledId}?preview=${token}`)).json()).item.title).toBe('Coming soon');
  await web.action(EDITOR, 'revokePreviewLinks', [], { params: { collection: 'posts', id: scheduledId }, state: editorState });
  expect((await fetch(origin + previewPath)).status).toBe(404);

  const autosaved = await web.request(`/api/cms/content/posts/${pendingId}/autosave`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...post('Needs review, edited'), status: 'pending' }) });
  expect(autosaved.status).toBe(200);
  expect((await autosaved.json()).at).toEqual(expect.any(Number));
  expect((await web.request('/api/cms/content/posts/nope/autosave', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[]' })).status).toBe(400);
  lacks(await web.page(`/dashboard/content/posts/${pendingId}`), 'There is an autosave of this entry');
  expect((await web.request('/api/cms/content/posts/new/autosave', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(post('Started, not saved')) })).status).toBe(200);
  contains(await web.page('/dashboard/content/posts/new'), 'You have unsaved work from');
  const restored = await web.action(EDITOR, 'restoreAutosave', [], { params: { collection: 'posts', id: 'new' }, state: { ...editorState, id: 'new' } });
  expect(restored.values.title).toBe('Started, not saved');
  await web.action(EDITOR, 'dismissAutosave', [], { params: { collection: 'posts', id: 'new' }, state: { ...editorState, id: 'new' } });
  lacks(await web.page('/dashboard/content/posts/new'), 'You have unsaved work from');

  const draftId = await save(web, 'posts', post('Versioned', { status: 'draft', content: richText(paragraph('The quick brown fox')) }));
  await save(web, 'posts', post('Versioned', { status: 'draft', slug: 'versioned', content: richText(paragraph('The slow brown fox jumps')) }), draftId, 1);
  const compare = await web.page(`/dashboard/content/posts/${draftId}/revisions?from=1&to=2`);
  expect(compare).toMatch(/<del[^>]*>quick<\/del>/);
  expect(compare).toMatch(/<ins[^>]*>slow<\/ins>/);
  const back = await web.action(`${EDITOR.replace('/index.ts', '')}/revisions/index.ts`, 'restore', [1], { params: { collection: 'posts', id: draftId }, state: { route: 'posts', id: draftId, current: 2 } });
  expect(back._cossack_redirect).toBe(`/dashboard/content/posts/${draftId}?saved=1`);
  contains(JSON.stringify(await (await web.request(`/api/cms/content/posts/${draftId}`)).json()), 'The quick brown fox');

  const movingId = await save(web, 'posts', post('Moving day'));
  await save(web, 'posts', post('Moving day', { slug: 'moved-day' }), movingId, 1);
  const old = await fetch(`${origin}/posts/moving-day?ref=mail`, { redirect: 'manual' });
  expect(old.status).toBe(301);
  expect(old.headers.get('location')).toBe('/posts/moved-day?ref=mail');
  const tools = 'dashboard/(cms)/tools/redirects/index.ts';
  const form = (source, target, status, id = '') => ({ id, source, target, status, note: '' });
  expect((await web.action(tools, 'save', [form('/old-campaign', '', 410)])).error).toBe('');
  expect((await web.action(tools, 'save', [form('/docs/*', 'https://docs.example.com/*', 302)])).error).toBe('');
  expect((await fetch(`${origin}/old-campaign`, { redirect: 'manual' })).status).toBe(410);
  const docs = await fetch(`${origin}/docs/start/here`, { redirect: 'manual' });
  expect([docs.status, docs.headers.get('location')]).toEqual([302, 'https://docs.example.com/start/here']);
  contains(await web.page('/dashboard/tools/redirects'), '/posts/moving-day');

  const seoId = await save(web, 'posts', post('Search friendly', { summary: 'The short answer, up front.', seo: { title: 'A better title', description: 'For search results', image: null, canonical: '', noindex: false } }));
  const seoPage = await (await fetch(`${origin}/posts/search-friendly`)).text();
  expect(seoPage).toMatch(/<title[^>]*>A better title – Essentials<\/title>/);
  expect(seoPage).toMatch(/<meta name="?description"? content="?For search results/);
  expect(seoPage).toMatch(/<link rel="?canonical"? href="?https?:\/\/[^/"\s]+\/posts\/search-friendly/);
  expect(seoPage).toMatch(/<meta property="?og:type"? content="?article/);
  expect(seoPage).toMatch(/<meta property="?og:title"? content="?A better title/);
  expect(seoPage).toMatch(/<meta name="?robots"? content="?max-image-preview:large/);
  const jsonLd = JSON.parse(/<script type="?application\/ld\+json"?[^>]*>([^<]+)<\/script>/.exec(seoPage)[1]);
  const node = type => jsonLd['@graph'].find(entry => entry['@type'] === type);
  expect(node('BlogPosting')).toMatchObject({ headline: 'A better title', abstract: 'The short answer, up front.', author: { '@id': expect.stringContaining('/author/ada#person') }, publisher: { '@id': expect.stringContaining('#organization') } });
  expect(seoPage).toContain('The short answer, up front.');
  expect(node('Person')).toMatchObject({ name: 'Ada', url: expect.stringContaining('/author/ada') });
  expect(node('WebSite')).not.toHaveProperty('potentialAction');
  const authorPage = await (await fetch(`${origin}/author/ada`)).text();
  expect(authorPage).toContain('Search friendly');
  expect(JSON.parse(/<script type="?application\/ld\+json"?[^>]*>([^<]+)<\/script>/.exec(authorPage)[1])['@graph'].some(entry => entry['@type'] === 'ProfilePage')).toBe(true);
  await save(web, 'posts', post('Hidden one', { seo: { title: '', description: '', image: null, canonical: '', noindex: true } }));
  expect(await (await fetch(`${origin}/posts/hidden-one`)).text()).toMatch(/<meta name="?robots"? content="?noindex/);
  const index = await (await fetch(`${origin}/sitemap.xml`)).text();
  expect(index).toContain('/sitemaps/posts-1.xml');
  expect(index).toContain('/sitemaps/terms-categories.xml');
  const sitemap = await (await fetch(`${origin}/sitemaps/posts-1.xml`)).text();
  expect(sitemap).toContain('/posts/search-friendly</loc>');
  expect(sitemap).not.toContain('hidden-one');
  expect(sitemap).not.toContain('coming-soon');
  const robots = await (await fetch(`${origin}/robots.txt`)).text();
  expect(robots).toContain('Disallow: /dashboard/');
  expect(robots).toMatch(/Sitemap: https?:\/\/[^/\s]+\/sitemap\.xml/);
  expect(robots).not.toContain('GPTBot');
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { crawlers: { allowAiTraining: false, contentSignals: true } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const blocked = await (await fetch(`${origin}/robots.txt`)).text();
  expect(blocked).toMatch(/User-agent: GPTBot\n(?:User-agent: [^\n]+\n)*Disallow: \//);
  expect(blocked).toContain('Content-Signal: search=yes, ai-input=yes, ai-train=no');
  expect(blocked).not.toContain('User-agent: OAI-SearchBot');
  const llms = await (await fetch(`${origin}/llms.txt`)).text();
  expect(llms).toMatch(/^# Essentials\n/);
  expect(llms).toMatch(/- \[Search friendly\]\(https?:\/\/[^/\s)]+\/posts\/search-friendly\)/);
  expect(llms).toContain(': For search results');
  expect(llms).not.toContain('hidden-one');
  const markdown = await fetch(`${origin}/posts/search-friendly`, { headers: { accept: 'text/markdown' } });
  expect(markdown.headers.get('content-type')).toContain('text/markdown');
  const markdownText = await markdown.text();
  expect(markdownText).toMatch(/^---\ntitle: "Search friendly"\nurl: "[^"]+\/posts\/search-friendly"/);
  expect(markdownText).toContain('author: "Ada"');
  expect(markdownText).toContain('description: "For search results"');
  expect(markdownText).toContain('Search friendly body');
  expect((await fetch(`${origin}/posts/search-friendly?format=md`)).headers.get('content-type')).toContain('text/markdown');
  expect(seoPage).toMatch(/<link rel="?alternate"? type="?text\/markdown"?/);
  expect((await fetch(`${origin}/posts/search-friendly`)).headers.get('vary')).toContain('Accept');
  const hold = cloudflare ? 86400 : 300;
  const cachedPage = await fetch(`${origin}/posts/search-friendly`);
  expect(cachedPage.headers.get('cache-control')).toBe(`public, max-age=0, s-maxage=${hold}, stale-while-revalidate=60`);
  expect(cachedPage.headers.get('cache-tag')).toMatch(/^cms:main,cms:main:e:posts:[0-9a-f-]{36},cms:main:c:posts/);
  expect((await fetch(`${origin}/`)).headers.get('cache-tag')).toContain('cms:main:c:posts');
  expect((await fetch(`${origin}/feed`)).headers.get('cache-tag')).toBe(`cms:main,cms:main:c:posts${runtime === 'node' ? '' : ',cms:main:p:-feed'}`);
  expect((await fetch(`${origin}/nowhere-at-all`)).headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=60');
  const anonymousApi = await fetch(`${origin}/api/cms/content/posts`);
  expect(anonymousApi.headers.get('cache-control')).toBe('public, max-age=60');
  expect(anonymousApi.headers.get('vary') ?? '').toMatch(/X-Cossack-Site/i);
  expect(markdown.headers.get('cache-control')).toBe('private, no-store');
  expect((await fetch(`${origin}/posts/search-friendly?format=md`)).headers.get('cache-control')).toBe(`public, max-age=0, s-maxage=${hold}, stale-while-revalidate=60`);
  expect((await web.request('/posts/search-friendly')).headers.get('cache-control')).toBe('private, no-store');
  await fetch(`${origin}/posts/search-friendly`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)' } });
  await fetch(`${origin}/nowhere-to-be-found`);
  const healthHtml = await web.page('/dashboard/tools/health');
  contains(healthHtml, 'GPTBot');
  contains(healthHtml, '/nowhere-to-be-found');
  contains(await web.page('/dashboard/tools/links'), 'Orphaned entries');
  contains(await web.page('/dashboard/tools/seo?collection=posts'), 'For search results');
  void seoId;

  const photo = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#3366cc' } }).png().toBuffer();
  const upload = new FormData();
  upload.append('file', new Blob([photo], { type: 'image/png' }), 'photo.png');
  const uploaded = await (await web.request('/api/cms/media', { method: 'POST', body: upload })).json();
  const image = uploaded.files[0];
  const variant = await fetch(`${origin}${image.url}?w=640&v=1`, { headers: { accept: 'image/avif,image/webp,*/*' } });
  expect(variant.status).toBe(200);
  expect(variant.headers.get('vary')).toBe('Accept');
  const variantType = variant.headers.get('content-type');
  expect(variantType).toBe('image/avif');
  const resized = await sharp(Buffer.from(await variant.arrayBuffer())).metadata();
  expect(runtime === 'node' ? [resized.width, resized.height] : [resized.width]).toEqual(runtime === 'node' ? [640, 427] : [640]);
  await web.action('dashboard/(cms)/media/[id]/index.ts', 'saveEdits', [{ crop: { x: 400, y: 0, width: 800, height: 800 }, focus: { x: 0.5, y: 0.5 } }], { params: { id: image.id } });
  const square = await fetch(`${origin}${image.url}?w=320&v=2`, { headers: { accept: 'image/webp' } });
  expect(square.headers.get('content-type')).toBe('image/webp');
  if (runtime === 'node') expect(await sharp(Buffer.from(await square.arrayBuffer())).metadata()).toMatchObject({ width: 320, height: 320 });
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { favicon: image.url, appIcon: image.url } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const homeHead = await (await fetch(`${origin}/`)).text();
  expect(homeHead).toMatch(new RegExp(`<link rel="?icon"? href="?${image.url.replaceAll('.', '\\.')}"?`));
  expect(homeHead).toMatch(/rel="?apple-touch-icon"? sizes="?180x180"? href="?\/media\/[^"\s>]+\?w=180&(?:amp;)?h=180/);
  expect(homeHead).toMatch(/rel="?manifest"? href="?\/manifest\.webmanifest/);
  const manifest = await (await fetch(`${origin}/manifest.webmanifest`)).json();
  expect(manifest.name).toBe('Essentials');
  expect(manifest.icons.map(entry => entry.sizes)).toEqual(['192x192', '512x512']);
  expect(manifest.icons[0].src).toBe(`${image.url}?w=192&h=192`);
  expect((await fetch(`${origin}${manifest.icons[0].src}`)).status).toBe(200);
  const imaged = await save(web, 'posts', post('Pictured', { featuredImage: image.id }));
  void imaged;
  expect(await (await fetch(`${origin}/posts/pictured`)).text()).toMatch(/srcset="?[^"]*\?w=320&(?:amp;)?h=180&(?:amp;)?v=\d+ 320w/);

  const security = 'dashboard/profile/security/index.ts';
  const writer = (await web.action(security, 'addToken', ['Mobile app', 'write'])).newToken;
  const reader = (await web.action(security, 'addToken', ['Reader', 'read'])).newToken;
  expect(writer).toMatch(/^cms_/);
  const created = await fetch(`${origin}/api/cms/content/posts`, { method: 'POST', headers: { authorization: `Bearer ${writer}`, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'From the app', content: richText(paragraph('Written over the API')), status: 'published' }) });
  const createdBody = await created.json();
  expect(created.status, JSON.stringify(createdBody)).toBe(201);
  expect(createdBody.item).toMatchObject({ title: 'From the app', url: '/posts/from-the-app' });
  const patched = await fetch(`${origin}/api/cms/content/posts/${createdBody.item.id}`, { method: 'PATCH', headers: { authorization: `Bearer ${writer}`, 'content-type': 'application/json' },
    body: JSON.stringify({ rev: 1, title: 'From the app, edited' }) });
  expect((await patched.json()).item.rev).toBe(2);
  const stalePatch = await fetch(`${origin}/api/cms/content/posts/${createdBody.item.id}`, { method: 'PATCH', headers: { authorization: `Bearer ${writer}`, 'content-type': 'application/json' }, body: JSON.stringify({ rev: 1, title: 'x' }) });
  expect(stalePatch.status).toBe(409);
  expect((await fetch(`${origin}/api/cms/content/posts`, { method: 'POST', headers: { authorization: `Bearer ${reader}`, 'content-type': 'application/json' }, body: '{"title":"No"}' })).status).toBe(403);
  expect((await fetch(`${origin}/api/cms/content/posts/${pendingId}`, { headers: { authorization: `Bearer ${reader}` } })).status).toBe(200);
  expect((await fetch(`${origin}/api/cms/content/posts`, { method: 'POST', headers: { authorization: 'Bearer cms_nope.nope', 'content-type': 'application/json' }, body: '{}' })).status).toBe(401);
  expect((await fetch(`${origin}/api/cms/content/posts`, { method: 'POST', headers: { cookie: `session_id=${web.jar.get('session_id')}`, 'content-type': 'application/json', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, body: '{"title":"Forged"}' })).status).toBe(403);
  const deleted = await fetch(`${origin}/api/cms/content/posts/${createdBody.item.id}?rev=2`, { method: 'DELETE', headers: { authorization: `Bearer ${writer}` } });
  expect(deleted.status).toBe(204);

  const commentsOn = await save(web, 'posts', post('Discuss this'));
  const visitor = browserless(origin, routeIds, diagnostics);
  const commentForm = { collection: 'posts', entry: commentsOn, content: 'Great read!', authorName: 'Ann', authorEmail: 'ann@example.com', authorUrl: '', website: '' };
  const posted = await visitor.post('/api/cms/comments', commentForm);
  expect(posted.status).toBe(303);
  expect(posted.headers.get('location')).toBe('/posts/discuss-this?comment=held#comments');
  contains(await visitor.page('/posts/discuss-this?comment=held'), 'awaiting moderation');
  const moderation = await web.page('/dashboard/comments?status=pending');
  contains(moderation, 'Great read!');
  contains(await web.page('/dashboard'), 'Comments (1)');
  const commentId = /data-comment="?([0-9a-f-]{36})/.exec(moderation)[1];
  await web.action('dashboard/(cms)/comments/index.ts', 'moderate', [[commentId], 'approved']);
  contains(await visitor.page('/posts/discuss-this'), 'Great read!');
  if (runtime === 'workers') {
    expect((await visitor.post('/api/cms/comments', commentForm)).headers.get('location')).toContain('comment=too-fast');
    await new Promise(resolve => setTimeout(resolve, 15_500));
  }
  const spam = await visitor.post('/api/cms/comments', { ...commentForm, content: 'Bots fill this', website: 'https://spam.example' });
  expect(spam.headers.get('location')).toContain('comment=held');
  lacks(await visitor.page('/posts/discuss-this'), 'Bots fill this');
  contains(await web.page('/dashboard/comments?status=spam'), 'Bots fill this');
  const comments = await (await fetch(`${origin}/api/cms/comments?collection=posts&entry=${commentsOn}`)).json();
  expect(comments.items.map(item => item.content)).toEqual(['Great read!']);

  const patternId = await save(web, 'patterns', { title: 'Call to action', content: [{ _id: 'cta', type: 'core/paragraph', data: { text: 'Subscribe to our newsletter' } }], synced: true, starter: '' });
  await save(web, 'posts', post('With a pattern', { content: [...richText(paragraph('Intro')), { _id: 'p1', type: 'core/pattern', data: { pattern: patternId } }] }));
  contains(visible(await visitor.page('/posts/with-a-pattern')), 'Subscribe to our newsletter');
  await save(web, 'patterns', { title: 'Call to action', content: [{ _id: 'cta', type: 'core/paragraph', data: { text: 'Follow us everywhere' } }], synced: true, starter: '' }, patternId, 1);
  const updatedPattern = visible(await visitor.page('/posts/with-a-pattern'));
  contains(updatedPattern, 'Follow us everywhere');
  lacks(updatedPattern, 'Subscribe to our newsletter');
  expect(Object.values((await (await fetch(`${origin}/api/cms/content/posts/with-a-pattern`)).json()).patterns)).toEqual([expect.objectContaining({ title: 'Call to action' })]);
  const footerId = await save(web, 'patterns', { title: 'Footer note', content: [{ _id: 'fn', type: 'core/paragraph', data: { text: 'Written in Kyiv' } }], synced: true, starter: '' });
  await save(web, 'posts', post('Pattern by name', { content: [{ _id: 'named', type: 'core/paragraph', data: { text: 'Before {{ pattern call-to-action /}} after' } }, { _id: 'p2', type: 'core/pattern', data: { pattern: footerId } }] }));
  const named = visible(await visitor.page('/posts/pattern-by-name'));
  contains(named, 'Follow us everywhere');
  contains(named, 'Written in Kyiv');
  expect((await fetch(`${origin}/api/cms/content/patterns`)).status).toBe(401);

  expect((await web.action(SETTINGS, 'saveAll', [{ document: null, languages: { main: 'en', others: ['fr'] }, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const aboutId = await save(web, 'pages', { title: 'About us', slug: '', status: 'published', publishedAt: '', content: richText(paragraph('Who we are')), excerpt: '', featuredImage: '', parent: '', menuOrder: '0', locale: 'en' });
  const translated = await web.action(EDITOR, 'translate', ['fr'], { params: { collection: 'pages', id: aboutId }, state: { route: 'pages', id: aboutId } });
  const frenchId = translated._cossack_redirect.split('/').at(-1);
  await save(web, 'pages', { title: 'À propos', slug: 'a-propos', status: 'published', publishedAt: '', content: richText(paragraph('Qui sommes-nous')), excerpt: '', featuredImage: '', parent: '', menuOrder: '0' }, frenchId, 1);
  const french = await visitor.page('/fr/a-propos');
  contains(french, 'Qui sommes-nous');
  expect(french).toMatch(/<html[^>]*\slang="?fr"?/);
  expect(await visitor.page('/about-us')).toMatch(/<html[^>]*\slang="?en"?/);
  expect(french).toMatch(/<link rel="?alternate"? hreflang="?en"? href="?https?:\/\/[^/"\s]+\/about-us/);
  expect(french).toMatch(/<a href="?\/about-us"? hreflang="?en"? lang="?en"?/);
  const otherLanguage = await fetch(`${origin}/a-propos`, { redirect: 'manual' });
  expect([otherLanguage.status, otherLanguage.headers.get('location')]).toEqual([302, '/fr/a-propos']);
  const defaultCode = await fetch(`${origin}/en/about-us`, { redirect: 'manual' });
  expect([defaultCode.status, defaultCode.headers.get('location')]).toEqual([302, '/about-us']);
  expect((await fetch(`${origin}/fr`)).status).toBe(200);
  contains(await web.page('/dashboard/content/pages?lang=fr'), 'À propos');
  const englishList = await web.page('/dashboard/content/pages');
  contains(englishList, 'About us');
  lacks(englishList, 'À propos');
  contains(englishList, `/dashboard/content/pages/${frenchId}`);
  contains(await web.page('/dashboard/content/pages?lang=all'), 'À propos');
  const urls = mode => web.action(SETTINGS, 'saveAll', [{ document: null, languages: { main: 'en', others: ['fr'], urls: mode }, permalinks: null, groups: {} }]);
  expect((await urls('all'))._cossack_return.error).toBe('');
  contains(await visitor.page('/en/about-us'), 'Who we are');
  const unprefixed = await fetch(`${origin}/about-us`, { redirect: 'manual' });
  expect([unprefixed.status, unprefixed.headers.get('location')]).toEqual([302, '/en/about-us']);
  const root = await fetch(`${origin}/?page=1`, { redirect: 'manual' });
  expect([root.status, root.headers.get('location')]).toEqual([302, '/en?page=1']);
  expect(await visitor.page('/fr/a-propos')).toMatch(/hreflang="?en"? href="?https?:\/\/[^/"\s]+\/en\/about-us/);
  expect((await urls('hide-default'))._cossack_return.error).toBe('');
  const english = await fetch(`${origin}/en`, { redirect: 'manual' });
  expect([english.status, english.headers.get('location')]).toEqual([302, '/']);
  contains(await visitor.page('/about-us'), 'Who we are');
  expect((await web.action(SETTINGS, 'saveAll', [{ document: null, languages: { main: 'en', others: [] }, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');

  if (runtime === 'node') await webhooks(web);
  if (cloudflare) await purges(web, cloudflare);

  const setupApp = await web.action(security, 'beginSetup', []);
  const secret = setupApp.setup.secret;
  const confirmed = await web.action(security, 'finishSetup', [await totpCode(secret, totpStep(Date.now()))]);
  expect(confirmed.error).toBe('');
  expect(confirmed.recoveryCodes).toHaveLength(10);
  const fresh = browserless(origin, routeIds, diagnostics);
  const login = await fresh.action('auth/login/index.ts', 'login', [{ email: 'ada@example.com', password: 'long password' }]);
  expect(login._cossack_redirect).toBe('/auth/two-factor');
  expect(fresh.jar.has('session_id')).toBe(false);
  expect(fresh.jar.has('two_factor')).toBe(true);
  const wrong = await fresh.action('auth/two-factor/index.ts', 'verify', ['000000']);
  expect(wrong.error).toContain('tries left');
  const verified = await fresh.action('auth/two-factor/index.ts', 'verify', [confirmed.recoveryCodes[0]]);
  expect(verified._cossack_redirect).toBe('/dashboard/profile/security?recovered=1');
  expect(fresh.jar.has('session_id')).toBe(true);
  const json = await fetch(`${origin}/api/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'ada@example.com', password: 'long password' }) });
  expect([json.status, (await json.json()).twoFactorRequired]).toEqual([401, true]);
  const withCode = await fetch(`${origin}/api/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'ada@example.com', password: 'long password', code: confirmed.recoveryCodes[1] }) });
  expect(withCode.status).toBe(200);

  const editorUser = 'dashboard/users/new/index.ts';
  await web.action(editorUser, 'create', [{ name: 'Eve', email: 'eve@example.com', password: 'eve password 1', roleIds: ['editor'], invite: false }]);
  const eveUserId = (await (await web.request('/dashboard/users?search=eve')).text()).match(/\/dashboard\/users\/(?!new\b|registrations\b)([A-Za-z0-9_-]{8,})/)[1];
  const earlier = await web.action('dashboard/users/[id]/index.ts', 'addToken', ['Before the rule', 'write', 30], { params: { id: eveUserId } });
  expect(earlier.newToken).toMatch(/^cms_/);
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { requireTwoFactor: true } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const earlierUse = await fetch(`${origin}/api/cms/content/posts`, { headers: { authorization: `Bearer ${earlier.newToken}` } });
  expect(earlierUse.status).toBe(403);
  expect((await earlierUse.json()).code).toBe('CMS_SECOND_FACTOR_REQUIRED');
  const eve = browserless(origin, routeIds, diagnostics);
  await eve.action('auth/login/index.ts', 'login', [{ email: 'eve@example.com', password: 'eve password 1' }]);
  expect((await eve.request('/dashboard')).headers.get('location')).toBe('/dashboard/profile/security?required=1');
  contains(await eve.page('/dashboard/profile/security?required=1'), 'This site requires two-step sign-in');
  const skipped = await eve.action(security, 'addToken', ['Skip it', 'write', 30]);
  expect(skipped._cossack_return).toBe(false);
  expect(skipped.error).toMatch(/requires two-step sign-in/);
  expect((await eve.action(security, 'beginSetup', [])).setup.secret).toBeTruthy();
  await expect(eve.action(EDITOR, 'loadJson', [], { state: { route: 'posts', id: 'any' }, params: { collection: 'posts', id: 'any' } })).rejects.toThrow(/answered 403/);
  const eveApi = await eve.request('/api/cms/me/tokens', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ name: 'Skip it' }) });
  expect(eveApi.status).toBe(403);
  expect((await eveApi.json()).code).toBe('CMS_SECOND_FACTOR_REQUIRED');
  const evePost = await eve.post('/dashboard/plugins', { _row: 'grant:anything' });
  expect([evePost.status, evePost.headers.get('location')]).toEqual([303, '/dashboard/profile/security?required=1']);
  await expect(eve.action('dashboard/layout.ts', 'find', ['Needs'], { page: 'dashboard/profile/security/index.ts' })).rejects.toThrow(/answered 403/);
  const SITE_PAGE = '(site)/[...path]/index.ts';
  const liveId = await save(web, 'posts', post('Edited live'));
  const liveEdit = { state: { editable: { collection: 'posts', id: pendingId } }, params: { path: 'posts/edited-live' } };
  expect((await eve.action(SITE_PAGE, 'startEditing', [], liveEdit)).draft ?? null).toBeNull();
  expect((await eve.request('/api/cms/search?q=needs')).status).not.toBe(403);
  await save(web, 'posts', post('Staff only', { membersOnly: true }));
  expect(await eve.page('/posts/staff-only')).not.toContain('Staff only body');
  const eveTool = await fetch(`${origin}/api/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ email: 'eve@example.com', password: 'eve password 1' }) });
  expect(eveTool.status).toBe(200);
  const toolCookie = eveTool.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ');
  expect((await fetch(`${origin}/api/cms/me/tokens`, { headers: { cookie: toolCookie } })).status).toBe(403);
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { requireTwoFactor: false } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const opened = await eve.action(SITE_PAGE, 'startEditing', [], liveEdit);
  expect(opened.draft).toBeTruthy();
  expect(opened.editable).toMatchObject({ collection: 'posts', id: liveId });
  contains(await eve.page('/posts/staff-only'), 'Staff only body');
  expect((await fetch(`${origin}/api/cms/content/posts`, { headers: { authorization: `Bearer ${earlier.newToken}` } })).status).toBe(200);
  await web.action('dashboard/users/[id]/index.ts', 'deleteToken', [earlier.tokens.find(entry => entry.name === 'Before the rule').id], { params: { id: eveUserId } });

  await web.action(editorUser, 'create', [{ name: 'Finn', email: 'finn@example.com', password: 'finn password 1', roleIds: ['editor'], invite: false }]);
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { requireTwoFactor: true } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  const finnLeaving = browserless(origin, routeIds, diagnostics);
  await finnLeaving.action('auth/login/index.ts', 'login', [{ email: 'finn@example.com', password: 'finn password 1' }]);
  const signedOut = await finnLeaving.action('dashboard/layout.ts', 'doLogout', [], { page: 'dashboard/profile/security/index.ts' });
  expect(signedOut._cossack_redirect).toBe('/auth/login');
  expect((await finnLeaving.request('/dashboard')).headers.get('location')).toBe('/auth/login');
  const finnOther = browserless(origin, routeIds, diagnostics);
  await finnOther.action('auth/login/index.ts', 'login', [{ email: 'finn@example.com', password: 'finn password 1' }]);
  const finn = browserless(origin, routeIds, diagnostics);
  await finn.action('auth/login/index.ts', 'login', [{ email: 'finn@example.com', password: 'finn password 1' }]);
  const finnSetup = await finn.action(security, 'beginSetup', []);
  const finnConfirmed = await finn.action(security, 'finishSetup', [await totpCode(finnSetup.setup.secret, totpStep(Date.now()))]);
  expect(finnConfirmed.error).toBe('');
  expect((await finn.request('/dashboard')).status).toBe(200);
  expect((await finnOther.request('/dashboard')).headers.get('location')).toBe('/dashboard/profile/security?required=1');
  const finnAgain = browserless(origin, routeIds, diagnostics);
  expect((await finnAgain.action('auth/login/index.ts', 'login', [{ email: 'finn@example.com', password: 'finn password 1' }]))._cossack_redirect).toMatch(/^\/auth\/two-factor/);
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { general: { requireTwoFactor: false } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');

  const adaId = (await (await fetch(`${origin}/api/cms/me`, { headers: { authorization: `Bearer ${writer}` } })).json()).user.id;
  const moved = await fetch(`${origin}/api/cms/users/${adaId}`, { method: 'PATCH', headers: { authorization: `Bearer ${writer}`, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'taken@example.com' }) });
  expect(moved.status).toBe(403);
  const adaDetail = { id: adaId, name: 'Ada', email: 'taken@example.com', avatar: '' };
  const userScreen0 = 'dashboard/users/[id]/index.ts';
  const unconfirmed = await web.action(userScreen0, 'save', [{ name: 'Ada', email: adaDetail.email, avatar: '', currentPassword: '', roleIds: [] }], { params: { id: adaId }, state: { userDetail: adaDetail } }).catch(error => ({ error: String(error) }));
  expect(JSON.stringify(unconfirmed)).toMatch(/current password to change your email/);

  const eveId = (await (await web.request('/dashboard/users?search=eve')).text()).match(/\/dashboard\/users\/(?!new\b|registrations\b)([A-Za-z0-9_-]{8,})/)[1];
  const userScreen = 'dashboard/users/[id]/index.ts';
  const issued = await web.action(userScreen, 'addToken', ['Eve build', 'read', 30], { params: { id: eveId } });
  expect(issued._cossack_return).toBe(true);
  expect(issued.newToken).toMatch(/^cms_/);
  expect(issued.tokens.map(entry => entry.name)).toEqual(['Eve build']);
  expect(issued.tokens[0].expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000);
  expect((await fetch(`${origin}/api/cms/content/posts/${pendingId}`, { headers: { authorization: `Bearer ${issued.newToken}` } })).status).toBe(200);
  const revoked = await web.action(userScreen, 'deleteToken', [issued.tokens[0].id], { params: { id: eveId } });
  expect(revoked.tokens).toEqual([]);
  expect((await fetch(`${origin}/api/cms/content/posts/${pendingId}`, { headers: { authorization: `Bearer ${issued.newToken}` } })).status).toBe(401);
  await expect(eve.action(userScreen, 'addToken', ['Not mine', 'write'], { params: { id: eveId } })).rejects.toThrow(/answered 403/);
  await web.action('dashboard/roles/new/index.ts', 'create', [{ name: 'User manager', permissions: ['cms:dashboard', 'cms:users', 'cms:terms', 'cms:media', 'cms:upload', 'cms:comments', 'cms:submissions', 'cms/*', 'app/*'] }]);
  await web.action(editorUser, 'create', [{ name: 'Max', email: 'max@example.com', password: 'max password 1', roleIds: ['user-manager'], invite: false }]);
  const max = browserless(origin, routeIds, diagnostics);
  await max.action('auth/login/index.ts', 'login', [{ email: 'max@example.com', password: 'max password 1' }]);
  const maxView = await max.page(`/dashboard/users/${eveId}`);
  contains(maxView, 'Edit user details.');
  expect(maxView).not.toContain('Application passwords');
  await expect(max.action(userScreen, 'addToken', ['Not mine', 'write'], { params: { id: eveId } })).rejects.toThrow(/answered 400.*Only the user and administrators/);
  await expect(max.action(userScreen, 'endOtherSessions', [], { params: { id: eveId } })).rejects.toThrow(/answered 400/);

  for (const pathname of ['/dashboard/tools/webhooks', '/dashboard/settings', `/dashboard/media/${image.id}`,
    '/dashboard/content/patterns', '/dashboard/content/patterns/new', '/dashboard/profile/security']) await web.page(pathname);
  const settings = await web.page('/dashboard/settings');
  for (const group of ['discussion', 'seo', 'crawlers', 'languages']) {
    expect(settings).toMatch(new RegExp(`data-settings-menu-group="?${group}(?:"|\\s|>)`));
    expect(settings).toMatch(new RegExp(`data-settings-section="?${group}(?:"|\\s|>)`));
  }
}

async function webhooks(web) {
  const hook = await receiver();
  try {
    const page = 'dashboard/(cms)/tools/webhooks/index.ts';
    const saved = await web.action(page, 'save', [{ id: '', name: 'Rebuild', url: hook.url, events: ['entry.published'], collections: ['posts'], active: true }]);
    expect(saved.error).toBe('');
    const secret = saved.revealed;
    expect((await web.action(page, 'ping', [saved.selected]))._cossack_return).toMatchObject({ ok: true, status: 204 });
    await save(web, 'posts', post('Rebuild me'));
    await expect.poll(() => hook.deliveries.filter(delivery => delivery.headers['x-cossack-event'] === 'entry.published').length, { timeout: 20_000 }).toBe(1);
    const delivery = hook.deliveries.find(entry => entry.headers['x-cossack-event'] === 'entry.published');
    const expected = createHmac('sha256', secret).update(`${delivery.headers['x-cossack-timestamp']}.${delivery.body}`).digest('hex');
    expect(delivery.headers['x-cossack-signature']).toBe(`sha256=${expected}`);
    expect(JSON.parse(delivery.body)).toMatchObject({ event: 'entry.published', collection: 'posts', entry: { title: 'Rebuild me', url: '/posts/rebuild-me' } });
    contains(await web.page(`/dashboard/tools/webhooks?id=${saved.selected}`), 'Delivered 204');
  } finally { await hook.close(); }
}

async function purges(web, cloudflare) {
  cloudflare.purges.length = 0;
  const id = await save(web, 'posts', post('Purge me'));
  await expect.poll(() => cloudflare.purges.some(purge => purge.body?.tags?.includes(`cms:main:e:posts:${id}`)), { timeout: 20_000 }).toBe(true);
  expect(cloudflare.purges.find(purge => purge.body?.tags?.includes(`cms:main:e:posts:${id}`))).toMatchObject({ method: 'POST', path: '/client/v4/zones/zone-1/purge_cache', authorization: 'Bearer test-token', body: { tags: [`cms:main:e:posts:${id}`, 'cms:main:c:posts'] } });
  await expect.poll(() => cloudflare.purges.some(purge => purge.body?.files?.some(url => url.endsWith('/posts/purge-me'))), { timeout: 20_000 }).toBe(true);
  cloudflare.purges.length = 0;
  expect((await web.action(SETTINGS, 'saveAll', [{ document: { crawlers: { contentSignals: false } }, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
  await expect.poll(() => cloudflare.purges.some(purge => JSON.stringify(purge.body) === '{"tags":["cms:main"]}'), { timeout: 20_000 }).toBe(true);
  const tool = await web.page('/dashboard/tools/cache');
  contains(tool, 'cloudflare');
  contains(tool, 'Pages may be held for 1 day');
  cloudflare.purges.length = 0;
  expect((await web.post('/dashboard/tools/cache', { action: 'purge' })).headers.get('location')).toBe('/dashboard/tools/cache');
  contains(await web.page('/dashboard/tools/cache'), 'Purged every page of the site.');
  expect(cloudflare.purges.map(purge => purge.body)).toEqual([{ tags: ['cms:main'] }]);
  const api = await (await web.request('/api/cms/cache/purge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tags: ['cms:main:c:posts'] }) })).json();
  expect(api.results).toEqual([expect.objectContaining({ purger: 'cloudflare', ok: true, tags: ['cms:main:c:posts'] })]);
}

describe.skipIf(!liveRomeDBTests())('generated CMS essentials', () => {
  let service;
  beforeAll(async () => { service = await startRomeDBService(); }, 30_000);
  afterAll(async () => { await service?.stop(); });

  it('schedules, previews, redirects, describes, resizes, authorizes, moderates and translates on Node', async () => {
    const root = await project('node', ['cms']);
    await vite(root, []);
    await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
    const routeIds = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
    const cloudflare = await cloudflareStub();
    const server = await productionServer(root, { APP_SECRET: 'generated-cms-test-secret-0123456789abcdef', ROMEDB_URL: service.url, ROMEDB_TOKEN: service.token,
      CMS_SETUP_CODE: 'setup-code-for-tests', ROMEDB_PENDING_DIR: path.join(root, '.cossack/romedb-pending'), MEDIA_DIR: path.join(root, 'storage/media'),
      CLOUDFLARE_API_TOKEN: 'test-token', CLOUDFLARE_ZONE_ID: 'zone-1', CLOUDFLARE_API_URL: cloudflare.url });
    try {
      await essentials(server.origin, routeIds, () => server.diagnostics(), { runtime: 'node', cloudflare });
    } finally { await server.close(); await cloudflare.close(); }
  }, 600_000);

  it('runs the essentials on Cloudflare Workers with the Images binding', async () => {
    const root = await project('cloudflare', ['cms']);
    const database = await startRomeDBService();
    try {
      await vite(root, []);
      const worker = builtWorker(root);
      expect(worker.env.IMAGES).toMatchObject({ type: 'images' });
      expect(JSON.stringify(worker.triggers)).toContain('"* * * * *"');
      const { createTestServer, textBindings } = await import('./fixtures/test-server.js');
      const envOverrides = textBindings({ APP_SECRET: 'generated-cms-test-secret-0123456789abcdef', ROMEDB_URL: database.url, ROMEDB_TOKEN: database.token, CMS_SETUP_CODE: 'setup-code-for-tests' });
      const routeIds = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
      const runtime = createTestServer({ workers: [{ projectDir: root, envOverrides }] });
      try {
        const { url } = await runtime.listen();
        await essentials(new URL(url).origin, routeIds, () => '', { runtime: 'workers' });
      } finally { await runtime.close(); }
    } finally { await database.stop(); }
  }, 600_000);

  it('picks statuses, orders fields and signs in with a passkey in the browser', async () => {
    const root = await project('node', ['cms']);
    await vite(root, []);
    await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
    const database = await startRomeDBService();
    const server = await productionServer(root, { APP_SECRET: 'generated-cms-test-secret-0123456789abcdef', ROMEDB_URL: database.url, ROMEDB_TOKEN: database.token,
      CMS_SETUP_CODE: 'setup-code-for-tests', ROMEDB_PENDING_DIR: path.join(root, '.cossack/romedb-pending'), MEDIA_DIR: path.join(root, 'storage/media') });
    let browser;
    try {
      const routeIds = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
      const origin = server.origin.replace('127.0.0.1', 'localhost');
      const web = browserless(origin, routeIds);
      await web.post('/auth/setup', SETUP);
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext();
      await context.addCookies([...web.jar].map(([name, value]) => ({ name, value, url: origin })));
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const ready = () => page.waitForFunction(() => window.__cossackReady === true);

      await page.goto(origin + '/dashboard/content/posts/new');
      await ready();
      await page.getByPlaceholder('Add title').fill('Picked status');
      await page.getByLabel('Status', { exact: true }).selectOption('pending');
      await page.getByRole('button', { name: 'Submit for review' }).click();
      await page.waitForURL(/\/dashboard\/content\/posts\/[0-9a-f-]{36}$/);
      await browserExpect(page.getByLabel('Status', { exact: true })).toHaveValue('pending');
      await page.goto(origin + '/dashboard/content/posts?status=pending');
      await browserExpect(page.locator('td code', { hasText: 'picked-status' })).toBeVisible();

      await page.goto(origin + '/dashboard/content/posts/new');
      await ready();
      await page.getByRole('button', { name: 'Save draft' }).click();
      await browserExpect(page.locator('#field-title-error')).toHaveText('Enter a title.');
      await browserExpect(page.locator('#field-title')).toBeFocused();
      expect(page.url()).toBe(origin + '/dashboard/content/posts/new');
      await page.locator('#field-content-add-top').click();
      const blocks = page.getByRole('dialog', { name: 'Blocks' });
      await browserExpect(blocks.getByRole('heading', { name: 'Media' })).toBeVisible();
      await blocks.getByLabel('Search blocks').fill('divid');
      await browserExpect(blocks.getByRole('heading')).toHaveText(['Design']);
      await blocks.getByRole('button', { name: 'Divider' }).click();
      await browserExpect(blocks).toBeHidden();
      await browserExpect(page.getByRole('region', { name: 'Divider' })).toBeVisible();

      expect((await web.action(SETTINGS, 'saveAll', [{ document: null, languages: { main: 'en', others: ['fr'] }, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');
      const navigation = page.locator('#dashboard-navigation');
      for (const start of ['/dashboard/media', '/dashboard/content/pages', '/dashboard/settings']) {
        await page.goto(origin + start);
        await ready();
        const allPosts = navigation.getByRole('link', { name: 'All posts' });
        if (!(await allPosts.isVisible())) await navigation.locator('summary', { hasText: 'Posts' }).click();
        await allPosts.click();
        await page.waitForURL(origin + '/dashboard/content/posts');
        await browserExpect(page.getByRole('columnheader', { name: 'Languages' })).toBeVisible();
      }
      await page.locator('[data-entry]').first().getByRole('button', { name: 'Translate into Français' }).click();
      await page.waitForURL(/\/dashboard\/content\/posts\/(?!new)[^/?]+$/);
      await page.goto(origin + '/dashboard/content/posts?lang=fr');
      await ready();
      await browserExpect(page.locator('[data-entry]')).toHaveCount(1);
      const hello = await save(web, 'pages', { title: 'Hello page', slug: '', status: 'published', publishedAt: '', content: richText(paragraph('Hello body')), excerpt: '', featuredImage: '', parent: '', menuOrder: '0', locale: 'en' });
      const bonjour = (await web.action(EDITOR, 'translate', ['fr'], { params: { collection: 'pages', id: hello }, state: { route: 'pages', id: hello } }))._cossack_redirect.split('/').at(-1);
      await save(web, 'pages', { title: 'Bonjour', slug: 'bonjour', status: 'published', publishedAt: '', content: richText(paragraph('Bonjour body')), excerpt: '', featuredImage: '', parent: '', menuOrder: '0' }, bonjour, 1);
      await page.goto(origin + '/fr/bonjour');
      await ready();
      await browserExpect(page.locator('html')).toHaveAttribute('lang', 'fr');
      await page.locator('a[hreflang="en"]').first().click();
      await page.waitForURL(origin + '/hello-page');
      await browserExpect(page.getByText('Hello body').first()).toBeVisible();
      await browserExpect(page.locator('html')).toHaveAttribute('lang', 'en');

      await page.goto(origin + '/dashboard/users');
      await ready();
      await browserExpect(page.getByRole('columnheader', { name: 'Last signed in' })).toBeVisible();
      const adaRow = page.getByRole('row').filter({ hasText: SETUP.email });
      await browserExpect(adaRow.locator('time')).toHaveCount(1);
      await adaRow.getByRole('link').first().click();
      await ready();
      await page.getByRole('tab', { name: /^Sessions/ }).click();
      await browserExpect(page.locator('#user-sessions')).toBeVisible();
      await browserExpect(page.locator('#user-sessions').getByText('Current')).toBeVisible();
      expect(new URL(page.url()).searchParams.get('tab')).toBe('sessions');
      await page.getByRole('tab', { name: /^Application passwords/ }).click();
      await page.locator('#token-name').fill('Build server');
      await page.getByRole('button', { name: 'Add application password' }).click();
      await browserExpect(page.locator('[data-new-token] input')).toHaveValue(/^cms_/);
      await browserExpect(page.locator('li[data-token="Build server"]')).toBeVisible();
      await browserExpect(page.locator('#token-name')).toHaveValue('');
      expect(new URL(page.url()).searchParams.get('tab')).toBe('passwords');

      await page.goto(origin + '/dashboard/collections/posts');
      await ready();
      await browserExpect(page.getByLabel('Content')).toBeChecked();
      await browserExpect(page.getByLabel('Content')).toBeDisabled();
      await page.getByRole('link', { name: 'New field group' }).click();
      await page.waitForURL(/\/dashboard\/field-groups\/new\?collection=posts$/);
      await ready();
      await page.getByLabel('Title').fill('Post extras');
      await page.getByRole('button', { name: 'Create field group' }).click();
      await page.waitForURL(/\/dashboard\/field-groups\/post-extras/);
      await ready();
      await page.getByRole('button', { name: 'Add block', exact: true }).first().click();
      const picker = page.getByRole('dialog', { name: 'Blocks' });
      await picker.getByLabel('Search blocks').fill('text');
      await picker.getByRole('button', { name: 'Single line', exact: true }).click();
      const subtitle = page.getByRole('region', { name: 'Single line 1' });
      const panel = page.getByRole('dialog', { name: 'Single line' });
      await panel.getByLabel('Label *').fill('Subtitle');
      await panel.getByRole('button', { name: 'Done' }).click();
      await page.getByRole('button', { name: 'Save field group' }).click();
      await browserExpect(page.getByRole('status').filter({ hasText: 'Field group saved.' }).first()).toBeVisible();
      await page.goto(origin + '/dashboard/collections/posts');
      await ready();
      await browserExpect(page.locator('li[data-group="post-extras"]')).toBeVisible();
      await page.getByRole('button', { name: 'Save collection' }).click();
      await browserExpect(page.getByRole('status').filter({ hasText: 'Collection saved.' }).first()).toBeVisible();
      await page.reload();
      await ready();
      await browserExpect(page.locator('li[data-group="post-extras"]')).toBeVisible();
      await page.goto(origin + '/dashboard/content/posts/new');
      await ready();
      await browserExpect(page.getByLabel('Subtitle')).toBeVisible();

      const cdp = await context.newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      await page.goto(origin + '/dashboard/profile/security');
      await ready();
      await page.getByLabel('Name', { exact: true }).first().fill('Test key');
      await page.getByRole('button', { name: 'Add a passkey' }).click();
      await browserExpect(page.getByText('Test key')).toBeVisible();
      await context.clearCookies();
      await page.goto(origin + '/auth/login');
      await ready();
      await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
      await page.waitForURL(/\/dashboard$/);
      await browserExpect(page.getByText('At a glance', { exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await browser?.close();
      await server.close();
      await database.stop();
    }
  }, 400_000);
});
