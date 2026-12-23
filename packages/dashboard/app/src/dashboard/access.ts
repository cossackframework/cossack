import type { Context } from 'hono';
import { currentTenant, tenantsEnabled } from '../tenants';
import tenants, { myTenants } from './modules/tenants';
import { dashboardModules } from './registry';
import type { DashboardModule, DashboardNotice, DashboardStatus } from './types';

export async function navigation(c: Context): Promise<DashboardModule[]> {
    const user = c.get('user') as { roles?: { name: string; permissions?: string[] }[] } | undefined;
    const admin = !!user?.roles?.some(role => (role as { id?: string }).id === 'admin') || (user as { networkAdmin?: boolean } | undefined)?.networkAdmin === true;
    const modules = !tenantsEnabled || currentTenant(c) ? dashboardModules
        : [...dashboardModules, (user as { networkAdmin?: boolean } | undefined)?.networkAdmin ? tenants : myTenants];
    return modules.filter(module => {
        const authorization = module.authorization;
        if (authorization === 'authenticated') return true;
        if (authorization === 'admin') return admin;
        return !!user?.roles?.some(role => role.permissions?.includes(authorization.permission));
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
