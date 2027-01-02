import { defineApi } from '@cossackframework/framework/api';
import { isCmsError } from '@cossackframework/cms';
import { llmsTxt } from '#app/cms/machine';
import { siteOrigin } from '#app/cms/seo';
import { trackCrawler } from '#app/cms/traffic';
import { cacheHeaders } from '#app/cms/cache';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const cms = c.get('cms');
    try {
        const settings = await cms.settings.all();
        if (!settings['seo.llmsTxt'] || settings['reading.discourageSearchEngines']) return new Response('Not found', { status: 404 });
        trackCrawler(c, 'llms');
        return new Response(await llmsTxt(cms, siteOrigin(c)), { headers: { 'content-type': 'text/markdown; charset=utf-8', ...await cacheHeaders(cms, cms.collections.all().filter(collection => typeof collection.path === 'string').map(collection => cms.purge.tag.collection(collection.name))) } });
    } catch (error) {
        if (!isCmsError(error, 'CMS_UNAVAILABLE')) throw error;
        return new Response('Not available yet', { status: 503 });
    }
} });
