export const CACHE_HOLDS = ['auto', 'none', 'minute', 'hour', 'day', 'week'] as const;
export type CacheHold = (typeof CACHE_HOLDS)[number];

const SECONDS = { minute: 60, hour: 3_600, day: 86_400, week: 604_800 } as const;
/** Without a purger, a change shows only when this hold ends. */
const AUTO_SECONDS = 300;

export function cacheHoldSeconds(hold: CacheHold, options: { purging?: boolean } = {}): number {
    if (hold === 'none') return 0;
    if (hold === 'auto') return options.purging ? SECONDS.day : AUTO_SECONDS;
    return SECONDS[hold];
}

/** `max-age=0` makes browsers revalidate, so they see a purge at once. `s-maxage` is for shared caches. */
export function cacheControl(hold: CacheHold, options: { purging?: boolean; max?: number } = {}): string {
    let seconds = cacheHoldSeconds(hold, options);
    if (options.max !== undefined) seconds = Math.min(seconds, options.max);
    if (seconds <= 0) return 'private, no-store';
    return `public, max-age=0, s-maxage=${seconds}, stale-while-revalidate=${Math.min(seconds, 60)}`;
}

/** For `Cloudflare-CDN-Cache-Control`, which only Workers Cache reads. `s-maxage` would turn off the stale answers. */
export function pagesCacheControl(hold: CacheHold, options: { max?: number } = {}): string {
    const seconds = Math.min(cacheHoldSeconds(hold, { purging: true }), options.max ?? Infinity);
    if (seconds <= 0) return 'no-store';
    return `public, max-age=${seconds}, stale-while-revalidate=${Math.min(seconds, 60)}, stale-if-error=${Math.min(seconds, 3_600)}`;
}

const part = (value: string): string => value.replace(/[^A-Za-z0-9_.:@-]+/g, '-').slice(0, 120) || '-';

export const cacheTags = {
    site: (site: string): string => `cms:${part(site)}`,
    collection: (site: string, collection: string): string => `cms:${part(site)}:c:${part(collection)}`,
    entry: (site: string, collection: string, id: string): string => `cms:${part(site)}:e:${part(collection)}:${part(id)}`,
    term: (site: string, taxonomy: string, slug: string): string => `cms:${part(site)}:t:${part(taxonomy)}:${part(slug)}`,
    plugin: (site: string, plugin: string): string => `cms:${part(site)}:b:${part(plugin)}`,
    path: (site: string, path: string): string => `cms:${part(site)}:p:${part(path)}`,
};

export function cacheTagHeader(tags: Iterable<string>): string {
    return [...new Set(tags)].join(',');
}
