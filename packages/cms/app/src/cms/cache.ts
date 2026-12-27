import type { Context } from 'hono';
import { getRequestContext } from '@cossackframework/core';
import { cacheControl, type RenderedBlock } from '@cossackframework/cms';
import { cacheTagHeader, pagesCacheControl } from '@cossackframework/cms/internal';
import type { CmsHost } from '@cossackframework/cms/server';
import { isPagesRun, PAGES_CONTROL } from './page-cache';

export interface CacheHeaders { 'cache-control': string; 'cache-tag': string; [PAGES_CONTROL]?: string }

function executionContext(): object | undefined {
    try { return getRequestContext()?.executionCtx; } catch { return undefined; }
}

/** `max` limits the cache time in seconds. */
export async function cacheHeaders(cms: CmsHost, tags: Iterable<string>, options: { max?: number } = {}): Promise<CacheHeaders> {
    const hold = await cms.settings.get('cache.hold');
    return {
        'cache-control': cacheControl(hold, { purging: cms.purge.shared, ...(options.max !== undefined ? { max: options.max } : {}) }),
        'cache-tag': cacheTagHeader([cms.purge.tag.site(), ...tags]),
        ...(isPagesRun(executionContext()) ? { [PAGES_CONTROL]: pagesCacheControl(hold, options) } : {}),
    };
}

export async function applyCacheHeaders(c: Context, cms: CmsHost, tags: Iterable<string>, options: { max?: number } = {}): Promise<void> {
    if (c.res.headers.has('cache-control')) return;
    const headers = await cacheHeaders(cms, tags, options);
    for (const [name, value] of Object.entries(headers)) c.header(name, value);
}

const LISTING_BLOCKS = new Set(['core/latest-entries']);

function visitBlocks(blocks: Iterable<RenderedBlock>, visit: (block: RenderedBlock) => void): void {
    for (const block of blocks) {
        visit(block);
        if (block.children) visitBlocks(block.children, visit);
        for (const parts of Object.values(block.content ?? {})) visitBlocks(parts.flatMap(part => part.kind === 'block' ? [part.block] : []), visit);
    }
}

export function listedCollections(blocks: Iterable<RenderedBlock>): Set<string> {
    const found = new Set<string>();
    visitBlocks(blocks, block => { if (LISTING_BLOCKS.has(block.type) && typeof block.data.collection === 'string' && block.data.collection) found.add(block.data.collection); });
    return found;
}

/** Tags of what the blocks show from elsewhere: lists of entries, and blocks that plugins draw. */
export function blockTags(cms: CmsHost, blocks: readonly RenderedBlock[]): string[] {
    const plugins = new Set<string>();
    visitBlocks(blocks, block => { if (block.drawnBy) plugins.add(block.drawnBy); });
    return [...[...listedCollections(blocks)].map(name => cms.purge.tag.collection(name)), ...[...plugins].map(name => cms.purge.tag.plugin(name))];
}
