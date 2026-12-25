import type { EnvFunction } from '@cossackframework/framework/config';
import type { CacheConfig } from '@cossackframework/framework/cache';

declare module '@cossackframework/framework/config' {
    interface CossackConfigRegistry {
        cache: CacheConfig;
    }
}

export default ({ env }: { env: EnvFunction }): CacheConfig => ({
    default: env('CACHE_DRIVER', 'memory'),

    stores: {
        memory: { driver: 'memory' },

        // Needs a `CACHE` KV binding in cloudflare.config.ts.
        kv: { driver: 'kv', binding: 'CACHE' },

        // Needs a `CACHE_DO` binding, and CacheDurableObject exported from the Worker entry.
        'durable-object': { driver: 'durable-object', binding: 'CACHE_DO' },

        // Needs the `cache_items` table and the driver from src/middlewares/orm.ts.
        database: { driver: 'database' },
    },
});
