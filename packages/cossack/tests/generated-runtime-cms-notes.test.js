import { clientRoot } from './fixtures/cloudflare-project.js';
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect as browserExpect } from '@playwright/test';
import { cleanupRoots, productionServer, project, vite } from './fixtures/generated-app.js';
import { browserless } from './fixtures/cms-client.js';
import { liveRomeDBTests, startRomeDBService } from '../../romedb/src/testing.ts';

afterEach(cleanupRoots);

const EDITOR = 'dashboard/(cms)/content/[collection]/[id]/index.ts';
const SETTINGS = 'dashboard/(cms)/settings/index.ts';
const WEBHOOKS = 'dashboard/(cms)/tools/webhooks/index.ts';
const SETUP = { code: 'setup-code-for-tests', siteTitle: 'Reviewed', name: 'Ada', email: 'ada@example.com', password: 'long password' };
const doc = text => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

async function nodeApp() {
  const root = await project('node', ['cms']);
  await vite(root, []);
  await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
  const database = await startRomeDBService();
  const routeIds = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
  const server = await productionServer(root, { APP_SECRET: 'generated-cms-notes-secret-0123456789abcdef', ROMEDB_URL: database.url, ROMEDB_TOKEN: database.token,
    CMS_SETUP_CODE: 'setup-code-for-tests', ROMEDB_PENDING_DIR: path.join(root, '.cossack/romedb-pending'), MEDIA_DIR: path.join(root, 'storage/media') });
  return { root, server, routeIds, close: async () => { await server.close(); await database.stop(); } };
}

async function open(browser, origin, client, url, errors) {
  const context = await browser.newContext();
  await context.addCookies([...client.jar].map(([name, value]) => ({ name, value, url: origin })));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__cossackReady === true);
  return page;
}

