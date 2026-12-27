import type { HookRegistry } from '@cossackframework/core/hooks';
import { cachePurge, type CachePurgeEvent } from '../hooks';
import { cacheTags } from '../cache';
import type { CmsCache } from './cache';
import type { Outbox } from './outbox';

export interface PurgeContext {
    readonly cache: CmsCache;
    readonly signal: AbortSignal;
}

export interface CachePurger {
    readonly name: string;
    /** The purged cache is inside the Worker, so the headers for other caches keep the hold of a site without a purger. */
    readonly internal?: boolean;
    /** Throw to retry later. A `PurgeError` with `retry: false` stops. */
    purge(event: CachePurgeEvent, context: PurgeContext): Promise<void>;
}

/** Longer than the 30 seconds for which another process keeps settings, menus and widget areas. */
const SETTLE_MS = 35_000;
const MINUTE_MS = 60_000;

export class PurgeError extends Error {
    readonly retry: boolean;
    readonly status: number | undefined;

    constructor(message: string, options: { retry: boolean; status?: number; cause?: unknown }) {
        super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
        this.name = 'PurgeError';
        this.retry = options.retry;
        this.status = options.status;
    }
}

export interface PurgeRecord {
    readonly at: number;
    readonly eventId: string;
    readonly purger: string;
    readonly reason: string;
    readonly tags: readonly string[];
    readonly urls: readonly string[];
    readonly ok: boolean;
    readonly message: string;
}

export interface CmsPurgeOptions {
    readonly outbox: Outbox;
    readonly hooks: HookRegistry;
    readonly cache: CmsCache;
    readonly site: string;
    readonly purgers?: readonly CachePurger[];
    readonly now?: () => number;
    readonly queued?: () => void;
}

export class CmsPurge {
    readonly #outbox: Outbox;
    readonly #hooks: HookRegistry;
    readonly #cache: CmsCache;
    readonly #site: string;
    readonly #now: () => number;
    readonly #queued: (() => void) | undefined;
    readonly purgers: readonly CachePurger[];
    readonly recent: PurgeRecord[] = [];
    readonly tag: {
        readonly site: () => string;
        readonly collection: (collection: string) => string;
        readonly entry: (collection: string, id: string) => string;
        readonly term: (taxonomy: string, slug: string) => string;
        /** Pages with a block that the plugin draws on the server. */
        readonly plugin: (plugin: string) => string;
    };

    constructor(options: CmsPurgeOptions) {
        this.#outbox = options.outbox;
        this.#hooks = options.hooks;
        this.#cache = options.cache;
        this.#site = options.site;
        this.#now = options.now ?? Date.now;
        this.#queued = options.queued;
        this.purgers = options.purgers ?? [];
        const site = this.#site;
        this.tag = {
            site: () => cacheTags.site(site),
            collection: collection => cacheTags.collection(site, collection),
            entry: (collection, id) => cacheTags.entry(site, collection, id),
            term: (taxonomy, slug) => cacheTags.term(site, taxonomy, slug),
            plugin: plugin => cacheTags.plugin(site, plugin),
        };
        for (const purger of this.purgers) {
            options.hooks.addAction(cachePurge, async (event, context) => {
                try {
                    await purger.purge(event, { cache: this.#cache, signal: context.signal });
                    this.#record(purger, event, true, '');
                } catch (error) {
                    const retry = !(error instanceof PurgeError) || error.retry;
                    this.#record(purger, event, false, `${(error as Error).message || 'The purge failed.'}${retry ? ' Retrying.' : ''}`);
                    if (retry) throw error;
                }
            }, { plugin: `cms-purge-${purger.name}` });
        }
    }

    get configured(): boolean {
        return this.purgers.length > 0;
    }

    /** A cache outside the application gets purges. */
    get shared(): boolean {
        return this.purgers.some(purger => !purger.internal);
    }

    get heard(): boolean {
        return this.#hooks.handlers(cachePurge).length > 0;
    }

    /** Without tags and URLs, it purges the whole site. */
    async queue(reason: string, input: { tags?: readonly string[]; urls?: readonly string[] } = {}): Promise<CachePurgeEvent> {
        const tags = [...new Set(input.tags ?? [])];
        const urls = [...new Set(input.urls ?? [])].filter(url => /^https?:\/\//.test(url)).slice(0, 500);
        const event: CachePurgeEvent = {
            eventId: crypto.randomUUID(), topic: 'cache.purge', at: this.#now(), site: this.#site, reason,
            tags: tags.length || urls.length ? tags : [this.tag.site()], urls,
        };
        if (!this.heard) return event;
        await this.#outbox.enqueue('cache.purge', event);
        if (event.tags.includes(this.tag.site())) await this.#again(event);
        this.#queued?.();
        return event;
    }

    /** Another process can store a page that it renders with old settings after the first purge. */
    async #again(event: CachePurgeEvent): Promise<void> {
        const at = Math.ceil((event.at + SETTLE_MS) / MINUTE_MS) * MINUTE_MS;
        await this.#outbox.enqueue('cache.purge', { ...event, eventId: `cache.purge:${this.#site}:${at}`, at }, { availableAt: at, ignoreDuplicate: true });
    }

    everything(reason: string): Promise<CachePurgeEvent> {
        return this.queue(reason);
    }

    #record(purger: CachePurger, event: CachePurgeEvent, ok: boolean, message: string): void {
        this.recent.unshift({ at: this.#now(), eventId: event.eventId, purger: purger.name, reason: event.reason, tags: event.tags, urls: event.urls, ok, message });
        this.recent.splice(20);
    }
}
