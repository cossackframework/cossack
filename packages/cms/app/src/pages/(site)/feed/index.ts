import { defineApi } from '@cossackframework/framework/api';
import { feedResponse } from '#app/cms/feeds';
import { trackCrawler } from '#app/cms/traffic';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    trackCrawler(c, 'feed');
    return feedResponse(c.get('cms'), c.req.raw, []);
} });
