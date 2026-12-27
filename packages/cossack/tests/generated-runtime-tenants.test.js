import { changeCloudflareConfig, clientRoot } from './fixtures/cloudflare-project.js';
import http from 'node:http';
import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cleanupRoots, project, cossack, typecheck, vite, productionServer, routeId as servedRouteId } from './fixtures/generated-app.js';
import { browserless } from './fixtures/cms-client.js';
import { createTestServer, textBindings } from './fixtures/test-server.js';

afterEach(cleanupRoots);

const PAGES = ['auth/login/index.ts', 'auth/register/index.ts', 'auth/setup/index.ts', 'dashboard/tenants/index.ts', 'dashboard/users/new/index.ts', 'dashboard/users/[id]/index.ts'];

async function tenants(database) {
  const root = await project('node', ['dashboard'], { database });
  const configFile = path.join(root, 'src/dashboard.config.ts');
  await fs.writeFile(configFile, (await fs.readFile(configFile, 'utf8')).replace('export const dashboard: DashboardConfig = {',
    'export const dashboard: DashboardConfig = {\n  tenants: { enabled: true },'));
  if (database === 'sqlite') await cossack(root, ['migration', 'up', '--json']);
  const expired = file => {
    const db = new DatabaseSync(path.join(root, file));
    try {
      db.prepare("INSERT INTO sessions (id, user_id, kind, created_at, expires_at) VALUES ('expired-session', 'nobody', 'auth', '2020-01-01T00:00:00.000Z', '2020-01-02T00:00:00.000Z')").run();
      db.prepare("INSERT INTO auth_challenges (id, kind, challenge, attempts, expires_at) VALUES ('expired-step', 'totp', 'x', 0, '2020-01-02T00:00:00.000Z')").run();
      db.prepare("INSERT INTO auth_attempts (id, attempts, expires_at) VALUES ('attempt:expired', 3, '2020-01-02T00:00:00.000Z')").run();
    } finally { db.close(); }
  };
  const leftExpired = file => {
    const db = new DatabaseSync(path.join(root, file), { readOnly: true });
    try { return ['sessions', 'auth_challenges', 'auth_attempts'].map(table => db.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE expires_at < '2021'`).get().total); } finally { db.close(); }
  };
  if (database === 'sqlite') expired('database.sqlite');
  await vite(root, []);
  await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
  const manifest = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8'));
  const routeIds = Object.fromEntries(PAGES.map(page => [`/src/pages/${page}`, servedRouteId(manifest, `/src/pages/${page}`)]));
  const server = await productionServer(root, { APP_SECRET: 'generated-tenants-test-secret', SETUP_CODE: 'setup-code-for-tests', TEST_APP_HOST: 'app.test' });
  try {
    const { origin } = server;
    const port = new URL(origin).port;
    const on = host => browserless(`http://${host}:${port}`, routeIds, server.diagnostics, { connect: '127.0.0.1' });
    const [login, register, setup, screen, newUser, userPage] = PAGES;
    const admin = { name: 'Ada', email: 'ada@example.test', password: 'test-password-123' };
    const grace = { name: 'Grace', email: 'grace@example.test', password: 'test-password-456' };

    const owner = on('app.test');
    expect((await owner.action(setup, 'setup', [{ code: 'setup-code-for-tests', ...admin }]))._cossack_redirect).toBe('/dashboard');
    expect((await on('nobody.app.test').request('/auth/login')).status).toBe(404);

    const made = await owner.action(screen, 'create', ['Acme', 'acme']);
    expect(made.error).toBe('');
    expect(made.tenants).toMatchObject([{ name: 'Acme', slug: 'acme', status: 'active', members: 1, address: `http://acme.app.test:${port}` }]);
    expect(made.members).toMatchObject([{ email: admin.email, roles: ['admin'] }]);
    expect((await owner.action(screen, 'create', ['Other', 'acme'])).error).toContain('already exists');
    expect((await owner.action(screen, 'create', ['Bad', 'www'])).error).toContain('reserved');

    const acme = on('acme.app.test');
    if (database === 'sqlite') {
      expect(leftExpired('database.sqlite')).toEqual([0, 0, 0]);
      expired('tenants/acme.sqlite');
      expect(leftExpired('tenants/acme.sqlite')).toEqual([1, 1, 1]);
    }
    expect((await acme.request('/auth/login')).status).toBe(200);
    if (database === 'sqlite') expect(leftExpired('tenants/acme.sqlite')).toEqual([0, 0, 0]);
    expect((await acme.action(login, 'login', [{ email: admin.email, password: admin.password }])).error ?? '').toBe('');
    expect(acme.jar.has('session_id')).toBe(true);
    expect(await acme.page('/dashboard/users')).toContain(admin.email);
    if (database === 'sqlite') {
      const count = file => { const db = new DatabaseSync(path.join(root, file), { readOnly: true }); try { return db.prepare("SELECT COUNT(*) AS total FROM sessions WHERE kind = 'auth'").get().total; } finally { db.close(); } };
      expect([count('database.sqlite'), count('tenants/acme.sqlite')]).toEqual([1, 1]);
    }
    expect((await acme.request('/dashboard/tenants')).status).toBe(404);

    const second = on('app.test');
    await second.action(register, 'register', [grace]);
    expect(second.jar.has('session_id')).toBe(true);
    const stranger = on('acme.app.test');
    expect((await stranger.action(login, 'login', [{ email: grace.email, password: grace.password }])).error).toContain('not a member of Acme');
    expect(stranger.jar.has('session_id')).toBe(false);
    const eve = { name: 'Eve', email: 'eve@example.test', password: 'test-password-789' };
    const own = on('acme.app.test');
    await own.action(register, 'register', [eve]);
    expect(own.jar.has('session_id')).toBe(true);
    expect((await own.request('/dashboard')).status).toBe(200);
    expect(await acme.page('/dashboard/users')).toContain(eve.email);
    expect(await owner.page('/dashboard/users')).not.toContain(eve.email);
    expect((await on('app.test').action(login, 'login', [{ email: eve.email, password: eve.password }])).error).toBe('Invalid credentials');
    const again = on('acme.app.test');
    expect((await again.action(login, 'login', [{ email: eve.email, password: eve.password }])).error ?? '').toBe('');
    expect((await again.action(login, 'login', [{ email: eve.email, password: 'wrong-password-000' }])).error).toBe('Invalid credentials');
    if (database === 'sqlite') {
      const own = file => { const db = new DatabaseSync(path.join(root, file), { readOnly: true }); try { return db.prepare('SELECT email, tenant_account AS own, password_hash IS NOT NULL AS secret FROM users ORDER BY email').all().map(row => [row.email, Number(row.own), Number(row.secret)]); } finally { db.close(); } };
      expect(own('tenants/acme.sqlite')).toEqual([[admin.email, 0, 0], [eve.email, 1, 1]]);
      expect(own('database.sqlite').map(row => row[0])).toEqual([admin.email, grace.email]);
    }
    const frank = { email: 'frank@example.test', password: 'test-password-321' };
    expect((await acme.action(newUser, 'create', [{ name: 'Frank', email: frank.email, password: frank.password, roleIds: [], invite: false }])).error ?? '').toBe('');
    expect((await on('acme.app.test').action(login, 'login', [frank])).error ?? '').toBe('');
    expect((await on('app.test').action(login, 'login', [frank])).error).toBe('Invalid credentials');

    const added = await acme.action(newUser, 'create', [{ name: '', email: grace.email, password: 'not-the-account-password', roleIds: [], invite: false }]);
    expect(added.error ?? '').toBe('');
    const member = on('acme.app.test');
    expect((await member.action(login, 'login', [{ email: grace.email, password: grace.password }])).error ?? '').toBe('');
    expect(member.jar.has('session_id')).toBe(true);

    const membersNow = (await owner.action(screen, 'open', [made.tenants[0].id])).members;
    const idOf = email => membersNow.find(entry => entry.email === email).id;
    const refused = await acme.action(userPage, 'addToken', ['Not mine', 'write', 30], { params: { id: idOf(grace.email) } });
    expect(refused.tokensError).toContain('only its owner');
    expect(refused.newToken ?? '').toBe('');
    await expect(acme.action(userPage, 'resetSecurity', [], { params: { id: idOf(grace.email) } })).rejects.toThrow('only its owner');
    const allowed = await acme.action(userPage, 'addToken', ['For Frank', 'write', 30], { params: { id: idOf(frank.email) } });
    expect([allowed.tokensError ?? '', /^app_/.test(allowed.newToken)]).toEqual(['', true]);

    const mainUsers = await owner.page('/dashboard/users');
    expect(mainUsers).toContain(admin.email);
    expect(mainUsers).toContain(grace.email);
    expect((await owner.action(screen, 'open', [made.tenants[0].id])).members.map(entry => entry.email).sort()).toEqual([admin.email, eve.email, frank.email, grace.email]);

    expect((await owner.action(screen, 'removeMember', [made.tenants[0].id, added.id ?? (await owner.action(screen, 'open', [made.tenants[0].id])).members.find(entry => entry.email === grace.email).id], { state: { selected: made.tenants[0].id } })).error).toBe('');
    expect((await member.request('/dashboard')).status).toBe(302);
    expect((await second.request('/dashboard')).status).toBe(200);

    expect((await owner.action(screen, 'open', [''])).admins).toMatchObject([{ email: admin.email }]);
    expect((await owner.action(screen, 'networkAdmin', [admin.email, false])).error).toContain('last network administrator');
    expect((await second.request('/dashboard/tenants')).status).toBe(302);
    expect((await owner.action(screen, 'networkAdmin', [grace.email, true])).admins.map(entry => entry.email).sort()).toEqual([admin.email, grace.email]);
    await Promise.all([owner.action(screen, 'networkAdmin', [grace.email, false]).catch(() => null), second.action(screen, 'networkAdmin', [admin.email, false]).catch(() => null)]);
    const kept = { owner: (await owner.request('/dashboard/tenants')).status, second: (await second.request('/dashboard/tenants')).status };
    expect([kept.owner, kept.second].sort()).toEqual([200, 302]);
    const restored = kept.owner === 200 ? await owner.action(screen, 'networkAdmin', [grace.email, true]) : await second.action(screen, 'networkAdmin', [admin.email, true]);
    expect(restored.admins.map(entry => entry.email).sort()).toEqual([admin.email, grace.email]);
    expect((await second.action(screen, 'networkAdmin', [admin.email, false])).error).toBe('');
    expect([(await owner.request('/dashboard')).status, (await owner.request('/dashboard/tenants')).status]).toEqual([200, 302]);
    await owner.action(screen, 'networkAdmin', [admin.email, true]).catch(() => null);
    expect((await second.action(screen, 'open', [''])).admins.map(entry => entry.email)).toEqual([grace.email]);
    expect((await second.action(screen, 'networkAdmin', [admin.email, true])).admins.map(entry => entry.email).sort()).toEqual([admin.email, grace.email]);
    const reach = on('acme.app.test');
    expect((await reach.action(login, 'login', [{ email: grace.email, password: grace.password }])).error ?? '').toBe('');
    expect(await reach.page('/dashboard/users')).toContain(admin.email);
    expect((await second.request('/dashboard/tenants')).status).toBe(200);
    expect((await owner.action(screen, 'networkAdmin', [grace.email, false])).error).toBe('');
    expect((await reach.request('/dashboard')).status).toBe(302);

    if (database === 'sqlite') {
      const status = JSON.parse((await cossack(root, ['migration', 'status', '--tenants', '--json'])).stdout);
      expect(status).toMatchObject({ ok: true, data: { tenants: [{ database: 'acme', slug: 'acme' }] } });
      expect(status.data.migrations.length).toBeGreaterThan(5);
      expect(status.data.tenants[0].migrations.map(migration => [migration.name, migration.state])).toEqual(status.data.migrations.map(migration => [migration.name, 'applied']));
      expect((await cossack(root, ['migration', 'up', '--tenants'])).stdout).toContain('[acme] No pending migrations.');
      expect((await cossack(root, ['migration', 'check', '--tenants'])).stdout).toContain('[acme] All migrations are applied and checksums match.');
    }

    expect((await owner.action(screen, 'archive', [made.tenants[0].id, true])).error).toBe('');
    expect((await acme.request('/auth/login')).status).toBe(503);
    expect((await owner.action(screen, 'archive', [made.tenants[0].id, false])).error).toBe('');
    expect((await acme.request('/dashboard')).status).toBe(200);

    const id = made.tenants[0].id;
    const withDomain = await owner.action(screen, 'addDomain', [id, 'app.acme.test']);
    expect(withDomain.error).toBe('');
    expect(withDomain.tenants[0].domains).toEqual([{ host: 'app.acme.test', primary: false, verified: false }]);
    expect((await on('app.acme.test').request('/auth/login')).status).toBe(404);
    const check = await on('app.acme.test').request('/.well-known/cossack-tenant');
    expect([check.status, await check.text()]).toEqual([200, id]);
    expect((await on('other.acme.test').request('/.well-known/cossack-tenant')).status).toBe(404);
    expect((await owner.action(screen, 'verifyDomain', [id, 'app.acme.test'])).error).toContain('does not point at this application yet');
    expect((await owner.action(screen, 'primaryDomain', [id, 'app.acme.test'])).error).toContain('Verify the domain');

    const deleted = await owner.action(screen, 'remove', [id, true]);
    expect(deleted.tenants[0]).toMatchObject({ status: 'deleted', purgedAt: expect.stringMatching(/^\d{4}-/) });
    expect((await acme.request('/auth/login')).status).toBe(404);
    expect((await owner.action(screen, 'remove', [id, false])).tenants[0].status).toBe('active');
    expect((await acme.request('/dashboard')).status).toBe(200);

    expect((await owner.action(screen, 'run', [false])).running).toBe(false);
    expect((await acme.request('/dashboard')).status).toBe(404);
    expect((await owner.request('/dashboard')).status).toBe(200);
    expect((await owner.action(screen, 'run', [true])).running).toBe(true);
    expect((await acme.request('/dashboard')).status).toBe(200);

    const mine = 'dashboard/tenants/register/index.ts';
    routeIds[`/src/pages/${mine}`] = servedRouteId(manifest, `/src/pages/${mine}`);
    expect((await second.action(mine, 'register', ['Globex', 'globex'])).error).toContain('closed');
    expect((await owner.action(screen, 'register', [true])).registration).toBe(true);
    const registered = await second.action(mine, 'register', ['Globex', 'globex']);
    expect([registered.error, registered.mine]).toEqual(['', [{ name: 'Globex', address: `http://globex.app.test:${port}` }]]);
    const globex = on('globex.app.test');
    expect((await globex.action(login, 'login', [{ email: grace.email, password: grace.password }])).error ?? '').toBe('');
    expect(await globex.page('/dashboard/users')).toContain(grace.email);
    expect((await second.request('/dashboard/tenants')).status).toBe(302);

    const fresh = 'test-password-new';
    await owner.action(userPage, 'applyPasswordChange', [{ password: fresh, current: admin.password, confirm: fresh }], { params: { id: idOf(admin.email) } });
    expect((await owner.request('/dashboard')).status).toBe(200);
    await owner.action(userPage, 'applyPasswordChange', [{ password: fresh, current: '', confirm: fresh }], { params: { id: idOf(grace.email) } });
    expect([(await second.request('/dashboard')).status, (await globex.request('/dashboard')).status]).toEqual([302, 302]);
    expect((await on('app.test').action(login, 'login', [{ email: grace.email, password: fresh }])).error ?? '').toBe('');
  } finally { await server.close(); }
}

it('runs tenants with a database each on SQLite', () => tenants('sqlite'), 300000);
it('runs tenants with a database each on a RomeDB file', () => tenants('romedb'), 300000);

it('gives each tenant of a Cloudflare application a Durable Object with its own database, without a deploy', async () => {
  const root = await project('cloudflare', ['dashboard'], { database: 'd1' });
  const configFile = path.join(root, 'src/dashboard.config.ts');
  await fs.writeFile(configFile, (await fs.readFile(configFile, 'utf8')).replace('export const dashboard: DashboardConfig = {',
    'export const dashboard: DashboardConfig = {\n  tenants: { enabled: true },'));
  await fs.mkdir(path.join(root, 'src/pages/api'), { recursive: true });
  await fs.writeFile(path.join(root, 'src/pages/api/prepare.ts'), `import { defineApi } from '@cossackframework/framework/api';
import { applyPendingMigrations } from '@cossackframework/database';
import { createRequestORM, type ORMEnvironment } from '../../orm/factory';
import { migrations } from '../../migrations';

export const GET = defineApi({ handler: async ({ c }) => {
  const orm = await createRequestORM(c.env as unknown as ORMEnvironment);
  await orm.run(() => applyPendingMigrations(orm, migrations));
  return c.json({ ok: true });
} });
`);
  await changeCloudflareConfig(root, config => { config.vars = { ...config.vars, SETUP_CODE: 'setup-code-for-tests' }; });
  await typecheck(root, 'Cloudflare tenants');
  await vite(root, []);
  const manifest = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8'));
  const routeIds = Object.fromEntries(PAGES.map(page => [`/src/pages/${page}`, servedRouteId(manifest, `/src/pages/${page}`)]));
  const server = createTestServer({ workers: [{ projectDir: root, envOverrides: textBindings({ APP_SECRET: 'generated-tenants-test-secret', APP_URL: 'http://app.test' }) }] });
  try {
    const { port } = new URL((await server.listen()).url);
    const on = host => browserless(`http://${host}:${port}`, routeIds, () => '', { connect: '127.0.0.1' });
    const [login, register, setup, screen] = PAGES;
    const admin = { name: 'Ada', email: 'ada@example.test', password: 'test-password-123' };
    const owner = on('app.test');
    expect((await owner.request('/api/prepare')).status).toBe(200);
    await owner.action(setup, 'setup', [{ code: 'setup-code-for-tests', ...admin }]);
    expect((await owner.action(screen, 'create', ['Acme', 'acme'])).error).toBe('');
    expect((await owner.action(screen, 'create', ['Globex Labs', 'globex-labs'])).error).toBe('');

    const eve = { name: 'Eve', email: 'eve@example.test', password: 'test-password-789' };
    const acme = on('acme.app.test');
    await acme.action(register, 'register', [eve]);
    expect((await acme.request('/dashboard')).status).toBe(200);
    expect((await on('globex-labs.app.test').action(login, 'login', [{ email: eve.email, password: eve.password }])).error).toBe('Invalid credentials');
    for (const [host, members] of [['acme.app.test', [admin.email, eve.email]], ['globex-labs.app.test', [admin.email]]]) {
      const browser = on(host);
      expect((await browser.action(login, 'login', [{ email: admin.email, password: admin.password }])).error ?? '').toBe('');
      const users = await browser.page('/dashboard/users');
      for (const email of [admin.email, eve.email]) expect(users.includes(email), `${host} ${email}`).toBe(members.includes(email));
    }
    expect(await owner.page('/dashboard/users')).not.toContain(eve.email);
  } finally { await server.close(); }
}, 300000);

it('signs in once for every host with shared sign-in', async () => {
  const root = await project('node', ['dashboard'], { database: 'sqlite' });
  const configFile = path.join(root, 'src/dashboard.config.ts');
  await fs.writeFile(configFile, (await fs.readFile(configFile, 'utf8')).replace('export const dashboard: DashboardConfig = {',
    "export const dashboard: DashboardConfig = {\n  tenants: { enabled: true, signIn: 'shared', verifyDomains: false },"));
  await cossack(root, ['migration', 'up', '--json']);
  await vite(root, []);
  await vite(root, ['--ssr', 'src/index.ts', '--outDir', 'dist/server']);
  const manifest = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8'));
  const routeIds = Object.fromEntries(PAGES.map(page => [`/src/pages/${page}`, servedRouteId(manifest, `/src/pages/${page}`)]));
  const server = await productionServer(root, { APP_SECRET: 'generated-tenants-test-secret', SETUP_CODE: 'setup-code-for-tests', TEST_APP_HOST: 'app.test' });
  try {
    const port = new URL(server.origin).port;
    const on = host => browserless(`http://${host}:${port}`, routeIds, server.diagnostics, { connect: '127.0.0.1' });
    const [login, register, setup, screen] = PAGES;
    const admin = { name: 'Ada', email: 'ada@example.test', password: 'test-password-123' };
    const main = on('app.test');
    await main.action(setup, 'setup', [{ code: 'setup-code-for-tests', ...admin }]);
    expect((await main.action(screen, 'create', ['Acme', 'acme'])).error).toBe('');
    const pathOf = response => { const url = new URL(response.headers.get('location'), 'http://app.test'); return [url.hostname, url.pathname + url.search]; };
    const fetchForeign = async () => {
      const body = new URLSearchParams({ host: 'app.acme.test', state: 's'.repeat(32) }).toString();
      return new Promise((resolve, reject) => {
        const outgoing = http.request({ host: '127.0.0.1', port, path: '/auth/tenant/redirect', method: 'POST', headers: { host: `app.test:${port}`, origin: 'http://evil.test', 'sec-fetch-site': 'cross-site',
          'content-type': 'application/x-www-form-urlencoded', 'content-length': String(Buffer.byteLength(body)), cookie: [...main.jar].map(([name, value]) => `${name}=${value}`).join('; ') } }, incoming => { incoming.resume(); resolve(incoming.statusCode); });
        outgoing.on('error', reject);
        outgoing.end(body);
      });
    };

    const acme = on('acme.app.test');
    const start = await acme.request('/dashboard/users');
    expect(start.status).toBe(302);
    const second = await acme.request('/auth/tenant/start?next=/dashboard/roles');
    expect([...acme.jar.keys()].filter(name => name.startsWith('tenant_state_'))).toHaveLength(2);
    const [mainHost, issue] = pathOf(start);
    expect([mainHost, issue.split('?')[0]]).toEqual(['app.test', '/auth/tenant/redirect']);
    const sessionsOf = (file, write) => { const db = new DatabaseSync(path.join(root, file)); try { if (write) db.exec(write); return db.prepare("SELECT second_factor AS factor FROM sessions WHERE kind = 'auth'").all().map(row => row.factor); } finally { db.close(); } };
    expect(sessionsOf('database.sqlite', "UPDATE sessions SET second_factor = 1 WHERE kind = 'auth'")).toEqual([1]);
    const issued = await main.request(issue);
    expect(issued.status).toBe(302);
    const [tenantHost, callback] = pathOf(issued);
    expect([tenantHost, callback.split('?')[0]]).toEqual(['acme.app.test', '/auth/tenant/callback']);
    expect((await on('acme.app.test').request(callback)).status).toBe(400);
    const done = await acme.request(callback);
    expect([done.status, done.headers.get('location')]).toEqual([302, '/dashboard/users']);
    expect(acme.jar.has('session_id')).toBe(true);
    expect(await acme.page('/dashboard/users')).toContain(admin.email);
    expect(sessionsOf('tenants/acme.sqlite')).toEqual([1]);
    expect((await acme.request(callback)).status).toBe(400);
    const other = await acme.request(pathOf(await main.request(pathOf(second)[1]))[1]);
    expect([other.status, other.headers.get('location')]).toEqual([302, '/dashboard/roles']);

    const grace = { name: 'Grace', email: 'grace@example.test', password: 'test-password-456' };
    await on('app.test').action(register, 'register', [grace]);
    expect((await main.action(screen, 'addMember', [(await main.action(screen, 'open', [''])).tenants[0].id, grace.email])).error).toBe('');
    const tenantSide = on('acme.app.test');
    const mainSide = on('app.test');
    const [, auto] = pathOf(await tenantSide.request('/dashboard'));
    expect(auto).toContain('auto=1');
    const returned = await mainSide.request(auto);
    expect([returned.status, returned.headers.get('location')]).toEqual([302, `http://acme.app.test:${port}/auth/login`]);
    const page = await tenantSide.request('/auth/login');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('/auth/tenant/start');
    const [, toMain] = pathOf(await tenantSide.request('/auth/tenant/start'));
    expect(toMain).not.toContain('auto=1');
    const asked = await mainSide.request(toMain);
    expect([asked.status, asked.headers.get('location')]).toEqual([302, '/auth/login']);
    expect((await mainSide.action(login, 'login', [{ email: grace.email, password: grace.password }])).error ?? '').toBe('');
    const resumed = await mainSide.request('/dashboard');
    expect(resumed.status).toBe(302);
    expect(pathOf(resumed)[1].split('?')[0]).toBe('/auth/tenant/redirect');
    const [, back] = pathOf(await mainSide.request(pathOf(resumed)[1]));
    expect((await tenantSide.request(back)).status).toBe(302);
    expect((await tenantSide.request('/dashboard')).status).toBe(200);

    await mainSide.request('/dashboard');
    const layout = 'dashboard/layout.ts';
    for (const file of [layout, 'dashboard/index.ts']) routeIds[`/src/pages/${file}`] = servedRouteId(manifest, `/src/pages/${file}`);
    expect((await mainSide.action(layout, 'doLogout', [], { page: 'dashboard/index.ts' }))._cossack_redirect).toBe('/auth/login');
    expect((await mainSide.request('/dashboard')).status).toBe(302);
    expect((await tenantSide.request('/dashboard')).status).toBe(302);
    expect((await acme.request('/dashboard')).status).toBe(200);

    const id = (await main.action(screen, 'open', [''])).tenants[0].id;
    expect((await main.action(screen, 'addDomain', [id, 'app.acme.test'])).tenants[0].domains).toEqual([{ host: 'app.acme.test', primary: false, verified: true }]);
    expect((await on('app.acme.test').request('/auth/tenant/callback')).status).toBe(400);
    const ownState = 's'.repeat(32);
    const consent = await main.request(`/auth/tenant/redirect?host=app.acme.test&state=${ownState}`);
    expect([consent.status, consent.headers.get('location'), (await consent.text()).includes('Sign in to Acme?')]).toEqual([200, null, true]);
    const unasked = await main.request(`/auth/tenant/redirect?host=app.acme.test&state=${ownState}&auto=1`);
    expect([unasked.status, unasked.headers.get('location')]).toEqual([302, `http://app.acme.test:${port}/auth/login`]);
    expect(await fetchForeign()).toBe(403);
    const confirmed = await main.post('/auth/tenant/redirect', { host: 'app.acme.test', state: ownState });
    expect([confirmed.status, ...pathOf(confirmed).map(part => part.split('?')[0])]).toEqual([302, 'app.acme.test', '/auth/tenant/callback']);
    const primary = await main.action(screen, 'primaryDomain', [id, 'app.acme.test']);
    expect(primary.error).toBe('');
    expect(primary.tenants[0]).toMatchObject({ address: `http://app.acme.test:${port}`, domains: [{ host: 'app.acme.test', primary: true, verified: true }] });
    const moved = await acme.request('/dashboard/users?page=2');
    expect([moved.status, moved.headers.get('location')]).toEqual([301, `http://app.acme.test:${port}/dashboard/users?page=2`]);
  } finally { await server.close(); }
}, 300000);
