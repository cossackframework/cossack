import { afterEach, describe, expect, it, vi } from 'vitest';
import { transformSync } from 'esbuild';
import { renderRecipe, resolveRecipe } from '../src/index.js';
import { OAuthError, createCredentialVerifier, createSessionManager, hashPassword, verifyPassword } from '../../auth/src/index.ts';
import { input, isClientVisibleError, ClientVisibleError } from '../../core/dist/index.js';

afterEach(() => vi.unstubAllGlobals());

async function generatedAuth() {
  const files = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'auth', oauth: 'github',
    features: ['dashboard'], dashboardModules: ['sessions'] }), { servedFiles: true });
  const source = files.get('src/auth.ts').content.toString();
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022' });
  const Session = { find: vi.fn(), findOne: vi.fn(), delete: vi.fn(async () => ({ meta: { rowsAffected: 1 } })), insert: vi.fn() };
  Session.findOne.mockResolvedValue(sessionRow({ id: ownerContext().cookie }));
  const sql = vi.fn(async () => ({ rows: [], meta: { rowsAffected: 1 } }));
  // The stub records a JSON value as the text every database receives.
  sql.json = value => JSON.stringify(value);
  const User = { findOne: vi.fn(), insert: vi.fn(), update: vi.fn() };
  const OAuthAccount = { findOne: vi.fn(), insert: vi.fn(), delete: vi.fn() };
  let provider;
  const createSession = vi.fn();
  const setCookie = vi.fn();
  // Tests that send mail set `mail.sender`; `request.context` stands for the request being answered.
  const mail = { sender: null };
  const request = { context: undefined };
  const security = {
    signInBegin: vi.fn(async () => ({ ok: true })), signInSucceeded: vi.fn(), attempt: vi.fn(async () => true), release: vi.fn(),
    sha256Hex: async text => `hash:${text}`, randomToken: () => 'T'.repeat(43), RESET_REQUESTS: { windowMs: 3_600_000, perEmail: 3, perAddress: 10 },
    requiresCode: vi.fn(async () => false), hasSecondFactor: vi.fn(async () => false), reset: vi.fn(),
    purgeExpired: vi.fn(), purgeAttempts: vi.fn(),
    createChallenge: vi.fn(async () => 'pending-sign-in'),
  };
  const modules = {
    'hono/cookie': { getCookie: c => c?.cookie, setCookie },
    '@cossackframework/auth': { createAuth: (options) => { provider = options; return { createSession }; }, createOAuth: vi.fn(), OAuthError,
      createCredentialVerifier, createSessionManager, hashPassword, verifyPassword, totpUri: vi.fn() },
    '@cossackframework/auth/passkeys': {},
    '@cossackframework/database': { MoreThan: (value) => value, LessThan: (value) => value, In: (values) => values, sql },
    '@cossackframework/core': { ClientVisibleError: Error, getClientIp: () => '203.0.113.7', getRequestContext: () => request.context },
    uqr: { renderSVG: vi.fn() },
    './brand': { siteName: async () => 'Test', mainSiteName: async () => 'Test' },
    './mail': { mailer: () => mail.sender },
    './avatars': { avatarUploads: false, storeAvatar: vi.fn() },
    './auth-events': { authEvents: { beforeRegister: async draft => ({ name: draft.name }), registered: async () => {}, signedIn: async () => {} } },
    './lib/permissions': { ALL_PERMISSIONS: [] },
    '@/models/Role': { Role: { findOne: vi.fn(), insert: vi.fn() } },
    '@/models/UserRole': { UserRole: { insert: vi.fn() } },
    // Second factors and sign-in limits have their own tests; here every attempt is allowed.
    './services/security': security,
    './services/api-tokens': { revokeAll: vi.fn() },
    './services/admin-guard': { deleteAccountRow: vi.fn(async () => true) },
    './lib/uuid': { uuidv7: () => 'generated-id' },
    // The project's choices, as src/dashboard.config.ts states them for this recipe.
    './auth-options': { authOptions: { authMethods: ['credentials', 'magic-link', 'oauth'], oauth: ['github'], modules: ['sessions'], dashboard: true, redirectAfterLogin: '/dashboard',
      registration: { open: true, verifyEmail: false, approve: false, defaultRole: '' },
      security: { requireTwoFactor: false, twoFactorRoles: [] }, tenants: { enabled: false, signIn: 'host' }, tokenPrefix: 'app', setupCodeVariable: 'SETUP_CODE', recoveryCodeVariable: 'RECOVERY_CODE', accountLabels: { shared: 'Shared account', sharedNotice: 'Shared.' } } },
    '@/models/User': { User },
    '@/models/Session': { Session },
    '@/models/OAuthAccount': { OAuthAccount },
    '@/models/TenantMember': { TenantMember: { delete: vi.fn() } },
    // Tenants are off: account code runs where it is, and every request is the main tenant's.
    './tenants': { accounts: work => work(), inTenant: work => work(), currentTenant: () => null, tenantOrigin: () => null,
      sharedSignIn: false, hostName: () => '', mainHost: () => '', tenantOfHost: async () => null, withTenant: (_tenant, work) => work(),
      asMainAccount: work => work(), asTenantAccount: work => work(), markTenantAccountRequest: () => {}, tenantAccountHome: () => false },
    '@/models/TenantHandoff': { TenantHandoff: { delete: vi.fn() } },
    '@/models/TenantSession': { TenantSession: { find: async () => [], delete: vi.fn(), upsert: vi.fn() } },
    '@/models/Tenant': { Tenant: { findOne: async () => null } },
    './services/tenants': {},
  };
  const module = { exports: {} };
  // Execute the generated module, with only its database/provider boundary mocked.
  new Function('require', 'module', 'exports', code)((name) => {
    if (!(name in modules)) throw new Error(`Unexpected dependency: ${name}`);
    return modules[name];
  }, module, module.exports);
  return { api: module.exports, provider, Session, User, OAuthAccount, createSession, setCookie, sql, files, security, mail, request, authOptions: modules['./auth-options'].authOptions };
}

const ownerContext = () => ({ cookie: 'CURRENT_PRIVATE_BEARER', get: () => ({ id: 'member' }),
  req: { header: () => undefined, raw: new Request('http://localhost/') } });
