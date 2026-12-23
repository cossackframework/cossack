import { describe, expect, it } from 'vitest';
import type { PublicUser } from '../app/src/auth';
import { canManageAccess, canManageUser } from '../app/src/services/rbac';

const role = (id: string, ...permissions: string[]) => ({ id, name: id, permissions });
const user = (id: string, roles: ReturnType<typeof role>[], networkAdmin = false) => ({ id, roles, ...(networkAdmin ? { networkAdmin } : {}) }) as unknown as PublicUser;

describe('who can manage an account', () => {
    const admin = user('admin', [role('admin')]);
    const manager = user('manager', [role('manager', 'user:*', 'role:update')]);
    const network = user('network', [], true);

    it('keeps a network administrator from everyone but another one', () => {
        for (const check of [canManageUser, canManageAccess]) {
            expect(check(admin, network)).toBe(false);
            expect(check(user('other', [], true), network)).toBe(true);
            expect(check(network, admin)).toBe(true);
        }
        expect(canManageAccess(network, network)).toBe(true);
    });

    it('lets a role manager reach only accounts with fewer permissions', () => {
        expect(canManageAccess(manager, admin)).toBe(false);
        expect(canManageAccess(manager, user('reader', [role('reader', 'user:read')]))).toBe(true);
        expect(canManageAccess(user('reader', [role('reader', 'user:read')]), user('guest', []))).toBe(false);
    });
});
