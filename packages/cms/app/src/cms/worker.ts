// A Workers project exports these classes from `src/index.ts` and names them in `cloudflare.config.ts`.
import { cloudflarePluginRunner, createPagesEntrypoint, createPluginBridge, PluginTail, workersCachePurger, type CmsPagesProps, type WorkerFetch } from '@cossackframework/cms/cloudflare';
import { DEFAULT_RESERVED_PATHS } from '@cossackframework/cms/server/internal';
import pageFiles from 'virtual:cossack-page-files';
import { networkFor, setPagesPurger, setPluginRunner } from './index';
import { isPageRequest, markPagesRun, pageRequest, storedPage, visitorResponse, type PagesCacheOptions } from './page-cache';
import { withSignal } from './request-calls';
import { reservedRouteSegments } from './reserved-paths';

// Keeps unconfirmed RomeDB writes when the isolate restarts.
export { RomeDBPendingWrites } from '@cossackframework/romedb/cloudflare';

setPluginRunner(cloudflarePluginRunner());
setPagesPurger(() => import.meta.env.DEV ? null : workersCachePurger());
export const PluginBridge = createPluginBridge<unknown>((env, site) => networkFor(env as never).hostById(site));
export { PluginTail };
export type { PagesCacheOptions };

const reserved: ReadonlySet<string> = new Set([...DEFAULT_RESERVED_PATHS, ...reservedRouteSegments(pageFiles)]);

/** Renders the pages that Workers Cache stores. Export the result as `CmsPages`. */
export function cmsPages(serve: WorkerFetch) {
    return createPagesEntrypoint<unknown>(async (request, env, ctx, { site }) => {
        markPagesRun(ctx);
        return storedPage(await serve(request, env, ctx), site, new URL(request.url).pathname);
    });
}

type PagesExport = (options: { props: CmsPagesProps }) => { fetch(request: Request): Promise<Response> };

/** Answers page views of visitors from Workers Cache, and gives every other request to `serve`. */
export function cmsFetch(serve: WorkerFetch, options: PagesCacheOptions = {}): WorkerFetch {
    return async (request, env, ctx) => {
        const pages = import.meta.env.DEV ? undefined : (ctx?.exports as { CmsPages?: PagesExport } | undefined)?.CmsPages;
        if (!pages || !isPageRequest(request, reserved, options)) return serve(request, env, ctx);
        const { host, origin } = new URL(request.url);
        try {
            const found = await withSignal(request.signal, () => networkFor(env).resolve(host));
            if (found.kind === 'site') {
                const props = { site: found.site.id, host: found.site.host ?? null, origin };
                return visitorResponse(await pages({ props }).fetch(pageRequest(request)));
            }
        } catch (error) { console.error('[cms] Workers Cache did not answer', error); }
        return serve(request, env, ctx);
    };
}
