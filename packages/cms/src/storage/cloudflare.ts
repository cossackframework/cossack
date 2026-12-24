import { createR2StorageProvider, type R2StorageBucket } from '@cossackframework/framework/storage/r2';
import { organizationDatabases } from '@cossackframework/romedb';
import { DurableObjectPendingWriteStore, type DurableObjectNamespaceLike } from '@cossackframework/romedb/cloudflare';
import type { CmsStorage } from './index';

interface ImagesBinding {
    input(stream: ReadableStream<Uint8Array>): ImagesChain;
}
interface ImagesChain {
    transform(options: Record<string, unknown>): ImagesChain;
    output(options: { format: string; quality?: number }): Promise<{ response(): Response }>;
}

export interface CloudflareStorageBindings {
    ROMEDB_URL?: string;
    ROMEDB_TOKEN?: string;
    /** A RomeDB Cloud organization URL, or `romedb serve --directory`. */
    ROMEDB_SITES_URL?: string;
    /** An organization key with the `manage` and `query` scopes. */
    ROMEDB_SITES_TOKEN?: string;
    ROMEDB_PENDING?: DurableObjectNamespaceLike;
    MEDIA?: R2StorageBucket;
    IMAGES?: ImagesBinding;
}

export const cloudflareStorage: CmsStorage<CloudflareStorageBindings> = {
    databaseConnection(env) {
        const url = env.ROMEDB_URL;
        const token = env.ROMEDB_TOKEN;
        if (!url || !token) throw new Error('The CMS needs ROMEDB_URL and ROMEDB_TOKEN: a RomeDB Cloud database, or a loopback URL that pnpm dev serves with romedb serve.');
        return { url, token };
    },
    siteDatabase(env, database) {
        const sites = env.ROMEDB_SITES_URL;
        if (!sites) return null;
        if (!env.ROMEDB_SITES_TOKEN) throw new Error('ROMEDB_SITES_URL needs ROMEDB_SITES_TOKEN, an organization key with the manage and query scopes.');
        return { url: `${sites.replace(/\/$/, '')}/databases/${database}`, token: env.ROMEDB_SITES_TOKEN };
    },
    siteDirectory(env) {
        return env.ROMEDB_SITES_URL && env.ROMEDB_SITES_TOKEN ? organizationDatabases({ url: env.ROMEDB_SITES_URL, token: env.ROMEDB_SITES_TOKEN }) : null;
    },
    pendingWrites(env, database = 'main') {
        if (!env.ROMEDB_PENDING) throw new Error('Bind the ROMEDB_PENDING Durable Object (class RomeDBPendingWrites) in cloudflare.config.ts.');
        return new DurableObjectPendingWriteStore(env.ROMEDB_PENDING, database === 'main' ? {} : { name: `romedb:${database}` });
    },
    mediaStorage(env) {
        return env.MEDIA ? createR2StorageProvider(env.MEDIA) : undefined;
    },
    imageTransformer(env) {
        const images = env.IMAGES;
        if (!images) return undefined;
        return {
            async transform(input, request) {
                const bytes = await new Response(input).arrayBuffer();
                const { rect, source } = request;
                const whole = rect.x === 0 && rect.y === 0 && rect.width === source.width && rect.height === source.height;
                const run = async (trim: boolean) => {
                    let chain = images.input(new Response(bytes).body!);
                    if (trim) chain = chain.transform({ trim: { top: rect.y, left: rect.x, bottom: source.height - rect.y - rect.height, right: source.width - rect.x - rect.width } });
                    chain = chain.transform({ width: request.width, height: request.height, fit: 'cover' });
                    const output = await chain.output({ format: `image/${request.format}`, quality: request.quality });
                    return new Uint8Array(await output.response().arrayBuffer());
                };
                if (whole) return run(false);
                try { return await run(true); } catch { return run(false); }
            },
        };
    },
    cancelsRequestIo: true,
};
