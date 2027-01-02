import { isNetworkAdmin, MAIN_SITE } from '@cossackframework/cms/internal';
import { networkSite } from '@cossackframework/cms/server/internal';
import { defineApi } from '@cossackframework/framework/api';
import { exportResponse, fileExportResponse } from '#app/cms/site-export';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    if (!isNetworkAdmin(c.get('principal')) || c.get('site')?.id !== MAIN_SITE || c.get('cms.token')) return c.json({ error: 'Only network admins export sites, signed in on the network host.', code: 'CMS_FORBIDDEN' }, 403);
    const network = c.get('network');
    const record = await network.sites.get(c.req.param('id') ?? '');
    if (!record || record.status === 'creating') return c.json({ error: 'There is no such site.', code: 'CMS_NOT_FOUND' }, 404);
    const site = networkSite(record);
    if (c.req.query('format') === 'romedb') return fileExportResponse(network.hostOf(site), site, c.req.raw.signal);
    return exportResponse(network.hostOf(site), site, record.name);
} });
