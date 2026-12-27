import type { Context } from 'hono';
import type { VisitKind } from '@cossackframework/cms/server/internal';

function later(c: Context, work: Promise<unknown>): void {
    const settled = work.catch(error => console.error('[cms] traffic could not be recorded', error));
    try { c.executionCtx.waitUntil(settled); } catch { }
}

export function trackCrawler(c: Context, kind: VisitKind): void {
    const agent = c.req.header('user-agent') ?? '';
    const cms = c.get('cms');
    if (!cms || !agent || !/bot|spider|crawl|slurp|-user\b|ChatGPT|Claude|Perplexity|Diffbot|Google|Bytespider|Amazonbot/i.test(agent)) return;
    later(c, cms.traffic.recordVisit(agent, kind));
}

export function trackNotFound(c: Context): void {
    const cms = c.get('cms');
    if (!cms || (c.req.method !== 'GET' && c.req.method !== 'HEAD')) return;
    later(c, cms.traffic.recordNotFound(c.req.path, c.req.header('referer')));
}
