import { getCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { createAuth, createCredentialVerifier, createOAuth, createSessionManager, hashPassword, OAuthError, totpUri, type AuthSessionRecord, type OAuthKit, type OAuthStateStore, type OAuthUser, type TokenSet } from '@cossackframework/auth';
import {
  passkeyAuthenticationOptions, passkeyRegistrationOptions, verifyPasskeyAuthentication, verifyPasskeyRegistration,
  type AuthenticationResponseJSON, type PasskeyConfig, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON, type RegistrationResponseJSON,
} from '@cossackframework/auth/passkeys';
export { hashPassword, verifyPassword } from '@cossackframework/auth';
import { In, LessThan, MoreThan, sql, type RowOf } from '@cossackframework/database';
import { ClientVisibleError, getClientIp, getRequestContext } from '@cossackframework/core';
import { missingTableHint } from '@cossackframework/core/internal';
import { renderSVG } from 'uqr';
import { uuidv7 } from './lib/uuid';
import { authOptions } from './auth-options';
import { mailer } from './mail';
import { avatarUploads as storedAvatars, storeAvatar } from './avatars';
import { authEvents } from './auth-events';
import { accounts, currentTenant, hostName, inTenant, mainHost, sharedSignIn, tenantOfHost, tenantOrigin } from './tenants';
import { TenantHandoff, TenantSession, Tenant, User, type RoleAssignment, Role, UserRole, Session, type SessionKind, OAuthAccount, TenantMember } from '@cossackframework/database/tables';
import { asMainAccount, asTenantAccount, markTenantAccountRequest, tenantAccountHome, withTenant } from './tenants';
import { ALL_PERMISSIONS } from './lib/permissions';
import { mainSiteName, siteName } from './brand';
import * as security from './services/security';
import * as apiTokens from './services/api-tokens';
import * as adminGuard from './services/admin-guard';
import type { ApiToken } from './services/api-tokens';

declare module '@cossackframework/core' {
  interface User {
    id: string;
    email: string;
    name: string;
    avatar: string | null;
    meta: Record<string, unknown> | null;
    roles: RoleAssignment[];
  }
}

const SESSION_COOKIE = 'session_id';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

const AUTH: SessionKind = 'auth';

const warnedSessionErrors = new Set<string>();

/** Treats the request as a guest, so public pages work when the database does not answer. */
function sessionLookupFailed(error: unknown, c: Context | undefined): void {
  const missing = missingTableHint(error) !== undefined;
  // Without the tables nobody can be signed in. After any other error, somebody can be.
  if (!missing) c?.set('auth.sessionUnavailable', true);
  // The message can hold connection details, so print only the type and the code.
  const name = error instanceof Error ? error.name : typeof error;
  const code = (error as { code?: unknown } | null)?.code;
  const kind = typeof code === 'string' || typeof code === 'number' ? `${name} ${code}` : name;
  const warned = `${kind} ${missing}`;
  if (warnedSessionErrors.has(warned)) return;
  warnedSessionErrors.add(warned);
  console.warn(
    `[Cossack Auth] Session lookup failed with ${kind}; continuing as guest.\n` +
    (missing ? 'The tables do not exist: run `pnpm migrate` before using auth.'
      : 'Pages that need a user answer 503. Check that the database is configured, runs and is not overloaded.'),
  );
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  meta: Record<string, unknown> | null;
  roles: RoleAssignment[];
  networkAdmin?: boolean;
  verification?: 'sent';
  approval?: 'pending';
}

export const NETWORK_ADMIN_ROLE: RoleAssignment = Object.freeze({ id: 'network_admin', name: 'network_admin', permissions: ['*'] }) as RoleAssignment;

function publicUser(u: RowOf<User>, roles: RoleAssignment[] = []): PublicUser {
  const admin = u.networkAdmin === true;
  return { id: u.id, email: u.email, name: u.name ?? '', avatar: u.avatar, meta: u.meta,
    roles: admin ? [...roles.filter((role) => role.id !== NETWORK_ADMIN_ROLE.id), NETWORK_ADMIN_ROLE] : roles, ...(admin ? { networkAdmin: true } : {}) };
}

async function rolesHere(userId: string): Promise<RoleAssignment[]> {
  const rows = (await sql<{ id: string; name: string; permissions: string | string[] | null }>`
    SELECT roles.id, roles.name, roles.permissions
    FROM user_roles
    INNER JOIN roles ON roles.id = user_roles.role_id
    WHERE user_roles.user_id = ${userId}
  `).rows;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    permissions: parsePermissions(r.permissions),
  }));
}

// SQLite returns JSON as text. PostgreSQL and MySQL return it parsed.
function parsePermissions(raw: string | string[] | null): string[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

async function loadUserRoles(userId: string): Promise<RoleAssignment[]> {
  if (!currentTenant()) return rolesHere(userId);
  return await memberOfTenant(userId) ? inTenant(() => rolesHere(userId)) : [];
}

async function tenantAccount(userId: string): Promise<boolean> {
  if (!currentTenant()) return false;
  return inTenant(async () => (await User.findOne({ where: { id: userId } }))?.tenantAccount === true);
}

async function accountOf<T>(userId: string, work: () => Promise<T>): Promise<T> {
  return await tenantAccount(userId) ? asTenantAccount(() => accounts(work)) : asMainAccount(() => accounts(work));
}

/** `elsewhere` is the answer when this host does not serve main accounts. */
async function accountByEmail<T>(email: string, work: () => Promise<T>, elsewhere: T): Promise<T> {
  const own = currentTenant() ? await inTenant(async () => (await User.findOne({ where: { email } }))?.tenantAccount === true) : false;
  if (own) return asTenantAccount(work);
  if (currentTenant() && sharedSignIn) return elsewhere;
  return asMainAccount(work);
}

async function accountByToken<T>(work: () => Promise<T>, nothing: (value: T) => boolean): Promise<T> {
  if (!currentTenant()) return work();
  const own = await asTenantAccount(work);
  return nothing(own) ? asMainAccount(work) : own;
}

async function requireOwnerOfShared(userId: string): Promise<void> {
  if (!currentTenant() || await tenantAccount(userId)) return;
  const caller = (getRequestContext()?.get('user') as PublicUser | undefined)?.id;
  if (caller !== userId) throw new ClientVisibleError(authOptions.accountLabels.sharedNotice);
}

async function isNetworkAdmin(userId: string): Promise<boolean> {
  return asMainAccount(() => accounts(async () => (await User.findOne({ where: { id: userId } }))?.networkAdmin === true));
}

async function memberOfTenant(userId: string): Promise<boolean> {
  if (!currentTenant()) return true;
  return inTenant(async () => (await User.findOne({ where: { id: userId } }))?.status === 'active');
}

async function allowedHere(userId: string): Promise<boolean> {
  if (!currentTenant() || await memberOfTenant(userId)) return true;
  return isNetworkAdmin(userId);
}

function captureRequestInfo(c: Context): { ip: string | null; userAgent: string | null; location: string | null } {
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0].trim() || null;
  const userAgent = c.req.header('user-agent') || null;
  const cf = (c.req.raw as Request & { cf?: { country?: string; city?: string } }).cf;
  const location = cf?.country ? [cf.city, cf.country].filter(Boolean).join(', ') : null;
  return { ip, userAgent, location };
}

function authSession(row: RowOf<Session> | null): AuthSessionRecord | null {
  if (!row || !row.userId || row.kind !== 'auth') return null;
  return { id: row.id, userId: row.userId, kind: 'auth',
    createdAt: row.createdAt.getTime(), expiresAt: row.expiresAt.getTime() };
}

/** `auth.sessionHome` set to `main` reads the main host's sessions from a tenant's request. */
function sessions<T>(work: () => Promise<T>): Promise<T> {
  return getRequestContext()?.get('auth.sessionHome' as never) === 'main' ? accounts(work) : inTenant(work);
}


async function endReached(publicId: string): Promise<void> {
  await accounts(async () => {
    const reached = await TenantSession.find({ where: { sessionPublicId: publicId }, take: 500 });
    for (const entry of reached) {
      const tenant = await Tenant.findOne({ where: { id: entry.tenantId } });
      if (tenant) await withTenant(tenant, async () => { await sql`DELETE FROM sessions WHERE parent_id = ${publicId} AND kind = ${AUTH}`; }).catch((error) => console.warn(`[tenants] could not end the sessions of ${tenant.slug}`, error));
    }
    if (reached.length) await TenantSession.delete({ sessionPublicId: publicId });
  });
}

async function endReachedOfUser(userId: string, keptId: string): Promise<void> {
  if (currentTenant() || !authOptions.tenants.enabled) return;
  await accounts(async () => {
    const kept = keptId ? (await Session.findOne({ where: { id: keptId } }))?.publicId ?? null : null;
    const reached = new Set((await TenantSession.find({ where: { userId }, take: 2000 })).map(entry => entry.sessionPublicId));
    for (const publicId of reached) if (publicId !== kept) await endReached(publicId);
  });
}

