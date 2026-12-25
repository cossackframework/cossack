import { clientRoot } from './fixtures/cloudflare-project.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { cleanupRoots, cossack, productionServer, project, trackRoot, typecheck, vite } from './fixtures/generated-app.js';
import { packDesk, packVault, violations } from './fixtures/cms-plugin-package.js';
import { browserless, contains, lacks } from './fixtures/cms-client.js';
import { liveRomeDBTests, startRomeDBService } from '../../romedb/src/testing.ts';

afterEach(cleanupRoots);

const SETTINGS = 'dashboard/(cms)/settings/index.ts';

const build = async root => {
  await vite(root, []);
  await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
};

describe.skipIf(!liveRomeDBTests())('CMS plugin trust', () => {
  let service;
  beforeAll(async () => { service = await startRomeDBService(); }, 30_000);
  afterAll(async () => { await service?.stop(); });

  it('hosts a granted plugin, rejects policy violations at build time and keeps a failed migration inactive', async () => {
    const root = await project('node', ['cms']);
    const v1 = await packDesk('1.0.0');
    trackRoot(v1.directory);
    expect(JSON.parse((await cossack(root, ['add', 'plugin', v1.tarball, '--json'])).stdout).data).toMatchObject({ status: 'added', name: 'support-desk' });
    expect(JSON.parse((await cossack(root, ['plugins', 'check', '--json'])).stdout).data.plugins).toEqual([{ plugin: 'support-desk', files: 4, errors: 0 }]);
    const vault = await packVault();
    trackRoot(vault.directory);
    const refused = await cossack(root, ['add', 'plugin', vault.tarball, '--json']).catch(error => error);
    expect(JSON.parse(refused.stdout).diagnostics[0].code).toBe('COSSACK_PLUGIN_UNRESTRICTED');
    expect(JSON.parse(refused.stdout).diagnostics[0].message).toMatch(/^DANGER: plugin "vault".*--allow-unrestricted/);
    await expect(fs.stat(path.join(root, 'src/plugins/vault'))).rejects.toThrow();
    expect(JSON.parse((await cossack(root, ['add', 'plugin', vault.tarball, '--allow-unrestricted', '--json'])).stdout).data).toMatchObject({ status: 'added', name: 'vault', unrestricted: true });
    expect(JSON.parse((await cossack(root, ['plugins', 'check', '--json'])).stdout).data.plugins.find(plugin => plugin.plugin === 'vault')).toMatchObject({ errors: 0, unrestricted: true });
    await cossack(root, ['config', '--generate']);
    await typecheck(root, 'cms plugin application');

    for (const [rule, files] of Object.entries(violations)) {
      const variant = await packDesk('1.0.0', { files });
      trackRoot(variant.directory);
      await cossack(root, ['plugins', 'upgrade', 'support-desk', '--source', variant.directory, '--force', '--json']);
      const code = { raw: 'COSSACK_PLUGIN_RAW_QUERY', network: 'COSSACK_PLUGIN_NETWORK', permission: 'COSSACK_PLUGIN_PERMISSION' }[rule];
      await expect(vite(root, []), rule).rejects.toThrow(new RegExp(`${code}[^\\n]*`));
      const check = await cossack(root, ['plugins', 'check', '--json']).catch(error => error);
      expect(JSON.parse(check.stdout).diagnostics[0].code).toBe(code);
    }
    await cossack(root, ['plugins', 'upgrade', 'support-desk', '--source', v1.tarball, '--force', '--json']);
    await build(root);

    const environment = { APP_SECRET: 'cms-plugin-test-secret-0123456789abcdef', ROMEDB_URL: service.url, ROMEDB_TOKEN: service.token, CMS_SETUP_CODE: 'setup', ROMEDB_PENDING_DIR: path.join(root, '.cossack/romedb-pending') };
    const routeIds = async () => JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
    const editor = 'dashboard/(cms)/content/[collection]/[id]/index.ts';
    const ticket = subject => ({ subject, status: 'open', body: '' });
    let server = await productionServer(root, environment);
    try {
      const web = browserless(server.origin, await routeIds(), () => server.diagnostics());
      expect((await web.post('/auth/setup', { code: 'setup', siteTitle: 'Desk', name: 'Ada', email: 'ada@example.com', password: 'long password' })).headers.get('location')).toBe('/dashboard');
      expect(await web.page('/dashboard/plugins')).toMatch(/data-plugin="?support-desk"? data-version="?1\.0\.0"? data-active="?false/);
      contains(await web.page('/dashboard/plugins'), 'Not enabled.');
      contains(await web.page('/dashboard/content/support-desk.tickets'), 'Plugin support-desk is not active.');
      lacks(await web.page('/dashboard'), 'data-testid="support-widget"');
      lacks((await web.action('dashboard/(cms)/collections/[name]/index.ts', 'load', ['pages'], { params: { name: 'pages' } })).blocks.map(block => block.name).join(','), 'support-desk/contact');

      lacks(await web.page('/dashboard/content/posts/new'), 'entry-tab-support-desk-support');
      await web.post('/dashboard/plugins', { plugin: 'support-desk', _action: 'grant' });
      expect(await web.page('/dashboard/plugins')).toMatch(/data-plugin="?support-desk"? data-version="?1\.0\.0"? data-active="?true/);
      const postEditor = await web.page('/dashboard/content/posts/new');
      contains(postEditor, 'entry-tab-support-desk-support');
      contains(postEditor, 'Priority');
      const postsManager = await web.page('/dashboard/collections/posts');
      contains(postsManager, 'data-group=support-desk-support');
      contains(postsManager, 'Plugin support-desk');
      const created = await web.action(editor, 'save', [ticket('  Printer jam  '), 'update', 0], { params: { collection: 'support-desk.tickets', id: 'new' }, state: { route: 'support-desk.tickets', id: 'new' } });
      expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
      await web.action(editor, 'save', [ticket('Printer jam'), 'update', 0], { params: { collection: 'support-desk.tickets', id: 'new' }, state: { route: 'support-desk.tickets', id: 'new' } });
      const list = await web.page('/dashboard/content/support-desk.tickets');
      expect(list.match(/>Printer jam</g)).toHaveLength(2);
      const overview = await web.page('/dashboard');
      contains(overview, 'Support desk is active');
      contains(overview, 'href="/dashboard/support"');
      contains(overview, 'href="/dashboard/content/support-desk.tickets"');
      contains(await web.page('/dashboard/support'), 'Open tickets: 2');

      expect((await web.action('dashboard/(cms)/field-groups/[id]/index.ts', 'save', [{ id: '', title: 'Sections', description: '', placement: 'main', order: '' }, [{ kind: 'collection', name: 'pages', order: 0 }], []], { state: { fresh: true }, params: { id: 'new' } }))._cossack_redirect).toBe('/dashboard/field-groups/sections?created=1');
      const group = await web.action('dashboard/(cms)/field-groups/[id]/index.ts', 'save', [
        { id: 'sections', title: 'Sections', description: '', placement: 'main', order: '' }, [{ kind: 'collection', name: 'pages', order: 0 }],
        [{ _id: 'sections', type: 'field/blocks', data: { name: 'sections', label: 'Sections' } }],
      ], { params: { id: 'sections' } });
      expect(group.error).toBe('');
      await web.action(editor, 'save', [{ title: 'Help desk', slug: '', status: 'draft', publishedAt: '', content: [], excerpt: '', showInMenu: true, featuredImage: '', parent: '', menuOrder: '0',
        sections: [{ _id: 'c1', type: 'support-desk/contact', data: { email: 'help@example.com' } }] }, 'publish', 0], { params: { collection: 'pages', id: 'new' }, state: { route: 'pages', id: 'new' } });
      const helpDesk = await web.page('/help-desk');
      contains(helpDesk, 'Write to help@example.com');
      await expect.poll(() => /\[support-desk\] purge entry:pages cms:main:e:pages:[0-9a-f-]{36} cms:main:c:pages/.test(server.diagnostics()), { timeout: 20_000 }).toBe(true);
      expect(helpDesk).toMatch(/<meta name="?support-desk"? content="?on"?[^>]*>/);
      contains(await web.page('/dashboard/content/patterns'), 'Contact card');

      const vaultActive = async () => /data-plugin="?vault"? data-version="?1\.0\.0"? data-active="?true/.test(await web.page('/dashboard/plugins'));
      contains(await web.page('/dashboard/plugins'), 'Danger: vault asks for unrestricted access');
      await web.post('/dashboard/plugins', { plugins: 'vault', _action: 'grant' });
      expect(await vaultActive()).toBe(false);
      await web.post('/dashboard/plugins', { _row: 'grant:vault' });
      expect(await vaultActive()).toBe(false);
      await web.post('/dashboard/plugins', { _row: 'grant:vault', 'accept-unrestricted': 'vault' });
      expect(await vaultActive()).toBe(true);
      lacks(await web.page('/dashboard/plugins'), 'Danger: vault asks for unrestricted access');
      contains(await web.page('/dashboard/plugins'), 'Unrestricted');
      contains(await web.page('/dashboard/tools/activity'), 'grant-unrestricted');

      const setNetwork = enabled => web.action(SETTINGS, 'saveAll', [{ document: null, languages: null, permalinks: null, groups: {},
        network: { enabled, name: 'Desk network', subdomainSuffix: '', defaultTheme: '', defaultPlugins: [], defaultLanguage: '', siteExports: 'request', siteRegistration: false } }]);
      expect((await setNetwork(true))._cossack_return.error).toBe('');
      const vaultState = async () => /data-plugin="?vault"? data-state="?([a-z]+)/.exec(await web.page('/dashboard/network/plugins'))?.[1];
      contains(await web.page('/dashboard/network/plugins'), 'Danger: vault asks for unrestricted access');
      await web.post('/dashboard/network/plugins', { plugin: 'vault', action: 'network' });
      expect(await vaultState()).toBe('available');
      await web.post('/dashboard/network/plugins', { plugin: 'vault', action: 'network', 'accept-unrestricted': 'vault' });
      expect(await vaultState()).toBe('network');
      lacks(await web.page('/dashboard/network/plugins'), 'Danger: vault asks for unrestricted access');
      await web.post('/dashboard/network/plugins', { plugin: 'vault', action: 'available' });
      expect((await setNetwork(false))._cossack_return.error).toBe('');

      const env = { ...process.env, CMS_PASSWORD: 'long password' };
      const help = (await cossack(root, ['support-desk:close-all', '--help'], { env })).stdout;
      expect(help).toContain('Close every open ticket.');
      expect(help).toContain('--reason <string>');
      const ran = JSON.parse((await cossack(root, ['support-desk:close-all', '--reason', 'resolved', '--url', server.origin, '--email', 'ada@example.com', '--json'], { env })
        .catch(error => { throw new Error(`${error.message}\n${error.stdout}\n${error.stderr}`); })).stdout);
      expect(ran).toMatchObject({ ok: true, command: 'support-desk:close-all', data: { result: { closed: 2, reason: 'resolved' } } });
      contains(await web.page('/dashboard/support'), 'Open tickets: 0');
      const counted = JSON.parse((await cossack(root, ['vault:count', '--url', server.origin, '--email', 'ada@example.com', '--json'], { env })).stdout);
      expect(counted.data.result).toMatchObject({ binding: 'string', token: 'string', network: 'function' });
      expect(counted.data.result.settings).toBeGreaterThan(0);
      await expect.poll(() => server.diagnostics().includes('[support-desk] job notify {"closed":2}'), { timeout: 20_000 }).toBe(true);
      const denied = await cossack(root, ['support-desk:close-all', '--url', server.origin, '--email', 'ada@example.com'], { env: { ...env, CMS_PASSWORD: 'wrong password' } }).catch(error => error);
      expect(denied.stderr).toContain('Sign-in failed');
    } finally { await server.close(); }

    const v2 = await packDesk('1.1.0', { manifest: { uniqueSubject: true } });
    trackRoot(v2.directory);
    await cossack(root, ['plugins', 'upgrade', 'support-desk', '--source', v2.tarball, '--json']);
    await build(root);
    server = await productionServer(root, environment);
    try {
      const web = browserless(server.origin, await routeIds(), () => server.diagnostics());
      const session = await web.request('/api/auth/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'ada@example.com', password: 'long password' }) });
      expect(session.status).toBe(200);
      contains(await web.page('/dashboard/plugins'), 'Waiting for a migration of support-desk/tickets.');
      await web.post('/dashboard/tools/schema', {});
      expect(await web.page('/dashboard/tools/schema')).toMatch(/failed and was rolled back/);
      expect(await web.page('/dashboard/plugins')).toMatch(/data-plugin="?support-desk"? data-version="?1\.1\.0"? data-active="?false/);
      contains(await web.page('/dashboard/content/support-desk.tickets'), 'waiting for a schema migration');
      lacks(await web.page('/dashboard'), 'Support desk is active');
      const inactiveEditor = await web.page('/dashboard/content/posts/new');
      lacks(inactiveEditor, 'entry-tab-support-desk-support');
      contains(inactiveEditor, 'Priority');
    } finally { await server.close(); }
  }, 600_000);
});
