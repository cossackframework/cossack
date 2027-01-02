import { recordSchema } from '@cossackframework/cms/internal';
import { defineApi } from '@cossackframework/framework/api';
import { apiError, apiHeaders } from '#app/cms/content-api';
import { routeResource } from '#app/cms/content';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    try {
        const { resource } = routeResource(c.get('cms'), c.req.param('collection') ?? '');
        apiHeaders(c);
        return c.json(recordSchema(resource));
    } catch (error) { return apiError(c, error); }
} });
