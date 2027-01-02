import { defineApi } from '@cossackframework/framework/api';
import { apiError, apiHeaders } from '#app/cms/content-api';
import { menuViews } from '#app/cms/site';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    try {
        const location = c.req.param('location') ?? '';
        const cms = c.get('cms');
        const items = await cms.menus.forLocation(location);
        apiHeaders(c);
        return c.json({ location, assigned: items !== null, items: items ? await menuViews(cms, items) : [] });
    } catch (error) { return apiError(c, error); }
} });
