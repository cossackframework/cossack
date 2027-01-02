import { defineApi } from '@cossackframework/framework/api';
import { isCmsError } from '@cossackframework/cms';

export const GET = defineApi({ handler: async ({ c }) => {
    const cms = c.get('cms');
    try {
        const key = await cms.indexnow.key();
        if (!key || c.req.param('file') !== `${key}.txt`) return new Response('Not found', { status: 404 });
        return new Response(key, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400', 'x-robots-tag': 'noindex' } });
    } catch (error) {
        if (!isCmsError(error, 'CMS_UNAVAILABLE')) throw error;
        return new Response('Not available yet', { status: 503 });
    }
} });