async function endSessionsEverywhere(userId: string): Promise<void> {
  await sql`DELETE FROM sessions WHERE user_id = ${userId} AND kind = ${AUTH}`;
  if (!authOptions.tenants.enabled) return;
  const memberships = await TenantMember.find({ where: { userId }, take: 500 });
  // A network administrator signs in to tenants without a membership.
  const reached = await TenantSession.find({ where: { userId }, take: 2000 });
  for (const tenantId of new Set([...memberships, ...reached].map((entry) => entry.tenantId))) {
    const tenant = await Tenant.findOne({ where: { id: tenantId } });
    if (tenant) await withTenant(tenant, async () => { await sql`DELETE FROM sessions WHERE user_id = ${userId} AND kind = ${AUTH}`; }).catch((error) => console.warn(`[tenants] could not end the sessions of ${tenant.slug}`, error));
  }
  await TenantSession.delete({ userId });
}

export const authSessions = createSessionManager({
  ttlSeconds: SESSION_TTL_SECONDS,
  cookie: { name: SESSION_COOKIE },
  store: {
    async create(record, c) {
      if (!await allowedHere(record.userId)) throw new SignInMemberError(currentTenant()!.name);
      const { ip, userAgent, location } = captureRequestInfo(c);
      const parent = (c.get('auth.sessionParent') as string | undefined) ?? null;
      await sessions(() => Session.insert({ id: record.id, publicId: crypto.randomUUID(), userId: record.userId, data: null,
        createdAt: new Date(record.createdAt), expiresAt: new Date(record.expiresAt),
        kind: AUTH, meta: null, ipAddress: ip, userAgent, location,
        secondFactor: c.get('auth.signInSecondFactor') === true, parentId: parent }));
      const tenant = currentTenant();
      if (parent && tenant) await accounts(() => TenantSession.upsert({ sessionPublicId: parent, tenantId: tenant.id, userId: record.userId, createdAt: new Date() }, ['sessionPublicId', 'tenantId']));
      await authEvents.signedIn({ id: record.userId });
    },
    async read(id, c) {
      try { return authSession(await sessions(() => Session.findOne({ where: { id } }))); }
      catch (error) {
        // The session manager hides the cause of an error, so look for a missing table here.
        if (missingTableHint(error) === undefined) throw error;
        sessionLookupFailed(error, c);
        return null;
      }
    },
    async replace(expected, replacement, now) {
      // One conditional statement, so only one of two concurrent rotations succeeds.
      const result = await sessions(async () => sql`
        UPDATE sessions SET id = ${replacement.id},
          created_at = ${new Date(replacement.createdAt)},
          expires_at = ${new Date(replacement.expiresAt)}
        WHERE id = ${expected.id} AND user_id = ${expected.userId}
          AND created_at = ${new Date(expected.createdAt)}
          AND expires_at = ${new Date(expected.expiresAt)}
          AND expires_at > ${new Date(Math.max(now, Date.now()))}
          AND kind = ${AUTH}
      `);
      return result.meta.rowsAffected === 1;
    },
    async revoke(id) {
      const row = authOptions.tenants.enabled ? await sessions(() => Session.findOne({ where: { id } })) : null;
      await sessions(async () => sql`DELETE FROM sessions WHERE id = ${id} AND kind = ${AUTH}`);
      if (!row || row.kind !== 'auth') return;
      const made = currentTenant() ? row.parentId : null;
      if (made) await accounts(async () => sql`DELETE FROM sessions WHERE public_id = ${made} AND kind = ${AUTH}`);
      const family = made ?? (currentTenant() ? null : row.publicId);
      if (family) await endReached(family);
    },
  },
});

export const auth = createAuth<PublicUser>({
  realtime: {
    key: 'cossack.session',
    capture: (sessionId, userId) => sessions(async () => {
      const stored = await Session.findOne({ where: { id: sessionId } });
      const row = stored ? await sessionWithReference(stored, userId) : null;
      if (!row) throw new Error('Session ended before subscription.');
      return { reference: row.publicId, fingerprint: await sessionFingerprint(sessionId) };
    }),
    async validate(data, c) {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
      const { reference, fingerprint } = data as { reference?: unknown; fingerprint?: unknown };
      if (typeof reference !== 'string' || !PUBLIC_SESSION_REFERENCE.test(reference) ||
          typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint)) return null;
      const row = await sessions(() => Session.findOne({ where: { publicId: reference } }));
      const active = row ? await authSessions.validate(row.id, c) : null;
      if (!active || await sessionFingerprint(active.id) !== fingerprint) return null;
      return active.userId;
    },
  },
  extractSessionId: (c) => getCookie(c, SESSION_COOKIE),
  validateSessionId: async (sessionId, c) => {
    try {
      const session = await authSessions.validate(sessionId, c);
      if (session && authOptions.security.requireTwoFactor) {
        c.set('auth.sessionSecondFactor', (await sessions(() => Session.findOne({ where: { id: session.id } })))?.secondFactor === true);
      }
      return session?.userId ?? null;
    } catch (error) {
      sessionLookupFailed(error, c);
      return null;
    }
  },
  resolveUserById: async (userId, context) => {
    try {
      if (await tenantAccount(userId)) {
        const c = getRequestContext();
        if (c) markTenantAccountRequest(c);
        const own = await inTenant(() => User.findOne({ where: { id: userId } }));
        return own?.status === 'active' ? publicUser(own, await inTenant(() => rolesHere(userId))) : null;
      }
      const row = await asMainAccount(() => accounts(() => User.findOne({ where: { id: userId } })));
      if (!row || row.status !== 'active') return null;
      if (!await allowedHere(userId)) return null;
      const roles = await loadUserRoles(userId);
      return publicUser(row, roles);
    } catch (error) {
      sessionLookupFailed(error, context);
      return null;
    }
  },
  createSession: async (user, c) => {
    const full = await accountOf(user.id, () => User.findOne({ where: { id: user.id } }));
    if (!full) throw new Error('User not found');
    return authSessions.create(full.id, c);
  },
});

async function sessionFingerprint(token: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

const credentials = createCredentialVerifier<RowOf<User>, PublicUser>({
  find: email => User.findOne({ where: { email } }),
  passwordHash: user => user.passwordHash,
  user: async user => publicUser(user, await loadUserRoles(user.id)),
  async replacePasswordHash(user, expected, replacement) {
    const result = await User.update({ id: user.id, passwordHash: expected }, { passwordHash: replacement });
    return result.meta.rowsAffected === 1;
  },
});

/** Counts the attempt before the password check, so parallel guesses also count. */
export async function loginUser(email: string, password: string, address = clientAddress()): Promise<PublicUser | null> {
  return accountByEmail(email, () => accounts(async () => {
  const allowed = await security.signInBegin(email, address);
  if (!allowed.ok) throw new SignInLockedError(allowed.retryAfterMs);
  const user = await credentials.verify(email, password);
  if (!user) return null;
  await security.signInSucceeded(email, address);
  const status = (await User.findOne({ where: { id: user.id } }))?.status;
  if (status === 'pending') throw new SignInPendingError();
  if (status !== 'active') return null;
  if (!await allowedHere(user.id)) throw new SignInMemberError(currentTenant()!.name);
  return user;
  }), null);
}

export class SignInMemberError extends ClientVisibleError {
  constructor(tenant: string) {
    super(`This account is not a member of ${tenant}.`);
    this.name = 'SignInMemberError';
  }
}

export class SignInPendingError extends ClientVisibleError {
  constructor() {
    super('Your account waits for an administrator to approve it. We will email you when it is ready.');
    this.name = 'SignInPendingError';
  }
}

export class SignInLockedError extends ClientVisibleError {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super(`Too many sign-in attempts. Try again in ${Math.max(1, Math.ceil(retryAfterMs / 60_000))} minutes.`);
    this.name = 'SignInLockedError';
    this.retryAfterMs = retryAfterMs;
  }
}

export class SignInPasskeyError extends ClientVisibleError {
  constructor() {
    super('Two-step sign-in is required, and this account\'s second step is its passkey. Sign in with your passkey.');
    this.name = 'SignInPasskeyError';
  }
}

function clientAddress(): string {
  const c = getRequestContext();
  return c ? getClientIp(c) : 'unknown';
}

const PASSWORD_CHECKS = { max: 10, windowMs: 15 * 60_000 };

export async function passwordMatches(userId: string, password: string): Promise<boolean> {
  return accountOf(userId, async () => {
  if (!(await security.attempt('password-check', userId, PASSWORD_CHECKS.max, PASSWORD_CHECKS.windowMs))) {
    throw new ClientVisibleError('Too many wrong passwords. Wait a few minutes, then try again.');
  }
  const row = await User.findOne({ where: { id: userId } });
  const matches = !!row && (await credentials.verify(row.email, password))?.id === userId;
  if (matches) await security.release('password-check', userId);
  return matches;
  });
}

