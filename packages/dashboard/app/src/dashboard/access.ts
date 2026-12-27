import type { Context } from 'hono';
import { currentTenant, tenantsEnabled } from '../tenants';
import tenants, { myTenants } from './modules/tenants';
import { dashboardModules } from './registry';
import type { PublicUser } from '../auth';
import type { DashboardModule, DashboardNotice, DashboardStatus } from './types';
import { DatabaseIconLine } from '@cossackframework/solar-icons/database';
import { holds, PERMISSIONS, permissionLabel } from '../lib/permissions';
import { permissionsOf } from '../services/rbac';
import { resourceLinks, resourcePermissions } from '../services/resources';

/** The permissions of the roles pages. */
export function rolePermissions(): { key: string; label: string }[] {
    return [...PERMISSIONS.map(key => ({ key, label: permissionLabel(key) })), ...resourcePermissions()];
}

export async function navigation(c: Context): Promise<DashboardModule[]> {
    const user = c.get('user') as PublicUser | undefined;
    const held = permissionsOf(user);
    const admin = held.includes('*');
    const modules = !tenantsEnabled || currentTenant(c) ? dashboardModules
        : [...dashboardModules, user?.networkAdmin ? tenants : myTenants];
    const resources = resourceLinks(user).map((link): DashboardModule => ({
        id: `resource-${link.name}`, label: link.label, href: `/dashboard/${link.name}`, icon: link.icon ?? { line: DatabaseIconLine }, authorization: 'authenticated', activeFor: `/dashboard/${link.name}`,
    }));
    const account = modules.findIndex(module => module.placement === 'account');
    return [...modules.slice(0, account < 0 ? undefined : account), ...resources, ...(account < 0 ? [] : modules.slice(account))].filter(module => {
        const authorization = module.authorization;
        if (authorization === 'authenticated') return true;
        if (authorization === 'admin') return admin;
        return holds(held, authorization.permission);
    });
}

export async function dashboardStatus(_c: Context): Promise<DashboardStatus[]> {
    return [];
}

export async function dashboardNotices(_c: Context): Promise<DashboardNotice[]> {
    return [];
}

export { siteName } from '../brand';

export async function dashboardSearch(c: Context): Promise<{ id: string; label: string; group: string; href: string }[]> {
    const modules = await navigation(c);
    const seen = new Set<string>();
    const commands: { id: string; label: string; group: string; href: string }[] = [];
    const add = (label: string, group: string, href: string) => {
        if (seen.has(href)) return;
        seen.add(href);
        commands.push({ id: href, label, group, href });
    };
    add('Dashboard', 'Dashboard', '/dashboard');
    for (const module of modules) {
        add(module.label, module.placement === 'account' ? 'Account' : module.label, module.href);
        for (const child of module.children ?? []) add(`${module.label}: ${child.label}`, module.label, child.href);
    }
    return commands;
}

export async function dashboardFind(_c: Context, _text: string): Promise<{ id: string; label: string; group: string; href: string }[]> {
    return [];
}
