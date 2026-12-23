import { ClientVisibleError, getRequestContext } from '@cossackframework/core';
import { In, sql, TENANT_DATABASE } from '@cossackframework/database';
import { uuidv7 } from '../lib/uuid';
import { accounts, asMainAccount, currentTenant, forgetTenantHosts, inTenant, mainHost, RESERVED_SLUGS, setTenantRegistrationOn, setTenantsRunning, TENANT_SLUG, tenantRegistrationOn, tenantsEnabled, tenantsRunning, withTenant, type TenantInfo } from '../tenants';
import * as security from './security';
import { removeNetworkAdmin } from './admin-guard';
import { authOptions } from '../auth-options';
import { Tenant } from '@/models/Tenant';
import { TenantDomain } from '@/models/TenantDomain';
import { TenantMember } from '@/models/TenantMember';
import { TenantNetwork } from '@/models/TenantNetwork';
import { User } from '@/models/User';
import { Role } from '@/models/Role';
import { UserRole } from '@/models/UserRole';
import { UserSecurity } from '@/models/UserSecurity';
import { Passkey } from '@/models/Passkey';
import { ApiToken } from '@/models/ApiToken';

export interface TenantSummary extends TenantInfo {
  readonly createdAt: string;
  readonly members: number;
  readonly domains: TenantDomainSummary[];
  readonly purgedAt?: string;
}

export interface TenantDomainSummary { readonly host: string; readonly primary: boolean; readonly verified: boolean }

export const TENANT_PURGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface TenantMemberSummary {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly roles: string[];
}