export async function registrationOpen(): Promise<boolean> {
  return accounts(async () => {
  return authOptions.registration.open;
  });
}

export async function setupRequired(): Promise<boolean> {
  return accounts(async () => {
  if (!env(authOptions.setupCodeVariable, '') || currentTenant()) return false;
  try { return !(await User.exists({ networkAdmin: true })); }
  catch { return false; }
  });
}

/** What to do when no account is an administrator. Only for development. */
export async function administratorHint(): Promise<string | null> {
  if (!import.meta.env.DEV || currentTenant()) return null;
  const missing = await accounts(async () => !(await User.exists({ networkAdmin: true })) && !(await UserRole.exists({ roleId: 'admin' }))).catch(() => false);
  if (!missing) return null;
  return env(authOptions.setupCodeVariable, '')
    ? `No account is an administrator yet. Sign out, open /auth/setup and enter the value of ${authOptions.setupCodeVariable}.`
    : `No account is an administrator yet. Add ${authOptions.setupCodeVariable}=<a code> to your environment file, restart, sign out and open /auth/setup.`;
}

async function sameSecret(candidate: string, expected: string): Promise<boolean> {
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(candidate), digest(expected)]);
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index]! ^ b[index]!;
  return difference === 0;
}

export async function completeSetup(code: string, account: { email: string; password: string; name?: string }): Promise<PublicUser> {
  return accounts(async () => {
  if (!(await security.attempt('setup', clientAddress(), 5, 60_000))) throw new ClientVisibleError('Too many attempts. Wait a minute, then try again.');
  const expected = env(authOptions.setupCodeVariable, '');
  if (!expected || !(await sameSecret(code, expected))) throw new ClientVisibleError('The setup code is not right.');
  if (!(await setupRequired())) throw new ClientVisibleError('This site is already set up.');
  const now = new Date();
  let role = await Role.findOne({ where: { id: 'admin' } });
  if (!role) {
    await Role.insert({ id: 'admin', name: 'admin', permissions: [...ALL_PERMISSIONS], createdAt: now });
    role = await Role.findOne({ where: { id: 'admin' } });
  }
  if (!role) throw new Error('Unable to create the admin role.');
  const id = uuidv7();
  const email = account.email.trim().toLowerCase();
  await User.insert({ id, email, name: account.name?.trim() || null, passwordHash: await hashPassword(account.password), avatar: null, meta: null, status: 'active', networkAdmin: true, createdAt: now });
  await UserRole.insert({ userId: id, roleId: role.id, createdAt: now });
  return (await userById(id))!;
  });
}

/** A client chooses the Host header, so links use APP_URL.
Without APP_URL, only a localhost address gives an origin. */
export function linkOrigin(): string | null {
  const own = tenantAccountHome() ? tenantOrigin(currentTenant()) : null;
  if (own) return own;
  const configured = env('APP_URL', '').replace(/\/+$/, '');
  if (configured) return configured;
  const c = getRequestContext();
  if (!c) return null;
  const url = new URL(c.req.url);
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? url.origin : null;
}


// The database holds only the hash of a link token.
type LinkKind = Extract<SessionKind, 'verify' | 'magic' | 'password_reset'>;
const LINK_TOKEN = /^[A-Za-z0-9_-]{20,128}$/;
const VERIFICATION_TTL_MS = 48 * 60 * 60_000;
const MAGIC_LINK_TTL_MS = 15 * 60_000;

async function linkId(kind: LinkKind, token: string): Promise<string> {
  return `${kind}:${await security.sha256Hex(token)}`;
}

async function createLink(kind: LinkKind, userId: string, ttlMs: number): Promise<string> {
  const token = security.randomToken(32);
  const now = new Date();
  await Session.insert({ id: await linkId(kind, token), userId, data: null, createdAt: now, expiresAt: new Date(now.getTime() + ttlMs),
    kind, meta: null, location: null, userAgent: null, ipAddress: null });
  return token;
}

async function liveLink(kind: LinkKind, token: string): Promise<RowOf<Session> | null> {
  if (!LINK_TOKEN.test(token)) return null;
  const row = await Session.findOne({ where: { id: await linkId(kind, token), expiresAt: MoreThan(new Date()) } });
  return row && row.kind === kind ? row : null;
}

async function takeLink(kind: LinkKind, token: string): Promise<string | null> {
  const row = await liveLink(kind, token);
  if (!row?.userId) return null;
  // One conditional delete, so two requests cannot use the same link.
  const deleted = await Session.delete({ id: row.id, expiresAt: MoreThan(new Date()) });
  return deleted.meta.rowsAffected === 1 ? row.userId : null;
}

/** Does not use up the link. The page shows whose account the link opens. */
export async function linkAccountEmail(kind: LinkKind, token: string): Promise<string | null> {
  return accountByToken(() => accounts(async () => {
  const row = await liveLink(kind, token);
  if (!row?.userId) return null;
  return (await User.findOne({ where: { id: row.userId } }))?.email ?? null;
  }), value => value === null);
}

async function sendVerification(user: { id: string; email: string; name: string | null }): Promise<void> {
  const [mail, origin] = [mailer(), linkOrigin()];
  if (!mail || !origin) return;
  const token = await createLink('verify', user.id, VERIFICATION_TTL_MS);
  const title = await siteName().catch(() => '');
  await mail.send({ kind: 'verification', to: user.email, subject: `Confirm your email for ${title || 'the site'}`,
    text: `Hello ${user.name || user.email},\n\nConfirm your email address to finish creating your account on ${title || origin}:\n${origin}/auth/verify?token=${token}\n\nThe link works for two days. If you did not register, ignore this email.` });
}

export async function registerUser(email: string, password: string, name?: string): Promise<PublicUser> {
  return (currentTenant() ? asTenantAccount : asMainAccount)(() => accounts(async () => {
  const options = authOptions.registration;
  if (!options.open) throw new ClientVisibleError('Registration is closed on this site.');
  const verify = options.verifyEmail && mailer() !== null;
  // Refuse the registration, because an active account skips the email confirmation.
  if (verify && !linkOrigin()) {
    console.warn('[Cossack Auth] registration refused: email confirmation is on, but APP_URL is not set, so no confirmation link can be sent');
    throw new ClientVisibleError('Registration is not available right now. Ask the site\'s administrator.');
  }
  // Replace an unconfirmed account, so it does not block the email address.
  const existing = await User.findOne({ where: { email } });
  if (existing?.status === 'unconfirmed') await removeAccount(existing.id);
  else if (existing) throw new ClientVisibleError('An account with this email already exists.');
  const id = uuidv7();
  name = (await authEvents.beforeRegister({ email, name: name ?? '' })).name || undefined;
  const status = verify ? 'unconfirmed' : options.approve ? 'pending' : 'active';
  await User.insert({ id, email, name: name ?? null, passwordHash: await hashPassword(password), avatar: null, meta: null, status, tenantAccount: tenantAccountHome(), createdAt: new Date() });
  const role = options.defaultRole ? await Role.findOne({ where: { id: options.defaultRole } }) ?? await Role.findOne({ where: { name: options.defaultRole } }) : null;
  if (role) await UserRole.insert({ userId: id, roleId: role.id, createdAt: new Date() });
  const user: PublicUser = { id, email, name: name ?? '', avatar: null, meta: null, roles: role ? [{ id: role.id, name: role.name, permissions: role.permissions ?? [] }] : [] };
  await authEvents.registered({ id, email, name: name ?? '' }, verify ? 'verification' : options.approve ? 'approval' : 'active');
  if (verify) {
    await sendVerification({ id, email, name: name ?? null });
    return { ...user, verification: 'sent' };
  }
  return options.approve ? { ...user, approval: 'pending' } : user;
  }));
}

export async function removeAccount(userId: string): Promise<void> {
  await endSessionsEverywhere(userId);
  await Session.delete({ userId });
  await apiTokens.revokeAll(userId);
  await sql`DELETE FROM user_roles WHERE user_id = ${userId}`;
  await security.reset(userId);
  await OAuthAccount.delete({ userId });
  await TenantMember.delete({ userId });
  await User.delete({ id: userId });
}

export async function verifyEmail(token: string): Promise<{ user: string; pending: boolean } | null> {
  return accountByToken(() => accounts(async () => {
  const userId = await takeLink('verify', token);
  if (!userId) return null;
  const pending = authOptions.registration.approve;
  const updated = await User.update({ id: userId, status: 'unconfirmed' }, { status: pending ? 'pending' : 'active' });
  return updated.meta.rowsAffected === 1 ? { user: userId, pending } : null;
  }), value => value === null);
}

