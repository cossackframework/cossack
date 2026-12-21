import { In, sql } from '@cossackframework/database';
import { ClientVisibleError } from '@cossackframework/core';
import { uuidv7 } from '../lib/uuid';
import { canInvite, hashPassword, sendInvitation, type PublicUser } from '../auth';
import { accounts, currentTenant } from '../tenants';
import { forgetMemberships, joinCurrentTenant, leaveCurrentTenant, requireAnotherNetworkAdmin, tenantOwnAccount } from './tenants';
import * as security from './security';
import * as apiTokens from './api-tokens';
import * as adminGuard from './admin-guard';
import { defaultRole } from './roles';
import { authOptions } from '../auth-options';
import { User } from '@/models/User';
import { UserRole } from '@/models/UserRole';
import { Role } from '@/models/Role';
import type { RoleAssignment } from '@/models/User';

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  createdAt: string;
  /** Start of the user's newest sign-in session; null when none is left. */
  lastSignedInAt: string | null;
  roles: RoleAssignment[];
  /** A label beside the name in lists, such as the kind of account. */
  badge?: string;
}

export interface UserDetail extends UserSummary {
  /**
   * Why only the user can change their profile, password and sign-in methods here, when others
   * manage them elsewhere; this site still manages the user's roles.
   */
  lockedProfile?: string;
}

export interface ListUsersOptions {
  search?: string;
  roleId?: string;
  page?: number;
  pageSize?: number;
}

export interface ListUsersResult {
  items: UserSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateUserInput {
  email: string;
  /** Required unless `invite` is set. */
  password?: string;
  /** Email a link to set the password instead of setting one here. It needs an email sender and APP_URL. */
  invite?: boolean;
  name?: string;
  /** Roles chosen by someone who may assign them; otherwise none. */
  roleIds?: string[];
}

export interface UpdateUserInput {
  name?: string;
  email?: string;
  avatar?: string | null;
}

type RoleRow = { userId?: string; id: string; name: string; permissions: string | string[] | null };

// A JSON column arrives as text from SQLite and already parsed from PostgreSQL and MySQL.
function safeParseStrings(raw: string | string[] | null): string[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : [];
  } catch {
    return [];
  }
}

function parseRoles(rows: readonly RoleRow[]): RoleAssignment[] {
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    permissions: safeParseStrings(row.permissions),
  }));
}

/** Each user's newest auth session start. Sign-out deletes the session, and with it this time. */
async function lastSignIns(userIds: readonly string[]): Promise<Map<string, string>> {
  if (!userIds.length) return new Map();
  // The sessions of this host: a tenant's are in its own database.
  const rows = (await sql<{ userId: string; lastSignedInAt: string | null }>`
    SELECT user_id AS userId, MAX(created_at) AS lastSignedInAt
    FROM sessions
    WHERE user_id IN (${userIds}) AND kind = 'auth'
    GROUP BY user_id
  `).rows;
  const times = new Map<string, string>();
  for (const row of rows) {
    const at = row.lastSignedInAt ? new Date(row.lastSignedInAt) : null;
    if (at && !Number.isNaN(at.getTime())) times.set(row.userId, at.toISOString());
  }
  return times;
}

async function roleRowsForUsers(userIds: readonly string[]): Promise<readonly RoleRow[]> {
  if (!userIds.length) return [];
  return (await sql<RoleRow>`
    SELECT ur.user_id AS userId, r.id, r.name, r.permissions
    FROM user_roles ur
    INNER JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id IN (${userIds})
  `).rows;
}

