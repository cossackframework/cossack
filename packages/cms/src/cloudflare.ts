/** Import this module only from the Worker entry, because it imports `cloudflare:workers`. */
import { env, exports, WorkerEntrypoint } from 'cloudflare:workers';
import { cacheTags } from './cache';
import { CmsError } from './errors';
import type { CmsHost } from './server/host';
import { workerLoaderRunner, type BridgeProps, type IsolateLimits, type IsolatedWork, type LoopbackExports, type PluginRunner, type WorkerLoaderLike } from './server/isolation';
import { PurgeError, type CachePurger } from './server/purge';

export function cloudflarePluginRunner(options: { binding?: string; compatibilityDate?: string; limits?: Partial<Record<IsolatedWork, IsolateLimits>> } = {}): PluginRunner | null {
    const loader = (env as unknown as Record<string, unknown>)[options.binding ?? 'LOADER'] as WorkerLoaderLike | undefined;
    if (!loader || typeof loader.get !== 'function') return null;
    return workerLoaderRunner({
        loader,
        exports: () => exports as unknown as LoopbackExports,
        ...(options.compatibilityDate ? { compatibilityDate: options.compatibilityDate } : {}),
        ...(options.limits ? { limits: options.limits } : {}),
    });
}

/** Export the result as `PluginBridge`. Isolated plugins call back through it. */
export function createPluginBridge<Env = unknown>(open: (env: Env, site: string) => CmsHost | null | Promise<CmsHost | null>) {
    return class PluginBridge extends WorkerEntrypoint<Env, BridgeProps> {
        async call(member: string, args: readonly unknown[]): Promise<unknown> {
            const props = this.ctx.props;
            if (Date.now() > props.deadline) throw new CmsError('CMS_UNAVAILABLE', `This call to plugin ${props.plugin} has ended.`);
            const host = await open(this.env, props.site);
            if (!host) throw new CmsError('CMS_NOT_FOUND', `Site ${props.site} is not available.`);
            await host.ready();
            return host.plugins.isolatedCall(props.plugin, member, args, props.principals);
        }
    };
}

interface TailEvent {
    readonly logs?: readonly { readonly level: string; readonly message: readonly unknown[] }[];
    readonly exceptions?: readonly { readonly name: string; readonly message: string }[];
}

export class PluginTail extends WorkerEntrypoint<unknown, { plugin: string }> {
    tail(events: readonly unknown[]): void {
        const prefix = `[plugin ${this.ctx.props.plugin}]`;
        for (const event of events as readonly TailEvent[]) {
            for (const log of event.logs ?? []) (log.level === 'error' ? console.error : log.level === 'warn' ? console.warn : console.log)(prefix, ...log.message);
            for (const exception of event.exceptions ?? []) console.error(prefix, `${exception.name}: ${exception.message}`);
        }
    }
}

export type WorkerFetch<Env = any> = (request: Request, env: Env, ctx: any) => Response | Promise<Response>;

export interface CmsPagesProps { readonly site: string; readonly host: string | null; readonly origin: string }

export interface PagesPurge { readonly ok: boolean; readonly message: string }

/** Export the result as `CmsPages`, and turn on the cache for it in `cloudflare.config.ts`. */
export function createPagesEntrypoint<Env = unknown>(serve: (request: Request, env: Env, ctx: any, props: CmsPagesProps) => Response | Promise<Response>) {
    return class CmsPages extends WorkerEntrypoint<Env, CmsPagesProps> {
        async fetch(request: Request): Promise<Response> {
            return serve(request, this.env, this.ctx, this.ctx.props);
        }

        /** A purge reaches only the entrypoint that calls it. */
        async purge(tags: readonly string[]): Promise<PagesPurge> {
            // The local runtime has no Workers Cache.
            if (!this.ctx.cache) return { ok: true, message: '' };
            const result = await this.ctx.cache.purge({ tags: [...tags] });
            return { ok: result.success, message: result.success ? '' : result.errors?.map(error => error.message).join(' ') || 'Workers Cache refused the purge.' };
        }
    };
}

const PURGED = 'workers-cache.purged';
const BEHIND = 'workers-cache.behind';
const PURGE_STATE_MS = 24 * 60 * 60_000;
const TAGS_PER_PURGE = 100;

/** Returns null when the Worker does not export `CmsPages`. */
export function workersCachePurger(options: { now?: () => number } = {}): CachePurger | null {
    const now = options.now ?? Date.now;
    const pages = () => (exports as { CmsPages?: { purge(tags: readonly string[]): Promise<PagesPurge> } }).CmsPages;
    if (!pages()) return null;
    return {
        name: 'workers-cache',
        internal: true,
        async purge(event, { cache }) {
            const [purged, behind] = await cache.getMany<number>([PURGED, BEHIND]);
            if (purged !== undefined && event.at <= purged) return;
            const site = cacheTags.site(event.site);
            const paths = event.urls.map(url => cacheTags.path(event.site, new URL(url).pathname));
            const tags = [...new Set([...event.tags, ...paths])];
            // An account can purge 5 times a minute, so after a refusal one purge of the site replaces the waiting ones.
            const everything = behind !== undefined || tags.includes(site) || tags.length > TAGS_PER_PURGE;
            const started = now();
            const result = await pages()!.purge(everything ? [site] : tags)
                .catch((error: unknown): PagesPurge => ({ ok: false, message: (error as Error).message }));
            if (!result.ok) {
                await cache.set(BEHIND, started, PURGE_STATE_MS);
                throw new PurgeError(result.message, { retry: true });
            }
            if (everything) await cache.setMany<number | undefined>([{ key: PURGED, value: started, ttlMs: PURGE_STATE_MS }, { key: BEHIND, value: undefined }]);
        },
    };
}