export async function registrationApproval(): Promise<boolean> {
  return accounts(async () => {
  return authOptions.registration.approve;
  });
}

export interface Registration { id: string; name: string; email: string; verified: boolean; createdAt: number }

export async function registrations(): Promise<Registration[]> {
  return (currentTenant() ? asTenantAccount : asMainAccount)(() => accounts(async () => {
  const rows = await User.find({ where: { status: In(['pending', 'unconfirmed']) }, order: { createdAt: 'asc' }, take: 200 });
  return rows.map(row => ({ id: row.id, name: row.name ?? '', email: row.email, verified: row.status === 'pending', createdAt: row.createdAt.getTime() }));
  }));
}

export async function approveRegistration(userId: string): Promise<boolean> {
  return accountOf(userId, async () => {
  const updated = await User.update({ id: userId, status: 'pending' }, { status: 'active' });
  if (updated.meta.rowsAffected !== 1) return false;
  const [user, mail, origin] = [await User.findOne({ where: { id: userId } }), mailer(), linkOrigin()];
  if (user && mail) {
    const title = await siteName().catch(() => '');
    const where = origin ? ` Sign in at:\n${origin}/auth/login\n` : '\n';
    await mail.send({ to: user.email, subject: `Your account on ${title || 'the site'} is ready`,
      text: `Hello ${user.name || user.email},\n\nAn administrator approved your account.${where}` }).catch(() => undefined);
  }
  return true;
  });
}

export async function deleteRegistration(userId: string): Promise<boolean> {
  return accountOf(userId, async () => {
  const user = await User.findOne({ where: { id: userId } });
  if (!user || (user.status !== 'pending' && user.status !== 'unconfirmed')) return false;
  await removeAccount(userId);
  return true;
  });
}

export const avatarUploads = storedAvatars;

export async function uploadAvatar(userId: string, file: File): Promise<string> {
  await requireOwnerOfShared(userId);
  if (!storedAvatars) throw new ClientVisibleError('Picture uploads need file storage. Enter an image URL instead.');
  const url = await storeAvatar(userId, file);
  await updateUserProfile(userId, { avatar: url });
  return url;
}

export interface ProfileUpdate {
  name?: string;
  avatar?: string | null;
  meta?: Record<string, unknown> | null;
}

export async function updateUserProfile(userId: string, patch: ProfileUpdate): Promise<void> {
  await requireOwnerOfShared(userId);
  return accountOf(userId, async () => {
  const values: Partial<User> = {};
  if (patch.name !== undefined) values.name = patch.name;
  if (patch.avatar !== undefined) values.avatar = patch.avatar;
  if (patch.meta !== undefined) values.meta = patch.meta;
  if (Object.keys(values).length === 0) return;
  await User.update({ id: userId }, values);
  });
}

const RESET_TTL_MS = 60 * 60_000;
const INVITATION_TTL_MS = 7 * 24 * 60 * 60_000;

async function createPasswordResetToken(email: string, ttlMs = RESET_TTL_MS): Promise<string | null> {
  const user = await User.findOne({ where: { email } });
  if (!user) return null;
  return createLink('password_reset', user.id, ttlMs);
}

export const twoFactorAvailable = true;
export const TWO_FACTOR_COOKIE = 'two_factor';

export type SecurityStatus = security.AccountSecurity & {
  passkeysManagedAt?: { name: string; href: string | null } | null;
};

export type { ApiToken };

declare module 'hono' {
  interface ContextVariableMap {
    'auth.signInSecondFactor': boolean;
    'auth.sessionSecondFactor': boolean;
    /** The session could not be read, so the visitor can be signed in. */
    'auth.sessionUnavailable': boolean;
  }
}

export async function createSession(userId: string, c: Context, options: { secondFactor?: boolean } = {}) {
  return accountOf(userId, async () => {
  c.set('auth.signInSecondFactor', options.secondFactor === true);
  try { return await authSessions.create(userId, c); }
  finally { c.set('auth.signInSecondFactor', false); }
  });
}

async function userById(userId: string): Promise<PublicUser | null> {
  const row = await User.findOne({ where: { id: userId } });
  return row?.status === 'active' ? publicUser(row, await loadUserRoles(userId)) : null;
}

function twoFactorAsked(user: Pick<PublicUser, 'roles'>): boolean {
  const { requireTwoFactor, twoFactorRoles } = authOptions.security;
  if (!requireTwoFactor) return false;
  return twoFactorRoles.length === 0 || user.roles.some(role => twoFactorRoles.includes(role.name) || twoFactorRoles.includes(role.id));
}

export async function beginTwoFactor(userId: string): Promise<string | null> {
  return accountOf(userId, async () => {
  if (await security.requiresCode(userId)) return security.createChallenge('signin', userId, 'password');
  const user = await userById(userId);
  if (user && twoFactorAsked(user) && await security.hasSecondFactor(userId)) throw new SignInPasskeyError();
  return null;
  });
}

