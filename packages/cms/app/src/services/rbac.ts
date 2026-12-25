import { createAuthorizer } from '@cossackframework/auth';
import { PERMISSIONS } from '@cossackframework/cms';
import { isTransportPath } from '@cossackframework/core/transport-routes';
import type { PublicUser } from '../auth';
import { holds, holdsAll } from '../lib/permissions';
import type { MiddlewareHandler } from 'hono';

export type { RoleAssignment } from '@cossackframework/database/tables';

export const ADMIN_ROLE = 'admin';

export function permissionsOf(user: { roles: readonly { id?: string; name: string; permissions: readonly string[] }[]; networkAdmin?: boolean } | null | undefined): string[] {
    if (!user) return [];
    if (user.networkAdmin || user.roles.some(role => role.id === ADMIN_ROLE)) return ['*'];
    return [...new Set(user.roles.flatMap(role => role.permissions))];
}

export const guard = createAuthorizer<PublicUser>({
    hasRole: (user, role) => role === 'admin' ? holds(permissionsOf(user), PERMISSIONS.manageUsers) : user.roles.some(entry => entry.id === role || entry.name === role),
    hasPermission: (user, permission) => holds(permissionsOf(user), permission),
    onUnauthorized: (c, reason) => {
        if (isTransportPath(c.req.path, 'rpc', 'upload', 'websocket')) {
            return c.json({ error: reason === 'unauthenticated' ? 'Authentication required' : 'Forbidden',
                code: reason === 'unauthenticated' ? 'COSSACK_RPC_UNAUTHENTICATED' : 'COSSACK_RPC_FORBIDDEN' }, reason === 'unauthenticated' ? 401 : 403);
        }
        return c.redirect(reason === 'unauthenticated' ? `${config('auth.redirectAfterLogout')}` : '/dashboard');
    },
});

export function canAssignRoles(user: PublicUser | null | undefined): boolean {
    return holds(permissionsOf(user), PERMISSIONS.manageRoles);
}

/** The user, or a role manager who can change the account. */
export function canManageAccess(user: PublicUser | null | undefined, target: { id: string; roles: readonly { name?: string; permissions: readonly string[] }[]; networkAdmin?: boolean; lockedProfile?: string }): boolean {
    if (!user) return false;
    if (user.id === target.id) return true;
    if (target.lockedProfile) return false;
    return canAssignRoles(user) && canManageUser(user, target);
}

export const requireRoleManager: MiddlewareHandler = guard.requirePermission(PERMISSIONS.manageRoles);

/** A user can change an account only if they hold every permission that its roles give. */
export function canManageUser(user: PublicUser | null | undefined, target: { roles: readonly { name?: string; permissions?: readonly string[] }[]; networkAdmin?: boolean }): boolean {
    if (!user) return false;
    if (target.networkAdmin && !user.networkAdmin) return false;
    return holdsAll(permissionsOf(user), target.roles.flatMap(role => role.permissions ?? []));
}

export function canGrantRoles(user: PublicUser | null | undefined, roles: readonly { permissions: readonly string[] }[]): boolean {
    return canAssignRoles(user) && holdsAll(permissionsOf(user), roles.flatMap(role => role.permissions));
}