const sessionRow = (overrides = {}) => ({ id: 'PRIVATE_AUTH_BEARER', publicId: crypto.randomUUID(), userId: 'member',
  createdAt: new Date(Date.now() - 1000), expiresAt: new Date(Date.now() + 60000), kind: 'auth', meta: null,
  location: null, userAgent: null, ipAddress: null, data: { credential: 'PRIVATE_SESSION_DATA' }, ...overrides });

function generatedSessionsPage(files, api) {
  // Decorators and rendering are irrelevant to exercising the generated methods.
  // Native acceptance separately verifies the real SSR/RPC authorization boundary.
  const source = files.get('src/pages/dashboard/sessions/index.ts')?.content.toString();
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022',
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true } } });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (name === '@cossackframework/core') return { Cossack: class {}, Page: () => () => {}, State: () => () => {}, Server: () => () => {} };
    if (name === '#app/auth') return api;
    if (name === '#app/dashboard/session-list') return { sessionTable: () => null };
    if (name === '@cossackframework/ui/blocks') return { notice: () => null, pageHeader: () => null };
    if (name === 'hono/cookie') return { getCookie: c => c?.cookie };
    if (name === '@cossackframework/ui' || name.startsWith('@cossackframework/solar-icons/')) return {};
    if (name === '@cossackframework/renderer') return {};
    throw new Error(`Unexpected page dependency: ${name}`);
  }, module, module.exports);
  return new module.exports.default();
}

function generatedFormPage(files, name, api, bot = { passes: true }, authMethods = ['credentials', 'magic-link', 'oauth']) {
  const module = { exports: {} };
  const schemaModule = { exports: {} };
  const schemaCode = transformSync(files.get('src/auth-input.ts').content.toString(), { loader: 'ts', format: 'cjs' }).code;
  new Function('require', 'module', 'exports', schemaCode)(() => ({ input }), schemaModule, schemaModule.exports);
  const code = transformSync(files.get(`src/pages/auth/${name}/index.ts`).content.toString(), { loader: 'ts', format: 'cjs',
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true } } }).code;
  const decorator = () => () => {};
  new Function('require', 'module', 'exports', code)(name => {
    if (name === '@cossackframework/core') return { Cossack: class {}, isClientVisibleError, ClientVisibleError, storeRules: v => v,
      Page: decorator, State: decorator, ClientState: decorator, ClientStore: decorator,
      Validate: decorator, Client: decorator, Server: decorator };
    // Accounts without a second factor sign in after the password.
    if (name === '#app/auth') return { beginTwoFactor: async () => null, twoFactorAvailable: false, TWO_FACTOR_COOKIE: 'two_factor', ...api };
    if (name === '#app/auth-input') return schemaModule.exports;
    if (name === '#app/auth-bot-check') return { botCheckKey: () => null, passesBotCheck: async () => bot.passes };
    if (name === '#app/auth-bot-token') return { botCheckToken: () => '', BOT_CHECK_FAILED: 'The check against bots failed. Try again.' };
    if (name === '#app/passkeys.client') return { usePasskey: vi.fn() };
    if (name === '#app/auth-options') return { authOptions: { authMethods, oauth: ['github'] } };
    if (name === '#app/auth-providers') return { OAUTH_PROVIDER_ICONS: {}, OAUTH_PROVIDER_LABELS: {} };
    if (name === 'hono/cookie') return { setCookie: vi.fn(), getCookie: vi.fn(), deleteCookie: vi.fn() };
    if (name === '@cossackframework/ui' || name === '@cossackframework/renderer') return {};
    throw new Error(`Unexpected form dependency: ${name}`);
  }, module, module.exports);
  const page = new module.exports.default();
  page.c = { header: vi.fn(), req: { url: 'https://fixture.test/auth/login', query: () => 'fixture-token' } };
  page.redirect = vi.fn();
  return page;
}