export async function listUsers(options: ListUsersOptions = {}): Promise<ListUsersResult> {
  const { search, roleId, page = 1, pageSize = 20 } = options;
  const safePage = Math.max(1, page);
  const safeSize = Math.max(1, pageSize);
  const like = search ? `%${search}%` : null;
  const roleFilter = roleId
    ? sql.fragment`AND u.id IN (SELECT user_id FROM user_roles WHERE role_id = ${roleId})`
    : sql.fragment``;
  const searchFilter = like
    ? sql.fragment`AND (u.name LIKE ${like} OR u.email LIKE ${like})`
    : sql.fragment``;

  const [pageResult, countResult] = await Promise.all([
    sql<{ id: string; email: string; name: string | null; avatar: string | null; createdAt: string; tenantAccount: boolean | number }>`
      SELECT u.id, u.email, u.name, u.avatar, u.created_at AS createdAt, u.tenant_account AS tenantAccount
      FROM users u
      WHERE 1 = 1 ${searchFilter} ${roleFilter}
      ORDER BY u.created_at DESC
      LIMIT ${safeSize} OFFSET ${(safePage - 1) * safeSize}
    `,
    sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM users u
      WHERE 1 = 1 ${searchFilter} ${roleFilter}
    `,
  ]);
  // In a tenant, members whose account every tenant shares are marked.
  const tenant = currentTenant() !== null;
  const items: UserSummary[] = pageResult.rows.map(({ tenantAccount, ...row }) => ({
    ...row,
    ...(tenant && !tenantAccount ? { badge: authOptions.accountLabels.shared } : {}),
    name: row.name ?? '',
    lastSignedInAt: null,
    roles: [],
  }));
  const [roleRows, signIns] = await Promise.all([
    roleRowsForUsers(items.map((user) => user.id)),
    lastSignIns(items.map((user) => user.id)),
  ]);
  const byUser = new Map<string, RoleAssignment[]>();
  for (const row of roleRows) {
    const roles = byUser.get(row.userId!) ?? [];
    roles.push(...parseRoles([row]));
    byUser.set(row.userId!, roles);
  }
  for (const item of items) {
    item.roles = byUser.get(item.id) ?? [];
    item.lastSignedInAt = signIns.get(item.id) ?? null;
  }
  return {
    items,
    total: Number(countResult.rows[0]?.total ?? 0),
    page: safePage,
    pageSize: safeSize,
  };
}

export async function getUser(id: string): Promise<UserDetail | null> {
  const user = await User.findOne({ where: { id } });
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name ?? '',
    avatar: user.avatar,
    createdAt: user.createdAt.toISOString(),
    lastSignedInAt: (await lastSignIns([id])).get(id) ?? null,
    roles: parseRoles(await roleRowsForUsers([id])),
    // In a tenant a member's account is shared, so only its owner changes it. The tenant's own accounts are its to manage.
    ...(currentTenant() && !user.tenantAccount ? { lockedProfile: authOptions.accountLabels.sharedNotice } : {}),
  };
}

/** A password nobody knows, for an account that is invited to set its own. */
function unknownPassword(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
}

export async function createUser(input: CreateUserInput): Promise<PublicUser> {
  // In a tenant an existing main account joins without a password; only a new account needs one.
  if (!input.invite && !input.password && !currentTenant()) throw new ClientVisibleError('Set a password or send an invitation.');
  if (input.invite && !canInvite()) throw new ClientVisibleError('No email sender is configured, so invitations cannot be sent. Set a password instead.');
  if (input.invite) input = { ...input, password: unknownPassword() };
  // In a tenant: the account with this email becomes a member; a new account is made when there is none.
  if (currentTenant()) {
    const joined = await joinCurrentTenant({ email: input.email, ...(input.name ? { name: input.name } : {}), passwordHash: input.password ? await hashPassword(input.password) : null });
    const roleIds = [...new Set(input.roleIds ?? [])];
    if (roleIds.length) {
      const known = await Role.find({ where: { id: In(roleIds) } });
      if (known.length !== roleIds.length) throw new ClientVisibleError('Choose roles that exist.');
      await syncUserRoles(joined.id, roleIds);
    }
    // A member with a main account has its password already.
    if (input.invite && joined.created) await sendInvitation(joined.id);
    return { id: joined.id, email: input.email, name: input.name ?? '', avatar: null, meta: null, roles: [] };
  }
  if (await User.exists({ email: input.email })) {
    throw new ClientVisibleError('An account with this email already exists.');
  }
  const id = uuidv7();
  await User.insert({
    id,
    email: input.email,
    name: input.name ?? null,
    passwordHash: await hashPassword(input.password!),
    avatar: null,
    meta: null,
    createdAt: new Date(),
  });
  // Roles chosen by someone who may assign them; otherwise the default role, when one is set.
  const fallback = input.roleIds === undefined ? await defaultRole() : null;
  const roleIds = [...new Set(input.roleIds ?? (fallback ? [fallback.id] : []))];
  if (roleIds.length) {
    const known = await Role.find({ where: { id: In(roleIds) } });
    if (known.length !== roleIds.length) throw new ClientVisibleError('Choose roles that exist.');
    await syncUserRoles(id, roleIds);
  }
  if (input.invite) await sendInvitation(id);
  return { id, email: input.email, name: input.name ?? '', avatar: null, meta: null, roles: [] };
}

const SHARED_ACCOUNT = authOptions.accountLabels.sharedNotice;

export async function updateUser(id: string, patch: UpdateUserInput): Promise<void> {
  if (currentTenant() && !await tenantOwnAccount(id)) throw new ClientVisibleError(SHARED_ACCOUNT);
  if (Object.keys(patch).length) await User.update({ id }, patch);
}

/**
 * Let a user sign in, or stop them: a disabled account is a guest with every session it has.
 * In a tenant a member's account is shared, so only the tenant's own accounts change here.
 */
export async function setUserStatus(id: string, status: 'active' | 'disabled'): Promise<void> {
  if (currentTenant() && !await tenantOwnAccount(id)) throw new ClientVisibleError(SHARED_ACCOUNT);
  if (status === 'disabled') await leaveActive(id, 'disabled', network => adminGuard.disableAccount(id, network), user => user.status === 'disabled');
  else await User.update({ id }, { status });
  if (status === 'disabled') await sql`DELETE FROM sessions WHERE user_id = ${id} AND kind = 'auth'`;
}

export async function changeUserPassword(id: string, newPassword: string): Promise<void> {
  if (currentTenant() && !await tenantOwnAccount(id)) throw new ClientVisibleError(SHARED_ACCOUNT);
  if (!(await User.exists({ id }))) throw new ClientVisibleError('User not found.');
  await User.update({ id }, { passwordHash: await hashPassword(newPassword) });
}

/**
 * Refuse a change that would leave nobody active with the admin role here (in this tenant, or
 * in the application without tenants). `keeps` says whether the user still has the role after it.
 * It reads, so it gives the reason; the write that follows carries the same condition
 * (`admin-guard.ts`), which is what holds when two changes arrive at once.
 */
async function requireAnotherAdmin(userId: string, change: string, keeps = false): Promise<void> {
  if (keeps) return;
  const admin = await Role.findOne({ where: { id: 'admin' } });
  if (!admin || !await UserRole.exists({ userId, roleId: admin.id })) return;
  const others = (await sql<{ total: number }>`
    SELECT COUNT(*) AS total FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id
    WHERE ur.role_id = ${admin.id} AND ur.user_id <> ${userId} AND u.status = 'active'
  `).rows[0];
  if (!Number(others?.total ?? 0)) throw new ClientVisibleError(`The last administrator cannot be ${change}.`);
}

const CHANGED_MEANWHILE = 'The administrators changed at the same time. Try again.';

/**
 * Take an account out of the active ones (disable it or delete its row) with a write that the
 * database refuses for the last administrator and, on the main host, the last network
 * administrator. `done` says whether a row the write left alone needs no change.
 */
async function leaveActive(id: string, change: string, write: (network: boolean) => Promise<boolean>, done: (user: User) => boolean = () => false): Promise<void> {
  const network = !currentTenant();
  const refuse = async () => {
    await requireAnotherAdmin(id, change);
    if (network) await requireAnotherNetworkAdmin(id, change);
  };
  await refuse();
  if (await write(network)) return;
  const user = await User.findOne({ where: { id } });
  if (!user || done(user)) return;
  // The write found the last administrator where the check above saw another one: say which.
  await refuse();
  throw new ClientVisibleError(CHANGED_MEANWHILE);
}

export async function deleteUser(id: string): Promise<void> {
  // In a tenant: a member leaves, and the account stays. The tenant's own account goes, with what belongs to it.
  if (currentTenant() && await tenantOwnAccount(id)) {
    await leaveActive(id, 'removed', network => adminGuard.deleteAccountRow(id, network));
    await sql`DELETE FROM sessions WHERE user_id = ${id}`;
    await apiTokens.revokeAll(id);
    await security.reset(id);
    await UserRole.delete({ userId: id });
    return;
  }
  if (currentTenant()) {
    // The member's row here goes first, guarded; `leaveCurrentTenant` removes the rest.
    await leaveActive(id, 'removed', network => adminGuard.deleteAccountRow(id, network));
    return leaveCurrentTenant(id);
  }
  await leaveActive(id, 'removed', network => adminGuard.deleteAccountRow(id, network));
  await UserRole.delete({ userId: id });
  await forgetMemberships(id);
}

export async function assignRole(userId: string, roleId: string): Promise<void> {
  await UserRole.upsert(
    { userId, roleId, createdAt: new Date() },
    ['userId', 'roleId'],
  );
}

/** Take the admin role from a user, unless nobody else active would have it. */
async function releaseAdminRole(userId: string, change: string): Promise<void> {
  await requireAnotherAdmin(userId, change);
  if (await adminGuard.removeAdminRole(userId) || !await UserRole.exists({ userId, roleId: 'admin' })) return;
  await requireAnotherAdmin(userId, change);
  throw new ClientVisibleError(CHANGED_MEANWHILE);
}

export async function removeRole(userId: string, roleId: string): Promise<void> {
  if (roleId === 'admin') return releaseAdminRole(userId, 'left without the admin role');
  await UserRole.delete({ userId, roleId });
}

export async function syncUserRoles(userId: string, roleIds: string[]): Promise<void> {
  const keepsAdmin = roleIds.includes('admin');
  // The admin role goes first, by itself, so a refusal leaves the user's roles as they were.
  if (!keepsAdmin) await releaseAdminRole(userId, 'left without the admin role');
  const createdAt = new Date();
  if (keepsAdmin) {
    // The admin row is never absent on the way: another change at this moment still counts this administrator.
    await sql`DELETE FROM user_roles WHERE user_id = ${userId} AND role_id <> 'admin'`;
    await UserRole.upsert({ userId, roleId: 'admin', createdAt }, ['userId', 'roleId']);
  } else {
    await UserRole.delete({ userId });
  }
  const rest = roleIds.filter(roleId => roleId !== 'admin');
  if (rest.length) await UserRole.insert(rest.map((roleId) => ({ userId, roleId, createdAt })));
}
