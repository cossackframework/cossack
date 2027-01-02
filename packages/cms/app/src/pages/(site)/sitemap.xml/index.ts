import { defineApi } from '@cossackframework/framework/api';
import { isCmsError } from '@cossackframework/cms';
import { siteOrigin } from '#app/cms/seo';
import registry from 'virtual:cossack-pages';
import { sitemapFiles, staticPages, xmlEscape } from '#app/cms/sitemaps';
import { trackCrawler } from '#app/cms/traffic';
import { cacheHeaders } from '#app/cms/cache';

export const GET = defineApi({ timeoutMs: Infinity, handler: async ({ c }) => {
    const cms = c.get('cms');
    try {
        if (await cms.settings.get('reading.discourageSearchEngines')) return new Response('Not found', { status: 404 });
        trackCrawler(c, 'sitemap');
        const origin = siteOrigin(c);
        const files = await sitemapFiles(cms, { pages: staticPages(Object.keys(registry.pages)) });
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${files.map(file => `<sitemap><loc>${xmlEscape(`${origin}/sitemaps/${file}`)}</loc></sitemap>`).join('')}</sitemapindex>\n`;
        return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', ...await cacheHeaders(cms, []) } });
    } catch (error) {
        if (!isCmsError(error, 'CMS_UNAVAILABLE')) throw error;
        return new Response('Not available yet', { status: 503 });
    }
} });