export async function completeTwoFactor(challengeId: string, code: string): Promise<{ user: PublicUser; recovery: boolean } | { error: string; expired: boolean }> {
  const own = currentTenant() ? await asTenantAccount(() => accounts(async () => (await security.challenge(challengeId, 'signin')) !== null)) : false;
  return (own ? asTenantAccount : asMainAccount)(() => accounts(async () => {
  const expired = { error: 'The sign-in expired. Enter your password again.', expired: true };
  const pending = await security.challenge(challengeId, 'signin');
  if (!pending?.userId) return expired;
  const attempt = await security.secondFactorAttempt(challengeId, pending.userId);
  if (attempt === 'expired') return expired;
  if (attempt === 'locked') return { error: 'Too many wrong codes for this account. Try again in 15 minutes.', expired: true };
  const used = await security.verifyCode(pending.userId, code);
  if (!used) {
    await security.failChallenge(challengeId);
    const { left } = attempt;
    return left > 0
      ? { error: `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, expired: false }
      : { error: 'Too many wrong codes. Enter your password again.', expired: true };
  }
  if (!(await security.takeChallenge(challengeId, 'signin'))) return expired;
  await security.secondFactorSucceeded(pending.userId);
  const user = await userById(pending.userId);
  if (!user) return { error: 'This account cannot sign in.', expired: true };
  return { user, recovery: used === 'recovery' };
  }));
}

export async function securityStatus(userId: string): Promise<SecurityStatus> {
  return accountOf(userId, async () => {
  return { ...await security.status(userId), passkeysManagedAt: await passkeysElsewhere(userId) };
  });
}

async function passkeysElsewhere(userId: string): Promise<{ name: string; href: string | null } | null> {
  if (!currentTenant() || await tenantAccount(userId)) return null;
  const origin = tenantOrigin(null);
  return { name: await mainSiteName(), href: origin ? `${origin}/dashboard/profile/security` : null };
}

export async function secondFactorRequired(user: PublicUser, c: Context | undefined = getRequestContext()): Promise<boolean> {
  return accountOf(user.id, async () => {
  if (!twoFactorAsked(user)) return false;
  return c?.get('auth.sessionSecondFactor') !== true;
  });
}

/** A password-only session can add the first factor, but not a second one beside it. */
async function requireFactorSetupAllowed(userId: string): Promise<void> {
  const c = getRequestContext();
  const user = c?.get('user') as PublicUser | undefined;
  if (!user || user.id !== userId || c?.get('auth.sessionSecondFactor') === true) return;
  if (!twoFactorAsked(user)) return;
  if (await security.hasSecondFactor(userId)) {
    throw new ClientVisibleError('This account already has two-step sign-in. Sign out, then sign in again with it.');
  }
}

async function factorAdded(userId: string, hadFactor: boolean): Promise<void> {
  const c = getRequestContext();
  const id = c ? getCookie(c, SESSION_COOKIE) : undefined;
  const user = c?.get('user') as PublicUser | undefined;
  if (!c || !id || user?.id !== userId) return;
  if (hadFactor && c.get('auth.sessionSecondFactor') !== true) return;
  await sessions(() => Session.update({ id, userId }, { secondFactor: true }));
  c.set('auth.sessionSecondFactor', true);
}

function requireFactorUsed(userId: string): void {
  const c = getRequestContext();
  const user = c?.get('user') as PublicUser | undefined;
  if (!user || user.id !== userId || c?.get('auth.sessionSecondFactor') === true) return;
  if (!twoFactorAsked(user)) return;
  throw new ClientVisibleError('Sign out, then sign in again with two-step sign-in to change it.');
}

async function checkAccountCode(userId: string, code: string): Promise<void> {
  if (!(await security.codeAttempt(userId))) throw new ClientVisibleError('Too many wrong codes for this account. Try again in 15 minutes.');
  if (!(await security.verifyCode(userId, code))) throw new ClientVisibleError('That code is not right.');
  await security.secondFactorSucceeded(userId);
}

export async function startAuthenticator(user: PublicUser): Promise<{ secret: string; uri: string; qr: string }> {
  return accountOf(user.id, async () => {
  await requireFactorSetupAllowed(user.id);
  const secret = await security.startTotp(user.id);
  const uri = totpUri({ secret, issuer: await siteName().catch(() => 'Cossack'), account: user.email });
  return { secret, uri, qr: renderSVG(uri, { border: 1 }) };
  });
}

export async function confirmAuthenticator(userId: string, code: string): Promise<string[]> {
  return accountOf(userId, async () => {
  await requireFactorSetupAllowed(userId);
  const hadFactor = await security.hasSecondFactor(userId);
  const codes = await security.confirmTotp(userId, code);
  await factorAdded(userId, hadFactor);
  return codes;
  });
}

export async function disableAuthenticator(userId: string, code: string): Promise<void> {
  return accountOf(userId, async () => {
  requireFactorUsed(userId);
  await checkAccountCode(userId, code);
  await security.disableTotp(userId);
  });
}

export async function newRecoveryCodes(userId: string, code: string): Promise<string[]> {
  return accountOf(userId, async () => {
  requireFactorUsed(userId);
  await checkAccountCode(userId, code);
  return security.regenerateRecoveryCodes(userId);
  });
}

export async function resetSecondFactors(userId: string): Promise<void> {
  await requireOwnerOfShared(userId);
  return accountOf(userId, async () => {
  await security.reset(userId);
  });
}

async function passkeySite(c: Context): Promise<PasskeyConfig> {
  const url = new URL(c.req.url);
  const origins = new Set([url.origin]);
  if (c.req.header('x-forwarded-proto') === 'https') origins.add(`https://${url.host}`);
  const configured = env('APP_URL', '');
  if (configured) { try { origins.add(new URL(configured).origin); } catch { } }
  return { rpName: await siteName().catch(() => 'Cossack'), rpID: url.hostname, origin: [...origins] };
}

export async function passkeyRegistration(c: Context, user: PublicUser): Promise<{ challenge: string; options: PublicKeyCredentialCreationOptionsJSON }> {
  return accountOf(user.id, async () => {
  const elsewhere = await passkeysElsewhere(user.id);
  if (elsewhere) throw new ClientVisibleError(`Add or remove this account's passkeys on ${elsewhere.name}.`);
  await requireFactorSetupAllowed(user.id);
  const existing = await security.passkeys(user.id);
  const options = await passkeyRegistrationOptions(await passkeySite(c), { id: user.id, name: user.email, displayName: user.name },
    existing.map(passkey => ({ ...passkey, transports: passkey.transports ?? undefined })));
  return { challenge: await security.createChallenge('passkey-register', user.id, options.challenge), options };
  });
}

export async function addPasskey(c: Context, user: PublicUser, challengeId: string, response: RegistrationResponseJSON, name: string): Promise<void> {
  return accountOf(user.id, async () => {
  const pending = await security.challenge(challengeId, 'passkey-register');
  if (!pending || pending.userId !== user.id || !(await security.takeChallenge(challengeId, 'passkey-register'))) {
    throw new ClientVisibleError('The passkey request expired. Try again.');
  }
  const passkey = await verifyPasskeyRegistration(await passkeySite(c), response, pending.challenge);
  if (!passkey) throw new ClientVisibleError('The passkey could not be verified.');
  await requireFactorSetupAllowed(user.id);
  const hadFactor = await security.hasSecondFactor(user.id);
  await security.addPasskey(user.id, passkey, name);
  await factorAdded(user.id, hadFactor);
  });
}

export async function removePasskey(userId: string, id: string): Promise<void> {
  return accountOf(userId, async () => {
  requireFactorUsed(userId);
  await security.removePasskey(userId, id);
  });
}

/** Anyone can request a challenge, and each one is a stored row. */
export const PASSKEY_CHALLENGES = Object.freeze({ windowMs: 10 * 60_000, perAddress: 30, perHost: 2000 });

export async function passkeySignIn(c: Context): Promise<{ challenge: string; options: PublicKeyCredentialRequestOptionsJSON }> {
  return accounts(async () => {
  if (!(await security.attempt('passkey-options', `a:${clientAddress()}`, PASSKEY_CHALLENGES.perAddress, PASSKEY_CHALLENGES.windowMs))
    || !(await security.attempt('passkey-options', 'host', PASSKEY_CHALLENGES.perHost, PASSKEY_CHALLENGES.windowMs))) {
    throw new ClientVisibleError('Too many passkey sign-ins were started. Try again in a few minutes, or sign in with your password.');
  }
  const options = await passkeyAuthenticationOptions(await passkeySite(c));
  return { challenge: await security.createChallenge('passkey-signin', null, options.challenge), options };
  });
}

export async function completePasskeySignIn(c: Context, challengeId: string, response: AuthenticationResponseJSON): Promise<PublicUser | null> {
  return accountByToken(() => accounts(async () => {
  const pending = await security.challenge(challengeId, 'passkey-signin');
  if (!pending || !(await security.takeChallenge(challengeId, 'passkey-signin'))) return null;
  const passkey = await security.passkey(response?.id);
  if (!passkey) return null;
  const verified = await verifyPasskeyAuthentication(await passkeySite(c), response, pending.challenge, { ...passkey, transports: passkey.transports ?? undefined });
  if (!verified) return null;
  await security.usePasskey(passkey.id, verified.counter);
  if (!await allowedHere(passkey.userId)) throw new SignInMemberError(currentTenant()!.name);
  return userById(passkey.userId);
  }), value => value === null);
}

export const apiTokensAvailable = true;

export async function listApiTokens(userId: string): Promise<ApiToken[]> {
  await requireOwnerOfShared(userId);
  return accountOf(userId, async () => {
  return apiTokens.list(userId);
  });
}

export async function createApiToken(userId: string, name: string, scope: 'read' | 'write', expiresInDays: number | null = null): Promise<string> {
  await requireOwnerOfShared(userId);
  return accountOf(userId, async () => {
  // An application password signs in without a second factor.
  const owner = await userById(userId);
  const own = owner?.id === (getRequestContext()?.get('user') as PublicUser | undefined)?.id;
  if (owner && twoFactorAsked(owner) && (!(await security.hasSecondFactor(userId)) || (own && await secondFactorRequired(owner)))) {
    throw new ClientVisibleError('This site requires two-step sign-in. Set it up before creating application passwords.');
  }
  const expiresAt = expiresInDays && expiresInDays > 0 ? Date.now() + Math.trunc(expiresInDays) * 86_400_000 : null;
  return (await apiTokens.create(userId, { name, scope, expiresAt })).token;
  });
}

export async function revokeApiToken(userId: string, id: string): Promise<void> {
  await requireOwnerOfShared(userId);
  return accountOf(userId, async () => {
  requireFactorUsed(userId);
  await apiTokens.revoke(userId, id);
  });
}

/** Pass the token from `Authorization: Bearer app_...`. Returns null for an account that is not active. */
export async function apiTokenUser(token: string): Promise<{ user: PublicUser; scope: 'read' | 'write' } | null> {
  return accountByToken(() => accounts(async () => {
  const verified = await apiTokens.verify(token);
  if (!verified) return null;
  const user = await userById(verified.userId);
  return user ? { user, scope: verified.scope } : null;
  }), value => value === null);
}

export async function requestPasswordReset(email: string): Promise<void> {
  return accountByEmail(email, () => accounts(async () => {
  const key = await security.sha256Hex(email.trim().toLowerCase());
  if (!(await security.attempt('reset', `e:${key}`, security.RESET_REQUESTS.perEmail, security.RESET_REQUESTS.windowMs))
    || !(await security.attempt('reset', `a:${clientAddress()}`, security.RESET_REQUESTS.perAddress, security.RESET_REQUESTS.windowMs))) return;
  const [mail, origin] = [mailer(), linkOrigin()];
  if (!mail || !origin) return;
  const token = await createPasswordResetToken(email);
  if (!token) return;
  const resetUrl = `${origin}/auth/reset-password?token=${token}`;
  await mail.send({ kind: 'reset', to: email, subject: 'Reset your password',
    text: `We received a request to reset your password. Choose a new one here; the link works for one hour:\n${resetUrl}\n\nIf you did not ask for it, ignore this email.` });
  }), undefined);
}

export async function resetPassword(token: string, newPassword: string): Promise<boolean> {
  return accountByToken(() => accounts(async () => {
  const userId = await takeLink('password_reset', token);
  if (!userId) return false;
  const passwordHash = await hashPassword(newPassword);
  await User.update({ id: userId }, { passwordHash });
  await endSessionsEverywhere(userId);
  await Session.delete({ userId });
  return true;
  }), value => value === false);
}

export async function logout(c: Context): Promise<{ headers: Headers }> {
  return accounts(async () => {
  return { headers: await authSessions.revoke(getCookie(c, SESSION_COOKIE) ?? '', c) };
  });
}

export const expiredSessionCookie = authSessions.expiredCookie;

export interface SessionInfo {
  /** The public ID of the session, not the cookie token. */
  reference: string;
  expiresAt: string;
  createdAt: string;
  current: boolean;
  location: string | null;
  userAgent: string | null;
  ipAddress: string | null;
}


const PUBLIC_SESSION_REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function sessionOwner(c: Context): { userId: string; currentId: string } {
  const user = c.get('user') as PublicUser | undefined;
  const currentId = getCookie(c, SESSION_COOKIE);
  if (!user || typeof user.id !== 'string' || !user.id || !currentId) {
    throw new ClientVisibleError('Sign in to manage sessions.');
  }
  return { userId: user.id, currentId };
}

function validSessionReference(row: RowOf<Session>): boolean {
  return typeof row.publicId === 'string' && PUBLIC_SESSION_REFERENCE.test(row.publicId) && row.publicId !== row.id;
}

async function sessionWithReference(row: RowOf<Session>, userId: string): Promise<RowOf<Session> | null> {
  if (row.userId !== userId || row.kind !== 'auth' || row.expiresAt.getTime() <= Date.now()) return null;
  if (row.publicId == null) {
    await sql`UPDATE sessions SET public_id = ${crypto.randomUUID()}
      WHERE id = ${row.id} AND user_id = ${userId} AND public_id IS NULL
        AND kind = ${AUTH}
        AND expires_at > ${new Date()}`;
    const stored = await Session.findOne({ where: { id: row.id, userId } });
    if (!stored || stored.kind !== 'auth' || stored.expiresAt.getTime() <= Date.now()) return null;
    row = stored;
  }
  if (!validSessionReference(row)) throw new Error('Invalid session management reference.');
  return row;
}

async function currentSessionReference(userId: string, currentId: string): Promise<string> {
  const row = await Session.findOne({ where: { id: currentId, userId } });
  const current = row ? await sessionWithReference(row, userId) : null;
  if (!current) throw new ClientVisibleError('Sign in to manage sessions.');
  return current.publicId!;
}

export async function listUserSessions(c: Context): Promise<SessionInfo[]> {
  return sessions(async () => {
  return sessionsOf(c, sessionOwner(c).userId);
  });
}

export async function sessionsOf(c: Context, userId: string): Promise<SessionInfo[]> {
  return sessions(async () => {
  const currentId = getCookie(c, SESSION_COOKIE);
  const rows = await Session.find({
    where: { userId, expiresAt: MoreThan(new Date()) },
  });
  const sessions: SessionInfo[] = [];
  for (const candidate of rows) {
    const row = await sessionWithReference(candidate, userId);
    if (!row) continue;
    sessions.push({
      reference: row.publicId!,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: (row.createdAt || row.expiresAt).toISOString(),
      current: row.id === currentId,
      location: row.location,
      userAgent: row.userAgent,
      ipAddress: row.ipAddress,
    });
  }
  return sessions;
  });
}

export async function revokeSession(c: Context, reference: string): Promise<boolean> {
  return sessions(async () => {
  const { userId, currentId } = sessionOwner(c);
  if (typeof reference !== 'string' || !PUBLIC_SESSION_REFERENCE.test(reference)) return false;
  const currentReference = await currentSessionReference(userId, currentId);
  const result = await sql`DELETE FROM sessions
    WHERE public_id = ${reference} AND user_id = ${userId} AND id <> ${currentId}
      AND public_id <> ${currentReference}
      AND kind = ${AUTH}
      AND expires_at > ${new Date()}`;
  if (result.meta.rowsAffected === 1 && !currentTenant()) await endReached(reference);
  return result.meta.rowsAffected === 1;
  });
}

export async function revokeSessionOf(c: Context, userId: string, reference: string): Promise<boolean> {
  return sessions(async () => {
  if (typeof reference !== 'string' || !PUBLIC_SESSION_REFERENCE.test(reference)) return false;
  const result = await sql`DELETE FROM sessions
    WHERE public_id = ${reference} AND user_id = ${userId} AND id <> ${getCookie(c, SESSION_COOKIE) ?? ''}
      AND kind = ${AUTH}
      AND expires_at > ${new Date()}`;
  if (result.meta.rowsAffected === 1 && !currentTenant()) await endReached(reference);
  return result.meta.rowsAffected === 1;
  });
}

export async function revokeSessionsOf(c: Context, userId: string): Promise<void> {
  return sessions(async () => {
  await sql`DELETE FROM sessions WHERE user_id = ${userId} AND id <> ${getCookie(c, SESSION_COOKIE) ?? ''}
    AND kind = ${AUTH}`;
  await endReachedOfUser(userId, getCookie(c, SESSION_COOKIE) ?? '');
  });
}

/** Signs the user out everywhere. With `keep`, the session of that request stays. */
export async function endUserSessions(userId: string, keep?: Context): Promise<void> {
  if (keep) return revokeSessionsOf(keep, userId);
  if (currentTenant()) await Session.delete({ userId });
  else await accounts(async () => {
    await endSessionsEverywhere(userId);
    await Session.delete({ userId });
  });
}

export async function revokeAllUserSessions(c: Context, keepCurrent = false): Promise<void> {
  return sessions(async () => {
  const { userId, currentId } = sessionOwner(c);
  if (keepCurrent) {
    const currentReference = await currentSessionReference(userId, currentId);
    await sql`DELETE FROM sessions WHERE user_id = ${userId}
      AND id <> ${currentId} AND (public_id IS NULL OR public_id <> ${currentReference})
      AND kind = ${AUTH}`;
  } else {
    await sql`DELETE FROM sessions WHERE user_id = ${userId} AND kind = ${AUTH}`;
  }
  await endReachedOfUser(userId, keepCurrent ? currentId : '');
  });
}

const PURGE_EVERY_MS = 60 * 60 * 1000;
const purged = new Map<string, number>();

/** Expired application passwords stay, so their owner can see and remove them. */
export async function purgeExpired(now = new Date()): Promise<void> {
  await Session.delete({ expiresAt: LessThan(now) });
  await security.purgeExpired();
  await security.purgeAttempts();
  if (!currentTenant()) await TenantHandoff.delete({ expiresAt: LessThan(now) });
}

export async function purgeExpiredInTurn(now = Date.now()): Promise<boolean> {
  const database = currentTenant()?.database ?? '';
  if (now - (purged.get(database) ?? 0) < PURGE_EVERY_MS) return false;
  if (purged.size > 5000) purged.clear();
  purged.set(database, now);
  try {
    await purgeExpired();
    return true;
  } catch (error) {
    console.error('[Cossack Auth] could not purge expired sessions and sign-in steps', missingTableHint(error) ?? error);
    return false;
  }
}

export const SESSION_COOKIE_NAME = SESSION_COOKIE;

export async function deleteOwnAccount(c: Context, userId: string, password: string): Promise<{ headers: Headers }> {
  return accounts(async () => {
  if (!(await passwordMatches(userId, password))) throw new ClientVisibleError('The password is not right.');
  if ((await User.findOne({ where: { id: userId } }))?.networkAdmin && (await User.find({ where: { networkAdmin: true, status: 'active' }, take: 2 })).every((other) => other.id === userId)) {
    throw new ClientVisibleError('The last network administrator cannot delete their account. Make someone else one first.');
  }
  const lastAdmin = (await sql<{ total: number }>`
    SELECT COUNT(*) AS total FROM user_roles ur INNER JOIN roles r ON r.id = ur.role_id INNER JOIN users u ON u.id = ur.user_id
    WHERE r.id = 'admin' AND u.status = 'active' AND ur.user_id <> ${userId}
  `).rows[0];
  if ((await rolesHere(userId)).some((role) => role.id === 'admin') && !Number(lastAdmin?.total ?? 0)) throw new ClientVisibleError('The last administrator cannot delete their account. Give someone else the admin role first.');
  // Delete the row first, because this statement refuses to remove the last administrator.
  if (!await adminGuard.deleteAccountRow(userId, true) && await User.exists({ id: userId })) {
    throw new ClientVisibleError('The last administrator cannot delete their account. Give someone else the role first.');
  }
  await revokeSessionsOf(c, userId);
  const { headers } = await logout(c);
  await removeAccount(userId);
  return { headers };
  });
}

export function magicLinksOn(): boolean {
  return (authOptions.authMethods as readonly string[]).includes('magic-link');
}

export async function requestMagicLink(email: string, returnTo = ''): Promise<void> {
  if (!magicLinksOn()) return;
  return accountByEmail(email, () => accounts(async () => {
  const [mail, origin] = [mailer(), linkOrigin()];
  if (!origin) return;
  const key = await security.sha256Hex(email.trim().toLowerCase());
  const allowedEmail = await security.attempt('magic', `e:${key}`, security.RESET_REQUESTS.perEmail, security.RESET_REQUESTS.windowMs);
  const allowedAddress = await security.attempt('magic', `a:${clientAddress()}`, security.RESET_REQUESTS.perAddress, security.RESET_REQUESTS.windowMs);
  if (!allowedEmail || !allowedAddress || !mail) return;
  const account = await User.findOne({ where: { email } });
  if (!account || account.status !== 'active') return;
  const token = await createLink('magic', account.id, MAGIC_LINK_TTL_MS);
  const title = await siteName().catch(() => '');
  const back = returnTo ? `&redirect=${encodeURIComponent(returnTo)}` : '';
  await mail.send({ kind: 'magic-link', to: account.email, subject: `Sign in to ${title || 'the site'}`,
    text: `Open this link to sign in; it works once, for fifteen minutes:\n${origin}/auth/magic?token=${token}${back}\n\nIf you did not ask for it, ignore this email.` });
  }), undefined);
}

export async function consumeMagicLink(token: string): Promise<string | null> {
  if (!magicLinksOn()) return null;
  return accountByToken(() => accounts(async () => {
  const userId = await takeLink('magic', token);
  if (!userId) return null;
  return (await User.findOne({ where: { id: userId } }))?.status === 'active' ? userId : null;
  }), value => value === null);
}

const oauthVariables = (provider: string) => ({
  clientId: `${provider.toUpperCase()}_CLIENT_ID`,
  clientSecret: `${provider.toUpperCase()}_CLIENT_SECRET`,
});

export function oauthProvider(provider: string): boolean {
  return authOptions.authMethods.includes('oauth') && (authOptions.oauth as readonly string[]).includes(provider);
}

function oauthConfigurationError(c: Context, provider: string): OAuthError | null {
  if (!oauthProvider(provider)) return new OAuthError('COSSACK_OAUTH_PROVIDER_UNKNOWN');
  const variables = oauthVariables(provider);
  const missing = [variables.clientId, variables.clientSecret].filter((name) => !String(c.env[name] ?? '').trim());
  if (missing.length) {
    return new OAuthError('COSSACK_OAUTH_CREDENTIALS_MISSING');
  }

  if (String(c.env.OAUTH_SECRET ?? '').length < 16) {
    return new OAuthError('COSSACK_OAUTH_SECRET_INVALID');
  }
  return null;
}

function oauthUnavailable(c: Context, error: OAuthError): Response {
  console.warn('[Cossack OAuth]', error.toJSON());
  const { message, ...diagnostic } = error.toJSON();
  return c.json({ error: message, ...diagnostic }, error.status);
}

export const oauthStateStore: OAuthStateStore = {
  async create(record) {
    await accounts(() => Session.insert({ id: record.key, userId: null, kind: 'oauth_state',
      data: { provider: record.provider }, meta: null,
      createdAt: new Date(record.createdAt), expiresAt: new Date(record.expiresAt),
      location: null, userAgent: null, ipAddress: null }));
  },
  async consume(key, provider, now) {
    // One conditional delete, so a callback cannot run twice.
    const result = await accounts(async () => sql`DELETE FROM sessions WHERE id = ${key}
      AND user_id IS NULL AND kind = ${'oauth_state' satisfies SessionKind} AND data = ${sql.json({ provider })}
      AND expires_at > ${new Date(Math.max(now, Date.now()))}`);
    return result.meta.rowsAffected === 1;
  },
};

function createOAuthForRequest(c: Context): OAuthKit {
  return createOAuth({
    secret: String(c.env.OAUTH_SECRET ?? ''),
    stateStore: oauthStateStore,
    providers: Object.fromEntries(authOptions.oauth.map((provider) => {
      const variables = oauthVariables(provider);
      return [provider, {
        clientId: String(c.env[variables.clientId] ?? ''),
        clientSecret: String(c.env[variables.clientSecret] ?? ''),
        redirectUrl: `/auth/${provider}/callback`,
      }];
    })),
  });
}

export const oauth: OAuthKit = {
  redirect: (provider) => async (c, next) => {
    const error = oauthConfigurationError(c, provider);
    if (error) return oauthUnavailable(c, error);
    return createOAuthForRequest(c).redirect(provider)(c, next);
  },
  callback: (provider, options) => async (c, next) => {
    const error = oauthConfigurationError(c, provider);
    if (error) return oauthUnavailable(c, error);
    return createOAuthForRequest(c).callback(provider, options)(c, next);
  },
};

export async function handleOAuthUser(
  provider: string,
  oauthUser: OAuthUser,
  _tokens: TokenSet,
  c: Context,
) {
  return accounts(async () => {
  const refused = (reason: 'closed' | 'pending' | 'inactive' | 'passkey') => c.redirect(`/auth/login?oauth=${reason}`);
  let account = await OAuthAccount.findOne({
    where: { provider, providerUserId: oauthUser.id },
  });
  let user = account
    ? await User.findOne({ where: { id: account.userId } })
    : null;
  if (account && !user) {
    await OAuthAccount.delete({ id: account.id });
    account = null;
  }
  // Trust only an address that the provider verified.
  const verifiedEmail = oauthUser.emailVerified === true ? oauthUser.email : null;
  if (!user && verifiedEmail) {
    const existing = await User.findOne({ where: { email: verifiedEmail } });
    if (existing) throw new ClientVisibleError('Sign in to your existing account before linking an OAuth provider.');
  }
  if (!user) {
    const options = authOptions.registration;
    if (!options.open) return refused('closed');
    const email = verifiedEmail ?? `${provider}-${oauthUser.id}@oauth.invalid`;
    let name: string;
    try { name = (await authEvents.beforeRegister({ email, name: oauthUser.name ?? oauthUser.nickname ?? '' })).name; }
    catch (error) {
      if (error instanceof ClientVisibleError) return refused('closed');
      throw error;
    }
    const id = uuidv7();
    await User.insert({
      id,
      email,
      name: name || null,
      passwordHash: null,
      avatar: oauthUser.avatar ?? null,
      meta: null,
      status: options.approve ? 'pending' : 'active',
      createdAt: new Date(),
    });
    const role = options.defaultRole ? await Role.findOne({ where: { id: options.defaultRole } }) ?? await Role.findOne({ where: { name: options.defaultRole } }) : null;
    if (role) await UserRole.insert({ userId: id, roleId: role.id, createdAt: new Date() });
    await authEvents.registered({ id, email, name }, options.approve ? 'approval' : 'active');
    user = await User.findOne({ where: { id } });
  }
  if (!user) throw new Error('Unable to provision OAuth user.');
  if (!account) {
    await OAuthAccount.insert({
      id: uuidv7(),
      userId: user.id,
      provider,
      providerUserId: oauthUser.id,
      createdAt: new Date(),
    });
  }
  if (user.status !== 'active') return refused(user.status === 'pending' ? 'pending' : 'inactive');
  let pending: string | null;
  try { pending = await beginTwoFactor(user.id); }
  catch (error) {
    if (!(error instanceof SignInPasskeyError)) throw error;
    return refused('passkey');
  }
  if (pending) {
    setCookie(c, TWO_FACTOR_COOKIE, pending, { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 300, secure: new URL(c.req.url).protocol === 'https:' });
    return c.redirect('/auth/two-factor');
  }
  if (auth.createSession) {
    const { headers } = await auth.createSession(publicUser(user), c);
    headers.forEach((value, key) => c.header(key, value));
  }
  return c.redirect(config('auth.redirectAfterLogin'));
  });
}


export const tenantsAvailable = authOptions.tenants.enabled;
export {
  addTenantDomain, addTenantMember, createTenant, listNetworkAdmins, listTenantMembers, listTenants, networkRunning, removeTenantDomain, removeTenantMember,
  registerTenant, setNetworkAdmin, setNetworkRunning, setPrimaryTenantDomain, setTenantRegistration, setTenantStatus, tenantRegistrationOpen, tenantsOf, verifyTenantDomain,
  type NetworkAdminSummary, type TenantDomainSummary, type TenantMemberSummary, type TenantSummary,
} from './services/tenants';
export { tenantOrigin } from './tenants';

export function onMainHost(): boolean {
  return !currentTenant();
}

export const sharedSignInAvailable = sharedSignIn;
const HANDOFF_MS = 60_000;

async function handoffId(code: string): Promise<string> {
  return sessionFingerprint(`tenant-handoff:${code}`);
}

export async function issueTenantHandoff(c: Context, host: string, state: string, next: string | null): Promise<{ url: string } | { error: string; status: 400 | 403 | 404 }> {
  return accounts(async () => {
  if (!sharedSignIn || currentTenant()) return { error: 'Not found.', status: 404 as const };
  const user = c.get('user') as PublicUser | undefined;
  const sessionId = getCookie(c, SESSION_COOKIE);
  const name = hostName(`http://${host}`);
  if (!user || !sessionId || !name || !/^[A-Za-z0-9_-]{16,128}$/.test(state)) return { error: 'The request is not complete.', status: 400 as const };
  const tenant = name === mainHost() ? null : await tenantOfHost(name);
  if (!tenant || tenant.status !== 'active') return { error: 'There is no such site.', status: 404 as const };
  const member = await TenantMember.exists({ tenantId: tenant.id, userId: user.id });
  if (!member && !user.networkAdmin) return { error: `This account is not a member of ${tenant.name}.`, status: 403 as const };
  const code = security.randomToken(32);
  await TenantHandoff.delete({ expiresAt: LessThan(new Date()) });
  await TenantHandoff.insert({ id: await handoffId(code), sessionId, userId: user.id, tenantId: tenant.id, expiresAt: new Date(Date.now() + HANDOFF_MS) });
  const url = new URL(c.req.url);
  url.hostname = name;
  url.pathname = '/auth/tenant/callback';
  url.search = new URLSearchParams({ code, state, ...(next ? { next } : {}) }).toString();
  return { url: url.toString() };
  });
}

export async function completeTenantHandoff(c: Context, code: string): Promise<Headers | null> {
  return accounts(async () => {
  const tenant = currentTenant();
  if (!sharedSignIn || !tenant || !/^[A-Za-z0-9_-]{16,128}$/.test(code)) return null;
  const id = await handoffId(code);
  const row = await TenantHandoff.findOne({ where: { id } });
  const taken = await TenantHandoff.delete({ id, tenantId: tenant.id });
  if (!row || row.tenantId !== tenant.id || taken.meta.rowsAffected !== 1 || row.expiresAt.getTime() <= Date.now()) return null;
  c.set('auth.sessionHome' as never, 'main' as never);
  let reference: string | null;
  let secondFactor = false;
  try {
    const parent = await authSessions.validate(row.sessionId, c);
    if (!parent || parent.userId !== row.userId) return null;
    const stored = await Session.findOne({ where: { id: parent.id } });
    reference = stored ? (await sessionWithReference(stored, row.userId))?.publicId ?? null : null;
    secondFactor = stored?.secondFactor === true;
  } finally { c.set('auth.sessionHome' as never, undefined as never); }
  if (!reference) return null;
  c.set('auth.sessionParent' as never, reference as never);
  c.set('auth.signInSecondFactor', secondFactor);
  try { return (await authSessions.create(row.userId, c)).headers; }
  finally { c.set('auth.signInSecondFactor', false); }
  });
}

/** `custom` marks a tenant's own domain. Its owner can read the code, so the visitor confirms first. */
export async function tenantHandoffTarget(host: string): Promise<{ name: string; host: string; custom: boolean } | null> {
  return asMainAccount(() => accounts(async () => {
  const name = hostName(`http://${host}`);
  const main = mainHost();
  if (!sharedSignIn || currentTenant() || !name || name === main) return null;
  const tenant = await tenantOfHost(name);
  if (!tenant || tenant.status !== 'active') return null;
  const own = (!!main && name.endsWith(`.${main}`)) || name === 'localhost' || name.endsWith('.localhost');
  return { name: tenant.name, host: name, custom: !own };
  }));
}

export async function tenantSignInUrl(c: Context, host: string): Promise<string | null> {
  return asMainAccount(() => accounts(async () => {
  const name = hostName(`http://${host}`);
  if (!sharedSignIn || currentTenant() || !name || name === mainHost()) return null;
  const tenant = await tenantOfHost(name);
  if (!tenant || tenant.status !== 'active') return null;
  const url = new URL(c.req.url);
  url.hostname = name;
  url.pathname = '/auth/login';
  url.search = '';
  return url.toString();
  }));
}

export function canInvite(): boolean {
  return mailer() !== null && linkOrigin() !== null;
}

export async function sendInvitation(userId: string): Promise<boolean> {
  return accountOf(userId, async () => {
  const [user, mail, origin] = [await User.findOne({ where: { id: userId } }), mailer(), linkOrigin()];
  if (!user || !mail || !origin) return false;
  const token = await createPasswordResetToken(user.email, INVITATION_TTL_MS);
  if (!token) return false;
  const title = currentTenant()?.name ?? await siteName().catch(() => '');
  await mail.send({ kind: 'invitation', to: user.email, subject: `You are invited to ${title || 'the site'}`,
    text: `Hello ${user.name || user.email},\n\nAn account was made for you on ${title || origin}. Set your password here within seven days:\n${origin}/auth/reset-password?token=${token}\n\nIf you were not expecting this, ignore this email.` });
  return true;
  });
}

/** Makes a link that works once, for an email of your own. The person chooses a password there. Returns null when there is no such account. */
export async function createPasswordLink(userId: string, { expiresInMs = INVITATION_TTL_MS }: { expiresInMs?: number } = {}): Promise<{ path: string; expiresAt: Date } | null> {
  if (!Number.isFinite(expiresInMs) || expiresInMs <= 0) throw new RangeError('expiresInMs must be a positive number of milliseconds.');
  return accountOf(userId, async () => {
  if (!await User.exists({ id: userId })) return null;
  const expiresAt = new Date(Date.now() + expiresInMs);
  return { path: `/auth/reset-password?token=${await createLink('password_reset', userId, expiresInMs)}`, expiresAt };
  });
}

export const RECOVERY_CODE_MIN_LENGTH = 24;
const RECOVERY_ATTEMPTS = Object.freeze({ max: 5, windowMs: 15 * 60_000 });

export interface RecoveryResult {
  email: string;
  resetUrl: string;
  expiresAt: number;
  secondFactorsCleared: boolean;
}

export async function recoverAccount(code: unknown, email: unknown, clearSecondFactors = false): Promise<RecoveryResult | { error: string; status: 400 | 401 | 403 | 404 | 429 }> {
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return accountByEmail(address, () => accounts(async () => {
  const expected = env(authOptions.recoveryCodeVariable, '').trim();
  if (!expected) return { error: `Recovery mode is off: set ${authOptions.recoveryCodeVariable} in the environment to turn it on.`, status: 403 as const };
  if (expected.length < RECOVERY_CODE_MIN_LENGTH) return { error: `${authOptions.recoveryCodeVariable} must be at least ${RECOVERY_CODE_MIN_LENGTH} characters.`, status: 403 as const };
  if (!(await security.attempt('recovery', `a:${clientAddress()}`, RECOVERY_ATTEMPTS.max, RECOVERY_ATTEMPTS.windowMs))) return { error: 'Too many recovery attempts. Wait fifteen minutes.', status: 429 as const };
  if (typeof code !== 'string' || !(await sameSecret(code, expected))) return { error: 'The recovery code is not correct.', status: 401 as const };
  if (!address || address.length > 254 || !address.includes('@')) return { error: 'Give the email address of the account.', status: 400 as const };
  const origin = linkOrigin();
  const user = await User.findOne({ where: { email: address } });
  if (!user || user.status !== 'active') return { error: 'No active account has this email.', status: 404 as const };
  if (!origin) return { error: 'Set APP_URL: without the site\'s address no reset link can be made.', status: 400 as const };
  const token = await createPasswordResetToken(address);
  if (!token) return { error: 'No active account has this email.', status: 404 as const };
  if (clearSecondFactors) await security.reset(user.id);
  console.warn(`[Cossack Auth] recovery mode made a reset link for ${user.id}${clearSecondFactors ? ' and removed its second factors' : ''}`);
  await mailer()?.send({ to: user.email, subject: 'A password reset link was made for your account',
    text: `Someone with access to the site's settings used recovery mode to make a password reset link for your account${clearSecondFactors ? ', and removed its second factors' : ''}. If this was not you or your administrator, tell the site's owner.` }).catch(() => undefined);
  return { email: user.email, resetUrl: `${origin}/auth/reset-password?token=${token}`, expiresAt: Date.now() + RESET_TTL_MS, secondFactorsCleared: clearSecondFactors };
  }), { error: 'Recover a main account on the main host.', status: 400 as const });
}

export async function recentSignIns(limit = 8): Promise<{ userId: string; createdAt: number; userAgent: string | null; ip: string | null }[]> {
  return sessions(async () => {
  const rows = (await Session.find({ where: { expiresAt: MoreThan(new Date()) }, order: { createdAt: 'desc' }, take: Math.min(Math.max(limit, 1), 50) * 3 }))
    .filter((row) => row.userId && row.kind === 'auth').slice(0, limit);
  return rows.map((row) => ({ userId: row.userId!, createdAt: row.createdAt.getTime(), userAgent: row.userAgent, ip: row.ipAddress }));
  });
}
