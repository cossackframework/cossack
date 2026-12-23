import type { CmsSettings } from './site-settings';
import type { ResourceEvent } from '../hooks';
import type { CollectionDefinition } from '../collections';
import { systemPrincipal } from '../permissions';

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const INDEXNOW_KEY = /^[A-Za-z0-9-]{8,128}$/;

export interface IndexNowOptions {
    readonly siteUrl?: () => string | undefined;
    readonly fetch?: typeof globalThis.fetch;
    readonly now?: () => number;
    readonly endpoint?: string;
}

export class CmsIndexNow {
    readonly #settings: CmsSettings;
    readonly #siteUrl: () => string | undefined;
    readonly #fetch: typeof globalThis.fetch;
    readonly #endpoint: string;
    readonly recent: { at: number; urls: string[]; status: number }[] = [];
    readonly #now: () => number;

    constructor(settings: CmsSettings, options: IndexNowOptions = {}) {
        this.#settings = settings;
        this.#siteUrl = options.siteUrl ?? (() => undefined);
        this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
        this.#endpoint = options.endpoint ?? INDEXNOW_ENDPOINT;
        this.#now = options.now ?? Date.now;
    }

    origin(): string | null {
        const url = this.#siteUrl()?.trim().replace(/\/+$/, '');
        return url && /^https?:\/\/[^/\s]+$/.test(url) ? url : null;
    }

    async key(): Promise<string | null> {
        const settings = await this.#settings.all();
        if (!settings['indexnow.enabled']) return null;
        const stored = settings['indexnow.key'];
        if (INDEXNOW_KEY.test(stored)) return stored;
        const key = crypto.randomUUID().replaceAll('-', '');
        await this.#settings.update('indexnow', { key }, { principal: systemPrincipal('indexnow') });
        return key;
    }

    keyLocation(origin: string, key: string): string {
        return `${origin}/indexnow/${key}.txt`;
    }

    async submit(urls: readonly string[]): Promise<number | null> {
        const key = await this.key();
        const origin = this.origin();
        if (!key || !origin || !urls.length) return null;
        const list = [...new Set(urls.map(url => /^https?:\/\//.test(url) ? url : `${origin}${url}`))].filter(url => url.startsWith(`${origin}/`) || url === origin).slice(0, 10_000);
        if (!list.length) return null;
        const response = await this.#fetch(this.#endpoint, {
            method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
            body: JSON.stringify({ host: new URL(origin).host, key, keyLocation: this.keyLocation(origin, key), urlList: list }),
        });
        this.recent.unshift({ at: this.#now(), urls: list, status: response.status });
        this.recent.splice(20);
        // A 4xx answer means a wrong key or URL, so a retry does not help.
        if (response.status >= 500 || response.status === 429) throw new Error(`IndexNow answered ${response.status}.`);
        return response.status;
    }

    static concerns(event: ResourceEvent, collection: CollectionDefinition): boolean {
        if (collection.path === null || collection.path === undefined || collection.robots?.noindex || !event.record) return false;
        const publishable = collection.publishable !== false;
        if (!publishable) return collection.visibility === 'public';
        return event.previousStatus === 'published' || event.record.status === 'published';
    }
}