describe('generated auth security', () => {
  it('captures no bearer and rejects the same reference after token rotation', async () => {
    const { provider, Session } = await generatedAuth();
    const original = sessionRow(); Session.findOne.mockResolvedValue(original);
    const captured = await provider.realtime.capture(original.id, original.userId, ownerContext());
    expect(captured).toEqual({ reference: original.publicId, fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(JSON.stringify(captured)).not.toContain(original.id);
    expect(await provider.realtime.validate(captured, ownerContext())).toBe(original.userId);
    expect(Session.findOne).toHaveBeenCalledWith({ where: { publicId: original.publicId } });
    expect(Session.findOne).toHaveBeenLastCalledWith({ where: { id: original.id } });
    Session.findOne.mockResolvedValue({ ...original, id: 'ROTATED_PRIVATE_BEARER' });
    expect(await provider.realtime.validate(captured, ownerContext())).toBeNull();
    const replacement = await provider.realtime.capture('ROTATED_PRIVATE_BEARER', original.userId, ownerContext());
    expect(replacement.reference).toBe(captured.reference); expect(replacement.fingerprint).not.toBe(captured.fingerprint);
    expect(await provider.realtime.validate(replacement, ownerContext())).toBe(original.userId);
  });

  it('rejects revoked, expired and wrong-purpose realtime identities', async () => {
    const { provider, Session } = await generatedAuth(); const row = sessionRow();
    Session.findOne.mockResolvedValue(row); const captured = await provider.realtime.capture(row.id, row.userId, ownerContext());
    for (const stored of [null, { ...row, expiresAt: new Date(0) }, { ...row, expiresAt: new Date(NaN) },
      { ...row, createdAt: new Date(Date.now() + 120_000), expiresAt: new Date(Date.now() + 240_000) }, { ...row, createdAt: new Date(NaN) }, { ...row, kind: 'password_reset' },
      { ...row, kind: 'oauth_state', data: { provider: 'github' } }]) {
      Session.findOne.mockResolvedValue(stored); expect(await provider.realtime.validate(captured, ownerContext())).toBeNull();
    }
    Session.findOne.mockResolvedValue({ ...row, userId: 'another-owner' });
    await expect(provider.realtime.capture(row.id, row.userId, ownerContext())).rejects.toThrow('Session ended');
    Session.findOne.mockClear();
    for (const value of [null, [], {}, { ...captured, fingerprint: row.id }, { ...captured, reference: row.id }]) {
      expect(await provider.realtime.validate(value, ownerContext())).toBeNull();
    }
    expect(Session.findOne).not.toHaveBeenCalled();
  });

  it('creates an independent management reference without changing the auth purpose', async () => {
    const { api, Session } = await generatedAuth();
    const created = await api.authSessions.create('member', ownerContext());
    const row = Session.insert.mock.calls[0][0];
    expect(row.publicId).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.publicId).not.toBe(created.session.id);
    expect(row.id).toBe(created.session.id);
    expect(row.kind).toBe('auth');
    expect(row.meta).toBeNull();
    expect(created.headers.get('set-cookie')).not.toContain(row.publicId);
  });

  it('lists safe references and excludes credentials, storage data, other owners and token purposes', async () => {
    const { api, Session } = await generatedAuth();
    const current = sessionRow({ id: ownerContext().cookie, meta: { credential: 'PRIVATE_META' } });
    Session.find.mockResolvedValue([current, sessionRow({ kind: 'password_reset' }),
      sessionRow({ kind: 'oauth_state' }), sessionRow({ userId: 'victim' }), sessionRow({ expiresAt: new Date(0) })]);
    expect(await api.listUserSessions(ownerContext())).toEqual([{ reference: current.publicId,
      createdAt: current.createdAt.toISOString(), expiresAt: current.expiresAt.toISOString(), current: true,
      location: null, userAgent: null, ipAddress: null }]);
    expect(JSON.stringify(await api.listUserSessions(ownerContext()))).not.toContain('PRIVATE');
  });

  it('conditionally assigns legacy references and reads the winner from storage', async () => {
    const { api, Session, sql } = await generatedAuth();
    const legacy = sessionRow({ publicId: null });
    const winner = { ...legacy, publicId: crypto.randomUUID() };
    Session.find.mockResolvedValue([legacy]);
    sql.mockResolvedValue({ meta: { rowsAffected: 0 } }); // Another listing won.
    Session.findOne.mockResolvedValue(winner);
    expect((await api.listUserSessions(ownerContext()))[0].reference).toBe(winner.publicId);
    expect(sql.mock.calls[0][0].join('?')).toContain('public_id IS NULL');
    Session.findOne.mockResolvedValue(null); // Rotation/revocation won before re-read.
    expect(await api.listUserSessions(ownerContext())).toEqual([]);
  });

  it('rejects a stored bearer token as the public reference', async () => {
    const { api, Session } = await generatedAuth();
    const id = crypto.randomUUID();
    Session.find.mockResolvedValue([sessionRow({ id, publicId: id })]);
    await expect(api.listUserSessions(ownerContext())).rejects.toThrow('Invalid session management reference.');
  });

  it('requires the trusted request actor for listing and every revocation', async () => {
    const { api, Session, sql } = await generatedAuth();
    for (const context of [{ cookie: 'token', get: () => undefined }, { get: () => ({ id: 'member' }) }]) {
      await expect(api.listUserSessions(context)).rejects.toThrow('Sign in');
      await expect(api.revokeSession(context, crypto.randomUUID())).rejects.toThrow('Sign in');
      await expect(api.revokeAllUserSessions(context)).rejects.toThrow('Sign in');
    }
    expect(Session.find).not.toHaveBeenCalled();
    expect(sql).not.toHaveBeenCalled();
  });

  it('rejects bearer-shaped revoke input and scopes accepted references in one SQL operation', async () => {
    const { api, sql, Session } = await generatedAuth();
    expect(await api.revokeSession(ownerContext(), 'PRIVATE_AUTH_BEARER')).toBe(false);
    expect(await api.revokeSession(ownerContext(), { reference: crypto.randomUUID() })).toBe(false);
    expect(sql).not.toHaveBeenCalled();
    const reference = crypto.randomUUID();
    expect(await api.revokeSession(ownerContext(), reference)).toBe(true);
    const current = await Session.findOne();
    expect(sql.mock.calls[0].slice(1, 6)).toEqual([reference, 'member', ownerContext().cookie, current.publicId, 'auth']);
    sql.mockResolvedValue({ meta: { rowsAffected: 0 } });
    expect(await api.revokeSession(ownerContext(), reference)).toBe(false);
  });

  it.each(['init', 'revoke', 'revokeAllExceptCurrent', 'revokeAll'])('keeps storage failures out of dashboard %s state', async method => {
    const { api, files, Session, sql } = await generatedAuth();
    Session.find.mockRejectedValue(new Error('PRIVATE_DATABASE_PASSWORD'));
    sql.mockRejectedValue(new Error('PRIVATE_DATABASE_PASSWORD'));
    const page = generatedSessionsPage(files, api);
    page.c = ownerContext();
    await page[method](crypto.randomUUID());
    expect(page.error).toBe(method === 'init' ? 'Could not load sessions.'
      : method === 'revoke' ? 'Could not revoke session.' : 'Could not revoke sessions.');
    expect(JSON.stringify({ error: page.error, sessions: page.sessions })).not.toContain('PRIVATE_DATABASE_PASSWORD');
  });

  it('keeps rotation failures out of page state and only redirects after applying the replacement cookie', async () => {
    const { files } = await generatedAuth();
    const rotate = vi.fn().mockRejectedValueOnce(new Error('PRIVATE_STORAGE')).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ headers: new Headers({ 'set-cookie': 'replacement' }) });
    const page = generatedSessionsPage(files, { authSessions: { cookieName: 'session_id', rotate } });
    page.c = { ...ownerContext(), header: vi.fn() }; page.redirect = vi.fn();
    for (let i = 0; i < 2; i++) {
      await page.rotateCurrent();
      expect(page.error).toBe('Could not rotate session. Try again.');
      expect(page.c.header).not.toHaveBeenCalled(); expect(page.redirect).not.toHaveBeenCalled();
    }
    await page.rotateCurrent();
    expect(rotate).toHaveBeenLastCalledWith(ownerContext().cookie, page.c);
    expect(page.error).toBe(''); expect(page.c.header).toHaveBeenCalledWith('set-cookie', 'replacement');
    expect(page.redirect).toHaveBeenCalledWith('/dashboard/sessions');
    expect(page.c.header.mock.invocationCallOrder[0]).toBeLessThan(page.redirect.mock.invocationCallOrder[0]);
  });

  it.each([
    ['login', 'login', { email: 'invalid', password: 'short' }, 'loginUser'],
    ['login', 'login', { email: 'a'.repeat(180) + '@example.test', password: 'valid-password' }, 'loginUser'],
    ['register', 'register', { name: '', email: 'valid@example.test', password: '🙂'.repeat(257) }, 'registerUser'],
    ['forgot-password', 'requestReset', { email: ['invalid'] }, 'requestPasswordReset'],
    ['reset-password', 'doReset', { token: '', password: 'valid-password' }, 'resetPassword'],
  ])('validates native generated %s calls before touching credentials or storage', async (name, method, submitted, helper) => {
    const { files } = await generatedAuth();
    const api = { [helper]: vi.fn() };
    const page = generatedFormPage(files, name, api);
    await expect(page[method](submitted)).rejects.toThrow();
    expect(api[helper]).not.toHaveBeenCalled(); expect(page.c.header).not.toHaveBeenCalled();
  });

  it.each([
    ['login', 'login', { email: 'valid@example.test', password: 'valid-password' }, 'loginUser', 'Could not sign in. Try again.'],
    ['register', 'register', { name: '', email: 'valid@example.test', password: 'valid-password' }, 'registerUser', 'Could not create the account. Try again or sign in.'],
    ['reset-password', 'doReset', { token: 'token', password: 'valid-password', confirm: 'valid-password' }, 'resetPassword', 'Could not reset the password. Request a new reset link.'],
  ])('redacts storage failures in the actual generated %s method', async (name, method, submitted, helper, message) => {
    const { files } = await generatedAuth();
    const page = generatedFormPage(files, name, { [helper]: vi.fn().mockRejectedValue(new Error('PRIVATE_DATABASE')) });
    await page[method](submitted);
    expect(page.error).toBe(message); expect(page.c.header).not.toHaveBeenCalled(); expect(page.redirect).not.toHaveBeenCalled();
  });

  it.each([
    ['login', 'login', { email: 'valid@example.test', password: 'valid-password', turnstile: 'bad' }, 'loginUser'],
    ['register', 'register', { name: '', email: 'valid@example.test', password: 'valid-password', turnstile: 'bad' }, 'registerUser'],
  ])('refuses a generated %s whose bot check fails before touching credentials', async (name, method, submitted, helper) => {
    const { files } = await generatedAuth();
    const api = { [helper]: vi.fn() };
    const page = generatedFormPage(files, name, api, { passes: false });
    await page[method](submitted);
    expect(page.error).toBe('The check against bots failed. Try again.');
    expect(api[helper]).not.toHaveBeenCalled(); expect(page.c.header).not.toHaveBeenCalled(); expect(page.redirect).not.toHaveBeenCalled();
  });

  it('refuses a generated reset request whose bot check fails before touching accounts', async () => {
    const { files } = await generatedAuth();
    const requestPasswordReset = vi.fn();
    const page = generatedFormPage(files, 'forgot-password', { requestPasswordReset }, { passes: false });
    await expect(page.requestReset({ email: 'valid@example.test', turnstile: 'bad' })).rejects.toThrow('The check against bots failed. Try again.');
    expect(requestPasswordReset).not.toHaveBeenCalled();
  });

  it('refuses a reset whose confirmation differs before touching credentials', async () => {
    const { files } = await generatedAuth();
    const resetPassword = vi.fn();
    const page = generatedFormPage(files, 'reset-password', { resetPassword });
    await page.doReset({ token: 'token', password: 'valid-password', confirm: 'valid-passwort' });
    expect(page.error).toBe('The passwords do not match'); expect(resetPassword).not.toHaveBeenCalled(); expect(page.redirect).not.toHaveBeenCalled();
  });

  it('only preserves the known duplicate account error and does not copy arbitrary visible errors', async () => {
    const { files } = await generatedAuth();
    const registerUser = vi.fn().mockRejectedValueOnce(new ClientVisibleError('An account with this email already exists.'))
      .mockRejectedValueOnce(new ClientVisibleError('PRIVATE_VISIBLE_ERROR'));
    const page = generatedFormPage(files, 'register', { registerUser });
    const data = { name: '', email: 'valid@example.test', password: 'valid-password' };
    await page.register(data); expect(page.error).toBe('An account with this email already exists.');
    await page.register(data); expect(page.error).toBe('Could not create the account. Try again or sign in.');
  });

  it('discards reset-request storage exceptions at the server boundary', async () => {
    const { files } = await generatedAuth();
    const page = generatedFormPage(files, 'forgot-password', {
      requestPasswordReset: vi.fn().mockRejectedValue(new Error('PRIVATE_DATABASE')),
    });
    await expect(page.requestReset({ email: 'valid@example.test' }))
      .rejects.toThrow('Could not send the reset link. Try again.');
  });

  it.each(['login', 'register', 'forgot-password', 'reset-password'])('retains a browser draft and fixed feedback after a failed %s request', async name => {
    const { files } = await generatedAuth();
    const page = generatedFormPage(files, name, {});
    page.form = { name: 'Draft', email: 'draft@example.test', password: 'PRIVATE_DRAFT' };
    page.validateAll = vi.fn().mockResolvedValue(true);
    for (const method of ['login', 'register', 'requestReset', 'doReset']) page[method] = vi.fn().mockRejectedValue(new Error('PRIVATE_TRANSPORT'));
    await page.handleSubmit({ preventDefault() {} });
    expect(page.error).not.toContain('PRIVATE_TRANSPORT'); expect(page.error).toMatch(/^Could not /);
    expect(page.form.password).toBe('PRIVATE_DRAFT');
    if (name === 'forgot-password') expect(page.submitted).toBe(false);
  });

  it('protects the current stable reference during bulk revocation and rejects an already-rotated caller', async () => {
    const { api, Session, sql } = await generatedAuth();
    const current = await Session.findOne();
    await api.revokeAllUserSessions(ownerContext(), true);
    expect(sql.mock.calls[0].slice(1)).toEqual(['member', ownerContext().cookie, current.publicId, 'auth']);
    Session.findOne.mockResolvedValue(null);
    sql.mockClear();
    await expect(api.revokeSession(ownerContext(), crypto.randomUUID())).rejects.toThrow('Sign in');
    await expect(api.revokeAllUserSessions(ownerContext(), true)).rejects.toThrow('Sign in');
    expect(sql).not.toHaveBeenCalled();
  });

  it('clears an earlier dashboard error after successful revocation', async () => {
    const { api, files, Session } = await generatedAuth();
    Session.find.mockResolvedValue([]);
    const page = generatedSessionsPage(files, api);
    page.c = ownerContext(); page.error = 'Previous failure';
    await page.revoke(crypto.randomUUID());
    expect(page.error).toBe('');
    expect(page.sessions).toEqual([]);
  });

  it.each(['redirect', 'callback'])('uses library configuration diagnostics for the generated OAuth %s route', async method => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { api } = await generatedAuth();
      const context = { env: { GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: 'PRIVATE_PROVIDER_SECRET', OAUTH_SECRET: 'fixture-state-secret-0123456789' },
        json: (body, status) => Response.json(body, { status }) };
      const response = await api.oauth[method]('github', { onUser() {} })(context);
      expect(response.status).toBe(500);
      const body = await response.json();
      expect(body).toMatchObject({ code: 'COSSACK_OAUTH_CREDENTIALS_MISSING', stage: 'configuration' });
      expect(JSON.stringify(body)).not.toContain('PRIVATE_PROVIDER_SECRET');
      expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE_PROVIDER_SECRET');
      expect(warn.mock.calls[0][1]).toEqual(new OAuthError('COSSACK_OAUTH_CREDENTIALS_MISSING').toJSON());
    } finally { warn.mockRestore(); }
  });
  it('keeps session database exceptions out of generated warnings', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { provider, Session, User } = await generatedAuth();
      Session.findOne.mockRejectedValue(new Error('PRIVATE_DATABASE_PASSWORD_TOKEN'));
      User.findOne.mockRejectedValue(new Error('PRIVATE_DATABASE_PASSWORD_TOKEN'));
      expect(await provider.validateSessionId('fixture')).toBeNull();
      expect(await provider.resolveUserById('fixture')).toBeNull();
      // One warning per kind of error: the session read wraps the database error.
      expect(await provider.validateSessionId('fixture')).toBeNull();
      expect(warn).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE_DATABASE_PASSWORD_TOKEN');
      expect(warn.mock.calls[0][0]).toContain('Session lookup failed with AuthError COSSACK_AUTH_SESSION_READ_FAILED;');
      expect(warn.mock.calls[1][0]).toContain('Session lookup failed with Error;');
      expect(warn.mock.calls[0][0]).toContain('pnpm migrate');
    } finally { warn.mockRestore(); }
  });
  it('does not accept reset tokens as login sessions', async () => {
    const { provider, Session } = await generatedAuth();
    for (const kind of ['password_reset', 'oauth_state', 'verify', 'unknown', undefined]) {
      Session.findOne.mockResolvedValue({ userId: 'victim', kind, meta: { type: 'auth' } });
      expect(await provider.validateSessionId('reset-token')).toBeNull();
    }
    Session.findOne.mockResolvedValue({ id: 'session', userId: 'member', kind: 'auth',
      createdAt: new Date(Date.now() - 1000), expiresAt: new Date(Date.now() + 10000) });
    expect(await provider.validateSessionId('session')).toBe('member');
  });

  it('rejects login sessions as reset tokens without deleting them', async () => {
    const { api, Session, User } = await generatedAuth();
    Session.findOne.mockResolvedValue({ userId: 'member', kind: 'auth' });
    expect(await api.resetPassword('login-session', 'new-password')).toBe(false);
    expect(Session.delete).not.toHaveBeenCalled();
    expect(User.update).not.toHaveBeenCalled();
  });

  it('allows only one reset when the same token is consumed concurrently and revokes sessions', async () => {
    const { api, Session, User } = await generatedAuth();
    const token = 'R'.repeat(43);
    Session.findOne.mockResolvedValue({ id: `password_reset:hash:${token}`, userId: 'member', kind: 'password_reset' });
    Session.delete.mockResolvedValueOnce({ meta: { rowsAffected: 1 } }).mockResolvedValueOnce({ meta: { rowsAffected: 0 } });
    const results = await Promise.all([api.resetPassword(token, 'password-one'), api.resetPassword(token, 'password-two')]);
    expect(results.sort()).toEqual([false, true]);
    expect(User.update).toHaveBeenCalledOnce();
    expect(Session.delete).toHaveBeenCalledWith({ id: `password_reset:hash:${token}`, expiresAt: expect.any(Date) });
    expect(Session.delete).toHaveBeenCalledWith({ userId: 'member' });
  });

  /** The sessions table as a map, so that what is stored is what a lookup reads back. */
  function sessionTable(Session) {
    const rows = new Map();
    Session.insert.mockImplementation(async row => { rows.set(row.id, row); });
    Session.findOne.mockImplementation(async ({ where }) => {
      const row = rows.get(where.id);
      return row && (!where.expiresAt || row.expiresAt > where.expiresAt) ? row : null;
    });
    Session.delete.mockImplementation(async where => {
      if (!where.id) return { meta: { rowsAffected: 0 } };
      const row = rows.get(where.id);
      const live = row && (!where.expiresAt || row.expiresAt > where.expiresAt);
      if (live) rows.delete(where.id);
      return { meta: { rowsAffected: live ? 1 : 0 } };
    });
    return rows;
  }

  it('keeps a reset link as the hash of its token, so a row read from the database opens nothing', async () => {
    const { api, Session, User, security, mail } = await generatedAuth();
    vi.stubGlobal('env', (name, fallback) => (name === 'APP_URL' ? 'https://site.example' : fallback));
    mail.sender = { send: vi.fn() };
    // Real SHA-256: the mock's 'hash:<token>' would contain the token itself.
    security.sha256Hex = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
      byte => byte.toString(16).padStart(2, '0')).join('');
    const rows = sessionTable(Session);
    User.findOne.mockResolvedValue({ id: 'member', email: 'member@example.com', status: 'active' });
    await api.requestPasswordReset('member@example.com');
    const token = /reset-password\?token=([A-Za-z0-9_-]+)/.exec(mail.sender.send.mock.calls[0][0].text)[1];
    expect(Session.insert).toHaveBeenCalledOnce();
    const [row] = rows.values();
    expect(row).toMatchObject({ id: `password_reset:${await security.sha256Hex(token)}`, userId: 'member', kind: 'password_reset' });
    expect(JSON.stringify(row)).not.toContain(token);
    // The stored ID, and the hash without its prefix, are not tokens.
    expect(await api.resetPassword(row.id, 'new-password-1')).toBe(false);
    expect(await api.resetPassword(row.id.slice('password_reset:'.length), 'new-password-1')).toBe(false);
    expect(User.update).not.toHaveBeenCalled();
    expect(rows.size).toBe(1);
    // The token from the email works once.
    expect(await api.resetPassword(token, 'new-password-1')).toBe(true);
    expect(rows.size).toBe(0);
    expect(await api.resetPassword(token, 'new-password-2')).toBe(false);
    expect(User.update).toHaveBeenCalledOnce();
  });

  it('does not take a confirmation or sign-in link as a reset link', async () => {
    const { api, Session, User } = await generatedAuth();
    const rows = sessionTable(Session);
    const token = 'V'.repeat(43);
    for (const kind of ['verify', 'magic']) {
      rows.set(`${kind}:hash:${token}`, { id: `${kind}:hash:${token}`, userId: 'member', kind, expiresAt: new Date(Date.now() + 60_000) });
    }
    expect(await api.resetPassword(token, 'new-password-1')).toBe(false);
    expect([rows.size, User.update.mock.calls.length]).toEqual([2, 0]);
  });

  it('counts wrong current passwords per account, and gives the try back for the right one', async () => {
    const { api, User, security } = await generatedAuth();
    const passwordHash = await hashPassword('the right password');
    User.findOne.mockResolvedValue({ id: 'member', email: 'member@example.com', passwordHash, status: 'active' });
    expect(await api.passwordMatches('member', 'a wrong password')).toBe(false);
    expect(security.attempt).toHaveBeenCalledWith('password-check', 'member', expect.any(Number), expect.any(Number));
    expect(security.release).not.toHaveBeenCalled();
    expect(await api.passwordMatches('member', 'the right password')).toBe(true);
    expect(security.release).toHaveBeenCalledWith('password-check', 'member');
    // Out of tries: refused before the password is looked at.
    security.attempt.mockResolvedValue(false);
    User.findOne.mockClear();
    await expect(api.passwordMatches('member', 'the right password')).rejects.toThrow('Too many wrong passwords');
    expect(User.findOne).not.toHaveBeenCalledWith({ where: { id: 'member' } });
  });

  it('refuses a password alone when two-step sign-in is required and the second step is a passkey', async () => {
    const { api, User, security, authOptions } = await generatedAuth();
    User.findOne.mockResolvedValue({ id: 'member', email: 'member@example.com', status: 'active' });
    security.hasSecondFactor.mockResolvedValue(true);
    // Not required: the password signs in.
    expect(await api.beginTwoFactor('member')).toBeNull();
    authOptions.security.requireTwoFactor = true;
    await expect(api.beginTwoFactor('member')).rejects.toMatchObject({ name: 'SignInPasskeyError' });
    // An account with no second factor yet signs in, and is asked to set one up afterwards.
    security.hasSecondFactor.mockResolvedValue(false);
    expect(await api.beginTwoFactor('member')).toBeNull();
  });

  it('builds email links from APP_URL, and makes none without it outside this machine', async () => {
    const { api } = await generatedAuth();
    // The framework's global env() reads the deployment's variables; the request's Host is never read.
    const variables = { APP_URL: 'https://site.example/' };
    vi.stubGlobal('env', (name, fallback) => variables[name] ?? fallback);
    expect(api.linkOrigin()).toBe('https://site.example');
    delete variables.APP_URL;
    expect(api.linkOrigin()).toBeNull();
  });

  it('puts a reset link on the site address, never on the Host header the client sent', async () => {
    const { api, User, Session, mail, request } = await generatedAuth();
    const sent = [];
    mail.sender = { send: vi.fn(async message => { sent.push(message); }) };
    User.findOne.mockResolvedValue({ id: 'member', email: 'member@example.test', status: 'active' });
    // A request that names another server as its host.
    request.context = { req: { url: 'https://attacker.example/crpc', header: () => undefined } };
    const variables = { APP_URL: 'https://site.example/' };
    vi.stubGlobal('env', (name, fallback) => variables[name] ?? fallback);
    // The page once passed the request's own origin: whatever a caller passes, the link ignores it.
    await api.requestPasswordReset('member@example.test', 'https://attacker.example');
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('https://site.example/auth/reset-password?token=');
    expect(sent[0].text).not.toContain('attacker.example');
    // Without APP_URL, only a request to this machine has an address for links: no token is made.
    delete variables.APP_URL;
    Session.insert.mockClear();
    await api.requestPasswordReset('member@example.test');
    expect(sent).toHaveLength(1);
    expect(Session.insert).not.toHaveBeenCalled();
    request.context = { req: { url: 'http://localhost:5173/crpc', header: () => undefined } };
    await api.requestPasswordReset('member@example.test');
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain('http://localhost:5173/auth/reset-password?token=');
  });

  it('does not link an unrecognized OAuth identity to an existing email account', async () => {
    const { api, OAuthAccount, User, createSession } = await generatedAuth();
    OAuthAccount.findOne.mockResolvedValue(null);
    User.findOne.mockResolvedValue({ id: 'victim', email: 'victim@example.com' });
    await expect(api.handleOAuthUser('github', { id: 'attacker', email: 'victim@example.com', emailVerified: true }, {}, {}))
      .rejects.toThrow('before linking');
    expect(OAuthAccount.insert).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    expect(User.insert).not.toHaveBeenCalled();
  });

  it('replaces the OAuth link of a deleted account, so the next sign-in finds the new one', async () => {
    const { api, OAuthAccount, User } = await generatedAuth();
    OAuthAccount.findOne.mockResolvedValue({ id: 'stale', userId: 'deleted' });
    User.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue({ id: 'generated-id', email: 'back@example.com', status: 'active' });
    await api.handleOAuthUser('github', { id: 'back', email: 'back@example.com', emailVerified: true }, {}, { header: vi.fn(), redirect: vi.fn() }).catch(() => {});
    expect(OAuthAccount.delete).toHaveBeenCalledWith({ id: 'stale' });
    expect(OAuthAccount.insert).toHaveBeenCalledWith(expect.objectContaining({ userId: 'generated-id', provider: 'github', providerUserId: 'back' }));
  });

  it('removes an account together with its OAuth links and second factors', async () => {
    const { api, OAuthAccount, User, security } = await generatedAuth();
    User.delete = vi.fn();
    await api.removeAccount('gone');
    expect(OAuthAccount.delete).toHaveBeenCalledWith({ userId: 'gone' });
    expect(security.reset).toHaveBeenCalledWith('gone');
    expect(User.delete).toHaveBeenCalledWith({ id: 'gone' });
  });

  it('makes no account through OAuth while registration is closed', async () => {
    const { api, OAuthAccount, User, createSession, authOptions } = await generatedAuth();
    authOptions.registration.open = false;
    OAuthAccount.findOne.mockResolvedValue(null);
    User.findOne.mockResolvedValue(null);
    const c = { redirect: location => location, req: { url: 'https://app.test/auth/github/callback' } };
    expect(await api.handleOAuthUser('github', { id: 'stranger', email: 'stranger@example.com', emailVerified: true }, {}, c)).toBe('/auth/login?oauth=closed');
    expect(User.insert).not.toHaveBeenCalled();
    expect(OAuthAccount.insert).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it('makes an OAuth account wait for approval, and signs in no account that is not active', async () => {
    const { api, OAuthAccount, User, createSession, authOptions } = await generatedAuth();
    authOptions.registration.approve = true;
    OAuthAccount.findOne.mockResolvedValue(null);
    User.findOne.mockResolvedValueOnce(null).mockResolvedValue({ id: 'generated-id', email: 'new@example.com', status: 'pending' });
    const c = { redirect: location => location, req: { url: 'https://app.test/auth/github/callback' } };
    expect(await api.handleOAuthUser('github', { id: 'new', email: 'new@example.com', emailVerified: true }, {}, c)).toBe('/auth/login?oauth=pending');
    expect(User.insert.mock.calls[0][0]).toMatchObject({ email: 'new@example.com', status: 'pending' });
    OAuthAccount.findOne.mockResolvedValue({ userId: 'off' });
    User.findOne.mockReset().mockResolvedValue({ id: 'off', email: 'off@example.com', status: 'disabled' });
    expect(await api.handleOAuthUser('github', { id: 'off', email: 'off@example.com', emailVerified: true }, {}, c)).toBe('/auth/login?oauth=inactive');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('asks an OAuth sign-in for the account\'s authenticator code', async () => {
    const { api, OAuthAccount, User, createSession, setCookie, security } = await generatedAuth();
    OAuthAccount.findOne.mockResolvedValue({ userId: 'member' });
    User.findOne.mockResolvedValue({ id: 'member', email: 'member@example.com', status: 'active' });
    security.requiresCode.mockResolvedValue(true);
    const c = { redirect: location => location, req: { url: 'https://app.test/auth/github/callback' } };
    expect(await api.handleOAuthUser('github', { id: 'member', email: 'member@example.com', emailVerified: true }, {}, c)).toBe('/auth/two-factor');
    expect(setCookie.mock.calls[0].slice(1, 3)).toEqual(['two_factor', 'pending-sign-in']);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('never stores an email address the provider did not verify', async () => {
    const { api, OAuthAccount, User, createSession } = await generatedAuth();
    OAuthAccount.findOne.mockResolvedValue(null);
    User.findOne.mockResolvedValue({ id: 'new' });
    createSession.mockResolvedValue({ headers: new Headers() });
    const context = { header: vi.fn(), redirect: vi.fn() };
    // The harness has no framework config() for the final redirect; the
    // account is provisioned before that point.
    await api.handleOAuthUser('microsoft', { id: 'attacker', email: 'victim@example.com' }, {}, context).catch(() => {});
    // The unverified address was never looked up or stored.
    expect(User.findOne).not.toHaveBeenCalledWith({ where: { email: 'victim@example.com' } });
    expect(User.insert).toHaveBeenCalledWith(expect.objectContaining({ email: 'microsoft-attacker@oauth.invalid' }));
  });
});

describe('expired rows', () => {
  it('leave the database once an hour, without a schedule', async () => {
    const { api, Session, security } = await generatedAuth();
    const start = Date.now();
    expect(await api.purgeExpiredInTurn(start)).toBe(true);
    // Sessions and the links kept beside them, pending second steps, ended attempt counts.
    expect(Session.delete).toHaveBeenCalledTimes(1);
    expect(Session.delete.mock.calls[0][0].expiresAt).toBeInstanceOf(Date);
    expect(security.purgeExpired).toHaveBeenCalledTimes(1);
    expect(security.purgeAttempts).toHaveBeenCalledTimes(1);
    // The requests of the next hour purge nothing.
    expect(await api.purgeExpiredInTurn(start + 59 * 60_000)).toBe(false);
    expect(Session.delete).toHaveBeenCalledTimes(1);
    expect(await api.purgeExpiredInTurn(start + 61 * 60_000)).toBe(true);
    expect(Session.delete).toHaveBeenCalledTimes(2);
  });

  it('a failed purge does not fail the request, and waits for the next hour', async () => {
    const { api, Session } = await generatedAuth();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    Session.delete.mockRejectedValueOnce(new Error('database is away'));
    const start = Date.now();
    expect(await api.purgeExpiredInTurn(start)).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(await api.purgeExpiredInTurn(start + 1000)).toBe(false);
    expect(Session.delete).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });

  it('are purged by the guard after the request, not before it', async () => {
    const files = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'auth', features: ['dashboard'] }), { servedFiles: true });
    purgeExpiredInTurn.mockClear();
    const guard = generatedGuard(files, ['credentials']);
    // A request the guard turns away purges nothing.
    expect(await guard('/auth/magic')).toBe(404);
    expect(purgeExpiredInTurn).not.toHaveBeenCalled();
    expect(await guard('/about')).toBe('next');
    expect(purgeExpiredInTurn).toHaveBeenCalledTimes(1);
  });
});

const purgeExpiredInTurn = vi.fn(async () => false);

/** The generated guard (src/middlewares/auth.ts), with the sign-in code around it stubbed. */
function generatedGuard(files, authMethods) {
  const code = transformSync(files.get('src/middlewares/auth.ts').content.toString(), { loader: 'ts', format: 'cjs' }).code;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (name === '@cossackframework/core') return { defineServerMiddleware: handler => handler };
    if (name === '@cossackframework/core/transport-routes') return { isTransportPath: () => false, transportAction: () => null, transportGuardPath: () => null, transportTargetPath: () => null };
    if (name === '@cossackframework/auth') return { createAuthorizer: () => ({}) };
    if (name === '../auth') return { auth: { middleware: vi.fn() }, secondFactorRequired: async () => false, setupRequired: async () => false, purgeExpiredInTurn };
    if (name === '../auth-options') return { authOptions: { authMethods, oauth: [], modules: [], dashboard: true } };
    throw new Error(`Unexpected guard dependency: ${name}`);
  }, module, module.exports);
  return async path => {
    const next = vi.fn();
    const answer = await module.exports.authGuard({ req: { path, method: 'GET' }, get: () => null, notFound: () => 404, redirect: to => `redirect ${to}` }, next);
    return next.mock.calls.length ? 'next' : answer;
  };
}

