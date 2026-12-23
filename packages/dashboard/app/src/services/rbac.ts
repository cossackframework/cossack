import { createAuthorizer } from '@cossackframework/auth';
import type { MiddlewareHandler } from 'hono';
import type { PublicUser } from '../auth';
import { holds, holdsAll } from '../lib/permissions';

export type { RoleAssignment } from '@/models/User';

export const guard = createAuthorizer<PublicUser>({
    hasRole: (user, role) => user.networkAdmin === true || user.roles.some((r) => r.id === role || r.name === role),
    hasPermission: (user, permission) => holds(permissionsOf(user), permission),
    onUnauthorized: (c, reason) =>
        c.redirect(reason === 'unauthenticated' ? config('auth.redirectAfterLogout') : '/dashboard'),
});

export const ADMIN_ROLE = 'admin';

/** The admin role gets every permission, also one that its stored list does not have. */
export function permissionsOf(user: { roles: readonly { id?: string; name: string; permissions: readonly string[] }[] } | null | undefined): string[] {
    if (!user) return [];
    if ((user as { networkAdmin?: boolean }).networkAdmin || user.roles.some((r) => r.id === ADMIN_ROLE)) return ['*'];
    return [...new Set(user.roles.flatMap((r) => r.permissions))];
}

export function canAssignRoles(user: PublicUser | null | undefined): boolean {
    return holds(permissionsOf(user), 'role:update');
}

export function canManageAccess(user: PublicUser | null | undefined, target: { id: string }): boolean {
    return !!user && (user.id === target.id || canAssignRoles(user));
}

export const requireRoleManager: MiddlewareHandler = guard.requirePermission('role:update');

export function canGrantRoles(user: PublicUser | null | undefined, roles: readonly { id?: string; permissions: readonly string[] }[]): boolean {
    if (!canAssignRoles(user)) return false;
    const held = permissionsOf(user);
    return roles.every(role => role.id !== ADMIN_ROLE || held.includes('*')) && holdsAll(held, roles.flatMap(role => role.permissions));
}

export function canManageUser(user: PublicUser | null | undefined, target: { roles: readonly { id?: string; name: string; permissions?: readonly string[] }[] }): boolean {
    if (!user) return false;
    return holdsAll(permissionsOf(user), permissionsOf({ roles: target.roles.map(role => ({ id: role.id, name: role.name, permissions: role.permissions ?? [] })) }));
}
