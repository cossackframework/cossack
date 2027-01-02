import { hasPermission, PERMISSIONS } from '@cossackframework/cms';
import { holdsAll, isNetworkAdmin, MAIN_SITE } from '@cossackframework/cms/internal';
import { defineApi } from '@cossackframework/framework/api';
import { exportResponse, fileExportResponse } from '#app/cms/site-export';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const principal = c.get('principal');
    if (principal.kind !== 'user' || c.get('cms.token')) return c.json({ error: 'Sign in to export the site.', code: 'CMS_UNAUTHENTICATED' }, 401);
    if (!hasPermission(principal, PERMISSIONS.manageSettings)) return c.json({ error: 'Only the site\'s admins export it.', code: 'CMS_FORBIDDEN' }, 403);
    const site = c.get('site');
    if (!(await c.get('network').exportAccess(site.id)).allowed) return c.json({ error: 'A network admin approves this site\'s export first: request it under Tools → Export.', code: 'CMS_FORBIDDEN' }, 403);
    const cms = c.get('cms');
    // The export holds all accounts, so the caller must hold every permission that any role gives.
    const roles = await cms.users.roles();
    if (!isNetworkAdmin(principal) && (!hasPermission(principal, PERMISSIONS.manageUsers) || !holdsAll(principal, roles.flatMap(role => role.permissions)))) {
        return c.json({ error: 'The export holds every account and submission: only an administrator who may manage all of them downloads it.', code: 'CMS_FORBIDDEN' }, 403);
    }
    if (c.req.query('format') === 'romedb') {
        if (site.id === MAIN_SITE && !isNetworkAdmin(principal)) return c.json({ error: 'Only network admins download the main site\'s database file.', code: 'CMS_FORBIDDEN' }, 403);
        return fileExportResponse(cms, site, c.req.raw.signal);
    }
    const title = await cms.settings.get('general.siteTitle').catch(() => '');
    return exportResponse(cms, site, site.id === MAIN_SITE ? title : site.name ?? title);
} });