const HOST = /^(?=.{1,191}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function required(): void {
  if (!tenantsEnabled) throw new ClientVisibleError('Tenants are not turned on (src/dashboard.config.ts).');
  if (currentTenant()) throw new ClientVisibleError('Tenants are managed on the main host.');
  const c = getRequestContext();
  if (c && (c.get('user' as never) as { networkAdmin?: boolean } | undefined)?.networkAdmin !== true) throw new ClientVisibleError('Only a network administrator manages tenants.');
}

export interface NetworkAdminSummary { readonly id: string; readonly email: string; readonly name: string }

export async function listNetworkAdmins(): Promise<NetworkAdminSummary[]> {
  required();
  return (await User.find({ where: { networkAdmin: true }, order: { email: 'asc' }, take: 500 })).map(user => ({ id: user.id, email: user.email, name: user.name ?? '' }));
}

export async function setNetworkAdmin(email: string, admin: boolean): Promise<void> {
  required();
  const account = await User.findOne({ where: { email: email.trim().toLowerCase() } });
  if (!account) throw new ClientVisibleError('No account has this email.');
  if (admin) await User.update({ id: account.id }, { networkAdmin: true });
  else await releaseNetworkAdmin(account.id);
}

export async function releaseNetworkAdmin(userId: string): Promise<void> {
  const change = 'left without the role';
  await requireAnotherNetworkAdmin(userId, change);
  if (await removeNetworkAdmin(userId) || !(await User.findOne({ where: { id: userId } }))?.networkAdmin) return;
  await requireAnotherNetworkAdmin(userId, change);
  throw new ClientVisibleError('The administrators changed at the same time. Try again.');
}

export async function requireAnotherNetworkAdmin(userId: string, change: string): Promise<void> {
  const account = await User.findOne({ where: { id: userId } });
  if (!account?.networkAdmin) return;
  const others = (await User.find({ where: { networkAdmin: true, status: 'active' }, take: 2 })).filter(user => user.id !== userId);
  if (!others.length) throw new ClientVisibleError(`The last network administrator cannot be ${change}.`);
}

function info(row: Tenant): TenantInfo {
  return { id: row.id, slug: row.slug, name: row.name, database: row.database, status: row.status };
}

export async function listTenants(): Promise<TenantSummary[]> {
  required();
  const [rows, members, domains] = await Promise.all([
    Tenant.find({ order: { createdAt: 'desc' }, take: 500 }),
    sql<{ tenantId: string; total: number }>`SELECT tenant_id AS tenantId, COUNT(*) AS total FROM tenant_members GROUP BY tenant_id`,
    TenantDomain.find({ take: 5000 }),
  ]);
  const memberCounts = new Map(members.rows.map(row => [row.tenantId, Number(row.total)]));
  const primaryOf = (id: string) => domains.find(domain => domain.tenantId === id && domain.isPrimary && domain.verifiedAt)?.host;
  return rows.map(row => ({
    ...info(row),
    ...(primaryOf(row.id) ? { primaryHost: primaryOf(row.id)! } : {}),
    createdAt: row.createdAt.toISOString(),
    members: memberCounts.get(row.id) ?? 0,
    domains: domains.filter(domain => domain.tenantId === row.id).map(domain => ({ host: domain.host, primary: domain.isPrimary, verified: domain.verifiedAt !== null }))
      .sort((a, b) => a.host < b.host ? -1 : 1),
    ...(row.status === 'deleted' && row.deletedAt ? { purgedAt: new Date(row.deletedAt.getTime() + TENANT_PURGE_MS).toISOString() } : {}),
  }));
}

export async function getTenant(id: string): Promise<TenantInfo | null> {
  required();
  const row = await Tenant.findOne({ where: { id } });
  return row ? info(row) : null;
}

export async function createTenant(input: { name: string; slug: string }, creator: { id: string }): Promise<TenantInfo> {
  required();
  return makeTenant(input, creator, true);
}

export const TENANT_REGISTRATIONS = Object.freeze({ max: 3, windowMs: 24 * 60 * 60 * 1000 });

export async function tenantRegistrationOpen(): Promise<boolean> {
  return tenantsEnabled && !currentTenant() && await tenantsRunning() && await tenantRegistrationOn();
}

export async function setTenantRegistration(on: boolean): Promise<void> {
  required();
  await setTenantRegistrationOn(on);
}

export async function registerTenant(input: { name: string; slug: string }, user: { id: string }): Promise<TenantInfo> {
  if (!await tenantRegistrationOpen()) throw new ClientVisibleError('Registration of tenants is closed.');
  if (!await security.attempt('tenant-registration', `u:${user.id}`, TENANT_REGISTRATIONS.max, TENANT_REGISTRATIONS.windowMs)) throw new ClientVisibleError('You registered three tenants today. Try again tomorrow.');
  return makeTenant(input, user, false);
}

const creatorKey = (id: string) => `tenant.creator:${id}`;

async function makeTenant(input: { name: string; slug: string }, creator: { id: string }, manager: boolean): Promise<TenantInfo> {
  const name = input.name.trim();
  const slug = input.slug.trim().toLowerCase();
  if (!name || name.length > 120) throw new ClientVisibleError('Give the tenant a name of at most 120 characters.');
  if (!TENANT_SLUG.test(slug) || RESERVED_SLUGS.includes(slug)) throw new ClientVisibleError('The address is lowercase letters, digits and hyphens, and not a reserved word.');
  const database = slug.replaceAll('-', '_');
  if (!TENANT_DATABASE.test(database)) throw new ClientVisibleError('The address is too long.');
  let row = await Tenant.findOne({ where: { slug } });
  if (row && row.status !== 'creating') throw new ClientVisibleError('A tenant with this address already exists.');
  // Another account cannot take over a tenant by asking for the same address.
  if (row && !manager && (await TenantNetwork.findOne({ where: { key: creatorKey(row.id) } }))?.value !== creator.id) {
    throw new ClientVisibleError('A tenant with this address already exists.');
  }
  if (!row) {
    const id = uuidv7();
    await Tenant.insert({ id, slug, name, database, status: 'creating', createdAt: new Date() });
    await TenantNetwork.upsert({ key: creatorKey(id), value: creator.id, updatedAt: new Date() }, ['key']);
    row = (await Tenant.findOne({ where: { id } }))!;
  }
  const tenant = info(row);
  const roles = await Role.find({ take: 500 });
  try {
    await withTenant(tenant, async () => {
      const known = new Set((await Role.find({ take: 500 })).map(role => role.name));
      const missing = roles.filter(role => !known.has(role.name));
      if (missing.length) await Role.insert(missing.map(role => ({ id: role.id, name: role.name, permissions: role.permissions, createdAt: new Date() })));
    });
  } catch (error) {
    console.error(`[tenants] could not prepare the database of ${slug}`, error);
    throw new ClientVisibleError(`The tenant's database could not be opened: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  await addMemberById(tenant, creator.id, ['admin']);
  await Tenant.update({ id: tenant.id }, { status: 'active' });
  await TenantNetwork.delete({ key: creatorKey(tenant.id) });
  forgetTenantHosts();
  return { ...tenant, status: 'active' };
}

export async function setTenantStatus(id: string, status: 'active' | 'archived' | 'deleted'): Promise<void> {
  required();
  const row = await Tenant.findOne({ where: { id } });
  if (!row || row.status === 'creating') throw new ClientVisibleError('Tenant not found.');
  await Tenant.update({ id }, { status, deletedAt: status === 'deleted' ? new Date() : null });
  forgetTenantHosts();
}

/** Does not delete the databases. Returns the tenants, so a script can remove them. */
export async function purgeDeletedTenants(now = Date.now()): Promise<TenantInfo[]> {
  const due = (await Tenant.find({ where: { status: 'deleted' }, take: 500 })).filter(row => row.deletedAt && row.deletedAt.getTime() + TENANT_PURGE_MS <= now);
  for (const row of due) {
    await TenantMember.delete({ tenantId: row.id });
    await TenantDomain.delete({ tenantId: row.id });
    await Tenant.delete({ id: row.id, status: 'deleted' });
  }
  if (due.length) forgetTenantHosts();
  return due.map(info);
}

export async function networkRunning(): Promise<boolean> {
  required();
  return tenantsRunning();
}

export async function setNetworkRunning(on: boolean): Promise<void> {
  required();
  await setTenantsRunning(on);
}

export async function addTenantDomain(id: string, host: string): Promise<void> {
  required();
  const name = host.trim().toLowerCase().replace(/\.$/, '');
  const main = mainHost();
  if (!HOST.test(name)) throw new ClientVisibleError('Enter a host name, such as app.example.com.');
  if (main && (name === main || name.endsWith(`.${main}`))) throw new ClientVisibleError(`Names under ${main} are tenants' own addresses.`);
  if (!await Tenant.exists({ id })) throw new ClientVisibleError('Tenant not found.');
  if (await TenantDomain.exists({ host: name })) throw new ClientVisibleError('This host name is already in use.');
  await TenantDomain.insert({ host: name, tenantId: id, isPrimary: false, verifiedAt: authOptions.tenants.verifyDomains ? null : new Date(), createdAt: new Date() });
  forgetTenantHosts();
}

export async function verifyTenantDomain(id: string, host: string): Promise<void> {
  required();
  const domain = await TenantDomain.findOne({ where: { host, tenantId: id } });
  if (!domain) throw new ClientVisibleError('Domain not found.');
  if (domain.verifiedAt) return;
  const base = new URL(env('APP_URL', '') || 'https://localhost');
  let answer = '';
  try {
    const response = await fetch(`${base.protocol}//${host}${base.port ? `:${base.port}` : ''}/.well-known/cossack-tenant`, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
    answer = response.ok ? (await response.text()).trim().slice(0, 200) : '';
  } catch { }
  if (answer !== id) throw new ClientVisibleError(`${host} does not point at this application yet. Point its DNS here and try again.`);
  await TenantDomain.update({ host, tenantId: id }, { verifiedAt: new Date() });
  forgetTenantHosts();
}

export async function setPrimaryTenantDomain(id: string, host: string): Promise<void> {
  required();
  if (host) {
    const domain = await TenantDomain.findOne({ where: { host, tenantId: id } });
    if (!domain) throw new ClientVisibleError('Domain not found.');
    if (!domain.verifiedAt) throw new ClientVisibleError('Verify the domain before making it the primary one.');
  }
  await TenantDomain.update({ tenantId: id }, { isPrimary: false });
  if (host) await TenantDomain.update({ host, tenantId: id }, { isPrimary: true });
  forgetTenantHosts();
}

export async function removeTenantDomain(id: string, host: string): Promise<void> {
  required();
  await TenantDomain.delete({ host, tenantId: id });
  forgetTenantHosts();
}

/** Call this in the main database's scope. `roleNames` holds role IDs. */
export async function addMemberById(tenant: TenantInfo, userId: string, roleNames: readonly string[] = []): Promise<void> {
  const account = await User.findOne({ where: { id: userId } });
  if (!account) throw new ClientVisibleError('Account not found.');
  await withTenant(tenant, () => joinHere(account, roleNames));
  await TenantMember.upsert({ tenantId: tenant.id, userId, createdAt: new Date() }, ['tenantId', 'userId']);
}

async function joinHere(account: User, roleNames: readonly string[]): Promise<void> {
  if (await User.exists({ id: account.id })) {
    await User.update({ id: account.id }, { email: account.email, name: account.name, avatar: account.avatar, status: 'active' });
  } else {
    await User.insert({ id: account.id, email: account.email, name: account.name, passwordHash: null, avatar: account.avatar, meta: null, status: 'active', createdAt: new Date() });
  }
  if (!roleNames.length) return;
  const roles = (await Role.find({ take: 500 })).filter(role => roleNames.includes(role.id));
  for (const role of roles) await UserRole.upsert({ userId: account.id, roleId: role.id, createdAt: new Date() }, ['userId', 'roleId']);
}

export async function addTenantMember(id: string, email: string, roleNames: readonly string[] = []): Promise<void> {
  required();
  const row = await Tenant.findOne({ where: { id } });
  if (!row) throw new ClientVisibleError('Tenant not found.');
  const account = await User.findOne({ where: { email: email.trim().toLowerCase() } });
  if (!account) throw new ClientVisibleError('No account has this email. The person registers first.');
  await addMemberById(info(row), account.id, roleNames);
}

export async function removeTenantMember(id: string, userId: string): Promise<void> {
  required();
  const row = await Tenant.findOne({ where: { id } });
  if (!row) throw new ClientVisibleError('Tenant not found.');
  await withTenant(info(row), leaveHere.bind(null, userId));
  await TenantMember.delete({ tenantId: id, userId });
}

async function leaveHere(userId: string): Promise<void> {
  await UserRole.delete({ userId });
  await User.delete({ id: userId });
}

export async function listTenantMembers(id: string): Promise<TenantMemberSummary[]> {
  required();
  const row = await Tenant.findOne({ where: { id } });
  if (!row) return [];
  return withTenant(info(row), async () => {
    const [users, assignments, roles] = await Promise.all([User.find({ order: { email: 'asc' }, take: 1000 }), UserRole.find({ take: 20_000 }), Role.find({ take: 500 })]);
    const names = new Map(roles.map(role => [role.id, role.name]));
    const rolesOf = new Map<string, string[]>();
    for (const { userId, roleId } of assignments) {
      const name = names.get(roleId);
      if (name) rolesOf.set(userId, [...(rolesOf.get(userId) ?? []), name]);
    }
    return users.map(user => ({ id: user.id, email: user.email, name: user.name ?? '',
      roles: (rolesOf.get(user.id) ?? []).sort() }));
  });
}

export async function joinCurrentTenant(input: { email: string; name?: string; passwordHash: string | null }): Promise<{ id: string; created: boolean }> {
  const tenant = currentTenant();
  if (!tenant) throw new Error('Not a tenant request.');
  if (await inTenant(() => User.exists({ email: input.email }))) throw new ClientVisibleError('An account with this email is already here.');
  const account = await asMainAccount(() => accounts(() => User.findOne({ where: { email: input.email } })));
  if (!account) {
    if (!input.passwordHash) throw new ClientVisibleError('Set a password for the new account.');
    const id = uuidv7();
    await inTenant(() => User.insert({ id, email: input.email, name: input.name ?? null, passwordHash: input.passwordHash, avatar: null, meta: null, status: 'active', tenantAccount: true, createdAt: new Date() }));
    return { id, created: true };
  }
  await inTenant(() => joinHere(account, []));
  await asMainAccount(() => accounts(() => TenantMember.upsert({ tenantId: tenant.id, userId: account.id, createdAt: new Date() }, ['tenantId', 'userId'])));
  return { id: account.id, created: false };
}

export async function tenantOwnAccount(userId: string): Promise<boolean> {
  if (!currentTenant()) return false;
  return inTenant(async () => (await User.findOne({ where: { id: userId } }))?.tenantAccount === true);
}

export async function leaveCurrentTenant(userId: string): Promise<void> {
  const tenant = currentTenant();
  if (!tenant) throw new Error('Not a tenant request.');
  await inTenant(async () => { await sql`DELETE FROM sessions WHERE user_id = ${userId}`; await leaveHere(userId); });
  await asMainAccount(() => accounts(() => TenantMember.delete({ tenantId: tenant.id, userId })));
}

export async function tenantsOf(userId: string): Promise<TenantInfo[]> {
  if (!tenantsEnabled) return [];
  return accounts(async () => {
    const memberships = await TenantMember.find({ where: { userId }, take: 500 });
    if (!memberships.length) return [];
    const ids = memberships.map(membership => membership.tenantId);
    const rows: Tenant[] = [];
    // D1 binds at most 100 values to a statement.
    for (let at = 0; at < ids.length; at += 90) rows.push(...await Tenant.find({ where: { id: In(ids.slice(at, at + 90)) }, take: 90 }));
    return rows.filter(row => row.status === 'active').map(info);
  });
}

async function takeSecurity(userId: string): Promise<UserSecurity | null> {
  const row = await UserSecurity.findOne({ where: { userId } });
  if (row) await UserSecurity.delete({ userId });
  // A passkey works only on the host that made it, and an application password only in its database.
  await Passkey.delete({ userId });
  await ApiToken.delete({ userId });
  return row;
}

async function giveSecurity(row: UserSecurity | null): Promise<void> {
  if (row && !await UserSecurity.exists({ userId: row.userId })) await UserSecurity.insert({ userId: row.userId, totpSecret: row.totpSecret, totpConfirmedAt: row.totpConfirmedAt, totpLastStep: row.totpLastStep, recovery: row.recovery, updatedAt: new Date() });
}

/** Keeps the ID, the password and the authenticator app. Call this in the main database's scope. */
export async function moveAccount(tenant: TenantInfo, userId: string, to: 'main' | 'tenant'): Promise<void> {
  required();
  const here = await withTenant(tenant, () => User.findOne({ where: { id: userId } }));
  if (!here) throw new ClientVisibleError('This tenant has no such user.');
  const account = await User.findOne({ where: { id: userId } });
  // A tenant account that is in the main database too is a move that stopped halfway. Finish it.
  if (to === 'main') {
    if (!here.tenantAccount) throw new ClientVisibleError('This is a shared account already.');
    if (!account && await User.exists({ email: here.email })) throw new ClientVisibleError('Another shared account has this email.');
    const kept = await withTenant(tenant, () => UserSecurity.findOne({ where: { userId } }));
    if (!account) await User.insert({ id: here.id, email: here.email, name: here.name, passwordHash: here.passwordHash, avatar: here.avatar, meta: here.meta, status: here.status, createdAt: here.createdAt });
    await giveSecurity(kept);
    await TenantMember.upsert({ tenantId: tenant.id, userId, createdAt: new Date() }, ['tenantId', 'userId']);
    await withTenant(tenant, async () => {
      await sql`DELETE FROM sessions WHERE user_id = ${userId}`;
      await takeSecurity(userId);
      await User.update({ id: userId }, { tenantAccount: false, passwordHash: null });
    });
    return;
  }
  if (here.tenantAccount && !account) throw new ClientVisibleError('This is an account of this tenant already.');
  if (!account) throw new ClientVisibleError('Account not found.');
  if (account.networkAdmin) throw new ClientVisibleError('A network administrator keeps a shared account.');
  if ((await TenantMember.find({ where: { userId }, take: 3 })).some(member => member.tenantId !== tenant.id)) throw new ClientVisibleError('This account is a member of other tenants too.');
  const kept = await UserSecurity.findOne({ where: { userId } });
  if (here.tenantAccount) await withTenant(tenant, () => giveSecurity(kept));
  else await withTenant(tenant, async () => {
    await sql`DELETE FROM sessions WHERE user_id = ${userId}`;
    await User.update({ id: userId }, { tenantAccount: true, passwordHash: account.passwordHash, email: account.email, name: account.name, status: account.status });
    await UserSecurity.delete({ userId });
    await giveSecurity(kept);
  });
  await sql`DELETE FROM sessions WHERE user_id = ${userId}`;
  await takeSecurity(userId);
  await UserRole.delete({ userId });
  await TenantMember.delete({ userId });
  await User.delete({ id: userId });
}
