import { defineApi } from '@cossackframework/framework/api';
import { robotsTxtLines } from '@cossackframework/cms/internal';
import { siteOrigin } from '#app/cms/seo';
import { trackCrawler } from '#app/cms/traffic';
import { cacheHeaders } from '#app/cms/cache';

export const GET = defineApi({ handler: async ({ c }) => {
    const cms = c.get('cms');
    let hidden = false;
    let extra = '';
    let crawlers = { allowSearch: true, allowAiSearch: true, allowAiTraining: true, contentSignals: false };
    try {
        const settings = await cms.settings.all();
        hidden = settings['reading.discourageSearchEngines'];
        extra = settings['seo.robotsTxt'];
        crawlers = { allowSearch: settings['crawlers.allowSearch'], allowAiSearch: settings['crawlers.allowAiSearch'], allowAiTraining: settings['crawlers.allowAiTraining'], contentSignals: settings['crawlers.contentSignals'] };
    } catch { }
    trackCrawler(c, 'robots');
    const lines = robotsTxtLines({ hidden, crawlers, extra, sitemapUrl: `${siteOrigin(c)}/sitemap.xml` });
    return new Response(`${lines.join('\n')}\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', ...await cacheHeaders(cms, []) } });
} });