const json = (client, origin, method, pathname, body) => client.request(pathname, {
  method, headers: { 'content-type': 'application/json', origin, 'sec-fetch-site': 'same-origin' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

describe.skipIf(!liveRomeDBTests())('generated CMS notes', () => {
  it('carries notes on a passage between two editors, to the dashboard and through the API on Node', async () => {
    const app = await nodeApp();
    let browser;
    const errors = [];
    try {
      const origin = app.server.origin;
      const diagnostics = () => app.server.diagnostics();
      const ada = browserless(origin, app.routeIds, diagnostics);
      expect((await ada.post('/auth/setup', SETUP)).headers.get('location')).toBe('/dashboard');
      await ada.action('dashboard/users/new/index.ts', 'create', [{ name: 'Eve', email: 'eve@example.com', password: 'eve password 1', roleIds: ['editor'], invite: false }]);
      const eve = browserless(origin, app.routeIds, diagnostics);
      await eve.action('auth/login/index.ts', 'login', [{ email: 'eve@example.com', password: 'eve password 1' }]);
      const values = { title: 'Shared post', slug: '', status: 'draft', publishedAt: '', content: [{ _id: 'rt', type: 'core/richtext', data: { text: doc('Hello world') } }] };
      const created = await ada.action(EDITOR, 'save', [values, 'draft', 0], { params: { collection: 'posts', id: 'new' }, state: { route: 'posts', id: 'new' } });
      expect(created.id, JSON.stringify(created.errors ?? created.error)).toMatch(/^[0-9a-f-]{36}$/);
      const id = created.id;
      const url = `${origin}/dashboard/content/posts/${id}`;
      const notesApi = `/api/cms/content/posts/${id}/notes`;
      const hooked = await ada.action(WEBHOOKS, 'save', [{ id: '', name: 'Notes hook', url: `${origin}/hooks/notes`, events: ['note.created', 'note.resolved'], collections: [], active: true }]);
      expect(hooked.error ?? '').toBe('');
      const hookId = hooked.selected;
      expect(hookId).toMatch(/\S/);

      browser = await chromium.launch({ headless: true });
      const adaPage = await open(browser, origin, ada, url, errors);
      const evePage = await open(browser, origin, eve, url, errors);
      await browserExpect(adaPage.locator('[data-room-participants]')).toHaveAttribute('data-room-participants', '2', { timeout: 20_000 });
      const adaText = adaPage.locator('[data-block-tree-item="rt"] .ProseMirror');
      const eveText = evePage.locator('[data-block-tree-item="rt"] .ProseMirror');
      await browserExpect(adaText).toHaveText('Hello world', { timeout: 20_000 });
      await browserExpect(eveText).toHaveText('Hello world', { timeout: 20_000 });

      await adaText.click();
      // ProseMirror sets the selection again 20 ms after the editor gets the focus.
      await adaPage.waitForTimeout(200);
      await adaPage.keyboard.press('Home');
      for (let step = 0; step < 5; step++) await adaPage.keyboard.press('Shift+ArrowRight');
      await adaPage.locator('[data-block-tree-item="rt"] [aria-label="Add a note on the selection"]').click();
      await browserExpect(adaPage.locator('[data-note-composer="new"] blockquote')).toHaveText('Hello');
      await adaPage.locator('#entry-notes-composer').fill('Needs a source.');
      await adaPage.locator('[data-note-composer="new"] button[type="submit"]').click();
      await browserExpect(adaPage.locator('[data-notes-rail] [data-note-thread]')).toHaveCount(1, { timeout: 10_000 });
      await browserExpect(adaPage.locator('[data-block-tree-item="rt"] .cms-note')).toHaveText('Hello', { timeout: 10_000 });
      await browserExpect(evePage.locator('[data-block-tree-item="rt"] .cms-note')).toHaveText('Hello', { timeout: 10_000 });
      await browserExpect(evePage.locator('[data-notes-toggle]')).toHaveAttribute('data-notes-toggle', '1');

      await evePage.locator('[data-notes-toggle]').click();
      await browserExpect(evePage.locator('[data-notes-rail] [data-note-thread]')).toContainText('Needs a source.');
      await browserExpect(evePage.locator('[data-notes-rail] [data-note-thread]')).toContainText('“Hello”');
      await evePage.locator('[data-note-thread] button:has-text("Reply")').click();
      await evePage.locator('#entry-notes-composer').fill('Added one.');
      await evePage.locator('#entry-notes-composer-mention').fill('Ada');
      await evePage.getByRole('option', { name: 'Ada' }).click();
      await browserExpect(evePage.locator('#entry-notes-composer')).toHaveValue(/@\[Ada\]\(/);
      await evePage.locator('[data-note-composer] button[type="submit"]').click();
      await browserExpect(adaPage.locator('[data-notes-rail] [data-note-thread] [data-note]')).toHaveCount(2, { timeout: 10_000 });
      await browserExpect(adaPage.locator('[data-notes-rail] [data-mention]')).toHaveText('@Ada');
      await ada.action('dashboard/users/new/index.ts', 'create', [{ name: 'Sam', email: 'sam@example.com', password: 'sam password 1', roleIds: ['subscriber'], invite: false }]);
      const sam = browserless(origin, app.routeIds, diagnostics);
      await sam.action('auth/login/index.ts', 'login', [{ email: 'sam@example.com', password: 'sam password 1' }]);
      const refused = await sam.request(`/dashboard/content/posts/${id}`);
      const refusedHtml = await refused.text();
      expect(refused.status).toBe(404);
      expect(refusedHtml).not.toContain('Needs a source');
      expect(refusedHtml).not.toContain('eve@example.com');
      await expect(sam.action(EDITOR, 'findMedia', ['', ''], { params: { collection: 'posts', id }, state: { route: 'posts', id } })).rejects.toThrow(/cannot edit/);
      const exported = await sam.action(EDITOR, 'loadJson', [], { params: { collection: 'posts', id }, state: { route: 'posts', id } });
      expect(exported.error).toMatch(/cannot edit/);
      expect(exported.json ?? '').toBe('');
      await expect(sam.action(EDITOR, 'reloadRestricted', [], { params: { collection: 'posts', id }, state: { route: 'posts', id } })).rejects.toThrow(/cannot edit/);
      await adaPage.locator('[data-notes-rail] [data-note] [aria-label="Edit"]').first().click();
      await adaPage.locator('[data-notes-rail] textarea[id^="entry-notes-edit-"]').fill('Needs a source, please.');
      await adaPage.locator('[data-notes-rail] [data-note] form button[type="submit"]').click();
      await browserExpect(evePage.locator('[data-notes-rail] [data-note-thread]')).toContainText('Needs a source, please.', { timeout: 10_000 });
      await browserExpect(evePage.locator('[data-notes-rail] [data-note] [aria-label="Remove thread"]')).toHaveCount(0);
      await browserExpect(evePage.locator('[data-notes-rail] [data-note] [aria-label="Remove"]')).toHaveCount(1);
      const home = await ada.page('/dashboard');
      expect(home).toContain('Notes for you');
      expect(home).toContain('“Hello”');

      await evePage.locator('[data-note-thread] button:has-text("Resolve")').click();
      await browserExpect(adaPage.locator('[data-notes-toggle]')).toHaveAttribute('data-notes-toggle', '0', { timeout: 10_000 });
      await browserExpect.poll(async () => (await ada.action(WEBHOOKS, 'load', [hookId])).deliveries.map(delivery => delivery.event).sort(), { timeout: 10_000 })
        .toEqual(['note.created', 'note.created', 'note.resolved']);
      await browserExpect(adaPage.locator('[data-block-tree-item="rt"] .cms-note')).toHaveCount(0);
      await evePage.locator('[data-notes-rail] [role="tab"]:has-text("Resolved")').click();
      await evePage.locator('[data-note-thread][data-status="resolved"] button:has-text("Reopen")').click();
      await browserExpect(adaPage.locator('[data-block-tree-item="rt"] .cms-note')).toHaveText('Hello', { timeout: 10_000 });

      await adaText.click();
      await adaPage.keyboard.press('Home');
      await adaPage.keyboard.type('Yes, ');
      await browserExpect(adaText).toHaveText('Yes, Hello world', { timeout: 10_000 });
      await browserExpect(adaPage.locator('[data-block-tree-item="rt"] .cms-note')).toHaveText('Hello');
      await browserExpect(evePage.locator('[data-block-tree-item="rt"] .cms-note')).toHaveText('Hello', { timeout: 10_000 });
      await adaPage.getByRole('button', { name: 'Save draft' }).click();
      await browserExpect(adaPage.locator('[data-notice]').first()).toBeVisible({ timeout: 20_000 });
      expect((await adaPage.locator('[data-notice]').allTextContents()).join(' | ')).toContain('Saved.');
      await browserExpect.poll(async () => (await (await ada.request(notesApi)).json()).threads[0]?.root.range, { timeout: 10_000 }).toEqual({ from: 6, to: 11 });
      await adaPage.reload();
      await adaPage.waitForFunction(() => window.__cossackReady === true);
      await browserExpect(adaPage.locator('[data-block-tree-item="rt"] .cms-note')).toHaveText('Hello', { timeout: 20_000 });

      const posted = await json(ada, origin, 'POST', notesApi, { target: 'field:title', body: 'Shorter title?' });
      const postedText = await posted.text();
      expect(posted.status, postedText).toBe(201);
      const titleNote = JSON.parse(postedText).note;
      expect(titleNote).toMatchObject({ target: 'field:title', status: 'open', body: 'Shorter title?' });
      const listed = await (await ada.request(notesApi)).json();
      expect(listed.threads).toHaveLength(2);
      expect(listed.threads[0].replies).toHaveLength(1);
      expect((await json(eve, origin, 'PATCH', `/api/cms/notes/${titleNote.id}`, { body: 'Longer title?' })).status).toBe(403);
      expect((await json(eve, origin, 'DELETE', `/api/cms/notes/${titleNote.id}`)).status).toBe(403);
      const resolved = await json(ada, origin, 'PATCH', `/api/cms/notes/${titleNote.id}`, { status: 'resolved' });
      expect(resolved.status, await resolved.clone().text()).toBe(200);
      expect((await resolved.json()).note.status).toBe('resolved');
      expect((await ada.request(`${notesApi}?status=open`)).ok).toBe(true);
      expect((await (await ada.request(`${notesApi}?status=open`)).json()).threads).toHaveLength(1);
      expect((await json(ada, origin, 'DELETE', `/api/cms/notes/${titleNote.id}`)).status).toBe(204);
      expect((await (await ada.request(notesApi)).json()).threads).toHaveLength(1);

      await ada.action(SETTINGS, 'saveAll', [{ document: { writing: { requireResolvedNotes: true } }, languages: null, permalinks: null, groups: {} }]);
      const entry = (await (await ada.request(`/api/cms/content/posts/${id}`)).json()).item;
      const held = await ada.action(EDITOR, 'save', [{ ...values, title: entry.title, content: entry.content, status: 'published' }, 'publish', entry.rev], { params: { collection: 'posts', id }, state: { route: 'posts', id } });
      expect(held.error).toContain('Resolve the open note before publishing.');
      const [thread] = (await (await ada.request(notesApi)).json()).threads;
      expect((await json(ada, origin, 'PATCH', `/api/cms/notes/${thread.root.id}`, { status: 'resolved' })).status).toBe(200);
      const published = await ada.action(EDITOR, 'save', [{ ...values, title: entry.title, content: entry.content, status: 'published' }, 'publish', entry.rev], { params: { collection: 'posts', id }, state: { route: 'posts', id } });
      expect(published.error ?? '').toBe('');
      expect(published.savedStatus).toBe('published');

      const live = (await (await ada.request(`/api/cms/content/posts/${id}`)).json()).item.url;
      expect(live, 'the published entry has a URL').toMatch(/\S/);
      const sitePage = await open(browser, origin, ada, `${/^https?:/.test(live) ? live : origin + live}?edit`, errors);
      await browserExpect(sitePage.locator('[data-site-editor] [data-notes-toggle]')).toHaveAttribute('data-notes-toggle', '0', { timeout: 30_000 });
      await sitePage.locator('[data-site-editor] [data-notes-toggle]').click();
      await sitePage.locator('[data-notes-rail] [role="tab"]:has-text("Resolved")').click();
      await browserExpect(sitePage.locator('[data-notes-rail] [data-note-thread]')).toContainText('Needs a source, please.');
      await sitePage.locator('[data-note-thread] button:has-text("Reopen")').click();
      await browserExpect(sitePage.locator('[data-site-editor] [data-notes-toggle]')).toHaveAttribute('data-notes-toggle', '1', { timeout: 10_000 });
      await sitePage.locator('[data-notes-rail] [role="tab"]:has-text("Open")').click();
      await sitePage.locator('[data-note-thread] button:has-text("Reply")').click();
      await sitePage.locator('#site-notes-composer').fill('Seen on the site.');
      await sitePage.locator('[data-note-composer] button[type="submit"]').click();
      await browserExpect(sitePage.locator('[data-notes-rail] [data-note-thread] [data-note]')).toHaveCount(3, { timeout: 10_000 });
      const afterSite = (await (await ada.request(notesApi)).json()).threads;
      expect(afterSite[0].replies.map(reply => reply.body)).toEqual(expect.arrayContaining(['Seen on the site.']));
      expect(errors, errors.join('\n')).toEqual([]);
    } catch (error) {
      console.log('page errors:', errors.join('\n'));
      console.log('server:', app.server.diagnostics().slice(-3000));
      throw error;
    } finally {
      await browser?.close();
      await app.close();
    }
  }, 900_000);
});