describe('sign-in links (magic-link)', () => {
  const served = () => renderRecipe(resolveRecipe({ adapter: 'node', preset: 'auth', features: ['dashboard'] }), { servedFiles: true });

  it('answers 404 for each sign-in page whose method is off', async () => {
    const files = await served();
    const both = generatedGuard(files, ['credentials', 'magic-link']);
    for (const path of ['/auth/magic', '/auth/two-factor', '/auth/register', '/auth/forgot-password']) expect(await both(path), path).toBe('next');
    const passwordOnly = generatedGuard(files, ['credentials']);
    expect(await passwordOnly('/auth/magic')).toBe(404);
    expect(await passwordOnly('/auth/two-factor')).toBe('next');
    // A link alone: no password pages, but an account with a second factor still gets its step.
    const linkOnly = generatedGuard(files, ['magic-link']);
    expect(await linkOnly('/auth/magic')).toBe('next');
    expect(await linkOnly('/auth/two-factor')).toBe('next');
    expect(await linkOnly('/auth/register')).toBe(404);
    expect(await linkOnly('/auth/reset-password')).toBe(404);
    const providersOnly = generatedGuard(files, ['oauth']);
    expect(await providersOnly('/auth/magic')).toBe(404);
    expect(await providersOnly('/auth/two-factor')).toBe(404);
  });

  it('sends no link and spends none with magic-link off', async () => {
    const { api, User, Session, mail, authOptions } = await generatedAuth();
    const sent = [];
    mail.sender = { send: vi.fn(async message => { sent.push(message); }) };
    User.findOne.mockResolvedValue({ id: 'member', email: 'member@example.test', status: 'active' });
    vi.stubGlobal('env', (name, fallback) => (name === 'APP_URL' ? 'https://site.example' : fallback));
    authOptions.authMethods = ['credentials'];
    await api.requestMagicLink('member@example.test');
    expect(sent).toHaveLength(0);
    expect(Session.insert).not.toHaveBeenCalled();
    expect(await api.consumeMagicLink('T'.repeat(43))).toBeNull();
    expect(Session.findOne).not.toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: expect.stringContaining('magic') }) }));
    authOptions.authMethods = ['credentials', 'magic-link'];
    await api.requestMagicLink('member@example.test');
    expect(sent).toHaveLength(1);
  });

  it('carries the return path in the link the email holds', async () => {
    const { api, User, mail } = await generatedAuth();
    const sent = [];
    mail.sender = { send: vi.fn(async message => { sent.push(message); }) };
    User.findOne.mockResolvedValue({ id: 'member', email: 'member@example.test', status: 'active' });
    vi.stubGlobal('env', (name, fallback) => (name === 'APP_URL' ? 'https://site.example' : fallback));
    await api.requestMagicLink('member@example.test', '/members/report?year=2026');
    expect(sent[0].text).toContain(`https://site.example/auth/magic?token=${'T'.repeat(43)}&redirect=%2Fmembers%2Freport%3Fyear%3D2026`);
    await api.requestMagicLink('member@example.test');
    expect(sent[1].text).toContain(`/auth/magic?token=${'T'.repeat(43)}\n`);
  });

  it('asks for a link that returns to a local path only, and not with magic-link off', async () => {
    const files = await served();
    const requestMagicLink = vi.fn(async () => {});
    const page = generatedFormPage(files, 'login', { requestMagicLink });
    page.returnTo = '/members/report';
    await page.sendLink('Member@Example.test');
    expect(requestMagicLink).toHaveBeenLastCalledWith('member@example.test', '/members/report');
    expect(page.linkSent).toBe(true);
    // The state comes back from the browser: a path to another site is dropped, not sent.
    page.returnTo = '//attacker.example/';
    await page.sendLink('member@example.test');
    expect(requestMagicLink).toHaveBeenLastCalledWith('member@example.test', '');
    const off = generatedFormPage(files, 'login', { requestMagicLink }, { passes: true }, ['credentials']);
    await off.sendLink('member@example.test');
    expect(requestMagicLink).toHaveBeenCalledTimes(2);
    expect(off.linkSent).not.toBe(true);
  });

  it('signs in from the link and goes to the path it carries, through the second step when there is one', async () => {
    const files = await served();
    vi.stubGlobal('config', key => (key === 'auth.redirectAfterLogin' ? '/dashboard' : undefined));
    const headers = new Headers({ 'set-cookie': 'session=1' });
    const api = { consumeMagicLink: vi.fn(async () => 'member'), linkAccountEmail: vi.fn(async () => 'member@example.test'),
      authSessions: { create: vi.fn(async () => ({ headers })) }, SignInPasskeyError: class extends Error {} };
    const open = (query, extra = {}) => {
      const page = generatedFormPage(files, 'magic', { ...api, ...extra });
      page.c.req.query = name => query[name];
      page.c.status = vi.fn();
      return page;
    };
    let page = open({ token: 'fixture-token', redirect: '/members/report' });
    await page.init();
    expect(page.email).toBe('member@example.test');
    await page.signIn(page.token);
    expect(page.redirect).toHaveBeenLastCalledWith('/members/report');
    page = open({ token: 'fixture-token', redirect: 'https://attacker.example/' });
    await page.init();
    await page.signIn(page.token);
    expect(page.redirect).toHaveBeenLastCalledWith('/dashboard');
    page = open({ token: 'fixture-token', redirect: '/members/report' }, { beginTwoFactor: async () => 'pending-sign-in' });
    await page.init();
    await page.signIn(page.token);
    expect(page.redirect).toHaveBeenLastCalledWith('/auth/two-factor?redirect=%2Fmembers%2Freport');
    expect(api.authSessions.create).toHaveBeenCalledTimes(2);
  });

  it('shows the link form alone when the project signs in by link only', async () => {
    const files = await served();
    const login = files.get('src/pages/auth/login/index.ts').content.toString();
    expect(login).toContain("this.magicLink = authOptions.authMethods.includes('magic-link');");
    expect(login).toMatch(/if \(!this\.credentials\) return html`[\s\S]*this\.magicLink \? html`<form @submit="\$\{\(e: Event\) => this\.emailLink\(e\)\}"/);
  });
});
